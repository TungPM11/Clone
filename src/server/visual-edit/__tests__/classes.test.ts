import { describe, expect, it } from "vitest";
import type { EditProperty } from "@/lib/visual-edit/properties";
import { applyClass } from "../classes";

describe("applyClass", () => {
  it.each([
    [
      "text-lg/7 md:text-2xl text-red-500 hover:text-sm",
      "fontSize",
      "17px",
      "text-red-500 hover:text-sm text-[17px]",
    ],
    [
      "text-center text-xl text-white dark:text-slate-900",
      "color",
      "#112233",
      "text-center text-xl text-[#112233]",
    ],
    [
      "p-4 md:p-8",
      "paddingTop",
      "2px",
      "pr-4 pb-4 pl-4 md:pr-8 md:pb-8 md:pl-8 pt-[2px]",
    ],
    ["px-4 -mt-2", "paddingLeft", "0px", "pr-4 -mt-2 pl-[0px]"],
    ["flex flex-col flex-1", "display", "grid", "flex-col flex-1 grid"],
    [
      "bg-linear-to-r from-red-500 to-blue-500 p-1",
      "backgroundColor",
      "#000000",
      "p-1 bg-[#000000]",
    ],
    [
      "shadow-lg shadow-red-500",
      "boxShadow",
      "none",
      "shadow-red-500 shadow-none",
    ],
    ["size-4 font-bold", "width", "auto", "h-4 font-bold w-auto"],
    ["", "marginTop", "-8px", "mt-[-8px]"],
    ["font-sans font-bold", "fontWeight", "600", "font-sans font-semibold"],
    [
      "border border-t-2 border-red-500",
      "borderWidth",
      "3px",
      "border-red-500 border-[3px]",
    ],
  ])("%s + %s", (from, property, value, to) => {
    expect(applyClass(from, property as EditProperty, value)).toBe(to);
  });
});
