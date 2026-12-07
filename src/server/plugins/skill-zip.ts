import "server-only";

import { Unzip, type UnzipFileInfo, UnzipInflate, unzipSync } from "fflate";
import {
  MAX_SKILL_CONTENT_BYTES,
  MAX_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_EXPANDED_BYTES,
} from "@/lib/plugins/rules";
import { HttpError } from "@/server/http/errors";

// Reads the one SKILL.md of an uploaded skill ZIP, entirely in memory.
//
// Two passes over the bytes, nothing is ever written to disk:
// 1. The central directory is listed with fflate's unzipSync and a filter
//    that always answers false, so no entry is inflated or even copied. The
//    filter enforces the entry count and the declared sizes (per entry and
//    in total) and picks the SKILL.md candidate by name.
// 2. Only that candidate is inflated, with fflate's streaming Unzip fed in
//    small slices: a running byte counter aborts as soon as the output
//    passes 100 KB, so an entry whose declared size lies (a zip bomb with
//    forged headers) never gets its full output allocated. Every other
//    entry is skipped without being inflated.

// The limits live in src/lib/plugins/rules.ts (shared with the client's
// pre-checks); re-exported here for the route handler and tests.
export { MAX_ZIP_BYTES, MAX_ZIP_ENTRIES, MAX_ZIP_EXPANDED_BYTES };

/**
 * Compressed bytes pushed per step. DEFLATE expands at most ~1032:1, so one
 * step can produce at most ~260 KB before the counter is checked.
 */
const PUSH_SLICE_BYTES = 256;

/** The archive cannot be used. Messages are fixed, never quote content. */
export class SkillZipError extends HttpError {
  constructor(message: string, status = 400) {
    super(status, message);
    this.name = "SkillZipError";
  }
}

const tooLarge = () =>
  new SkillZipError("The ZIP file is larger than 1 MB", 413);
const invalidZip = () => new SkillZipError("The file is not a valid ZIP");
const tooManyEntries = () =>
  new SkillZipError(`The ZIP has more than ${MAX_ZIP_ENTRIES} entries`);
const expandsTooMuch = () =>
  new SkillZipError("The ZIP expands to more than 5 MB");
const noSkill = () => new SkillZipError("The ZIP has no SKILL.md file");
const severalSkills = () =>
  new SkillZipError("The ZIP has more than one SKILL.md file");
const skillTooLarge = () => new SkillZipError("SKILL.md is larger than 100 KB");
const notText = () => new SkillZipError("SKILL.md is not valid UTF-8 text");

/**
 * Entries that must never be read: directories, absolute paths, drive
 * letters, backslashes, NUL, and empty, `.` or `..` path segments
 * (zip-slip). Such entries are ignored, never picked as the skill.
 */
function isUnsafeName(name: string): boolean {
  if (
    name.length === 0 ||
    name.endsWith("/") ||
    name.startsWith("/") ||
    /^[A-Za-z]:/.test(name) ||
    name.includes("\\") ||
    name.includes("\0")
  ) {
    return true;
  }
  return name
    .split("/")
    .some((segment) => segment === "" || segment === "." || segment === "..");
}

/** `SKILL.md` at the root or inside exactly one top-level folder. */
function isSkillCandidate(name: string): boolean {
  if (isUnsafeName(name)) {
    return false;
  }
  const parts = name.split("/");
  return (
    parts[parts.length - 1] === "SKILL.md" &&
    (parts.length === 1 || parts.length === 2)
  );
}

function listCandidate(zip: Uint8Array): UnzipFileInfo | null {
  const candidates: UnzipFileInfo[] = [];
  let entries = 0;
  let expanded = 0;
  // Errors thrown from the filter stop fflate at once; keep them typed.
  let failure: SkillZipError | null = null;
  try {
    unzipSync(zip, {
      filter(file) {
        entries += 1;
        if (entries > MAX_ZIP_ENTRIES) {
          failure = tooManyEntries();
        } else if (
          !Number.isSafeInteger(file.originalSize) ||
          file.originalSize < 0 ||
          file.originalSize > MAX_ZIP_EXPANDED_BYTES
        ) {
          failure = expandsTooMuch();
        } else {
          expanded += file.originalSize;
          if (expanded > MAX_ZIP_EXPANDED_BYTES) {
            failure = expandsTooMuch();
          }
        }
        if (failure) {
          throw failure;
        }
        if (isSkillCandidate(file.name)) {
          candidates.push({ ...file });
        }
        // Never inflate anything in this pass.
        return false;
      },
    });
  } catch {
    throw failure ?? invalidZip();
  }
  if (candidates.length > 1) {
    throw severalSkills();
  }
  return candidates[0] ?? null;
}

/**
 * Inflates only the entry named `name`, aborting past 100 KB of output.
 * Requires exactly one local entry with that name.
 */
function inflateCandidate(zip: Uint8Array, name: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  let produced = 0;
  let matches = 0;
  let done = false;
  let failure: SkillZipError | null = null;

  const unzipper = new Unzip((file) => {
    if (file.name !== name) {
      return; // not started: skipped without inflating
    }
    matches += 1;
    if (matches > 1) {
      failure ??= severalSkills();
      return;
    }
    if (file.compression !== 0 && file.compression !== 8) {
      failure ??= invalidZip();
      return;
    }
    file.ondata = (error, data, final) => {
      if (failure || done) {
        return;
      }
      if (error) {
        failure = invalidZip();
        return;
      }
      produced += data.length;
      if (produced > MAX_SKILL_CONTENT_BYTES) {
        failure = skillTooLarge();
        return;
      }
      chunks.push(data);
      if (final) {
        done = true;
      }
    };
    file.start();
  });
  unzipper.register(UnzipInflate);

  try {
    for (let offset = 0; offset < zip.length; offset += PUSH_SLICE_BYTES) {
      const end = Math.min(offset + PUSH_SLICE_BYTES, zip.length);
      unzipper.push(zip.subarray(offset, end), end === zip.length);
      if (failure || done) {
        break;
      }
    }
  } catch {
    failure ??= invalidZip();
  }
  if (failure) {
    throw failure;
  }
  if (!done || matches !== 1) {
    throw invalidZip();
  }
  return Buffer.concat(chunks);
}

/** Returns the text of the archive's single SKILL.md, or throws SkillZipError. */
export function extractSkillFromZip(zip: Uint8Array): { text: string } {
  if (zip.byteLength > MAX_ZIP_BYTES) {
    throw tooLarge();
  }
  // 22 bytes: the smallest possible archive (an empty end record).
  if (zip.byteLength < 22) {
    throw invalidZip();
  }
  const candidate = listCandidate(zip);
  if (!candidate) {
    throw noSkill();
  }
  if (candidate.originalSize > MAX_SKILL_CONTENT_BYTES) {
    throw skillTooLarge();
  }
  if (candidate.compression !== 0 && candidate.compression !== 8) {
    throw invalidZip();
  }
  const bytes = inflateCandidate(zip, candidate.name);

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw notText();
  }
  if (text.includes("\0")) {
    throw notText();
  }
  return { text };
}
