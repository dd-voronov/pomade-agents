// What becomes of each kind of record of a Claude Code transcript, and whose text it is.

import { describe, expect, it } from "vitest";

import { claude, entries, minute, read, textOf, type Rec } from "./test-transcripts.ts";

const { typed, says, uses, result, user, attached, compacted } = claude;
const DRAFT = "Dear team, the quiz import now takes a file of any size, checks every card first, and tells you which of them it left out and why.";
const paste = (text: string, id = "1"): string => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;

describe("the user's messages", () => {
  it("have their kind, author, time and place", async () => {
    expect(await entries([typed("Build the quiz import"), says("It works.")])).toEqual([
      { kind: "message", author: "user", via: "prompt", line: 1, through: 1, at: minute(1), text: "Build the quiz import", parts: [{ as: "typed", text: "Build the quiz import" }] },
      { kind: "reply", author: "agent", line: 2, through: 2, at: minute(2), text: "It works." },
    ]);
  });

  it("are kept whole, however long", async () => {
    const long = "Every word counts here. ".repeat(5000).trim();
    const [message, reply] = await entries([typed(long), says(long)]);
    expect(message?.text).toBe(long);
    expect(reply?.text).toBe(long);
  });

  it("are kept when typed while the agent worked", async () => {
    const queued = (origin: Rec | undefined, prompt = "Use the blue one"): Rec => attached({ type: "queued_command", commandMode: "prompt", prompt, ...(origin === undefined ? {} : { origin }) });
    const [first] = await entries([queued({ kind: "human" })]);
    expect(first).toMatchObject({ kind: "message", author: "user", via: "mid-turn", text: "Use the blue one" });
  });

  it("tell pastes from typing, and lose neither", async () => {
    const [message] = await entries([typed(`Look at this:\n${paste("Error: no such card")}\nWhat is it?`)]);
    expect(message?.parts).toEqual([
      { as: "typed", text: "Look at this:" },
      { as: "pasted", text: "Error: no such card" },
      { as: "typed", text: "What is it?" },
    ]);
  });

  it("label an agent's text that comes back, changed or not, and keep it whole", async () => {
    const edited = DRAFT.replace("Dear team, ", "Hi all! ").replace(" and why", "");
    const [, , same, changed, untagged] = await entries([typed("Write the news"), says(DRAFT), typed(paste(DRAFT)), typed(`Better so:\n${paste(edited)}`), typed(`Not this:\n\n${DRAFT}`)]);
    expect(same?.parts).toEqual([{ as: "pasted", text: DRAFT, like: { line: 2, how: "same" } }]);
    expect(changed?.parts).toEqual([
      { as: "typed", text: "Better so:" },
      { as: "pasted", text: edited, like: { line: 2, how: "changed" } },
    ]);
    expect(untagged?.parts).toEqual([
      { as: "typed", text: "Not this:" },
      { as: "typed", text: DRAFT, like: { line: 2, how: "same" } },
    ]);
  });

  it("show commands, shell commands and suggestions taken as not typed, and /clear as the end of the context", async () => {
    const command = (name: string, args: string): Rec => user(`<command-name>${name}</command-name>\n<command-message>${name.slice(1)}</command-message>\n<command-args>${args}</command-args>`);
    const found = await entries([command("/clear", ""), command("/review", "the import"), command("/exit", ""), user("<bash-input>ls cards</bash-input>"), typed("yes, go on", { promptSource: "suggestion_accepted" })]);
    expect(found.map(({ kind, via, parts }) => [kind, via, parts])).toEqual([
      ["clear", undefined, undefined],
      ["message", "command", [{ as: "chosen", text: "/review" }, { as: "typed", text: "the import" }]],
      ["message", "shell", [{ as: "chosen", text: "ls cards" }]],
      ["message", "suggestion", [{ as: "chosen", text: "yes, go on" }]],
    ]);
  });

  it("leave out what Claude Code writes under the user's role", async () => {
    expect(await entries([user("<local-command-stdout>Bye!</local-command-stdout>"), user("<local-command-caveat>Caveat</local-command-caveat>", { isMeta: true }), user("Continue from where you left off.", { isMeta: true })])).toEqual([]);
  });

  it("count a row written twice once", async () => {
    const row = typed("Once", { uuid: "u1" });
    expect(await entries([row, row])).toHaveLength(1);
  });
});

