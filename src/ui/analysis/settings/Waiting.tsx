import type { ReactElement } from "react";

import page from "../../settings/SettingsPage.module.css";
import { unansweredText } from "../parts/problem.ts";

/** What stands in a block without its first answer. */
export function Waiting({ what, problem }: { what: string; problem: unknown }): ReactElement {
  const { title, text } = unansweredText(what, problem);
  return <p className={page.none}>{problem === null ? `${title}…` : `${title}. ${text}`}</p>;
}
