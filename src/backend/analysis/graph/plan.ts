// What a hand-in does to the graph: the verdicts on its finds taken together with what the graph holds. Every problem is told
// at once, and with one of them nothing is written.
//
// - **A find is in the graph** when a signal has it among its `sources` and leads to its session. The graph itself remembers what was
//   handed in, so a second run of the same hand-in changes nothing.
// - **A find without a verdict is new,** unless something is much like it: the same text, a likeness of `STRONG`, or what another reader
//   took it for. Then it is asked for a verdict; "new" needs a reason.
// - **Nothing is ever taken out.** A repeat adds its source to the signal it repeats, and its reason and what was refused where the signal has none;
//   what is replaced stays, as `superseded`.
// - **An entity that comes with a piece** was offered by an earlier reader, maybe before the graph had it. When it is there now, under its id or
//   under its name, the graph's is taken. One in the hand-in's own `entities` is refused then: whoever hands it in can mend it.

import { FIND_NAME_RE, type EntityLink, type Find, type HandIn, type NewEntity, type Piece, type Verdict } from "./hand-in.ts";
import type { Change } from "./folder.ts";
import { ENTITY_RELS, EXTRACTED, SESSION_TYPE, SIGNAL_RELS, edgeKey, groundsOf, lineFor, linksFrom, linksTo, type EntityNode, type Graph, type GraphEdge, type GraphNode, type SignalNode } from "./shape.ts";
import { STRONG, sameText, type Likeness, type Query } from "./similar.ts";

/** A find with where it stands in the graph. */
export interface PlacedFind {
  /** As `sources` has it or will have it. */
  name: string;
  /** Every way to write the name: sessions are told apart by as much of their id as it takes. */
  names: string[];
  find: Find;
  piece: Piece;
  /** The signal that has it already; `null`: it is not in the graph. */
  already: SignalNode | null;
}

const PREFIXES = [8, 13];

/** The source strings of the graph, with the signals that have them. */
const sourcesOf = (() => {
  const known = new WeakMap<Graph, Map<string, SignalNode[]>>();
  return (graph: Graph): Map<string, SignalNode[]> => {
    let map = known.get(graph);
    if (map === undefined) {
      map = new Map();
      for (const node of graph.nodes.values()) if (node.class === "signal") for (const source of node.sources) map.set(source, [...(map.get(source) ?? []), node]);
      known.set(graph, map);
    }
    return map;
  };
})();

export function placeFinds(graph: Graph, pieces: readonly Piece[]): PlacedFind[] {
  const sessions = new Set([...graph.nodes.values()].filter((node) => node.class === "entity" && node.entity_type === SESSION_TYPE).map(({ id }) => id));
  for (const { session } of pieces) sessions.add(session.id);
  const sources = sourcesOf(graph);
  return pieces.flatMap((piece) => {
    const { id } = piece.session;
    const run = piece.run === 1 ? "" : `-${String(piece.run).padStart(3, "0")}`;
    const starts = [...new Set([...PREFIXES.map((length) => id.slice(0, length)), id])];
    const start = starts.find((text) => ![...sessions].some((other) => other !== id && other.startsWith(text))) ?? id;
    return piece.finds.map((find): PlacedFind => {
      const nameFrom = (text: string): string => `${text}-s${String(piece.piece).padStart(2, "0")}${run}:${find.id}`;
      const names = starts.map(nameFrom);
      const already = names.flatMap((name) => sources.get(name) ?? []).find((signal) => linksFrom(graph, signal.id).some(({ rel, to }) => rel === EXTRACTED && to === id)) ?? null;
      return { name: nameFrom(start), names, find, piece, already };
    });
  });
}

export const queryOf = ({ find }: PlacedFind): Query => ({ text: find.text, entities: [...find.about, ...find.involves] });

const excerpt = (text: string): string => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

/** The first run over a piece whose finds no signal comes from: a graph may know the piece from another program, or from a database that is gone. */
export function freeRun(graph: Graph, session: string, piece: number): number {
  const held = new RegExp(`^(\\S+)-s0*${piece}(?:-(\\d{3,}))?:s\\d+$`);
  let last = 0;
  for (const [source, signals] of sourcesOf(graph)) {
    const [, start, run] = held.exec(source) ?? [];
    if (start === undefined || start.length < Math.min(...PREFIXES) || !session.startsWith(start)) continue;
    if (signals.some((signal) => linksFrom(graph, signal.id).some(({ rel, to }) => rel === EXTRACTED && to === session))) last = Math.max(last, Number(run ?? 1));
  }
  return last + 1;
}

