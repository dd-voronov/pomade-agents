// Changing sessions' kind from the detail panel, the row menu and the bulk bar: `sessions.setKind` through
// Pomade's broker, and the toast with Undo, which sets each session's earlier kind back — or lets the app
// decide again where the user had set none. The sessions it answers are taken into the UI's copy at once;
// a refused change leaves every row as it was and says why in the toast. No status moves.

import { useCallback, useRef } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { SessionKind } from "../../shared/session-kinds.ts";
import { SESSIONS_SET_KIND_METHOD, isSessionsUpdated, type Session, type SetKindParams } from "../../shared/sessions.ts";
import { failureText, type ChangeKind } from "./detail-model.ts";
import { changingKind, kindSetText, kindUndoCalls } from "./kind-model.ts";
import type { Toasts } from "../core/useToast.ts";

const ANSWER_TIMEOUT_MS = 5000;

/** Set `kind` on the sessions of `ids` that have another one; `null`: the app decides. Resolves `true` when
 *  the change is in or there was nothing to change. */
export type SetKind = (ids: readonly string[], kind: SessionKind | null) => Promise<boolean>;

export function useKindChange(
  host: HostClient,
  update: (sessions: readonly Session[]) => void,
  byId: ReadonlyMap<string, Session> | undefined,
  { show, close }: Pick<Toasts, "show" | "close">,
): SetKind {
  const sessions = useRef(byId);
  sessions.current = byId;

  const call = useCallback(
    async (ids: readonly string[], kind: SessionKind | null, change: ChangeKind): Promise<boolean> => {
      try {
        const params: SetKindParams = { ids: [...ids], kind };
        const answer = await host.apps.call(host.welcome.appId, SESSIONS_SET_KIND_METHOD, params, { timeoutMs: ANSWER_TIMEOUT_MS });
        if (!isSessionsUpdated(answer)) throw new Error("the backend's answer was malformed");
        update(answer.sessions);
        return true;
      } catch (err) {
        const failed = failureText(change, err);
        show(failed.text, null, failed.reason);
        return false;
      }
    },
    [host, update, show],
  );

  return useCallback<SetKind>(
    async (ids, kind) => {
      const before = changingKind(ids, kind, sessions.current ?? new Map());
      if (before.length === 0) return true;
      if (!(await call(before.map((s) => s.id), kind, "kind"))) return false;
      show(kindSetText(before, kind), () => {
        close();
        void (async () => {
          for (const back of kindUndoCalls(before)) if (!(await call(back.ids, back.kind, "kind-back"))) return;
        })();
      });
      return true;
    },
    [call, close, show],
  );
}
