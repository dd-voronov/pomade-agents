// The projects the language stream is switched off for, in `settings.yaml` (ARCHITECTURE §4):
//
//     languageOff: [quizlab, __workspace__]     # absent: on for all
//
// Read from the record store's copy of the file, which follows the file on disk, and written through it. While the file cannot be read, nobody
// knows what the user switched off, so the stream reads no session.

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";
import { HostError } from "pomade-kit/sdk";
import { isMap, parseDocument, type Document } from "yaml";

import type { LanguageSettings } from "../../shared/language.ts";
import type { Parsed } from "../records/record-file.ts";
import type { RecordStore } from "../records/record-store.ts";

const KEY = "languageOff";

/** The projects the file's text (`null`: no file) names. */
export function readLanguageOff(text: string | null): Parsed<string[]> {
  if (text === null) return { ok: true, value: [] };
  const doc = parseDocument(text);
  const [error] = doc.errors;
  if (error) return { ok: false, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return { ok: true, value: [] };
  if (!isMap(doc.contents)) return { ok: false, problem: "it is not a mapping of keys to values" };
  const value: unknown = (doc.toJS() as Record<string, unknown>)[KEY] ?? [];
  if (!Array.isArray(value) || !value.every((id): id is string => typeof id === "string" && id.trim() !== "")) return { ok: false, problem: `its ${KEY} is not a list of projects` };
  return { ok: true, value: [...new Set(value)] };
}

/** The file's text with these projects named; none: the key taken out. Everything else stays. */
export function withLanguageOff(text: string | null, projects: readonly string[]): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  if (projects.length === 0) doc.delete(KEY);
  else doc.set(KEY, doc.createNode([...projects]));
  return doc.toString({ lineWidth: 0 });
}

export interface LanguageProjects {
  read(): LanguageSettings;
  /** All of them in one write: every one is changed, or none. */
  set(projects: readonly string[], on: boolean): Promise<LanguageSettings>;
  /** Why the stream does not read the sessions of `project` (`null`: of none); `null`: it does. */
  offFor(project: string | null): string | null;
}

export interface LanguageProjectsOptions {
  /** The app data; `null` when none is kept (`off` says why). */
  store: Pick<RecordStore, "settings" | "settingsText" | "rewriteSettings"> | null;
  off: string;
  /** `settings.yaml` as messages name it (workspace-relative). */
  settingsPath: string | null;
}

export function createLanguageProjects({ store, off, settingsPath }: LanguageProjectsOptions): LanguageProjects {
  const cannot = (problem: string): string => `${settingsPath ?? "settings.yaml"} cannot be used: ${problem}. Fix or delete the file.`;
  const read = (): LanguageSettings => {
    if (store === null) return { off, switchedOff: [] };
    const own = readLanguageOff(store.settingsText());
    const whole = store.settings();
    if (!own.ok) return { off: cannot(own.problem), switchedOff: [] };
    return { off: whole.ok ? null : cannot(whole.problem), switchedOff: own.value };
  };
  /** The changes run one after another: each looks at what the one before it wrote. */
  let last: Promise<unknown> = Promise.resolve();
  const change = async (projects: readonly string[], on: boolean): Promise<LanguageSettings> => {
    const { off: cause, switchedOff } = read();
    if (store === null || cause !== null) throw new HostError("not-ready", cause ?? off);
    if (projects.every((project) => switchedOff.includes(project) !== on)) return read();
    try {
      await store.rewriteSettings((text) => {
        const now = readLanguageOff(text);
        if (!now.ok) throw new Error(cannot(now.problem));
        return withLanguageOff(text, on ? now.value.filter((id) => !projects.includes(id)) : [...new Set([...now.value, ...projects])]);
      });
    } catch (err) {
      throw new HostError("io-error", err instanceof Error ? err.message : String(err));
    }
    return read();
  };
  return {
    read,
    offFor(project) {
      const { off: cause, switchedOff } = read();
      if (cause !== null) return cause;
      if (!switchedOff.includes(project ?? WORKSPACE_PROJECT_ID)) return null;
      return project === null ? "it is switched off for sessions without a project (Settings)" : `it is switched off for the project ${project} (Settings)`;
    },
    set(projects, on) {
      const done = last.then(() => change(projects, on));
      last = done.catch(() => undefined);
      return done;
    },
  };
}
