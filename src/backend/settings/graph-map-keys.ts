// How the map of the knowledge graph looks and what is hidden from it, in `settings.yaml` (ARCHITECTURE §4):
//
//     mapLook: ink                        # night (absent) or ink
//     mapHidden: [node-js, sig-000123]    # single nodes, by id
//     mapHiddenKinds: [project, app]      # whole kinds, later ones too
//     mapUser: true                       # the user's own node is shown; absent: it is not
//     mapOrphans: true                    # what is linked to nothing is shown; absent: it is not
//
// Read from the record store's copy of the file, which follows the file on disk, and written through it. A value that cannot be used counts as absent,
// and is told; setting it writes a new one. The lists are changed in place, so that a comment beside an entry stays.

import { HostError } from "pomade-kit/sdk";
import { isMap, isScalar, isSeq, parseDocument, type Document } from "yaml";

import { MAP_LOOKS, isMapLook, type GraphMapSettings, type SetGraphMapParams } from "../../shared/graph-map.ts";
import type { RecordStore } from "../records/record-store.ts";

const KEYS = { look: "mapLook", hidden: "mapHidden", hiddenKinds: "mapHiddenKinds", user: "mapUser", orphans: "mapOrphans" } as const;

export type GraphMapKeys = Omit<GraphMapSettings, "off">;
const FIRST: GraphMapKeys = { problem: null, look: "night", hidden: [], hiddenKinds: [], user: false, orphans: false };

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((one) => typeof one === "string" && one.trim() !== "");
const isFlag = (v: unknown): v is boolean => typeof v === "boolean";

export function readGraphMapKeys(text: string | null): GraphMapKeys {
  const doc = parseDocument(text ?? "");
  const [error] = doc.errors;
  if (error !== undefined) return { ...FIRST, problem: `it is not valid YAML (${error.message.split("\n")[0] ?? ""})` };
  if (doc.contents === null) return FIRST;
  if (!isMap(doc.contents)) return { ...FIRST, problem: "it is not a mapping of keys to values" };
  const held = doc.toJS() as Record<string, unknown>;
  const problems: string[] = [];
  const take = <T>(key: string, is: (value: unknown) => value is T, usual: T, what: string): T => {
    const value = held[key] ?? null;
    if (value !== null && !is(value)) problems.push(`its ${key} is not ${what}`);
    return is(value) ? value : usual;
  };
  const keys = {
    look: take(KEYS.look, isMapLook, FIRST.look, MAP_LOOKS.join(" or ")),
    hidden: [...new Set(take(KEYS.hidden, isTexts, [], "a list of ids"))],
    hiddenKinds: [...new Set(take(KEYS.hiddenKinds, isTexts, [], "a list of kinds"))],
    user: take(KEYS.user, isFlag, false, "true or false"),
    orphans: take(KEYS.orphans, isFlag, false, "true or false"),
  };
  return { ...keys, problem: problems.length === 0 ? null : problems.join("; ") };
}

/** The list with some entries taken out and others put at its end. */
function changeList(doc: Document, key: string, out: readonly string[], put: readonly string[]): void {
  const held = doc.get(key);
  if (!isSeq(held) || !isTexts(held.toJSON())) {
    if (put.length > 0) doc.set(key, doc.createNode([...new Set(put)]));
    return;
  }
  const valueOf = (item: unknown): unknown => (isScalar(item) ? item.value : item);
  held.items = held.items.filter((item) => !out.includes(valueOf(item) as string));
  const there = new Set(held.items.map(valueOf));
  for (const one of new Set(put)) if (!there.has(one)) held.add(doc.createNode(one));
}

export function withGraphMapKeys(text: string | null, { look, hide = [], show = [], hideKinds = [], showKinds = [], user, orphans }: SetGraphMapParams): string {
  const doc = parseDocument(text ?? "") as unknown as Document;
  if (doc.contents === null) doc.contents = doc.createNode({}) as Document["contents"];
  if (look !== undefined) doc.set(KEYS.look, look);
  changeList(doc, KEYS.hidden, show, hide);
  changeList(doc, KEYS.hiddenKinds, showKinds, hideKinds);
  if (user !== undefined) doc.set(KEYS.user, user);
  if (orphans !== undefined) doc.set(KEYS.orphans, orphans);
  return doc.toString({ lineWidth: 0 });
}

export interface GraphMapSetting {
  read(): GraphMapSettings;
  set(change: SetGraphMapParams): Promise<GraphMapSettings>;
  /** Called when one of these settings changed, by whomever; returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
}

export interface GraphMapSettingOptions {
  /** The app data; `null` when none is kept (`off` says why). */
  store: Pick<RecordStore, "settings" | "settingsText" | "rewriteSettings" | "onChange"> | null;
  off: string;
  /** `settings.yaml` as messages name it (workspace-relative). */
  settingsPath: string | null;
}

export function createGraphMapSetting({ store, off, settingsPath }: GraphMapSettingOptions): GraphMapSetting {
  const file = settingsPath ?? "settings.yaml";
  const cannotNow = (): string | null => {
    if (store === null) return off;
    const whole = store.settings();
    return whole.ok ? null : `${file} cannot be used: ${whole.problem}. Fix or delete the file.`;
  };
  const read = (): GraphMapSettings => {
    const { problem, ...keys } = readGraphMapKeys(store?.settingsText() ?? null);
    return { ...keys, off: cannotNow(), problem: problem === null ? null : `${file}: ${problem}, so the usual is taken` };
  };
  return {
    read,
    async set(change) {
      const cause = cannotNow();
      if (store === null || cause !== null) throw new HostError("not-ready", cause ?? off);
      try {
        await store.rewriteSettings((text) => withGraphMapKeys(text, change));
      } catch (err) {
        throw new HostError("io-error", err instanceof Error ? err.message : String(err));
      }
      return read();
    },
    onChange(listener) {
      let last = JSON.stringify(read());
      return store?.onChange((id) => {
        if (id !== null) return;
        const now = JSON.stringify(read());
        if (now === last) return;
        last = now;
        listener();
      }) ?? (() => undefined);
    },
  };
}
