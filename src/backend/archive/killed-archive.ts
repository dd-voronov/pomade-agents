// `node killed-archive.ts <folder> <step>`: archives the sessions `test-rig.ts` finds in a throwaway folder and kills itself
// outright right after `step` calls that take something away, `0` being right before the first. For `archive.test.ts`.

import { rmdir, unlink } from "node:fs/promises";

import { openRig } from "./test-rig.ts";

const [root = "", step = ""] = process.argv.slice(2);
let left = Number(step);
const counted =
  (call: (path: string) => Promise<void>) =>
  async (path: string): Promise<void> => {
    if (left === 0) process.kill(process.pid, "SIGKILL");
    await call(path);
    left -= 1;
    if (left === 0) process.kill(process.pid, "SIGKILL");
  };
const rig = await openRig(root, { disk: { unlink: counted(unlink), rmdir: counted(rmdir) } });
const timer = setInterval(() => {
  if (rig.archive.state().archived === 0) return;
  clearInterval(timer);
  void rig.stop();
}, 10);
