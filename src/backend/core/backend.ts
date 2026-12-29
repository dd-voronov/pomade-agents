// The backend process's life: record the run, index the agents' session stores, keep the session
// records and the roster, stay connected to Pomade over its socket — following its projects, its agent tabs
// (what runs now, which session each is bound to, and their titles, which are the sessions' names) and Runner's agent runs — serve the app's API on every connection and publish its session events
// (HOST-API §2 "Backends") and read the accounts' limits. Pomade starts it with the app and stops it with SIGTERM; a requested
// stop publishes the status changes still inside their window first.

import { randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join, relative } from "node:path";

import { HostError, type HostClient } from "pomade-kit/sdk";
import { followTerminalTheme, stayConnected } from "pomade-kit/node";
import { createAgentTurns, loginShell } from "pomade-kit/agent-run";
import { POMADE_ENV, WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import type { AppInfo } from "../../shared/api.ts";
import { SESSION_CLOSED_EVENT, STATUS_WINDOW_MS } from "../../shared/session-events.ts";
import { ROSTER_CHANGED_EVENT, ROSTER_CREATING_EVENT, type AgentProfile, type RosterCreating } from "../../shared/roster.ts";
import { SESSIONS_CHANGED_EVENT } from "../../shared/sessions.ts";
import { LIMITS_CHANGED_EVENT } from "../../shared/limits.ts";
import { MODELS_CHANGED_EVENT } from "../../shared/model-choice.ts";
import { PROVIDER_CHANGED_EVENT, PROVIDER_READY_EVENT } from "../../shared/providers.ts";
import { LIVE_NOW_CHANGED_EVENT, LIVE_NOW_ICON } from "../../shared/live-now.ts";
import { ANALYSIS_CHANGED_EVENT } from "../../shared/analysis-runs.ts";
import { GRAPH_MAP_CHANGED_EVENT } from "../../shared/graph-map.ts";
import { GRAPH_CHANGED_EVENT } from "../../shared/graph-page.ts";
import { createAnalysisService, projectOf, titleOf, type AnalysisService } from "../analysis/runs/service.ts";
import { openKeeper } from "../analysis/leads/keeper.ts";
import { createLeads, type Leads } from "../analysis/leads/leads.ts";
import { createLeadsRead, ledRun } from "../analysis/leads/read.ts";
import { openLeadStore } from "../analysis/leads/store.ts";
import { launchSpec } from "../roster/launch-spec.ts";
import { startsAnalysis } from "../../shared/analysis-starting.ts";
import type { ModeId } from "../../shared/roster.ts";
import { LEAST_POMADE, olderThan } from "../../shared/least-pomade.ts";
import { createRunNow } from "../analysis/starting/run-now.ts";
import { createSchedules } from "../analysis/starting/schedules.ts";
import { createAnalysis } from "../analysis/analysis.ts";
import type { StartedBy } from "../analysis/authorship.ts";
import { endingWith, startCounting } from "../analysis/counting.ts";
import { analysisDatabase, type AnalysisDatabase } from "../analysis/database.ts";
import { createApi, type AgentCreationSource } from "../interfaces/api.ts";
import { followPomade, knowsProviderSessions } from "../interfaces/platform.ts";
import { createClaudeCli } from "../limits/claude-cli.ts";
import { createCodexCli } from "../limits/codex-cli.ts";
import { readRecorded } from "../limits/codex-usage.ts";
import { startCodexModels } from "../limits/codex-models.ts";
import { configDirOf, startLimits } from "../limits/limits.ts";
import { startModels } from "../limits/models.ts";
import { SESSIONS_FOLDER, SETTINGS_FILE, openRecordStore, type RecordStore } from "../records/record-store.ts";
import type { ProjectReads } from "../roster/connections.ts";
import { createAgentCreation } from "../roster/create-agent.ts";
import { folderClaims } from "../roster/claims.ts";
import { createAgentDeletion, trashOf } from "../roster/delete-agent.ts";
import { removeLeftovers } from "../roster/remove-agent.ts";
import { rcFileOf, zshOf } from "../roster/shell.ts";
import { enabledModes, resolveConfigDir, startRoster } from "../roster/roster.ts";
import { keepBadge, startLiveNow } from "../sessions/live-now.ts";
import { createBoundTabs } from "../sessions/bound-tabs.ts";
import { createLiveState, followTabs } from "../sessions/live-state.ts";
import { openCrashes } from "../sessions/crashes.ts";
import { openSession } from "../sessions/open.ts";
import { startRunnerRuns } from "../sessions/runner-runs.ts";
import { openProviderStarts } from "../sessions/provider-starts.ts";
import { startProviderLive } from "../sessions/provider-live.ts";
import { startReports } from "../sessions/reports.ts";
import { startSessionData } from "../sessions/session-data.ts";
import { startSessionEvents } from "../sessions/session-events.ts";
import { startStatusMoves } from "../sessions/status-moves.ts";
import { startTabTitles } from "../sessions/tab-titles.ts";
import { startSessionStore } from "../stores/session-store.ts";
import { keepsCopy } from "../../shared/session-kinds.ts";
import { startCopying } from "../copies/copying.ts";
import { openCopyStore } from "../copies/copy-store.ts";
import { createBringBack } from "../copies/bring-back.ts";
import { resolveHome, resolveLocations, type Env } from "./locations.ts";
import { oneAtATime } from "./one-at-a-time.ts";
import { createRealPaths } from "./real-paths.ts";
import { removeRunRecord, writeRunRecord } from "./run-record.ts";
import { startModelSettings } from "../settings/model-settings.ts";
import { startSkillFolderSettings } from "../settings/settings.ts";
import { createAnalysisSettings } from "../settings/analysis-keys.ts";
import { createGraphFolder } from "../settings/graph-folder.ts";
import { createGraphMapSetting } from "../settings/graph-map-keys.ts";
import { createLanguageProjects } from "../settings/language-projects.ts";
import { openKnowledgeGraph, type KnowledgeGraph } from "../analysis/graph/graph.ts";
import { createGraphMaps } from "../analysis/graph/map/map.ts";
import { createGraphReads, type SessionKnown } from "../analysis/graph/page.ts";
import { watchGraph } from "../analysis/graph/watch.ts";
import { startArchive } from "../archive/archive.ts";
import { openLedger } from "../archive/ledger.ts";
import { shownFolder } from "../settings/session-keys.ts";
import { startSessionSettings } from "../settings/session-settings.ts";
import { startSessionSettingsView } from "../settings/session-settings-view.ts";
import { builtinRoots, folderAgentRoots } from "../stores/roots.ts";
import { SESSION_SETTINGS_CHANGED_EVENT } from "../../shared/session-settings.ts";
import { startSkillsCatalog } from "../roster/skills-catalog.ts";
import { SKILLS_CHANGED_EVENT } from "../../shared/skills.ts";
import { placeSkills } from "../skills/placed-skills.ts";

const NOBODY = "[]";

export interface BackendOptions {
  appId: string;
  /** The app's name, for people. */
  appName: string;
  version: string;
  /** The entry of the app's keeper and its version. */
  keeper: { entry: string; version: string };
  /** The environment Pomade started the process with. */
  env: Env;
  pid: number;
  /** The skills of the installed app. */
  skillsFolder: string;
  now: () => Date;
  log: (line: string) => void;
}

export interface Backend {
  /** Close the connection, stop watching the stores and the records, and remove the run record. */
  stop(): Promise<void>;
}

/** The empty folder under the state folder in which the app runs Claude Code and Codex to read the limits. */
const NEUTRAL_FOLDER = "neutral";
/** What the keeper prints, in the state folder. */
const KEEPER_LOG = "keeper.log";
/** How long Pomade has to answer whether it quits. */
const QUIT_ANSWER_MS = 2000;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The project ↔ agent connection as the connected Pomade stores it. */
const projectReads = (host: HostClient): ProjectReads => ({
  projects: async () => (await host.project.list()).projects.map((p) => p.id),
  visibleAgents: async (projectId) => (await host.project.getAgents({ projectId })).visibleAgents,
});

export async function startBackend(options: BackendOptions): Promise<Backend> {
  const { appId, version, env, pid, log } = options;
  const locations = resolveLocations(env, appId);
  const startedAt = options.now().toISOString();
  const workspaceReal = locations.workspace === null ? null : await realpath(locations.workspace).catch(() => locations.workspace);
  const info: AppInfo = { version, startedAt, ...locations, workspaceReal };
  await writeRunRecord(locations.stateDir, { pid, version, startedAt });
  log(`${appId} ${version} started (pid ${pid}); workspace ${locations.workspace ?? "none"}; state ${locations.stateDir}`);

  const home = resolveHome(env);
  let records: RecordStore | null = null;
  let noRecords = "No workspace is open in Pomade, so session records are not kept.";
  let noProfiles = "No workspace is open in Pomade, so agent profiles are not kept.";
  let noModels = "No workspace is open in Pomade, so these settings cannot be changed.";
  let noSessionSettings = "No workspace is open in Pomade, so these settings cannot be changed.";
  let noFolders = "No workspace is open in Pomade, so the skill folders cannot be changed.";
  if (locations.dataDir !== null) {
    try {
      records = await openRecordStore({ dataDir: locations.dataDir, now: options.now, log });
    } catch (err) {
      noRecords = `The session records in ${locations.dataDir} cannot be read (${message(err)}), so they are not kept.`;
      noProfiles = `The agent profiles in ${locations.dataDir} cannot be read (${message(err)}), so they are not kept.`;
      noFolders = `The app data in ${locations.dataDir} cannot be read (${message(err)}), so the skill folders cannot be changed.`;
      noSessionSettings = `The app data in ${locations.dataDir} cannot be read (${message(err)}), so these settings cannot be changed.`;
      noModels = `The app data in ${locations.dataDir} cannot be read (${message(err)}), so these settings cannot be changed.`;
      log(noRecords);
    }
  }
  const roster = startRoster({
    home,
    workspace: locations.workspace,
    profiles: records?.profiles ?? null,
    noProfiles,
    ...(records === null ? {} : { claims: folderClaims(records.providers) }),
    startable: async (command) => (await zshOf(env).ask(command)).resolves,
    log,
  });
  // Pomade asks for the roster the moment the backend serves: it answers whole from the start.
  await roster.refresh();
  const copies = locations.dataDir === null ? null : openCopyStore({ folder: join(locations.dataDir, SESSIONS_FOLDER), now: options.now, log });
  const unfollow = await copies?.follow();
  const settingsPath = locations.dataDir === null || locations.workspace === null ? null : relative(locations.workspace, join(locations.dataDir, SETTINGS_FILE));
  const agentRoots = async () => [...(home === null ? [] : builtinRoots(home)), ...(locations.workspace === null ? [] : await folderAgentRoots(locations.workspace, roster.claimedFolders()))];
  const sessionSettings = startSessionSettings({
    store: records,
    off: noSessionSettings,
    places: { home, workspace: locations.workspace },
    agentFolders: async () => (await agentRoots()).map((root) => root.path),
    copies: copies?.folder ?? null,
    settingsPath,
  });
  // A session's agent is the agent whose profile holds its store: the roster says which, and when that changes.
  const store = await startSessionStore({
    home,
    workspace: locations.workspace,
    stateDir: locations.stateDir,
    copies,
    added: sessionSettings,
    agents: { agentOf: (root) => roster.storeAgent(root), otherFolders: () => roster.claimedFolders(), onChange: (listener) => roster.onChange(() => listener()) },
    log,
  });
  const live = createLiveState(options.now);
  const crashes = await openCrashes({ stateDir: locations.stateDir, live, now: options.now, log });
  const tabs = followTabs(live);
  const bound = createBoundTabs();
  const realPath = createRealPaths();
  const starts = await openProviderStarts(locations.stateDir, log);
  const running = startProviderLive({ live, agentOf: (app) => records?.providers.get(app)?.value?.agent.id ?? null, log });
  const reports = startReports({ store: records, noRecords, roster, starts, running, log });
  const sessions = startSessionData({ summaries: store, records, noRecords, live, crashes, tabs: bound, reports, agents: { isThere: (id) => roster.agent(id)?.orphan === false, onChange: (listener) => roster.onChange(() => listener()) }, watching: sessionSettings, realPath, workspaces: [locations.workspace, workspaceReal].filter((root) => root !== null), now: options.now, log });
  // Whether a session is watched makes no difference: one that is not would be lost with its original, and not be back when it is watched again.
  const wantsCopy = (id: string): boolean => {
    const kind = sessions.kindOf(id);
    return kind !== null && keepsCopy(kind);
  };
  const copying = copies === null ? null : startCopying({ sessions: store, copies, wanted: ({ id }) => wantsCopy(id), now: options.now, log });
  // A failed copy leaves the status as it is; the next round tries again.
  sessions.onDone(({ id }) => {
    copying?.copyNow(id).then(
      () => counting?.soon(id),
      (err: unknown) => log(`transcripts: ${id} is Done but could not be copied, and is tried again in the next round: ${message(err)}`),
    );
  });
  const archive =
    copies === null || copying === null
      ? null
      : startArchive({ settings: sessionSettings, sessions, store, copying, copies, ledger: await openLedger(locations.stateDir, log), now: options.now, log });
  const settingsView = startSessionSettingsView({ settings: sessionSettings, sessions, store, archive, places: { home, workspace: locations.workspace }, agentRoots });
  const putBack = createBringBack(copies, (id) => sessions.get(id)?.summary, log);
  const bringBack = async (id: string): Promise<void> => {
    await archive?.spare(id);
    await putBack(id);
  };
  const startedBy = (id: string): StartedBy => {
    const session = sessions.known(id);
    return { runnerJob: session?.record?.startedByRunner?.job ?? null, app: session?.startedByApp ?? null };
  };
  const analysing = new AbortController();
  const database = locations.dataDir === null ? null : analysisDatabase(locations.dataDir);
  const analysis = copies === null || database === null ? null : createAnalysis({ copies: endingWith(copies, analysing.signal), database, startedBy, now: options.now, log });
  const counting =
    copies === null || database === null || analysis === null
      ? null
      : startCounting({
          analysis,
          copies,
          database,
          startedBy,
          onSessions: (listener) => sessions.onChange(listener),
          lastActive: (id) => sessions.known(id)?.summary.lastActiveAt ?? null,
          ready: store.filled,
          signal: analysing.signal,
          now: options.now,
          log,
        });
  const liveNow = startLiveNow({ live, crashes, sessions, roster, reports });
  const badge = keepBadge(liveNow, log);

  // The UI frames subscribe to the app's own `sessions.changed`; the backend publishes it to them
  // through whichever Pomade connection is up.
  let host: HostClient | null = null;
  /** Whether the connected Pomade takes a session whose source is a provider (`knowsProviderSessions`). */
  let gitKnowsProviders = false;
  /** Who works, as Pomade was told last on this connection. */
  let reported = NOBODY;
  sessions.onChange((changed) => {
    host?.events.publish(SESSIONS_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${SESSIONS_CHANGED_EVENT}: ${message(err)}`));
  });
  roster.onChange((changed) => {
    host?.events.publish(ROSTER_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${ROSTER_CHANGED_EVENT}: ${message(err)}`));
  });
  liveNow.onChange((changed) => {
    host?.events.publish(LIVE_NOW_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${LIVE_NOW_CHANGED_EVENT}: ${message(err)}`));
  });
  reports.onAgents((changed) => {
    host?.events.publish(PROVIDER_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${PROVIDER_CHANGED_EVENT}: ${message(err)}`));
  });
  settingsView.onChange((changed) => {
    host?.events.publish(SESSION_SETTINGS_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${SESSION_SETTINGS_CHANGED_EVENT}: ${message(err)}`));
  });
  // What Pomade and Runner tell of ends is followed whether the session is watched or not: the end may be what takes it out.
  const everySession = { ...sessions, get: sessions.known };
  // Events B and C go to other apps through the connection that is up when they are due.
  const events = startSessionEvents({
    sessions: everySession,
    live,
    publish: async (name, payload) => {
      if (name === SESSION_CLOSED_EVENT && typeof payload.sessionId === "string") analysisRuns?.sessionEnded(payload.sessionId);
      if (host === null) throw new Error("Pomade is not connected");
      await host.events.publish(name, payload);
    },
    realPath,
    windowMs: STATUS_WINDOW_MS,
    now: options.now,
    log,
  });
  const moves = startStatusMoves({ sessions: everySession, live, events, crashes, now: options.now, log });
  const runs = startRunnerRuns({ live, sessions: { ...sessions, list: sessions.allKnown }, events, moves, realPath, log });
  const titles = startTabTitles({ sessions: everySession, log });
  const skillFolders = startSkillFolderSettings({
    store: records,
    off: noFolders,
    workspace: locations.workspace,
    workspaceReal,
    settingsPath,
  });
  const skills = startSkillsCatalog({ workspace: locations.workspace, workspaceReal, home, settings: skillFolders, roster });
  skills.onChange((changed) => {
    host?.events.publish(SKILLS_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${SKILLS_CHANGED_EVENT}: ${message(err)}`));
  });
  // The graph is in the folder the settings name, and the settings ask the graph whether a folder will do.
  const graphFolder = createGraphFolder({
    store: records,
    off: noSessionSettings,
    places: { home, workspace: locations.workspace },
    dataDir: locations.dataDir,
    settingsPath,
    stateOf: (folder) => graph.stateOf(folder),
  });
  const graph: KnowledgeGraph = openKnowledgeGraph({ folder: graphFolder.folder, workspace: locations.workspace, stateDir: locations.stateDir });
  const languageProjects = createLanguageProjects({ store: records, off: noSessionSettings, settingsPath });
  const agentSkills = await placeSkills({ source: options.skillsFolder, workspace: locations.workspace, log });
  const runSettings = createAnalysisSettings({ store: records, off: noSessionSettings, settingsPath });
  const schedules = locations.workspace === null ? null : createSchedules({ workspace: locations.workspace, settings: runSettings, skillPath: agentSkills.pathOf, now: options.now, log });
  const graphFolderNow = (): string | null => {
    const named = graphFolder.folder();
    return named.ok ? named.path : null;
  };
  /** A project's name as its folder says it; `null`: Pomade does not list it. */
  const projectName = (id: string): string | null => sessions.projects()?.find((project) => project.id === id)?.root.split("/").at(-1) ?? null;
  /** A project as Pomade shows it, by its id or by its folder's name, as the pieces of the graph have it. */
  const projectShown = (id: string): string | null => {
    const all = sessions.projects() ?? [];
    return (all.find((project) => project.id === id) ?? all.find(({ root }) => root.split("/").at(-1) === id))?.name ?? null;
  };
  const graphShown = (path: string): string => shownFolder(path, { home, workspace: locations.workspace });
  const sessionKnown = (id: string): SessionKnown | null => {
    const session = sessions.known(id);
    if (session === undefined) return null;
    const project = projectOf(session);
    return { name: titleOf(session), agent: session.summary.agent, startedAt: session.summary.startedAt, project: project === null ? null : { id: project, name: projectName(project) ?? project }, listed: sessions.get(id) !== undefined };
  };
  const graphReads = createGraphReads({ graph, shown: graphShown, database, sessionKnown, projectShown });
  const mapSetting = createGraphMapSetting({ store: records, off: noSessionSettings, settingsPath });
  const graphMaps = createGraphMaps({ graph, setting: mapSetting, stateDir: locations.stateDir, shown: graphShown, sessionKnown, projectShown, now: options.now, log });
  const mapEpoch = randomUUID();
  let mapRevision = 0;
  const unfollowMap = mapSetting.onChange(() => {
    mapRevision += 1;
    host?.events.publish(GRAPH_MAP_CHANGED_EVENT, { epoch: mapEpoch, revision: mapRevision }).catch((err: unknown) => log(`could not publish ${GRAPH_MAP_CHANGED_EVENT}: ${message(err)}`));
  });
  const graphEpoch = randomUUID();
  let graphRevision = 0;
  const graphWatch = watchGraph({
    folder: graphFolderNow,
    changed: () => {
      graphRevision += 1;
      host?.events.publish(GRAPH_CHANGED_EVENT, { epoch: graphEpoch, revision: graphRevision }).catch((err: unknown) => log(`could not publish ${GRAPH_CHANGED_EVENT}: ${message(err)}`));
    },
  });
  // The settings, and not one of the records.
  const unfollowSettings = records?.onChange((id) => {
    if (id === null) graphWatch.look();
  });
  const analysisRuns =
    analysis === null || counting === null || database === null || copies === null || copying === null || schedules === null || locations.workspace === null || locations.dataDir === null
      ? null
      : createAnalysisService({
          analysis,
          database,
          counting,
          graph,
          graphFolder: graphFolderNow,
          sessions: { list: () => sessions.list(), known: (id) => sessions.known(id) },
          copies,
          copyNow: (id) => copying.copyNow(id),
          spendingOf: (transcript) => store.spendingOf(transcript),
          projectName,
          sessionOfTab: (tabId) => bound.ofTab(tabId)?.sessionId ?? null,
          settings: runSettings,
          schedules,
          languageOff: (project) => languageProjects.offFor(project),
          workspace: locations.workspace,
          dataDir: locations.dataDir,
          skills: agentSkills,
          now: options.now,
          log,
        });
  // Which projects it reads is in the settings, and which sessions are Done in the records.
  records?.onChange(() => analysisRuns?.recordsChanged());
  analysisRuns?.onChange((changed) => {
    host?.events.publish(ANALYSIS_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${ANALYSIS_CHANGED_EVENT}: ${message(err)}`));
  });
  const leads = analysisRuns === null || database === null || locations.workspace === null ? null : await openLeads(locations.workspace, database, analysisRuns);
  analysisRuns?.onChange(() => leads?.look());
  const runNow =
    analysisRuns === null || schedules === null || leads === null
      ? null
      : createRunNow({
          service: analysisRuns,
          schedules,
          agents: roster,
          jobsRunning: () => live.entries().flatMap(({ job, app }) => (job === null || app !== undefined ? [] : [job])),
          launch: async ({ agentId, mode, prompt, model }, start) => {
            // Its commands ask the app through Pomade, and its tab is one that Pomade opens.
            if (host === null) throw new HostError("not-ready", "Pomade is not connected");
            const have = host.welcome.pomadeVersion;
            if (olderThan(have)) throw new HostError("not-ready", `Pomade ${have} is too old to run an agent without a tab: Pomade ${LEAST_POMADE} or later is needed`);
            const profile = roster.agent(agentId)?.profile;
            if (profile === undefined) throw new HostError("not-found", `There is no agent ${agentId} in the roster`);
            return leads.start({
              ...start,
              agent: agentId,
              spec(sessionId) {
                const built = launchSpec({ command: profile.command, provider: profile.provider, modes: enabledModes(profile) }, { agent: agentId, mode: mode as ModeId, prompt, ...(model === undefined ? {} : { model }), ...(profile.provider === "claude" ? { sessionId } : {}) });
                if (!built.ok) throw new HostError("invalid-params", built.problem);
                return built.spec;
              },
            });
          },
          beginning: leads.beginning,
          leadModel: () => runSettings.read().models.lead,
        });
  const analysisStarting = analysisRuns === null || schedules === null || runNow === null || leads === null || database === null ? null : { service: analysisRuns, runNow, schedules, leads: createLeadsRead({ leads, database, live }) };
  // What `analysis.leads` says of Runner's jobs is in the live state only.
  let runners = NOBODY;
  live.onEntries(() => {
    const now = JSON.stringify(live.entries().filter(({ source, app }) => source === "run" && app === undefined).map(({ sessionId, terminal, state }) => [sessionId, terminal, state]));
    if (now === runners) return;
    runners = now;
    analysisRuns?.recordsChanged();
  });
  leads?.takeUp();
  if (analysisRuns !== null) void store.indexed.then(() => analysisRuns.resume()).catch((err: unknown) => log(`analysis: what the last run of the app left is not gone on with: ${message(err)}`));
  const modelSettings = startModelSettings({ store: records, off: noModels, settingsPath, log });
  const limitCalls = new AbortController();
  const limitsFolder = join(locations.stateDir, NEUTRAL_FOLDER);
  const codex = createCodexCli({ env, folder: limitsFolder, version, signal: limitCalls.signal, now: options.now });
  const limits = startLimits({
    roster,
    home,
    workspace: locations.workspace,
    claude: createClaudeCli({ env, folder: limitsFolder, signal: limitCalls.signal }),
    codex,
    codexRecorded: async (configDir) => {
      await store.indexed;
      const recorded = store.codexLimits(configDir);
      return recorded === null ? null : readRecorded(recorded);
    },
    names: modelSettings,
    now: options.now,
    log,
  });
  limits.onChange((changed) => {
    host?.events.publish(LIMITS_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${LIMITS_CHANGED_EVENT}: ${message(err)}`));
  });
  const codexModels = startCodexModels({ limits, cli: codex, configDirOf: (agent) => configDirOf(roster, agent, home, locations.workspace), now: options.now, log });
  const models = startModels({ roster, limits, settings: modelSettings, codexModels, now: options.now });
  models.onChange((changed) => {
    host?.events.publish(MODELS_CHANGED_EVENT, changed).catch((err: unknown) => log(`could not publish ${MODELS_CHANGED_EVENT}: ${message(err)}`));
  });
  const creation = agentCreation();
  const deleteAgent =
    locations.workspace === null || copying === null
      ? null
      : createAgentDeletion({
          workspace: locations.workspace,
          home,
          roster,
          running: () => live.entries().map((entry) => entry.agent),
          sessions: async () => {
            await store.filled;
            return store.answer().summaries;
          },
          copy: (id) => copying.copyNow(id, true),
          trash: trashOf(env),
          removeLeftovers: leftovers,
          log,
        });

  const connection = stayConnected(
    { env, role: "backend" },
    {
      onConnect(connected) {
        host = connected;
        log(`connected to Pomade ${connected.welcome.pomadeVersion}`);
        titles.connect((tabId, title) => connected.agentTabs.setTitle(tabId, title));
        // A second click, or another window's, gets the first one's answer.
        const open = oneAtATime((id) =>
          openSession(
            id,
            {
              focus: (tabId) => connected.agentTabs.focus(tabId),
              resume: (params) => connected.agentTabs.resume(params),
              openAttached: (params) => connected.tabs.openAttached(params),
              activeProject: async () => (await connected.project.getActive()).id,
            },
            { sessions, live, roster, workspace: info.workspace, workspaceReal: info.workspaceReal, realPath, bringBack },
          ),
        );
        const api = createApi({ info, sessions, usage: store, live, tabs: bound, liveNow, crashes, realPath, roster, removeLeftovers: leftovers, deleteAgent, projects: projectReads(connected), open, bringBack, skills, limits, models, sessionSettings: settingsView, graphFolder, languageProjects, graphReads, graphMaps, reports, analysis, analysisRuns, analysisStarting, counting, now: options.now, gitKnowsProviders: () => gitKnowsProviders, creation });
        void serve(connected, api);
        if (leads !== null) followTerminalTheme(connected, leads.setTheme).catch((err: unknown) => log(`the theme is not followed for the agents: ${message(err)}`));
        archive?.connected(true);
        reported = NOBODY;
        reportWork();
        badge.connected((shown) => connected.strip.setBadge({ icon: LIVE_NOW_ICON, ...shown }));
        followPomade(
          connected,
          {
            setProjects: (projects) => sessions.setProjects(projects),
            bind: (sessionId, projectId) => sessions.bind(sessionId, projectId),
            listTabs: (list, whole) => {
              tabs.list(list);
              bound.list(list);
              titles.list(list);
              moves.listTabs(list, whole);
            },
            tabChanged: (tab, changes, session) => {
              tabs.changed(tab, changes.includes("closed"));
              bound.changed(tab, changes.includes("closed"));
              titles.changed(tab, changes, session);
              moves.tabChanged(tab, changes, session);
            },
            // The event first: it tells the session as its tab left it. Then the crash, so that the moves
            // find the session as this end leaves it.
            tabExited: (exited) => {
              events.tabExited(exited);
              crashes.tabExited(exited);
              moves.tabExited(exited);
            },
            runStarted: (payload) => runs.started(payload),
            runWaiting: (payload) => runs.waiting(payload),
            runFinished: (payload) => runs.finished(payload),
            appBackend: (payload) => running.backend(payload),
            providersListen: (listening) => running.heard(listening),
            ready: () => badge.ready(),
          },
          { workspace: locations.workspace, log },
        );
      },
      onDisconnect() {
        host = null;
        archive?.connected(false);
        badge.disconnected();
        // The moves first: tabs that go with the connection are no tabs the user closed.
        moves.drop();
        // Pomade's agents end with it; a Pomade that comes back lists its tabs again. Runner's run
        // finished and a provider's reports are not heard while the connection is down, so no run and no
        // provider's session is held across it.
        tabs.list([]);
        bound.list([]);
        titles.connect(null);
        runs.drop();
        running.drop();
        log("Pomade went away; reconnecting");
      },
      onRejected(reason) {
        log(`Pomade refused the connection: ${reason}`);
      },
    },
  );

  /** The agents the app runs itself for the analysis; `null` when Pomade gave the app no place for a keeper. */
  async function openLeads(workspace: string, database: AnalysisDatabase, service: AnalysisService): Promise<Leads | null> {
    const socketPath = env[POMADE_ENV.keeperSocket];
    const keyFile = env[POMADE_ENV.keyFile];
    const key = keyFile === undefined ? null : (await readFile(keyFile, "utf8").catch(() => null))?.trim();
    if (socketPath === undefined || key === undefined || key === null) {
      log("analysis: no agent can be started: Pomade named no socket or no key for the app's keeper");
      return null;
    }
    return createLeads({
      store: await openLeadStore(locations.stateDir, log),
      workspace,
      env,
      app: options.appName,
      appId,
      keeper: (listeners) => openKeeper({ ...options.keeper, socketPath, app: appId, key, logFile: join(locations.stateDir, KEEPER_LOG), log }, listeners),
      turns: createAgentTurns({ socketPath, app: appId, log }),
      shell: loginShell(env),
      live,
      runOf: (id, after) => {
        try {
          return ledRun(database, id, after);
        } catch (err) {
          log(`analysis: the run of session ${id} is not known: ${message(err)}`);
          return null;
        }
      },
      findSession: (lead, taken) =>
        sessions.allKnown().find(({ id, summary }) => !taken.has(id) && summary.agent === lead.agent && summary.startedAt !== null && summary.startedAt >= lead.startedAt && startsAnalysis(summary.firstMessage?.text) && !live.entries().some((entry) => entry.sessionId === id))?.id ?? null,
      answerOf: async (id) => {
        await sessions.reread(id);
        const session = sessions.known(id);
        return session === undefined ? "unknown" : session.summary.lastAnswer === null ? "none" : "answered";
      },
      bind: (id) => sessions.bind(id, WORKSPACE_PROJECT_ID),
      closed(id, { state }, blameless) {
        service.sessionEnded(id, blameless);
        events.runFinished(id, null);
        moves.runEnded(id, state);
      },
      changed() {
        service.recordsChanged();
        reportWork();
      },
      now: options.now,
      log,
    });
  }

  /** Pomade asks before a quit cuts them off. */
  function reportWork(): void {
    const agents = Array.from({ length: leads?.going() ?? 0 }, () => ({ place: { project: WORKSPACE_PROJECT_ID }, label: "analysis agent", labelMany: "analysis agents" }));
    if (JSON.stringify(agents) === reported) return;
    reported = JSON.stringify(agents);
    host?.work.report({ agents }).catch((err: unknown) => log(`could not tell Pomade who works: ${message(err)}`));
  }

  /** Whether Pomade quits, and does not only stop this backend: then its windows are gone, and what they answer with them. Without a connection nobody is known to come after this backend. */
  async function pomadeQuits(): Promise<boolean> {
    if (host === null) return true;
    const answer = host.project.list().then(
      () => false,
      () => true,
    );
    return Promise.race([answer, new Promise<boolean>((resolve) => setTimeout(() => resolve(true), QUIT_ANSWER_MS))]);
  }

  /** Serve the API on a new connection, then tell the agent providers to report. Which launch of
   *  Pomade it is comes first: `provider.agents` says who reported in it. */
  async function serve(connected: HostClient, api: ReturnType<typeof createApi>): Promise<void> {
    gitKnowsProviders = await knowsProviderSessions(connected);
    // The two came to Pomade together: one that knows such sessions also sends `app.backend`.
    running.toldOfStops(gitKnowsProviders);
    if (!gitKnowsProviders) log("this Pomade does not know of sessions agent providers run themselves; sessions.liveIn leaves them out");
    try {
      starts.launched((await connected.info()).startId);
    } catch (err) {
      log(`could not ask Pomade which launch this is: ${message(err)}`);
    }
    try {
      const { methods } = await connected.api.serve(api);
      log(`serving ${methods.join(", ")}`);
      await connected.events.publish(PROVIDER_READY_EVENT, {});
    } catch (err) {
      log(`could not serve the API: ${message(err)}`);
    }
  }

  /** Takes away what a removed agent left: its alias in the rc file, its project connections. */
  function leftovers(profile: AgentProfile): Promise<string[]> {
    // An orphan's profile is kept only in a workspace.
    if (locations.workspace === null) return Promise.resolve([]);
    const connected = host;
    return removeLeftovers(profile, {
      workspace: locations.workspace,
      home,
      rcFile: rcFileOf(env),
      projects: () =>
        connected === null
          ? null
          : { ...projectReads(connected), setVisibleAgents: async (projectId, visibleAgents) => void (await connected.project.setAgents({ projectId, visibleAgents })) },
      log,
    });
  }

  /** Creating agents needs the workspace and its profiles; the rc file and the shell come from the
   *  environment Pomade started the backend with. Projects are connected and progress published
   *  through whichever Pomade connection is up. */
  function agentCreation(): AgentCreationSource | null {
    if (locations.workspace === null || locations.dataDir === null || records === null) return null;
    const created = createAgentCreation({
      workspace: locations.workspace,
      dataDir: locations.dataDir,
      profiles: records.profiles,
      rosterIds: () => [...roster.answer().agents.map((a) => a.id), ...reports.agentIds(), ...roster.claimedFolders()],
      refreshRoster: () => roster.refresh(),
      connect: async (projectId, agent) => {
        if (host === null) throw new Error("Pomade is not connected");
        const { visibleAgents } = await host.project.getAgents({ projectId });
        if (visibleAgents.includes("*")) return "offers-all";
        if (!visibleAgents.includes(agent)) await host.project.setAgents({ projectId, visibleAgents: [...visibleAgents, agent] });
        return "connected";
      },
      cloneSource: (id) => {
        const facts = roster.agent(id);
        if (facts === undefined) return `${id} is not in the roster`;
        const { profile, orphan } = facts;
        if (profile.kind !== "folder" || profile.provider !== "claude") return `${id} is not a Claude Code folder agent: only those are cloned`;
        const folder = orphan ? null : resolveConfigDir(profile.configDir, home, locations.workspace);
        return folder === null ? `${id}’s config folder is gone` : { profile, folder };
      },
      launch: async (agent, projectId) => {
        if (host === null) throw new Error("Pomade is not connected");
        return (await host.agentTabs.launch({ agentId: agent, projectId })).tabId;
      },
      rcFile: rcFileOf(env),
      zsh: zshOf(env),
      log,
    });
    return {
      checkName: (name) => created.checkName(name),
      checkAlias: (agent, folder) => created.checkAlias(agent, folder),
      create: (params) =>
        created.create(params, (steps) => {
          const payload: RosterCreating = { createId: params.createId, steps };
          host?.events.publish(ROSTER_CREATING_EVENT, payload).catch((err: unknown) => log(`could not publish ${ROSTER_CREATING_EVENT}: ${message(err)}`));
        }),
    };
  }

  return {
    async stop() {
      if (leads !== null) await (leads.going() > 0 && (await pomadeQuits()) ? leads.quit() : leads.leave());
      analysisRuns?.stop();
      schedules?.stop();
      settingsView.stop();
      analysing.abort();
      await counting?.ended;
      await archive?.stop();
      unfollow?.();
      models.stop();
      codexModels.stop();
      limits.stop();
      modelSettings.stop();
      limitCalls.abort();
      runs.stop();
      moves.stop();
      running.stop();
      titles.stop();
      skills.stop();
      skillFolders.stop();
      badge.stop();
      liveNow.stop();
      await events.stop();
      connection.stop();
      sessions.stop();
      await crashes.stop();
      reports.stop();
      roster.stop();
      sessionSettings.stop();
      unfollowSettings?.();
      graphWatch.stop();
      graphReads.stop();
      unfollowMap();
      graphMaps.stop();
      graph.stop();
      await records?.stop();
      await copying?.stop();
      await store.stop();
      await removeRunRecord(locations.stateDir, pid);
      log("stopped");
    },
  };
}
