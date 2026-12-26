// A stand-in for the backend behind Analysis › Suggestions: it answers the page's methods from memory, by the rules of the real one, and can
// be told to fail or to wait. What it holds is made up. Days are of December 2026, `NOW` the moment the page's clock stands at.

import { connectSocket } from "pomade-kit/node";
import type { JsonValue } from "pomade-kit/protocol";
import { HostError, type HostClient } from "pomade-kit/sdk";

import type { FakePomade } from "../harness/fake-pomade.ts";
import { FIRST_MODELS } from "../src/shared/analysis-models.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD, type LeadTold } from "../src/shared/analysis-leads.ts";
import { ANALYSIS_CHANGED_EVENT, ANALYSIS_CONTRADICTIONS_METHOD, ANALYSIS_RETRY_METHOD, ANALYSIS_SETTLE_METHOD, type RunTold, type SettleParams, type SignalTold } from "../src/shared/analysis-runs.ts";
import { ANALYSIS_RUN_METHOD, ANALYSIS_SCHEDULE_METHOD, ANALYSIS_SET_SCHEDULE_METHOD, type AnalysisSchedule, type JobSchedule, type SetScheduleParams } from "../src/shared/analysis-starting.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, type SessionsAnswer } from "../src/shared/sessions.ts";
import {
  SUGGESTIONS_FOR_AGENT_METHOD, SUGGESTIONS_METHOD, SUGGESTION_ACCEPT_METHOD, SUGGESTION_APPLY_METHOD, SUGGESTION_METHOD, SUGGESTION_REFUSE_METHOD, SUGGESTION_TAKE_BACK_METHOD,
  type AcceptParams, type RefuseParams, type Suggestion, type SuggestionState, type Suggestions,
} from "../src/shared/suggestions.ts";
import { testSession, testSummary } from "../src/shared/test-sessions.ts";

/** December 18, 2026, 15:40, wherever the test runs. */
export const NOW = new Date(2026, 11, 18, 15, 40);
export const day = (date: number, hour = 9, minute = 0): string => new Date(2026, 11, date, hour, minute).toISOString();

export const PROJECTS = [
  { id: "atlas", name: "Atlas", root: "Projects/atlas" },
  { id: "quizlab", name: "QuizLab", root: "Projects/quizlab" },
  { id: "tools", name: "Neighborhood tool library", root: "Projects/tools" },
  { id: "bakery", name: "Corner bakery site", root: "Projects/bakery" },
];

const SESSIONS: Record<string, [name: string, project: string, day: number]> = {
  tiles: ["Map tiles stay gray offline", "atlas", 17],
  photos: ["Photos load slowly on phones", "bakery", 16],
  library: ["Which map library, and can it work with no network at all", "atlas", 14],
  lending: ["Lending rules", "tools", 15],
  cards: ["Import the cards of the old app", "quizlab", 16],
  exam: ["Exam mode", "quizlab", 15],
};
/** A session's whole id. */
export const sessionId = (name: string): string => `0c094000-0000-4000-8000-${String(Object.keys(SESSIONS).indexOf(name) + 1).padStart(12, "0")}`;
const SESSIONS_ANSWER: SessionsAnswer = {
  epoch: "stand-in", revision: 1, full: true, indexing: false, recordsOff: null, removed: [],
  sessions: Object.entries(SESSIONS).map(([key, [name, project]]) => {
    const id = sessionId(key);
    return testSession({ id, summary: testSummary({ id }), record: { id, provider: "claude-code", agent: "claude", status: "done", name }, attribution: { projects: [project], by: "folder", sharedFolder: false } });
  }),
};

const quote = (session: string, text: string, by: "user" | "agent" = "user"): Suggestion["proof"][number] => ({ kind: "quote", session: sessionId(session), quote: text, line: 3, saidAt: day(SESSIONS[session]?.[2] ?? 1, 12), by });
const number = (session: string, name: string, value: number, line: number | null = null): Suggestion["proof"][number] => ({ kind: "number", session: sessionId(session), number: name, value, line });

let made = 0;
export function suggestion(title: string, text: string, more: Partial<Suggestion> = {}): Suggestion {
  const proof = more.proof ?? [number("tiles", "messages", 38)];
  return {
    id: ++made, title, text, ownText: null, project: null, strength: "fair", optimisedFor: "effort", state: "new", madeAt: day(18, 8, 15), since: day(18, 8, 15), refused: null, why: "It was asked for in one session, after the work was done.",
    unlike: [], steps: [], run: 1, skill: "1", ...more, proof, sessions: [...new Set(proof.map(({ session }) => session))],
  };
}
export const refusedOnes = (n: number): Suggestion[] =>
  Array.from({ length: n }, (_, i) => suggestion(`Refused before, number ${i + 1}`, "Begin each session with five lines on what was done today.", { state: "refused", strength: "weak", since: day(16, 9, 59 - i), refused: i === 0 ? { reason: null, inDocs: true } : { reason: "Not worth it", inDocs: false } }));

