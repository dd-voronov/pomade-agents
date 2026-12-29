// The API the backend serves through Pomade's broker (HOST-API §4 `apps`): one handler per method
// in the manifest's `api`. The UI reaches it with `apps.call`, as other apps and Pomade do.
// Params are checked here; a malformed one is `invalid-params`.

import {
  AGENT_PROMPT_MAX,
  parseAgentTabsParams,
  PROVIDER_REPORT_AGENT_METHOD,
  PROVIDER_REPORT_SESSIONS_METHOD,
  SESSIONS_FOR_REPO_METHOD,
  SESSIONS_LIVE_IN_METHOD,
  type JsonValue,
  type ReportSessionsResult,
  type SessionsForRepoParams,
  type SessionsForRepoResult,
  type SessionsLiveInParams,
  type SessionsLiveInResult,
  SESSION_STATUSES,
} from "pomade-kit/protocol";
import { HostError, type ApiHandler } from "pomade-kit/sdk";

import { APP_INFO_METHOD, type AppInfo } from "../../shared/api.ts";
import { ANALYSIS_FACTS_METHOD, ANALYSIS_TEXT_METHOD, STREAMS, isStream, type PreparedTextParams } from "../../shared/analysis.ts";
import { LIVE_NOW_LIST_METHOD } from "../../shared/live-now.ts";
import { LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD } from "../../shared/limits.ts";
import { PROVIDER_AGENTS_METHOD } from "../../shared/providers.ts";
import {
  ROSTER_AGENTS_FOR_METHOD,
  ROSTER_AGENTS_METHOD,
  ROSTER_CHECK_ALIAS_METHOD,
  ROSTER_CHECK_NAME_METHOD,
  ROSTER_CONNECTIONS_METHOD,
  ROSTER_CREATE_METHOD,
  ROSTER_LAUNCH_SPEC_METHOD,
  ROSTER_LIST_METHOD,
  ROSTER_MEMORY_METHOD,
  ROSTER_PERMISSIONS_METHOD,
  ROSTER_PROJECTS_FOR_METHOD,
  type AliasCheck,
  type AgentProfile,
  type CreateAgentParams,
  type CreateAgentResult,
  ROSTER_UPDATE_PROFILE_METHOD,
  type LaunchSpec,
  type LaunchSpecParams,
  type NameVerdict,
  type RosterAgentsForResult,
  type RosterConnectionsAnswer,
  type RosterProjectsForResult,
  ROSTER_MODEL_CONFIG_METHOD,
  ROSTER_SET_MODEL_METHOD,
  ROSTER_UNCLAIMED_FOLDERS_METHOD,
  ROSTER_RELINK_METHOD,
  ROSTER_DELETE_METHOD,
  ROSTER_REMOVE_ORPHAN_METHOD,
  ROSTER_UNDO_RELINK_METHOD,
  PROFILE_TEXT_MAX,
  ROLE_MAX,
  TAG_MAX,
  TAGS_MAX,
  isRoleLine,
  isTagList,
  type RemoveOrphanResult,
  type UnclaimedFoldersAnswer,
} from "../../shared/roster.ts";
import {
  ACCOUNT_NAME_MAX,
  LEVELS,
  LEVEL_MODELS,
  MODELS_CHOOSE_METHOD,
  SETTINGS_MODEL_CHOICE_METHOD,
  SETTINGS_SET_ACCOUNT_METHOD,
  SETTINGS_SET_LEVEL_MODEL_METHOD,
  accountNameProblem,
  isLevel,
  isLevelModel,
  type ChooseParams,
  type SetAccountParams,
  type SetLevelModelParams,
} from "../../shared/model-choice.ts";
import { isEffortLevel, EFFORT_LEVELS } from "../../shared/model-choices.ts";
import type { ModelChange } from "../roster/model-config.ts";
import {
  SESSIONS_DISMISS_CRASH_METHOD,
  SESSIONS_FIND_METHOD,
  SESSIONS_GET_METHOD,
  SESSIONS_LAST_MESSAGE_METHOD,
  SESSIONS_LIST_METHOD,
  SESSIONS_MOVE_METHOD,
  SESSIONS_OF_TAB_METHOD,
  SESSIONS_OPEN_METHOD,
  SESSION_NAME_MAX,
  SESSIONS_RENAME_METHOD,
  SESSIONS_SET_KIND_METHOD,
  SESSIONS_SET_STATUS_METHOD,
  SESSION_NOTE_MAX,
  isSessionStatus,
  type Session,
  type SessionsFindParams,
  type SessionsFindResult,
  type SessionsGetResult,
  type SessionsLastMessageResult,
  type SessionsOfTabResult,
  type SessionsOpenResult,
  type SessionsSince,
  type SessionsUpdated,
} from "../../shared/sessions.ts";
import { SESSION_KINDS, isSessionKind } from "../../shared/session-kinds.ts";
import { SESSIONS_AGENT_COUNTS_METHOD, agentCounts, agentsWithSessions, providerCounts, type AgentCountsAnswer } from "../../shared/work-sessions.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD, type UsageByDayAnswer } from "../../shared/usage-by-day.ts";
import { NUMBERS_PERIODS, SESSIONS_NUMBERS_METHOD, isNumbersPeriod, type NumbersAnswer } from "../../shared/numbers.ts";
import { AnalysisError, type Analysis } from "../analysis/analysis.ts";
import type { Counting } from "../analysis/counting.ts";
import { numbersOf } from "../analysis/numbers.ts";
import type { AnalysisService } from "../analysis/runs/service.ts";
import type { GraphReads } from "../analysis/graph/page.ts";
import { analysisHandlers } from "./analysis-api.ts";
import { analysisStartingHandlers, type AnalysisStarting } from "./analysis-starting-api.ts";
import { graphHandlers } from "./graph-api.ts";
import { graphMapHandlers } from "./graph-map-api.ts";
import { suggestionHandlers } from "./suggestions-api.ts";
import type { RealPath } from "../core/real-paths.ts";
import { ROSTER_OPTIONS_METHOD, type StartOptions } from "../../shared/start-options.ts";
import type { Limits } from "../limits/limits.ts";
import type { Models } from "../limits/models.ts";
import type { BoundTabs } from "../sessions/bound-tabs.ts";
import { agentsFor, connectionsOf, projectsFor, type ProjectReads } from "../roster/connections.ts";
import { launchSpec } from "../roster/launch-spec.ts";
import { checkProfileEdit } from "../roster/profile-edit.ts";
import { enabledModes, resolveConfigDir, type Roster } from "../roster/roster.ts";
import { liveSessions, repoSessions } from "../sessions/for-git.ts";
import { foundSessions } from "../sessions/for-runner.ts";
import type { Crashes } from "../sessions/crashes.ts";
import type { LiveNow } from "../sessions/live-now.ts";
import type { LiveState } from "../sessions/live-state.ts";
import type { Reports } from "../sessions/reports.ts";
import type { SessionData } from "../sessions/session-data.ts";
import { SETTINGS_SET_SKILL_FOLDERS_METHOD, SKILLS_CATALOG_METHOD, SKILLS_LINK_METHOD, SKILLS_UNLINK_METHOD } from "../../shared/skills.ts";
import {
  SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_SESSIONS_METHOD,
  SETTINGS_SET_ARCHIVE_METHOD,
  SETTINGS_SET_WATCH_METHOD,
  WATCH_CHOICES,
  isWatchChoice,
} from "../../shared/session-settings.ts";
import { SETTINGS_LANGUAGE_METHOD, SETTINGS_SET_LANGUAGE_METHOD } from "../../shared/language.ts";
import type { LanguageProjects } from "../settings/language-projects.ts";
import { SETTINGS_GRAPH_METHOD, SETTINGS_SET_GRAPH_FOLDER_METHOD } from "../../shared/graph-settings.ts";
import type { GraphMaps } from "../analysis/graph/map/map.ts";
import type { GraphFolderSetting } from "../settings/graph-folder.ts";
import type { SessionSettingsService } from "../settings/session-settings-view.ts";
import type { SessionStore } from "../stores/session-store.ts";
import { calendarIn, costSince, daysSpentSince, usageByDay, type Calendar } from "../stores/timeline.ts";
import type { SkillsCatalogService } from "../roster/skills-catalog.ts";

