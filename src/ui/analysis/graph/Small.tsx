// The small parts of the Graph page: chips, a session's name that opens it, a text with its matches, and what reads the next page of a list.

import { useEffect, useRef, type ReactElement, type ReactNode } from "react";

import type { SessionNamed, SignalRow } from "../../../shared/graph-page.ts";
import { useOpenTarget } from "../../core/open-target.ts";
import highlight from "../../sessions/Highlight.module.css";
import type { Pages } from "../data/usePages.ts";
import styles from "./Graph.module.css";

export function Chip({ tone, title, children }: { tone?: "warning" | "danger"; title?: string; children: ReactNode }): ReactElement {
  return (
    <span className={styles.chip} data-tone={tone ?? "plain"} title={title}>
      {children}
    </span>
  );
}

/** What a reader must know of a piece before trusting it. `wrong`: it is marked, though its status may be another. */
export function Signs({ piece, wrong = piece.status === "disputed" }: { piece: Pick<SignalRow, "status" | "contradicts">; wrong?: boolean }): ReactElement {
  return (
    <>
      {piece.status === "superseded" && <Chip title="A newer piece holds instead of it">Replaced</Chip>}
      {piece.contradicts && !wrong && (
        <Chip tone="warning" title="It waits under Suggestions › Contradictions">
          Contradicts one
        </Chip>
      )}
      {wrong && <Chip tone="danger">Wrong</Chip>}
    </>
  );
}

/** `date`: with the day it began, as `dayText` has it. */
export function SessionLink({ session, results = false, date }: { session: SessionNamed; results?: boolean; date?: string }): ReactElement {
  const open = useOpenTarget();
  return (
    <span className={styles.from}>
      {session.inApp ? (
        <button type="button" className={styles.link} title={`Open “${session.name}”`} data-testid="session-link" onClick={() => open({ kind: "session", id: session.id, results })}>
          {session.name}
        </button>
      ) : (
        <span title="The app does not know this session">{session.name}</span>
      )}
      {date !== undefined && <span className={styles.faint}>{date}</span>}
    </span>
  );
}

/** `ranges`: where the words that were looked for stand. */
export function Matched({ text, ranges }: { text: string; ranges: readonly (readonly [number, number])[] }): ReactElement {
  const starts = [0, ...ranges.map(([, to]) => to)];
  return (
    <>
      {ranges.map(([from, to], i) => (
        <span key={from}>
          {text.slice(starts[i], from)}
          <mark className={highlight.match}>{text.slice(from, to)}</mark>
        </span>
      ))}
      {text.slice(starts.at(-1))}
    </>
  );
}

/** At the end of a list: reads its next page before the reader comes there. */
export function NextPage({ list }: { list: Pick<Pages<unknown>, "more" | "problem"> }): ReactElement | null {
  const end = useRef<HTMLDivElement>(null);
  // After a failure the list asks again by itself; a page is not asked for until it has answered.
  const more = list.problem === null ? list.more : null;
  useEffect(() => {
    if (more === null || end.current === null) return;
    const seen = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && more(), { root: end.current.closest("[data-scrolls]"), rootMargin: "800px" });
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [more]);
  return more === null ? null : <div ref={end} className={styles.end} />;
}
