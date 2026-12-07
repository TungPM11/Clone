import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

// Token format: `v1.<iv>.<ciphertext>.<tag>` (base64url parts), AES-256-GCM
// with a 12-byte random IV and a 16-byte tag. The key is HKDF-SHA256 of the
// app's AUTH_SECRET. The version prefix is bound as additional authenticated
// data so a token cannot be re-labelled.

const VERSION = "v1";
const HKDF_SALT = "hpt-plugin-secrets-salt";
const HKDF_INFO = "hpt-plugin-secrets-v1";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const MAX_PLAINTEXT_LENGTH = 16_384;
/**
 * Longest token decryptSecret parses: a 16 384-character plaintext of
 * 3-byte UTF-8 characters is 49 152 bytes, ~65 536 base64url characters,
 * plus the IV, tag, prefix and dots. Anything longer is not ours.
 */
const MAX_TOKEN_LENGTH = 66_000;
const DEV_DEFAULT_SECRET = "dev-secret-key-not-for-production";
const BASE64URL = /^[A-Za-z0-9_-]*$/;

export class SecretUnreadableError extends Error {
  constructor() {
    super("The stored secret could not be read. Please enter it again.");
    this.name = "SecretUnreadableError";
  }
}

let cachedKey: { secret: string; key: Buffer } | undefined;

function getKey(): Buffer {
  // Same rule as src/server/auth/auth.ts: the published default secret is
  // only acceptable in development (and test); anywhere else a missing
  // AUTH_SECRET is a configuration error, never a silent weak key. A
  // whitespace-only value counts as missing.
  const allowDefault =
    process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  const configured = process.env.AUTH_SECRET;
  const secret = configured?.trim()
    ? configured
    : allowDefault
      ? DEV_DEFAULT_SECRET
      : "";
  if (!secret) {
    throw new Error("AUTH_SECRET is not set");
  }
  if (cachedKey?.secret !== secret) {
    cachedKey = {
      secret,
      key: Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, HKDF_INFO, 32)),
    };
  }
  return cachedKey.key;
}

function decodePart(part: string): Buffer {
  if (!BASE64URL.test(part)) {
    throw new SecretUnreadableError();
  }
  const bytes = Buffer.from(part, "base64url");
  if (bytes.toString("base64url") !== part) {
    throw new SecretUnreadableError();
  }
  return bytes;
}

export function encryptSecret(plain: string): string {
  if (typeof plain !== "string") {
    throw new Error("Secret must be a string");
  }
  if (plain.length > MAX_PLAINTEXT_LENGTH) {
    throw new Error("Secret is too long");
  }
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: TAG_LENGTH,
  });
  cipher.setAAD(Buffer.from(VERSION));
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString("base64url"),
    ciphertext.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

export function decryptSecret(token: string): string {
  const key = getKey();
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) {
    throw new SecretUnreadableError();
  }
  const parts = token.split(".");
  const [version, ivPart, ciphertextPart, tagPart] = parts;
  if (
    parts.length !== 4 ||
    version !== VERSION ||
    ivPart === undefined ||
    ciphertextPart === undefined ||
    tagPart === undefined
  ) {
    throw new SecretUnreadableError();
  }
  const iv = decodePart(ivPart);
  const ciphertext = decodePart(ciphertextPart);
  const tag = decodePart(tagPart);
  if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
    throw new SecretUnreadableError();
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAAD(Buffer.from(VERSION));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new SecretUnreadableError();
  }
}
