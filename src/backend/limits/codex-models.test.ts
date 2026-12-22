import { describe, expect, it, vi } from "vitest";

import { codexModel, codexModels } from "../../../harness/fake-codex.ts";
import type { LimitAccount, LimitsAnswer } from "../../shared/limits.ts";
import { parseCodexModels, startCodexModels, type CodexModel } from "./codex-models.ts";

describe("a list of models", () => {
  it("is every page's, without the hidden ones and the repeated ones", () => {
    const pages = [codexModels([codexModel("a", "A", ["low", "max"]), codexModel("b", "B", ["low"], { hidden: true })], "2"), codexModels([codexModel("a", "A"), codexModel("c", "")])];
    expect(parseCodexModels(pages)).toEqual([{ model: "a", name: "A", efforts: ["low", "max"] }, { model: "c", name: "c", efforts: ["low", "medium", "high"] }]);
  });

  it("goes by the id without a model name, and does not know efforts it cannot read", () => {
    expect(parseCodexModels([{ data: [{ id: "a", displayName: "A" }] }])).toEqual([{ model: "a", name: "A", efforts: null }]);
    expect(parseCodexModels([{ data: [codexModel("a", "A", [], { supportedReasoningEfforts: [{}] })] }])).toMatchObject([{ efforts: null }]);
    expect(parseCodexModels([{ data: [codexModel("a", "A", [])] }])).toMatchObject([{ efforts: [] }]);
  });

  it("is unknown rather than empty or in part", () => {
    for (const pages of [[], [{}], [null], [codexModels([])], [codexModels([codexModel("a", "A", ["low"], { hidden: true })])], [codexModels([codexModel("a", "A")]), { data: [{}] }]]) expect(parseCodexModels(pages)).toBeNull();
  });
});

describe("the models kept", () => {
  const A: CodexModel = { model: "a", name: "A", efforts: ["low"] };
  function harness() {
    let accounts: Pick<LimitAccount, "id" | "provider" | "state" | "agents">[] = [];
    let clock = 0;
    const heard = new Set<() => void>();
    const answers: (CodexModel[] | Error)[] = [];
    const calls: (string | null)[] = [];
    const lines: string[] = [];
    const changes = vi.fn();
    const models = startCodexModels({
      limits: { answer: () => ({ accounts }) as LimitsAnswer, onChange: (listener) => (heard.add(() => listener({ epoch: "e", revision: 1 })), () => heard.clear()) },
      cli: {
        models(dir) {
          calls.push(dir);
          const answer = answers.shift() ?? new Error("not set");
          return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
        },
      },
      configDirOf: (agent) => (agent === "gone" ? undefined : agent === "codex" ? null : `/w/${agent}`),
      now: () => new Date(clock),
      log: (line) => lines.push(line),
    });
    models.onChange(changes);
    return {
      models, answers, calls, lines, changes,
      /** The limits changed, `minutes` later; whatever is read then has been. */
      async say(next: { id: string; agents: string[]; state?: LimitAccount["state"]; provider?: LimitAccount["provider"] }[], minutes = 0) {
        clock += minutes * 60_000;
        accounts = next.map((account) => ({ provider: "codex", state: "ok", ...account }));
        for (const listener of heard) listener();
        await new Promise((resolve) => setImmediate(resolve));
      },
    };
  }

  it("are read once the account's limits have been, also when that failed, then once an hour", async () => {
    const h = harness();
    await h.say([{ id: "x", agents: ["codex"], state: "pending" }, { id: "c", agents: ["claude"], provider: "claude" }, { id: "g", agents: ["gone"] }]);
    expect(h.calls).toEqual([]);
    h.answers.push([A], [A], [{ ...A, name: "New" }]);
    await h.say([{ id: "x", agents: ["codex"], state: "unreadable" }]);
    expect(h.models.of("x")).toEqual([A]);
    await h.say([{ id: "x", agents: ["codex"] }], 55);
    expect(h.calls).toEqual([null]);
    await h.say([{ id: "x", agents: ["codex"] }], 5);
    expect(h.calls).toHaveLength(2);
    expect(h.changes).toHaveBeenCalledTimes(1);
    await h.say([{ id: "x", agents: ["codex-b"] }], 60);
    expect(h.calls).toEqual([null, null, "/w/codex-b"]);
    expect(h.changes).toHaveBeenCalledTimes(2);
  });

  it("stay as they were when a read fails, which is tried again with the next round and logged once", async () => {
    const h = harness();
    const x = [{ id: "x", agents: ["codex"] }];
    h.answers.push(new Error("no"), new Error("no"), [A], new Error("no"));
    await h.say(x);
    expect(h.models.of("x")).toBeNull();
    await h.say(x);
    expect(h.calls).toHaveLength(1);
    await h.say(x, 5);
    expect(h.lines).toEqual(["limits: could not read the models of the account of codex: no"]);
    await h.say(x, 5);
    await h.say(x, 60);
    expect(h.calls).toHaveLength(4);
    expect(h.models.of("x")).toEqual([A]);
    expect(h.lines).toHaveLength(2);
    await h.say([]);
    expect(h.models.of("x")).toBeNull();
  });
});
