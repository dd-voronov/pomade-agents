// Analysis › Graph as a map: the canvas with what lies over it, and the row of the page above it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { GraphMap as Map, GraphMapSettings, SetGraphMapParams } from "../../../shared/graph-map.ts";
import button from "../../core/FilterButton.module.css";
import { AnalysisIcon, EyeOffIcon, PlusIcon, UnpluggedIcon, WarningIcon } from "../../core/icons.tsx";
import { Button } from "../../core/Button.tsx";
import { usePageShown } from "../../core/page.ts";
import { StatePage } from "../../core/StatePage.tsx";
import { useTheme } from "../../core/theme.ts";
import type { ShowToast } from "../../core/useToast.ts";
import { hideTheSame } from "../data/map-settings.ts";
import { StaleMap, useGraphMap, useMapSettings, useQuestions, type MapQuestions } from "../data/useGraphMap.ts";
import { countText, numberText } from "../parts/format.ts";
import { lookIn } from "../parts/map-looks.ts";
import { refusalOf } from "../parts/problem.ts";
import { Unanswered } from "../parts/Unanswered.tsx";
import { CardFrame, CardPanel } from "./Cards.tsx";
import type { Hit } from "./drawing/hit.ts";
import { MapView } from "./drawing/MapView.ts";
import { Finder } from "./Finder.tsx";
import styles from "./GraphMap.module.css";
import { Hidden } from "./Hidden.tsx";
import { keepLarge, kept, keptLarge } from "./kept.ts";
import { Legend } from "./Legend.tsx";
import { relText, shareText } from "./map-words.ts";
import { useCard, type Choice } from "./useCard.ts";

/** After a switch was turned the map waits so long for the next one. */
const REST_MS = 450;
/** Sooner than this nothing is said of a map that is being made. */
const PATIENCE_MS = 500;
/** From this width on a card stands beside the map's middle, below it covers the bottom (`GraphMap.module.css` has the same). */
const WIDE = 760;
const CARD_WIDTH = 356;
const CARD_HEIGHT = 0.56;
/** A part that could not be had asks for the map again, but not more often. */
const AGAIN_MS = 1000;

export interface GraphMapProps {
  host: HostClient;
  now: Date;
  /** "List · Map". */
  views: ReactNode;
  /** A node to go to at once; `turn` tells one wish from the next. */
  goTo: { id: string; turn: number } | null;
  /** To the list; with a node, to that. */
  onList: (id: string | null) => void;
  toast: ShowToast;
}

/** Whether `on` has been so for `ms`. */
function useLasting(on: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [on, ms]);
  return on && lasting;
}

/** The map to show: the one that hides what the settings say, once the user is done turning switches. Until then the one before. */
function useShown(value: Map | null, settings: GraphMapSettings | null): { shown: Map | null; waits: boolean } {
  const [shown, setShown] = useState<Map | null>(null);
  const [rested, setRested] = useState(settings);
  const isResting = settings === rested || settings === null || rested === null || hideTheSame(settings, rested);
  useEffect(() => {
    const timer = setTimeout(() => setRested(settings), rested === null ? 0 : REST_MS);
    return () => clearTimeout(timer);
  }, [settings, rested]);
  const fits = value !== null && (settings === null || hideTheSame(value.settings, settings));
  if (value !== null && value !== shown && (shown === null || (fits && isResting))) setShown(value);
  return { shown, waits: shown !== null && settings !== null && !hideTheSame(shown.settings, settings) };
}

type Tip = { hit: Hit; x: number; y: number };
function tipOf(hit: Hit): [text: string, small: string | null] | null {
  switch (hit.is) {
    case "merged":
      return [countText(hit.count, "piece"), "Click to zoom in"];
    case "link":
      return [relText(hit.line.rel), null];
    case "tie":
      return [countText(hit.line.count, "shared piece"), null];
    case "node":
      return hit.name === "" ? null : [hit.name, null];
    case "area":
      return null;
  }
}

