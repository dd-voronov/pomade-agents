// What an agent hands in to have written into the graph (docs/KNOWLEDGE-GRAPH.md "What is handed in"): the finds of one or
// more pieces of sessions, and the verdicts on them. Here its form is checked, every problem at once and each with its place,
// in words an agent can mend it by; what the graph has to say to it is `plan.ts`'s.

import { VERDICTS } from "../../../shared/graph-page.ts";
import { ENTITY_TYPES, REL_RE, SIGNAL_ID_RE, SIGNAL_TYPES, isDate, isObject, type EntityType, type SignalType } from "./shape.ts";

/** One piece of knowledge an agent found in a session. */
export interface Find {
  /** Its number in the piece: `s1`. */
  id: string;
  type: SignalType;
  text: string;
  /** The reason, when one was told. */
  why?: string;
  /** What was turned down or replaced, each with its reason if one was told. */
  refused?: string[];
  /** Said for one occasion only: no rule. */
  once?: true;
  confidence: "high" | "med" | "low";
  /** Ids of entities: what it is about, and who or what else takes part. */
  about: string[];
  involves: string[];
  /** When it was said. */
  said?: string;
  /** The words it was taken from. */
  quote?: string;
  /** The entities whose projects it holds for; none: everywhere; absent: not told. */
  projects?: string[];
  vaultRef?: string;
  /** What another reader of the find took it for: a signal of the graph or another find. It must be answered then. */
  resembles?: string;
}

export interface NewEntity {
  id: string;
  name: string;
  type: EntityType;
  note?: string;
  aka?: string[];
}

export interface FoundIn {
  id: string;
  agent: string;
  /** The day it began. */
  date: string;
  project?: string;
}

/** The finds of one piece of one session. */
export interface Piece {
  session: FoundIn;
  /** Which piece of the session, from 1. */
  piece: number;
  /** Which run over the same piece, from 1: a later run's finds are others. */
  run: number;
  finds: Find[];
  /** Entities the finds name that the graph may lack. */
  entities: NewEntity[];
}

export type VerdictKind = (typeof VERDICTS)[number];

/** `target` and `supports`: the id of a signal, or the name of another find that is handed in. */
export interface Verdict {
  /** The find's name: `7b5c3451-s01:s8`. */
  find: string;
  verdict: VerdictKind;
  target?: string;
  /** Why it is new although the graph holds something much like it. */
  reason?: string;
  /** In place of the find's own. */
  about?: string[];
  involves?: string[];
  supports: string[];
}

/** A link between two entities, and the find that tells of it. */
export interface EntityLink {
  from: string;
  to: string;
  rel: string;
  evidence: string;
}

export interface HandIn {
  pieces: Piece[];
  /** At most one for a find; a find without one is new. */
  verdicts: Verdict[];
  entities: NewEntity[];
  links: EntityLink[];
}

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: string[] };

const TEXT_MAX = 2000;
const SHORT_MAX = 200;
export const FINDS_MAX = 500;
const FIND_ID_RE = /^s\d{1,4}$/;
/** A find as the graph's `sources` name it: the session, the piece, the run when it is a later one, the find. */
export const FIND_NAME_RE = /^\S+-s\d{2,}(-\d{3,})?:s\d{1,4}$/;
export const NEW_ENTITY_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type Shape = Record<string, unknown>;

const shown = (value: unknown): string => (value === undefined ? "none" : JSON.stringify(value).slice(0, 100));

/** Reads the keys of one object and gathers what is wrong with them. */
class Reader {
  readonly problems: string[];
  readonly at: string;
  readonly value: Shape;

  constructor(value: unknown, at: string, keys: readonly string[], problems: string[]) {
    this.problems = problems;
    this.at = at;
    this.value = isObject(value) ? value : {};
    if (!isObject(value)) this.say("is not an object");
    else for (const key of Object.keys(value)) if (!keys.includes(key)) this.say(`has an unknown key ${JSON.stringify(key)}; it takes ${keys.join(", ")}`);
  }

  say(problem: string): void {
    this.problems.push(`${this.at} ${problem}`);
  }

  has(key: string): boolean {
    return this.value[key] !== undefined && this.value[key] !== null;
  }

  text(key: string, max = SHORT_MAX): string {
    const value = this.value[key];
    if (typeof value !== "string" || value.trim() === "") this.say(`needs ${key}, a text that is not empty`);
    else if (value.length > max) this.say(`has a ${key} of ${value.length} characters; it takes ${max}`);
    else return value.trim();
    return "";
  }

  match(key: string, re: RegExp, like: string): string {
    const value = this.value[key];
    if (typeof value === "string" && re.test(value)) return value;
    this.say(`needs ${key}, ${like}; it has ${shown(value)}`);
    return "";
  }

