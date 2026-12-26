// Analysis › Graph: the knowledge graph, looked through and searched. A list, newest change first, and beside it the node the route names; or a map
// of all of it (`../graph-map/`), which is loaded when it is opened.

import { Suspense, lazy, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement } from "react";

import type { GraphSeen } from "../../../shared/graph-page.ts";
import { AnalysisIcon, FolderIcon, WarningIcon } from "../../core/icons.tsx";
import { useOpenTarget } from "../../core/open-target.ts";
import { usePageShown, type PageProps } from "../../core/page.ts";
import { SETTINGS_ROUTE, analysisPageOf, graphKeysOf, graphRoute } from "../../core/routes.ts";
import { StatePage } from "../../core/StatePage.tsx";
import { Toast } from "../../core/Toast.tsx";
import { useNow } from "../../core/useNow.ts";
import { ALL_PROJECTS } from "../../core/useScopeName.ts";
import { useToast } from "../../core/useToast.ts";
import { useGraphSearch } from "../data/useGraph.ts";
import { countText } from "../parts/format.ts";
import { Page, PageHead } from "../parts/Page.tsx";
import { Unanswered } from "../parts/Unanswered.tsx";
import { filterParams, graphName, hasFilters, listParams, type GraphView, type Look } from "./graph-model.ts";
import styles from "./Graph.module.css";
import { GraphList, listed, type Place } from "./GraphList.tsx";
import { GraphToolbar } from "./GraphToolbar.tsx";
import { useLook, useView, walkBack, walkTo, walkedBefore } from "./look.ts";
import { NodePanel } from "./NodePanel.tsx";
import type LoadedMap from "../graph-map/GraphMap.tsx";
import { ViewSwitch } from "./ViewSwitch.tsx";

const GraphMap = lazy(() => import("../graph-map/GraphMap.tsx").catch(() => ({ default: MapMissing })));
/** The map's part of the app did not load. */
function MapMissing({ views, onList }: Pick<ComponentProps<typeof LoadedMap>, "views" | "onList">): ReactElement {
  return (
    <>
      <div className={styles.bar}>{views}</div>
      <StatePage icon={<WarningIcon size={20} />} tone="warning" title="The map did not load" testId="map-not-loaded" action={{ label: "Open the list", run: () => onList(null), testId: "map-open-list" }}>
        Close this page and open it again. The list has the same pieces and topics.
      </StatePage>
    </>
  );
}

/** A word is looked for when the typing rests this long. */
const TYPING_MS = 150;
const GRAPH_ROUTE = graphRoute(null);

/** `look` as the list is asked for: at once, but for what is being typed. */
function useSettled(look: Look): Look {
  const { query, keys } = look;
  const [settled, setSettled] = useState({ query, keys });
  // What became a chip is gone from the words at the same time.
  const typing = query !== "" && query !== settled.query && keys === settled.keys;
  useEffect(() => {
    const timer = setTimeout(() => setSettled({ query, keys }), typing ? TYPING_MS : 0);
    return () => clearTimeout(timer);
  }, [query, keys, typing]);
  return useMemo(() => (typing ? { ...look, query: settled.query } : look), [look, typing, settled.query]);
}

