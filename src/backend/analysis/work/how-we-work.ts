// The stream `work`: how the user and the agents could work better, looked for over the sessions of a project that became Done since the last time
// (docs/modules/analysis/how-we-work.md). One agent gets the facts of those sessions, what the user said about working, and the earlier suggestions;
// it reads a conversation only where one of these points to it, and hands in a few suggestions, or none. Weak signs it leaves as notes, which the
// next runs get.
//
// - **A run apart:** it takes part only in a run that names it and says what to optimise for.
// - **One agent at a time, over all projects:** each sees what the one before suggested, so two never suggest the same.
// - **The app checks the proof:** a quote stands in the session, a number is the one it counted, `strong` is what it claims to be.

import type { JsonValue } from "pomade-kit/protocol";

import type { SessionFacts } from "../../../shared/analysis.ts";
import { AIMS, AIM_OPTION, isAim, type Aim } from "../../../shared/analysis-starting.ts";
import type { Note, Suggestion } from "../../../shared/suggestions.ts";
import { AnalysisError, type Analysis } from "../analysis.ts";
import type { AnalysisDatabase } from "../database.ts";
import type { KnowledgeGraph } from "../graph/graph.ts";
import { parsed, progressIn, rows } from "../runs/rows.ts";
import type { SourceDef, StepContext, StepDef, StreamDef } from "../runs/streams.ts";
import { groupBy } from "./group-by.ts";
import { allNotes } from "./notes.ts";
import { numbersOf, standsOut, subAgentsTold, usualOf, type Numbers, type StandsOut } from "./numbers.ts";
import { projectsSource, type LookedSession, type ProjectsSource } from "./projects-source.ts";
import { NOTES_MOST, SUGGESTIONS_MOST, checkedResult, earlierTold, likeEarlier } from "./result.ts";
import { saidIn } from "./said.ts";
import { allSuggestions } from "./suggestions.ts";

const SAID_SHOWN = 80;
const EARLIER_SHOWN = 40;
const NOTES_SHOWN = 20;
/** Of each note, the last times it was seen. */
const NOTE_PROOF_SHOWN = 5;

/** What the material says of a session, but its numbers. */
export interface SessionTold {
  name: string | null;
  agent: string | null;
  began: string | null;
}

export interface HowWeWorkOptions {
  database: AnalysisDatabase;
  analysis: Pick<Analysis, "facts" | "text">;
  graph: Pick<KnowledgeGraph, "node" | "sessionsBehind" | "state">;
  graphFolder: () => string | null;
  /** The sessions as the other streams read them. */
  sessions: SourceDef;
  projectOf: (session: string) => string;
  projectName: (id: string) => string;
  about: (session: string) => SessionTold;
  now: () => Date;
}

export interface HowWeWork {
  stream: StreamDef;
  waiting: ProjectsSource["waiting"];
}

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

