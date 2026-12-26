// The colors of the projects, remembered (`slots.ts`).

import { useEffect, useMemo } from "react";

import type { NumbersAnswer } from "../../../shared/numbers.ts";
import { keepSlots, rankedProjects, readSlots, slotsFor, type Slots } from "./slots.ts";

export function useSlots(answer: NumbersAnswer | null): Slots {
  const ranked = answer === null || answer.split === "kind" ? "" : JSON.stringify(rankedProjects(answer.weeks));
  const slots = useMemo(() => (ranked === "" ? {} : slotsFor(readSlots(), JSON.parse(ranked) as string[])), [ranked]);
  useEffect(() => {
    if (ranked !== "") keepSlots(slots);
  }, [ranked, slots]);
  return slots;
}
