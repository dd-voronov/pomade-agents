import { describe, expect, it } from "vitest";

import type { ScheduleFields } from "../../../shared/analysis-starting.ts";
import { draftOf, draftProblem, fieldsOf, jobWords, nextRuns, padTime, readDraft, runText, timeAfter, wordsOf, type ScheduleDraft } from "./schedule.ts";

const now = new Date(2026, 11, 18, 15, 40);
const draft = (patch: Partial<ScheduleDraft>): ScheduleDraft => ({ ...draftOf(null), ...patch });

describe("a schedule in the editor", () => {
  it("comes out as it went in, in each shape", () => {
    const cases: [ScheduleFields, string][] = [
      [{ every: { minutes: 30 } }, "every 30 min"],
      [{ every: { hours: 2, from: "09:00", to: "19:00" }, only: "weekdays" }, ""],
      [{ daily: { at: ["03:00"] } }, "daily at 03:00"],
      [{ daily: { at: ["07:00", "14:00"] }, only: "weekdays" }, "weekdays at 07:00 and 14:00"],
      [{ weekly: { days: ["mon", "thu"], at: ["09:00"] } }, ""],
      [{ monthly: { days: [1, 15, "last", "first mon", "last fri"], at: ["09:00"] } }, ""],
    ];
    for (const [fields, words] of cases) {
      expect(fieldsOf(draftOf(fields))).toEqual(fields);
      if (words !== "") expect(wordsOf(fields)).toBe(words);
      expect(wordsOf(fields), JSON.stringify(fields)).not.toMatch(/\b\d:\d\d/);
    }
  });

  it("reads the forms a job's file may have", () => {
    expect(fieldsOf(draftOf({ daily: { at: "3:00" } }))).toEqual({ daily: { at: ["03:00"] } });
    expect(draftOf({ every: { hours: 2, from: "9:00" } })).toMatchObject({ within: true, from: "09:00", to: "23:59" });
  });

  it("proposes daily for what cannot be edited here", () => {
    expect(wordsOf(fieldsOf(draftOf(null)))).toBe("daily at 03:00");
    expect(draftOf({ once: { date: "2027-01-01", at: "9:00" } })).toEqual(draftOf(null));
    expect(jobWords("on Jan 1, 2027 at 9:00")).toBe("on Jan 1, 2027 at 09:00");
  });

  it("keeps what the other shapes had", () => {
    const weekly = draft({ shape: "weekly", days: ["tue"], every: "15" });
    expect(fieldsOf({ ...weekly, shape: "every", unit: "minutes" })).toEqual({ every: { minutes: 15 } });
    expect(fieldsOf({ ...weekly, shape: "daily" })).toEqual({ daily: { at: ["03:00"] } });
  });
});

describe("what is wrong with a draft", () => {
  it("is said in a sentence, exactly when it cannot be read", () => {
    const cases: [Partial<ScheduleDraft>, string | null][] = [
      [{}, null],
      [{ times: ["25:00"] }, "A time goes from 00:00 to 23:59, and each stands once."],
      [{ times: ["03:00", ""] }, "A time goes from 00:00 to 23:59, and each stands once."],
      [{ shape: "weekly", days: [] }, "Choose at least one day."],
      [{ shape: "monthly", monthDays: [] }, "Choose at least one day."],
      [{ shape: "every", every: "" }, "Type a whole number from 1 on."],
      [{ shape: "every", every: "0" }, "Type a whole number from 1 on."],
      [{ shape: "every", every: "2.5" }, "Type a whole number from 1 on."],
      [{ shape: "every", within: true, from: "9" }, "A time goes from 00:00 to 23:59."],
      [{ shape: "every", within: true, from: "21:00", to: "09:00" }, "The first time must come before the second."],
      [{ shape: "every", every: "99999" }, "Type fewer hours, or choose Daily."],
      [{ shape: "every", every: "99999", unit: "minutes" }, "Type fewer minutes, or choose hours."],
    ];
    for (const [patch, problem] of cases) {
      expect(draftProblem(draft(patch)), JSON.stringify(patch)).toBe(problem);
      expect(readDraft(draft(patch)).ok, JSON.stringify(patch)).toBe(problem === null);
    }
  });
});

describe("times", () => {
  it("tells the next runs", () => {
    const texts = (patch: Partial<ScheduleDraft>): string[] => nextRuns(draft(patch), 3, now).map((run) => runText(run, now));
    expect(texts({})).toEqual(["tomorrow 03:00", "Sun 03:00", "Mon 03:00"]);
    expect(texts({ times: ["18:00"] })[0]).toBe("today 18:00");
    expect(texts({ shape: "monthly", times: ["09:00"] })[0]).toBe("Fri, Jan 1, 2027 09:00");
    expect(texts({ times: ["x"] })).toEqual([]);
  });

  it("pads a typed time and proposes the next one", () => {
    expect([padTime(" 3:05 "), padTime("24:00"), padTime("")]).toEqual(["03:05", null, null]);
    expect([timeAfter(["03:00"]), timeAfter(["09:00", "16:59"]), timeAfter(["17:00"]), timeAfter(["x"]), timeAfter([])]).toEqual(["10:00", "23:59", "", "", ""]);
  });
});
