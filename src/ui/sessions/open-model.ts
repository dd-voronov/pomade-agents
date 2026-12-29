// Open / Resume as the Sessions tab shows it (ARCHITECTURE §2.1, §2.7), as pure functions: what the
// action does for a session, its label and tooltip, the hint under the panel's button, and what the
// toast says once `sessions.open` answered or refused, or Pomade did not open a provider's page.

import { WORKSPACE_PROJECT_ID, type ErrorCode } from "pomade-kit/protocol";
import { HostError } from "pomade-kit/sdk";

import type { SessionReport } from "../../shared/providers.ts";
import type { Session, SessionsOpenResult } from "../../shared/sessions.ts";
import { roleInText } from "../core/role-text.ts";
import { toastName } from "./check-model.ts";
import { failureText, type FailureText } from "./detail-model.ts";
import { statusOf } from "./table-model.ts";

/** What Open / Resume does: open the page its provider named for the session, focus its agent tab, open
 *  its Runner run's terminal, or resume it in a new agent tab. */
export type OpenKind = "page" | SessionsOpenResult["opened"];

/** The app that runs `session` itself now, in no tab and no Runner run; `null` when none does. */
function runBy({ tab, live, reported, record }: Session): string | null {
  if (tab !== null || live === "closed" || reported === null || record?.startedByRunner !== undefined) return null;
  return reported.app;
}

/** What `sessions.open` would do for a session with no page. A crashed one is resumed, past the dead tab it may have left. One live with no agent tab runs as a Runner
 *  run, or its provider runs it: then nothing can be done with it until it is closed. */
function openInPomade(session: Session): SessionsOpenResult["opened"] {
  if (session.tab !== null && session.crashedAt === null) return "tab";
  return session.live === "closed" || runBy(session) !== null ? "resumed" : "run";
}

/** What Open / Resume would do for `session` now. A provider's page comes before everything: the session
 *  is worked with there, and an agent tab of its own would put a second agent on it. */
export function openKind(session: Session): OpenKind {
  return pageOf(session) === null ? openInPomade(session) : "page";
}

/** The page of its provider's app that shows `session`; `null` for a session with none. */
export function pageOf({ reported }: Session): { app: string; page: NonNullable<SessionReport["page"]>; role: string } | null {
  return reported === null || reported.page === null ? null : { app: reported.app, page: reported.page, role: reported.role.label };
}

const OPEN_LABELS: Record<SessionsOpenResult["opened"], string> = {
  tab: "Open tab",
  run: "Open run terminal",
  resumed: "Resume",
};

const OPEN_TOOLTIPS: Record<SessionsOpenResult["opened"], string> = {
  tab: "Switch to the agent tab this session runs in (Enter)",
  run: "Open the terminal of the Runner run this session runs in (Enter)",
  resumed: "Resume the session in a new agent tab in its project (Enter)",
};

/** The action's name on `session`: "Open tab", "Resume", or "Open first mate" after the role whose page opens. */
export function openLabel(session: Session): string {
  const at = pageOf(session);
  return at === null ? OPEN_LABELS[openInPomade(session)] : `Open ${roleInText(at.role)}`;
}

export function openTooltip(session: Session): string {
  const at = pageOf(session);
  if (at === null) return openRefusal(session) ?? OPEN_TOOLTIPS[openInPomade(session)];
  return `Open the ${roleInText(at.role)}’s ${"screen" in at.page ? "screen" : "page"} (Enter)`;
}

/** Why Resume is off for `session`, in one sentence; `null` while the action can be tried. */
export function openRefusal(session: Session): string | null {
  if (openKind(session) !== "resumed") return null;
  if (session.agentGone) return "This agent doesn’t exist anymore.";
  return session.summary.addedFolder === null ? null : "Its transcript is in a folder you added. No agent looks there, so it cannot be resumed.";
}

/** The hint under the panel's Resume: why it cannot be resumed — a session with no messages has nothing to
 *  resume, and one its provider runs now, or ran with its own agent, cannot be — else what becomes of its
 *  status, when a new turn moves it (`statusAfter` in the backend's `status-rules.ts`). */
export function openHint(session: Session): string | null {
  if (openKind(session) !== "resumed") return null;
  const refusal = openRefusal(session);
  if (refusal !== null) return refusal;
  if (runBy(session) !== null) return "The app that started it runs it now, so it cannot be resumed.";
  if (session.reported !== null && session.reported.agent === session.summary.agent) return "Its app runs it with an agent of its own, so it cannot be resumed in an agent tab.";
  if (session.hidden === "empty") return "It holds no messages, so there is nothing to resume.";
  const status = statusOf(session);
  const stays = status === "active" || status === "done-skip" || (status === "done" && session.record?.closedTask?.madeDone === true);
  return stays ? null : "The status changes to Active when the agent starts a new turn.";
}

/** What the toast says while a session's files, which its agent no longer has, are put back before it resumes. */
export const PUTTING_BACK = "Putting the session’s files back from the app’s copy…";

/** What the toast says once `sessions.open` did `result`. */
export function openedText(result: SessionsOpenResult, names: ReadonlyMap<string, string>): string {
  const name = toastName(result.session);
  switch (result.opened) {
    case "tab":
      return `Focused the open tab “${name}”`;
    case "run":
      return `Opened the terminal of the run “${result.session.record?.startedByRunner?.job ?? name}”`;
    case "resumed": {
      const project = result.session.attribution.projects[0] ?? WORKSPACE_PROJECT_ID;
      const where = project === WORKSPACE_PROJECT_ID ? "the Workspace" : (names.get(project) ?? project);
      return `Resumed in a new agent tab in ${where}`;
    }
  }
}

/** What the toast says when `sessions.open` was refused: the backend's plain words for a refusal of
 *  the session — what follows " — " (Pomade's own words) only on hover — or plain words for a
 *  backend that did not answer. */
export function notOpenedText(error: unknown): FailureText {
  const own = error instanceof HostError && error.code !== "app-absent" && error.code !== "app-not-responding" ? error.message.trim() : "";
  if (own === "") return failureText("open", error);
  const plain = own.split(" — ")[0] ?? own;
  return { text: `The session was not opened. ${/[.!?]$/.test(plain) ? plain : `${plain}.`}`, reason: own };
}

/** What the toast says when Pomade did not open the page of a session's provider, `provider` as the user
 *  knows it; Pomade's own words on hover. */
export function pageNotOpenedText(role: string, provider: string, error: unknown): FailureText {
  const causes: Partial<Record<ErrorCode, string>> = {
    "app-absent": `${provider} is not installed in Pomade, or cannot run.`,
    "not-found": `${provider} has no such page.`,
    "unknown-method": "This version of Pomade cannot open another app’s page.",
  };
  const cause = (error instanceof HostError ? causes[error.code] : undefined) ?? "Something went wrong.";
  const reason = (error instanceof Error ? error.message : String(error)).trim();
  return { text: `The ${roleInText(role)}’s page was not opened. ${cause}`, reason: reason === "" ? cause : reason };
}
