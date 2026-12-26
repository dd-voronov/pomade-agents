// The pages the user came through by links, in one tab: the last one shows, and the ones before it are the way back. A place is one visit
// to a page: going on within the page changes its route, a link to another page adds a place, and choosing a page in the bar, or
// Pomade navigating the tab, leaves only the page it leads to.

import { AREAS, pageOf } from "./areas-model.ts";
import { SESSIONS_ROUTE, sessionsProjectOf, viewFor, type TabViewName } from "./routes.ts";
import { settledRoute } from "./sessions-project.ts";

export interface Place {
  key: number;
  route: string;
  /** Whose sessions the list of Sessions shows, or would show (`sessions-project.ts`). */
  project: string;
}
/** At least one. */
export type Places = readonly [...Place[], Place];

/** The most pages kept, the one that shows included: each stays loaded. */
export const MOST_PLACES = 10;

const viewOf = (route: string): TabViewName => viewFor("tab", route) as TabViewName;
/** Which page a route is on, whatever is opened in it. The Roster and its agents are one. */
const pageIdOf = (route: string): string => pageOf(viewOf(route), route) ?? viewOf(route);

/** The page's name, as the button back to it says it. */
export function pageNameOf(route: string): string {
  const id = pageIdOf(route);
  if (id === SESSIONS_ROUTE) return "Sessions";
  if (id === "settings") return "Settings";
  return AREAS.flatMap(({ pages }) => pages).find((page) => page.route === id)?.label ?? "Roster";
}

export const shownOf = (places: Places): Place => places[places.length - 1] as Place;

export function firstPlaces(route: string, own: string): Places {
  return [placed({ key: 0, route: "", project: own }, route, own)];
}

/** `place` moved on to `route`. */
function placed(place: Place, route: string, own: string): Place {
  const settled = settledRoute(route, place.project, own);
  const project = viewOf(route) === "sessions" ? (sessionsProjectOf(route) ?? place.project) : place.project;
  return settled === place.route && project === place.project ? place : { ...place, route: settled, project };
}

/** After a link, or a step within a page, taken in the place `key`. One that comes from a page that shows no more moves only that page. */
export function followed(places: Places, key: number, route: string, own: string): Places {
  const from = places.find((place) => place.key === key);
  if (from === undefined) return places;
  const next = placed(from, route, own);
  if (pageIdOf(route) === pageIdOf(from.route)) return places.map((place) => (place === from ? next : place)) as unknown as Places;
  if (from !== shownOf(places)) return places;
  return [...places, { ...next, key: key + 1 }].slice(-MOST_PLACES) as unknown as Places;
}

/** After a page was chosen in the bar, or Pomade navigated the tab. */
export function chosen(places: Places, route: string, own: string): Places {
  const from = shownOf(places);
  const next = placed(from, route, own);
  return [pageIdOf(route) === pageIdOf(from.route) ? next : { ...next, key: from.key + 1 }];
}

/** After a step back. The list of Sessions comes back with its own choice; another page keeps the last one made. */
export function steppedBack(places: Places): Places {
  const [before, last] = [places[places.length - 2], shownOf(places)];
  if (before === undefined) return places;
  const back = viewOf(before.route) === "sessions" || before.project === last.project ? before : { ...before, project: last.project };
  return [...places.slice(0, -2), back];
}