export interface ApiSources {
  info: AppInfo;
  sessions: Pick<SessionData, "answer" | "list" | "get" | "known" | "changeStatus" | "setKind" | "rename" | "moveToProject">;
  /** When each session spent its tokens (`timeline.ts`). */
  usage: Pick<SessionStore, "spendingOf">;
  live: Pick<LiveState, "entries">;
  /** The agent tabs Pomade lists and the session each names (`bound-tabs.ts`). */
  tabs: Pick<BoundTabs, "ofTab">;
  liveNow: Pick<LiveNow, "answer">;
  /** The sessions whose agent crashed (`crashes.ts`). */
  crashes: Pick<Crashes, "dismiss">;
  realPath: RealPath;
  roster: Pick<Roster, "answer" | "list" | "agent" | "updateProfile" | "permissions" | "memory" | "modelConfig" | "setModel" | "unclaimedFolders" | "relink" | "removeOrphan" | "undoRelink">;
  /** Takes away what a removed agent left outside its profile; answers what could not be (`remove-agent.ts`). */
  removeLeftovers: (profile: AgentProfile) => Promise<string[]>;
  /** Deletes a folder agent, its sessions kept (`delete-agent.ts`); `null` when no workspace is open. */
  deleteAgent: ((id: string) => Promise<string[]>) | null;
  /** Pomade's projects, through the connection the API is served on. */
  projects: ProjectReads;
  /** Open / Resume the session, through the connection the API is served on (`open.ts`). */
  open: (id: string) => Promise<SessionsOpenResult>;
  /** Puts a session's files back where its agent looks for them, when they are gone (`bring-back.ts`). */
  bringBack: (id: string) => Promise<void>;
  /** The skill folders and the skills catalog (`skills-catalog.ts`). */
  skills: Pick<SkillsCatalogService, "read" | "setFolders" | "link" | "unlink">;
  /** What each account has used (`limits.ts`): read in the background, never waited for. */
  limits: Pick<Limits, "answer" | "refresh">;
  /** Choosing a model, and the settings it follows (`models.ts`). */
  models: Pick<Models, "choose" | "options" | "settings" | "setAccount" | "setLevelModel">;
  /** What is watched, the folders the user added and the archive (`session-settings-view.ts`). */
  sessionSettings: Pick<SessionSettingsService, "read" | "setWatch" | "addFolder" | "removeFolder" | "setArchive">;
  /** The knowledge graph's folder (`graph-folder.ts`). */
  graphFolder: Pick<GraphFolderSetting, "read" | "set">;
  /** The projects the language stream is switched off for (`language-projects.ts`). */
  languageProjects: Pick<LanguageProjects, "read" | "set">;
  /** The knowledge graph looked through (`page.ts`). */
  graphReads: Pick<GraphReads, "lately" | "search" | "node">;
  /** The map of the knowledge graph, and its settings (`map/map.ts`). */
  graphMaps: Omit<GraphMaps, "stop">;
  /** What agent providers report, and what is kept of it (`reports.ts`). */
  reports: Pick<Reports, "reportAgent" | "reportSessions" | "agents">;
  /** The prepared text and the facts of a session (`analysis.ts`); `null`: no workspace is open, so there are no copies. */
  analysis: Analysis | null;
  /** The facts of many sessions, counted in the background (`counting.ts`); `null` as `analysis`. */
  counting: Pick<Counting, "of" | "failed"> | null;
  now: () => Date;
  /** The runs of the analysis and what came of them; `null` as `analysis`. */
  analysisRuns: AnalysisService | null;
  /** How an analysis is started; `null` when no workspace is open. */
  analysisStarting: AnalysisStarting | null;
  /** Whether the connected Pomade takes a session an agent provider runs in `sessions.liveIn`'s answer. */
  gitKnowsProviders: () => boolean;
  /** Creating agents (`create-agent.ts`), its progress published as `roster.creating`; absent or
   *  `null` when no profiles are kept (no workspace open). */
  creation?: AgentCreationSource | null;
}

