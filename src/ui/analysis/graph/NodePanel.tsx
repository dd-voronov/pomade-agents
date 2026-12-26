// One node of the graph, beside the list: a piece with its quote, session and neighbors, which can be marked as wrong; or a topic, a person or a
// session with all its pieces.

import { useState, type ReactElement, type ReactNode } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { Mark } from "../../../shared/analysis-runs.ts";
import type { EntityWhole, GraphNodeAnswer, GraphSearchParams, Neighbours, SignalNamed, SignalWhole } from "../../../shared/graph-page.ts";
import { Button } from "../../core/Button.tsx";
import { BackIcon, ChevronIcon, CloseIcon, FlagIcon } from "../../core/icons.tsx";
import type { Answer } from "../../core/useAnswer.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { useGraphNode, useGraphSearch } from "../data/useGraph.ts";
import { markedNode, useMarking } from "../data/useMarking.ts";
import { countText, dayText, typeText } from "../parts/format.ts";
import { GroundsText } from "../parts/GroundsText.tsx";
import { unansweredText } from "../parts/problem.ts";
import { useWrong } from "../parts/Wrong.tsx";
import { aroundPiece, aroundTopic, confidenceText, piecesText, projectsText, stampText } from "./graph-model.ts";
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
  onMap: (id: string) => void;
  toast: ShowToast;
}

type Ways = Pick<NodePanelProps, "onBack" | "onClose">;

/** `onMap`: absent while there is nothing to show. */
function Top({ onBack, onClose, onMap, children }: Ways & { onMap?: () => void; children?: ReactNode }): ReactElement {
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
      {onMap !== undefined && (
        <Button data-testid="show-on-map" title="Go to it on the map of the graph" onClick={onMap}>
          Show on the map
        </Button>
      )}
      <button type="button" className={styles.close} title="Close (Esc)" aria-label="Close" data-testid="node-close" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}

const Missing = ({ children }: { children: string }): ReactElement => <span className={styles.faint}>{children}</span>;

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
          <dt>Repeated</dt>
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

/** Another tool may have set it to `disputed`, which says no more than that. */
const markOf = ({ status, mark }: SignalWhole): Mark | null => mark ?? (status === "disputed" ? { note: null, markedAt: "" } : null);

function PieceNode({ host, node, neighbours, now, change, toast, onWalk, onMap, ...ways }: Omit<NodePanelProps, "id" | "filters"> & { node: SignalWhole; neighbours: Neighbours; change: Answer<GraphNodeAnswer>["change"] }): ReactElement {
  const mark = markOf(node);
  const wrong = mark !== null;
  const markIt = useMarking(host, change, markedNode, toast);
  const { root, flag, form, note } = useWrong<HTMLDivElement>(mark, (to) => markIt({ kind: "signal", id: node.id }, to, mark), styles.wrong);
  const project = projectsText(node.projects);
  return (
    <div ref={root} className={styles.inner}>
      <Top {...ways} onMap={() => onMap(node.id)}>
        {typeText(node.type)}
        <Signs piece={node} wrong={wrong} />
      </Top>
      {note}
      <p className={styles.whole} data-wrong={wrong ? "" : undefined} data-testid="node-text">
        {node.text}
      </p>
      <GroundsText of={node} className={styles.grounds} />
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
          <Button {...flag}>
            <FlagIcon />
            Mark as wrong
          </Button>
          {form}
        </div>
      )}
      <More node={node} now={now} onWalk={onWalk} />
    </div>
  );
}

function TopicNode({ host, node, neighbours, now, filters, onWalk, onMap, ...ways }: Omit<NodePanelProps, "id" | "toast"> & { node: EntityWhole; neighbours: Neighbours }): ReactElement {
  const { id, name, type, types, session } = node;
  const about = useGraphSearch(host, { ...(filters ?? { replaced: true }), topic: id });
  const rows = about.pages?.flatMap(({ items }) => items) ?? [];
  const all = type === "session" ? "All that came from it" : "All about it";
  return (
    <div className={styles.inner}>
      <Top {...ways} onMap={() => onMap(id)}>{type === "session" ? "Session" : "Topic"}</Top>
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
  const { value, problem, change } = useGraphNode(host, { id });
  // While the next node is read the one before stays, so that walking along does not blink.
  const [shown, setShown] = useState<{ id: string; answer: GraphNodeAnswer } | null>(null);
  if (value !== null && shown?.answer !== value) setShown({ id, answer: value });
  const answer = value ?? (problem === null ? (shown?.answer ?? null) : null);
  const inside = ((): ReactElement => {
    if (answer?.node != null && answer.neighbours !== null) {
      const { node, neighbours } = answer;
      return node.kind === "signal" ? <PieceNode key={node.id} {...rest} node={node} neighbours={neighbours} change={change} /> : <TopicNode key={node.id} {...rest} node={node} neighbours={neighbours} />;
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
