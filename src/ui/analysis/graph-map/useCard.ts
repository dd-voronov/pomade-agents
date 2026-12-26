// The card of what is chosen on the map: a node, General, a link, or what two areas share.

import { useEffect, useState } from "react";

import type { MapCard, MapLinkCard, MapTieCard } from "../../../shared/graph-map.ts";
import type { MapQuestions } from "../data/useGraphMap.ts";
import type { Line } from "./drawing/lines.ts";

/** `turn`: chosen anew, though it may be the same. `fly`: the map goes there. */
export type Choice =
  | { is: "node"; id: string; fly: boolean; turn: number }
  /** General: it is no node. */
  | { is: "area"; area: number }
  | { is: "link"; link: number; line: Line }
  | { is: "tie"; a: number | "user"; b: number; line: Line };

type Known<T, K extends string> = T extends { stale: false } & Record<K, infer C> ? NonNullable<C> : never;
export type NodeCard = Known<MapCard, "card">;
export type LinkCard = Known<MapLinkCard, "link">;
export type TieCard = Known<MapTieCard, "tie">;
export type Card = { is: "card"; card: NodeCard } | { is: "link"; link: LinkCard } | { is: "tie"; tie: TieCard };

async function ask(questions: MapQuestions, choice: Choice): Promise<Card | null> {
  switch (choice.is) {
    case "node":
    case "area": {
      const card = await questions.card(choice.is === "node" ? { id: choice.id } : { area: choice.area });
      return card === null ? null : { is: "card", card };
    }
    case "link": {
      const link = await questions.link(choice.link);
      return link === null ? null : { is: "link", link };
    }
    case "tie": {
      const tie = await questions.tie(choice.a, choice.b);
      return tie === null ? null : { is: "tie", tie };
    }
  }
}

/** Until the next card is there the one before stays, so that walking along does not blink. `missing`: the graph does not have it any more. */
export function useCard(questions: MapQuestions | null, choice: Choice | null, onProblem: (err: unknown) => void): { card: Card | null; missing: boolean } {
  const [got, setGot] = useState<{ for: Choice; card: Card | null } | null>(null);
  useEffect(() => {
    if (questions === null || choice === null) return;
    let on = true;
    ask(questions, choice).then(
      (card) => {
        if (on) setGot({ for: choice, card });
      },
      (err: unknown) => {
        if (on) onProblem(err);
      },
    );
    return () => {
      on = false;
    };
  }, [questions, choice, onProblem]);
  if (choice === null) {
    if (got !== null) setGot(null);
    return { card: null, missing: false };
  }
  return { card: got?.card ?? null, missing: got !== null && got.for === choice && got.card === null };
}