export const firstOnes = (): Suggestion[] => [
  suggestion("Say “fixed” only after it was tried where it failed", "Never call a problem fixed before it was tried again in the place where it failed: the same phone, the same steps, no network if it was about the network. Say what was tried and what was seen.", {
    strength: "strong",
    why: "In “Map tiles stay gray offline” the agent said “fixed” three times. Each time the user took the phone, looked, and came back. In “Photos load slowly on phones” it was the same with one photo.",
    proof: [
      quote("tiles", "Third time you tell me it’s fixed. I don’t like how this goes."), quote("tiles", "You said fixed, and on my phone it is gray. Always try it on a phone with no network first."), quote("photos", "Two seconds, on her phone, not on yours."),
      number("tiles", "messages", 38), number("tiles", "testMin", 114), number("tiles", "minutes", 9, 210), { kind: "number", session: sessionId("tiles"), number: "costUsd", value: 12.4, line: null, subAgent: "a1" },
    ],
  }),
  suggestion("Ask the open questions one at a time, before building", "Before building something new, ask the open questions one at a time. Give your own suggestion with each. Start only when they are answered.", { strength: "strong", proof: [quote("exam", "Short questions first, then build."), quote("lending", "Go through the cases with me one by one first."), quote("library", "Ask me the questions before, one after another.")] }),
  suggestion("Run the offline tests by themselves while the map is worked on", "While working on the map, run only the offline tests. Run the whole set once, at the end.", { project: "atlas", proof: [quote("tiles", "Why do we wait again for all the tests?"), number("tiles", "testRuns", 14)] }),
  suggestion("One theme in a session", "When a second theme comes up, note it and offer a session of its own. Go on with the first one.", { project: "tools", proof: [number("lending", "compactions", 2)] }),
  suggestion("Show the first five before writing many", "Before a change that touches many cards, show the first five as they will look, and wait for a yes.", { project: "quizlab", proof: [quote("cards", "Show me five of them first.")] }),
  suggestion("Prices and opening times come from the shop’s list, never from the page", "Never write a price, a closed day or an opening time into a page. Read it from the shop’s list.", { project: "bakery", strength: "weak", proof: [quote("photos", "They must be able to close a day without calling me.")] }),
  suggestion("Let a cheaper model do the alt texts and other short, even work", "Give work that is short, even and easy to check to the smallest model.", { strength: "weak", madeAt: day(16, 8), proof: [number("photos", "costUsd", 9.8)] }),
  suggestion("Say the rough size before long work", "Say whether it is an hour or a day before starting anything longer than an hour, and wait for a yes.", { strength: "strong", state: "accepted", since: day(16, 9, 12) }),
  suggestion("Judge every Atlas feature by what it does with no network", "Every plan for Atlas has a line “With no network:” that says what the user sees then.", { project: "atlas", strength: "strong", state: "accepted", since: day(18, 9, 4) }),
  suggestion("Use the small set of sample tiles in tests", "Tests use the 12 sample tiles in the test folder. They never load tiles from the provider.", {
    project: "atlas", state: "accepted", since: day(18, 9, 2), ownText: "Tests use the 12 sample tiles in the test folder. They never load tiles from the provider, except the one test that is about loading them.",
  }),
  suggestion("Release notes say what people can do now", "Write release notes for the people who use it: what they can do now, not what was changed inside.", { state: "applied", since: day(16, 9, 40) }),
  suggestion("Ask for two known lengths when a plan is scanned", "When a paper plan is scanned, ask for one known length in each direction before drawing.", { project: "tools", strength: "weak", state: "applied", since: day(18, 10, 20) }),
  ...refusedOnes(12),
];

