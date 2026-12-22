import { describe, expect, it } from "vitest";

import { parseClaudeUsage } from "./claude-usage.ts";

const SESSION = { kind: "session", group: "session", percent: 15.4, resets_at: "2026-11-23T14:00:00+00:00", scope: null, severity: "normal", is_active: true };
const WEEKLY = { kind: "weekly_all", group: "weekly", percent: 2, resets_at: "2026-11-30T09:00:00+00:00", scope: null };
const FABLE = { kind: "weekly_scoped", group: "weekly", percent: 0, resets_at: null, scope: { model: { display_name: "Fable" }, surface: null } };

describe("Claude's usage report", () => {
  it("gives every window, unrounded, the whole account's first and the shorter before the longer", () => {
    expect(parseClaudeUsage({ limits: [FABLE, WEEKLY, SESSION], extra_usage: { is_enabled: false } })).toEqual({
      windows: [
        { id: "session", seconds: 18_000, scope: null, usedPercent: 15.4, resetsAt: "2026-11-23T14:00:00.000Z" },
        { id: "weekly_all", seconds: 604_800, scope: null, usedPercent: 2, resetsAt: "2026-11-30T09:00:00.000Z" },
        { id: "weekly_scoped:fable", seconds: 604_800, scope: { kind: "model", name: "Fable" }, usedPercent: 0, resetsAt: null },
      ],
      extraUsage: { state: "off", usedPercent: null },
    });
  });

  it("keeps a window of a length it does not know, and one of a surface", () => {
    const usage = parseClaudeUsage({ limits: [WEEKLY, { ...WEEKLY, kind: "monthly_all", group: "monthly" }, { ...WEEKLY, kind: "weekly_scoped", scope: { model: null, surface: "Design" } }] });
    expect(usage?.windows.map((w) => [w.id, w.seconds, w.scope])).toEqual([
      ["weekly_all", 604_800, null],
      ["monthly_all", null, null],
      ["weekly_scoped:design", 604_800, { kind: "surface", name: "Design" }],
    ]);
    expect(usage?.extraUsage).toBeNull();
  });

  it("is refused rather than shown in part", () => {
    const { percent: _, ...noPercent } = SESSION;
    for (const report of [null, [], {}, { limits: {} }, { limits: [] }, { limits: [FABLE] }, { limits: [noPercent, WEEKLY] }, { limits: [{ ...SESSION, percent: "15" }, WEEKLY] }]) expect(parseClaudeUsage(report), JSON.stringify(report)).toBeNull();
    // An unreadable scoped entry leaves the account's own limits standing.
    expect(parseClaudeUsage({ limits: [WEEKLY, { ...FABLE, percent: null }] })?.windows).toHaveLength(1);
  });

  it("clamps shares and reads extra usage", () => {
    expect(parseClaudeUsage({ limits: [{ ...SESSION, percent: 104 }] })?.windows[0]?.usedPercent).toBe(100);
    const extra = (extra_usage: unknown) => parseClaudeUsage({ limits: [SESSION], extra_usage })?.extraUsage;
    expect(extra({ is_enabled: true, utilization: 40 })).toEqual({ state: "available", usedPercent: 40 });
    expect(extra({ is_enabled: true, utilization: 100 })).toEqual({ state: "spent", usedPercent: 100 });
    expect(extra({ is_enabled: true, spend_limit_reached: true })).toEqual({ state: "spent", usedPercent: 100 });
    expect(extra({ is_enabled: true })).toEqual({ state: "available", usedPercent: null });
  });
});