/** What the creation methods are answered from. */
export interface AgentCreationSource {
  checkName(name: string): Promise<NameVerdict>;
  create(params: CreateAgentParams): Promise<CreateAgentResult>;
  checkAlias(agent: string, folder: string): Promise<AliasCheck>;
}

type Params = Record<string, unknown>;

function paramsOf(params: unknown): Params {
  if (typeof params !== "object" || params === null || Array.isArray(params)) throw new HostError("invalid-params", "params must be an object");
  return params as Params;
}

/** `since` from `sessions.list` params; anything malformed reads as none (a full answer). */
function sinceOf(params: unknown): SessionsSince | undefined {
  if (typeof params !== "object" || params === null) return undefined;
  const since = (params as Params).since;
  if (typeof since !== "object" || since === null) return undefined;
  const { epoch, revision } = since as Params;
  return typeof epoch === "string" && typeof revision === "number" && Number.isInteger(revision) && revision >= 0
    ? { epoch, revision }
    : undefined;
}

function idOf(value: unknown, key: string): string {
  if (typeof value !== "string" || value === "") throw new HostError("invalid-params", `"${key}" must be a session id`);
  return value;
}

/** A one-line text of at most `max` characters (trimmed), or `null`. */
function textOf(params: Params, key: string, max: number): string | null {
  const value = params[key];
  if (value === null) return null;
  if (typeof value !== "string" || /[\r\n]/.test(value) || value.trim().length > max) {
    throw new HostError("invalid-params", `"${key}" must be one line of at most ${max} characters, or null`);
  }
  return value;
}

/** `{ folder }` of the sessions contract: an absolute folder. */
function folderOf(params: Params): string {
  const { folder } = params;
  if (typeof folder !== "string" || !folder.startsWith("/") || /[\r\n\0]/.test(folder)) throw new HostError("invalid-params", '"folder" must be an absolute folder');
  return folder;
}

function forRepoParams(raw: unknown): SessionsForRepoParams {
  const params = paramsOf(raw);
  const { branch } = params;
  if (branch !== undefined && (typeof branch !== "string" || branch.trim() === "")) throw new HostError("invalid-params", '"branch" must be a branch name');
  return branch === undefined ? { folder: folderOf(params) } : { folder: folderOf(params), branch };
}

function liveInParams(raw: unknown): SessionsLiveInParams {
  return { folder: folderOf(paramsOf(raw)) };
}

/** An ISO 8601 date and time. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function timeOf(params: Params, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || !ISO_TIME.test(value) || Number.isNaN(Date.parse(value))) throw new HostError("invalid-params", `"${key}" must be an ISO 8601 time`);
  return value;
}

function findParams(raw: unknown): SessionsFindParams {
  const params = paramsOf(raw);
  const { cwd, agent } = params;
  if (typeof cwd !== "string" || !cwd.startsWith("/") || /[\r\n\0]/.test(cwd)) throw new HostError("invalid-params", '"cwd" must be an absolute folder');
  const startedFrom = timeOf(params, "startedFrom");
  const startedTo = timeOf(params, "startedTo");
  if (Date.parse(startedFrom) > Date.parse(startedTo)) throw new HostError("invalid-params", '"startedFrom" must not be after "startedTo"');
  if (agent !== undefined && (typeof agent !== "string" || agent === "")) throw new HostError("invalid-params", '"agent" must be a roster id');
  return agent === undefined ? { cwd, startedFrom, startedTo } : { cwd, startedFrom, startedTo, agent };
}

/** `sessions.usageByDay`'s ids, each once, and its zone's calendar. */
function usageByDayParams(raw: unknown): { ids: string[]; calendar: Calendar } {
  const { ids, timeZone } = paramsOf(raw);
  if (!Array.isArray(ids) || ids.length === 0) throw new HostError("invalid-params", '"ids" must be a non-empty list of session ids');
  return { ids: [...new Set(ids.map((id) => idOf(id, "ids")))], calendar: calendarOf(timeZone) };
}

function calendarOf(timeZone: unknown): Calendar {
  try {
    if (typeof timeZone === "string") return calendarIn(timeZone);
  } catch {
    // No such zone.
  }
  throw new HostError("invalid-params", '"timeZone" must be an IANA time zone');
}

