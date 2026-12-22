import { describe, expect, it } from "vitest";

import { editJsonKeys, jsonObjectProblem, removeJsonPath, setJsonPath } from "./json-keys.ts";

const SETTINGS = `{
  "model": "opus",
  "effortLevel": "high",
  "permissions": {
    "allow": ["Bash(git status:*)"]
  }
}
`;

describe("editJsonKeys", () => {
  it("changes a key's value where it stands and nothing else", () => {
    expect(editJsonKeys(SETTINGS, { effortLevel: "low" })).toBe(SETTINGS.replace('"effortLevel": "high"', '"effortLevel": "low"'));
    expect(editJsonKeys(SETTINGS, { model: "sonnet" })).toBe(SETTINGS.replace('"model": "opus"', '"model": "sonnet"'));
  });

  it("adds a missing key after the last one, at its indentation, keeping the trailing newline", () => {
    const text = '{\n    "permissions": {\n        "deny": []\n    }\n}\n';
    expect(editJsonKeys(text, { effortLevel: "high" })).toBe('{\n    "permissions": {\n        "deny": []\n    },\n    "effortLevel": "high"\n}\n');
  });

  it("follows tab indentation, CRLF line ends and a file with no trailing newline", () => {
    expect(editJsonKeys('{\r\n\t"a": 1\r\n}', { model: "opus" })).toBe('{\r\n\t"a": 1,\r\n\t"model": "opus"\r\n}');
  });

  it("follows one-line objects and their spacing", () => {
    expect(editJsonKeys('{"a":1}', { model: "opus" })).toBe('{"a":1,"model":"opus"}');
    expect(editJsonKeys('{ "a": 1, "b": [1, 2] }\n', { model: "opus" })).toBe('{ "a": 1, "b": [1, 2], "model": "opus" }\n');
  });

  it("lays a new key out like the last member, not the first", () => {
    expect(editJsonKeys('{\n  "a": 1, "b": 2\n}\n', { c: "x" })).toBe('{\n  "a": 1, "b": 2, "c": "x"\n}\n');
  });

  it("fills an empty object on its own lines", () => {
    expect(editJsonKeys("{}\n", { model: "opus" })).toBe('{\n  "model": "opus"\n}\n');
    expect(editJsonKeys("{\n}\n", { model: "opus" })).toBe('{\n  "model": "opus"\n}\n');
  });

  it("removes a key with its separating comma, first, middle or last", () => {
    expect(editJsonKeys(SETTINGS, { model: null })).toBe(SETTINGS.replace('  "model": "opus",\n', ""));
    expect(editJsonKeys(SETTINGS, { effortLevel: null })).toBe(SETTINGS.replace('  "effortLevel": "high",\n', ""));
    const last = '{\n  "a": 1,\n  "model": "opus"\n}\n';
    expect(editJsonKeys(last, { model: null })).toBe('{\n  "a": 1\n}\n');
    expect(editJsonKeys('{"a":1,"model":"opus","b":2}', { model: null })).toBe('{"a":1,"b":2}');
  });

  it("removing the only key leaves an empty object", () => {
    expect(editJsonKeys('{\n  "model": "opus"\n}\n', { model: null })).toBe("{}\n");
  });

  it("removing an absent key changes nothing", () => {
    expect(editJsonKeys(SETTINGS, { other: null })).toBe(SETTINGS);
  });

  it("does not take a key of a nested object, or a key-like text inside a string, for a top-level key", () => {
    const text = '{\n  "env": { "model": "nested" },\n  "note": "\\"model\\": \\"x\\", {"\n}\n';
    const out = editJsonKeys(text, { model: "opus" });
    expect(out).toBe('{\n  "env": { "model": "nested" },\n  "note": "\\"model\\": \\"x\\", {",\n  "model": "opus"\n}\n');
    expect(JSON.parse(out)).toEqual({ env: { model: "nested" }, note: '"model": "x", {', model: "opus" });
    expect(editJsonKeys(out, { model: null })).toBe(text);
  });

  it("sets every copy of a repeated key, and removes them all", () => {
    const text = '{"model":"a","x":1,"model":"b"}';
    expect(editJsonKeys(text, { model: "c" })).toBe('{"model":"c","x":1,"model":"c"}');
    expect(editJsonKeys(text, { model: null })).toBe('{"x":1}');
  });

  it("writes values as JSON strings, escapes included", () => {
    expect(JSON.parse(editJsonKeys("{}", { model: 'a "quoted" \\ name' }))).toEqual({ model: 'a "quoted" \\ name' });
  });

  it("applies several changes in one go, and the result stays valid JSON", () => {
    const out = editJsonKeys(SETTINGS, { model: null, effortLevel: "xhigh" });
    expect(out).toBe(SETTINGS.replace('  "model": "opus",\n', "").replace('"high"', '"xhigh"'));
    expect(jsonObjectProblem(out)).toBeNull();
  });

  it("keeps numbers, literals and nested values of other keys byte for byte", () => {
    const text = '{\n  "n": -1.5e+3,\n  "t": true,\n  "z": null,\n  "list": [ {"a": "}"}, "]" ]\n}\n';
    expect(editJsonKeys(text, { model: "opus" })).toBe(text.replace('"]" ]\n}', '"]" ],\n  "model": "opus"\n}'));
  });
});