  oneOf<T extends string>(key: string, words: readonly T[]): T {
    const value = this.value[key];
    if (typeof value === "string" && (words as readonly string[]).includes(value)) return value as T;
    this.say(`needs ${key}, one of ${words.join(", ")}; it has ${shown(value)}`);
    return words[0] as T;
  }

  date(key: string): string {
    const value = this.value[key];
    if (isDate(value)) return value;
    this.say(`needs ${key}, a date like 2026-12-20; it has ${shown(value)}`);
    return "";
  }

  whole(key: string, otherwise?: number): number {
    const value = this.value[key] ?? otherwise;
    if (Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= 999) return value as number;
    this.say(`needs ${key}, a whole number from 1 to 999; it has ${shown(value)}`);
    return 1;
  }

  /** A list; absent: empty. */
  list(key: string): unknown[] {
    const value = this.value[key] ?? [];
    if (Array.isArray(value)) return value;
    this.say(`has ${key} that is not a list`);
    return [];
  }

  texts(key: string): string[] {
    const list = this.list(key);
    if (!list.every((v): v is string => typeof v === "string" && v.trim() !== "")) {
      this.say(`has ${key} that is not a list of texts`);
      return [];
    }
    return [...new Set(list)];
  }

  /** The three that are left out when they were not told: nobody should make one up to have the key filled. */
  grounds(): Pick<Find, "why" | "refused" | "once"> {
    const { why, once } = this.value;
    const isEmpty = typeof why === "string" && why.trim() === "";
    if (isEmpty) this.say("has an empty why: leave it out when no reason was told");
    const refused = [...new Set(this.texts("refused").map((text) => text.trim()))];
    const long = refused.find((text) => text.length > TEXT_MAX);
    if (long !== undefined) this.say(`has a text of ${long.length} characters in refused; it takes ${TEXT_MAX}`);
    if (this.has("once") && once !== true) this.say(`has once that is ${shown(once)}: it is true, or left out`);
    return {
      ...(this.has("why") && !isEmpty ? { why: this.text("why", TEXT_MAX) } : {}),
      ...(refused.length === 0 ? {} : { refused }),
      ...(once === true ? { once } : {}),
    };
  }
}

function readFind(value: unknown, at: string, problems: string[]): Find {
  const name = isObject(value) && typeof value.id === "string" ? `${at} (${value.id})` : at;
  const r = new Reader(value, name, ["id", "type", "text", "why", "refused", "once", "confidence", "about", "involves", "said", "quote", "projects", "vaultRef", "resembles"], problems);
  const about = r.texts("about");
  if (about.length === 0) r.say("needs about, the id of at least one entity");
  // The extraction's tables say medium, the graph med.
  const confidence = r.value.confidence === "medium" ? "med" : r.oneOf("confidence", ["high", "med", "low"]);
  return {
    id: r.match("id", FIND_ID_RE, "like s1"),
    type: r.oneOf("type", SIGNAL_TYPES),
    text: r.text("text", TEXT_MAX),
    ...r.grounds(),
    confidence,
    about,
    involves: r.texts("involves").filter((id) => !about.includes(id)),
    ...(r.has("said") ? { said: r.date("said") } : {}),
    ...(r.has("quote") ? { quote: r.text("quote", TEXT_MAX) } : {}),
    ...(r.has("projects") ? { projects: r.texts("projects") } : {}),
    ...(r.has("vaultRef") ? { vaultRef: r.text("vaultRef", TEXT_MAX) } : {}),
    ...(r.has("resembles") ? { resembles: readRef(r, "resembles", r.value.resembles) } : {}),
  };
}

function readRef(r: Reader, key: string, value: unknown): string {
  if (typeof value === "string" && (SIGNAL_ID_RE.test(value) || FIND_NAME_RE.test(value))) return value;
  r.say(`needs ${key} to be the id of a signal (sig-000123) or the name of a find (7b5c3451-s01:s8); it has ${shown(value)}`);
  return "";
}

function readEntity(value: unknown, at: string, problems: string[]): NewEntity {
  const r = new Reader(value, at, ["id", "name", "type", "note", "aka"], problems);
  return {
    id: r.match("id", NEW_ENTITY_ID_RE, "lower-case words joined by hyphens, like quiz-lab"),
    name: r.text("name"),
    type: r.oneOf("type", ENTITY_TYPES),
    ...(r.has("note") ? { note: r.text("note", TEXT_MAX) } : {}),
    ...(r.has("aka") ? { aka: r.texts("aka") } : {}),
  };
}

