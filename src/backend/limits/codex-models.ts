// The models of each Codex account (`model/list` of `codex app-server`), kept current beside its limits.
//
// They change rarely — with the plan, or a new Codex — so an account's are read once an hour. The read
// follows the account's limits and is no part of a round (`limits.ts`): the limits show without
// waiting for it, and neither failing touches the other. A failed read is tried again with a later
// round, and leaves the last list as it was. In memory only.

import type { LimitsAnswer } from "../../shared/limits.ts";
import type { CodexCli } from "./codex-cli.ts";
import type { Limits } from "./limits.ts";

/** How long an account's models are taken as they were read. */
const MODELS_MS = 60 * 60_000;
/** How long after a failed read the next one waits; less than a round, so the next round brings it. */
const RETRY_MS = 60_000;

export interface CodexModel {
  /** What `codex --model` takes. */
  model: string;
  name: string;
  /** `null`: Codex did not tell. */
  efforts: string[] | null;
}

type Shape = Record<string, unknown>;
const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

function effortsOf(options: unknown): string[] | null {
  if (!Array.isArray(options)) return null;
  const efforts = options.map((option: unknown) => (isObject(option) ? option.reasoningEffort : null));
  return efforts.every(isText) ? efforts : null;
}

/** The models of the answers to `model/list`, one per page, the hidden ones left out; `null` when this
 *  build cannot read them, and when they name none: Codex always has a model. */
export function parseCodexModels(pages: readonly unknown[]): CodexModel[] | null {
  const models: CodexModel[] = [];
  for (const page of pages) {
    if (!isObject(page) || !Array.isArray(page.data)) return null;
    for (const entry of page.data as unknown[]) {
      if (!isObject(entry)) return null;
      const model = isText(entry.model) ? entry.model : entry.id;
      if (!isText(model)) return null;
      if (entry.hidden === true || models.some((known) => known.model === model)) continue;
      models.push({ model, name: isText(entry.displayName) ? entry.displayName : model, efforts: effortsOf(entry.supportedReasoningEfforts) });
    }
  }
  return models.length === 0 ? null : models;
}

export interface CodexModelsOptions {
  limits: Pick<Limits, "answer" | "onChange">;
  cli: Pick<CodexCli, "models">;
  /** The config folder of an agent: `null` is the built-in agent, `undefined` one that is gone. */
  configDirOf: (agent: string) => string | null | undefined;
  now: () => Date;
  log: (line: string) => void;
}

export interface CodexModels {
  /** The models of the account as last read; `null`: not known. */
  of(account: string): readonly CodexModel[] | null;
  /** Called after an account's models changed. */
  onChange(listener: () => void): () => void;
  stop(): void;
}

export function startCodexModels({ limits, cli, configDirOf, now, log }: CodexModelsOptions): CodexModels {
  const held = new Map<string, { models: CodexModel[] | null; dueAt: number }>();
  /** What was last logged of each account, so a lasting problem is one line. */
  const logged = new Map<string, string>();
  const listeners = new Set<() => void>();
  let stopped = false;

  const read = async (account: string, agent: string, configDir: string | null): Promise<void> => {
    const before = held.get(account)?.models ?? null;
    // Not due while it is being read.
    held.set(account, { models: before, dueAt: Infinity });
    let next: CodexModel[] | null = null;
    try {
      next = await cli.models(configDir);
      logged.delete(account);
    } catch (err) {
      const line = `limits: could not read the models of the account of ${agent}: ${err instanceof Error ? err.message : String(err)}`;
      if (!stopped && logged.get(account) !== line) log(line);
      logged.set(account, line);
    }
    if (stopped || !held.has(account)) return;
    held.set(account, { models: next ?? before, dueAt: now().getTime() + (next === null ? RETRY_MS : MODELS_MS) });
    if (next !== null && JSON.stringify(next) !== JSON.stringify(before)) for (const listener of listeners) listener();
  };

  const look = ({ accounts }: LimitsAnswer): void => {
    const codex = accounts.filter(({ provider }) => provider === "codex");
    for (const id of held.keys()) if (!codex.some((account) => account.id === id)) held.delete(id);
    const nowMs = now().getTime();
    for (const { id, state, agents } of codex) {
      // The limits come first.
      if (state === "pending" || nowMs < (held.get(id)?.dueAt ?? 0)) continue;
      const [agent] = agents;
      const configDir = agent === undefined ? undefined : configDirOf(agent);
      if (agent !== undefined && configDir !== undefined) void read(id, agent, configDir);
    }
  };
  const unsubscribe = limits.onChange(() => look(limits.answer()));
  look(limits.answer());

  return {
    of: (account) => held.get(account)?.models ?? null,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopped = true;
      unsubscribe();
    },
  };
}