describe("jsonObjectProblem", () => {
  it("takes an object and refuses anything else", () => {
    expect(jsonObjectProblem("{}")).toBeNull();
    expect(jsonObjectProblem('{"a": [1]}\n')).toBeNull();
    expect(jsonObjectProblem("[]")).toBe("it is not a JSON object");
    expect(jsonObjectProblem("null")).toBe("it is not a JSON object");
    expect(jsonObjectProblem('{"a": 1,}')).toMatch(/^it is not valid JSON/);
    expect(jsonObjectProblem("")).toMatch(/^it is not valid JSON/);
  });
});

const OPUS = ["modelSettings", "opus", "effortLevel"];

describe("setJsonPath", () => {
  it("sets a nested key where it stands and nothing else", () => {
    const text = '{\n  "modelSettings": { "opus": {"autoCompactWindow":200000,  "effortLevel":"low"}, "sonnet": {} },\n  "x": 1\n}\n';
    expect(setJsonPath(text, OPUS, "high")).toBe(text.replace('"low"', '"high"'));
  });

  it("makes the objects missing on the way, in the file's own indentation and line ends", () => {
    expect(setJsonPath('{\n    "model": "opus"\n}\n', OPUS, "high")).toBe(
      '{\n    "model": "opus",\n    "modelSettings": {\n        "opus": {\n            "effortLevel": "high"\n        }\n    }\n}\n',
    );
    expect(setJsonPath('{\r\n\t"model": "opus"\r\n}', OPUS, "high")).toBe('{\r\n\t"model": "opus",\r\n\t"modelSettings": {\r\n\t\t"opus": {\r\n\t\t\t"effortLevel": "high"\r\n\t\t}\r\n\t}\r\n}');
    expect(setJsonPath('{"model":"opus"}', OPUS, "high")).toBe('{"model":"opus","modelSettings":{"opus":{"effortLevel":"high"}}}');
    expect(setJsonPath("{}\n", ["a", "b"], "c")).toBe('{\n  "a": {\n    "b": "c"\n  }\n}\n');
  });

  it("adds an entry beside the others, and a field to an entry, laid out like the last one there", () => {
    const text = '{\n  "modelSettings": {\n    "sonnet": {\n      "effortLevel": "low"\n    }\n  },\n  "x": 1\n}\n';
    expect(setJsonPath(text, OPUS, "high")).toBe('{\n  "modelSettings": {\n    "sonnet": {\n      "effortLevel": "low"\n    },\n    "opus": {\n      "effortLevel": "high"\n    }\n  },\n  "x": 1\n}\n');
    expect(setJsonPath('{\n  "modelSettings": { "opus": { "autoCompactWindow": 200000 } }\n}\n', OPUS, "high")).toBe('{\n  "modelSettings": { "opus": { "autoCompactWindow": 200000, "effortLevel": "high" } }\n}\n');
  });

  it("fills an empty object in place, at its depth", () => {
    expect(setJsonPath('{\n  "modelSettings": {},\n  "x": 1\n}\n', OPUS, "high")).toBe('{\n  "modelSettings": {\n    "opus": {\n      "effortLevel": "high"\n    }\n  },\n  "x": 1\n}\n');
    expect(setJsonPath('{"modelSettings":{"opus":{}}}', OPUS, "high")).toBe('{"modelSettings":{"opus":{"effortLevel":"high"}}}');
  });

  it("keeps a blank line between members out of the objects it makes", () => {
    expect(setJsonPath('{\n  "a": 1,\n\n  "b": 2\n}\n', ["c", "d"], "e")).toBe('{\n  "a": 1,\n\n  "b": 2,\n\n  "c": {\n    "d": "e"\n  }\n}\n');
  });

  it("edits the copy of a repeated key that is read, the last", () => {
    const out = setJsonPath('{"modelSettings":1,"modelSettings":{"opus":{"effortLevel":"low"}}}', OPUS, "high");
    expect(out).toBe('{"modelSettings":1,"modelSettings":{"opus":{"effortLevel":"high"}}}');
  });
});

describe("removeJsonPath", () => {
  it("removes the key, and the objects this empties", () => {
    const text = '{\n  "model": "opus",\n  "modelSettings": {\n    "opus": {\n      "effortLevel": "high"\n    }\n  }\n}\n';
    expect(removeJsonPath(text, OPUS)).toBe('{\n  "model": "opus"\n}\n');
    expect(removeJsonPath('{"modelSettings":{"opus":{"effortLevel":"low"},"sonnet":{}}}', OPUS)).toBe('{"modelSettings":{"sonnet":{}}}');
    expect(removeJsonPath('{"modelSettings":{"opus":{"a":1,"effortLevel":"low"}}}', OPUS)).toBe('{"modelSettings":{"opus":{"a":1}}}');
  });

  it("changes nothing when the path is not there, an object that was empty before included", () => {
    for (const text of ['{"modelSettings":{"opus":{}}}', '{"modelSettings":{}}', '{"effortLevel":"low"}']) expect(removeJsonPath(text, OPUS)).toBe(text);
  });
});
