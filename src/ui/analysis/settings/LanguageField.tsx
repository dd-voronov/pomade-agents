// Settings › Analysis › Language: one row in words, and a menu with a search and a check for each project, for 3 of them or 50. "All" and
// "None" are for what the search found.

import { useState, type KeyboardEvent, type ReactElement } from "react";
import type { ProjectInfo } from "pomade-kit/protocol";

import type { LanguageSettings } from "../../../shared/language.ts";
import { Button } from "../../core/Button.tsx";
import { CaretIcon, CheckIcon, SearchIcon } from "../../core/icons.tsx";
import { Popup } from "../../core/Popup.tsx";

import page from "../../settings/SettingsPage.module.css";
import styles from "./AnalysisSettings.module.css";
import { languageProjects, languageText, type LanguageProject } from "./settings-model.ts";

const POPUP_WIDTH = 320;

export interface LanguageFieldProps {
  /** `null`: not known yet. */
  projects: readonly ProjectInfo[] | null;
  settings: LanguageSettings;
  onChange: (projects: string[], on: boolean) => void;
}

export function LanguageField({ projects: known, settings, onChange }: LanguageFieldProps): ReactElement {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  if (known === null) return <p className={page.none}>Reading the projects…</p>;
  const projects = languageProjects(known);
  const { off } = settings;
  const switchedOff = new Set(settings.switchedOff);
  const { head, under } = off === null ? languageText(projects, switchedOff) : { head: "Off for now", under: "No session is read for your language until the settings can be used again." };
  return (
    <div className={styles.language} data-testid="language">
      <div>
        <b data-testid="language-head">{head}</b>
        <span data-testid="language-under">{under}</span>
      </div>
      <Button disabled={off !== null} title={off ?? undefined} aria-haspopup="dialog" aria-expanded={opener !== null} data-testid="language-open" onClick={(event) => setOpener(event.currentTarget)}>
        Choose projects
        <CaretIcon size={12} />
      </Button>
      {opener !== null && off === null && (
        <Popup anchor={opener} label="Projects read for your language" testId="language-menu" width={POPUP_WIDTH} onClose={() => setOpener(null)}>
          <Projects projects={projects} switchedOff={switchedOff} onChange={onChange} />
        </Popup>
      )}
    </div>
  );
}

function Projects({ projects, switchedOff, onChange }: { projects: readonly LanguageProject[]; switchedOff: ReadonlySet<string>; onChange: LanguageFieldProps["onChange"] }): ReactElement {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const found = projects.filter(({ name }) => name.toLowerCase().includes(words));
  const every = (on: boolean): ReactElement => {
    const others = found.filter(({ id }) => switchedOff.has(id) === on).map(({ id }) => id);
    return (
      <Button disabled={others.length === 0} title={`${on ? "Turn on" : "Turn off"} ${words === "" ? "every project" : "those found"}`} data-testid={on ? "language-all" : "language-none"} onClick={() => onChange(others, on)}>
        {on ? "All" : "None"}
      </Button>
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("input, [role=checkbox]")];
    const next = stops.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
    stops[Math.max(0, Math.min(stops.length - 1, next))]?.focus();
  };
  return (
    <div onKeyDown={onKeyDown}>
      <div className={styles.menuTop}>
        <SearchIcon size={14} />
        <input value={query} placeholder="Search the projects" aria-label="Search the projects" spellCheck={false} autoComplete="off" data-testid="language-search" onChange={(event) => setQuery(event.target.value)} />
        {every(true)}
        {every(false)}
      </div>
      <div className={styles.menuList} data-testid="language-list">
        {found.length === 0 && <p className={styles.menuNone}>No project has this name.</p>}
        {found.map(({ id, name }) => {
          const on = !switchedOff.has(id);
          return (
            <button key={id} type="button" role="checkbox" aria-checked={on} className={styles.check} title={name} data-testid={`language-${id}`} onClick={() => onChange([id], !on)}>
              <i>
                <CheckIcon size={10} stroke={2.2} />
              </i>
              <span>{name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
