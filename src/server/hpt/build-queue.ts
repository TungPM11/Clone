import "server-only";

import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { listFiles } from "@/server/db/queries/hpt-store";
import {
  type BuildResult,
  buildProject,
  type DockerRunner,
  defaultDockerRunner,
  type ProjectFile,
  SANDBOX_LABEL,
} from "./sandbox";
import { sourceHash } from "./source-hash";

/**
 * In-memory build queue.
 *
 * - `requestBuild` is debounced per chat (500 ms) and never throws.
 * - At most one build runs per process (FIFO of chats). A request while the
 *   chat is building marks it dirty: it is rebuilt once more afterwards.
 * - Only successful builds bump `version` and replace the served build; a
 *   failed build keeps the previous good build served.
 * - State is per process. After a restart `ensureBuilt` rebuilds from the
 *   stored files on the first preview request.
 */

export type BuildStatus = "idle" | "building" | "ready" | "failed";

export interface BuildState {
  status: BuildStatus;
  version: number;
  log?: string;
}

export const DEBOUNCE_MS = 500;
export const MAX_BUILD_LOG_CHARS = 8_000;
const SWEEP_TIMEOUT_MS = 30_000;

/** The single root for build output (shared by the queue and the preview). */
export function getBuildsRoot(): string {
  return path.resolve(process.env.HPT_DATA_DIR ?? ".hpt-data", "builds");
}

export interface BuildQueueDeps {
  build: (
    chatId: string,
    files: ProjectFile[],
    opts: { buildsDir: string },
  ) => Promise<BuildResult>;
  loadFiles: (chatId: string) => Promise<ProjectFile[]>;
  /** Docker CLI, used for the startup sweep of leftover containers. */
  run: DockerRunner;
  buildsDir: string;
  removeDir: (dir: string) => Promise<void>;
  debounceMs: number;
}

export interface BuildQueue {
  requestBuild(chatId: string): void;
  getBuildState(chatId: string): BuildState;
  ensureBuilt(chatId: string): Promise<void>;
  getServedBuildDir(chatId: string): string | null;
  /** Hashes of the files the served build was made from. */
  getServedSources(chatId: string): Record<string, string> | null;
  /** Drops the chat's queue state and removes its build output (best-effort). */
  forgetChat(chatId: string): Promise<void>;
}

interface Entry {
  status: BuildStatus;
  version: number;
  log?: string;
  goodDir: string | null;
  sources?: Record<string, string>;
  timer?: ReturnType<typeof setTimeout>;
  queued: boolean;
  running: boolean;
  dirty: boolean;
  forgotten: boolean;
  waiters: (() => void)[];
}

async function loadStoredFiles(chatId: string): Promise<ProjectFile[]> {
  const { files } = await listFiles(chatId);
  return files.map((file) => ({ path: file.path, content: file.content }));
}

