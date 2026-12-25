// The kind the app finds for a session (ARCHITECTURE §2.4): the first that holds of
//
// - **Test** — it started in a temporary folder or in a test workspace, a folder named `pomade-test…`. The
//   open workspace is no such place, wherever it lies: a try-out workspace shows its own sessions by what
//   they are.
// - **Crew** — it is an agent provider's.
// - **Job** — its first message is the one that starts an analysis of sessions (`startsAnalysis`), whatever the user wrote after it;
//   or a Runner job's run started it, and the user sent no message into it: the run's prompt is the
//   only one. Runner types the exit command besides, which is no message. With one of the user's own it is Yours.
// - **Background** — a script started it (`claude -p`), and no person took it up since.
// - **Yours** — any other.
//
// Nothing of it is stored: the record keeps only a kind the user set, which wins over this one.

import { tmpdir } from "node:os";
import { sep } from "node:path";

import { startsAnalysis } from "../../shared/analysis-starting.ts";
import type { SessionKind } from "../../shared/session-kinds.ts";
import type { SessionSummary } from "../../shared/sessions.ts";

/** macOS's temporary folders, as named and with symlinks resolved. */
const TEMPORARY = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"];

const TEST_WORKSPACE_RE = /^pomade-test(-|$)/;

const holds = (folder: string, path: string): boolean => path === folder || path.startsWith(folder + sep);

/** Whether a start folder is one of a test; `workspaces`: the open workspace's root, as named and resolved. */
export function isTestPlace(folder: string, workspaces: readonly string[], temporary: readonly string[] = [...TEMPORARY, tmpdir()]): boolean {
  if (workspaces.some((root) => holds(root, folder))) return false;
  return temporary.some((root) => holds(root, folder)) || folder.split(sep).some((name) => TEST_WORKSPACE_RE.test(name));
}

/** What the kind is found from. */
export interface KindFacts {
  summary: Pick<SessionSummary, "prompts" | "unattended" | "firstMessage">;
  testPlace: boolean;
  /** It is an agent provider's session. */
  startedByApp: boolean;
  /** A Runner job's run started it. */
  startedByRunner: boolean;
}

export function findKind({ summary, testPlace, startedByApp, startedByRunner }: KindFacts): SessionKind {
  if (testPlace) return "test";
  if (startedByApp) return "crew";
  if (startsAnalysis(summary.firstMessage?.text)) return "job";
  if (startedByRunner) return summary.prompts > 1 ? "yours" : "job";
  return summary.unattended ? "background" : "yours";
}
