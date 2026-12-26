// What the pages of the analysis share, on a page of its own for `e2e/analysis-parts.spec.ts`: every part with made-up data, and the hooks that
// read the API over a host that answers from here. The spec speaks to it through `window.parts`.

import { StrictMode, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { HostError, applyTheme, type HostClient, type JsonValue } from "pomade-kit/sdk";

import "pomade-kit/tokens.css";
import "../../src/ui/core/base.css";
import { ANALYSIS_LIST_METHOD, type AnalysisList } from "../../src/shared/analysis-runs.ts";
import type { ScheduleFields } from "../../src/shared/analysis-starting.ts";
import { GRAPH_LATELY_METHOD, type GraphLately } from "../../src/shared/graph-page.ts";
import { SESSIONS_GET_METHOD } from "../../src/shared/sessions.ts";
import { testSession } from "../../src/shared/test-sessions.ts";
import { useGraphLately } from "../../src/ui/analysis/data/useGraph.ts";
import { useRuns } from "../../src/ui/analysis/data/useRuns.ts";
import { Page, PageBody, PageHead, PageToolbar } from "../../src/ui/analysis/parts/Page.tsx";
import { ProjectFilter } from "../../src/ui/analysis/parts/ProjectFilter.tsx";
import { ScheduleField } from "../../src/ui/analysis/parts/ScheduleField.tsx";
import { States } from "../../src/ui/analysis/parts/States.tsx";
import { Unanswered } from "../../src/ui/analysis/parts/Unanswered.tsx";
import { Button } from "../../src/ui/core/Button.tsx";
import { useOpenTarget } from "../../src/ui/core/open-target.ts";
import { OpenTargets } from "../../src/ui/core/OpenTargets.tsx";
import type { Parts } from "./parts.ts";

const listeners = new Map<string, Set<() => void>>();
const parts: Parts = {
  asked: [],
  saved: [],
  projects: 3,
  list: { version: 1, length: 5 },
  refuse: null,
  opened: [],
  publish: (event) => [event, `agents:${event}`].forEach((name) => listeners.get(name)?.forEach((run) => run())),
};
(window as unknown as { parts: Parts }).parts = parts;

/** Pieces by twos of `parts.list`, whose version stands for what they say. */
function lately(params: { group?: string; after?: string }): GraphLately {
  const { version, length } = parts.list;
  const [of, from] = params.after?.split(":").map(Number) ?? [version, 0];
  const start = of === version ? (from ?? 0) : 0;
  const pieces = Array.from({ length: Math.max(0, Math.min(2, length - start)) }, (_, i) => {
    const id = `${params.group ?? "all"} v${version} #${start + i + 1}`;
    return { id, type: "fact", text: id, status: "active", quote: null, why: null, refused: [], once: false, date: null, dateFrom: null, projects: null, projectsFrom: null, session: null, sessionCount: 0, topics: [], contradicts: false, outcome: null, change: { what: "added", at: null, atFrom: null, session: null, by: null } } as const;
  });
  const next = start + 2 < length ? `${version}:${start + 2}` : null;
  return { folder: null, state: "ready", problem: null, signals: length, entities: 0, links: 0, databaseProblem: null, total: length, topics: [], topicsTotal: 0, next, startedOver: of !== version, by: null, pieces: pieces.map((piece) => ({ ...piece, topics: [], refused: [] })) };
}

const RUNS: AnalysisList = { totals: { waiting: 3, running: 0, analysed: 1200, failed: 2, skipped: 0 }, lastRun: null, running: [], next: { sessions: null, work: null }, items: [], since: "2026-12-01T00:00:00.000Z", skillNotes: [] };

const host = {
  welcome: { appId: "agents", project: { id: "alpha", name: "Alpha" } },
  events: {
    subscribe: (name: string, run: () => void) => {
      const all = listeners.get(name) ?? new Set();
      listeners.set(name, all.add(run));
      return Promise.resolve({ close: () => Promise.resolve(all.delete(run)) });
    },
  },
  project: { list: () => Promise.resolve({ projects: Array.from({ length: parts.projects }, (_, i) => ({ id: `p${i + 1}`, name: `Project ${i + 1}` })), groups: [] }) },
  tabs: { openApp: (params: JsonValue) => Promise.resolve(parts.opened.push(params)) },
  apps: {
    call: async (_app: string, method: string, params: JsonValue) => {
      parts.asked.push({ method, params });
      await new Promise((done) => setTimeout(done, 300));
      if (parts.refuse !== null) throw new HostError("io-error", parts.refuse);
      if (method === GRAPH_LATELY_METHOD) return lately(params as { group?: string });
      if (method === ANALYSIS_LIST_METHOD) return RUNS;
      if (method === SESSIONS_GET_METHOD) {
        const { id } = params as { id: string };
        if (id === "gone") throw new HostError("not-found", "no such session");
        return { session: testSession({ id, attribution: { projects: [id], by: "folder", sharedFolder: false } }) };
      }
      throw new HostError("unknown-method", method);
    },
  },
} as unknown as HostClient;

type State = "waiting" | "failed" | "analysed";

function Parts(): ReactElement {
  const [state, setState] = useState<State>("waiting");
  const [project, setProject] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<ScheduleFields | null>({ daily: { at: "3:00" } });
  const [group, setGroup] = useState("one");
  const runs = useRuns(host, { limit: 5 });
  const graph = useGraphLately(host, { group, limit: 2 });
  const totals = runs.value?.totals;
  const open = useOpenTarget();
  return (
    <Page testId="parts">
      <PageHead title="Parts" scope="All projects">
        <Button kind="primary">Run now</Button>
      </PageHead>
      <PageToolbar>
        <ProjectFilter host={host} value={project} onChange={setProject} />
        <States
          label="State"
          value={state}
          onChange={setState}
          options={[
            { id: "waiting", label: "Waiting", count: totals?.waiting ?? 0, title: "Read in the next run" },
            { id: "failed", label: "Failed", count: totals?.failed ?? 0, title: "Not read", bad: true },
            { id: "analysed", label: "Analyzed", count: totals?.analysed ?? 0, title: "Read" },
          ]}
        />
      </PageToolbar>
      <PageBody>
        <p>
          <ScheduleField
            schedule={schedule}
            words={schedule === null ? "on Jan 1, 2027 at 9:00" : "daily at 3:00"}
            label="When"
            testId="when"
            onChange={(next) => {
              parts.saved.push(next);
              setSchedule(next);
            }}
          />
        </p>
        <Button data-testid="unknown-schedule" onClick={() => setSchedule(null)}>
          Another schedule
        </Button>
        <Button data-testid="other-group" onClick={() => setGroup(group === "one" ? "two" : "one")}>
          Other group
        </Button>
        {["alpha", "beta", "gone"].map((id) => (
          <Button key={id} data-testid={`open-${id}`} onClick={() => open({ kind: "session", id, results: true })}>
            {id}
          </Button>
        ))}
        <Button data-testid="open-piece" onClick={() => open({ kind: "piece", id: "sig-0012" })}>
          Piece
        </Button>
        {graph.pages === null ? (
          <Unanswered what="the graph" problem={graph.problem} />
        ) : (
          <ul data-testid="pieces" data-current={graph.current}>
            {graph.pages.flatMap((page) => (page.by === null ? page.pieces : [])).map((piece) => (
              <li key={piece.id}>{piece.text}</li>
            ))}
          </ul>
        )}
        <Button data-testid="more" disabled={graph.more === null} onClick={() => graph.more?.()}>
          {graph.loading ? "Reading…" : "More"}
        </Button>
      </PageBody>
    </Page>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("no #root");
applyTheme("light");
createRoot(root).render(
  <StrictMode>
    <OpenTargets host={host} project="alpha" navigate={(route) => parts.opened.push(route)}>
      <Parts />
    </OpenTargets>
  </StrictMode>,
);
