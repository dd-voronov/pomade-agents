import { HostError } from "pomade-kit/sdk";
import { describe, expect, it } from "vitest";

import { refusalOf, unansweredText, whyText } from "./problem.ts";

describe("a page without an answer", () => {
  it("says that it reads, or why not", () => {
    expect(unansweredText("the runs", null).title).toBe("Reading the runs");
    const text = (problem: unknown): string => unansweredText("the runs", problem).text;
    expect(unansweredText("the runs", new Error("x")).title).toBe("Could not read the runs");
    expect(text(new HostError("app-absent", "no such app"))).toContain("not answering");
    expect(text(new HostError("io-error", "The database is damaged."))).toBe("The database is damaged.");
    expect(text(new HostError("unknown-method", "analysis.list"))).toContain("Something went wrong");
    expect(text(new Error("The backend's answer was malformed."))).toContain("does not understand");
  });
});

describe("a step that did not go through", () => {
  it("is told with the backend's reason, or in plain words", () => {
    expect(refusalOf(new HostError("not-ready", "It was refused already."), "Not accepted.")).toEqual({ text: "Not accepted. It was refused already.", title: "It was refused already." });
    expect(refusalOf(new HostError("app-not-responding", "timeout"), "Not accepted.").text).toBe("Not accepted. The app’s background part is not answering.");
    expect(refusalOf("odd", "Not accepted.")).toEqual({ text: "Not accepted. Something went wrong.", title: "odd" });
  });
});

it("says once what every stream says", () => {
  expect(whyText("knowledge: it was read to its end, and nothing is new since; language: it was read to its end, and nothing is new since")).toBe("It was read to its end, and nothing is new since.");
});
