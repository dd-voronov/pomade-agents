import { describe, expect, it } from "vitest";

import { targetRoute } from "./open-target.ts";
import { analysisPageOf, graphKeysOf, sessionOf, viewFor } from "./routes.ts";

describe("the route of a target", () => {
  it("is one its page reads the target from", () => {
    expect(sessionOf(targetRoute({ kind: "session", id: "a/b" }))).toEqual({ id: "a/b", results: false });
    expect(sessionOf(targetRoute({ kind: "session", id: "a/b", results: true }))).toEqual({ id: "a/b", results: true });
    expect(analysisPageOf(targetRoute({ kind: "piece", id: "sig-0012" }))).toEqual({ page: "graph", target: "sig-0012" });
    const found = targetRoute({ kind: "graph", session: "a/b", outcome: "new" });
    expect([analysisPageOf(found), graphKeysOf(found)]).toEqual([{ page: "graph", target: null }, [{ key: "session-id", value: "a/b" }, { key: "outcome", value: "new" }]]);
    expect(analysisPageOf(targetRoute({ kind: "suggestion", id: 7 }))).toEqual({ page: "suggestions", target: "7" });
    expect(viewFor("tab", targetRoute({ kind: "settings" }))).toBe("settings");
    expect(analysisPageOf(targetRoute({ kind: "page", page: "runs" }))).toEqual({ page: "runs", target: null });
  });
});
