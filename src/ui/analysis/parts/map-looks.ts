// The two looks of the graph's map, with the colors and shapes of things and links. Each is a design of its own: `night` is light added on dark, `ink`
// is ink laid on paper.

import type { Theme } from "pomade-kit/sdk";

import type { MapLook } from "../../../shared/graph-map.ts";

export type Look = Exclude<MapLook, "auto">;
/** The look that is drawn for the one that is set. */
export const lookIn = (set: MapLook, theme: Theme): Look => (set === "auto" ? (theme === "dark" ? "night" : "ink") : set);
/** Red, green and blue from 0 to 1. */
export type Color = readonly [number, number, number];

export const colorOf = (hex: string): Color => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];

/** What a thing is, as the map tells it apart. Any other type of the graph is `other`. */
export type Kind = "project" | "app" | "tool" | "concept" | "org" | "other";
export const KINDS: readonly Kind[] = ["project", "app", "tool", "concept", "org", "other"];
export const kindOf = (type: string): Kind => KINDS.find((kind) => kind === type) ?? "other";

/** Shapes as the map draws them. */
export const SHAPE = { circle: 0, square: 1, diamond: 2, triangle: 3, hexagon: 5 } as const;
/** A shape beside the color, so that color is never the only sign. */
export const KIND_SHAPE: Record<Kind, number> = { project: SHAPE.square, app: SHAPE.diamond, tool: SHAPE.triangle, concept: SHAPE.circle, org: SHAPE.hexagon, other: SHAPE.circle };

/** The first five of each look were chosen to stay apart for red-green blind eyes too. */
export const KIND_COLORS: Record<Look, Record<Kind, string>> = {
  night: { project: "#1fc8e8", app: "#ff5aa5", tool: "#f7a81b", concept: "#8a6cff", org: "#c6f24e", other: "#93a4cf" },
  ink: { project: "#0077c8", app: "#c2185b", tool: "#d97706", concept: "#3d1f9e", org: "#00a58f", other: "#6b7786" },
};

export type LinkKind = "plain" | "supports" | "contradicts" | "supersedes";
export const LINK_COLORS: Record<Look, Record<LinkKind, string>> = {
  night: { plain: "#8fa3d6", supports: "#6dffc0", contradicts: "#ff7a4d", supersedes: "#ffffff" },
  ink: { plain: "#8794a3", supports: "#0c8f5c", contradicts: "#d23c1e", supersedes: "#1f2933" },
};

/** What the pointer is on, the user's own node, and the ring of what is picked. */
export const PLAIN_MARK: Record<Look, Color> = { night: [1, 1, 1], ink: [0.12, 0.16, 0.22] };

export type WordColor = "strong" | "soft" | "faint" | "number";
export const WORD_COLORS: Record<Look, Record<WordColor | "halo", string>> = {
  night: { strong: "#f3f6ff", soft: "#b9c4e4", faint: "#8795bd", number: "#ffffff", halo: "rgba(6, 9, 24, 0.82)" },
  ink: { strong: "#17202b", soft: "#465564", faint: "#6a7887", number: "#ffffff", halo: "rgba(255, 255, 255, 0.92)" },
};
