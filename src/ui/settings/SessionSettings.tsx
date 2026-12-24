// Settings › Sessions to watch, Transcript folders and Archive (ARCHITECTURE §2.2, §3.8, §4). A choice, a folder added or taken off
// offers Undo; a folder is typed, for Pomade's picker takes none outside the workspace. The archive removes files, so
// turning it on asks once more, with how many sessions lose their originals now; turning it off does not.

import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";
import type { HostClient } from "pomade-kit/sdk";

import { ARCHIVE_AFTER_DAYS, WATCH_CHOICES, type ArchiveState, type LeftSession, type SessionSettings as Settings, type TranscriptFolder, type WatchChoice } from "../../shared/session-settings.ts";
import { FolderIcon, LockIcon, PlusIcon, TrashIcon, WarningIcon } from "../core/icons.tsx";
import { sessionsRoute } from "../core/routes.ts";
import { Switch } from "../core/Switch.tsx";
import { rowName } from "../sessions/table-model.ts";
import { useSessions } from "../sessions/useSessions.ts";
import type { ShowToast } from "../sessions/useToast.ts";
import { WATCH_TEXTS, archivedText, askArchiveText, holdsText, sessionsText } from "./session-settings-copy.ts";
import { failureOf } from "./settings-copy.ts";
import page from "./SettingsPage.module.css";
import styles from "./SessionSettings.module.css";
import type { SessionSettingsState } from "./useSessionSettings.ts";

/** How many of the sessions the archive left show at first. */
const LEFT_SHOWN = 3;

export interface SessionSettingsProps {
  host: HostClient;
  state: SessionSettingsState;
  show: ShowToast;
}

