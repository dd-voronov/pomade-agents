import type { JsonValue } from "pomade-kit/protocol";

import type { ScheduleFields } from "../../src/shared/analysis-starting.ts";

/** What the page of parts and its spec share, as `window.parts`. */
export interface Parts {
  /** Every call of the API, in order. */
  asked: { method: string; params: JsonValue }[];
  /** Every schedule the field gave. */
  saved: ScheduleFields[];
  /** How many projects there are when they are next asked for. */
  projects: number;
  /** The graph's pieces; another `version` is another list. */
  list: { version: number; length: number };
  /** The reason every call is refused with; `null`: they are answered. */
  refuse: string | null;
  /** Where a target led: a route of this tab, or a tab Pomade was asked for. */
  opened: JsonValue[];
  /** An event of Pomade's, or the app's own, unqualified. */
  publish: (event: string) => void;
}
