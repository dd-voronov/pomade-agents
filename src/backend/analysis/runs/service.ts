// The runs of the analysis put together for the backend: the streams with their steps, the reads for the UI, the user's marks and the graph's
// contradictions, over the sessions and copies the app has. A stream or a step more is one more definition here (`streams`).

import { randomUUID } from "node:crypto";

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { AnalysisChanged, AnalysisList, AnalysisListParams, AskParams, Asked, Contradictions, JobAnswer, MarkParams, Marked, RunStarted, SettleParams, Settled, StartRunParams } from "../../../shared/analysis-runs.ts";
import type { AcceptParams, ForAgent, RefuseParams, Suggestion, Suggestions, SuggestionsParams } from "../../../shared/suggestions.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { CopyStore } from "../../copies/copy-store.ts";
import { spentBetween, type Spending } from "../../stores/timeline.ts";
import type { PlacedSkills } from "../../skills/placed-skills.ts";
import type { Analysis } from "../analysis.ts";
import type { AnalysisDatabase } from "../database.ts";
import type { KnowledgeGraph, SignalTold } from "../graph/graph.ts";
import { howWeWork } from "../work/how-we-work.ts";
import { suggestionStore } from "../work/suggestions.ts";
import { startFactsStream } from "./facts-stream.ts";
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

export interface AnalysisService extends Pick<AnalysisRuns, "next" | "work" | "handIn" | "fail" | "end" | "ask">, Pick<AnalysisReads, "results"> {
  start(params: StartRunParams): Promise<RunStarted>;
  list(params: AnalysisListParams): Promise<AnalysisList>;
  retry(params: AskParams): Promise<Asked>;
  mark(params: MarkParams): Promise<Marked>;
  contradictions(): Promise<Contradictions>;
  settle(params: SettleParams): Promise<Settled>;
  job(write: boolean): Promise<JobAnswer>;
  suggestions(params: SuggestionsParams): Promise<Suggestions>;
  suggestion(id: number): Suggestion;
  accept(params: AcceptParams): Suggestion;
  refuse(params: RefuseParams): Suggestion;
  apply(id: number): Suggestion;
  takeBack(id: number): Suggestion;
  forAgent(project: string | null): ForAgent;
  onChange(listener: (changed: AnalysisChanged) => void): () => void;
  /** Go on with what the last backend left, and count the facts it missed. */
  resume(): Promise<void>;
  /** A session became Done, and its copy is written. */
  sessionDone(id: string): void;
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

export function createAnalysisService(options: AnalysisServiceOptions): AnalysisService {
  const { analysis, database, graph, graphFolder, sessions, copies, copyNow, spendingOf, projectName, sessionOfTab, workspace, skills, now, log } = options;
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
  const projectOf = ({ record, attribution }: Session): string | null => record?.project ?? attribution.projects[0] ?? null;

  const source = sessionsSource({
    sessions: () => sessions.list(),
    session: (id) => sessions.known(id),
    copies,
    copyNow,
    analysis,
    since,
    leaders: () => new Set(database.use((db) => rows(db, "SELECT DISTINCT session FROM runs WHERE session IS NOT NULL")).map((r) => String(r.session))),
  });
  const title = (session: Session): string | null => session.record?.name ?? session.summary.firstMessage?.text.slice(0, TITLE_MAX) ?? null;
  const nameOf = (project: string): string => (project === WORKSPACE_PROJECT_ID ? "Workspace" : (projectName(project) ?? project));
  const work = howWeWork({
    database,
    analysis,
    graph,
    graphFolder,
    sessions: source,
    projectOf: (id) => {
      const session = sessions.known(id);
      return (session === undefined ? null : projectOf(session)) ?? WORKSPACE_PROJECT_ID;
    },
    projectName: nameOf,
    about: (id) => {
      const session = sessions.known(id);
      return { name: session === undefined ? null : title(session), agent: session?.summary.agent ?? null, began: session?.summary.startedAt ?? null };
    },
    now,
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
    work.stream,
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
  const facts = startFactsStream({ database, analysis, sessions: () => sessions.list(), since, changed: () => runs.changed(), now, log });
  const reads = createAnalysisReads({
    database,
    runs,
    about: ({ kind, id }) => {
      const session = kind === "session" ? sessions.known(id) : undefined;
      if (session === undefined) return { title: kind === "session" ? null : id, project: kind === "project" ? id : null };
      return { title: title(session), project: projectOf(session) };
    },
    spentBetween: (id, from, to) => {
      const session = sessions.known(id);
      const spending = session === undefined ? null : spendingOf(session.summary.transcript);
      return spending === null ? null : spentBetween(spending, Date.parse(from), Date.parse(to));
    },
    since,
    now,
  });
  const suggested = suggestionStore({
    database,
    projectName: nameOf,
    sessionName: (id) => {
      const session = sessions.known(id);
      return session === undefined ? null : title(session);
    },
    changed: () => runs.changed(),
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
    async retry(params) {
      const { sources } = runs.retry(params);
      for (const one of sources) if (params.streams === undefined && one.source.kind === "session" && (await facts.retry(one.source.id))) one.why = null;
      return { sources };
    },
    async mark(params) {
      const marked = await mark(params);
      runs.changed();
      return marked;
    },
    async contradictions() {
      return { pairs: (await graph.contradictions()).map(([a, b]) => [told(a), told(b)]) };
    },
    async settle({ holds, gives }) {
      const done = await graph.settle(holds, gives);
      if (!done.ok) throw new RunError("invalid", done.problems.join("; "));
      runs.changed();
      return done.value;
    },
    async suggestions(params) {
      return { ...suggested.list(params), waiting: await work.waiting(), ...reads.runsOf("work") };
    },
    suggestion: suggested.get,
    accept: suggested.accept,
    refuse: suggested.refuse,
    apply: suggested.apply,
    takeBack: suggested.takeBack,
    forAgent: suggested.forAgent,
    job: (write) => jobFor(workspace, skills.pathOf(LEAD_SKILL), write),

    onChange(listener) {
      return runs.onChange(() => {
        revision += 1;
        listener({ epoch, revision });
      });
    },
    async resume() {
      await runs.resume();
      await facts.catchUp();
    },
    sessionDone(id) {
      void facts.count(id);
    },
    sessionEnded(id) {
      try {
        runs.sessionEnded(id);
      } catch (err) {
        log(`analysis: the run of session ${id} was not ended: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    stop() {
      facts.stop();
      runs.stop();
    },
  };
}
