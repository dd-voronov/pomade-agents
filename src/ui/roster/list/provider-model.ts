// What the Roster shows of an agent provider's agent (ARCHITECTURE §3.3): the agent it reported, the
// counts of the sessions it reported, the agents that ran them, and the split by role with a colour for
// each role. Roles are the provider's own, any number of them.

import type { AppPage } from "pomade-kit/protocol";

import type { ReportedAgent } from "../../../shared/providers.ts";
import type { ProviderCounts, RoleCounts, WeekCounts } from "../../../shared/work-sessions.ts";
import { noProviderCounts } from "../agent-counts-model.ts";
import { formatMoney } from "../../sessions/table-model.ts";
import { sessionCount, weekText, type AgentView } from "./roster-model.ts";

/** The tint of a role that works for groups: that of its sessions' marks. */
const GROUP_TINT = "purple";
/** The tints of the other roles, taken in turn. */
export const ROLE_TINTS = ["accent", "teal", "amber", "green", "red", "blue"] as const;

/** A role's colour: a tint, darker with every round once each tint is taken. */
export type RoleColor = { tint: typeof GROUP_TINT | (typeof ROLE_TINTS)[number]; round: number };

/** One role's part of the week. */
export type RoleShare = { id: string; label: string; week: WeekCounts; color: RoleColor };

/** An agent that ran a provider's sessions; `page`: the roster has a page for it. */
export type RanBy = { id: string; name: string; page: boolean };

/** One provider's agent as a card or a row shows it. */
export type ProviderView = {
  /** The provider's app id. */
  app: string;
  name: string;
  role: string;
  /** SVG text of another app: only for `ProviderIcon`. */
  icon: string;
  /** The page of the provider's app with its settings; `null` while it has none. */
  settings: AppPage | null;
  lastActiveAt: string | null;
  week: ProviderCounts["week"];
  /** Without its own agent, whose folder is its own (`ProviderAgent.folder`). */
  ranBy: RanBy[];
  /** The roles with a session or a cost this week. */
  split: RoleShare[];
};

/** Every role's colour, by id: the roles that work for groups are purple, the others take the tints in
 *  turn. `roles` come in the order of their first sessions, so a new role never recolours another. */
export function roleColors(roles: readonly Pick<RoleCounts, "id" | "group">[]): ReadonlyMap<string, RoleColor> {
  const colors = new Map<string, RoleColor>();
  let groups = 0;
  let others = 0;
  for (const { id, group } of roles) {
    if (group) colors.set(id, { tint: GROUP_TINT, round: groups++ });
    else {
      colors.set(id, { tint: ROLE_TINTS[others % ROLE_TINTS.length] ?? "accent", round: Math.floor(others / ROLE_TINTS.length) });
      others += 1;
    }
  }
  return colors;
}

/** The agents of the providers that are there, in the answer's order. */
export function providerViews(reported: readonly ReportedAgent[], counts: ReadonlyMap<string, ProviderCounts>, agents: readonly Pick<AgentView, "id" | "name" | "orphan">[]): ProviderView[] {
  const known = new Map(agents.map((a) => [a.id, a]));
  return reported
    .filter((r) => r.present)
    .map(({ app, agent, idTaken }) => {
      const { lastActiveAt, week, roles, agents: ran } = counts.get(app) ?? noProviderCounts(app);
      const colors = roleColors(roles);
      return {
        app,
        name: agent.name,
        role: agent.role,
        icon: agent.icon,
        settings: agent.settings ?? null,
        lastActiveAt,
        week,
        ranBy: ran.filter((id) => idTaken || id !== agent.id).map((id) => ({ id, name: known.get(id)?.name ?? id, page: known.get(id)?.orphan === false })),
        split: roles.flatMap((r) => {
          const color = colors.get(r.id);
          return color === undefined || (r.week.sessions === 0 && r.week.costUsd === null) ? [] : [{ id: r.id, label: r.labelMany, week: r.week, color }];
        }),
      };
    });
}

/** A role's figure: its ~$, or its sessions when none of them ran on a model with a price. */
export const shareText = ({ week }: RoleShare): string => (week.costUsd === null ? sessionCount(week.sessions) : formatMoney(week.costUsd));

/** "Crewmates: 3 sessions · ~$4.20". */
export const shareTitle = (share: RoleShare): string => `${share.label}: ${weekText(share.week)}`;

/** The parts of the bar: the roles with a known cost above zero, each as wide as its share of their sum. */
export function barParts(split: readonly RoleShare[]): { share: RoleShare; cost: number }[] {
  return split.flatMap((share) => (share.week.costUsd !== null && share.week.costUsd > 0 ? [{ share, cost: share.week.costUsd }] : []));
}

/** What stands before the i-th of `n` names in a sentence: "a, b and c". */
export const joint = (i: number, n: number): string => (i === 0 ? "" : i === n - 1 ? " and " : ", ");

/** "claude", "claude and codex", "a, b and c". */
export const namesText = (names: readonly string[]): string => names.map((name, i) => joint(i, names.length) + name).join("");

/** How many agents of the main list come before the providers': the built-ins, which lead it. */
export function beforeProviders(shown: readonly Pick<AgentView, "builtin">[]): number {
  const at = shown.findIndex((a) => !a.builtin);
  return at === -1 ? shown.length : at;
}
