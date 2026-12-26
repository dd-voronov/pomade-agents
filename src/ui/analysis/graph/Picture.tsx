// The small picture of what stands around a node: at most three neighbors on each side, joined to it by lines. A click walks on.

import type { ReactElement } from "react";

import { TopicIcon } from "../../core/icons.tsx";
import { SIDE, type Around, type Neighbor } from "./graph-model.ts";
import styles from "./Graph.module.css";

const ROW = 70;
const GAP = 8;
/** Always as tall, so that nothing moves while one walks along. */
const HIGH = SIDE * ROW + (SIDE - 1) * GAP;
const MIDDLE = HIGH / 2;
/** The middle of the i-th of n neighbors. */
const heightOf = (i: number, n: number): number => (HIGH - (n * ROW + (n - 1) * GAP)) / 2 + i * (ROW + GAP) + ROW / 2;

function Side({ neighbors, onWalk }: { neighbors: readonly Neighbor[]; onWalk: (id: string) => void }): ReactElement {
  return (
    <div className={styles.nodes}>
      {neighbors.map(({ id, kind, rel, text, clash }) => (
        <button key={id} type="button" className={styles.node} data-kind={kind} data-tone={clash ? "warning" : undefined} title={`${rel}: ${text}`} data-testid="neighbor" data-id={id} onClick={() => onWalk(id)}>
          <small>{rel}</small>
          <span>
            {kind === "topic" && <TopicIcon />}
            {text}
          </span>
        </button>
      ))}
    </div>
  );
}

function Lines({ neighbors, to }: { neighbors: readonly Neighbor[]; to: "left" | "right" }): ReactElement {
  return (
    <svg className={styles.lines} viewBox={`0 0 100 ${HIGH}`} preserveAspectRatio="none" aria-hidden="true">
      {neighbors.map(({ id, kind }, i) => {
        const at = heightOf(i, neighbors.length);
        return <path key={id} data-kind={kind} d={to === "right" ? `M0 ${MIDDLE}C55 ${MIDDLE} 45 ${at} 100 ${at}` : `M100 ${MIDDLE}C45 ${MIDDLE} 55 ${at} 0 ${at}`} />;
      })}
    </svg>
  );
}

export function Picture({ text, isTopic, around: { left, right, foot }, onWalk }: { text: string; isTopic: boolean; around: Around; onWalk: (id: string) => void }): ReactElement {
  return (
    <div className={styles.map} data-testid="picture">
      <div className={styles.canvas} style={{ height: HIGH }}>
        <Side neighbors={left} onWalk={onWalk} />
        <Lines neighbors={left} to="left" />
        <div className={styles.centre} data-topic={isTopic ? "" : undefined}>
          <span>
            {isTopic && <TopicIcon />}
            {text}
          </span>
        </div>
        <Lines neighbors={right} to="right" />
        <Side neighbors={right} onWalk={onWalk} />
      </div>
      <p className={styles.mapFoot}>
        {foot}
        {[...left, ...right].some(({ kind }) => kind === "alike") && (
          <>
            {" "}
            <i />
            About the same topic, not linked.
          </>
        )}
      </p>
    </div>
  );
}
