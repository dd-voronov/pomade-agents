// The two answers git asks this app (ARCHITECTURE §5 "The sessions contract", `pomade-kit/protocol`
// agent-sessions): which sessions worked in a repository or worktree (`sessions.forRepo`) and what
// runs in a folder now (`sessions.liveIn`). Every folder is compared absolute with symlinks
// resolved, the caller's and the recorded ones alike.
//
// `forRepo` lists only sessions it can answer in full: a start folder, both activity times and a
// usable record — the status is in the record, so a session without its record has none to give.

import type { LiveSession, RepoSession, SessionsForRepoParams, SessionsLiveInParams, SessionsLiveInResult } from "pomade-kit/protocol";

import type { Session } from "../../shared/sessions.ts";
import type { RealPath } from "../core/real-paths.ts";
import { isInside } from "./attribution.ts";
import type { LiveEntry } from "./live-state.ts";

/** The sessions whose start folder is `folder` or inside it and, with `branch`, on that branch; newest activity first. */
export async function repoSessions(sessions: readonly Session[], { folder, branch }: SessionsForRepoParams, real: RealPath): Promise<RepoSession[]> {
  const root = await real(folder);
  const answerable = sessions.filter((s) => s.summary.cwd !== null && (branch === undefined || s.summary.branch === branch));
  const out = await Promise.all(
    answerable.map(async (s): Promise<RepoSession | null> => {
      const { cwd, startedAt, lastActiveAt } = s.summary;
      if (cwd === null || startedAt === null || lastActiveAt === null || s.record === null) return null;
      const at = await real(cwd);
      if (!isInside(root, at)) return null;
      return {
        id: s.id,
        agent: s.summary.agent,
        name: s.record.name ?? null,
        status: s.record.status,
        live: s.live,
        cwd: at,
        branch: s.summary.branch,
        project: s.attribution.projects[0] ?? null,
        startedAt,
        lastActiveAt,
      };
    }),
  );
  return out.filter((s) => s !== null).sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
}

/** One live entry as git hears of it, in the folder `cwd`; `null`: it changes none. */
function liveSession({ sessionId, agent, source, job, state, pids }: LiveEntry, cwd: string | null): LiveSession {
  const known = { sessionId, agent, cwd, source, job };
  // A run's state is no news: it works as long as it runs.
  return source === "run" ? known : { ...known, state, ...(pids === undefined ? {} : { pids: [...pids] }) };
}

/** What runs at or below `folder` now: one `LiveSession` per live entry whose folder is known. A
 *  provider's session that a tab in the answer runs too is the tab's. A provider's session that changes no
 *  folder is in every answer, by its processes: git finds them by itself and must not wait for them. It is
 *  nobody live in `folder`, and without `pids` there is nothing to tell. `providers: false` leaves the
 *  providers' sessions out, for a Pomade that would refuse the whole answer over them. */
export async function liveSessions(entries: readonly LiveEntry[], { folder }: SessionsLiveInParams, real: RealPath, { providers }: { providers: boolean }): Promise<SessionsLiveInResult> {
  const root = await real(folder);
  const out = await Promise.all(
    entries.map(async (e): Promise<LiveSession | null> => {
      if (e.source === "provider" && !providers) return null;
      if (e.cwd === null) return e.source === "provider" && e.pids?.length ? liveSession(e, null) : null;
      const at = await real(e.cwd);
      return isInside(root, at) ? liveSession(e, at) : null;
    }),
  );
  const found = out.filter((s) => s !== null);
  const inTabs = new Set(found.flatMap((s) => (s.source === "tab" ? [s.sessionId] : [])));
  const sessions = found.filter((s) => s.cwd === null || s.source !== "provider" || !inTabs.has(s.sessionId));
  return { live: sessions.some((s) => s.cwd !== null), sessions };
}
