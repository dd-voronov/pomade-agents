// What a session without a name is called: its first message, as one line. One that leads an analysis is called by what it does, for all of them
// begin with the same words of the app's.

import { nameOfAnalysis } from "./analysis-starting.ts";
import { withoutPasteTags } from "./paste-tags.ts";

/** The title a first message gives; `null`: there is no word in it. */
export const titleFrom = (firstMessage: string | null | undefined): string | null => nameOfAnalysis(firstMessage) ?? (withoutPasteTags(firstMessage ?? "").replace(/\s+/g, " ") || null);
