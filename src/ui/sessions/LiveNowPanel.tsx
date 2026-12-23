// The Live now panel — what the Agents strip icon fills Pomade's side panel with (ARCHITECTURE §2.8):
// every agent running now across projects, grouped by project, the active one first. A tab row's
// click focuses its agent tab (Pomade switches to its project); an unattended run's (⏱, its job's
// name) opens its attached terminal tab in its project. A group header's click brings its project to
// the front and focuses no tab. On top, in sections of their own, the sessions agent providers reported
// for a group: a row says the group and how many of the sessions it started are working, and its click
// opens the page the provider reported, or says that it did not open. The two buttons open or focus the app's wide tab at
// Sessions and at the Roster. The rows are the backend's (`liveNow.list`); so is the icon's badge.
// Under the list, the accounts' limits and the Background line.

import type { ReactElement } from "react";
import { WORKSPACE_PROJECT_ID, type ProjectRef } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { RUNNER_APP_ID } from "../../shared/runner-events.ts";
import type { LiveGroupRow, LiveRunRow, LiveTabRow } from "../../shared/live-now.ts";
import { liveRowKey } from "../../shared/live-now.ts";
import { BackendStatus } from "../core/BackendStatus.tsx";
import { RosterIcon, SessionsIcon, TimerIcon } from "../core/icons.tsx";
import { LIVE_LABELS } from "../core/live.ts";
import { LiveMark } from "../core/LiveMark.tsx";
import { openTab } from "../core/openTab.ts";
import { ProviderIcon } from "../core/ProviderIcon.tsx";
import { ROSTER_ROUTE, SESSIONS_ROUTE, sessionsRoute } from "../core/routes.ts";
import { useActiveProject } from "../core/useActiveProject.ts";
import { useNow } from "../core/useNow.ts";
import { useProjects } from "../core/useProjects.ts";
import { useProviderAgents } from "../core/useProviderAgents.ts";
import { LimitsFooter } from "../limits/LimitsFooter.tsx";
import {
  groupRowTarget,
  groupRowTooltip,
  groupRows,
  headerCount,
  notOpenedText,
  roleSections,
  rowAgent,
  rowTitle,
  rowTooltip,
  startedText,
  type LiveProjectRow,
} from "./live-now-model.ts";
import styles from "./LiveNowPanel.module.css";
import { formatAgo } from "./table-model.ts";
import { useGroupNames } from "./useGroupNames.ts";
import { useLiveNow } from "./useLiveNow.ts";
import { useToast } from "./useToast.ts";

/** "Since when" is renewed this often. */
const CLOCK_MS = 30_000;

const NO_PROJECTS: ReadonlyMap<string, ProjectRef> = new Map();

function Row({ row, now, open }: { row: LiveProjectRow; now: Date; open: (() => void) | null }): ReactElement {
  const title = rowTitle(row);
  const label = LIVE_LABELS[row.state];
  return (
    <button
      type="button"
      className={styles.row}
      data-testid="live-row"
      data-tab={row.kind === "tab" ? row.tabId : undefined}
      data-run={row.kind === "run" ? row.run : undefined}
      data-state={row.state}
      title={rowTooltip(row, now)}
      disabled={open === null}
      onClick={open ?? undefined}
    >
      <span className={styles.lead}>
        <LiveMark state={row.state} title={label} />
      </span>
      <span className={styles.text}>
        <span className={styles.line1}>
          {row.kind === "run" && (
            <span className={styles.runIcon} data-testid="live-row-run" title="Unattended run">
              <TimerIcon size={14} />
            </span>
          )}
          <span className={styles.name} data-unnamed={title.unnamed || undefined} data-testid="live-row-name">
            {title.text}
          </span>
          <span className={styles.when} data-testid="live-row-since">
            {formatAgo(row.since, now)}
          </span>
        </span>
        <span className={styles.line2}>
          <span className={styles.word} data-state={row.state} data-testid="live-row-state">
            {label}
          </span>
          <span>·</span>
          <span className={styles.agent} data-testid="live-row-agent">
            {rowAgent(row)}
          </span>
        </span>
      </span>
    </button>
  );
}

/** A session that works for a group: the group's name under its provider's icon. */
function GroupRow({ row, group, icon, now, open }: { row: LiveGroupRow; group: string; icon: string | null; now: Date; open: () => void }): ReactElement {
  const label = LIVE_LABELS[row.state];
  return (
    <button type="button" className={styles.row} data-testid="live-group-row" data-tab={row.tabId ?? undefined} data-state={row.state} title={groupRowTooltip(row, group, now)} onClick={open}>
      <span className={styles.lead}>
        <LiveMark state={row.state} title={label} />
      </span>
      <span className={styles.text}>
        <span className={styles.line1}>
          {icon !== null && <ProviderIcon icon={icon} size={14} />}
          <span className={styles.name} data-testid="live-group-row-name">
            {group}
          </span>
          <span className={styles.when}>{formatAgo(row.since, now)}</span>
        </span>
        <span className={styles.line2}>
          <span className={styles.word} data-state={row.state} data-testid="live-group-row-state">
            {label}
          </span>
          <span>·</span>
          <span className={styles.agent} data-testid="live-group-row-started">
            {startedText(row)}
          </span>
        </span>
      </span>
    </button>
  );
}

