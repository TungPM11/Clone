import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type BuildQueueDeps,
  createBuildQueue,
  getBuildsRoot,
  MAX_BUILD_LOG_CHARS,
} from "../build-queue";
import type { BuildResult, DockerRunner, ProjectFile } from "../sandbox";
import { sourceHash } from "../source-hash";

const A = "0b6f1c3e-8a2d-4f5e-9c7b-1d2e3f4a5b6c";
const B = "1c7a2d4f-9b3e-4a6f-8d8c-2e3f4a5b6c7d";
const FILES: ProjectFile[] = [{ path: "src/App.tsx", content: "x" }];

type Deferred = {
  chatId: string;
  resolve: (result: BuildResult) => void;
};

let buildsDir: string;
let counter = 0;

beforeEach(() => {
  vi.useFakeTimers();
  buildsDir = mkdtempSync(path.join(tmpdir(), "hpt-queue-test-"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(buildsDir, { recursive: true, force: true });
});

/** Lets queued promise chains (sweep -> load -> build) settle. */
async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

async function flush() {
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

/** Writes a fake build output dir like the sandbox does. */
function makeOutDir(chatId: string): string {
  counter += 1;
  const dir = path.join(buildsDir, chatId, `build-${counter}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "index.html"), `<p>${counter}</p>`);
  return dir;
}

/** A build fn whose builds stay running until the test resolves them. */
function manualBuilds() {
  const pending: Deferred[] = [];
  let running = 0;
  let maxRunning = 0;
  const build = vi.fn(
    (chatId: string) =>
      new Promise<BuildResult>((resolve) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        pending.push({
          chatId,
          resolve: (result) => {
            running -= 1;
            resolve(result);
          },
        });
      }),
  );
  return {
    build,
    pending,
    maxRunning: () => maxRunning,
    succeed: async (index = 0) => {
      const item = pending.splice(index, 1)[0];
      if (!item) {
        throw new Error("no pending build");
      }
      item.resolve({ ok: true, outDir: makeOutDir(item.chatId) });
      await flush();
    },
    fail: async (log: string, index = 0) => {
      const item = pending.splice(index, 1)[0];
      if (!item) {
        throw new Error("no pending build");
      }
      item.resolve({ ok: false, log });
      await flush();
    },
  };
}

const okRunner: DockerRunner = async () => ({
  code: 0,
  stdout: Buffer.alloc(0),
  stderr: Buffer.alloc(0),
});

function queueWith(deps: Partial<BuildQueueDeps>) {
  return createBuildQueue({
    buildsDir,
    loadFiles: async () => FILES,
    run: okRunner,
    ...deps,
  });
}

describe("build queue", () => {
  it("keeps the source hashes of the served build only", async () => {
    const builds = manualBuilds();
    let content = "x";
    const queue = queueWith({
      build: builds.build,
      loadFiles: async () => [{ path: "src/App.tsx", content }],
    });
    expect(queue.getServedSources(A)).toBeNull();
    queue.requestBuild(A);
    await advance(500);
    await builds.succeed();
    const first = { "src/App.tsx": sourceHash("x") };
    expect(queue.getServedSources(A)).toEqual(first);

    content = "y";
    queue.requestBuild(A);
    await advance(500);
    await builds.fail("boom");
    expect(queue.getServedSources(A)).toEqual(first);
  });

  it("coalesces rapid requestBuild calls into one build", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    for (let i = 0; i < 5; i++) {
      queue.requestBuild(A);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(builds.build).not.toHaveBeenCalled();
    expect(queue.getBuildState(A).status).toBe("building");

    await advance(400);
    expect(builds.build).toHaveBeenCalledTimes(1);
    expect(builds.build).toHaveBeenCalledWith(A, FILES, { buildsDir });

    await builds.succeed();
    expect(builds.build).toHaveBeenCalledTimes(1);
    expect(queue.getBuildState(A)).toEqual({ status: "ready", version: 1 });
  });

  it("runs at most one build globally even for two chats", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    queue.requestBuild(A);
    queue.requestBuild(B);
    await advance(500);
    expect(builds.build).toHaveBeenCalledTimes(1);
    expect(builds.pending[0]?.chatId).toBe(A);
    expect(queue.getBuildState(B).status).toBe("building");

    await builds.succeed();
    expect(builds.build).toHaveBeenCalledTimes(2);
    expect(builds.pending[0]?.chatId).toBe(B);
    await builds.succeed();

    expect(builds.maxRunning()).toBe(1);
    expect(queue.getBuildState(A).status).toBe("ready");
    expect(queue.getBuildState(B).status).toBe("ready");
  });

  it("a request while the chat is building rebuilds it exactly once more afterwards", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    queue.requestBuild(A);
    await advance(500);
    expect(builds.build).toHaveBeenCalledTimes(1);

    queue.requestBuild(A);
    queue.requestBuild(A);
    await advance(1000);
    expect(builds.build).toHaveBeenCalledTimes(1);

    await builds.succeed();
    expect(queue.getBuildState(A).status).toBe("building");
    await advance(1000);
    expect(builds.build).toHaveBeenCalledTimes(2);
    await builds.succeed();
    await advance(1000);
    expect(builds.build).toHaveBeenCalledTimes(2);
    expect(queue.getBuildState(A)).toEqual({ status: "ready", version: 2 });
  });

  it("a failed build keeps the previous good version served", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    queue.requestBuild(A);
    await advance(500);
    await builds.succeed();
    const good = queue.getServedBuildDir(A);
    expect(good).not.toBeNull();

    queue.requestBuild(A);
    await advance(500);
    // Still served while the next build runs.
    expect(queue.getServedBuildDir(A)).toBe(good);
    await builds.fail("src/App.tsx: Unexpected token");

    expect(queue.getBuildState(A)).toEqual({
      status: "failed",
      version: 1,
      log: "src/App.tsx: Unexpected token",
    });
    expect(queue.getServedBuildDir(A)).toBe(good);
    expect(existsSync(path.join(good ?? "", "index.html"))).toBe(true);
  });

  it("version increases only on successful builds", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });
    expect(queue.getBuildState(A)).toEqual({ status: "idle", version: 0 });

    const cycle = async (ok: boolean) => {
      queue.requestBuild(A);
      await advance(500);
      await (ok ? builds.succeed() : builds.fail("boom"));
      return queue.getBuildState(A).version;
    };

    expect(await cycle(false)).toBe(0);
    expect(await cycle(true)).toBe(1);
    expect(await cycle(false)).toBe(1);
    expect(await cycle(true)).toBe(2);
    expect(await cycle(true)).toBe(3);
  });

  it("prunes the previous good build only after the new one is in place", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    queue.requestBuild(A);
    await advance(500);
    await builds.succeed();
    const first = queue.getServedBuildDir(A) ?? "";

    queue.requestBuild(A);
    await advance(500);
    expect(existsSync(first)).toBe(true);
    await builds.succeed();

    const second = queue.getServedBuildDir(A) ?? "";
    expect(second).not.toBe(first);
    expect(existsSync(second)).toBe(true);
    await vi.waitFor(() => expect(existsSync(first)).toBe(false));
  });

  it("a failing prune is logged, not thrown, and keeps the new build served", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const builds = manualBuilds();
    const queue = queueWith({
      build: builds.build,
      removeDir: async () => {
        throw new Error("EBUSY");
      },
    });

    for (let i = 0; i < 2; i++) {
      queue.requestBuild(A);
      await advance(500);
      await builds.succeed();
    }
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(queue.getBuildState(A)).toEqual({ status: "ready", version: 2 });
    expect(queue.getServedBuildDir(A)).not.toBeNull();
  });

  it("requestBuild never throws: a loader error is recorded as failed", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const build = vi.fn();
    const queue = queueWith({
      build,
      loadFiles: async () => {
        throw new Error("db down");
      },
    });

    expect(() => queue.requestBuild(A)).not.toThrow();
    await advance(500);
    expect(build).not.toHaveBeenCalled();
    expect(queue.getBuildState(A).status).toBe("failed");
    expect(queue.getBuildState(A).log).toMatch(/could not start/i);
    expect(error).toHaveBeenCalled();
  });

  it("strips the builds dir from the log and caps its length", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    queue.requestBuild(A);
    await advance(500);
    const absolute = path.join(buildsDir, A, "x", "index.js");
    await builds.fail(`error in ${absolute}\n${"y".repeat(20_000)}\nlast line`);

    const log = queue.getBuildState(A).log ?? "";
    expect(log).not.toContain(buildsDir);
    expect(log.length).toBeLessThanOrEqual(MAX_BUILD_LOG_CHARS);
    expect(log.endsWith("last line")).toBe(true);
  });

  it("removes leftover sandbox containers once per process, before the first build", async () => {
    const calls: string[][] = [];
    const run: DockerRunner = async (args) => {
      calls.push(args);
      return {
        code: 0,
        stdout: Buffer.from(args[0] === "ps" ? "abc\ndef\n" : ""),
        stderr: Buffer.alloc(0),
      };
    };
    const builds = manualBuilds();
    builds.build.mockImplementation(async (chatId: string) => {
      expect(calls.length).toBe(2);
      return { ok: true, outDir: makeOutDir(chatId) };
    });
    const queue = queueWith({ build: builds.build, run });

    queue.requestBuild(A);
    await advance(500);
    queue.requestBuild(B);
    await advance(500);

    expect(builds.build).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([
      ["ps", "-a", "-q", "--filter", "label=hpt-sandbox=1"],
      ["rm", "-f", "abc", "def"],
    ]);
  });

  it("a failing startup sweep is logged and does not block the build", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const builds = manualBuilds();
    const queue = queueWith({
      build: builds.build,
      run: async () => {
        throw new Error("docker not found");
      },
    });

    queue.requestBuild(A);
    await advance(500);
    expect(builds.build).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });

  it("a failed startup sweep is retried before the next build, a good one is not", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let dockerUp = false;
    const calls: string[][] = [];
    const run: DockerRunner = async (args) => {
      calls.push(args);
      if (!dockerUp) {
        throw new Error("spawn docker ENOENT");
      }
      return { code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    };
    const builds = manualBuilds();
    builds.build.mockImplementation(async (chatId: string) => ({
      ok: true,
      outDir: makeOutDir(chatId),
    }));
    const queue = queueWith({ build: builds.build, run });

    queue.requestBuild(A);
    await advance(500);
    expect(calls).toHaveLength(1);

    dockerUp = true;
    queue.requestBuild(A);
    await advance(500);
    expect(calls).toHaveLength(2);

    queue.requestBuild(A);
    await advance(500);
    expect(calls).toHaveLength(2);
    expect(builds.build).toHaveBeenCalledTimes(3);
  });

  it("keeps the log of a successful build that skipped stored files", async () => {
    const builds = manualBuilds();
    builds.build.mockImplementation(async (chatId: string) => ({
      ok: true,
      outDir: makeOutDir(chatId),
      log: "Skipped 1 file(s): package.json",
    }));
    const queue = queueWith({ build: builds.build });

    queue.requestBuild(A);
    await advance(500);
    expect(queue.getBuildState(A)).toEqual({
      status: "ready",
      version: 1,
      log: "Skipped 1 file(s): package.json",
    });
  });

  it("ensureBuilt builds from stored files when there is no good build", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });

    const done = queue.ensureBuilt(A);
    await flush();
    expect(builds.build).toHaveBeenCalledTimes(1);
    expect(queue.getBuildState(A).status).toBe("building");
    await builds.succeed();
    await done;
    expect(queue.getBuildState(A)).toEqual({ status: "ready", version: 1 });

    // Already built: nothing to do.
    await queue.ensureBuilt(A);
    expect(builds.build).toHaveBeenCalledTimes(1);
  });

  it("ensureBuilt with no stored files stays idle and builds nothing", async () => {
    const build = vi.fn();
    const queue = queueWith({ build, loadFiles: async () => [] });

    await queue.ensureBuilt(A);
    expect(build).not.toHaveBeenCalled();
    expect(queue.getBuildState(A)).toEqual({ status: "idle", version: 0 });
    expect(queue.getServedBuildDir(A)).toBeNull();
  });
});

describe("forgetChat", () => {
  it("drops state, cancels a pending build and removes the build output", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });
    queue.requestBuild(A);
    await advance(600);
    await builds.succeed();
    const dir = queue.getServedBuildDir(A) as string;
    expect(existsSync(dir)).toBe(true);

    queue.requestBuild(A); // debounce timer pending
    await queue.forgetChat(A);
    await advance(1000);

    expect(builds.build).toHaveBeenCalledTimes(1);
    expect(existsSync(path.join(buildsDir, A))).toBe(false);
    expect(queue.getBuildState(A)).toEqual({ status: "idle", version: 0 });
    expect(queue.getServedBuildDir(A)).toBeNull();
  });

  it("does not touch other chats and never throws", async () => {
    const builds = manualBuilds();
    const removeDir = vi.fn().mockRejectedValue(new Error("EBUSY"));
    const queue = queueWith({ build: builds.build, removeDir });
    queue.requestBuild(B);
    await advance(600);
    await builds.succeed();

    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(queue.forgetChat(A)).resolves.toBeUndefined();
    expect(queue.getBuildState(B).status).toBe("ready");
    expect(queue.getServedBuildDir(B)).not.toBeNull();
  });

  it("removes output written by a build that was running when the chat was forgotten", async () => {
    const builds = manualBuilds();
    const queue = queueWith({ build: builds.build });
    queue.requestBuild(A);
    await advance(600);
    await queue.forgetChat(A);
    await builds.succeed();

    await vi.waitFor(() =>
      expect(existsSync(path.join(buildsDir, A))).toBe(false),
    );
    expect(queue.getServedBuildDir(A)).toBeNull();
  });
});

describe("getBuildsRoot", () => {
  it("resolves builds under HPT_DATA_DIR or .hpt-data", () => {
    vi.stubEnv("HPT_DATA_DIR", path.join(buildsDir, "data"));
    expect(getBuildsRoot()).toBe(path.join(buildsDir, "data", "builds"));
    vi.stubEnv("HPT_DATA_DIR", undefined);
    expect(getBuildsRoot()).toBe(path.resolve(".hpt-data", "builds"));
    vi.unstubAllEnvs();
  });
});
