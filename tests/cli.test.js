import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import path from "path";
import fs from "fs";
import os from "os";
import http from "http";

describe("showHelp", () => {
  it("prints help text to stdout", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { showHelp } = await import("../lib/cli.js");
    showHelp();
    expect(logSpy.mock.calls.flat().join(" ")).toContain("orphan-files");
    logSpy.mockRestore();
  });
});

describe("run", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orphan-cli-"));
    vi.spyOn(process, "exit").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true });
    vi.restoreAllMocks();
  });

  async function cli(...args) {
    const { run } = await import("../lib/cli.js");
    return run(args);
  }

  it("exits 0 with --help", async () => {
    await cli("--help");
    expect(process.exit).toHaveBeenCalledWith(0);
  });

  it("exits 0 with -h", async () => {
    await cli("-h");
    expect(process.exit).toHaveBeenCalledWith(0);
  });

  it('uses "." as cwd when no positional dir argument given', async () => {
    const orig = process.cwd();
    try {
      process.chdir(tmpDir);
      await cli("--format", "cli", "--config", "nonexistent.js");
      const output = console.log.mock.calls.flat().join("\n");
      expect(output).toContain("No unused files found!");
    } finally {
      process.chdir(orig);
    }
  });

  it("uses process.argv when called without rawArgv argument", async () => {
    const { run } = await import("../lib/cli.js");
    const orig = process.argv;
    process.argv = ["node", "orphan-files", "--help"];
    try {
      await run();
      expect(process.exit).toHaveBeenCalledWith(0);
    } finally {
      process.argv = orig;
    }
  });

  describe("cli format (default)", () => {
    it('reports "No unused files found!" when all files are used', async () => {
      // index.js is in default exceptions; b.js is imported → nothing unused
      fs.writeFileSync(path.join(tmpDir, "index.js"), `import './b.js';`);
      fs.writeFileSync(path.join(tmpDir, "b.js"), `export const x = 1;`);
      await cli(tmpDir, "--config", "nonexistent.js");
      const output = console.log.mock.calls.flat().join("\n");
      expect(output).toContain("No unused files found!");
    });

    it("reports unused files and exits 1", async () => {
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      fs.writeFileSync(path.join(tmpDir, "b.js"), "// nothing");
      await cli(tmpDir, "--config", "nonexistent.js");
      expect(process.exit).toHaveBeenCalledWith(1);
      const output = console.log.mock.calls.flat().join("\n");
      expect(output).toContain("unused files");
    });

    it('logs "Scanning files..." progress messages', async () => {
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--config", "nonexistent.js");
      const output = console.log.mock.calls.flat().join("\n");
      expect(output).toContain("Scanning files...");
      expect(output).toContain("Parsing imports...");
      expect(output).toContain("Analyzing usage...");
    });

    it("logs parse warnings for unparseable files", async () => {
      fs.writeFileSync(path.join(tmpDir, "bad.js"), "<invalid> js syntax <<<");
      await cli(tmpDir, "--config", "nonexistent.js");
      expect(console.warn).toHaveBeenCalled();
    });

    it("loads user config and logs confirmation", async () => {
      const cfgPath = path.join(tmpDir, "orphan-files.config.js");
      fs.writeFileSync(cfgPath, `export default { exceptions: ['**/*.js'] };`);
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir);
      const output = console.log.mock.calls.flat().join("\n");
      expect(output).toContain("Loaded config from orphan-files.config.js");
    });

    it("logs error and continues when config file is invalid", async () => {
      const cfgPath = path.join(tmpDir, "orphan-files.config.js");
      fs.writeFileSync(cfgPath, `export default INVALID_SYNTAX_HERE;`);
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir);
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("Error loading config"),
      );
    });

    it('does not log "Loaded config" in json format even when config exists', async () => {
      const cfgPath = path.join(tmpDir, "orphan-files.config.js");
      fs.writeFileSync(cfgPath, `export default { exceptions: ['**/*.js'] };`);
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "json");
      const nonJsonOutput = console.log.mock.calls
        .map((c) => c[0])
        .filter((s) => !s?.startsWith("{"));
      expect(nonJsonOutput).toHaveLength(0);
    });

    it("does not log parse warnings in json format", async () => {
      fs.writeFileSync(path.join(tmpDir, "bad.js"), "<invalid> js syntax <<<");
      await cli(tmpDir, "--format", "json", "--config", "nonexistent.js");
      expect(console.warn).not.toHaveBeenCalled();
    });
  });

  describe("json format", () => {
    it("outputs valid JSON when no unused files", async () => {
      fs.writeFileSync(path.join(tmpDir, "index.js"), `import './b.js';`);
      fs.writeFileSync(path.join(tmpDir, "b.js"), `export const x = 1;`);
      await cli(tmpDir, "--format", "json", "--config", "nonexistent.js");
      const jsonStr = console.log.mock.calls
        .map((c) => c[0])
        .find((s) => s?.startsWith("{"));
      const result = JSON.parse(jsonStr);
      expect(result).toMatchObject({
        totalFiles: expect.any(Number),
        unusedCount: 0,
        unusedFiles: [],
      });
      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    it("outputs valid JSON and exits 1 when unused files exist", async () => {
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "json", "--config", "nonexistent.js");
      const jsonStr = console.log.mock.calls
        .map((c) => c[0])
        .find((s) => s?.startsWith("{"));
      const result = JSON.parse(jsonStr);
      expect(result.unusedCount).toBeGreaterThan(0);
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it("does not print progress messages in json format", async () => {
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "json", "--config", "nonexistent.js");
      const output = console.log.mock.calls
        .map((c) => c[0])
        .filter((s) => !s?.startsWith("{"));
      expect(output).toHaveLength(0);
    });
  });

  it("hints at entry points when every file is unused", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
    fs.writeFileSync(path.join(tmpDir, "b.js"), "// nothing");
    await cli(tmpDir, "--config", "nonexistent.js");
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("check your entry points"),
    );
  });

  it("does not hint at entry points when some files are used", async () => {
    fs.writeFileSync(path.join(tmpDir, "index.js"), `import './b.js';`);
    fs.writeFileSync(path.join(tmpDir, "b.js"), `export const x = 1;`);
    fs.writeFileSync(path.join(tmpDir, "c.js"), "// nothing");
    await cli(tmpDir, "--config", "nonexistent.js");
    const errors = console.error.mock.calls.flat().join("\n");
    expect(errors).not.toContain("check your entry points");
  });

  describe("pdf format", () => {
    // A stand-in for md-to-pdf, installed into the scanned project the same
    // way a user would install it. It forwards to a hook owned by the test.
    function installFakeMdToPdf(dir) {
      const pkgDir = path.join(dir, "node_modules", "md-to-pdf");
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(
        path.join(pkgDir, "package.json"),
        JSON.stringify({
          name: "md-to-pdf",
          version: "5.2.5",
          main: "index.js",
        }),
      );
      fs.writeFileSync(
        path.join(pkgDir, "index.js"),
        "exports.mdToPdf = (input, config) => globalThis.__mdToPdfHook(input, config);\n",
      );
    }

    // Serves a directory the way md-to-pdf does while rendering: plain HTTP
    // on every interface, dotfiles included.
    function serveDirectory(root) {
      const server = http.createServer((req, res) => {
        const file = path.join(root, decodeURIComponent(req.url));
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
          res.end(fs.readFileSync(file));
        } else {
          res.statusCode = 404;
          res.end();
        }
      });
      return new Promise((resolve) => server.listen(0, () => resolve(server)));
    }

    async function fetchStatus(server, urlPath) {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
      await res.text();
      return res.status;
    }

    let calls;

    beforeEach(() => {
      calls = [];
      globalThis.__mdToPdfHook = async (input, config) => {
        calls.push({
          input,
          config,
          basedirExists: fs.existsSync(config.basedir),
          basedirFiles: fs.readdirSync(config.basedir),
        });
        return { content: Buffer.from("%PDF-fake") };
      };
    });

    afterEach(() => {
      delete globalThis.__mdToPdfHook;
    });

    it("does not expose the project's .env over HTTP while rendering", async () => {
      installFakeMdToPdf(tmpDir);
      fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET_TOKEN=leak-me");
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");

      const statuses = {};
      globalThis.__mdToPdfHook = async (input, config) => {
        // Control: serving the project directory would leak the secret.
        const projectServer = await serveDirectory(tmpDir);
        statuses.project = await fetchStatus(projectServer, "/.env");
        projectServer.close();
        // What md-to-pdf actually serves during the render.
        const server = await serveDirectory(config.basedir);
        statuses.basedir = await fetchStatus(server, "/.env");
        server.close();
        return { content: Buffer.from("%PDF-fake") };
      };

      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");
      expect(statuses.project).toBe(200);
      expect(statuses.basedir).toBe(404);
    });

    it("renders from an empty private basedir outside the project", async () => {
      installFakeMdToPdf(tmpDir);
      fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET_TOKEN=leak-me");
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");

      expect(calls).toHaveLength(1);
      const [{ input, config, basedirExists, basedirFiles }] = calls;
      expect(path.relative(tmpDir, config.basedir).startsWith("..")).toBe(true);
      expect(basedirExists).toBe(true);
      expect(basedirFiles).toEqual([]);
      // The basedir is removed once rendering is done.
      expect(fs.existsSync(config.basedir)).toBe(false);
      // Markdown goes in as content, never as a file inside the project.
      expect(input.content).toContain("<code>a.js</code>");
      expect(input.path).toBeUndefined();
    });

    it("launches Chrome without network access", async () => {
      installFakeMdToPdf(tmpDir);
      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");
      expect(calls[0].config.launch_options.args).toContain(
        "--proxy-server=http://127.0.0.1:9",
      );
    });

    it("writes the PDF and leaves no markdown in the project", async () => {
      installFakeMdToPdf(tmpDir);
      fs.writeFileSync(path.join(tmpDir, "index.js"), `import './b.js';`);
      fs.writeFileSync(path.join(tmpDir, "b.js"), `export const x = 1;`);
      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");
      const pdf = path.join(tmpDir, "orphan-files-report.pdf");
      expect(fs.readFileSync(pdf, "utf-8")).toBe("%PDF-fake");
      expect(fs.existsSync(path.join(tmpDir, "orphan-files-report.md"))).toBe(
        false,
      );
      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    it("writes the PDF and its markdown into --out", async () => {
      installFakeMdToPdf(tmpDir);
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(
        tmpDir,
        "--format",
        "pdf",
        "--out",
        "tmp/reports",
        "--config",
        "nonexistent.js",
      );
      const outDir = path.join(tmpDir, "tmp", "reports");
      expect(
        fs.readFileSync(path.join(outDir, "orphan-files-report.pdf"), "utf-8"),
      ).toBe("%PDF-fake");
      const markdown = fs.readFileSync(
        path.join(outDir, "orphan-files-report.md"),
        "utf-8",
      );
      expect(markdown).toBe(calls[0].input.content);
      expect(fs.existsSync(path.join(tmpDir, "orphan-files-report.pdf"))).toBe(
        false,
      );
    });

    it("exits 1 when unused files are found", async () => {
      installFakeMdToPdf(tmpDir);
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");
      expect(calls).toHaveLength(1);
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it("prints an install hint and exits 1 when md-to-pdf is missing", async () => {
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("npm install --save-dev md-to-pdf"),
      );
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(fs.existsSync(path.join(tmpDir, "orphan-files-report.pdf"))).toBe(
        false,
      );
    });

    it("cleans up and exits 1 when rendering fails", async () => {
      installFakeMdToPdf(tmpDir);
      let basedir;
      globalThis.__mdToPdfHook = async (input, config) => {
        basedir = config.basedir;
        throw new Error("Chrome crashed");
      };
      fs.writeFileSync(path.join(tmpDir, "a.js"), "// nothing");
      await cli(tmpDir, "--format", "pdf", "--config", "nonexistent.js");
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("PDF generation failed: Chrome crashed"),
      );
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(fs.existsSync(basedir)).toBe(false);
    });
  });
});
