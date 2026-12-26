// What the Graph page asks for and how it words the answers: the filters as params of `graph.search`, a piece's last change, the names of types and
// projects, and what stands around a node in its picture.

import type {
  EntityWhole,
  FoundGroup,
  GraphSearchParams,
  LatelyGroups,
  LatelyPiece,
  Neighbours,
  ProjectNamed,
  SignalRelation,
  SignalWhole,
} from "../../../shared/graph-page.ts";
import { formatStamp } from "../../sessions/table-model.ts";
import { countText, dayText } from "../parts/format.ts";

export type Period = "yesterday" | "week" | "month" | "none";
export const PERIODS: readonly { id: Period; label: string }[] = [
  { id: "yesterday", label: "Since yesterday" },
  { id: "week", label: "Last 7 days" },
  { id: "month", label: "Last 30 days" },
  { id: "none", label: "No date" },
];
/** How many days before today a period begins. */
const DAYS_BACK: Record<Exclude<Period, "none">, number> = { yesterday: 1, week: 6, month: 29 };

/** What the list is set to. */
export interface Look {
  query: string;
  project: { id: string; name: string } | null;
  type: string | null;
  period: Period | null;
  /** Only what the user marked as wrong. */
  wrong: boolean;
  /** Only what is linked to nothing. */
  orphans: boolean;
  group: LatelyGroups | null;
}
export const NO_FILTERS = { query: "", project: null, type: null, period: null, wrong: false, orphans: false } as const satisfies Omit<Look, "group">;

const pad2 = (n: number): string => String(n).padStart(2, "0");
/** A day of the user's calendar, `2026-12-24`, some days before `now`. */
const dayBefore = (now: Date, days: number): string => {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
};

type Filters = Pick<Look, "project" | "type" | "period" | "wrong">;
/** The filters that a topic's own list goes by too. */
export function filterParams({ project, type, period, wrong }: Filters, now: Date): GraphSearchParams {
  return {
    replaced: true,
    ...(wrong ? { disputed: "only" as const } : {}),
    ...(project === null ? {} : { project: project.id }),
    ...(type === null ? {} : { types: [type] }),
    ...(period === null ? {} : period === "none" ? { undated: true } : { from: dayBefore(now, DAYS_BACK[period]) }),
  };
}
export const hasFilters = ({ project, type, period, wrong }: Filters): boolean => project !== null || type !== null || period !== null || wrong;

export function listParams(look: Look, now: Date): GraphSearchParams {
  const text = look.query.trim();
  return { ...filterParams(look, now), order: "changed", ...(text === "" ? {} : { text }), ...(look.orphans ? { orphans: true } : {}), ...(look.group === null ? {} : { by: look.group }) };
}

/** What the head of the ungrouped list says. */
export function listTitle(look: Look): string {
  if (look.orphans) return look.wrong ? "Orphans marked as wrong" : "Orphans";
  if (look.wrong) return "Marked as wrong";
  return look.query.trim() !== "" || hasFilters(look) ? "Found" : "Added or changed last";
}
export function emptyText(look: Look): string {
  const more = look.query.trim() !== "" || look.project !== null || look.type !== null || look.period !== null;
  if (look.wrong && !look.orphans && !more) return "Nothing is marked as wrong.";
  return look.orphans && !look.wrong && !more ? "Everything is linked to something." : "Nothing in the graph matches.";
}

/** `not_accurate` as "Not accurate". */
export const typeText = (type: string): string => {
  const words = type.replace(/[-_]+/g, " ");
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
};
/** The types the app gives, in the order they are told in. */
const TYPES: readonly string[] = ["preference", "decision", "correction", "fact", "insight", "pattern", "friction", "idea", "connection", "technical", "remark"];
/** They name no thing that could be counted. */
const NO_PLURAL: readonly string[] = ["technical", "friction"];
/** "12 pieces: 3 preferences, 1 technical". */
export function piecesText(types: EntityWhole["types"]): string {
  const total = countText(types.reduce((sum, { signals }) => sum + signals, 0), "piece");
  const place = (type: string): number => (TYPES.includes(type) ? TYPES.indexOf(type) : TYPES.length);
  const told = [...types].sort((a, b) => place(a.type) - place(b.type)).map(({ type, signals }) => {
    const word = typeText(type).toLowerCase();
    return countText(signals, word, NO_PLURAL.includes(type) ? word : undefined);
  });
  return told.length === 0 ? total : `${total}: ${told.join(", ")}`;
}

/** `med` as "Medium". */
export const confidenceText = (confidence: string): string => (confidence === "med" ? "Medium" : typeText(confidence));

/** "Test graph" for a folder `…/Test`. */
export function graphName(folder: string | null): string {
  const last = folder?.split("/").filter((part) => part !== "").at(-1);
  return last === "Test" || last === "Main" ? `${last} graph` : "Graph";
}

/** A day or a time: "Dec 16", "Today, 14:10". */
export const stampText = (iso: string | null, now: Date): string => (iso === null ? "No date" : iso.length === 10 ? dayText(iso, now) : formatStamp(iso, now));

export function projectsText(projects: readonly ProjectNamed[] | null): string | null {
  if (projects === null) return null;
  return projects.length === 0 ? "Everywhere" : projects.map(({ name }) => name).join(", ");
}
export const groupProjectText = (project: FoundGroup["project"]): string | null => (project === null ? null : project === "everywhere" ? "Everywhere" : project.name);

