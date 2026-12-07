import { describe, expect, it } from "vitest";
import { previewCss, validateThemeValue, validateValue } from "../properties";
import { locSchema, parseLoc } from "../protocol";

describe("visual edit values", () => {
  it("accepts only the shapes of each property", () => {
    expect(validateValue("fontSize", "17px")).toBe("17px");
    expect(validateValue("fontSize", "17px] bg-[url(x)")).toBeNull();
    expect(validateValue("color", "red")).toBeNull();
    expect(validateValue("color", "#aabbcc")).toBe("#aabbcc");
    expect(validateValue("marginTop", "-8px")).toBe("-8px");
    expect(validateValue("paddingTop", "-8px")).toBeNull();
    expect(validateValue("display", "table")).toBeNull();
    expect(validateValue("letterSpacing", "-0.02em")).toBe("-0.02em");
  });

  it("previews with inline css", () => {
    expect(previewCss("opacity", "55")).toEqual(["opacity", "0.55"]);
    expect(previewCss("marginTop", "4px")).toEqual(["margin-top", "4px"]);
  });

  it("limits theme variables", () => {
    expect(validateThemeValue("--color-red-500", "#ff0000")).toBe("#ff0000");
    expect(validateThemeValue("--spacing", "0.3rem")).toBe("0.3rem");
    expect(validateThemeValue("--x", "1px")).toBeNull();
    expect(validateThemeValue("--spacing", "1px}body{a:b")).toBeNull();
  });

  it("rejects locations outside src", () => {
    expect(parseLoc("src/a/App.tsx:3:4")).toEqual({
      path: "src/a/App.tsx",
      line: 3,
      column: 4,
    });
    for (const bad of ["../x:1:1", "src/../x:1:1", "public/a:1:1"]) {
      expect(locSchema.safeParse(bad).success).toBe(false);
    }
  });
});
