// Going from one page to a thing on another: the one way to do it (docs/modules/analysis/ui.md "Opening something on another page").
// `useOpenTarget` gives the function; `OpenTargets.tsx` provides it.

import { createContext, useContext } from "react";

import type { Outcome } from "../../shared/graph-page.ts";
import { SETTINGS_ROUTE, analysisRoute, graphRoute, sessionResultsRoute, sessionsFilterRoute, sessionsRoute, type AnalysisPage, type SessionsPreset } from "./routes.ts";

export type Target =
  /** A session in the Sessions area; `results`: with what the analysis found in it open. */
  | { kind: "session"; id: string; results?: boolean }
  /** The list of Sessions with filters on: a project's, those of no project (`WORKSPACE_PROJECT_ID`), or all (`ALL_SESSIONS`). */
  | { kind: "sessions"; preset: SessionsPreset; project: string }
  /** A piece, a topic or a session of the knowledge graph, by its id there. */
  | { kind: "piece"; id: string }
  /** What came from a session, in the Graph's list; `outcome`: only what became this. `apart`: in the tab the app keeps for it, so the page that
   *  is open stays. */
  | { kind: "graph"; session: string; outcome?: Outcome["verdict"]; apart?: boolean }
  | { kind: "suggestion"; id: number }
  | { kind: "page"; page: AnalysisPage }
  /** The app's Settings. */
  | { kind: "settings" };

export function targetRoute(target: Target): string {
  switch (target.kind) {
    case "session":
      return target.results === true ? sessionResultsRoute(target.id) : sessionsRoute(target.id);
    case "sessions":
      return sessionsFilterRoute({ ...target.preset, project: target.project });
    case "piece":
      return analysisRoute("graph", target.id);
    case "graph":
      return graphRoute(null, [{ key: "session-id", value: target.session }, ...(target.outcome === undefined ? [] : [{ key: "outcome" as const, value: target.outcome }])]);
    case "suggestion":
      return analysisRoute("suggestions", String(target.id));
    case "page":
      return analysisRoute(target.page);
    case "settings":
      return SETTINGS_ROUTE;
  }
}

export type OpenTarget = (target: Target) => void;

export const OpenTargetContext = createContext<OpenTarget | null>(null);

/** Opens a target; a failure tells the user itself. */
export function useOpenTarget(): OpenTarget {
  const open = useContext(OpenTargetContext);
  if (open === null) throw new Error("useOpenTarget outside of <OpenTargets>");
  return open;
}
