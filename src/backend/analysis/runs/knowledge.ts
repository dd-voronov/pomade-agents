// The knowledge stream: what a session taught, found by one agent, reviewed by a second and merged into the graph by a third.
//
// - **Extract** takes everything that may be worth keeping, each find with the words it was taken from. Where they stand and when they were said the
//   app finds out itself (`quotes.ts`).
// - **Review** decides on every find: kept, perhaps in better words, dropped, or the same as another one of the piece.
// - **Merge** compares what was kept with what the graph holds and gives the verdicts. The app writes: the finds' rows and the graph.
//
// Every find stays in the database with what became of it. The graph is written first and the rows after it, from what is kept in the
// work's row meanwhile: a second write of the same hand-in changes nothing in the graph, so a kill between the two is gone on with.

import type { DatabaseSync } from "node:sqlite";

import type { JsonValue } from "pomade-kit/protocol";

import type { SourceKind } from "../../../shared/analysis-runs.ts";
import { readPieces, type Checked, type Find, type NewEntity } from "../graph/hand-in.ts";
import type { KnowledgeGraph } from "../graph/graph.ts";
import { isObject } from "../graph/shape.ts";
import { IN_LAST_READING } from "./again.ts";
import { textTokens } from "../pieces.ts";
import { COMPARE_TOKENS, READ_TOKENS, REVIEW_TOKENS } from "./packing.ts";
import { quoteFinder } from "./quotes.ts";
import { row, rows, run as execute, text } from "./rows.ts";
import type { Accepted, Counts, Material, SourceDef, StepContext, StepDef, StreamDef } from "./streams.ts";

/** What the graph is told of a session. */
export interface SessionFor {
  agent: string;
  /** The day it began. */
  date: string;
  /** The project's name as in the graph's session nodes; `null`: none. */
  project: string | null;
  /** `findings`: a session among agents, where only what was found out is of use, not what somebody likes. */
  look: "all" | "findings";
}

export interface KnowledgeOptions {
  graph: KnowledgeGraph;
  /** The graph's folder now, for the rows; `null`: there is none. */
  graphFolder: () => string | null;
  sources: readonly SourceDef[];
  sessionFor: (id: string) => SessionFor;
}

const DECISIONS = ["keep", "drop", "same"] as const;
const CHANGES = ["type", "text", "why", "refused", "once", "confidence", "about", "involves", "projects", "vaultRef", "resembles"] as const;
const MANY_ENTITIES = 400;
/** Known pieces told beside each find under review: enough to be reminded of one, and the merge sees them all. */
const REMINDERS = 5;

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;
const said = (value: unknown): string => (value === undefined ? "none" : JSON.stringify(value).slice(0, 100));

/** Unknown keys of an object told as problems. */
function onlyKeys(value: Record<string, unknown>, keys: readonly string[], at: string, problems: string[]): void {
  for (const key of Object.keys(value)) if (!keys.includes(key)) problems.push(`${at} has an unknown key ${JSON.stringify(key)}; it takes ${keys.join(", ")}`);
}

interface Kept {
  id: number;
  find: Find;
  line: number;
  first: Find | null;
  decision: string | null;
}

const findsOf = (db: DatabaseSync, piece: number): Kept[] =>
  rows(db, "SELECT * FROM finds WHERE piece = ? ORDER BY id", piece).map((r) => ({
    id: Number(r.id),
    find: JSON.parse(String(r.details)) as Find,
    line: Number(r.line),
    first: r.first_details === null ? null : (JSON.parse(String(r.first_details)) as Find),
    decision: text(r.decision),
  }));
const entitiesOf = (db: DatabaseSync, piece: number): NewEntity[] => JSON.parse(text(row(db, "SELECT entities FROM pieces WHERE id = ?", piece)?.entities) ?? "[]") as NewEntity[];

