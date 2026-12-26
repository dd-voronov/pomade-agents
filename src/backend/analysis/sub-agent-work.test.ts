import { describe, expect, it } from "vitest";

import { watchWork } from "./sub-agent-work.ts";

const at = (n: number): string => `2026-11-20T09:${String(n).padStart(2, "0")}:00.000Z`;
const ms = (n: number): number => Date.parse(at(n));

describe("a sub-agent's work", () => {
  it("of Claude has its task, and failed when an error of the provider's is its last word", () => {
    const line = (n: number, type: string, more: object): string => `${JSON.stringify({ timestamp: at(n), type, ...more })}\n`;
    const text = line(0, "user", { message: { content: "Look at the cards" } }) + line(1, "assistant", { isApiErrorMessage: true, message: { content: [] } });
    const done = (whole: string): object => {
      const watch = watchWork("claude-code");
      watch.take(Buffer.from(whole));
      return watch.done();
    };
    expect(done(text)).toMatchObject({ task: "Look at the cards", failed: true });
    expect(done(text + line(2, "user", { message: { content: [{ type: "text", text: "Go on" }] } }) + line(3, "assistant", { message: { content: [] } }))).toMatchObject({ task: "Look at the cards", failed: false });
  });

  it("of Codex ends with its turn and begins with the next, its tools with their results", () => {
    const watch = watchWork("codex");
    const line = (n: number, type: string, payload: object): string => `${JSON.stringify({ timestamp: at(n), type, payload })}\n`;
    const text =
      line(0, "event_msg", { type: "task_started" }) +
      line(1, "response_item", { type: "function_call", call_id: "c1", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }) }) +
      line(3, "response_item", { type: "function_call_output", call_id: "c1", output: "Process exited with code 1\nOutput:\nfailed" }) +
      line(4, "event_msg", { type: "task_complete" }) +
      "not JSON\n" +
      line(30, "event_msg", { type: "task_started" }) +
      line(31, "response_item", { type: "function_call", call_id: "c2", name: "exec_command", arguments: JSON.stringify({ cmd: "ls" }) }) +
      line(32, "event_msg", { type: "turn_aborted" });
    // In chunks that end within lines.
    for (let i = 0; i < text.length; i += 50) watch.take(Buffer.from(text.slice(i, i + 50)));
    expect(watch.done()).toEqual({
      spans: [[ms(0), ms(4)], [ms(30), ms(32)]],
      runs: [
        { id: "c1", name: "exec_command", at: at(1), end: at(3), failed: true, command: "npm test" },
        { id: "c2", name: "exec_command", at: at(31), end: null, failed: false, command: "ls" },
      ],
      task: null,
      failed: false,
    });
  });
});
