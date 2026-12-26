// The row over the graph's list: the search, the filters and Group by.

import { useState, type ReactElement, type ReactNode, type RefObject } from "react";

import type { HostClient } from "pomade-kit/sdk";

import type { GraphFound, LatelyGroups } from "../../../shared/graph-page.ts";
import button from "../../core/FilterButton.module.css";
import { FilterButton, FilterMenu } from "../../core/FilterButton.tsx";
import { FlagIcon, UnpluggedIcon } from "../../core/icons.tsx";
import { Menu } from "../../core/Menu.tsx";
import toolbar from "../../sessions/Toolbar.module.css";
import { typeText } from "../parts/format.ts";
import { NO_FILTERS, PERIODS, hasFilters, type Look } from "./graph-model.ts";
import styles from "./Graph.module.css";
import { SearchField, focusQuietly } from "./SearchField.tsx";

/** `title` for the mouse and, where the word has no room, for all. */
function Toggle({ name, title, icon, on, id, onChange }: { name: string; title: string; icon: ReactNode; on: boolean; id: string; onChange: (on: boolean) => void }): ReactElement {
  return (
    <button type="button" className={button.button} title={title} aria-label={name} aria-pressed={on} data-on={on ? "" : undefined} data-testid={`filter-${id}`} onClick={() => onChange(!on)}>
      {icon}
      <span className={styles.word}>{name}</span>
    </button>
  );
}

const GROUPS: readonly { id: LatelyGroups | null; label: string; set: string | null }[] = [
  { id: null, label: "None", set: null },
  { id: "session", label: "Session", set: "By session" },
  { id: "project", label: "Project", set: "By project" },
];

/** Its button says "By session", its menu "Session". */
function GroupBy({ value, onChange }: { value: LatelyGroups | null; onChange: (group: LatelyGroups | null) => void }): ReactElement {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [none, ...groups] = GROUPS.map(({ id, label }) => ({ kind: "item" as const, id: `group-${id ?? "none"}`, label, checked: id === value, run: () => onChange(id) }));
  return (
    <>
      <FilterButton name="Group by" id="group" value={GROUPS.find(({ id }) => id === value)?.set ?? null} open={anchor !== null} onOpen={setAnchor} />
      {anchor !== null && none !== undefined && <Menu label="Group by" testId="group-menu" anchor={anchor} onClose={() => setAnchor(null)} entries={[none, { kind: "separator" }, ...groups]} />}
    </>
  );
}

export interface GraphToolbarProps {
  host: HostClient;
  now: Date;
  look: Look;
  onLook: (next: Partial<Look>) => void;
  choices: GraphFound["choices"];
  /** Those the search means. */
  sessions: GraphFound["sessions"];
  field: RefObject<HTMLInputElement>;
  /** "List · Map". */
  views: ReactNode;
}

export function GraphToolbar({ host, now, look, onLook, choices, sessions, field, views }: GraphToolbarProps): ReactElement {
  const { query, keys, project, type, period, wrong, orphans, group } = look;
  // What a filter is set to stays in its menu when the graph has none of it any more.
  const projects = choices.projects.map(({ id, name }) => ({ id, label: name }));
  if (project !== null && !projects.some(({ id }) => id === project.id)) projects.push({ id: project.id, label: project.name });
  const types = choices.types.map((one) => ({ id: one.type, label: typeText(one.type), count: one.signals }));
  if (type !== null && !types.some(({ id }) => id === type)) types.push({ id: type, label: typeText(type), count: 0 });
  return (
    <div className={styles.bar} data-keys={keys.length > 0 ? "" : undefined}>
      <SearchField host={host} look={look} onLook={onLook} sessions={sessions} now={now} field={field} />
      <div className={styles.filters}>
        <FilterMenu name="Project" id="project" all="All projects" options={projects} value={project?.id ?? null} onChange={(id) => onLook({ project: id === null ? null : { id, name: projects.find((one) => one.id === id)?.label ?? id } })} />
        <FilterMenu name="Type" id="type" all="All types" options={types} value={type} onChange={(id) => onLook({ type: id })} />
        <FilterMenu name="Period" id="period" all="Any time" options={PERIODS} value={period} onChange={(id) => onLook({ period: PERIODS.find((one) => one.id === id)?.id ?? null })} />
        <Toggle name="Wrong" title="Show only the pieces marked as wrong. Search leaves them out" icon={<FlagIcon />} on={wrong} id="wrong" onChange={(on) => onLook({ wrong: on })} />
        <Toggle name="Orphans" title="Show only pieces and topics that are linked to nothing. A piece’s own session does not count" icon={<UnpluggedIcon size={14} />} on={orphans} id="orphans" onChange={(on) => onLook({ orphans: on })} />
        {(query.trim() !== "" || keys.length > 0 || hasFilters(look) || orphans) && (
          <button
            type="button"
            className={`${toolbar.link} ${styles.clear}`}
            data-testid="graph-clear"
            onClick={() => {
              onLook(NO_FILTERS);
              focusQuietly(field.current);
            }}
          >
            Clear
          </button>
        )}
        <span className={styles.groupBy}>
          <GroupBy value={group} onChange={(next) => onLook({ group: next })} />
        </span>
      </div>
      {views}
    </div>
  );
}
