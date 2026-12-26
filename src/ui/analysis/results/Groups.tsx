// What the analysis found in a session, all in one box to be read in one go: knowledge, language, facts, suggestions, and behind two closed
// lines what the reviewing agent dropped and how it was analyzed.

import { useState, type ReactElement, type ReactNode } from "react";
import type { HostClient } from "pomade-kit/sdk";
import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { SessionFacts } from "../../../shared/analysis.ts";
import type { AnalysisResults, KnowledgeFind } from "../../../shared/analysis-runs.ts";
import { readsOf } from "../../../shared/session-reads.ts";
import type { Session } from "../../../shared/sessions.ts";
import { Button } from "../../core/Button.tsx";
import { ChevronIcon, OpenIcon } from "../../core/icons.tsx";
import { useOpenTarget } from "../../core/open-target.ts";
import { rowName } from "../../sessions/table-model.ts";
import detail from "../../sessions/DetailPanel.module.css";
import { useLanguageSettings } from "../data/useAnalysisSettings.ts";
import type { MarkIt } from "../data/useMarking.ts";
import { costText, countText, durationText, numberText, typeText } from "../parts/format.ts";
import { GroundsText } from "../parts/GroundsText.tsx";
import { languageOf } from "../parts/item.ts";
import { LanguageItem, type LanguageItemProps } from "../parts/LanguageItem.tsx";
import { Steps } from "../parts/Steps.tsx";
import { Tokens } from "../parts/Tokens.tsx";
import { MarkedItem, type OnMark } from "../parts/Wrong.tsx";
import { SUGGESTION_STATE_TEXT, droppedOf, piecesOf, subAgentsPercent, unreadText, type Fate, type Offer } from "./results-model.ts";
import { useHabitTimes } from "./useAnalysis.ts";
import styles from "./SessionResults.module.css";

/** How many of a group's rows show at first. One more than these shows too, for a button would take its place. */
const FIRST = 4;

export interface GroupsProps {
  host: HostClient;
  session: Session;
  results: AnalysisResults;
  mark: MarkIt;
  /** Read it once more, or what is new in it; `null`: it is being read. */
  offer: Offer | null;
  starting: boolean;
  onAnalyze: () => void;
}

