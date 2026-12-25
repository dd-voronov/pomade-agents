// When a session and its sub-agents worked, which tools they used and when the user wrote: the facts by the quarter of an hour, as the stores
// keep what was spent (`../stores/timeline.ts`), so that the days of any time zone are sums of whole quarters.

import type { ActivityFacts } from "../../shared/analysis.ts";
import { QUARTER_MS, UNDATED, keyAt } from "../stores/timeline.ts";
import { joined, lengthOf, spanBetween, without, type Span } from "./spans.ts";
import type { ToolRun } from "./sub-agent-work.ts";
import { isTestRun } from "./tools.ts";

export interface ActivitySource {
  /** When the session's own agent worked, and when its sub-agents did. */
  own: readonly Span[];
  subAgents: readonly Span[];
  /** The tools of the session's own agent, then those of its sub-agents. */
  runs: readonly ToolRun[];
  /** What the user wrote, piece by piece. */
  wrote: readonly { at: string | null; messages: number; words: number }[];
}

export interface Activity {
  activity: ActivityFacts[];
  workedMs: number;
  subAgentsMs: number;
}

/** How long a tool took: from its call to its result. */
const spanOf = ({ at, end }: Pick<ToolRun, "at" | "end">): Span[] => spanBetween(at, end);

/** How long tests ran; those that ran at once count once. */
export const testsMs = (runs: readonly ToolRun[]): number => lengthOf(joined(runs.filter(({ command }) => command !== undefined && isTestRun(command)).flatMap(spanOf)));

/** How long an agent was held up by `runs`. */
export const heldMs = (runs: readonly ToolRun[]): number => lengthOf(joined(runs.flatMap(spanOf)));

/** Each use of a tool once: a sub-agent's transcript may begin with its parent's. */
export function eachOnce(runs: readonly ToolRun[]): ToolRun[] {
  const seen = new Set<string>();
  return runs.filter(({ id }) => {
    if (id === undefined || id === "") return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function activityOf({ own, subAgents, runs, wrote }: ActivitySource): Activity {
  const quarters = new Map<string, ActivityFacts>();
  const quarter = (key: string): ActivityFacts => {
    let facts = quarters.get(key);
    if (facts === undefined) {
      facts = { at: key === UNDATED ? null : new Date(Number(key) * QUARTER_MS).toISOString(), workedMs: 0, subAgentsMs: 0, messages: 0, words: 0, tools: [] };
      quarters.set(key, facts);
    }
    return facts;
  };
  const at = (time: string | null): ActivityFacts => quarter(keyAt(time === null ? null : Date.parse(time)));
  const spread = (spans: readonly Span[], what: "workedMs" | "subAgentsMs"): number => {
    for (const [start, to] of spans) {
      for (let from = start; from < to; ) {
        const until = Math.min(to, (Math.floor(from / QUARTER_MS) + 1) * QUARTER_MS);
        quarter(keyAt(from))[what] += until - from;
        from = until;
      }
    }
    return lengthOf(spans);
  };

  const worked = joined(own);
  const workedMs = spread(worked, "workedMs");
  const subAgentsMs = spread(without(joined(subAgents), worked), "subAgentsMs");
  for (const run of runs) {
    const { tools } = at(run.at);
    let tool = tools.find(({ name }) => name === run.name);
    if (tool === undefined) tools.push((tool = { name: run.name, calls: 0, failed: 0, ms: 0 }));
    tool.calls += 1;
    tool.failed += run.failed ? 1 : 0;
    tool.ms += lengthOf(spanOf(run));
  }
  for (const { at: time, messages, words } of wrote) {
    if (messages === 0 && words === 0) continue;
    const facts = at(time);
    facts.messages += messages;
    facts.words += words;
  }
  const key = ({ at: time }: ActivityFacts): number => (time === null ? Infinity : Date.parse(time));
  return { activity: [...quarters.values()].sort((a, b) => key(a) - key(b)), workedMs, subAgentsMs };
}
