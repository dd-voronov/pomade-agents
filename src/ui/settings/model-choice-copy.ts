// The words of Settings › Accounts and Settings › Models by difficulty.

import type { LimitAccount, LimitsAnswer } from "../../shared/limits.ts";
import { MODEL_NAMES, modelOf, type Level, type LevelMap, type ModelChoice } from "../../shared/model-choice.ts";
import { momentText, noAccounts, planText } from "../limits/limits-model.ts";

export const LEVEL_HINTS: Record<Level, string> = {
  low: "Small, clear work",
  medium: "Used when no difficulty is given",
  high: "Tricky or risky work",
  premium: "Only when you ask for it",
};

/** "Claude Max · me@example.com"; a Codex login may tell neither. */
export const accountText = (account: LimitAccount): string => [planText(account), account.email ?? ""].filter((part) => part !== "").join(" · ") || "E-mail not known";

/** What stands in the place of the accounts when there is none. */
export function noAccountsText(limits: LimitsAnswer | null): string {
  const { state } = noAccounts(limits);
  if (state === "reading") return "Reading the accounts…";
  if (state === "problem") return limits?.problem ?? "";
  return state === "unknown" ? "The accounts could not be read." : "No agent is signed in to a Claude account.";
}

/** Accounts in the list serve no start when they are Codex's, or when every agent on them is hidden. */
function signedOutText(accounts: readonly LimitAccount[]): string {
  if (accounts.some((account) => account.provider === "claude")) return "Only hidden agents are signed in";
  return accounts.length > 0 ? "No Claude account is signed in" : "No account is signed in";
}

/** What a start would get now: the main line, and why when it is not simply the level's model. `bad`: no start. */
export interface StartNow {
  text: string;
  why: string;
  bad: boolean;
}

export function startNow(choice: ModelChoice, level: Level, levels: LevelMap, accounts: readonly LimitAccount[], now: Date): StartNow {
  if (!choice.chosen) {
    const text =
      choice.code === "used-up"
        ? `Waits until ${choice.resetsAt === null ? "the reset" : momentText(new Date(choice.resetsAt), now)}`
        : choice.code === "none-automatic"
          ? "No account may be used"
          : choice.code === "not-signed-in"
            ? signedOutText(accounts)
            : choice.code === "settings-unusable"
              ? "The settings cannot be read"
              : "The accounts are not read yet";
    return { text, why: "", bad: true };
  }
  const model = modelOf(choice.model);
  const account = accounts.find((a) => a.id === choice.account)?.name ?? choice.agent;
  const why = choice.leftPercent === null ? "limits unknown" : choice.code === "fallback" ? `${MODEL_NAMES[levels[level]]} is used up` : choice.band === "near-floor" ? "little left" : "";
  return { text: `${model === null ? choice.model : MODEL_NAMES[model]} on ${account}`, why, bad: false };
}
