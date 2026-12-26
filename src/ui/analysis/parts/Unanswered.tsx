// What stands in a page while its first answer is not there: that it is read, or, with `problem`, why not. An answer that was there stays
// while the backend is away, so this shows only while `value` is `null`.

import type { ReactElement } from "react";

import { AnalysisIcon, WarningIcon } from "../../core/icons.tsx";
import { StatePage } from "../../core/StatePage.tsx";
import { unansweredText } from "./problem.ts";

/** `what`: "the suggestions". */
export function Unanswered({ what, problem }: { what: string; problem: unknown }): ReactElement {
  const { title, text } = unansweredText(what, problem);
  return (
    <StatePage icon={problem === null ? <AnalysisIcon size={20} /> : <WarningIcon size={20} />} tone={problem === null ? "neutral" : "warning"} title={title} testId={problem === null ? "reading" : "unanswered"}>
      {text}
    </StatePage>
  );
}
