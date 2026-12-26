// Opens a target for every page of the tab (`open-target.ts`): the tab navigates to it. A session of another project than the tab's is
// not listed there, so it opens in the Workspace's tab, which lists every one. What cannot be opened is said in a toast.

import { useCallback, type ReactElement, type ReactNode } from "react";
import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";
import { HostError, type HostClient } from "pomade-kit/sdk";

import { SESSIONS_GET_METHOD, isSessionsGetResult } from "../../shared/sessions.ts";
import { forgetLook } from "../analysis/graph/look.ts";
import { inScope } from "../sessions/table-model.ts";
import { OpenTargetContext, targetRoute, type OpenTarget } from "./open-target.ts";
import { Toast } from "./Toast.tsx";
import { callOwn } from "./useAnswer.ts";
import { useToast } from "./useToast.ts";

/** The one tab beside the app's own that shows the Graph. */
const GRAPH_TAB = { key: "graph", title: "Agents · Graph" };

export function OpenTargets({ host, navigate, children }: { host: HostClient; navigate: (route: string) => void; children: ReactNode }): ReactElement {
  const { toast, show } = useToast();
  const open = useCallback<OpenTarget>(
    (target) => {
      const route = targetRoute(target);
      if (target.kind === "graph") {
        if (target.apart === true) {
          host.tabs.openApp({ route, ...GRAPH_TAB }).catch((err: unknown) => show("The Graph was not opened.", null, err instanceof Error ? err.message : String(err)));
          return;
        }
        // The link's own list, though the page was left at the same one with more filters on.
        forgetLook();
      }
      const scope = host.welcome.project.id;
      if (target.kind !== "session" || scope === WORKSPACE_PROJECT_ID) return navigate(route);
      callOwn(host, SESSIONS_GET_METHOD, { id: target.id }, isSessionsGetResult)
        .then(async ({ session }) => {
          if (inScope(session, scope)) navigate(route);
          else await host.tabs.openApp({ route, projectId: WORKSPACE_PROJECT_ID });
        })
        .catch((err: unknown) => {
          const gone = err instanceof HostError && err.code === "not-found";
          show(gone ? "The app does not know this session anymore." : "The session was not opened.", null, err instanceof Error ? err.message : String(err));
        });
    },
    [host, navigate, show],
  );
  return (
    <OpenTargetContext.Provider value={open}>
      {children}
      {toast !== null && <Toast key={toast.key} toast={toast} />}
    </OpenTargetContext.Provider>
  );
}
