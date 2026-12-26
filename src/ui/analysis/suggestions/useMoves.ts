// What the user does with suggestions, shown at once: a card is in its next state from the click on, and back with the reason when the backend
// says no. Moves are sent one after another, so a step and its Undo never cross.

import { useCallback, useMemo, useRef, useState } from "react";
import { HostError, type HostClient } from "pomade-kit/sdk";

import type { RefuseParams, SuggestionState, SuggestionTold, Suggestions } from "../../../shared/suggestions.ts";
import { useSuggestions, useSuggestionSteps } from "../data/useSuggestions.ts";
import { withTold } from "./model.ts";

export interface Moved {
  done: number[];
  failed: { id: number; err: unknown }[];
}

export interface Moves {
  /** With what is on its way as if it were done. */
  value: Suggestions | null;
  problem: unknown;
  accept: (id: number, text?: string) => Promise<Moved>;
  refuse: (params: RefuseParams) => Promise<Moved>;
  /** Each for itself: one that fails holds up none of the others. */
  apply: (ids: readonly number[]) => Promise<Moved>;
  /** Out of the state `from`, to the one before it. */
  back: (ids: readonly number[], from: SuggestionState) => Promise<Moved>;
}

const isAway = (err: unknown): boolean => err instanceof HostError && (err.code === "app-absent" || err.code === "app-not-responding");

export function useMoves(host: HostClient): Moves {
  const { value, problem, change } = useSuggestions(host);
  const steps = useSuggestionSteps(host);
  const [pending, setPending] = useState<ReadonlyMap<number, Partial<SuggestionTold>>>(new Map());
  const before = useRef<Promise<unknown>>(Promise.resolve());

  const move = useCallback(
    (ids: readonly number[], look: Partial<SuggestionTold>, call: (id: number) => Promise<SuggestionTold>): Promise<Moved> => {
      const next = { ...look, since: new Date().toISOString() };
      setPending((was) => new Map([...was, ...ids.map((id) => [id, next] as const)]));
      const mine = before.current.then(async () => {
        const after = new Map<number, SuggestionTold>();
        const failed: Moved["failed"] = [];
        for (const id of ids) {
          const last = failed.at(-1)?.err;
          try {
            // Nobody is there to do the rest either.
            if (isAway(last)) throw last;
            after.set(id, await call(id));
          } catch (err) {
            failed.push({ id, err });
          }
        }
        // An answer on its way may be from before: what came of the calls stands until a later one.
        void change(() => Promise.resolve(null), (now) => withTold(now, after));
        setPending((was) => new Map([...was].filter(([, one]) => one !== next)));
        return { done: [...after.keys()], failed };
      });
      before.current = mine;
      return mine;
    },
    [change],
  );

  const moves = useMemo<Omit<Moves, "value" | "problem">>(
    () => ({
      accept: (id, text) => move([id], { state: "accepted", ...(text === undefined ? {} : { ownText: text }) }, () => steps.accept(id, text)),
      refuse: (params) => move([params.id], { state: "refused", refused: { reason: params.reason ?? null, inDocs: params.inDocs ?? false } }, () => steps.refuse(params)),
      apply: (ids) => move(ids, { state: "applied" }, steps.apply),
      back: (ids, from) =>
        move(ids, from === "applied" ? { state: "accepted" } : { state: "new", ownText: null, refused: null }, async (id) => {
          // Accepted or refused more than once, by the command, it takes as many steps to leave.
          let now = await steps.takeBack(id);
          while (now.state === from) now = await steps.takeBack(id);
          return now;
        }),
    }),
    [move, steps],
  );
  const shown = useMemo(() => (value === null ? null : withTold(value, pending)), [value, pending]);
  return { value: shown, problem, ...moves };
}
