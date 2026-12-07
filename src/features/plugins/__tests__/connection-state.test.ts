import { describe, expect, it } from "vitest";
import { MAX_SECRET_LENGTH } from "@/lib/plugins/rules";
import {
  connectionState,
  connectionStates,
  customMcpEntries,
  findConnection,
  validateHeaderName,
  validateHttpsUrl,
  validateSecret,
  validateServerName,
} from "../lib/connection-state";
import type { PublicConnection } from "../lib/types";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

function conn(overrides: Partial<PublicConnection> = {}): PublicConnection {
  return {
    kind: "integration",
    catalogId: "slack",
    name: "Slack",
    config: {},
    status: "connected",
    updatedAt: "2026-12-06T10:00:00.000Z",
    ...overrides,
  };
}

describe("connectionState", () => {
  it("matches by kind and catalogId", () => {
    expect(
      connectionState({ kind: "integration", id: "slack" }, [conn()]),
    ).toBe("connected");
  });

  it("is none for the same catalogId under another kind", () => {
    expect(connectionState({ kind: "mcp", id: "slack" }, [conn()])).toBe(
      "none",
    );
    expect(
      connectionState({ kind: "integration", id: "slack" }, [
        conn({ kind: "mcp" }),
        conn({ kind: "marketplace" }),
      ]),
    ).toBe("none");
  });

  it("is none for another catalogId of the same kind", () => {
    expect(
      connectionState({ kind: "integration", id: "github" }, [conn()]),
    ).toBe("none");
  });

  it("passes unreadable through", () => {
    expect(
      connectionState({ kind: "integration", id: "slack" }, [
        conn({ status: "unreadable" }),
      ]),
    ).toBe("unreadable");
  });

  it("is none for an empty list", () => {
    expect(connectionState({ kind: "integration", id: "slack" }, [])).toBe(
      "none",
    );
  });
});

describe("connectionStates", () => {
  it("maps one kind's catalog ids to their states", () => {
    const states = connectionStates("integration", [
      conn(),
      conn({ catalogId: "github", status: "unreadable" }),
      conn({ kind: "mcp", catalogId: "linear" }),
    ]);
    expect([...states]).toEqual([
      ["slack", "connected"],
      ["github", "unreadable"],
    ]);
    expect(connectionStates("marketplace", [conn()]).size).toBe(0);
  });
});

describe("findConnection", () => {
  it("returns the matching connection", () => {
    const target = conn({ kind: "mcp", catalogId: "linear", name: "Linear" });
    const list = [conn(), target, conn({ kind: "marketplace" })];
    expect(findConnection({ kind: "mcp", id: "linear" }, list)).toBe(target);
  });

  it("returns undefined when nothing matches", () => {
    expect(findConnection({ kind: "mcp", id: "slack" }, [conn()])).toBe(
      undefined,
    );
    expect(findConnection({ kind: "mcp", id: "slack" }, [])).toBe(undefined);
  });
});

describe("customMcpEntries", () => {
  const older = conn({
    kind: "mcp",
    catalogId: `custom-${UUID_A}`,
    name: "Older server",
    config: { url: "https://Older.example.com/mcp/v1?x=1" },
    updatedAt: "2026-12-01T00:00:00.000Z",
  });
  const newer = conn({
    kind: "mcp",
    catalogId: `custom-${UUID_B}`,
    name: "Newer server",
    config: { url: "https://newer.example.org:8443/sse", headerName: "X-Key" },
    updatedAt: "2026-12-05T00:00:00.000Z",
  });

  it("maps custom MCP connections to rows, newest first", () => {
    const rows = customMcpEntries([older, conn(), newer]);
    expect(rows.map((r) => r.id)).toEqual([
      `custom-${UUID_B}`,
      `custom-${UUID_A}`,
    ]);
    expect(rows[0]).toEqual({
      id: `custom-${UUID_B}`,
      kind: "mcp",
      name: "Newer server",
      description: "https://newer.example.org:8443",
      serviceKey: "",
      featured: false,
      logo: { light: null, dark: null },
    });
  });

  it("describes a row by the URL's origin only", () => {
    const [row] = customMcpEntries([older]);
    expect(row?.description).toBe("https://older.example.com");
  });

  it("ignores non-custom ids and non-mcp kinds", () => {
    expect(
      customMcpEntries([
        conn({ kind: "mcp", catalogId: "linear" }),
        conn({ kind: "mcp", catalogId: "custom-notauuid" }),
        conn({ kind: "integration", catalogId: `custom-${UUID_A}` }),
      ]),
    ).toEqual([]);
  });

  it("uses an empty description when the stored URL is missing or invalid", () => {
    const rows = customMcpEntries([
      conn({ kind: "mcp", catalogId: `custom-${UUID_A}`, config: {} }),
      conn({
        kind: "mcp",
        catalogId: `custom-${UUID_B}`,
        config: { url: "not a url" },
      }),
    ]);
    expect(rows.map((r) => r.description)).toEqual(["", ""]);
  });
});

