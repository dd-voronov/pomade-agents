// The project roster (`roster.options`): every agent offered, with its models and whether it may be
// started now. A pure function of what the chooser is fed with, and the chooser is what decides
// (`choose.ts`): each agent and model is put to it as a request that names both, so the project roster never
// says anything `models.choose` would not. Only the sentences are this file's, since each speaks of one agent.

import { readingKnown, type LimitAgent } from "../../shared/limits.ts";
import { LEVEL_MODELS, MODEL_NAMES, type ModelChoice, type RefusedCode } from "../../shared/model-choice.ts";
import { CLAUDE_EFFORTS } from "../../shared/model-choices.ts";
import type { AccountOption, AgentOption, ModelOption, StartBlock, StartOptions } from "../../shared/start-options.ts";
import { earliest } from "./bands.ts";
import { chooseModel, type ChoiceFacts, type Startable } from "./choose.ts";
import type { CodexModel } from "./codex-models.ts";

export interface OptionFacts extends ChoiceFacts {
  /** The project's agents; an agent left out of `roster` meanwhile is left out here too. */
  offered: readonly string[];
  nameOf: (agent: string) => string;
  /** The models of a Codex account; `null`: not known. */
  codexModels: (account: string) => readonly CodexModel[] | null;
}

type Refusal = Extract<ModelChoice, { chosen: false }>;

/** The sentence of a refusal, of `agent` alone. */
function reasonOf({ code, reason }: Refusal, agent: string, state: LimitAgent["state"]): string {
  const own: Partial<Record<RefusedCode, string>> = {
    "none-automatic": `“Allow automatic starts” is off in the Agents app’s Settings for the account of ${agent}.`,
    "not-signed-in": state === "signed-out" ? `${agent} is not signed in.` : `${agent} is signed in without a Claude subscription.`,
    "not-read-yet": `The Agents app does not know yet which account ${agent} is signed in to.`,
  };
  return own[code] ?? reason;
}

/** Why the agent cannot be started on any of its models; `null` when it can on one. */
function blockOf(models: readonly ModelOption[], agent: string): StartBlock | null {
  const blocks = models.flatMap(({ blocked }) => blocked ?? []);
  const [first] = blocks;
  if (first === undefined || blocks.length < models.length) return null;
  // Only used-up limits differ from model to model.
  if (first.code !== "used-up") return first;
  return { code: "used-up", resetsAt: earliest(blocks.flatMap(({ resetsAt }) => resetsAt ?? [])), reason: `The limits for every model of ${agent} are used up.` };
}

export function startOptions(facts: OptionFacts): Pick<StartOptions, "agents" | "accounts"> {
  const { roster, offered, nameOf, codexModels, accounts, automatic, givenName, unusable, now } = facts;
  const standing = new Map(facts.agents.map((agent) => [agent.agent, agent]));

  const optionOf = ({ id, provider }: Startable): AgentOption => {
    const { state, account } = standing.get(id) ?? { state: "unknown" as const, account: null };
    const refusal = (choice: ModelChoice): StartBlock | null => (choice.chosen ? null : { code: choice.code, resetsAt: choice.resetsAt, reason: reasonOf(choice, id, state) });
    const base = { agent: id, name: nameOf(id), provider, account };
    if (provider === "codex") {
      // Refused whatever the model; its models' names are none the chooser knows.
      const blocked = refusal(chooseModel({ agents: [id] }, facts));
      const models = account === null ? null : codexModels(account);
      return { ...base, blocked, models: models?.map((model) => ({ ...model, blocked, band: null, leftPercent: null })) ?? null };
    }
    const models = LEVEL_MODELS.map((model): ModelOption => {
      const choice = chooseModel({ agents: [id], model }, facts);
      const stands = choice.chosen ? { band: choice.band, leftPercent: choice.leftPercent } : { band: null, leftPercent: null };
      return { model, name: MODEL_NAMES[model], efforts: [...CLAUDE_EFFORTS[model]], blocked: refusal(choice), ...stands };
    });
    return { ...base, blocked: blockOf(models, id), models };
  };

  const agents = roster.filter(({ id }) => offered.includes(id)).map(optionOf);
  const used = new Set(agents.map(({ account }) => account));
  return {
    agents,
    accounts: accounts.flatMap((account): AccountOption[] => {
      const { id, provider, plan, state, readAt, windows } = account;
      if (!used.has(id)) return [];
      return [{ id, provider, name: givenName(id), plan, automatic: provider === "codex" || unusable !== null ? null : automatic(id), state, readAt, known: state === "ok" && readingKnown(account, now), windows }];
    }),
  };
}
