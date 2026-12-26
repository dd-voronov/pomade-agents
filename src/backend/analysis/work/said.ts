// What the user said about how to work, and which sessions belong together, as the knowledge graph has them from the sessions looked at: rules said
// out loud, corrections, what went in circles, remarks on how a session went. The words and their line are from the finds, where the app has them:
// the graph keeps no words of a repeat.

import type { AnalysisDatabase } from "../database.ts";
import type { KnowledgeGraph, NodeAnswer } from "../graph/graph.ts";
import { groundsOf, type EntityNode, type SignalNode } from "../graph/shape.ts";
import { rows, text } from "../runs/rows.ts";
import { groupBy } from "./group-by.ts";

/** The types of signals that may say how to work. */
const ABOUT_WORK: readonly string[] = ["remark", "preference", "correction", "friction", "pattern"];
/** What every session is about tells nothing of which belong together. */
const PEOPLE: readonly string[] = ["persona", "person"];
const TOGETHER_MOST = 8;
const GROUPS_SHOWN = 15;
const THEMES_SHOWN = 6;
const BEFORE_SHOWN = 5;

export interface Said {
  signal: string;
  type: string;
  text: string;
  /** The reason, what was turned down, and `true` where it was said for one occasion only; each absent: not told. */
  why?: string;
  refused?: string[];
  once?: true;
  /** How often it was found, over all sessions. */
  times: number;
  /** Where it holds, as the graph has it; absent: not told. An empty list: everywhere. */
  projects?: string[];
  said: { session: string; quote: string | null; line: number | null; at: string | null }[];
  /** Other sessions it was said in, a few. */
  before: { session: string; date: string | null }[];
}

export interface SaidAnswer {
  said: Said[];
  /** What each session is about, by the names of its entities. */
  themes: Map<string, string[]>;
  /** Sessions that share a theme few others have. */
  together: { through: string[]; sessions: string[] }[];
}

export interface SaidOptions {
  graph: Pick<KnowledgeGraph, "node" | "sessionsBehind">;
  database: AnalysisDatabase;
  graphFolder: () => string | null;
}

const COMES_FROM = "extracted_from";
const NAMES: readonly string[] = ["about", "involves"];

/** `sessions`: those looked at. `known`: every session that may be named. `project`: its name, which binds nothing together. */
export async function saidIn({ graph, database, graphFolder }: SaidOptions, sessions: readonly string[], known: ReadonlySet<string>, project: string): Promise<SaidAnswer> {
  const own = new Set(sessions);
  const signals = new Map<string, NodeAnswer>();
  const bySession = new Map<string, SignalNode[]>();
  for (const id of sessions) {
    const links = (await graph.node(id))?.links ?? [];
    const its = links.flatMap(({ direction, rel, other }) => (direction === "in" && rel === COMES_FROM && other.class === "signal" && other.status === "active" ? [other] : []));
    bySession.set(id, its);
    for (const { id: signal } of its) {
      const found = signals.has(signal) ? null : await graph.node(signal);
      if (found !== null) signals.set(signal, found);
    }
  }

  const folder = graphFolder();
  const words = groupBy(
    database.use((db) =>
      sessions.flatMap((session) =>
        rows(db, "SELECT f.signal, f.quote, f.line, f.said_at FROM finds f JOIN pieces p ON p.id = f.piece WHERE p.source_kind = 'session' AND p.source_id = ? AND f.signal IS NOT NULL AND f.graph IS ? ORDER BY f.id", session, folder).map((r) => ({
          key: `${session} ${String(r.signal)}`,
          quote: String(r.quote),
          line: Number(r.line),
          at: text(r.said_at),
        })),
      ),
    ),
    ({ key }) => key,
  );

  const said: Said[] = [];
  for (const [id, { node, links }] of signals) {
    if (node.class !== "signal" || !ABOUT_WORK.includes(node.signal_type)) continue;
    const from = links.flatMap(({ direction, rel, other }) => (direction === "out" && rel === COMES_FROM && other.class === "entity" ? [other] : []));
    const here = from.filter((session) => own.has(session.id));
    const before = from.filter((session) => !own.has(session.id));
    said.push({
      signal: id,
      type: node.signal_type,
      text: node.value,
      ...groundsOf(node),
      times: node.recurrence,
      ...(node.projects === undefined ? {} : { projects: node.projects }),
      said: here.flatMap(({ id: session }): Said["said"] => {
        const found = words.get(`${session} ${id}`);
        if (found !== undefined) return found.map(({ quote, line, at }) => ({ session, quote, line, at }));
        // The signal's own words are of the first time it was said, which is this one when there is no other.
        return [{ session, quote: from.length === 1 ? (node.quote ?? null) : null, line: null, at: null }];
      }),
      before: before
        .map(({ id: session, date }) => ({ session, date: date ?? null }))
        .sort((a, b) => ((a.date ?? "") < (b.date ?? "") ? 1 : -1))
        .slice(0, BEFORE_SHOWN),
    });
  }
  // What was said most often first; remarks tell where to look, and go before all.
  const order = ({ type, times }: Said): number => (type === "remark" ? Infinity : times);
  said.sort((a, b) => (order(a) === order(b) ? 0 : order(b) - order(a)));

  const entitiesOf = (signal: string): EntityNode[] => (signals.get(signal)?.links ?? []).flatMap(({ direction, rel, other }) => (direction === "out" && NAMES.includes(rel) && other.class === "entity" ? [other] : []));
  const isTheme = ({ entity_type, name }: EntityNode): boolean => !PEOPLE.includes(entity_type) && name.toLowerCase() !== project.toLowerCase();
  const names = new Map<string, string>();
  const themes = new Map<string, string[]>();
  for (const [session, its] of bySession) {
    const counted = new Map<string, number>();
    for (const { id } of its) {
      for (const entity of entitiesOf(id).filter(isTheme)) {
        names.set(entity.id, entity.name);
        counted.set(entity.name, (counted.get(entity.name) ?? 0) + 1);
      }
    }
    themes.set(session, [...counted].sort(([, a], [, b]) => b - a).slice(0, THEMES_SHOWN).map(([name]) => name));
  }

  const groups = new Map<string, { through: string[]; sessions: string[] }>();
  for (const [entity, name] of names) {
    const behind = (await graph.sessionsBehind(entity)) ?? [];
    const its = behind.map(({ id }) => id).filter((id) => known.has(id)).sort();
    if (behind.length > TOGETHER_MOST || its.length < 2) continue;
    const key = its.join(" ");
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { through: [name], sessions: its });
    else group.through.push(name);
  }
  return { said, themes, together: [...groups.values()].sort((a, b) => b.through.length - a.through.length).slice(0, GROUPS_SHOWN) };
}