describe("validateSecret", () => {
  it("accepts a normal secret", () => {
    expect(validateSecret("test-secret-abc123")).toBeNull();
    expect(validateSecret("  padded  ")).toBeNull();
  });

  it("rejects empty and whitespace-only values", () => {
    expect(validateSecret("")).toMatch(/enter/i);
    expect(validateSecret("   ")).toMatch(/enter/i);
    expect(validateSecret("\t\n")).toMatch(/enter/i);
  });

  it("allows exactly 4096 characters and rejects 4097", () => {
    expect(MAX_SECRET_LENGTH).toBe(4096);
    expect(validateSecret("a".repeat(4096))).toBeNull();
    expect(validateSecret("a".repeat(4097))).toMatch(/4096/);
  });
});

describe("validateHttpsUrl", () => {
  const opts = { allowPrivate: false } as const;

  it("accepts public https URLs, including uppercase hosts", () => {
    expect(validateHttpsUrl("https://example.com", opts)).toBeNull();
    expect(validateHttpsUrl("https://api.example.com/v1?x=1", opts)).toBeNull();
    expect(validateHttpsUrl("https://EXAMPLE.COM/MCP", opts)).toBeNull();
    expect(validateHttpsUrl("  https://example.com  ", opts)).toBeNull();
    expect(validateHttpsUrl("https://8.8.8.8", opts)).toBeNull();
  });

  it("requires a value that parses", () => {
    expect(validateHttpsUrl("", opts)).toMatch(/url/i);
    expect(validateHttpsUrl("   ", opts)).toMatch(/url/i);
    expect(validateHttpsUrl("example.com", opts)).toMatch(/valid url/i);
  });

  it("requires https", () => {
    expect(validateHttpsUrl("http://x", opts)).toMatch(/https:\/\//);
    expect(validateHttpsUrl("http://example.com", opts)).toMatch(/https:\/\//);
    expect(validateHttpsUrl("ftp://example.com", opts)).toMatch(/https:\/\//);
  });

  it("rejects credentials and fragments", () => {
    expect(validateHttpsUrl("https://user:pw@example.com", opts)).toMatch(
      /credentials/,
    );
    expect(validateHttpsUrl("https://user@example.com", opts)).toMatch(
      /credentials/,
    );
    expect(validateHttpsUrl("https://example.com/#x", opts)).toMatch(
      /fragment/,
    );
    expect(validateHttpsUrl("https://example.com#", opts)).toMatch(/fragment/);
  });

  it("rejects private, loopback and local hosts", () => {
    for (const url of [
      "https://localhost",
      "https://LOCALHOST:3000",
      "https://localhost.",
      "https://app.localhost",
      "https://printer.local",
      "https://db.internal",
      "https://intranet",
      "https://127.0.0.1",
      "https://127.1.2.3",
      "https://2130706433",
      "https://[::1]",
      "https://[::]",
      "https://[fd00::1]",
      "https://[fe80::1]",
      "https://[::ffff:127.0.0.1]",
      "https://10.0.0.1",
      "https://172.16.0.1",
      "https://172.31.255.255",
      "https://192.168.1.1",
      "https://169.254.169.254",
      "https://100.64.0.1",
      "https://0.0.0.0",
      "https://255.255.255.255",
    ]) {
      expect(validateHttpsUrl(url, opts), url).toMatch(/private or local/);
    }
  });

  it("does not flag neighbors of private ranges", () => {
    expect(validateHttpsUrl("https://172.32.0.1", opts)).toBeNull();
    expect(validateHttpsUrl("https://11.0.0.1", opts)).toBeNull();
    expect(validateHttpsUrl("https://localhost.example.com", opts)).toBeNull();
  });

  it("allowPrivate skips the host rule only", () => {
    expect(
      validateHttpsUrl("https://localhost", { allowPrivate: true }),
    ).toBeNull();
    expect(
      validateHttpsUrl("http://localhost", { allowPrivate: true }),
    ).toMatch(/https:\/\//);
  });
});

describe("validateHeaderName", () => {
  it("accepts letters, digits and dashes up to 64 characters", () => {
    expect(validateHeaderName("Authorization")).toBeNull();
    expect(validateHeaderName("X-Api-Key-2")).toBeNull();
    expect(validateHeaderName("a".repeat(64))).toBeNull();
  });

  it("rejects empty, spaces, colons, unicode and 65 characters", () => {
    for (const value of [
      "",
      "X Api Key",
      " X-Key",
      "X-Key:",
      "Authorization: Bearer",
      "X-Clé",
      "X_Key",
      "a".repeat(65),
    ]) {
      expect(validateHeaderName(value), value).toMatch(/letters, digits/);
    }
  });
});

describe("validateServerName", () => {
  it("accepts a trimmed name of 1-80 characters", () => {
    expect(validateServerName("My server")).toBeNull();
    expect(validateServerName("a".repeat(80))).toBeNull();
  });

  it("rejects empty, too long and control characters", () => {
    expect(validateServerName("   ")).toMatch(/enter/i);
    expect(validateServerName("a".repeat(81))).toMatch(/80/);
    expect(validateServerName("bad\u0000name")).toMatch(/invalid/);
  });
});
