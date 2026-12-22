// The effort a Claude Code `settings.json` sets for its default model, and where a new level for it
// goes (ARCHITECTURE §3.2). Claude Code keeps effort per model, in `modelSettings`
// (https://code.claude.com/docs/en/settings-reference "modelSettings"):
//
// - **Which entries count.** The one under the model's full name, and the one under its family's
//   alias (`opus`) when the alias stands for that model. A `[1m]` ending or a release date
//   (`-20251001`) makes no difference. The full name's entry wins over the alias's when it holds a level; one that
//   holds other settings alone (`/autocompact` saves there too) leaves the alias's level in force.
// - **The alias** stands for the version in `CLAUDE_ALIASES`, or for a newer one of the family that
//   the file has an entry for: `/effort` saves under the full name, so such an entry tells that the
//   alias has moved on.
// - **The top-level `effortLevel`** is read by models older than `OWN_EFFORT_SINCE` alone, and only
//   when no entry sets a level. A name that is no `claude-<family>-<version>` cannot be placed, so
//   it is taken not to apply: the page shows a level only when it is known to be the one in use.

import { LEVEL_MODELS, isLevelModel, type LevelModel } from "../../shared/model-choice.ts";
import { CLAUDE_ALIASES, OWN_EFFORT_SINCE, isEffortLevel, type ModelVersion } from "../../shared/model-choices.ts";

/** The keys of `settings.json` that hold the default model and its effort. */
export const SETTINGS_KEYS = { model: "model", models: "modelSettings", effort: "effortLevel" } as const;

type Settings = Readonly<Record<string, unknown>>;

const isObject = (v: unknown): v is Settings => typeof v === "object" && v !== null && !Array.isArray(v);
const level = (v: unknown): string | null => (isEffortLevel(v) ? v : null);

const without1m = (name: string): string => name.replace(/\[1m\]$/i, "");
/** The name an entry and a model are matched by. */
const plain = (name: string): string => without1m(name).replace(/-\d{8}$/, "");

/** The family and version of a full name (`claude-opus-5-6`, `claude-3-5-sonnet`); `null` for any other name. */
function versionOf(name: string): { family: LevelModel; version: ModelVersion } | null {
  const match = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?$/.exec(name);
  const older = /^claude-(\d)(?:-(\d{1,2}))?-([a-z]+)$/.exec(name);
  const [family, major, minor] = match !== null ? [match[1], match[2], match[3]] : [older?.[3], older?.[1], older?.[2]];
  return isLevelModel(family) ? { family, version: [Number(major), Number(minor ?? 0)] } : null;
}

const newer = (a: ModelVersion, b: ModelVersion): boolean => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/** The full name `alias` stands for, given the names the file has entries for. */
function fullNameOf(alias: LevelModel, entries: readonly string[]): string {
  let best: string = CLAUDE_ALIASES[alias];
  for (const name of entries.map(plain)) {
    const found = versionOf(name);
    const held = versionOf(best);
    if (found?.family === alias && held !== null && newer(found.version, held.version)) best = name;
  }
  return best;
}

/** The model's full name and the keys of the entries that count for it, the one that wins with a level first. */
function entriesFor(model: string, keys: readonly string[]): { fullName: string; counting: string[] } {
  const name = plain(model);
  const alias = LEVEL_MODELS.find((a) => a === name || fullNameOf(a, keys) === name);
  const fullName = alias === undefined ? name : fullNameOf(alias, keys);
  const names = alias === undefined ? [name] : [fullName, alias];
  // Of several spellings of one name, the plain one comes first.
  const counting = names.flatMap((n) => keys.filter((key) => plain(key) === n).sort((a, b) => Number(b === n) - Number(a === n)));
  return { fullName, counting };
}

/** The level Claude Code takes from `settings` for `model`; `null` when they set none for it. */
export function claudeEffort(settings: Settings, model: string | null): string | null {
  if (model === null) return null;
  const models = settings[SETTINGS_KEYS.models];
  const entries = isObject(models) ? models : {};
  const { fullName, counting } = entriesFor(model, Object.keys(entries));
  for (const key of counting) {
    const entry = entries[key];
    const own = isObject(entry) ? level(entry[SETTINGS_KEYS.effort]) : null;
    if (own !== null) return own;
  }
  const placed = versionOf(fullName);
  return placed !== null && newer(OWN_EFFORT_SINCE[placed.family], placed.version) ? level(settings[SETTINGS_KEYS.effort]) : null;
}

/** The keys of the entries that count for `model`, the one that wins with a level first, and the key a new entry
 *  gets — or why they cannot be edited: `modelSettings` or one of them is not an object. */
export function effortEntries(settings: Settings, model: string): { counting: string[]; newKey: string } | { problem: string } {
  const models = settings[SETTINGS_KEYS.models];
  const newKey = without1m(model);
  if (models === undefined) return { counting: [], newKey };
  if (!isObject(models)) return { problem: `its ${JSON.stringify(SETTINGS_KEYS.models)} is not a JSON object` };
  const { counting } = entriesFor(model, Object.keys(models));
  const broken = counting.find((key) => !isObject(models[key]));
  return broken === undefined ? { counting, newKey } : { problem: `the entry ${JSON.stringify(broken)} of its ${JSON.stringify(SETTINGS_KEYS.models)} is not a JSON object` };
}
