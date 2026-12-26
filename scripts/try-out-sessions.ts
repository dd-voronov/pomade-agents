// The made-up workspace of `npm run try:pomade`: three projects and sessions that show every status, every kind, every
// form of a name, and what the archive takes and leaves. Written into the sandbox before Pomade starts; what needs a
// running Pomade — live states, a crash, a session read from its copy — `try-pomade.ts` brings about.

import { mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { SessionStatus } from "pomade-kit/protocol";
import { stringify } from "yaml";

import { SEEDED_TRANSCRIPTS, type Sandbox } from "../harness/sandbox.ts";
import type { SessionKind } from "../src/shared/session-kinds.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export const PROJECTS = [
  { id: "quiz-lab", name: "Quiz Lab", root: "Projects/quiz-lab" },
  { id: "garden", name: "Garden", root: "Projects/garden" },
  { id: "cook-book", name: "Cook Book", root: "Projects/cook-book" },
];
type ProjectId = "quiz-lab" | "garden" | "cook-book";

const sessionId = (n: number): string => `7a7a7a7a-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const WAITING = sessionId(1);
export const NEEDS_YOU = sessionId(2);
export const CRASHED = sessionId(3);
export const WORKING = sessionId(4);
/** Made Done once Pomade runs, so that the app copies it; its original is then deleted. */
export const FROM_COPY = sessionId(5);
const FORKED = sessionId(6);

interface Made {
  id: string;
  project: ProjectId;
  /** The user's messages; the first names it while it has no name. */
  messages: string[];
  name?: string;
  status: SessionStatus;
  /** How long ago it was last active, in days. */
  days: number;
  agent?: "claude" | "claude-libra";
  /** The kind set by hand. */
  kind?: SessionKind;
  /** The Runner job that ran it. */
  job?: string;
  /** Started by a script. */
  script?: true;
  forkedFrom?: string;
  note?: string;
  tokens?: number;
}

const LONG_NAME = "Compare the three ways to score a quiz with partly right answers, and write down which one is fair to people who skip a question";

const SESSIONS: readonly Made[] = [
  { id: WAITING, project: "garden", messages: ["Plan the spring beds"], name: "Spring beds", status: "active", days: 0.05 },
  { id: NEEDS_YOU, project: "quiz-lab", messages: ["Sort the questions by season"], name: "Questions by season", status: "active", days: 0.06 },
  { id: CRASHED, project: "quiz-lab", messages: ["Add a timer to the exam mode"], name: "Timer for exam mode", status: "active", days: 0.07 },
  { id: WORKING, project: "quiz-lab", messages: ["Write the cards for chapter 3", "Add two harder ones"], name: "Cards for chapter 3", status: "active", days: 0.08, agent: "claude-libra", tokens: 320_000 },
  { id: FROM_COPY, project: "quiz-lab", messages: ["Swap the last two answers of question 12"], name: "Swap two answers", status: "finished", days: 2 },
  { id: FORKED, project: "quiz-lab", messages: ["Import questions from a file"], name: "Import from a file", status: "done-skip", days: 1.2, note: "Went on in the fork" },
  { id: sessionId(7), project: "quiz-lab", messages: ["Import questions from a table"], name: "Import from a table", status: "finished", days: 1, forkedFrom: FORKED },
  { id: sessionId(8), project: "quiz-lab", messages: ["why does the score jump from 9 to 11 when I answer two in a row?"], status: "finished", days: 0.4 },
  { id: sessionId(9), project: "quiz-lab", messages: ["Compare the ways to score a quiz"], name: LONG_NAME, status: "on-hold", days: 0.8, note: "Waits for the answers of the test group", tokens: 640_000 },
  { id: sessionId(10), project: "quiz-lab", messages: ["Swipe to the next card"], name: "Swipe to the next card", status: "finished", days: 0.5, kind: "crew", agent: "claude-libra" },
  { id: sessionId(11), project: "quiz-lab", messages: ["Try the import on two files"], name: "Try the import", status: "done", days: 0.6, kind: "test" },
  { id: sessionId(12), project: "quiz-lab", messages: ["Check every link in the help"], name: "Weekly link check", status: "done", days: 1.5, job: "Weekly link check" },
  { id: sessionId(13), project: "quiz-lab", messages: ["Read the new reports and sum them up"], name: "Nightly reports", status: "done", days: 5, job: "Nightly reports", tokens: 410_000 },
  { id: sessionId(14), project: "quiz-lab", messages: ["Write a caption for each picture"], name: "Picture captions", status: "done", days: 6, script: true, tokens: 280_000 },
  { id: sessionId(15), project: "quiz-lab", messages: ["Explain the scoring rules"], name: "The scoring rules", status: "done", days: 5 },
  { id: sessionId(16), project: "garden", messages: ["Which herbs grow well in the shade?"], name: "Herbs for the shade", status: "done", days: 9 },
  { id: sessionId(17), project: "garden", messages: ["Draw the watering plan"], status: "on-hold", days: 3, agent: "claude-libra" },
  { id: sessionId(18), project: "cook-book", messages: ["Turn the soup recipes into cards"], name: "Soup cards", status: "finished", days: 2.5 },
];

const line = (value: Record<string, unknown>): string => `${JSON.stringify(value)}\n`;

function transcript(made: Pick<Made, "id" | "messages" | "script" | "tokens">, cwd: string, endedAt: number): string {
  const { id, messages, script, tokens = 60_000 } = made;
  const start = endedAt - messages.length * 120_000;
  return messages
    .map((text, i) => {
      const at = (ms: number): string => new Date(start + i * 120_000 + ms).toISOString();
      const common = { sessionId: id, cwd, entrypoint: script ? "sdk-cli" : "cli", isSidechain: false };
      return (
        line({ ...common, type: "user", ...(script ? {} : { origin: { kind: "human" }, promptSource: "typed" }), timestamp: at(0), message: { role: "user", content: text } }) +
        line({
          ...common, type: "assistant", effort: "high", timestamp: at(90_000),
          message: { id: `msg_${id}_${i}`, type: "message", model: "claude-opus-5-5", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Done. This answer is made up." }], usage: { input_tokens: 10, cache_read_input_tokens: tokens, cache_creation_input_tokens: 0, output_tokens: 1500 } },
        })
      );
    })
    .join("");
}

async function put(path: string, content: string, at: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  await utimes(path, new Date(at), new Date(at));
}

const dashed = (folder: string): string => folder.replace(/[^a-zA-Z0-9]/g, "-");

export const storeOf = (sandbox: Sandbox, agent: string): string => (agent === "claude" ? join(sandbox.home, ".claude") : join(sandbox.workspace, "Agents", agent));

function transcriptPath(sandbox: Sandbox, { id, project, agent = "claude" }: Made): string {
  return join(storeOf(sandbox, agent), "projects", dashed(join(sandbox.workspaceReal, "Projects", project)), `${id}.jsonl`);
}

export function transcriptOf(sandbox: Sandbox, id: string): string {
  const made = SESSIONS.find((s) => s.id === id);
  if (made === undefined) throw new Error(`no made-up session ${id}`);
  return transcriptPath(sandbox, made);
}

/** The folder of old transcripts to add in Settings: outside the workspace and every agent's own folder. */
export const oldTranscripts = (sandbox: Sandbox): string => join(sandbox.home, "old-mac", "projects");

export async function writeTryOut(sandbox: Sandbox): Promise<void> {
  for (const path of Object.keys(SEEDED_TRANSCRIPTS)) await rm(join(sandbox.root, path));
  await rm(join(sandbox.workspace, "Projects"), { recursive: true });
  for (const { name, root } of PROJECTS) await put(join(sandbox.workspace, root, "README.md"), `# ${name}\n\nA made-up project to try the Agents app on.\n`, Date.now());

  for (const made of SESSIONS) {
    const { id, project, name, status, days, agent = "claude", kind, job, forkedFrom, note } = made;
    const at = Date.now() - days * DAY;
    const cwd = join(sandbox.workspaceReal, "Projects", project);
    await put(transcriptPath(sandbox, made), transcript(made, cwd, at), at);
    const record = {
      id, provider: "claude-code", agent, ...(name === undefined ? {} : { name }), status, moved: { to: status, at: new Date(at).toISOString() }, ...(note === undefined ? {} : { note }), ...(kind === undefined ? {} : { kind }),
      project, projectRoot: `Projects/${project}`, launchedFrom: project, ...(forkedFrom === undefined ? {} : { forkedFrom }), ...(job === undefined ? {} : { startedByRunner: { job } }),
    };
    await put(join(sandbox.workspace, "Apps", "pomade-agents", "sessions", `${id}.yaml`), stringify(record), at);
  }
  const before = new Date(Date.now() - 90 * DAY).toISOString();
  await put(join(sandbox.workspace, "Apps", "pomade-agents", "settings.yaml"), stringify({ adoptedAt: before, finishedSince: before }), Date.now() - 90 * DAY);

  for (const [n, text] of ["Pack list for the move", "Name the photo folders", "Translate the menu"].entries()) {
    const at = Date.now() - (200 + n) * DAY;
    const id = sessionId(90 + n);
    await put(join(oldTranscripts(sandbox), "-Users-me-notes", `${id}.jsonl`), transcript({ id, messages: [text] }, "/Users/me/notes", at), at);
  }
}
