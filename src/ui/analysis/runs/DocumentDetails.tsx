// What a document gave, in its row: it has no session whose panel could show it. For whom it was, the finds in its language, each of which can be
// marked as wrong.

import { useState, type FormEvent, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { AnalysisResults, LanguageFind } from "../../../shared/analysis-runs.ts";
import type { DocumentTold, LanguageType } from "../../../shared/language.ts";
import { Button } from "../../core/Button.tsx";
import { ArrowIcon, FlagIcon } from "../../core/icons.tsx";
import type { ShowToast } from "../../core/useToast.ts";
import { useMark } from "../data/useResults.ts";
import { countText } from "../parts/format.ts";
import { refusalOf } from "../parts/problem.ts";
import { changedParts, type Part } from "./documents-model.ts";
import styles from "./DocumentDetails.module.css";

const TYPES: Record<LanguageType, string> = {
  mistake: "Mistake",
  "not-natural": "Not natural",
  "not-accurate": "Not accurate",
  "could-be-richer": "Could be richer",
  structure: "Structure",
  style: "Your style",
};

/** `told`: `null` when the file is gone from the documents' folder. */
export function AboutDocument({ told }: { told: DocumentTold | null }): ReactElement {
  if (told === null) return <p className={styles.about}>Its file is not in the documents’ folder.</p>;
  return (
    <p className={styles.about} data-testid="document-about">
      {told.aboutProblem ?? (
        <>
          For whom: {told.for ?? <i>not said</i>} · Situation: {told.situation ?? <i>not said</i>}
        </>
      )}
    </p>
  );
}

export function DocumentFinds({ host, results, show }: { host: HostClient; results: AnalysisResults; show: ShowToast }): ReactElement | null {
  const reading = Math.max(0, ...results.language.map((find) => find.reading));
  const finds = results.language.filter((find) => find.reading === reading);
  if (finds.length === 0) return null;
  return (
    <ul className={styles.finds}>
      {finds.map((find) => (
        <Find key={find.id} host={host} find={find} show={show} />
      ))}
    </ul>
  );
}

function Find({ host, find, show }: { host: HostClient; find: LanguageFind; show: ShowToast }): ReactElement {
  const mark = useMark(host);
  /** What was just said of it, until the answer after it has it. */
  const [said, setSaid] = useState<{ over: LanguageFind; wrong: boolean; note: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const now = said?.over === find ? said : { wrong: find.mark !== null, note: find.mark?.note ?? "" };
  const say = (wrong: boolean, text: string): void => {
    setAsking(false);
    setNote("");
    setSaid({ over: find, wrong, note: text });
    mark({ kind: "language", id: find.id, wrong, ...(text === "" ? {} : { note: text }) }).catch((err: unknown) => {
      setSaid(null);
      const { text: why, title } = refusalOf(err, wrong ? "It was not marked." : "The mark was not taken back.");
      show(why, null, title);
    });
  };
  const isStyle = find.type === "style";
  const [yours, better] = isStyle || find.type === "structure" ? [[{ text: find.quote, changed: false }], [{ text: find.finding, changed: false }]] : changedParts(find.quote, find.finding);
  const why = [find.habit, find.situation].filter((text) => text !== null).join(" · ");
  return (
    <li className={styles.find} data-wrong={now.wrong ? "" : undefined} data-testid="find">
      <div className={styles.head}>
        <span className={styles.type}>{TYPES[find.type]}</span>
        {find.times > 1 && <span className={styles.times}>{countText(find.times, "time")}</span>}
        {!now.wrong && (
          <button type="button" className={styles.flag} title="Mark as wrong" aria-label="Mark as wrong" aria-expanded={asking} data-testid="mark-wrong" onClick={() => setAsking(!asking)}>
            <FlagIcon />
          </button>
        )}
      </div>
      <p className={styles.yours}>
        <Marked parts={yours} as="yours" />
      </p>
      <p className={styles.better}>
        {!isStyle && (
          <span className={styles.arrow}>
            <ArrowIcon />
          </span>
        )}
        <span>
          <Marked parts={better} as="better" />
        </span>
      </p>
      {why !== "" && <p className={styles.why}>{why}</p>}
      {now.wrong && (
        <p className={styles.note} data-testid="wrong-note">
          <FlagIcon size={12} />
          <span>
            <b>Marked as wrong</b>
            {now.note !== "" && <>: {now.note}</>}{" "}
            <button type="button" className={styles.undo} data-testid="wrong-undo" onClick={() => say(false, "")}>
              Undo
            </button>
          </span>
        </p>
      )}
      {asking && !now.wrong && (
        <form
          className={styles.form}
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            say(true, note.trim());
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setAsking(false);
          }}
        >
          <input className={styles.input} autoFocus value={note} placeholder="What is wrong? You can leave this out" aria-label="What is wrong" data-testid="wrong-text" onChange={(event) => setNote(event.target.value)} />
          <Button type="submit" data-testid="wrong-save">
            Mark as wrong
          </Button>
          <Button onClick={() => setAsking(false)}>Cancel</Button>
        </form>
      )}
    </li>
  );
}

function Marked({ parts, as }: { parts: readonly Part[]; as: "yours" | "better" }): ReactElement {
  return (
    <>
      {parts.map(({ text, changed }, i) =>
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
}