const signal = (id: string, type: string, text: string, session: string, said: string | null, topics: string[]): SignalTold => ({
  id, type, text, said: null, quote: said, recurrence: 1, entities: topics.map((name) => ({ id: name.toLowerCase().replaceAll(" ", "-"), name, type: "concept" })), sessions: [{ id: sessionId(session), name: session, date: `2026-12-${SESSIONS[session]?.[2] ?? 1}` }],
});
export const PAIRS: [SignalTold, SignalTold][] = [
  [
    signal("sig-000004", "correction", "Every offline fix is tried with the network switched off on a real phone before it counts as done.", "tiles", "You said fixed, and on my phone it is gray. Always try it on a phone with no network first.", ["Testing", "Offline maps"]),
    signal("sig-000005", "preference", "Try offline behavior in the browser with the network switched off there. That is enough for every change.", "library", "The switch in the browser is enough, don’t ask me for the phone.", ["Testing", "Offline maps"]),
  ],
  [
    signal("sig-000006", "decision", "A tool that comes back late gets a reminder on the same day.", "lending", null, ["Reminders"]),
    { ...signal("sig-000007", "fact", "Reminders go out once a week, for all late tools together.", "lending", null, ["Reminders"]), sessions: [], entities: [{ id: "reminders", name: "Reminders", type: "concept" }] },
  ],
];

export const NONE_UNREAD: Suggestions["unread"] = { sessions: 0, failed: 0, why: null };
export const runTold = (more: Partial<RunTold> = {}): RunTold => ({
  run: 1, session: null, streams: ["work"], options: {}, startedAt: day(17, 18, 40), endedAt: day(17, 18, 50), endedHow: "ended", sources: { project: 1 }, steps: { done: 1, failed: 0, stopped: 0, running: 0 }, spent: null, ...more,
});
const job = (more: Partial<JobSchedule> = {}): JobSchedule => ({ path: "Apps/pomade-runner/jobs/how-we-work.md", exists: true, problem: null, on: false, schedule: { weekly: { days: ["fri"], at: "18:00" } }, words: "every Fri at 18:00", next: null, agent: "claude", mode: "normal", ...more });

export const workLead = (more: Partial<LeadTold> = {}): LeadTold => ({ lead: "lead:1", app: "pomade-agents", what: "work", run: null, session: null, sources: [], startedAt: NOW.toISOString(), waitsSince: null, ended: null, ...more });

export interface StandIn {
  host: HostClient;
  suggestions: Suggestion[];
  pairs: [SignalTold, SignalTold][];
  runs: Pick<Suggestions, "waiting" | "unread" | "lastRun" | "running">;
  schedule: AnalysisSchedule;
  leads: LeadTold[];
  /** By method, or by method and suggestion (`analysis.apply 3`): what it fails with. */
  failing: Map<string, HostError>;
  /** By method: what its answer waits for. */
  held: Map<string, Promise<void>>;
  calls: { method: string; params: unknown }[];
  /** Say that something changed. */
  changed: () => Promise<void>;
}

