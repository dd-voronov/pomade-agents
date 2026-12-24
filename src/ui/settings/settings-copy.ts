// The Settings page's words: counts, the Remove warning, what a toast says after a change, and why one failed.

import { HostError } from "pomade-kit/sdk";

import type { SkillFolder } from "../../shared/skills.ts";

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A folder's links column: "5 links from 3 agents", or "no links". */
export function linksText(folder: Pick<SkillFolder, "links" | "agents">): string {
  return folder.links === 0 ? "no links" : `${plural(folder.links, "link")} from ${plural(folder.agents.length, "agent")}`;
}

/** The warning's lead before removing a folder links depend on. */
export function dependText(folder: Pick<SkillFolder, "links" | "agents">): string {
  return `${plural(folder.links, "skill link")} in ${plural(folder.agents.length, "agent")} ${folder.links === 1 ? "depends" : "depend"} on this folder`;
}

/** The toast after a folder was added. */
export function addedText(path: string, skills: number): string {
  return skills === 0 ? `Added ${path} — it holds no skills yet (no SKILL.md found).` : `Added ${path}: Add skill now offers its ${plural(skills, "skill")}.`;
}

export const removedText = (path: string): string => `Removed ${path} from Skill folders.`;

export const refusedText = (path: string, reason: string): string => `${path} was not added. ${reason}`;

/** Why a change did not go through, `unchanged` first, in plain words; the backend's own message is the hover text. */
export function failureOf(err: unknown, unchanged: string): { text: string; title: string } {
  const message = err instanceof Error ? err.message : String(err);
  const code = err instanceof HostError ? err.code : null;
  const cause =
    code === "not-ready" || code === "invalid-params" || code === "not-found"
      ? message
      : code === "io-error"
        ? "The settings file could not be written."
        : code === "app-absent" || code === "app-not-responding"
          ? "The Agents backend is not answering."
          : "Something went wrong.";
  return { text: `${unchanged} ${cause}`, title: message };
}
