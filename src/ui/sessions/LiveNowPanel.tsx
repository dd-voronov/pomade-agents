// The Live now panel — what the Agents strip icon fills Pomade's side panel with (ARCHITECTURE §2.8):
// every agent running now across projects, grouped by project, the active one first. A tab row's
// click focuses its agent tab (Pomade switches to its project); an unattended run's (⏱, its job's
// name) opens its attached terminal tab in its project; a crashed session's resumes it in a new tab, and
// its × takes it off the list. A group header's click brings its project to
// the front and focuses no tab. On top, in sections of their own, the sessions agent providers reported
// for a group: a row says the group and how many of the sessions it started are working, and its click
// opens the page the provider reported, or says that it did not open. The buttons open or focus the app's wide tab at
// Sessions, at the Roster and at the Analysis. The rows are the backend's (`liveNow.list`); so is the icon's badge.
// The header's filter button leaves kinds of rows out of the list; its last line then says how many, and
// brings them back. Under the list, the accounts' limits and the Background line.

import { useCallback, useRef, useState, type ReactElement } from "react";
import { WORKSPACE_PROJECT_ID, type ProjectRef } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { RUNNER_APP_ID } from "../../shared/runner-events.ts";
import type { LiveCrashedRow, LiveGroupRow, LiveRunRow, LiveTabRow } from "../../shared/live-now.ts";
import { liveRowKey } from "../../shared/live-now.ts";
import { SESSIONS_DISMISS_CRASH_METHOD, SESSIONS_OPEN_METHOD } from "../../shared/sessions.ts";
import { BackendStatus } from "../core/BackendStatus.tsx";
import { AnalysisIcon, CloseIcon, FilterIcon, RosterIcon, SessionsIcon, TimerIcon } from "../core/icons.tsx";
import { LIVE_LABELS } from "../core/live.ts";
import { LiveMark } from "../core/LiveMark.tsx";
import { Menu } from "../core/Menu.tsx";
import { openTab } from "../core/openTab.ts";
import { ProviderIcon } from "../core/ProviderIcon.tsx";
import { ROSTER_ROUTE, SESSIONS_ROUTE, analysisRoute, sessionsRoute, withSessionsProject } from "../core/routes.ts";
import { ALL_SESSIONS, openAllProjectsTab } from "../core/sessions-project.ts";
import { useActiveProject } from "../core/useActiveProject.ts";
import { useNow } from "../core/useNow.ts";
import { useProjects } from "../core/useProjects.ts";
import { useProviderAgents } from "../core/useProviderAgents.ts";
import { LimitsFooter } from "../limits/LimitsFooter.tsx";
import {
  ROW_FILTERS,
  filterRows,
  groupRowTarget,
  groupRowTooltip,
  groupRows,
  headerCount,
  needsYouText,
  notOpenedText,
  roleSections,
  rowAgent,
  rowTitle,
  rowTooltip,
  startedText,
  toggledFilter,
  type FilteredRows,
  type LiveProjectRow,
  type RowFilter,
} from "./live-now-model.ts";
import { notOpenedText as sessionNotOpenedText } from "./open-model.ts";
import styles from "./LiveNowPanel.module.css";
import { formatAgo } from "./table-model.ts";
import { useGroupNames } from "./useGroupNames.ts";
import { useLiveNow } from "./useLiveNow.ts";
import { useRowFilters } from "./useRowFilters.ts";
import { useToast } from "../core/useToast.ts";

/** "Since when" is renewed this often. */
const CLOCK_MS = 30_000;

/** A resume waits for Pomade to start the agent's tab. */
const OPEN_TIMEOUT_MS = 10_000;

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
      data-crashed={row.kind === "crashed" ? row.sessionId : undefined}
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

/** A crashed session's row, with the button that takes it off the list. */
function CrashedRow({ dismiss, children }: { dismiss: () => void; children: ReactElement }): ReactElement {
  return (
    <div className={styles.crashed}>
      {children}
      <button type="button" className={styles.dismiss} title="Dismiss: take it off this list. The status stays." aria-label="Dismiss" data-testid="live-dismiss" onClick={dismiss}>
        <CloseIcon size={12} />
      </button>
    </div>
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

/** The header's button that opens the menu of filters; in the accent while one is on. */
function RowFilterButton({ filters, onChange }: { filters: readonly RowFilter[]; onChange: (filters: readonly RowFilter[]) => void }): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const close = useCallback((): void => {
    setAnchor(null);
    // The menu also closes when the user goes to another frame, which keeps the focus.
    if (document.hasFocus()) button.current?.focus();
  }, []);
  const on = ROW_FILTERS.filter(({ id }) => filters.includes(id));
  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.filter}
        title={on.length === 0 ? "Choose what the list hides" : on.map(({ label }) => label).join(" · ")}
        aria-label="Filter the list"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-on={on.length === 0 ? undefined : ""}
        data-testid="live-filter"
        onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}
      >
        <FilterIcon size={14} />
      </button>
      {anchor !== null && (
        <Menu
          label="Filter the list"
          testId="live-filter-menu"
          anchor={anchor}
          onClose={close}
          entries={ROW_FILTERS.map(({ id, label }) => ({ kind: "item", id: `live-${id}`, label, checked: filters.includes(id), stays: true, run: () => onChange(toggledFilter(filters, id)) }))}
        />
      )}
    </>
  );
}

