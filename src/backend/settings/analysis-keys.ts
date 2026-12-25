// What a run of the analysis takes unless it is started with something else, in `settings.yaml` (ARCHITECTURE §4):
//
//     analysisSessions: 20      # sources per run, sessions and documents alike; absent: 10
//     workAim: tokens           # what "how we work" optimises for; absent: speed
//
// Kept here and not in the text of the Runner jobs, which is the user's to edit. A value that cannot be used counts as absent, and is told.

import { HostError } from "pomade-kit/sdk";
import { isMap, parseDocument, type Document } from "yaml";

import { RUN_LIMIT, RUN_LIMIT_MAX } from "../../shared/analysis-runs.ts";
import { AIMS, FIRST_AIM, isAim, type Aim } from "../../shared/analysis-starting.ts";
import type { RecordStore } from "../records/record-store.ts";

const SESSIONS_KEY = "analysisSessions";
const AIM_KEY = "workAim";

export interface AnalysisKeys {
  sessionsPerRun: number;
  aim: Aim;
}

const isLimit = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= RUN_LIMIT_MAX;

export function readAnalysisKeys(text: string | null): AnalysisKeys & { problem: string | null } {
  const first = { sessionsPerRun: RUN_LIMIT, aim: FIRST_AIM };
  const doc = parseDocument(text ?? "");
  const [error] = doc.errors;
  if (error !== undefined) return { ...first, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return { ...first, problem: null };
  if (!isMap(doc.contents)) return { ...first, problem: "it is not a mapping of keys to values" };
  const { [SESSIONS_KEY]: sessions, [AIM_KEY]: aim } = doc.toJS() as Record<string, unknown>;
  const problems = [
    ...(sessions === undefined || sessions === null || isLimit(sessions) ? [] : [`its ${SESSIONS_KEY} is not a whole number from 1 to ${RUN_LIMIT_MAX}`]),
    ...(aim === undefined || aim === null || isAim(aim) ? [] : [`its ${AIM_KEY} is none of ${AIMS.join(", ")}`]),
  ];
  return { sessionsPerRun: isLimit(sessions) ? sessions : RUN_LIMIT, aim: isAim(aim) ? aim : FIRST_AIM, problem: problems.length === 0 ? null : problems.join("; ") };
}

export function withAnalysisKeys(text: string | null, { sessionsPerRun, aim }: Partial<AnalysisKeys>): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  if (sessionsPerRun !== undefined) doc.set(SESSIONS_KEY, sessionsPerRun);
  if (aim !== undefined) doc.set(AIM_KEY, aim);
  return doc.toString({ lineWidth: 0 });
}

export interface AnalysisSettings {
  /** `off`: why they cannot be changed now; a value that cannot be used is told there too, and can be set anew. */
  read(): AnalysisKeys & { off: string | null };
  set(change: Partial<AnalysisKeys>): Promise<void>;
  onChange(listener: () => void): () => void;
}

export interface AnalysisSettingsOptions {
  /** The app data; `null` when none is kept (`off` says why). */
  store: Pick<RecordStore, "settings" | "settingsText" | "rewriteSettings" | "onChange"> | null;
  off: string;
  /** `settings.yaml` as messages name it (workspace-relative). */
  settingsPath: string | null;
}

export function createAnalysisSettings({ store, off, settingsPath }: AnalysisSettingsOptions): AnalysisSettings {
  const cannot = (problem: string): string => `${settingsPath ?? "settings.yaml"} cannot be used: ${problem}. Fix or delete the file.`;
  /** Why nothing can be written into it. */
  const closed = (): string | null => {
    if (store === null) return off;
    const whole = store.settings();
    return whole.ok ? null : cannot(whole.problem);
  };
  return {
    read() {
      const { problem, ...keys } = readAnalysisKeys(store?.settingsText() ?? null);
      return { ...keys, off: closed() ?? (problem === null ? null : `${settingsPath ?? "settings.yaml"}: ${problem}, so the usual is taken`) };
    },
    async set(change) {
      const cause = closed();
      if (store === null || cause !== null) throw new HostError("not-ready", cause ?? off);
      try {
        await store.rewriteSettings((text) => withAnalysisKeys(text, change));
      } catch (err) {
        throw new HostError("io-error", err instanceof Error ? err.message : String(err));
      }
    },
    onChange: (listener) => store?.onChange((id) => (id === null ? listener() : undefined)) ?? (() => undefined),
  };
}
