// "Analyze a session": any one of a kind that is read, also one that still runs, found by the words of its name or its project's.

import { useMemo, useState, type ReactElement } from "react";

import type { ListItem } from "../../../shared/analysis-runs.ts";
import type { Session } from "../../../shared/sessions.ts";
import { Menu, type MenuAnchor, type MenuEntry } from "../../core/Menu.tsx";
import { KindGlyph } from "../../sessions/KindIcon.tsx";
import { numberText } from "../parts/format.ts";
import { offeredSessions, type Offered } from "./runs-model.ts";

const SHOWN = 12;

export interface SessionPickerProps {
  anchor: MenuAnchor;
  /** `null`: they are not read yet. */
  sessions: ReadonlyMap<string, Session> | null;
  items: readonly ListItem[];
  names: ReadonlyMap<string, string>;
  now: Date;
  onPick: (picked: Offered) => void;
  onClose: () => void;
}

export function SessionPicker({ anchor, sessions, items, names, now, onPick, onClose }: SessionPickerProps): ReactElement {
  const [query, setQuery] = useState("");
  const hits = useMemo(() => (sessions === null ? null : offeredSessions(sessions.values(), items, names, query, now)), [sessions, items, names, query, now]);
  const entries: MenuEntry[] = [
    { kind: "search", value: query, placeholder: "Search the sessions", onChange: setQuery },
    ...(hits === null ? [{ kind: "note" as const, text: "Reading the sessions…" }] : hits.length === 0 ? [{ kind: "note" as const, text: query.trim() === "" ? "There is no session to read." : "No session has this name." }] : []),
    ...(hits ?? []).slice(0, SHOWN).map((one): MenuEntry => ({ kind: "item", id: one.session.id, label: one.name, detail: one.detail, glyph: <KindGlyph kind={one.session.kind} />, run: () => onPick(one) })),
    ...((hits?.length ?? 0) > SHOWN ? [{ kind: "note" as const, text: `${numberText((hits?.length ?? 0) - SHOWN)} more. Type to find one.` }] : []),
  ];
  return <Menu label="Analyze a session" wide testId="analyze-menu" anchor={anchor} onClose={onClose} entries={entries} />;
}
