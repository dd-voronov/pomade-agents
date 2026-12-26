// Now: an agent tab is opened with a first message that has the agent lead a run. The backend opens it itself: whether a run is on already is
// known here, and two windows that ask at the same time get one tab.
//
// The tab is no run yet: until its agent begins one, which takes it a minute, the start counts as on. It counts no longer when a run began, when the
// tab closed, when Pomade went away, or after `BEGINS_WITHIN_MS`.

import { WORKSPACE_PROJECT_ID, type AgentTabsLaunchParams } from "pomade-kit/protocol";

import { RUN_LIMIT_MAX, type Asked } from "../../../shared/analysis-runs.ts";
import type { AgentModel } from "../../../shared/analysis-models.ts";
import type { RunNowAnswer, RunNowParams, StartKind } from "../../../shared/analysis-starting.ts";
import type { RosterAgentFacts } from "../../roster/roster.ts";
import { RunError } from "../runs/runs.ts";
import type { AnalysisService } from "../runs/service.ts";
import type { Schedules } from "./schedules.ts";
import { FIRST_AGENT, FIRST_MODE, STARTS, messageFor } from "./starts.ts";

const BEGINS_WITHIN_MS = 10 * 60_000;

export interface RunNowOptions {
  service: Pick<AnalysisService, "outlook" | "ask" | "again">;
  schedules: Pick<Schedules, "job" | "skillFor">;
  /** The agents of the roster. */
  agents: { list(): readonly { id: string }[]; agent(id: string): RosterAgentFacts | undefined };
  /** The names of the Runner jobs that run an agent now. */
  jobsRunning: () => readonly string[];
  launch: (params: AgentTabsLaunchParams) => Promise<{ tabId: string }>;
  /** On which model the lead runs. */
  leadModel: () => AgentModel;
  now: () => Date;
}

export interface RunNow {
  run(params: RunNowParams): Promise<RunNowAnswer>;
  tabClosed(tabId: string): void;
  /** Pomade went away, and its tabs with it. */
  drop(): void;
}

interface Opened {
  /** `null`: it is being opened. */
  tabId: string | null;
  /** The last run there was before it. */
  after: number;
  at: number;
}

export function createRunNow({ service, schedules, agents, jobsRunning, launch, leadModel, now }: RunNowOptions): RunNow {
  const opened = new Map<StartKind, Opened>();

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

  const open = async (what: StartKind, { sources, limit, again = false, aim, agent, background }: RunNowParams, slot: Opened): Promise<RunNowAnswer> => {
    const start = STARTS[what];
    const { streams, left, waiting, running, last } = await service.outlook(start.streams);
    slot.after = last;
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
    const params = {
      ...lead,
      projectId: WORKSPACE_PROJECT_ID,
      prompt: messageFor(start, schedules.skillFor(what), { ...(sources === undefined ? {} : { sources: taken }), ...(aim === undefined ? {} : { aim }), ...(limit === undefined ? {} : { limit }) }),
      // The names are Claude's own: another agent runs on what it has.
      ...(agents.agent(lead.agentId)?.profile.provider === "claude" ? { model: leadModel() } : {}),
      ...(background === true ? { background } : {}),
    };
    slot.at = now().getTime();
    const { tabId } = await launch(params as AgentTabsLaunchParams);
    slot.tabId = tabId;
    return { tabId, launch: params, sources: asked, left };
  };

  return {
    async run({ what = "sessions", ...params }) {
      if (params.aim !== undefined && what !== "work") throw new RunError("invalid", "Only how we work has something to optimize for");
      if (params.again === true && params.sources === undefined) throw new RunError("invalid", "Which ones are to be read once more must be named");
      if ((params.sources?.length ?? 0) > RUN_LIMIT_MAX) throw new RunError("invalid", `At most ${RUN_LIMIT_MAX} sources can be named, for the first message of the agent names each`);
      const before = opened.get(what);
      if (before !== undefined) {
        const begun = before.tabId !== null && (await service.outlook(STARTS[what].streams)).last > before.after;
        const late = before.tabId !== null && now().getTime() - before.at > BEGINS_WITHIN_MS;
        // Another call may have been let through meanwhile.
        if ((!begun && !late) || opened.get(what) !== before) throw new RunError("not-now", "An agent was started for this already, and begins its run in a moment");
      }
      const slot: Opened = { tabId: null, after: 0, at: now().getTime() };
      opened.set(what, slot);
      try {
        return await open(what, params, slot);
      } catch (err) {
        if (opened.get(what) === slot) opened.delete(what);
        throw err;
      }
    },
    tabClosed(tabId) {
      for (const [what, one] of opened) if (one.tabId === tabId) opened.delete(what);
    },
    drop: () => opened.clear(),
  };
}
