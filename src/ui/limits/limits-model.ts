// The accounts' limits in words and tones (ARCHITECTURE §3.9), for the Roster and Live now. Bars and full rows
// say the share used, as Claude's own `/usage` does. An account in short says one number, the share
// left: of its longest limit, or of a shorter one that is nearly gone, which stops work first.

import { runsOutAt } from "../../shared/limits-pace.ts";
import { readingKnown, type LimitAccount, type LimitAgent, type LimitsAnswer, type LimitWindow } from "../../shared/limits.ts";

/** `off`: the numbers are from too long ago to say anything of now. */
export type LimitTone = "ok" | "warn" | "bad" | "off";

/** From this share used on a limit is amber, and a shorter one may stand for its account. */
const WARN_USED = 75;
const BAD_USED = 90;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** From this many days on, hours say nothing more. */
const WHOLE_DAYS = 10;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const toneOf = (window: LimitWindow): LimitTone => (window.usedPercent >= BAD_USED ? "bad" : window.usedPercent >= WARN_USED ? "warn" : "ok");

/** The share used as a whole number; 100 only when nothing is left. */
export const usedOf = (window: LimitWindow): number => (window.usedPercent >= 100 ? 100 : Math.min(99, Math.round(window.usedPercent)));
export const leftOf = (window: LimitWindow): number => 100 - usedOf(window);

// ── Times ──────────────────────────────────────────────────────────────────

const pad = (n: number): string => String(n).padStart(2, "0");
export const clockText = (at: Date): string => `${pad(at.getHours())}:${pad(at.getMinutes())}`;
const dayText = (at: Date): string => `${WEEKDAYS[at.getDay()] ?? ""} ${at.getDate()} ${MONTHS[at.getMonth()] ?? ""}`;

/** "today 14:00", "Mon 30 Nov, 10:00". */
export const momentText = (at: Date, now: Date): string => (at.toDateString() === now.toDateString() ? `today ${clockText(at)}` : `${dayText(at)}, ${clockText(at)}`);

/** When a limit runs out: a guess, so to the day, and to the minute only today. */
export const runsOutText = (at: Date, now: Date): string => (at.toDateString() === now.toDateString() ? momentText(at, now) : dayText(at));

/** The time to `iso`: "2 h 20 min", "6 d 22 h", "16 d"; "now" once it has passed. */
export function timeLeft(iso: string, now: Date): string {
  const ms = Date.parse(iso) - now.getTime();
  if (ms <= 0) return "now";
  const minutes = Math.max(1, Math.floor(ms / MINUTE));
  const hours = Math.floor(ms / HOUR);
  const days = Math.floor(ms / DAY);
  if (days >= WHOLE_DAYS) return `${Math.round(ms / DAY)} d`;
  if (days > 0) return hours % 24 === 0 ? `${days} d` : `${days} d ${hours % 24} h`;
  if (hours > 0) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return `${minutes} min`;
}

/** The same in one unit: "3 d", hours in the last day, minutes in the last hour. */
export function timeLeftShort(iso: string, now: Date): string {
  const ms = Date.parse(iso) - now.getTime();
  if (ms >= DAY) return `${Math.round(ms / DAY)} d`;
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)} h`;
  return timeLeft(iso, now);
}

/** "just now", "3 min ago", "2 h ago". */
export function agoText(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(iso)) / MINUTE);
  if (minutes < 1) return "just now";
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}

/** When a reading was made: its time today, its day before that. */
export const readText = (iso: string, now: Date): string => {
  const at = new Date(iso);
  return at.toDateString() === now.toDateString() ? clockText(at) : `${dayText(at)}, ${clockText(at)}`;
};

// ── Windows ────────────────────────────────────────────────────────────────

/** A window's length in words: "5 hours" and "5 h", "Week", "30 days" and "30 d". */
function spanText(seconds: number, short: boolean): string {
  const hours = Math.round(seconds / 3600);
  if (hours === 7 * 24) return "Week";
  if (hours >= 24) {
    const days = Math.round(hours / 24);
    return short ? `${days} d` : `${days} day${days === 1 ? "" : "s"}`;
  }
  return short ? `${hours} h` : `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** A window whose length is not known goes by the provider's word for it: `monthly_all` is "Monthly all". */
