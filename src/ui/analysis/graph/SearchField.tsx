// The Graph's search field: plain words, and keys that turn into chips. Its menu offers the keys, the sessions of the graph and the outcomes.

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { SessionCounted } from "../../../shared/graph-page.ts";
import { CloseIcon, SearchIcon } from "../../core/icons.tsx";
import menu from "../../core/Menu.module.css";
import { GRAPH_KEYS, type GraphKey, type GraphKeyName } from "../../core/routes.ts";
import toolbar from "../../sessions/Toolbar.module.css";
import { useGraphLately, useGraphSearch } from "../data/useGraph.ts";
import { countText, dayText } from "../parts/format.ts";
import { unansweredText } from "../parts/problem.ts";
import type { Look } from "./graph-model.ts";
import graph from "./Graph.module.css";
import { OUTCOMES, joined, readKeys, sameKind, typedAt, written } from "./search-keys.ts";
import styles from "./SearchField.module.css";

/** The field takes the focus back without opening its menu. */
let quiet = false;
export function focusQuietly(field: HTMLElement | null): void {
  quiet = true;
  field?.focus();
  quiet = false;
}

const PLACEHOLDER = "Search pieces, quotes and topics";
const KEYS: Record<GraphKeyName, { example: string; detail: string }> = {
  "session-name": { example: "grilling", detail: "All sessions with this in their name" },
  "session-id": { example: "5666bb71…", detail: "One session, by its id" },
  outcome: { example: "new", detail: "What became of a find: new, repeat, replaces, contradicts" },
};
/** The sessions offered at once. */
const SHOWN = 7;
const TYPING_MS = 150;
/** How long the keys show in a field that has something in it already. */
const HINT_MS = 3000;

interface Option {
  id: string;
  label: ReactElement | string;
  detail?: string;
  trail?: string;
  run: () => void;
}
interface Offer {
  head: string;
  options: Option[];
  note?: string;
}

/** `value`, once it rests. */
function useRested(value: string): string {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setRested(value), TYPING_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return value === "" ? "" : rested;
}

interface Suggested {
  sessions: readonly SessionCounted[];
  /** Of these in all, and the pieces that come from them. */
  total: number;
  pieces: number;
  /** Why there are none to show; `null`: there are none. */
  waits: string | null;
}
/** The sessions of the graph that `part` may mean; the latest ones while it is empty. `key`: `null` asks for nothing. An id is looked for whole, and
 *  by its beginning among the latest. */
function useSuggested(host: HostClient, key: GraphKeyName | null, part: string): Suggested {
  const rested = useRested(part);
  const of = key === "outcome" ? null : key;
  const latest = useGraphLately(host, of !== null && (part === "" || of === "session-id") ? { by: "session", limit: SHOWN + 3 } : null);
  const found = useGraphSearch(host, of === null || rested === "" ? null : { ...(of === "session-id" ? { session: rested } : { sessionName: rested }), replaced: true, limit: 1 });
  const late = (latest.pages ?? []).flatMap((page) => (page.by === "session" ? page.sessions : [])).flatMap(({ session, signals, more }) => (session === null ? [] : [{ ...session, signals: signals.length + more }]));
  const [first] = found.pages ?? [];
  const waiting = (problem: unknown): string => {
    const { title } = unansweredText("the sessions", problem);
    return problem === null ? `${title}…` : title;
  };
  if (part === "") return { sessions: late, total: late.length, pieces: 0, waits: latest.pages === null ? waiting(latest.problem) : null };
  if (of === "session-id") {
    const begin = late.filter(({ id }) => id.startsWith(part.toLowerCase()));
    const exact = (found.current ? (first?.sessions ?? []) : []).filter(({ id }) => begin.every((one) => one.id !== id));
    const sessions = [...exact, ...begin];
    return { sessions, total: sessions.length, pieces: 0, waits: null };
  }
  return { sessions: first?.sessions ?? [], total: first?.sessionsTotal ?? 0, pieces: first?.total ?? 0, waits: first === undefined ? waiting(found.problem) : null };
}

export interface SearchFieldProps {
  host: HostClient;
  look: Look;
  onLook: (next: Partial<Look>) => void;
  /** The names of sessions that are searched by id, as far as they are known. */
  sessions: readonly SessionCounted[];
  now: Date;
  field: RefObject<HTMLInputElement>;
}

