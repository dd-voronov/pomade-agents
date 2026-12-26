// The app shell: one bundle for every surface. What the handshake answered decides what renders —
// the "no Pomade host" state, a refusal, or the view the frame was opened for.

import type { ReactElement } from "react";
import type { ConnectResult, HostClient } from "pomade-kit/sdk";

import { GraphPage } from "../analysis/graph/GraphPage.tsx";
import { NumbersPage } from "../analysis/numbers/NumbersPage.tsx";
import { RunsPage } from "../analysis/runs/RunsPage.tsx";
import { SuggestionsPage } from "../analysis/suggestions/SuggestionsPage.tsx";
import { RosterTab } from "../roster/RosterTab.tsx";
import { SettingsPage } from "../settings/SettingsPage.tsx";
import { LiveNowPanel } from "../sessions/LiveNowPanel.tsx";
import { SessionsTab } from "../sessions/SessionsTab.tsx";
import { OpenTargets } from "./OpenTargets.tsx";
import type { PageProps } from "./page.ts";
import { analysisPageOf, viewFor, type AnalysisPage, type TabViewName } from "./routes.ts";
import { TabView } from "./TabView.tsx";
import { NoHost, Rejected } from "./Unavailable.tsx";
import { useRoute } from "./useRoute.ts";

const ANALYSIS: Record<AnalysisPage, (props: PageProps) => ReactElement> = { suggestions: SuggestionsPage, graph: GraphPage, runs: RunsPage };

function ViewOf({ view, host, route, navigate }: PageProps & { view: TabViewName }): ReactElement {
  switch (view) {
    case "sessions":
      return <SessionsTab host={host} route={route} navigate={navigate} />;
    case "numbers":
      return <NumbersPage host={host} route={route} navigate={navigate} />;
    case "roster":
      return <RosterTab host={host} route={route} navigate={navigate} />;
    case "analysis": {
      const Page = ANALYSIS[analysisPageOf(route)?.page ?? "suggestions"];
      return <Page host={host} route={route} navigate={navigate} />;
    }
    case "settings":
      return <SettingsPage host={host} />;
  }
}

function Hosted({ host }: { host: HostClient }): ReactElement {
  const { route, navigate } = useRoute(host);
  const view = viewFor(host.welcome.surface, route);
  if (view === "live-now") return <LiveNowPanel host={host} />;
  return (
    <OpenTargets host={host} navigate={navigate}>
      <TabView host={host} view={view} route={route} navigate={navigate}>
        <ViewOf view={view} host={host} route={route} navigate={navigate} />
      </TabView>
    </OpenTargets>
  );
}

export function App({ connection }: { connection: ConnectResult }): ReactElement {
  switch (connection.status) {
    case "no-host":
      return <NoHost />;
    case "rejected":
      return <Rejected reason={connection.reason} />;
    case "connected":
      return <Hosted host={connection.host} />;
  }
}