export async function standIn(pomade: FakePomade): Promise<StandIn> {
  const connected = await connectSocket({ env: pomade.env("backend") });
  if (connected.status !== "connected") throw new Error("the stand-in did not connect");
  const { host } = connected;
  let revision = 0;
  /** What each was before its steps, the last one at the end. */
  const past = new Map<number, Suggestion[]>();
  const open = new Map<string, [SignalTold, SignalTold]>();
  const it: StandIn = {
    host, suggestions: firstOnes(), pairs: [...PAIRS],
    runs: { waiting: [{ project: "atlas", sessions: 1 }], unread: NONE_UNREAD, lastRun: runTold(), running: null },
    schedule: { noRunner: null, sessions: job(), sessionsPerRun: 10, work: job(), aim: "effort", models: FIRST_MODELS, agents: 4, off: null },
    leads: [], failing: new Map(), held: new Map(), calls: [],
    changed: () => host.events.publish(ANALYSIS_CHANGED_EVENT, { epoch: "stand-in", revision: ++revision }).then(() => undefined),
  };

  /** After a step. The test may be over, and the connection closed, before it is heard. */
  const changed = (): void => void it.changed().catch(() => undefined);
  const get = (id: number): Suggestion => {
    const found = it.suggestions.find((one) => one.id === id);
    if (found === undefined) throw new HostError("not-found", `There is no suggestion ${id}`);
    return found;
  };
  const put = (next: Suggestion): Suggestion => {
    it.suggestions = it.suggestions.map((one) => (one.id === next.id ? next : one));
    changed();
    return next;
  };
  const step = (id: number, from: readonly SuggestionState[], next: Partial<Suggestion>): Suggestion => {
    const was = get(id);
    if (!from.includes(was.state)) throw new HostError("not-ready", `Suggestion ${id} is ${was.state}; take that back first`);
    past.set(id, [...(past.get(id) ?? []), was]);
    return put({ ...was, ...next, since: NOW.toISOString() });
  };
  const handlers: Record<string, (params: never) => unknown> = {
    [SESSIONS_LIST_METHOD]: () => SESSIONS_ANSWER,
    [SESSIONS_GET_METHOD]: ({ id }: { id: string }) => ({ session: SESSIONS_ANSWER.sessions.find((one) => one.id === id) ?? null }),
    [SUGGESTIONS_METHOD]: ({ limit }: { limit: number }): Suggestions => ({
      ...it.runs,
      suggestions: [...it.suggestions].reverse().slice(0, limit),
      totals: Object.fromEntries((["new", "accepted", "applied", "refused"] as const).map((state) => [state, it.suggestions.filter((one) => one.state === state).length])) as Suggestions["totals"],
    }),
    [SUGGESTION_METHOD]: ({ id }: { id: number }) => get(id),
    [SUGGESTION_ACCEPT_METHOD]: ({ id, text }: AcceptParams) => step(id, ["new"], { state: "accepted", ownText: text ?? null }),
    [SUGGESTION_REFUSE_METHOD]: ({ id, reason, inDocs }: RefuseParams) => step(id, ["new"], { state: "refused", refused: { reason: reason ?? null, inDocs: inDocs ?? false } }),
    [SUGGESTION_APPLY_METHOD]: ({ id }: { id: number }) => step(id, ["accepted"], { state: "applied" }),
    [SUGGESTION_TAKE_BACK_METHOD]: ({ id }: { id: number }) => {
      const was = get(id);
      const before = past.get(id)?.pop() ?? { ...was, state: was.state === "applied" ? ("accepted" as const) : ("new" as const), refused: null, ownText: was.state === "applied" ? was.ownText : null, since: was.madeAt };
      return put(before);
    },
    [SUGGESTIONS_FOR_AGENT_METHOD]: ({ project }: { project: string | null }) => {
      const its = it.suggestions.filter((one) => one.project === project && one.state === "accepted");
      return { project, ids: its.map(({ id }) => id), text: its.map(({ text, ownText }) => ownText ?? text).join("\n") };
    },
    [ANALYSIS_CONTRADICTIONS_METHOD]: () => ({ pairs: it.pairs }),
    [ANALYSIS_SETTLE_METHOD]: (params: SettleParams) => {
      const [a, b] = "both" in params ? params.both : [params.holds, params.gives];
      const key = [a, b].sort().join(" ");
      const again = open.get(key);
      if ("both" in params && params.undo === true && again !== undefined) it.pairs = [...it.pairs, again];
      else {
        const pair = it.pairs.find((two) => two.every(({ id }) => id === a || id === b));
        if (pair !== undefined) open.set(key, pair);
        it.pairs = it.pairs.filter((one) => one !== pair);
      }
      changed();
      return { wrote: true };
    },
    [ANALYSIS_SCHEDULE_METHOD]: () => it.schedule,
    [ANALYSIS_SET_SCHEDULE_METHOD]: ({ on, schedule, aim }: SetScheduleParams) => {
      it.schedule = { ...it.schedule, aim: aim ?? it.schedule.aim, work: { ...it.schedule.work, on: on ?? it.schedule.work.on, schedule: schedule ?? it.schedule.work.schedule } };
      return it.schedule;
    },
    [ANALYSIS_RETRY_METHOD]: () => {
      it.runs.waiting = it.runs.waiting.map(({ project, sessions }) => ({ project, sessions }));
      return { sources: [] };
    },
    [ANALYSIS_RUN_METHOD]: () => {
      it.leads = [workLead()];
      changed();
      return { lead: "lead:1", launch: { agentId: "claude", mode: "normal", prompt: "Lead a run" }, sources: [], left: [] };
    },
    [ANALYSIS_LEADS_METHOD]: () => ({ leads: it.leads }),
    [ANALYSIS_STOP_METHOD]: () => {
      it.leads = [workLead({ ended: { at: NOW.toISOString(), state: "stopped-by-you", reason: null } })];
      return { leads: it.leads };
    },
  };
  await host.api.serve(
    Object.fromEntries(
      Object.entries(handlers).map(([method, handle]) => [
        method,
        async (params: unknown) => {
          it.calls.push({ method, params });
          await it.held.get(method);
          const err = it.failing.get(method) ?? it.failing.get(`${method} ${(params as { id?: number } | null)?.id ?? ""}`);
          if (err !== undefined) throw err;
          return handle(params as never) as JsonValue;
        },
      ]),
    ),
  );
  return it;
}
