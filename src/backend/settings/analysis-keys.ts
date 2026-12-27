// What a run of the analysis takes unless it is started with something else, in `settings.yaml` (ARCHITECTURE §4):
//
//     analysisSessions: 20      # sources per run, sessions and documents alike, or all; absent: 10
//     workAim: tokens           # what "how we work" optimises for; absent: speed
//     analysisAgents: 2         # sub-agents of a run at a time; absent: 4
//     analysisModels:           # the model of the lead and of each step; one that is absent: as FIRST_MODELS has it
//       extract: sonnet
//
// Kept here and not in the text of the Runner jobs, which is the user's to edit. A value that cannot be used counts as absent, and is told.

import { HostError } from "pomade-kit/sdk";
import { isMap, parseDocument, type Document } from "yaml";

import { RUN_LIMIT, RUN_LIMIT_SAID, isRunLimit, type RunLimit } from "../../shared/analysis-runs.ts";
import { AGENTS_AT_A_TIME, AGENTS_SAID, AGENT_MODELS, FIRST_MODELS, MODEL_STEPS, isAgentCount, isAgentModel, isModelStep, type StepModels } from "../../shared/analysis-models.ts";
import { AIMS, FIRST_AIM, isAim, type Aim } from "../../shared/analysis-starting.ts";
import type { RecordStore } from "../records/record-store.ts";

const SESSIONS_KEY = "analysisSessions";
const AIM_KEY = "workAim";
const AGENTS_KEY = "analysisAgents";
const MODELS_KEY = "analysisModels";

export interface AnalysisKeys {
  sessionsPerRun: RunLimit;
  aim: Aim;
  /** Sub-agents of a run at a time. */
  agents: number;
  models: StepModels;
}
/** Of the models only those that are to change. */
export type AnalysisKeysChange = Partial<Omit<AnalysisKeys, "models">> & { models?: Partial<StepModels> };

/** What `models` says of each step, and what of it cannot be used. */
function modelsIn(models: unknown): { models: StepModels; problems: string[] } {
  if (models === undefined || models === null) return { models: { ...FIRST_MODELS }, problems: [] };
  if (typeof models !== "object" || Array.isArray(models)) return { models: { ...FIRST_MODELS }, problems: [`its ${MODELS_KEY} is not a mapping of steps to models`] };
  const said = Object.entries(models).filter(([, model]) => model !== null);
  return {
    models: { ...FIRST_MODELS, ...(Object.fromEntries(said.filter(([step, model]) => isModelStep(step) && isAgentModel(model))) as Partial<StepModels>) },
    problems: said.flatMap(([step, model]) =>
      !isModelStep(step) ? [`its ${MODELS_KEY} names ${step}, which is none of ${MODEL_STEPS.join(", ")}`] : !isAgentModel(model) ? [`its ${MODELS_KEY}.${step} is none of ${AGENT_MODELS.join(", ")}`] : [],
    ),
  };
}

export function readAnalysisKeys(text: string | null): AnalysisKeys & { problem: string | null } {
  const first: AnalysisKeys = { sessionsPerRun: RUN_LIMIT, aim: FIRST_AIM, agents: AGENTS_AT_A_TIME, models: { ...FIRST_MODELS } };
  const doc = parseDocument(text ?? "");
  const [error] = doc.errors;
  if (error !== undefined) return { ...first, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return { ...first, problem: null };
  if (!isMap(doc.contents)) return { ...first, problem: "it is not a mapping of keys to values" };
  const { [SESSIONS_KEY]: sessions, [AIM_KEY]: aim, [AGENTS_KEY]: agents, [MODELS_KEY]: said } = doc.toJS() as Record<string, unknown>;
  const { models, problems: wrongModels } = modelsIn(said);
  const problems = [
    ...(sessions === undefined || sessions === null || isRunLimit(sessions) ? [] : [`its ${SESSIONS_KEY} is not ${RUN_LIMIT_SAID}`]),
    ...(aim === undefined || aim === null || isAim(aim) ? [] : [`its ${AIM_KEY} is none of ${AIMS.join(", ")}`]),
    ...(agents === undefined || agents === null || isAgentCount(agents) ? [] : [`its ${AGENTS_KEY} is not ${AGENTS_SAID}`]),
    ...wrongModels,
  ];
  return { sessionsPerRun: isRunLimit(sessions) ? sessions : RUN_LIMIT, aim: isAim(aim) ? aim : FIRST_AIM, agents: isAgentCount(agents) ? agents : AGENTS_AT_A_TIME, models, problem: problems.length === 0 ? null : problems.join("; ") };
}

export function withAnalysisKeys(text: string | null, { sessionsPerRun, aim, agents, models }: AnalysisKeysChange): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  if (sessionsPerRun !== undefined) doc.set(SESSIONS_KEY, sessionsPerRun);
  if (aim !== undefined) doc.set(AIM_KEY, aim);
  if (agents !== undefined) doc.set(AGENTS_KEY, agents);
  if (models !== undefined) {
    if (!isMap(doc.get(MODELS_KEY))) doc.set(MODELS_KEY, doc.createNode({}));
    for (const [step, model] of Object.entries(models)) doc.setIn([MODELS_KEY, step], model);
  }
  return doc.toString({ lineWidth: 0 });
}

export interface AnalysisSettings {
  /** `off`: why they cannot be changed now; a value that cannot be used is told there too, and can be set anew. */
  read(): AnalysisKeys & { off: string | null };
  set(change: AnalysisKeysChange): Promise<void>;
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