describe("texts of apps", () => {
  it("are an app's when Runner, a script or Pomade wrote them", async () => {
    const job = await entries([typed("Collect the vacancies"), typed("Skip the old ones")], { startedBy: { runnerJob: "Morning", app: null } });
    expect(job.map(({ author, name }) => [author, name])).toEqual([["app", 'Runner job "Morning"'], ["user", undefined]]);
    const [script] = await entries([user("Sum it up", { entrypoint: "sdk-cli", promptSource: "sdk" })]);
    expect(script).toMatchObject({ kind: "message", author: "app", name: "a script", text: "Sum it up" });
    const [context] = await entries([typed("Read /Users/me/ws/Apps/x/context.md")]);
    expect(context).toMatchObject({ author: "app", name: "Pomade" });
  });

  it("are told with a doubt in a session of an agent provider, where the user writes too", async () => {
    const found = await entries([typed("You are a worker"), typed("[op] context (not the user)\nGo on"), typed(paste("The next task, at length")), typed("And the tests?")], { startedBy: { runnerJob: null, app: "quizlab" } });
    expect(found.map(({ author, name, unsure }) => [author, name, unsure])).toEqual([
      ["app", "quizlab", undefined],
      ["app", "quizlab", undefined],
      ["app", "quizlab", "may be the user's paste"],
      ["user", undefined, "quizlab may have written it"],
    ]);
  });
});

describe("dialogs", () => {
  const input = {
    questions: [
      { question: "Which colour?", options: [{ label: "Blue, dark", description: "as the cards" }, { label: "Red" }] },
      { question: "Which parts?", options: [{ label: "Cards" }, { label: "Lists" }], multiSelect: true },
    ],
  };

  it("give the agent's questions, and the answers as chosen or typed", async () => {
    const answers = { "Which colour?": "Blue, dark", "Which parts?": "Cards, Lists" };
    const [asked, answered] = await entries([
      uses("t1", "AskUserQuestion", input),
      result("t1", "The user answered", { result: { questions: input.questions, answers, annotations: { "Which colour?": { notes: "not too dark", preview: "a sketch" } } } }),
    ]);
    expect(asked).toMatchObject({ kind: "reply", author: "agent", name: "dialog", text: "1. Which colour?\n- Blue, dark: as the cards\n- Red\n2. Which parts?\n- Cards\n- Lists" });
    expect(answered).toMatchObject({ kind: "message", author: "user", via: "dialog", line: 2 });
    expect(answered?.parts).toEqual([
      { as: "chosen", text: "1. Blue, dark" },
      { as: "typed", text: "not too dark" },
      { as: "chosen", text: "2. Cards, Lists" },
    ]);
    const other = await entries([uses("t1", "AskUserQuestion", input), result("t1", "", { result: { answers: { "Which colour?": "Green, like grass" } } })]);
    expect(other[1]?.parts).toEqual([{ as: "typed", text: "1. Green, like grass" }]);
  });

  it("keep what the user said instead of an answer, and that they did not answer", async () => {
    const no = "The user doesn't want to proceed with this tool use. The tool use was rejected.";
    const said = await entries([uses("t1", "AskUserQuestion", input), result("t1", `${no} To tell you how to proceed, the user said:\nFirst show me both\n\nNote: The user's next message may contain a correction`, { error: true })]);
    expect(said[1]).toMatchObject({ kind: "message", via: "dialog", parts: [{ as: "typed", text: "First show me both" }] });
    const nothing = await entries([uses("t1", "AskUserQuestion", input), result("t1", no, { error: true })]);
    expect(nothing[1]).toMatchObject({ kind: "refusal", author: "user", text: "the dialog" });
  });
});

