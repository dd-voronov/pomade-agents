import { describe, expect, it, vi } from "vitest";

import { STARTING_MAP } from "../../shared/model-choice.ts";
import { parseSettings } from "../records/record-file.ts";
import { readModelKeys, withAccounts, withLevelModel } from "./model-keys.ts";
import { startModelSettings } from "./model-settings.ts";

/** The record store's settings, in memory. */
function fileOf(initial: string | null) {
  let text = initial;
  const listeners = new Set<(id: string | null) => void>();
  const put = (next: string | null): void => {
    text = next;
    for (const listener of listeners) listener(null);
  };
  return {
    put,
    text: () => text,
    store: {
      settings: () => (text === null ? { ok: true as const, value: { adoptedAt: null, finishedSince: null } } : parseSettings(text)),
      settingsText: () => text,
      rewriteSettings: (rewrite: (text: string | null) => string) =>
        Promise.resolve().then(() => {
          const next = rewrite(text);
          if (next !== text) put(next);
        }),
      onChange: (listener: (id: string | null) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}
const open = (file: ReturnType<typeof fileOf>) => startModelSettings({ store: file.store, off: "off", settingsPath: "Apps/x/settings.yaml", log: () => undefined });
const claude = (id: string) => ({ id, provider: "claude" as const });
const A = claude("claude-a");
const B = claude("claude-b");
const CODEX = { id: "codex-c", provider: "codex" as const };
const switches = (settings: ReturnType<typeof open>, ...accounts: Parameters<ReturnType<typeof open>["automatic"]>[0]) => Object.fromEntries(settings.automatic(accounts));

describe("the keys of settings.yaml", () => {
  it("are the starting values in a file without them", () => {
    for (const text of [null, "", "# nothing\n", "adoptedAt: 2026-11-17T10:00:00.000Z\n", "levels:\naccounts:\n"]) {
      expect(readModelKeys(text)).toEqual({ ok: true, value: { levels: STARTING_MAP, accounts: new Map() } });
    }
  });

  it("are read one by one; a name that is an e-mail or too long is none", () => {
    const read = readModelKeys("levels: { high: fable }\naccounts:\n  a: { name: ' Work ', automatic: false }\n  b: { name: me@example.com }\n  c:\n");
    expect(read).toEqual({
      ok: true,
      value: { levels: { ...STARTING_MAP, high: "fable" }, accounts: new Map([["a", { name: "Work", automatic: false }], ["b", { name: null, automatic: null }], ["c", { name: null, automatic: null }]]) },
    });
  });

  it.each(["levels: [", "- a\n", "levels: opus\n", "levels: { low: gpt }\n", "accounts: [a]\n", "accounts: { a: { automatic: maybe } }\n"])("cannot be read from %j", (text) => {
    expect(readModelKeys(text).ok).toBe(false);
  });

  it("are written keeping everything else in the file", () => {
    const text = "# mine\nskillFolders: [a] # by hand\naccounts:\n  a:\n    name: Old # note\n    extra: 1\n";
    const named = withAccounts(text, new Map([["a", { name: "New" }], ["b", { automatic: false }]]));
    expect(named).toContain("# mine\nskillFolders: [ a ] # by hand\n");
    expect(named).toContain("  a:\n    name: New # note\n    extra: 1\n  b:\n    automatic: false\n");
    expect(withAccounts(named, new Map([["a", { name: null }]]))).toContain("  a:\n    extra: 1\n");
    expect(withLevelModel(null, "high", "fable")).toBe("levels:\n  high: fable\n");
    expect(withLevelModel("levels:\n", "low", "opus")).toBe("levels:\n  low: opus\n");
  });
});

describe("the switch", () => {
  it("starts on for the first account ever seen and off for later ones, across restarts and sign-outs", async () => {
    const file = fileOf(null);
    const first = open(file);
    expect(switches(first, A, B, CODEX)).toEqual({ "claude-a": true, "claude-b": false });
    first.see([A, CODEX]);
    await vi.waitFor(() => expect(file.text()).toBe("accounts:\n  claude-a:\n    automatic: true\n"));
    first.stop();

    const second = open(file);
    // `a` signed out and `b` came: it is not the first, though it is alone.
    expect(switches(second, B)).toEqual({ "claude-b": false });
    second.see([B]);
    await vi.waitFor(() => expect(file.text()).toContain("claude-b"));
    expect(switches(second, B, A)).toEqual({ "claude-b": false, "claude-a": true });
  });

  it("changes for the account alone; the others not written down yet keep what they show", async () => {
    const file = fileOf(null);
    const settings = open(file);
    await settings.setAccount(B.id, { automatic: true }, [A, B]);
    expect(switches(settings, A, B)).toEqual({ "claude-a": true, "claude-b": true });
    await settings.setAccount(A.id, { automatic: false }, [A, B]);
    expect(switches(settings, A, B)).toEqual({ "claude-a": false, "claude-b": true });
  });

  it("is not taken for an account that has only a name", async () => {
    const settings = open(fileOf(null));
    await settings.setAccount(CODEX.id, { name: "ChatGPT" }, [CODEX]);
    expect(settings.givenName(CODEX.id)).toBe("ChatGPT");
    expect(switches(settings, CODEX, A)).toEqual({ "claude-a": true });
  });
});

describe("the file", () => {
  it("is followed when it is edited by hand, and says when something changed", () => {
    const file = fileOf(null);
    const settings = open(file);
    let heard = 0;
    settings.onChange(() => heard++);
    file.put("skillFolders: []\n");
    expect(heard).toBe(0);
    file.put("levels: { low: sonnet }\naccounts: { claude-a: { name: Work } }\n");
    expect(heard).toBe(1);
    expect([settings.levels().low, settings.givenName("claude-a")]).toEqual(["sonnet", "Work"]);
  });

  it("is never written over while it cannot be read, and no switch is guessed", async () => {
    const file = fileOf("accounts: [\n");
    const settings = open(file);
    expect(settings.unusable()).toMatch(/^Apps\/x\/settings\.yaml cannot be used: .*Fix or delete the file\.$/);
    expect(settings.off()).toBe(settings.unusable());
    expect(switches(settings, A)).toEqual({ "claude-a": false });
    settings.see([A]);
    await expect(settings.setAccount(A.id, { automatic: true }, [A])).rejects.toThrow("cannot be used");
    expect(file.text()).toBe("accounts: [\n");
  });

  it("that is not kept leaves the starting values, and says why nothing can be changed", async () => {
    const settings = startModelSettings({ store: null, off: "No workspace.", settingsPath: null, log: () => undefined });
    expect([settings.off(), settings.unusable(), settings.levels()]).toEqual(["No workspace.", null, STARTING_MAP]);
    expect(switches(settings, A, B)).toEqual({ "claude-a": true, "claude-b": false });
    await expect(settings.setLevelModel("low", "opus")).rejects.toThrow("No workspace.");
  });
});
