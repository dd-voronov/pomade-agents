// The words of Settings › Sessions to watch, Transcript folders and Archive (docs/contracts/skills-and-settings.md "Session settings").

import type { ArchiveState, TranscriptFolder, WatchChoice } from "../../shared/session-settings.ts";
import { PROVIDER_LABELS } from "../sessions/detail-model.ts";
import { plural } from "./settings-copy.ts";

/** "1,234 sessions". */
export const sessionsText = (count: number): string => `${count.toLocaleString("en-US")} session${count === 1 ? "" : "s"}`;

export const WATCH_TEXTS: Record<WatchChoice, { label: string; text: string; chosen: string }> = {
  all: { label: "Every session found", text: "Wherever it was started", chosen: "Every session found is watched." },
  workspace: { label: "Only sessions in the workspace", text: "Started in the workspace folder or below it, or open in Pomade now", chosen: "Only sessions in the workspace are watched." },
};

/** What a folder holds: "Claude Code, 3 agents, 12 sessions". */
export function holdsText({ provider, source, agents, found, sessions }: TranscriptFolder): string {
  const parts = [PROVIDER_LABELS[provider]];
  if (source === "agent" && agents !== 1) parts.push(plural(agents, "agent"));
  // An agent makes its folder with its first session.
  parts.push(!found && source === "agent" ? "no sessions yet" : sessionsText(sessions));
  return parts.join(", ");
}

const UNITS = ["bytes", "KB", "MB", "GB", "TB"];

/** Disk space as macOS counts it, in thousands: "512 bytes", "4.2 MB", "38 GB". */
export function bytesText(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (unit < UNITS.length - 1 && value >= 999.5) {
    value /= 1000;
    unit += 1;
  }
  const shown = unit === 0 || value >= 9.95 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${shown} ${unit === 0 && shown === 1 ? "byte" : UNITS[unit]}`;
}

/** What is asked before the archive is turned on: how many sessions lose their originals now. */
export function askArchiveText({ oldEnough, afterDays }: Pick<ArchiveState, "oldEnough" | "afterDays">): { lead: string; rest: string } {
  if (oldEnough === 0) return { lead: "No session is old enough now.", rest: `From now on, each one’s original files are removed ${afterDays} days after it is done.` };
  const whose = `The original files of ${sessionsText(oldEnough)}`;
  return { lead: `${whose} will be removed from the agents’ folders.`, rest: "Each only after the app has checked its copy." };
}

/** The Archived line's value: "12 sessions, 38 MB freed". */
export const archivedText = ({ archived, freedBytes }: Pick<ArchiveState, "archived" | "freedBytes">): string => (archived === 0 ? "None" : `${sessionsText(archived)}, ${bytesText(freedBytes)} freed`);
