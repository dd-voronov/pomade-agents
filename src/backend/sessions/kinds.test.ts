import { describe, expect, it } from "vitest";

import { startingMessage } from "../../shared/analysis-starting.ts";
import { findKind, isTestPlace, type KindFacts } from "./kinds.ts";

/** A long paste as Claude Code records it, its message trimmed. */
const pasted = (text: string): string => `<pasted_content id="d113">\n${text}\n</pasted_content id="d113">`;

const facts = (patch: Partial<KindFacts> & { prompts?: number; unattended?: boolean; first?: string } = {}): KindFacts => ({
  summary: { prompts: patch.prompts ?? 1, unattended: patch.unattended ?? false, firstMessage: patch.first === undefined ? null : { text: patch.first, at: null } },
  testPlace: patch.testPlace ?? false,
  startedByApp: patch.startedByApp ?? false,
  startedByRunner: patch.startedByRunner ?? false,
});

describe("the kind the app finds", () => {
  it.each<[string, Parameters<typeof facts>[0], string]>([
    ["a session of the user's", { prompts: 5 }, "yours"],
    ["a session with no message yet", { prompts: 0 }, "yours"],
    ["an agent provider's", { startedByApp: true }, "crew"],
    ["a Runner job's with the job's prompt alone", { startedByRunner: true }, "job"],
    ["a Runner job's whose prompt is not written yet", { startedByRunner: true, prompts: 0 }, "job"],
    ["a Runner job's the user wrote into", { startedByRunner: true, prompts: 2 }, "yours"],
    ["a script's", { unattended: true, prompts: 3 }, "background"],
    ["a provider's that runs by a script", { startedByApp: true, unattended: true }, "crew"],
    ["one that leads an analysis", { first: startingMessage("Analyse") }, "job"],
    ["one that leads an analysis and has an answer of the user's", { first: startingMessage("Analyse"), prompts: 4, startedByRunner: true }, "job"],
    ["one of the user's that speaks of such a message", { first: `Why is there "${startingMessage("Analyse")}"?` }, "yours"],
    ["one that got that message from Pomade, as a paste", { first: pasted(startingMessage("Analyse")) }, "job"],
    ["the same, cut before the paste ends", { first: pasted(startingMessage("Analyse")).slice(0, 100) }, "job"],
    ["one of the user's that pastes such a message and asks about it", { first: `${pasted(startingMessage("Analyse"))}\nWhat is this?` }, "yours"],
    ["any in a test place", { testPlace: true, startedByApp: true, startedByRunner: true, unattended: true }, "test"],
  ])("%s", (_name, patch, kind) => {
    expect(findKind(facts(patch))).toBe(kind);
  });
});

describe("a test place", () => {
  const test = (folder: string, workspaces: string[] = ["/Users/me/ws"]): boolean => isTestPlace(folder, workspaces, ["/tmp", "/private/var/folders"]);

  it("is a temporary folder or a test workspace, and what is in them", () => {
    for (const folder of ["/tmp", "/tmp/x", "/private/var/folders/ab/T/x", "/Users/me/pomade-test-ws", "/Users/me/pomade-test/Projects/quizlab"]) expect(test(folder), folder).toBe(true);
    for (const folder of ["/tmpfiles", "/Users/me/ws/Projects/quizlab", "/Users/me/ws/tmp", "/Users/me/pomade-tests", "/Users/me/my-pomade-test"]) expect(test(folder), folder).toBe(false);
  });

  it("is never the open workspace, wherever it lies", () => {
    expect(test("/tmp/sandbox/ws/Projects/quizlab", ["/tmp/sandbox/ws"])).toBe(false);
    expect(test("/tmp/sandbox/ws-two", ["/tmp/sandbox/ws"])).toBe(true);
    expect(test("/Users/me/pomade-test-ws/Projects/a", ["/Users/me/pomade-test-ws"])).toBe(false);
  });

  it("knows macOS's own temporary folders by itself", () => {
    expect(isTestPlace("/private/tmp/x", [])).toBe(true);
    expect(isTestPlace("/var/folders/x", [])).toBe(true);
  });
});
