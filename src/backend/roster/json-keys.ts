// Setting and removing string keys of a JSON object file in place (`settings.json`'s `model`, and the
// levels inside its `modelSettings`): only the named keys' text changes. Every other key, the key order,
// the indentation, the spacing around `:` and the text after the closing brace (a trailing newline)
// stay as they were. A key is set where it stands; a new key goes after the last one, laid out like
// it (on its own line at its indentation, or inline); a removed key takes its separating comma with it.
//
// A path reaches into nested objects: the ones missing on the way are made, in the file's own
// indentation, and the ones its removal empties go with it.

/** Each key to set (a string) or remove (`null`). */
export type JsonKeyChanges = Readonly<Record<string, string | null>>;

interface Member {
  key: string;
  /** Where the member's key string starts. */
  keyStart: number;
  /** The text between the key and its value: `": "`, `":"`. */
  colon: string;
  valueStart: number;
  valueEnd: number;
}

interface TopObject {
  open: number;
  close: number;
  members: Member[];
}

const WS = /[ \t\n\r]/;

function skipWs(text: string, at: number): number {
  let i = at;
  while (i < text.length && WS.test(text.charAt(i))) i++;
  return i;
}

/** The end of the string literal starting at `at` (just past its closing quote). */
function stringEnd(text: string, at: number): number {
  let i = at + 1;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === "\\") i += 2;
    else if (ch === '"') return i + 1;
    else i++;
  }
  throw new Error("an unterminated string");
}

/** The end of the JSON value starting at `at`. */
function valueEnd(text: string, at: number): number {
  const ch = text.charAt(at);
  if (ch === '"') return stringEnd(text, at);
  if (ch === "{" || ch === "[") {
    let depth = 0;
    let i = at;
    while (i < text.length) {
      const c = text.charAt(i);
      if (c === '"') {
        i = stringEnd(text, i);
        continue;
      }
      if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
    throw new Error("an unclosed object or array");
  }
  let i = at;
  while (i < text.length && !/[,}\]\s]/.test(text.charAt(i))) i++;
  return i;
}

/** The top-level object's members, with where each one's parts stand. `text` is valid JSON whose value is an object. */
function topObject(text: string): TopObject {
  const open = skipWs(text, 0);
  const members: Member[] = [];
  let i = skipWs(text, open + 1);
  if (text.charAt(i) === "}") return { open, close: i, members };
  for (;;) {
    const keyStart = i;
    const keyEnd = stringEnd(text, keyStart);
    const key = JSON.parse(text.slice(keyStart, keyEnd)) as string;
    const valueStart = skipWs(text, text.indexOf(":", keyEnd) + 1);
    const end = valueEnd(text, valueStart);
    members.push({ key, keyStart, colon: text.slice(keyEnd, valueStart), valueStart, valueEnd: end });
    i = skipWs(text, end);
    if (text.charAt(i) === "}") return { open, close: i, members };
    i = skipWs(text, i + 1);
  }
}

/** Why `text` cannot be edited as a JSON object, or `null` when it can. */
export function jsonObjectProblem(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (err) {
    return `it is not valid JSON (${err instanceof Error ? err.message : String(err)})`;
  }
  return typeof value === "object" && value !== null && !Array.isArray(value) ? null : "it is not a JSON object";
}

/** `text` (a JSON object: `jsonObjectProblem` is `null`) with `changes` applied, every other byte kept. */
export function editJsonKeys(text: string, changes: JsonKeyChanges): string {
  let out = text;
  for (const [key, value] of Object.entries(changes)) out = value === null ? removeKey(out, key) : setKey(out, key, value);
  return out;
}

/** How a new member is laid out where no sibling shows it. */
interface Layout {
  /** The line break and indentation before a member of this object; `null`: inline. */
  lead: string | null;
  /** One more step of indentation. */
  unit: string;
  colon: string;
}

const TOP: Layout = { lead: "\n  ", unit: "  ", colon: ": " };

/** The text between a member and the comma or brace before it. */
function leadOf(text: string, { open, members }: TopObject, index: number): string {
  const before = members[index - 1];
  return text.slice(before === undefined ? open + 1 : text.indexOf(",", before.valueEnd) + 1, (members[index] as Member).keyStart);
}

/** The layout inside the object that the member led by `lead` holds. */
function nested(lead: string, unit: string, colon: string): Layout {
  const line = /\r?\n[ \t]*$/.exec(lead)?.[0];
  return { lead: line === undefined ? null : line + unit, unit, colon };
}

