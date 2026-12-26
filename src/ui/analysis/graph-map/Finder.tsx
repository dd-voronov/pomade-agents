// A search field over the graph with what it finds under it, for the map: a hit is picked, not opened.

import { useEffect, useState, type ReactElement, type Ref } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { MapSpot } from "../../../shared/graph-map.ts";
import { CloseIcon, SearchIcon } from "../../core/icons.tsx";
import toolbar from "../../sessions/Toolbar.module.css";
import { useGraphSearch } from "../data/useGraph.ts";
import type { MapQuestions } from "../data/useGraphMap.ts";
import styles from "./GraphMap.module.css";
import { foundText } from "./map-words.ts";
import { Mark } from "./Mark.tsx";

const TYPING_MS = 120;
const MOST = 12;

export interface FinderProps {
  host: HostClient;
  questions: MapQuestions | null;
  /** Of the map, by index. */
  areas: readonly { name: string }[];
  placeholder: string;
  title?: string;
  testId: string;
  field?: Ref<HTMLInputElement>;
  /** Only what is not hidden, and the hits push down what is under the field instead of lying over it. */
  toHide?: boolean;
  onPick: (id: string) => void;
}

function useTyped(query: string): string {
  const [typed, setTyped] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setTyped(query), query === "" ? 0 : TYPING_MS);
    return () => clearTimeout(timer);
  }, [query]);
  return query === "" ? "" : typed;
}

/** Where they are on the map; those that are not known yet are absent. */
function useSpots(questions: MapQuestions | null, ids: readonly string[]): ReadonlyMap<string, MapSpot | null> {
  const [spots, setSpots] = useState<ReadonlyMap<string, MapSpot | null>>(new Map());
  const key = JSON.stringify(ids);
  useEffect(() => {
    const asked = JSON.parse(key) as string[];
    if (questions === null || asked.length === 0) return;
    let on = true;
    questions.spots(asked).then(
      (found) => {
        if (on) setSpots(new Map(asked.map((id, i) => [id, found[i] ?? null])));
      },
      // Hits are told without their place then.
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [questions, key]);
  return spots;
}

export function Finder({ host, questions, areas, placeholder, title, testId, field, toHide = false, onPick }: FinderProps): ReactElement {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const text = useTyped(query.trim());
  const { pages, current } = useGraphSearch(host, text === "" ? null : { text, replaced: true, limit: MOST });
  const page = text === "" ? undefined : pages?.[0];
  const hits = [
    ...(page?.topics ?? []).map(({ id, name, type, signals }) => ({ id, name, kind: type, count: signals })),
    ...(page?.items ?? []).map(({ id, text: name }) => ({ id, name, kind: null, count: 1 })),
  ].slice(0, MOST);
  const spots = useSpots(questions, hits.map(({ id }) => id));
  const found = hits.filter(({ id }) => !toHide || (spots.get(id)?.hiddenBy ?? null) === null);
  const chosen = Math.min(at, found.length - 1);
  const pick = (id: string): void => {
    setQuery("");
    setAt(0);
    onPick(id);
  };
  return (
    <div className={toHide ? styles.hideAnother : styles.finder}>
      <label className={`${toolbar.search} ${styles.search}`}>
        <span className={toolbar.glyph}>
          <SearchIcon size={14} />
        </span>
        <input
          ref={field}
          className={toolbar.field}
          value={query}
          maxLength={500}
          placeholder={placeholder}
          title={title}
          aria-label={placeholder}
          aria-autocomplete="list"
          spellCheck={false}
          data-testid={testId}
          onChange={(event) => {
            setQuery(event.target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            const hit = found[chosen];
            if (event.key === "Escape" && query !== "") {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            } else if (step !== 0 && found.length > 0) {
              event.preventDefault();
              setAt((chosen + step + found.length) % found.length);
            } else if (event.key === "Enter" && hit !== undefined) {
              pick(hit.id);
              event.currentTarget.blur();
            }
          }}
        />
        {query !== "" && (
          <button type="button" className={toolbar.clearSearch} aria-label="Clear the search" title="Clear the search" onClick={() => setQuery("")}>
            <CloseIcon size={12} />
          </button>
        )}
      </label>
      {page !== undefined && (current || found.length > 0) && (
        <div className={styles.found} data-testid={`${testId}-found`}>
          {found.length === 0 && <p className={styles.none}>Nothing found</p>}
          {found.map(({ id, name, kind, count }, i) => {
            const spot = spots.get(id) ?? null;
            const area = spot?.area == null ? null : (areas[spot.area]?.name ?? null);
            return (
              <button key={id} type="button" className={styles.foundRow} data-at={i === chosen ? "" : undefined} data-testid="found-row" data-id={id} onMouseEnter={() => setAt(i)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(id)}>
                <Mark kind={kind} />
                <span>{name}</span>
                <small>{foundText(kind, count, spot, area)}</small>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
