// The language stream: what a native speaker would have written another way, and the user's own style, with the situation. One step: an agent
// reads both sides of a conversation, or a document, and hands in finds. The app checks what rules can tell: that a quote is the user's own words
// (`own-words.ts`), and that each find says all that it must. Whether it is true, nobody checks but the user, who may mark it as wrong.

import type { DatabaseSync } from "node:sqlite";

import type { Entry } from "../../../shared/analysis.ts";
import type { SourceKind } from "../../../shared/analysis-runs.ts";
import { DRAFT_CHANGES, LANGUAGE_TYPES, type DraftChange, type LanguageType } from "../../../shared/language.ts";
import { isObject } from "../graph/shape.ts";
import { IN_LAST_READING } from "./again.ts";
import { READ_TOKENS } from "./packing.ts";
import { ownWords, type OwnPlace } from "./own-words.ts";
import { plain } from "./quotes.ts";
import { rows, run as execute } from "./rows.ts";
import type { Counts, Material, PieceRow, SourceDef, StreamDef } from "./streams.ts";

/** The most finds of one piece: the most telling ones. */
export const FINDS_MAX = 40;
const ALSO_MAX = 20;
const HABITS_TOLD = 100;
const MAX = { quote: 1000, finding: 1000, situation: 300, habit: 80, draft: 1000 } as const;
/** What a find may have. */
export const FIND_KEYS = ["type", "language", "quote", "line", "finding", "situation", "habit", "also", "draft", "change"];

export interface LanguageOptions {
  sources: readonly SourceDef[];
  /** All that was said in the source of a piece, up to the piece's end. */
  said: (piece: PieceRow) => Promise<Entry[]>;
  /** What is known of the source: where it was written, for whom. */
  about: (piece: PieceRow) => Promise<Material>;
}

interface Found {
  type: LanguageType;
  language: string;
  quote: string;
  finding: string;
  situation: string | null;
  habit: string | null;
  draft: string | null;
  change: DraftChange | null;
  place: OwnPlace;
  also: { quote: string; line: number }[];
}

const shown = (value: unknown): string => (value === undefined ? "none" : JSON.stringify(value).slice(0, 100));

/** The agents' texts from before a piece that the user changed in it, as they were: without them nobody could tell what was changed. */
function draftsBefore(entries: readonly Entry[], from: number): Record<string, string> {
  const lines = new Set(entries.flatMap(({ line, parts }) => (line < from ? [] : (parts ?? []).flatMap(({ like }) => (like?.how === "changed" && like.line < from ? [like.line] : [])))));
  const drafts = entries.filter(({ line, author }) => lines.has(line) && author !== "user").map(({ line, text }) => `L${line} AGENT: ${text.replaceAll("\n", "\n ")}\n`);
  return drafts.length === 0 ? {} : { "drafts.txt": drafts.join("") };
}

