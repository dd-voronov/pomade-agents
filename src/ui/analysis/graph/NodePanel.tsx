// One node of the graph, beside the list: a piece with its quote, session and neighbors, which can be marked as wrong; or a topic, a person or a
// session with all its pieces.

import { useState, type ReactElement, type ReactNode } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { Mark } from "../../../shared/analysis-runs.ts";
import type { EntityWhole, GraphNodeAnswer, GraphSearchParams, Neighbours, SignalNamed, SignalWhole } from "../../../shared/graph-page.ts";
import { Button } from "../../core/Button.tsx";
import { BackIcon, ChevronIcon, CloseIcon, FlagIcon } from "../../core/icons.tsx";
import type { ShowToast } from "../../core/useToast.ts";
import { useGraphNode, useGraphSearch } from "../data/useGraph.ts";
import { useMark } from "../data/useResults.ts";
import { countText, dayText } from "../parts/format.ts";
import { refusalOf, unansweredText } from "../parts/problem.ts";
import { aroundPiece, aroundTopic, confidenceText, piecesText, projectsText, stampText, typeText } from "./graph-model.ts";
import styles from "./Graph.module.css";
import { Picture } from "./Picture.tsx";
import { NextPage, SessionLink, Signs } from "./Small.tsx";

export interface NodePanelProps {
  host: HostClient;
  id: string;
  now: Date;
  /** The filters of the page, for a topic's own list; `null`: none is set. */
  filters: GraphSearchParams | null;
  /** The way back to the node before; `null`: it was opened from the list. */
  onBack: (() => void) | null;
  onClose: () => void;
  /** To a neighbor. */
  onWalk: (id: string) => void;
  toast: ShowToast;
}

type Ways = Pick<NodePanelProps, "onBack" | "onClose">;

