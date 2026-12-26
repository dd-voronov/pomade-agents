// Opens a target for a page of the tab (`open-target.ts`): the tab navigates to it. A session that this tab's list does not show opens
// in the app's second tab, which lists all of them (`sessions-project.ts`), so no link changes whose sessions the user looks at here,
// nor the project in front. What cannot be opened is said in a toast.

import { useCallback, type ReactElement, type ReactNode } from "react";
import { HostError, type HostClient } from "pomade-kit/sdk";

import { SESSIONS_GET_METHOD, isSessionsGetResult } from "../../shared/sessions.ts";
import { forgetLook } from "../analysis/graph/look.ts";
import { inScope } from "../sessions/table-model.ts";
import { OpenTargetContext, targetRoute, type OpenTarget } from "./open-target.ts";
import { withSessionsProject } from "./routes.ts";
import { ALL_SESSIONS, isAllProjectsTab, openAllProjectsTab } from "./sessions-project.ts";
import { Toast } from "./Toast.tsx";
import { callOwn } from "./useAnswer.ts";
import { useToast } from "./useToast.ts";

/** The one tab beside the app's own that shows the Graph. */
const GRAPH_TAB = { key: "graph", title: "Agents · Graph" };

export interface OpenTargetsProps {
  host: HostClient;
  /** Whose sessions the tab's list shows. */
  project: string;
  navigate: (route: string) => void;
  children: ReactNode;
}

export function OpenTargets({ host, project, navigate, children }: OpenTargetsProps): ReactElement {
  const { toast, show } = useToast();
  const open = useCallback<OpenTarget>(
    (target) => {
      const route = targetRoute(target);
      const failed = (text: string) => (err: unknown) => show(text, null, err instanceof Error ? err.message : String(err));
      if (target.kind === "graph") {
        if (target.apart === true) {
          host.tabs.openApp({ route, ...GRAPH_TAB }).catch(failed("The Graph was not opened."));
          return;
        }
        // The link's own list, though the page was left at the same one with more filters on.
        forgetLook();
      }
      if (target.kind === "sessions") {
        if (target.project === project || isAllProjectsTab(host.welcome)) navigate(route);
        else openAllProjectsTab(host, route).catch(failed("Sessions was not opened."));
        return;
      }
      if (target.kind !== "session" || project === ALL_SESSIONS) return navigate(route);
      if (isAllProjectsTab(host.welcome)) return navigate(withSessionsProject(route, ALL_SESSIONS));
      callOwn(host, SESSIONS_GET_METHOD, { id: target.id }, isSessionsGetResult)
        .then(async ({ session }) => {
          if (inScope(session, project)) navigate(route);
          else await openAllProjectsTab(host, route);
        })
        .catch((err: unknown) => failed(err instanceof HostError && err.code === "not-found" ? "The app does not know this session anymore." : "The session was not opened.")(err));
    },
    [host, project, navigate, show],
  );
  return (
    <OpenTargetContext.Provider value={open}>
      {children}
      {toast !== null && <Toast key={toast.key} toast={toast} />}
    </OpenTargetContext.Provider>
  );
}
