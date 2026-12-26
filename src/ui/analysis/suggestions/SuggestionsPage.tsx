// Analysis › Suggestions: what to do differently, for the user to decide, and the contradictions in the graph. Run optimization is in the head; under
// it the cards of one state at a time. The route `analysis/suggestions/<id>` opens one, in whatever state it is.

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { leadEnded } from "../../../shared/analysis-leads.ts";
import type { SettleParams } from "../../../shared/analysis-runs.ts";
import type { SuggestionState, SuggestionTold } from "../../../shared/suggestions.ts";
import { copyText } from "../../core/clipboard.ts";
import { AnalysisIcon, WarningIcon } from "../../core/icons.tsx";
import type { PageProps } from "../../core/page.ts";
import { analysisPageOf, analysisRoute } from "../../core/routes.ts";
import { StatePage } from "../../core/StatePage.tsx";
import { Toast } from "../../core/Toast.tsx";
import { useNow } from "../../core/useNow.ts";
import { useProjects } from "../../core/useProjects.ts";
import { ALL_PROJECTS } from "../../core/useScopeName.ts";
import { useToast } from "../../core/useToast.ts";
import { useSessions } from "../../sessions/useSessions.ts";
import { useContradictions } from "../data/useContradictions.ts";
import { useLeads } from "../data/useLeads.ts";
import { useSuggestionSteps } from "../data/useSuggestions.ts";
import { countText, numberText } from "../parts/format.ts";
import { Page, PageBody, PageTitle } from "../parts/Page.tsx";
import { refusalOf, unansweredText } from "../parts/problem.ts";
import { ProjectFilter } from "../parts/ProjectFilter.tsx";
import { States, type StateOption } from "../parts/States.tsx";
import { Unanswered } from "../parts/Unanswered.tsx";
import { Card } from "./Card.tsx";
import { Contradiction } from "./Contradiction.tsx";
import { byState, failureText, fits, placeOf, reasonText, type ProjectNames } from "./model.ts";
import { Optimize } from "./Optimize.tsx";
import { ToApply } from "./ToApply.tsx";
import { useMoves, type Moved } from "./useMoves.ts";
import styles from "./Suggestions.module.css";

const CLOCK_MS = 30_000;
/** Of the ones decided long ago, at first. */
const FIRST = 10;
const NO_NAMES: ProjectNames = new Map();
const NO_SESSIONS: ReadonlyMap<string, never> = new Map<string, never>();