export function SessionSettings({ host, state, show }: SessionSettingsProps): ReactElement {
  const { settings, problem } = state;
  const [busy, setBusy] = useState(false);
  const locked = settings === null || settings.off !== null || busy;

  /** Make a change; a refused one says `unchanged` and why in the toast. Resolves whether it went through. */
  const attempt = async (change: () => Promise<unknown>, unchanged: string): Promise<boolean> => {
    setBusy(true);
    try {
      await change();
      return true;
    } catch (err) {
      const { text, title } = failureOf(err, unchanged);
      show(text, null, title);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** What stands in a section's block while nothing is known. */
  const waiting = problem === null ? "Reading the settings…" : failureOf(problem, "The settings could not be read.").text;

  return (
    <>
      <Watched settings={settings} locked={locked} waiting={waiting} setWatch={state.setWatch} attempt={attempt} show={show} />
      <Folders settings={settings} locked={locked} waiting={waiting} state={state} attempt={attempt} show={show} />
      <Archive host={host} settings={settings} locked={locked} waiting={waiting} setArchive={state.setArchive} attempt={attempt} show={show} />
    </>
  );
}

interface SectionProps {
  settings: Settings | null;
  locked: boolean;
  waiting: string;
  attempt: (change: () => Promise<unknown>, unchanged: string) => Promise<boolean>;
  show: ShowToast;
}

function Watched({ settings, locked, waiting, setWatch, attempt, show }: SectionProps & Pick<SessionSettingsState, "setWatch">): ReactElement {
  const choose = async (next: WatchChoice): Promise<void> => {
    if (settings === null || next === settings.watch) return;
    const before = settings.watch;
    const unchanged = "The sessions to watch were not changed.";
    if (await attempt(() => setWatch(next), unchanged)) show(WATCH_TEXTS[next].chosen, () => void attempt(() => setWatch(before), unchanged).then((ok) => ok && show(WATCH_TEXTS[before].chosen, null)));
  };
  return (
    <section className={styles.section} data-testid="watched">
      <div className={page.secHead}>
        <h2 id="watched-title">Sessions to watch</h2>
      </div>
      <div className={page.block} role="radiogroup" aria-labelledby="watched-title">
        {settings === null ? (
          <p className={page.none}>{waiting}</p>
        ) : (
          WATCH_CHOICES.map((choice) => (
            <label key={choice} className={styles.option} data-locked={locked ? "" : undefined} data-testid={`watch-${choice}`}>
              <input type="radio" name="watch" className={styles.radio} checked={settings.watch === choice} disabled={locked} onChange={() => void choose(choice)} />
              <span className={styles.text}>
                <b>{WATCH_TEXTS[choice].label}</b>
                <span>{WATCH_TEXTS[choice].text}</span>
              </span>
              <span className={styles.count} data-testid={`watch-${choice}-count`}>
                {sessionsText(settings.sessions[choice])}
              </span>
            </label>
          ))
        )}
      </div>
      <p className={styles.after}>A session that is not watched leaves the list and the totals. Its files stay where they are.</p>
      {settings?.indexing === true && (
        <p className={styles.after} role="status" data-testid="sessions-indexing">
          The app is still reading the sessions, so the numbers on this page may grow.
        </p>
      )}
    </section>
  );
}

function Folders({ settings, locked, waiting, state, attempt, show }: SectionProps & { state: SessionSettingsState }): ReactElement {
  const { addFolder, removeFolder } = state;
  const [removing, setRemoving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const remove = async ({ path, shown, found }: TranscriptFolder): Promise<void> => {
    setRemoving(null);
    if (!(await attempt(() => removeFolder(path), `${shown} was not removed.`))) return;
    const undo = (): void => {
      void attempt(async () => {
        const back = await addFolder(path);
        show(back.ok ? `${shown} is on the list again.` : `${shown} was not added. ${back.reason}`, null);
      }, `${shown} was not added.`);
    };
    // One that is not there now could not be added again.
    show(`Removed ${shown}. Nothing on disk was deleted.`, found ? undo : null);
  };
  const added = (path: string, folders: readonly TranscriptFolder[]): void => {
    setAdding(false);
    const shown = folders.find((folder) => folder.path === path)?.shown ?? path;
    show(`Added ${shown}. Its sessions join the list as they are read.`, () => void attempt(() => removeFolder(path), `${shown} was not removed.`).then((ok) => ok && show(`Removed ${shown}.`, null)));
  };

  return (
    <section className={styles.section} data-testid="transcript-folders">
      <div className={page.secHead}>
        <h2>Transcript folders</h2>
        <button type="button" className={page.btn} disabled={locked || adding} data-testid="add-transcripts" onClick={() => setAdding(true)}>
          <PlusIcon size={14} />
          Add folder…
        </button>
      </div>
      <p className={page.hint}>
        The app finds sessions by reading the agents’ transcripts. The agents’ own folders are always read. Add a folder if you keep transcripts in another
        place too, such as those of an old Mac. The app only reads it.
      </p>
      <div className={page.block}>
        {settings === null ? (
          <p className={page.none}>{waiting}</p>
        ) : (
          settings.folders.map((folder) => (
            <FolderRow
              key={folder.path}
              folder={folder}
              locked={locked}
              confirming={removing === folder.path}
              onRemove={() => (folder.sessions > 0 || !folder.found ? setRemoving(folder.path) : void remove(folder))}
              onConfirm={() => void remove(folder)}
              onCancel={() => setRemoving(null)}
            />
          ))
        )}
        {adding && settings !== null && <AddFolder off={settings.off} addFolder={addFolder} onAdded={added} onClose={() => setAdding(false)} />}
      </div>
    </section>
  );
}

interface FolderRowProps {
  folder: TranscriptFolder;
  locked: boolean;
  confirming: boolean;
  onRemove: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function FolderRow({ folder, locked, confirming, onRemove, onConfirm, onCancel }: FolderRowProps): ReactElement {
  const own = folder.source === "agent";
  const gone = !own && !folder.found;
  return (
    <div className={page.item} data-testid="transcript-folder" data-path={folder.path} data-source={folder.source}>
      <div className={`${page.row} ${styles.folder}`}>
        <span className={page.ico}>
          <FolderIcon size={14} />
        </span>
        <span className={page.path}>
          <code title={folder.path}>{folder.shown}</code>
        </span>
        <span className={styles.holds} data-testid="transcript-folder-holds">
          {gone && (
            <span className={page.chip} title="Nothing is at this path now. Its sessions show from the app’s own copies. The app looks again by itself.">
              Not found
            </span>
          )}
          {holdsText(folder)}
        </span>
        {own ? (
          <span className={styles.always} title="An agent’s own folder is always read">
            <LockIcon size={12} />
            Always read
          </span>
        ) : (
          <button type="button" className={page.btn} disabled={locked || confirming} data-testid="remove-transcripts" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
      {confirming && (
        <Confirm testId="remove-transcripts-confirm">
          <b>{folder.sessions === 0 ? "No session is read from it now." : `${sessionsText(folder.sessions)} will leave the list.`}</b>{" "}
          {gone ? "The folder is not there now, so you can add it again only once it is back." : "The folder and its files stay on disk."}
          <div className={page.actions}>
            <button type="button" className={`${page.btn} ${page.danger}`} disabled={locked} data-testid="confirm-transcripts" onClick={onConfirm}>
              <TrashIcon size={14} />
              Remove from the list
            </button>
            <button type="button" className={page.btn} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </Confirm>
      )}
    </div>
  );
}

function Confirm({ testId, children }: { testId: string; children: ReactNode }): ReactElement {
  return (
    <div className={`${page.notice} ${page.confirm}`} role="group" data-testid={testId}>
      <WarningIcon size={14} />
      <div>{children}</div>
    </div>
  );
}

interface AddFolderProps extends Pick<SessionSettingsState, "addFolder"> {
  off: string | null;
  onAdded: (path: string, folders: readonly TranscriptFolder[]) => void;
  onClose: () => void;
}

/** The field a folder is typed in. A refusal stands under it, in the backend's own sentence, with the path still there to mend. */
function AddFolder({ off, addFolder, onAdded, onClose }: AddFolderProps): ReactElement {
  const [path, setPath] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const folder = path.trim();
    if (folder === "" || checking || off !== null) return;
    setChecking(true);
    setRefused(null);
    try {
      const result = await addFolder(folder);
      if (result.ok) return onAdded(result.path, result.settings.folders);
      setRefused(result.reason);
    } catch (err) {
      setRefused(failureOf(err, "The folder was not added.").text);
    }
    setChecking(false);
  };

  return (
    <form className={styles.add} onSubmit={(event) => void submit(event)} data-testid="add-transcripts-form">
      <input
        className={styles.input}
        autoFocus
        value={path}
        readOnly={checking}
        placeholder="/path/to/transcripts"
        aria-label="Folder path"
        aria-invalid={refused !== null}
        aria-describedby="transcripts-tip"
        spellCheck={false}
        autoComplete="off"
        data-testid="transcripts-path"
        onChange={(event) => {
          setPath(event.target.value);
          setRefused(null);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onClose();
        }}
      />
      <button type="submit" className={page.btn} disabled={checking || off !== null || path.trim() === ""} data-testid="transcripts-submit">
        {checking ? "Checking…" : "Add"}
      </button>
      <button type="button" className={page.btn} onClick={onClose}>
        Cancel
      </button>
      <p id="transcripts-tip" className={refused === null ? styles.tip : styles.refused} role={refused === null ? undefined : "alert"} data-testid="transcripts-tip">
        {refused ?? "A full path, one from ~, or one inside the workspace. It must hold transcripts of Claude Code or Codex."}
      </p>
    </form>
  );
}

function Archive({ host, settings, locked, waiting, setArchive, attempt, show }: SectionProps & Pick<SessionSettingsState, "setArchive"> & { host: HostClient }): ReactElement {
  const [asked, setAsking] = useState(false);
  const archive = settings?.archive ?? null;
  const asking = asked && settings !== null && settings.off === null && !settings.archive.on;
  const days = archive?.afterDays ?? ARCHIVE_AFTER_DAYS;

  const turn = async (on: boolean): Promise<void> => {
    setAsking(false);
    if (await attempt(() => setArchive(on), on ? "The archive was not turned on." : "The archive was not turned off.")) {
      show(on ? "The archive is on." : "The archive is off. What was archived stays archived.", null);
    }
  };

  return (
    <section className={styles.section} data-testid="archive">
      <div className={page.secHead}>
        <h2>Archive</h2>
      </div>
      <div className={page.block}>
        <div className={styles.archive}>
          <div className={styles.text}>
            <b>Archive old sessions</b>
            <span>
              Frees disk space. {days} days after a <b>Job</b> or <b>Background</b> session is Done or <span className={styles.whole}>Done–skip/Failed</span>, the app removes its original files from
              the agent’s folder. The app’s own copy stays: the session is still in the list, and Resume puts the files back.
            </span>
            <span>
              Sessions of kind <b>Yours</b> and <b>Crew</b> are never archived.
            </span>
            <span>The setting holds on every Mac that has this workspace: each one removes the originals it has.</span>
          </div>
          <Switch
            on={archive?.on ?? false}
            disabled={locked || asking}
            title={archive?.on === true ? "Old sessions are archived" : "Nothing is archived"}
            label="Archive old sessions"
            testId="archive-switch"
            onChange={(on) => (on ? setAsking(true) : void turn(false))}
          />
        </div>
        {asking && <AskArchive archive={settings.archive} indexing={settings.indexing} locked={locked} onYes={() => void turn(true)} onNo={() => setAsking(false)} />}
        {archive === null ? <p className={`${page.none} ${styles.line}`}>{waiting}</p> : <ArchiveNumbers archive={archive} />}
        {archive !== null && archive.left.length > 0 && <Left host={host} left={archive.left} show={show} />}
      </div>
    </section>
  );
}

function AskArchive({ archive, indexing, locked, onYes, onNo }: { archive: ArchiveState; indexing: boolean; locked: boolean; onYes: () => void; onNo: () => void }): ReactElement {
  const { lead, rest } = askArchiveText(archive);
  return (
    <Confirm testId="archive-confirm">
      <b>{lead}</b> {rest}
      {indexing && " The app is still reading the sessions, so there may be more."}
      <div className={page.actions}>
        <button type="button" className={page.btn} disabled={locked} data-testid="archive-yes" onClick={onYes}>
          Turn on
        </button>
        <button type="button" className={page.btn} autoFocus data-testid="archive-no" onClick={onNo}>
          Cancel
        </button>
      </div>
    </Confirm>
  );
}

function ArchiveNumbers({ archive }: { archive: ArchiveState }): ReactElement {
  return (
    <dl className={`${styles.numbers} ${styles.line}`}>
      <dt>Old enough now</dt>
      <dd data-testid="archive-old-enough">{archive.oldEnough === 0 ? "None" : sessionsText(archive.oldEnough)}</dd>
      <dt>Archived on this Mac</dt>
      <dd data-testid="archive-archived">{archivedText(archive)}</dd>
      {archive.waiting !== null && (
        <>
          <dt>Waiting</dt>
          <dd data-testid="archive-waiting">{archive.waiting}</dd>
        </>
      )}
    </dl>
  );
}

/** The sessions the last round left whole, each with why; a name opens the session in the Workspace's Sessions tab, which lists every one. */
function Left({ host, left, show }: { host: HostClient; left: readonly LeftSession[]; show: ShowToast }): ReactElement {
  const [all, setAll] = useState(false);
  const { copy } = useSessions(host);
  const nameOf = (id: string): string => {
    const session = copy?.byId.get(id);
    return session === undefined ? id : rowName(session).text;
  };
  const open = (id: string): void => {
    host.tabs.openApp({ route: sessionsRoute(id), projectId: WORKSPACE_PROJECT_ID }).catch((err: unknown) => show("The session was not shown.", null, err instanceof Error ? err.message : String(err)));
  };
  return (
    <div className={`${styles.left} ${styles.line}`} data-testid="archive-left">
      <p>
        <b>{sessionsText(left.length)} left as {left.length === 1 ? "it is" : "they are"} for now.</b> The app tries again every hour.
      </p>
      <ul>
        {(all ? left : left.slice(0, LEFT_SHOWN)).map(({ id, reason, detail }) => (
          <li key={id} data-testid="archive-left-session" data-reason={reason}>
            <button type="button" className={styles.name} title={nameOf(id)} onClick={() => open(id)}>
              {nameOf(id)}
            </button>
            <span>{detail}</span>
          </li>
        ))}
      </ul>
      {left.length > LEFT_SHOWN && (
        <button type="button" className={page.btn} aria-expanded={all} data-testid="archive-left-all" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${left.length}`}
        </button>
      )}
    </div>
  );
}
