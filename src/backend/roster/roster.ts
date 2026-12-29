// The roster (ARCHITECTURE §3.1, §3.2): every agent and its profile, kept current as agent folders,
// profiles, Pomade's overrides and the providers' configs change.
//
// - **Agents** are the built-ins `claude` and `codex` and the folder agents (`folderAgentNames`),
//   plus every profile in `agents/` — an agent whose folder is gone keeps its profile.
// - **First sight** writes an agent's `agent.yaml` from its first-sight values (`first-sight.ts`)
//   when it has no file, and never over one: a file that is there, usable or not, is left as it is.
//   A folder some profile already names as its `configDir` is that profile's agent, not a new one.
// - **Orphans**: a folder agent's profile whose `configDir` is gone. A built-in is never an orphan.
//   An orphan is re-linked to an unclaimed agent folder — one no profile has made its own: none
//   names it but the first-sight profile written when the folder appeared, still as written (a
//   folder renamed outside the app gets that profile within a tick) — or its profile is removed.
// - **A provider's folder** (`claims.ts`) is no agent: its folder is not scanned as one, the first-sight profile
//   it may have got before the claim goes, and its sessions are the provider's agent's. A folder some
//   profile has made its own stays that agent's, claimed or not.
// - **What answers**: an agent's profile when it is usable; else, for an agent the scan finds
//   (or with no workspace open, so no profiles), its first-sight values.
// - **Changes**: a profile changed on disk is seen at once (the record store's watch); folders,
//   `.pomade/agents.json` and the providers' configs every `TICK_MS`. Every change of the answer
//   is a new revision and a `roster.changed` notice.

import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute, join, resolve as resolvePath } from "node:path";

import { providerModes, type RosterAgent } from "pomade-kit/protocol";
import { HostError } from "pomade-kit/sdk";

import {
  MODE_IDS,
  type AgentMemory,
  type AgentModelConfig,
  type AgentPermissions,
  type AgentProfile,
  type ModeId,
  type RosterAgentsAnswer,
  type RosterChanged,
  type RelinkUndo,
  type RosterEntry,
  type UnclaimedFolder,
} from "../../shared/roster.ts";
import { RecordError, type FileSet } from "../records/record-store.ts";
import { isRecordId } from "../sessions/rules.ts";
import { AGENTS_FOLDER, folderAgentNames, isSkippedAgentFolder, storeAgent, type StoreRoot } from "../stores/roots.ts";
import { readMemory, readPermissions } from "./agent-files.ts";
import { NO_CLAIMS, type FolderClaims } from "./claims.ts";
import { editedProfile, type ProfileEdit } from "./profile-edit.ts";
import { BUILTIN_IDS, NO_OVERRIDES, agentName, builtinProfile, folderProfile, readPomadeOverrides, type PomadeOverrides } from "./first-sight.ts";
import { ModelWriteError, modelDefaults, readModelConfig, writeModelConfig, type ModelChange } from "./model-config.ts";

/** How often folders, overrides and provider configs are read again. */
export const TICK_MS = 2000;
/** How long profile changes gather before the roster is read again. */
const SETTLE_MS = 40;

export interface RosterOptions {
  /** The home folder (`~`); `null` when unknown. */
  home: string | null;
  /** The open workspace; `null` when none is open. */
  workspace: string | null;
  /** The profiles on disk; `null` when none are kept (no workspace, or the data folder cannot be read). */
  profiles: FileSet<AgentProfile> | null;
  /** Why no profiles are kept, when `profiles` is `null`. */
  noProfiles: string;
  /** The agent folders that belong to agent providers; none by default. */
  claims?: FolderClaims;
  /** Whether the user's shell knows `command`: an agent whose command it knows can be started. Rejects when
   *  the shell does not say. */
  startable?: (command: string) => Promise<boolean>;
  log: (line: string) => void;
  tickMs?: number;
}

/** An agent as launches and connections see it: the profile that answers for it, and whether it is an orphan. */
export interface RosterAgentFacts {
  profile: AgentProfile;
  orphan: boolean;
}

