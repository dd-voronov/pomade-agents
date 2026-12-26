// Now: the app starts an agent of its own (`analysis/leads/`), with no tab and with a first message that has it lead a run. Whether a run is on
// already is known here, and two windows that ask at the same time get one agent.
//
// The agent is no run yet: until it begins one, which takes it a minute, the start counts as on. It counts no longer once it ended.

import type { AgentProvider } from "pomade-kit/protocol";

import { RUN_LIMIT_MAX, type Asked, type SourceRef } from "../../../shared/analysis-runs.ts";
import type { AgentModel } from "../../../shared/analysis-models.ts";
import type { RunNowAnswer, RunNowParams, StartKind } from "../../../shared/analysis-starting.ts";
import type { RosterAgentFacts } from "../../roster/roster.ts";
import type { Leads } from "../leads/leads.ts";
import { RunError } from "../runs/runs.ts";
import type { AnalysisService } from "../runs/service.ts";
import type { Schedules } from "./schedules.ts";
import { FIRST_AGENT, FIRST_MODE, STARTS, messageFor } from "./starts.ts";

export interface RunNowOptions {
  service: Pick<AnalysisService, "outlook" | "ask" | "again">;
  schedules: Pick<Schedules, "job" | "skillFor">;
  /** The agents of the roster. */
  agents: { list(): readonly { id: string }[]; agent(id: string): RosterAgentFacts | undefined };
  /** The names of the Runner jobs that run an agent now. */
  jobsRunning: () => readonly string[];
  launch: (params: RunNowAnswer["launch"], start: { what: StartKind; provider: AgentProvider; sources: SourceRef[]; after: number }) => Promise<string>;
  /** An agent that was started for this and has begun no run yet. */
  beginning: Leads["beginning"];
  /** On which model the lead runs. */
  leadModel: () => AgentModel;
}

export interface RunNow {
  run(params: RunNowParams): Promise<RunNowAnswer>;
}

export function createRunNow({ service, schedules, agents, jobsRunning, launch, beginning, leadModel }: RunNowOptions): RunNow {
  const starting = new Set<StartKind>();

  const agentFor = async (what: StartKind, named: string | undefined): Promise<{ agentId: string; mode: string }> => {
    const job = await schedules.job(what);
    const usable = (id: string): boolean => agents.agent(id)?.orphan === false;
    if (named !== undefined) {
      if (!usable(named)) throw new RunError("invalid", `There is no agent ${named} in the roster that can be started`);
      return { agentId: named, mode: job?.agent === named ? job.mode : FIRST_MODE };
    }
    if (job !== null && usable(job.agent)) return { agentId: job.agent, mode: job.mode };
    const agentId = usable(FIRST_AGENT) ? FIRST_AGENT : agents.list().find(({ id }) => agents.agent(id)?.profile.provider === "claude")?.id;
    if (agentId === undefined) throw new RunError("not-now", "There is no Claude agent in the roster that could lead the run");
    return { agentId, mode: FIRST_MODE };
  };

  const open = async (what: StartKind, { sources, limit, again = false, aim, agent }: RunNowParams): Promise<RunNowAnswer> => {
    const start = STARTS[what];
    const { streams, left, waiting, running, last } = await service.outlook(start.streams);
    const [on] = running;
    if (on !== undefined) throw new RunError("not-now", `A run is on already: run ${on.run}`);
    if (jobsRunning().includes((await schedules.job(what))?.name ?? start.name)) throw new RunError("not-now", "Runner is running this analysis already");
    const lead = await agentFor(what, agent);

    let asked: Asked["sources"] = [];
    if (sources === undefined) {
      if (waiting === 0) throw new RunError("not-now", "Nothing waits to be analyzed");
    } else {
      const params = { sources, streams };
      asked = (await (again ? service.again(params) : service.ask(params))).sources;
      if (asked.every(({ why }) => why !== null)) throw new RunError("not-now", asked.map(({ source, why }) => `${source.kind} ${source.id}: ${why ?? ""}`).join("\n"));
    }
    const taken = asked.filter(({ why }) => why === null).map(({ source }) => source);
    const provider = agents.agent(lead.agentId)?.profile.provider ?? "claude";
    const params = {
      ...lead,
      prompt: messageFor(start, schedules.skillFor(what), { ...(sources === undefined ? {} : { sources: taken }), ...(aim === undefined ? {} : { aim }), ...(limit === undefined ? {} : { limit }) }),
      // The names are Claude's own: another agent runs on what it has.
      ...(provider === "claude" ? { model: leadModel() } : {}),
    };
    return { lead: await launch(params, { what, provider, sources: taken, after: last }), launch: params, sources: asked, left };
  };

  return {
    async run({ what = "sessions", ...params }) {
      if (params.aim !== undefined && what !== "work") throw new RunError("invalid", "Only how we work has something to optimize for");
      if (params.again === true && params.sources === undefined) throw new RunError("invalid", "Which ones are to be read once more must be named");
      if ((params.sources?.length ?? 0) > RUN_LIMIT_MAX) throw new RunError("invalid", `At most ${RUN_LIMIT_MAX} sources can be named, for the first message of the agent names each`);
      const before = beginning(what);
      if (before?.waits === true) throw new RunError("not-now", "An agent was started for this already, and waits for you");
      if (before !== null || starting.has(what)) throw new RunError("not-now", "An agent was started for this already, and begins its run in a moment");
      starting.add(what);
      try {
        return await open(what, params);
      } finally {
        starting.delete(what);
      }
    },
  };
}
