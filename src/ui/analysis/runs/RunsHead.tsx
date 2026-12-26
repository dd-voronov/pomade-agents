// The head of the Runs page: the last run and the next, the two buttons, the drop area, the filter and the states.

import { useState, type ReactElement, type ReactNode, type Ref } from "react";

import type { LeadTold } from "../../../shared/analysis-leads.ts";
import type { AnalysisList, RunLimit } from "../../../shared/analysis-runs.ts";
import { DOCUMENT_EXTENSIONS } from "../../../shared/language.ts";
import { Button } from "../../core/Button.tsx";
import { LIVE_LABELS } from "../../core/live.ts";
import { CaretIcon, DropIcon } from "../../core/icons.tsx";
import type { MenuAnchor } from "../../core/Menu.tsx";
import { ALL_PROJECTS } from "../../core/useScopeName.ts";
import { countText } from "../parts/format.ts";
import { PageTitle } from "../parts/Page.tsx";
import { Tokens } from "../parts/Tokens.tsx";
import { lastRunOf, nextRunText } from "./runs-model.ts";
import styles from "./runs.module.css";

export interface RunsHeadProps {
  list: AnalysisList | null;
  /** How many sources a run takes at most; `null`: not known. */
  limit: RunLimit | null;
  now: Date;
  /** The agent that leads a run, or is about to begin one. */
  lead: LeadTold | null;
  /** It is one of the app's own, so it can be stopped here; `null`: it is not. */
  onStop: ((lead: LeadTold) => void) | null;
  stopping: boolean;
  onOpenLead: (lead: LeadTold) => void;
  picking: boolean;
  starting: boolean;
  onPick: (anchor: MenuAnchor) => void;
  onRunNow: () => void;
  onSettings: () => void;
  onFiles: (files: File[]) => void;
  dropRef: Ref<HTMLButtonElement>;
  /** The filter and the states. */
  children: ReactNode;
}

export function RunsHead({ list, limit, now, lead, onStop, stopping, onOpenLead, picking, starting, onPick, onRunNow, onSettings, onFiles, dropRef, children }: RunsHeadProps): ReactElement {
  const waiting = list?.totals.waiting ?? 0;
  const runs = (list?.running.length ?? 0) > 0;
  const whyNot = list === null ? "The runs are not read yet" : runs ? "A run is on already" : waiting === 0 ? "Nothing waits" : starting ? "An agent is being started" : null;
  return (
    <header className={styles.head}>
      <div className={styles.title}>
        <PageTitle title="Runs" scope={ALL_PROJECTS} />
      </div>
      <div className={styles.buttons}>
        <Button disabled={list === null} aria-haspopup="menu" aria-expanded={picking} title="Choose any session, also one that still runs" data-testid="analyze-session" onClick={(event) => onPick(event.currentTarget.getBoundingClientRect())}>
          Analyze a session
          <CaretIcon size={12} />
        </Button>
        {lead !== null && onStop !== null ? (
          <Button disabled={stopping} title="Ends the agent. What it handed in stays, and the next run takes the rest" data-testid="stop-run" onClick={() => onStop(lead)}>
            Stop
          </Button>
        ) : (
          <Button kind="primary" disabled={whyNot !== null} title={whyNot ?? `Analyzes all that wait, ${waiting} now, one after another`} data-testid="run-now" onClick={onRunNow}>
            Run now
          </Button>
        )}
      </div>
      <div className={styles.last} data-testid="runs-line">
        {list !== null && (
          <>
            <LastRun run={list.lastRun} now={now} lead={lead} onOpen={onOpenLead} />
            <span data-testid="next-run">
              {nextRunText(list.next.sessions, limit, now)} ·{" "}
              <button type="button" className={styles.link} data-testid="runs-settings" onClick={onSettings}>
                Settings
              </button>
            </span>
            {list.skillNotes.length > 0 && <SkillNotes notes={list.skillNotes} />}
          </>
        )}
      </div>
      <DropArea dropRef={dropRef} onFiles={onFiles} />
      <div className={styles.bar}>{children}</div>
    </header>
  );
}

function LastRun({ run, now, lead, onOpen }: { run: AnalysisList["lastRun"]; now: Date; lead: LeadTold | null; onOpen: (lead: LeadTold) => void }): ReactElement {
  const { what, tokens, cost } = lastRunOf(run, now);
  return (
    <span data-testid="last-run">
      {what}
      {tokens !== null && (
        <>
          {" · "}
          <Tokens of={tokens} /> tokens
        </>
      )}
      {cost !== null && ` · ${cost}`}
      {lead !== null && (
        <>
          {" · "}
          {lead.waitsSince !== null ? `${LIVE_LABELS["needs-you"]} · ` : lead.run === null && "An agent starts · "}
          <button type="button" className={styles.link} title="Open session in a new tab" data-testid="open-run" onClick={() => onOpen(lead)}>
            Open
          </button>
        </>
      )}
    </span>
  );
}

function SkillNotes({ notes }: { notes: readonly string[] }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span>
        <button type="button" className={styles.link} aria-expanded={open} data-testid="skill-notes" onClick={() => setOpen(!open)}>
          {countText(notes.length, "note")} on the skills
        </button>
      </span>
      {open && (
        <ul className={styles.notes} data-testid="skill-notes-list">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function DropArea({ dropRef, onFiles }: { dropRef: Ref<HTMLButtonElement>; onFiles: (files: File[]) => void }): ReactElement {
  return (
    <>
      <button type="button" ref={dropRef} className={styles.drop} data-testid="drop" onClick={(event) => (event.currentTarget.nextElementSibling as HTMLInputElement).click()}>
        <DropIcon size={20} />
        <span>
          <b>Drop a document, or choose one</b>
          <span>Your own texts, read for your language only</span>
        </span>
      </button>
      <input
        type="file"
        hidden
        multiple
        accept={DOCUMENT_EXTENSIONS.join(",")}
        aria-label="A document"
        data-testid="drop-input"
        onChange={({ currentTarget }) => {
          onFiles([...(currentTarget.files ?? [])]);
          // The same file chosen again is a change again.
          currentTarget.value = "";
        }}
      />
    </>
  );
}
