// A session's kind as an icon: before the name in a row for every kind but Yours, and in menus and the
// detail panel for every kind. A grey line icon, never coloured, so it reads neither as a live state nor as a status.

import type { ReactElement } from "react";

import type { SessionKind } from "../../shared/session-kinds.ts";
import type { Session } from "../../shared/sessions.ts";
import { FlaskIcon, PersonIcon, ScriptIcon, TimerIcon, WheelIcon, type IconProps } from "../core/icons.tsx";
import { KIND_LABELS, kindTooltip } from "./kind-model.ts";
import styles from "./KindIcon.module.css";

const ICONS: Record<SessionKind, (props: IconProps) => ReactElement> = { yours: PersonIcon, crew: WheelIcon, job: TimerIcon, background: ScriptIcon, test: FlaskIcon };

export function KindGlyph({ kind, size = 14 }: { kind: SessionKind; size?: number }): ReactElement {
  const Icon = ICONS[kind];
  return <Icon size={size} />;
}

/** The icon in a session's row; nothing for a session of kind Yours. */
export function KindIcon({ session }: { session: Session }): ReactElement | null {
  const { kind } = session;
  if (kind === "yours") return null;
  return (
    <span className={styles.icon} role="img" aria-label={KIND_LABELS[kind]} title={kindTooltip(session)} data-kind={kind} data-testid="kind-icon">
      <KindGlyph kind={kind} />
    </span>
  );
}
