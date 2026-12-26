// The stream `work`: how the user and the agents could work better, looked for over the sessions of a project that became Done since the last time
// (docs/modules/analysis/how-we-work.md). One agent gets the facts of those sessions, what the user said about working, and the earlier suggestions;
// it reads a conversation only where one of these points to it, and hands in a few suggestions, or none.
//
// - **A run apart:** it takes part only in a run that names it and says what to optimise for.
// - **One agent at a time, over all projects:** each sees what the one before suggested, so two never suggest the same.
// - **The app checks the proof:** a quote stands in the session, a number is the one it counted, `strong` is what it claims to be.

import type { JsonValue } from "pomade-kit/protocol";

import type { SessionFacts } from "../../../shared/analysis.ts";
import { AIMS, AIM_OPTION, isAim, type Aim } from "../../../shared/analysis-starting.ts";
import { STRENGTHS, type Proof, type Suggestion } from "../../../shared/suggestions.ts";
import { AnalysisError, type Analysis } from "../analysis.ts";
import type { AnalysisDatabase } from "../database.ts";
import type { KnowledgeGraph } from "../graph/graph.ts";
import { isObject } from "../graph/shape.ts";
import { quoteFinder } from "../runs/quotes.ts";
import { parsed, progressIn, rows } from "../runs/rows.ts";
import type { SourceDef, StepContext, StepDef, StreamDef } from "../runs/streams.ts";
import { groupBy } from "./group-by.ts";
import { NEAR, isSame, likeness } from "./likeness.ts";
import { isRounded, numberIn, numbersOf, standsOut, usualOf, type Numbers, type StandsOut } from "./numbers.ts";
import { projectsSource, type LookedSession, type ProjectsSource } from "./projects-source.ts";
import { saidIn } from "./said.ts";
import { allSuggestions, keepSuggestion, type Suggested } from "./suggestions.ts";

