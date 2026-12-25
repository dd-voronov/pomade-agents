// `node killed-hand-in.ts <root> <work> before-graph|after-graph`: hands in the merge of a work and stops for ever before the graph is written, or
// after it, saying so on its standard output. For `runs.test.ts`, which kills it there.

import { ID, MERGED, TALK, openRig } from "./test-rig.ts";

const [root = "", work = "", at = ""] = process.argv.slice(2);
const rig = openRig(root);
await rig.put(ID, TALK);
const { write } = rig.graph;
const forEver = (): Promise<never> => {
  process.stdout.write(".");
  setInterval(() => undefined, 1000);
  return new Promise(() => undefined);
};
rig.graph.write = async (handIn, options) => {
  if (options?.dryRun === true) return write(handIn, options);
  if (at === "before-graph") return forEver();
  await write(handIn, options);
  return forEver();
};
await rig.service.handIn({ work: Number(work), result: MERGED });
