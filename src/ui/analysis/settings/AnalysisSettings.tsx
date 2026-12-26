// Settings › Analysis: whether and when Done sessions are analyzed by themselves and how many at a time, the graph's folder, and for which
// projects the user's language is studied, and how the map of the graph looks.

import { useRef, useState, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { AnalysisSchedule, SetScheduleParams } from "../../../shared/analysis-starting.ts";
import type { RunLimit } from "../../../shared/analysis-runs.ts";
import { CaretIcon, WarningIcon } from "../../core/icons.tsx";
import { Menu, type MenuEntry } from "../../core/Menu.tsx";
import { Switch } from "../../core/Switch.tsx";
import { useProjectList } from "../../core/useProjects.ts";
import type { ShowToast } from "../../core/useToast.ts";

import rows from "../../settings/SessionSettings.module.css";
import page from "../../settings/SettingsPage.module.css";
import { useGraphFolder, useLanguageSettings } from "../data/useAnalysisSettings.ts";
import { useMapSettings } from "../data/useGraphMap.ts";
import { useSchedule } from "../data/useSchedule.ts";
import { refusalOf } from "../parts/problem.ts";
import { ScheduleField } from "../parts/ScheduleField.tsx";
import styles from "./AnalysisSettings.module.css";
import { GraphFolder } from "./GraphFolder.tsx";
import { LanguageField } from "./LanguageField.tsx";
import { MapLook } from "./MapLook.tsx";
import { limitChoices, limitText } from "./settings-model.ts";
import { Waiting } from "./Waiting.tsx";

export function AnalysisSettings({ host, show }: { host: HostClient; show: ShowToast }): ReactElement {
  const schedule = useSchedule(host);
  const graph = useGraphFolder(host);
  const language = useLanguageSettings(host);
  const map = useMapSettings(host);
  const projects = useProjectList(host)?.projects ?? null;
  const orSay = (change: Promise<void>, unchanged: string): void => {
    change.catch((err: unknown) => {
      const { text, title } = refusalOf(err, unchanged);
      show(text, null, title);
    });
  };
  // One broken settings file is the reason of all four.
  const off = [...new Set([schedule.value?.off, graph.value?.off, language.value?.off, map.value?.off])].filter((why) => typeof why === "string");
  return (
    <section className={rows.section} data-testid="analysis-settings">
      <div className={page.secHead}>
        <h2>Analysis</h2>
      </div>
      {off.map((why) => (
        <div key={why} className={`${page.notice} ${styles.off}`} data-testid="analysis-settings-off">
          <WarningIcon size={14} />
          <div>{why}</div>
        </div>
      ))}
      <div className={page.block}>
        {schedule.value === null ? (
          <Waiting what="the schedule" problem={schedule.problem} />
        ) : (
          <Automatic value={schedule.value} onChange={(params, unchanged) => orSay(schedule.set({ what: "sessions", ...params }), unchanged)} />
        )}
      </div>

      <h3 className={styles.part}>Graph folder</h3>
      <GraphFolder value={graph.value} problem={graph.problem} setFolder={graph.setFolder} show={show} />

      <h3 className={styles.part}>Map look</h3>
      <p className={page.hint}>How Graph › Map draws the graph.</p>
      <div className={page.block}>
        {map.value === null ? <Waiting what="the look of the map" problem={map.problem} /> : <MapLook value={map.value} onChange={(look) => orSay(map.set({ look }), "The look of the map was not changed.")} />}
      </div>

      <h3 className={styles.part}>Language</h3>
      <p className={page.hint}>Your English in the sessions: mistakes, and better ways to say it.</p>
      <div className={page.block}>
        {language.value === null ? (
          <Waiting what="the projects" problem={language.problem} />
        ) : (
          <LanguageField projects={projects} settings={language.value} onChange={(project, on) => orSay(language.setProject({ project, on }), "The language was not changed.")} />
        )}
      </div>
    </section>
  );
}

const AUTOMATIC = "Analyze Done sessions automatically";

function Automatic({ value, onChange }: { value: AnalysisSchedule; onChange: (params: Omit<SetScheduleParams, "what">, unchanged: string) => void }): ReactElement {
  const { sessions, noRunner, sessionsPerRun, off } = value;
  const why = noRunner ?? sessions.problem;
  const unchanged = "The schedule was not changed.";
  return (
    <>
      <div className={rows.archive}>
        <div className={rows.text}>
          <b>{AUTOMATIC}</b>
          <span>
            Reads a session once it is Done, never while it is Finished, and keeps what later work needs: knowledge, language finds and facts. It uses your
            accounts’ tokens.
          </span>
        </div>
        <Switch
          on={sessions.on && why === null}
          disabled={why !== null}
          title={why ?? (sessions.on ? "Done sessions are analyzed by themselves" : "Sessions are analyzed only when you start it")}
          label={AUTOMATIC}
          testId="auto"
          onChange={(on) => onChange({ on }, unchanged)}
        />
      </div>
      {why !== null ? (
        <div className={`${page.notice} ${styles.why}`} data-testid="analysis-off">
          <WarningIcon size={14} />
          <div>{why}</div>
        </div>
      ) : (
        <div className={styles.row} data-off={sessions.on ? undefined : ""}>
          <span>When</span>
          <ScheduleField schedule={sessions.schedule} words={sessions.words} label="When sessions are analyzed" testId="when" onChange={(schedule) => onChange({ schedule }, unchanged)} />
        </div>
      )}
      <div className={styles.row}>
        <span className={styles.name}>
          Sessions per run
          <small>Dropped documents count too</small>
        </span>
        <PerRun limit={sessionsPerRun} off={off} onChange={(limit) => onChange({ sessionsPerRun: limit }, "The sessions per run were not changed.")} />
      </div>
    </>
  );
}

function PerRun({ limit, off, onChange }: { limit: RunLimit; off: string | null; onChange: (limit: RunLimit) => void }): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const entries = limitChoices(limit).map(
    (choice): MenuEntry => ({
      kind: "item",
      id: `per-run-${choice}`,
      label: limitText(choice),
      checked: choice === limit,
      run: () => {
        if (choice !== limit) onChange(choice);
      },
    }),
  );
  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.pick}
        disabled={off !== null}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={`Sessions per run: ${limitText(limit)}`}
        title={off ?? "How many sessions and dropped documents one run reads"}
        data-testid="per-run"
        onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}
      >
        {limitText(limit)}
        <CaretIcon size={12} />
      </button>
      {anchor !== null && (
        <Menu
          label="Sessions per run"
          testId="per-run-menu"
          anchor={anchor}
          entries={entries}
          onClose={() => {
            setAnchor(null);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}
