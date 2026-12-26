// What the analysis found in a session, all in one box to be read in one go: knowledge, language, facts, suggestions, and behind two closed
// lines what the reviewing agent dropped and how it was analyzed.

import { useState, type ReactElement, type ReactNode } from "react";
import type { HostClient } from "pomade-kit/sdk";
import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { SessionFacts } from "../../../shared/analysis.ts";
import type { AnalysisResults, KnowledgeFind, LanguageFind } from "../../../shared/analysis-runs.ts";
import { readsOf } from "../../../shared/session-reads.ts";
import type { Session } from "../../../shared/sessions.ts";
import { Button } from "../../core/Button.tsx";
import { ArrowIcon, ChevronIcon } from "../../core/icons.tsx";
import { useOpenTarget } from "../../core/open-target.ts";
import detail from "../../sessions/DetailPanel.module.css";
import { useLanguageSettings } from "../data/useAnalysisSettings.ts";
import { costText, countText, durationText, numberText, tokensText } from "../parts/format.ts";
import {
  SUGGESTION_STATE_TEXT,
  allTokens,
  compared,
  droppedOf,
  languageOf,
  languageTypeText,
  piecesOf,
  stepRows,
  subAgentsPercent,
  typeText,
  unreadText,
  whyText,
  type Fate,
  type Offer,
  type Word,
} from "./results-model.ts";
import { useHabitTimes } from "./useAnalysis.ts";
import { MarkedItem } from "./Wrong.tsx";
import styles from "./SessionResults.module.css";

/** How many of a group's rows show at first. One more than these shows too, for a button would take its place. */
const FIRST = 4;

export type OnMark = (kind: "knowledge" | "language", id: number, wrong: boolean, note: string) => void;

export interface GroupsProps {
  host: HostClient;
  session: Session;
  results: AnalysisResults;
  onMark: OnMark;
  /** Read it once more, or what is new in it; `null`: it is being read. */
  offer: Offer | null;
  starting: boolean;
  onAnalyze: () => void;
}

export function Groups({ host, session, results, onMark, offer, starting, onAnalyze }: GroupsProps): ReactElement {
  const open = useOpenTarget();
  const reads = readsOf(session);
  const { value: language } = useLanguageSettings(host);
  const knowledge = piecesOf(results);
  const finds = languageOf(results);
  const timesOf = useHabitTimes(host, finds.some(({ habit }) => habit !== null));
  const dropped = droppedOf(results);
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
      <Group name="Knowledge" none={unreadText(results.item, "knowledge") ?? "Nothing that a later session would need."} testId="group-knowledge">
        {knowledge.map(({ find, fate }) => (
          <Knowledge key={find.id} find={find} fate={fate} onMark={onMark} />
        ))}
      </Group>
      <Group name="Language" none={noLanguage} testId="group-language">
        {finds.map((find) => (
          <Language key={find.id} find={find} times={timesOf(find)} onMark={onMark} />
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
        <Steps results={results} />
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

function Group({ name, none, testId, children }: { name: string; none: ReactNode; testId: string; children: ReactElement[] }): ReactElement {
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
      {long && (
        <button type="button" className={`${styles.link} ${styles.showAll}`} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Show the first ${FIRST} only` : `Show all ${numberText(total)}`}
        </button>
      )}
    </section>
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
      onMark={(wrong, note) => onMark("knowledge", find.id, wrong, note)}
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

const Words = ({ words, as }: { words: Word[]; as: "yours" | "better" }): ReactElement => (
  <>
    {words.map(({ text, changed }, i) =>
      changed ? (
        <mark key={i} className={styles.changed} data-as={as}>
          {text}
        </mark>
      ) : (
        text
      ),
    )}
  </>
);

function Language({ find, times, onMark }: { find: LanguageFind; times: number; onMark: OnMark }): ReactElement {
  // A style is a pattern of the user's own, and nothing better stands beside it.
  const style = find.type === "style";
  const { yours, better } = style ? { yours: [{ text: find.quote, changed: false }], better: [{ text: find.finding, changed: false }] } : compared(find.quote, find.finding);
  return (
    <MarkedItem
      mark={find.mark}
      onMark={(wrong, note) => onMark("language", find.id, wrong, note)}
      testId="find"
      head={
        <>
          <span className={styles.type}>{languageTypeText(find.type)}</span>
          {times > 1 && (
            <span className={styles.chip} title="Found this many times in all sessions so far">
              {countText(times, "time")} so far
            </span>
          )}
        </>
      }
    >
      <p className={styles.yours} data-testid="yours" title={find.context ?? undefined}>
        <Words words={yours} as="yours" />
      </p>
      <p className={styles.better} data-testid="better">
        {!style && (
          <span className={styles.arrow}>
            <ArrowIcon />
          </span>
        )}
        <span>
          <Words words={better} as="better" />
        </span>
      </p>
      {whyText(find).map((text) => (
        <p key={text} className={styles.why}>
          {text}
        </p>
      ))}
    </MarkedItem>
  );
}

function Fact({ name, value, more }: { name: string; value: string | null; more?: string }): ReactElement {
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
      <Fact name="Tokens" value={tokensText(allTokens(facts.tokens))} />
    </dl>
  );
}

/** Time and tokens of each step, and the version of the skill that did it. */
function Steps({ results }: { results: AnalysisResults }): ReactElement {
  return (
    <table className={styles.steps} data-testid="steps">
      <thead>
        <tr>
          <th>Step</th>
          <th className={styles.gaveColumn}>Gave</th>
          <th>Done by</th>
          <th>Time</th>
          <th>Tokens</th>
        </tr>
      </thead>
      <tbody>
        {stepRows(results).map(({ name, gave, by, ms, tokens, stopped }) => (
          <tr key={name} data-stopped={stopped ? "" : undefined}>
            <td>
              {name}
              <small>{gave}</small>
            </td>
            <td className={styles.gaveColumn}>{gave}</td>
            <td>{by}</td>
            <td data-name="Time">{ms === null ? "—" : durationText(ms)}</td>
            <td data-name="Tokens">{tokens === null ? "—" : tokensText(tokens)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
