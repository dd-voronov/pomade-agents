// What the sub-commands share: how the command exits, what it is given, and its calls to the app's backend through Pomade's broker.

import type { JsonValue } from "pomade-kit/protocol";

export const COMMAND = "pomade-agents";

/** Where the session records are, under the workspace (ARCHITECTURE §4). */
export const RECORDS_FOLDER = "Apps/pomade-agents/sessions";

/** Exit statuses, one per way the command can fail; scripts branch on them. */
export const EXIT = {
  ok: 0,
  /** Anything else: Pomade refused the command, the command was not started by Pomade's shim, an
   *  answer that makes no sense. */
  failed: 1,
  usage: 2,
  pomadeClosed: 3,
  backendDown: 4,
  /** No `--session`, and not in a Pomade terminal (no `POMADE_TAB_ID`). */
  noTab: 5,
  /** The tab runs no agent session: a plain terminal, or an agent not prompted yet. */
  noSessionInTab: 6,
  unknownSession: 7,
  /** What an agent handed in is not right: every problem is told, and nothing was kept. */
  refused: 8,
  /** The work was given to another agent meanwhile. */
  gone: 9,
} as const;

/** How long the backend has to answer one call. */
const CALL_TIMEOUT_MS = 5000;
/** And one that reads a whole session, the longest the broker waits. */
export const ANALYSIS_TIMEOUT_MS = 60_000;

/** A call to the app's API failed: the broker's or the backend's error code and its words. */
export interface CallFailure {
  code: string;
  message: string;
}

/** The connection to Pomade, or why there is none. */
export type Link =
  | {
      status: "connected";
      /** Calls a method of the app's own API through the broker; rejects with a `CallFailure`. */
      call(method: string, params: JsonValue, timeoutMs: number): Promise<unknown>;
      /** Project id → name, as Pomade names them now; empty when Pomade does not say. */
      projectNames(): Promise<ReadonlyMap<string, string>>;
      close(): void;
    }
  | { status: "not-running" }
  /** Pomade refused the hello: the key, or a version mismatch. */
  | { status: "refused"; reason: string }
  /** The command has no app identity to connect with: it was not started through Pomade's shim. */
  | { status: "no-identity"; reason: string };

export interface CommandDeps {
  out(text: string): void;
  err(text: string): void;
  /** The tab the command runs in (`POMADE_TAB_ID`); `null` outside Pomade's terminals. */
  tabId: string | null;
  /** The agent session the command runs in, as the agent's own environment names it; `null`: none does. */
  sessionId: string | null;
  /** The workspace root, with Pomade open or closed; `null` when none is recorded. */
  workspace(): string | null;
  connect(): Promise<Link>;
  /** A text file, or what the command is given on its standard input (`null`); `null`: nothing is given there. */
  read(path: string | null): Promise<string | null>;
  /** Write files into a folder, made when it is not there, for this user alone. */
  write(folder: string, files: Readonly<Record<string, string>>): Promise<void>;
}

export class Failure extends Error {
  readonly exit: number;

  constructor(exit: number, message: string) {
    super(message);
    this.exit = exit;
  }
}

export const usageFailure = (problem: string, help: string): Failure => new Failure(EXIT.usage, `${problem}. Run "${COMMAND} ${help}--help" for usage.`);

export type Connected = Extract<Link, { status: "connected" }>;

export async function connected(deps: CommandDeps): Promise<Connected> {
  const link = await deps.connect();
  switch (link.status) {
    case "connected":
      return link;
    case "not-running": {
      const workspace = deps.workspace();
      const folder = workspace === null ? `<workspace>/${RECORDS_FOLDER}/` : `${workspace}/${RECORDS_FOLDER}/`;
      throw new Failure(EXIT.pomadeClosed, `Pomade is not running — open Pomade and run it again. The session records are files in ${folder} (the pomade-agents-sessions skill describes them).`);
    }
    case "refused":
      throw new Failure(EXIT.failed, `Pomade refused the command (${link.reason}) — install the Agents app again, or update Pomade.`);
    case "no-identity":
      throw new Failure(EXIT.failed, `not started through Pomade's command folder (${link.reason}) — run it in a Pomade terminal, or with Pomade's commands on PATH.`);
  }
}

const isCallFailure = (err: unknown): err is CallFailure =>
  typeof err === "object" && err !== null && typeof (err as CallFailure).code === "string" && typeof (err as CallFailure).message === "string";

/** A call's failure as the command says it: the broker's two "no backend" codes, else the backend's own words. */
function callFailure(err: unknown): Failure {
  if (!isCallFailure(err)) return new Failure(EXIT.failed, `the call failed: ${err instanceof Error ? err.message : String(err)}`);
  if (err.code === "app-absent" || err.code === "app-not-responding") {
    return new Failure(EXIT.backendDown, `the Agents app's background part is not answering (${err.code}: ${err.message}) — it runs while Pomade runs; Pomade restarts it, so try again in a moment.`);
  }
  return new Failure(EXIT.failed, `the Agents app refused the call (${err.code}: ${err.message}).`);
}

/** Calls the app's API; a failure becomes the command's — `notFound` words a `not-found` refusal. */
export async function call(link: Connected, method: string, params: JsonValue, notFound?: () => Failure, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
  try {
    return await link.call(method, params, timeoutMs);
  } catch (err) {
    if (notFound !== undefined && isCallFailure(err) && err.code === "not-found") throw notFound();
    throw callFailure(err);
  }
}

export const unexpected = (method: string): Failure => new Failure(EXIT.failed, `the Agents app answered ${method} with something this command does not read — the app and the command are out of step; install the app again.`);

export const unknownSession = (id: string): Failure => new Failure(EXIT.unknownSession, `no session ${JSON.stringify(id)} — the app knows no transcript with this id.`);
