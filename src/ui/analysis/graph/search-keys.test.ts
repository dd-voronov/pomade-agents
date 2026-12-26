import { describe, expect, it } from "vitest";

import { NO_FILTERS, type Look } from "./graph-model.ts";
import { lookAt } from "./look.ts";
import { askedOf, joined, keyParams, readKeys, typedAt, written } from "./search-keys.ts";

const ID = "0c095000-0000-4000-8000-0000000000f1";

describe("keys among words", () => {
  it("are complete with a space, a closing quote, a whole id or an outcome there is", () => {
    const texts: [string, string[], string][] = [
      ["session-name:grilling", [], "session-name:grilling"],
      ["session-name:grilling ", ["session-name:grilling"], " "],
      ['session-name:"step 5', [], 'session-name:"step 5'],
      ['session-name:"step 5"', ['session-name:"step 5"'], ""],
      ['timer session-name:"step 5" amber', ['session-name:"step 5"'], "timer  amber"],
      [`session-id:${ID}`, [`session-id:${ID}`], ""],
      ["session-id:0c095000", [], "session-id:0c095000"],
      ["Outcome:NEW", ["outcome:new"], ""],
      ["outcome:ne", [], "outcome:ne"],
      ["outcome:added timer", [], "outcome:added timer"],
      ["session-name: timer", [], "session-name: timer"],
      ["my-session-name:x ", [], "my-session-name:x "],
    ];
    for (const [text, keys, words] of texts) {
      const now = readKeys(text, "complete");
      expect([now.keys.map(written), now.words], text).toEqual([keys, words]);
    }
  });

  it("all count once the typing is over", () => {
    expect(readKeys('session-name:"step 5', "all").keys).toEqual([{ key: "session-name", value: "step 5" }]);
    expect(readKeys("session-id:0c095000", "all").keys).toEqual([{ key: "session-id", value: "0c095000" }]);
  });

  it("are asked for as they are typed, but for the beginning of an id; what is not a key yet is no word", () => {
    const params = (query: string): object => keyParams(askedOf({ query, keys: [] }));
    expect(params("timer session-name:gril")).toEqual({ text: "timer", sessionName: "gril" });
    expect(params("timer session-id:0c09")).toEqual({ text: "timer" });
    for (const query of ["session-", "session-na", "session-name", "session-name:", 'session-name:"', "outcome:", "outcome:re"]) expect(params(query), query).toEqual({});
    expect(params("  session   notes ")).toEqual({ text: "session notes" });
    expect(keyParams(askedOf({ query: "a", keys: [{ key: "session-id", value: ID }, { key: "outcome", value: "repeat" }] }))).toEqual({ text: "a", session: ID, outcome: "repeat" });
  });

  it("stand one of a kind: a session or a name, and an outcome", () => {
    const keys = joined([{ key: "session-id", value: ID }, { key: "outcome", value: "new" }], [{ key: "session-name", value: "a" }]);
    expect(keys.map(written)).toEqual(["outcome:new", "session-name:a"]);
  });

  it("tell what is typed at the end", () => {
    expect(typedAt('timer session-name:"step 5')).toEqual({ before: "timer ", word: 'session-name:"step 5', key: "session-name", part: "step 5" });
    expect(typedAt("outcome:")).toEqual({ before: "", word: "outcome:", key: "outcome", part: "" });
    expect(typedAt("timer sess")).toEqual({ before: "timer ", word: "sess", key: null, part: "" });
    expect(typedAt("timer ")).toEqual({ before: "timer ", word: "", key: null, part: "" });
  });
});

describe("the list at a route", () => {
  const was: Look = { ...NO_FILTERS, group: "project", type: "idea", query: "timer", keys: [{ key: "outcome", value: "new" }] };

  it("is the link's own, with nothing of the one before", () => {
    expect(lookAt(`analysis/graph?session-id=${ID}`, was)).toEqual({ ...NO_FILTERS, group: null, keys: [{ key: "session-id", value: ID }] });
  });

  it("stays as it was where the route has the same keys or none", () => {
    for (const route of ["analysis/graph", "analysis/graph/sig-000001", "analysis/graph/sig-000001?outcome=new"]) expect(lookAt(route, was), route).toBe(was);
  });
});
