// The project roster (docs/contracts/models-and-limits.md "The project roster") as the backend and other apps know it:
// every agent a project offers, the models and efforts each can be started with, the account it uses, and
// whether it may be started now. What `models.choose` would answer for the same agent and model, said
// for all of them at once.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { LimitWindow } from "./limits.ts";
import { BANDS, REFUSED_CODES, type Band, type RefusedCode } from "./model-choice.ts";
import type { AgentProvider } from "./roster.ts";

/** Answers `StartOptions` for `StartOptionsParams`. Never waits for a read of the limits or the models. */
export const ROSTER_OPTIONS_METHOD = "roster.options";

export type StartOptionsParams = {
  /** A Pomade project id, or the Workspace project's; absent: every agent of the workspace. */
  project?: string;
};

/** Why a start is refused now. */
export type StartBlock = {
  /** The code `models.choose` refuses with for this agent alone. */
  code: RefusedCode;
  /** ISO 8601, with `used-up`: when the limits allow a start again; `null` when that is not known, and with every other code. */
  resetsAt: string | null;
  /** One plain sentence; holds no e-mail. */
  reason: string;
};

export type ModelOption = {
  /** What to start on: the value the provider's `--model` takes. */
  model: string;
  /** What to call it on a screen. */
  name: string;
  /** The values the provider's effort option takes for it, the lightest first; `[]`: it takes none; `null`: not known. */
  efforts: string[] | null;
  /** `null`: the agent may be started on it now. */
  blocked: StartBlock | null;
  /** How the account stands for this model; `null` while blocked. */
  band: Band | null;
  /** The share left of the limit with the least left, 0 to 100, unrounded; `null` while blocked, or when it is not known. */
  leftPercent: number | null;
};

export type AgentOption = {
  /** Roster id. */
  agent: string;
  name: string;
  provider: AgentProvider;
  /** The id among `accounts` of the account it is signed in to; `null`: none, or not known. */
  account: string | null;
  /** `null`: at least one of its models may be started now. */
  blocked: StartBlock | null;
  /** `null`: which models it has is not known. Never empty. */
  models: ModelOption[] | null;
};

export type AccountOption = {
  /** Opaque; the same as in `limits.list` and `models.choose`, across restarts. */
  id: string;
  provider: AgentProvider;
  /** The name the user gave it; `null`: none. */
  name: string | null;
  /** The provider's word for the subscription; `null` when it gives none. */
  plan: string | null;
  /** The switch "Allow automatic starts"; `null`: it has none (Codex), or the settings cannot be read. */
  automatic: boolean | null;
  /** The latest read: not made yet, done, or failed (`windows` then hold the reading before it). */
  state: "pending" | "ok" | "unreadable";
  /** When `windows` were read (ISO 8601); `null` before the first reading. */
  readAt: string | null;
  /** `windows` still tell what is used now: the latest read did not fail and is at most 30 minutes old. */
  known: boolean;
  /** As in `limits.list`. */
  windows: LimitWindow[];
};

export type StartOptions = {
  /** The project asked for; `null`: none was. */
  project: string | null;
  /** The limits are being read now. */
  reading: boolean;
  /** When the last round of reads ended (ISO 8601); `null` before the first one has. */
  checkedAt: string | null;
  /** In the roster's order. */
  agents: AgentOption[];
  /** Those the agents above are signed in to, each once. */
  accounts: AccountOption[];
};

// ── Checks for values that crossed the broker ──────────────────────────────

type Shape = Record<string, unknown>;

const isObject = (v: unknown): v is Shape => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isTextOrNull = (v: unknown): v is string | null => v === null || isText(v);
const isProvider = (v: unknown): v is AgentProvider => v === "claude" || v === "codex";

const isBlock = (v: unknown): v is StartBlock | null => v === null || (isObject(v) && (REFUSED_CODES as readonly unknown[]).includes(v.code) && isTextOrNull(v.resetsAt) && isText(v.reason));

const isModel = (v: unknown): v is ModelOption =>
  isObject(v) &&
  isText(v.model) &&
  isText(v.name) &&
  (v.efforts === null || (Array.isArray(v.efforts) && v.efforts.every(isText))) &&
  isBlock(v.blocked) &&
  (v.band === null || (BANDS as readonly unknown[]).includes(v.band)) &&
  (v.leftPercent === null || typeof v.leftPercent === "number");

const isAgent = (v: unknown): v is AgentOption =>
  isObject(v) && isText(v.agent) && isText(v.name) && isProvider(v.provider) && isTextOrNull(v.account) && isBlock(v.blocked) && (v.models === null || (Array.isArray(v.models) && v.models.length > 0 && v.models.every(isModel)));

const isAccount = (v: unknown): v is AccountOption =>
  isObject(v) &&
  isText(v.id) &&
  isProvider(v.provider) &&
  isTextOrNull(v.name) &&
  isTextOrNull(v.plan) &&
  (v.automatic === null || typeof v.automatic === "boolean") &&
  (v.state === "pending" || v.state === "ok" || v.state === "unreadable") &&
  isTextOrNull(v.readAt) &&
  typeof v.known === "boolean" &&
  Array.isArray(v.windows);

/** True for a well-formed `roster.options` answer. */
export function isStartOptions(value: unknown): value is StartOptions {
  return (
    isObject(value) &&
    isTextOrNull(value.project) &&
    typeof value.reading === "boolean" &&
    isTextOrNull(value.checkedAt) &&
    Array.isArray(value.agents) &&
    value.agents.every(isAgent) &&
    Array.isArray(value.accounts) &&
    value.accounts.every(isAccount)
  );
}
