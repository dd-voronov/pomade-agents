// The runs of the analysis put together for the backend: the streams with their steps, the reads for the UI, the user's marks and the graph's
// contradictions, over the sessions and copies the app has. A stream or a step more is one more definition here (`streams`).

import { randomUUID } from "node:crypto";

import type { AnalysisChanged, AnalysisList, AnalysisListParams, AskParams, Asked, Contradictions, JobAnswer, MarkParams, Marked, RunStarted, SettleParams, Settled, StartRunParams } from "../../../shared/analysis-runs.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { CopyStore } from "../../copies/copy-store.ts";
import { spentBetween, type Spending } from "../../stores/timeline.ts";
import type { PlacedSkills } from "../../skills/placed-skills.ts";
import type { Analysis } from "../analysis.ts";
import type { Counting } from "../counting.ts";
import type { AnalysisDatabase } from "../database.ts";
import type { KnowledgeGraph, SignalTold } from "../graph/graph.ts";
import { LEAD_SKILL, jobFor } from "./job.ts";
import { knowledgeStream } from "./knowledge.ts";
import { createMarks } from "./marks.ts";
import { createAnalysisReads, type AnalysisReads } from "./reads.ts";
import { rows } from "./rows.ts";
import { RunError, createAnalysisRuns, type AnalysisRuns } from "./runs.ts";
import { readsOf, sessionsSource } from "./sessions-source.ts";
import { analysesSince } from "./since.ts";

export interface AnalysisServiceOptions {
  analysis: Analysis;
  database: AnalysisDatabase;
  /** Counts the facts of the sessions, the one stream without an agent. */
  counting: Pick<Counting, "retry" | "onChange">;
  graph: KnowledgeGraph;
  /** The graph's folder now; `null`: there is none. */
  graphFolder: () => string | null;
  sessions: { list(): Session[]; known(id: string): Session | undefined };
  copies: Pick<CopyStore, "glance">;
  copyNow: (id: string) => Promise<unknown>;
  spendingOf: (transcript: string) => Spending | null;
  /** The name of a project; `null`: Pomade does not say. */
  projectName: (id: string) => string | null;
  /** The session of an agent tab. */
  sessionOfTab: (tabId: string) => string | null;
  workspace: string;
  /** The skills agents do the steps by. */
  skills: PlacedSkills;
  now: () => Date;
  log: (line: string) => void;
}

export interface AnalysisService extends Pick<AnalysisRuns, "next" | "work" | "handIn" | "fail" | "end" | "ask">, AnalysisReads {
  start(params: StartRunParams): Promise<RunStarted>;
  list(params: AnalysisListParams): Promise<AnalysisList>;
  retry(params: AskParams): Promise<Asked>;
  mark(params: MarkParams): Promise<Marked>;
  contradictions(): Promise<Contradictions>;
  settle(params: SettleParams): Promise<Settled>;
  job(write: boolean): Promise<JobAnswer>;
  onChange(listener: (changed: AnalysisChanged) => void): () => void;
  /** Go on with what the last backend left. */
  resume(): Promise<void>;
  /** The agent of a session ended. */
  sessionEnded(id: string): void;
  stop(): void;
}

const told = ({ id, signal_type, value, said, quote, recurrence, entities, sessions }: SignalTold): Contradictions["pairs"][number][number] => ({
  id,
  type: signal_type,
  text: value,
  said: said ?? null,
  quote: quote ?? null,
  recurrence,
  entities: entities.map(({ id: entity, name, entity_type }) => ({ id: entity, name, type: entity_type })),
  sessions: sessions.map(({ id: session, name, date }) => ({ id: session, name, date: date ?? null })),
});

const TITLE_MAX = 200;
/** What to call a session: its name, else its first message. */
export const titleOf = ({ record, summary }: Session): string | null => record?.name ?? summary.firstMessage?.text.slice(0, TITLE_MAX) ?? null;
/** The project it belongs to; `null`: none. */
export const projectOf = ({ record, attribution }: Session): string | null => record?.project ?? attribution.projects[0] ?? null;

