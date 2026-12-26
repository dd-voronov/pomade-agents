// A session row's menu (ARCHITECTURE §2.7): Open / Resume, Rename and Move to project for the one session
// it was opened on (no Move to project for one reported for a group; Dismiss for a crashed one), then Set status and
// Change kind. The first ones show only when the menu acts on that session alone; Set status, Change kind and Analyze act on
// every checked session when the row is one of several checked. Also the Move to project and the Kind menus themselves,
// which the detail panel's buttons open too, and the menu beside the title of Sessions.

import type { SessionStatus } from "pomade-kit/protocol";
import { SESSION_STATUSES } from "pomade-kit/protocol";

import { AnalysisIcon, CloseIcon, MoveIcon, PencilIcon } from "../core/icons.tsx";
import type { MenuEntry } from "../core/Menu.tsx";
import { SESSION_KINDS, type SessionKind } from "../../shared/session-kinds.ts";
import type { Session } from "../../shared/sessions.ts";
import { currentTarget, type MoveTarget } from "./edit-model.ts";
import { KIND_DETAILS, KIND_LABELS } from "./kind-model.ts";
import { KindGlyph } from "./KindIcon.tsx";
import { openKind, openLabel, openRefusal } from "./open-model.ts";
import { OpenGlyph } from "./OpenGlyph.tsx";
import { canMove } from "./reported-model.ts";
import { scopeOptions } from "./scope-model.ts";
import { StatusMark } from "./StatusGroup.tsx";
import { STATUS_LABELS, statusKey, statusOf } from "./table-model.ts";

export interface RowMenuActions {
  /** Open the session's page or tab, or resume it. */
  open: (session: Session) => void;
  setStatus: (ids: readonly string[], status: SessionStatus) => void;
  /** Open the Kind menu for `ids` in this one's place. */
  changeKind: (ids: readonly string[]) => void;
  /** Take note of the session's crash. */
  dismissCrash: (id: string) => void;
  /** Select the session and rename it in the detail panel. */
  rename: (id: string) => void;
  /** Select the session and open Move to project under the detail panel's button. */
  move: (id: string) => void;
  /** Analyze the sessions of the menu that an analysis reads; `null`: there is none. `off`: why it cannot be done now. */
  analyze: { label: string; off: string | null; run: () => void } | null;
}

/** The menu of `session`'s row, acting on `targets` (the row alone, or every checked row). */
export function rowMenuEntries(session: Session, targets: readonly string[], actions: RowMenuActions): MenuEntry[] {
  const many = targets.length > 1;
  const current = statusOf(session);
  const entries: MenuEntry[] = [];
  if (!many) {
    const refusal = openRefusal(session);
    entries.push(
      { kind: "item", id: "open", label: openLabel(session), glyph: <OpenGlyph kind={openKind(session)} size={14} />, ...(refusal === null ? {} : { disabled: { why: refusal } }), run: () => actions.open(session) },
      ...(session.crashedAt === null ? [] : [{ kind: "item" as const, id: "dismiss", label: "Dismiss the crash", glyph: <CloseIcon size={14} />, run: () => actions.dismissCrash(session.id) }]),
      { kind: "item", id: "rename", label: "Rename", glyph: <PencilIcon size={14} />, trail: "F2", run: () => actions.rename(session.id) },
    );
    if (canMove(session)) entries.push({ kind: "item", id: "move", label: "Move to project…", glyph: <MoveIcon size={14} />, run: () => actions.move(session.id) });
    entries.push({ kind: "separator" });
  }
  entries.push({ kind: "head", label: many ? `Set status · ${targets.length} sessions` : "Set status" });
  for (const status of SESSION_STATUSES) {
    entries.push({
      kind: "item",
      id: `status-${status}`,
      label: STATUS_LABELS[status],
      glyph: <StatusMark status={status} />,
      ...(many ? {} : { checked: status === current }),
      trail: statusKey(status),
      run: () => actions.setStatus(targets, status),
    });
  }
  entries.push(
    { kind: "separator" },
    { kind: "item", id: "kind", label: many ? `Change kind · ${targets.length} sessions…` : "Change kind…", glyph: <KindGlyph kind={session.kind} />, run: () => actions.changeKind(targets) },
  );
  const { analyze } = actions;
  if (analyze !== null) entries.push({ kind: "item", id: "analyze", label: analyze.label, glyph: <AnalysisIcon size={14} />, ...(analyze.off === null ? {} : { disabled: { why: analyze.off } }), run: analyze.run });
  return entries;
}

/** The Kind menu of `sessions`: every kind, the one session's own checked (picking it changes nothing), and, once
 *  the user set one, Let the app decide. */
export function kindMenuEntries(sessions: readonly Session[], setKind: (kind: SessionKind | null) => void): MenuEntry[] {
  const one = sessions.length === 1 ? sessions[0] : undefined;
  const entries: MenuEntry[] = [
    { kind: "head", label: one === undefined ? `Kind · ${sessions.length} sessions` : "Kind" },
    ...SESSION_KINDS.map(
      (kind): MenuEntry => ({
        kind: "item",
        id: `kind-${kind}`,
        label: KIND_LABELS[kind],
        detail: KIND_DETAILS[kind],
        glyph: <KindGlyph kind={kind} />,
        ...(one === undefined ? {} : { checked: one.kind === kind }),
        run: () => setKind(kind),
      }),
    ),
  ];
  if (sessions.some((session) => session.kindByHand)) {
    const detail = one === undefined ? "Take back the kinds you set" : `The app found: ${KIND_LABELS[one.kindFound]}`;
    entries.push({ kind: "separator" }, { kind: "item", id: "kind-auto", label: "Let the app decide", detail, run: () => setKind(null) });
  }
  return entries;
}

/** Move to project for `session`: every place in `targets`, the one it shows in now checked (picking
 *  it changes nothing). */
export function moveMenuEntries(session: Session, targets: readonly MoveTarget[], moveTo: (target: MoveTarget) => void): MenuEntry[] {
  const current = currentTarget(session);
  return [
    { kind: "head", label: "Move to project" },
    ...targets.map(
      (target): MenuEntry => ({
        kind: "item",
        id: `move-${target.id}`,
        label: target.name,
        checked: target.id === current,
        run: () => {
          if (target.id !== current) moveTo(target);
        },
      }),
    ),
  ];
}

/** Whose sessions to list: `scope` is the choice now. */
export function scopeMenuEntries(projects: readonly { id: string; name: string }[], scope: string, choose: (scope: string) => void, search: { value: string; onChange: (query: string) => void }): MenuEntry[] {
  const { searched, all, found } = scopeOptions(projects, search.value);
  const item = ({ id, label }: { id: string; label: string }): MenuEntry => ({ kind: "item", id: `scope-${id}`, label, checked: id === scope, run: () => choose(id) });
  return [
    ...(searched ? [{ kind: "search" as const, placeholder: "Search projects", ...search }] : []),
    ...(all === null ? [] : [item(all), { kind: "separator" as const }]),
    ...found.map(item),
    ...(found.length === 0 ? [{ kind: "note" as const, text: "Nothing found" }] : []),
  ];
}
