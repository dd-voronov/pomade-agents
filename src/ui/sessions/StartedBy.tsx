// What the detail panel says of a session an agent provider runs: a note with its mark in full and the
// session that started it, and — for any session that started others — the list of those, each a link.
// Every text is the provider's: shown as text.

import { useContext, useMemo, useState, type ReactElement } from "react";

import { shownLive } from "../core/live.ts";
import { LiveMark } from "../core/LiveMark.tsx";
import type { Session } from "../../shared/sessions.ts";
import { STARTED_SHOWN, markInFull, providerName, shownStarted, startedSessions, starterOf, type StartedSession } from "./reported-model.ts";
import { Reported, ReportedIcon } from "./SessionMark.tsx";
import panel from "./DetailPanel.module.css";
import styles from "./StartedBy.module.css";
import { formatAgo, formatMoney, formatStamp, liveTitle, rowName, workCost } from "./table-model.ts";
import { Unknown } from "./Values.tsx";

export interface StartedByProps {
  session: Session;
  /** Every session the UI holds, by id. */
  byId: ReadonlyMap<string, Session>;
  /** Show a session of the chain, which may be outside the tab's scope. */
  onFollow: (id: string) => void;
}

export function ReportedNote({ session, byId, onFollow }: StartedByProps): ReactElement | null {
  const { agents, groups } = useContext(Reported);
  const report = session.reported;
  if (report === null) return null;
  const starter = starterOf(session, byId);
  return (
    <div className={panel.markerNote} data-testid="reported-note">
      <span className={styles.noteIcon}>
        <ReportedIcon app={report.app} size={16} />
      </span>
      <span className={styles.noteText}>
        <b>{markInFull(report, groups)}</b>.{" "}
        {starter === null ? (
          `Run by ${providerName(report.app, agents)}.`
        ) : starter === "unknown" ? (
          "Started by a session that is not listed."
        ) : (
          <>
            Started by{" "}
            <button type="button" className={`${panel.link} ${styles.starter}`} title={rowName(starter.session).text} data-testid="started-by" onClick={() => onFollow(starter.session.id)}>
              {starter.session.reported === null ? rowName(starter.session).text : markInFull(starter.session.reported, groups)}
            </button>
            .
          </>
        )}
      </span>
    </div>
  );
}

/** How far a row of a long chain is indented at most, in steps: its texts keep their room. */
const DEEPEST_INDENT = 4;

function StartedRow({ started: { session, depth }, now, onFollow }: { started: StartedSession; now: Date; onFollow: (id: string) => void }): ReactElement {
  const { groups } = useContext(Reported);
  const { reported, summary } = session;
  const live = liveTitle(session, now);
  const name = rowName(session).text;
  const mark = reported === null ? "" : markInFull(reported, groups);
  return (
    <button
      type="button"
      className={styles.row}
      style={{ paddingLeft: 8 + Math.min(depth, DEEPEST_INDENT) * 16 }}
      data-testid="started-session"
      data-session-id={session.id}
      data-depth={depth}
      onClick={() => onFollow(session.id)}
    >
      <span className={styles.live}>{live !== null && <LiveMark state={shownLive(session)} title={live} />}</span>
      <span className={styles.name} title={name}>
        {name}
      </span>
      <span className={styles.mark} title={mark}>
        {mark}
      </span>
      <span className={styles.cost}>{summary.costUsd === null ? <Unknown session={session} of="cost" /> : formatMoney(summary.costUsd)}</span>
      <span className={styles.when} title={formatStamp(summary.lastActiveAt, now)}>
        {formatAgo(summary.lastActiveAt, now)}
      </span>
    </button>
  );
}

export function StartedSessions({ session, byId, onFollow, now }: StartedByProps & { now: Date }): ReactElement | null {
  const [all, setAll] = useState(false);
  const started = useMemo(() => startedSessions(session, byId.values()), [session, byId]);
  if (started.length === 0) return null;
  const cost = workCost(started.map((s) => s.session));
  return (
    <section className={panel.section} data-testid="started-sessions">
      <div className={styles.head}>
        <h3 className={panel.label}>Sessions it started</h3>
        <span title="With the sessions those started" data-testid="started-sum">
          {cost === null ? started.length : `${started.length} · ${formatMoney(cost)}`}
        </span>
      </div>
      <div className={styles.rows}>
        {shownStarted(started, all).map((one) => (
          <StartedRow key={one.session.id} started={one} now={now} onFollow={onFollow} />
        ))}
      </div>
      {shownStarted(started, false).length < started.length && (
        <button type="button" className={`${panel.link} ${panel.more}`} data-testid="started-more" onClick={() => setAll(!all)}>
          {all ? `Show the first ${STARTED_SHOWN} only` : `Show all ${started.length}`}
        </button>
      )}
    </section>
  );
}
