// Sessions › Numbers: what the sessions of the tab’s project cost and took. Every session counts, of any kind and status.

import { useMemo, useState, type ReactElement, type ReactNode } from "react";
import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { NUMBERS_PERIODS, type NumbersAnswer, type NumbersPeriod } from "../../../shared/numbers.ts";
import type { PageProps } from "../../core/page.ts";
import { useNow } from "../../core/useNow.ts";
import { useProjects } from "../../core/useProjects.ts";
import { useScopeName } from "../../core/useScopeName.ts";
import { useNumbers } from "../data/useNumbers.ts";
import { countText } from "../parts/format.ts";
import { Page, PageBody, PageHead, PageToolbar } from "../parts/Page.tsx";
import { Tokens } from "../parts/Tokens.tsx";
import { Unanswered } from "../parts/Unanswered.tsx";
import { Expensive } from "./Expensive.tsx";
import styles from "./Numbers.module.css";
import { MEASURES, MEASURE_LABELS, PERIOD_LABELS, changeText, comparedText, perSessionText, shownValue, unpricedTitle, whyLines, wordsText, type Measure } from "./numbers-model.ts";
import { Projects, Splits } from "./Tables.tsx";
import { useSlots } from "./useSlots.ts";
import { Weeks } from "./Weeks.tsx";

const MINUTE = 60_000;

export function NumbersPage({ host }: PageProps): ReactElement {
  const project = host.welcome.project.id === WORKSPACE_PROJECT_ID ? null : host.welcome.project.id;
  const [period, setPeriod] = useState<NumbersPeriod>("30-days");
  const [measure, setMeasure] = useState<Measure>("cost");
  const { value, current, problem } = useNumbers(host, period, project);
  /** The period `value` is of: while another is added up, the numbers before stay, with their own words. */
  const [answered, setAnswered] = useState(period);
  if (current && answered !== period) setAnswered(period);
  const of = current ? period : answered;
  const now = useNow(MINUTE);
  const infos = useProjects(host);
  const names = useMemo(() => (infos === null ? null : new Map([...infos].map(([id, { name }]) => [id, name]))), [infos]);
  const slots = useSlots(value);
  // Before the stores were walked through, zeros would say that nothing happened.
  const answer = value === null || (value.indexing && value.total.sessions === 0) || (!current && problem !== null) ? null : value;
  const compared = answer === null ? null : comparedText(of, answer, now);
  return (
    <Page testId="numbers">
      <PageHead title="Numbers" scope={useScopeName(host)}>
        {answer !== null && <Counting answer={answer} />}
      </PageHead>
      <PageToolbar>
        <div className={styles.periods} role="group" aria-label="Period">
          {NUMBERS_PERIODS.map((one) => (
            <button key={one} type="button" aria-pressed={one === period} data-testid={`period-${one}`} onClick={() => setPeriod(one)}>
              {PERIOD_LABELS[one]}
            </button>
          ))}
        </div>
        {compared !== null && (
          <span className={styles.compared} title={`${compared.lead}${compared.text}`} data-testid="compared">
            <span>{compared.lead}</span>
            {compared.text}
          </span>
        )}
      </PageToolbar>
      {answer === null ? (
        <Unanswered what="the numbers" problem={problem} />
      ) : (
        <PageBody>
          <div className={styles.body} aria-busy={!current} data-testid="numbers-body">
            <div className={styles.tiles}>
              {MEASURES.map((one) => (
                <Total key={one} measure={one} answer={answer} now={now} chosen={one === measure} onChoose={() => setMeasure(one)} />
              ))}
            </div>
            <Weeks answer={answer} measure={measure} slots={slots} names={names} now={now} />
            {project === null && <Projects rows={answer.projects} measure={measure} slots={slots} names={names} />}
            <Expensive host={host} sessions={answer.expensive} names={project === null ? names : undefined} now={now} />
            <Splits answer={answer} />
            <div className={styles.why} data-testid="why-differs">
              {whyLines(answer, of).map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </div>
        </PageBody>
      )}
    </Page>
  );
}

/** What is still to come: at the end of the head, where it moves nothing when it goes. */
function Counting({ answer: { indexing, uncounted } }: { answer: NumbersAnswer }): ReactElement | null {
  if (indexing) return <span data-testid="counting">Reading the sessions…</span>;
  if (uncounted.waiting === 0) return null;
  return (
    <span data-testid="counting" title="Their cost is in already. Their work time, your messages and the tools come as they are counted.">
      {countText(uncounted.waiting, "session")} not counted yet
    </span>
  );
}

interface TotalProps {
  measure: Measure;
  answer: NumbersAnswer;
  now: Date;
  chosen: boolean;
  onChoose: () => void;
}

function underOf(measure: Measure, { total }: NumbersAnswer): ReactNode {
  switch (measure) {
    case "cost":
      return (
        <>
          <span className={styles.estimated}>estimated · </span>
          <Tokens of={total.tokens} /> tokens
        </>
      );
    case "work":
      return perSessionText(total);
    case "effort":
      return `${wordsText(total)} words typed`;
    case "sessions":
      return "active in this time";
  }
}

/** One of the four totals; a click shows it in the bars. */
function Total({ measure, answer, now, chosen, onChoose }: TotalProps): ReactElement {
  const { change, rest } = changeText(measure, answer, now);
  const unpriced = measure === "cost" ? unpricedTitle(answer.total) : undefined;
  return (
    <button type="button" className={styles.tile} aria-pressed={chosen} title={unpriced === undefined ? "Show it in the bars below" : `${unpriced}. Show it in the bars below`} data-testid={`total-${measure}`} onClick={onChoose}>
      <span>{MEASURE_LABELS[measure]}</span>
      <b>
        {shownValue(measure, answer.total)}
        {measure === "effort" && <small>{answer.total.messages === 1 ? "message" : "messages"}</small>}
      </b>
      <span>{underOf(measure, answer)}</span>
      <span className={styles.was}>
        {change !== null && <i>{change} </i>}
        {rest}
      </span>
    </button>
  );
}