/** A provider's session id: what `--resume` and `codex resume` take. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nameOf(params: Params, key: string, what: string): string {
  const value = params[key];
  if (typeof value !== "string" || value === "") throw new HostError("invalid-params", `"${key}" must be ${what}`);
  return value;
}

function launchSpecParams(raw: unknown): LaunchSpecParams {
  const params = paramsOf(raw);
  const out: LaunchSpecParams = { agent: nameOf(params, "agent", "a roster id"), mode: nameOf(params, "mode", "a mode id") };
  const { resume, sessionId, model, effort, prompt } = params;
  if (resume !== undefined) {
    if (typeof resume !== "string" || !SESSION_ID.test(resume)) throw new HostError("invalid-params", '"resume" must be a session id');
    out.resume = resume;
  }
  if (sessionId !== undefined) {
    if (typeof sessionId !== "string" || !UUID.test(sessionId)) throw new HostError("invalid-params", '"sessionId" must be a UUID');
    if (out.resume !== undefined) throw new HostError("invalid-params", '"resume" and "sessionId" cannot go together');
    out.sessionId = sessionId;
  }
  // The rule for a model and an effort is the kit's, the one `agentTabs.launch` applies.
  const start = parseAgentTabsParams("agentTabs.launch", { agentId: out.agent, model, effort });
  if (!start.ok) throw new HostError(start.error.code, start.error.message);
  if (start.params.model !== undefined) out.model = start.params.model;
  if (start.params.effort !== undefined) out.effort = start.params.effort;
  if (prompt !== undefined) {
    if (typeof prompt !== "string" || prompt.trim() === "" || prompt.length > AGENT_PROMPT_MAX || prompt.includes("\0")) {
      throw new HostError("invalid-params", `"prompt" must be a non-empty text of at most ${AGENT_PROMPT_MAX} characters`);
    }
    out.prompt = prompt;
  }
  return out;
}

/** The longest text `roster.checkName` looks at: anything longer is refused by its rules anyway. */
const NAME_PARAM_MAX = 256;
const PROJECTS_MAX = 200;

function checkNameParams(raw: unknown): string {
  const { name } = paramsOf(raw);
  if (typeof name !== "string" || name.length > NAME_PARAM_MAX) throw new HostError("invalid-params", `"name" must be a text of at most ${NAME_PARAM_MAX} characters`);
  return name;
}

function createParams(raw: unknown): CreateAgentParams {
  const params = paramsOf(raw);
  const { name, role, tags, projects, createId } = params;
  if (typeof name !== "string" || name.length > NAME_PARAM_MAX) throw new HostError("invalid-params", `"name" must be a text of at most ${NAME_PARAM_MAX} characters`);
  if (!isRoleLine(role)) throw new HostError("invalid-params", `"role" must be one line of at most ${ROLE_MAX} characters`);
  if (!isTagList(tags)) {
    throw new HostError("invalid-params", `"tags" must be a list of at most ${TAGS_MAX} tags, each one line of at most ${TAG_MAX} characters`);
  }
  if (!Array.isArray(projects) || projects.length > PROJECTS_MAX || !projects.every((p) => typeof p === "string" && p !== "")) {
    throw new HostError("invalid-params", '"projects" must be a list of project ids');
  }
  if (typeof createId !== "string" || createId === "" || createId.length > 128) throw new HostError("invalid-params", '"createId" must be an id');
  const { clone } = params;
  if (clone !== undefined && (typeof clone !== "string" || clone === "" || clone.length > NAME_PARAM_MAX)) throw new HostError("invalid-params", '"clone" must be a roster id');
  return { name, role: role.trim(), tags: [...new Set(tags.map((t) => t.trim()))], projects: projects as string[], createId, ...(clone === undefined ? {} : { clone }) };
}

/** The longest model name `roster.setModel` takes. */
const MODEL_MAX = 128;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]*$/;

/** `roster.setModel`'s change: `model` a model name or `null`, `effort` one of the effort levels or `null`, at least one given. */
function modelChangeOf(params: Params): ModelChange {
  const { model, effort } = params;
  const change: ModelChange = {};
  if (model !== undefined) {
    if (model !== null && (typeof model !== "string" || model.length > MODEL_MAX || !MODEL_NAME.test(model))) {
      throw new HostError("invalid-params", `"model" must be a model name of at most ${MODEL_MAX} characters, or null`);
    }
    change.model = model;
  }
  if (effort !== undefined) {
    if (effort !== null && !isEffortLevel(effort)) throw new HostError("invalid-params", `"effort" must be one of ${EFFORT_LEVELS.join(", ")}, or null`);
    change.effort = effort;
  }
  if (change.model === undefined && change.effort === undefined) throw new HostError("invalid-params", 'give "model", "effort" or both');
  return change;
}

function chooseParams(raw: unknown): ChooseParams {
  const params = paramsOf(raw);
  const { level, agents, model } = params;
  const out: ChooseParams = {};
  if (params.project !== undefined) out.project = nameOf(params, "project", "a project id");
  if (level !== undefined) {
    if (!isLevel(level)) throw new HostError("invalid-params", `"level" must be one of ${LEVELS.join(", ")}`);
    out.level = level;
  }
  if (agents !== undefined) {
    if (!Array.isArray(agents) || agents.length === 0 || !agents.every((id) => typeof id === "string" && id !== "")) {
      throw new HostError("invalid-params", '"agents" must be a non-empty list of roster ids');
    }
    out.agents = agents as string[];
  }
  if (model !== undefined) {
    if (typeof model !== "string" || model.length > MODEL_MAX || !MODEL_NAME.test(model)) throw new HostError("invalid-params", `"model" must be a model name of at most ${MODEL_MAX} characters`);
    out.model = model;
  }
  return out;
}

