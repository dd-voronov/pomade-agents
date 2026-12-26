// The detail panel (ARCHITECTURE §2.7 "List with the detail panel"): one session's name — renamed in
// place, and with the close button it stays in sight while the rest scrolls — its live state and since when (Closed: when it was last active; crashed: when, with Dismiss), Open tab / Resume — or the page its provider named — (with its hint), Rename and Move to project (not for a group's), what its provider
// reported with a link to the session that started it, its marker notes, its status as five buttons with why the app moved it and the one-line note under them, the
// facts with its kind, a button that opens the Kind menu, and its ID with a copy button, what the analysis found in it (`SessionResults`), the sessions it started, and its first message, last message and last agent answer. A refused change says so
// under the note.

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { SESSION_STATUSES, type SessionStatus } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { SessionResults } from "../analysis/results/SessionResults.tsx";
import { CaretIcon, CloseIcon, CopyIcon, FolderIcon, ForkIcon, InfoIcon, MoveIcon, PencilIcon, TimerIcon, WarningIcon } from "../core/icons.tsx";
import { copyText } from "../core/clipboard.ts";
import { shownLive } from "../core/live.ts";
import type { ShowToast } from "../core/useToast.ts";
import { LiveMark } from "../core/LiveMark.tsx";
import { withoutPasteTags } from "../../shared/paste-tags.ts";
import { SESSION_NAME_MAX, SESSION_NOTE_MAX, type Session } from "../../shared/sessions.ts";
import { ClampedText } from "./ClampedText.tsx";
import { openHint, openKind, openLabel, openRefusal, openTooltip } from "./open-model.ts";
import { OpenGlyph } from "./OpenGlyph.tsx";
import {
  CLAMP_LINES,
  PROVIDER_LABELS,
  detailName,
  liveLine,
  markerNotes,
  noteToSave,
  sameMessage,
  startedIn,
  subAgentsShare,
  type MarkerNote,
} from "./detail-model.ts";
import { KIND_LABELS, kindTooltip, moveText } from "./kind-model.ts";
import { KindGlyph } from "./KindIcon.tsx";
import { canMove, ofGroup } from "./reported-model.ts";
import { ReportedNote, StartedSessions } from "./StartedBy.tsx";
import { StatusMark } from "./StatusGroup.tsx";
import { STATUS_LABELS, STATUS_SHORT_LABELS, formatMoney, formatStamp, liveTitle, projectLabel, statusKey, statusOf } from "./table-model.ts";
import type { Failure } from "./useStatusChange.ts";
import { ContextMeter, Unknown } from "./Values.tsx";
import styles from "./DetailPanel.module.css";

export interface DetailPanelProps {
  host: HostClient;
  session: Session;
  now: Date;
  /** Project names by id. */
  names: ReadonlyMap<string, string>;
  /** The workspace's root with symlinks resolved and as Pomade names it; empty while not known. */
  workspaceRoots: readonly string[];
  /** Every session the UI holds, by id: a fork's parent may be outside the scope. */
  byId: ReadonlyMap<string, Session>;
  /** True for a session this tab lists. */
  inTab: (id: string) => boolean;
  onSelect: (id: string) => void;
  /** Show a session this tab may not list: the one that started this one, or one it started. */
  onFollow: (id: string) => void;
  onClose: () => void;
  /** What the analysis found in the session is open, as the tab's route says. */
  results: boolean;
  onResults: (open: boolean) => void;
  /** The tab's toast, for what the analysis part changes. */
  onToast: ShowToast;
  /** Set the session's status (a toast with Undo follows). */
  onSetStatus: (session: string, status: SessionStatus) => void;
  /** Save the session's note — `null` removes it; resolves `false` when it was refused. */
  saveNote: (session: string, note: string | null) => Promise<boolean>;
  failure: Failure | null;
  /** The note field's text while it is typed in; `null` once it is saved or left. */
  onDraftNote: (session: string, text: string | null) => void;
  /** The name shows as a field, focused. */
  renaming: boolean;
  onStartRename: () => void;
  /** The name field was left with `text` in it (Enter, or focus moved away). */
  onSaveName: (text: string) => void;
  /** The name field was left with Esc: nothing is saved. */
  onCancelRename: () => void;
  /** Move to project is open under the panel's button. */
  moveOpen: boolean;
  /** Open Move to project under the panel's button now (the row menu asked for it). */
  askMove: boolean;
  /** Open Move to project under `anchor`, the button's box. */
  onOpenMove: (anchor: DOMRect) => void;
  /** Open the session's page or tab, or resume it. */
  onOpen: () => void;
  /** The Kind menu is open under the panel's button. */
  kindOpen: boolean;
  /** Open the Kind menu under `anchor`, the button's box. */
  onOpenKind: (anchor: DOMRect) => void;
  /** Take note of the session's crash. */
  onDismissCrash: () => void;
  /** The days a group's session spent anything on; `null` while not known. */
  daysActive: number | null;
}

