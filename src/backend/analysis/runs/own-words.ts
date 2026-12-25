// Which words of a text are the user's own. Much that stands under their name is not: a draft of an agent's they took as it was, a paste, an
// option they picked. The app tells what it can by itself, and an agent that says otherwise is refused with the reason.
//
// - **What an agent said before is the agent's.** A draft the user changed holds both: only what is not in an agent's text word for word counts, or a
//   place whose change is shown by the agent's words that stood there (`draft`).
// - **A paste that no agent said** may be anybody's. It counts when the analysing agent names it (`own`), which it does by what is said around it.

import type { Entry, MessagePart } from "../../../shared/analysis.ts";
import { wordsIn } from "../facts.ts";
import { RUN, runsOf } from "../likeness.ts";
import { placeIn, plain, quoteParts } from "./quotes.ts";

const CONTEXT_MAX = 500;
/** So few words may be the same by chance. */
const CHANCE = RUN - 1;

export interface OwnPlace {
  line: number;
  at: string | null;
  /** What stands around the quote, as it was written. */
  context: string;
}
export type Whose = { ok: true; place: OwnPlace } | { ok: false; problem: string };

export type Script = "latin" | "cyrillic" | "other";
export interface DayWords {
  day: string | null;
  script: Script;
  words: number;
}

export interface OwnWords {
  /** Whose words a quote is; `near`: the line the agent named; `draft`: an agent's words that stood there. */
  quote(quote: string, options: { near?: number | undefined; draft?: string | undefined }): Whose;
  /** Why a line cannot be named as a paste of the user's own; `null`: it can. */
  notPasted(line: number): string | null;
  /** How many words of the user's own there are, by day and script. */
  words(): DayWords[];
}

const isAgents = ({ author }: Entry): boolean => author === "agent" || author === "sub-agent" || author === "session";
const isPaste = ({ as, like }: MessagePart): boolean => as === "pasted" && like === undefined;

/** The surroundings of the character at about `share` of the text. */
function around(text: string, share: number): string {
  const whole = text.trim();
  if (whole.length <= CONTEXT_MAX) return whole;
  const middle = Math.round(share * whole.length);
  const from = Math.max(0, Math.min(middle - CONTEXT_MAX / 2, whole.length - CONTEXT_MAX));
  const cut = whole.slice(from, from + CONTEXT_MAX);
  return `${from === 0 ? "" : "…"}${from === 0 ? cut : cut.replace(/^\S*\s/, "")}${from + CONTEXT_MAX >= whole.length ? "" : "…"}`;
}

/** `entries`: all that was said up to the end of a piece, which begins at the line `from`; `own`: the lines whose pastes are the user's own. */
export function ownWords(entries: readonly Entry[], from: number, own: ReadonlySet<number>): OwnWords {
  const agents = entries.filter(isAgents).map(({ line, text }) => ({ line, text: plain(text) }));
  const mine = entries.filter(({ author, line, read }) => author === "user" && line >= from && read !== true);
  const parts = mine.flatMap((entry) => (entry.parts ?? []).map((part) => ({ entry, part, text: plain(part.text) })));

  return {
    quote(quote, { near, draft }) {
      const wanted = quoteParts(quote);
      if (wanted.length === 0) return { ok: false, problem: "has an empty quote" };
      const saidBefore = (line: number): number | undefined => agents.find((agent) => agent.line < line && placeIn(agent.text, wanted) !== -1)?.line;
      const wrong = ({ entry, part }: (typeof parts)[number]): string | null => {
        const { line } = entry;
        if (part.as === "chosen") return `quotes what the user picked from what was offered (L${line}), which they did not write`;
        if (part.like?.how === "same") return `quotes a text at L${line} that the user repeats as an agent said it at L${part.like.line}: these are not the user's words`;
        if (isPaste(part) && !own.has(line)) return `quotes a paste at L${line}, which may be anybody's words. If what is said around it shows that the user wrote it, name the line in own, and why; else leave the find out`;
        if (draft !== undefined) {
          const words = quoteParts(draft);
          if (words.length === 0 || !agents.some((agent) => agent.line < line && placeIn(agent.text, words) !== -1)) return "has a draft that no agent said before: copy it word for word from the agent's text";
          return placeIn(plain(entry.text), words) === -1 ? null : `has a draft that still stands in the user's text at L${line}: nothing was changed there`;
        }
        const said = part.like === undefined && wordsIn(quote) <= CHANCE ? undefined : saidBefore(line);
        return said === undefined ? null : `quotes words that an agent said at L${said}: of a draft only what the user changed counts. Quote that, or give draft, the agent's words that stood there`;
      };
      const places = parts.filter(({ text }) => placeIn(text, wanted) !== -1).sort((a, b) => Number(b.entry.line === near) - Number(a.entry.line === near));
      const reasons = places.map(wrong);
      const right = places[reasons.indexOf(null)];
      if (right !== undefined) {
        const { entry, part, text } = right;
        return { ok: true, place: { line: entry.line, at: entry.at, context: around(part.text, placeIn(text, wanted) / Math.max(1, text.length)) } };
      }
      const [reason] = reasons;
      if (reason != null) return { ok: false, problem: reason };
      const other = entries.find((entry) => placeIn(plain(entry.text), wanted) !== -1);
      if (other === undefined) return { ok: false, problem: "has a quote that is not in the text: copy it word for word from one message or paragraph, and write … where you leave something out" };
      if (other.author === "app") return { ok: false, problem: `quotes a text of an app (L${other.line}), not the user's words` };
      if (other.author !== "user") return { ok: false, problem: `quotes an agent (L${other.line}), not the user` };
      return { ok: false, problem: other.line < from || other.read === true ? `quotes what was read before (L${other.line})` : `has a quote that goes over the parts of a message at L${other.line}: copy it from one of them` };
    },

    notPasted: (line) => (parts.some(({ entry, part }) => entry.line === line && isPaste(part)) ? null : `there is no paste at L${line} whose author is not known`),

    words() {
      const counted = new Map<string, DayWords>();
      /** Runs of words an agent said so far. */
      const said = new Set<string>();
      for (const entry of entries) {
        if (isAgents(entry)) for (const run of runsOf(entry.text)) said.add(run);
        if (entry.author !== "user" || entry.line < from || entry.read === true || entry.via === "shell") continue;
        for (const part of entry.parts ?? []) {
          if (part.as === "chosen" || part.like?.how === "same" || (isPaste(part) && !own.has(entry.line))) continue;
          for (const sentence of part.text.split(/(?<=[.!?…])\s+|\n+/)) {
            const runs = [...runsOf(sentence)];
            if (runs.length > 0 && runs.every((run) => said.has(run))) continue;
            for (const word of sentence.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []) {
              const script: Script = /\p{Script=Latin}/u.test(word) ? "latin" : /\p{Script=Cyrillic}/u.test(word) ? "cyrillic" : "other";
              const day = entry.at === null ? null : new Date(entry.at).toISOString().slice(0, 10);
              const key = `${day ?? ""} ${script}`;
              const held = counted.get(key) ?? { day, script, words: 0 };
              held.words += 1;
              counted.set(key, held);
            }
          }
        }
      }
      return [...counted.values()];
    },
  };
}