/** Finds by any of their names; a name two finds have stands for neither. */
export function findsByName(finds: readonly PlacedFind[]): Map<string, PlacedFind> {
  const byName = new Map<string, PlacedFind | null>();
  for (const placed of finds) for (const name of placed.names) byName.set(name, byName.has(name) ? null : placed);
  return new Map([...byName].flatMap(([name, placed]) => (placed === null ? [] : [[name, placed]])));
}

/** Why a find has to be answered with a verdict; `null`: it is new when nobody says otherwise. `at`: its place among `finds`. */
export function whyAnswer(graph: Graph, finds: readonly PlacedFind[], at: number, like: Likeness | undefined): string | null {
  const placed = finds[at];
  if (placed === undefined || placed.already !== null) return null;
  const textOf = (id: string): string => {
    const node = graph.nodes.get(id);
    return node?.class === "signal" ? `${id}, “${excerpt(node.value)}”` : id;
  };
  const wrong = like?.disputed.find(({ likeness }) => likeness >= STRONG);
  if (wrong !== undefined) return `it is much like ${textOf(wrong.id)}, which is disputed: the user marked it as wrong`;
  if (like?.exact !== undefined && like.exact !== null) return `it says the same as ${textOf(like.exact)}`;
  const [strongest] = [...(like?.similar ?? [])].sort((a, b) => b.likeness - a.likeness);
  if (strongest !== undefined && strongest.likeness >= STRONG) return `it is much like ${textOf(strongest.id)}`;
  // Of two finds that are alike the later one is asked.
  const twin = like?.among.find((other) => other.at < at);
  const other = twin === undefined ? undefined : finds[twin.at];
  if (other !== undefined) return `it is much like the find ${other.name}, “${excerpt(other.find.text)}”`;
  return placed.find.resembles === undefined ? null : `it was marked as resembling ${textOf(placed.find.resembles)}`;
}

const squash = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const namesOfEntity = ({ id, name, aka = [] }: EntityNode): string[] => [id, name, ...aka].map(squash);

function pairsOf(text: string): Set<string> {
  return new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
}

/** The entities whose names are nearest to an id the graph does not have. */
export function nearestEntities(graph: Graph, id: string): EntityNode[] {
  const asked = squash(id);
  const pairs = pairsOf(asked);
  const near = (name: string): number => {
    if (name === asked) return 1;
    const its = pairsOf(name);
    return (2 * [...pairs].filter((pair) => its.has(pair)).length) / Math.max(1, pairs.size + its.size);
  };
  return [...graph.nodes.values()]
    .flatMap((node) => (node.class === "entity" && node.entity_type !== SESSION_TYPE ? [{ node, score: Math.max(...namesOfEntity(node).map(near)) }] : []))
    .filter(({ score }) => score >= 0.6)
    .sort((a, b) => b.score - a.score || (a.node.id < b.node.id ? -1 : 1))
    .slice(0, 3)
    .map(({ node }) => node);
}

export const suggestion = (graph: Graph, id: string): string => {
  const near = nearestEntities(graph, id);
  return near.length === 0 ? "" : `; there is ${near.map((node) => `${node.id} (${node.name}, ${node.entity_type})`).join(", ")}`;
};

export interface FindOutcome {
  find: string;
  /** `added`: a new signal; `repeated`: one more source of a signal; `already`: it was in the graph, and nothing was done. */
  outcome: "added" | "repeated" | "already";
  /** The signal that holds it. */
  signal: string;
  replaces?: string;
  contradicts?: string;
  /** With `already`: the signal says something else now. It was put together with others since, or another find had this name. */
  differs?: true;
}

export interface Planned {
  finds: FindOutcome[];
  entities: string[];
  sessions: string[];
  /** Links between entities added. */
  links: number;
  /** Entities handed in that nothing names; they are not added. */
  unused: string[];
  /** `null`: the graph has it all. */
  change: Change | null;
}

const SOURCE_PIPELINE = "pomade-agents";

