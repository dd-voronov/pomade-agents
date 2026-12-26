// Open / Resume. A session whose provider named a page opens there: Pomade shows the page of the
// provider's app (`host.apps.open`), and a toast shows only when it did not. Any other goes through
// `sessions.open` (Pomade's broker): Pomade switches to the session's agent tab, its run's terminal or a
// new agent tab. The session the backend answers — Active after a resume — is taken into the UI's copy
// at once; the toast says what was done, or why nothing was, and before that, for a session its agent no longer has, that its files are put back.

import { useCallback } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { SESSIONS_OPEN_METHOD, isSessionsOpenResult, type Session, type SessionsOpenParams } from "../../shared/sessions.ts";
import { PUTTING_BACK, notOpenedText, openKind, openRefusal, openedText, pageNotOpenedText, pageOf } from "./open-model.ts";
import { providerName, type ReportedNames } from "./reported-model.ts";
import type { Toasts } from "../core/useToast.ts";

/** A resume waits for Pomade to start the agent's tab. */
const ANSWER_TIMEOUT_MS = 10_000;
/** One whose files are put back first waits for those: the most a call may. */
const PUT_BACK_TIMEOUT_MS = 60_000;

export function useOpenSession(
  host: HostClient,
  update: (sessions: readonly Session[]) => void,
  names: ReadonlyMap<string, string>,
  agents: ReportedNames["agents"],
  { show }: Pick<Toasts, "show">,
): (session: Session) => void {
  return useCallback(
    (session) => {
      const at = pageOf(session);
      if (at !== null) {
        host.apps.open(at.app, at.page).catch((err: unknown) => {
          const failed = pageNotOpenedText(at.role, providerName(at.app, agents), err);
          show(failed.text, null, failed.reason);
        });
        return;
      }
      const refusal = openRefusal(session);
      if (refusal !== null) return show(`The session was not opened. ${refusal}`, null);
      const open = async (): Promise<void> => {
        const params: SessionsOpenParams = { id: session.id };
        const putsBack = session.summary.fromCopy && openKind(session) === "resumed";
        if (putsBack) show(PUTTING_BACK, null, undefined, true);
        try {
          const answer = await host.apps.call(host.welcome.appId, SESSIONS_OPEN_METHOD, params, { timeoutMs: putsBack ? PUT_BACK_TIMEOUT_MS : ANSWER_TIMEOUT_MS });
          if (!isSessionsOpenResult(answer)) throw new Error("the backend's answer was malformed");
          update([answer.session]);
          show(openedText(answer, names), null);
        } catch (err) {
          const failed = notOpenedText(err);
          show(failed.text, null, failed.reason);
        }
      };
      void open();
    },
    [host, update, names, agents, show],
  );
}
