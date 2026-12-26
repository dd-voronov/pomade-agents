import { describe, expect, it } from "vitest";

import { countedKeys, startCounting, type CountedElsewhere } from "./counted.ts";
import { applyChunk } from "./parser.ts";
import { MESSAGE_MAX_CHARS, newSessionState, type SessionState } from "./session-state.ts";
import { fixture, fixtureLines, summaryOf } from "./test-helpers.ts";
import { wholeUsage } from "./timeline.ts";
import { totalsOf } from "./usage.ts";

describe("a Claude Code transcript", () => {
  const summary = summaryOf("claude-code", fixture("claude-session.jsonl"), "5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13");

  it("names the session by its file and starts where its first record was written", () => {
    expect(summary).toMatchObject({
      id: "5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13",
      provider: "claude-code",
      cwd: "/work/alpha",
      branch: "main",
      startedAt: "2026-11-10T09:00:01.000Z",
      lastActiveAt: "2026-11-10T09:05:00.000Z",
      malformedLines: 0,
    });
  });

  it("shows the latest turn's model and effort after a mid-session /model switch; a synthetic error turn is no turn", () => {
    expect(summary.model).toBe("claude-sonnet-5-5");
    expect(summary.effort).toBe("medium");
  });

  it("keeps only the user's messages: system reminders, task notifications, command caveats and output, interrupts are skipped", () => {
    expect(summary.firstMessage).toEqual({ text: "Plan the sessions table", at: "2026-11-10T09:00:01.000Z" });
    expect(summary.lastMessage).toEqual({ text: "Now write it", at: "2026-11-10T09:03:00.000Z" });
    expect(summary.lastAnswer).toEqual({ text: "Done.", at: "2026-11-10T09:03:05.000Z" });
  });

  it("counts a message's usage once, though the message spans several records", () => {
    // msg_01 is written twice (thinking, then tool use) with the same usage.
    expect(summary.tokens).toEqual({
      input: 10 + 5 + 200,
      output: 500 + 300 + 800,
      cacheRead: 20_000 + 21_000,
      cacheWrite: 20_000 + 1_000,
    });
  });

  it("matches a hand calculation of context % and ~$", () => {
    // Context: the last turn (msg_03, Sonnet 5.5) read 200 + 21 000 cached + 0 written = 21 200
    // input-side tokens, of Sonnet 5.5's 1 000 000-token window → 2.12 %.
    expect(summary.context).toEqual({ used: 21_200, window: 1_000_000 });
    // Cost, $ per million tokens:
    //  msg_01 Opus 5.5 ($4 in, $20 out, 1-hour write 2 × $4 = $8):
    //    10 × 4 + 20 000 × 8 + 500 × 20                = 170 040 → $0.170040
    //  msg_02 Opus 5.5 ($0.20 cache read, 5-minute write 1.25 × $4 = $5):
    //    5 × 4 + 20 000 × 0.20 + 1 000 × 5 + 300 × 20  =  15 020 → $0.015020
    //  msg_03 Sonnet 5.5 ($2 in, $10 out, $0.10 cache read):
    //    200 × 2 + 21 000 × 0.10 + 800 × 10            =  10 500 → $0.010500
    //  total                                                        $0.195560
    expect(summary.costUsd).toBeCloseTo(0.19556, 9);
  });

  it("does not change at the /exit flush: a last-prompt and a snapshot without a turn", () => {
    const flushed = Buffer.concat([
      fixture("claude-session.jsonl"),
      Buffer.from(
        `${JSON.stringify({ type: "last-prompt", lastPrompt: "Now write it", sessionId: "s" })}\n` +
          `${JSON.stringify({ type: "file-history-snapshot", messageId: "m", snapshot: { messageId: "m", trackedFileBackups: {}, timestamp: "2026-11-10T09:30:00.000Z" }, isSnapshotUpdate: true })}\n`,
      ),
    ]);
    expect(summaryOf("claude-code", flushed, summary.id)).toEqual(summary);
  });

  it("grows by a resume: the same file appended, the same session", () => {
    const resumed = Buffer.concat([
      fixture("claude-session.jsonl"),
      Buffer.from(
        `${JSON.stringify({ type: "user", message: { role: "user", content: "One more thing" }, origin: { kind: "human" }, promptSource: "typed", timestamp: "2026-11-11T08:00:00.000Z", cwd: "/work/alpha", gitBranch: "next" })}\n`,
      ),
    ]);
    const after = summaryOf("claude-code", resumed, summary.id);
    expect(after).toMatchObject({ id: summary.id, cwd: "/work/alpha", branch: "main", startedAt: summary.startedAt });
    expect(after.lastMessage).toEqual({ text: "One more thing", at: "2026-11-11T08:00:00.000Z" });
    expect(after.lastActiveAt).toBe("2026-11-11T08:00:00.000Z");
    expect(after.firstMessage).toEqual(summary.firstMessage);
  });

  it("shows the model of the in-session /resume target's next turn when that old file grows again", () => {
    const lines = fixtureLines("claude-session.jsonl");
    const switched = JSON.parse(lines[14] ?? "{}") as Record<string, Record<string, unknown>>;
    switched.message = { ...switched.message, id: "msg_04", model: "claude-opus-4-8" };
    const regrown = `${lines.join("")}${JSON.stringify({ ...switched, timestamp: "2026-11-12T08:00:00.000Z", effort: "xhigh" })}\n`;
    expect(summaryOf("claude-code", regrown)).toMatchObject({ model: "claude-opus-4-8", effort: "xhigh", lastActiveAt: "2026-11-12T08:00:00.000Z" });
  });

  it("starts a session /clear created with no message of its own: the first is the next prompt", () => {
    const cleared = summaryOf("claude-code", fixture("claude-after-clear.jsonl"));
    expect(cleared.firstMessage).toEqual({ text: "Start over with the roster", at: "2026-11-10T10:01:00.000Z" });
    expect(cleared).toMatchObject({ startedAt: "2026-11-10T10:00:00.000Z", model: null, context: null, costUsd: 0 });
  });

  it("keeps a /clear file that holds nothing but the /clear markers as a session without messages", () => {
    const onlyClear = fixtureLines("claude-after-clear.jsonl").slice(0, 4).join("");
    expect(summaryOf("claude-code", onlyClear)).toMatchObject({ firstMessage: null, lastMessage: null, lastAnswer: null });
  });

  it("shows a skill command typed as the first input as the user typed it; its injected body, a compaction summary and Pomade's file-context prompt are skipped", () => {
    const skill = summaryOf("claude-code", fixture("claude-skill-first.jsonl"));
    expect(skill.firstMessage).toEqual({ text: "/grill-me the store design", at: "2026-11-11T08:00:00.000Z" });
    expect(skill.lastMessage).toEqual({ text: "[Image #1] what about this layout?", at: "2026-11-11T08:07:00.000Z" });
  });

  it("reads prompts of an older Claude Code that records no origin, skipping local commands, caveats and system prompts", () => {
    const old = summaryOf("claude-code", fixture("claude-no-origin.jsonl"));
    expect(old.firstMessage?.text).toBe("Why does the build fail?");
    expect(old.lastMessage?.text).toBe("Thanks, ship it");
  });

  it("caps a long message", () => {
    const long = "x".repeat(MESSAGE_MAX_CHARS + 50);
    const record = { type: "user", message: { role: "user", content: long }, origin: { kind: "human" }, timestamp: "2026-11-10T09:00:00.000Z" };
    const text = summaryOf("claude-code", `${JSON.stringify(record)}\n`).firstMessage?.text ?? "";
    expect(text).toHaveLength(MESSAGE_MAX_CHARS);
    expect(text.endsWith("…")).toBe(true);
  });

  it("shows no cost and no context for a model the price table lacks", () => {
    const unknown = fixture("claude-session.jsonl").toString("utf8").replaceAll("claude-sonnet-5-5", "claude-sonnet-9");
    const s = summaryOf("claude-code", unknown);
    expect(s.model).toBe("claude-sonnet-9");
    expect(s.costUsd).toBeNull();
    expect(s.context).toBeNull();
  });

  it("bills a fast-mode turn at the model's fast rates", () => {
    const record = {
      type: "assistant",
      timestamp: "2026-11-10T09:00:00.000Z",
      message: { id: "m", model: "claude-opus-5-5", content: [], usage: { input_tokens: 1000, output_tokens: 1000, speed: "fast" } },
    };
    // Fast Opus 5.5: $8 in, $40 out → 1 000 × 8 + 1 000 × 40 = 48 000 → $0.048.
    expect(summaryOf("claude-code", `${JSON.stringify(record)}\n`).costUsd).toBeCloseTo(0.048, 9);
  });
});

