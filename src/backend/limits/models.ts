// The choice of a model as the app's API serves it (`models.choose`) and as the Settings page shows and
// changes it, and the project roster it is made from (`roster.options`): the chooser (`choose.ts`) and the project roster
// (`options.ts`) fed with the roster, the limits as last read and the settings. The page's preview is the
// chooser's own answer for each level.

import { randomUUID } from "node:crypto";

import { HostError } from "pomade-kit/sdk";

import type { ChooseParams, Level, ModelChoice, ModelSettings, ModelsChanged, SetAccountParams, SetLevelModelParams } from "../../shared/model-choice.ts";
import type { StartOptions } from "../../shared/start-options.ts";
import type { Roster } from "../roster/roster.ts";
import type { AccountEntry } from "../settings/model-keys.ts";
import type { ModelSettingsStore } from "../settings/model-settings.ts";
import { chooseModel, type ChoiceFacts, type Startable } from "./choose.ts";
import type { CodexModels } from "./codex-models.ts";
import type { Limits } from "./limits.ts";
import { startOptions } from "./options.ts";

export interface ModelsOptions {
  roster: Pick<Roster, "answer" | "agent">;
  limits: Pick<Limits, "answer" | "onChange">;
  settings: ModelSettingsStore;
  codexModels: Pick<CodexModels, "of" | "onChange">;
  now: () => Date;
}

export interface Models {
  /** `offered`: the agents the request's project offers; `null` when it names no project. Throws
   *  `not-found` when a named agent is not in the roster. */
  choose(params: ChooseParams, offered?: readonly string[] | null): ModelChoice;
  /** What can be started among `offered`, the agents of `project`, or of the roster's list when that is `null`. */
  options(project: string | null, offered: readonly string[]): StartOptions;
  settings(): ModelSettings;
  /** Rejects with `HostError`: `not-found` (no such account), `invalid-params` (a switch for an account that has
   *  none), `not-ready` (the settings cannot be changed now), `io-error`. */
  setAccount(params: SetAccountParams): Promise<ModelSettings>;
  setLevelModel(params: SetLevelModelParams): Promise<ModelSettings>;
  onChange(listener: (changed: ModelsChanged) => void): () => void;
  stop(): void;
}

export function startModels(sources: ModelsOptions): Models {
  const { roster, limits, settings, codexModels, now } = sources;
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

  const facts = (offered: readonly string[] | null): ChoiceFacts => {
    const answer = limits.answer();
    const automatic = settings.automatic(answer.accounts);
    return {
      roster: startable(),
      accounts: answer.accounts,
      agents: answer.agents,
      offered,
      unusable: settings.unusable(),
      levels: settings.levels(),
      automatic: (account) => automatic.get(account) === true,
      givenName: (account) => settings.givenName(account),
      now: now(),
    };
  };

  const choose = (params: ChooseParams, offered: readonly string[] | null = null): ModelChoice => {
    const known = facts(offered);
    const missing = params.agents?.find((id) => !known.roster.some((agent) => agent.id === id));
    if (missing !== undefined) throw new HostError("not-found", `No agent ${JSON.stringify(missing)} in the roster`);
    return chooseModel(params, known);
  };

  const options = (project: string | null, offered: readonly string[]): StartOptions => {
    const { reading, checkedAt } = limits.answer();
    const names = new Map(roster.answer().agents.map(({ id, name }) => [id, name]));
    return { project, reading, checkedAt, ...startOptions({ ...facts(offered), offered, nameOf: (id) => names.get(id) ?? id, codexModels: (account) => codexModels.of(account) }) };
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
    options,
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
    onChange(listener) {
      const changed = (): void => listener({ epoch, revision: ++revision });
      const unsubscribes = [settings.onChange(changed), codexModels.onChange(changed)];
      return () => {
        for (const off of unsubscribes) off();
      };
    },
    stop() {
      unsubscribe();
    },
  };
}
