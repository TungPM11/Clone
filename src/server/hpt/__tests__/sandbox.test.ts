import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_PATH_LENGTH,
  SANDBOX_PACKAGES,
} from "../limits";
import {
  type BuildResult,
  buildProject,
  createTar,
  type DockerRunner,
  defaultDockerRunner,
  parseTar,
  SANDBOX_IMAGE,
  validateProjectFiles,
} from "../sandbox";

const CHAT_ID = "0b6f1c3e-8a2d-4f5e-9c7b-1d2e3f4a5b6c";
const HELLO = [
  {
    path: "src/App.tsx",
    content: "export default function App() { return <h1>Hello</h1>; }\n",
  },
];

type Call = { args: string[]; input?: Buffer };
type Reply = { code: number; stdout?: Buffer | string; stderr?: string };

function distTar(): Buffer {
  return createTar([
    { path: "dist/index.html", content: Buffer.from("<html>ok</html>") },
    { path: "dist/assets/index.js", content: Buffer.from("console.log(1)") },
  ]);
}

/** Fake docker CLI: records calls, replies per sub-command. */
function fakeDocker(overrides: Partial<Record<string, () => Promise<Reply>>>) {
  const calls: Call[] = [];
  const run: DockerRunner = async (args, opts) => {
    calls.push({ args, input: opts?.input });
    const key =
      args[0] === "cp" ? (args[1] === "-" ? "cp-in" : "cp-out") : args[0];
    const fallback: Record<string, Reply> = {
      create: { code: 0, stdout: "abc123\n" },
      "cp-in": { code: 0 },
      start: { code: 0, stdout: "vite build ok\n" },
      "cp-out": { code: 0, stdout: distTar() },
      rm: { code: 0 },
    };
    const reply = (await overrides[key ?? ""]?.()) ??
      fallback[key ?? ""] ?? { code: 1, stderr: "unexpected" };
    return {
      code: reply.code,
      stdout: Buffer.from(reply.stdout ?? ""),
      stderr: Buffer.from(reply.stderr ?? ""),
    };
  };
  return { run, calls };
}

let buildsDir: string;
beforeEach(() => {
  buildsDir = mkdtempSync(path.join(tmpdir(), "hpt-sandbox-test-"));
});
afterEach(() => {
  rmSync(buildsDir, { recursive: true, force: true });
});

const sub = (calls: Call[], name: string) =>
  calls.filter((c) => c.args[0] === name);

