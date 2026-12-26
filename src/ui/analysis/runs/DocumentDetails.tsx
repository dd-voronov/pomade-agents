// What a document gave, in its row: it has no session whose panel could show it. For whom it was, and the finds in its language.

import type { ReactElement } from "react";

import type { AnalysisResults } from "../../../shared/analysis-runs.ts";
import type { DocumentTold } from "../../../shared/language.ts";
import type { MarkIt } from "../data/useMarking.ts";
import { countText } from "../parts/format.ts";
import { languageOf } from "../parts/item.ts";
import { LanguageItem } from "../parts/LanguageItem.tsx";
import styles from "./runs.module.css";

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

export function DocumentFinds({ results, mark }: { results: AnalysisResults; mark: MarkIt }): ReactElement | null {
  const finds = languageOf(results);
  if (finds.length === 0) return null;
  return (
    <ul className={styles.finds}>
      {finds.map((find) => (
        <LanguageItem key={find.id} find={find} times={find.times > 1 ? { text: countText(find.times, "time") } : null} onMark={(to) => mark({ kind: "language", id: find.id }, to, find.mark)} />
      ))}
    </ul>
  );
}
