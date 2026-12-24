import { expect, it } from "vitest";

import { oneAtATime } from "./one-at-a-time.ts";

it("runs once for the calls of one id made meanwhile, and again after it is done or failed", async () => {
  const runs: string[] = [];
  let fail = false;
  const open = oneAtATime(async (id) => {
    runs.push(id);
    await Promise.resolve();
    if (fail) throw new Error("no");
    return `${id} ${runs.length}`;
  });
  expect(await Promise.all([open("a"), open("a"), open("b")])).toEqual(["a 2", "a 2", "b 2"]);
  fail = true;
  expect((await Promise.allSettled([open("a"), open("a")])).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  fail = false;
  await open("a");
  expect(runs).toEqual(["a", "b", "a", "a"]);
});