export function LiveNowPanel({ host }: { host: HostClient }): ReactElement {
  const answer = useLiveNow(host);
  const projects = useProjects(host) ?? NO_PROJECTS;
  const providers = useProviderAgents(host);
  const { toast, show } = useToast();
  const active = useActiveProject(host);
  const now = useNow(CLOCK_MS);
  const rows = answer?.rows ?? [];
  const sections = roleSections(rows);
  const groupNames = useGroupNames(host, sections.flatMap((section) => section.rows.map((row) => row.group)));
  const groups = groupRows(rows, active.id, projects);
  const iconOf = (app: string): string | null => providers?.find((p) => p.app === app)?.agent.icon ?? null;
  const focus = (row: LiveTabRow): void => {
    host.agentTabs.focus(row.tabId).catch(() => undefined);
  };
  const attach = (row: LiveRunRow, terminal: string): void => {
    host.tabs.openAttached({ session: { app: RUNNER_APP_ID, session: terminal }, title: row.name, projectId: row.project }).catch(() => undefined);
  };
  /** Bring a project to the front; one Pomade no longer has leaves the panel as it is. */
  const activate = (project: string): void => {
    host.project.activate(project).catch(() => undefined);
  };
  const openGroupRow = (row: LiveGroupRow): void => {
    const open = {
      page: () => (row.page === null ? Promise.resolve() : host.apps.open(row.app, row.page)),
      tab: () => (row.tabId === null ? Promise.resolve() : host.agentTabs.focus(row.tabId)),
      session: () => host.tabs.openApp({ route: sessionsRoute(row.sessionId), projectId: WORKSPACE_PROJECT_ID }),
    }[groupRowTarget(row)];
    open().catch((err: unknown) => show(notOpenedText(row), null, err instanceof Error ? err.message : String(err)));
  };
  /** What a row's click does; `null`: nothing (a run whose terminal is not known). */
  const opener = (row: LiveProjectRow): (() => void) | null => {
    if (row.kind === "tab") return () => focus(row);
    const { terminal } = row;
    return terminal === null ? null : () => attach(row, terminal);
  };

  return (
    <div className={styles.panel} data-testid="live-now-panel">
      <header className={styles.header}>
        <h1 className={styles.title}>Live now</h1>
        <span className={styles.count} data-testid="live-now-count">
          {headerCount(rows)}
        </span>
      </header>
      <nav className={styles.actions} aria-label="Agents tabs">
        <button type="button" className={styles.action} data-testid="open-sessions" onClick={() => openTab(host, SESSIONS_ROUTE)}>
          <SessionsIcon size={14} />
          Sessions
        </button>
        <button type="button" className={styles.action} data-testid="open-roster" onClick={() => openTab(host, ROSTER_ROUTE)}>
          <RosterIcon size={14} />
          Roster
        </button>
      </nav>
      <div className={styles.body} data-testid="live-now-list">
        {answer !== null && rows.length === 0 && (
          <div className={styles.empty} data-testid="live-now-empty">
            <b>No agents running</b>
            Sessions with an open agent tab and unattended runs show up here.
          </div>
        )}
        {sections.map((section) => (
          <section key={section.key} className={styles.group} data-testid="live-role" aria-label={section.title}>
            <div className={`${styles.groupHead} ${styles.still}`} data-testid="live-role-head">
              <span className={styles.groupName} title={section.title}>
                {section.title}
              </span>
              <span className={styles.groupCount}>{section.rows.length}</span>
            </div>
            {section.rows.map((row) => (
              <GroupRow key={liveRowKey(row)} row={row} group={groupNames.get(row.group) ?? row.group} icon={iconOf(row.app)} now={now} open={() => openGroupRow(row)} />
            ))}
          </section>
        ))}
        {groups.map((group) => (
          <section key={group.project} className={styles.group} data-testid="live-group" data-project={group.project} aria-label={group.name}>
            <button
              type="button"
              className={styles.groupHead}
              data-testid="live-group-head"
              title={`Switch to ${group.name}`}
              onClick={() => activate(group.project)}
            >
              <span className={styles.groupName}>{group.name}</span>
              {group.current && (
                <span className={styles.current} data-testid="live-group-current">
                  current
                </span>
              )}
              <span className={styles.groupCount}>{group.rows.length}</span>
            </button>
            {group.rows.map((row) => (
              <Row key={liveRowKey(row)} row={row} now={now} open={opener(row)} />
            ))}
          </section>
        ))}
      </div>
      {toast !== null && (
        <div className={styles.failed} role="status" title={toast.title} data-testid="live-now-failed">
          {toast.text}
        </div>
      )}
      <LimitsFooter host={host} now={now} />
      <BackendStatus host={host} />
    </div>
  );
}