/** The list's last line while the filters leave rows out: "9 hidden · 1 needs you · Show all". */
function FilteredOut({ hidden, hiddenNeedsYou, showAll }: Omit<FilteredRows, "shown"> & { showAll: () => void }): ReactElement {
  return (
    <div className={styles.filteredOut} data-testid="live-filtered-out">
      <span>{hidden} hidden ·</span>{" "}
      {hiddenNeedsYou > 0 && (
        <>
          <span>
            <span className={styles.word} data-state="needs-you">
              {needsYouText(hiddenNeedsYou)}
            </span>{" "}
            ·
          </span>{" "}
        </>
      )}
      <button type="button" className={styles.showAll} data-testid="live-show-all" onClick={showAll}>
        Show all
      </button>
    </div>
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
  const [filters, setFilters] = useRowFilters();
  const { shown, ...left } = filterRows(rows, filters, active.id);
  const sections = roleSections(shown);
  const groupNames = useGroupNames(host, rows.flatMap((row) => (row.kind === "group" ? [row.group] : [])));
  const groups = groupRows(shown, active.id, projects);
  const iconOf = (app: string): string | null => providers?.find((p) => p.app === app)?.agent.icon ?? null;
  const focus = (row: LiveTabRow): void => {
    host.agentTabs.focus(row.tabId).catch(() => undefined);
  };
  const attach = (row: LiveRunRow, terminal: string): void => {
    host.tabs.openAttached({ session: { app: row.app ?? RUNNER_APP_ID, session: terminal }, title: row.name, ...(row.app === undefined ? { projectId: row.project } : {}) }).catch(() => undefined);
  };
  /** The crashed sessions being resumed: a second click meanwhile asks for nothing. */
  const resuming = useRef(new Set<string>());
  const resume = ({ sessionId }: LiveCrashedRow): void => {
    if (resuming.current.has(sessionId)) return;
    resuming.current.add(sessionId);
    host.apps
      .call(host.welcome.appId, SESSIONS_OPEN_METHOD, { id: sessionId }, { timeoutMs: OPEN_TIMEOUT_MS })
      .catch((err: unknown) => {
        const failed = sessionNotOpenedText(err);
        show(failed.text, null, failed.reason);
      })
      .finally(() => resuming.current.delete(sessionId));
  };
  const dismiss = ({ sessionId }: LiveCrashedRow): void => {
    host.apps.call(host.welcome.appId, SESSIONS_DISMISS_CRASH_METHOD, { id: sessionId }).catch((err: unknown) => {
      show("The session was not dismissed.", null, err instanceof Error ? err.message : String(err));
    });
  };
  /** Bring a project to the front; one Pomade no longer has leaves the panel as it is. */
  const activate = (project: string): void => {
    host.project.activate(project).catch(() => undefined);
  };
  /** In the project in front, whose own tab lists all sessions only in the Workspace. */
  const showSession = (id: string): Promise<unknown> => {
    const route = sessionsRoute(id);
    return active.id === WORKSPACE_PROJECT_ID ? host.tabs.openApp({ route: withSessionsProject(route, ALL_SESSIONS) }) : openAllProjectsTab(host, route);
  };
  const openGroupRow = (row: LiveGroupRow): void => {
    const open = {
      page: () => (row.page === null ? Promise.resolve() : host.apps.open(row.app, row.page)),
      tab: () => (row.tabId === null ? Promise.resolve() : host.agentTabs.focus(row.tabId)),
      session: () => showSession(row.sessionId),
    }[groupRowTarget(row)];
    open().catch((err: unknown) => show(notOpenedText(row), null, err instanceof Error ? err.message : String(err)));
  };
  /** What a row's click does; `null`: nothing (a run whose terminal is not known). */
  const opener = (row: LiveProjectRow): (() => void) | null => {
    if (row.kind === "tab") return () => focus(row);
    if (row.kind === "crashed") return () => resume(row);
    const { terminal } = row;
    return terminal === null ? null : () => attach(row, terminal);
  };

  return (
    <div className={styles.panel} data-testid="live-now-panel">
      <header className={styles.header}>
        <RowFilterButton filters={filters} onChange={setFilters} />
        <h1 className={styles.title}>Live now</h1>{" "}
        <span className={styles.count} data-testid="live-now-count">
          {answer !== null && headerCount(answer)}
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
        <button type="button" className={styles.action} data-testid="open-analysis" onClick={() => openTab(host, analysisRoute("suggestions"))}>
          <AnalysisIcon size={14} />
          Analysis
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
            {group.rows.map((row) =>
              row.kind === "crashed" ? (
                <CrashedRow key={liveRowKey(row)} dismiss={() => dismiss(row)}>
                  <Row row={row} now={now} open={opener(row)} />
                </CrashedRow>
              ) : (
                <Row key={liveRowKey(row)} row={row} now={now} open={opener(row)} />
              ),
            )}
          </section>
        ))}
        {left.hidden > 0 && <FilteredOut {...left} showAll={() => setFilters([])} />}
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
