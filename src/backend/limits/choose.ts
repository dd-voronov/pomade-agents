/*! Ported from Infinitary, src/core/routing/routingEngine.ts (commit 205dcebba).
 *
 * MIT License
 *
 * Copyright (c) 2026 Infinitary Labs, Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// Choosing the agent and the model of a start (ARCHITECTURE §3.10): a pure function of the request, the
// limits as last read, the settings and the clock.
//
// 1. **Accounts** — those the candidates are signed in to and the user lets be used automatically. When
//    the request names a project, only the agents it offers are candidates. A candidate named by the
//    caller is bound by all of this, like any other.
// 2. **Models** — a named one alone; else the level's, then those of the levels it falls back to. No level
//    falls back to `premium`, so only a request that names it reaches it.
// 3. **The first model an account has room for** — accounts rank by band, then by the share left. A
//    spent account serves nothing, whatever paid usage past the plan it has.
// 4. **The agent** — of the account's candidates, the first in the roster's order, where the
//    built-in one comes before the rest.

import type { LimitAccount, LimitAgent } from "../../shared/limits.ts";
import {
  DEFAULT_LEVEL,
  LEVEL_MODELS,
  LEVEL_NAMES,
  MODEL_NAMES,
  modelOf,
  type ChooseParams,
  type Level,
  type LevelMap,
  type LevelModel,
  type ModelChoice,
  type ModelRefused,
  type RefusedCode,
} from "../../shared/model-choice.ts";
import { allowanceOf, compareAllowance, earliest, type Allowance } from "./bands.ts";

/** The levels a request is served from, in order. */
const FALLBACK: Record<Level, readonly Level[]> = {
  premium: ["premium", "high", "medium", "low"],
  high: ["high", "medium"],
  medium: ["medium", "high", "low"],
  low: ["low", "medium", "high"],
};

/** An agent of the roster that can be started. */
export interface Startable {
  id: string;
  provider: "claude" | "codex";
  hidden: boolean;
}

export interface ChoiceFacts {
  /** The roster's agents, orphans left out, in its order. */
  roster: readonly Startable[];
  accounts: readonly LimitAccount[];
  agents: readonly LimitAgent[];
  /** The agents the request's project offers; `null`: it names none. */
  offered: readonly string[] | null;
  /** Why the settings, and so which accounts may be used, cannot be read; `null` while they can. */
  unusable: string | null;
  levels: LevelMap;
  /** The account may be chosen automatically. */
  automatic: (account: string) => boolean;
  /** The name the user gave the account; `null`: none. */
  givenName: (account: string) => string | null;
  now: Date;
}

interface Try {
  /** What the answer says to start on. */
  model: string;
  family: LevelModel;
  level: Level | null;
}

const refused = (code: RefusedCode, reason: string, resetsAt: string | null = null): ModelRefused => ({ chosen: false, code, resetsAt, reason });