function LiveLine({ session, now, onDismissCrash }: Pick<DetailPanelProps, "session" | "now" | "onDismissCrash">): ReactElement {
  const line = liveLine(session, now);
  const title = liveTitle(session, now);
  const state = shownLive(session);
  return (
    <p className={styles.sub} data-testid="detail-live" data-state={state}>
      {title !== null && <LiveMark state={state} title={title} />}
      <span className={styles.liveWord} data-state={state}>
        {line.state}
      </span>
      {line.when !== "" && <span>· {line.when}</span>}
      {session.crashedAt !== null && (
        <button type="button" className={styles.link} title="Clear the red mark and take it off Live now. The status stays." data-testid="detail-dismiss" onClick={onDismissCrash}>
          Dismiss
        </button>
      )}
    </p>
  );
}

function Note({ icon, children, kind }: { icon: ReactElement; children: ReactNode; kind: MarkerNote["kind"] }): ReactElement {
  return (
    <div className={styles.markerNote} data-testid={`marker-${kind}`}>
      {icon}
      <span>{children}</span>
    </div>
  );
}

function MarkerNotes({ notes, onSelect }: { notes: MarkerNote[]; onSelect: (id: string) => void }): ReactElement {
  return (
    <>
      {notes.map((note) => {
        switch (note.kind) {
          case "runner":
            return (
              <Note key={note.kind} kind={note.kind} icon={<TimerIcon />}>
                Started by Runner job <b>{note.job}</b>, unattended.
              </Note>
            );
          case "fork": {
            const parent = note.parent;
            return (
              <Note key={note.kind} kind={note.kind} icon={<ForkIcon />}>
                Forked from{" "}
                {parent === null ? (
                  note.parentName === null ? "a session this tab does not list" : `“${note.parentName}”`
                ) : (
                  <button type="button" className={styles.link} onClick={() => onSelect(parent)} data-testid="fork-parent">
                    {note.parentName}
                  </button>
                )}
                .
              </Note>
            );
          }
          case "shared-folder":
            return (
              <Note key={note.kind} kind={note.kind} icon={<FolderIcon />}>
                Shared folder: {note.projects} have the same root, and no Pomade tab launched this session, so it shows in each. Move to project pins it to one.
              </Note>
            );
          case "outside-pomade":
            return (
              <Note key={note.kind} kind={note.kind} icon={<InfoIcon />}>
                Started outside Pomade. No tab is bound to it, so its live state is always Closed. Resume opens it in a Pomade tab.
              </Note>
            );
        }
      })}
    </>
  );
}

function NameField({ session, onSaveName, onCancelRename }: Pick<DetailPanelProps, "session" | "onSaveName" | "onCancelRename">): ReactElement {
  const field = useRef<HTMLInputElement>(null);
  const leaving = useRef<"save" | "revert">("save");

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      leaving.current = "revert";
      event.currentTarget.blur();
    }
  };

  return (
    <input
      ref={field}
      className={styles.nameInput}
      type="text"
      defaultValue={session.record?.name ?? ""}
      placeholder="Session name — also the tab’s name"
      aria-label="Session name"
      title="Saved on Enter or when you leave the field; Esc keeps the name; an empty field makes the session unnamed"
      maxLength={SESSION_NAME_MAX}
      spellCheck={false}
      data-testid="name-input"
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (leaving.current === "revert") onCancelRename();
        else onSaveName(event.currentTarget.value);
      }}
    />
  );
}

