// The page has no colour of its own: every one is a token of Pomade's theme, or made from one, so that it fits each theme.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const UI = fileURLToPath(new URL("..", import.meta.url));

/** Colours that are meant to be fixed, and why. */
const FIXED: Record<string, RegExp> = {
  // The map's two looks are pictures, the same in every theme; what lies on the picture has its colours.
  "analysis/parts/map-looks.ts": /./,
  "analysis/settings/MapLook.module.css": /^\s*--(night-sky|paper):/,
  "analysis/settings/MapLook.tsx": /night \? "white"/,
  "analysis/graph-map/GraphMap.module.css": /^\s*--(night-(sky|words|under)|paper|ink-(words|under)|lift):/,
  // The projects' colours in the chart, chosen beside each other for a light and for a dark surface.
  "analysis/numbers/Numbers.module.css": /^\s*--series-\d:/,
};

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/i;
const FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((?!from var\(--)/i;
/** A named colour where a colour is given: a property in CSS, an attribute or a style in code. */
const NAMED = /(?:(?:color|background|fill|stroke|border[a-z-]*|outline|shadow)\s*[:=][^;]*?)(?<![\w-])(?:white|black|red|green|blue|gr[ae]y|orange|yellow|purple|pink)(?![\w-])/i;

const isFixed = (line: string): boolean => HEX.test(line) || FUNCTION.test(line) || NAMED.test(line);
const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (all) => all.replace(/[^\n]/g, "")).replace(/(^|\s)\/\/.*$/gm, "$1");

const files = readdirSync(UI, { recursive: true, encoding: "utf8" }).filter((name) => /\.(css|tsx?)$/.test(name) && !/\.test\.ts$/.test(name) && !name.includes("shaders"));

describe("colours", () => {
  it("are told from what only looks like one", () => {
    for (const line of ["color: #fff;", "fill: rgba(0, 0, 0, 0.5);", 'fill="white"', "color: oklch(0.5 0.1 20);"]) expect(isFixed(line), line).toBe(true);
    for (const line of ["white-space: nowrap;", "color: var(--text);", "color: oklch(from var(--accent) 0.5 c h);", 'data-tint="purple"', "background: var(--row-tint-blue-strong);"]) expect(isFixed(line), line).toBe(false);
  });
  it("are never fixed in the page", () => {
    expect(files.length).toBeGreaterThan(100);
    const found = files.flatMap((name) =>
      withoutComments(readFileSync(join(UI, name), "utf8"))
        .split("\n")
        .flatMap((line, i) => (isFixed(line) && FIXED[name]?.test(line) !== true ? [`${name}:${i + 1} ${line.trim()}`] : [])),
    );
    expect(found).toEqual([]);
  });
  it("leave light and dark to the theme", () => {
    const own = files.filter((name) => /color-scheme\s*:|prefers-color-scheme|data-theme/.test(withoutComments(readFileSync(join(UI, name), "utf8"))));
    expect(own).toEqual([]);
  });
});
