// Two pieces of the graph that cannot both hold, side by side: the user says which one does, or that each is right in its own case.

import { useRef, type ReactElement } from "react";

import type { SettleParams, SignalTold } from "../../../shared/analysis-runs.ts";
import type { Session } from "../../../shared/sessions.ts";
import { Button } from "../../core/Button.tsx";
import { CheckIcon } from "../../core/icons.tsx";
import { useOpenTarget } from "../../core/open-target.ts";
import { typeText } from "../parts/format.ts";
import { placeOf, sharedTopics, type ProjectNames } from "./model.ts";
import { Quote, SessionLink, focusNext } from "./parts.tsx";
import styles from "./Suggestions.module.css";

export interface ContradictionProps {
  pair: readonly [SignalTold, SignalTold];
  names: ProjectNames;
  sessions: ReadonlyMap<string, Session>;
  now: Date;
  onSettle: (params: SettleParams) => void;
}

export function Contradiction({ pair, names, sessions, now, onSettle }: ContradictionProps): ReactElement {
  const card = useRef<HTMLElement>(null);
  const open = useOpenTarget();
  const about = sharedTopics(pair);
  const settle = (params: SettleParams): void => {
    focusNext(card.current);
    onSettle(params);
  };
  const [a, b] = pair;
  const half = (piece: SignalTold, other: SignalTold): ReactElement => {
    const [session] = piece.sessions;
    return (
      <div className={styles.half}>
        <div className={styles.halfHead}>
          <span className={styles.type}>{typeText(piece.type)}</span>
          <span className={styles.faint}>{placeOf(piece, sessions, names).text}</span>
        </div>
        <button type="button" className={styles.pieceText} title="Open it in the graph" data-testid="piece" onClick={() => open({ kind: "piece", id: piece.id })}>
          {piece.text}
        </button>
        {piece.quote === null ? <p className={styles.noQuote}>No quote</p> : <Quote>{piece.quote}</Quote>}
        {session === undefined ? <p className={styles.noQuote}>No session</p> : <SessionLink id={session.id} known={sessions} name={session.name} date={piece.said ?? session.date} now={now} />}
        <Button title="The other one is replaced by it" data-testid="holds" onClick={() => settle({ holds: piece.id, gives: other.id })}>
          <CheckIcon size={14} />
          This one holds
        </Button>
      </div>
    );
  };
  return (
    <article ref={card} className={styles.card} data-testid="contradiction">
      <div className={styles.pairHead}>
        <b title={about}>{about}</b>
        <Button title="Each is right in its own case. Neither is changed." data-landing="" data-testid="both-hold" onClick={() => settle({ both: [a.id, b.id] })}>
          Both hold
        </Button>
      </div>
      <div className={styles.pair}>
        {half(a, b)}
        {half(b, a)}
      </div>
    </article>
  );
}