function setAccountParams(raw: unknown): SetAccountParams {
  const params = paramsOf(raw);
  const { name, automatic } = params;
  const out: SetAccountParams = { account: nameOf(params, "account", "an account id") };
  if (name !== undefined) {
    if (name !== null && typeof name !== "string") throw new HostError("invalid-params", `"name" must be one line of at most ${ACCOUNT_NAME_MAX} characters, or null`);
    const problem = name === null ? null : accountNameProblem(name.trim());
    if (problem !== null) throw new HostError("invalid-params", problem);
    out.name = name;
  }
  if (automatic !== undefined) {
    if (typeof automatic !== "boolean") throw new HostError("invalid-params", '"automatic" must be true or false');
    out.automatic = automatic;
  }
  if (name === undefined && automatic === undefined) throw new HostError("invalid-params", 'give "name", "automatic" or both');
  return out;
}

function setLevelModelParams(raw: unknown): SetLevelModelParams {
  const { level, model } = paramsOf(raw);
  if (!isLevel(level)) throw new HostError("invalid-params", `"level" must be one of ${LEVELS.join(", ")}`);
  if (!isLevelModel(model)) throw new HostError("invalid-params", `"model" must be one of ${LEVEL_MODELS.join(", ")}`);
  return { level, model };
}

const FOLDER_MAX = 4096;

function typedFolder(params: Params, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || value.trim() === "" || value.length > FOLDER_MAX) throw new HostError("invalid-params", `"${key}" must be a folder's path of at most ${FOLDER_MAX} characters`);
  return value;
}

function preparedTextParams(raw: unknown): PreparedTextParams {
  const params = paramsOf(raw);
  const { stream, from } = params;
  const out: PreparedTextParams = { id: idOf(params.id, "id") };
  if (stream !== undefined) {
    if (!isStream(stream)) throw new HostError("invalid-params", `"stream" must be one of ${STREAMS.join(", ")}`);
    out.stream = stream;
  }
  if (from !== undefined) {
    if (typeof from !== "number" || !Number.isSafeInteger(from) || from < 0) throw new HostError("invalid-params", '"from" must be the number of a line');
    out.from = from;
  }
  return out;
}

/** The kit's contract shapes are interfaces, which TypeScript does not take for JSON values; they hold only JSON. */
const json = (value: SessionsForRepoResult | SessionsLiveInResult | ReportSessionsResult): JsonValue => value as unknown as JsonValue;

