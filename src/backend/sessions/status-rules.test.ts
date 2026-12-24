import { SESSION_STATUSES, type SessionStatus } from "pomade-kit/protocol";
import { describe, expect, it } from "vitest";

import { MOVE_REASONS, SESSION_KINDS, isRecordedMove } from "../../shared/session-kinds.ts";
import type { SessionRecord } from "../../shared/sessions.ts";
import { afterCause, isTold, lastChange, moveOf, statusAfter, withStatus, type StatusCause } from "./status-rules.ts";

const AT = "2026-11-19T08:00:00.000Z";
const LATER = "2026-11-19T09:00:00.000Z";
const record = (status: SessionStatus, patch: Partial<SessionRecord> = {}): SessionRecord => ({ id: "s1", provider: "claude-code", agent: "claude", status, ...patch });
const CAUSES: readonly StatusCause[] = ["tab-closed", "exit", "clear", "quiet", "ended", "no-tab", "run-ended", "run-failed", "run-stopped", "new-turn"];
/** The records a status can come with: set by the user, by the app, not known. */
const recordsOf = (status: SessionStatus): SessionRecord[] => [record(status), withStatus(record("active"), status, AT), withStatus(record("active"), status, AT, "exit")];

describe("the moves the app makes", () => {
  it.each<StatusCause>(["tab-closed", "exit", "clear", "quiet", "ended", "no-tab"])("%s: Active → Finished, whatever the kind; every other status stays", (cause) => {
    for (const kind of SESSION_KINDS) {
      for (const status of SESSION_STATUSES) expect(statusAfter(cause, record(status), kind)).toBe(status === "active" ? "finished" : null);
    }
  });

  it("a new turn: Finished, On hold and Done → Active; Done–skip/Failed stays, and so does what a closed task made Done", () => {
    for (const kind of SESSION_KINDS) {
      expect(SESSION_STATUSES.map((status) => statusAfter("new-turn", record(status), kind))).toEqual([null, "active", "active", "active", null]);
      expect(statusAfter("new-turn", record("done", { closedTask: { id: "quiz-3", madeDone: true } }), kind)).toBeNull();
      expect(statusAfter("new-turn", record("done", { closedTask: { id: "quiz-3" } }), kind)).toBe("active");
    }
  });

  it.each<[StatusCause, SessionStatus]>([["run-ended", "done"], ["run-failed", "done-skip"], ["run-stopped", "done-skip"]])("%s: a Job, Active or Finished by the app, → %s; what the user set stays", (cause, to) => {
    expect(afterCause(cause, record("active"), "job", LATER)).toEqual(record(to, { moved: { to, why: cause, at: LATER } }));
    expect(statusAfter(cause, withStatus(record("active"), "finished", AT, "exit"), "job")).toBe(to);
    expect(statusAfter(cause, withStatus(record("active"), "finished", AT), "job")).toBeNull();
    for (const status of ["on-hold", "done", "done-skip"] as const) expect(statusAfter(cause, record(status), "job")).toBeNull();
  });

  it.each<StatusCause>(["run-ended", "run-failed", "run-stopped"])("%s: any other kind, Active, → Finished, for its run ended", (cause) => {
    for (const kind of SESSION_KINDS.filter((k) => k !== "job")) {
      expect(afterCause(cause, record("active"), kind, LATER).moved).toEqual({ to: "finished", why: "run-ended", at: LATER });
      for (const status of SESSION_STATUSES.filter((s) => s !== "active")) expect(statusAfter(cause, record(status), kind)).toBeNull();
    }
  });

  it("never lead a session of kind Yours to Done or Done–skip/Failed", () => {
    for (const cause of CAUSES) {
      for (const status of SESSION_STATUSES) {
        for (const from of recordsOf(status)) {
          const to = afterCause(cause, from, "yours", LATER);
          if (to !== from) expect(["active", "finished"], `${cause} from ${status}`).toContain(to.status);
        }
      }
    }
  });

  it("leave why in the record: a reason that leads to that status", () => {
    for (const cause of CAUSES) {
      for (const kind of SESSION_KINDS) {
        for (const from of SESSION_STATUSES.flatMap(recordsOf)) {
          const to = afterCause(cause, from, kind, LATER);
          if (to === from) continue;
          expect(isRecordedMove(to.moved)).toBe(true);
          const move = moveOf(to);
          expect(move).toEqual({ to: to.status, why: move?.why, at: LATER });
          expect(move === null ? [] : (MOVE_REASONS[move.why] as readonly SessionStatus[])).toContain(to.status);
        }
      }
    }
  });

  it("are told to other apps, but for what nobody watched ending and the sorting of old sessions", () => {
    expect(CAUSES.filter(isTold)).toEqual(["tab-closed", "exit", "clear", "quiet", "new-turn"]);
  });
});

describe("the last change of a status", () => {
  it("is the app's or the user's, a user's change clearing why", () => {
    const moved = afterCause("exit", record("active"), "yours", AT);
    expect(moveOf(moved)).toEqual({ to: "finished", why: "exit", at: AT });
    const back = withStatus(moved, "active", LATER);
    expect([lastChange(back), moveOf(back)]).toEqual([{ to: "active", at: LATER }, null]);
  });

  it("is void once the status is another: changed by hand, or by an app that keeps none", () => {
    const byHand: SessionRecord = { ...afterCause("exit", record("active"), "yours", AT), status: "done" };
    expect([lastChange(byHand), moveOf(byHand), lastChange(record("done"))]).toEqual([null, null, null]);
  });
});
