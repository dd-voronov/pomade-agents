// The choice of a model as the app's API serves it (`models.choose`) and as the Settings page shows and
// changes it: the chooser (`choose.ts`) fed with the roster, the limits as last read and the settings.
// The page's preview is the chooser's own answer for each level.

import { randomUUID } from "node:crypto";

import { HostError } from "pomade-kit/sdk";

import type { ChooseParams, Level, ModelChoice, ModelSettings, ModelsChanged, SetAccountParams, SetLevelModelParams } from "../../shared/model-choice.ts";
import type { Roster } from "../roster/roster.ts";
import type { AccountEntry } from "../settings/model-keys.ts";
import type { ModelSettingsStore } from "../settings/model-settings.ts";
import { chooseModel, type Startable } from "./choose.ts";
import type { Limits } from "./limits.ts";

export interface ModelsOptions {
  roster: Pick<Roster, "answer" | "agent">;
  limits: Pick<Limits, "answer" | "onChange">;
  settings: ModelSettingsStore;
  now: () => Date;
}

export interface Models {
  /** Rejects with `not-found` when a named agent is not in the roster. */
  choose(params: ChooseParams): ModelChoice;
  settings(): ModelSettings;
  /** Rejects with `HostError`: `not-found` (no such account), `invalid-params` (a switch for an account that has
   *  none), `not-ready` (the settings cannot be changed now), `io-error`. */
  setAccount(params: SetAccountParams): Promise<ModelSettings>;
  setLevelModel(params: SetLevelModelParams): Promise<ModelSettings>;
  onChange(listener: (changed: ModelsChanged) => void): () => void;
  stop(): void;
}

export function startModels(options: ModelsOptions): Models {
  const { roster, limits, settings, now } = options;
  const epoch = randomUUID();
  let revision = 0;

  // Written down once a round has ended: a round's reads end in any order, and an account may turn out to have no limits at all.
  const see = (): void => {
    const { reading, checkedAt, accounts } = limits.answer();
    if (!reading && checkedAt !== null) settings.see(accounts);
  };
  const unsubscribe = limits.onChange(see);
  see();

  const startable = (): Startable[] =>
    roster.answer().agents.flatMap(({ id }): Startable[] => {
      const facts = roster.agent(id);
      return facts === undefined || facts.orphan ? [] : [{ id, provider: facts.profile.provider, hidden: facts.profile.hidden }];
    });

  const choose = (params: ChooseParams): ModelChoice => {
    const agents = startable();
    const missing = params.agents?.find((id) => !agents.some((agent) => agent.id === id));
    if (missing !== undefined) throw new HostError("not-found", `No agent ${JSON.stringify(missing)} in the roster`);
    const unusable = settings.unusable();
    if (unusable !== null) return { chosen: false, code: "settings-unusable", resetsAt: null, reason: unusable };
    const answer = limits.answer();
    const automatic = settings.automatic(answer.accounts);
    return chooseModel(params, {
      roster: agents,
      accounts: answer.accounts,
      agents: answer.agents,
      levels: settings.levels(),
      automatic: (account) => automatic.get(account) === true,
      givenName: (account) => settings.givenName(account),
      now: now(),
    });
  };

  const current = (): ModelSettings => {
    const answer = limits.answer();
    const at = (level: Level): ModelChoice => choose({ level });
    return {
      off: settings.off(),
      levels: { ...settings.levels() },
      automatic: Object.fromEntries(settings.automatic(answer.accounts)),
      now: { low: at("low"), medium: at("medium"), high: at("high"), premium: at("premium") },
      limits: answer,
    };
  };

  const write = async (work: () => Promise<void>): Promise<ModelSettings> => {
    const off = settings.off();
    if (off !== null) throw new HostError("not-ready", off);
    try {
      await work();
    } catch (err) {
      throw new HostError("io-error", err instanceof Error ? err.message : String(err));
    }
    return current();
  };

  return {
    choose,
    settings: current,
    setAccount({ account: id, name, automatic }) {
      const { accounts } = limits.answer();
      const account = accounts.find((a) => a.id === id);
      if (account === undefined) return Promise.reject(new HostError("not-found", "No such account is signed in"));
      if (automatic !== undefined && account.provider !== "claude") return Promise.reject(new HostError("invalid-params", 'Only a Claude account has "automatic"'));
      const change: Partial<AccountEntry> = {};
      if (automatic !== undefined) change.automatic = automatic;
      if (name !== undefined) change.name = name === null || name.trim() === "" ? null : name.trim();
      return write(() => settings.setAccount(id, change, accounts));
    },
    setLevelModel: ({ level, model }) => write(() => settings.setLevelModel(level, model)),
    onChange: (listener) => settings.onChange(() => listener({ epoch, revision: ++revision })),
    stop() {
      unsubscribe();
    },
  };
}
