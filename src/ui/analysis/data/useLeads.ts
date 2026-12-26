// The agents that lead the runs of the analysis, with no tab (docs/contracts/analysis.md "Starting an analysis"): which go on, how the last ones ended, and the
// two things the user does with one: open a tab on its session, and stop it.

import { useCallback, useState } from "react";
import { HostError, type HostClient } from "pomade-kit/sdk";

import { isLeads } from "../../../shared/analysis-answers.ts";
import { ANALYSIS_LEADS_METHOD, ANALYSIS_STOP_METHOD, type LeadTold, type Leads as Told } from "../../../shared/analysis-leads.ts";
import { ANALYSIS_CHANGED_EVENT } from "../../../shared/analysis-runs.ts";
import { START_NAMES } from "../../../shared/analysis-starting.ts";
import { LEAST_POMADE } from "../../../shared/least-pomade.ts";
import { callOwn, useAnswer, type Asked } from "../../core/useAnswer.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { refusalOf } from "../parts/problem.ts";

const LEADS: Asked<Told> = { method: ANALYSIS_LEADS_METHOD, isAnswer: isLeads, events: [ANALYSIS_CHANGED_EVENT] };
const NONE: readonly LeadTold[] = [];
/** The agent has some seconds to end by itself. */
const STOP_TIMEOUT_MS = 15_000;

export interface Leads {
  leads: readonly LeadTold[];
  /** Open a tab on its session beside this one, or bring that tab to the front. Closing the tab stops nothing. */
  open: (lead: LeadTold) => void;
  stop: (lead: LeadTold) => void;
  stopping: boolean;
}

export function useLeads(host: HostClient, show: ShowToast): Leads {
  const { value, change } = useAnswer(host, LEADS);
  const [stopping, setStopping] = useState(false);
  const open = useCallback(
    ({ app, lead, what }: LeadTold): void => {
      host.tabs.openAttached({ session: { app, session: lead }, title: START_NAMES[what] }).catch((err: unknown) => {
        if (err instanceof HostError && err.code === "unknown-method") show(`The session was not opened. It needs Pomade ${LEAST_POMADE} or later.`, null, err.message);
        else {
          const { text, title } = refusalOf(err, "The session was not opened.");
          show(text, null, title);
        }
      });
    },
    [host, show],
  );
  const stop = useCallback(
    ({ lead }: LeadTold): void => {
      setStopping(true);
      change(() => callOwn(host, ANALYSIS_STOP_METHOD, { lead }, isLeads, STOP_TIMEOUT_MS))
        .then(() => show("The run is stopped. What was handed in stays, and the next run takes the rest.", null))
        .catch((err: unknown) => {
          const { text, title } = refusalOf(err, "The run was not stopped.");
          show(text, null, title);
        })
        .finally(() => setStopping(false));
    },
    [host, change, show],
  );
  return { leads: value?.leads ?? NONE, open, stop, stopping };
}
