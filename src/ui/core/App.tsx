// The app shell: one bundle for every surface. What the handshake answered decides what renders —
// the "no Pomade host" state, a refusal, or the view the frame was opened for.

import { memo, useCallback, type ReactElement } from "react";
import type { ConnectResult, HostClient } from "pomade-kit/sdk";

import { GraphPage } from "../analysis/graph/GraphPage.tsx";
import { NumbersPage } from "../analysis/numbers/NumbersPage.tsx";
import { RunsPage } from "../analysis/runs/RunsPage.tsx";
import { SuggestionsPage } from "../analysis/suggestions/SuggestionsPage.tsx";
import { RosterTab } from "../roster/RosterTab.tsx";
import { SettingsPage } from "../settings/SettingsPage.tsx";
import { LiveNowPanel } from "../sessions/LiveNowPanel.tsx";
import { SessionsTab } from "../sessions/SessionsTab.tsx";
import { KeptPage } from "./KeptPage.tsx";
import { OpenTargets } from "./OpenTargets.tsx";
import type { PageProps } from "./page.ts";
import { pageNameOf, shownOf, type Place } from "./places.ts";
import { analysisPageOf, viewFor, type AnalysisPage, type TabViewName } from "./routes.ts";
import { TabView } from "./TabView.tsx";
import { ThemeOf } from "./theme.ts";
import { NoHost, Rejected } from "./Unavailable.tsx";
import { usePlaces, type TabPlaces } from "./usePlaces.ts";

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

const PageAt = memo(function PageAt({ host, place: { key, route, project }, follow }: { host: HostClient; place: Place; follow: TabPlaces["follow"] }): ReactElement {
  const navigate = useCallback((next: string) => follow(key, next), [follow, key]);
  return (
    <OpenTargets host={host} project={project} navigate={navigate}>
      <ViewOf view={viewFor("tab", route) as TabViewName} host={host} route={route} navigate={navigate} />
    </OpenTargets>
  );
});

function Tab({ host }: { host: HostClient }): ReactElement {
  const { places, follow, choose, back } = usePlaces(host);
  const shown = shownOf(places);
  const before = places[places.length - 2];
  return (
    <TabView host={host} view={viewFor("tab", shown.route) as TabViewName} route={shown.route} navigate={choose} back={before === undefined ? null : { page: pageNameOf(before.route), go: back }}>
      {places.map((place) => (
        <KeptPage key={place.key} shown={place === shown}>
          <PageAt host={host} place={place} follow={follow} />
        </KeptPage>
      ))}
    </TabView>
  );
}

function Hosted({ host }: { host: HostClient }): ReactElement {
  return <ThemeOf host={host}>{host.welcome.surface === "panel" ? <LiveNowPanel host={host} /> : <Tab host={host} />}</ThemeOf>;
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