/** What a repeat adds to a signal beside its source. */
function repeated(signal: SignalNode, find: Find): SignalNode {
  const known = groundsOf(signal);
  const { projects } = find;
  const next = {
    ...signal,
    // Said for another project too: it holds for both. Where it was never told, one repeat does not tell it.
    ...(signal.projects === undefined || projects === undefined ? {} : { projects: signal.projects.length === 0 || projects.length === 0 ? [] : [...new Set([...signal.projects, ...projects])] }),
    // The first reason stays: another one is a find of its own.
    ...(known.why === undefined && find.why !== undefined ? { why: find.why } : {}),
    ...(known.refused === undefined && find.refused !== undefined ? { refused: find.refused } : {}),
  };
  // Said again, and not for one occasion: it is a rule.
  if (known.once === true && find.once === undefined) delete next.once;
  return next;
}

export function planHandIn(graph: Graph, handIn: HandIn, likenessOf: (queries: Query[]) => Likeness[]): { ok: true; value: Planned } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const finds = placeFinds(graph, handIn.pieces);
  const byName = findsByName(finds);

  const verdicts = new Map<PlacedFind, Verdict>();
  for (const [i, verdict] of handIn.verdicts.entries()) {
    const placed = byName.get(verdict.find);
    if (placed === undefined) problems.push(`verdicts[${i}] is on ${verdict.find}, which is none of the finds handed in`);
    else if (verdicts.has(placed)) problems.push(`verdicts[${i}] is a second verdict on ${verdict.find}`);
    else verdicts.set(placed, verdict);
  }

  const pending = finds.filter(({ already }) => already === null);
  const likeness = new Map(likenessOf(pending.map(queryOf)).map((like, i) => [pending[i], like]));
  for (const [at, placed] of pending.entries()) {
    const verdict = verdicts.get(placed);
    if (verdict !== undefined && (verdict.verdict !== "new" || verdict.reason !== undefined)) continue;
    const why = whyAnswer(graph, pending, at, likeness.get(placed));
    if (why !== null) problems.push(`${placed.name} needs a verdict: ${why}. Compare the two and answer repeat, replaces or contradicts with that target, or new with a reason`);
  }

  // ── What a target stands for ──
  let last = 0;
  for (const { id, class: kind } of graph.nodes.values()) if (kind === "signal") last = Math.max(last, Number(id.slice(4)));
  const newIds = new Map<PlacedFind, string>();
  for (const placed of pending) if (verdicts.get(placed)?.verdict !== "repeat") newIds.set(placed, `sig-${String((last += 1)).padStart(6, "0")}`);

  /** The signal a target names, or a problem told and `null`. */
  const signalOf = (ref: string, who: string): string | null => {
    const passed = new Set<PlacedFind>();
    for (let at = ref; ; ) {
      if (!FIND_NAME_RE.test(at)) {
        if (graph.nodes.get(at)?.class === "signal") return at;
        problems.push(`${who} names ${at}, and the graph has no such signal`);
        return null;
      }
      const placed = byName.get(at);
      if (placed === undefined) {
        const [held] = sourcesOf(graph).get(at) ?? [];
        problems.push(`${who} names ${at}, which is none of the finds handed in${held === undefined ? "" : `; it is in the graph as ${held.id}`}`);
        return null;
      }
      const id = placed.already?.id ?? newIds.get(placed);
      if (id !== undefined) return id;
      const next = verdicts.get(placed)?.target;
      if (next === undefined || passed.has(placed)) {
        problems.push(`${who} leads round in a ring: ${[...passed].map(({ name }) => name).join(", ")} repeat one another`);
        return null;
      }
      passed.add(placed);
      at = next;
    }
  };

  // ── Entities ──
  const own = new Map<string, NewEntity>();
  for (const entity of handIn.entities) if (!own.has(entity.id)) own.set(entity.id, entity);
  const offered = new Map(own);
  for (const entity of handIn.pieces.flatMap(({ entities }) => entities)) if (!offered.has(entity.id)) offered.set(entity.id, entity);
  const handedSessions = new Set(pending.map(({ piece }) => piece.session.id));
  const usedOffers = new Map<string, NewEntity>();
  /** The ids that are settled, each with the id it has in the graph. */
  const settled = new Map<string, string>();
  /** The entity in the graph that an offer is another id of: by its name, else by its id. */
  const sameAs = ({ id, name, type }: NewEntity): EntityNode | undefined => {
    const alike = [...graph.nodes.values()].flatMap((node) => (node.class === "entity" && node.entity_type === type ? [node] : []));
    return [name, id].map(squash).flatMap((asked) => alike.find((node) => namesOfEntity(node).includes(asked)) ?? [])[0];
  };
  /** The id under which the graph has or gets what `id` names. */
  const needEntity = (id: string, who: string): string => {
    const known = settled.get(id);
    if (known !== undefined) return known;
    if (handedSessions.has(id)) return id;
    const node = graph.nodes.get(id);
    const offer = offered.get(id);
    if (node?.class === "entity") {
      settled.set(id, id);
      const mine = own.get(id);
      if (mine !== undefined && !namesOfEntity(node).includes(squash(mine.name))) problems.push(`the new entity ${id} (${mine.name}) has the id of ${node.name} (${node.entity_type}): leave it out if they are the same, else give it another id`);
      return id;
    }
    if (offer === undefined) {
      problems.push(`${who} names ${id}, and there is no such entity${suggestion(graph, id)}. Use the id of one there is, or hand it in under entities`);
      return id;
    }
    const same = sameAs(offer);
    if (same !== undefined && own.has(id)) problems.push(`the new entity ${id} (${offer.name}, ${offer.type}) is there already as ${same.id}: use that id`);
    if (same === undefined) usedOffers.set(id, offer);
    settled.set(id, same?.id ?? id);
    return same?.id ?? id;
  };
  const needAll = (ids: readonly string[], who: string): string[] => [...new Set(ids.map((id) => needEntity(id, who)))];

  // ── Finds ──
  const nodes = new Map<string, GraphNode>();
  const nodeOf = (id: string): GraphNode | undefined => nodes.get(id) ?? graph.nodes.get(id);
  const added: GraphEdge[] = [];
  const keys = new Set<string>();
  const link = (from: string, to: string, rel: string, evidence: string | null = null): boolean => {
    const edge = { from, to, rel, evidence };
    const key = edgeKey(edge);
    if (keys.has(key) || linksFrom(graph, from).some((held) => edgeKey(held) === key)) return false;
    keys.add(key);
    added.push(edge);
    return true;
  };

  const sessionNodes: string[] = [];
  for (const { piece } of pending) {
    const { id, agent, date, project } = piece.session;
    const held = nodeOf(id);
    if (held === undefined) {
      nodes.set(id, { id, class: "entity", entity_type: SESSION_TYPE, name: `Session ${id.slice(0, 8)} (${project ?? "Workspace"}, ${date.slice(0, 10)})`, agent, source_pipeline: SOURCE_PIPELINE, date });
      sessionNodes.push(id);
    } else if (held.class !== "entity" || held.entity_type !== SESSION_TYPE) problems.push(`the session ${id} has the id of something else in the graph`);
  }

  const outcomes = new Map<PlacedFind, FindOutcome>();
  const repeats: { placed: PlacedFind; target: string; projects: string[] | undefined }[] = [];
  const replaced: { by: string; id: string }[] = [];
  for (const placed of finds) {
    const { find, name, already, piece } = placed;
    if (already !== null) {
      const verdict = verdicts.get(placed);
      const differs = (verdict === undefined || verdict.verdict !== "repeat") && sameText(already.value) !== sameText(find.text);
      outcomes.set(placed, { find: name, outcome: "already", signal: already.id, ...(differs ? { differs: true } : {}) });
      continue;
    }
    const verdict = verdicts.get(placed);
    const target = verdict?.target === undefined ? null : signalOf(verdict.target, name);
    const projects = find.projects === undefined ? undefined : needAll(find.projects, `${name}, under projects,`);
    const id = newIds.get(placed);
    if (id === undefined) {
      if (target !== null) repeats.push({ placed, target, projects });
      continue;
    }
    const about = needAll(verdict?.about ?? find.about, name);
    const involves = needAll(verdict?.about === undefined ? find.involves : (verdict.involves ?? []), name);
    nodes.set(id, {
      id,
      class: "signal",
      signal_type: find.type,
      value: find.text,
      confidence: find.confidence,
      recurrence: 1,
      sources: [name],
      status: "active",
      vault_ref: find.vaultRef ?? null,
      ...(find.said === undefined ? {} : { said: find.said }),
      ...(find.quote === undefined ? {} : { quote: find.quote }),
      ...(projects === undefined ? {} : { projects }),
      ...groundsOf(find),
    });
    link(id, piece.session.id, EXTRACTED);
    for (const entity of about) link(id, entity, "about");
    for (const entity of involves) link(id, entity, "involves");
    for (const ref of verdict?.supports ?? []) {
      const supported = signalOf(ref, name);
      if (supported === id) problems.push(`${name} supports itself`);
      else if (supported !== null) link(id, supported, "supports");
    }
    outcomes.set(placed, { find: name, outcome: "added", signal: id, ...(target === null ? {} : verdict?.verdict === "replaces" ? { replaces: target } : { contradicts: target }) });
    if (target === null) continue;
    if (target === id) problems.push(`${name} ${verdict?.verdict ?? ""} itself`);
    else if (verdict?.verdict === "contradicts") link(id, target, "contradicts");
    else {
      const old = graph.nodes.get(target);
      const [by] = linksTo(graph, target).filter(({ rel }) => rel === "supersedes");
      if (old?.class === "signal" && old.status === "superseded") problems.push(`${name} replaces ${target}, which is replaced already${by === undefined ? "" : ` by ${by.from}: compare it with that one`}`);
      else {
        link(id, target, "supersedes");
        replaced.push({ by: id, id: target });
      }
    }
  }
  for (const { by, id } of replaced) {
    for (let at: string | undefined = id, steps = 0; at !== undefined && steps <= replaced.length; steps += 1) {
      if (at === by) {
        problems.push(`${[...newIds].find(([, own]) => own === by)?.[0].name ?? by} replaces what replaces it`);
        break;
      }
      const from: string = at;
      at = replaced.find((other) => other.by === from)?.id;
    }
    const old = nodeOf(id);
    if (old?.class === "signal") nodes.set(id, { ...old, status: "superseded" });
  }
  for (const { placed, target, projects } of repeats) {
    const node = nodeOf(target);
    if (node?.class !== "signal") continue;
    nodes.set(target, { ...repeated(node, projects === undefined ? placed.find : { ...placed.find, projects }), recurrence: node.recurrence + 1, sources: [...node.sources, placed.name] });
    link(target, placed.piece.session.id, EXTRACTED);
    outcomes.set(placed, { find: placed.name, outcome: "repeated", signal: target });
  }

  // ── Links between entities ──
  let links = 0;
  const addLink = ({ from, to, rel, evidence }: EntityLink, who: string): void => {
    if ([...ENTITY_RELS, ...SIGNAL_RELS, EXTRACTED].includes(rel)) problems.push(`${who} has the rel ${rel}, which only a signal has`);
    const ends = [needEntity(from, who), needEntity(to, who)] as const;
    if (ends[0] === ends[1]) problems.push(`${who} links ${from} to itself`);
    if (linksFrom(graph, ends[0]).some((held) => held.to === ends[1] && held.rel === rel)) return;
    const signal = signalOf(evidence, who);
    if (signal !== null && link(...ends, rel, signal)) links += 1;
  };
  for (const [i, entityLink] of handIn.links.entries()) addLink(entityLink, `links[${i}]`);

  if (problems.length > 0) return { ok: false, problems: [...new Set(problems)] };

  const entityNodes = [...usedOffers.values()].map(({ id, name, type, note, aka }): EntityNode => ({ id, class: "entity", entity_type: type, name, ...(aka === undefined ? {} : { aka }), ...(note === undefined ? {} : { note }) }));
  const all = new Map<string, GraphNode>([...entityNodes.map((node): [string, GraphNode] => [node.id, node]), ...nodes]);
  const changed = new Map<number, string>();
  const addedNodes: string[] = [];
  for (const node of all.values()) {
    const line = graph.lineOf.get(node.id);
    if (line === undefined) addedNodes.push(lineFor(node));
    else changed.set(line, lineFor(node));
  }
  return {
    ok: true,
    value: {
      finds: finds.flatMap((placed) => outcomes.get(placed) ?? []),
      entities: entityNodes.map(({ id }) => id),
      sessions: sessionNodes,
      links,
      unused: [...offered.keys()].filter((id) => !settled.has(id) && !graph.nodes.has(id)),
      change: all.size === 0 && added.length === 0 ? null : { before: graph, changed, addedNodes, addedEdges: added.map(lineFor), nodes: [...all.values()] },
    },
  };
}
