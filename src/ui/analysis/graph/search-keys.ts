// The keys in the Graph's search, among plain words: `session-name:grilling`, `session-name:"step 5"`, `session-id:…`, `outcome:new`.

import { VERDICTS, type GraphSearchParams, type Outcome } from "../../../shared/graph-page.ts";
import type { GraphKey, GraphKeyName } from "../../core/routes.ts";

type Verdict = Outcome["verdict"];
export const OUTCOMES: readonly { id: Verdict; detail: string }[] = [
  { id: "new", detail: "Was not in the graph before" },
  { id: "repeat", detail: "Was there already, and got one more proof" },
  { id: "replaces", detail: "Took the place of an older one" },
  { id: "contradicts", detail: "Says the opposite of another one" },
];

const NAMES = "session-name|session-id|outcome";
const WRITTEN = new RegExp(`(^|\\s)(${NAMES}):(?:"([^"]*)("?)|(\\S*))`, "gi");
/** The key at the end of the text, with what is typed of its value. */
const LAST = new RegExp(`(?:^|\\s)((${NAMES}):"?([^"\\s]*|(?<=")[^"]*))$`, "i");
const FULL_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const verdictOf = (value: string): Verdict | undefined => VERDICTS.find((one) => one === value.toLowerCase());

/** Which of the keys that are written count: `complete`: those nothing can be added to; `live`: also a name that is being typed, whose beginning finds
 *  something already, as that of an id does not; `all`: every one, for the typing is over. */
export type Count = "complete" | "live" | "all";

/** The keys written in `text`, and the words left. A key that does not count yet stays in the text with `complete`; else it is left out. */
export function readKeys(text: string, count: Count): { keys: GraphKey[]; words: string } {
  const keys: GraphKey[] = [];
  const words = text.replace(WRITTEN, (whole: string, before: string, name: string, quoted: string | undefined, closed: string | undefined, plain: string | undefined, at: number) => {
    const key = name.toLowerCase() as GraphKeyName;
    const typed = (quoted ?? plain ?? "").trim();
    const value = key === "outcome" ? (verdictOf(typed) ?? "") : typed;
    const ended = closed === '"' || (quoted === undefined && at + whole.length < text.length) || key === "outcome" || (key === "session-id" && FULL_ID.test(value));
    if (value !== "" && (ended || count === "all" || (count === "live" && key === "session-name"))) keys.push({ key, value });
    else if (count === "complete") return whole;
    return before;
  });
  return { keys, words };
}

/** Two keys of a kind cannot stand together: one session or one name, and one outcome. */
export const sameKind = (a: GraphKeyName, b: GraphKeyName): boolean => (a === "outcome") === (b === "outcome");
export const joined = (keys: readonly GraphKey[], more: readonly GraphKey[]): GraphKey[] => more.reduce<GraphKey[]>((all, one) => [...all.filter(({ key }) => !sameKind(key, one.key)), one], [...keys]);
export const sameKeys = (a: readonly GraphKey[], b: readonly GraphKey[]): boolean => a.length === b.length && a.every(({ key, value }) => b.some((one) => one.key === key && one.value === value));

export interface Asked {
  keys: GraphKey[];
  words: string;
}
/** What a search asks for: its keys, with the one that is being typed, and its words. */
export function askedOf({ query, keys }: { query: string; keys: readonly GraphKey[] }): Asked {
  const now = readKeys(query, "live");
  // "session-na" is on its way to a key, and no word.
  return { keys: joined(keys, now.keys), words: now.words.replace(/(^|\s)session-(?:n|na|nam|name|i|id)?$/i, "").trim().replace(/\s{2,}/g, " ") };
}
export function keyParams({ keys, words }: Asked): Pick<GraphSearchParams, "text" | "session" | "sessionName" | "outcome"> {
  const of = (name: GraphKeyName): string | undefined => keys.find(({ key }) => key === name)?.value;
  const [session, sessionName, outcome] = [of("session-id"), of("session-name"), verdictOf(of("outcome") ?? "")];
  return { ...(words === "" ? {} : { text: words }), ...(session === undefined ? {} : { session }), ...(sessionName === undefined ? {} : { sessionName }), ...(outcome === undefined ? {} : { outcome }) };
}

/** What is typed at the end of the text: a key with a part of its value (`key` set), or a word. `before`: the text it stands after. */
export function typedAt(text: string): { before: string; word: string; key: GraphKeyName | null; part: string } {
  const [, whole, name, part] = LAST.exec(text) ?? [];
  if (whole !== undefined && name !== undefined) return { before: text.slice(0, text.length - whole.length), word: whole, key: name.toLowerCase() as GraphKeyName, part: (part ?? "").trim() };
  const word = /\S*$/.exec(text)?.[0] ?? "";
  return { before: text.slice(0, text.length - word.length), word, key: null, part: "" };
}

/** As it is written in the field. */
export const written = ({ key, value }: GraphKey): string => `${key}:${/\s/.test(value) ? `"${value}"` : value}`;