describe("a sub-agent's Claude Code transcript", () => {
  const AT = "2026-11-10T09:00:00.000Z";
  const turn = (id: string | null, output: number, at: string | null = AT): string =>
    `${JSON.stringify({ type: "assistant", isSidechain: true, timestamp: at, cwd: "/work/alpha", effort: "high", message: { ...(id === null ? {} : { id }), model: "claude-opus-5-5", content: [{ type: "text", text: "Found it" }], usage: { input_tokens: 0, output_tokens: output } } })}\n`;
  const read = (content: string, elsewhere?: CountedElsewhere) => {
    const state = newSessionState(true);
    applyChunk("claude-code", state, Buffer.from(content), startCounting(state, elsewhere));
    return state;
  };
  const output = (state: SessionState): number => totalsOf(wholeUsage(state.timeline)).output;

  it("gives what it spent and when, and nothing that describes a session", () => {
    const other = `${JSON.stringify({ type: "user", isSidechain: true, timestamp: "2026-11-12T09:00:00.000Z", cwd: "/work/alpha", message: { role: "user", content: "Look for \"usage\" in the docs" } })}\n`;
    const state = read(other + turn("m1", 5) + turn("m1", 5) + turn("m2", 7) + "not json\n");
    expect(output(state)).toBe(12);
    expect(Object.keys(state.timeline)).toHaveLength(1);
    const { timeline, counted, open } = state;
    expect(countedKeys(counted)).toHaveLength(2);
    expect(state).toEqual({ ...newSessionState(true), timeline, counted, open, lastActiveAt: AT });
  });

  it("leaves out a message another transcript of the session counts, and one of its own written again further on", () => {
    expect(output(read(turn("m1", 5) + turn("m2", 7) + turn("m1", 5)))).toBe(12);
    const [first = ""] = countedKeys(read(turn("m1", 5)).counted);
    expect(output(read(turn("m1", 5) + turn("m2", 7), (_state, key) => key === first))).toBe(7);
  });

  it("counts a message without an id, and one without a time at the latest time before it", () => {
    const state = read(turn(null, 1) + turn(null, 2, null));
    expect(output(state)).toBe(3);
    expect(Object.keys(state.timeline)).toHaveLength(1);
  });
});

