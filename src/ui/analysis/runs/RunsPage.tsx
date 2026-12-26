// Analysis › Runs: whether the analysis works, what waits, and what each session and document gave.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { leadOn } from "../../../shared/analysis-leads.ts";
import type { AnalysisListParams, ListItem } from "../../../shared/analysis-runs.ts";
import { AnalysisIcon, DropIcon, WarningIcon } from "../../core/icons.tsx";
import type { MenuAnchor } from "../../core/Menu.tsx";
import { useOpenTarget } from "../../core/open-target.ts";
import type { PageProps } from "../../core/page.ts";
import { SETTINGS_ROUTE } from "../../core/routes.ts";
import { StatePage } from "../../core/StatePage.tsx";
import { Toast } from "../../core/Toast.tsx";
import { useNow } from "../../core/useNow.ts";
import { useProjects } from "../../core/useProjects.ts";
import { useToast } from "../../core/useToast.ts";
import { useSessions } from "../../sessions/useSessions.ts";
import { useGraphFolder } from "../data/useAnalysisSettings.ts";
import { useAnalyze } from "../data/useAnalyze.ts";
import { useLeads } from "../data/useLeads.ts";
import { useDocuments, useRuns, useRunSteps } from "../data/useRuns.ts";
import { useSchedule } from "../data/useSchedule.ts";
import { useSuggestions } from "../data/useSuggestions.ts";
import { countText, dayText, numberText } from "../parts/format.ts";
import { keyOf, onlyFactsFailed } from "../parts/item.ts";
import { Page, PageBody } from "../parts/Page.tsx";
import { ended, refusalOf } from "../parts/problem.ts";
import { ProjectFilter } from "../parts/ProjectFilter.tsx";
import { States, type StateOption } from "../parts/States.tsx";
import { Unanswered } from "../parts/Unanswered.tsx";
import { DocumentForm } from "./DocumentForm.tsx";
import { fileProblem, short } from "./documents-model.ts";
import { ROW_STATES, badEndOf, leadOfRow, olderDone, rowStateOf, rowsByState, stoppedShort, suggestionsBySession, type RowState, type Shown } from "./runs-model.ts";
import { RunRow, type RunRowProps } from "./RunRow.tsx";
import { RunsHead } from "./RunsHead.tsx";
import { SessionPicker } from "./SessionPicker.tsx";
import styles from "./runs.module.css";
import { useDroppedFiles } from "./useDroppedFiles.ts";
import { useKeptFocus } from "./useKeptFocus.ts";

/** As many as the backend gives at once: the page counts and filters them itself. "How we work" reads projects, and its runs are not of this page. */
const ALL_READ: AnalysisListParams = { kinds: ["session", "document"], limit: 5000 };

const LABELS: Record<Shown, string> = { all: "All", failed: "Failed", running: "Running", waiting: "Waiting", analyzed: "Analyzed", skipped: "Skipped" };
const HINTS: Record<Shown, string> = {
  all: "All but the skipped ones",
  failed: "Tried three times. They wait for you",
  running: "Being read now",
  waiting: "The next run takes them",
  analyzed: "Done, the latest first",
  skipped: "Left out, with the reason",
};
const EMPTY: Record<Shown, string> = {
  all: "Nothing here yet",
  failed: "Nothing failed",
  running: "Nothing is running now",
  waiting: "Nothing waits",
  analyzed: "Nothing is analyzed yet",
  skipped: "Nothing was skipped",
};
const SHOWN: readonly Shown[] = ["all", ...ROW_STATES];

/** The rows of a long group that show first; a group a little longer shows whole. */
const FIRST = 10;
const WHOLE_UP_TO = 12;

const toggled = <T,>(set: ReadonlySet<T>, one: T): ReadonlySet<T> => new Set(set.has(one) ? [...set].filter((other) => other !== one) : [...set, one]);

const base64Of = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("the file cannot be read"));
    reader.readAsDataURL(file);
  });

