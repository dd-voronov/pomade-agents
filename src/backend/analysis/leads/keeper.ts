// The app's keeper as the leads use it: started when the first of them needs it, connected to as its owner, and handed over to this build's
// version when another one runs, which its sessions live through. While it is wanted a lost connection is made again; whoever listens then
// hears of every session the keeper holds, so an end that came meanwhile is not missed.

import { endKeeper, connectKeeper, startKeeper, type KeeperClient } from "pomade-kit/node";
import { checkKeychain } from "pomade-kit/agent-run";
import type { SessionExit, SessionInfo, SpawnSpec, TerminalTheme } from "pomade-kit/protocol";

import { RunError } from "../runs/runs.ts";

/** How long after a hand-over began no keeper is started: the new one takes the socket, and with it the sessions. */
const HANDOVER_MS = 20_000;
/** How long one waits for a connection. */
const CONNECT_MS = 25_000;
const FIRST_RETRY_MS = 100;
const LAST_RETRY_MS = 5_000;

export interface KeeperOptions {
  /** The keeper this build ships. */
  entry: string;
  version: string;
  /** `POMADE_KEEPER_SOCKET`. */
  socketPath: string;
  app: string;
  /** The app's key, by which the keeper takes the caller for its owner. */
  key: string;
  /** What the keeper itself prints. */
  logFile: string;
  /** A stand-in for the check of the macOS keychain (tests). */
  keychainCheck?: string;
  log: (line: string) => void;
}

export interface Keeper {
  /** Start a session, and the keeper when it does not run. Rejects with the reason, for the user. */
  spawn(spec: SpawnSpec & { id: string }): Promise<void>;
  stop(id: string, reason: "stopped" | "stopped-by-you" | "time-limit", graceMs?: number): Promise<void>;
  setStatus(id: string, status: string | null): Promise<void>;
  forget(id: string): Promise<void>;
  /** Pomade's theme, for every session now and later: their terminals answer an agent's question about its colours with it. */
  setTheme(theme: TerminalTheme): void;
  /** Connect, and stay connected while there is something to follow. Resolves at once: `heard` tells the rest. */
  follow(): void;
  /** End the process, once nothing runs in it. */
  end(): Promise<void>;
  close(): void;
}