/** "Opus", "Opus and Sonnet", "Fable, Opus and Sonnet". */
const listText = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`);

/** The models to try, in order, each once; `null` for a named one that is no Claude model known here. */
function triesOf({ level = DEFAULT_LEVEL, model }: ChooseParams, levels: LevelMap): Try[] | null {
  if (model !== undefined) {
    const family = modelOf(model);
    const alias = LEVEL_MODELS.find((m) => m === model.toLowerCase());
    return family === null ? null : [{ model: alias ?? model, family, level: null }];
  }
  const tries: Try[] = [];
  for (const served of FALLBACK[level]) {
    const family = levels[served];
    if (!tries.some((t) => t.family === family)) tries.push({ model: family, family, level: served });
  }
  return tries;
}

function leftText({ band, left }: Extract<Allowance, { spent: false }>): string {
  if (left === null) return "its remaining limits are unknown";
  // Rounded down: never more than there is, and never 0 while something is left.
  const share = `${left < 1 ? "less than 1" : Math.floor(left)}% left`;
  if (band === "near-floor") return `only ${share}`;
  return band === "conserve" ? `${share}, which at this pace runs out before the reset` : band === "unknown" ? `${share}, its pace unknown` : share;
}

export function chooseModel(params: ChooseParams, facts: ChoiceFacts): ModelChoice {
  const { roster, accounts, agents, offered, unusable, automatic, givenName, now } = facts;
  if (unusable !== null) return refused("settings-unusable", unusable);
  const tries = triesOf(params, facts.levels);
  if (tries === null) return refused("unknown-model", "The named model is not a Claude model the Agents app knows.");

  const { agents: named } = params;
  const within = offered === null ? roster : roster.filter((agent) => offered.includes(agent.id));
  const candidates = within.filter((agent) => (named === undefined ? agent.provider === "claude" : named.includes(agent.id)));
  if (offered !== null && candidates.length === 0) {
    if (named === undefined) return refused("not-in-project", "The project offers no Claude Code agent.");
    const hidden = roster.some((agent) => agent.hidden && named.includes(agent.id));
    return refused("not-in-project", `The project does not offer ${listText(named)}${hidden ? "; a hidden agent is offered by none" : ""}.`);
  }
  const claude = candidates.filter((agent) => agent.provider === "claude");
  if (candidates.length > 0 && claude.length === 0) return refused("codex-unsupported", "Codex agents cannot be started this way yet, only Claude Code agents.");

  const standing = new Map(agents.map((agent) => [agent.agent, agent]));
  const signedIn = claude.filter((agent) => standing.get(agent.id)?.state === "account");
  const pool = named === undefined ? signedIn.filter((agent) => !agent.hidden) : signedIn;
  if (pool.length === 0) {
    if (signedIn.length > 0) return refused("not-signed-in", "Only hidden agents are signed in to a Claude subscription, and those are used only when named.");
    const unasked = claude.some((agent) => (standing.get(agent.id)?.state ?? "unknown") === "unknown");
    if (unasked) return refused("not-read-yet", "The Agents app does not know yet which accounts the agents are signed in to.");
    return refused("not-signed-in", `${named === undefined ? `No Claude agent${offered === null ? "" : " the project offers"}` : "None of the named agents"} is signed in to a Claude subscription.`);
  }

  const own = accounts.flatMap((account) => {
    const agent = pool.find((a) => standing.get(a.id)?.account === account.id);
    return agent === undefined ? [] : [{ account, agent: agent.id, name: givenName(account.id) ?? agent.id }];
  });
  const usable = own.filter(({ account }) => automatic(account.id));
  if (usable.length === 0) return refused("none-automatic", `“Allow automatic starts” is off in the Agents app’s Settings for ${named !== undefined ? "the accounts of the named agents" : offered === null ? "every account" : "the accounts of the project’s agents"}.`);

  const backAt: string[] = [];
  for (const { model, family, level } of tries) {
    const open = usable.flatMap((entry) => {
      const allowance = allowanceOf(entry.account, family, now);
      if (!allowance.spent) return [{ ...entry, allowance }];
      if (allowance.backAt !== null) backAt.push(allowance.backAt);
      return [];
    });
    const [best] = open.sort((a, b) => compareAllowance(a.allowance, b.allowance));
    if (best === undefined) continue;
    const first = tries[0]?.family ?? family;
    const why = level === null ? `${MODEL_NAMES[family]} was asked for by name` : family === first ? `${MODEL_NAMES[family]} is the model for ${LEVEL_NAMES[level]}` : `${MODEL_NAMES[first]} is used up, so ${MODEL_NAMES[family]} instead`;
    return {
      chosen: true,
      agent: best.agent,
      model,
      account: best.account.id,
      level,
      code: level === null ? "named" : family === first ? "level" : "fallback",
      band: best.allowance.band,
      leftPercent: best.allowance.left,
      reason: `${why}; ${best.name}: ${leftText(best.allowance)}.`,
    };
  }
  const names = listText(usable.map((entry) => entry.name));
  return refused("used-up", `The limits for ${listText(tries.map((t) => MODEL_NAMES[t.family]))} are used up on ${names}.`, earliest(backAt));
}
