// The tab's route and its way back (`places.ts`): the frame's own state, of which Pomade records the route that shows (`tabs.setRoute`),
// so a reload and a restart open the tab there, with no way back. Pomade sends no `route.changed` back for it.

import { useCallback, useEffect, useRef, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { chosen, firstPlaces, followed, shownOf, steppedBack, type Places } from "./places.ts";
import { ownChoice } from "./sessions-project.ts";

export interface TabPlaces {
  places: Places;
  /** The page in the place `key` goes to `route`: on in itself, or by a link to another page. */
  follow: (key: number, route: string) => void;
  /** The bar goes to `route`. */
  choose: (route: string) => void;
  back: () => void;
}

export function usePlaces(host: HostClient): TabPlaces {
  const own = ownChoice(host.welcome);
  const [places, setPlaces] = useState(() => firstPlaces(host.welcome.route, own));
  /** The latest ones, for two steps within one render. */
  const latest = useRef(places);
  /** `recorded`: the route Pomade has for the tab. */
  const go = useCallback(
    (next: Places, recorded: string) => {
      latest.current = next;
      setPlaces(next);
      const { route } = shownOf(next);
      if (route === recorded) return;
      host.tabs.setRoute(route).catch((err: unknown) => {
        console.error(`Agents: could not record the tab's route "${route}"`, err);
      });
    },
    [host],
  );
  const move = useCallback((next: Places) => go(next, shownOf(latest.current).route), [go]);
  useEffect(() => host.onRouteChange((route) => go(chosen(latest.current, route, own), route)), [host, go, own]);
  const follow = useCallback((key: number, route: string) => move(followed(latest.current, key, route, own)), [move, own]);
  const choose = useCallback((route: string) => move(chosen(latest.current, route, own)), [move, own]);
  const back = useCallback(() => move(steppedBack(latest.current)), [move]);
  return { places, follow, choose, back };
}
