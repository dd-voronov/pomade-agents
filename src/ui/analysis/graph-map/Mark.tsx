// The shape of a kind, as the map draws it. On a surface of the page its color is the one that is seen there, whatever the map's look: ink's in a light
// theme, the night's in a dark one.

import type { ReactElement } from "react";

import { KIND_COLORS, kindOf, type Kind, type Look } from "../parts/map-looks.ts";

const SHAPES: Record<Kind, ReactElement> = {
  project: <rect x="2.6" y="2.6" width="8.8" height="8.8" rx="1.4" />,
  app: <path d="M7 1.4 12.6 7 7 12.6 1.4 7Z" />,
  tool: <path d="M7 1.9 12.7 11.6H1.3Z" />,
  concept: <circle cx="7" cy="7" r="4.6" />,
  org: <path d="M7 1.5 11.9 4.25v5.5L7 12.5 2.1 9.75v-5.5Z" />,
  other: <circle cx="7" cy="7" r="4.6" />,
};

/** `kind` `null`: a piece. `on`: the look of the map it lies on; absent: it is on a surface of the page. */
export function Mark({ kind, on }: { kind: string | null; on?: Look }): ReactElement {
  const of = kindOf(kind ?? "");
  const color = on === undefined ? `light-dark(${KIND_COLORS.ink[of]}, ${KIND_COLORS.night[of]})` : KIND_COLORS[on][of];
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ color }} fill="currentColor">
      {kind === null ? <circle cx="7" cy="7" r="2.6" /> : kind === "session" ? <rect x="3" y="3" width="8" height="8" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.4" /> : SHAPES[kindOf(kind)]}
    </svg>
  );
}
