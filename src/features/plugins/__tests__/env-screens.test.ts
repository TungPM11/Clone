import { describe, expect, it } from "vitest";
import { MAX_ENV_VALUE_LENGTH } from "@/lib/plugins/rules";
import {
  envScreenFor,
  NPM_VARIABLES,
  splitEnvVars,
  validateEnvName,
  validateEnvValue,
} from "../lib/env-screens";
import type { PublicEnvVar } from "../lib/types";

function variable(name: string): PublicEnvVar {
  return {
    name,
    scope: name === "NPM_TOKEN" || name === "NPM_RC" ? "npm" : "general",
    updatedAt: "2026-12-07T00:00:00.000Z",
    masked: "********",
    status: "set",
  };
}

describe("envScreenFor", () => {
  it("routes exactly NPM_TOKEN and NPM_RC to the npm screen", () => {
    expect(envScreenFor("NPM_TOKEN")).toBe("npm");
    expect(envScreenFor("NPM_RC")).toBe("npm");
  });

  it("is case- and whitespace-sensitive", () => {
    expect(envScreenFor("npm_token")).toBe("general");
    expect(envScreenFor(" NPM_TOKEN")).toBe("general");
    expect(envScreenFor("NPM_TOKEN2")).toBe("general");
    expect(envScreenFor("FOO")).toBe("general");
  });

  it("lists the npm variables in order", () => {
    expect(NPM_VARIABLES).toEqual(["NPM_TOKEN", "NPM_RC"]);
  });
});

describe("validateEnvName", () => {
  it("accepts names matching the server rule", () => {
    for (const name of ["FOO", "_x", "a1_B2", "A".repeat(128), "NPM_TOKEN"]) {
      expect(validateEnvName(name)).toBeNull();
    }
  });

  it("asks for a name when empty", () => {
    expect(validateEnvName("")).toBe("Enter a name");
  });

  it("rejects a leading digit", () => {
    expect(validateEnvName("1abc")).toBe(
      "The name must start with a letter or underscore",
    );
  });

  it("rejects dashes, spaces, unicode and a trailing newline", () => {
    const message = "Use only letters, digits and underscores";
    expect(validateEnvName("a-b")).toBe(message);
    expect(validateEnvName("with space")).toBe(message);
    expect(validateEnvName("café")).toBe(message);
    expect(validateEnvName("FOO\n")).toBe(message);
  });

  it("rejects names longer than 128 characters", () => {
    expect(validateEnvName("A".repeat(129))).toBe(
      "The name must be at most 128 characters",
    );
  });
});

describe("validateEnvValue", () => {
  it("allows an empty value", () => {
    expect(validateEnvValue("")).toBeNull();
  });

  it("allows 8192 characters and rejects 8193", () => {
    expect(MAX_ENV_VALUE_LENGTH).toBe(8192);
    expect(validateEnvValue("x".repeat(8192))).toBeNull();
    expect(validateEnvValue("x".repeat(8193))).toBe(
      "The value must be at most 8 192 characters",
    );
  });
});

describe("splitEnvVars", () => {
  it("puts the two reserved names on the npm screen, the rest on general", () => {
    const vars = ["FOO", "NPM_RC", "npm_token", "NPM_TOKEN", "BAR"].map(
      variable,
    );
    const { npm, general } = splitEnvVars(vars);
    expect(npm.map((v) => v.name)).toEqual(["NPM_RC", "NPM_TOKEN"]);
    expect(general.map((v) => v.name)).toEqual(["FOO", "npm_token", "BAR"]);
  });

  it("handles an empty list", () => {
    expect(splitEnvVars([])).toEqual({ npm: [], general: [] });
  });
});