export function RunsPage({ host, navigate }: PageProps): ReactElement {
  const { value: list, problem, refresh } = useRuns(host, ALL_READ);
  const documents = useDocuments(host);
  const { copy } = useSessions(host);
  const suggestions = useSuggestions(host).value;
  const schedule = useSchedule(host).value;
  const graph = useGraphFolder(host).value;
  const projects = useProjects(host);
  const now = useNow(30_000);
  const openTarget = useOpenTarget();
  const { toast, show } = useToast();
  const { addDocument } = useRunSteps(host);
  const analysis = useAnalyze(host, show, "“Open”");
  const { leads, open: openLead, stop: stopLead, stopping } = useLeads(host, show);
  const lead = leadOn(leads, "sessions");

  const [project, setProject] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [whole, setWhole] = useState<ReadonlySet<RowState>>(new Set());
  const [picking, setPicking] = useState<MenuAnchor | null>(null);
  /** The documents the user dropped and was not asked about yet. */
  const [files, setFiles] = useState<readonly { key: number; file: File }[]>([]);
  const fileKeys = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const drop = useRef<HTMLButtonElement>(null);
  const keptFocus = useKeptFocus(scroll);

  const names = useMemo(() => new Map([...(projects ?? [])].map(([id, { name }]) => [id, name])), [projects]);
  const sessions = copy?.byId ?? null;
  const rows = useMemo(() => rowsByState(list?.items ?? [], documents.value?.documents ?? [], project), [list, documents.value, project]);
  const older = useMemo(() => (list === null || sessions === null ? 0 : olderDone(sessions.values(), list, project)), [sessions, list, project]);
  const suggested = useMemo(() => suggestionsBySession(suggestions?.suggestions ?? []), [suggestions]);
  const told = useMemo(() => (documents.value === null ? null : new Map(documents.value.documents.map((one) => [one.name, one]))), [documents.value]);
  const badEnd = useMemo(() => (list === null ? null : badEndOf(leads, list.lastRun)), [leads, list]);
  const notFinished = useMemo(() => new Set(badEnd?.lead.sources.map(keyOf)), [badEnd]);
  const stopped = useMemo(() => (badEnd !== null ? `The last run did not finish: ${ended(badEnd.reason)}` : list === null ? null : stoppedShort(list)), [badEnd, list]);

  const countOf = (state: Shown): number => (state === "all" ? ROW_STATES.filter((one) => one !== "skipped").reduce((n, one) => n + rows[one].length, 0) : rows[state].length + (state === "skipped" ? older : 0));
  const options = SHOWN.map((id): StateOption<Shown> => ({ id, label: LABELS[id], count: countOf(id), title: HINTS[id], ...(id === "failed" ? { bad: true } : {}) }));
  const groups = shown === "all" ? ROW_STATES.filter((state) => state !== "skipped" && rows[state].length > 0) : [shown];
  const runs = lead !== null || (list?.running.length ?? 0) > 0;
  const isFirstDay = list !== null && list.lastRun === null && shown === "all" && project === null && list.items.every((item) => ["waiting", "skipped"].includes(rowStateOf(item)));

  const choose = (next: Shown): void => {
    setShown(next);
    scroll.current?.scrollTo(0, 0);
  };
  const chooseProject = (next: string | null): void => {
    setProject(next);
    scroll.current?.scrollTo(0, 0);
  };

  // ── Documents ──
  const take = useCallback(
    (chosen: File[]) => {
      const problems = chosen.map(fileProblem);
      const [first] = problems.filter((one) => one !== null);
      const bad = problems.filter((one) => one !== null).length;
      if (first !== undefined) show(bad === 1 ? first : `${bad} files were not added: ${first}`, null, problems.filter((one) => one !== null).join("\n"));
      const good = chosen.filter((_, i) => problems[i] === null).map((file) => ({ key: ++fileKeys.current, file }));
      if (good.length > 0) setFiles((before) => [...before, ...good]);
    },
    [show],
  );
  const over = useDroppedFiles(take);
  const [asked] = files;
  const wasAsked = useRef(false);
  useEffect(() => {
    if (wasAsked.current && asked === undefined) drop.current?.focus();
    wasAsked.current = asked !== undefined;
  }, [asked]);
  const next = (): void => setFiles((before) => before.slice(1));
  const add = async (file: File, answers: { for?: string; situation?: string }): Promise<boolean> => {
    const unchanged = `“${short(file.name)}” was not added.`;
    let base64: string;
    try {
      base64 = await base64Of(file);
    } catch (err) {
      show(`${unchanged} The file cannot be read.`, null, String(err));
      return false;
    }
    try {
      const answer = await addDocument({ name: file.name, base64, writtenAt: new Date(file.lastModified).toISOString(), ...answers });
      if (!answer.ok) {
        show(`${unchanged} ${answer.reason}`, null, answer.reason);
        return false;
      }
      show(answer.already === true ? `These words are there already, as “${short(answer.document.name)}”.` : `“${short(answer.document.name)}” waits for the next run.`, null);
    } catch (err) {
      const { text, title } = refusalOf(err, unchanged);
      show(text, null, title);
      return false;
    }
    next();
    refresh();
    documents.refresh();
    return true;
  };

  // ── Rows ──
  const { analyze } = analysis;
  const onAnalyze = useCallback((item: ListItem) => analyze([item.source], onlyFactsFailed(item) ? "facts" : "now"), [analyze]);
  const onToggle = useCallback((key: string) => setOpen((before) => toggled(before, key)), []);
  const onOpenSession = useCallback((id: string) => openTarget({ kind: "session", id, results: true }), [openTarget]);
  const rowOf = (item: ListItem): ReactElement => {
    const { source } = item;
    const isDocument = source.kind === "document";
    const props: RunRowProps = {
      host,
      item,
      session: isDocument ? undefined : sessions?.get(source.id),
      told: !isDocument || told === null ? undefined : (told.get(source.id) ?? null),
      suggestions: isDocument ? 0 : (suggested.get(source.id) ?? 0),
      lead: leadOfRow(item, leads),
      badEnd: notFinished.has(keyOf(source)) ? (badEnd?.reason ?? null) : null,
      names,
      now,
      open: open.has(keyOf(source)),
      busy: analysis.isBusy(source),
      onToggle,
      onOpenSession,
      onAnalyze,
      onOpenLead: openLead,
      show,
    };
    return <RunRow key={keyOf(source)} {...props} />;
  };
  const toSettings = (): void => navigate(SETTINGS_ROUTE);
  const canRead = rows.waiting.filter(({ source }) => source.kind === "session").length + older;

  return (
    <Page testId="runs">
      <RunsHead
        list={list}
        limit={schedule?.sessionsPerRun ?? null}
        now={now}
        lead={lead}
        onStop={lead?.app === host.welcome.appId ? stopLead : null}
        stopping={stopping}
        onOpenLead={openLead}
        picking={picking !== null}
        starting={analysis.isBusy()}
        onPick={setPicking}
        onRunNow={analysis.runAll}
        onSettings={toSettings}
        onFiles={take}
        dropRef={drop}
      >
        <ProjectFilter host={host} value={project} onChange={chooseProject} />
        <States label="State" options={options} value={shown} onChange={choose} />
      </RunsHead>
      {graph?.state === "refused" && (
        <p className={styles.notice} role="alert" title={graph.problem ?? undefined} data-testid="graph-refused">
          <WarningIcon size={14} />
          <span>
            No knowledge is added: the graph folder{graph.folder === null ? "" : ` “${graph.folder.shown}”`} cannot be used.{" "}
            <button type="button" className={styles.link} onClick={toSettings}>
              Choose another folder
            </button>
          </span>
        </p>
      )}
      {stopped !== null && !runs && (
        <p className={styles.notice} role="alert" data-testid="run-stopped">
          <WarningIcon size={14} />
          <span>
            {stopped} What waits is tried again {list?.next.sessions == null ? "in the next run" : "by itself"}, three times at most.{" "}
            <button type="button" className={styles.link} disabled={analysis.isBusy()} data-testid="try-now" onClick={analysis.runAll}>
              Try now
            </button>
          </span>
        </p>
      )}
      {asked !== undefined && <DocumentForm key={`document ${asked.key}`} name={asked.file.name} more={files.length - 1} onAdd={(answers) => add(asked.file, answers)} onCancel={next} />}
      <PageBody scroll={scroll}>
        {list === null ? (
          <Unanswered what="the runs" problem={problem} />
        ) : (
          <div data-testid="runs-list" {...keptFocus}>
            {isFirstDay && (
              <div className={styles.hello}>
                <StatePage size="compact" icon={<AnalysisIcon size={16} />} title="Nothing is analyzed yet" testId="runs-empty">
                  {canRead > 0
                    ? `${countText(canRead, "Done session")} can be read. Start with one you know well, look at what it gives, then let it run every night.`
                    : "A session is read once it is Done. “Analyze a session” takes any other one now."}
                </StatePage>
              </div>
            )}
            {groups.map((state) => {
              const all = rows[state];
              const isWhole = whole.has(state) || all.length <= WHOLE_UP_TO;
              return (
                <section key={state} className={styles.section} data-testid={`runs-${state}`}>
                  {shown === "all" && <h2 className={styles.group}>{LABELS[state]}</h2>}
                  <ul className={styles.rows}>{(isWhole ? all : all.slice(0, FIRST)).map(rowOf)}</ul>
                  {all.length > WHOLE_UP_TO && (
                    <button type="button" className={styles.more} data-testid="show-all" onClick={() => setWhole((before) => toggled(before, state))}>
                      {isWhole ? `Show the ${state === "analyzed" ? "latest" : "first"} ${FIRST} only` : `Show all ${numberText(all.length)}`}
                    </button>
                  )}
                  {state === "skipped" && older > 0 && (
                    <p className={styles.older} data-testid="runs-older">
                      {all.length > 0 && "And "}
                      {countText(older, "Done session")} from before {dayText(list.since, now)}, when the analysis began. “Analyze a session” takes any of them.
                    </p>
                  )}
                </section>
              );
            })}
            {countOf(shown) === 0 && !isFirstDay && (
              <p className={styles.nothing} data-testid="runs-nothing">
                {EMPTY[shown]}
                {project === null ? "." : ` from ${project === WORKSPACE_PROJECT_ID ? "Workspace" : (names.get(project) ?? "this project")}.`}
              </p>
            )}
          </div>
        )}
      </PageBody>
      {over && (
        <div className={styles.over} data-testid="drop-over">
          <span>
            <DropIcon size={20} />
            Drop the document here
          </span>
        </div>
      )}
      {picking !== null && list !== null && (
        <SessionPicker
          anchor={picking}
          sessions={sessions}
          items={list.items}
          names={names}
          now={now}
          onPick={({ session, again }) => analyze([{ kind: "session", id: session.id }], again ? "again" : "now")}
          onClose={() => setPicking(null)}
        />
      )}
      {toast !== null && <Toast key={`toast ${toast.key}`} toast={toast} />}
    </Page>
  );
}
