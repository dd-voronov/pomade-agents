import { describe, expect, it } from "vitest";

import { MOVE_REASONS, type MoveReason } from "../../shared/session-kinds.ts";
import { testSession } from "../../shared/test-sessions.ts";
import { changingKind, kindSetText, kindTooltip, kindUndoCalls, moveText } from "./kind-model.ts";

const NOW = new Date(2026, 10, 17, 15, 0);
const AT = new Date(2026, 10, 17, 14, 5).toISOString();

const yours = testSession({ id: "yours", record: { id: "yours", provider: "claude-code", agent: "claude", status: "active", name: "Cards" } });
const crew = testSession({ id: "crew", kind: "crew", kindFound: "crew" });
const marked = testSession({ id: "marked", kind: "test", kindFound: "background", kindByHand: true });
const byId = new Map([yours, crew, marked].map((s) => [s.id, s]));
const ids = ["yours", "crew", "marked", "gone"];

describe("a kind in words", () => {
  it("says how the app knows it, or that the user set it", () => {
    expect(kindTooltip(crew)).toBe("Crew: an app such as Crew runs it");
    expect(kindTooltip(marked)).toBe("Test, set by you");
  });
});

describe("why the app moved a status", () => {
  it("names the status, the reason and when", () => {
    expect(moveText({ move: { to: "finished", at: AT, why: "tab-closed" } }, NOW)).toBe("Finished: its tab was closed · today, 14:05");
  });

  it("has words for every reason, and none for a status the user set", () => {
    for (const why of Object.keys(MOVE_REASONS) as MoveReason[]) expect(moveText({ move: { to: "done", at: AT, why } }, NOW)).not.toContain("undefined");
    expect(moveText({ move: null }, NOW)).toBeNull();
  });
});

describe("changing the kind", () => {
  it("changes the sessions of another kind; to let the app decide, those the user set", () => {
    expect(changingKind(ids, "crew", byId).map((s) => s.id)).toEqual(["yours", "marked"]);
    expect(changingKind(ids, null, byId).map((s) => s.id)).toEqual(["marked"]);
  });

  it("says what was changed", () => {
    expect(kindSetText([yours], "test")).toBe("Kind of “Cards”: Test");
    expect(kindSetText([yours, crew], "test")).toBe("Kind of 2 sessions: Test");
    expect(kindSetText([marked], null)).toMatch(/: Background, as the app found$/);
    expect(kindSetText([marked, crew], null)).toBe("Kind of 2 sessions: as the app found");
  });

  it("undoes to what the user had set, else to the app's own", () => {
    expect(kindUndoCalls([yours, crew, marked])).toEqual([
      { kind: null, ids: ["yours", "crew"] },
      { kind: "test", ids: ["marked"] },
    ]);
  });
});
