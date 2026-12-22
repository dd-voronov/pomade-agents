// The settings behind the choice of a model in `settings.yaml` (ARCHITECTURE §3.10, §4), read from the
// file's text and written back into it:
//
//     levels: { low: haiku, medium: sonnet, high: opus, premium: fable }
//     accounts:
//       claude-0123456789abcdef: { name: Work, automatic: false }
//
// An absent level stands for its starting model. An account is keyed by its opaque id and stays when it
// signs out. Writing goes through the `yaml` library's document model, so the file's other keys, its
// comments and its order stay.

import { isMap, parseDocument, type Document } from "yaml";

import { LEVELS, STARTING_MAP, accountNameProblem, isLevelModel, type Level, type LevelMap, type LevelModel } from "../../shared/model-choice.ts";
import type { Parsed } from "./skill-folders.ts";

const LEVELS_KEY = "levels";
const ACCOUNTS_KEY = "accounts";
const STRINGIFY = { lineWidth: 0 } as const;

export interface AccountEntry {
  /** The name the user gave it; `null`: its automatic one. */
  name: string | null;
  /** The switch "Allow automatic starts"; `null`: never set, as for an account that has none. */
  automatic: boolean | null;
}

export interface ModelKeys {
  levels: LevelMap;
  accounts: ReadonlyMap<string, AccountEntry>;
}

export const NO_KEYS: ModelKeys = { levels: STARTING_MAP, accounts: new Map() };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What `settings.yaml`'s text (`null`: no file) holds, or why it cannot be read. */
export function readModelKeys(text: string | null): Parsed<ModelKeys> {
  if (text === null) return { ok: true, value: NO_KEYS };
  const doc = parseDocument(text);
  const [error] = doc.errors;
  if (error) return { ok: false, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return { ok: true, value: NO_KEYS };
  if (!isMap(doc.contents)) return { ok: false, problem: "it is not a mapping of keys to values" };
  const root = doc.toJS() as Record<string, unknown>;

  const map = root[LEVELS_KEY] ?? {};
  if (!isObject(map)) return { ok: false, problem: `its ${LEVELS_KEY} is not a mapping of levels to models` };
  const levels: LevelMap = { ...STARTING_MAP };
  for (const level of LEVELS) {
    const model = map[level] ?? STARTING_MAP[level];
    if (!isLevelModel(model)) return { ok: false, problem: `its ${LEVELS_KEY} has no known model for ${level}` };
    levels[level] = model;
  }

  const listed = root[ACCOUNTS_KEY] ?? {};
  if (!isObject(listed)) return { ok: false, problem: `its ${ACCOUNTS_KEY} is not a mapping of accounts` };
  const accounts = new Map<string, AccountEntry>();
  for (const [id, raw] of Object.entries(listed)) {
    const { name = null, automatic = null } = isObject(raw) ? raw : {};
    if (automatic !== null && typeof automatic !== "boolean") return { ok: false, problem: `its ${ACCOUNTS_KEY} says automatic: ${JSON.stringify(automatic)}, neither true nor false` };
    const given = typeof name === "string" ? name.trim() : "";
    accounts.set(id, { name: given === "" || accountNameProblem(given) !== null ? null : given, automatic });
  }
  return { ok: true, value: { levels, accounts } };
}

/** The mapping under `path`, made when the file has none there. */
function ensureMap(doc: Document, path: string[]): void {
  if (!isMap(doc.getIn(path, true))) doc.setIn(path, doc.createNode({}));
}

/** `text` after `change`; an empty or absent file starts one. */
function rewritten(text: string | null, change: (doc: Document) => void): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  change(doc);
  return doc.toString(STRINGIFY);
}

export const withLevelModel = (text: string | null, level: Level, model: LevelModel): string =>
  rewritten(text, (doc) => {
    ensureMap(doc, [LEVELS_KEY]);
    doc.setIn([LEVELS_KEY, level], model);
  });

/** `changes` by account id: a key that is absent stays as it is, a `null` name is taken away. */
export const withAccounts = (text: string | null, changes: ReadonlyMap<string, Partial<AccountEntry>>): string =>
  rewritten(text, (doc) => {
    ensureMap(doc, [ACCOUNTS_KEY]);
    for (const [id, { name, automatic }] of changes) {
      ensureMap(doc, [ACCOUNTS_KEY, id]);
      if (name === null) doc.deleteIn([ACCOUNTS_KEY, id, "name"]);
      else if (name !== undefined) doc.setIn([ACCOUNTS_KEY, id, "name"], name);
      if (automatic !== undefined && automatic !== null) doc.setIn([ACCOUNTS_KEY, id, "automatic"], automatic);
    }
  });
