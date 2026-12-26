// The shape of a kind, as the map draws it. On white surfaces the ink colors serve both looks: the light ones of the night cannot be seen there.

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

/** `kind` `null`: a piece. */
export function Mark({ kind, on = "ink" }: { kind: string | null; on?: Look }): ReactElement {
  const color = KIND_COLORS[on][kindOf(kind ?? "")];
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill={color}>
      {kind === null ? <circle cx="7" cy="7" r="2.6" /> : kind === "session" ? <rect x="3" y="3" width="8" height="8" rx="1.4" fill="none" stroke={color} strokeWidth="1.4" /> : SHAPES[kindOf(kind)]}
    </svg>
  );
}
