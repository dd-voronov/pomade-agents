// The runs of the analysis put together for the backend: the streams with their steps, the reads for the UI, the user's marks and the graph's
// contradictions, over the sessions and copies the app has. A stream or a step more is one more definition here (`streams`).

import { randomUUID } from "node:crypto";
import { basename, relative } from "node:path";

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { ALL_THAT_WAIT } from "../../../shared/analysis-runs.ts";
import type { AnalysisChanged, AnalysisGlance, AnalysisList, AnalysisListParams, AskParams, Asked, Contradictions, JobAnswer, MarkParams, Marked, RunEnded, RunStarted, SettleParams, Settled, SourceRef, StartRunParams } from "../../../shared/analysis-runs.ts";
import { AIM_OPTION } from "../../../shared/analysis-starting.ts";
import type { AddDocumentParams, AddDocumentResult, DocumentTold, DocumentsTold, LanguageFinds, LanguageFindsParams, SetDocumentParams } from "../../../shared/language.ts";
import type { AcceptParams, ForAgent, Notes, NotesParams, RefuseParams, Suggestion, Suggestions, SuggestionsParams } from "../../../shared/suggestions.ts";
import { titleFrom } from "../../../shared/session-title.ts";
import { readsOf } from "../../../shared/session-reads.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { CopyStore } from "../../copies/copy-store.ts";
import { spentBetween, type Spending } from "../../stores/timeline.ts";
import type { AnalysisSettings } from "../../settings/analysis-keys.ts";
import type { PlacedSkills } from "../../skills/placed-skills.ts";
import type { Schedules } from "../starting/schedules.ts";
import type { Analysis } from "../analysis.ts";
import type { Counting } from "../counting.ts";
import type { AnalysisDatabase } from "../database.ts";
import { documentsFolder } from "../documents/folder.ts";
import { documentsSource } from "../documents/source.ts";
import type { KnowledgeGraph, SignalTold } from "../graph/graph.ts";
import { howWeWork } from "../work/how-we-work.ts";
import { notesTold } from "../work/notes.ts";
import { suggestionStore } from "../work/suggestions.ts";
import { readAgain } from "./again.ts";
import { graphNow } from "./graph-now.ts";
import { knowledgeStream } from "./knowledge.ts";
import { languageFinds } from "./language-finds.ts";
import { languageStream } from "./language.ts";
import { createMarks } from "./marks.ts";
import { createAnalysisReads, type AnalysisReads } from "./reads.ts";
import { rows } from "./rows.ts";
import { RunError, createAnalysisRuns, type AnalysisRuns } from "./runs.ts";
import { sessionsSource } from "./sessions-source.ts";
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
  /** What a run takes unless it is started with something else. */
  settings: Pick<AnalysisSettings, "read">;
  /** The Runner jobs that start runs. */
  schedules: Pick<Schedules, "next" | "definition" | "onChange">;
  /** Why the language stream does not read the sessions of a project (`null`: of none); `null`: it does. */
  languageOff: (project: string | null) => string | null;
  workspace: string;
  /** The app's data folder, which holds the documents' folder. */
  dataDir: string;
  /** The skills agents do the steps by. */
  skills: PlacedSkills;
  now: () => Date;
  log: (line: string) => void;
}

