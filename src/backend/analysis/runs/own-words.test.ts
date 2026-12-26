// Whose words a quote is, and how many words are the user's own.

import { describe, expect, it } from "vitest";

import type { Entry } from "../../../shared/analysis.ts";
import { claude, entries, type Rec } from "../test-transcripts.ts";
import { ownWords, type OwnWords } from "./own-words.ts";

const { typed, says } = claude;
const DRAFT = "Dear Nora, I would be delighted to discuss the schedule of the quiz with you at your earliest convenience. Kind regards, Sam";
const paste = (text: string): string => `<pasted_content id="1">\n${text}\n</pasted_content id="1">`;

async function over(records: readonly Rec[], { from = 1, own = [] as number[] } = {}): Promise<OwnWords> {
  return ownWords(await entries(records), from, new Set(own));
}
const problem = (words: OwnWords, quote: string, options: Parameters<OwnWords["quote"]>[1] = {}): string => {
  const whose = words.quote(quote, options);
  return whose.ok ? "" : whose.problem;
};

describe("a quote", () => {
  it("is found in what the user wrote, however it is spaced, at the line that is named, with what stands around it", async () => {
    const words = await over([typed("He go to school.\nAnd he go home."), says("Fine."), typed("Again: he go to school.")]);
    expect(words.quote("he  go to School", {})).toEqual({ ok: true, place: { line: 1, at: "2026-11-20T09:01:00.000Z", context: "He go to school.\nAnd he go home." } });
    expect(words.quote("he go to school", { near: 3 })).toMatchObject({ place: { line: 3 } });
    expect(words.quote("he go … home", {})).toMatchObject({ ok: true });
  });

  it("is refused with the reason when it is not the user's", async () => {
    const words = await over([typed("Write to Nora, please"), says(DRAFT), typed(paste(DRAFT)), typed(paste("Somebody wrote this long ago and it have a mistake.")), typed("ok")]);
    expect(problem(words, "Nobody said it")).toContain("not in the text");
    expect(problem(words, "Kind regards, Sam")).toContain("the user repeats as an agent said it at L2");
    expect(problem(words, "it have a mistake")).toContain("a paste at L4, which may be anybody's words");
    expect(problem(await over([typed("Hi"), says("Hello, how can I help?")]), "how can I help")).toContain("quotes an agent (L2)");
    expect(problem(await over([typed("He go home"), says("Fine."), typed("ok")], { from: 3 }), "he go home")).toContain("was read before (L1)");
  });

  it("of a paste counts when the agent says whose it is", async () => {
    const records = [typed(paste("I wrote this long ago and it have a mistake."))];
    const words = await over(records, { own: [1] });
    expect(words.quote("it have a mistake", {})).toMatchObject({ ok: true });
    expect(words.notPasted(1)).toBeNull();
    expect(words.notPasted(2)).toContain("no paste at L2");
  });

  it("of a changed draft counts only where it was changed, or with the agent's words that stood there", async () => {
    const changed = DRAFT.replace("I would be delighted to discuss", "let's talk about").replace("Kind regards, ", "");
    const words = await over([typed("Write to Nora, please"), says(DRAFT), typed(changed)]);
    expect(words.quote("let's talk about the schedule", {})).toMatchObject({ ok: true, place: { line: 3 } });
    expect(problem(words, "at your earliest convenience")).toContain("an agent said at L2");
    expect(words.quote("Sam", { draft: "Kind regards" })).toMatchObject({ ok: true });
    expect(problem(words, "Sam", { draft: "Warm regards" })).toContain("no agent said before");
    expect(problem(words, "Sam", { draft: "Dear Nora" })).toContain("still stands in the user's text");
  });

  it("said by an agent before is the agent's in a short text too, but a few words may be the same by chance", async () => {
    const words = await over([says("We could move the release to Friday morning."), typed("Yes: move the release to Friday morning.")]);
    expect(problem(words, "move the release to Friday morning")).toContain("an agent said at L1");
    expect(words.quote("the release", {})).toMatchObject({ ok: true });
  });
});

describe("the words", () => {
  it("are what the user wrote themselves, by day and script: no draft, no unknown paste, no app's text", async () => {
    const changed = DRAFT.replace("Dear Nora, I", "Nora, hello from the lake. I").replace(" at your earliest convenience.", ".");
    const records = [typed("Write to Nora"), says(DRAFT), typed(paste(DRAFT)), typed(changed), typed(paste("Whose words are these six ones?")), typed("Привет, Nora 5")];
    const words = (await over(records)).words();
    expect(words.find(({ script }) => script === "cyrillic")).toEqual({ day: "2026-11-20", script: "cyrillic", words: 1 });
    // "Write to Nora", "Nora, hello from the lake.", the sentence that was cut, "Nora".
    const draftSentence = "I would be delighted to discuss the schedule of the quiz with you.".split(" ").length;
    expect(words.find(({ script }) => script === "latin")?.words).toBeGreaterThanOrEqual(3 + 5 + 1);
    expect(words.find(({ script }) => script === "latin")?.words).toBeLessThanOrEqual(3 + 5 + 1 + draftSentence + 2);
    expect((await over(records, { own: [5] })).words().find(({ script }) => script === "latin")?.words).toBe((words.find(({ script }) => script === "latin")?.words ?? 0) + 6);
  });

  it("leave out what was read before", () => {
    const entry = (line: number, read?: true): Entry => ({ kind: "message", author: "user", line, through: line, at: null, text: "One two three", parts: [{ as: "typed", text: "One two three" }], ...(read ? { read } : {}) });
    expect(ownWords([entry(1), entry(2, true), entry(3)], 2, new Set()).words()).toEqual([{ day: null, script: "latin", words: 3 }]);
  });
});
