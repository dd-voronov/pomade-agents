// Token usage of a session, kept per model and price tier so the cost follows the price table: a
// session that switched models mid-way, or crossed a long-prompt threshold on some turns, is billed
// turn by turn at the rates each turn ran at.

import type { TokenTotals } from "../../shared/sessions.ts";
import { ratesFor, resolveModel, type PriceTier } from "./prices.ts";

/** One turn's (or a sum of turns') tokens, split the way prices are. `input` is uncached input. */
export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteLong: number;
}

/** model id → tier → tokens. */
export type Usage = Record<string, Partial<Record<PriceTier, Tokens>>>;

export const KINDS = ["input", "output", "cacheRead", "cacheWrite", "cacheWriteLong"] as const;

export function zeroTokens(): Tokens {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0 };
}

export function addUsage(usage: Usage, model: string, tier: PriceTier, tokens: Tokens): void {
  const byTier = (usage[model] ??= {});
  const sum = (byTier[tier] ??= zeroTokens());
  for (const kind of KINDS) sum[kind] += tokens[kind];
}

/** Add everything in `usage` to `into`. */
export function mergeUsage(into: Usage, usage: Usage): void {
  for (const [model, byTier] of Object.entries(usage)) {
    for (const [tier, tokens] of Object.entries(byTier) as [PriceTier, Tokens][]) addUsage(into, model, tier, tokens);
  }
}

export function totalsOf(usage: Usage): TokenTotals {
  const t: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const byTier of Object.values(usage)) {
    for (const tokens of Object.values(byTier)) {
      t.input += tokens.input;
      t.output += tokens.output;
      t.cacheRead += tokens.cacheRead;
      t.cacheWrite += tokens.cacheWrite + tokens.cacheWriteLong;
    }
  }
  return t;
}

/** The model that did the most; `null`: none did anything. */
export function mainModel(usage: Usage): string | null {
  const sizes = Object.entries(usage).map(([model, byTier]) => {
    const { input, output, cacheRead, cacheWrite } = totalsOf({ [model]: byTier });
    return { model, size: input + output + cacheRead + cacheWrite };
  });
  return sizes.filter(({ size }) => size > 0).sort((a, b) => b.size - a.size)[0]?.model ?? null;
}

/** Estimated dollars; `null` when any tokens ran on a model, tier or kind the price table has no rate for. */
export function costOf(usage: Usage): number | null {
  let dollars = 0;
  for (const [model, byTier] of Object.entries(usage)) {
    const resolved = resolveModel(model);
    for (const [tier, tokens] of Object.entries(byTier) as [PriceTier, Tokens][]) {
      if (KINDS.every((kind) => tokens[kind] === 0)) continue;
      if (!resolved) return null;
      const rates = ratesFor(resolved.price, tier);
      if (!rates) return null;
      for (const kind of KINDS) {
        if (tokens[kind] === 0) continue;
        const rate = rates[kind];
        if (rate === null) return null;
        dollars += (tokens[kind] * rate) / 1_000_000;
      }
    }
  }
  return dollars;
}

/** Estimated dollars of the tokens that have a rate, the rest left out; `null` when there are tokens
 *  and none has one. */
export function knownCostOf(usage: Usage): number | null {
  let known: number | null = null;
  let unknown = false;
  for (const [model, byTier] of Object.entries(usage)) {
    for (const [tier, tokens] of Object.entries(byTier)) {
      const cost = costOf({ [model]: { [tier]: tokens } });
      if (cost === null) unknown = true;
      else known = (known ?? 0) + cost;
    }
  }
  return known ?? (unknown ? null : 0);
}
