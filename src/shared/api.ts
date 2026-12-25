// The app's own API as the UI and the backend both know it: the methods the backend serves through
// Pomade's broker (the manifest's `api`) and the shapes they answer. docs/CONTRACTS.md describes it.

import { PROVIDER_REPORT_AGENT_METHOD, PROVIDER_REPORT_SESSIONS_METHOD, SESSIONS_FOR_REPO_METHOD, SESSIONS_LIVE_IN_METHOD } from "pomade-kit/protocol";

import {
  SESSIONS_DISMISS_CRASH_METHOD,
  SESSIONS_FIND_METHOD,
  SESSIONS_GET_METHOD,
  SESSIONS_LAST_MESSAGE_METHOD,
  SESSIONS_LIST_METHOD,
  SESSIONS_MOVE_METHOD,
  SESSIONS_OF_TAB_METHOD,
  SESSIONS_OPEN_METHOD,
  SESSIONS_RENAME_METHOD,
  SESSIONS_SET_KIND_METHOD,
  SESSIONS_SET_STATUS_METHOD,
} from "./sessions.ts";
import { LIVE_NOW_LIST_METHOD } from "./live-now.ts";
import { LIMITS_LIST_METHOD, LIMITS_REFRESH_METHOD } from "./limits.ts";
import { MODELS_CHOOSE_METHOD, SETTINGS_MODEL_CHOICE_METHOD, SETTINGS_SET_ACCOUNT_METHOD, SETTINGS_SET_LEVEL_MODEL_METHOD } from "./model-choice.ts";
import { PROVIDER_AGENTS_METHOD } from "./providers.ts";
import { ROSTER_OPTIONS_METHOD } from "./start-options.ts";
import { SESSIONS_NUMBERS_METHOD } from "./numbers.ts";
import { SESSIONS_USAGE_BY_DAY_METHOD } from "./usage-by-day.ts";
import { SESSIONS_AGENT_COUNTS_METHOD } from "./work-sessions.ts";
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
  ROSTER_UPDATE_PROFILE_METHOD,
  ROSTER_MODEL_CONFIG_METHOD,
  ROSTER_SET_MODEL_METHOD,
  ROSTER_UNCLAIMED_FOLDERS_METHOD,
  ROSTER_RELINK_METHOD,
  ROSTER_REMOVE_ORPHAN_METHOD,
  ROSTER_UNDO_RELINK_METHOD,
} from "./roster.ts";
import { ANALYSIS_FACTS_METHOD, ANALYSIS_TEXT_METHOD } from "./analysis.ts";
import { SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD, SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD, SETTINGS_SESSIONS_METHOD, SETTINGS_SET_ARCHIVE_METHOD, SETTINGS_SET_WATCH_METHOD } from "./session-settings.ts";
import { SETTINGS_GRAPH_METHOD, SETTINGS_SET_GRAPH_FOLDER_METHOD } from "./graph-settings.ts";
import { SETTINGS_SET_SKILL_FOLDERS_METHOD, SKILLS_CATALOG_METHOD, SKILLS_LINK_METHOD, SKILLS_UNLINK_METHOD } from "./skills.ts";

/** Answers `AppInfo`: which backend is running and where it keeps the app's data. */
export const APP_INFO_METHOD = "app.info";

/** Every method the backend serves, in the manifest's `api` order. */
export const API_METHODS = [
  APP_INFO_METHOD,
  SESSIONS_LIST_METHOD,
  SESSIONS_SET_STATUS_METHOD,
  SESSIONS_SET_KIND_METHOD,
  SESSIONS_RENAME_METHOD,
  SESSIONS_MOVE_METHOD,
  SESSIONS_FOR_REPO_METHOD,
  SESSIONS_LIVE_IN_METHOD,
  SESSIONS_GET_METHOD,
  SESSIONS_LAST_MESSAGE_METHOD,
  SESSIONS_FIND_METHOD,
  SESSIONS_OPEN_METHOD,
  SESSIONS_DISMISS_CRASH_METHOD,
  LIVE_NOW_LIST_METHOD,
  ROSTER_LIST_METHOD,
  ROSTER_LAUNCH_SPEC_METHOD,
  ROSTER_PROJECTS_FOR_METHOD,
  ROSTER_AGENTS_FOR_METHOD,
  ROSTER_OPTIONS_METHOD,
  ROSTER_AGENTS_METHOD,
  SESSIONS_OF_TAB_METHOD,
  SESSIONS_AGENT_COUNTS_METHOD,
  SESSIONS_USAGE_BY_DAY_METHOD,
  SESSIONS_NUMBERS_METHOD,
  SKILLS_CATALOG_METHOD,
  SETTINGS_SET_SKILL_FOLDERS_METHOD,
  ROSTER_CHECK_NAME_METHOD,
  ROSTER_CREATE_METHOD,
  ROSTER_CHECK_ALIAS_METHOD,
  ROSTER_UPDATE_PROFILE_METHOD,
  ROSTER_PERMISSIONS_METHOD,
  ROSTER_MEMORY_METHOD,
  ROSTER_MODEL_CONFIG_METHOD,
  ROSTER_SET_MODEL_METHOD,
  SKILLS_LINK_METHOD,
  SKILLS_UNLINK_METHOD,
  ROSTER_CONNECTIONS_METHOD,
  ROSTER_UNCLAIMED_FOLDERS_METHOD,
  ROSTER_RELINK_METHOD,
  ROSTER_REMOVE_ORPHAN_METHOD,
  ROSTER_UNDO_RELINK_METHOD,
  LIMITS_LIST_METHOD,
  LIMITS_REFRESH_METHOD,
  MODELS_CHOOSE_METHOD,
  SETTINGS_MODEL_CHOICE_METHOD,
  SETTINGS_SET_ACCOUNT_METHOD,
  SETTINGS_SET_LEVEL_MODEL_METHOD,
  SETTINGS_SESSIONS_METHOD,
  SETTINGS_SET_WATCH_METHOD,
  SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_SET_ARCHIVE_METHOD,
  SETTINGS_GRAPH_METHOD,
  SETTINGS_SET_GRAPH_FOLDER_METHOD,
  PROVIDER_REPORT_AGENT_METHOD,
  PROVIDER_REPORT_SESSIONS_METHOD,
  PROVIDER_AGENTS_METHOD,
  ANALYSIS_FACTS_METHOD,
  ANALYSIS_TEXT_METHOD,
] as const;

export interface AppInfo {
  /** The app's version (the manifest's). */
  version: string;
  /** When this backend process started, ISO 8601. */
  startedAt: string;
  /** The open workspace's root, absolute, as Pomade names it; `null` when Pomade has no workspace open. */
  workspace: string | null;
  /** The workspace's root with symlinks resolved — how transcripts record start folders inside it;
   *  `workspace` when it cannot be resolved, `null` without a workspace. */
  workspaceReal: string | null;
  /** `<workspace>/Apps/pomade-agents`, absolute; `null` without a workspace. */
  dataDir: string | null;
  /** `<userData>/app-state/pomade-agents`, absolute: the app's machine-local state. */
  stateDir: string;
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

/** True for a well-formed `app.info` answer. */
export function isAppInfo(value: unknown): value is AppInfo {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.version === "string" &&
    typeof v.startedAt === "string" &&
    isStringOrNull(v.workspace) &&
    isStringOrNull(v.workspaceReal) &&
    isStringOrNull(v.dataDir) &&
    typeof v.stateDir === "string"
  );
}
