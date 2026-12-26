// One session or document in the list: what it is, how far it is, and, opened, what each step gave. A click on the row opens
// or closes it; a session's name is the link to its results.

import { memo, useRef, type MouseEvent, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { ListItem } from "../../../shared/analysis-runs.ts";
import type { LeadTold } from "../../../shared/analysis-leads.ts";
import type { DocumentTold } from "../../../shared/language.ts";
import type { Session } from "../../../shared/sessions.ts";
import { Button } from "../../core/Button.tsx";
import { ChevronIcon, DocIcon } from "../../core/icons.tsx";
import { LiveMark } from "../../core/LiveMark.tsx";
import type { ShowToast } from "../../core/useToast.ts";
import { kindTooltip } from "../../sessions/kind-model.ts";
import { KindGlyph } from "../../sessions/KindIcon.tsx";
import { formatAgo, formatStamp } from "../../sessions/table-model.ts";
import { markedResults, useMarking } from "../data/useMarking.ts";
import { useResults } from "../data/useResults.ts";
import { anyTokens } from "../parts/format.ts";
import { keyOf } from "../parts/item.ts";
import { OpenLead } from "../parts/OpenLead.tsx";
import { unansweredText } from "../parts/problem.ts";
import { Steps } from "../parts/Steps.tsx";
import { Tokens } from "../parts/Tokens.tsx";
import { AboutDocument, DocumentFinds } from "./DocumentDetails.tsx";
import { hasSteps, projectText, rowStateOf, sayOf, titleOf } from "./runs-model.ts";
import styles from "./runs.module.css";

/** How far a pointer may move between down and up and still be a click. */
const DRAG_PX = 4;

export interface RunRowProps {
  host: HostClient;
  item: ListItem;
  /** Of a session, once the sessions are read. */
  session: Session | undefined;
  /** Of a document: `null` when its file is gone, `undefined` while the folder is not read. */
  told: DocumentTold | null | undefined;
  suggestions: number;
  /** The agent that works on it, or is about to. */
  lead: LeadTold | null;
  /** Why the run that took it last did not finish. */
  badEnd: string | null;
  names: ReadonlyMap<string, string>;
  now: Date;
  open: boolean;
  busy: boolean;
  onToggle: (key: string) => void;
  onOpenSession: (id: string) => void;
  onAnalyze: (item: ListItem) => void;
  onOpenLead: (lead: LeadTold) => void;
  show: ShowToast;
}

export const RunRow = memo(function RunRow({ host, item, session, told, suggestions, lead, badEnd, names, now, open, busy, onToggle, onOpenSession, onAnalyze, onOpenLead, show }: RunRowProps): ReactElement {
  const { source, at, spent } = item;
  const isDocument = source.kind === "document";
  const state = rowStateOf(item);
  const key = keyOf(source);
  const details = hasSteps(item);
  const title = titleOf(item, session);
  const say = sayOf(item, session, suggestions, now, lead, badEnd);
  const waits = lead !== null && lead.waitsSince !== null;
  /** A document has no other page: its row opens, unless there is nothing to show yet. */
  const goes = !isDocument || details;
  const kind = isDocument ? "A document" : session === undefined ? undefined : kindTooltip(session);
  const does = isDocument ? "Show what it gave" : "Open the session’s results";
  const pressed = useRef({ x: 0, y: 0 });
  const press = ({ clientX, clientY }: MouseEvent): void => {
    pressed.current = { x: clientX, y: clientY };
  };
  /** Its own controls keep what they do. A pointer that was dragged selected words of the row, and asked for nothing:
   *  the selection itself does not tell, as a click on the row's empty space leaves it. */
  const fold = ({ target, clientX, clientY }: MouseEvent): void => {
    if ((target as Element).closest("button") !== null || Math.hypot(clientX - pressed.current.x, clientY - pressed.current.y) > DRAG_PX) return;
    onToggle(key);
  };
  return (
    <li className={styles.item} data-testid="run" data-row={key} data-id={source.id} data-state={state}>
      <div className={styles.row} data-folds={details ? "" : undefined} data-testid="run-row" onMouseDown={press} onClick={details ? fold : undefined}>
        {details ? (
          <button type="button" className={styles.chev} aria-expanded={open} aria-label={`Steps of ${title}`} title="Time and tokens of each step" data-testid="run-details" onClick={() => onToggle(key)}>
            <ChevronIcon size={14} />
          </button>
        ) : (
          <i />
        )}
        <span className={styles.icon} title={kind}>
          {waits ? <LiveMark state="needs-you" /> : state === "running" || lead !== null ? <LiveMark state="working" title="Running" /> : isDocument ? <DocIcon size={14} /> : <KindGlyph kind={session?.kind ?? "yours"} />}
        </span>
        <div className={styles.main}>
          {goes ? (
            <button
              type="button"
              className={isDocument ? styles.name : `${styles.name} ${styles.goes}`}
              title={`${title}\n${does}`}
              aria-expanded={isDocument ? open : undefined}
              data-row-main
              data-testid="run-main"
              onClick={() => (isDocument ? onToggle(key) : onOpenSession(source.id))}
            >
              {title}
            </button>
          ) : (
            <span className={styles.name} title={title}>
              {title}
            </span>
          )}
          <span className={styles.say} data-tone={state === "failed" ? "bad" : undefined} title={state === "failed" || state === "skipped" || (badEnd !== null && lead === null) ? say : undefined} data-testid="run-say">
            {say}
          </span>
        </div>
        <span className={styles.project} title={isDocument ? undefined : projectText(item.project, names)}>
          {isDocument ? "Document" : projectText(item.project, names)}
        </span>
        <span className={styles.tokens}>{spent !== null && anyTokens(spent.tokens) && <Tokens of={spent.tokens} />}</span>
        <span className={styles.when} title={at === null ? undefined : formatStamp(at, now)}>
          {at === null ? "" : formatAgo(at, now)}
        </span>
        <span className={styles.act}>
          {lead !== null ? (
            <OpenLead lead={lead} onOpen={onOpenLead} />
          ) : state === "failed" ? (
            <Button disabled={busy} data-testid="try-again" onClick={() => onAnalyze(item)}>
              Try again
            </Button>
          ) : state === "waiting" || (state === "skipped" && !isDocument) ? (
            <Button disabled={busy} title="Analyze it now" data-testid="run-one" onClick={() => onAnalyze(item)}>
              Analyze
            </Button>
          ) : null}
        </span>
      </div>
      {open && details && <Details host={host} item={item} title={title} told={told} show={show} />}
    </li>
  );
});

function Details({ host, item: { source }, title, told, show }: Pick<RunRowProps, "host" | "item" | "told" | "show"> & { title: string }): ReactElement {
  const { value, problem, change } = useResults(host, source);
  const mark = useMarking(host, change, markedResults, show);
  const unanswered = unansweredText("the steps", problem);
  return (
    <div className={styles.details} data-testid="run-opened">
      {source.kind === "document" && told !== undefined && <AboutDocument told={told} />}
      {value === null ? (
        <p className={styles.reading}>{problem === null ? `${unanswered.title}…` : `${unanswered.title}. ${unanswered.text}`}</p>
      ) : (
        <>
          {source.kind === "document" && <DocumentFinds results={value} mark={mark} />}
          <Steps results={value} title={title} mark={mark} />
        </>
      )}
    </div>
  );
}
