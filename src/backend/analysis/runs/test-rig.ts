// The runs of the analysis over real copies, a real database and a real graph in a folder of their own, with made-up sessions. For the tests of
// this folder, and for `killed-hand-in.ts`, which opens the same folder in another process.

import { mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { JsonValue } from "pomade-kit/protocol";

import type { SourceRef } from "../../../shared/analysis-runs.ts";
import type { SessionKind } from "../../../shared/session-kinds.ts";
import type { Session, SessionRecord } from "../../../shared/sessions.ts";
import { testSession, testSummary } from "../../../shared/test-sessions.ts";
import { openCopyStore, type CopyStore } from "../../copies/copy-store.ts";
import { originalsOf } from "../../copies/originals.ts";
import { createAnalysis } from "../analysis.ts";
import { startCounting } from "../counting.ts";
import { analysisDatabase, type AnalysisDatabase } from "../database.ts";
import { openKnowledgeGraph, type KnowledgeGraph } from "../graph/graph.ts";
import type { StartedBy } from "../authorship.ts";
import { NOBODY, claude, jsonl, type Rec } from "../test-transcripts.ts";
import { createAnalysisSettings, type AnalysisSettings } from "../../settings/analysis-keys.ts";
import { createSchedules, type Schedules } from "../starting/schedules.ts";
import { createAnalysisService, type AnalysisService } from "./service.ts";

export const ID = "0c080000-0000-4000-8000-000000000001";
export const OTHER = "0c080000-0000-4000-8000-000000000002";
export const THIRD = "0c080000-0000-4000-8000-000000000003";
export const LEADER = "0c080000-0000-4000-8000-0000000000aa";

const { typed, says } = claude;
export const ALOUD = "Every question of the quiz should be read aloud before the answers show.";
export const TALK: Rec[] = [
  typed(`${ALOUD} Nora learns by ear, and she told me so again this morning.`),
  says("The app reads each question aloud now."),
  typed("Good. The release still goes out on Fridays, after the full test run, and never before it."),
  says("Noted."),
];

export const FIND = { id: "s1", type: "preference", text: "Questions of a quiz are read aloud before the answers show.", confidence: "high", about: ["quizlab"], quote: "Every question of the quiz should be read aloud" };
export const FIND_2 = { id: "s2", type: "decision", text: "QuizLab is released on Fridays, after the full test run.", confidence: "high", about: ["quizlab"], quote: "The release still goes out on Fridays … never before it" };
export const QUIZLAB = { id: "quizlab", name: "QuizLab", type: "app" };
export const EXTRACTED = { finds: [FIND, FIND_2], entities: [QUIZLAB] };
export const REVIEWED = { decisions: [{ find: "s1", decision: "keep", changed: { text: "The questions of a quiz are read aloud before its answers show." } }, { find: "s2", decision: "drop", reason: "It is in the docs already" }] };
export const MERGED = { verdicts: [] };

export interface Rig {
  root: string;
  data: string;
  service: AnalysisService;
  database: AnalysisDatabase;
  graph: KnowledgeGraph;
  copies: CopyStore;
  logged: string[];
  sessions: Map<string, Session>;
  /** The time now, which stands still. */
  clock: { now: Date };
  /** Put a session's transcript into its copy, and the session as it is. */
  put(id: string, records: readonly Rec[], session?: Partial<Session> & { status?: SessionRecord["status"]; doneAt?: string; subAgents?: Record<string, readonly Rec[]> }): Promise<void>;
  /** `settings.yaml`, as the runs take it. */
  settings: AnalysisSettings;
  schedules: Schedules;
  /** Count the facts of all there is a copy of, and from then on of each copy that is written; until then none is counted. */
  countFacts(): Promise<void>;
  /** Another backend over the same files. */
  again(): Rig;
  stop(): Promise<void>;
  graphFolder: string;
  /** The switch of the language stream, off at first: most tests are of the knowledge stream. */
  language: { off: string | null };
}

const START = "2026-11-21T00:00:00.000Z";

export function openRig(root: string, sessions = new Map<string, Session>(), clock = { now: new Date(START) }): Rig {
  const data = join(root, "workspace/Apps/pomade-agents");
  const graphFolder = join(root, "workspace/graph");
  mkdirSync(data, { recursive: true });
  const language: Rig["language"] = { off: "it is switched off" };
  const logged: string[] = [];
  const log = (line: string): void => void logged.push(line);
  const now = (): Date => clock.now;
  const copies = openCopyStore({ folder: join(data, "sessions"), now, log });
  const database = analysisDatabase(data);
  const graph = openKnowledgeGraph({ folder: () => ({ ok: true, path: graphFolder }), workspace: join(root, "workspace"), stateDir: join(root, "state"), waitMs: 300 });
  let text: string | null = null;
  const settings = createAnalysisSettings({
    store: { settings: () => ({ ok: true, value: { adoptedAt: null, finishedSince: null } }), settingsText: () => text, rewriteSettings: (rewrite) => Promise.resolve(void (text = rewrite(text))), onChange: () => () => undefined },
    off: "No workspace.",
    settingsPath: "Apps/pomade-agents/settings.yaml",
  });
  const skillPath = (name: string): string => join(root, "workspace/Knowledge/skills", name, "SKILL.md");
  const schedules = createSchedules({ workspace: join(root, "workspace"), settings, skillPath, now, log });
  const startedBy = (): StartedBy => NOBODY;
  const analysis = createAnalysis({ copies, database, startedBy, now, log });
  let begin = (): void => undefined;
  const ready = new Promise<void>((resolve) => (begin = resolve));
  const end = new AbortController();
  const counting = startCounting({ analysis, copies, database, startedBy, onSessions: () => () => undefined, lastActive: () => null, ready, signal: end.signal, now, log });
  const service = createAnalysisService({
    analysis,
    database,
    counting,
    graph,
    graphFolder: () => graphFolder,
    sessions: { list: () => [...sessions.values()], known: (id) => sessions.get(id) },
    copies,
    copyNow: () => Promise.resolve(),
    spendingOf: () => null,
    projectName: (id) => id,
    sessionOfTab: (tab) => (tab === "tab-1" ? LEADER : null),
    settings,
    schedules,
    languageOff: () => language.off,
    workspace: join(root, "workspace"),
    dataDir: data,
    skills: { pathOf: (name) => `/skills/${name}/SKILL.md`, notes: ["A note on the skills."] },
    now,
    log,
  });
  return {
    root, data, service, database, graph, copies, logged, sessions, clock, graphFolder, settings, schedules, language,
    countFacts() {
      begin();
      return counting.idle();
    },
    async stop() {
      service.stop();
      graph.stop();
      end.abort();
      await counting.ended;
    },
    async put(id, records, { status = "done", doneAt, subAgents = {}, ...patch } = {}) {
      const project = join(root, "home/.claude/projects/-work-quizlab");
      const transcript = join(project, `${id}.jsonl`);
      await mkdir(join(project, id, "subagents"), { recursive: true });
      await writeFile(transcript, jsonl(records));
      const others = await Promise.all(
        Object.entries(subAgents).map(async ([name, its]) => {
          const path = join(project, id, `subagents/agent-${name}.jsonl`);
          await writeFile(path, jsonl(its));
          return path;
        }),
      );
      const originals = await originalsOf({ id, provider: "claude-code", agent: "claude", transcript }, others);
      if (originals === null) throw new Error("no originals");
      await copies.write(originals, "latest", new AbortController().signal);
      const at = doneAt ?? clock.now.toISOString();
      const record: SessionRecord = { id, provider: "claude-code", agent: "claude", status, name: `Session ${id.slice(-2)}`, project: "quizlab", moved: { to: status, at } };
      sessions.set(id, testSession({ id, summary: testSummary({ id, agent: "claude", transcript, startedAt: "2026-11-20T09:01:00.000Z" }), record, kind: "yours" as SessionKind, ...patch }));
    },
    again: () => openRig(root, sessions, clock),
  };
}

export const session = (id: string): SourceRef => ({ kind: "session", id });

/** The first work of what a run gives now; fails when there is none. */
export async function given(service: AnalysisService, run: number): Promise<{ work: number; step: string; source: string }> {
  const { assignments, then } = await service.next({ run });
  const first = assignments[0]?.works[0];
  if (first === undefined) throw new Error(`nothing is given: ${then}`);
  return { work: first.work, step: first.step, source: first.source.id };
}

export const RESULTS: Record<string, JsonValue> = { extract: EXTRACTED as JsonValue, review: REVIEWED as JsonValue, merge: MERGED as JsonValue };

/** Do what a run gives until it ends, right each time; the steps done, in their order. */
export async function doAll(service: AnalysisService, run: number, results = RESULTS): Promise<string[]> {
  const done: string[] = [];
  for (;;) {
    const { assignments, then } = await service.next({ run });
    if (then === "end") return done;
    if (then === "wait") throw new Error("nobody has a work, and the run waits");
    for (const { work, step, source } of assignments.flatMap(({ works }) => works)) {
      const answer = await service.handIn({ work, result: results[step] ?? null });
      if (!answer.ok) throw new Error(JSON.stringify(answer));
      done.push(`${step} ${source.id.slice(-1)}`);
    }
  }
}

/** A run from its start to its end. */
export async function wholeRun(service: AnalysisService, results = RESULTS): Promise<string[]> {
  const { run } = await service.start({});
  const done = await doAll(service, run, results);
  service.end(run);
  return done;
}