function Folder({ seen: { folder, state, signals }, onClick }: { seen: GraphSeen; onClick: () => void }): ReactElement {
  return (
    <button type="button" className={styles.folder} data-bad={state === "refused" ? "" : undefined} title="The graph this page looks at. Click to change its folder in Settings" data-testid="graph-folder" onClick={onClick}>
      <FolderIcon size={14} />
      <b>{graphName(folder?.shown ?? null)}</b>
      {folder !== null && <code title={folder.path}>{folder.shown.replace(/\/*$/, "/")}</code>}
      {state !== "refused" && <span>{countText(signals, "piece")}</span>}
    </button>
  );
}

export function GraphPage({ host, route, navigate }: PageProps): ReactElement {
  const now = useNow(60_000);
  const open = useOpenTarget();
  const isShown = usePageShown();
  const { toast, show } = useToast();
  const selected = analysisPageOf(route)?.target ?? null;
  const [look, setLook] = useLook(route, selected, navigate);
  const asked = useSettled(look);
  const found = useGraphSearch(host, listParams(asked, now));
  /** What the list that shows was asked for, for its words. */
  const [answered, setAnswered] = useState({ look: asked, pages: found.pages });
  if (found.current && (answered.pages !== found.pages || answered.look !== asked)) setAnswered({ look: asked, pages: found.pages });
  const list = useDeferredValue(answered);
  const rows = useMemo(() => listed(list.pages ?? [], list.look), [list]);

  // The end of rows that do not show yet is no place to read on from.
  const next = list.pages === found.pages ? found : { more: null, problem: null };

  const inRoute = graphKeysOf(route).length > 0;
  const [view, setView] = useView(selected !== null || inRoute);
  const { keys } = look;
  /** The list with a node open in it, or none. */
  const to = (node: string | null): void => navigate(graphRoute(node, keys));
  // A route that says nothing of the keys, such as the page's own in the bar, leaves the search as it was.
  useEffect(() => {
    if (isShown && view === "list" && keys.length > 0 && !inRoute) navigate(graphRoute(selected, keys));
  }, [isShown, view, keys, inRoute, selected, navigate]);
  const [goTo, setGoTo] = useState<{ id: string; turn: number } | null>(null);
  const showView = (next: GraphView): void => {
    setGoTo(null);
    setView(next);
    if (next === "map" && (selected !== null || inRoute)) navigate(GRAPH_ROUTE);
  };
  const field = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  /** The row that was opened last, for ↑ ↓ and to be found again when the list gets narrow or wide. */
  const cursor = useRef<Place | null>(null);
  const rowOf = (place: Place | null): HTMLElement | null => (place === null ? null : (scroll.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(place.key)}"]`) ?? null));

  const show1 = (place: Place): void => {
    cursor.current = place;
    to(place.id);
  };
  const close = (): void => {
    to(null);
    requestAnimationFrame(() => rowOf(cursor.current)?.focus({ preventScroll: true }));
  };
  const change = (next: Partial<Look>): void => {
    setLook(next);
    scroll.current?.scrollTo(0, 0);
  };

  useLayoutEffect(() => {
    if (selected === null || cursor.current?.id === selected) rowOf(cursor.current)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useEffect(() => {
    if (view === "map" || !isShown) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const at = event.target instanceof HTMLElement ? event.target : null;
      const typing = at instanceof HTMLInputElement;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        field.current?.focus();
      } else if (event.key === "Escape" && !typing && selected !== null) {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        // In the open node the arrows scroll, and in a field ↑ has nowhere to go.
        if (at?.closest("aside") != null || (typing && (at !== field.current || event.key === "ArrowUp"))) return;
        const { places } = rows;
        const known = cursor.current?.id === selected ? places.findIndex(({ key }) => key === cursor.current?.key) : -1;
        const from = known >= 0 ? known : places.findIndex(({ id }) => id === selected);
        const next = places[selected === null || from < 0 ? 0 : Math.max(0, Math.min(places.length - 1, from + (event.key === "ArrowDown" ? 1 : -1)))];
        if (next === undefined) return;
        event.preventDefault();
        show1(next);
        rowOf(next)?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const toSettings = (): void => navigate(SETTINGS_ROUTE);
  const first = found.pages?.[0];
  const body = ((): ReactElement => {
    if (first === undefined) return <Unanswered what="the graph" problem={found.problem} />;
    if (first.state === "refused") {
      return (
        <StatePage icon={<WarningIcon size={20} />} tone="warning" title="This folder cannot be used" testId="graph-refused" action={{ label: "Choose another folder", run: toSettings, testId: "graph-settings" }}>
          {first.problem} The app reads and writes nothing there. Sessions wait until the folder is changed.
        </StatePage>
      );
    }
    if (first.signals === 0) {
      return (
        <StatePage icon={<AnalysisIcon size={20} />} title="The graph is empty" testId="graph-empty" action={{ label: "Go to Runs", run: () => open({ kind: "page", page: "runs" }), testId: "graph-runs" }}>
          What later work needs comes here once a session is analyzed: decisions, preferences, ideas and what was learned.
        </StatePage>
      );
    }
    const views = <ViewSwitch view={view} onView={showView} />;
    if (view === "map") {
      return (
        <Suspense fallback={<div className={styles.bar}>{views}</div>}>
          <GraphMap
            host={host}
            now={now}
            views={views}
            goTo={goTo}
            onList={(id) => {
              showView("list");
              if (id !== null) to(id);
            }}
            toast={show}
          />
        </Suspense>
      );
    }
    return (
      <>
        <GraphToolbar host={host} now={now} look={look} onLook={change} choices={first.choices} sessions={first.sessions} field={field} views={views} />
        <div className={styles.split} data-open={selected === null ? undefined : ""}>
          <GraphList scroll={scroll} list={rows} look={list.look} now={now} selected={selected} onOpen={show1} next={next} onWrong={() => change({ wrong: true })} />
          {selected !== null && (
            <NodePanel
              host={host}
              id={selected}
              now={now}
              filters={hasFilters(look) ? filterParams(look, now) : null}
              onBack={
                walkedBefore(selected).length === 0
                  ? null
                  : () => {
                      const before = walkBack(selected);
                      if (before !== null) to(before);
                    }
              }
              onClose={close}
              onWalk={(id) => {
                walkTo(selected, id);
                to(id);
              }}
              onMap={(id) => {
                setGoTo({ id, turn: (goTo?.turn ?? 0) + 1 });
                setView("map");
                navigate(GRAPH_ROUTE);
              }}
              toast={show}
            />
          )}
        </div>
      </>
    );
  })();
  return (
    <Page testId="graph">
      <PageHead title="Graph" scope={ALL_PROJECTS}>
        {first !== undefined && <Folder seen={first} onClick={toSettings} />}
      </PageHead>
      {body}
      {toast !== null && <Toast key={toast.key} toast={toast} />}
    </Page>
  );
}
