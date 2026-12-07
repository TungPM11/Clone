import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  SecretUnreadableError,
} from "../secrets";

const originalSecret = process.env.AUTH_SECRET;

afterEach(() => {
  vi.unstubAllEnvs();
  if (originalSecret === undefined) {
    delete process.env.AUTH_SECRET;
  } else {
    process.env.AUTH_SECRET = originalSecret;
  }
});

function withSecret<T>(secret: string, fn: () => T): T {
  const previous = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = secret;
  try {
    return fn();
  } finally {
    if (previous === undefined) {
      delete process.env.AUTH_SECRET;
    } else {
      process.env.AUTH_SECRET = previous;
    }
  }
}

function flipBit(part: string): string {
  const buf = Buffer.from(part, "base64url");
  buf[0] = (buf[0] ?? 0) ^ 1;
  return buf.toString("base64url");
}

describe("secrets", () => {
  it("round-trips unicode and empty-ish values", () => {
    const values = [
      "",
      "   ",
      "x".repeat(16_384),
      "key 🔑 ünïcödé 日本語",
      "line1\nline2\r\nline3",
    ];
    for (const value of values) {
      expect(decryptSecret(encryptSecret(value))).toBe(value);
    }
  });

  it("two encryptions of the same value differ (random IV)", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  it("uses the v1.<iv>.<ciphertext>.<tag> format", () => {
    const parts = encryptSecret("abc").split(".");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("v1");
    expect(Buffer.from(parts[1] ?? "", "base64url")).toHaveLength(12);
    expect(Buffer.from(parts[2] ?? "", "base64url")).toHaveLength(3);
    expect(Buffer.from(parts[3] ?? "", "base64url")).toHaveLength(16);
  });

  it("a flipped bit in any part throws SecretUnreadableError", () => {
    const parts = encryptSecret("sensitive-value").split(".");
    for (const index of [1, 2, 3]) {
      const tampered = [...parts];
      tampered[index] = flipBit(parts[index] ?? "");
      expect(() => decryptSecret(tampered.join("."))).toThrow(
        SecretUnreadableError,
      );
    }
    for (const prefix of ["v2", "V1", "v0", "x1"]) {
      expect(() =>
        decryptSecret([prefix, ...parts.slice(1)].join(".")),
      ).toThrow(SecretUnreadableError);
    }
  });

  it("a token encrypted under another AUTH_SECRET throws SecretUnreadableError", () => {
    const token = withSecret("another-secret-value", () =>
      encryptSecret("hello"),
    );
    expect(() => decryptSecret(token)).toThrow(SecretUnreadableError);
    expect(withSecret("another-secret-value", () => decryptSecret(token))).toBe(
      "hello",
    );
  });

  it("an unknown version prefix throws SecretUnreadableError", () => {
    const [, ...rest] = encryptSecret("abc").split(".");
    expect(() => decryptSecret(["v9", ...rest].join("."))).toThrow(
      SecretUnreadableError,
    );
  });

  it("the plain value never appears in the token", () => {
    const plain = "DistinctivePlaintext-12345";
    const token = encryptSecret(plain);
    expect(token).not.toContain(plain);
    expect(token).not.toContain(Buffer.from(plain).toString("base64url"));
  });

  it("malformed tokens throw SecretUnreadableError", () => {
    const parts = encryptSecret("abc").split(".");
    const [v = "", iv = "", ct = "", tag = ""] = parts;
    const bad = [
      "",
      "v1",
      [v, iv, ct].join("."),
      [v, iv, ct, tag, "extra"].join("."),
      [v, "!!!!", ct, tag].join("."),
      [v, iv, "a b+/", tag].join("."),
      [v, iv, ct, tag.slice(0, -4)].join("."),
      [v, iv.slice(0, -4), ct, tag].join("."),
      [v, iv, ct, `${tag}==`].join("."),
      [v, iv, ct, ""].join("."),
    ];
    for (const token of bad) {
      expect(() => decryptSecret(token)).toThrow(SecretUnreadableError);
    }
    expect(() => decryptSecret(undefined as unknown as string)).toThrow(
      SecretUnreadableError,
    );
  });

  it("the error message never contains the token or the plaintext", () => {
    const plain = "DistinctivePlaintext-98765";
    const token = encryptSecret(plain);
    const tampered = `${token.slice(0, -2)}AA`;
    for (const input of [tampered, `${token}.junk`, "garbage"]) {
      try {
        decryptSecret(input);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(SecretUnreadableError);
        const message = (error as Error).message;
        expect(message).not.toContain(plain);
        expect(message).not.toContain(input);
        expect(message).not.toContain(process.env.AUTH_SECRET ?? "\u0000");
        expect(message).not.toContain(token.split(".")[1]);
      }
    }
  });

  it("encryptSecret rejects non-strings and over-long values", () => {
    expect(() => encryptSecret(123 as unknown as string)).toThrow(Error);
    expect(() => encryptSecret(null as unknown as string)).toThrow(Error);
    expect(() => encryptSecret("x".repeat(16_385))).toThrow(Error);
    expect(() => encryptSecret("x".repeat(16_384))).not.toThrow();
  });

  describe("AUTH_SECRET resolution per NODE_ENV", () => {
    const token = encryptSecret("abc");

    it.each([undefined, "staging", "production"])(
      "NODE_ENV=%s without AUTH_SECRET throws the configuration error",
      (env) => {
        vi.stubEnv("NODE_ENV", env);
        delete process.env.AUTH_SECRET;
        for (const run of [
          () => encryptSecret("abc"),
          () => decryptSecret(token),
        ]) {
          expect(run).toThrow("AUTH_SECRET is not set");
          expect(run).not.toThrow(SecretUnreadableError);
        }
      },
    );

    it.each(["", undefined, "   ", "\t\n"])(
      "an empty, whitespace-only or missing AUTH_SECRET is treated as missing (%j)",
      (value) => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("AUTH_SECRET", value);
        expect(() => encryptSecret("abc")).toThrow("AUTH_SECRET is not set");
      },
    );

    it.each(["development", "test"])(
      "NODE_ENV=%s without AUTH_SECRET uses the default",
      (env) => {
        vi.stubEnv("NODE_ENV", env);
        delete process.env.AUTH_SECRET;
        const token = encryptSecret("hello");
        expect(decryptSecret(token)).toBe("hello");
        // A whitespace-only secret is "missing" too: same default key.
        vi.stubEnv("AUTH_SECRET", "   ");
        expect(decryptSecret(token)).toBe("hello");
      },
    );

    it.each([undefined, "development", "test", "staging", "production"])(
      "an explicit AUTH_SECRET works under NODE_ENV=%s",
      (env) => {
        vi.stubEnv("NODE_ENV", env);
        process.env.AUTH_SECRET = "explicit-secret";
        expect(decryptSecret(encryptSecret("hello"))).toBe("hello");
      },
    );
  });

  it("the longest valid token decrypts; longer tokens are refused before parsing", () => {
    // 16 384 three-byte characters: the largest plaintext encryptSecret takes.
    const longest = encryptSecret("日".repeat(16_384));
    expect(longest.length).toBeLessThanOrEqual(66_000);
    expect(decryptSecret(longest)).toBe("日".repeat(16_384));

    const huge = `v1.${"A".repeat(1_000_000)}`;
    const split = vi.spyOn(String.prototype, "split");
    try {
      expect(() => decryptSecret(huge)).toThrow(SecretUnreadableError);
      expect(split).not.toHaveBeenCalled();
    } finally {
      split.mockRestore();
    }
  });
});