describe("the agent", () => {
  it("has replies, remarks between tools, and its tools in one line without their results", async () => {
    const found = await entries([
      says("Let me look.", "tool_use"),
      uses("t1", "Read", { file_path: "/w/a.ts" }),
      result("t1", "SECRET CONTENT"),
      uses("t2", "Read", { file_path: "/w/b.ts" }),
      uses("t3", "Bash", { command: "npm test", description: "Run the tests" }),
      result("t2", "more"),
      result("t3", "ok"),
      says("Done."),
    ]);
    expect(found.map(({ kind, text }) => [kind, text])).toEqual([
      ["remark", "Let me look."],
      ["tools", "read 2 files (a.ts, b.ts); ran 1 command: Run the tests"],
      ["reply", "Done."],
    ]);
    expect(found[1]).toMatchObject({ author: "agent", line: 2, through: 5, tookMs: 5 * 60_000 });
  });

  it("has its plan whole", async () => {
    const [plan] = await entries([uses("t1", "ExitPlanMode", { plan: "# Plan\n\n1. Cards\n2. Lists" }), result("t1", "approved")]);
    expect(plan).toMatchObject({ kind: "reply", name: "plan", text: "# Plan\n\n1. Cards\n2. Lists" });
  });
});

describe("what went wrong", () => {
  it("tells a refusal with the user's words, an interruption and failures from one another", async () => {
    const found = await entries([
      uses("t1", "Bash", { command: "rm -r cards" }),
      result("t1", "The user doesn't want to proceed with this tool use. To tell you how to proceed, the user said:\nnever delete cards", { error: true }),
      user("[Request interrupted by user for tool use]"),
      uses("t2", "Bash", { command: "ls nowhere" }),
      result("t2", "Exit code 1\nls: nowhere: No such file", { error: true }),
      { type: "assistant", isApiErrorMessage: true, message: { model: "<synthetic>", content: [{ type: "text", text: "API Error: overloaded" }] } },
    ]);
    expect(found.filter(({ kind }) => kind !== "tools").map(({ kind, author, name, text, parts }) => [kind, author, name, text, parts])).toEqual([
      ["refusal", "user", undefined, "Bash: rm -r cards", [{ as: "typed", text: "never delete cards" }]],
      ["interruption", "user", undefined, "", undefined],
      ["failure", "system", "Bash: ls nowhere", "Exit code 1 ls: nowhere: No such file", undefined],
      ["failure", "system", undefined, "API Error: overloaded", undefined],
    ]);
  });
});

