// The page Runs of the Analysis (docs/modules/analysis/ui.md): over a stand-in for the backend, which shows every state, and once over the built
// backend from Done to a result, with a document on the way. Screenshots land in e2e/artifacts/runs-*.png.

import { mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FrameLocator, Page } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import { HostError, type HostClient } from "pomade-kit/sdk";
import type { JsonValue } from "pomade-kit/protocol";

import { BUILT_COMMAND } from "../harness/app.ts";
import { runCommand, shimEnv, shimHome } from "../harness/command-process.ts";
import type { FakePomade } from "../harness/fake-pomade.ts";
import { useClaudeInShell } from "../harness/stand-in-claude.ts";
import type { SessionFacts, Stream } from "../src/shared/analysis.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD, type LeadTold, type StopLeadParams } from "../src/shared/analysis-leads.ts";
import {
  ANALYSIS_ASK_METHOD,
  ANALYSIS_CHANGED_EVENT,
  ANALYSIS_GLANCE_METHOD,
  ANALYSIS_LIST_METHOD,
  ANALYSIS_MARK_METHOD,
  ANALYSIS_RESULTS_METHOD,
  ANALYSIS_RETRY_METHOD,
  type AnalysisGlance,
  type AnalysisList,
  type AnalysisResults,
  type KnowledgeFind,
  type LanguageFind,
  type ListItem,
  type MarkParams,
  type NextPrinted,
  type RunStarted,
  type RunTold,
  type SourceRef,
  type StepTold,
  type StreamState,
} from "../src/shared/analysis-runs.ts";
import { FIRST_MODELS } from "../src/shared/analysis-models.ts";
import { ANALYSIS_AGAIN_METHOD, ANALYSIS_RUN_METHOD, ANALYSIS_SCHEDULE_METHOD, type AnalysisSchedule, type ReadingTold } from "../src/shared/analysis-starting.ts";
import { DEFAULT_GRAPH_FOLDER, SETTINGS_GRAPH_METHOD, type GraphSettings } from "../src/shared/graph-settings.ts";
import { ANALYSIS_ADD_DOCUMENT_METHOD, ANALYSIS_DOCUMENTS_METHOD, type AddDocumentParams, type DocumentTold } from "../src/shared/language.ts";
import { SESSIONS_GET_METHOD, SESSIONS_LIST_METHOD, SESSIONS_SET_STATUS_METHOD, type Session } from "../src/shared/sessions.ts";
import { SUGGESTIONS_METHOD, type SuggestionTold } from "../src/shared/suggestions.ts";
import { testSession, testSummary } from "../src/shared/test-sessions.ts";
import type { Spent } from "../src/shared/usage-by-day.ts";
import { apiServed, expect, tabFrameElement, test, type Shell } from "./fixtures.ts";
import { brokenTokens } from "./tokens-shown.ts";
import { answer, claudeSession, projectFolder, prompt } from "./transcripts.ts";
import { firstIn } from "./given-works.ts";

const ARTIFACTS = fileURLToPath(new URL("./artifacts", import.meta.url));
mkdirSync(ARTIFACTS, { recursive: true });

/** The pages' clock stands here, so nothing depends on the day the spec runs. */
const NOW = new Date(2026, 11, 18, 15, 40);
const at = (day: number, hour: number, minute = 0): string => new Date(2026, 11, day, hour, minute).toISOString();
const SINCE = at(14, 0);

const PROJECTS = [
  { id: "alpha", name: "Atlas", root: "Projects/alpha" },
  { id: "choir", name: "Choir planner", root: "Projects/choir" },
  { id: "tools", name: "Neighborhood tool library", root: "Projects/tools" },
  { id: "bakery", name: "Corner bakery site", root: "Projects/bakery" },
  { id: "quizlab", name: "QuizLab", root: "Projects/quizlab" },
];

/** `n` new ones, and most of the rest read from the cache. */
const tokens = (n: number, costUsd: number | null = null, cacheRead = n * 350): Spent => ({ tokens: { input: 1000, output: n - 1000 - Math.round(n / 2), cacheRead, cacheWrite: Math.round(n / 2) }, costUsd });
const stream = (name: StreamState["stream"], state: StreamState["state"], patch: Partial<StreamState> = {}): StreamState => ({ stream: name, state, readAt: state === "analysed" ? at(18, 3) : null, counts: {}, ...patch });
const item = (id: string, title: string | null, project: string | null, state: ListItem["state"], when: string, patch: Partial<ListItem> = {}): ListItem => ({
  source: { kind: "session", id },
  title,
  project,
  state,
  asked: false,
  at: when,
  streams: [stream("knowledge", state), stream("language", state)],
  spent: null,
  ...patch,
});
const analyzed = (id: string, title: string, project: string | null, when: string, kept: number, finds: number, spent: number, cached?: number): ListItem =>
  item(id, title, project, "analysed", when, { streams: [stream("facts", "analysed"), stream("knowledge", "analysed", { counts: { finds: kept + 1, kept } }), stream("language", "analysed", { counts: { finds } })], spent: tokens(spent, null, cached) });
const waiting = (id: string, title: string, project: string, when: string): ListItem => item(id, title, project, "waiting", when);
const failed = (id: string, title: string, project: string, reason: string, step: string, when: string): ListItem =>
  item(id, title, project, "failed", when, { streams: [stream("facts", "analysed"), stream("knowledge", "failed", { step, reason, attempts: 3, piece: { part: 3, parts: 9 } }), stream("language", "waiting")], spent: tokens(159_000) });
const documentItem = (name: string, state: ListItem["state"], when: string, patch: Partial<ListItem> = {}): ListItem => ({ ...item(name, name, null, state, when), source: { kind: "document", id: name }, streams: [stream("language", state, state === "analysed" ? { counts: { finds: 3 } } : {})], ...patch });

const SPEECH = "Speech for the spring concert.md";
const LETTER = "Letter to the landlord about the shared cellar.docx";
const TITLES = ["Read each question aloud", "The hills on the paper map", "First mate: the concert program", "Who has the ladder", "A page for the holidays", "Sort the songs by key", "Colors for the levels", "Undo for a moved pin", "Bread of the week", "Reminders before a rehearsal", "The key of the shed", "Shorter names on small screens", "A quiz for two", "Photos of the cakes", "Print the seating plan", "A map without a network"];

const ITEMS: ListItem[] = [
  item("avatars", "Pictures for the pupils’ profiles", "quizlab", "running", at(18, 15, 37), { streams: [stream("facts", "analysed"), stream("knowledge", "running", { step: "extract", piece: { part: 1, parts: 1 } }), stream("language", "waiting")] }),
  failed("labels", "Labels for the tools, with a code to scan", "tools", "the agent’s answer could not be read, and nothing of it was kept", "review", at(18, 3, 7)),
  failed("voices", "Record each voice and play them together", "choir", "the session is very long, and each time the agent stopped after 2 of its 9 parts", "extract", at(18, 3, 11)),
  waiting("offlinemsg", "One line that says you are offline", "alpha", at(18, 11, 2)),
  waiting("seating", "Where every singer stands", "choir", at(18, 12, 25)),
  waiting("invoice", "Totals on the bakery’s monthly list", "bakery", at(18, 13, 26)),
  documentItem(LETTER, "waiting", at(18, 14, 5)),
  analyzed("twonames", "Search: one place under two names", "alpha", at(18, 14, 10), 3, 1, 99_900_000, 99_900_000),
  documentItem(SPEECH, "analysed", at(18, 3, 41), { spent: tokens(31_000) }),
  { ...analyzed("tiles", "Drag a question to its place", "quizlab", at(18, 3, 30), 3, 0, 233_000), notes: 2 },
  ...TITLES.map((title, i) => analyzed(`more-${i}`, title, PROJECTS[i % PROJECTS.length]?.id ?? null, at(17 - Math.floor(i / 6), 3, 50 - i), i % 4, i % 3, 90_000 + i * 7000)),
  item("short", "Rename one button", "bakery", "skipped", at(17, 10), { streams: [stream("knowledge", "skipped", { reason: "the user said only 6 words in it" }), stream("language", "skipped", { reason: "the user said only 6 words in it" })] }),
];

