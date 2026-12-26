// Where the map is looked at, told by the area that is there: so the place is found again on another map, on which the areas stand elsewhere.

import type { MapArea } from "../../../../shared/graph-map.ts";
import type { View } from "./camera.ts";

export interface Spot {
  /** `null`: General. */
  area: string | null;
  /** From the middle of the area. */
  dx: number;
  dy: number;
  scale: number;
}
type Areas = readonly Pick<MapArea, "id" | "x" | "y" | "r">[];

/** `null`: there are no areas. */
export function spotOf({ x, y, scale }: View, areas: Areas): Spot | null {
  const far = (area: Areas[number]): number => Math.hypot(area.x - x, area.y - y) / area.r;
  const nearest = areas.reduce<Areas[number] | null>((best, area) => (best === null || far(area) < far(best) ? area : best), null);
  return nearest === null ? null : { area: nearest.id, dx: x - nearest.x, dy: y - nearest.y, scale };
}
/** `null`: its area is not there any more. */
export function viewOf(spot: Spot, areas: Areas): View | null {
  const area = areas.find(({ id }) => id === spot.area);
  return area === undefined ? null : { x: area.x + spot.dx, y: area.y + spot.dy, scale: spot.scale };
}
