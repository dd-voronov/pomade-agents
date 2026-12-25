// Settings › Analysis: whether and when Done sessions are analyzed by themselves.

import type { ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { SetScheduleParams } from "../../../shared/analysis-starting.ts";
import { WarningIcon } from "../../core/icons.tsx";
import { Switch } from "../../core/Switch.tsx";
import type { ShowToast } from "../../core/useToast.ts";

import rows from "../../settings/SessionSettings.module.css";
import page from "../../settings/SettingsPage.module.css";
import { useSchedule } from "../data/useSchedule.ts";
import { NotBuilt } from "../parts/NotBuilt.tsx";
import { refusalOf } from "../parts/problem.ts";
import { ScheduleField } from "../parts/ScheduleField.tsx";
import styles from "./AnalysisSettings.module.css";

export function AnalysisSettings({ host, show }: { host: HostClient; show: ShowToast }): ReactElement {
  const { value, set } = useSchedule(host);
  const why = value === null ? null : (value.noRunner ?? value.sessions.problem);
  const save = (params: SetScheduleParams): void => {
    set(params).catch((err: unknown) => {
      const { text, title } = refusalOf(err, "The schedule was not changed.");
      show(text, null, title);
    });
  };
  return (
    <section className={rows.section} data-testid="analysis-settings">
      <div className={page.secHead}>
        <h2>Analysis</h2>
      </div>
      <div className={page.block}>
        {value === null ? (
          <p className={page.none}>Reading the schedule…</p>
        ) : why !== null ? (
          <div className={`${page.notice} ${styles.why}`} data-testid="analysis-off">
            <WarningIcon size={14} />
            <div>{why}</div>
          </div>
        ) : (
          <>
            <div className={rows.archive}>
              <div className={rows.text}>
                <b>Analyze Done sessions automatically</b>
                <span>
                  Reads a session once it is Done, never while it is Finished, and keeps what later work needs: knowledge, language finds and facts. It uses your
                  accounts’ tokens.
                </span>
              </div>
              <Switch
                on={value.sessions.on}
                title={value.sessions.on ? "Done sessions are analyzed by themselves" : "Sessions are analyzed only when you start it"}
                label="Analyze Done sessions automatically"
                testId="auto"
                onChange={(on) => save({ what: "sessions", on })}
              />
            </div>
            <div className={styles.row} data-off={value.sessions.on ? undefined : ""}>
              <span>When</span>
              <ScheduleField
                schedule={value.sessions.schedule}
                words={value.sessions.words}
                label="When sessions are analyzed"
                testId="when"
                onChange={(schedule) => save({ what: "sessions", schedule })}
              />
            </div>
          </>
        )}
      </div>
      <NotBuilt />
    </section>
  );
}