const DOCUMENTS: DocumentTold[] = [
  { name: SPEECH, state: "analysed", reason: null, for: "Families and friends of the choir", situation: "A short, warm speech on stage", aboutProblem: null, words: 240, writtenAt: at(17, 20) },
  { name: LETTER, state: "waiting", reason: null, for: "The landlord", situation: null, aboutProblem: null, words: 180, writtenAt: at(18, 14, 5) },
  { name: "Scan of an old letter.pdf", state: "not-read", reason: "It has no text, only pictures of pages", for: null, situation: null, aboutProblem: null, words: 0, writtenAt: at(16, 9) },
];

function session(id: string, name: string, project: string | null, lastActiveAt: string, patch: Partial<Session> = {}): Session {
  return testSession({
    id,
    summary: testSummary({ id, firstMessage: { text: name, at: lastActiveAt }, lastActiveAt }),
    record: { id, provider: "claude-code", agent: "claude", status: "done", ...(project === null ? {} : { project }) },
    attribution: { projects: project === null ? [] : [project], by: "folder", sharedFolder: false },
    ...patch,
  });
}
const SESSIONS: Session[] = [
  ...ITEMS.filter(({ source }) => source.kind === "session").map(({ source, title, project, at: when }) => {
    const one = session(source.id, title ?? "", project, when ?? SINCE, source.id === "tiles" ? { kind: "crew", kindFound: "crew" } : {});
    return one.record === null ? one : { ...one, record: { ...one.record, moved: { at: when ?? SINCE, to: "done" as const } } };
  }),
  session("runs-now", "The tide on the map", "alpha", at(18, 15, 38), { live: "working", record: { id: "runs-now", provider: "claude-code", agent: "claude", status: "active", project: "alpha" } }),
  ...Array.from({ length: 300 }, (_, i) => session(`old-${i}`, `Older talk ${i} about ${i % 2 === 0 ? "songs" : "maps"}`, i % 2 === 0 ? "choir" : "alpha", new Date(2026, 10, 30, 10, 0, -i * 600).toISOString())),
];

const runTold = (patch: Partial<RunTold> = {}): RunTold => ({ run: 7, session: null, streams: ["knowledge", "language"], options: {}, startedAt: at(18, 3), endedAt: at(18, 4, 10), endedHow: "ended", sources: { session: 8 }, failedSources: 2, steps: { done: 28, failed: 2, stopped: 0, running: 0 }, spent: tokens(2_300_000, 4.82), ...patch });
const RUNNING = runTold({ run: 8, startedAt: at(18, 15, 36), endedAt: null, endedHow: null });

const find = (id: number, decision: KnowledgeFind["decision"], verdict: KnowledgeFind["verdict"] = null): KnowledgeFind => ({ id, piece: 1, reading: 1, find: `s${id}`, type: "fact", text: "A piece", quote: "A quote", why: null, refused: [], once: false, line: 1, saidAt: null, decision, decisionReason: null, sameAs: null, verdict, target: null, verdictReason: null, signal: null, graph: null, mark: null });
const said = (id: number, type: LanguageFind["type"], quote: string, finding: string, situation: string): LanguageFind => ({ id, reading: 1, type, language: "en", line: 1, saidAt: null, quote, context: null, finding, situation, habit: null, times: 1, draft: null, mark: null });
const step = (work: number, of: Stream, name: string, minutes: number, spent: number, patch: Partial<StepTold> = {}): StepTold => ({ work, run: 7, stream: of, step: name, piece: 1, state: "done", startedAt: at(18, 3), endedAt: at(18, 3, minutes), failure: null, skill: "1.4", model: null, ms: minutes * 60_000, spent: tokens(spent), ...patch });
const reading = (of: Stream, through = 1): ReadingTold => ({ stream: of, number: 1, askedAt: null, pieces: { from: 1, through }, begunAt: at(18, 3), endedAt: at(18, 4), skills: {}, models: {}, graphs: [] });

/** What the page can ask about, and what it asked for. */
class Backend {
  items = ITEMS;
  documents = DOCUMENTS;
  lastRun: RunTold | null = runTold();
  running: RunTold[] = [];
  leads: LeadTold[] = [];
  next: string | null = at(19, 3);
  skillNotes: string[] = [];
  /** Of a session's results. */
  facts: SessionFacts | null = {} as SessionFacts;
  graph: GraphSettings["state"] = "ready";
  language: LanguageFind[] = [
    said(1, "not-natural", "I want to say big thanks to everybody who helped.", "A big thank you to everybody who helped.", "The usual opening of such a line in a speech."),
    said(2, "could-be-richer", "We worked very much this winter.", "We put in the hours this winter.", "An idiom that suits a warm speech."),
    said(3, "structure", "The thanks come before anybody knows what for.", "Tell of the winter first, then thank.", "Thanks land better after the story."),
  ];
  /** Runs while a mark is on its way. */
  beforeMark: () => Promise<unknown> = () => Promise.resolve();
  /** Why a method says no now. */
  readonly refuses = new Map<string, string>();
  readonly calls: [method: string, params: unknown][] = [];
  private revision = 1;
  private readonly host: HostClient;
  constructor(host: HostClient) {
    this.host = host;
  }

  asked = (...methods: string[]): unknown[] => this.calls.filter(([method]) => methods.includes(method)).map(([method, params]) => [method.replace("analysis.", ""), params]);
  changed(): Promise<unknown> {
    return this.host.events.publish(ANALYSIS_CHANGED_EVENT, { epoch: "spec", revision: ++this.revision });
  }
  close(): void {
    this.host.close();
  }

