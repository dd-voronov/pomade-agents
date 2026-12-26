// How the commands of the analysis take their options, ask the app and print its answer.

import type { JsonValue } from "pomade-kit/protocol";

import { STREAMS, isStream, type Stream } from "../shared/analysis.ts";
import { ALL_THAT_WAIT, RUN_LIMIT_SAID, isRunLimit, type RunLimit, type SourceRef } from "../shared/analysis-runs.ts";
import { AGENTS_MAX, AGENT_MODELS, isAgentModel, type ModelStep, type StepModels } from "../shared/analysis-models.ts";
import { EXIT, usageFailure, type CommandDeps } from "./calls.ts";

export const HELP = "analysis start ";

export interface Options {
  one(name: string): string | undefined;
  all(name: string): string[];
  has(flag: string): boolean;
  number(name: string, max?: number): number | undefined;
}

/** `names` take a value, `many` more than once, `flags` none. */
export function parse(what: string, args: readonly string[], names: readonly string[], many: readonly string[] = [], flags: readonly string[] = []): Options {
  const given = new Map<string, string[]>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    const [option = "", ...value] = arg.split("=");
    if (flags.includes(arg)) {
      given.set(arg, [""]);
      continue;
    }
    if (!names.includes(option) && !many.includes(option)) throw usageFailure(arg.startsWith("-") ? `unknown option ${option}` : `analysis ${what} takes no argument (got "${arg}")`, HELP);
    const held = given.get(option) ?? [];
    if (held.length > 0 && !many.includes(option)) throw usageFailure(`${option} is given twice`, HELP);
    const text = value.length > 0 ? value.join("=") : (args[(i += 1)] ?? "");
    if (text === "" || (value.length === 0 && text.startsWith("--"))) throw usageFailure(`${option} needs a value`, HELP);
    given.set(option, [...held, text]);
  }
  const one = (name: string): string | undefined => given.get(name)?.[0];
  return {
    one,
    all: (name) => given.get(name) ?? [],
    has: (flag) => given.has(flag),
    number(name, max) {
      const text = one(name);
      if (text === undefined) return undefined;
      const value = Number(text);
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < 1 || (max !== undefined && value > max)) throw usageFailure(`${name} needs a number from 1${max === undefined ? "" : ` to ${max}`}`, HELP);
      return value;
    },
  };
}

export function needed<T>(value: T | undefined, what: string, option: string): T {
  if (value === undefined) throw usageFailure(`analysis ${what} needs ${option}`, HELP);
  return value;
}

/** How many sources a run takes. */
export function limitIn(options: Options): { limit?: RunLimit } {
  const text = options.one("--limit");
  if (text === undefined) return {};
  const limit = text === ALL_THAT_WAIT ? text : /^\d+$/.test(text) ? Number(text) : null;
  if (!isRunLimit(limit)) throw usageFailure(`--limit needs ${RUN_LIMIT_SAID}`, HELP);
  return { limit };
}

export const SOURCE_OPTIONS = ["--session", "--document", "--project"] as const;
export const sourcesIn = (options: Options): SourceRef[] => SOURCE_OPTIONS.flatMap((option) => options.all(option).map((id): SourceRef => ({ kind: option.slice(2) as SourceRef["kind"], id })));
export function streamsIn(options: Options): { streams?: Stream[] } {
  const streams = options.all("--stream");
  const known = streams.filter(isStream);
  if (known.length < streams.length) throw usageFailure(`--stream is one of ${STREAMS.join(", ")}`, HELP);
  return known.length === 0 ? {} : { streams: known };
}
export function settingsIn(options: Options): { options?: Record<string, string> } {
  const set = options.all("--set").map((text) => {
    const at = text.indexOf("=");
    if (at < 1) throw usageFailure("--set needs <key>=<value>", HELP);
    return [text.slice(0, at), text.slice(at + 1)] as const;
  });
  return set.length === 0 ? {} : { options: Object.fromEntries(set) };
}

/** `--model <model>` for all of `steps`, or `--model <step>=<model>` for one, more than once; and `--agents <n>`. */
export function agentsIn(options: Options, steps: readonly ModelStep[]): { models?: Partial<StepModels>; agents?: number } {
  const models: Partial<StepModels> = {};
  for (const text of options.all("--model")) {
    const [step, model] = text.includes("=") ? [text.slice(0, text.indexOf("=")), text.slice(text.indexOf("=") + 1)] : [null, text];
    const named = steps.filter((one) => step === null || one === step);
    if (!isAgentModel(model) || named.length === 0) throw usageFailure(`--model needs <model> or <step>=<model>; models: ${AGENT_MODELS.join(", ")}; steps: ${steps.join(", ")}`, HELP);
    for (const one of named) models[one] = model;
  }
  const agents = options.number("--agents", AGENTS_MAX);
  return { ...(Object.keys(models).length === 0 ? {} : { models }), ...(agents === undefined ? {} : { agents }) };
}

export type Ask = <T>(method: string, params: JsonValue) => Promise<T>;
/** What a command does once its options are right. */
export type Doing = (ask: Ask, deps: CommandDeps) => Promise<number>;

export const print = (deps: CommandDeps, value: unknown): number => {
  deps.out(`${JSON.stringify(value, null, 2)}\n`);
  return EXIT.ok;
};
/** Ask one thing and print the answer. */
export const printed =
  (method: string, params: JsonValue): Doing =>
  async (ask, deps) =>
    print(deps, await ask(method, params));

/** A method that takes sources and streams. */
export function asking(what: string, method: string, args: readonly string[]): Doing {
  const options = parse(what, args, [], ["--stream", ...SOURCE_OPTIONS]);
  const sources = sourcesIn(options);
  if (sources.length === 0) throw usageFailure(`analysis ${what} needs --session <id>, --document <name> or --project <id>`, HELP);
  return printed(method, { sources, ...streamsIn(options) });
}
