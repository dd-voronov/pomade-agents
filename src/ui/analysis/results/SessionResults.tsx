// The part Analysis of a session's panel (docs/modules/analysis/ui.md): one line, what the analysis gave or why there is nothing yet, and once it is
// opened all that was found. Closed, only the line is asked for (`analysis.glance`); the finds are read when it opens.

import { useCallback, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { HostClient } from "pomade-kit/sdk";

import type { AnalysisResults, SourceRef } from "../../../shared/analysis-runs.ts";
import type { Session } from "../../../shared/sessions.ts";
import { Button } from "../../core/Button.tsx";
import { ChevronIcon, WarningIcon } from "../../core/icons.tsx";
import { LiveMark } from "../../core/LiveMark.tsx";
import { Toast } from "../../core/Toast.tsx";
import { useNow } from "../../core/useNow.ts";
import { useToast } from "../../core/useToast.ts";
import detail from "../../sessions/DetailPanel.module.css";
import { useMark, useResults } from "../data/useResults.ts";
import { refusalOf, unansweredText } from "../parts/problem.ts";
import { Groups, type OnMark } from "./Groups.tsx";
import { analyzedText, gaveText, hasResults, lineOf, offerOf, type Line, type Offer } from "./results-model.ts";
import { useAnalyze, useGlance } from "./useAnalysis.ts";
import styles from "./SessionResults.module.css";

const CLOCK_MS = 30_000;

export interface SessionResultsProps {
  host: HostClient;
  /** One for the life of the component (`key`). */
  session: Session;
  /** The tab's route has it open: a link from another page led here (`sessionResultsRoute`). */
  open: boolean;
  /** Opens or closes it in the route, so that a reload shows the same. */
  onOpen: (open: boolean) => void;
}

/** The finds that a mark on one is on: a piece of the graph is marked, whichever find says it. */
function marked(results: AnalysisResults, kind: "knowledge" | "language", id: number, mark: { note: string | null; markedAt: string } | null): AnalysisResults {
  if (kind === "language") return { ...results, language: results.language.map((find) => (find.id === id ? { ...find, mark } : find)) };
  const signal = results.knowledge.find((find) => find.id === id)?.signal ?? null;
  return { ...results, knowledge: results.knowledge.map((find) => (find.id === id || (signal !== null && find.signal === signal) ? { ...find, mark } : find)) };
}

export function SessionResults({ host, session, open, onOpen }: SessionResultsProps): ReactElement {
  const now = useNow(CLOCK_MS);
  const { toast, show } = useToast();
  const { value: glance, problem } = useGlance(host, session.id);
  const has = glance !== null && hasResults(glance.item);
  const [source] = useState<SourceRef>({ kind: "session", id: session.id });
  const results = useResults(host, open && has ? source : null);
  const { change } = results;
  const mark = useMark(host);
  const analyze = useAnalyze(host, show);
  const [starting, setStarting] = useState(false);

  // A link from another page led to the results, so the panel opens at them, once they are there.
  const box = useRef<HTMLElement>(null);
  const arrived = useRef(open);
  const there = glance !== null && (!has || results.value !== null);
  useLayoutEffect(() => {
    if (!there || !arrived.current) return;
    arrived.current = false;
    box.current?.scrollIntoView({ block: "start" });
  }, [there]);

  const onMark = useCallback<OnMark>(
    (kind, id, wrong, note) => {
      const set = (now: boolean, words: string): Promise<void> =>
        change(
          async () => {
            await mark({ kind, id, wrong: now, ...(now && words !== "" ? { note: words } : {}) });
            return null;
          },
          (held) => marked(held, kind, id, now ? { note: words === "" ? null : words, markedAt: new Date().toISOString() } : null),
        );
      const refused = (unchanged: string) => (err: unknown) => {
        const { text, title } = refusalOf(err, unchanged);
        show(text, null, title);
      };
      const takeBack = (): Promise<void> => set(false, "").then(() => show("The mark is taken back", null), refused("The mark was not taken back."));
      if (!wrong) return void takeBack();
      set(true, note).then(() => show(kind === "knowledge" ? "Marked as wrong. Search leaves it out now, for agents too" : "Marked as wrong", () => void takeBack()), refused("It was not marked."));
    },
    [change, mark, show],
  );

  const offer = glance === null ? null : offerOf(session, glance);
  const onAnalyze = (): void => {
    if (offer === null) return;
    setStarting(true);
    void analyze([session.id], offer.how).finally(() => setStarting(false));
  };
  const line = glance === null ? null : lineOf(session, glance, now);

  return (
    <section ref={box} className={detail.section} data-testid="session-results" data-session={session.id} data-open={open ? "" : undefined} data-state={glance === null ? "reading" : (glance.item?.state ?? "none")}>
      <h3 className={detail.label}>Analysis</h3>
      <div className={styles.block}>
        {glance === null && <Unread problem={problem} what="the analysis" />}
        {line !== null && <NothingNew line={line} offer={offer} starting={starting} onAnalyze={onAnalyze} />}
        {glance !== null && glance.item !== null && has && (
          <div className={line === null ? undefined : styles.under}>
            <button type="button" className={styles.summary} aria-expanded={open} data-testid="results-toggle" onClick={() => onOpen(!open)}>
              <span className={styles.chevron}>
                <ChevronIcon size={14} />
              </span>
              <Summary gave={gaveText(glance.gave)} {...analyzedText(glance.item, now)} />
            </button>
            {open &&
              (results.value === null ? (
                <div className={styles.group}>
                  <Unread problem={results.problem} what="what was found" />
                </div>
              ) : (
                <Groups host={host} session={session} results={results.value} onMark={onMark} offer={line === null ? offer : null} starting={starting} onAnalyze={onAnalyze} />
              ))}
          </div>
        )}
      </div>
      {/* The panel is a container of its own, and what is fixed stands in the window. */}
      {toast !== null && createPortal(<Toast key={toast.key} toast={toast} />, document.body)}
    </section>
  );
}

const Summary = ({ gave, text, title }: { gave: string; text: string; title?: string }): ReactElement => (
  <span className={styles.summaryText}>
    <b data-testid="results-gave">{gave}</b>
    <span title={title} data-testid="results-when">
      {text}
    </span>
  </span>
);

/** As high as the line that comes, so that nothing under it moves. */
function Unread({ problem, what }: { problem: unknown; what: string }): ReactElement {
  const { title, text } = unansweredText(what, problem);
  return (
    <div className={styles.none} data-testid={problem === null ? "results-reading" : "results-unanswered"}>
      <div className={styles.noneText} data-faint={problem === null ? "" : undefined}>
        <b>{title}</b>
        <span>{text}</span>
      </div>
    </div>
  );
}

/** Why there is nothing, or what went wrong, and the button that changes it. */
function NothingNew({ line, offer, starting, onAnalyze }: { line: Line; offer: Offer | null; starting: boolean; onAnalyze: () => void }): ReactElement {
  return (
    <div className={styles.none} data-testid="results-none">
      {line.tone === "running" && (
        <span className={styles.noneMark}>
          <LiveMark state="working" title="Being analyzed" />
        </span>
      )}
      {line.tone === "failed" && (
        <span className={styles.noneMark} data-bad="">
          <WarningIcon size={14} />
        </span>
      )}
      <div className={styles.noneText}>
        <b>{line.head}</b>
        <span title={line.title}>{line.why}</span>
      </div>
      {offer !== null && (
        <Button disabled={offer.off !== null || starting} title={offer.off ?? offer.title} data-testid="analyze-now" onClick={onAnalyze}>
          {offer.label}
        </Button>
      )}
    </div>
  );
}
