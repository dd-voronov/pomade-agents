// The part Analysis of a session's panel: what the analysis found in the session.

import type { ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { Session } from "../../../shared/sessions.ts";

export interface SessionResultsProps {
  host: HostClient;
  session: Session;
  /** The tab's route has it open: a link from another page led here (`sessionResultsRoute`). */
  open: boolean;
  /** Opens or closes it in the route, so that a reload shows the same. */
  onOpen: (open: boolean) => void;
}

/** Nothing shows until there is something to tell. */
export function SessionResults({ session, open }: SessionResultsProps): ReactElement {
  return <section hidden data-testid="session-results" data-session={session.id} data-open={open ? "" : undefined} />;
}
