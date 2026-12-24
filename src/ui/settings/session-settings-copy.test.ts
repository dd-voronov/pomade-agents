import { describe, expect, it } from "vitest";

import type { TranscriptFolder } from "../../shared/session-settings.ts";
import { archivedText, askArchiveText, bytesText, holdsText, sessionsText } from "./session-settings-copy.ts";

describe("the words of the sessions' settings", () => {
  it("count sessions", () => {
    expect([0, 1, 1234].map(sessionsText)).toEqual(["0 sessions", "1 session", "1,234 sessions"]);
  });

  it("say what a folder holds", () => {
    const folder: TranscriptFolder = { path: "/x", shown: "/x", provider: "claude-code", source: "agent", agents: 1, found: true, sessions: 12 };
    expect(holdsText(folder)).toBe("Claude Code, 12 sessions");
    expect(holdsText({ ...folder, agents: 3 })).toBe("Claude Code, 3 agents, 12 sessions");
    expect(holdsText({ ...folder, provider: "codex", found: false, sessions: 0 })).toBe("Codex, no sessions yet");
    // The sessions of an added folder that is gone show from the copies.
    expect(holdsText({ ...folder, source: "added", agents: 0, found: false })).toBe("Claude Code, 12 sessions");
  });

  it("give disk space in the unit that reads best", () => {
    expect([0, 1, 512, 999, 1000, 4_240_000, 9_960_000, 38_400_000, 999_600_000, 2_500_000_000].map(bytesText)).toEqual(["0 bytes", "1 byte", "512 bytes", "999 bytes", "1 KB", "4.2 MB", "10 MB", "38 MB", "1 GB", "2.5 GB"]);
  });

  it("name how many sessions lose their originals before the archive is turned on", () => {
    expect(askArchiveText({ oldEnough: 63, afterDays: 3 }).lead).toBe("The original files of 63 sessions will be removed from the agents’ folders.");
    expect(askArchiveText({ oldEnough: 1, afterDays: 3 }).lead).toBe("The original files of 1 session will be removed from the agents’ folders.");
    expect(askArchiveText({ oldEnough: 0, afterDays: 3 })).toEqual({ lead: "No session is old enough now.", rest: "From now on, each one’s original files are removed 3 days after it is done." });
  });

  it("say what the archive freed", () => {
    expect(archivedText({ archived: 0, freedBytes: 0 })).toBe("None");
    expect(archivedText({ archived: 12, freedBytes: 38_400_000 })).toBe("12 sessions, 38 MB freed");
  });
});
