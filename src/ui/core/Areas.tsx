// The areas in the tab's bar, in one raised switch: Sessions, Roster, Analysis. The chosen one opens in place and holds its pages, so
// one row leads everywhere. An area comes back where it was left, as long as the tab stays open.

import { useEffect, useRef, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import { useDecisions } from "../analysis/data/useDecisions.ts";
import { AREAS, areaOf, areaRoute, pageOf, type Area, type AreaId } from "./areas-model.ts";
import styles from "./Areas.module.css";
import { AnalysisIcon, RosterIcon, SessionsIcon } from "./icons.tsx";
import { analysisRoute, type TabViewName } from "./routes.ts";

const ICONS: Record<AreaId, ReactElement> = { sessions: <SessionsIcon />, roster: <RosterIcon />, analysis: <AnalysisIcon /> };

export interface AreasProps {
  host: HostClient;
  view: TabViewName;
  route: string;
  navigate: (route: string) => void;
}

export function Areas({ host, view, route, navigate }: AreasProps): ReactElement {
  const open = areaOf(view);
  /** The route each area was left at. */
  const left = useRef<Partial<Record<AreaId, string>>>({});
  useEffect(() => {
    if (open !== null) left.current[open] = route;
  }, [open, route]);

  return (
    <div className={styles.switch}>
      {AREAS.map((area) => {
        const chosen = area.id === open;
        const paged = area.pages.length > 0;
        const button = (
          <button
            key={area.id}
            type="button"
            className={styles.area}
            aria-current={!chosen ? undefined : paged ? "true" : "page"}
            data-testid={`view-${area.id}`}
            onClick={() => {
              if (!chosen || !paged) navigate(areaRoute(area, left.current[area.id]));
            }}
          >
            {ICONS[area.id]}
            {area.label}
          </button>
        );
        if (!chosen || !paged) return button;
        return (
          <div key={area.id} className={styles.opened}>
            {button}
            <i className={styles.rule} />
            {area.id === "analysis" ? <AnalysisPages host={host} area={area} view={view} route={route} navigate={navigate} /> : <Pages area={area} view={view} route={route} navigate={navigate} decide={null} />}
          </div>
        );
      })}
    </div>
  );
}

type PagesProps = Omit<AreasProps, "host"> & { area: Area };

/** Asks how much waits for a decision only while the area is open. */
function AnalysisPages({ host, ...pages }: PagesProps & { host: HostClient }): ReactElement {
  return <Pages {...pages} decide={useDecisions(host)} />;
}

function Pages({ area, view, route, navigate, decide }: PagesProps & { decide: number | null }): ReactElement {
  const shown = pageOf(view, route);
  return (
    <div className={styles.pages} role="group" aria-label={`${area.label} pages`}>
      {area.pages.map((page) => {
        const count = page.route === analysisRoute("suggestions") && decide !== null && decide > 0 ? decide : null;
        return (
          <button
            key={page.route}
            type="button"
            className={styles.page}
            aria-current={page.route === shown ? "page" : undefined}
            title={count === null ? undefined : `${count} ${count === 1 ? "waits" : "wait"} for your decision`}
            data-testid={`page-${page.route.replace("/", "-")}`}
            onClick={() => navigate(page.route)}
          >
            <span className={styles.word} data-text={page.label}>
              {page.label}
            </span>
            {count !== null && (
              <span className={styles.count} data-testid="decisions">
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