/** Few and strong: more than this at one go is no choice. */
export const SUGGESTIONS_MOST = 5;
const MOST = { title: 100, text: 700, why: 900, quote: 600, because: 300 } as const;
const SAID_SHOWN = 80;
const EARLIER_SHOWN = 40;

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
const SUGGESTION_KEYS = ["title", "text", "why", "for", "strength", "proof", "unlike"];
const PROOF_KEYS = ["session", "quote", "line", "number", "value"];
const FOR = ["project", "everywhere"];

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
        const found: { numbers: Numbers; standsOut: StandsOut[] } | { noNumbers: string } = typeof facts === "string" ? { noNumbers: facts } : { numbers: numbersOf(facts), standsOut: standsOut(facts, usual) };
        told.push({ id: session, ...about(session), done: doneAt, themes: themes.get(session) ?? [], knowledgeRead: read !== null, ...found });
      }
      const earlier = nearest(database.use(allSuggestions), project, said.map(({ text }) => text));
      return {
        material: {
          optimiseFor: aimOf(context),
          project: { id: project, name: projectName(project) },
          sessions: json(told),
          usual: json(usual),
          said: json(said.slice(0, SAID_SHOWN)),
          together: json(together),
          earlier: json(earlier.slice(0, EARLIER_SHOWN).map(earlierTold)),
          leftOut: { said: Math.max(0, said.length - SAID_SHOWN), earlier: Math.max(0, earlier.length - EARLIER_SHOWN) },
          atMost: SUGGESTIONS_MOST,
        },
        files: {},
      };
    },

    async accept(context, result) {
      const problems: string[] = [];
      if (!isObject(result) || !Array.isArray(result.suggestions)) return { ok: false, problems: ['The result is {"suggestions": [...]}; with nothing worth suggesting, the list is empty'] };
      onlyKeys(result, ["suggestions"], "The result", problems);
      const handed: unknown[] = result.suggestions;
      if (handed.length > SUGGESTIONS_MOST) problems.push(`There are ${handed.length} suggestions, and at most ${SUGGESTIONS_MOST} are taken: keep the strongest`);
      const known = await source.known();
      const texts = new Map<string, Promise<string | null>>();
      const textOf = (session: string): Promise<string | null> => {
        const held = texts.get(session) ?? analysis.text({ id: session, stream: "work" }).then(({ pieces }) => pieces.map(({ text }) => text).join(""), () => null);
        texts.set(session, held);
        return held;
      };

      /** The proof as it is kept, or what is wrong with it. */
      const proofOf = async (value: unknown, at: string): Promise<Proof | string> => {
        if (!isObject(value)) return "is not an object";
        onlyKeys(value, PROOF_KEYS, at, problems);
        const { session, quote, number, value: given, line } = value;
        if (line !== undefined && !Number.isSafeInteger(line)) return "has a line that is not a number";
        if (typeof session !== "string" || !known.has(session)) return `needs session, the whole id of one that became Done since the app analyses; it has ${JSON.stringify(session ?? null)}`;
        const near = typeof line === "number" ? line : null;
        if ((quote === undefined) === (number === undefined)) return "has either a quote, or a number with its value";
        if (quote !== undefined) {
          if (typeof quote !== "string" || quote.trim() === "" || quote.length > MOST.quote) return `has a quote that is empty or longer than ${MOST.quote} characters`;
          const text = await textOf(session);
          if (text === null) return `cannot be checked: the conversation of ${session} cannot be read`;
          const found = quoteFinder(text)(quote, near ?? undefined);
          if (found === null) return "has a quote that is not in the session: copy it word for word from one entry, and write … where you leave something out";
          return { kind: "quote", session, quote: quote.trim(), line: found.line, saidAt: found.at, by: speakerAt(text, found.line) };
        }
        if (typeof number !== "string" || typeof given !== "number") return "needs number, a name, and value, what it was";
        const facts = await factsOf(session);
        if (typeof facts === "string") return `cannot be checked: ${facts}`;
        const actual = numberIn(facts, number, near);
        const where = near === null ? "" : ` at line ${near}`;
        if (actual === null) return `names the number ${JSON.stringify(number)}${where}, and the app has none of that name there${near === null ? `; it has ${Object.keys(numbersOf(facts)).join(", ")}` : ""}`;
        if (!isRounded(given, actual)) return `says ${number} is ${given}${where}, and it is ${actual}`;
        return { kind: "number", session, number, value: actual, line: near };
      };

      const wording = (value: unknown, key: "title" | "text" | "why", at: string): string => {
        if (typeof value === "string" && value.trim() !== "" && value.trim().length <= MOST[key]) return value.trim();
        problems.push(`${at} needs ${key}, a text of at most ${MOST[key]} characters`);
        return "";
      };

      const earlier = database.use(allSuggestions);
      const project = context.piece.source.id;
      const checked: Suggested[] = [];
      for (const [i, value] of handed.entries()) {
        const at = `suggestions[${i}]`;
        if (!isObject(value)) {
          problems.push(`${at} is not an object`);
          continue;
        }
        onlyKeys(value, SUGGESTION_KEYS, at, problems);
        const strength = STRENGTHS.find((one) => one === value.strength);
        if (strength === undefined) problems.push(`${at} needs strength, one of ${STRENGTHS.join(", ")}`);
        if (typeof value.for !== "string" || !FOR.includes(value.for)) problems.push(`${at} needs for, one of ${FOR.join(", ")}`);
        const one: Suggested = { title: wording(value.title, "title", at), text: wording(value.text, "text", at), why: wording(value.why, "why", at), project: value.for === "everywhere" ? null : project, strength: strength ?? "weak", proof: [], unlike: [] };

        const before = problems.length;
        if (!Array.isArray(value.proof) || value.proof.length === 0) problems.push(`${at} needs proof, a list with a quote or a number at least`);
        else {
          for (const [j, given] of (value.proof as unknown[]).entries()) {
            const proof = await proofOf(given, `${at}.proof[${j}]`);
            if (typeof proof === "string") problems.push(`${at}.proof[${j}] ${proof}`);
            else one.proof.push(proof);
          }
        }
        if (problems.length === before) problems.push(...strengthProblems(one, at));

        if (value.unlike !== undefined && !Array.isArray(value.unlike)) problems.push(`${at} has unlike: it is a list of {"id", "because"}`);
        for (const [j, given] of (Array.isArray(value.unlike) ? (value.unlike as unknown[]) : []).entries()) {
          if (isObject(given) && earlier.some(({ id }) => id === given.id) && typeof given.because === "string" && given.because.trim() !== "" && given.because.length <= MOST.because) one.unlike.push({ id: given.id as number, because: given.because.trim() });
          else problems.push(`${at}.unlike[${j}] needs id, an earlier suggestion, and because, what makes this one another, in at most ${MOST.because} characters`);
        }
        problems.push(...repeated(one, earlier, at));
        for (const [j, other] of checked.entries()) if (isSame(one.text, other.text) || likeness(one.text, other.text) >= NEAR) problems.push(`${at} says much the same as suggestions[${j}]: make one of the two`);
        checked.push(one);
      }
      if (problems.length > 0) return { ok: false, problems };
      const aim = aimOf(context);
      return {
        ok: true,
        value: {
          told: { suggestions: checked.length },
          keep: (db) => checked.forEach((one) => keepSuggestion(db, one, aim, context.work, now())),
        },
      };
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
        return new Map([...new Set([...looked.keys(), ...made.keys()])].map((id) => [id, { sessions: Number(looked.get(id)?.[0]?.n ?? 0), suggestions: made.get(id) ?? 0 }]));
      },
    },
  };
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[], at: string, problems: string[]): void {
  for (const key of Object.keys(value)) if (!keys.includes(key)) problems.push(`${at} has an unknown key ${JSON.stringify(key)}; it takes ${keys.join(", ")}`);
}

