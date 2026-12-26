// The works in what `pomade-agents analysis next` prints, for the specs that do an agent's part.

import type { NextPrinted } from "../src/shared/analysis-runs.ts";

export interface GivenWork {
  /** As the command takes it. */
  work: string;
  step: string;
}

export const worksIn = ({ assignments = [] }: NextPrinted): GivenWork[] => assignments.flatMap(({ works, step }) => works.map((work) => ({ work: String(work), step })));
/** The first of them; fails when nothing is given. */
export function firstIn(printed: NextPrinted): GivenWork {
  const [first] = worksIn(printed);
  if (first === undefined) throw new Error(`no work is given: ${printed.then}`);
  return first;
}