/** What happened to a piece last. */
export function changeText({ change: { what }, outcome, session }: Pick<LatelyPiece, "change" | "outcome" | "session">): string {
  switch (what) {
    case "repeated":
      return "Said again";
    case "replaced":
      return "Replaced by a newer one";
    case "marked":
      return "Marked as wrong";
    case "added":
      return outcome?.verdict === "replaces" ? "Replaced an older one" : session === null ? "From before" : "New";
  }
}

// ── The picture ──

/** Neighbors on each side. */
export const SIDE = 3;
export interface Neighbor {
  id: string;
  /** `alike`: not linked, only about the same topic. */
  kind: "piece" | "topic" | "alike";
  /** How the node in the middle stands to it: "replaces", "about". */
  rel: string;
  text: string;
  /** A contradiction that is open. */
  clash: boolean;
}
export interface Around {
  left: Neighbor[];
  right: Neighbor[];
  /** Under the picture. */
  foot: string;
}

/** The API says how the neighbor stands to the node, the picture how the node stands to the neighbor. */
const RELATIONS: Record<SignalRelation, string> = { replaces: "replaced by", replaced: "replaces", contradicts: "contradicts", supports: "supported by", supported: "supports" };

export function aroundPiece(node: Pick<SignalWhole, "status">, { linked, topics, alike }: Pick<Neighbours, "linked" | "topics" | "alike">): Around {
  // What is wrong is left out, as everywhere.
  const right = linked.items.filter(({ status }) => status !== "disputed");
  const pieces = right.map(({ id, text, status, relations, bothHold }): Neighbor => ({
    id, kind: "piece", text, rel: relations.map((one) => RELATIONS[one]).join(", "),
    clash: relations.includes("contradicts") && !bothHold && status === "active" && node.status === "active",
  }));
  const about = topics.items.map(({ id, name, rels }): Neighbor => ({ id, kind: "topic", text: name, rel: rels.join(", ").replaceAll("_", " "), clash: false }));

  // Linked pieces on one side and topics on the other. With no linked piece each side has a topic with what else is about it.
  const sides: [Neighbor[], Neighbor[]] = pieces.length > 0 ? [pieces.splice(0, SIDE), about.splice(0, SIDE)] : [about.splice(0, 1), about.splice(0, 1)];
  const left = [...alike.items];
  const fill = (side: Neighbor[], from: Neighbor[]): void => void side.push(...from.splice(0, SIDE - side.length));
  if (pieces.length > 0 || about.length > 0) {
    fill(sides[1], pieces);
    fill(sides[0], about);
    fill(sides[1], about);
  }
  // That two come from the same session makes them no more alike.
  // The right side first: with linked pieces it is the side of the topics.
  for (const side of [sides[1], sides[0]]) {
    const its = side.flatMap(({ id, kind }) => (kind === "topic" ? [id] : []));
    for (let i = 0; i < left.length && side.length < SIDE; ) {
      const one = left[i];
      const topic = one?.shared.find(({ id, type }) => type !== "session" && (its.length === 0 || its.includes(id)));
      if (one === undefined || topic === undefined) i += 1;
      else {
        left.splice(i, 1);
        side.push({ id: one.id, kind: "alike", rel: `also about ${topic.name}`, text: one.text, clash: false });
      }
    }
  }

  const shown = sides.flat().filter(({ kind }) => kind === "piece").length;
  const all = right.length + linked.more;
  const foot = all === 0 ? "Not linked to another piece." : shown === all ? `Linked to ${countText(all, "piece")}.` : `Linked to ${countText(all, "piece")}, ${shown} of them here.`;
  return { left: sides[0], right: sides[1], foot };
}

/** How a topic stands to another one, by the link between them; read from the other end where a link leads here. */
function topicRel(id: string, other: string, links: Neighbours["links"]): string {
  const own = links.find(({ from, to }) => from === id && to === other);
  if (own !== undefined) return own.rel.replaceAll("_", " ");
  const rel = links.find(({ from, to }) => from === other && to === id)?.rel ?? "";
  return rel === "part_of" ? "its part" : rel === "uses" ? "used by" : `${rel.replaceAll("_", " ")} this`;
}

/** The topics it hangs together with on the left, its latest pieces in the other places. */
export function aroundTopic({ id, type, signals }: Pick<EntityWhole, "id" | "type" | "signals">, { topics, latest, links }: Pick<Neighbours, "topics" | "latest" | "links">, now: Date): Around {
  const others = topics.items.slice(0, SIDE).map((one): Neighbor => ({ id: one.id, kind: "topic", text: one.name, rel: topicRel(id, one.id, links), clash: false }));
  const pieces = latest.items.slice(0, SIDE * 2 - others.length).map((one): Neighbor => ({ id: one.id, kind: "piece", text: one.text, rel: `${typeText(one.type)} · ${dayText(one.date, now)}`, clash: false }));
  const all = signals.active + signals.replaced;
  const none = type === "session" ? "No piece comes from it." : "No piece is about it directly.";
  const foot = all === 0 ? none : pieces.length === 0 ? "All its pieces were replaced." : pieces.length < all ? `The latest ${pieces.length} of ${countText(all, "piece")}.` : "All its pieces.";
  return { left: [...others, ...pieces.slice(SIDE)], right: pieces.slice(0, SIDE), foot };
}