export interface AnalysisService extends Pick<AnalysisRuns, "next" | "work" | "handIn" | "fail" | "ask" | "outlook">, Omit<AnalysisReads, "runsOf" | "glance" | "ended"> {
  start(params: StartRunParams): Promise<RunStarted>;
  end(run: number): RunEnded;
  list(params: AnalysisListParams): Promise<AnalysisList>;
  /** What there is to say of one source in a line. */
  glance(source: SourceRef): Promise<AnalysisGlance>;
  retry(params: AskParams): Promise<Asked>;
  /** Read once more from its beginning what was read. */
  again(params: AskParams): Promise<Asked>;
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
  notes(params: NotesParams): Notes;
  languageFinds(params: LanguageFindsParams): Promise<LanguageFinds>;
  documents(): Promise<DocumentsTold>;
  addDocument(params: AddDocumentParams): Promise<AddDocumentResult>;
  setDocument(params: SetDocumentParams): Promise<DocumentTold>;
  /** A setting or a session's record changed, which say what is read. */
  recordsChanged(): void;
  onChange(listener: (changed: AnalysisChanged) => void): () => void;
  /** Go on with what the last backend left. */
  resume(): Promise<void>;
  /** The agent of a session ended; `blameless` as in `AnalysisRuns.sessionEnded`. */
  sessionEnded(id: string, blameless?: boolean): void;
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
export const titleOf = ({ record, summary }: Session): string | null => record?.name ?? titleFrom(summary.firstMessage?.text)?.slice(0, TITLE_MAX) ?? null;
/** The project it belongs to; `null`: none. */
export const projectOf = ({ record, attribution }: Session): string | null => record?.project ?? attribution.projects[0] ?? null;

export function createAnalysisService(options: AnalysisServiceOptions): AnalysisService {
  const { analysis, database, counting, graph, graphFolder, sessions, copies, copyNow, spendingOf, projectName, sessionOfTab, settings, schedules, languageOff, workspace, dataDir, skills, now, log } = options;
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
    languageOff: (session) => languageOff(projectOf(session)),
    leaders: () => new Set(database.use((db) => rows(db, "SELECT DISTINCT session FROM runs WHERE session IS NOT NULL")).map((r) => String(r.session))),
  });
  const about = ({ kind, id }: SourceRef): { title: string | null; project: string | null } => {
    const session = kind === "session" ? sessions.known(id) : undefined;
    if (session === undefined) return { title: kind === "session" ? null : id, project: kind === "project" ? id : null };
    return { title: titleOf(session), project: projectOf(session) };
  };
  const folder = documentsFolder(dataDir);
  const documents = documentsSource({ folder, database, now });
  const prepared = folder.prepare().catch((err: unknown) => log(`analysis: there is no folder for documents: ${err instanceof Error ? err.message : String(err)}`));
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
      return { name: session === undefined ? null : titleOf(session), agent: session?.summary.agent ?? null, began: session?.summary.startedAt ?? null };
    },
    now,
  });
  const knowledge = knowledgeStream({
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
  });
  const streams = [
    knowledge,
    work.stream,
    languageStream({
      sources: [source, documents.source],
      said: (piece) => (piece.source.kind === "document" ? documents.said(piece) : analysis.said(piece.source.id, piece.through)),
      async about({ source: from }) {
        if (from.kind === "document") {
          const beside = (await documents.abouts()).get(from.id);
          return { document: from.id, for: beside?.for ?? null, situation: beside?.situation ?? null };
        }
        const { title, project } = about(from);
        return { session: { id: from.id, name: title, project: project === null ? null : (projectName(project) ?? project) } };
      },
    }),
  ];
  const runs = createAnalysisRuns({
    database,
    streams,
    spentOnWork: async (session, sizes) => {
      await copyNow(session);
      return analysis.spentOnWork(session, sizes);
    },
    skillPath: skills.pathOf,
    projectOf: (source) => about(source).project,
    settings: () => settings.read(),
    now,
    log,
  });
  const unsubscribe = counting.onChange(() => runs.changed());
  const reads = createAnalysisReads({
    database,
    runs,
    about,
    spentBetween: (id, from, to) => {
      const session = sessions.known(id);
      const spending = session === undefined ? null : spendingOf(session.summary.transcript);
      return spending === null ? null : spentBetween(spending, Date.parse(from), Date.parse(to));
    },
    known: async (folder) => (folder === graphFolder() ? graphNow(graph) : null),
    since,
    now,
  });
  const suggested = suggestionStore({
    database,
    projectName: nameOf,
    projectOf: (id) => {
      const session = sessions.known(id);
      return session === undefined ? null : (projectOf(session) ?? WORKSPACE_PROJECT_ID);
    },
    sessionName: (id) => {
      const session = sessions.known(id);
      return session === undefined ? null : titleOf(session);
    },
    changed: () => runs.changed(),
    now,
  });
  const unlisten = schedules.onChange(() => runs.changed());
  const mark = createMarks({ database, graph, graphFolder, now });

  return {
    next: runs.next,
    work: runs.work,
    handIn: runs.handIn,
    fail: runs.fail,
    end(run) {
      runs.end(run);
      return reads.ended(run);
    },
    ask: runs.ask,
    outlook: runs.outlook,
    results: reads.results,
    async glance(source) {
      return { ...(await reads.glance(source)), next: (await schedules.next()).sessions };
    },

    async list(params) {
      return { ...(await reads.list(params)), next: await schedules.next(), skillNotes: [...skills.notes] };
    },
    async start({ tabId, session, ...params }) {
      const leader = session ?? (tabId === undefined ? null : sessionOfTab(tabId));
      const { sessionsPerRun, aim } = settings.read();
      // How many sessions a run takes says nothing of projects.
      const its: StartRunParams = params.streams?.includes("work") === true ? { ...params, options: { [AIM_OPTION]: aim, ...params.options } } : { ...params, limit: params.limit ?? (sessionsPerRun === ALL_THAT_WAIT ? sessionsPerRun : Math.max(sessionsPerRun, params.sources?.length ?? 0)) };
      return { ...(await runs.start({ ...its, ...(leader === null ? {} : { session: leader }) })), skillNotes: [...skills.notes] };
    },
    retry(params) {
      const { sources } = runs.retry(params);
      for (const one of sources) if (params.streams === undefined && one.source.kind === "session" && counting.retry(one.source.id)) one.why = null;
      return Promise.resolve({ sources });
    },
    async again(params) {
      const asked = await readAgain({ database, streams, now }, params);
      runs.changed();
      return asked;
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
    async suggestions(params) {
      const { waiting, unread } = await work.waiting();
      return { ...suggested.list(params), waiting, unread: { ...unread, why: (await knowledge.blocked?.()) ?? null }, ...reads.runsOf("work") };
    },
    suggestion: suggested.get,
    accept: suggested.accept,
    refuse: suggested.refuse,
    apply: suggested.apply,
    takeBack: suggested.takeBack,
    forAgent: suggested.forAgent,
    notes: (params) => notesTold(database, params, now()),
    job: (write) => schedules.definition(write),
    languageFinds: languageFinds({ database, about, documents: () => documents.abouts() }),
    documents: async () => ({ folder: folder.path, shown: relative(workspace, folder.path), documents: await documents.list() }),
    async addDocument({ name, text, base64, path, ...more }) {
      const content = path === undefined ? { bytes: text === undefined ? Buffer.from(base64 ?? "", "base64") : Buffer.from(text, "utf8") } : { path };
      const added = await documents.add({ name: name ?? basename(path ?? ""), content, ...more });
      if (added.ok) runs.changed();
      return added;
    },
    async setDocument(params) {
      const document = await documents.set(params);
      if (document === null) throw new RunError("unknown", `There is no document ${JSON.stringify(params.name)} in the documents’ folder`);
      runs.changed();
      return document;
    },
    recordsChanged: () => runs.changed(),

    onChange(listener) {
      return runs.onChange(() => {
        revision += 1;
        listener({ epoch, revision });
      });
    },
    async resume() {
      await prepared;
      await runs.resume();
    },
    sessionEnded(id, blameless) {
      try {
        runs.sessionEnded(id, blameless);
      } catch (err) {
        log(`analysis: the run of session ${id} was not ended: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    stop() {
      unlisten();
      unsubscribe();
      runs.stop();
    },
  };
}