export function knowledgeStream({ graph, graphFolder, sources, sessionFor }: KnowledgeOptions): StreamDef {
  const session = ({ piece }: StepContext): { id: string; agent: string; date: string; project?: string } => {
    const { agent, date, project } = sessionFor(piece.source.id);
    return { id: piece.source.id, agent, date, ...(project === null ? {} : { project }) };
  };
  /** The names the graph knows this piece's finds by, settled once. */
  const graphRun = async ({ piece, database }: StepContext): Promise<number> => {
    if (piece.graphRun !== null) return piece.graphRun;
    const free = await graph.freeRun(piece.source.id, piece.number);
    return database.use((db) => {
      execute(db, "UPDATE pieces SET graph_run = ? WHERE id = ? AND graph_run IS NULL", free, piece.id);
      return Number(row(db, "SELECT graph_run FROM pieces WHERE id = ?", piece.id)?.graph_run);
    });
  };
  const pieceFor = (context: StepContext, run: number, finds: readonly unknown[], entities: readonly unknown[]): Record<string, unknown> => ({ session: session(context), piece: context.piece.number, run, finds, entities });
  /** The graph's checks speak of `pieces[0].finds[2] (s3)`; here there is one piece. */
  const own = (problems: readonly string[]): string[] => problems.map((problem) => problem.replaceAll(/pieces\[0\]\.?/g, ""));

  const material = (context: StepContext, more: Material): Material => ({ session: json(session(context)), ...more });

  const extract: StepDef = {
    step: "extract",
    skill: "analysis-extract",
    most: READ_TOKENS,
    async material(context) {
      const entities = await graph.entities();
      // One a line: an agent looks for names in it and need not read it.
      const list = entities.map(({ id, entity_type, name, aka = [] }) => `${id}\t${entity_type}\t${[name, ...aka].join(" | ")}\n`).join("");
      return { material: material(context, { look: sessionFor(context.piece.source.id).look, entities: entities.length, readAllEntities: entities.length <= MANY_ENTITIES }), files: { "text.txt": await context.text(), "entities.tsv": list } };
    },
    async accept(context, result) {
      const problems: string[] = [];
      if (!isObject(result) || !Array.isArray(result.finds)) return { ok: false, problems: ['The result is {"finds": [...], "entities": [...]}; with nothing worth keeping, finds is an empty list'] };
      onlyKeys(result, ["finds", "entities"], "The result", problems);
      const place = quoteFinder(await context.text());
      const lines = new Map<unknown, number>();
      const finds = result.finds.map((value: unknown, i) => {
        if (!isObject(value)) return value;
        const { line, ...find } = value;
        const at = `finds[${i}]${typeof value.id === "string" ? ` (${value.id})` : ""}`;
        if (line !== undefined && !Number.isSafeInteger(line)) problems.push(`${at} has a line that is not a number`);
        if (value.said !== undefined) problems.push(`${at} has said: leave it out, the app finds the day by the quote`);
        if (typeof value.quote !== "string" || value.quote.trim() === "") {
          problems.push(`${at} needs quote, the words it was taken from`);
          return { ...find, said: undefined };
        }
        const found = place(value.quote, typeof line === "number" ? line : undefined);
        if (found === null) problems.push(`${at} has a quote that is not in the text: copy it word for word from one entry, and write … where you leave something out`);
        else lines.set(value.id, found.line);
        return { ...find, said: found?.at ?? undefined };
      });
      const checked = readPieces([pieceFor(context, 1, finds, Array.isArray(result.entities) ? result.entities : [])]);
      if (result.entities !== undefined && !Array.isArray(result.entities)) problems.push("entities is not a list");
      if (!checked.ok) problems.push(...own(checked.problems));
      if (problems.length > 0 || !checked.ok) return { ok: false, problems };
      const [piece] = checked.value;
      const at = context.now.toISOString();
      return {
        ok: true,
        value: {
          over: finds.length === 0,
          told: { finds: finds.length },
          keep(db) {
            for (const find of piece?.finds ?? []) {
              execute(db, "INSERT INTO finds (piece, find, type, text, quote, line, said_at, details, found_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", context.piece.id, find.id, find.type, find.text, find.quote ?? "", lines.get(find.id) ?? 0, find.said ?? null, JSON.stringify(find), at);
            }
            execute(db, "UPDATE pieces SET entities = ? WHERE id = ?", JSON.stringify(piece?.entities ?? []), context.piece.id);
          },
        },
      };
    },
  };

  /** As an agent reads it, in `work.json`. */
  const tokensOf = (told: Material): number => textTokens(JSON.stringify(told, null, 2));

  const toReview = async (context: StepContext): Promise<Material> => {
    const { finds, entities } = context.database.use((db) => ({ finds: findsOf(db, context.piece.id), entities: entitiesOf(db, context.piece.id) }));
    const like = await graph.similar([pieceFor(context, 1, finds.map(({ find }) => find), entities)]);
    const similar = finds.map((_, i) => (like.ok ? (like.value.finds[i]?.similar ?? []) : []).slice(0, REMINDERS));
    const told = new Set(similar.flat().map(({ id }) => id));
    return material(context, {
      look: sessionFor(context.piece.source.id).look,
      finds: json(finds.map(({ find, line }, i) => ({ ...find, line, similar: similar[i] }))),
      signals: json(like.ok ? Object.fromEntries(Object.entries(like.value.signals).filter(([id]) => told.has(id))) : {}),
      entities: json(entities),
      unknownEntities: json(like.ok ? like.value.unknownEntities : []),
    });
  };

  const review: StepDef = {
    step: "review",
    skill: "analysis-review",
    most: REVIEW_TOKENS,
    size: async (context) => context.piece.tokens + tokensOf(await toReview(context)),
    material: async (context) => ({ material: await toReview(context), files: { "text.txt": await context.text() } }),
    async accept(context, result) {
      const problems: string[] = [];
      if (!isObject(result) || !Array.isArray(result.decisions)) return { ok: false, problems: ['The result is {"decisions": [{"find": "s1", "decision": "keep"}, ...], "entities": [...]}, with one decision for each find'] };
      onlyKeys(result, ["decisions", "entities"], "The result", problems);
      if (result.entities !== undefined && !Array.isArray(result.entities)) problems.push("entities is not a list");
      const { finds, entities } = context.database.use((db) => ({ finds: findsOf(db, context.piece.id), entities: entitiesOf(db, context.piece.id) }));
      const byId = new Map(finds.map((one) => [one.find.id, one]));
      interface Decided {
        id: number;
        decision: (typeof DECISIONS)[number];
        reason: string | null;
        into: string | null;
        /** With keep: as it goes on. */
        find: Find;
        changed: boolean;
      }
      const decided = new Map<string, Decided>();
      for (const [i, value] of (result.decisions as unknown[]).entries()) {
        const at = `decisions[${i}]${isObject(value) && typeof value.find === "string" ? ` (${value.find})` : ""}`;
        if (!isObject(value)) {
          problems.push(`${at} is not an object`);
          continue;
        }
        onlyKeys(value, ["find", "decision", "reason", "into", "changed"], at, problems);
        const held = typeof value.find === "string" ? byId.get(value.find) : undefined;
        const decision = DECISIONS.find((one) => one === value.decision);
        const reason = typeof value.reason === "string" && value.reason.trim() !== "" ? value.reason.trim() : null;
        if (held === undefined) problems.push(`${at} needs find, one of ${finds.map(({ find }) => find.id).join(", ")}; it has ${said(value.find)}`);
        if (decision === undefined) problems.push(`${at} needs decision, one of ${DECISIONS.join(", ")}; it has ${said(value.decision)}`);
        if (decision === "drop" && reason === null) problems.push(`${at} is dropped and needs a reason`);
        if (decision !== "same" && value.into !== undefined) problems.push(`${at} has into, which only goes with same`);
        if (value.changed !== undefined && (decision !== "keep" || !isObject(value.changed))) problems.push(`${at} has changed: it goes with keep, and is an object with what is to be another way: ${CHANGES.join(", ")}`);
        if (isObject(value.changed)) onlyKeys(value.changed, CHANGES, `${at}.changed`, problems);
        if (held === undefined || decision === undefined) continue;
        if (decided.has(held.find.id)) problems.push(`${at} is a second decision on ${held.find.id}`);
        // A key that is `null` there is taken away.
        const changed = decision === "keep" && isObject(value.changed) && Object.keys(value.changed).length > 0;
        decided.set(held.find.id, { id: held.id, decision, reason, into: typeof value.into === "string" ? value.into : null, find: changed ? ({ ...held.find, ...(value.changed as object) } as Find) : held.find, changed });
      }
      const missing = finds.filter(({ find }) => !decided.has(find.id)).map(({ find }) => find.id);
      if (missing.length > 0) problems.push(`There is no decision on ${missing.join(", ")}`);
      for (const [id, { decision, into }] of decided) {
        if (decision === "same" && (into === null || into === id || decided.get(into)?.decision !== "keep")) problems.push(`the decision on ${id} needs into, another find that is kept and says the same; it has ${said(into ?? undefined)}`);
      }
      const kept = [...decided.values()].filter(({ decision }) => decision === "keep");
      // What the review hands in stands before what the extraction did.
      const offered = [...(Array.isArray(result.entities) ? result.entities : []), ...entities.filter(({ id }) => !(Array.isArray(result.entities) ? result.entities : []).some((other: unknown) => isObject(other) && other.id === id))];
      const checked = readPieces([pieceFor(context, 1, kept.map(({ find }) => find), offered)]);
      if (!checked.ok) problems.push(...own(checked.problems));
      else if (kept.length > 0) {
        const like = await graph.similar([pieceFor(context, 1, kept.map(({ find }) => find), offered)]);
        for (const { id, finds: names, nearest } of like.ok ? like.value.unknownEntities : []) {
          problems.push(`${names.map((name) => name.slice(name.lastIndexOf(":") + 1)).join(", ")} name ${id}, and there is no such entity${nearest.length === 0 ? "" : `; there is ${nearest.map((near) => `${near.id} (${near.name}, ${near.entity_type})`).join(", ")}`}. Use the id of one there is, or hand it in under entities`);
        }
      }
      if (problems.length > 0 || !checked.ok) return { ok: false, problems };
      const [piece] = checked.value;
      const clean = new Map(piece?.finds.map((find) => [find.id, find]));
      return {
        ok: true,
        value: {
          over: kept.length === 0,
          told: { kept: kept.length, dropped: decided.size - kept.length },
          keep(db) {
            for (const [name, { id, decision, reason, into, changed }] of decided) {
              execute(db, "UPDATE finds SET decision = ?, decision_reason = ?, same_as = ? WHERE id = ?", decision, reason, decision === "same" ? into : null, id);
              const find = clean.get(name);
              if (changed && find !== undefined) execute(db, "UPDATE finds SET first_details = details, details = ?, type = ?, text = ? WHERE id = ?", JSON.stringify(find), find.type, find.text, id);
            }
            execute(db, "UPDATE pieces SET entities = ? WHERE id = ?", JSON.stringify(piece?.entities ?? []), context.piece.id);
          },
        },
      };
    },
  };

  const kept = (context: StepContext): { finds: Kept[]; entities: NewEntity[] } => context.database.use((db) => ({ finds: findsOf(db, context.piece.id).filter(({ decision }) => decision === "keep"), entities: entitiesOf(db, context.piece.id) }));

  const toMerge = async (context: StepContext, run: number): Promise<Material> => {
    const { finds, entities } = kept(context);
    const like = await graph.similar([pieceFor(context, run, finds.map(({ find }) => find), entities)]);
    if (!like.ok) throw new Error(like.problems.join("; "));
    const { finds: answers, signals, unknownEntities } = like.value;
    return material(context, { finds: json(answers.map((answer, i) => ({ ...finds[i]?.find, ...answer, id: finds[i]?.find.id }))), signals: json(signals), entities: json(entities), unknownEntities: json(unknownEntities) });
  };

  const merge: StepDef = {
    step: "merge",
    skill: "analysis-merge",
    // Each compares with what the one before wrote.
    oneAtATime: true,
    most: COMPARE_TOKENS,
    size: async (context) => tokensOf(await toMerge(context, context.piece.graphRun ?? 1)),
    material: async (context) => ({ material: await toMerge(context, await graphRun(context)), files: {} }),
    async accept(context, result) {
      const problems: string[] = [];
      if (!isObject(result) || !Array.isArray(result.verdicts)) return { ok: false, problems: ['The result is {"verdicts": [{"find": "s1", "verdict": "repeat", "target": "sig-000123"}, ...], "entities": [...], "links": [...]}; a find without a verdict is new'] };
      onlyKeys(result, ["verdicts", "entities", "links"], "The result", problems);
      const { finds, entities } = kept(context);
      const piece = pieceFor(context, await graphRun(context), finds.map(({ find }) => find), entities);
      const like = await graph.similar([piece]);
      const names = new Map(like.ok ? like.value.finds.map(({ find }) => [find.slice(find.lastIndexOf(":") + 1), find]) : []);
      /** `s3` stands for the find's whole name. */
      const named = (value: unknown): unknown => (typeof value === "string" ? (names.get(value) ?? value) : value);
      const withNames = (value: unknown, keys: readonly string[]): unknown => (isObject(value) ? { ...value, ...Object.fromEntries(keys.flatMap((key) => (value[key] === undefined ? [] : [[key, Array.isArray(value[key]) ? value[key].map(named) : named(value[key])]]))) } : value);
      const handIn = {
        pieces: [piece],
        verdicts: (result.verdicts as unknown[]).map((verdict) => withNames(verdict, ["find", "target", "supports"])),
        entities: result.entities ?? [],
        links: Array.isArray(result.links) ? result.links.map((link: unknown) => withNames(link, ["evidence"])) : (result.links ?? []),
      };
      const planned = await graph.write(handIn, { dryRun: true });
      if (!planned.ok) problems.push(...own(planned.problems));
      if (problems.length > 0) return { ok: false, problems };
      return { ok: true, value: { write: json(handIn) } };
    },
    async write({ piece, database }, what): Promise<Checked<Pick<Accepted, "keep" | "told">>> {
      const folder = graphFolder();
      const written = await graph.write(what);
      if (!written.ok) return written;
      const { verdicts } = what as unknown as { verdicts: { find: string; verdict: string; target?: string; reason?: string }[] };
      const given = new Map(verdicts.map((verdict) => [verdict.find, verdict]));
      const outcomes = written.value.finds;
      const findOf = (name: string): string => name.slice(name.lastIndexOf(":") + 1);
      // What the user marked as wrong before it was in the graph is wrong there too.
      const wrong = new Set(database.use((db) => rows(db, "SELECT f.find FROM finds f JOIN marks m ON m.kind = 'knowledge' AND m.id = f.id WHERE f.piece = ?", piece.id)).map((r) => String(r.find)));
      for (const { find, signal } of outcomes) if (wrong.has(findOf(find))) await graph.dispute(signal, true);
      return {
        ok: true,
        value: {
          told: { added: outcomes.filter(({ outcome }) => outcome === "added").length, repeated: outcomes.filter(({ outcome }) => outcome === "repeated").length, links: written.value.links, unusedEntities: json(written.value.unused) },
          keep(db) {
            for (const { find: name, signal } of outcomes) {
              const verdict = given.get(name);
              const find = findOf(name);
              execute(db, "UPDATE finds SET verdict = ?, verdict_target = ?, verdict_reason = ?, signal = ?, graph = ? WHERE piece = ? AND find = ?", verdict?.verdict ?? "new", verdict?.target ?? null, verdict?.reason ?? null, signal, folder, piece.id, find);
            }
            execute(db, "INSERT OR IGNORE INTO marks (kind, id, graph, note, marked_at) SELECT 'signal', f.signal, f.graph, m.note, m.marked_at FROM finds f JOIN marks m ON m.kind = 'knowledge' AND m.id = f.id WHERE f.piece = ? AND f.signal IS NOT NULL AND f.graph IS NOT NULL", piece.id);
            execute(db, "DELETE FROM marks WHERE kind = 'knowledge' AND id IN (SELECT f.id FROM finds f WHERE f.piece = ? AND f.signal IS NOT NULL AND f.graph IS NOT NULL)", piece.id);
          },
        },
      };
    },
  };

  return {
    stream: "knowledge",
    sources,
    steps: [extract, review, merge],
    async blocked() {
      const state = await graph.state();
      return state.state === "refused" ? `The knowledge graph cannot be written, so nothing is read for it: ${state.problem}` : null;
    },
    counts(db: DatabaseSync, kind: SourceKind): Counts {
      const found = rows(
        db,
        `SELECT p.source_id AS id, count(*) AS finds, sum(f.decision = 'keep') AS kept, sum(f.verdict IN ('new', 'replaces', 'contradicts')) AS added, sum(f.verdict = 'repeat') AS repeated
         FROM finds f JOIN pieces p ON p.id = f.piece WHERE p.source_kind = ? AND p.stream = 'knowledge' AND ${IN_LAST_READING} GROUP BY p.source_id`,
        kind,
      );
      return new Map(found.map(({ id, finds, kept: some, added, repeated }) => [String(id), { finds: Number(finds), kept: Number(some ?? 0), added: Number(added ?? 0), repeated: Number(repeated ?? 0) }]));
    },
  };
}

