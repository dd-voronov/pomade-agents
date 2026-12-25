// `node killed-copying.ts <sessions folder> <agent> <transcript>`: copies one session into the agent's folder over and over, as fast as it
// goes, until it is killed. For `agent-folders.test.ts`.

import { basename } from "node:path";

import { CopyChangedError } from "./copy-file.ts";
import { openCopyStore } from "./copy-store.ts";
import { originalsOf } from "./originals.ts";

const [folder = "", agent = "", transcript = ""] = process.argv.slice(2);
const id = basename(transcript, ".jsonl");
const copies = openCopyStore({ folder, now: () => new Date(), log: () => undefined });
for (;;) {
  try {
    const originals = await originalsOf({ id, provider: "claude-code", agent, transcript }, []);
    if (originals !== null) await copies.write(originals, "latest", new AbortController().signal);
    process.stdout.write(".");
  } catch (err) {
    // The other process is in the way: the next round tries again.
    if (!(err instanceof CopyChangedError)) process.stderr.write(`${String(err)}\n`);
  }
}
