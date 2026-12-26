// A session's name as its rows show it: its kind's icon (none for Yours), the name (the first message in grey when
// it is unnamed) with the search's matches marked, the fork mark, and its chips — the mark of a session a
// provider runs where the row has no other place for it, an unattended run, "shared folder",
// "outside Pomade". A chip that does not fit beside the name is left out.

import type { CSSProperties, ReactElement } from "react";

import { ForkIcon, TimerIcon } from "../core/icons.tsx";
import type { Session } from "../../shared/sessions.ts";
import { Highlighted } from "./Highlight.tsx";
import { KindIcon } from "./KindIcon.tsx";
import { markText } from "./reported-model.ts";
import { SessionMark } from "./SessionMark.tsx";
import { chipWidth, chipsOf, rowName } from "./table-model.ts";
import styles from "./SessionName.module.css";

export interface SessionNameProps {
  session: Session;
  /** Project names by id. */
  names: ReadonlyMap<string, string>;
  /** The fork mark's tooltip; `null`: no fork. */
  fork: string | null;
  /** Show the session's mark here, first of the chips. */
  withMark?: boolean;
}

/** The width of the kind's icon or the fork mark, with its gap. */
const BESIDE_NAME = 20;
/** The width of a chip's stopwatch, with its gap. */
const TIMER = 14;

/** Where a chip starts and ends beside the name, for the stylesheet to tell whether it fits. */
const slot = (start: number, end: number): CSSProperties => ({ "--start": `${start}px`, "--end": `${end}px` }) as CSSProperties;

export function SessionName({ session, names, fork, withMark = false }: SessionNameProps): ReactElement {
  const name = rowName(session);
  const chips = chipsOf(session, names);
  const marked = withMark && session.reported !== null;
  /** What the kind's icon and the fork mark take of the line, then where the last chip so far ends. */
  const taken = (session.kind === "yours" ? 0 : BESIDE_NAME) + (fork === null ? 0 : BESIDE_NAME);
  let end = taken + (marked && session.reported !== null ? chipWidth(markText(session.reported)) : 0);
  return (
    <>
      <KindIcon session={session} />
      <span className={styles.name} data-unnamed={name.unnamed ? "" : undefined} title={name.text} data-testid="session-name">
        <Highlighted text={name.text} />
      </span>
      {fork !== null && (
        <span className={styles.fork} title={fork} data-testid="fork-mark">
          <ForkIcon size={14} />
        </span>
      )}
      {marked && (
        <span className={styles.markSlot} style={slot(taken, 0)}>
          <SessionMark session={session} className={styles.mark} />
        </span>
      )}
      {chips.map((chip) => {
        const timer = chip.kind === "runner" && session.kind !== "job";
        const before = end;
        end += chipWidth(chip.text) + (timer ? TIMER : 0);
        return (
          <span key={chip.kind} className={styles.slot} style={slot(before, end)}>
            <span className={styles.chip} data-kind={chip.kind} title={chip.tooltip} data-testid={`chip-${chip.kind}`}>
              {timer && <TimerIcon size={11} />}
              {chip.text}
            </span>
          </span>
        );
      })}
    </>
  );
}
