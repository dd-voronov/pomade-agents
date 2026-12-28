// The looks of the graph's map, each with a small picture of what it draws.

import { useId, type ReactElement } from "react";

import type { GraphMapSettings, MapLook as Choice } from "../../../shared/graph-map.ts";
import { KIND_COLORS, type Kind, type Look } from "../parts/map-looks.ts";
import styles from "./MapLook.module.css";

const LOOKS: readonly { look: Choice; name: string; about: string }[] = [
  { look: "auto", name: "Auto", about: "Follows the theme" },
  { look: "night", name: "Night sky", about: "Points of light on dark" },
  { look: "ink", name: "Ink on paper", about: "Washes of color on white" },
];

export function MapLook({ value: { look, off }, onChange }: { value: GraphMapSettings; onChange: (look: Choice) => void }): ReactElement {
  return (
    <div className={styles.looks} role="radiogroup" aria-label="Map look">
      {LOOKS.map((one) => (
        <label key={one.look} className={styles.look} title={off ?? undefined} data-testid={`map-look-${one.look}`}>
          <input type="radio" name="map-look" checked={one.look === look} disabled={off !== null} onChange={() => onChange(one.look)} />
          <span className={styles.sample}>
            {one.look !== "night" && <Sample look="ink" />}
            {one.look !== "ink" && <Sample look="night" />}
          </span>
          <span className={styles.words}>
            <b>{one.name}</b>
            <small>{one.about}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

const AREAS: readonly { kind: Kind; x: number; y: number; r: number }[] = [
  { kind: "project", x: 40, y: 30, r: 15 },
  { kind: "app", x: 74, y: 20, r: 10 },
  { kind: "tool", x: 82, y: 45, r: 12 },
  { kind: "concept", x: 16, y: 47, r: 9 },
  { kind: "org", x: 103, y: 27, r: 8 },
];
/** The golden angle: dots that lie evenly in a disc. */
const TURN = 2.39996;
const DOTS = AREAS.flatMap(({ kind, x, y, r }) => Array.from({ length: Math.round(r * 1.6) }, (_, i) => ({ kind, x: x + Math.cos(i * TURN) * r * Math.sqrt((i + 0.5) / (r * 1.6)), y: y + Math.sin(i * TURN) * r * Math.sqrt((i + 0.5) / (r * 1.6)) })));
const TIES = "M40 30 74 20M40 30 82 45M40 30 16 47M74 20 103 27M82 45 103 27";

function Sample({ look }: { look: Look }): ReactElement {
  const night = look === "night";
  const id = useId();
  const colors = KIND_COLORS[look];
  return (
    <svg data-look={look} viewBox="0 0 120 64" aria-hidden="true">
      {night && (
        <defs>
          {AREAS.map(({ kind }) => (
            <radialGradient key={kind} id={`${id}${kind}`}>
              <stop offset="0" stopColor={colors[kind]} stopOpacity=".75" />
              <stop offset=".45" stopColor={colors[kind]} stopOpacity=".28" />
              <stop offset="1" stopColor={colors[kind]} stopOpacity="0" />
            </radialGradient>
          ))}
        </defs>
      )}
      <path d={TIES} stroke={colors.other} strokeWidth=".7" opacity={night ? 0.6 : 0.4} />
      {AREAS.map(({ kind, x, y, r }) =>
        night ? (
          <circle key={kind} cx={x} cy={y} r={r * 1.5} fill={`url(#${id}${kind})`} />
        ) : (
          <g key={kind} fill={colors[kind]} stroke={colors[kind]}>
            <circle cx={x} cy={y} r={r + 2} fillOpacity=".12" strokeOpacity=".5" strokeWidth=".6" />
            <circle cx={x} cy={y} r={r * 0.62} fillOpacity=".16" stroke="none" />
          </g>
        ),
      )}
      {DOTS.map(({ kind, x, y }) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r={night ? 0.55 : 0.75} fill={night ? "white" : colors[kind]} opacity={night ? 0.75 : 0.9} />
      ))}
    </svg>
  );
}