  private list(): AnalysisList {
    const totals = { running: 0, failed: 0, waiting: 0, analysed: 0, skipped: 0 };
    for (const { state } of this.items) totals[state] += 1;
    return { totals, lastRun: this.lastRun, running: this.running, next: { sessions: this.next, work: null }, items: this.items, since: SINCE, skillNotes: this.skillNotes };
  }
  private results({ id }: SourceRef): AnalysisResults {
    const found = this.items.find(({ source }) => source.id === id);
    if (found === undefined) throw new HostError("not-found", "It is not there");
    const base = { item: found, facts: this.facts, suggestions: [], knowledge: [], language: [], steps: [], readings: [], shown: { knowledge: 1, language: 1 } };
    if (id === SPEECH) return { ...base, facts: null, language: this.language, readings: [reading("language")], steps: [step(1, "language", "language", 1, 31_000)] };
    if (id === "voices") return { ...base, readings: [reading("knowledge", 9)], steps: [step(1, "knowledge", "extract", 8, 60_000)] };
    return {
      ...base,
      knowledge: [find(1, "keep", "new"), find(2, "keep", "repeat"), find(3, "keep", "contradicts"), find(4, "drop")],
      readings: [reading("knowledge"), reading("language")],
      steps: [step(1, "knowledge", "extract", 12, 150_000, { model: "claude-sonnet-5" }), step(2, "knowledge", "review", 4, 50_000), step(3, "knowledge", "merge", 3, 25_000, { spent: null }), step(4, "language", "language", 2, 8_000)],
    };
  }
  async serve(): Promise<this> {
    const schedule = { noRunner: null, sessions: job(true), work: job(false), sessionsPerRun: 10, aim: "speed", models: FIRST_MODELS, agents: 4, off: null } satisfies AnalysisSchedule;
    const suggestion = { id: 1, title: "Read aloud", text: "Read aloud", ownText: null, project: null, strength: "strong", optimisedFor: "speed", state: "new", madeAt: SINCE, since: SINCE, refused: null, sessions: ["tiles", "tiles"] } satisfies SuggestionTold;
    const accepted = ({ sources }: { sources: SourceRef[] }): object => ({ sources: sources.map((source) => ({ source, asked: ["knowledge"], why: null })) });
    const answers: Record<string, (params: never) => unknown> = {
      [ANALYSIS_LIST_METHOD]: () => this.list(),
      [ANALYSIS_RESULTS_METHOD]: (source: SourceRef) => this.results(source),
      [ANALYSIS_GLANCE_METHOD]: ({ id }: SourceRef) => ({ item: this.items.find(({ source }) => source.id === id) ?? null, gave: { pieces: 3, language: 0, suggestions: 1, notes: 0 }, failedAt: null, left: [], since: SINCE, next: this.next }) satisfies AnalysisGlance,
      [ANALYSIS_DOCUMENTS_METHOD]: () => ({ folder: "/Users/me/Workspace/documents", shown: "documents", documents: this.documents }),
      [ANALYSIS_LEADS_METHOD]: () => ({ leads: this.leads }),
      [ANALYSIS_STOP_METHOD]: ({ lead }: StopLeadParams) => {
        this.leads = this.leads.map((one) => (one.lead === lead ? { ...one, ended: { at: NOW.toISOString(), state: "stopped-by-you", reason: null } } : one));
        return { leads: this.leads };
      },
      [ANALYSIS_SCHEDULE_METHOD]: () => schedule,
      [SUGGESTIONS_METHOD]: () => ({ suggestions: [suggestion], totals: { new: 1, accepted: 0, applied: 0, refused: 0 }, waiting: [], unread: { sessions: 0, failed: 0, why: null }, lastRun: null, running: null }),
      [SETTINGS_GRAPH_METHOD]: () => ({ off: null, folder: { path: "/Users/me/Workspace/Projects/atlas/data", shown: "Projects/atlas/data/" }, usual: false, state: this.graph, problem: this.graph === "refused" ? "It holds other files." : null, signals: 0, entities: 0, links: 0 }) satisfies GraphSettings,
      [SESSIONS_GET_METHOD]: ({ id }: { id: string }) => ({ session: SESSIONS.find((one) => one.id === id) }),
      [SESSIONS_LIST_METHOD]: () => ({ epoch: "spec", revision: 1, full: true, sessions: SESSIONS, removed: [], indexing: false, recordsOff: null }),
      [ANALYSIS_ASK_METHOD]: accepted,
      [ANALYSIS_AGAIN_METHOD]: accepted,
      [ANALYSIS_RETRY_METHOD]: accepted,
      [ANALYSIS_RUN_METHOD]: () => ({ lead: "lead:1", launch: { agentId: "claude", mode: "normal", prompt: "" }, left: [], sources: [] }),
      [ANALYSIS_MARK_METHOD]: async ({ id, wrong, note }: MarkParams) => {
        // The graph is written first and told of, and only then the mark is kept.
        await this.beforeMark();
        const mark = wrong ? { note: note ?? null, markedAt: NOW.toISOString() } : null;
        this.language = this.language.map((find) => (find.id === id ? { ...find, mark } : find));
        return { mark, signal: null, status: null };
      },
      [ANALYSIS_ADD_DOCUMENT_METHOD]: ({ name = "", for: whom, situation }: AddDocumentParams) => {
        const document: DocumentTold = { name, state: "waiting", reason: null, for: whom ?? null, situation: situation ?? null, aboutProblem: null, words: 12, writtenAt: NOW.toISOString() };
        this.documents = [...this.documents, document];
        this.items = [...this.items, documentItem(name, "waiting", NOW.toISOString())];
        return { ok: true, document };
      },
    };
    await this.host.api.serve(
      Object.fromEntries(
        Object.entries(answers).map(([method, reply]) => [
          method,
          async (params: unknown) => {
            this.calls.push([method, params]);
            const why = this.refuses.get(method);
            if (why !== undefined) throw new HostError("not-ready", why);
            return (await reply(params as never)) as JsonValue;
          },
        ]),
      ),
    );
    return this;
  }
}
const job = (on: boolean): AnalysisSchedule["sessions"] => ({ path: "Apps/pomade-runner/jobs/a.md", exists: true, problem: null, on, schedule: { daily: { at: "3:00" } }, words: "daily at 3:00", next: null, agent: "claude", mode: "normal" });

async function connect(pomade: FakePomade): Promise<Backend> {
  const connected = await connectSocket({ env: pomade.env("backend") });
  if (connected.status !== "connected") throw new Error("the spec's backend did not connect");
  return new Backend(connected.host).serve();
}

/** The tab at the page, `width` px wide. */
async function openRuns(page: Page, openShell: (page: Page) => Promise<Shell>, pomade: FakePomade, width: number | null = null): Promise<FrameLocator> {
  await page.clock.setFixedTime(NOW);
  const { tabFrame } = await openShell(page);
  pomade.fake.openAppTab({ projectId: "alpha", route: "analysis/runs" });
  await expect(tabFrame("alpha").getByRole("heading", { name: "Runs", exact: true })).toBeVisible();
  if (width !== null) await toWidth(page, width);
  return tabFrame("alpha");
}
const toWidth = (page: Page, width: number, height = 807): Promise<void> =>
  tabFrameElement(page, "alpha").evaluate(
    (el, [w, h]) => {
      Object.assign(el.style, { width: `${w}px`, height: `${h}px`, flex: "none", position: "fixed", left: "0", top: "0", zIndex: "9" });
    },
    [width, height] as const,
  );
const names = (tab: FrameLocator, state: string): Promise<string[]> => tab.getByTestId(`runs-${state}`).getByTestId("run").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-id") ?? ""));
const row = (tab: FrameLocator, id: string): ReturnType<FrameLocator["locator"]> => tab.locator(`[data-testid="run"][data-id="${id}"]`);
const toastText = (tab: FrameLocator): ReturnType<FrameLocator["getByTestId"]> => tab.getByTestId("toast-text");

/** A click in the empty space right of the row's name. */
async function beside(of: ReturnType<typeof row>): Promise<void> {
  const [outer, inner] = await Promise.all([of.getByTestId("run-row").boundingBox(), of.getByTestId("run-main").boundingBox()]);
  if (outer === null || inner === null) throw new Error("the row is not shown");
  await of.getByTestId("run-row").click({ position: { x: inner.x - outer.x + inner.width + 24, y: inner.y - outer.y + inner.height / 2 } });
}