export function Groups({ host, session, results, mark, offer, starting, onAnalyze }: GroupsProps): ReactElement {
  const open = useOpenTarget();
  const reads = readsOf(session);
  const { value: language } = useLanguageSettings(host);
  const knowledge = piecesOf(results);
  const finds = languageOf(results);
  const timesOf = useHabitTimes(host, finds.some(({ habit }) => habit !== null));
  const dropped = droppedOf(results);
  /** The pieces of the graph they are: two finds may be the same one. */
  const inGraph = new Set(knowledge.flatMap(({ find: { signal, graph } }) => (signal === null || graph === null ? [] : [signal]))).size;
  const project = session.record?.project ?? session.attribution.projects[0] ?? WORKSPACE_PROJECT_ID;
  const noLanguage = !reads.streams.includes("language") ? (
    "Not read in a crewmate’s session."
  ) : language?.switchedOff.includes(project) === true ? (
    <>
      Off for this project.{" "}
      <button type="button" className={styles.link} onClick={() => open({ kind: "settings" })}>
        Settings
      </button>
    </>
  ) : (
    (unreadText(results.item, "language") ?? "Nothing to say about your English here.")
  );

  return (
    <>
      <Group name="Knowledge" none={unreadText(results.item, "knowledge") ?? "Nothing that a later session would need."} testId="group-knowledge" full={inGraph === 0 ? null : <FullList pieces={inGraph} onOpen={() => open({ kind: "graph", session: session.id, apart: true })} />}>
        {knowledge.map(({ find, fate }) => (
          <Knowledge key={find.id} find={find} fate={fate} onMark={(to) => mark({ kind: "knowledge", id: find.id }, to, find.mark)} />
        ))}
      </Group>
      <Group name="Language" none={noLanguage} testId="group-language">
        {finds.map((find) => (
          <LanguageItem key={find.id} find={find} times={soFar(timesOf(find))} onMark={(to) => mark({ kind: "language", id: find.id }, to, find.mark)} />
        ))}
      </Group>
      <section className={styles.group} data-testid="group-facts">
        <h4>Facts</h4>
        {results.facts === null ? <p className={styles.nothing}>Not counted yet.</p> : <Facts facts={results.facts} talked={reads.user} />}
      </section>
      <Group name="Suggestions" none="No suggestion takes its proof from this session." testId="group-suggestions">
        {results.suggestions.map(({ id, title, state }) => (
          <li key={id} className={styles.suggestion}>
            <button type="button" className={styles.itemText} title="Open it on the Suggestions page" onClick={() => open({ kind: "suggestion", id })}>
              {title}
            </button>
            <span className={styles.faint}>{SUGGESTION_STATE_TEXT[state]}</span>
          </li>
        ))}
      </Group>
      {dropped.length === 0 ? (
        <p className={styles.moreNone}>The reviewer dropped nothing</p>
      ) : (
        <More label={`${countText(dropped.length, "piece")} dropped by the reviewer`} testId="dropped">
          <ul className={styles.dropped}>
            {dropped.map(({ id, text, decisionReason }) => (
              <li key={id}>
                <span>{text}</span>
                <span className={styles.faint}>{decisionReason ?? "No reason given"}</span>
              </li>
            ))}
          </ul>
        </More>
      )}
      <More label="How it was analyzed" testId="how">
        <div className={styles.steps}>
          <Steps results={results} title={rowName(session).text} mark={mark} apart />
        </div>
        {offer !== null && (
          <div className={styles.again}>
            <Button disabled={offer.off !== null || starting} title={offer.off ?? offer.title} data-testid="analyze-again" onClick={onAnalyze}>
              {offer.label}
            </Button>
          </div>
        )}
      </More>
    </>
  );
}