export function createBuildQueue(
  overrides: Partial<BuildQueueDeps> = {},
): BuildQueue {
  const deps: BuildQueueDeps = {
    build: (chatId, files, opts) => buildProject(chatId, files, opts),
    loadFiles: loadStoredFiles,
    run: defaultDockerRunner,
    buildsDir: getBuildsRoot(),
    removeDir: (dir) => rm(dir, { recursive: true, force: true }),
    debounceMs: DEBOUNCE_MS,
    ...overrides,
  };
  const entries = new Map<string, Entry>();
  const fifo: string[] = [];
  let active = false;
  let sweep: Promise<void> | undefined;

  function entry(chatId: string): Entry {
    let current = entries.get(chatId);
    if (!current) {
      current = {
        status: "idle",
        version: 0,
        goodDir: null,
        queued: false,
        running: false,
        dirty: false,
        forgotten: false,
        waiters: [],
      };
      entries.set(chatId, current);
    }
    return current;
  }

  const isBusy = (e: Entry) =>
    e.timer !== undefined || e.queued || e.running || e.dirty;

  function settle(e: Entry) {
    if (isBusy(e)) {
      return;
    }
    const waiters = e.waiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }

  function enqueue(chatId: string) {
    const e = entry(chatId);
    e.status = "building";
    if (!e.queued) {
      e.queued = true;
      fifo.push(chatId);
    }
    pump();
  }

  function pump() {
    if (active) {
      return;
    }
    const next = fifo.shift();
    if (next === undefined) {
      return;
    }
    active = true;
    runBuild(next).finally(() => {
      active = false;
      pump();
    });
  }

  /**
   * Once per queue (= per process): remove containers a crash left behind.
   * A sweep that failed (e.g. Docker was not running yet) is retried before
   * the next build.
   */
  function sweepOnce(): Promise<void> {
    sweep ??= sweepContainers(deps.run).then((ok) => {
      if (!ok) {
        sweep = undefined;
      }
    });
    return sweep;
  }

  async function runBuild(chatId: string) {
    const e = entry(chatId);
    e.queued = false;
    e.running = true;
    e.dirty = false;
    try {
      await sweepOnce();
      let files: ProjectFile[];
      try {
        files = await deps.loadFiles(chatId);
      } catch (error) {
        console.error(
          `build-queue: could not load files for ${chatId}:`,
          error,
        );
        e.status = "failed";
        e.log =
          "The build could not start: the project files could not be read.";
        return;
      }
      if (files.length === 0) {
        e.status = e.goodDir ? "ready" : "idle";
        e.log = undefined;
        return;
      }
      const result = await deps.build(chatId, files, {
        buildsDir: deps.buildsDir,
      });
      if (result.ok) {
        e.goodDir = result.outDir;
        e.sources = Object.fromEntries(
          files.map((file) => [file.path, sourceHash(file.content)]),
        );
        e.version += 1;
        e.status = "ready";
        // Lists stored files the build left out, if any.
        e.log = optionalLog(result.log, deps.buildsDir);
        prune(chatId, result.outDir); // never rejects
      } else {
        e.status = "failed";
        e.log = cleanLog(result.log, deps.buildsDir);
      }
    } catch (error) {
      console.error(`build-queue: build for ${chatId} crashed:`, error);
      e.status = "failed";
      e.log = "The build could not run because of an internal error.";
    } finally {
      e.running = false;
      if (e.forgotten) {
        // The chat was deleted while this build ran: drop what it wrote.
        e.dirty = false;
        e.goodDir = null;
        await removeChatDir(chatId);
      } else if (e.dirty) {
        e.dirty = false;
        enqueue(chatId);
      }
      settle(e);
    }
  }

  /** Deletes every other build dir of the chat; never the served one. */
  async function prune(chatId: string, keep: string) {
    const chatDir = path.join(deps.buildsDir, chatId);
    try {
      const names = await readdir(chatDir);
      for (const name of names) {
        const dir = path.join(chatDir, name);
        const e = entries.get(chatId);
        if (dir === keep || dir === e?.goodDir || e?.running) {
          continue;
        }
        await deps.removeDir(dir).catch((error: unknown) => {
          console.warn(`build-queue: could not remove ${dir}:`, error);
        });
      }
    } catch (error) {
      console.warn(`build-queue: could not prune builds of ${chatId}:`, error);
    }
  }

  function requestBuild(chatId: string): void {
    try {
      const e = entry(chatId);
      e.status = "building";
      if (e.running) {
        e.dirty = true;
        return;
      }
      if (e.queued) {
        return; // files are read when the build starts
      }
      if (e.timer !== undefined) {
        clearTimeout(e.timer);
      }
      e.timer = setTimeout(() => {
        e.timer = undefined;
        enqueue(chatId);
      }, deps.debounceMs);
    } catch (error) {
      console.error(`build-queue: requestBuild(${chatId}) failed:`, error);
      const e = entries.get(chatId);
      if (e) {
        e.status = "failed";
        e.log = "The build could not be scheduled.";
      }
    }
  }

  function getBuildState(chatId: string): BuildState {
    const e = entries.get(chatId);
    if (!e) {
      return { status: "idle", version: 0 };
    }
    return e.log === undefined
      ? { status: e.status, version: e.version }
      : { status: e.status, version: e.version, log: e.log };
  }

  async function ensureBuilt(chatId: string): Promise<void> {
    const e = entry(chatId);
    if (e.goodDir) {
      return;
    }
    if (!isBusy(e)) {
      const files = await deps.loadFiles(chatId);
      if (files.length === 0 || e.goodDir) {
        return;
      }
      if (!isBusy(e)) {
        enqueue(chatId);
      }
    }
    await new Promise<void>((resolve) => {
      e.waiters.push(resolve);
      settle(e);
    });
  }

  async function removeChatDir(chatId: string): Promise<void> {
    const dir = path.join(deps.buildsDir, chatId);
    try {
      await deps.removeDir(dir);
    } catch (error) {
      console.warn(`build-queue: could not remove ${dir}:`, error);
    }
  }

  async function forgetChat(chatId: string): Promise<void> {
    const e = entries.get(chatId);
    if (e) {
      if (e.timer !== undefined) {
        clearTimeout(e.timer);
        e.timer = undefined;
      }
      const at = fifo.indexOf(chatId);
      if (at !== -1) {
        fifo.splice(at, 1);
      }
      e.queued = false;
      e.dirty = false;
      e.forgotten = true;
      e.goodDir = null;
      entries.delete(chatId);
      settle(e);
    }
    await removeChatDir(chatId);
  }

  function getServedBuildDir(chatId: string): string | null {
    return entries.get(chatId)?.goodDir ?? null;
  }

  function getServedSources(chatId: string): Record<string, string> | null {
    const e = entries.get(chatId);
    return e?.goodDir ? (e.sources ?? null) : null;
  }

  return {
    requestBuild,
    getBuildState,
    ensureBuilt,
    getServedBuildDir,
    getServedSources,
    forgetChat,
  };
}

