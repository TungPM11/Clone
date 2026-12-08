import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONNECTOR_TOKEN,
  CUSTOM_MCP_ID,
  ENV_NAME,
  HEADER_NAME,
  httpsUrlProblem,
  isPrivateHost,
  MAX_ENV_NAME_LENGTH,
  MAX_SKILL_CONTENT_BYTES,
  utf8ByteLength,
} from "../rules";

// The client pre-checks and the server schemas both call this module, so
// these tables pin the verdicts of both sides at once.

/** The hostname as the browser / Node URL parser hands it to the rule. */
const hostOf = (url: string) => new URL(url).hostname;

describe("isPrivateHost", () => {
  it.each([
    // names
    "https://localhost",
    "https://LOCALHOST:3000",
    "https://localhost.",
    "https://localhost..",
    "https://localhost...",
    "https://app.localhost",
    "https://app.localhost..",
    "https://printer.local",
    "https://printer.local.",
    "https://db.internal",
    "https://intranet",
    "https://intranet..",
    // IPv4, including forms the URL parser normalizes
    "https://127.0.0.1",
    "https://127.0.0.1.",
    "https://127.0.0.1..",
    "https://127.1.2.3",
    "https://2130706433",
    "https://0x7f.1",
    "https://0x7f.1..",
    "https://0.0.0.0",
    "https://10.0.0.1",
    "https://100.64.0.1",
    "https://100.127.255.255",
    "https://169.254.169.254",
    "https://172.16.0.1",
    "https://172.31.255.255",
    "https://192.0.0.1",
    "https://192.0.0.255",
    "https://192.168.1.1",
    "https://198.18.0.1",
    "https://198.19.255.255",
    "https://224.0.0.1",
    "https://239.255.255.255",
    "https://240.0.0.1",
    "https://255.255.255.255",
    // IPv6
    "https://[::]",
    "https://[::1]",
    "https://[0:0:0:0:0:0:0:1]",
    "https://[::127.0.0.1]",
    "https://[::7f00:1]",
    "https://[::8.8.8.8]",
    "https://[::ffff:127.0.0.1]",
    "https://[::ffff:8.8.8.8]",
    "https://[64:ff9b::127.0.0.1]",
    "https://[64:ff9b::7f00:1]",
    "https://[64:ff9b::8.8.8.8]",
    "https://[64:ff9b:1::1]",
    "https://[fc00::1]",
    "https://[fd00::1]",
    "https://[fe80::1]",
    "https://[febf::1]",
    "https://[fec0::1]",
    "https://[ff02::1]",
    "https://[::ffff:0:127.0.0.1]",
    "https://[2002:7f00:1::]",
    "https://[2001:0:4136:e378::1]",
  ])("%s is private", (url) => {
    expect(isPrivateHost(hostOf(url))).toBe(true);
  });

  it.each([
    "https://example.com",
    "https://example.com.",
    "https://EXAMPLE.COM",
    "https://localhost.example.com",
    "https://local.example.com",
    "https://8.8.8.8",
    "https://11.0.0.1",
    "https://100.63.255.255",
    "https://100.128.0.1",
    "https://172.15.255.255",
    "https://172.32.0.1",
    "https://192.0.1.1",
    "https://192.167.255.255",
    "https://192.169.0.1",
    "https://198.17.255.255",
    "https://198.20.0.1",
    "https://223.255.255.255",
    "https://[2001:4860:4860::8888]",
    "https://[2606:4700::1111]",
    "https://[64:ff9b:2::1]",
    "https://[fbff::1]",
    "https://[fe00::1]",
  ])("%s is public", (url) => {
    expect(isPrivateHost(hostOf(url))).toBe(false);
  });

  it("handles raw (non-normalized) hostnames too", () => {
    expect(isPrivateHost("[::ffff:127.0.0.1]")).toBe(true);
    expect(isPrivateHost("[::127.0.0.1]")).toBe(true);
    expect(isPrivateHost("LOCALHOST..")).toBe(true);
    expect(isPrivateHost("...")).toBe(true);
    expect(isPrivateHost("[not-an-address]")).toBe(true);
    expect(isPrivateHost("[2001:db8::1]")).toBe(false);
  });
});

describe("httpsUrlProblem", () => {
  it.each([
    ["https://example.com", null],
    ["  https://example.com/v1?x=1  ", null],
    ["https://EXAMPLE.COM/MCP", null],
    ["", "missing"],
    ["   ", "missing"],
    ["example.com", "invalid"],
    ["not a url", "invalid"],
    ["http://example.com", "not-https"],
    ["ftp://example.com", "not-https"],
    ["javascript:alert(1)", "not-https"],
    ["https://user:pw@example.com", "credentials"],
    ["https://user@example.com", "credentials"],
    ["https://example.com/#x", "fragment"],
    ["https://example.com#", "fragment"],
    ["https://localhost..", "private"],
    ["https://[::7f00:1]", "private"],
  ] as const)("%j -> %s", (url, problem) => {
    expect(httpsUrlProblem(url)).toBe(problem);
  });

  it("allowPrivate skips the host rule only", () => {
    expect(httpsUrlProblem("https://localhost", { allowPrivate: true })).toBe(
      null,
    );
    expect(httpsUrlProblem("http://localhost", { allowPrivate: true })).toBe(
      "not-https",
    );
  });
});

describe("name and token rules", () => {
  it("env names", () => {
    for (const ok of ["_", "A", "a1", "Token", "a".repeat(128)]) {
      expect(ENV_NAME.test(ok), ok).toBe(true);
    }
    for (const bad of ["", "1a", "a-b", "a b", "caf\u00e9", "a".repeat(129)]) {
      expect(ENV_NAME.test(bad), bad).toBe(false);
    }
    expect(MAX_ENV_NAME_LENGTH).toBe(128);
  });

  it("header names", () => {
    expect(HEADER_NAME.test("X-Api-Key")).toBe(true);
    expect(HEADER_NAME.test("h".repeat(64))).toBe(true);
    for (const bad of ["", "X Api", "X:", "h".repeat(65), "\u00e9"]) {
      expect(HEADER_NAME.test(bad), bad).toBe(false);
    }
  });

  it("custom MCP ids", () => {
    expect(
      CUSTOM_MCP_ID.test("custom-123e4567-e89b-12d3-a456-426614174000"),
    ).toBe(true);
    expect(CUSTOM_MCP_ID.test("custom-short")).toBe(false);
    expect(CUSTOM_MCP_ID.test("slack")).toBe(false);
  });

  it("connector tokens are printable ASCII without spaces", () => {
    expect(CONNECTOR_TOKEN.test("ghp_abc123")).toBe(true);
    expect(CONNECTOR_TOKEN.test("a b")).toBe(false);
    expect(CONNECTOR_TOKEN.test("t\u00f6ken")).toBe(false);
  });

  it("utf8ByteLength counts bytes", () => {
    expect(utf8ByteLength("abc")).toBe(3);
    expect(utf8ByteLength("\u00e9")).toBe(2);
    expect(utf8ByteLength("\u{1f600}")).toBe(4);
    expect(utf8ByteLength("x".repeat(MAX_SKILL_CONTENT_BYTES))).toBe(102_400);
  });
});

describe("isomorphic module", () => {
  it("imports nothing (no server-only, no node: APIs)", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../rules.ts", import.meta.url)),
      "utf8",
    );
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/require\(/);
  });
});
