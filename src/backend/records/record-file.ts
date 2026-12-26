// The app's files in `<workspace>/Apps/pomade-agents/` as text (ARCHITECTURE §3.2, §4): a session
// record, `sessions/<id>.yaml`; an agent profile, `agents/<id>/agent.yaml`; what an agent provider
// reported of a session, `reports/<session id>.yaml`, and of its agent, `providers/<app id>.yaml`; and
// the app settings, `settings.yaml`.
//
// YAML through the `yaml` library: its document model rewrites a file key by key, so a record a
// person edited keeps their comments, their extra keys, their key order and their quoting on every
// later write of the app — only the keys whose values change are touched. Every kind of file is
// read and rewritten the same way; only their keys and checks differ. Values are read with the
// YAML 1.2 core schema, so `updated: 2026-11-09T14:32:00Z` stays a string. A key with no value
// (`name:`) reads as absent, as does `false` for the flags that are only ever `true`.

import { APP_ID_RE, checkReportAgentParams, checkReportSessionsParams, type ProviderAgent, type ProviderSession } from "pomade-kit/protocol";
import { isMap, parseDocument, stringify } from "yaml";

import { AGENT_PROFILE_KEYS, MODE_IDS, isAgentProfile, type AgentProfile } from "../../shared/roster.ts";
import { SESSION_RECORD_KEYS, isSessionRecord, type SessionRecord } from "../../shared/sessions.ts";

export type Parsed<T> = { ok: true; value: T } | { ok: false; problem: string };

export interface AppSettings {
  /** When the app's first run adopted the sessions that existed, ISO 8601; `null`: not yet. */
  adoptedAt: string | null;
  /** When the sessions that were there before the status Finished were sorted into it (`SessionData.tabsKnown`),
   *  ISO 8601; `null`: not yet. */
  finishedSince: string | null;
}

const STRINGIFY = { lineWidth: 0 } as const;
const FLAGS: readonly string[] = ["projectOverride", "outsidePomade"];

/** The file's top-level mapping as plain values, or why it is not one. `orEmpty`: a file with no
 *  value at all (empty, or comments only) is an empty mapping. */
function readMapping(text: string, orEmpty = false): Parsed<Record<string, unknown>> {
  const doc = parseDocument(text);
  const [error] = doc.errors;
  if (error) return { ok: false, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (orEmpty && doc.contents === null) return { ok: true, value: {} };
  if (!isMap(doc.contents)) return { ok: false, problem: "it is not a mapping of keys to values" };
  return { ok: true, value: doc.toJS() as Record<string, unknown> };
}

/** The record's keys as the app reads them: known keys only, valueless ones and `false` flags left out. */
function recordValues(mapping: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const key of SESSION_RECORD_KEYS) {
    const value = mapping[key];
    if (value === null || value === undefined || (FLAGS.includes(key) && value === false)) continue;
    values[key] = value;
  }
  return values;
}

/** The record in `<id>.yaml`, or why the app cannot use it. */
export function parseRecord(id: string, text: string): Parsed<SessionRecord> {
  const mapping = readMapping(text);
  if (!mapping.ok) return mapping;
  const values = recordValues(mapping.value);
  if (values.id !== id) return { ok: false, problem: `its id is not ${JSON.stringify(id)}, the session its file name names` };
  for (const key of SESSION_RECORD_KEYS) {
    // Each key checked alone against a record otherwise well-formed, to name the one at fault.
    const probe: Record<string, unknown> = { id, provider: "codex", agent: "a", status: "active", [key]: values[key] };
    if (values[key] === undefined) delete probe[key];
    if (!isSessionRecord(probe)) return { ok: false, problem: `its ${key} is ${values[key] === undefined ? "missing" : "not valid"}` };
  }
  return isSessionRecord(values) ? { ok: true, value: values } : { ok: false, problem: "it is not a session record" };
}

/** A new record file: the keys in ARCHITECTURE §4's order. */
export function renderRecord(record: SessionRecord): string {
  const ordered: Record<string, unknown> = {};
  for (const key of SESSION_RECORD_KEYS) if (record[key] !== undefined) ordered[key] = record[key];
  return stringify(ordered, STRINGIFY);
}

