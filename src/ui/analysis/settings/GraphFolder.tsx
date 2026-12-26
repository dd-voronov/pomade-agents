// Settings › Analysis › Graph folder: the folder in use with what it holds, and the field another one is typed in. A refusal stands under the
// field, in the backend's own sentences, with the path still there to mend.

import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";

import type { GraphSettings } from "../../../shared/graph-settings.ts";
import { Button } from "../../core/Button.tsx";
import { FolderIcon, WarningIcon } from "../../core/icons.tsx";
import type { ShowToast } from "../../core/useToast.ts";

import rows from "../../settings/SessionSettings.module.css";
import page from "../../settings/SettingsPage.module.css";
import type { GraphFolderAnswer } from "../data/useAnalysisSettings.ts";
import { refusalOf } from "../parts/problem.ts";
import styles from "./AnalysisSettings.module.css";
import { folderText, graphName, holdsText } from "./settings-model.ts";
import { Waiting } from "./Waiting.tsx";

const UNCHANGED = "The graph folder was not changed.";

export function GraphFolder({ value, problem, setFolder, show }: GraphFolderAnswer & { show: ShowToast }): ReactElement {
  const [changing, setChanging] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const wasChanging = useRef(false);
  useEffect(() => {
    if (wasChanging.current && !changing) opener.current?.focus();
    wasChanging.current = changing;
  }, [changing]);

  /** Resolves why it was refused; `null`: it is in use now. */
  const take = async (folder: string | null, before: GraphSettings): Promise<string | null> => {
    try {
      const result = await setFolder(folder);
      if (!result.ok) return result.reason;
      const now = result.settings.folder;
      const undo = (): void => {
        const back = before.usual ? null : (before.folder?.path ?? null);
        setFolder(back).then(
          (undone) => show(undone.ok ? `The graph folder is ${folderText(undone.settings.folder?.shown ?? "")} again.` : `${UNCHANGED} ${undone.reason}`, null),
          (err: unknown) => {
            const { text, title } = refusalOf(err, UNCHANGED);
            show(text, null, title);
          },
        );
      };
      // One that cannot be used cannot be gone back to.
      show(`The graph folder is ${folderText(now?.shown ?? "")} now. Nothing was moved.`, before.state === "refused" ? null : undo);
      return null;
    } catch (err) {
      return refusalOf(err, UNCHANGED).text;
    }
  };

  if (value === null)
    return (
      <div className={page.block}>
        <Waiting what="the graph folder" problem={problem} />
      </div>
    );
  const { folder, off, state, usual } = value;
  const shown = folder === null ? null : folderText(folder.shown);
  return (
    <>
      <div className={page.block} data-testid="graph-folder" data-state={state}>
        <div className={styles.folder}>
          <span className={page.ico}>
            <FolderIcon size={14} />
          </span>
          <span className={styles.path}>
            {shown === null ? (
              <b>No folder</b>
            ) : (
              <>
                <b>{graphName(shown)}</b>
                <code title={folder?.path} data-testid="graph-folder-path">
                  {shown}
                </code>
              </>
            )}
          </span>
          <span className={styles.holds} data-testid="graph-folder-holds">
            {state === "refused" ? <span className={page.chip}>Cannot be used</span> : holdsText(value)}
          </span>
          <Button
            disabled={changing || off !== null}
            title={off ?? undefined}
            data-testid="change-graph-folder"
            onClick={(event) => {
              opener.current = event.currentTarget;
              setChanging(true);
            }}
          >
            Change…
          </Button>
        </div>
        {/* The settings file as the reason stands above the whole section. */}
        {state === "refused" && value.problem !== off && !changing && <Refused why={value.problem} canGoBack={!usual && off === null} onBack={() => take(null, value)} show={show} />}
        {changing && <FolderForm before={value} onTake={take} onClose={() => setChanging(false)} />}
      </div>
      <p className={rows.after}>What is found goes into this graph. Nothing is moved when you change the folder.</p>
    </>
  );
}

function Refused({ why, canGoBack, onBack, show }: { why: string | null; canGoBack: boolean; onBack: () => Promise<string | null>; show: ShowToast }): ReactElement {
  const [busy, setBusy] = useState(false);
  const back = async (): Promise<void> => {
    setBusy(true);
    const refused = await onBack();
    setBusy(false);
    if (refused !== null) show(refused, null);
  };
  return (
    <div className={`${page.notice} ${page.confirm}`} data-testid="graph-folder-refused">
      <WarningIcon size={14} />
      <div className={styles.long}>
        {why} The app writes nothing there, and no knowledge is taken from the sessions until this is mended or you choose another folder.
        {canGoBack && (
          <div className={page.actions}>
            <Button disabled={busy} data-testid="usual-graph-folder" onClick={() => void back()}>
              Use the usual folder
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

interface FolderFormProps {
  before: GraphSettings;
  /** Resolves why it was refused; `null`: it is in use now. */
  onTake: (folder: string | null, before: GraphSettings) => Promise<string | null>;
  onClose: () => void;
}

function FolderForm({ before, onTake, onClose }: FolderFormProps): ReactElement {
  const now = before.folder?.shown ?? "";
  const [path, setPath] = useState(now);
  const [refused, setRefused] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const typed = path.trim();
  const locked = checking || before.off !== null;

  const attempt = async (folder: string | null): Promise<void> => {
    if (locked) return;
    setChecking(true);
    setRefused(null);
    const why = await onTake(folder, before);
    if (why === null) return onClose();
    setRefused(why);
    setChecking(false);
    field.current?.focus();
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (typed === "") return;
    if (folderText(typed) === folderText(now) && before.state !== "refused") onClose();
    else void attempt(typed);
  };
  return (
    <form className={rows.add} onSubmit={submit} data-testid="graph-folder-form">
      <input
        ref={field}
        className={rows.input}
        autoFocus
        value={path}
        readOnly={checking}
        aria-label="Graph folder"
        aria-invalid={refused !== null}
        aria-describedby="graph-folder-tip"
        spellCheck={false}
        autoComplete="off"
        data-testid="graph-folder-typed"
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
      <Button type="submit" disabled={locked || typed === ""} data-testid="graph-folder-use">
        {checking ? "Checking…" : "Use it"}
      </Button>
      <Button onClick={onClose}>Cancel</Button>
      <p id="graph-folder-tip" className={refused === null ? rows.tip : rows.refused} role={refused === null ? undefined : "alert"} data-testid="graph-folder-tip">
        {refused ?? (
          <>
            A folder in the workspace: an empty one, or one that holds a graph.
            {!before.usual && (
              <>
                {" "}
                <button type="button" className={styles.link} disabled={locked} data-testid="usual-graph-folder" onClick={() => void attempt(null)}>
                  Use the usual folder
                </button>
              </>
            )}
          </>
        )}
      </p>
    </form>
  );
}
