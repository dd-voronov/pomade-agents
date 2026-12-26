// On which model each step of the analysis is done, and how many agents do them at a time (docs/contracts/analysis.md "Starting an analysis").
//
// The names are those Claude Code's own tools take for a sub-agent and its command for a session. An agent that is no Claude uses its own model.

export const AGENT_MODELS = ["sonnet", "opus", "haiku"] as const;
export type AgentModel = (typeof AGENT_MODELS)[number];
export const isAgentModel = (v: unknown): v is AgentModel => (AGENT_MODELS as readonly unknown[]).includes(v);

/** The agent that leads a run, and the steps by the names the runs give them (`StepDef.step`). */
export const MODEL_STEPS = ["lead", "extract", "review", "merge", "language", "suggest"] as const;
export type ModelStep = (typeof MODEL_STEPS)[number];
export const isModelStep = (v: unknown): v is ModelStep => (MODEL_STEPS as readonly unknown[]).includes(v);
export type StepModels = Record<ModelStep, AgentModel>;
export const FIRST_MODELS: Readonly<StepModels> = { lead: "sonnet", extract: "sonnet", review: "opus", merge: "opus", language: "opus", suggest: "opus" };

/** Some of the steps with their models: well formed, and nothing else in it. */
export const areStepModels = (v: unknown): v is Partial<StepModels> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.entries(v).every(([step, model]) => isModelStep(step) && isAgentModel(model));
export const STEP_MODELS_SAID = `an object with ${MODEL_STEPS.join(", ")}, each one of ${AGENT_MODELS.join(", ")}`;

/** How many sub-agents of a run work at a time. */
export const AGENTS_AT_A_TIME = 4;
export const AGENTS_MAX = 10;
export const isAgentCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= AGENTS_MAX;
export const AGENTS_SAID = `a whole number from 1 to ${AGENTS_MAX}`;