/** Drag the pointer over the words of `element`, from the first to the last of its first line. */
async function select(page: Page, element: ReturnType<FrameLocator["locator"]>): Promise<void> {
  await element.scrollIntoViewIfNeeded();
  const box = await element.boundingBox();
  // Where the words themselves are, in their element.
  const text = await element.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const [first] = range.getClientRects();
    const own = el.getBoundingClientRect();
    return first === undefined ? null : { x: first.x - own.x, y: first.y - own.y + first.height / 2, width: first.width };
  });
  if (box === null || text === null) throw new Error("the words are not shown");
  await page.mouse.move(box.x + text.x + 1, box.y + text.y);
  await page.mouse.down();
  await page.mouse.move(box.x + text.x + text.width - 1, box.y + text.y, { steps: 5 });
  await page.mouse.up();
  expect(await element.evaluate(() => window.getSelection()?.toString() ?? "")).not.toBe("");
}

test.describe("every state", () => {
  let backend: Backend;
  test.use({ pomadeSeed: { projects: PROJECTS }, viewport: { width: 1440, height: 900 } });

  test.beforeEach(async ({ pomade }) => {
    backend = await connect(pomade);
  });

  test.afterEach(() => backend.close());

  test("the rows stand by state with what each says, and the project and the state narrow them", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    await expect(tab.getByTestId("last-run")).toHaveText("Last run today, 03:00: 8 sessions, 2 failed · 2.3M (805M) tokens · ~$4.82");
    await expect(tab.getByTestId("next-run")).toHaveText("Next run tonight at 03:00, at most 10 · Settings");
    await expect(tab.getByTestId("states").getByRole("button")).toHaveText(["All26", "Failed2", "Running1", "Waiting4", "Analyzed19", "Skipped302"]);
    expect(await names(tab, "waiting")).toEqual(["offlinemsg", "seating", "invoice", LETTER]);
    await expect(row(tab, "labels").getByTestId("run-say")).toHaveText("Tried three times. The agent’s answer could not be read, and nothing of it was kept.");
    await expect(row(tab, "avatars").getByTestId("run-say")).toHaveText("Step 3 of 6: Knowledge");
    await expect(row(tab, "offlinemsg").getByTestId("run-say")).toHaveText("Done today, 11:02");
    await expect(row(tab, LETTER).getByTestId("run-say")).toHaveText("Dropped today, 14:05");
    await expect(row(tab, "tiles").getByTestId("run-say")).toHaveText("3 pieces · 1 suggestion · 2 notes for later");
    expect(await names(tab, "analyzed")).toHaveLength(10);
    await tab.getByTestId("runs-analyzed").getByTestId("show-all").click();
    expect(await names(tab, "analyzed")).toHaveLength(19);

    await tab.getByTestId("state-skipped").click();
    expect(await names(tab, "skipped")).toEqual(["short", "Scan of an old letter.pdf"]);
    await expect(row(tab, "short").getByTestId("run-say")).toHaveText("You said only 6 words in it");
    await expect(row(tab, "Scan of an old letter.pdf").getByTestId("run-one")).toHaveCount(0);
    await expect(tab.getByTestId("runs-older")).toContainText("And 300 Done sessions from before Dec 14, when the analysis began.");

    await tab.getByTestId("state-failed").click();
    await tab.getByTestId("filter-project").click();
    await tab.getByTestId("menu-item-filter-project-quizlab").click();
    await expect(tab.getByTestId("runs-nothing")).toHaveText("Nothing failed from QuizLab.");
    await expect(tab.getByTestId("state-running")).toHaveText("Running1");
  });

  test("a click on a row opens and closes its steps; a session's name alone leads on", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    const route = (): string | undefined => pomade.fake.appTabs[0]?.route;
    const tiles = row(tab, "tiles");
    const chevron = tiles.getByTestId("run-details");
    const name = tiles.getByTestId("run-main");
    const line = tiles.getByTestId("run-row");
    const open = (is: boolean): Promise<void> => expect(chevron).toHaveAttribute("aria-expanded", String(is));
    // The name is as wide as its text, not as its column, which the line under it fills.
    const [wide, column] = await Promise.all([name.boundingBox(), tiles.getByTestId("run-say").boundingBox()]);
    expect(wide?.width).toBeLessThan((column?.width ?? 0) / 2);
    await beside(tiles);
    await open(true);
    await expect(tiles.getByTestId("step")).toHaveCount(6);
    await beside(tiles);
    await open(false);
    await tiles.getByTestId("run-say").click();
    await open(true);
    await expect(line).toHaveCSS("cursor", "pointer");

    // Words that are selected are not a click: in the steps, and in the row itself.
    for (const words of [tiles.getByTestId("step").nth(2).locator("td").nth(1), tiles.getByTestId("run-say")]) {
      await select(page, words);
      await open(true);
    }
    await beside(tiles);
    await open(false);

    // The keyboard: the chevron, then the name, each with its own label.
    await chevron.focus();
    await expect(chevron).toHaveAccessibleName("Steps of Drag a question to its place");
    await page.keyboard.press("Enter");
    await open(true);
    await page.keyboard.press("Tab");
    await expect(name).toBeFocused();
    await expect(name).toHaveAccessibleName("Drag a question to its place");

    // A row's own button does what it did, and nothing else.
    const labels = row(tab, "labels");
    await labels.getByTestId("try-again").click();
    await expect(toastText(tab)).toHaveText("An agent works on it. “Open” shows it.");
    await expect(labels.getByTestId("run-details")).toHaveAttribute("aria-expanded", "false");

    // A row with no steps yet has nothing to open.
    const seating = row(tab, "seating");
    await seating.getByTestId("run-say").click();
    await expect(seating.getByTestId("run-opened")).toHaveCount(0);
    await expect(seating.getByTestId("run-row")).toHaveCSS("cursor", "auto");
    expect(route()).toBe("analysis/runs");

    // A document has no other page: its row and its name both open it.
    const speech = row(tab, SPEECH);
    await speech.getByTestId("run-say").click();
    await expect(speech.getByTestId("find")).toHaveCount(3);
    await beside(speech);
    await expect(speech.getByTestId("run-opened")).toHaveCount(0);
    expect(route()).toBe("analysis/runs");

    await row(tab, "twonames").getByTestId("run-main").click();
    await expect.poll(route).toBe("sessions/twonames/results");
  });

  test("a row goes to the session's results; its chevron opens the steps, which stay open while the list changes", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    await row(tab, "tiles").getByTestId("run-details").click();
    const steps = row(tab, "tiles").getByTestId("step");
    await expect(steps).toHaveCount(6);
    await expect(steps.locator("td:nth-child(2)")).toHaveText(["1 part to read", "Times, tests, sub-agents", "4 pieces found", "Dropped 1", "1 new · 1 repeat · 1 contradicts one", "0 finds"]);
    await expect(steps.nth(2).locator("td")).toHaveText([/Knowledge/, /4 pieces found/, "Knowledge 1.4 · sonnet-5", "12m", "150K (52.5M)"]);
    await expect(steps.nth(4).locator("td").last()).toHaveText("—");
    const words = "150K new: what you and the agent added to the conversation\n52.5M cached: the same text read again on each turn, at a small part of the price";
    await expect(steps.nth(2).getByTestId("tokens")).toHaveAttribute("title", words);
    await expect(row(tab, "tiles").getByTestId("run-row").getByTestId("tokens")).toHaveText("233K (81.5M)");
    await expect(row(tab, "seating").getByTestId("tokens")).toHaveCount(0);
    await row(tab, "voices").getByTestId("run-details").click();
    await expect(row(tab, "voices").getByTestId("step").last()).toContainText("Stopped here, part 3 of 9");

    // One that waits gets the focus, is read, and keeps both it and its place on the screen.
    await row(tab, "seating").getByTestId("run-main").focus();
    backend.items = backend.items.map((one) => (one.source.id === "seating" ? { ...one, goesOn: true, streams: [stream("knowledge", "waiting", { step: "review" }), stream("language", "waiting")] } : one));
    await backend.changed();
    await expect(tab.getByTestId("runs-running").locator('[data-id="seating"]')).toBeVisible();
    await expect(row(tab, "seating").getByTestId("run-say")).toHaveText("Step 4 of 6: Review");
    await expect(row(tab, "seating").getByTestId("run-main")).toBeFocused();
    await expect(steps).toHaveCount(6);

    await row(tab, "twonames").getByTestId("run-main").click();
    await expect.poll(() => pomade.fake.appTabs[0]?.route).toBe("sessions/twonames/results");
  });

  test("a document opens in its place, and a find of it is marked as wrong and back", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    const speech = row(tab, SPEECH);
    await speech.getByTestId("run-main").click();
    await expect(speech.getByTestId("document-about")).toHaveText("For whom: Families and friends of the choir · Situation: A short, warm speech on stage");
    const finds = speech.getByTestId("find");
    await expect(finds).toHaveCount(3);
    await expect(finds.first().locator("mark")).toHaveText(["I want to say big thanks", "A big thank you"]);
    await expect(speech.getByTestId("step").locator("td:first-child")).toHaveText([/^Read the document/, /^Language/]);

    await finds.first().getByTestId("mark-wrong").click();
    await tab.getByTestId("wrong-text").fill("I meant it");
    await page.keyboard.press("Escape");
    await expect(tab.getByTestId("wrong-text")).toHaveCount(0);
    await finds.first().getByTestId("mark-wrong").click();
    await tab.getByTestId("wrong-text").fill("I meant it");
    await page.keyboard.press("Enter");
    await expect(finds.first().getByTestId("wrong-note")).toContainText("Marked as wrong: I meant it");
    await expect(finds.first().getByTestId("wrong-undo")).toBeFocused();
    await expect(toastText(tab)).toHaveText("Marked as wrong");
    backend.refuses.set(ANALYSIS_MARK_METHOD, "The database is busy.");
    await finds.first().getByTestId("wrong-undo").click();
    await expect(toastText(tab)).toHaveText("The mark was not taken back. The database is busy.");
    await expect(finds.first().getByTestId("wrong-note")).toContainText("Marked as wrong: I meant it");
    backend.refuses.clear();
    await finds.first().getByTestId("wrong-undo").click();
    await expect(toastText(tab)).toHaveText("The mark is taken back");
    await expect(finds.first().getByTestId("wrong-note")).toHaveCount(0);
    // Undo of the toast puts the mark back, with its note.
    await tab.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
    await expect(finds.first().getByTestId("wrong-note")).toContainText("Marked as wrong: I meant it");
    await expect(toastText(tab)).toHaveText("Marked as wrong");
    const marked = { kind: "language", id: 1, wrong: true, note: "I meant it" };
    const back = { kind: "language", id: 1, wrong: false };
    expect(backend.asked(ANALYSIS_MARK_METHOD)).toEqual([marked, back, back, marked].map((params) => ["mark", params]));
  });

  test("a mark stays on while the results are read again before the backend has it", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    await row(tab, SPEECH).getByTestId("run-main").click();
    const find = row(tab, SPEECH).getByTestId("find").first();
    await expect(find).toBeVisible();
    // Every state the find is in, so that a mark that goes for a moment is seen.
    await find.evaluate((el) => {
      const states: string[] = [];
      Object.assign(window, { states });
      new MutationObserver(() => states.push(el.hasAttribute("data-wrong") ? "wrong" : "plain")).observe(el, { attributes: true, attributeFilter: ["data-wrong"] });
    });
    const answers = (): number => backend.asked(ANALYSIS_RESULTS_METHOD).length;
    backend.beforeMark = async () => {
      for (const more of [1, 2]) {
        const before = answers();
        await backend.changed();
        await expect.poll(answers, `read again, ${more}`).toBeGreaterThan(before);
      }
      await new Promise((done) => setTimeout(done, 100));
    };
    await find.getByTestId("mark-wrong").click();
    await find.getByTestId("wrong-save").click();
    await expect(find.getByTestId("wrong-note")).toBeVisible();
    await expect(toastText(tab)).toHaveText("Marked as wrong");
    const known = answers();
    await backend.changed();
    await expect.poll(answers).toBeGreaterThan(known);
    await expect(find.getByTestId("wrong-note")).toBeVisible();
    expect(await find.evaluate(() => (window as unknown as { states: string[] }).states)).toEqual(["wrong"]);
  });

  test("Run now, Analyze and Try again start an agent, or say why not and keep the session first in line", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    await tab.getByTestId("run-now").click();
    await expect(toastText(tab)).toHaveText("An agent works on what waits. “Open” shows it.");
    expect(backend.asked(ANALYSIS_RUN_METHOD)).toEqual([["run", {}]]);
    backend.calls.length = 0;
    const asked = (): unknown[] => backend.asked(ANALYSIS_ASK_METHOD, ANALYSIS_RUN_METHOD, ANALYSIS_AGAIN_METHOD, ANALYSIS_RETRY_METHOD);
    const of = (id: string): object => ({ kind: "session", id });

    await row(tab, "seating").getByTestId("run-one").click();
    await expect(toastText(tab)).toHaveText("An agent works on it. “Open” shows it.");
    expect(asked()).toEqual([["ask", { sources: [of("seating")] }], ["run", { sources: [of("seating")]}]]);

    backend.refuses.set(ANALYSIS_RUN_METHOD, "Runner is running this analysis already");
    await row(tab, "voices").getByTestId("try-again").click();
    await expect(toastText(tab)).toHaveText("It is first in line. Runner is running this analysis already");
    backend.refuses.set(ANALYSIS_ASK_METHOD, "No workspace is open");
    await row(tab, "voices").getByTestId("try-again").click();
    await expect(toastText(tab)).toHaveText("It is not analyzed. No workspace is open");
    backend.refuses.clear();

    backend.running = [RUNNING];
    backend.lastRun = RUNNING;
    backend.refuses.set(ANALYSIS_RUN_METHOD, "A run is on already: run 8");
    await backend.changed();
    await expect(tab.getByTestId("last-run")).toContainText("Running since today, 15:36: 8 sessions so far");
    await expect(tab.getByTestId("run-now")).toBeDisabled();
    await expect(tab.getByTestId("run-now")).toHaveAttribute("title", "A run is on already");
    backend.calls.length = 0;
    await row(tab, "invoice").getByTestId("run-one").click();
    await expect(toastText(tab)).toHaveText("It is first in line. A run is on already: run 8");
    expect(asked()).toEqual([["ask", { sources: [of("invoice")] }], ["run", { sources: [of("invoice")]}]]);
  });

  test("a run that works, one that waits for the user and one that ended badly say so on their rows, with Open and Stop", async ({ page, openShell, pomade }) => {
    const sources = [{ kind: "session" as const, id: "avatars" }, { kind: "session" as const, id: "seating" }];
    const works: LeadTold = { lead: "lead:1", app: "pomade-agents", what: "sessions", run: 8, session: "its-session", sources, startedAt: at(18, 15, 36), waitsSince: null, ended: null };
    backend.running = [RUNNING];
    backend.lastRun = RUNNING;
    backend.leads = [works];
    const tab = await openRuns(page, openShell, pomade, 1440);
    const shoot = (name: string): Promise<Buffer> => tabFrameElement(page, "alpha").screenshot({ path: `${ARTIFACTS}/runs-lead-${name}.png`, animations: "disabled" });
    await expect(row(tab, "seating").getByTestId("run-say")).toHaveText("An agent has it");
    await expect(row(tab, "invoice").getByTestId("open-lead")).toHaveCount(0);
    const open = row(tab, "avatars").getByTestId("open-lead");
    await expect(open).toHaveText("Open");
    await expect(open).toHaveAttribute("title", "Open session in a new tab");
    await shoot("works");
    await open.click();
    await expect.poll(() => pomade.fake.openedTabs.at(-1)).toMatchObject({ kind: "attached", session: { app: "pomade-agents", session: "lead:1" }, title: "Session analysis" });
    await expect(tab.getByTestId("run-opened")).toHaveCount(0);
    // The same session again: Pomade brings its tab to the front.
    await tab.getByTestId("open-run").click();
    await expect.poll(() => pomade.fake.openedTabs.map((one) => (one.kind === "attached" ? one.session.session : one.kind))).toEqual(["lead:1", "lead:1"]);

    backend.leads = [{ ...works, waitsSince: at(18, 15, 40) }];
    await backend.changed();
    await expect(row(tab, "avatars").getByTestId("run-say")).toContainText("Needs you");
    await expect(tab.getByTestId("last-run")).toContainText("Needs you · Open");
    await shoot("waits");

    await tab.getByTestId("stop-run").click();
    await expect(toastText(tab)).toHaveText("The run is stopped. What was handed in stays, and the next run takes the rest.");
    await expect(tab.getByTestId("open-lead")).toHaveCount(0);
    await expect(tab.getByTestId("run-now")).toBeVisible();

    backend.running = [];
    backend.items = ITEMS.map((one) => (one.source.id === "avatars" ? waiting("avatars", "Pictures for the pupils’ profiles", "quizlab", at(18, 11)) : one));
    backend.lastRun = { ...RUNNING, endedAt: at(18, 15, 50), endedHow: "closed" };
    backend.leads = [{ ...works, ended: { at: at(18, 15, 50), state: "failed", reason: "the agent waited an hour for you" } }];
    await backend.changed();
    for (const id of ["avatars", "seating"]) await expect(row(tab, id).getByTestId("run-say")).toHaveText("Not finished: the agent waited an hour for you.");
    await expect(tab.getByText("The last run did not finish: the agent waited an hour for you.")).toBeVisible();
    await expect(toastText(tab)).toHaveCount(0, { timeout: 15_000 });
    await shoot("ended-badly");
  });

  test("any session is found among hundreds and chosen by the keyboard, one that runs too", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    await tab.getByTestId("analyze-session").click();
    const menu = tab.getByTestId("analyze-menu");
    await expect(menu.getByRole("menuitem")).toHaveCount(12);
    await expect(menu.getByRole("menuitem").first()).toContainText("The tide on the mapStill runs: only what is there so far is read · Atlas");
    await expect(menu.getByTestId("analyze-menu-note")).toHaveText("313 more. Type to find one.");
    await expect(menu.getByTestId("analyze-menu-search")).toBeFocused();
    await page.keyboard.type("nobody said this");
    await expect(menu.getByTestId("analyze-menu-note")).toHaveText("No session has this name.");
    await menu.getByTestId("analyze-menu-search").fill("atlas older 299");
    await expect(menu.getByRole("menuitem")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await tab.getByTestId("analyze-session").click();
    await page.keyboard.type("twonames nothing");
    await menu.getByTestId("analyze-menu-search").fill("one place under");
    await expect(menu.getByRole("menuitem")).toContainText("analyzed, reads it again");
    await page.keyboard.press("Enter");
    await expect(toastText(tab)).toHaveText("An agent works on it. “Open” shows it.");
    expect(backend.asked(ANALYSIS_AGAIN_METHOD, ANALYSIS_ASK_METHOD)).toEqual([["again", { sources: [{ kind: "session", id: "twonames" }] }]]);
  });

  test("a dropped or chosen document is asked about and added; one that is not read is refused in plain words", async ({ page, openShell, pomade }) => {
    const tab = await openRuns(page, openShell, pomade, 1440);
    await expect(tab.getByTestId("run").first()).toBeVisible();
    /** Holds a file over the page's list, not over the drop area, and then lets it go. */
    const drag = (type: "dragenter" | "dragleave" | "drop", name: string): Promise<void> =>
      tab.getByTestId("runs-list").evaluate(
        (el, [kind, file]) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(new File(["Dear guests, welcome."], file, { lastModified: Date.UTC(2026, 11, 1) }));
          el.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer }));
        },
        [type, name] as const,
      );
    await drag("dragenter", "Welcome.md");
    await expect(tab.getByTestId("drop-over")).toHaveText("Drop the document here");
    await drag("dragleave", "Welcome.md");
    await expect(tab.getByTestId("drop-over")).toHaveCount(0);
    await drag("dragenter", "Welcome.md");
    await drag("drop", "Welcome.md");
    await expect(tab.getByTestId("drop-over")).toHaveCount(0);
    const form = tab.getByTestId("doc-form");
    await expect(form).toContainText("Welcome.md");
    await expect(tab.getByTestId("doc-for")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(tab.getByTestId("drop")).toBeFocused();

    await drag("drop", "photo.png");
    await expect(toastText(tab)).toHaveText("“photo.png” was not added: only Word, RTF, ODT, PDF, Markdown and text files are read.");
    await expect(form).toHaveCount(0);

    const chooser = page.waitForEvent("filechooser");
    await tab.getByTestId("drop").click();
    const text = (name: string, words: string): { name: string; mimeType: string; buffer: Buffer } => ({ name, mimeType: "text/plain", buffer: Buffer.from(words) });
    await (await chooser).setFiles([text("Offer.txt", "An offer – with a dash."), text("Second.txt", "A second one.")]);
    await expect(form).toContainText("Offer.txtand 1 more after it");
    await tab.getByTestId("doc-for").fill("A client");
    backend.refuses.set(ANALYSIS_ADD_DOCUMENT_METHOD, "It cannot be read: it has no text.");
    await page.keyboard.press("Enter");
    await expect(toastText(tab)).toHaveText("“Offer.txt” was not added. It cannot be read: it has no text.");
    await expect(tab.getByTestId("doc-for")).toHaveValue("A client");
    backend.refuses.clear();
    await tab.getByTestId("doc-situation").fill("After the first call");
    await tab.getByTestId("doc-add").click();
    await expect(toastText(tab)).toHaveText("“Offer.txt” waits for the next run.");
    await expect(row(tab, "Offer.txt")).toHaveAttribute("data-state", "waiting");
    await expect(form).toContainText("Second.txt");
    await expect(tab.getByTestId("doc-for")).toHaveValue("");
    const sent = backend.calls.filter(([method]) => method === ANALYSIS_ADD_DOCUMENT_METHOD).at(-1)?.[1] as AddDocumentParams;
    expect(sent).toMatchObject({ name: "Offer.txt", for: "A client", situation: "After the first call" });
    expect(Buffer.from(sent.base64 ?? "", "base64").toString()).toBe("An offer – with a dash.");
    await tab.getByTestId("doc-cancel").click();
    await expect(form).toHaveCount(0);
  });

  test("what keeps the analysis from working is said, and so is what changed skills need", async ({ page, openShell, pomade }) => {
    backend.graph = "refused";
    backend.skillNotes = ["You changed the skill analysis-merge, so its newer version 1.5 is not in use."];
    backend.lastRun = runTold({ failedSources: 1, steps: { done: 0, failed: 1, stopped: 0, running: 0 }, sources: { session: 1 } });
    backend.items = backend.items.map((one) => (one.source.id === "seating" ? { ...one, streams: [stream("knowledge", "waiting", { attempts: 1, reason: "Claude’s limit for the week was reached" })] } : one));
    const tab = await openRuns(page, openShell, pomade, 1440);
    await expect(tab.getByTestId("graph-refused")).toHaveText("No knowledge is added: the graph folder “Projects/atlas/data/” cannot be used. Choose another folder");
    await expect(tab.getByTestId("run-stopped")).toHaveText("The last run finished nothing: Claude’s limit for the week was reached. What waits is tried again by itself, three times at most. Try now");
    await expect(row(tab, "seating").getByTestId("run-say")).toHaveText("Done today, 12:25, tried once: Claude’s limit for the week was reached");
    await expect(tab.getByTestId("skill-notes-list")).toHaveCount(0);
    await tab.getByTestId("skill-notes").click();
    await expect(tab.getByTestId("skill-notes-list")).toHaveText("You changed the skill analysis-merge, so its newer version 1.5 is not in use.");
    await tab.getByTestId("try-now").click();
    await expect(toastText(tab)).toContainText("An agent works on what waits.");
    await tab.getByTestId("graph-refused").getByRole("button").click();
    await expect.poll(() => pomade.fake.appTabs[0]?.route).toBe("settings");
  });

  test("the first day says what can be read; a page without an answer says so", async ({ page, openShell, pomade }) => {
    backend.refuses.set(ANALYSIS_LIST_METHOD, "No workspace is open, so no sessions are analyzed");
    backend.items = ITEMS.filter(({ state }) => state === "waiting");
    backend.lastRun = null;
    backend.next = null;
    const tab = await openRuns(page, openShell, pomade, 1440);
    await expect(tab.getByTestId("unanswered")).toContainText("No workspace is open, so no sessions are analyzed");
    await expect(tab.getByTestId("run-now")).toBeDisabled();
    backend.refuses.clear();
    await backend.changed();
    await expect(tab.getByTestId("runs-empty")).toContainText("Done sessions can be read. Start with one you know well");
    await expect(tab.getByTestId("last-run")).toHaveText("No run yet");
    await expect(tab.getByTestId("next-run")).toHaveText("Runs only when you start it · Settings");
    backend.items = [];
    await backend.changed();
    await expect(tab.getByTestId("run")).toHaveCount(0);
    await expect(tab.getByTestId("run-now")).toHaveAttribute("title", "Nothing waits");
  });

  test("nothing is cut or wider than the page at any width, and every state is pictured", async ({ browser, openShell, pomade }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1400 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    const page = await context.newPage();
    const tab = await openRuns(page, openShell, pomade, 1440);
    const shoot = async (name: string, width = 1440, height = 807): Promise<void> => {
      await toWidth(page, width, height);
      await expect.poll(() => tab.getByTestId("runs").evaluate((el) => el.getBoundingClientRect().width)).toBe(width);
      const over = (): Promise<string[]> => tab.getByTestId("runs").evaluate((el) => {
        const right = el.getBoundingClientRect().right;
        return [...el.querySelectorAll("*")].filter((one) => getComputedStyle(one).visibility !== "hidden" && one.getBoundingClientRect().right > right + 1).map((one) => `${one.tagName} ${one.textContent.slice(0, 40)}`);
      });
      // The row of states folds a frame after the page got narrower.
      await expect.poll(over, name).toEqual([]);
      expect(await brokenTokens(tab.getByTestId("runs")), name).toEqual([]);
      await tabFrameElement(page, "alpha").screenshot({ path: `${ARTIFACTS}/runs-${name}.png`, animations: "disabled" });
    };
    const reopen = async (): Promise<void> => {
      pomade.fake.openAppTab({ projectId: "alpha", route: "analysis/graph" });
      await expect(tab.getByRole("heading", { name: "Graph", exact: true })).toBeVisible();
      pomade.fake.openAppTab({ projectId: "alpha", route: "analysis/runs" });
      await expect(tab.getByTestId("runs-line")).not.toBeEmpty();
      await expect(tab.getByTestId("reading")).toHaveCount(0);
    };
    await expect(tab.getByTestId("runs-older").or(row(tab, "tiles"))).toBeVisible();
    await expect(row(tab, "tiles").getByTestId("run-say")).toContainText("suggestion");
    await shoot("40-wide");
    await shoot("42-three-across", 1110);
    // The narrowest page whose rows still have the tokens.
    await shoot("42b-761", 761);
    await shoot("43-narrow", 560);
    await shoot("43b-440", 440);
    await shoot("92-480", 480);
    await tab.getByTestId("states-menu").click();
    await shoot("50-states-menu", 480);
    await page.keyboard.press("Escape");
    await toWidth(page, 1440);
    await tab.getByTestId("state-failed").click();
    await shoot("44-failed");
    await tab.getByTestId("state-skipped").click();
    await shoot("45-skipped");
    await tab.getByTestId("state-all").click();
    for (const id of ["voices", "tiles"]) await row(tab, id).getByTestId("run-details").click();
    await row(tab, SPEECH).getByTestId("run-details").click();
    await expect(row(tab, "tiles").getByTestId("step")).toHaveCount(6);
    await expect(row(tab, SPEECH).getByTestId("find")).toHaveCount(3);
    await shoot("46-steps", 1440, 1307);
    await shoot("47-steps-narrow", 560, 1307);
    await shoot("47b-steps-440", 440, 1307);
    await toWidth(page, 1440);
    await reopen();
    await tab.getByTestId("analyze-session").click();
    await expect(tab.getByTestId("analyze-menu").getByRole("menuitem")).toHaveCount(12);
    await shoot("48-analyze-a-session");
    await page.keyboard.press("Escape");
    await tab.getByTestId("drop-input").setInputFiles({ name: "Notes for the parents’ evening.docx", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
    await shoot("49-document");
    await shoot("49b-document-440", 440);
    await toWidth(page, 1440);
    await tab.getByTestId("doc-cancel").click();
    backend.running = [RUNNING];
    backend.lastRun = RUNNING;
    backend.refuses.set(ANALYSIS_RUN_METHOD, "A run is on already: run 8");
    await backend.changed();
    await expect(tab.getByTestId("last-run")).toContainText("Running since");
    await row(tab, "seating").getByTestId("run-one").click();
    await expect(toastText(tab)).toBeVisible();
    await shoot("53-a-run-is-on");
    backend.refuses.clear();
    backend.running = [];
    backend.lastRun = runTold();
    backend.graph = "refused";
    backend.skillNotes = ["You changed the skill analysis-merge, so its newer version 1.5 is not in use."];
    await reopen();
    await expect(tab.getByTestId("graph-refused")).toBeVisible();
    await tab.getByTestId("skill-notes").click();
    await shoot("52-refused-narrow", 560);
    await shoot("52b-refused-wide");
    backend.graph = "ready";
    backend.skillNotes = [];
    backend.items = ITEMS.filter(({ state }) => state === "waiting");
    backend.lastRun = null;
    backend.next = null;
    await toWidth(page, 1440);
    await reopen();
    await expect(tab.getByTestId("runs-empty")).toBeVisible();
    await shoot("51-first-day");
    await context.close();
  });
});