function Top({ onBack, onClose, children }: Ways & { children?: ReactNode }): ReactElement {
  return (
    <div className={styles.top}>
      {onBack !== null ? (
        <button type="button" className={styles.back} data-testid="walk-back" title="Back to the one before" onClick={onBack}>
          <BackIcon size={14} />
          Back
        </button>
      ) : (
        <button type="button" className={`${styles.back} ${styles.toList}`} data-testid="to-list" onClick={onClose}>
          <BackIcon size={14} />
          List
        </button>
      )}
      <span className={styles.what} data-testid="node-type">
        {children}
      </span>
      <button type="button" className={styles.close} title="Close (Esc)" aria-label="Close" data-testid="node-close" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}

const Missing = ({ children }: { children: string }): ReactElement => <span className={styles.faint}>{children}</span>;

interface Marking {
  wrong: boolean;
  note: string | null;
  /** Rejections are told in a toast. */
  mark: (wrong: boolean, note: string | null) => void;
}

/** The mark of a piece, shown at once; a refused change goes back. */
function useMarking(host: HostClient, { id, status, mark }: Pick<SignalWhole, "id" | "status" | "mark">, refresh: () => void, toast: ShowToast): Marking {
  const send = useMark(host);
  /** What was asked for, until the graph has it: `of` is what the graph said before. */
  const [asked, setAsked] = useState<{ wrong: boolean; note: string | null; of: string } | null>(null);
  const said = JSON.stringify([status, mark satisfies Mark | null]);
  if (asked !== null && asked.of !== said) setAsked(null);
  // A piece that was replaced keeps that status; only its mark tells.
  const now = asked ?? { wrong: status === "disputed" || mark !== null, note: mark?.note ?? null };

  const change = (wrong: boolean, note: string | null, undo: () => void): void => {
    setAsked({ wrong, note, of: said });
    send({ kind: "signal", id, wrong, ...(note === null ? {} : { note }) })
      .then(() => toast(wrong ? "Marked as wrong. Search leaves it out now, for agents too" : "The mark is taken back", undo))
      .catch((err: unknown) => {
        setAsked(null);
        const { text, title } = refusalOf(err, wrong ? "The piece was not marked." : "The mark was not taken back.");
        toast(text, null, title);
      })
      .finally(refresh);
  };
  const markAs = (wrong: boolean, note: string | null): void => {
    const before = now.note;
    change(wrong, note, () => markAs(!wrong, wrong ? null : before));
  };
  return { wrong: now.wrong, note: now.note, mark: markAs };
}

function WrongForm({ onSave, onCancel }: { onSave: (note: string | null) => void; onCancel: () => void }): ReactElement {
  const [text, setText] = useState("");
  return (
    <form
      className={styles.wrongForm}
      onSubmit={(event) => {
        event.preventDefault();
        onSave(text.trim() === "" ? null : text.trim());
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onCancel();
      }}
    >
      <input className={styles.input} autoFocus value={text} maxLength={500} placeholder="What is wrong? You can leave this out" aria-label="What is wrong" data-testid="wrong-text" onChange={(event) => setText(event.target.value)} />
      <Button type="submit" data-testid="wrong-save">
        Mark as wrong
      </Button>
      <Button onClick={onCancel}>Cancel</Button>
    </form>
  );
}

const Others = ({ pieces, onWalk }: { pieces: readonly SignalNamed[]; onWalk: (id: string) => void }): ReactElement => (
  <span className={styles.lined}>
    {pieces.map(({ id, text }) => (
      <button key={id} type="button" className={styles.link} onClick={() => onWalk(id)}>
        {text}
      </button>
    ))}
  </span>
);

/** Hidden until asked for. */
function More({ node: { confidence, recurrence, sessions, replaces, replacedBy, id }, now, onWalk }: { node: SignalWhole; now: Date; onWalk: (id: string) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const again = sessions.slice(1);
  return (
    <div className={styles.more}>
      <button type="button" aria-expanded={open} data-testid="node-more" onClick={() => setOpen(!open)}>
        <span className={styles.chevron}>
          <ChevronIcon size={12} />
        </span>
        More about it
      </button>
      {open && (
        <dl className={styles.facts} data-testid="node-details">
          <dt>Sure of it</dt>
          <dd>{confidenceText(confidence)}</dd>
          <dt>Said again</dt>
          <dd>
            {again.length > 0 ? (
              <span className={styles.lined}>
                {again.map((session) => (
                  <SessionLink key={session.id} session={session} date={dayText(session.date, now)} />
                ))}
              </span>
            ) : recurrence > 1 ? (
              countText(recurrence - 1, "time")
            ) : (
              "Never"
            )}
          </dd>
          <dt>Replaced</dt>
          <dd>{replaces.length === 0 ? "Nothing" : <Others pieces={replaces} onWalk={onWalk} />}</dd>
          {replacedBy.length > 0 && (
            <>
              <dt>Replaced by</dt>
              <dd>
                <Others pieces={replacedBy} onWalk={onWalk} />
              </dd>
            </>
          )}
          <dt>Id</dt>
          <dd>
            <code className={styles.code}>{id}</code>
          </dd>
        </dl>
      )}
    </div>
  );
}

function PieceNode({ host, node, neighbours, now, refresh, toast, onWalk, ...ways }: Omit<NodePanelProps, "id" | "filters"> & { node: SignalWhole; neighbours: Neighbours; refresh: () => void }): ReactElement {
  const { wrong, note, mark } = useMarking(host, node, refresh, toast);
  const [asking, setAsking] = useState(false);
  const project = projectsText(node.projects);
  return (
    <div className={styles.inner}>
      <Top {...ways}>
        {typeText(node.type)}
        <Signs piece={node} wrong={wrong} />
      </Top>
      {wrong && (
        <p className={styles.wrong} data-testid="wrong-note">
          <FlagIcon size={12} />
          <span>
            <b>Marked as wrong</b>
            {note !== null && <>: {note}</>}{" "}
            <button type="button" className={styles.link} data-testid="wrong-undo" onClick={() => mark(false, null)}>
              Undo
            </button>
          </span>
        </p>
      )}
      <p className={styles.whole} data-wrong={wrong ? "" : undefined} data-testid="node-text">
        {node.text}
      </p>
      {node.quote === null ? (
        <p className={styles.noQuote}>No quote</p>
      ) : (
        <blockquote className={styles.quote}>“{node.quote}”</blockquote>
      )}
      <dl className={styles.facts} data-testid="node-facts">
        <dt>Session</dt>
        <dd>{node.session === null ? <Missing>Not known</Missing> : <SessionLink session={node.session} results />}</dd>
        <dt>Date</dt>
        <dd>{node.date === null ? <Missing>No date</Missing> : <span title={node.dateFrom === "session" ? "The day its session began" : undefined}>{stampText(node.date, now)}</span>}</dd>
        <dt>Project</dt>
        <dd>{project ?? <Missing>No project</Missing>}</dd>
      </dl>
      <Picture text={node.text} isTopic={false} around={aroundPiece(node, neighbours)} onWalk={onWalk} />
      {!wrong && (
        <div className={styles.act}>
          <Button data-testid="mark-wrong" aria-expanded={asking} onClick={() => setAsking(!asking)}>
            <FlagIcon />
            Mark as wrong
          </Button>
          {asking && (
            <WrongForm
              onSave={(text) => {
                setAsking(false);
                mark(true, text);
              }}
              onCancel={() => setAsking(false)}
            />
          )}
        </div>
      )}
      <More node={node} now={now} onWalk={onWalk} />
    </div>
  );
}

function TopicNode({ host, node, neighbours, now, filters, onWalk, ...ways }: Omit<NodePanelProps, "id" | "toast"> & { node: EntityWhole; neighbours: Neighbours }): ReactElement {
  const { id, name, type, types, session } = node;
  const about = useGraphSearch(host, { ...(filters ?? { replaced: true }), topic: id });
  const rows = about.pages?.flatMap(({ items }) => items) ?? [];
  const all = type === "session" ? "All that came from it" : "All about it";
  return (
    <div className={styles.inner}>
      <Top {...ways}>{type === "session" ? "Session" : "Topic"}</Top>
      <p className={styles.whole} data-testid="node-text">
        {session?.name ?? name}
      </p>
      <p className={styles.sum} data-testid="node-sum">
        {piecesText(types)}
      </p>
      {session !== null && (
        <dl className={styles.facts}>
          <dt>Session</dt>
          <dd>
            <SessionLink session={session} results />
          </dd>
          <dt>Date</dt>
          <dd>{session.date === null ? <Missing>No date</Missing> : dayText(session.date, now)}</dd>
        </dl>
      )}
      <Picture text={session?.name ?? name} isTopic around={aroundTopic(node, neighbours, now)} onWalk={onWalk} />
      {types.length + node.signals.disputed > 0 && about.pages !== null && (
        <>
          <h2 className={styles.h2}>
            {filters === null ? all : `${all} that fits the filters`}, the latest first
          </h2>
          {rows.length === 0 && <p className={styles.none}>Nothing fits the filters.</p>}
          <div className={styles.about} data-testid="about">
            {rows.map((row) => (
              <button key={row.id} type="button" className={styles.row} data-testid="about-row" data-id={row.id} onClick={() => onWalk(row.id)}>
                <span className={styles.text}>{row.text}</span>
                <span className={styles.meta}>
                  <span>{typeText(row.type)}</span>
                  <span>{projectsText(row.projects) ?? "no project"}</span>
                  <span>{dayText(row.date, now)}</span>
                  <Signs piece={row} />
                </span>
              </button>
            ))}
          </div>
          <NextPage list={about} />
        </>
      )}
    </div>
  );
}

export function NodePanel({ id, ...rest }: NodePanelProps): ReactElement {
  const { host, onBack, onClose } = rest;
  const { value, problem, refresh } = useGraphNode(host, { id });
  // While the next node is read the one before stays, so that walking along does not blink.
  const [shown, setShown] = useState<{ id: string; answer: GraphNodeAnswer } | null>(null);
  if (value !== null && shown?.answer !== value) setShown({ id, answer: value });
  const answer = value ?? (problem === null ? (shown?.answer ?? null) : null);
  const inside = ((): ReactElement => {
    if (answer?.node != null && answer.neighbours !== null) {
      const { node, neighbours } = answer;
      return node.kind === "signal" ? <PieceNode key={node.id} {...rest} node={node} neighbours={neighbours} refresh={refresh} /> : <TopicNode key={node.id} {...rest} node={node} neighbours={neighbours} />;
    }
    return (
      <div className={styles.inner}>
        <Top onBack={onBack} onClose={onClose} />
        <p className={styles.none} data-testid="node-missing">
          {answer !== null ? "The graph does not have this any more." : problem !== null ? unansweredText("this", problem).text : ""}
        </p>
      </div>
    );
  })();
  return (
    <aside className={styles.panel} aria-label="One piece or topic" data-scrolls data-testid="node" data-id={answer?.node?.id}>
      {inside}
    </aside>
  );
}
