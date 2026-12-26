// What the shapes, colors and lines of the map mean.

import type { ReactElement } from "react";

import { KINDS, LINK_COLORS, type Look } from "../parts/map-looks.ts";
import styles from "./GraphMap.module.css";
import { kindText } from "./map-words.ts";
import { Mark } from "./Mark.tsx";

const LINES = [
  { kind: "supports", dash: undefined },
  { kind: "contradicts", dash: "6 4" },
  { kind: "supersedes", dash: "2 3" },
] as const;
const LINE_WORDS = { supports: "supports", contradicts: "contradicts", supersedes: "replaces" };

/** `links`: links of single pieces are seen. */
export function Legend({ look, links }: { look: Look; links: boolean }): ReactElement {
  return (
    <div className={styles.legend} data-over data-testid="map-legend">
      <div>
        {KINDS.map((kind) => (
          <span key={kind}>
            <Mark kind={kind} on={look} />
            {kindText(kind)}
          </span>
        ))}
      </div>
      <div>
        {links ? (
          LINES.map(({ kind, dash }) => (
            <span key={kind}>
              <svg width="20" height="8" aria-hidden="true">
                <path d="M1 4h18" stroke={LINK_COLORS[look][kind]} strokeWidth="1.8" strokeDasharray={dash} />
              </svg>
              {LINE_WORDS[kind]}
            </span>
          ))
        ) : (
          <span>{look === "night" ? "The brightest points are new in the last two weeks" : "The darkest points are new in the last two weeks"}</span>
        )}
      </div>
    </div>
  );
}