export function SearchField({ host, look: { query, keys }, onLook, sessions, now, field }: SearchFieldProps): ReactElement {
  const listId = useId();
  const [open, setOpen] = useState(false);
  /** The keys show for a while, for the field was clicked with something in it; each click is another number. 0: they do not. */
  const [hint, setHint] = useState(0);
  const [over, setOver] = useState(false);
  const [at, setAt] = useState(-1);
  /** The session that was picked, by name, until the list says it. */
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = typedAt(query);
  const suggested = useSuggested(host, open ? typed.key : null, typed.part);
  const empty = query === "" && keys.length === 0;

  const close = (): void => {
    setOpen(false);
    setHint(0);
    setOver(false);
    setAt(-1);
  };
  const show = (): void => {
    close();
    setOpen(true);
  };
  const click = (): void => {
    show();
    if (!empty) setHint(hint + 1);
  };
  const held = over || at >= 0;
  useEffect(() => {
    if (hint === 0 || held) return;
    const timer = setTimeout(() => {
      setOpen(false);
      setHint(0);
    }, HINT_MS);
    return () => clearTimeout(timer);
  }, [hint, held]);
  useEffect(() => list.current?.querySelector('[data-at="true"]')?.scrollIntoView({ block: "nearest" }), [at]);

  const nameOf = ({ key, value }: GraphKey): string =>
    key !== "session-id" ? value : (sessions.find(({ id }) => id === value)?.name ?? (picked?.id === value ? picked.name : value.slice(0, 8)));
  const labelOf = (key: GraphKeyName): string => (key === "session-id" ? "session" : key);

  const take = (key: GraphKey): void => {
    onLook({ query: typed.before, keys: joined(keys, [key]) });
    close();
    focusQuietly(field.current);
  };
  const begin = (key: GraphKeyName, before: string): void => {
    onLook({ query: `${before}${key}:` });
    show();
    field.current?.focus();
  };
  const keyOption = (key: GraphKeyName, before: string): Option => {
    const instead = keys.find((one) => sameKind(one.key, key));
    return {
      id: key,
      label: (
        <code className={styles.code}>
          {key}:<i>{KEYS[key].example}</i>
        </code>
      ),
      detail: instead === undefined ? KEYS[key].detail : `Takes the place of ${labelOf(instead.key)}: ${nameOf(instead)}`,
      run: () => begin(key, before),
    };
  };

  const offerSessions = (key: GraphKeyName): Offer => {
    const { sessions: all, total, pieces, waits } = suggested;
    const byId = key === "session-id";
    const { part } = typed;
    const options = all.slice(0, SHOWN).map(
      ({ id, name, date, agent, signals }): Option => ({
        id,
        label: name,
        detail: [dayText(date, now), ...(agent === null ? [] : [agent]), ...(byId ? [id.slice(0, 8)] : [])].join(" · "),
        trail: countText(signals, "piece"),
        run: () => {
          setPicked({ id, name });
          take({ key: "session-id", value: id });
        },
      }),
    );
    if (!byId && part !== "" && total > 1) options.unshift({ id: "every", label: `All ${total} with “${part}” in their name`, trail: countText(pieces, "piece"), run: () => take({ key: "session-name", value: part }) });
    const none = byId ? "Paste the whole id, or find the session by session-name:" : part === "" ? "The graph has no sessions yet" : `No session has “${part}” in its name`;
    const more = part === "" ? 0 : total - SHOWN;
    const note = waits ?? (all.length === 0 ? none : more > 0 ? `${more} more. Type to find one` : part === "" ? "The latest ones. Type to find another" : undefined);
    return { head: "Sessions", options, ...(note === undefined ? {} : { note }) };
  };
  const offer = ((): Offer | null => {
    if (!open) return null;
    if (typed.key === "outcome") {
      const fit = OUTCOMES.filter(({ id }) => id.startsWith(typed.part.toLowerCase()));
      return { head: "What became of a find", options: (fit.length > 0 ? fit : OUTCOMES).map(({ id, detail }) => ({ id, label: id, detail, run: () => take({ key: "outcome", value: id }) })) };
    }
    if (typed.key !== null) return offerSessions(typed.key);
    const word = typed.word.toLowerCase();
    const begun = word.length > 1 ? GRAPH_KEYS.filter((key) => key.startsWith(word)) : [];
    if (begun.length > 0) return { head: "Search by", options: begun.map((key) => keyOption(key, typed.before)) };
    if (!empty && hint === 0) return null;
    const before = query.trim() === "" ? "" : `${query.trimEnd()} `;
    return { head: "Search by", options: GRAPH_KEYS.map((key) => keyOption(key, before)), note: 'With plain words too. Quotes hold a name together: "step 5"' };
  })();

  /** The keys that are written out become chips. */
  const turn = (text: string, count: "complete" | "all"): boolean => {
    const now = readKeys(text, count);
    if (now.keys.length === 0) {
      if (text !== query) onLook({ query: text });
      return false;
    }
    onLook({ query: now.words.trimStart().replace(/\s{2,}/g, " "), keys: joined(keys, now.keys) });
    return true;
  };

  const options = offer?.options ?? [];
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const { key } = event;
    if (event.nativeEvent.isComposing) return;
    if (key === "Escape") {
      event.preventDefault();
      if (offer !== null) close();
      else if (query !== "") onLook({ query: "" });
      else event.currentTarget.blur();
    } else if ((key === "ArrowDown" || key === "ArrowUp") && options.length > 0) {
      event.preventDefault();
      setAt(key === "ArrowDown" ? (at + 1) % options.length : (at <= 0 ? options.length : at) - 1);
    } else if (key === "Enter") {
      event.preventDefault();
      const chosen = options[at];
      if (chosen !== undefined) chosen.run();
      else {
        turn(query, "all");
        close();
      }
    } else if (key === "Backspace" && query === "" && keys.length > 0) {
      event.preventDefault();
      onLook({ keys: keys.slice(0, -1) });
      close();
    }
  };
  return (
    <div className={`${toolbar.search} ${graph.search} ${styles.box}`} data-keys={keys.length > 0 ? "" : undefined}>
      <div
        className={styles.field}
        data-testid="search-box"
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          field.current?.focus();
          click();
        }}
      >
        <span className={styles.glyph}>
          <SearchIcon size={14} />
        </span>
        {keys.map((one) => {
          const { key } = one;
          const name = nameOf(one);
          return (
            <span key={key} className={styles.chip} data-key={key} title={key === "session-id" ? `${name}\n${written(one)}` : written(one)} data-testid={`chip-${key}`}>
              <span className={styles.name}>{labelOf(key)}:</span>
              <span className={styles.value}>{name}</span>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Take out ${labelOf(key)}: ${name}`}
                data-testid={`chip-x-${key}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onLook({ keys: keys.filter((other) => other.key !== key) });
                  close();
                  focusQuietly(field.current);
                }}
              >
                <CloseIcon size={10} />
              </button>
            </span>
          );
        })}
        <input
          ref={field}
          type="text"
          className={styles.input}
          value={query}
          maxLength={500}
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-expanded={offer !== null}
          aria-controls={listId}
          aria-activedescendant={options[at] === undefined ? undefined : `${listId}-${at}`}
          aria-label="Search the graph"
          placeholder={keys.length === 0 ? PLACEHOLDER : ""}
          title={empty && !open ? `${PLACEHOLDER} (/)` : undefined}
          data-testid="graph-search"
          onFocus={() => {
            if (!quiet) show();
          }}
          onClick={click}
          onBlur={() => {
            close();
            turn(query, "all");
          }}
          onChange={(event) => {
            if (turn(event.target.value, "complete")) close();
            else show();
          }}
          onKeyDown={onKeyDown}
        />
        {!empty && (
          <button
            type="button"
            className={`${toolbar.clearSearch} ${styles.clear}`}
            aria-label="Clear the search"
            title="Clear the search"
            data-testid="search-clear"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onLook({ query: "", keys: [] });
              close();
              focusQuietly(field.current);
            }}
          >
            <CloseIcon size={12} />
          </button>
        )}
      </div>
      {offer !== null && (
        <div ref={list} className={`${menu.menu} ${styles.menu}`} data-testid="search-menu" onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}>
          <div className={menu.head}>{offer.head}</div>
          <div id={listId} role="listbox" aria-label={offer.head}>
            {options.map(({ id, label, detail, trail, run }, i) => (
              <button key={id} id={`${listId}-${i}`} type="button" tabIndex={-1} role="option" aria-selected={i === at} data-at={i === at} className={`${menu.item} ${styles.option}`} data-testid={`search-option-${id}`} onClick={run}>
                <span className={`${menu.label} ${menu.twoLines}`}>
                  <span className={menu.labelMain}>{label}</span>
                  {detail !== undefined && <span className={menu.detail}>{detail}</span>}
                </span>
                {trail !== undefined && <span className={menu.trail}>{trail}</span>}
              </button>
            ))}
          </div>
          {offer.note !== undefined && <div className={menu.note}>{offer.note}</div>}
        </div>
      )}
    </div>
  );
}