function Actions({ session, moveOpen, askMove, onStartRename, onOpenMove, onOpen }: Pick<DetailPanelProps, "session" | "moveOpen" | "askMove" | "onStartRename" | "onOpenMove" | "onOpen">): ReactElement {
  const moveButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const button = moveButton.current;
    if (askMove && button !== null) onOpenMove(button.getBoundingClientRect());
  }, [askMove, onOpenMove]);

  const open = openKind(session);
  return (
    <div className={styles.actions}>
      <button type="button" className={`${styles.action} ${styles.primary}`} disabled={openRefusal(session) !== null} title={openTooltip(session)} data-testid="detail-open" data-open={open} onClick={onOpen}>
        <OpenGlyph kind={open} />
        <span className={styles.actionLabel}>{openLabel(session)}</span>
      </button>
      <button type="button" className={styles.action} title="Rename the session — its tab takes the name (F2)" data-testid="detail-rename" onClick={onStartRename}>
        <PencilIcon />
        Rename
      </button>
      {canMove(session) && (
        <button
          ref={moveButton}
          type="button"
          className={styles.action}
          aria-haspopup="menu"
          aria-expanded={moveOpen}
          title="Show the session in another project, over the folder it started in"
          data-testid="detail-move"
          onClick={(event) => onOpenMove(event.currentTarget.getBoundingClientRect())}
        >
          <MoveIcon />
          Move to project
          <CaretIcon />
        </button>
      )}
    </div>
  );
}

function NoteField({ session, saveNote, onDraftNote }: Pick<DetailPanelProps, "session" | "saveNote" | "onDraftNote">): ReactElement {
  const saved = session.record?.note;
  /** What the field holds while it differs from the saved note; `null`: it shows the saved note. */
  const [draft, setDraft] = useState<string | null>(null);
  const leaving = useRef<"save" | "revert">("save");

  const save = async (text: string): Promise<void> => {
    const note = noteToSave(text, saved);
    if (note === undefined) {
      setDraft(null);
      onDraftNote(session.id, null);
      return;
    }
    const ok = await saveNote(session.id, note);
    // A refused note stays in the field to try again; the row goes back to the saved note.
    if (ok) setDraft(null);
    onDraftNote(session.id, null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      leaving.current = "revert";
      event.currentTarget.blur();
    }
  };

  return (
    <input
      className={styles.noteInput}
      type="text"
      value={draft ?? saved ?? ""}
      placeholder="Add a one-line note…"
      aria-label="Status note"
      title="Saved on Enter or when you leave the field; an empty field removes the note"
      maxLength={SESSION_NOTE_MAX}
      spellCheck={false}
      data-testid="note-input"
      onChange={(event) => {
        setDraft(event.target.value);
        onDraftNote(session.id, event.target.value);
      }}
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (leaving.current === "revert") {
          leaving.current = "save";
          setDraft(null);
          onDraftNote(session.id, null);
          return;
        }
        if (draft !== null) void save(draft);
      }}
    />
  );
}

function StatusButtons({ session, onSetStatus }: Pick<DetailPanelProps, "session" | "onSetStatus">): ReactElement {
  const current = statusOf(session);
  return (
    <div className={styles.segmented} role="group" aria-label="Status" data-testid="status-buttons">
      {SESSION_STATUSES.map((status) => (
        <button
          key={status}
          type="button"
          className={styles.segment}
          aria-pressed={status === current}
          title={status === current ? `${STATUS_LABELS[status]} — the session's status` : `Set the status to ${STATUS_LABELS[status]} (${statusKey(status)})`}
          data-testid={`status-${status}`}
          onClick={() => {
            if (status !== current) onSetStatus(session.id, status);
          }}
        >
          <StatusMark status={status} />
          <span className={styles.segmentLabel}>{STATUS_SHORT_LABELS[status]}</span>
        </button>
      ))}
    </div>
  );
}

/** The ID, cut where the panel is narrow, and the button that copies all of it. */
function SessionId({ id, show }: { id: string; show: ShowToast }): ReactElement {
  const copy = async (): Promise<void> => show((await copyText(id)) ? "Copied the session ID" : "The session ID could not be copied. Click the card, then copy again", null);
  return (
    <>
      <code className={`${styles.code} ${styles.id}`} title={id}>
        {id}
      </code>
      <button type="button" className={styles.copy} title="Copy the session ID" aria-label="Copy the session ID" data-testid="copy-session-id" onClick={() => void copy()}>
        <CopyIcon />
      </button>
    </>
  );
}