function readPiece(value: unknown, at: string, problems: string[]): Piece {
  const r = new Reader(value, at, ["session", "piece", "run", "finds", "entities"], problems);
  const s = new Reader(r.value.session, `${at}.session`, ["id", "agent", "date", "project"], problems);
  const finds = r.list("finds").map((find, i) => readFind(find, `${at}.finds[${i}]`, problems));
  const seen = new Set<string>();
  for (const { id } of finds) {
    if (id !== "" && seen.has(id)) r.say(`has two finds with the id ${id}`);
    seen.add(id);
  }
  return {
    session: { id: s.match("id", /^[A-Za-z0-9][\w-]{7,99}$/, "the session's id"), agent: s.text("agent"), date: s.date("date"), ...(s.has("project") ? { project: s.text("project") } : {}) },
    piece: r.whole("piece"),
    run: r.whole("run", 1),
    finds,
    entities: r.list("entities").map((entity, i) => readEntity(entity, `${at}.entities[${i}]`, problems)),
  };
}

function readVerdict(value: unknown, at: string, problems: string[]): Verdict {
  const name = isObject(value) && typeof value.find === "string" ? `${at} (${value.find})` : at;
  const r = new Reader(value, name, ["find", "verdict", "target", "reason", "about", "involves", "supports"], problems);
  const find = r.match("find", FIND_NAME_RE, "the name of a find like 7b5c3451-s01:s8");
  const verdict = r.oneOf("verdict", VERDICTS);
  const about = r.has("about") ? r.texts("about") : undefined;
  if (about?.length === 0) r.say("has an empty about: leave it out to keep the find's own");
  if (r.has("involves") && about === undefined) r.say("has involves without about: give both, or neither to keep the find's own");
  if (verdict === "new" && r.has("target")) r.say("is new and has a target: a new find has none; for a link to what it bears out use supports");
  if (verdict !== "new" && !r.has("target")) r.say(`needs target, the signal or find it ${verdict === "repeat" ? "repeats" : verdict}`);
  if (verdict === "repeat") for (const key of ["about", "involves", "supports"]) if (r.has(key)) r.say(`is a repeat and has ${key}: a repeat adds nothing but its source`);
  return {
    find,
    verdict,
    ...(r.has("target") ? { target: readRef(r, "target", r.value.target) } : {}),
    ...(r.has("reason") ? { reason: r.text("reason", TEXT_MAX) } : {}),
    ...(about === undefined ? {} : { about, involves: r.texts("involves").filter((id) => !about.includes(id)) }),
    supports: r.list("supports").map((ref) => readRef(r, "supports", ref)),
  };
}

function readLink(value: unknown, at: string, problems: string[]): EntityLink {
  const r = new Reader(value, at, ["from", "to", "rel", "evidence"], problems);
  return { from: r.text("from"), to: r.text("to"), rel: r.match("rel", REL_RE, "a verb in lower case like part_of"), evidence: r.match("evidence", FIND_NAME_RE, "the name of the find that tells of it, like 7b5c3451-s01:s8") };
}

/** The pieces alone, as the search for similar signals takes them. */
export function readPieces(value: unknown): Checked<Piece[]> {
  const problems: string[] = [];
  const pieces = Array.isArray(value) ? value.map((piece, i) => readPiece(piece, `pieces[${i}]`, problems)) : [];
  if (!Array.isArray(value)) problems.push("pieces is not a list");
  const names = new Set<string>();
  for (const [i, { session, piece, run }] of pieces.entries()) {
    const name = `${session.id} ${piece} ${run}`;
    if (names.has(name)) problems.push(`pieces[${i}] is the same piece and run of the session as one before it`);
    names.add(name);
  }
  const count = pieces.reduce((sum, { finds }) => sum + finds.length, 0);
  if (count > FINDS_MAX) problems.push(`pieces hold ${count} finds; at most ${FINDS_MAX} are taken at once`);
  return problems.length === 0 ? { ok: true, value: pieces } : { ok: false, problems };
}

export function readHandIn(value: unknown): Checked<HandIn> {
  const problems: string[] = [];
  const r = new Reader(value, "The hand-in", ["pieces", "verdicts", "entities", "links"], problems);
  const pieces = readPieces(r.value.pieces);
  if (!pieces.ok) problems.push(...pieces.problems);
  const verdicts = r.list("verdicts").map((verdict, i) => readVerdict(verdict, `verdicts[${i}]`, problems));
  const entities = r.list("entities").map((entity, i) => readEntity(entity, `entities[${i}]`, problems));
  const links = r.list("links").map((link, i) => readLink(link, `links[${i}]`, problems));
  return problems.length === 0 && pieces.ok ? { ok: true, value: { pieces: pieces.value, verdicts, entities, links } } : { ok: false, problems };
}
