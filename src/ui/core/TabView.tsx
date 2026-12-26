// The app's wide tab: a bar with the areas of the app and the gear, and the view below it.
// Pomade keeps one tab per app in a project (HOST-API §4 `tabs.openApp`), so all views live in
// it; switching is the tab navigating by itself (`navigate`, `tabs.setRoute`): the view changes at
// once and Pomade remembers the route. After a link to another page the bar has the way back.

import type { ReactElement, ReactNode } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { Areas } from "./Areas.tsx";
import { BackIcon, GearIcon } from "./icons.tsx";
import { SETTINGS_ROUTE, type TabViewName } from "./routes.ts";
import styles from "./TabView.module.css";

export interface TabViewProps {
  host: HostClient;
  view: TabViewName;
  route: string;
  navigate: (route: string) => void;
  /** The page the user came from by a link, and the step back to it; `null`: there is none. */
  back: { page: string; go: () => void } | null;
  children: ReactNode;
}

export function TabView({ host, view, route, navigate, back, children }: TabViewProps): ReactElement {
  return (
    <div className={styles.tab}>
      <nav className={styles.bar} aria-label="Agents views">
        <Areas host={host} view={view} route={route} navigate={navigate} />
        {back !== null && (
          <button type="button" className={styles.back} aria-label={`Back to ${back.page}`} title={`Back to ${back.page}, as you left it`} data-testid="way-back" onClick={back.go}>
            <BackIcon size={14} />
            <span>Back to {back.page}</span>
          </button>
        )}
        <button
          type="button"
          className={styles.gear}
          aria-label="Settings"
          title="Settings — sessions, archive, accounts, models, analysis, skill folders"
          aria-current={view === "settings" ? "page" : undefined}
          data-testid="view-settings"
          onClick={() => navigate(SETTINGS_ROUTE)}
        >
          <GearIcon />
        </button>
      </nav>
      <main className={styles.view}>{children}</main>
    </div>
  );
}
