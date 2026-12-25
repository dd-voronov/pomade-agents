// What becomes of each kind of record of a Codex rollout.

import { describe, expect, it } from "vitest";

import { codex, entries, read, type Rec } from "./test-transcripts.ts";

const { typed, says, uses, result, item, event } = codex;
const provider = { provider: "codex" as const };
const told = async (records: readonly Rec[]): Promise<unknown[]> => (await entries(records, provider)).map(({ kind, author, text }) => [kind, author, text]);

describe("a Codex rollout", () => {
  it("has the user's message once, though two records have it, or only one does", async () => {
    expect(await told([...typed("Build the import"), says("On it.", "commentary"), says("Done."), ...typed("Build the import")])).toEqual([
      ["message", "user", "Build the import"],
      ["remark", "agent", "On it."],
      ["reply", "agent", "Done."],
      ["message", "user", "Build the import"],
    ]);
    expect(await told(typed("Go").slice(0, 1))).toEqual([["message", "user", "Go"]]);
    expect(await told(typed("Go").slice(1))).toEqual([["message", "user", "Go"]]);
  });

  it("has what Codex itself puts there in the facts, not in the text", async () => {
    const records = [
      { type: "session_meta", payload: { id: "x", base_instructions: { text: "You are Codex. ".repeat(10) } } },
      item({ type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /w\n\nBe brief." }] }),
      item({ type: "message", role: "developer", content: [{ type: "input_text", text: "<skills_instructions>\nmany\n</skills_instructions>" }] }),
    ];
    expect(await told(records)).toEqual([]);
    expect((await read(records, provider)).reading.loaded.map(({ what, name }) => [what, name])).toEqual([["instructions", "Codex's own"], ["skill list", "skills"], ["instructions", "/w"]]);
  });

  it("has tools in one line, with failures and refusals", async () => {
    expect(
      await told([
        uses("c1", "exec_command", { cmd: "npm test" }),
        result("c1", "Exit code: 1\nno such script"),
        item({ type: "custom_tool_call", call_id: "c2", name: "apply_patch", input: "*** Begin Patch\n*** Update File: src/cards.ts\n@@\n*** End Patch" }),
        item({ type: "custom_tool_call_output", call_id: "c2", output: "patch rejected by user" }),
        item({ type: "web_search_call", action: { type: "search", query: "quiz formats" } }),
      ]),
    ).toEqual([
      ["tools", "agent", "ran 1 command: npm test"],
      ["failure", "system", "Exit code: 1 no such script"],
      ["tools", "agent", "edited 1 file (cards.ts)"],
      ["refusal", "user", "apply_patch: cards.ts"],
      ["tools", "agent", "web search (quiz formats)"],
    ]);
  });

  it("has a dialog's questions and answers", async () => {
    const questions = [{ id: "q1", question: "Which colour?", options: [{ label: "Blue", description: "as the cards" }] }];
    const found = await entries([uses("c1", "request_user_input", { questions }), result("c1", JSON.stringify({ answers: { q1: { answers: ["Blue", "user_note: but dark"] } } }))], provider);
    expect(found).toMatchObject([
      { kind: "reply", name: "dialog", text: "Which colour?\n- Blue: as the cards" },
      { kind: "message", via: "dialog", parts: [{ as: "chosen", text: "Blue" }, { as: "typed", text: "but dark" }] },
    ]);
  });

  it("has interruptions, turns taken back, and one compaction for its two records", async () => {
    expect(await told([event({ type: "turn_aborted", reason: "interrupted" }), event({ type: "thread_rolled_back", num_turns: 2 }), { type: "compacted", payload: { message: "" } }, event({ type: "context_compacted" })])).toEqual([
      ["interruption", "user", ""],
      ["system", "system", "the user took back the last 2 turns: the agent does not have them any more"],
      ["compaction", "agent", ""],
    ]);
  });

  it("says that a sub-agent's message is encrypted, and gives one that is not", async () => {
    const from = (text: string): Rec => item({ type: "agent_message", author: "/root/cards", recipient: "/root", content: [{ type: "input_text", text }] });
    expect(await told([from("Message Type: MESSAGE\nPayload:\n"), from("Message Type: FINAL\nPayload:\nAll fine.")])).toEqual([
      ["session", "sub-agent", "(encrypted by Codex)"],
      ["report", "sub-agent", "All fine."],
    ]);
  });
});
