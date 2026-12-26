// `pomade-agents analysis start | next | work | hand-in | …`: what each asks the backend for, what it prints and writes, and how it exits.

import { realpathSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { JsonValue } from "pomade-kit/protocol";

import { RUNS_COMMANDS, RUNS_USAGE } from "./analysis-runs.ts";
import { EXIT, type CommandDeps } from "./calls.ts";
import { runCli } from "./cli.ts";

async function run(args: string[], answers: unknown[] = [{}], { stdin = null, sessionId = null }: { stdin?: string | null; sessionId?: string | null } = {}) {
  const result = { code: -1, out: "", err: "", calls: [] as [string, JsonValue][], connected: false, wrote: {} as Record<string, unknown> };
  const deps: CommandDeps = {
    out: (text) => (result.out += text),
    err: (text) => (result.err += text),
    tabId: "tab-1",
    sessionId,
    workspace: () => "/ws",
    read: (path) => (path === null ? Promise.resolve(stdin) : path === join(realpathSync("/tmp"), "pomade-analysis/none/r.json") ? Promise.resolve('{"finds": []}') : Promise.reject(new Error("ENOENT"))),
    write: (folder, files) => {
      result.wrote[folder] = files;
      return Promise.resolve();
    },
    connect: () => {
      result.connected = true;
      return Promise.resolve({
        status: "connected",
        call: (method, params) => {
          result.calls.push([method, params]);
          return Promise.resolve(answers.shift());
        },
        projectNames: () => Promise.resolve(new Map()),
        close: () => undefined,
      });
    },
  };
  result.code = await runCli(["analysis", ...args], deps);
  return result;
}

describe("pomade-agents analysis, the runs", () => {
  it.each<[string[], string, JsonValue]>([
    [["start"], "analysis.start", { tabId: "tab-1" }],
    [["start", "--limit", "3", "--session", "s1", "--session=s2", "--stream", "knowledge", "--set", "optimiseFor=tokens"], "analysis.start", { limit: 3, sources: [{ kind: "session", id: "s1" }, { kind: "session", id: "s2" }], streams: ["knowledge"], options: { optimiseFor: "tokens" }, tabId: "tab-1" }],
    [["fail", "--work", "4", "--reason", "too long"], "analysis.fail", { works: [4], reason: "too long" }],
    [["fail", "--work", "4", "--work=5", "--reason", "broke off"], "analysis.fail", { works: [4, 5], reason: "broke off" }],
    [["start", "--model", "opus", "--model", "review=haiku", "--agents", "2"], "analysis.start", { models: { extract: "opus", review: "haiku", merge: "opus", language: "opus", suggest: "opus" }, agents: 2, tabId: "tab-1" }],
    [["end", "--run", "2"], "analysis.end", { run: 2 }],
    [["ask", "--session", "s1", "--document", "a.md"], "analysis.ask", { sources: [{ kind: "session", id: "s1" }, { kind: "document", id: "a.md" }] }],
    [["retry", "--project", "quizlab", "--stream", "work"], "analysis.retry", { sources: [{ kind: "project", id: "quizlab" }], streams: ["work"] }],
    [["list", "--state", "failed", "--limit", "5"], "analysis.list", { states: ["failed"], limit: 5 }],
    [["results", "--session", "s1"], "analysis.results", { kind: "session", id: "s1" }],
    [["mark", "--find", "7", "--note", "- no"], "analysis.mark", { kind: "knowledge", id: 7, wrong: true, note: "- no" }],
    [["mark", "--signal", "sig-000001", "--undo"], "analysis.mark", { kind: "signal", id: "sig-000001", wrong: false }],
    [["again", "--session", "s1"], "analysis.again", { sources: [{ kind: "session", id: "s1" }] }],
    [["run"], "analysis.run", {}],
    [["run", "--session", "s1", "--again", "--agent", "claude-pm"], "analysis.run", { sources: [{ kind: "session", id: "s1" }], again: true, agent: "claude-pm" }],
    [["leads"], "analysis.leads", {}],
    [["stop", "--lead", "lead:1"], "analysis.stop", { lead: "lead:1" }],
    [["run", "--for", "work", "--aim", "tokens"], "analysis.run", { what: "work", aim: "tokens" }],
    [["schedule"], "analysis.schedule", {}],
    [["schedule", "--on", "--daily", "2:30", "--limit", "20"], "analysis.setSchedule", { what: "sessions", on: true, schedule: { daily: { at: ["2:30"] } }, sessionsPerRun: 20 }],
    [["schedule", "--limit", "all"], "analysis.setSchedule", { what: "sessions", sessionsPerRun: "all" }],
    [["schedule", "--every", "30m"], "analysis.setSchedule", { what: "sessions", schedule: { every: { minutes: 30 } } }],
    [["schedule", "--every", "2h@9:00-19:00", "--only", "weekdays"], "analysis.setSchedule", { what: "sessions", schedule: { every: { hours: 2, from: "9:00", to: "19:00" }, only: "weekdays" } }],
    [["schedule", "--monthly", "1,last,first-mon@9:00,18:00"], "analysis.setSchedule", { what: "sessions", schedule: { monthly: { days: [1, "last", "first mon"], at: ["9:00", "18:00"] } } }],
    [["run", "--limit", "all"], "analysis.run", { limit: "all" }],
    [["start", "--limit", "all"], "analysis.start", { limit: "all" }],
    [["schedule", "--for", "work", "--off", "--weekly", "sun@04:00", "--aim", "effort"], "analysis.setSchedule", { what: "work", on: false, schedule: { weekly: { days: ["sun"], at: ["04:00"] } }, aim: "effort" }],
    [["schedule", "--model", "lead=opus", "--model", "extract=haiku", "--agents", "3"], "analysis.setSchedule", { what: "sessions", models: { lead: "opus", extract: "haiku" }, agents: 3 }],
    [["contradictions"], "analysis.contradictions", {}],
    [["language", "--session", "s1", "--reading", "1"], "analysis.language", { source: { kind: "session", id: "s1" }, reading: 1 }],
    [["language"], "analysis.language", {}],
    [["language", "--type", "mistake", "--type=style", "--from", "2026-11-01", "--project", "quizlab", "--document", "a.md", "--wrong", "--limit", "5"], "analysis.language", { from: "2026-11-01", project: "quizlab", types: ["mistake", "style"], source: { kind: "document", id: "a.md" }, wrong: true, limit: 5 }],
    [["documents"], "analysis.documents", {}],
    [["about-document", "--document", "a.md", "--for", "Nora"], "analysis.setDocument", { name: "a.md", for: "Nora" }],
    [["settle", "--holds", "sig-000001", "--gives", "sig-000002"], "analysis.settle", { holds: "sig-000001", gives: "sig-000002" }],
    [["settle", "--both", "sig-000001", "--both", "sig-000002", "--undo"], "analysis.settle", { both: ["sig-000001", "sig-000002"], undo: true }],
    [["suggestions"], "analysis.suggestions", {}],
    [["suggestions", "--state", "new", "--state=accepted", "--project", "quizlab", "--session", "s1", "--limit", "5"], "analysis.suggestions", { states: ["new", "accepted"], project: "quizlab", session: "s1", limit: 5 }],
    [["suggestions", "--everywhere"], "analysis.suggestions", { project: null }],
    [["notes", "--state", "open", "--everywhere", "--limit", "5"], "analysis.notes", { states: ["open"], project: null, limit: 5 }],
    [["suggestion", "--id", "3"], "analysis.suggestion", { id: 3 }],
    [["accept", "--id", "3", "--text", "Ask first."], "analysis.accept", { id: 3, text: "Ask first." }],
    [["refuse", "--id", "3", "--in-docs"], "analysis.refuse", { id: 3, inDocs: true }],
    [["refuse", "--id", "3", "--reason", "- no"], "analysis.refuse", { id: 3, reason: "- no" }],
    [["apply", "--id", "3"], "analysis.apply", { id: 3 }],
    [["take-back", "--id", "3"], "analysis.takeBack", { id: 3 }],
  ])("%j asks %s", async (args, method, params) => {
    expect(await run(args, [{ a: 1 }])).toMatchObject({ code: 0, err: "", out: '{\n  "a": 1\n}\n', calls: [[method, params]] });
  });

  it("names the session of the agent it runs in before its tab", async () => {
    expect((await run(["start"], [{}], { sessionId: "s9" })).calls).toEqual([["analysis.start", { session: "s9" }]]);
  });

  const nothing = { assignments: [], out: [{ works: [4, 5], step: "extract", since: new Date(Date.now() - 180_000).toISOString() }] };
  it("asks for work again by itself until there is some, and tells the lead only what it needs", async () => {
    const works = [4, 5].map((work) => ({ work, step: "extract", source: { kind: "session", id: "s1" } }));
    const assignment = { works, step: "extract", stream: "knowledge", skill: "analysis-extract", skillPath: "/s/SKILL.md", model: "sonnet", task: "Do it." };
    const r = await run(["next", "--run", "1"], [{ ...nothing, then: "wait" }, { ...nothing, then: "again" }, { ...nothing, assignments: [assignment], then: "do" }]);
    expect(r.calls).toEqual(Array.from({ length: 3 }, () => ["analysis.next", { run: 1, waitMs: 20_000 }]));
    expect(r.out).toBe('{"then":"do","assignments":[{"works":[4,5],"step":"extract","model":"sonnet","task":"Do it."}]}\n');
    expect((await run(["next", "--run", "1"], [{ assignments: [], out: [], then: "end" }])).out).toBe('{"then":"end"}\n');
  });
  it("waits no longer than it is told, and then says which works are still out", async () => {
    const r = await run(["next", "--run", "1", "--wait", "0"], [{ ...nothing, then: "again" }, { ...nothing, then: "wait" }]);
    expect(r.calls).toEqual(Array.from({ length: 2 }, () => ["analysis.next", { run: 1, waitMs: 0 }]));
    expect(JSON.parse(r.out)).toEqual({ then: "wait", out: [{ works: [4, 5], step: "extract", minutes: 3 }] });
  });

  it("writes what a step needs into files, and none the app should not name", async () => {
    const answer = { assignment: { work: 5 }, options: {}, material: { look: "all" }, files: { "text.txt": "L1", "../x.txt": "no", "entities.tsv": "" } };
    const r = await run(["work", "--id", "5", "--out", "/tmp/pomade-analysis/none"], [answer]);
    expect(JSON.parse(r.out)).toEqual({ assignment: { work: 5 }, folder: "/tmp/pomade-analysis/none", files: ["work.json", "text.txt", "entities.tsv"] });
    const { "work.json": work, ...texts } = r.wrote["/tmp/pomade-analysis/none"] as Record<string, string>;
    expect(JSON.parse(work ?? "")).toEqual({ assignment: { work: 5 }, options: {}, material: { look: "all" } });
    expect(texts).toEqual({ "text.txt": "L1", "entities.tsv": "" });
    expect(JSON.parse((await run(["work", "--id", "5"], [answer])).out)).toMatchObject({ files: { "text.txt": "L1" } });
  });

  it("hands in a file or its standard input, and tells what is wrong with it", async () => {
    expect((await run(["hand-in", "--work", "5", "--file", "/tmp/pomade-analysis/none/r.json", "--skill", "v1"], [{ ok: true, told: {} }])).calls).toEqual([["analysis.handIn", { work: 5, result: { finds: [] }, skill: "v1" }]]);
    expect((await run(["hand-in", "--work", "5"], [{ ok: true, told: {} }], { stdin: "[1]" })).calls).toEqual([["analysis.handIn", { work: 5, result: [1] }]]);
    expect(await run(["hand-in", "--work", "5", "--file", "/tmp/pomade-analysis/none/r.json"], [{ ok: false, problems: ["one", "two"] }])).toMatchObject({ code: EXIT.refused, out: "", err: "pomade-agents: the result is not right, and nothing was kept. Mend it and hand it in again:\n- one\n- two\n" });
    expect(await run(["hand-in", "--work", "5", "--file", "/tmp/pomade-analysis/none/r.json"], [{ ok: false, gone: "Not yours." }])).toMatchObject({ code: EXIT.gone, err: "pomade-agents: Not yours.\n" });
    expect(await run(["hand-in", "--work", "5"], [], { stdin: "{" })).toMatchObject({ code: EXIT.refused, calls: [] });
    expect(await run(["hand-in", "--work", "5", "--file", "/tmp/pomade-analysis/none/gone.json"])).toMatchObject({ code: EXIT.failed, calls: [] });
    expect((await run(["hand-in", "--work", "5"])).code).toBe(EXIT.usage);
  });

  it.each([
    [["work", "--id", "5", "--out", "/tmp/w"], "work takes as --out"],
    [["work", "--id", "5", "--out", "/tmp/pomade-analysis/../w"], "work takes as --out"],
    [["hand-in", "--work", "5", "--file", "r.json"], "hand-in takes as --file"],
    [["hand-in", "--work", "5", "--file", "/tmp/pomade-analysis/5/../../r.json"], "hand-in takes as --file"],
  ])("refuses a path outside the steps' folder before it asks for anything: %j", async (args, problem) => {
    const r = await run(args, [{}]);
    expect(r).toMatchObject({ code: EXIT.usage, connected: false, calls: [], wrote: {} });
    expect(r.err).toContain(`analysis ${problem} only a path inside /tmp/pomade-analysis/`);
  });

  it("adds a document by its whole path, and tells why one was not added", async () => {
    const added = await run(["add-document", "--file", "letter.md", "--situation", "a day off"], [{ ok: true, document: {} }]);
    expect(added).toMatchObject({ code: 0, calls: [["analysis.addDocument", { path: join(process.cwd(), "letter.md"), situation: "a day off" }]] });
    expect(await run(["add-document", "--file", "/a.png"], [{ ok: false, reason: "No." }])).toMatchObject({ code: EXIT.failed, out: "", err: "pomade-agents: nothing was added: No.\n" });
  });

  it.each([
    ["shown", 0, "---\n", ""],
    ["written", 0, "Written to jobs/x.md, switched off. Look it through in Runner and switch it on there.\n", ""],
    ["there", 1, "", "jobs/x.md is there already"],
    ["no-runner", 1, "", "Runner has no folder in this workspace"],
  ])("tells of a job that is %s", async (state, code, out, err) => {
    const r = await run(["job", ...(state === "shown" ? [] : ["--write"])], [{ text: "---\n", path: "jobs/x.md", state }]);
    expect([r.code, r.out]).toEqual([code, out]);
    expect(r.err).toContain(err);
  });

  it("prints the accepted suggestions as they are, for an agent", async () => {
    expect(await run(["to-apply", "--everywhere"], [{ project: null, ids: [1], text: "# Accepted\n" }])).toMatchObject({ code: 0, out: "# Accepted\n", calls: [["analysis.forAgent", { project: null }]] });
    expect((await run(["to-apply", "--project", "quizlab"], [{ project: "quizlab", ids: [], text: "" }])).out).toBe("No accepted suggestion waits to be applied in quizlab.\n");
  });

  it.each([
    [["next"], "analysis next needs --run <n>"],
    [["next", "--run", "0"], "--run needs a number from 1"],
    [["next", "--run", "1", "--wait", "600"], "--wait needs a number from 1 to 570"],
    [["fail", "--reason", "x"], "analysis fail needs --work <n>, once for each work"],
    [["start", "--model", "lead=opus"], "--model needs <model> or <step>=<model>; models: sonnet, opus, haiku; steps: extract, review, merge, language, suggest"],
    [["schedule", "--model", "extract=gpt"], "--model needs <model> or <step>=<model>; models: sonnet, opus, haiku; steps: lead, extract, review, merge, language, suggest"],
    [["schedule", "--agents", "11"], "--agents needs a number from 1 to 10"],
    [["start", "--limit", "101"], "--limit needs a whole number from 1 to 100, or all"],
    [["start", "--stream", "facts"], "--stream is one of knowledge, language, work"],
    [["start", "--set", "x"], "--set needs <key>=<value>"],
    [["work", "--id", "1", "--id", "2"], "--id is given twice"],
    [["work", "--id", "--out"], "--id needs a value"],
    [["list", "--state", "done"], "--state is one of running, failed, waiting, analysed, skipped"],
    [["results"], "analysis results needs one of --session, --document and --project"],
    [["mark", "--find", "1", "--signal", "x"], "analysis mark needs one of --find, --language-find and --signal"],
    [["settle", "--both", "sig-000001"], "analysis settle needs --both twice, without --holds and --gives"],
    [["settle", "--holds", "a", "--gives", "b", "--undo"], "--undo goes with --both"],
    [["ask"], "analysis ask needs --session <id>, --document <name> or --project <id>"],
    [["again"], "analysis again needs --session <id>, --document <name> or --project <id>"],
    [["run", "--again"], "--again needs the ones to read once more: --session <id>, --document <name> or --project <id>"],
    [["stop"], "stop needs --lead <id>, as leads tells it"],
    [["run", "--for", "facts"], "--for is sessions or work"],
    [["schedule", "--on", "--off"], "give --on or --off, not both"],
    [["schedule", "--daily", "3"], '--daily: "3" is not a time — write a time like 7:00 or 13:30 (H:MM, 24-hour)'],
    [["schedule", "--weekly", "someday@04:00"], '--weekly: "someday" is not a weekday — use mon, tue, wed, thu, fri, sat or sun'],
    [["schedule", "--daily", "03:00", "--weekly", "sun@04:00"], "give one of --every, --daily, --weekly, --monthly"],
    [["schedule", "--weekly", "sun"], "--weekly needs days and times like mon,thu@9:00"],
    [["schedule", "--every", "often"], "--every needs <n>m or <n>h, perhaps with a window like 30m@9:00-19:00"],
    [["schedule", "--only", "weekdays"], "--only goes with --every or --daily"],
    [["schedule", "--weekly", "sun@4:00", "--only", "weekdays"], "--weekly: works with every and daily only — weekly picks its days itself"],
    [["schedule", "--aim", "money"], "--aim is one of speed, effort, tokens"],
    [["language", "--type", "typo"], "--type is one of mistake, not-natural, not-accurate, could-be-richer, structure, style"],
    [["language", "--from", "monday"], "--from needs a day, YYYY-MM-DD"],
    [["add-document"], "analysis add-document needs --file <path>"],
    [["about-document", "--document", "a.md"], "analysis about-document needs --for <text> or --situation <text>"],
    [["suggestions", "--state", "open"], "--state is one of new, accepted, applied, refused"],
    [["suggestions", "--project", "a", "--everywhere"], "analysis suggestions takes one of --project and --everywhere"],
    [["notes", "--state", "new"], "--state is one of open, stale, suggested"],
    [["accept"], "analysis accept needs --id <n>"],
    [["refuse", "--id", "3"], "analysis refuse needs --reason <text> or --in-docs"],
    [["to-apply"], "analysis to-apply needs --project <id> or --everywhere"],
    [["end", "now"], 'analysis end takes no argument (got "now")'],
    [["end", "--now"], "unknown option --now"],
  ])("refuses %j as usage, before it connects", async (args, problem) => {
    expect(await run(args)).toMatchObject({ code: EXIT.usage, out: "", connected: false, err: `pomade-agents: ${problem}. Run "pomade-agents analysis start --help" for usage.\n` });
  });

  it("has every command in its help, within a terminal's width", async () => {
    for (const command of RUNS_COMMANDS) expect(await run([command, "--help"])).toMatchObject({ code: 0, out: RUNS_USAGE, connected: false });
    for (const command of RUNS_COMMANDS) expect(RUNS_USAGE).toContain(`\n  ${command} `);
    for (const line of RUNS_USAGE.split("\n")) expect(line.length).toBeLessThanOrEqual(100);
  });
});
