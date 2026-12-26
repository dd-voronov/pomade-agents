// Run optimization, in the page's head, in the order one decides: what for, when, and the button with what is new since the last time.

import { useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { leadOn } from "../../../shared/analysis-leads.ts";
import { AIMS, type Aim, type SetScheduleParams } from "../../../shared/analysis-starting.ts";
import type { Suggestions } from "../../../shared/suggestions.ts";
import { Button } from "../../core/Button.tsx";
import { LIVE_LABELS } from "../../core/live.ts";
import { LiveMark } from "../../core/LiveMark.tsx";
import { Switch } from "../../core/Switch.tsx";
import type { ShowToast } from "../../core/useToast.ts";
import type { Leads } from "../data/useLeads.ts";
import { useRunSteps } from "../data/useRuns.ts";
import { useSchedule } from "../data/useSchedule.ts";
import { countText } from "../parts/format.ts";
import { OpenLead } from "../parts/OpenLead.tsx";
import { refusalOf } from "../parts/problem.ts";
import { ScheduleField } from "../parts/ScheduleField.tsx";
import { AIM_LABELS } from "./Card.tsx";
import { freshSessions, newsText, offText } from "./model.ts";
import styles from "./Suggestions.module.css";

const SAYS: Record<Aim, string> = { speed: "Done sooner, even if it takes more tokens.", effort: "Fewer messages from you.", tokens: "Fewer tokens, even if it takes longer." };
const ALWAYS = "It always looks for all three; this decides only where they conflict.";

export interface OptimizeProps {
  host: HostClient;
  /** `null`: not read yet. */
  value: Suggestions | null;
  leads: Leads;
  show: ShowToast;
}

export function Optimize({ host, value, leads: { leads, open, stop, stopping }, show }: OptimizeProps): ReactElement {
  const { value: schedule, set } = useSchedule(host);
  const { runNow, retry } = useRunSteps(host);
  const [asking, setAsking] = useState(false);

  const refused = (unchanged: string) => (err: unknown): void => {
    const { text, title } = refusalOf(err, unchanged);
    show(text, null, title);
  };
  const save = (params: Omit<SetScheduleParams, "what">, unchanged: string): void => void set({ what: "work", ...params }).catch(refused(unchanged));

  const lead = leadOn(leads, "work");
  const running = value !== null && value.running !== null;
  const starting = !running && lead !== null;
  const fresh = value === null ? 0 : freshSessions(value);

  const run = async (): Promise<void> => {
    setAsking(true);
    try {
      // What was given up is held back until it is asked for.
      const failed = (value?.waiting ?? []).filter((one) => one.failed !== undefined).map(({ project }) => ({ kind: "project" as const, id: project }));
      if (failed.length > 0) await retry({ sources: failed, streams: ["work"] });
      await runNow({ what: "work", ...(schedule === null ? {} : { aim: schedule.aim }) });
      show("An agent works on it. “Open” shows it.", null);
    } catch (err) {
      refused("The optimization was not started.")(err);
    } finally {
      setAsking(false);
    }
  };

  const off = schedule === null ? null : offText(schedule);
  const news = value === null ? null : newsText(value);
  return (
    <div className={styles.optimize} data-testid="optimize">
      <div className={styles.optimizeRow}>
        <span id="aim-label" title={ALWAYS}>
          I want to optimize my agentic sessions for
        </span>
        <Aims value={schedule?.aim ?? null} off={schedule?.off ?? null} onChange={(aim) => save({ aim }, "The choice was not changed.")} />
      </div>
      <div className={styles.optimizeRow}>
        <span className={styles.when} data-testid="schedule-line">
          {schedule !== null && off !== null && (schedule.work.on && off.why === null ? (
            <>
              Runs by itself
              <ScheduleField schedule={schedule.work.schedule} words={schedule.work.words} label="When the optimization runs" testId="optimize-when" onChange={(next) => save({ schedule: next }, "The schedule was not changed.")} />
            </>
          ) : (
            <span className={styles.off} title={off.why ?? undefined}>
              {off.text}
            </span>
          ))}
        </span>
        <Switch
          on={schedule !== null && off?.why === null && schedule.work.on}
          disabled={schedule === null || off?.why !== null}
          title={off?.why ?? (schedule?.work.on === true ? "Turn the schedule off" : "Let it run by itself")}
          label="Run automatically"
          testId="schedule"
          onChange={(on) => save({ on }, "The schedule was not changed.")}
        />
      </div>
      <div className={styles.optimizeRow}>
        <span className={styles.news} role="status" title={running || starting ? undefined : (news?.why ?? undefined)} data-testid="optimize-news">
          {running || starting ? (
            <>
              {lead !== null && lead.waitsSince !== null ? (
                <>
                  <LiveMark state="needs-you" />
                  {LIVE_LABELS["needs-you"]} ·{" "}
                </>
              ) : (
                <LiveMark state="working" title="Running" />
              )}
              {starting ? "The agent starts" : fresh === 0 ? "Running" : `Reads ${countText(fresh, "session")}`}
            </>
          ) : (
            news?.text
          )}
        </span>
        {lead !== null && <OpenLead lead={lead} onOpen={open} />}
        {lead !== null && lead.app === host.welcome.appId ? (
          <Button disabled={stopping} title="Ends the agent. What it handed in stays, and the next run takes the rest" data-testid="optimize-stop" onClick={() => stop(lead)}>
            Stop
          </Button>
        ) : (
          <Button kind="primary" disabled={value === null || asking || running || starting || fresh === 0} data-testid="optimize-run" onClick={() => void run()}>
            Run optimization
          </Button>
        )}
      </div>
    </div>
  );
}

/** A radio group: one stop of the Tab key, the arrows choose. */
function Aims({ value, off, onChange }: { value: Aim | null; off: string | null; onChange: (aim: Aim) => void }): ReactElement {
  const group = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const at = (AIMS.indexOf(value ?? "speed") + step + AIMS.length) % AIMS.length;
    group.current?.querySelectorAll<HTMLElement>("[role=radio]")[at]?.focus();
    onChange(AIMS[at] ?? "speed");
  };
  return (
    <div ref={group} className={styles.aims} role="radiogroup" aria-labelledby="aim-label" onKeyDown={onKeyDown}>
      {AIMS.map((aim) => (
        <button
          key={aim}
          type="button"
          role="radio"
          aria-checked={value === aim}
          tabIndex={value === aim ? 0 : -1}
          disabled={value === null || off !== null}
          title={off ?? `${SAYS[aim]} ${ALWAYS}`}
          data-testid={`aim-${aim}`}
          onClick={() => value !== aim && onChange(aim)}
        >
          {AIM_LABELS[aim]}
        </button>
      ))}
    </div>
  );
}