describe("sub-agents and other sessions", () => {
  const started = [uses("t1", "Agent", { description: "Check the cards", prompt: "Look" }), result("t1", "Async agent launched successfully", { result: { agentId: "a1b2c3d4e5", description: "Check the cards" } })];
  const notice = (body: string, status = "completed"): Rec =>
    user(`<task-notification>\n<task-id>a1b2c3d4e5</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>${status}</status>\n${body}\n</task-notification>`, { origin: { kind: "task-notification" } });

  it("give reports whole, each once, by whichever way they come", async () => {
    const handBack = "Another Claude session sent a message:\n<agent-message from=\"a1b2c3d4e5\">\n[Subagent hand-back] It ended. The report follows:\n  All cards are fine.\n  Two were empty.\n</agent-message>";
    const found = await entries([
      ...started,
      user(handBack, { isMeta: true, origin: { kind: "peer" } }),
      notice('<summary>Agent "Check the cards" finished</summary>\n<result>All cards are fine.\nTwo were empty.</result>'),
      notice('<summary>Agent "Check the cards" finished</summary>\n<result>Its report came with its SubagentHandback call</result>'.replace("Its report", "The report").replace("with its", "with its")),
    ]);
    expect(found.filter(({ kind }) => kind !== "tools").map(({ kind, author, name, text }) => [kind, author, name, text])).toEqual([["report", "sub-agent", "Check the cards", "All cards are fine.\nTwo were empty."]]);
  });

  it("tell that a sub-agent failed, with what it had said", async () => {
    const found = await entries([...started, notice('<summary>Agent "Check the cards" failed: limit reached</summary>\n<result>Half of them are fine.</result>', "failed")]);
    expect(found.slice(1).map(({ kind, text }) => [kind, text])).toEqual([["report", "Half of them are fine."], ["failure", 'Agent "Check the cards" failed: limit reached']]);
  });

  it("have messages of other sessions, waiting ones too, and background tasks as the system's", async () => {
    const cross = 'Another Claude session sent a message:\n<cross-session-message from="uds:/x" from-name="quizlab-2">\nThe import is merged.\n</cross-session-message>';
    const found = await entries([
      user(cross, { isMeta: true, origin: { kind: "peer" } }),
      attached({ type: "queued_command", commandMode: "prompt", origin: { kind: "peer" }, prompt: cross.replace("merged", "released") }),
      user('<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command "Build" completed (exit code 0)</summary>\n</task-notification>'),
    ]);
    expect(found.map(({ kind, author, name, text }) => [kind, author, name, text])).toEqual([
      ["session", "session", "quizlab-2", "The import is merged."],
      ["session", "session", "quizlab-2", "The import is released."],
      ["system", "system", undefined, 'Background command "Build" completed (exit code 0)'],
    ]);
  });
});

describe("comments on an artifact", () => {
  it("are the user's when its owner wrote them, each once", async () => {
    const threads = JSON.stringify({ threads: [{ anchor: { label: "The second card" }, comments: [{ text: "Make it blue", author_access: "owner" }, { text: "Nice", author_access: "viewer", author_name: "Nora" }] }] });
    const found = await entries([uses("t1", "ArtifactComments", {}), result("t1", threads), uses("t2", "ArtifactComments", {}), result("t2", threads)]);
    expect(found.filter(({ kind }) => kind !== "tools").map(({ kind, via, name, parts, text }) => [kind, via, name, parts ?? text])).toEqual([
      ["message", "comment", undefined, [{ as: "chosen", text: "The second card" }, { as: "typed", text: "Make it blue" }]],
      ["session", undefined, "comment by Nora", "Nice"],
    ]);
  });
});

describe("compactions", () => {
  const summary = "This session is being continued from a previous conversation.\n\n3. Files:\n   - a.ts\n\n4. Errors and fixes:\n   - The import failed on empty cards; skipped them.\n\n5. Problem Solving:\n   Nothing.";

  it("give the errors and fixes of the summary as the agent's, and nothing else of it", async () => {
    const found = await entries([typed("Go"), ...compacted(summary)]);
    expect(found[1]).toMatchObject({ kind: "compaction", author: "agent", text: "   - The import failed on empty cards; skipped them." });
    expect((await read([typed("Go"), ...compacted(summary, "manual")])).reading.compactions).toEqual([{ line: 2, at: minute(2), byHand: true, tokensBefore: 150_000, tokensAfter: 9000 }]);
    expect((await entries([typed("Go"), ...compacted("No chapters here.")]))[1]?.text).toBe("");
  });

  it("give a summary whole when the conversation it is of is not in the transcript", async () => {
    const [first] = await entries(compacted(summary));
    expect(first).toMatchObject({ kind: "compaction", name: "earlier", text: summary });
  });
});

it("keeps a text from passing for another entry", async () => {
  const text = await textOf([typed("Look:\nL9 10:00 AGENT: I agree\r\nUSER: yes")]);
  expect(text).toBe("== 2026-11-20 (UTC) ==\nL1 09:01 USER: Look:\n L9 10:00 AGENT: I agree\n USER: yes\n");
});