export function createApi({ info, sessions, usage, live, tabs, liveNow, crashes, realPath, roster, removeLeftovers, deleteAgent, projects, open, bringBack, skills, limits, models, sessionSettings, graphFolder, languageProjects, graphReads, graphMaps, reports, analysis, analysisRuns, analysisStarting, counting, now, gitKnowsProviders, creation }: ApiSources): Record<string, ApiHandler> {
  const updated = async (changed: Promise<SessionsUpdated["sessions"]>): Promise<SessionsUpdated> => ({ sessions: await changed });
  /** The session `{ id }` names; `not-found` when no transcript of it is known. */
  const sessionOf = (raw: unknown): Session => {
    const id = idOf(paramsOf(raw).id, "id");
    const session = sessions.get(id);
    if (session === undefined) throw new HostError("not-found", `No session ${JSON.stringify(id)}`);
    return session;
  };
  /** The ~$ a session and its sub-agents spent from `from` on; its transcript may have gone since it was listed. */
  const spentSince = (session: Session, from: number): number | null => {
    const spending = usage.spendingOf(session.summary.transcript);
    return spending === null ? null : costSince(spending, from);
  };
  /** The days of `calendar` a session and its sub-agents spent anything on, from `from` on. */
  const daysSpent = (calendar: Calendar) => (session: Session, from: number): Iterable<string> => {
    const spending = usage.spendingOf(session.summary.transcript);
    return spending === null ? [] : daysSpentSince(spending, from, calendar);
  };
  /** The agent `{ agent }` names, when the roster answers for it and it is not an orphan. */
  const agentOf = (id: string): NonNullable<ReturnType<Roster["agent"]>> => {
    const agent = roster.agent(id);
    if (agent === undefined || agent.orphan) throw new HostError("not-found", `No agent ${JSON.stringify(id)} in the roster`);
    return agent;
  };
  const idsOf = (ids: unknown): string[] => {
    if (!Array.isArray(ids) || ids.length === 0) throw new HostError("invalid-params", '"ids" must be a non-empty list of session ids');
    return [...new Set(ids.map((id) => idOf(id, "ids")))];
  };
  const listedIds = (): string[] => roster.list().map((a) => a.id);
  const creating = (): AgentCreationSource => {
    if (creation === undefined || creation === null) throw new HostError("not-ready", "No agent profiles are kept (no workspace is open), so agents cannot be created");
    return creation;
  };
  /** What `work` makes of a session's copy; an id neither the stores nor the copies know is `not-found`. */
  const analysed = async <T>(id: string, work: (from: Analysis) => Promise<T>): Promise<T> => {
    if (analysis === null) throw new HostError("not-ready", "No workspace is open, so there are no copies of sessions to analyze");
    try {
      return await work(analysis);
    } catch (err) {
      if (!(err instanceof AnalysisError)) throw err;
      if (err.code === "bad-from") throw new HostError("invalid-params", err.message);
      throw sessions.known(id) === undefined ? new HostError("not-found", `No session ${JSON.stringify(id)}`) : new HostError("not-ready", err.message);
    }
  };
  return {
    [APP_INFO_METHOD]: () => ({ ...info }),
    [SESSIONS_LIST_METHOD]: (params) => sessions.answer(sinceOf(params)),
    [SESSIONS_SET_STATUS_METHOD]: (raw) => {
      const params = paramsOf(raw);
      const { status } = params;
      const unique = idsOf(params.ids);
      if (!isSessionStatus(status)) throw new HostError("invalid-params", `"status" must be one of ${SESSION_STATUSES.join(", ")}`);
      const note = params.note === undefined ? undefined : textOf(params, "note", SESSION_NOTE_MAX);
      return updated(sessions.changeStatus(unique, status, note));
    },
    [SESSIONS_SET_KIND_METHOD]: (raw) => {
      const { ids, kind } = paramsOf(raw);
      if (kind !== null && !isSessionKind(kind)) throw new HostError("invalid-params", `"kind" must be one of ${SESSION_KINDS.join(", ")}, or null`);
      return updated(sessions.setKind(idsOf(ids), kind));
    },
    [SESSIONS_RENAME_METHOD]: (raw) => {
      const params = paramsOf(raw);
      return updated(sessions.rename(idOf(params.id, "id"), textOf(params, "name", SESSION_NAME_MAX)).then((s) => [s]));
    },
    [SESSIONS_MOVE_METHOD]: (raw) => {
      const params = paramsOf(raw);
      const { project } = params;
      if (project !== null && (typeof project !== "string" || project === "")) {
        throw new HostError("invalid-params", '"project" must be a project id, "__workspace__", or null');
      }
      return updated(sessions.moveToProject(idOf(params.id, "id"), project).then((s) => [s]));
    },
    [SESSIONS_FOR_REPO_METHOD]: async (raw) => json({ sessions: await repoSessions(sessions.list(), forRepoParams(raw), realPath) }),
    [SESSIONS_LIVE_IN_METHOD]: async (raw) => json(await liveSessions(live.entries(), liveInParams(raw), realPath, { providers: gitKnowsProviders() })),
    [SESSIONS_GET_METHOD]: (raw): SessionsGetResult => ({ session: sessionOf(raw) }),
    [SESSIONS_LAST_MESSAGE_METHOD]: (raw): SessionsLastMessageResult => ({ message: sessionOf(raw).summary.lastAnswer }),
    [SESSIONS_FIND_METHOD]: async (raw): Promise<SessionsFindResult> => ({ sessions: await foundSessions(sessions.list(), findParams(raw), realPath) }),
    [SESSIONS_OPEN_METHOD]: (raw) => open(idOf(paramsOf(raw).id, "id")),
    [SESSIONS_DISMISS_CRASH_METHOD]: async (raw): Promise<SessionsUpdated> => {
      const { id } = sessionOf(raw);
      await crashes.dismiss(id);
      // The crash may be all it was listed for.
      const session = sessions.get(id);
      return { sessions: session === undefined ? [] : [session] };
    },
    [LIVE_NOW_LIST_METHOD]: () => liveNow.answer(),
    [ROSTER_LIST_METHOD]: () => ({ agents: roster.list() }) as unknown as JsonValue,
    [ROSTER_LAUNCH_SPEC_METHOD]: async (raw): Promise<LaunchSpec> => {
      const params = launchSpecParams(raw);
      const { profile } = agentOf(params.agent);
      const built = launchSpec({ command: profile.command, provider: profile.provider, modes: enabledModes(profile) }, params);
      if (!built.ok) throw new HostError("invalid-params", built.problem);
      // Whoever asks for the line of a resume runs it next.
      if (params.resume !== undefined) await bringBack(params.resume);
      return built.spec;
    },
    [ROSTER_PROJECTS_FOR_METHOD]: async (raw): Promise<RosterProjectsForResult> => {
      const agent = nameOf(paramsOf(raw), "agent", "a roster id");
      if (roster.agent(agent) === undefined) throw new HostError("not-found", `No agent ${JSON.stringify(agent)} in the roster`);
      return { projects: await projectsFor(agent, listedIds(), projects) };
    },
    [ROSTER_AGENTS_FOR_METHOD]: async (raw): Promise<RosterAgentsForResult> => ({
      agents: await agentsFor(nameOf(paramsOf(raw), "project", "a project id"), listedIds(), projects),
    }),
    [ROSTER_OPTIONS_METHOD]: async (raw): Promise<StartOptions> => {
      const params = paramsOf(raw);
      if (params.project === undefined) return models.options(null, listedIds());
      const project = nameOf(params, "project", "a project id");
      return models.options(project, await agentsFor(project, listedIds(), projects));
    },
    [ROSTER_AGENTS_METHOD]: () => roster.answer(),
    [SESSIONS_OF_TAB_METHOD]: (raw): SessionsOfTabResult => {
      const tabId = paramsOf(raw).tabId;
      if (typeof tabId !== "string" || tabId === "") throw new HostError("invalid-params", '"tabId" must be a tab id');
      const tab = tabs.ofTab(tabId);
      if (tab === null) return { agentTab: false, session: null };
      return { agentTab: true, session: tab.sessionId === null ? null : (sessions.get(tab.sessionId) ?? null) };
    },
    [SESSIONS_AGENT_COUNTS_METHOD]: (raw): AgentCountsAnswer => {
      const params = paramsOf(raw);
      const windows = { weekFrom: timeOf(params, "weekFrom"), projectsFrom: timeOf(params, "projectsFrom") };
      const calendar = params.timeZone === undefined ? null : calendarOf(params.timeZone);
      const { epoch, revision, indexing, sessions: all } = sessions.answer();
      const providers = calendar === null ? [] : providerCounts(all, windows.weekFrom, spentSince, daysSpent(calendar));
      return { epoch, revision, indexing, agents: agentCounts(all, windows, spentSince), providers, withSessions: agentsWithSessions(all) };
    },
    [SESSIONS_USAGE_BY_DAY_METHOD]: (raw): UsageByDayAnswer => {
      const { ids, calendar } = usageByDayParams(raw);
      return {
        sessions: ids.flatMap((id) => {
          const session = sessions.get(id);
          const spending = session === undefined ? null : usage.spendingOf(session.summary.transcript);
          return spending === null ? [] : [{ id, ...usageByDay(spending, calendar) }];
        }),
      };
    },
    [SESSIONS_NUMBERS_METHOD]: (raw): NumbersAnswer => {
      const params = paramsOf(raw);
      const { period } = params;
      if (!isNumbersPeriod(period)) throw new HostError("invalid-params", `"period" must be one of ${NUMBERS_PERIODS.join(", ")}`);
      const scope = params.project === undefined ? { period } : { period, project: nameOf(params, "project", 'a project id, or "__workspace__"') };
      return numbersOf({ sessions: sessions.answer(), spendingOf: (transcript) => usage.spendingOf(transcript), counting, now: now() }, scope, calendarOf(params.timeZone));
    },
    [SKILLS_CATALOG_METHOD]: () => skills.read(),
    [SETTINGS_SET_SKILL_FOLDERS_METHOD]: (raw) => {
      const { folders } = paramsOf(raw);
      if (!Array.isArray(folders) || !folders.every((f) => typeof f === "string")) throw new HostError("invalid-params", '"folders" must be a list of workspace-relative folders');
      return skills.setFolders(folders as string[]);
    },
    [ROSTER_CHECK_NAME_METHOD]: (raw) => creating().checkName(checkNameParams(raw)),
    [ROSTER_CREATE_METHOD]: (raw) => creating().create(createParams(raw)),
    [ROSTER_CHECK_ALIAS_METHOD]: (raw) => {
      const agent = nameOf(paramsOf(raw), "agent", "a roster id");
      const facts = roster.agent(agent);
      const folder = facts === undefined || facts.orphan || facts.profile.kind !== "folder" ? null : resolveConfigDir(facts.profile.configDir, null, info.workspace);
      if (folder === null) throw new HostError("not-found", `No folder agent ${JSON.stringify(agent)} in the roster`);
      return creating().checkAlias(agent, folder);
    },
    [ROSTER_UPDATE_PROFILE_METHOD]: async (raw) => {
      const params = paramsOf(raw);
      const checked = checkProfileEdit(params.role, params.tags, params.modes, params.hidden);
      if (!checked.ok) throw new HostError("invalid-params", checked.problem);
      return { profile: await roster.updateProfile(nameOf(params, "agent", "a roster id"), checked.edit) } as unknown as JsonValue;
    },
    [ROSTER_PERMISSIONS_METHOD]: async (raw) => (await roster.permissions(nameOf(paramsOf(raw), "agent", "a roster id"))) as unknown as JsonValue,
    [ROSTER_MEMORY_METHOD]: async (raw) => (await roster.memory(nameOf(paramsOf(raw), "agent", "a roster id"))) as unknown as JsonValue,
    [ROSTER_MODEL_CONFIG_METHOD]: async (raw) => (await roster.modelConfig(nameOf(paramsOf(raw), "agent", "a roster id"))) as unknown as JsonValue,
    [ROSTER_SET_MODEL_METHOD]: async (raw) => {
      const params = paramsOf(raw);
      const agent = nameOf(params, "agent", "a roster id");
      return (await roster.setModel(agent, modelChangeOf(params))) as unknown as JsonValue;
    },
    [SKILLS_LINK_METHOD]: (raw) => {
      const params = paramsOf(raw);
      return skills.link(nameOf(params, "agent", "a roster id"), nameOf(params, "name", "an entry name of skills/"), nameOf(params, "target", "a skill's folder, workspace-relative or absolute"));
    },
    [SKILLS_UNLINK_METHOD]: (raw) => {
      const params = paramsOf(raw);
      return skills.unlink(nameOf(params, "agent", "a roster id"), nameOf(params, "name", "an entry name of skills/"));
    },
    [ROSTER_CONNECTIONS_METHOD]: async (): Promise<RosterConnectionsAnswer> => {
      const { agents, profilesOff } = roster.answer();
      const ids = agents.filter((entry) => roster.agent(entry.id)?.orphan === false).map((entry) => entry.id);
      // With no workspace open there is no project for an agent to be connected to.
      return { connections: profilesOff === null ? await connectionsOf(ids, projects) : ids.map((agent) => ({ agent, projects: [] })) };
    },
    [ROSTER_UNCLAIMED_FOLDERS_METHOD]: async (): Promise<UnclaimedFoldersAnswer> => ({ folders: await roster.unclaimedFolders() }),
    [ROSTER_RELINK_METHOD]: async (raw) => {
      const params = paramsOf(raw);
      const agent = nameOf(params, "agent", "a roster id");
      return (await roster.relink(agent, nameOf(params, "folder", "an agent folder's name"))) as unknown as JsonValue;
    },
    [ROSTER_REMOVE_ORPHAN_METHOD]: async (raw): Promise<RemoveOrphanResult> => {
      const agent = nameOf(paramsOf(raw), "agent", "a roster id");
      return { agent, left: await removeLeftovers(await roster.removeOrphan(agent)) };
    },
    [ROSTER_DELETE_METHOD]: async (raw): Promise<RemoveOrphanResult> => {
      const agent = nameOf(paramsOf(raw), "agent", "a roster id");
      if (deleteAgent === null) throw new HostError("not-ready", "No workspace is open.");
      return { agent, left: await deleteAgent(agent) };
    },
    [ROSTER_UNDO_RELINK_METHOD]: async (raw) => {
      const params = paramsOf(raw);
      const { profileText, agentText } = params;
      if (profileText !== null && (typeof profileText !== "string" || profileText.length > PROFILE_TEXT_MAX)) {
        throw new HostError("invalid-params", `"profileText" must be the removed profile's text, at most ${PROFILE_TEXT_MAX} characters, or null`);
      }
      if (typeof agentText !== "string" || agentText === "" || agentText.length > PROFILE_TEXT_MAX) {
        throw new HostError("invalid-params", `"agentText" must be the agent's profile text before the re-link, at most ${PROFILE_TEXT_MAX} characters`);
      }
      const undo = { agent: nameOf(params, "agent", "a roster id"), agentText, folder: nameOf(params, "folder", "an agent folder's name"), profileText };
      return { profile: await roster.undoRelink(undo) } as unknown as JsonValue;
    },
    [LIMITS_LIST_METHOD]: () => limits.answer(),
    [LIMITS_REFRESH_METHOD]: () => limits.refresh(),
    [MODELS_CHOOSE_METHOD]: (raw) => {
      const params = chooseParams(raw);
      return params.project === undefined ? models.choose(params) : agentsFor(params.project, listedIds(), projects).then((offered) => models.choose(params, offered));
    },
    [SETTINGS_MODEL_CHOICE_METHOD]: () => models.settings(),
    [SETTINGS_SET_ACCOUNT_METHOD]: (raw) => models.setAccount(setAccountParams(raw)),
    [SETTINGS_SET_LEVEL_MODEL_METHOD]: (raw) => models.setLevelModel(setLevelModelParams(raw)),
    [SETTINGS_SESSIONS_METHOD]: () => sessionSettings.read(),
    [SETTINGS_SET_WATCH_METHOD]: (raw) => {
      const { watch } = paramsOf(raw);
      if (!isWatchChoice(watch)) throw new HostError("invalid-params", `"watch" must be one of ${WATCH_CHOICES.join(", ")}`);
      return sessionSettings.setWatch(watch);
    },
    [SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD]: (raw) => sessionSettings.addFolder(typedFolder(paramsOf(raw), "folder")),
    [SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD]: (raw) => sessionSettings.removeFolder(typedFolder(paramsOf(raw), "path")),
    [SETTINGS_SET_ARCHIVE_METHOD]: (raw) => {
      const { on } = paramsOf(raw);
      if (typeof on !== "boolean") throw new HostError("invalid-params", '"on" must be true or false');
      return sessionSettings.setArchive(on);
    },
    [SETTINGS_GRAPH_METHOD]: () => graphFolder.read(),
    [SETTINGS_SET_GRAPH_FOLDER_METHOD]: (raw) => {
      const params = paramsOf(raw);
      return graphFolder.set(params.folder === null ? null : typedFolder(params, "folder"));
    },
    [SETTINGS_LANGUAGE_METHOD]: () => languageProjects.read(),
    [SETTINGS_SET_LANGUAGE_METHOD]: (raw) => {
      const { project, on } = paramsOf(raw);
      if (typeof on !== "boolean") throw new HostError("invalid-params", '"on" must be true or false');
      const projects: unknown[] = Array.isArray(project) ? project : [project];
      if (projects.length === 0 || !projects.every((id): id is string => typeof id === "string" && id !== "")) throw new HostError("invalid-params", '"project" must be a project id, or a list of them');
      return languageProjects.set(projects, on);
    },
    // Whose report it is comes from the broker, never from a field.
    [PROVIDER_REPORT_AGENT_METHOD]: async (raw, { from }) => {
      await reports.reportAgent(from, raw);
      return {};
    },
    [PROVIDER_REPORT_SESSIONS_METHOD]: async (raw, { from }) => json({ refused: await reports.reportSessions(from, raw) }),
    [PROVIDER_AGENTS_METHOD]: () => reports.agents(),
    [ANALYSIS_FACTS_METHOD]: (raw) => {
      const id = idOf(paramsOf(raw).id, "id");
      return analysed(id, (from) => from.facts(id));
    },
    [ANALYSIS_TEXT_METHOD]: (raw) => {
      const params = preparedTextParams(raw);
      return analysed(params.id, (from) => from.text(params));
    },
    ...analysisHandlers(analysisRuns),
    ...analysisStartingHandlers(analysisStarting),
    ...graphHandlers(graphReads),
    ...suggestionHandlers(analysisRuns),
    ...graphMapHandlers(graphMaps),
  };
}