export function SuggestionsPage({ host, route, navigate }: PageProps): ReactElement {
  const { value, problem, accept, refuse, apply, back } = useMoves(host);
  const { forAgent } = useSuggestionSteps(host);
  const contradictions = useContradictions(host);
  const names = useProjects(host) ?? NO_NAMES;
  const sessions = useSessions(host).copy?.byId ?? NO_SESSIONS;
  const now = useNow(CLOCK_MS);
  const { toast, show } = useToast();
  const leads = useLeads(host, show);
  const scroll = useRef<HTMLDivElement>(null);

  const [filter, setFilter] = useState<string | null>(null);
  const [state, setState] = useState<SuggestionState>("new");
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  /** The user's own wordings, by suggestion: one stays when it could not be accepted. */
  const [drafts, setDrafts] = useState<ReadonlyMap<number, string>>(new Map());

  const target = analysisPageOf(route)?.target ?? null;
  /** The target the page went to last. */
  const [shownTarget, setShownTarget] = useState<string | null>(null);
  if (value !== null && target !== shownTarget) {
    setShownTarget(target);
    const found = value.suggestions.find(({ id }) => String(id) === target);
    if (found !== undefined) {
      setState(found.state);
      if (!fits(found, filter)) setFilter(null);
      setOpened(new Set([...opened, found.id]));
    }
  }
  useEffect(() => {
    if (shownTarget === null) return;
    const element = document.getElementById(`suggestion-${shownTarget}`);
    if (element === null) show("This suggestion is not there anymore.", null);
    else element.scrollIntoView({ block: "start" });
  }, [shownTarget, show]);

  const toTop = (): void => scroll.current?.scrollTo(0, 0);
  const choose = (next: SuggestionState): void => {
    setState(next);
    // A reload would go back to the target.
    if (target !== null) navigate(analysisRoute("suggestions"));
    toTop();
  };
  const toggle = (id: number): void =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const setDraft = (id: number, draft: string | null): void =>
    setDrafts((was) => {
      const next = new Map(was);
      if (draft === null) next.delete(id);
      else next.set(id, draft);
      return next;
    });

  /** Say what came of a step on one suggestion: `text` with `undo`, or why not. */
  const tell = (step: Promise<Moved>, text: string, unchanged: string, undo: () => void): Promise<boolean> =>
    step.then(({ failed: [bad] }) => {
      if (bad === undefined) show(text, undo);
      else sayNo(bad.err, unchanged);
      return bad === undefined;
    });
  const sayNo = (err: unknown, unchanged: string): void => {
    const { text, title } = refusalOf(err, unchanged);
    show(text, null, title);
  };
  /** An Undo says something only when it did not work. */
  const undoing = (step: Promise<Moved>): void =>
    void step.then(({ done, failed }) => {
      const [bad] = failed;
      if (bad !== undefined) sayNo(bad.err, failed.length === 1 && done.length === 0 ? "It was not undone." : `${countText(failed.length, "suggestion")} of ${numberText(done.length + failed.length)} could not be undone.`);
    });

  const onAccept = (id: number, text?: string): void => {
    void tell(accept(id, text), "Accepted. It waits under To apply", "The suggestion was not accepted.", () => undoing(back([id], "accepted"))).then((done) => {
      if (done) setDraft(id, null);
    });
  };
  const onRefuse = (id: number, why: { reason?: string; inDocs?: boolean }): void => {
    const reason = reasonText({ reason: why.reason ?? null, inDocs: why.inDocs ?? false });
    void tell(refuse({ id, ...why }), reason === null ? "Refused" : `Refused: ${reason}`, "The suggestion was not refused.", () => undoing(back([id], "refused")));
  };
  const onBack = ({ id, state: from, ownText, refused }: SuggestionTold): void => {
    const again = (): Promise<Moved> =>
      from === "applied" ? apply([id]) : from === "accepted" ? accept(id, ownText ?? undefined) : refuse({ id, ...(refused?.reason == null ? {} : { reason: refused.reason }), ...(refused?.inDocs === true ? { inDocs: true } : {}) });
    void tell(back([id], from), from === "applied" ? "Back under To apply" : "Back under To decide", "It was not taken back.", () => undoing(again()));
  };
  const onApply = (ids: number[]): void => {
    void apply(ids).then(({ done, failed }) => {
      const undo = done.length === 0 ? null : (): void => undoing(back(done, "applied"));
      const [bad] = failed;
      if (bad === undefined) show(done.length === 1 ? "Marked as applied" : `Marked ${countText(done.length, "suggestion")} as applied`, undo);
      else {
        const { text, title } = refusalOf(bad.err, ids.length === 1 ? "It was not marked as applied." : `${numberText(failed.length)} of ${countText(ids.length, "suggestion")} could not be marked as applied.`);
        show(text, undo, title);
      }
    });
  };
  const onCopy = (project: string | null): void => {
    forAgent(project)
      .then(async ({ ids, text }) => {
        if (ids.length === 0) return show("There is nothing to copy anymore", null);
        if (!(await copyText(text))) return show("The suggestions could not be copied. Click the page, then copy again", null);
        show(`Copied ${countText(ids.length, "suggestion")} for an agent, with the proof`, null);
      })
      .catch((err: unknown) => sayNo(err, "Nothing was copied."));
  };
  const onSettle = (params: SettleParams): void => {
    const undo = "both" in params ? (): void => void contradictions.settle({ ...params, undo: true }).catch((err: unknown) => sayNo(err, "It was not undone.")) : null;
    contradictions
      .settle(params)
      .then(() => show(undo === null ? "The other piece is replaced. It stays in the graph as an old one" : "Both stay in the graph", undo))
      .catch((err: unknown) => sayNo(err, "The contradiction was not settled."));
  };

  const of = byState(value?.suggestions ?? [], filter);
  const pairs = (contradictions.value?.pairs ?? []).filter((pair) => filter === null || pair.some((piece) => placeOf(piece, sessions, names).ids.includes(filter)));
  const options: StateOption<SuggestionState>[] = [
    { id: "new", label: "To decide", count: of.new.length + pairs.length, title: "Suggestions and contradictions that wait for your decision" },
    { id: "accepted", label: "To apply", count: of.accepted.length, title: "Accepted, and not yet in effect" },
    { id: "applied", label: "Applied", count: of.applied.length, title: "In effect" },
    { id: "refused", label: "Refused", count: of.refused.length, title: "They stay here. The next run reads them, so that it does not suggest the same again" },
  ];
  const card = (one: SuggestionTold): ReactElement => (
    <Card
      key={one.id}
      host={host}
      suggestion={one}
      names={names}
      sessions={sessions}
      now={now}
      open={opened.has(one.id)}
      onToggle={() => toggle(one.id)}
      draft={drafts.get(one.id) ?? null}
      onDraft={(draft) => setDraft(one.id, draft)}
      onAccept={(text) => onAccept(one.id, text)}
      onRefuse={(why) => onRefuse(one.id, why)}
      onBack={() => onBack(one)}
    />
  );
  const unreadPairs = contradictions.value === null && contradictions.problem !== null ? unansweredText("the contradictions", contradictions.problem) : null;
  const failure = value === null ? null : failureText(value, names, now, leadEnded(leads.leads, "work"));
  const isEmpty = value?.suggestions.length === 0;

  return (
    <Page testId="suggestions">
      <header className={styles.head}>
        <div className={styles.headTitle}>
          <PageTitle title="Suggestions" scope={ALL_PROJECTS} large />
        </div>
        <Optimize host={host} value={value} leads={leads} show={show} />
        <div className={styles.filters}>
          <ProjectFilter
            host={host}
            value={filter}
            onChange={(project) => {
              setFilter(project);
              toTop();
            }}
          />
          {value !== null && <States label="State" options={options} value={state} onChange={choose} />}
        </div>
      </header>
      {failure !== null && (
        <p className={styles.failure} role="alert" data-testid="optimize-failed">
          <WarningIcon size={14} />
          <span>{failure}</span>
        </p>
      )}
      {value === null ? (
        <Unanswered what="the suggestions" problem={problem} />
      ) : (
        <PageBody scroll={scroll}>
          <div className={styles.list} tabIndex={-1} data-list="">
            {isEmpty && (
              <div className={styles.empty}>
                <StatePage icon={<AnalysisIcon size={20} />} title="No suggestions yet" testId="suggestions-empty">
                  Run optimization looks at the analyzed sessions and suggests what to do differently to save time, effort or tokens. Nothing is changed by itself.
                </StatePage>
              </div>
            )}
            {state === "new" && !isEmpty && (
              <Section name="Waiting" count={of.new.length} testId="waiting">
                {of.new.length === 0 ? <p className={styles.nothing}>Nothing waits for you.</p> : <div className={styles.cards}>{of.new.map(card)}</div>}
              </Section>
            )}
            {state === "new" && pairs.length > 0 && (
              <Section name="Contradictions" count={pairs.length} hint="Two pieces in the graph cannot both hold. Pick the one that does." testId="contradictions">
                <div className={styles.cards}>
                  {pairs.map((pair) => (
                    <Contradiction key={`${pair[0].id} ${pair[1].id}`} pair={pair} names={names} sessions={sessions} now={now} onSettle={onSettle} />
                  ))}
                </div>
              </Section>
            )}
            {state === "new" && unreadPairs !== null && (
              <Section name="Contradictions" testId="contradictions-unread">
                <p className={styles.nothing}>
                  {unreadPairs.title}. {unreadPairs.text}
                </p>
              </Section>
            )}
            {state === "accepted" && !isEmpty && <ToApply list={of.accepted} names={names} now={now} target={shownTarget === null ? null : Number(shownTarget)} onCopy={onCopy} onApply={onApply} onBack={onBack} />}
            {(state === "applied" || state === "refused") && !isEmpty && (
              <Decided
                key={`${state} ${shownTarget ?? ""}`}
                testId={`section-${state}`}
                none={state === "applied" ? "Nothing is applied yet. Mark a suggestion under To apply once it is in effect." : "You refused none."}
                list={of[state]}
                target={shownTarget}
                card={card}
              />
            )}
          </div>
        </PageBody>
      )}
      {toast !== null && <Toast key={toast.key} toast={toast} />}
    </Page>
  );
}