/** `text` holding `next`: of `keys`, only those whose values differ from what `valuesOf` reads are
 *  set or removed; everything else in the file stays as it was. */
function rewriteKeys(text: string, keys: readonly string[], valuesOf: (mapping: Record<string, unknown>) => Record<string, unknown>, next: Record<string, unknown>): string {
  const doc = parseDocument(text);
  const current = valuesOf(doc.toJS() as Record<string, unknown>);
  for (const key of keys) {
    const value = next[key];
    if (JSON.stringify(current[key]) === JSON.stringify(value)) continue;
    if (value === undefined) doc.delete(key);
    else doc.set(key, value);
  }
  return doc.toString(STRINGIFY);
}

/** `text` (a record `parseRecord` accepts) holding `next`: only the keys whose values differ are
 *  set or removed; everything else in the file stays as it was. */
export function rewriteRecord(text: string, next: SessionRecord): string {
  return rewriteKeys(text, SESSION_RECORD_KEYS, recordValues, next);
}

/** The profile's keys as the app reads them: known keys only; valueless ones left out; `tags` and
 *  `hidden` default to none and `false`; of `modes`, only the known modes. */
function profileValues(mapping: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const key of AGENT_PROFILE_KEYS) {
    const value = mapping[key];
    if (value !== null && value !== undefined) values[key] = value;
  }
  values.tags ??= [];
  values.hidden ??= false;
  const modes = values.modes;
  if (typeof modes === "object" && modes !== null && !Array.isArray(modes)) {
    const known: Record<string, unknown> = {};
    for (const [id, mode] of Object.entries(modes)) if ((MODE_IDS as readonly string[]).includes(id)) known[id] = mode;
    values.modes = known;
  }
  return values;
}

/** The profile in `agents/<id>/agent.yaml`, or why the app cannot use it. */
export function parseProfile(id: string, text: string): Parsed<AgentProfile> {
  const mapping = readMapping(text);
  if (!mapping.ok) return mapping;
  const values = profileValues(mapping.value);
  if (values.id !== id) return { ok: false, problem: `its id is not ${JSON.stringify(id)}, the agent its folder names` };
  const sound: AgentProfile = { id, provider: "claude", kind: "folder", configDir: "a", command: "a", tags: [], hidden: false, modes: {} };
  for (const key of AGENT_PROFILE_KEYS) {
    // Each key checked alone against a profile otherwise well-formed, to name the one at fault.
    const probe: Record<string, unknown> = { ...sound, [key]: values[key] };
    if (values[key] === undefined) delete probe[key];
    if (!isAgentProfile(probe)) return { ok: false, problem: `its ${key} is ${values[key] === undefined ? "missing" : "not valid"}` };
  }
  return isAgentProfile(values) ? { ok: true, value: values } : { ok: false, problem: "it is not an agent profile" };
}

/** A new profile file: the keys in ARCHITECTURE §3.2's order. */
export function renderProfile(profile: AgentProfile): string {
  const ordered: Record<string, unknown> = {};
  for (const key of AGENT_PROFILE_KEYS) if (profile[key] !== undefined) ordered[key] = profile[key];
  return stringify(ordered, STRINGIFY);
}

/** `text` (a profile `parseProfile` accepts) holding `next`, changing only the keys whose values differ. */
export function rewriteProfile(text: string, next: AgentProfile): string {
  return rewriteKeys(text, AGENT_PROFILE_KEYS, profileValues, next);
}

/** What an agent provider reported of one session, and which app that is. `closedBefore`: the task was
 *  closed already when this app first heard of it. Whether the session runs (`live`) is a fact of the
 *  moment and never kept: read from a file later, it would call a dead session alive. */
export type KeptReport = Omit<ProviderSession, "live"> & { app: string; closedBefore?: true };

/** The agent an agent provider reported; `id` is the app's. */
export interface KeptProvider {
  id: string;
  agent: ProviderAgent;
}