export function languageStream({ sources, said, about }: LanguageOptions): StreamDef {
  return {
    stream: "language",
    sources,
    steps: [
      {
        step: "language",
        skill: "analysis-language",
        most: READ_TOKENS,

        async material(context) {
          const habits = context.database.use((db) => rows(db, "SELECT habit, type, count(*) AS finds FROM language_finds WHERE habit IS NOT NULL GROUP BY habit, type ORDER BY finds DESC, habit LIMIT ?", HABITS_TOLD));
          return {
            material: { ...(await about(context.piece)), atMost: FINDS_MAX, habits: habits.map(({ habit, type, finds }) => ({ habit: String(habit), type: String(type), finds: Number(finds) })) },
            files: { "text.txt": await context.text(), ...draftsBefore(await said(context.piece), context.piece.from) },
          };
        },

        async accept({ piece, now }, result) {
          if (!isObject(result) || !Array.isArray(result.finds)) return { ok: false, problems: ['The result is {"finds": [...], "own": [...]}; with nothing found, finds is an empty list'] };
          const problems: string[] = [];
          for (const key of Object.keys(result)) if (key !== "finds" && key !== "own") problems.push(`The result has an unknown key ${JSON.stringify(key)}; it takes finds, own`);
          if (result.finds.length > FINDS_MAX) problems.push(`There are ${result.finds.length} finds: hand in at most ${FINDS_MAX}, the most telling ones`);

          const pastes = result.own ?? [];
          const own = new Set<number>();
          if (!Array.isArray(pastes)) problems.push('own is a list of {"line": 12, "why": "..."}');
          else {
            for (const [i, paste] of (pastes as unknown[]).entries()) {
              if (!isObject(paste) || typeof paste.line !== "number" || typeof paste.why !== "string" || paste.why.trim() === "") problems.push(`own[${i}] needs line, where the paste is, and why it is the user's own`);
              else own.add(paste.line);
            }
          }
          const words = ownWords(await said(piece), piece.from, own);
          for (const line of own) {
            const why = words.notPasted(line);
            if (why !== null) problems.push(`own names L${line}, but ${why}`);
          }

          const found: Found[] = [];
          const seen = new Set<string>();
          for (const [i, value] of (result.finds as unknown[]).entries()) {
            const at = `finds[${i}]`;
            const wrong = (problem: string): void => void problems.push(`${at} ${problem}`);
            if (!isObject(value)) {
              wrong("is not an object");
              continue;
            }
            for (const key of Object.keys(value)) if (!FIND_KEYS.includes(key)) wrong(`has an unknown key ${JSON.stringify(key)}; it takes ${FIND_KEYS.join(", ")}`);
            const text = (key: keyof typeof MAX, need: string | null): string | null => {
              const given = value[key];
              if (given === undefined || given === null || (typeof given === "string" && given.trim() === "")) {
                if (need !== null) wrong(`needs ${key}, ${need}`);
                return null;
              }
              if (typeof given !== "string" || given.length > MAX[key]) {
                wrong(`has ${key} that is not a text of at most ${MAX[key]} characters`);
                return null;
              }
              return given.trim();
            };
            const type = LANGUAGE_TYPES.find((one) => one === value.type);
            if (type === undefined) wrong(`needs type, one of ${LANGUAGE_TYPES.join(", ")}; it has ${shown(value.type)}`);
            const { language, line, change } = value;
            if (typeof language !== "string" || !/^[a-z]{2,3}$/.test(language)) wrong(`needs language, the quote's, as "en"; it has ${shown(language)}`);
            if (line !== undefined && !Number.isSafeInteger(line)) wrong("has a line that is not a number");
            const near = typeof line === "number" ? line : undefined;
            const quote = text("quote", "the user's words");
            const finding = text("finding", type === "style" ? "the pattern" : "the better wording");
            const situation = text("situation", type === "style" ? "for whom it was, in what relation and to what purpose: a style is only true of a situation" : null);
            const habit = text("habit", null);
            const draft = text("draft", null);
            const changed = DRAFT_CHANGES.find((one) => one === change);
            if (draft !== null && changed === undefined) wrong(`needs change, what the user's words are beside the draft: one of ${DRAFT_CHANGES.join(", ")}; it has ${shown(change)}`);
            if (value.draft === undefined && change !== undefined) wrong("has change, which only goes with draft");
            if (type !== undefined && type !== "style" && quote !== null && finding !== null && plain(quote) === plain(finding)) wrong("has a finding that says the same as its quote: capitals, spaces and the shape of a dash or a quotation mark are no finds");

            const whose = quote === null ? null : words.quote(quote, { near, draft: draft ?? undefined });
            if (whose?.ok === false) wrong(whose.problem);
            const also: Found["also"] = [];
            if (value.also !== undefined && (!Array.isArray(value.also) || value.also.length > ALSO_MAX || !value.also.every((one) => typeof one === "string"))) wrong(`has also: a list of at most ${ALSO_MAX} more quotes with the same`);
            else {
              for (const [n, other] of ((value.also ?? []) as string[]).entries()) {
                const its = words.quote(other, {});
                if (!its.ok) wrong(`also[${n}] ${its.problem}`);
                else also.push({ quote: other.trim(), line: its.place.line });
              }
            }
            if (quote === null || type === undefined) continue;
            const key = `${type} ${plain(quote)}`;
            if (seen.has(key)) wrong("says the same type of the same quote as one before it; where it is there more often, use also");
            seen.add(key);
            if (whose?.ok === true && finding !== null && typeof language === "string") found.push({ type, language, quote, finding, situation, habit, draft, change: changed ?? null, place: whose.place, also });
          }
          if (problems.length > 0) return { ok: false, problems };

          return {
            ok: true,
            value: {
              told: { finds: found.length },
              keep(db) {
                for (const one of found) {
                  execute(
                    db,
                    `INSERT INTO language_finds (piece, source_kind, source_id, line, said_at, type, language, quote, context, finding, situation, habit, also, draft, draft_change, found_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    piece.id, piece.source.kind, piece.source.id, one.place.line, one.place.at, one.type, one.language, one.quote, one.place.context, one.finding, one.situation, one.habit, JSON.stringify(one.also), one.draft, one.change, now.toISOString(),
                  );
                }
                for (const { day, script, words: count } of words.words()) execute(db, "INSERT INTO language_words (piece, day, script, words) VALUES (?, ?, ?, ?)", piece.id, day, script, count);
              },
            },
          };
        },
      },
    ],
    counts(db: DatabaseSync, kind: SourceKind): Counts {
      const found = rows(db, `SELECT l.source_id AS id, count(*) AS finds FROM language_finds l JOIN pieces p ON p.id = l.piece AND ${IN_LAST_READING} WHERE l.source_kind = ? GROUP BY l.source_id`, kind);
      return new Map(found.map(({ id, finds }) => [String(id), { finds: Number(finds) }]));
    },
  };
}