/* The steps stand in the session's panel too, with less room than in Runs. */
test.describe("in the panel of a session", () => {
  test.use({ pomadeSeed: { projects: PROJECTS }, viewport: { width: 1440, height: 1400 } });

  test("no tokens of a step are broken or cut at any width", async ({ page, openShell, pomade }) => {
    const backend = await connect(pomade);
    backend.facts = null;
    const tab = await openRuns(page, openShell, pomade, 1440);
    await row(tab, "twonames").getByTestId("run-main").click();
    const box = tab.getByTestId("session-results");
    await box.getByTestId("how").click();
    await expect(box.getByTestId("step").nth(2).getByTestId("tokens")).toHaveText("150K (52.5M)");
    for (const width of [1440, 1110, 900, 760, 700, 640, 560, 476]) {
      await toWidth(page, width, 1300);
      await expect.poll(() => tab.locator("html").evaluate((html) => html.clientWidth)).toBe(width);
      const over = await box.evaluate((el) => [...el.querySelectorAll("*")].filter((one) => one.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((one) => `${one.tagName} ${one.textContent}`));
      expect(over, String(width)).toEqual([]);
      expect(await brokenTokens(box), String(width)).toEqual([]);
      await box.getByTestId("steps").evaluate((steps) => steps.scrollIntoView({ block: "center" }));
      await tabFrameElement(page, "alpha").screenshot({ path: `${ARTIFACTS}/runs-panel-steps-${width}.png`, animations: "disabled" });
    }
    backend.close();
  });
});

const TALK = "0c096000-0000-4000-8000-0000000000f1";
const LEAD = "0c096000-0000-4000-8000-0000000000f2";
const THEN = "2026-11-12T10:00:00.000Z";
const SAID = "Every question of the quiz should be read aloud before the answers show, because Nora learns by ear and not by eye.";

test.describe("over the built backend", () => {
  test.use({
    seed: {
      async into(sandbox) {
        const cwd = projectFolder(sandbox, "alpha");
        await claudeSession(sandbox, TALK, prompt(SAID, THEN, cwd) + answer({ model: "claude-opus-5-6", input: 10, at: THEN, cwd, text: "The app reads each question aloud now." }));
        await mkdir(join(sandbox.workspace, "Knowledge"), { recursive: true });
        await useClaudeInShell(sandbox);
      },
    },
  });

  test("a session goes from Done over Run now to its result, and a document into its folder", async ({ page, openShell, pomade, sandbox, manifest, backend }) => {
    test.setTimeout(60_000);
    const as = async <T,>(args: readonly string[], stdin?: string): Promise<T> => {
      const run = await runCommand(BUILT_COMMAND, ["analysis", ...args], { ...shimEnv(sandbox, manifest.id, await shimHome(sandbox), null), CLAUDE_CODE_SESSION_ID: LEAD }, stdin);
      expect(run, args.join(" ")).toMatchObject({ code: 0, stderr: "" });
      return JSON.parse(run.stdout) as T;
    };
    await apiServed(pomade, backend.output);
    await expect.poll(() => pomade.fake.callApi(SESSIONS_GET_METHOD, { id: TALK }).then((found) => (found as { session: Session }).session.record?.status, () => null), { message: backend.output() }).toBe("finished");
    const { tabFrame } = await openShell(page);
    pomade.fake.openAppTab({ projectId: "alpha", route: "analysis/runs" });
    const tab = tabFrame("alpha");
    await expect(tab.getByTestId("last-run")).toHaveText("No run yet");
    await expect(tab.getByTestId("run-now")).toBeDisabled();
    await pomade.fake.callApi(SESSIONS_SET_STATUS_METHOD, { ids: [TALK], status: "done" });
    const talk = row(tab, TALK);
    await expect(talk, backend.output()).toHaveAttribute("data-state", "waiting", { timeout: 15_000 });
    await expect(talk.getByTestId("run-say")).toHaveText(/^Done today, \d\d:\d\d$/);

    await tab.getByTestId("run-now").click();
    await expect(toastText(tab)).toContainText("An agent works on what waits.");
    expect(pomade.fake.openedAgentTabs).toEqual([]);
    await expect(tab.getByTestId("last-run")).toContainText("An agent starts · Open");
    await tab.getByTestId("stop-run").click();
    await expect(toastText(tab)).toContainText("The run is stopped.");
    await expect(tab.getByTestId("last-run")).toHaveText("No run yet");

    const { run } = await as<RunStarted>(["start", "--stream", "knowledge"]);
    const results: Record<string, unknown> = {
      extract: { finds: [{ id: "s1", type: "preference", text: "The questions are read aloud.", confidence: "high", about: ["quizlab"], quote: "Every question of the quiz should be read aloud" }], entities: [{ id: "quizlab", name: "QuizLab", type: "app" }] },
      review: { decisions: [{ find: "s1", decision: "keep" }] },
      merge: { verdicts: [] },
    };
    for (const [name, result] of Object.entries(results)) {
      const { work, step } = firstIn(await as<NextPrinted>(["next", "--run", String(run)]));
      expect(step).toBe(name);
      await expect(talk).toHaveAttribute("data-state", "running");
      await expect(talk.getByTestId("run-say")).toContainText({ extract: "Knowledge", review: "Review", merge: "Merge" }[name] ?? "");
      await as(["hand-in", "--work", work, "--skill", "1.0"], JSON.stringify(result));
    }
    await as(["end", "--run", String(run)]);
    await expect(tab.getByTestId("last-run")).toHaveText(/^Last run today, \d\d:\d\d: 1 session/);
    await talk.getByTestId("run-details").click();
    await expect(talk.getByTestId("step").filter({ hasText: "Merge" })).toContainText("1 new");
    expect(await readFile(join(sandbox.workspace, DEFAULT_GRAPH_FOLDER, "nodes.jsonl"), "utf8")).toContain("The questions are read aloud.");

    const file = join(sandbox.root, "Offer.md");
    await writeFile(file, "Dear guests, we want welcome you to our small concert in the garden, with tea and with cakes for everybody who comes.");
    await tab.getByTestId("drop-input").setInputFiles(file);
    await tab.getByTestId("doc-for").fill("The neighbors");
    await tab.getByTestId("doc-add").click();
    await expect(row(tab, "Offer.md"), backend.output()).toHaveAttribute("data-state", "waiting");
    await tab.getByTestId("drop-input").setInputFiles(file);
    await tab.getByTestId("doc-add").click();
    await expect(toastText(tab)).toHaveText("These words are there already, as “Offer.md”.");
  });
});