const REPORT_KEYS = ["id", "app", "member", "role", "task", "closedBefore", "place", "startedBy", "page", "own"] as const satisfies readonly (keyof KeptReport)[];
const PROVIDER_KEYS = ["id", "agent"] as const satisfies readonly (keyof KeptProvider)[];

/** The mapping's values under `keys`, valueless ones left out. */
function valuesUnder(keys: readonly string[], mapping: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(keys.flatMap((key) => (mapping[key] === null || mapping[key] === undefined ? [] : [[key, mapping[key]]])));
}

/** The report in `reports/<id>.yaml`, held to the kit's rules for a report, or why the app cannot use it. */
export function parseReport(id: string, text: string): Parsed<KeptReport> {
  const mapping = readMapping(text);
  if (!mapping.ok) return mapping;
  const { app, closedBefore, ...session } = valuesUnder(REPORT_KEYS, mapping.value);
  if (session.id !== id) return { ok: false, problem: `its id is not ${JSON.stringify(id)}, the session its file name names` };
  if (typeof app !== "string" || !APP_ID_RE.test(app)) return { ok: false, problem: "its app is not an app id" };
  const checked = checkReportSessionsParams({ sessions: [session] });
  if (!checked.ok) return { ok: false, problem: checked.message };
  const [value] = checked.value.sessions;
  return value === undefined ? { ok: false, problem: checked.value.refused[0]?.message ?? "it is not a report" } : { ok: true, value: { app, ...value, ...(closedBefore === true ? { closedBefore } : {}) } };
}

/** A new report file. */
export function renderReport(report: KeptReport): string {
  return stringify(valuesUnder(REPORT_KEYS, { ...report }), STRINGIFY);
}

/** `text` (a report `parseReport` accepts) holding `next`, changing only the keys whose values differ. */
export function rewriteReport(text: string, next: KeptReport): string {
  return rewriteKeys(text, REPORT_KEYS, (mapping) => valuesUnder(REPORT_KEYS, mapping), { ...next });
}

/** The agent in `providers/<id>.yaml`, or why the app cannot use it. */
export function parseProvider(id: string, text: string): Parsed<KeptProvider> {
  const mapping = readMapping(text);
  if (!mapping.ok) return mapping;
  if (mapping.value.id !== id) return { ok: false, problem: `its id is not ${JSON.stringify(id)}, the app its file name names` };
  const checked = checkReportAgentParams(mapping.value.agent);
  return checked.ok ? { ok: true, value: { id, agent: checked.value } } : { ok: false, problem: `its agent is not valid: ${checked.message}` };
}

/** A new provider file. */
export function renderProvider(provider: KeptProvider): string {
  return stringify(valuesUnder(PROVIDER_KEYS, { ...provider }), STRINGIFY);
}

/** `text` (a provider file `parseProvider` accepts) holding `next`, changing only the keys whose values differ. */
export function rewriteProvider(text: string, next: KeptProvider): string {
  return rewriteKeys(text, PROVIDER_KEYS, (mapping) => valuesUnder(PROVIDER_KEYS, mapping), { ...next });
}

/** The app's own times in `settings.yaml`. */
const TIMES = ["adoptedAt", "finishedSince"] as const satisfies readonly (keyof AppSettings)[];

export function parseSettings(text: string): Parsed<AppSettings> {
  const mapping = readMapping(text, true);
  if (!mapping.ok) return mapping;
  const settings: AppSettings = { adoptedAt: null, finishedSince: null };
  for (const key of TIMES) {
    const value = mapping.value[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return { ok: false, problem: `its ${key} is not a time` };
    settings[key] = value;
  }
  return { ok: true, value: settings };
}

/** `settings.yaml`'s text (absent: `null`) with one of the app's times set, everything else kept. */
export function settingsWithTime(text: string | null, key: keyof AppSettings, at: string): string {
  if (text === null) return stringify({ [key]: at }, STRINGIFY);
  const doc = parseDocument(text);
  doc.set(key, at);
  return doc.toString(STRINGIFY);
}
