// What a message of the user's is made of: the words typed, and what was pasted. Claude Code puts a long paste in `<pasted_content>`
// tags; a short one looks like typed text. A typed paragraph that says again what an agent said is labelled so (`likeness.ts`), and stays.

import type { MessagePart } from "../../shared/analysis.ts";
import type { SaidBefore } from "./likeness.ts";

const PASTE_RE = /<pasted_content(?: id="([^"]*)")?>\n?([\s\S]*?)\n?<\/pasted_content(?: id="\1")?>/g;

/** True for a message that is one paste and nothing else. */
export function isOnePaste(text: string): boolean {
  const [first, ...more] = text.trim().matchAll(PASTE_RE);
  return first !== undefined && more.length === 0 && first[0].length === text.trim().length;
}

function part(as: MessagePart["as"], text: string, before: SaidBefore): MessagePart {
  const like = before.like(text);
  return like === undefined ? { as, text } : { as, text, like };
}

/** Typed text, its paragraphs apart only where one is like an agent's. */
function typedParts(text: string, before: SaidBefore): MessagePart[] {
  const parts: MessagePart[] = [];
  for (const paragraph of text.split(/\n[^\S\n]*\n/)) {
    if (paragraph.trim() === "") continue;
    const next = part("typed", paragraph.trimEnd(), before);
    const last = parts.at(-1);
    if (last !== undefined && last.like?.line === next.like?.line && last.like?.how === next.like?.how) last.text += `\n\n${next.text}`;
    else parts.push(next);
  }
  return parts;
}

export function messageParts(text: string, before: SaidBefore): MessagePart[] {
  const parts: MessagePart[] = [];
  let at = 0;
  for (const match of text.matchAll(PASTE_RE)) {
    parts.push(...typedParts(text.slice(at, match.index).trim(), before));
    if ((match[2] ?? "").trim() !== "") parts.push(part("pasted", match[2] ?? "", before));
    at = match.index + match[0].length;
  }
  parts.push(...typedParts(text.slice(at).trim(), before));
  return parts;
}

export const partsText = (parts: readonly MessagePart[]): string => parts.map(({ text }) => text).join("\n\n");
