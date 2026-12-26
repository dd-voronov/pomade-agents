// The works in what `pomade-agents analysis next` prints, for the specs that do an agent's part.

import type { NextPrinted, RunStarted } from "../src/shared/analysis-runs.ts";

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

/** A run in which the knowledge stream reads all that waits and finds nothing; `told` runs a command of `pomade-agents analysis`. */
export async function readFirst(told: <T>(args: readonly string[], stdin?: string) => Promise<T>): Promise<void> {
  const { run } = await told<RunStarted>(["start", "--stream", "knowledge"]);
  for (;;) {
    const printed = await told<NextPrinted>(["next", "--run", String(run)]);
    if (printed.then !== "do") break;
    for (const { work } of worksIn(printed)) await told(["hand-in", "--work", work], JSON.stringify({ finds: [] }));
  }
  await told(["end", "--run", String(run)]);
}
