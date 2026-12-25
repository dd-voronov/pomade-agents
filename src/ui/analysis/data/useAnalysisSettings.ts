// The settings of the analysis beside its schedule (docs/CONTRACTS.md "The knowledge graph's folder", "Language"): where the graph is, and
// for which projects the user's language is studied.

import { useCallback } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { isLanguageSettings } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import { GRAPH_CHANGED_EVENT } from "../../../shared/graph-page.ts";
import { SETTINGS_GRAPH_METHOD, SETTINGS_SET_GRAPH_FOLDER_METHOD, isGraphSettings, isSetGraphFolderResult, type GraphSettings } from "../../../shared/graph-settings.ts";
import { SETTINGS_LANGUAGE_METHOD, SETTINGS_SET_LANGUAGE_METHOD, type LanguageSettings, type SetLanguageParams } from "../../../shared/language.ts";
import { callOwn, useAnswer, type Answer, type Asked } from "../../core/useAnswer.ts";

const GRAPH: Asked<GraphSettings> = { method: SETTINGS_GRAPH_METHOD, isAnswer: isGraphSettings, events: [GRAPH_CHANGED_EVENT] };
const LANGUAGE: Asked<LanguageSettings> = { method: SETTINGS_LANGUAGE_METHOD, isAnswer: isLanguageSettings, events: [ANALYSIS_CHANGED_EVENT] };

/** A folder with a large graph is read before it is taken. */
const FOLDER_TIMEOUT_MS = 30_000;

export interface GraphFolderAnswer extends Pick<Answer<GraphSettings>, "value" | "problem"> {
  /** Names another folder, `null` the usual one. Resolves why it was refused, in plain sentences, or `null` once it is taken; rejects when it
   *  could not be asked. */
  setFolder: (folder: string | null) => Promise<string | null>;
}

export function useGraphFolder(host: HostClient): GraphFolderAnswer {
  const { value, problem, change } = useAnswer(host, GRAPH);
  const setFolder = useCallback<GraphFolderAnswer["setFolder"]>(
    async (folder) => {
      let refused: string | null = null;
      await change(async () => {
        const answer = await callOwn(host, SETTINGS_SET_GRAPH_FOLDER_METHOD, { folder }, isSetGraphFolderResult, FOLDER_TIMEOUT_MS);
        if (answer.ok) return answer.settings;
        refused = answer.reason;
        return null;
      });
      return refused;
    },
    [host, change],
  );
  return { value, problem, setFolder };
}

export interface LanguageAnswer extends Pick<Answer<LanguageSettings>, "value" | "problem"> {
  /** Shows at once. Rejects with the backend's reason. */
  setProject: (params: SetLanguageParams) => Promise<void>;
}

export function useLanguageSettings(host: HostClient): LanguageAnswer {
  const { value, problem, change } = useAnswer(host, LANGUAGE);
  const setProject = useCallback<LanguageAnswer["setProject"]>(
    ({ project, on }) =>
      change(
        () => callOwn(host, SETTINGS_SET_LANGUAGE_METHOD, { project, on }, isLanguageSettings),
        (now) => ({ ...now, switchedOff: [...now.switchedOff.filter((id) => id !== project), ...(on ? [] : [project])] }),
      ),
    [host, change],
  );
  return { value, problem, setProject };
}
