// Who started whom: a session and the sub-agents' transcripts whose spending is its own.
//
// - Claude Code: a sub-agent's transcript lies in its session's folder, so its place names the session.
// - Codex: a sub-agent's rollout names the thread that started it, which may be a sub-agent itself;
//   the session is at the top of the chain. A chain that ends at a rollout that is not there, or at
//   a sub-agent that names no parent, belongs to no session.
//
// Transcripts are read in any order and grow at any time, and usage one repeats from another counts
// once: in the session's own transcript before a sub-agent's, in the thread that started a Codex
// sub-agent before the sub-agent's. A read skips what is known to count elsewhere; when a transcript
// turns out later to hold what a sub-agent's has counted, `set` names that one to be read again.
//
// Where a repeat can come from: any transcript of the session for Claude Code, whose message ids are
// unique; only the threads above for Codex, since two sub-agents given the same task may reach the
// same totals.

import { countedKeys, firstKey } from "./counted.ts";
import type { SessionFile } from "./roots.ts";
import type { SessionState } from "./session-state.ts";

export interface Families {
  /** The transcript as it is parsed now. `null`: it counted what another one has counted since the read
   *  began, so nothing changed and it is to be read again from its start; else the sub-agents' transcripts to read again. */
  set(file: SessionFile, state: SessionState): string[] | null;
  /** The transcript as the parse index holds it: its repeats were settled then. */
  restore(file: SessionFile, state: SessionState): void;
  delete(path: string): void;
  /** The transcript of the session `path` counts to: itself for a session's; `null` when there is none. */
  sessionOf(path: string): string | null;
  /** The states of the sub-agents that count to the session whose transcript is `path`. */
  subAgentsOf(path: string): SessionState[];
  /** Their transcripts. */
  subAgentPathsOf(path: string): string[];
  /** The other sessions' transcripts whose sums hang on this one: of the same session id, and for Claude Code
   *  those that start with the same message without saying which one is the other's copy (`copiesOf`). */
  twinsOf(path: string): string[];
  /** Claude Code: the other sessions of the store that start with the same message as this one, where neither
   *  says it is a fork: one is a copy of the other, and no one can tell which. */
  copiesOf(path: string): string[];
  /** True when a usage record (`countedKeys`) of `file` is another transcript's to count. */
  countedElsewhere(file: SessionFile, state: SessionState, key: string): boolean;
  /** Let go of what can be worked out again: the lookups of sessions that no longer change. */
  trim(): void;
}

interface Member {
  file: SessionFile;
  state: SessionState;
}

const codexKey = (file: SessionFile, id: string): string => `${file.root.path}\0${id}`;

/** What names a transcript to the sub-agents it started. */
const ownKey = ({ file, state }: Member): string => {
  if (file.root.provider === "codex") return codexKey(file, state.id ?? file.fileId);
  return file.sessionFolder === null ? file.path.slice(0, -".jsonl".length) : file.path;
};

/** The `ownKey` of the transcript that started this one; `null`: none, or none is named. */
const parentKey = ({ file, state }: Member): string | null =>
  file.root.provider === "codex" ? (state.parent === null ? null : codexKey(file, state.parent)) : file.sessionFolder;

function addTo(map: Map<string, Set<string>>, key: string, path: string): void {
  const paths = map.get(key);
  if (paths === undefined) map.set(key, new Set([path]));
  else paths.add(path);
}

function removeFrom(map: Map<string, Set<string>>, key: string, path: string): void {
  const paths = map.get(key);
  paths?.delete(path);
  if (paths?.size === 0) map.delete(key);
}