/** Removes leftover sandbox containers; false when Docker could not be asked. */
async function sweepContainers(run: DockerRunner): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SWEEP_TIMEOUT_MS);
  try {
    const list = await run(
      ["ps", "-a", "-q", "--filter", `label=${SANDBOX_LABEL}`],
      { signal: controller.signal },
    );
    if (list.code !== 0) {
      console.warn(
        `build-queue: docker ps failed: ${list.stderr.toString("utf8").trim()}`,
      );
      return false;
    }
    const ids = list.stdout.toString("utf8").split(/\s+/).filter(Boolean);
    if (ids.length === 0) {
      return true;
    }
    const removed = await run(["rm", "-f", ...ids], {
      signal: controller.signal,
    });
    if (removed.code !== 0) {
      console.warn(
        `build-queue: docker rm -f failed: ${removed.stderr.toString("utf8").trim()}`,
      );
    }
    return true;
  } catch (error) {
    console.warn("build-queue: could not remove leftover sandboxes:", error);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function optionalLog(
  log: string | undefined,
  buildsDir: string,
): string | undefined {
  return log === undefined ? undefined : cleanLog(log, buildsDir);
}

/** Removes host paths and keeps the last MAX_BUILD_LOG_CHARS characters. */
function cleanLog(log: string, buildsDir: string): string {
  let text = String(log);
  const roots = new Set([
    buildsDir,
    buildsDir.replaceAll("\\", "/"),
    path.resolve(buildsDir),
  ]);
  for (const root of roots) {
    if (root) {
      text = text.replaceAll(root, "<builds>");
    }
  }
  if (text.length > MAX_BUILD_LOG_CHARS) {
    text = `…${text.slice(text.length - MAX_BUILD_LOG_CHARS + 1)}`;
  }
  return text;
}

// One queue per server process; survives dev-mode module reloads.
const globalForQueue = globalThis as typeof globalThis & {
  __hptBuildQueue?: BuildQueue;
};

function defaultQueue(): BuildQueue {
  globalForQueue.__hptBuildQueue ??= createBuildQueue();
  return globalForQueue.__hptBuildQueue;
}

export function requestBuild(chatId: string): void {
  try {
    defaultQueue().requestBuild(chatId);
  } catch (error) {
    console.error("build-queue: requestBuild failed:", error);
  }
}

export function getBuildState(chatId: string): BuildState {
  return defaultQueue().getBuildState(chatId);
}

export function ensureBuilt(chatId: string): Promise<void> {
  return defaultQueue().ensureBuilt(chatId);
}

export function getServedBuildDir(chatId: string): string | null {
  return defaultQueue().getServedBuildDir(chatId);
}

export function getServedSources(
  chatId: string,
): Record<string, string> | null {
  return defaultQueue().getServedSources(chatId);
}

export function forgetChat(chatId: string): Promise<void> {
  return defaultQueue()
    .forgetChat(chatId)
    .catch((error: unknown) => {
      console.warn("build-queue: forgetChat failed:", error);
    });
}