describe("a message whose records hold more and more of its output", () => {
  const AT = "2026-11-10T09:00:00.000Z";
  const LATER = "2026-11-10T11:00:00.000Z";
  const record = (id: string, output: number, at = AT, rest: Record<string, unknown> = {}): string =>
    `${JSON.stringify({ type: "assistant", timestamp: at, message: { id, model: "claude-opus-4-8", content: [], usage: { input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output } }, ...rest })}\n`;
  const read = (state: SessionState, content: string): SessionState => {
    applyChunk("claude-code", state, Buffer.from(content));
    return state;
  };
  /** The output tokens of each quarter of an hour, and the input ones of all. */
  const spent = (state: SessionState) => [Object.values(state.timeline).map((usage) => totalsOf(usage).output), totalsOf(wholeUsage(state.timeline)).input];

  it.each([false, true])("counts its largest usage at the first record's time (sub-agent's: %s)", (subAgent) => {
    const state = read(newSessionState(subAgent), record("m1", 3) + record("m1", 3) + record("m1", 500, LATER) + record("m1", 40, LATER));
    expect(spent(state)[1]).toBe(10);
    expect((spent(state)[0] as number[]).filter((n) => n > 0)).toEqual([500]);
    expect(Object.keys(state.timeline)[0]).toBe(String(Date.parse(AT) / 900_000));
  });

  it("does so when other messages' records stand between its own", () => {
    expect(spent(read(newSessionState(), record("m1", 3) + record("m2", 7) + record("m1", 500) + record("m2", 70)))).toEqual([[570], 20]);
  });

  it("gives the same wherever a read ended and the state came from the index", () => {
    const lines = [record("m1", 3), record("m2", 7), record("m1", 500), record("m3", 1), record("m2", 70), record("m3", 9, LATER)];
    const whole = read(newSessionState(), lines.join(""));
    for (let at = 1; at < lines.length; at += 1) {
      const first = JSON.parse(JSON.stringify(read(newSessionState(), lines.slice(0, at).join("")))) as SessionState;
      expect(read(first, lines.slice(at).join(""))).toEqual(whole);
    }
    expect(spent(whole)).toEqual([[579, 0], 30]);
  });

  it("holds open only the last few messages, however many there were", () => {
    const state = read(newSessionState(), Array.from({ length: 50 }, (_, i) => record(`m${i}`, 1)).join(""));
    expect(state.open).toHaveLength(4);
  });

  it("adds nothing for a message another transcript of the session counts", () => {
    const state = newSessionState(true);
    applyChunk("claude-code", state, Buffer.from(record("m1", 3) + record("m1", 500)), startCounting(state, () => true));
    expect(spent(state)).toEqual([[], 0]);
  });

  it("leaves out what a fork copied from its parent, and keeps the parent's context", () => {
    const copied = { forkedFrom: { sessionId: "parent", messageUuid: "u1" } };
    const text = record("m1", 3, AT, copied) + record("m1", 500, AT, copied);
    const forked = read(newSessionState(), text);
    expect(spent(forked)).toEqual([[0], 0]);
    expect(forked).toMatchObject({ fork: true, model: "claude-opus-4-8", context: { used: 110 } });
    expect(spent(read(forked, record("m2", 9, LATER)))).toEqual([[0, 9], 10]);
  });
});