/** `full`: where the rest is read, in place of "Show all". */
function Group({ name, none, testId, full = null, children }: { name: string; none: ReactNode; testId: string; full?: ReactElement | null; children: ReactElement[] }): ReactElement {
  const [all, setAll] = useState(false);
  const total = children.length;
  const long = total > FIRST + 1;
  return (
    <section className={styles.group} data-testid={testId}>
      <h4>
        {name}
        {total > 0 && <span>{numberText(total)}</span>}
      </h4>
      {total === 0 ? <p className={styles.nothing}>{none}</p> : <ul className={styles.items}>{all || !long ? children : children.slice(0, FIRST)}</ul>}
      {long && full}
      {long && full === null && (
        <button type="button" className={`${styles.link} ${styles.showAll}`} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Show the first ${FIRST} only` : `Show all ${numberText(total)}`}
        </button>
      )}
    </section>
  );
}

function FullList({ pieces, onOpen }: { pieces: number; onOpen: () => void }): ReactElement {
  return (
    <p className={styles.full}>
      <button type="button" className={styles.link} title="All its pieces in the Graph, in a tab of its own" data-testid="open-full-list" onClick={onOpen}>
        Open full list in a new tab
        <OpenIcon size={12} />
      </button>
      <span>{countText(pieces, "piece")}</span>
    </p>
  );
}

function More({ label, testId, children }: { label: string; testId: string; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.more}>
      <button type="button" aria-expanded={open} data-testid={testId} onClick={() => setOpen(!open)}>
        <span className={styles.chevron}>
          <ChevronIcon size={12} />
        </span>
        {label}
      </button>
      {open && children}
    </div>
  );
}

function Knowledge({ find, fate, onMark }: { find: KnowledgeFind; fate: Fate; onMark: OnMark }): ReactElement {
  const open = useOpenTarget();
  const { signal, graph } = find;
  const other = graph?.other ?? null;
  return (
    <MarkedItem
      mark={find.mark}
      onMark={onMark}
      testId="knowledge"
      head={
        <>
          <span className={styles.type}>{typeText(find.type)}</span>
          <span className={styles.chip} data-tone={fate.tone} title={fate.title} data-testid="fate">
            {fate.text}
          </span>
        </>
      }
    >
      {signal === null || graph === null ? (
        <p className={styles.plain} title={signal === null ? undefined : "It is in another graph than the one in Settings, or the graph cannot be read now"}>
          {find.text}
        </p>
      ) : (
        <button type="button" className={styles.itemText} title="Open it in the graph" onClick={() => open({ kind: "piece", id: signal })}>
          {find.text}
        </button>
      )}
      <GroundsText of={find} />
      {find.quote === "" ? <p className={styles.noQuote}>No quote</p> : <blockquote className={styles.quote}>“{find.quote}”</blockquote>}
      {other !== null && (fate.kind === "replaced" || fate.kind === "contradicts") && (
        <p className={styles.other}>
          <span>{fate.kind === "replaced" ? "The older one:" : "The other one:"}</span>{" "}
          <button type="button" className={styles.link} title={other.text} onClick={() => open({ kind: "piece", id: other.id })}>
            {short(other.text)}
          </button>
        </p>
      )}
    </MarkedItem>
  );
}
const SHORT = 90;
const short = (text: string): string => (text.length > SHORT ? `${text.slice(0, SHORT - 1).trimEnd()}…` : text);

const soFar = (times: number): LanguageItemProps["times"] => (times > 1 ? { text: `${countText(times, "time")} so far`, title: "Found this many times in all sessions so far" } : null);

function Fact({ name, value, more }: { name: string; value: ReactNode; more?: string }): ReactElement {
  return (
    <>
      <dt>{name}</dt>
      <dd>
        {value}
        {more !== undefined && <span className={styles.faint}>{more}</span>}
      </dd>
    </>
  );
}

/** `talked`: the user speaks in the session. */
function Facts({ facts, talked }: { facts: SessionFacts; talked: boolean }): ReactElement {
  const { time, turns, user, testRuns, subAgents, compactions, costUsd } = facts;
  const failed = testRuns.filter((run) => run.failed).length;
  const percent = subAgentsPercent(facts);
  const byHand = compactions.length > 0 && compactions.every((one) => one.byHand === true);
  return (
    <dl className={detail.facts}>
      <Fact name="Agent worked" value={durationText(time.workedMs)} more={`in ${countText(turns.length, "turn")}`} />
      {talked && time.waitedForUserMs > 0 ? <Fact name="Waited for you" value={durationText(time.waitedForUserMs)} more="nights and breaks too" /> : <Fact name="Waited for you" value={null} more="Never" />}
      {talked && user.messages > 0 ? <Fact name="Your effort" value={countText(user.messages, "message")} more={`${countText(user.words, "word")} typed`} /> : <Fact name="Your effort" value={null} more="None" />}
      {testRuns.length === 0 ? <Fact name="Tests" value={null} more="None ran" /> : <Fact name="Tests" value={`${countText(testRuns.length, "run")}, ${durationText(time.testsMs)}`} more={failed === 0 ? "none failed" : `${numberText(failed)} failed`} />}
      {subAgents.length === 0 ? (
        <Fact name="Sub-agents" value={null} more="None" />
      ) : (
        <Fact name="Sub-agents" value={numberText(subAgents.length)} {...(percent === null || costUsd === null ? {} : { more: `${percent}% of ${costText(costUsd)}` })} />
      )}
      {compactions.length === 0 ? <Fact name="Compactions" value={null} more="None" /> : <Fact name="Compactions" value={numberText(compactions.length)} more={byHand ? "you asked for it" : "the context was full"} />}
      <Fact name="Tokens" value={<Tokens of={facts.tokens} />} />
    </dl>
  );
}