export function createAnalysisService(options: AnalysisServiceOptions): AnalysisService {
  const { analysis, database, counting, graph, graphFolder, sessions, copies, copyNow, spendingOf, projectName, sessionOfTab, workspace, skills, now, log } = options;
  const epoch = randomUUID();
  let revision = 0;
  let known: string | null = null;
  /** Kept once it is known; a database that cannot be used now is asked again. */
  const since = (): string => (known ??= analysesSince(database, now));
  try {
    since();
  } catch (err) {
    log(`analysis: since when to analyse by itself is not kept yet: ${err instanceof Error ? err.message : String(err)}`);
  }

  const source = sessionsSource({
    sessions: () => sessions.list(),
    session: (id) => sessions.known(id),
    copies,
    copyNow,
    analysis,
    since,
    leaders: () => new Set(database.use((db) => rows(db, "SELECT DISTINCT session FROM runs WHERE session IS NOT NULL")).map((r) => String(r.session))),
  });
  const streams = [
    knowledgeStream({
      graph,
      graphFolder,
      sources: [source],
      sessionFor: (id) => {
        const session = sessions.known(id);
        if (session === undefined) throw new RunError("not-now", `The app knows no session ${id} any more`);
        const { summary } = session;
        const project = projectOf(session);
        return { agent: summary.agent, date: (summary.startedAt ?? summary.lastActiveAt ?? now().toISOString()).slice(0, 10), project: project === null ? null : (projectName(project) ?? project), look: readsOf(session).user ? "all" : "findings" };
      },
    }),
  ];
  const runs = createAnalysisRuns({
    database,
    streams,
    spentOnWork: async (session, works) => {
      await copyNow(session);
      return analysis.spentOnWork(session, works);
    },
    skillPath: skills.pathOf,
    now,
    log,
  });
  const unsubscribe = counting.onChange(() => runs.changed());
  const reads = createAnalysisReads({
    database,
    runs,
    about: ({ kind, id }) => {
      const session = kind === "session" ? sessions.known(id) : undefined;
      if (session === undefined) return { title: kind === "session" ? null : id, project: kind === "project" ? id : null };
      return { title: titleOf(session), project: projectOf(session) };
    },
    spentBetween: (id, from, to) => {
      const session = sessions.known(id);
      const spending = session === undefined ? null : spendingOf(session.summary.transcript);
      return spending === null ? null : spentBetween(spending, Date.parse(from), Date.parse(to));
    },
    since,
    now,
  });
  const mark = createMarks({ database, graph, graphFolder, now });

  return {
    next: runs.next,
    work: runs.work,
    handIn: runs.handIn,
    fail: runs.fail,
    end: runs.end,
    ask: runs.ask,
    results: reads.results,

    async list(params) {
      return { ...(await reads.list(params)), skillNotes: [...skills.notes] };
    },
    async start({ tabId, session, ...params }) {
      const leader = session ?? (tabId === undefined ? null : sessionOfTab(tabId));
      return { ...(await runs.start({ ...params, ...(leader === null ? {} : { session: leader }) })), skillNotes: [...skills.notes] };
    },
    retry(params) {
      const { sources } = runs.retry(params);
      for (const one of sources) if (params.streams === undefined && one.source.kind === "session" && counting.retry(one.source.id)) one.why = null;
      return Promise.resolve({ sources });
    },
    async mark(params) {
      const marked = await mark(params);
      runs.changed();
      return marked;
    },
    async contradictions() {
      return { pairs: (await graph.contradictions()).map(([a, b]) => [told(a), told(b)]) };
    },
    async settle(params) {
      const done = "both" in params ? await graph.bothHold(params.both, params.undo !== true) : await graph.settle(params.holds, params.gives);
      if (!done.ok) throw new RunError("invalid", done.problems.join("; "));
      runs.changed();
      return done.value;
    },
    job: (write) => jobFor(workspace, skills.pathOf(LEAD_SKILL), write),

    onChange(listener) {
      return runs.onChange(() => {
        revision += 1;
        listener({ epoch, revision });
      });
    },
    resume: runs.resume,
    sessionEnded(id) {
      try {
        runs.sessionEnded(id);
      } catch (err) {
        log(`analysis: the run of session ${id} was not ended: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    stop() {
      unsubscribe();
      runs.stop();
    },
  };
}