describe("buildProject (fake docker)", () => {
  it("creates the container with --pull never, --network none, --memory 512m, --cpus 1, --pids-limit 256, --cap-drop ALL and no -v bind mounts", async () => {
    const { run, calls } = fakeDocker({});
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    expect(result.ok).toBe(true);
    const [create] = sub(calls, "create");
    const args = create?.args ?? [];
    const flag = (name: string) => args[args.indexOf(name) + 1];
    expect(flag("--network")).toBe("none");
    expect(flag("--memory")).toBe("512m");
    expect(flag("--cpus")).toBe("1");
    expect(flag("--pids-limit")).toBe("256");
    expect(flag("--cap-drop")).toBe("ALL");
    expect(flag("--security-opt")).toBe("no-new-privileges");
    expect(flag("--pull")).toBe("never");
    expect(args).toContain("hpt-sandbox=1");
    expect(args.at(-1)).toBe(SANDBOX_IMAGE);
    for (const call of calls) {
      for (const bad of ["-v", "--volume", "--mount", "--privileged"]) {
        expect(call.args).not.toContain(bad);
      }
      expect(call.args.some((a) => a.startsWith("--volume="))).toBe(false);
      expect(call.args.some((a) => a.startsWith("--mount="))).toBe(false);
    }
    const name = flag("--name") ?? "";
    expect(name).toMatch(new RegExp(`^hpt-build-${CHAT_ID}-[a-z0-9-]+$`));
    // Files go in via a tar on stdin, dist comes out via a tar on stdout.
    const cpIn = calls.find((c) => c.args[0] === "cp" && c.args[1] === "-");
    expect(cpIn?.args[2]).toBe(`${name}:/app`);
    const entries = parseTar(cpIn?.input ?? Buffer.alloc(0));
    const app = entries.find((e) => e.path === "src/App.tsx");
    expect(app?.content.toString()).toBe(HELLO[0]?.content);
    expect(sub(calls, "start")[0]?.args).toEqual(["start", "-a", name]);
  });

  it("returns the contents of dist/ in outDir under the chat's builds dir", async () => {
    const { run } = fakeDocker({});
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    if (!result.ok) {
      throw new Error(result.log);
    }
    expect(path.dirname(result.outDir)).toBe(path.join(buildsDir, CHAT_ID));
    expect(readFileSync(path.join(result.outDir, "index.html"), "utf8")).toBe(
      "<html>ok</html>",
    );
    expect(existsSync(path.join(result.outDir, "assets", "index.js"))).toBe(
      true,
    );
    expect(existsSync(path.join(result.outDir, "dist"))).toBe(false);
    // No staging leftovers next to the build.
    expect(readdirSync(path.join(buildsDir, CHAT_ID))).toEqual([
      path.basename(result.outDir),
    ]);
  });

  it("always removes the container, also on failure and timeout", async () => {
    const scenarios: Partial<Record<string, () => Promise<Reply>>>[] = [
      {},
      { start: async () => ({ code: 1, stderr: "boom" }) },
      { "cp-in": async () => ({ code: 1, stderr: "cp failed" }) },
      { "cp-out": async () => ({ code: 1, stderr: "no dist" }) },
      { start: () => new Promise<Reply>(() => undefined) },
      {
        start: async () => {
          throw new Error("spawn docker ENOENT");
        },
      },
    ];
    for (const scenario of scenarios) {
      const { run, calls } = fakeDocker(scenario);
      await buildProject(CHAT_ID, HELLO, { run, buildsDir, timeoutMs: 50 });
      const name = sub(calls, "create")[0]?.args[2];
      expect(sub(calls, "rm").map((c) => c.args)).toEqual([["rm", "-f", name]]);
    }
  });

  it("a failing docker rm -f is logged but not fatal", async () => {
    const { run } = fakeDocker({
      rm: async () => ({ code: 1, stderr: "daemon gone" }),
    });
    const warn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => warnings.push(args);
    try {
      const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
      expect(result.ok).toBe(true);
    } finally {
      console.warn = warn;
    }
    expect(String(warnings[0]?.join(" "))).toContain("daemon gone");
  });

  it("timeout kills the build and returns ok:false with a timeout message", async () => {
    let aborted = false;
    const { run, calls } = fakeDocker({});
    const slowRun: DockerRunner = (args, opts) => {
      if (args[0] !== "start") {
        return run(args, opts);
      }
      calls.push({ args });
      return new Promise((_, reject) => {
        opts?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      });
    };
    const result = await buildProject(CHAT_ID, HELLO, {
      run: slowRun,
      buildsDir,
      timeoutMs: 30,
    });
    expect(result).toEqual({
      ok: false,
      log: expect.stringMatching(/timed out after/i),
    });
    expect(aborted).toBe(true);
    expect(sub(calls, "rm")).toHaveLength(1);
    expect(existsSync(path.join(buildsDir, CHAT_ID))).toBe(false);
  });

  it("non-zero exit returns ok:false with the build log", async () => {
    const { run, calls } = fakeDocker({
      start: async () => ({
        code: 1,
        stdout: "vite v8 building for production...\n",
        stderr: 'src/App.tsx (3:7): Expected ";" but found "}"\n',
      }),
    });
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.log).toContain("vite v8 building");
    expect(result.log).toContain("src/App.tsx (3:7)");
    expect(sub(calls, "cp").filter((c) => c.args[2] === "-")).toHaveLength(0);
    expect(existsSync(path.join(buildsDir, CHAT_ID))).toBe(false);
  });

  it("reports an out-of-memory kill readably", async () => {
    const { run } = fakeDocker({ start: async () => ({ code: 137 }) });
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    expect(result).toEqual({
      ok: false,
      log: expect.stringMatching(/killed.*memory/i),
    });
  });

  it("fails when dist/ has no index.html and leaves no outDir", async () => {
    const { run } = fakeDocker({
      "cp-out": async () => ({
        code: 0,
        stdout: createTar([{ path: "dist/a.js", content: Buffer.from("1") }]),
      }),
    });
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    expect(result).toEqual({
      ok: false,
      log: expect.stringContaining("index.html"),
    });
    expect(existsSync(path.join(buildsDir, CHAT_ID))).toBe(false);
  });

  it("ignores symlinks and unsafe names in the dist tar", async () => {
    const evil = Buffer.concat([
      rawEntry("dist/index.html", "0", "ok"),
      rawEntry("dist/link", "2", "/etc/passwd"),
      rawEntry("dist/../../escape.txt", "0", "", "x"),
      Buffer.alloc(1024),
    ]);
    const { run } = fakeDocker({
      "cp-out": async () => ({ code: 0, stdout: evil }),
    });
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    if (!result.ok) {
      throw new Error(result.log);
    }
    expect(readdirSync(result.outDir)).toEqual(["index.html"]);
    expect(existsSync(path.join(buildsDir, "escape.txt"))).toBe(false);
    expect(existsSync(path.join(buildsDir, CHAT_ID, "escape.txt"))).toBe(false);
  });

  it('a stored file with a ".." path is skipped (never tarred), the rest builds and the log lists it', async () => {
    const { run, calls } = fakeDocker({});
    const result = await buildProject(
      CHAT_ID,
      [...HELLO, { path: "src/../../etc/x.ts", content: "evil" }],
      { run, buildsDir },
    );
    expect(result).toEqual({
      ok: true,
      outDir: expect.any(String),
      log: expect.stringContaining("src/../../etc/x.ts"),
    });
    const cpIn = calls.find((c) => c.args[0] === "cp" && c.args[1] === "-");
    const entries = parseTar(cpIn?.input ?? Buffer.alloc(0));
    expect(entries.filter((e) => e.type === "file").map((e) => e.path)).toEqual(
      ["src/App.tsx"],
    );
  });

  it("pre-existing unbuildable stored files (package.json, case clash) do not abort the build", async () => {
    const { run, calls } = fakeDocker({});
    const result = await buildProject(
      CHAT_ID,
      [
        ...HELLO,
        { path: "package.json", content: "{}" },
        { path: "src/app.tsx", content: "clash" },
      ],
      { run, buildsDir },
    );
    expect(result.ok).toBe(true);
    const log = (result as { log?: string }).log ?? "";
    expect(log).toMatch(/skipped/i);
    expect(log).toContain("package.json");
    expect(log).toContain("src/app.tsx");
    expect(sub(calls, "create")).toHaveLength(1);
  });

  it("a directory segment too long for a tar header is skipped; with nothing buildable left the build aborts before docker create (no throw)", async () => {
    const { run, calls } = fakeDocker({});
    const bad = `src/${"a".repeat(100)}/a.ts`;
    const result = await buildProject(CHAT_ID, [{ path: bad, content: "" }], {
      run,
      buildsDir,
    });
    expect(result).toEqual({
      ok: false,
      log: expect.stringContaining("does not fit a tar header"),
    });
    expect(calls).toHaveLength(0);
  });

  it("a 99-character directory segment still builds a valid tar", async () => {
    const { run, calls } = fakeDocker({});
    const ok = `src/${"a".repeat(99)}/a.ts`;
    const result = await buildProject(
      CHAT_ID,
      [...HELLO, { path: ok, content: "export const a = 1;\n" }],
      { run, buildsDir },
    );
    expect(result.ok).toBe(true);
    const cpIn = calls.find((c) => c.args[0] === "cp" && c.args[1] === "-");
    const entries = parseTar(cpIn?.input ?? Buffer.alloc(0));
    expect(entries.map((e) => e.path)).toContain(`src/${"a".repeat(99)}/`);
    expect(entries.find((e) => e.path === ok)?.content.toString()).toBe(
      "export const a = 1;\n",
    );
  });

  it("model-written src/main.tsx and src/index.css are ordinary files", async () => {
    const { run, calls } = fakeDocker({});
    const files = [
      ...HELLO,
      { path: "src/main.tsx", content: 'import App from "./App";\n' },
      { path: "src/index.css", content: "body { margin: 0; }\n" },
    ];
    const result = await buildProject(CHAT_ID, files, { run, buildsDir });
    expect(result.ok).toBe(true);
    const cpIn = calls.find((c) => c.args[0] === "cp" && c.args[1] === "-");
    const entries = parseTar(cpIn?.input ?? Buffer.alloc(0));
    for (const f of files) {
      expect(entries.find((e) => e.path === f.path)?.content.toString()).toBe(
        f.content,
      );
    }
  });

  it("rejects an unsafe chatId before docker create is called", async () => {
    for (const bad of ["", "../x", "a/b", "a b", "x".repeat(65), "-x"]) {
      const { run, calls } = fakeDocker({});
      const result = await buildProject(bad, HELLO, { run, buildsDir });
      expect(result.ok).toBe(false);
      expect(calls).toHaveLength(0);
    }
  });

  it("returns ok:false with a readable log when the docker CLI is missing", async () => {
    const run: DockerRunner = async () => {
      throw Object.assign(new Error("spawn docker ENOENT"), {
        code: "ENOENT",
      });
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    expect(result.ok).toBe(false);
    const log = result.ok ? "" : result.log;
    expect(log).toMatch(/docker is not (installed|available)/i);
    expect(log).not.toContain("spawn docker");
    // The cleanup `docker rm -f` also failed: logged, not thrown.
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("says Docker is not running when the daemon cannot be reached", async () => {
    for (const stderr of [
      "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?",
      'error during connect: Post "http://%2F%2F.%2Fpipe%2FdockerDesktopLinuxEngine/v1.47/containers/create": open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.',
    ]) {
      const { run } = fakeDocker({
        create: async () => ({ code: 1, stderr }),
      });
      const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
      expect(result.ok ? "" : result.log).toMatch(/docker is not running/i);
    }
  });

  it("names the missing sandbox image and how to build it", async () => {
    const { run } = fakeDocker({
      create: async () => ({
        code: 1,
        stderr: "Error response from daemon: No such image: hpt-sandbox:2",
      }),
    });
    const result = await buildProject(CHAT_ID, HELLO, { run, buildsDir });
    const log = result.ok ? "" : result.log;
    expect(log).toContain(`Sandbox image ${SANDBOX_IMAGE} not found`);
    expect(log).toContain("npx -y pnpm@10.34.9 sandbox:image");
  });
});

describe("validateProjectFiles", () => {
  const file = (p: string, content = "x") => ({ path: p, content });
  const rejects = (p: string) =>
    expect(validateProjectFiles([file(p)]), p).toMatchObject({ ok: false });

  it("accepts files under src/ and public/", () => {
    expect(
      validateProjectFiles([
        file("src/App.tsx"),
        file("src/components/ui/Button.tsx"),
        file("src/styles/app.css"),
        file("src/lib/use-thing.ts"),
        file("src/data@2.json"),
        file("public/favicon.svg"),
        file("public/img/logo_1.png"),
      ]),
    ).toEqual({ ok: true });
  });

  it("rejects non-canonical paths", () => {
    for (const p of [
      "src/./a.tsx",
      "./src/a.tsx",
      "src//a.tsx",
      "src/a/",
      " src/a.tsx",
      "src/a.tsx ",
    ]) {
      rejects(p);
    }
  });

  it("rejects control characters, NUL and backslashes", () => {
    for (const p of [
      "src/a\0.tsx",
      "src/a\n.tsx",
      "src/a\t.tsx",
      "src/\u007f.ts",
      "src\\a.tsx",
      "src/a\\b.tsx",
    ]) {
      rejects(p);
    }
  });

  it("rejects absolute paths, drive letters and .. segments", () => {
    for (const p of [
      "/src/a.tsx",
      "C:/src/a.tsx",
      "c:src/a.tsx",
      "src/../a.tsx",
      "src/..",
      "..",
      "src/a/../../x.ts",
    ]) {
      rejects(p);
    }
  });

  it("rejects node_modules and .git segments anywhere, any case", () => {
    for (const p of [
      "node_modules/x.js",
      "src/node_modules/react/index.js",
      "src/NODE_MODULES/x.js",
      "src/.git/config",
      "src/a/.GIT/hooks/pre-commit",
      "public/.Git/x",
    ]) {
      rejects(p);
    }
  });

  it("rejects template-controlled files and anything outside src/ and public/", () => {
    for (const p of [
      "index.html",
      "vite.config.ts",
      "package.json",
      "package-lock.json",
      "tsconfig.json",
      "tsconfig.node.json",
      "Dockerfile",
      ".dockerignore",
      "src/hpt-entry.tsx",
      "SRC/hpt-entry.tsx",
      "src/HPT-Entry.tsx",
      "src/hpt-tailwind.css",
      "src/HPT-TAILWIND.CSS",
      "public/index.html",
      "src",
      "public",
      "dist/index.html",
      "lib/x.ts",
      "App.tsx",
    ]) {
      rejects(p);
    }
  });

  it("rejects odd characters in names", () => {
    for (const p of [
      "src/a b.tsx",
      "src/a:b.tsx",
      "src/a*b.tsx",
      "src/a?.tsx",
      "src/<a>.tsx",
      "src/a|b.tsx",
      'src/a"b.tsx',
    ]) {
      rejects(p);
    }
  });

  it("rejects Windows device names and trailing dots (output lands on the host)", () => {
    for (const p of [
      "public/con",
      "public/NUL.txt",
      "src/com1.ts",
      "src/lpt9",
      "public/aux.js",
      "src/a.",
      "src/x/b..",
    ]) {
      rejects(p);
    }
    expect(validateProjectFiles([file("src/console.ts")])).toEqual({
      ok: true,
    });
  });

  it("rejects paths over MAX_PATH_LENGTH and segments that do not fit a tar header", () => {
    rejects(`src/${"a".repeat(MAX_PATH_LENGTH)}.ts`);
    rejects(`src/${"a".repeat(101)}.ts`);
    // Directory headers (`dir/`) must fit too, not just the file path.
    rejects(`src/${"a".repeat(100)}/a.ts`);
    rejects(`src/x/${"a".repeat(100)}/b/c.ts`);
    expect(validateProjectFiles([file(`src/${"a".repeat(99)}/a.ts`)])).toEqual({
      ok: true,
    });
    expect(
      validateProjectFiles([file("src/main.tsx"), file("src/index.css")]),
    ).toEqual({ ok: true });
    expect(
      validateProjectFiles([
        file(`src/${"a".repeat(90)}/${"b".repeat(95)}.ts`),
      ]),
    ).toEqual({ ok: true });
  });

  it("rejects more than MAX_FILES files", () => {
    const many = Array.from({ length: MAX_FILES + 1 }, (_, i) =>
      file(`src/f${i}.ts`),
    );
    expect(validateProjectFiles(many)).toMatchObject({ ok: false });
    expect(validateProjectFiles(many.slice(0, MAX_FILES))).toEqual({
      ok: true,
    });
  });

  it("rejects a file over MAX_FILE_BYTES bytes (UTF-8)", () => {
    expect(
      validateProjectFiles([file("src/a.ts", "a".repeat(MAX_FILE_BYTES))]),
    ).toEqual({ ok: true });
    rejects2([file("src/a.ts", "a".repeat(MAX_FILE_BYTES + 1))]);
    // 2-byte characters: under the limit in chars, over it in bytes.
    rejects2([file("src/a.ts", "é".repeat(MAX_FILE_BYTES / 2 + 1))]);
  });

  it("rejects duplicate paths, case-insensitively", () => {
    rejects2([file("src/App.tsx"), file("src/App.tsx")]);
    rejects2([file("src/App.tsx"), file("src/app.tsx")]);
    rejects2([file("src/ui/A.tsx"), file("src/UI/A.tsx")]);
  });

  it("rejects a file whose path is also a directory of another file", () => {
    rejects2([file("src/a"), file("src/a/b.ts")]);
    rejects2([file("src/A/b.ts"), file("src/a")]);
  });

  it("rejects non-string content", () => {
    rejects2([{ path: "src/a.ts", content: 1 as unknown as string }]);
  });

  function rejects2(files: { path: string; content: string }[]) {
    expect(validateProjectFiles(files)).toMatchObject({ ok: false });
  }
});

describe("tar", () => {
  it("round-trips regular files with fixed, safe headers", () => {
    const long = `src/${"a".repeat(90)}/${"b".repeat(95)}.ts`;
    const tar = createTar([
      { path: "src/App.tsx", content: Buffer.from("hi") },
      { path: long, content: Buffer.from("x".repeat(600)) },
    ]);
    expect(tar.length % 512).toBe(0);
    const entries = parseTar(tar);
    expect(entries.map((e) => [e.path, e.type])).toEqual([
      ["src/", "dir"],
      ["src/App.tsx", "file"],
      [`src/${"a".repeat(90)}/`, "dir"],
      [long, "file"],
    ]);
    expect(entries[3]?.content.toString()).toBe("x".repeat(600));
    // Header of the first file: mode 0644, uid/gid 1000, type '0', ustar.
    const header = tar.subarray(512, 1024);
    expect(header.subarray(100, 107).toString()).toBe("0000644");
    expect(header.subarray(108, 115).toString()).toBe("0001750");
    expect(header.subarray(116, 123).toString()).toBe("0001750");
    expect(String.fromCharCode(header[156] ?? 0)).toBe("0");
    expect(header.subarray(257, 262).toString()).toBe("ustar");
  });

  it("parses PAX and GNU long names and reports links as links", () => {
    const pathRecord = (p: string) => {
      const body = ` path=${p}\n`;
      let len = body.length;
      while (`${len}${body}`.length !== len) {
        len = `${len}${body}`.length;
      }
      return `${len}${body}`;
    };
    const longName = `dist/${"c".repeat(150)}.js`;
    const tar = Buffer.concat([
      rawEntry("PaxHeader", "x", pathRecord(longName)),
      rawEntry("ignored", "0", "pax"),
      rawEntry("././@LongLink", "L", `dist/${"d".repeat(120)}.js\0`),
      rawEntry("ignored2", "0", "gnu"),
      rawEntry("dist/l", "2", "", "/etc/passwd"),
      Buffer.alloc(1024),
    ]);
    const entries = parseTar(tar);
    expect(entries.map((e) => [e.path, e.type, e.content.toString()])).toEqual([
      [longName, "file", "pax"],
      [`dist/${"d".repeat(120)}.js`, "file", "gnu"],
      ["dist/l", "other", ""],
    ]);
  });

  it("rejects a corrupt header", () => {
    const tar = rawEntry("a", "0", "x");
    tar[0] = 0x62; // change the name without fixing the checksum
    expect(() => parseTar(tar)).toThrow(/checksum/i);
  });
});

describe("sandbox template", () => {
  it("template package.json dependencies include every SANDBOX_PACKAGES entry", () => {
    const pkg = JSON.parse(
      readFileSync(path.join("docker", "sandbox", "package.json"), "utf8"),
    ) as { dependencies?: Record<string, string> };
    for (const name of SANDBOX_PACKAGES) {
      expect(pkg.dependencies?.[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("index.html loads src/hpt-entry.tsx, which imports ./App and ./hpt-tailwind.css; vite base is relative", () => {
    const sandbox = (...p: string[]) =>
      readFileSync(path.join("docker", "sandbox", ...p), "utf8");
    expect(sandbox("index.html")).toContain('src="/src/hpt-entry.tsx"');
    const entry = sandbox("src", "hpt-entry.tsx");
    expect(entry).toMatch(/from "\.\/App"/);
    expect(entry).toContain('import "./hpt-tailwind.css"');
    expect(sandbox("src", "hpt-tailwind.css")).toContain(
      '@import "tailwindcss"',
    );
    expect(sandbox("vite.config.ts")).toContain('base: "./"');
    // main.tsx / index.css are free for the model: the template has none.
    expect(existsSync(path.join("docker", "sandbox", "src", "main.tsx"))).toBe(
      false,
    );
    expect(existsSync(path.join("docker", "sandbox", "src", "index.css"))).toBe(
      false,
    );
    expect(sandbox("Dockerfile")).not.toMatch(/main\.tsx|index\.css/);
  });
});

/** Hand-rolled tar header (for hostile inputs createTar refuses to make). */
function rawEntry(
  name: string,
  type: string,
  body: string,
  linkName = "",
): Buffer {
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0, "utf8");
  header.write("0000644\0", 100);
  header.write("0000000\0", 108);
  header.write("0000000\0", 116);
  const content = Buffer.from(body);
  header.write(`${content.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write("00000000000\0", 136);
  header.write(type, 156);
  header.write(linkName, 157);
  header.write("ustar\0", 257);
  header.write("00", 263);
  header.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of header) {
    sum += byte;
  }
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  content.copy(padded);
  return Buffer.concat([header, padded]);
}

// ---------------------------------------------------------------------------
// Real Docker (needs `pnpm sandbox:image` first). Run with HPT_E2E=1.
// ---------------------------------------------------------------------------

const leftovers = () =>
  spawnSync(
    "docker",
    ["ps", "-a", "--filter", "label=hpt-sandbox=1", "--format", "{{.Names}}"],
    { encoding: "utf8" },
  ).stdout.trim();

describe.skipIf(!process.env.HPT_E2E)("buildProject (real docker)", () => {
  let e2eDir: string;
  beforeEach(() => {
    e2eDir = mkdtempSync(path.join(tmpdir(), "hpt-sandbox-e2e-"));
  });
  afterEach(() => {
    rmSync(e2eDir, { recursive: true, force: true });
  });
  afterAll(() => {
    expect(leftovers()).toBe("");
  });

  const build = (
    files: { path: string; content: string }[],
    run: DockerRunner = defaultDockerRunner,
  ): Promise<BuildResult> =>
    buildProject(CHAT_ID, files, { run, buildsDir: e2eDir });

  it("builds a hello-world app offline with Tailwind, lucide-react and clsx", async () => {
    const result = await build([
      {
        path: "src/App.tsx",
        content: [
          'import clsx from "clsx";',
          'import { Heart } from "lucide-react";',
          'import { Title } from "./components/Title";',
          "export default function App() {",
          '  return <main className={clsx("p-4", "text-red-600")}><Title /><Heart /></main>;',
          "}",
          "",
        ].join("\n"),
      },
      {
        path: "src/components/Title.tsx",
        content:
          'export function Title(): JSX.Element { const n: number = "typed wrong"; return <h1 className="font-bold">Hello {n}</h1>; }\n',
      },
      { path: "public/robots.txt", content: "User-agent: *\n" },
    ]);
    if (!result.ok) {
      throw new Error(result.log);
    }
    const html = readFileSync(path.join(result.outDir, "index.html"), "utf8");
    expect(html).toContain('src="./assets/');
    expect(existsSync(path.join(result.outDir, "robots.txt"))).toBe(true);
    const assets = readdirSync(path.join(result.outDir, "assets"));
    const css = assets.find((a) => a.endsWith(".css")) ?? "";
    expect(
      readFileSync(path.join(result.outDir, "assets", css), "utf8"),
    ).toContain("text-red-600");
  }, 120_000);

  it("a syntax error returns ok:false and the log mentions the file", async () => {
    const result = await build([
      {
        path: "src/App.tsx",
        content: "export default function App() { return <h1>Hi</h1>; \n",
      },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.log).toContain("src/App.tsx");
  }, 120_000);

  it("a project without src/App.tsx fails with a readable log", async () => {
    const result = await build([
      { path: "src/Other.tsx", content: "export const x = 1;\n" },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.log).toContain("Could not resolve './App'");
  }, 120_000);

  it("a project with model-written src/main.tsx and src/index.css builds", async () => {
    const result = await build([
      {
        path: "src/App.tsx",
        content: [
          'import "./index.css";',
          "export default function App() {",
          '  return <h1 className="model-title text-blue-700">Hi</h1>;',
          "}",
          "",
        ].join("\n"),
      },
      {
        path: "src/main.tsx",
        content: [
          'import { createRoot } from "react-dom/client";',
          'import App from "./App";',
          'import "./index.css";',
          'createRoot(document.getElementById("root")!).render(<App />);',
          "",
        ].join("\n"),
      },
      {
        path: "src/index.css",
        content:
          '@import "tailwindcss";\n.model-title { letter-spacing: 3px; }\n',
      },
    ]);
    if (!result.ok) {
      throw new Error(result.log);
    }
    const html = readFileSync(path.join(result.outDir, "index.html"), "utf8");
    expect(html).toContain('src="./assets/');
    const assets = readdirSync(path.join(result.outDir, "assets"));
    const css = assets
      .filter((a) => a.endsWith(".css"))
      .map((a) => readFileSync(path.join(result.outDir, "assets", a), "utf8"))
      .join("\n");
    expect(css).toContain("letter-spacing");
    expect(css).toContain("text-blue-700");
  }, 120_000);

  it("a timeout stops and removes the running container", async () => {
    const result = await buildProject(CHAT_ID, HELLO, {
      buildsDir: e2eDir,
      timeoutMs: 300,
    });
    expect(result).toEqual({
      ok: false,
      log: expect.stringMatching(/timed out/),
    });
    expect(leftovers()).toBe("");
    expect(readdirSync(e2eDir)).toEqual([]);
  }, 60_000);

  it("the created container really has the sandbox limits and no mounts", async () => {
    let inspected: Record<string, any> | undefined;
    const run: DockerRunner = async (args, opts) => {
      const res = await defaultDockerRunner(args, opts);
      if (args[0] === "create" && res.code === 0) {
        const name = args[args.indexOf("--name") + 1] ?? "";
        const out = await defaultDockerRunner(["inspect", name]);
        inspected = (JSON.parse(out.stdout.toString()) as any[])[0];
      }
      return res;
    };
    const result = await build(HELLO, run);
    expect(result.ok).toBe(true);
    const host = inspected?.HostConfig;
    expect(host?.NetworkMode).toBe("none");
    expect(host?.Memory).toBe(512 * 1024 * 1024);
    expect(host?.MemorySwap).toBe(512 * 1024 * 1024);
    expect(host?.NanoCpus).toBe(1e9);
    expect(host?.PidsLimit).toBe(256);
    expect(host?.CapDrop).toEqual(["ALL"]);
    expect(host?.SecurityOpt).toEqual(["no-new-privileges"]);
    expect(host?.Privileged).toBe(false);
    expect(host?.Binds ?? []).toEqual([]);
    expect(inspected?.Mounts).toEqual([]);
    expect(inspected?.Config?.User).toBe("node");
    expect(inspected?.Config?.Labels?.["hpt-sandbox"]).toBe("1");
  }, 120_000);

  it("--network none really blocks DNS and egress from the image", async () => {
    const res = await defaultDockerRunner([
      "run",
      "--rm",
      "--network",
      "none",
      "--label",
      "hpt-sandbox=1",
      SANDBOX_IMAGE,
      "node",
      "-e",
      "fetch('http://example.com').then(()=>{console.log('REACHED');process.exit(0)},e=>{console.log('BLOCKED',e.cause?.code);process.exit(3)})",
    ]);
    expect(res.stdout.toString()).toContain("BLOCKED");
    expect(res.stdout.toString()).not.toContain("REACHED");
    expect(res.code).toBe(3);
  }, 60_000);
});
