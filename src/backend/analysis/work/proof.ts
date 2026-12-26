// The proof an agent gives with what it saw, held to the sessions: a quote stands in the conversation, a number is the one the app counted.

import type { SessionFacts } from "../../../shared/analysis.ts";
import type { Proof } from "../../../shared/suggestions.ts";
import { isObject } from "../graph/shape.ts";
import { quoteFinder } from "../runs/quotes.ts";
import { isRounded, numberIn, numbersAt } from "./numbers.ts";

const QUOTE_MOST = 600;
const PROOF_KEYS = ["session", "quote", "line", "number", "value", "subAgent"];

export interface ProofOptions {
  /** The sessions proof may come from. */
  known: ReadonlySet<string>;
  /** The whole prepared text of a session; `null`: it cannot be read. */
  text: (session: string) => Promise<string | null>;
  /** Its facts, or why there are none. */
  facts: (session: string) => Promise<SessionFacts | string>;
}

export function onlyKeys(value: Record<string, unknown>, keys: readonly string[], at: string, problems: string[]): void {
  for (const key of Object.keys(value)) if (!keys.includes(key)) problems.push(`${at} has an unknown key ${JSON.stringify(key)}; it takes ${keys.join(", ")}`);
}

/** Whose words stand at a line of a prepared text. */
function speakerAt(text: string, line: number): "user" | "agent" | "other" {
  const [, who] = new RegExp(`^L${line}(?: [\\d:]+)?(?: \\[[^\\]]*\\])? (USER|AGENT)\\b`, "m").exec(text) ?? [];
  return who === "USER" ? "user" : who === "AGENT" ? "agent" : "other";
}

const words = (quote: string): string => quote.toLowerCase().replace(/\s+/g, " ").trim();
/** Whether two prove the same thing by the same place. */
export const isSameProof = (a: Proof, b: Proof): boolean =>
  a.session === b.session && (a.kind === "quote" ? b.kind === "quote" && a.line === b.line && words(a.quote) === words(b.quote) : b.kind === "number" && a.number === b.number && a.line === b.line && a.subAgent === b.subAgent);

/** Reads the `proof` of what stands at `at`; what is wrong with it goes to `problems`. */
export function proofReader({ known, text, facts }: ProofOptions, problems: string[]): (given: unknown, at: string) => Promise<Proof[]> {
  const one = async (value: unknown, at: string): Promise<Proof | string> => {
    if (!isObject(value)) return "is not an object";
    onlyKeys(value, PROOF_KEYS, at, problems);
    const { session, quote, number, value: given, line, subAgent } = value;
    if (line !== undefined && !Number.isSafeInteger(line)) return "has a line that is not a number";
    if (typeof session !== "string" || !known.has(session)) return `needs session, the whole id of one that became Done since the app analyses; it has ${JSON.stringify(session ?? null)}`;
    const near = typeof line === "number" ? line : null;
    if ((quote === undefined) === (number === undefined)) return "has either a quote, or a number with its value";
    if (subAgent !== undefined && (typeof subAgent !== "string" || quote !== undefined || near !== null)) return "has subAgent: it is the id of one, with a number and without a line";
    if (quote !== undefined) {
      if (typeof quote !== "string" || quote.trim() === "" || quote.length > QUOTE_MOST) return `has a quote that is empty or longer than ${QUOTE_MOST} characters`;
      const said = await text(session);
      if (said === null) return `cannot be checked: the conversation of ${session} cannot be read`;
      const found = quoteFinder(said)(quote, near ?? undefined);
      if (found === null) return "has a quote that is not in the session: copy it word for word from one entry, and write … where you leave something out";
      return { kind: "quote", session, quote: quote.trim(), line: found.line, saidAt: found.at, by: speakerAt(said, found.line) };
    }
    if (typeof number !== "string" || typeof given !== "number") return "needs number, a name, and value, what it was";
    const counted = await facts(session);
    if (typeof counted === "string") return `cannot be checked: ${counted}`;
    const place = { line: near, ...(subAgent === undefined ? {} : { subAgent: subAgent as string }) };
    const actual = numberIn(counted, number, place);
    const where = subAgent !== undefined ? ` of the sub-agent ${JSON.stringify(subAgent)}` : near === null ? "" : ` at line ${near}`;
    if (actual === null) {
      const names = Object.keys(numbersAt(counted, place));
      return `names the number ${JSON.stringify(number)}${where}, and the app has none of that name there${names.length === 0 ? "" : `; it has ${names.join(", ")}`}`;
    }
    if (!isRounded(given, actual)) return `says ${number} is ${given}${where}, and it is ${actual}`;
    return { kind: "number", session, number, value: actual, ...place };
  };

  return async (given, at) => {
    if (!Array.isArray(given) || given.length === 0) {
      problems.push(`${at} needs proof, a list with a quote or a number at least`);
      return [];
    }
    const proof: Proof[] = [];
    for (const [i, value] of (given as unknown[]).entries()) {
      const checked = await one(value, `${at}.proof[${i}]`);
      if (typeof checked === "string") problems.push(`${at}.proof[${i}] ${checked}`);
      else proof.push(checked);
    }
    return proof;
  };
}