export function createFamilies(): Families {
  const members = new Map<string, Member>();
  /** `ownKey` → the transcripts it names: one, or several of one Codex id. */
  const named = new Map<string, Set<string>>();
  /** `parentKey` → the transcripts of the sub-agents it started. */
  const startedBy = new Map<string, Set<string>>();
  /** Store and first message counted → the Claude Code sessions that start with it. */
  const startedWith = new Map<string, Set<string>>();
  /** Who counts what: a Claude session's folder, or one Codex thread → usage record → transcript. Built when
   *  first asked for, and only for families with sub-agents. */
  const counts = new Map<string, Map<string, string>>();

  const membersAt = (paths: Iterable<string> | undefined): Member[] => [...(paths ?? [])].flatMap((path) => members.get(path) ?? []);

  /** The latest transcript `key` names: the one its session shows. */
  const holder = (key: string): Member | null => {
    let latest: Member | null = null;
    const time = ({ state }: Member): number => (state.lastActiveAt === null ? -Infinity : Date.parse(state.lastActiveAt));
    for (const member of membersAt(named.get(key))) {
      if (latest === null || time(member) > time(latest) || (time(member) === time(latest) && member.file.path > latest.file.path)) latest = member;
    }
    return latest;
  };

  /** The keys of the threads above, the nearest first, each once. */
  const above = (member: Member): string[] => {
    const keys: string[] = [];
    const own = ownKey(member);
    for (let key = parentKey(member); key !== null && key !== own && !keys.includes(key); ) {
      keys.push(key);
      const parent = holder(key);
      key = parent === null ? null : parentKey(parent);
    }
    return keys;
  };

  /** Every sub-agent under `key`, at any depth. */
  const below = (key: string): Member[] => {
    const found = new Map<string, Member>();
    const from = [key];
    for (let at = from.pop(); at !== undefined; at = from.pop()) {
      for (const member of membersAt(startedBy.get(at))) {
        if (found.has(member.file.path)) continue;
        found.set(member.file.path, member);
        from.push(ownKey(member));
      }
    }
    return [...found.values()];
  };

  /** The sub-agents that count to the session whose transcript is `path`. */
  const startedIn = (path: string): Member[] => {
    const member = members.get(path);
    if (member === undefined || member.state.excluded) return [];
    const key = ownKey(member);
    return startedBy.has(key) && holder(key)?.file.path === path ? below(key) : [];
  };

  const countsIn = (scope: string): Map<string, string> => {
    let known = counts.get(scope);
    if (known === undefined) {
      known = new Map();
      const own = membersAt(named.get(scope));
      const subAgents = own.some(({ file }) => file.root.provider === "codex") ? [] : membersAt(startedBy.get(scope)).filter(({ file }) => file.sessionFolder !== null);
      for (const { file, state } of [...own, ...subAgents]) for (const key of countedKeys(state.counted)) if (!known.has(key)) known.set(key, file.path);
      counts.set(scope, known);
    }
    return known;
  };

  const countedElsewhere = (member: Member, key: string): boolean => {
    const { file } = member;
    if (file.root.provider === "codex") return above(member).some((thread) => countsIn(thread).has(key));
    if (file.sessionFolder === null) return false;
    const by = countsIn(file.sessionFolder).get(key);
    return by !== undefined && by !== file.path;
  };

  const beginning = ({ file, state }: Member): string | null => {
    if (file.root.provider !== "claude-code" || state.excluded || state.fork) return null;
    const first = firstKey(state.counted);
    return first === null ? null : `${file.root.path}\0${first}`;
  };

  const copiesOf = (path: string): string[] => {
    const member = members.get(path);
    const start = member === undefined ? null : beginning(member);
    if (member === undefined || start === null) return [];
    return membersAt(startedWith.get(start)).flatMap(({ file }) => (file.fileId === member.file.fileId ? [] : [file.path]));
  };

  const unlink = (path: string): void => {
    const member = members.get(path);
    if (member === undefined) return;
    members.delete(path);
    removeFrom(named, ownKey(member), path);
    const parent = parentKey(member);
    if (parent !== null) removeFrom(startedBy, parent, path);
    const start = beginning(member);
    if (start !== null) removeFrom(startedWith, start, path);
  };

  const link = (member: Member): void => {
    const { path } = member.file;
    unlink(path);
    members.set(path, member);
    addTo(named, ownKey(member), path);
    const parent = parentKey(member);
    if (parent !== null) addTo(startedBy, parent, path);
    const start = beginning(member);
    if (start !== null) addTo(startedWith, start, path);
  };

  return {
    set(file, state) {
      const { path } = file;
      const member: Member = { file, state };
      const before = members.get(path);
      const grown = before !== undefined && state.counted.startsWith(before.state.counted);
      const fresh = countedKeys(grown ? state.counted.slice(before.state.counted.length) : state.counted);
      if (fresh.some((key) => countedElsewhere(member, key))) return null;

      const again = new Set<string>();
      const own = ownKey(member);
      if (file.root.provider === "codex") {
        link(member);
        if (grown) for (const key of fresh) counts.get(own)?.set(key, path);
        else counts.delete(own);
        const under = below(own);
        if (under.length === 0) return [];
        // A thread that was not known until now also joins those under it to those above it.
        const taken = new Set(fresh);
        if (before === undefined) for (const thread of above(member)) for (const key of countsIn(thread).keys()) taken.add(key);
        for (const { file: sub, state: held } of under) if (sub.path !== path && countedKeys(held.counted).some((key) => taken.has(key))) again.add(sub.path);
        return [...again];
      }

      const scope = file.sessionFolder ?? own;
      if (file.sessionFolder !== null || counts.has(scope) || startedBy.has(scope)) {
        const known = countsIn(scope);
        if (!grown && before !== undefined) for (const [key, by] of known) if (by === path) known.delete(key);
        for (const key of fresh) {
          const by = known.get(key);
          if (by !== undefined && by !== path) again.add(by);
          known.set(key, path);
        }
      }
      link(member);
      return [...again];
    },

    restore(file, state) {
      const member: Member = { file, state };
      link(member);
      counts.delete(file.sessionFolder ?? ownKey(member));
    },

    delete(path) {
      const member = members.get(path);
      if (member === undefined) return;
      counts.delete(member.file.sessionFolder ?? ownKey(member));
      unlink(path);
    },

    sessionOf(path) {
      const member = members.get(path);
      if (member === undefined) return null;
      if (!member.state.excluded) return path;
      const top = above(member).at(-1);
      const session = top === undefined ? null : holder(top);
      return session === null || session.state.excluded ? null : session.file.path;
    },

    subAgentsOf: (path) => startedIn(path).map(({ state }) => state),
    subAgentPathsOf: (path) => startedIn(path).map(({ file }) => file.path),

    twinsOf(path) {
      const member = members.get(path);
      return member === undefined ? [] : [...[...(named.get(ownKey(member)) ?? [])].filter((other) => other !== path), ...copiesOf(path)];
    },

    copiesOf,

    countedElsewhere: (file, state, key) => countedElsewhere({ file, state }, key),

    trim: () => counts.clear(),
  };
}