const idText = (id: string): string => {
  const words = id.replace(/[_:-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** "5 hours", "Week"; one that bounds a single model names it: "Fable, week". */
export function windowLabel({ id, seconds, scope }: LimitWindow): string {
  if (scope === null) return seconds === null ? idText(id) : spanText(seconds, false);
  return seconds === null ? scope.name : `${scope.name}, ${spanText(seconds, false).toLowerCase()}`;
}

/** "5 h", "Week", "Fable". */
export function windowShort({ id, seconds, scope }: LimitWindow): string {
  return scope !== null ? scope.name : seconds === null ? idText(id) : spanText(seconds, true);
}

/** The tooltip: both shares, the exact reset, and when it runs out before it. */
export function windowTip(window: LimitWindow, now: Date): string {
  const { resetsAt } = window;
  const parts = [`${windowLabel(window)}: ${usedOf(window)}% used, ${leftOf(window)}% left.`];
  if (resetsAt !== null) parts.push(`Resets ${momentText(new Date(resetsAt), now)} (${Date.parse(resetsAt) <= now.getTime() ? "now" : `in ${timeLeft(resetsAt, now)}`}).`);
  const out = runsOutAt(window, now.getTime());
  if (out !== null) parts.push(`At this pace it runs out ${runsOutText(out, now)}.`);
  return parts.join(" ");
}

/** The line under a window's bar, and whether it says something to act on. */
export function windowNote(window: LimitWindow, known: boolean, now: Date): { text: string; strong: boolean } {
  if (!known) return { text: "unknown now", strong: false };
  const { resetsAt } = window;
  if (resetsAt === null) return { text: window.usedPercent > 0 ? "reset time unknown" : "not started", strong: false };
  const reset = momentText(new Date(resetsAt), now);
  if (window.usedPercent >= 100) return { text: `back ${reset}`, strong: true };
  const out = runsOutAt(window, now.getTime());
  return out === null ? { text: `resets ${reset}`, strong: false } : { text: `runs out ${runsOutText(out, now)}`, strong: true };
}

// ── Accounts ───────────────────────────────────────────────────────────────

/** The window that stands for the account in short: its longest, unless a shorter one is nearly gone
 *  and has less left. A window of one model stands only for an account that has no other. */
export function leadWindow(windows: readonly LimitWindow[]): LimitWindow | null {
  const whole = windows.filter((w) => w.scope === null);
  const pool = [...(whole.length > 0 ? whole : windows)].sort((a, b) => (a.seconds ?? 0) - (b.seconds ?? 0));
  const longest = pool.at(-1);
  if (longest === undefined) return null;
  return pool.slice(0, -1).find((w) => w.usedPercent >= WARN_USED && w.usedPercent > longest.usedPercent) ?? longest;
}

/** An account in short. `share` is "23% left", or the word that stands where no number does. */
export interface Brief {
  tone: LimitTone;
  share: string;
  /** The time to the reset; `null` with none to tell. */
  time: string | null;
  tip: string | null;
}

export function briefOf(account: LimitAccount, now: Date): Brief {
  const lead = readingKnown(account, now) ? leadWindow(account.windows) : null;
  if (lead === null) return { tone: "off", share: account.state === "pending" ? "reading…" : "unknown", time: null, tip: null };
  return { tone: toneOf(lead), share: `${leftOf(lead)}% left`, time: lead.resetsAt === null ? null : timeLeftShort(lead.resetsAt, now), tip: windowTip(lead, now) };
}

const PRODUCTS: Record<LimitAccount["provider"], string> = { claude: "Claude", codex: "ChatGPT" };

/** "Claude Max"; "" when the plan is not known. */
export const planText = ({ provider, plan }: LimitAccount): string => (plan === null ? "" : `${PRODUCTS[provider]} ${plan.charAt(0).toUpperCase()}${plan.slice(1).replace(/_/g, " ")}`);

/** What is wrong with the account's reading; `null` when it is current. */
export function readProblem(account: LimitAccount, now: Date): string | null {
  if (account.state === "pending") return null;
  if (account.readAt === null) return "Could not read";
  if (account.state === "unreadable") return `Could not read since ${readText(account.readAt, now)}`;
  return readingKnown(account, now) ? null : `Last read ${readText(account.readAt, now)}`;
}

/** The roster ids of the agents in one state, in the roster's order. */
export const agentsIn = (answer: LimitsAnswer, state: LimitAgent["state"]): string[] => answer.agents.filter((a) => a.state === state).map((a) => a.agent);

/** What stands in the place of the accounts when there is none, and in the header in short. */
export function noAccounts(answer: LimitsAnswer | null): { state: "reading" | "problem" | "unknown" | "signed-out"; short: string } {
  if (answer === null || answer.checkedAt === null) return { state: "reading", short: "reading…" };
  if (answer.problem !== null) return { state: "problem", short: "unknown" };
  if (agentsIn(answer, "unknown").length > 0) return { state: "unknown", short: "unknown" };
  return { state: "signed-out", short: answer.agents.length > 0 && agentsIn(answer, "signed-out").length === 0 ? "no subscription" : "not signed in" };
}

/** True for an agent known to have no login. */
export const isSignedOut = (answer: LimitsAnswer | null, agent: string): boolean => answer?.agents.some((a) => a.agent === agent && a.state === "signed-out") === true;

/** The account a card names: `undefined` when it names none — fewer than two accounts of the agent's provider, or an
 *  agent the limits say nothing of; `null` for an agent on no account. */
export function cardAccount(answer: LimitsAnswer | null, agent: string): LimitAccount | null | undefined {
  const standing = answer?.agents.find((a) => a.agent === agent);
  if (answer === null || standing === undefined) return undefined;
  if (answer.accounts.filter((a) => a.provider === "claude").length < 2) return undefined;
  return answer.accounts.find((a) => a.id === standing.account) ?? null;
}
