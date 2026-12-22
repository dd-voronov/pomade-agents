// Claude Code's own total of what a session cost, and what it has above the turns read.
//
// Claude Code writes it into the transcript as it exits (`cost-state` records) and goes on from it when
// the session is resumed, so each total holds everything before it: the session's turns, its
// sub-agents', and calls that no transcript holds. What a total has above the turns up to its record is
// money without tokens. It counts at the latest time before the record, which has none of its own.
//
// A state keeps the totals and what the session's own turns came to at each; what the sub-agents had
// spent by then is worked out when the session's sums are made, since their transcripts are read later,
// grow, and may be deleted. The total holds whichever of them are there.
//
// A total says nothing, and what the one before it said stays, when:
// - it is not above the one before it: written again, or a count that started over;
// - it is below the turns up to it, or one of those ran on a model without a price;
// - it cannot be read, or Claude Code had no price for a model in it (`hasUnknownModelCost`);
// - it is another session's, or the session is a copy of one (a fork), whose total starts with its
//   parent's.

import type { SessionState } from "./session-state.ts";
import { keyAt, quarterOf, UNDATED, type Dollars } from "./timeline.ts";
import { costOf, mergeUsage, type Usage } from "./usage.ts";

export interface RecordedTotal {
  /** The session the record names; `null`: none. */
  session: string | null;
  usd: number;
  /** Estimated dollars of the session's own turns before the record; `null`: one ran on a model without a price. */
  own: number | null;
  /** The latest time before the record (ms); `null`: none. */
  at: number | null;
  /** The first later time after it (ms): the session went on by then. `null`: nothing follows. */
  next: number | null;
  /** While nothing follows it: when the transcript was last written (ms). */
  written: number | null;
}

/** Totals within this much of the turns' sum are the same sum, rounded otherwise. */
const HALF_CENT = 0.005;
/** A sub-agent stopped by the session's exit may write its last record this long after the session's. */
const EXIT_MS = 5000;

/** What a `cost-state` record says: its total; `null`: nothing that can be used. */
export function recordedUsd(record: Record<string, unknown>): number | null {
  const { totalCostUSD: usd, hasUnknownModelCost } = record;
  return typeof usd === "number" && Number.isFinite(usd) && usd > 0 && hasUnknownModelCost !== true ? usd : null;
}

/** What the sub-agents had spent before `until` (ms). Spending is known by the quarter of an hour: the one
 *  `until` falls in is before it for a sub-agent that spent nothing from then on, else after it. */
function spentBy(subAgents: readonly SessionState[], until: number): Usage {
  const usage: Usage = {};
  const last = quarterOf(until);
  for (const { timeline, lastActiveAt } of subAgents) {
    const ended = lastActiveAt === null || Date.parse(lastActiveAt) < until;
    for (const [quarter, spent] of Object.entries(timeline)) if (ended || quarter === UNDATED || Number(quarter) < last) mergeUsage(usage, spent);
  }
  return usage;
}

/** The dollars Claude Code's totals have above the turns of the session `id` and its sub-agents, by quarter. */
export function beyondTurns(state: SessionState, id: string, subAgents: readonly SessionState[]): Dollars {
  if (state.fork || state.totals === null) return {};
  /** Each total that says something: its time, and what it has above the turns up to it, no more than a later one has. */
  const said: { at: number | null; above: number }[] = [];
  let latest = 0;
  for (const { session, usd, own, at, next, written } of state.totals) {
    if ((session !== null && session !== id) || usd <= latest) continue;
    latest = usd;
    const theirs = costOf(spentBy(subAgents, next ?? (written === null ? Infinity : written + EXIT_MS)));
    if (own === null || theirs === null) continue;
    const above = usd - own - theirs;
    if (above < -HALF_CENT) continue;
    for (const earlier of said) earlier.above = Math.min(earlier.above, Math.max(0, above));
    said.push({ at, above: Math.max(0, above) });
  }
  const dollars: Dollars = {};
  let before = 0;
  for (const { at, above } of said) {
    const quarter = keyAt(at);
    if (above > before) dollars[quarter] = (dollars[quarter] ?? 0) + above - before;
    before = above;
  }
  return dollars;
}

/** Note a total at the end of what was read so far; `own`: the session's own timeline up to there. */
export function noteTotal(state: SessionState, session: unknown, usd: number, own: Usage): void {
  const id = typeof session === "string" ? session : null;
  const last = state.totals?.at(-1);
  if (last?.usd === usd && last.session === id) return;
  const at = state.lastActiveAt === null ? null : Date.parse(state.lastActiveAt);
  (state.totals ??= []).push({ session: id, usd, own: costOf(own), at, next: null, written: null });
}

/** The totals nothing follows yet. */
function* unfollowed(state: SessionState): Generator<RecordedTotal> {
  for (let i = (state.totals?.length ?? 0) - 1; i >= 0; i -= 1) {
    const total = state.totals?.[i];
    if (total === undefined || total.next !== null) return;
    yield total;
  }
}

/** The session wrote a record at `ms`: it went on after the totals before it. */
export function goesOn(state: SessionState, ms: number): void {
  for (const total of unfollowed(state)) if (total.at === null || ms > total.at) Object.assign(total, { next: ms, written: null });
}

/** The transcript was read to its end, last written at `ms`. */
export function endsAt(state: SessionState, ms: number): void {
  for (const total of unfollowed(state)) total.written = ms;
}

const isNumberOrNull = (v: unknown): boolean => v === null || (typeof v === "number" && Number.isFinite(v));

/** True for a state's `totals` as this module writes them. */
export function isTotals(v: unknown): v is RecordedTotal[] | null {
  if (v === null) return true;
  return (
    Array.isArray(v) &&
    v.every((total: unknown) => {
      if (typeof total !== "object" || total === null) return false;
      const { session, usd, own, at, next, written } = total as Record<string, unknown>;
      return (session === null || typeof session === "string") && typeof usd === "number" && [own, at, next, written].every(isNumberOrNull);
    })
  );
}