function Facts({ session, now, names, workspaceRoots, daysActive, kindOpen, onOpenKind, onToast }: Pick<DetailPanelProps, "session" | "now" | "names" | "workspaceRoots" | "daysActive" | "kindOpen" | "onOpenKind" | "onToast">): ReactElement {
  const { summary } = session;
  const folder = startedIn(session, workspaceRoots);
  return (
    <dl className={styles.facts} data-testid="facts">
      <dt>Kind</dt>
      <dd data-testid="fact-kind">
        <button
          type="button"
          className={styles.kind}
          aria-haspopup="menu"
          aria-expanded={kindOpen}
          title={`${kindTooltip(session)}. Click to change it`}
          data-testid="detail-kind"
          onClick={(event) => onOpenKind(event.currentTarget.getBoundingClientRect())}
        >
          <KindGlyph kind={session.kind} />
          {KIND_LABELS[session.kind]}
          <CaretIcon />
        </button>
        {session.kindByHand && <span className={styles.faint}>set by you</span>}
      </dd>
      <dt>Project</dt>
      <dd data-testid="fact-project">{projectLabel(session, names)}</dd>
      <dt>Started in</dt>
      <dd data-testid="fact-started-in">
        {folder === null ? (
          <span className={styles.faint}>No folder recorded</span>
        ) : (
          <>
            {folder.folder === null ? <span>{folder.root}</span> : <code className={styles.code}>{folder.folder}</code>}
            {folder.branch !== null && <span className={styles.faint}>on {folder.branch}</span>}
          </>
        )}
      </dd>
      <dt>Started</dt>
      <dd data-testid="fact-started">{formatStamp(summary.startedAt, now)}</dd>
      <dt>Last active</dt>
      <dd data-testid="fact-last-active">{formatStamp(summary.lastActiveAt, now)}</dd>
      {ofGroup(session) && (
        <>
          <dt>Days active</dt>
          <dd title="Days on which it spent anything, over its whole life" data-testid="fact-days-active">
            {daysActive ?? <span className={styles.faint}>—</span>}
          </dd>
        </>
      )}
      <dt>Agent</dt>
      <dd data-testid="fact-agent">
        {summary.agent}
        <span className={styles.faint}>{PROVIDER_LABELS[summary.provider]}</span>
      </dd>
      <dt>Model</dt>
      <dd data-testid="fact-model">
        {summary.model === null ? (
          <Unknown session={session} />
        ) : (
          <>
            {summary.model}
            {summary.effort !== null && <span className={styles.faint}>effort {summary.effort}</span>}
          </>
        )}
      </dd>
      <dt>Context</dt>
      <dd data-testid="fact-context">
        <ContextMeter session={session} />
        {summary.context === null && summary.model !== null && <span className={styles.faint}>model not in the price table</span>}
      </dd>
      <dt>~$ est.</dt>
      <dd data-testid="fact-cost">
        {summary.costUsd === null ? <Unknown session={session} of="cost" /> : <span className={styles.money}>{formatMoney(summary.costUsd)}</span>}
        {summary.subAgents !== null && (
          <span className={styles.faint} title="Part of the cost before it: what the sub-agents this session started spent" data-testid="fact-cost-sub-agents">
            {subAgentsShare(summary.subAgents)}
          </span>
        )}
        {!session.work && summary.costUsd !== null && <span className={styles.faint}>not counted in totals</span>}
      </dd>
      <dt>Session ID</dt>
      <dd className={styles.idRow} data-testid="fact-session-id">
        <SessionId id={session.id} show={onToast} />
      </dd>
    </dl>
  );
}

