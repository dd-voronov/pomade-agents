import { describe, expect, it } from "vitest";

import type { ReportedAgent } from "../../../shared/providers.ts";
import type { ProviderCounts, WeekCounts } from "../../../shared/work-sessions.ts";
import { ROLE_TINTS, barParts, beforeProviders, namesText, providerViews, roleColors, shareText, shareTitle } from "./provider-model.ts";

const reported = (app: string, present = true): ReportedAgent => ({ app, agent: { id: `${app}-agent`, name: app.toUpperCase(), role: "Works", icon: "<svg/>" }, present, idTaken: false });
const role = (id: string, week: WeekCounts, group = false): ProviderCounts["roles"][number] => ({ id, label: id, labelMany: `${id}s`, group, week });
const NONE: WeekCounts = { sessions: 0, costUsd: null };
const counts = (patch: Partial<ProviderCounts>): ReadonlyMap<string, ProviderCounts> =>
  new Map([["harbor", { app: "harbor", lastActiveAt: null, agents: [], week: { ...NONE, days: 0 }, roles: [], ...patch }]]);
const AGENTS = [
  { id: "claude", name: "Claude", orphan: false },
  { id: "lost", name: "Lost", orphan: true },
];

describe("a provider's agent in the Roster", () => {
  it("shows while its provider is present, with zeros while it has no session", () => {
    expect(providerViews([reported("a", false), reported("b")], new Map(), AGENTS)).toEqual([
      { app: "b", name: "B", role: "Works", icon: "<svg/>", settings: null, lastActiveAt: null, week: { ...NONE, days: 0 }, ranBy: [], split: [] },
    ]);
  });

  it("has the settings page its provider named", () => {
    const one = reported("harbor");
    const settings = { tab: { route: "settings" } };
    expect(providerViews([{ ...one, agent: { ...one.agent, settings } }], new Map(), AGENTS)[0]?.settings).toEqual(settings);
  });

  it("names the agents that ran its sessions, with a page for the ones the roster has", () => {
    const [view] = providerViews([reported("harbor")], counts({ agents: ["claude", "lost", "gone"] }), AGENTS);
    expect(view?.ranBy).toEqual([
      { id: "claude", name: "Claude", page: true },
      { id: "lost", name: "Lost", page: false },
      { id: "gone", name: "gone", page: false },
    ]);
  });

  it("names no agent when all its sessions ran in its own folder, and the others when some did not", () => {
    const own = { ...reported("harbor"), idTaken: false };
    const ran = (agents: string[], idTaken = false) => providerViews([{ ...own, idTaken }], counts({ agents }), AGENTS)[0]?.ranBy.map((a) => a.id);
    expect([ran(["harbor-agent"]), ran(["harbor-agent", "claude"])]).toEqual([[], ["claude"]]);
    // An agent of the roster with the same id is another one.
    expect(ran(["harbor-agent"], true)).toEqual(["harbor-agent"]);
  });

  it("splits the week by the roles that have anything in it, each in the colour it has among all roles", () => {
    const roles = [role("chief", { sessions: 1, costUsd: 2 }, true), role("idle", NONE), role("hand", { sessions: 0, costUsd: 6 }), role("scout", { sessions: 2, costUsd: null })];
    const split = providerViews([reported("harbor")], counts({ roles }), AGENTS)[0]?.split ?? [];
    expect(split.map((s) => [s.id, s.color.tint, shareText(s), shareTitle(s)])).toEqual([
      ["chief", "purple", "~$2.00", "chiefs: 1 session · ~$2.00"],
      ["hand", "teal", "~$6.00", "hands: 0 sessions · ~$6.00"],
      ["scout", "amber", "2 sessions", "scouts: 2 sessions"],
    ]);
    expect(barParts(split).map((p) => [p.share.id, p.cost])).toEqual([["chief", 2], ["hand", 6]]);
  });
});

describe("the roles' colours", () => {
  it("are distinct for any number of roles, and a new role changes none", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ id: `r${i}`, group: i % 5 === 0 }));
    const colors = roleColors(many);
    expect(new Set([...colors.values()].map((c) => `${c.tint}/${c.round}`)).size).toBe(15);
    expect([...colors].filter(([, c]) => c.tint === "purple").map(([id]) => id)).toEqual(["r0", "r5", "r10"]);
    expect([...roleColors(many.slice(0, 9))]).toEqual([...colors].slice(0, 9));
    expect(colors.get("r1")).toEqual({ tint: ROLE_TINTS[0], round: 0 });
  });
});

it("names in a sentence", () => {
  expect([namesText([]), namesText(["a"]), namesText(["a", "b"]), namesText(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
});

it("the providers' agents come after the built-ins of the main list", () => {
  const of = (...builtins: boolean[]): number => beforeProviders(builtins.map((builtin) => ({ builtin })));
  expect([of(), of(true, true), of(true, false, false), of(false)]).toEqual([0, 2, 1, 0]);
});
