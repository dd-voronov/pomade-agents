// The mark of a session an agent provider runs: a chip with the provider's icon and the task the session
// works on, or its role when it has no task — without the icon where the kind's stands before the name — purple when it works for a group. Its tooltip says it in
// full. Every text is the provider's: shown as text, the icon only as an image.

import { createContext, useContext, type ReactElement } from "react";

import { ProviderIcon } from "../core/ProviderIcon.tsx";
import { worksForGroup } from "../../shared/providers.ts";
import type { Session } from "../../shared/sessions.ts";
import { Highlighted } from "./Highlight.tsx";
import { NO_NAMES, markInFull, markText, providerName, type ReportedNames } from "./reported-model.ts";
import styles from "./SessionMark.module.css";

/** What the ids in the sessions' reports are called; the Sessions tab provides it. */
export const Reported = createContext<ReportedNames>(NO_NAMES);

/** The icon of the provider `app`; nothing while its agent is not known. */
export function ReportedIcon({ app, size }: { app: string; size: number }): ReactElement | null {
  const icon = useContext(Reported).agents.get(app)?.agent.icon;
  return icon === undefined ? null : <ProviderIcon icon={icon} size={size} />;
}

/** `className` places the chip where it shows. */
export function SessionMark({ session, className }: { session: Session; className: string | undefined }): ReactElement | null {
  const { agents, groups } = useContext(Reported);
  const report = session.reported;
  if (report === null) return null;
  return (
    <span
      className={[styles.chip, className].filter(Boolean).join(" ")}
      title={`${markInFull(report, groups)}, started by ${providerName(report.app, agents)}`}
      data-group={worksForGroup(report) ? "" : undefined}
      data-testid="session-mark"
    >
      {session.kind !== "crew" && <ReportedIcon app={report.app} size={11} />}
      <span className={styles.text}>
        <Highlighted text={markText(report)} />
      </span>
    </span>
  );
}
