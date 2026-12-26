// The row over the graph's list: the search, the filters and Group by.

import { useState, type ReactElement, type ReactNode, type Ref } from "react";

import type { GraphFound, LatelyGroups } from "../../../shared/graph-page.ts";
import button from "../../core/FilterButton.module.css";
import { FilterButton, FilterMenu } from "../../core/FilterButton.tsx";
import { CloseIcon, FlagIcon, SearchIcon, UnpluggedIcon } from "../../core/icons.tsx";
import { Menu } from "../../core/Menu.tsx";
import toolbar from "../../sessions/Toolbar.module.css";
import { typeText } from "../parts/format.ts";
import { NO_FILTERS, PERIODS, hasFilters, type Look } from "./graph-model.ts";
import styles from "./Graph.module.css";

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
  look: Look;
  onLook: (next: Partial<Look>) => void;
  choices: GraphFound["choices"];
  field: Ref<HTMLInputElement>;
  /** "List · Map". */
  views: ReactNode;
}

export function GraphToolbar({ look, onLook, choices, field, views }: GraphToolbarProps): ReactElement {
  const { query, project, type, period, wrong, orphans, group } = look;
  // What a filter is set to stays in its menu when the graph has none of it any more.
  const projects = choices.projects.map(({ id, name }) => ({ id, label: name }));
  if (project !== null && !projects.some(({ id }) => id === project.id)) projects.push({ id: project.id, label: project.name });
  const types = choices.types.map((one) => ({ id: one.type, label: typeText(one.type), count: one.signals }));
  if (type !== null && !types.some(({ id }) => id === type)) types.push({ id: type, label: typeText(type), count: 0 });
  return (
    <div className={styles.bar}>
      <label className={`${toolbar.search} ${styles.search}`}>
        <span className={toolbar.glyph}>
          <SearchIcon size={14} />
        </span>
        <input
          ref={field}
          className={toolbar.field}
          value={query}
          maxLength={500}
          placeholder="Search pieces, quotes and topics"
          title="Search pieces, quotes and topics (/)"
          aria-label="Search the graph"
          spellCheck={false}
          data-testid="graph-search"
          onChange={(event) => onLook({ query: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (query === "") event.currentTarget.blur();
            else onLook({ query: "" });
          }}
        />
        {query !== "" && (
          <button type="button" className={toolbar.clearSearch} aria-label="Clear the search" title="Clear the search" onClick={() => onLook({ query: "" })}>
            <CloseIcon size={12} />
          </button>
        )}
      </label>
      <div className={styles.filters}>
        <FilterMenu name="Project" id="project" all="All projects" options={projects} value={project?.id ?? null} onChange={(id) => onLook({ project: id === null ? null : { id, name: projects.find((one) => one.id === id)?.label ?? id } })} />
        <FilterMenu name="Type" id="type" all="All types" options={types} value={type} onChange={(id) => onLook({ type: id })} />
        <FilterMenu name="Period" id="period" all="Any time" options={PERIODS} value={period} onChange={(id) => onLook({ period: PERIODS.find((one) => one.id === id)?.id ?? null })} />
        <Toggle name="Wrong" title="Show only the pieces marked as wrong. Search leaves them out" icon={<FlagIcon />} on={wrong} id="wrong" onChange={(on) => onLook({ wrong: on })} />
        <Toggle name="Orphans" title="Show only pieces and topics that are linked to nothing. A piece’s own session does not count" icon={<UnpluggedIcon size={14} />} on={orphans} id="orphans" onChange={(on) => onLook({ orphans: on })} />
        {(query.trim() !== "" || hasFilters(look) || orphans) && (
          <button type="button" className={`${toolbar.link} ${styles.clear}`} data-testid="graph-clear" onClick={() => onLook(NO_FILTERS)}>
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