export interface Roster {
  /** Every agent, hidden ones and orphans included (`roster.agents`). */
  answer(): RosterAgentsAnswer;
  /** The agents Pomade's "+" menu offers (`roster.list`): neither hidden nor orphans. */
  list(): RosterAgent[];
  /** The agent `id`, when the roster has an answering profile for it. */
  agent(id: string): RosterAgentFacts | undefined;
  /** The agent a session store's sessions belong to (`storeAgent`): the agent whose answering profile
   *  names the store's config folder, else the agent the folder itself names; a provider's folder: its agent. */
  storeAgent(store: Pick<StoreRoot, "configDir" | "folderAgent">): string;
  /** The agent folders that are providers' now, by name. */
  claimedFolders(): string[];
  /** Why no provider can have the folder `folder` (its name under `Agents/`) for its own, or `null` when one
   *  can: it is, or can become, no agent the user set up. Rejects with `HostError` (`not-ready`) when that cannot be told. */
  claimProblem(folder: string): Promise<string | null>;
  /** Apply `edit` to the agent's `agent.yaml` (only the keys it names change) and answer the profile as written.
   *  Rejects with `HostError`: `not-ready` (no profiles are kept), `not-found` (no such agent, or an orphan),
   *  `io-error` (the file cannot be used or written). */
  updateProfile(id: string, edit: ProfileEdit): Promise<AgentProfile>;
  /** The agent's permissions, MCP servers and plugins as its provider config says; `not-found` for an unknown agent or an orphan. */
  permissions(id: string): Promise<AgentPermissions>;
  /** The project memory the agent keeps; `not-found` as `permissions`. */
  memory(id: string): Promise<AgentMemory>;
  /** The agent's default model and effort as its provider config holds them; `not-found` as `permissions`. */
  modelConfig(id: string): Promise<AgentModelConfig>;
  /** Write the agent's default model and effort (Claude Code's `settings.json`, only those keys) and answer the config as written;
   *  the roster is read again before it resolves. Rejects with `HostError`: `not-ready` (no profiles are kept), `not-found` as
   *  `permissions`, `invalid-params` (a Codex
   *  agent), `io-error` (the file cannot be used or written). */
  setModel(id: string, change: ModelChange): Promise<AgentModelConfig>;
  /** The agent folders an orphan can be re-linked to, by name; none when no profiles are kept. */
  unclaimedFolders(): Promise<UnclaimedFolder[]>;
  /** Point the orphan `id`'s profile at the unclaimed agent folder `folder` (its name under `Agents/`) and remove
   *  that folder's first-sight profile; answers the profile as written and what takes it back, the roster read again. Rejects with
   *  `HostError`: `not-ready` (no profiles are kept), `not-found` (no such agent), `invalid-params` (not an orphan,
   *  or the folder is not unclaimed), `io-error` (a file cannot be written or removed). */
  relink(id: string, folder: string): Promise<{ profile: AgentProfile; undo: RelinkUndo }>;
  /** Take a re-link back: the agent's profile, then the folder's removed one, written back as their files held them;
   *  the roster read again, as before the re-link. Rejects with `HostError`: `not-ready`, `not-found` (no
   *  such agent), `invalid-params` (the agent no longer names the folder, or the text is not the folder's profile),
   *  `io-error`. */
  undoRelink(undo: RelinkUndo): Promise<AgentProfile>;
  /** Remove the orphan `id`'s profile (its `agent.yaml`, and its folder when nothing else is in it) — never an
   *  agent folder; the roster read again. Answers the profile it had. Rejects with `HostError`: `not-ready`, `not-found`, `invalid-params`
   *  (not an orphan), `io-error`. */
  removeOrphan(id: string): Promise<AgentProfile>;
  /** Read everything again now; resolves when the answer is current. */
  refresh(): Promise<void>;
  onChange(listener: (changed: RosterChanged) => void): () => void;
  stop(): void;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** A profile's `configDir`, absolute and normalized (no `.` or `..`, no trailing separator): `~/…`
 *  under the home folder, a relative one under the workspace. */
export function resolveConfigDir(configDir: string, home: string | null, workspace: string | null): string | null {
  const base = configDir === "~" || configDir.startsWith("~/") ? home : isAbsolute(configDir) ? "/" : workspace;
  if (base === null) return null;
  return resolvePath(base, configDir === "~" ? "." : configDir.startsWith("~/") ? configDir.slice(2) : configDir);
}

/** A profile as first sight would write it again: the keys that tell an untouched profile from an edited one. */
const sightKey = (p: AgentProfile): string =>
  JSON.stringify([p.id, p.provider, p.kind, p.configDir, p.command, p.role ?? null, p.tags, p.hidden, MODE_IDS.map((id) => p.modes[id]?.enabled === true)]);

/** The modes a profile enables, in the roster's order. */
export const enabledModes = (profile: AgentProfile): ModeId[] => MODE_IDS.filter((id) => profile.modes[id]?.enabled === true);

const order = (a: string, b: string): number => {
  const builtin = (id: string): number => (BUILTIN_IDS.includes(id) ? BUILTIN_IDS.indexOf(id) : BUILTIN_IDS.length);
  return builtin(a) - builtin(b) || a.localeCompare(b);
};

interface Built {
  entries: RosterEntry[];
  /** The profile answering for each agent that has one, and whether it is an orphan. */
  facts: Map<string, RosterAgentFacts>;
  /** The agents whose answering profile names each config folder (absolute, normalized), in roster order. */
  namers: Map<string, string[]>;
  /** The folders that are providers' and no agent of the roster: name → the provider's agent. */
  claims: Map<string, string>;
}

export function startRoster(options: RosterOptions): Roster {
  const { home, workspace, profiles, noProfiles, log } = options;
  const claimed = options.claims ?? NO_CLAIMS;
  const epoch = randomUUID();
  let revision = 0;
  let built: Built = { entries: [], facts: new Map(), namers: new Map(), claims: new Map() };
  let last = "";
  const listeners = new Set<(changed: RosterChanged) => void>();
  /** First-sight profiles being written or removed, by agent id. */
  const creating = new Set<string>();
  /** Claimed folders that are the user's agents, logged once. */
  const contested = new Set<string>();
  /** Agent folders whose names cannot name a profile, logged once. */
  const unnamable = new Set<string>();

  const resolve = (configDir: string): string | null => resolveConfigDir(configDir, home, workspace);

  /** The agent whose profile has made the agent folder `name` its own: another agent's that names it, or its
   *  own when that is unusable or no longer the one first sight writes. `null`: none has. */
  const holderOf = async (name: string, overrides: PomadeOverrides): Promise<string | null> => {
    if (profiles === null || workspace === null) return null;
    const folder = join(workspace, AGENTS_FOLDER, name);
    for (const id of profiles.ids()) {
      const profile = id === name ? null : (profiles.get(id)?.value ?? null);
      if (profile !== null && resolve(profile.configDir) === folder) return id;
    }
    const own = profiles.get(name);
    if (own === undefined) return null;
    return own.value === null || sightKey(own.value) !== sightKey(await folderProfile(workspace, name, overrides)) ? name : null;
  };

  /** The claims in force: of the folders no profile has made its own. */
  const claimsInForce = async (overrides: PomadeOverrides): Promise<Map<string, string>> => {
    const claims = new Map<string, string>();
    for (const [folder, agent] of claimed.read()) {
      const holder = BUILTIN_IDS.includes(folder) ? folder : await holderOf(folder, overrides);
      if (holder === null) claims.set(folder, agent);
      else if (!contested.has(folder)) {
        contested.add(folder);
        log(`roster: ${AGENTS_FOLDER}/${folder}, claimed for ${agent}, stays the agent ${JSON.stringify(holder)}'s`);
      }
    }
    return claims;
  };

  const build = async (): Promise<Built> => {
    const overrides = workspace === null ? NO_OVERRIDES : await readPomadeOverrides(workspace, log);
    const claims = await claimsInForce(overrides);
    const folders = workspace === null ? [] : (await folderAgentNames(workspace)).filter((name) => !BUILTIN_IDS.includes(name) && !claims.has(name));
    for (const name of folders) {
      if (isRecordId(name) || unnamable.has(name)) continue;
      unnamable.add(name);
      log(`roster: the agent folder ${JSON.stringify(name)} cannot name a profile; it is left out`);
    }
    const seen = new Map<string, AgentProfile>();
    for (const id of BUILTIN_IDS) seen.set(id, builtinProfile(id, overrides));
    const usable = (id: string): AgentProfile | null => profiles?.get(id)?.value ?? null;
    /** The folders the profiles name, absolute: a folder named by a profile of another id is that agent's. */
    const named = new Map<string, string>();
    for (const id of profiles?.ids() ?? []) {
      const profile = usable(id);
      const dir = profile === null ? null : resolve(profile.configDir);
      if (dir !== null) named.set(dir, id);
    }
    for (const name of folders.filter(isRecordId)) {
      const owner = workspace === null ? undefined : named.get(join(workspace, AGENTS_FOLDER, name));
      if (owner !== undefined && owner !== name) continue;
      // First-sight values are needed only where no usable profile answers (its CLAUDE.md is read then).
      seen.set(name, usable(name) ?? (await folderProfile(workspace ?? "", name, overrides)));
    }

    if (profiles !== null) {
      for (const [id, profile] of seen) {
        if (profiles.get(id) !== undefined || creating.has(id)) continue;
        creating.add(id);
        profiles
          .create(profile)
          .catch((err: unknown) => log(`roster: could not write the profile of ${id}: ${message(err)}`))
          .finally(() => creating.delete(id));
      }
      // What first sight wrote for a folder before it was claimed.
      for (const id of claims.keys()) {
        if (profiles.get(id) === undefined || creating.has(id)) continue;
        creating.add(id);
        profiles
          .remove(id)
          .catch((err: unknown) => log(`roster: could not remove the profile of ${id}: ${message(err)}`))
          .finally(() => creating.delete(id));
      }
    }

    const ids = [...new Set([...seen.keys(), ...(profiles?.ids() ?? []).filter((id) => !claims.has(id))])].sort(order);
    const entries: RosterEntry[] = [];
    const facts = new Map<string, RosterAgentFacts>();
    const namers = new Map<string, string[]>();
    for (const id of ids) {
      const held = profiles?.get(id);
      const profile = held?.value ?? null;
      const answering = profile ?? seen.get(id) ?? null;
      const configDir = answering === null ? null : resolve(answering.configDir);
      const orphan = answering !== null && answering.kind === "folder" && (configDir === null || !(await isFolder(configDir)));
      const defaults = answering === null || orphan ? { model: null, effort: null } : await modelDefaults(answering.provider, configDir);
      entries.push({
        id,
        name: agentName(id),
        profile,
        problem: held?.problem ?? null,
        orphan,
        configDir: profile === null ? null : configDir,
        ...defaults,
        provider: answering?.provider ?? "claude",
        kind: answering?.kind ?? "folder",
        hidden: answering?.hidden ?? false,
      });
      if (answering !== null) facts.set(id, { profile: answering, orphan });
      if (configDir !== null) namers.set(configDir, [...(namers.get(configDir) ?? []), id]);
    }
    return { entries, facts, namers, claims };
  };

  /** The agent `id`'s facts as the roster reads them now, when it is an orphan whose profile can be written. */
  const orphanAgent = async (id: string): Promise<RosterAgentFacts> => {
    if (profiles === null) throw new HostError("not-ready", noProfiles);
    await refresh();
    const facts = built.facts.get(id);
    if (facts === undefined) throw new HostError("not-found", `No agent ${JSON.stringify(id)} in the roster`);
    if (!facts.orphan) throw new HostError("invalid-params", `${id} is not an orphan: its config folder is there`);
    return facts;
  };

  const writeFailed = (err: unknown): HostError =>
    err instanceof RecordError ? new HostError(err.kind === "missing" ? "not-found" : "io-error", err.message) : new HostError("io-error", message(err));

  const unclaimedFolders = async (): Promise<UnclaimedFolder[]> => {
    if (profiles === null || workspace === null) return [];
    const overrides = await readPomadeOverrides(workspace, log);
    const claims = await claimsInForce(overrides);
    const folders = (await folderAgentNames(workspace)).filter((name) => !BUILTIN_IDS.includes(name) && isRecordId(name) && !claims.has(name));
    const unclaimed: UnclaimedFolder[] = [];
    for (const name of folders) {
      if ((await holderOf(name, overrides)) === null) unclaimed.push({ name, configDir: `${AGENTS_FOLDER}/${name}` });
    }
    return unclaimed;
  };

  const claimProblem = async (folder: string): Promise<string | null> => {
    if (workspace === null) return null;
    const at = `${AGENTS_FOLDER}/${folder}`;
    if (BUILTIN_IDS.includes(folder) || isSkippedAgentFolder(folder)) return `${at} cannot be an app's own folder`;
    const names = await folderAgentNames(workspace);
    const other = names.find((name) => name !== folder && name.toLowerCase() === folder.toLowerCase());
    if (other !== undefined) return `the folder is named ${AGENTS_FOLDER}/${other}`;
    const holder = await holderOf(folder, await readPomadeOverrides(workspace, log));
    if (holder !== null) return `${at} is the agent ${JSON.stringify(holder)}, which the user set up`;
    if (!names.includes(folder) || options.startable === undefined) return null;
    // An agent made by hand has the profile first sight gave it, and a command that starts it.
    const command = profiles?.get(folder)?.value?.command ?? folder;
    let starts: boolean;
    try {
      starts = await options.startable(command);
    } catch (err) {
      throw new HostError("not-ready", `the user's shell did not say whether ${at} is an agent they start: ${message(err)}`);
    }
    return starts ? `${at} is an agent the user set up: ${JSON.stringify(command)} starts it` : null;
  };

  /** The agent `id`'s facts; `not-found` for an agent the roster does not hold and for an orphan. */
  const livingAgent = (id: string): RosterAgentFacts => {
    const facts = built.facts.get(id);
    if (facts === undefined || facts.orphan) throw new HostError("not-found", `No agent ${JSON.stringify(id)} in the roster`);
    return facts;
  };

  // ── Reading again ────────────────────────────────────────────────────────

  let running: Promise<void> | null = null;
  /** Counts the asks: a pass that started before the latest ask runs once more. */
  let asked = 0;
  let stopped = false;

  const pass = async (): Promise<void> => {
    const next = await build();
    built = next;
    // Whose the sessions of a claimed folder are is part of it.
    const text = JSON.stringify([next.entries, [...next.claims]]);
    if (text === last) return;
    last = text;
    revision++;
    const changed = { epoch, revision };
    for (const listener of listeners) listener(changed);
  };

  const refresh = (): Promise<void> => {
    asked++;
    running ??= (async () => {
      for (;;) {
        const seen = asked;
        try {
          await pass();
        } catch (err) {
          log(`roster: could not read the roster: ${message(err)}`);
        }
        if (seen === asked || stopped) break;
      }
      running = null;
    })();
    return running;
  };

  let settleTimer: NodeJS.Timeout | null = null;
  const refreshSoon = (): void => {
    settleTimer ??= setTimeout(() => {
      settleTimer = null;
      void refresh();
    }, SETTLE_MS);
  };
  const unsubscribe = [profiles?.onChange(refreshSoon), claimed.onChange(refreshSoon)];
  const tick = setInterval(() => void refresh(), options.tickMs ?? TICK_MS);
  void refresh();

  return {
    answer: () => ({ epoch, revision, agents: built.entries, profilesOff: profiles === null ? noProfiles : null }),

    list() {
      const agents: RosterAgent[] = [];
      for (const entry of built.entries) {
        const facts = built.facts.get(entry.id);
        if (facts === undefined || facts.orphan || facts.profile.hidden) continue;
        const { profile } = facts;
        const enabled = enabledModes(profile);
        const configDir = resolve(profile.configDir);
        agents.push({
          id: entry.id,
          name: entry.name,
          command: profile.command,
          provider: profile.provider,
          ...(configDir === null ? {} : { configDir }),
          modes: providerModes(profile.provider).filter((mode) => (enabled as string[]).includes(mode.id)),
        });
      }
      return agents;
    },

    agent: (id) => built.facts.get(id),

    storeAgent: ({ configDir, folderAgent }) => built.claims.get(folderAgent) ?? storeAgent(built.namers.get(configDir) ?? [], folderAgent),

    claimedFolders: () => [...built.claims.keys()],

    claimProblem,

    async updateProfile(id, edit) {
      if (profiles === null) throw new HostError("not-ready", noProfiles);
      const { profile } = livingAgent(id);
      try {
        // An agent the scan found whose first-sight write has not landed yet gets its file first.
        if (profiles.get(id) === undefined) await profiles.create(profile);
        const written = await profiles.update(id, (current) => editedProfile(current, edit));
        await refresh();
        return written;
      } catch (err) {
        throw writeFailed(err);
      }
    },

    unclaimedFolders,

    async relink(id, folder) {
      await orphanAgent(id);
      if (!(await unclaimedFolders()).some((f) => f.name === folder)) {
        throw new HostError("invalid-params", `${AGENTS_FOLDER}/${folder} is not an unclaimed agent folder`);
      }
      // `profiles` is kept: `orphanAgent` refused otherwise.
      const kept = profiles as FileSet<AgentProfile>;
      try {
        const agentText = kept.text(id);
        if (agentText === null) throw new HostError("io-error", `The profile of ${id} could not be read`);
        const written = await kept.update(id, (current) => ({ ...current, configDir: `${AGENTS_FOLDER}/${folder}` }));
        // The folder is this agent's now: the profile first sight gave it goes.
        const profileText = kept.get(folder) === undefined ? null : await kept.remove(folder);
        await refresh();
        return { profile: written, undo: { agent: id, agentText, folder, profileText } };
      } catch (err) {
        throw writeFailed(err);
      }
    },

    async undoRelink({ agent, agentText, folder, profileText }) {
      if (profiles === null) throw new HostError("not-ready", noProfiles);
      const linked = `${AGENTS_FOLDER}/${folder}`;
      const before = profiles.text(agent);
      if (profiles.get(agent)?.value?.configDir !== linked || before === null) throw new HostError("invalid-params", `${agent} no longer names ${linked}: nothing to take back`);
      try {
        await profiles.restore(agent, agentText);
      } catch (err) {
        throw err instanceof RecordError && err.kind === "unreadable" ? new HostError("invalid-params", err.message) : writeFailed(err);
      }
      try {
        // The folder is unclaimed again: its own profile comes back as its file held it.
        if (profileText !== null) await profiles.restore(folder, profileText);
      } catch (err) {
        // Nothing half-done: the agent keeps the folder.
        await profiles.restore(agent, before).catch(() => undefined);
        await refresh();
        throw err instanceof RecordError && err.kind === "unreadable" ? new HostError("invalid-params", err.message) : writeFailed(err);
      }
      await refresh();
      const restored = profiles.get(agent)?.value;
      if (restored === undefined || restored === null) throw new HostError("io-error", `The profile of ${agent} could not be read back`);
      return restored;
    },

    async removeOrphan(id) {
      const { profile } = await orphanAgent(id);
      try {
        await (profiles as FileSet<AgentProfile>).remove(id);
      } catch (err) {
        throw writeFailed(err);
      }
      await refresh();
      return profile;
    },

    async permissions(id) {
      const { profile } = livingAgent(id);
      const configDir = resolve(profile.configDir);
      if (configDir === null) throw new HostError("not-found", `The config folder of ${JSON.stringify(id)} cannot be resolved`);
      return readPermissions({ provider: profile.provider, configDir, builtin: profile.kind === "builtin", home });
    },

    async memory(id) {
      const { profile } = livingAgent(id);
      const configDir = resolve(profile.configDir);
      return configDir === null ? { folders: [] } : readMemory(profile.provider, configDir);
    },

    async modelConfig(id) {
      const { profile } = livingAgent(id);
      const configDir = resolve(profile.configDir);
      if (configDir === null) throw new HostError("not-found", `The config folder of ${JSON.stringify(id)} cannot be resolved`);
      return readModelConfig(profile.provider, configDir);
    },

    async setModel(id, change) {
      // Without a workspace the built-ins are shown read-only, their model included (ARCHITECTURE §3.3).
      if (profiles === null) throw new HostError("not-ready", noProfiles);
      const { profile } = livingAgent(id);
      const configDir = resolve(profile.configDir);
      if (configDir === null) throw new HostError("not-found", `The config folder of ${JSON.stringify(id)} cannot be resolved`);
      try {
        const written = await writeModelConfig(profile.provider, configDir, change);
        await refresh();
        return written;
      } catch (err) {
        if (err instanceof ModelWriteError) throw new HostError(err.kind === "read-only" || err.kind === "no-model" ? "invalid-params" : "io-error", err.message);
        throw err;
      }
    },

    refresh,

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    stop() {
      stopped = true;
      clearInterval(tick);
      if (settleTimer) clearTimeout(settleTimer);
      for (const off of unsubscribe) off?.();
    },
  };
}
