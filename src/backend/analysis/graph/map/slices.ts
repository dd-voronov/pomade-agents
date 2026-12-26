// Long work in slices: a generator yields wherever it can wait, and the backend answers others in between.

import { setImmediate as breathe } from "node:timers/promises";

const SLICE_MS = 12;

export type Steps<T> = Generator<void, T, void>;

/** Runs the work to its end; rejects when `stopped` says so in between. */
export async function inSlices<T>(work: Steps<T>, stopped: () => boolean = () => false): Promise<T> {
  let from = performance.now();
  for (let step = work.next(); ; step = work.next()) {
    if (step.done === true) return step.value;
    if (performance.now() - from < SLICE_MS) continue;
    await breathe();
    if (stopped()) throw new Error("The app is stopping.");
    from = performance.now();
  }
}

/** The same without a pause, for tests and scripts. */
export function atOnce<T>(work: Steps<T>): T {
  for (let step = work.next(); ; step = work.next()) if (step.done === true) return step.value;
}
