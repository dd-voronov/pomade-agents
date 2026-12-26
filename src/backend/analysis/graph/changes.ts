// When each signal of a graph was added or changed last, and by what (docs/contracts/knowledge-graph.md "Looking through the knowledge graph").
//
// A graph says nothing of times. What the app wrote it knows to the second, from its finds; of the rest there is only the day of the session it
// comes from, which is no later than the day it was added. So the two stand in one order, and each says which it is. A graph does show that a
// signal was replaced: that was when the other one came, unless the two contradict each other, for then the user settled it later, and nobody
// knows when.

import type { ChangeKind, Outcome } from "../../../shared/graph-page.ts";
import { sessionsOfSignal } from "./graph.ts";
import { EXTRACTED, SIGNAL_ID_RE, linksFrom, linksTo, type Graph } from "./shape.ts";

/** A find the app wrote into this graph. */
export interface FindWritten {
  signal: string;
  session: string;
  /** ISO 8601. */
  at: string;
  verdict: Outcome["verdict"];
  target: string | null;
}

export interface Changed {
  what: ChangeKind;
  /** A time with `app`, a day with `session`; `null`: neither is known. */
  at: string | null;
  atFrom: "app" | "session" | null;
  /** The session whose find it was. */
  session: string | null;
  /** The signal that took its place. */
  by: string | null;
  outcome: Outcome | null;
  /** Of two at the same time, the one that came into the files later is greater. */
  place: number;
}

/** Days, and times of any zone, in one order; a day stands before its hours, and none before all. */
export const timeOf = (date: string | null): number => (date === null ? -Infinity : Date.parse(date));

/** A target may also be the name of another find that was handed in with it. */
export const outcomeOf = ({ verdict, target }: Pick<FindWritten, "verdict" | "target">): Outcome => ({ verdict, target: target !== null && SIGNAL_ID_RE.test(target) ? target : null });

const contradict = (graph: Graph, a: string, b: string): boolean => [linksFrom(graph, a), linksTo(graph, a)].some((links) => links.some(({ rel, from, to }) => rel === "contradicts" && (from === b || to === b)));

/** The last change of every signal. `marks`: when the user marked one as wrong; `dayOf`: the day of a session. */
export function lastChanges(graph: Graph, finds: readonly FindWritten[], marks: ReadonlyMap<string, string>, dayOf: (session: string) => string | null): Map<string, Changed> {
  const places = new Map<string, number>();
  for (const [at, { from, to, rel }] of graph.edges.entries()) if (rel === EXTRACTED) places.set(`${from} ${to}`, at);
  const placeOf = (signal: string, session: string): number => places.get(`${signal} ${session}`) ?? -1;
  const findsOf = new Map<string, FindWritten[]>();
  for (const find of finds) {
    const its = findsOf.get(find.signal);
    if (its === undefined) findsOf.set(find.signal, [find]);
    else its.push(find);
  }

  /** How a signal came in and what was found of it again, the last one last where the times are the same. */
  const comings = (signal: string): Changed[] => {
    const written = findsOf.get(signal) ?? [];
    const byApp = new Set(written.map(({ session }) => session));
    const addedByApp = written.some(({ verdict }) => verdict !== "repeat");
    const own = linksFrom(graph, signal).flatMap(({ rel, to }) => (rel === EXTRACTED ? [to] : []));
    const ofDay = (session: string | null, what: ChangeKind): Changed => {
      const at = session === null ? null : dayOf(session);
      return { what, at, atFrom: at === null ? null : "session", session, by: null, outcome: null, place: session === null ? -1 : placeOf(signal, session) };
    };
    if (own.length === 0 && written.length === 0) {
      // Put together of others: it came no earlier than the last of them.
      const last = [...sessionsOfSignal(graph, signal)].sort((a, b) => timeOf(dayOf(a)) - timeOf(dayOf(b)) || 0).at(-1) ?? null;
      return [ofDay(last, "added")];
    }
    return [
      // A piece may both add a signal and repeat it: it was added then.
      ...[...written].sort((a, b) => Number(b.verdict === "repeat") - Number(a.verdict === "repeat")).map((find): Changed => ({ what: find.verdict === "repeat" ? "repeated" : "added", at: find.at, atFrom: "app", session: find.session, by: null, outcome: outcomeOf(find), place: placeOf(signal, find.session) })),
      // The first of them brought it in, unless the app did.
      ...own.flatMap((session, i) => (i === 0 && !addedByApp ? [ofDay(session, "added")] : byApp.has(session) ? [] : [ofDay(session, "repeated")])),
    ];
  };

  const changes = new Map<string, Changed>();
  for (const { id, class: kind } of graph.nodes.values()) {
    if (kind !== "signal") continue;
    const replaced = linksTo(graph, id).flatMap(({ rel, from: by }): Changed[] => {
      if (rel !== "supersedes" || contradict(graph, id, by)) return [];
      const came = comings(by).find(({ what }) => what === "added");
      // Right after the one that took its place, in a list that has the newest first.
      return came === undefined ? [] : [{ ...came, what: "replaced", by, outcome: null, place: came.place - 0.5 }];
    });
    const markedAt = marks.get(id);
    const marked: Changed[] = markedAt === undefined ? [] : [{ what: "marked", at: markedAt, atFrom: "app", session: null, by: null, outcome: null, place: Infinity }];
    const all = [...comings(id), ...replaced, ...marked];
    changes.set(id, all.reduce((last, one) => (timeOf(one.at) >= timeOf(last.at) ? one : last)));
  }
  return changes;
}