export default function GraphMap({ host, now, views, goTo, onList, toast }: GraphMapProps): ReactElement {
  const answer = useGraphMap(host);
  const settings = useMapSettings(host, answer.value?.user?.id ?? null);
  const { shown, waits } = useShown(answer.value, settings.value);
  const questions = useQuestions(host, shown?.map ?? null);
  const set = settings.value ?? shown?.settings ?? null;
  const look = lookIn(set?.look ?? "auto", useTheme().base);

  const stage = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<MapView | "none" | null>(null);
  /** The mark of the map that is drawn. */
  const [drawn, setDrawn] = useState<string | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [links, setLinks] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const [open, setOpen] = useState(false);
  const [fine, setFine] = useState(keptLarge);

  const turns = useRef(0);
  const [choice, setChoice] = useState<Choice | null>(() => (kept.id === null ? null : { is: "node", id: kept.id, fly: false, turn: 0 }));
  const choose = useCallback((next: Choice | null) => {
    setChoice(next);
    setTip(null);
    kept.id = next?.is === "node" ? next.id : null;
  }, []);
  const chooseNode = useCallback((id: string, fly: boolean) => choose({ is: "node", id, fly, turn: ++turns.current }), [choose]);

  // ── What could not be had ──
  const { refresh } = answer;
  const again = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onProblem = useCallback(
    (err: unknown) => {
      if (err instanceof StaleMap) refresh();
      else
        again.current ??= setTimeout(() => {
          again.current = null;
          refresh();
        }, AGAIN_MS);
    },
    [refresh],
  );
  useEffect(() => () => clearTimeout(again.current ?? undefined), []);

  // ── The map on its canvas ──
  const onClick = useRef<(hit: Hit | null) => void>(() => undefined);
  // A map that no one sees gives its memory back; it comes again where it was looked at.
  const isShown = usePageShown();
  useEffect(() => {
    if (stage.current === null || !isShown) return;
    const made = MapView.on(stage.current, "night", {
      onHover: (hit, { x, y }) => {
        made?.canvas.toggleAttribute("data-on", hit !== null);
        setTip((was) => (hit === null ? (was === null ? was : null) : { hit, x, y }));
      },
      onClick: (hit) => onClick.current(hit),
      onPlace: setPlace,
      onLinks: setLinks,
      onShown: (map) => setDrawn(map.map),
      onProblem,
    });
    setView(made ?? "none");
    if (made === null) return;
    const { canvas } = made;
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", "Map of the graph. Plus and minus zoom, 0 shows all of it, the arrows move. The search above finds any piece or topic, and the list has all of them.");
    canvas.dataset["testid"] = "map-canvas";
    return () => {
      kept.spot = made.spot;
      made.end();
      setView(null);
      setDrawn(null);
    };
  }, [onProblem, isShown]);

  const map = view === "none" ? null : view;
  useEffect(() => map?.setLook(look), [map, look]);
  const orphans = set?.orphans ?? false;
  useEffect(() => {
    if (map !== null && shown !== null && questions !== null) map.show({ ...shown, settings: { ...shown.settings, orphans } }, questions, kept.spot);
  }, [map, shown, questions, orphans]);

  useEffect(() => {
    onClick.current = (hit) => {
      if (hit === null) return choose(null);
      switch (hit.is) {
        case "node":
          if (hit.id !== null) chooseNode(hit.id, false);
          else questions?.names([hit.node]).then(([one]) => one != null && chooseNode(one.id, false), onProblem);
          return;
        case "area": {
          const id = shown?.areas[hit.area]?.id ?? null;
          return id === null ? choose({ is: "area", area: hit.area }) : chooseNode(id, false);
        }
        case "link":
          return choose({ is: "link", link: hit.line.link, line: hit.line });
        case "tie":
          return choose({ is: "tie", a: hit.line.a, b: hit.line.b, line: hit.line });
        case "merged":
      }
    };
  });
  const [went, setWent] = useState<number | null>(null);
  if (goTo !== null && goTo.turn !== went) {
    setWent(goTo.turn);
    setChoice({ is: "node", id: goTo.id, fly: true, turn: -goTo.turn });
  }

  // Links and strands are of one map only.
  const [chosenOn, setChosenOn] = useState(drawn);
  if (chosenOn !== drawn) {
    setChosenOn(drawn);
    if (chosenOn !== null && choice !== null && choice.is !== "node") setChoice(null);
  }

  const { card, missing } = useCard(questions, choice, onProblem);
  useLight(map, drawn !== null && drawn === shown?.map ? shown : null, questions, choice, onProblem);

  // ── What lies over the map ──
  const covered = useRef("");
  useLayoutEffect(() => {
    const box = stage.current?.getBoundingClientRect();
    if (map === null || box === undefined || stage.current === null) return;
    const over = [...stage.current.querySelectorAll<HTMLElement>("[data-over]")].map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return { x: left - box.left, y: top - box.top, width, height };
    });
    const by = choice === null ? { right: 0, bottom: 0 } : box.width > WIDE ? { right: CARD_WIDTH, bottom: 0 } : { right: 0, bottom: box.height * CARD_HEIGHT };
    const now = JSON.stringify([over, by]);
    if (now === covered.current) return;
    covered.current = now;
    map.setCovered(over, by);
  });

  const change = (params: SetGraphMapParams): void => {
    settings.set(params).catch((err: unknown) => {
      const { text, title } = refusalOf(err, "The map was not changed.");
      toast(text, null, title);
    });
  };
  const hide = (id: string): void => {
    choose(null);
    change({ hide: [id] });
  };

  useEffect(() => {
    if (!isShown) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "/" && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        field.current?.focus();
      } else if (event.key === "Escape" && choice !== null) {
        event.preventDefault();
        choose(null);
        map?.canvas.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [choice, choose, map, isShown]);

  const zoomIn = (): void => {
    if (map === null || shown === null || card?.is !== "card") return;
    const { card: node } = card;
    const area = node.card === "general" ? node.area : shown.areas.findIndex(({ id }) => id === node.id);
    if (area >= 0) map.flyToArea(area);
    else if (node.card !== "general" && node.spot.place !== null) map.fly({ ...node.spot.place, scale: Math.max(map.camera.scale * 1.8, 110) });
  };

  const making = useLasting(view !== "none" && (drawn === null || waits), PATIENCE_MS);
  const large = shown?.tooLarge ?? null;
  const nothing = shown !== null && shown.areas.length === 0;
  const hint = large !== null && !waits && !fine.includes(large.id) && set?.off === null && choice === null ? large : null;
  const width = map?.camera.width ?? 0;
  const said = tip === null ? null : tipOf(tip.hit);

  return (
    <>
      <div className={styles.bar}>
        {view !== "none" && <Finder host={host} questions={questions} areas={shown?.areas ?? []} placeholder="Search pieces and topics" title="Search pieces and topics, and go there (/)" testId="map-search" field={field} onPick={(id) => chooseNode(id, true)} />}
        {view !== "none" && shown !== null && set !== null && (
          <>
            <button
              type="button"
              className={button.button}
              title="Show pieces and topics that are linked to nothing, around the map"
              aria-pressed={orphans}
              data-on={orphans ? "" : undefined}
              disabled={set.off !== null}
              data-testid="map-orphans"
              onClick={() => change({ orphans: !orphans })}
            >
              <UnpluggedIcon size={14} />
              <span className={styles.word}>Orphans</span>
              <span className={styles.n}>{numberText(shown.orphans.count)}</span>
            </button>
            <Hidden host={host} questions={questions} map={answer.value ?? shown} settings={set} open={open} onOpen={setOpen} onChange={change} />
          </>
        )}
        {views}
      </div>
      <div ref={stage} className={styles.stage} data-look={look} data-card={choice === null ? undefined : ""} data-testid="map-stage">
        {view === "none" ? (
          <StatePage icon={<WarningIcon size={20} />} tone="warning" title="The map cannot be drawn here" testId="map-no-drawing" action={{ label: "Open the list", run: () => onList(null), testId: "map-open-list" }}>
            It needs WebGL2, which this window does not have. The list has the same pieces and topics.
          </StatePage>
        ) : shown === null && answer.problem !== null ? (
          <Unanswered what="the map" problem={answer.problem} />
        ) : (
          <>
            {nothing && <Nothing map={shown} settings={set} onHidden={() => setOpen(true)} onOrphans={() => change({ orphans: true })} />}
            {making && (
              <div className={drawn === null ? styles.wait : styles.renew} role="status" data-testid="map-making">
                Drawing the map…
              </div>
            )}
            {place !== null && (
              <div className={styles.place} data-over data-testid="map-place">
                {place}
              </div>
            )}
            {shown !== null && !nothing && <Legend look={look} links={links || (choice?.is === "node" && !shown.areas.some(({ id }) => id === choice.id))} />}
            {hint !== null && (
              <div className={styles.hint} role="status" data-over data-testid="map-hint">
                <span>
                  {hint.name} is linked to {shareText(hint.share)} of your pieces. Hide it from the map?
                </span>
                <Button data-testid="map-hint-hide" onClick={() => hide(hint.id)}>
                  Hide
                </Button>
                <button type="button" className={styles.quiet} title="It stays on the map, and this is not asked again" data-testid="map-hint-keep" onClick={() => setFine(keepLarge(hint.id))}>
                  Keep
                </button>
              </div>
            )}
            {shown !== null && map !== null && !nothing && <Zoom map={map} />}
            {tip !== null && said !== null && (
              <div className={styles.tip} style={{ top: tip.y + 14, ...(tip.x > width - 280 ? { right: width - tip.x + 12 } : { left: tip.x + 14 }) }} data-testid="map-tip">
                {said[0]}
                {said[1] !== null && <small>{said[1]}</small>}
              </div>
            )}
            {choice !== null && missing && (
              <CardFrame top="Gone" onClose={() => choose(null)}>
                <p className={styles.absent}>The graph does not have this any more.</p>
              </CardFrame>
            )}
            {choice !== null && card !== null && !missing && (
              <CardPanel
                card={card}
                areas={shown?.areas ?? []}
                now={now}
                orphansShown={orphans}
                onGo={(id) => chooseNode(id, true)}
                onZoomIn={zoomIn}
                onHide={hide}
                onShow={(what) => change(what === "orphans" ? { orphans: true } : "kind" in what ? { showKinds: [what.kind] } : { show: [what.id] })}
                onList={onList}
                onClose={() => choose(null)}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Lights on the map what is chosen, and goes there. `drawn`: the map, once it is on the canvas. */
function useLight(view: MapView | null, drawn: Map | null, questions: MapQuestions | null, choice: Choice | null, onProblem: (err: unknown) => void): void {
  /** The choice the map went to last: it goes to each only once. */
  const flown = useRef<Choice | null>(null);
  useEffect(() => {
    if (view === null || drawn === null || questions === null) return;
    if (choice === null) {
      view.light(null);
      return view.pick(null);
    }
    if (choice.is === "link" || choice.is === "tie") return view.pick(choice.line);
    if (choice.is === "area") return view.light(null);
    let on = true;
    const { id } = choice;
    Promise.all([questions.around({ id }), questions.card({ id })]).then(
      ([around, card]) => {
        if (!on) return;
        const area = drawn.areas.findIndex((one) => one.id === id);
        if (around === null || card === null || card.card === "general") return view.light(null);
        const { node, x, y, first, second, names } = around;
        const lit = { node, id, name: card.name, kind: card.kind, x, y, area: around.area, isArea: area >= 0, first, second, names };
        view.light(lit);
        if (!choice.fly || flown.current === choice) return;
        flown.current = choice;
        if (area >= 0) view.flyToArea(area);
        else view.flyToLit(lit);
      },
      (err: unknown) => {
        if (on) onProblem(err);
      },
    );
    return () => {
      on = false;
    };
  }, [view, drawn, questions, choice, onProblem]);
}

/** A map without an area: all is hidden, or nothing is linked to anything. */
function Nothing({ map, settings, onHidden, onOrphans }: { map: Map; settings: GraphMapSettings | null; onHidden: () => void; onOrphans: () => void }): ReactElement {
  const isHidden = map.hidden.length > 0 || (settings?.hiddenKinds.length ?? 0) > 0;
  const { count } = map.orphans;
  return isHidden ? (
    <StatePage icon={<EyeOffIcon size={20} />} title="Everything is hidden" testId="map-all-hidden" action={{ label: "See what is hidden", run: onHidden, testId: "map-see-hidden" }}>
      What is left has nothing to stand with. Show a kind or a single one again.
    </StatePage>
  ) : (
    <StatePage
      icon={<AnalysisIcon size={20} />}
      title="Nothing is linked yet"
      testId="map-nothing"
      {...(count > 0 && settings?.orphans === false ? { action: { label: "Show orphans", run: onOrphans, testId: "map-show-orphans" } } : {})}
    >
      The map shows how pieces hang together. {count > 0 ? `${countText(count, "piece is", "pieces are")} linked to nothing so far.` : "It fills with the next sessions."}
    </StatePage>
  );
}

function Zoom({ map }: { map: MapView }): ReactElement {
  return (
    <div className={styles.zoom} data-over>
      <button type="button" aria-label="Zoom in" title="Zoom in (+)" data-testid="map-plus" onClick={() => map.zoom(1)}>
        <PlusIcon size={14} />
      </button>
      <button type="button" aria-label="Zoom out" title="Zoom out (−)" data-testid="map-minus" onClick={() => map.zoom(-1)}>
        <Line d="M3 7h8" />
      </button>
      <button type="button" aria-label="Show all" title="Show all of it (0)" data-testid="map-home" onClick={() => map.home()}>
        <Line d="M2 5V2h3M9 2h3v3M12 9v3H9M5 12H2V9" />
      </button>
    </div>
  );
}
const Line = ({ d }: { d: string }): ReactElement => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
