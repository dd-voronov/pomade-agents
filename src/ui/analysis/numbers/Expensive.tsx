// The ten most expensive sessions of the period, each with what stands out in it; a click opens it.

import type { ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";
import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { ExpensiveSession } from "../../../shared/numbers.ts";
import { useOpenTarget } from "../../core/open-target.ts";
import { formatAgo, rowName } from "../../sessions/table-model.ts";
import { useSessions } from "../../sessions/useSessions.ts";
import { costText } from "../parts/format.ts";
import styles from "./Numbers.module.css";
import { NONE, projectNameOf, standsOutText, unpricedTitle } from "./numbers-model.ts";

export interface ExpensiveProps {
  host: HostClient;
  sessions: readonly ExpensiveSession[];
  /** Project names by id, `null` while they are not known; absent: the project is not told, the tab is one project's. */
  names?: ReadonlyMap<string, string> | null | undefined;
  now: Date;
}

export function Expensive({ host, sessions, names, now }: ExpensiveProps): ReactElement {
  const { copy } = useSessions(host);
  const open = useOpenTarget();
  return (
    <section className={styles.section} data-testid="top-ten">
      <h2>The ten most expensive sessions</h2>
      {sessions.length === 0 ? (
        <p className={styles.nothing}>No session in this time.</p>
      ) : (
        <ol className={styles.top}>
          {sessions.map((one) => {
            const session = copy?.byId.get(one.id);
            const name = session === undefined ? null : rowName(session);
            const project = names === undefined || session === undefined ? null : projectNameOf(session.attribution.projects[0] ?? WORKSPACE_PROJECT_ID, names);
            return (
              <li key={one.id}>
                <button type="button" title="Open the session" data-testid="top-session" onClick={() => open({ kind: "session", id: one.id })}>
                  <span className={styles.cost} title={unpricedTitle(one)}>
                    {one.costUsd === null ? NONE : costText(one.costUsd)}
                  </span>
                  <span className={styles.who}>
                    {/* The sessions come a moment after the numbers: the line keeps its place. */}
                    <b title={name?.text}>{name?.text ?? "\u00a0"}</b>
                    <span>{standsOutText(one)}</span>
                  </span>
                  <span className={styles.where}>
                    {project !== null && <span title={project}>{project}</span>}
                    <span>{session === undefined ? "" : formatAgo(session.summary.lastActiveAt, now)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