function Messages({ session }: { session: Session }): ReactElement {
  const { firstMessage, lastMessage, lastAnswer } = session.summary;
  const none = (text: string, testId: string): ReactElement => (
    <p className={styles.none} data-testid={testId}>
      {text}
    </p>
  );
  return (
    <>
      <section className={styles.section}>
        <h3 className={styles.label}>First message</h3>
        {firstMessage === null ? none("No message from you yet.", "first-message") : <ClampedText text={withoutPasteTags(firstMessage.text)} lines={CLAMP_LINES.user} from="user" testId="first-message" />}
      </section>
      <section className={styles.section}>
        <h3 className={styles.label}>Last message</h3>
        {sameMessage(firstMessage, lastMessage)
          ? none("Same as the first — the session has one message from you.", "last-message")
          : lastMessage === null
            ? none("No message from you yet.", "last-message")
            : <ClampedText text={withoutPasteTags(lastMessage.text)} lines={CLAMP_LINES.user} from="user" testId="last-message" />}
      </section>
      <section className={styles.section}>
        <h3 className={styles.label}>Last agent answer</h3>
        {lastAnswer === null ? none("No answer yet.", "last-answer") : <ClampedText text={lastAnswer.text} lines={CLAMP_LINES.agent} from="agent" testId="last-answer" />}
      </section>
    </>
  );
}

/** The head lies over what scrolls under it, so what is scrolled into view or focused there keeps this far from the
 *  top: the head, as high as its name makes it, and its edge (`--card-head`). */
function useHeadRoom(): RefObject<HTMLDivElement> {
  const head = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = head.current;
    if (box === null) return;
    const observer = new ResizeObserver(() => box.parentElement?.style.setProperty("--card-head", `calc(${box.offsetHeight}px + var(--space-3))`));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return head;
}

export function DetailPanel(props: DetailPanelProps): ReactElement {
  const { session, now, names, byId, inTab, onSelect, onFollow, onClose, failure } = props;
  const name = detailName(session);
  const notes = markerNotes(session, byId, names, inTab);
  const hint = openHint(session);
  const moved = moveText(session, now);
  const head = useHeadRoom();
  return (
    <aside
      className={styles.panel}
      aria-label="Session details"
      data-testid="detail-panel"
      data-session-id={session.id}
      onScroll={({ currentTarget }) => currentTarget.toggleAttribute("data-scrolled", currentTarget.scrollTop > 0)}
    >
      <div ref={head} className={styles.head} data-testid="detail-head">
        <div className={styles.headRow}>
          {props.renaming ? (
            <NameField session={session} onSaveName={props.onSaveName} onCancelRename={props.onCancelRename} />
          ) : (
            <h2 className={styles.name} data-unnamed={name.unnamed ? "" : undefined} title="Click to rename (F2)" data-testid="detail-name" onClick={props.onStartRename}>
              {name.text}
            </h2>
          )}
          <button type="button" className={styles.close} title="Close (Esc)" aria-label="Close the details" data-testid="detail-close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
      </div>
      <div className={styles.inner}>
        <LiveLine session={session} now={now} onDismissCrash={props.onDismissCrash} />
        <Actions session={session} moveOpen={props.moveOpen} askMove={props.askMove} onStartRename={props.onStartRename} onOpenMove={props.onOpenMove} onOpen={props.onOpen} />
        {hint !== null && (
          <p className={styles.hint} data-testid="detail-open-hint">
            {hint}
          </p>
        )}
        <ReportedNote session={session} byId={byId} onFollow={onFollow} />
        <MarkerNotes notes={notes} onSelect={onSelect} />
        <section className={styles.section}>
          <h3 className={styles.label}>Status</h3>
          <StatusButtons session={session} onSetStatus={props.onSetStatus} />
          {moved !== null && (
            <p className={styles.moved} title="The app set this status by itself" data-testid="status-move">
              {moved}
            </p>
          )}
          <NoteField session={session} saveNote={props.saveNote} onDraftNote={props.onDraftNote} />
          {failure !== null && failure.sessions.includes(session.id) && (
            <p className={styles.failure} role="alert" title={failure.reason} data-testid="change-failure">
              <WarningIcon size={14} />
              <span>{failure.text}</span>
            </p>
          )}
        </section>
        <section className={styles.section}>
          <Facts {...props} />
        </section>
        <SessionResults key={session.id} host={props.host} session={session} open={props.results} onOpen={props.onResults} show={props.onToast} />
        <StartedSessions session={session} byId={byId} onFollow={onFollow} now={now} />
        <Messages session={session} />
      </div>
    </aside>
  );
}
