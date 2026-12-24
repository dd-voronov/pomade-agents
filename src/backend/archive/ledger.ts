// What the archive keeps for itself, `archive.json` in the app's state folder: the sessions whose originals this Mac no longer
// has because the app removed them, and since when it has seen the status of a done session whose record names no date.
//
// A removal is written down before it starts (`whole: false`) and once more when it is over, so one that was cut short is
// known and finished later. Without the file nothing is known: the dates start anew, which only makes the archive wait.

import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

import { isMissing, message } from "../copies/copy-file.ts";

const FILE = "archive.json";
const FORMAT = 1;

export interface Archived {
  /** When, ISO 8601. */
  at: string;
  files: number;
  bytes: number;
  /** False: its removal was started, and is not known to be over. */
  whole: boolean;
}

/** A status seen without a date. */
export interface Witnessed {
  status: string;
  since: string;
}

export interface Ledger {
  archived(): ReadonlyMap<string, Archived>;
  witnessed(): ReadonlyMap<string, Witnessed>;
  /** Write down a removal; `null`: forget it. Resolves once it is on the disk. */
  setArchived(id: string, entry: Archived | null): Promise<void>;
  setWitnessed(entries: ReadonlyMap<string, Witnessed>): Promise<void>;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isArchived = (value: unknown): value is Archived => isObject(value) && isTime(value.at) && isCount(value.files) && isCount(value.bytes) && typeof value.whole === "boolean";
const isWitnessed = (value: unknown): value is Witnessed => isObject(value) && typeof value.status === "string" && isTime(value.since);

function entriesOf<T>(value: unknown, sound: (entry: unknown) => entry is T): Map<string, T> {
  return new Map(isObject(value) ? Object.entries(value).filter((entry): entry is [string, T] => sound(entry[1])) : []);
}

export async function openLedger(stateDir: string, log: (line: string) => void): Promise<Ledger> {
  const path = join(stateDir, FILE);
  let read: unknown = null;
  try {
    read = JSON.parse(await readFile(path, "utf8"));
  } catch (err) {
    if (!isMissing(err)) log(`archive: ${path} cannot be read (${message(err)}); it starts anew`);
  }
  const known = isObject(read) && read.format === FORMAT ? read : {};
  const archived = entriesOf(known.archived, isArchived);
  let witnessed = entriesOf(known.witnessed, isWitnessed);

  let writing: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => {
    const mine = writing
      .catch(() => undefined)
      .then(async () => {
        await mkdir(stateDir, { recursive: true });
        const tmp = `${path}.${process.pid}.tmp`;
        try {
          const handle = await open(tmp, "w", 0o600);
          try {
            await handle.writeFile(JSON.stringify({ format: FORMAT, archived: Object.fromEntries(archived), witnessed: Object.fromEntries(witnessed) }));
            await handle.sync();
          } finally {
            await handle.close();
          }
          await rename(tmp, path);
        } catch (err) {
          await unlink(tmp).catch(() => undefined);
          throw err;
        }
      });
    writing = mine;
    return mine;
  };

  return {
    archived: () => archived,
    witnessed: () => witnessed,
    setArchived(id, entry) {
      if (entry === null && !archived.has(id)) return Promise.resolve();
      if (entry === null) archived.delete(id);
      else archived.set(id, entry);
      return save();
    },
    setWitnessed(entries) {
      witnessed = new Map(entries);
      return save();
    },
  };
}
