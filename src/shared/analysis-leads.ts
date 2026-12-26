// The agents that lead the runs of the analysis, as the backend, the command and the UI know them (docs/contracts/analysis.md "Starting an analysis"). The
// app runs such an agent itself, with no tab, in a session of its keeper; a tab can be opened on that session and closed again while it goes on.
//
// The shapes are type aliases, so they are JSON values to the broker as they are.

import type { SourceRef } from "./analysis-runs.ts";
import type { StartKind } from "./analysis-starting.ts";

export const ANALYSIS_LEADS_METHOD = "analysis.leads";
export const ANALYSIS_STOP_METHOD = "analysis.stop";

/** How a lead ended. `reason`: why it failed, for the user, without a capital or a full stop; `null` when it did not. */
export type LeadEnd = {
  at: string;
  state: "done" | "failed" | "stopped-by-you";
  reason: string | null;
};

export type LeadTold = {
  /** Its session in the keeper of `app`: what `tabs.openAttached` opens while it goes on. */
  lead: string;
  app: string;
  /** What it was started for. */
  what: StartKind;
  /** The run it leads; `null`: it has begun none. */
  run: number | null;
  /** The agent's own session; `null` while it is not known. */
  session: string | null;
  /** What its run took, or before there is one, what it was started for by name. */
  sources: SourceRef[];
  startedAt: string;
  /** Since when it waits for the user; `null`: it does not. */
  waitsSince: string | null;
  /** `null`: it goes on. */
  ended: LeadEnd | null;
};

/** Those that go on, and of each kind of start the last one that ended. `app` is Runner's for one that a schedule started. */
export type Leads = { leads: LeadTold[] };

export type StopLeadParams = { lead: string };

/** The one that goes on for a kind of start; the latest, when an earlier one is about to end. */
export const leadOn = (leads: readonly LeadTold[], what: StartKind): LeadTold | null => leads.filter((one) => one.what === what && one.ended === null).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0] ?? null;

/** The last one of a kind, when it has ended and none goes on. */
export const leadEnded = (leads: readonly LeadTold[], what: StartKind): LeadTold | null => (leadOn(leads, what) === null ? (leads.find((one) => one.what === what && one.ended !== null) ?? null) : null);