export interface KeeperListeners {
  /** Every session it holds, at each connection. */
  heard(sessions: readonly SessionInfo[]): void;
  exited(id: string, exit: SessionExit): void;
  /** Whether a lost connection is to be made again. */
  wanted(): boolean;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function openKeeper({ entry, version, socketPath, app, key, logFile, keychainCheck, log }: KeeperOptions, listeners: KeeperListeners): Keeper {
  let client: KeeperClient | null = null;
  let connecting: Promise<KeeperClient> | null = null;
  let theme: TerminalTheme | null = null;
  let handoverUntil = 0;
  let closed = false;
  /** Asked anew after each wait. */
  const isClosed = (): boolean => closed;
  let following = false;
  /** Versions that a hand-over was tried from: once each, or a keeper that refuses would be asked for ever. */
  const tried = new Set<string>();

  const tellTheme = (keeper: KeeperClient): void => {
    if (theme !== null) keeper.setTheme(theme).catch((err: unknown) => log(`keeper: the theme was not told: ${message(err)}`));
  };

  const adopt = async (keeper: KeeperClient): Promise<void> => {
    keeper.onEvent((event) => {
      if (event.type === "keeper-restarting") handoverUntil = Date.now() + HANDOVER_MS;
      if (event.type === "exit") listeners.exited(event.session, event.exit);
    });
    keeper.onClose(() => {
      if (client !== keeper) return;
      client = null;
      if (closed) return;
      log("keeper: the connection ended");
      if (listeners.wanted()) follow();
    });
    const sessions = await keeper.watch();
    client = keeper;
    // Ahead of any session that is started over this connection.
    tellTheme(keeper);
    log(`keeper: connected, version ${keeper.keeper.version}, pid ${keeper.keeper.pid}`);
    listeners.heard(sessions);
  };

  /** One try; a string: why it is to be tried again. */
  const attempt = async (): Promise<KeeperClient | string> => {
    if (Date.now() >= handoverUntil) {
      const started = await startKeeper({ entry, args: [version], socketPath, app, logFile });
      if (started.status === "failed") return started.reason;
      if (started.started) log(`keeper: started, pid ${started.pid}`);
    }
    const result = await connectKeeper({ socketPath, app, role: "owner", key });
    if (result.status === "not-running") return result.reason;
    if (result.status === "rejected") return result.message;
    const { keeper } = result;
    const running = keeper.keeper.version;
    if (running !== version && !tried.has(running)) {
      tried.add(running);
      log(`keeper: version ${running} runs, and this build has ${version}: it hands over`);
      handoverUntil = Date.now() + HANDOVER_MS;
      const gone = new Promise<void>((resolve) => keeper.onClose(resolve));
      try {
        await keeper.upgrade(entry, [version]);
        await gone;
        return "it hands over to a new one";
      } catch (err) {
        handoverUntil = 0;
        log(`keeper: it did not hand over and stays: ${message(err)}`);
      }
    }
    handoverUntil = 0;
    await adopt(keeper);
    return keeper;
  };

  const connect = (): Promise<KeeperClient> => {
    if (closed) return Promise.reject(new Error("the app stops"));
    if (client !== null) return Promise.resolve(client);
    connecting ??= (async () => {
      const until = Date.now() + CONNECT_MS;
      for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LAST_RETRY_MS)) {
        const got = await attempt().catch(message);
        if (typeof got !== "string") {
          if (!isClosed()) return got;
          got.close();
        }
        if (isClosed()) throw new Error("the app stops");
        if (Date.now() + wait > until) throw new Error(String(got));
        await sleep(wait);
      }
    })().finally(() => (connecting = null));
    return connecting;
  };

  const follow = (): void => {
    if (following) return;
    following = true;
    void (async () => {
      while (!closed && listeners.wanted()) {
        try {
          await connect();
          return;
        } catch (err) {
          if (!isClosed()) log(`keeper: not reached, tried again: ${message(err)}`);
        }
      }
    })().finally(() => (following = false));
  };

  /** A keeper that lost the keychain gives an agent no sign-in, and one that is started afresh has it again. */
  const withKeychain = async (): Promise<KeeperClient> => {
    const check = keychainCheck === undefined ? {} : { command: keychainCheck };
    const keeper = await connect();
    const first = await checkKeychain(keeper, check);
    if (first.status !== "unreachable") return keeper;
    log(`keeper: pid ${keeper.keeper.pid} does not reach the keychain: ${first.detail}`);
    const busy = (await keeper.list()).some(({ state }) => state === "running");
    if (!busy) {
      const ended = await endKeeper({ socketPath, app, key });
      if (ended.status === "failed") log(`keeper: it was not ended: ${ended.reason}`);
      client = null;
      const fresh = await connect();
      if ((await checkKeychain(fresh, check)).status !== "unreachable") return fresh;
    }
    throw new RunError("not-now", `An agent would not find its sign-in: macOS does not let the app’s background part reach the keychain. ${busy ? "Try again when the other agent is done" : "Log out of the Mac and in again"}`);
  };

  return {
    async spawn(spec) {
      try {
        const keeper = await withKeychain();
        await keeper.spawn(spec);
      } catch (err) {
        if (err instanceof RunError) throw err;
        log(`keeper: ${spec.id} was not started: ${message(err)}`);
        throw new RunError("not-now", `The agent could not be started: ${message(err)}`);
      }
    },
    async stop(id, reason, graceMs) {
      await (await connect()).stop(id, { reason, ...(graceMs === undefined ? {} : { graceMs }) });
    },
    async setStatus(id, status) {
      await client?.update(id, { status });
    },
    async forget(id) {
      await client?.forget(id);
    },
    setTheme(next) {
      theme = next;
      if (client !== null) tellTheme(client);
    },
    follow,
    async end() {
      // Only one that this backend used: nothing is started or looked for to be ended.
      if (client === null || (await client.list()).some(({ state }) => state === "running")) return;
      closed = true;
      client.close();
      client = null;
      const ended = await endKeeper({ socketPath, app, key });
      if (ended.status === "failed") log(`keeper: it was not ended: ${ended.reason}`);
      else log("keeper: ended");
    },
    close() {
      closed = true;
      client?.close();
      client = null;
    },
  };
}
