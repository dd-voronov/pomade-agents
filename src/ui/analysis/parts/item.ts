// What a source's item of `analysis.list` and `analysis.glance` says, for every place that shows or starts its analysis.

import type { AnalysisGlance, AnalysisResults, LanguageFind, ListItem, SourceRef } from "../../../shared/analysis-runs.ts";
import { countText } from "./format.ts";

export const keyOf = ({ kind, id }: SourceRef): string => `${kind} ${id}`;

/** One that a run is between two steps with is running still. */
export const isRunning = ({ state, goesOn }: Pick<ListItem, "state" | "goesOn">): boolean => state === "running" || (state === "waiting" && goesOn === true);

/** Only its facts failed, which the app counts without an agent. */
export const onlyFactsFailed = ({ state, streams }: Pick<ListItem, "state" | "streams">): boolean => state === "failed" && streams.every((one) => one.state !== "failed" || one.stream === "facts");

/** What was not worth a suggestion yet. */
export const notesText = (n: number): string => `${countText(n, "note")} for later`;

/** "12 pieces · 5 language finds · 2 suggestions · 1 note for later". */
export function gaveText({ pieces, language, suggestions, notes }: AnalysisGlance["gave"]): string {
  const parts = [pieces > 0 && countText(pieces, "piece"), language > 0 && countText(language, "language find"), suggestions > 0 && countText(suggestions, "suggestion"), notes > 0 && notesText(notes)].filter((part) => part !== false);
  return parts.length === 0 ? "Nothing worth keeping" : parts.join(" · ");
}

/** The finds in the user's language, of the reading that holds. */
export const languageOf = ({ language, shown }: Pick<AnalysisResults, "language" | "shown">): LanguageFind[] => language.filter(({ reading }) => reading === shown.language);