describe("a message a session writes again further on", () => {
  it("counts once, and the context is still the latest record's", () => {
    const turn = (id: string, output: number): string => `${JSON.stringify({ type: "assistant", timestamp: "2026-11-10T09:00:00.000Z", message: { id, model: "claude-opus-5-5", content: [], usage: { input_tokens: output, output_tokens: output } } })}\n`;
    const s = summaryOf("claude-code", turn("m1", 5) + turn("m2", 7) + turn("m1", 5));
    expect(s.tokens.output).toBe(12);
    expect(s.context?.used).toBe(5);
  });

  describe("whose turns, and who ran it", () => {
    const T = (minute: number): string => `2026-11-20T09:${String(minute).padStart(2, "0")}:00.000Z`;
    const user = (minute: number, content: unknown, patch: object = {}): object => ({ type: "user", message: { role: "user", content }, origin: { kind: "human" }, promptSource: "typed", timestamp: T(minute), cwd: "/work/alpha", entrypoint: "cli", ...patch });
    const answer = (minute: number, patch: object = {}): object => ({ type: "assistant", message: { id: `m${minute}`, model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: "Yes" }], usage: { input_tokens: 1, output_tokens: 1 } }, timestamp: T(minute), entrypoint: "cli", ...patch });
    const queued = (minute: number, prompt: string, patch: object = {}): object => ({ type: "attachment", attachment: { type: "queued_command", prompt, ...patch }, timestamp: T(minute), entrypoint: "cli" });
    const of = (...records: object[]) => {
      const { prompts, turnAt, unattended } = summaryOf("claude-code", records.map((r) => `${JSON.stringify(r)}\n`).join(""));
      return { prompts, turnAt, unattended };
    };

    it("counts what the user sent, however it was sent, and starts a turn with it", () => {
      expect(of(user(1, "Plan it"), answer(2), user(3, "Read notes/plan.md"), user(4, [{ type: "image", source: {} }]))).toEqual({ prompts: 3, turnAt: T(4), unattended: false });
      // Sent while the agent works: one more message, the same turn.
      expect(of(user(1, "Plan it"), queued(2, "And test it"), queued(3, "done", { commandMode: "task-notification" }), answer(4))).toMatchObject({ prompts: 2, turnAt: T(1) });
    });

    it("counts no exit, tool result, local command or injected text, and starts no turn with one", () => {
      const quiet = [
        user(3, "/exit"),
        user(4, "<command-name>/exit</command-name>\n<command-args></command-args>"),
        queued(5, "/exit"),
        user(6, [{ type: "tool_result", tool_use_id: "x", content: "ok" }], { origin: undefined, promptSource: undefined }),
        user(7, "<local-command-stdout>Bye!</local-command-stdout>", { origin: undefined, promptSource: undefined }),
        user(8, "Caveat", { isMeta: true }),
      ];
      expect(of(user(1, "Plan it"), answer(2), ...quiet)).toEqual({ prompts: 1, turnAt: T(1), unattended: false });
    });

    it("starts a turn when the agent goes on from a finished background task, once it does", () => {
      const note = user(5, "<task-notification>done</task-notification>", { origin: { kind: "task-notification" }, promptSource: "system" });
      expect(of(user(1, "Plan it"), answer(2), note)).toMatchObject({ prompts: 1, turnAt: T(1) });
      expect(of(user(1, "Plan it"), answer(2), note, answer(6), answer(7))).toMatchObject({ prompts: 1, turnAt: T(6) });
    });

    it("takes no copied record of a fork's parent for one of its own", () => {
      const copied = { forkedFrom: { sessionId: "p", messageUuid: "u" } };
      expect(of(user(1, "Plan it", copied), answer(2, copied), user(3, "Go another way"))).toMatchObject({ prompts: 1, turnAt: T(3) });
      expect(of(user(1, "Plan it", copied), answer(2, copied))).toMatchObject({ prompts: 0, turnAt: null });
    });

    it("is unattended while only a script ran it", () => {
      const script = { entrypoint: "sdk-cli" };
      expect(of(user(1, "Plan it", script), answer(2, script)).unattended).toBe(true);
      expect(of(user(1, "Plan it", script), answer(2, script), user(3, "Now me")).unattended).toBe(false);
      expect(of(user(1, "Plan it", { entrypoint: undefined })).unattended).toBe(false);
    });
  });
});
