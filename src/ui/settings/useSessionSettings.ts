// The settings behind the sessions, kept current (`useAnswer.ts`): asked again when one of them changes and when the sessions do, whose
// numbers they carry.

import { useCallback } from "react";
import type { HostClient } from "pomade-kit/sdk";

import {
  SESSION_SETTINGS_CHANGED_EVENT,
  SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD,
  SETTINGS_SESSIONS_METHOD,
  SETTINGS_SET_ARCHIVE_METHOD,
  SETTINGS_SET_WATCH_METHOD,
  isAddTranscriptFolderResult,
  isSessionSettings,
  type AddTranscriptFolderResult,
  type SessionSettings,
  type WatchChoice,
} from "../../shared/session-settings.ts";
import { SESSIONS_CHANGED_EVENT } from "../../shared/sessions.ts";
import { callOwn, useAnswer, type Asked } from "../core/useAnswer.ts";

/** A folder is looked through before it is added. */
const ADD_TIMEOUT_MS = 30_000;

const ASKED: Asked<SessionSettings> = { method: SETTINGS_SESSIONS_METHOD, isAnswer: isSessionSettings, events: [SESSION_SETTINGS_CHANGED_EVENT, SESSIONS_CHANGED_EVENT] };

export interface SessionSettingsState {
  /** `null` until the first answer. */
  settings: SessionSettings | null;
  /** Why there is no answer now; `null` when there is one. */
  problem: unknown;
  /** Each rejects as its call does. */
  setWatch: (watch: WatchChoice) => Promise<void>;
  setArchive: (on: boolean) => Promise<void>;
  addFolder: (folder: string) => Promise<AddTranscriptFolderResult>;
  removeFolder: (path: string) => Promise<void>;
}

export function useSessionSettings(host: HostClient): SessionSettingsState {
  const { value: settings, problem, change } = useAnswer(host, ASKED);

  const setWatch = useCallback<SessionSettingsState["setWatch"]>(
    (watch) => change(() => callOwn(host, SETTINGS_SET_WATCH_METHOD, { watch }, isSessionSettings), (now) => ({ ...now, watch })),
    [host, change],
  );
  const setArchive = useCallback<SessionSettingsState["setArchive"]>(
    (on) => change(() => callOwn(host, SETTINGS_SET_ARCHIVE_METHOD, { on }, isSessionSettings)),
    [host, change],
  );
  const addFolder = useCallback<SessionSettingsState["addFolder"]>(
    async (folder) => {
      let result: AddTranscriptFolderResult | undefined;
      await change(async () => {
        result = await callOwn(host, SETTINGS_ADD_TRANSCRIPT_FOLDER_METHOD, { folder }, isAddTranscriptFolderResult, ADD_TIMEOUT_MS);
        return result.ok ? result.settings : null;
      });
      return result as AddTranscriptFolderResult;
    },
    [host, change],
  );
  const removeFolder = useCallback<SessionSettingsState["removeFolder"]>(
    (path) => change(() => callOwn(host, SETTINGS_REMOVE_TRANSCRIPT_FOLDER_METHOD, { path }, isSessionSettings)),
    [host, change],
  );

  return { settings, problem, setWatch, setArchive, addFolder, removeFolder };
}
