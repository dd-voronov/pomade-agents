// The settings behind the choice of a model (ARCHITECTURE §3.10): the model of each level, and each
// account's given name and its switch "Allow automatic starts". Read from the record store's copy of
// `settings.yaml`, which follows the file on disk, and written through it.
//
// - **The first account ever seen starts on, every later one off.** `see` writes down each new account
//   as it is seen, so both stay so after a restart and after the account signs out.
// - **Unusable file:** nothing is written over it, and which accounts may be used is not known
//   (`unusable`), rather than guessed.
// - **No app data:** the starting values hold and nothing can be changed.

import type { LimitAccount } from "../../shared/limits.ts";
import type { Level, LevelMap, LevelModel } from "../../shared/model-choice.ts";
import type { RecordStore } from "../records/record-store.ts";
import { NO_KEYS, readModelKeys, withAccounts, withLevelModel, type AccountEntry, type ModelKeys } from "./model-keys.ts";

type SeenAccount = Pick<LimitAccount, "id" | "provider">;

export interface ModelSettingsStore {
  levels(): LevelMap;
  givenName(account: string): string | null;
  /** Whether each Claude account of `accounts` may be chosen automatically; none while the file cannot be read. */
  automatic(accounts: readonly SeenAccount[]): Map<string, boolean>;
  /** Why the settings cannot be changed now; `null` while they can. */
  off(): string | null;
  /** Why the settings cannot be read; `null` while they can. */
  unusable(): string | null;
  /** Write down the switch of every Claude account that has none yet. */
  see(accounts: readonly SeenAccount[]): void;
  /** `accounts`: those there are now, so that a change does not decide which one was seen first. */
  setAccount(id: string, change: Partial<AccountEntry>, accounts: readonly SeenAccount[]): Promise<void>;
  setLevelModel(level: Level, model: LevelModel): Promise<void>;
  /** Called after any of the above answers changed. */
  onChange(listener: () => void): () => void;
  stop(): void;
}

export interface ModelSettingsOptions {
  /** The app data; `null` when none is kept (`off` says why). */
  store: Pick<RecordStore, "settings" | "settingsText" | "rewriteSettings" | "onChange"> | null;
  off: string;
  /** `settings.yaml` as messages name it (workspace-relative). */
  settingsPath: string | null;
  log: (line: string) => void;
}

/** The switches the accounts without one start with, in the accounts' order. */
function newSwitches(entries: ModelKeys["accounts"], accounts: readonly SeenAccount[]): Map<string, boolean> {
  const fresh = new Map<string, boolean>();
  let first = ![...entries.values()].some((entry) => entry.automatic !== null);
  for (const { id, provider } of accounts) {
    if (provider !== "claude" || (entries.get(id)?.automatic ?? null) !== null) continue;
    fresh.set(id, first);
    first = false;
  }
  return fresh;
}

export function startModelSettings(options: ModelSettingsOptions): ModelSettingsStore {
  const { store, log } = options;
  const listeners = new Set<() => void>();
  const file = options.settingsPath ?? "settings.yaml";
  const cannot = (problem: string): string => `${file} cannot be used: ${problem}. Fix or delete the file.`;

  const read = (): { keys: ModelKeys; unusable: string | null; off: string | null } => {
    if (store === null) return { keys: NO_KEYS, unusable: null, off: options.off };
    const keys = readModelKeys(store.settingsText());
    if (!keys.ok) return { keys: NO_KEYS, unusable: cannot(keys.problem), off: cannot(keys.problem) };
    const whole = store.settings();
    return { keys: keys.value, unusable: null, off: whole.ok ? null : cannot(whole.problem) };
  };
  let current = read();
  const textOf = (): string => JSON.stringify([current.keys.levels, [...current.keys.accounts], current.unusable, current.off]);
  let last = textOf();

  const unsubscribe =
    store?.onChange((id) => {
      if (id !== null) return;
      current = read();
      const text = textOf();
      if (text === last) return;
      last = text;
      for (const listener of listeners) listener();
    }) ?? (() => undefined);

  /** Rewrite the file from what it holds then; never over one that cannot be read. */
  const rewrite = async (change: (text: string | null, keys: ModelKeys) => string | null): Promise<void> => {
    if (store === null) throw new Error(options.off);
    await store.rewriteSettings((text) => {
      const keys = readModelKeys(text);
      if (!keys.ok) throw new Error(cannot(keys.problem));
      return change(text, keys.value) ?? text ?? "";
    });
  };

  return {
    levels: () => current.keys.levels,
    givenName: (account) => current.keys.accounts.get(account)?.name ?? null,
    automatic(accounts) {
      const { keys, unusable } = current;
      const { accounts: entries } = keys;
      const fresh = newSwitches(entries, accounts);
      return new Map(accounts.filter((a) => a.provider === "claude").map(({ id }) => [id, unusable === null && (entries.get(id)?.automatic ?? fresh.get(id) ?? false)]));
    },
    off: () => current.off,
    unusable: () => current.unusable,

    see(accounts) {
      if (store === null || current.off !== null || newSwitches(current.keys.accounts, accounts).size === 0) return;
      rewrite((text, keys) => {
        const fresh = newSwitches(keys.accounts, accounts);
        return fresh.size === 0 ? null : withAccounts(text, new Map([...fresh].map(([id, automatic]) => [id, { automatic }])));
      }).catch((err: unknown) => log(`settings: a new account could not be written down: ${err instanceof Error ? err.message : String(err)}`));
    },

    setAccount: (id, change, accounts) =>
      rewrite((text, keys) => {
        const changes = new Map<string, Partial<AccountEntry>>([...newSwitches(keys.accounts, accounts)].map(([other, automatic]) => [other, { automatic }]));
        changes.set(id, { ...changes.get(id), ...change });
        return withAccounts(text, changes);
      }),

    setLevelModel: (level, model) => rewrite((text) => withLevelModel(text, level, model)),

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      unsubscribe();
      listeners.clear();
    },
  };
}
