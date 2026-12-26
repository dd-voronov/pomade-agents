// The areas of the wide tab and their pages, as the bar shows them (`Areas.tsx`).

import { ANALYSIS_PAGES, NUMBERS_ROUTE, ROSTER_ROUTE, SESSIONS_ROUTE, analysisPageOf, analysisRoute, type AnalysisPage, type TabViewName } from "./routes.ts";

export type AreaId = "sessions" | "roster" | "analysis";
export interface AreaPage {
  /** Of the page itself, with nothing opened in it. */
  route: string;
  label: string;
}
export interface Area {
  id: AreaId;
  label: string;
  /** Empty: the area is one page. */
  pages: readonly AreaPage[];
}

const ANALYSIS_LABELS: Record<AnalysisPage, string> = { suggestions: "Suggestions", graph: "Graph", runs: "Runs" };

export const AREAS: readonly Area[] = [
  {
    id: "sessions",
    label: "Sessions",
    pages: [
      { route: SESSIONS_ROUTE, label: "Table" },
      { route: NUMBERS_ROUTE, label: "Numbers" },
    ],
  },
  { id: "roster", label: "Roster", pages: [] },
  { id: "analysis", label: "Analysis", pages: ANALYSIS_PAGES.map((page) => ({ route: analysisRoute(page), label: ANALYSIS_LABELS[page] })) },
];

/** The area a view belongs to; `null`: Settings, which is in none. */
export function areaOf(view: TabViewName): AreaId | null {
  if (view === "settings") return null;
  return view === "numbers" ? "sessions" : view;
}

/** The route of the page that shows, of those in `AREAS`; `null`: its area has no pages. */
export function pageOf(view: TabViewName, route: string): string | null {
  switch (view) {
    case "sessions":
      return SESSIONS_ROUTE;
    case "numbers":
      return NUMBERS_ROUTE;
    case "analysis":
      return analysisRoute(analysisPageOf(route)?.page ?? "suggestions");
    case "roster":
    case "settings":
      return null;
  }
}

/** Where a click on an area leads: to the page and what was open there when it was left, else to its first page. The Roster always opens at its
 *  list. A route's query, a filter preset for one visit, is not come back to. */
export function areaRoute(area: Area, left: string | undefined): string {
  const first = area.pages[0]?.route;
  return first === undefined ? ROSTER_ROUTE : (left?.split("?")[0] ?? first);
}