function Section({ name, count, hint, testId, children }: { name: string; count?: number; hint?: string; testId: string; children: ReactNode }): ReactElement {
  return (
    <section className={styles.section} data-testid={`section-${testId}`}>
      <h2>
        {name}
        {count !== undefined && <span>{numberText(count)}</span>}
      </h2>
      {hint !== undefined && <p className={styles.hint}>{hint}</p>}
      {children}
    </section>
  );
}

/** The ones decided on, the newest ten at first. */
function Decided({ testId, none, list, target, card }: { testId: string; none: string; list: readonly SuggestionTold[]; target: string | null; card: (one: SuggestionTold) => ReactElement }): ReactElement {
  const [all, setAll] = useState(() => list.findIndex(({ id }) => String(id) === target) >= FIRST);
  return (
    <section className={styles.section} data-testid={testId}>
      {list.length === 0 ? <p className={styles.nothing}>{none}</p> : <div className={styles.cards}>{(all ? list : list.slice(0, FIRST)).map(card)}</div>}
      {list.length > FIRST && (
        <button type="button" className={`${styles.link} ${styles.showAll}`} aria-expanded={all} data-testid="show-all" onClick={() => setAll(!all)}>
          {all ? `Show the latest ${FIRST} only` : `Show all ${numberText(list.length)}`}
        </button>
      )}
    </section>
  );
}