/** Whose words stand at a line of a prepared text. */
function speakerAt(text: string, line: number): "user" | "agent" | "other" {
  const [, who] = new RegExp(`^L${line}(?: [\\d:]+)?(?: \\[[^\\]]*\\])? (USER|AGENT)\\b`, "m").exec(text) ?? [];
  return who === "USER" ? "user" : who === "AGENT" ? "agent" : "other";
}

/** What of a strength the app can hold to its definition. */
function strengthProblems({ strength, proof }: Suggested, at: string): string[] {
  if (strength !== "strong" || new Set(proof.map(({ session }) => session)).size > 1 || proof.some((one) => one.kind === "quote" && one.by === "user")) return [];
  return [`${at} is strong: that takes the user's own words, or proof from two sessions at least. It has neither, so it is fair or weak`];
}

/** How alike a suggestion is to an earlier one, by the wording the user knows it in. */
const likeEarlier = (text: string, { text: rule, ownText }: Suggestion): number => Math.max(likeness(text, rule), ownText === null ? 0 : likeness(text, ownText));

function earlierTold({ id, title, text, ownText, project, state, refused }: Suggestion): Record<string, JsonValue> {
  return { id, title, text: ownText ?? text, project, state, ...(refused === null ? {} : { refused: refused.inDocs ? `already in the docs${refused.reason === null ? "" : `; ${refused.reason}`}` : (refused.reason ?? "the user gave no reason") }) };
}

/** Why a suggestion must not come in as it is: it was made before, or is so near to one that it has to be told from it. */
function repeated(one: Suggested, earlier: readonly Suggestion[], at: string): string[] {
  return earlier.flatMap((other) => {
    const told = `suggestion ${other.id} (${JSON.stringify(earlierTold(other))})`;
    const sameScope = other.project === null || other.project === one.project;
    if (sameScope && (isSame(one.text, other.text) || (other.ownText !== null && isSame(one.text, other.ownText)))) return [`${at} is ${told} again: leave it out`];
    if (likeEarlier(one.text, other) < NEAR || one.unlike.some(({ id }) => id === other.id)) return [];
    return [`${at} is much like ${told}. If it says the same, leave it out; if not, add "unlike": [{"id": ${other.id}, "because": "<what makes it another>"}]`];
  });
}

/** Those of the project and for everywhere first, and among them the ones most like what was said now; the newest first where that is equal. */
function nearest(all: readonly Suggestion[], project: string, said: readonly string[]): Suggestion[] {
  const like = new Map(all.map((one) => [one.id, Math.max(0, ...said.map((text) => likeEarlier(text, one)))]));
  const far = ({ project: its }: Suggestion): number => (its === null || its === project ? 0 : 1);
  return [...all].sort((a, b) => far(a) - far(b) || (like.get(b.id) ?? 0) - (like.get(a.id) ?? 0) || b.id - a.id);
}
