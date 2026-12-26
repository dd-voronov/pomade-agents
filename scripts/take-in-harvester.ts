// `node scripts/take-in-harvester.ts <Harvester store> <sessions folder> <session id>...`: takes the named
// sessions from a Harvester store into the app's copies, each into its agent's folder in the sessions folder
// (`<workspace>/Apps/pomade-agents/sessions`), and prints what each copy holds. The Harvester's store is only read, and no transcript's text is printed.

import { takeIn } from "../src/backend/copies/harvester.ts";
import { openCopyStore } from "../src/backend/copies/copy-store.ts";

const [store, folder, ...ids] = process.argv.slice(2);
if (store === undefined || folder === undefined || ids.length === 0) {
  console.error("usage: node scripts/take-in-harvester.ts <Harvester store> <sessions folder> <session id>...");
  process.exit(2);
}

const copies = openCopyStore({ folder, now: () => new Date(), log: (line) => console.error(line) });
const taken = await takeIn(copies, store, ids, new AbortController().signal);
for (const { id, outcome, problem, left } of taken) {
  const copy = await copies.get(id);
  const holds = copy === null ? "" : ` — ${copy.files.length} files, ${copy.files.reduce((sum, file) => sum + file.size, 0)} bytes, ${copy.archive.size} compressed; the original is ${copy.sourceThere ? "there" : "gone"}: ${copy.source}`;
  console.log(`${id}: ${outcome}${problem === undefined ? "" : ` (${problem})`}${copy === null ? "" : `, in ${copy.agentFolder}`}${holds}`);
  for (const { path, problem: why } of left) console.log(`  left out ${path}: ${why}`);
}
process.exitCode = taken.every(({ outcome, left }) => (outcome === "taken" || outcome === "nothing-new") && left.length === 0) ? 0 : 1;