export function howWeWork({ database, analysis, graph, graphFolder, sessions, projectOf, projectName, about, now }: HowWeWorkOptions): HowWeWork {
  const factsOf = async (session: string): Promise<SessionFacts | string> => {
    try {
      return await analysis.facts(session);
    } catch (err) {
      if (err instanceof AnalysisError) return err.message;
      throw err;
    }
  };
  /** What is usual in the project, over all its sessions that were looked at. */
  const usualIn = (project: string): Numbers | null =>
    usualOf(
      database
        .use((db) => rows(db, "SELECT details FROM session_facts WHERE session IN (SELECT session FROM looked_sessions WHERE project = ?)", project))
        .flatMap(({ details }) => parsed<SessionFacts>(details) ?? [])
        .map(numbersOf),
    );
  const saidOf = (looked: readonly LookedSession[], known: ReadonlySet<string>, project: string) => saidIn({ graph, database, graphFolder }, looked.map(({ session }) => session), known, projectName(project));

  const source = projectsSource({
    database,
    sessions,
    projectOf,
    now,
    async notWorth(project, looked) {
      const usual = usualIn(project);
      for (const { session } of looked) {
        const facts = await factsOf(session);
        if (typeof facts !== "string" && standsOut(facts, usual).length > 0) return null;
      }
      return (await saidOf(looked, new Set(), project)).said.length > 0 ? null : "nothing stands out in its new sessions, and nothing was said about how to work; they are looked at with the next ones";
    },
  });

  const aimOf = ({ options }: StepContext): Aim => {
    const aim = options[AIM_OPTION];
    if (!isAim(aim)) throw new Error(`the run does not say what to optimize for: ${String(aim)}`);
    return aim;
  };

  /** Sessions looked at before, whose knowledge was read only since: what was said in them nobody has seen here yet. */
  const readSince = (project: string, before: number): LookedSession[] =>
    database.use((db) => {
      const looked = rows(db, "SELECT max(w.given_at) AS at FROM work w JOIN pieces p ON p.id = w.piece WHERE w.state = 'done' AND p.source_kind = 'project' AND p.source_id = ? AND p.stream = 'work' AND p.line_through < ?", project, before)[0]?.at;
      if (typeof looked !== "string") return [];
      return source.covered(db, project, 1, before - 1).filter(({ session }) => (progressIn(db, { kind: "session", id: session }, "knowledge")?.readAt ?? "") > looked);
    });

  const suggest: StepDef = {
    step: "suggest",
    skill: "analysis-work",
    // Each sees what the one before suggested.
    oneAtATime: true,

    async material(context) {
      const { piece } = context;
      const project = piece.source.id;
      const looked = database.use((db) => source.covered(db, project, piece.from, piece.through));
      const late = readSince(project, piece.from).filter(({ session }) => !looked.some((one) => one.session === session));
      const known = await source.known();
      const { said, themes, together } = await saidOf([...looked, ...late], known, project);
      const usual = usualIn(project);
      const told = [];
      for (const { session, doneAt } of looked) {
        const facts = await factsOf(session);
        const read = database.use((db) => progressIn(db, { kind: "session", id: session }, "knowledge"))?.readAt ?? null;
        const found: { numbers: Numbers; standsOut: StandsOut[]; subAgents: Record<string, unknown>[] } | { noNumbers: string } = typeof facts === "string" ? { noNumbers: facts } : { numbers: numbersOf(facts), standsOut: standsOut(facts, usual), subAgents: subAgentsTold(facts) };
        told.push({ id: session, ...about(session), done: doneAt, themes: themes.get(session) ?? [], knowledgeRead: read !== null, ...found });
      }
      const earlier = nearest(database.use(allSuggestions), project, said.map(({ text }) => text));
      const notes = database.use((db) => allNotes(db, now())).filter((one) => one.state === "open" && (one.project === null || one.project === project));
      return {
        material: {
          optimiseFor: aimOf(context),
          project: { id: project, name: projectName(project) },
          sessions: json(told),
          usual: json(usual),
          said: json(said.slice(0, SAID_SHOWN)),
          together: json(together),
          earlier: json(earlier.slice(0, EARLIER_SHOWN).map(earlierTold)),
          notes: json(notes.slice(0, NOTES_SHOWN).map(noteTold)),
          leftOut: { said: Math.max(0, said.length - SAID_SHOWN), earlier: Math.max(0, earlier.length - EARLIER_SHOWN), notes: Math.max(0, notes.length - NOTES_SHOWN) },
          atMost: { suggestions: SUGGESTIONS_MOST, notes: NOTES_MOST },
        },
        files: {},
      };
    },

    async accept(context, result) {
      const texts = new Map<string, Promise<string | null>>();
      const { earlier, notes } = database.use((db) => ({ earlier: allSuggestions(db), notes: allNotes(db, now()) }));
      const checked = await checkedResult(result, {
        project: context.piece.source.id,
        earlier,
        notes,
        known: await source.known(),
        facts: factsOf,
        text(session) {
          const held = texts.get(session) ?? analysis.text({ id: session, stream: "work" }).then(({ pieces }) => pieces.map(({ text }) => text).join(""), () => null);
          texts.set(session, held);
          return held;
        },
      });
      if (!checked.ok) return checked;
      const aim = aimOf(context);
      return { ok: true, value: { told: checked.told, keep: (db) => checked.keep(db, { aim, work: context.work, now: now() }) } };
    },
  };

  return {
    waiting: () => source.waiting(),
    stream: {
      stream: "work",
      alone: true,
      sources: [source],
      steps: [suggest],
      wrongOptions: (options) => (isAim(options[AIM_OPTION]) ? null : `The stream work needs to know what to optimize for: ${AIM_OPTION} is one of ${AIMS.join(", ")}`),
      async blocked() {
        const state = await graph.state();
        return state.state === "refused" ? `The knowledge graph cannot be read, and what the user said about working is in it: ${state.problem}` : null;
      },
      counts(db, kind) {
        if (kind !== "project") return new Map();
        const looked = groupBy(rows(db, "SELECT l.project, count(DISTINCT l.session) AS n FROM looked_sessions l JOIN progress p ON p.source_kind = 'project' AND p.source_id = l.project AND p.stream = 'work' AND l.line <= p.read_through GROUP BY 1"), (r) => String(r.project));
        const made = new Map(rows(db, "SELECT p.source_id, count(*) AS n FROM suggestions s JOIN work w ON w.id = s.work JOIN pieces p ON p.id = w.piece GROUP BY 1").map((r) => [String(r.source_id), Number(r.n)]));
        const noted = new Map(rows(db, "SELECT p.source_id, count(*) AS n FROM notes n JOIN work w ON w.id = n.work JOIN pieces p ON p.id = w.piece GROUP BY 1").map((r) => [String(r.source_id), Number(r.n)]));
        return new Map([...new Set([...looked.keys(), ...made.keys(), ...noted.keys()])].map((id) => [id, { sessions: Number(looked.get(id)?.[0]?.n ?? 0), suggestions: made.get(id) ?? 0, notes: noted.get(id) ?? 0 }]));
      },
    },
  };
}

/** Those of the project and for everywhere first, and among them the ones most like what was said now; the newest first where that is equal. */
function nearest(all: readonly Suggestion[], project: string, said: readonly string[]): Suggestion[] {
  const like = new Map(all.map((one) => [one.id, Math.max(0, ...said.map((text) => likeEarlier(text, one)))]));
  const far = ({ project: its }: Suggestion): number => (its === null || its === project ? 0 : 1);
  return [...all].sort((a, b) => far(a) - far(b) || (like.get(b.id) ?? 0) - (like.get(a.id) ?? 0) || b.id - a.id);
}

/** An open note for the agent: how often it was seen and in which sessions, with the last of its proof. */
const noteTold = ({ id, text, project, about, times, seenAt, sessions, proof }: Note): Record<string, unknown> => ({
  id,
  text,
  project,
  ...(about === null ? {} : { about }),
  times,
  last: seenAt,
  sessions,
  proof: proof.slice(-NOTE_PROOF_SHOWN).map((one) => (one.kind === "quote" ? { session: one.session, quote: one.quote, line: one.line } : { session: one.session, number: one.number, value: one.value, ...(one.line === null ? {} : { line: one.line }), ...(one.subAgent === undefined ? {} : { subAgent: one.subAgent }) })),
});
