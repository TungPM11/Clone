import { describe, expect, it } from "vitest";
import {
  CONNECTOR_PROVIDERS,
  connectorHint,
  connectorState,
  validateConnectorToken,
} from "../lib/connectors";
import type { PublicConnection } from "../lib/types";

function conn(overrides: Partial<PublicConnection> = {}): PublicConnection {
  return {
    kind: "connector",
    catalogId: "github",
    name: "GitHub",
    config: { login: "octocat" },
    status: "connected",
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  };
}

describe("connectorState", () => {
  it("is none without a matching connector connection", () => {
    expect(connectorState([], "github")).toEqual({ state: "none" });
    expect(connectorState([conn({ catalogId: "figma" })], "github")).toEqual({
      state: "none",
    });
    // Same catalog id under another kind does not count.
    expect(connectorState([conn({ kind: "integration" })], "github")).toEqual({
      state: "none",
    });
  });

  it("is connected with the login", () => {
    expect(connectorState([conn()], "github")).toEqual({
      state: "connected",
      login: "octocat",
    });
  });

  it("omits an empty or missing login", () => {
    expect(connectorState([conn({ config: {} })], "github")).toEqual({
      state: "connected",
    });
    expect(connectorState([conn({ config: { login: "" } })], "github")).toEqual(
      { state: "connected" },
    );
  });

  it("passes the unreadable status through", () => {
    expect(connectorState([conn({ status: "unreadable" })], "github")).toEqual({
      state: "unreadable",
      login: "octocat",
    });
  });
});

describe("connector helpers", () => {
  it("knows the two providers in reference order", () => {
    expect(CONNECTOR_PROVIDERS).toEqual(["github", "figma"]);
  });

  it("names the service in the token hint", () => {
    expect(connectorHint("GitHub")).toBe(
      "Validated with GitHub, stored encrypted, never shown again",
    );
    expect(connectorHint("Figma")).toBe(
      "Validated with Figma, stored encrypted, never shown again",
    );
  });

  it("validates a token like the server (trimmed, printable ASCII)", () => {
    expect(validateConnectorToken("")).toBe("Enter a token");
    expect(validateConnectorToken("   ")).toBe("Enter a token");
    expect(validateConnectorToken("ghp_abc123")).toBeNull();
    expect(validateConnectorToken("  ghp_abc123 ")).toBeNull();
    expect(validateConnectorToken("ghp abc")).toBe(
      "The token contains invalid characters",
    );
    expect(validateConnectorToken("tökén")).toBe(
      "The token contains invalid characters",
    );
    expect(validateConnectorToken("x".repeat(4097))).toBe(
      "The token must be at most 4096 characters",
    );
  });
});