/** The file's own layout, told from its top-level object. */
function layoutOf(text: string): Layout {
  const top = topObject(text);
  const last = top.members.at(-1);
  if (last === undefined) return TOP;
  const lead = leadOf(text, top, top.members.length - 1);
  return { lead: lead.includes("\n") ? lead : null, unit: /[ \t]*$/.exec(lead)?.[0] ?? "", colon: last.colon };
}

/** An object holding just `path` with `value` at its end, as text. */
function objectText(path: readonly string[], value: string, at: Layout): string {
  const [key, ...rest] = path;
  if (key === undefined) return JSON.stringify(value);
  const member = `${JSON.stringify(key)}${at.colon}${objectText(rest, value, nested(at.lead ?? "", at.unit, at.colon))}`;
  return `{${at.lead ?? ""}${member}${outdent(at)}}`;
}

/** What precedes the closing brace of an object whose members are led by `at.lead`. */
const outdent = ({ lead, unit }: Layout): string => (lead === null ? "" : lead.slice(0, lead.length - unit.length));

function setKey(text: string, key: string, value: string): string {
  const literal = JSON.stringify(value);
  const held = topObject(text).members.filter((m) => m.key === key);
  if (held.length === 0) return addMember(text, key, () => literal, TOP);
  // Every copy of a repeated key gets the value, so the object reads the same whichever copy a reader takes.
  let out = text;
  for (const m of [...held].reverse()) out = out.slice(0, m.valueStart) + literal + out.slice(m.valueEnd);
  return out;
}

/** `text` with a member after the last one; `literal` gives its value for the layout inside it. */
function addMember(text: string, key: string, literal: (inside: Layout) => string, at: Layout): string {
  const top = topObject(text);
  const { open, close, members } = top;
  const last = members.at(-1);
  if (last === undefined) {
    const member = `${JSON.stringify(key)}${at.colon}${literal(nested(at.lead ?? "", at.unit, at.colon))}`;
    return `${text.slice(0, open + 1)}${at.lead ?? ""}${member}${outdent(at)}${text.slice(close)}`;
  }
  // Laid out like the last member: the same lead (a line break and indentation, or a space) and colon.
  const lead = leadOf(text, top, members.length - 1);
  return `${text.slice(0, last.valueEnd)},${lead}${JSON.stringify(key)}${last.colon}${literal(nested(lead, at.unit, last.colon))}${text.slice(last.valueEnd)}`;
}

/** `text` (a JSON object) with the string at `path` set, every other byte kept. Every value on the way
 *  that is there is an object. Of a repeated key on the way, the last copy is the one read and edited. */
export function setJsonPath(text: string, path: readonly string[], value: string): string {
  return setIn(text, path, value, layoutOf(text));
}

function setIn(text: string, path: readonly string[], value: string, at: Layout): string {
  const [key, ...rest] = path;
  if (key === undefined) return text;
  const top = topObject(text);
  const index = top.members.findLastIndex((m) => m.key === key);
  const held = top.members[index];
  if (held === undefined) return addMember(text, key, (inside) => objectText(rest, value, inside), at);
  if (rest.length === 0) return setKey(text, key, value);
  const inner = setIn(text.slice(held.valueStart, held.valueEnd), rest, value, nested(leadOf(text, top, index), at.unit, held.colon));
  return text.slice(0, held.valueStart) + inner + text.slice(held.valueEnd);
}

/** `text` (a JSON object) without the member at `path`, nor the objects on the way that this empties;
 *  one that was empty before, or a path that is not there, changes nothing. */
export function removeJsonPath(text: string, path: readonly string[]): string {
  const [key, ...rest] = path;
  if (key === undefined) return text;
  if (rest.length === 0) return removeKey(text, key);
  const held = topObject(text).members.findLast((m) => m.key === key);
  if (held === undefined) return text;
  const before = text.slice(held.valueStart, held.valueEnd);
  const inner = removeJsonPath(before, rest);
  if (inner === before) return text;
  if (topObject(inner).members.length === 0) return removeKey(text, key);
  return text.slice(0, held.valueStart) + inner + text.slice(held.valueEnd);
}

function removeKey(text: string, key: string): string {
  let out = text;
  for (;;) {
    const { open, close, members } = topObject(out);
    const index = members.findIndex((m) => m.key === key);
    if (index === -1) return out;
    const member = members[index] as Member;
    const next = members[index + 1];
    const previous = members[index - 1];
    if (next !== undefined) out = out.slice(0, member.keyStart) + out.slice(next.keyStart);
    else if (previous !== undefined) out = out.slice(0, previous.valueEnd) + out.slice(member.valueEnd);
    else out = out.slice(0, open + 1) + out.slice(close);
  }
}
