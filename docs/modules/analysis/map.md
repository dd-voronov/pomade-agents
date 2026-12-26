---
doc: docs/modules/analysis/map.md
audience: engineers
holds: the map of the knowledge graph in the backend — how areas are chosen and places found, what is kept so that nothing moves, what is hidden, how a map is made and answered from
kind: reference
---

# The map of the graph

The whole [knowledge graph](../../KNOWLEDGE-GRAPH.md) as one map: every piece of knowledge is a dot, the things that many pieces are linked to are areas.
Methods and shapes: [CONTRACTS "The map of the graph"](../../contracts/knowledge-graph.md#the-map-of-the-graph). Code: `src/backend/analysis/graph/map/`, `src/shared/graph-map.ts`.

## How places are found

All of this is a pure function of the graph, of what is hidden and of a kept map, if there is one (`places.ts`, `placeAll`).

1. **Numbers** (`numbered.ts`). Nodes get numbers, links stand in flat rows by node. Chance comes from a hash of a node's id, never from a random number.
2. **Areas** (`areas.ts`). A thing with 30 pieces or more is an area, or with 0.2% of all pieces if that is more. While that gives fewer than 24, the threshold goes down, to 8 at the least. Sessions, people and hidden things are never
   areas. There are at most 120.
3. **Where a piece belongs** (`belongs.ts`). It stands in the smallest area it is linked to; the next smallest draws it to its side. If it is linked to no area, it goes where most pieces of its **topic** are, a smaller thing it is linked to. Else it is in *General*.
4. **Discs.** The more pieces, the larger the area. Areas that share pieces are drawn together, all are drawn to the middle, then pushed apart until none overlap. A thing linked to a third of the pieces or more draws nothing: it would draw everything.
5. **General** comes last, beside all others, where it widens the map least, and is never larger than the largest other area. What does not fit stands closer together. Its topics stay inside it.
6. **Dots** (`spots.ts`). Topics get places in their area, a piece the free place nearest to its topic, 0.72 units from the next one. No dot stands in an area it is not in. Sessions stand beside their pieces, orphans around the map.

## What stays where it is

`graph-map.sqlite` in the app's state folder (`kept.ts`) holds where everything stands: one map for each graph folder and set of hidden things, the 40 used last. A map is made from its kept one:

- **Nodes on it stay.** New ones take free places. An area may grow to 1.2 times its first radius, which the room between two areas allows for; after that its dots stand closer.
- **An area stays one** while it has 8 pieces.
- **A new area** gets the nearest free place to where its pieces stood, never farther out than *General*. Only its pieces move, and those whose area is gone.
- **It is laid out anew** when it has twice the pieces it was laid out with, or less than half of what stood on it is left, or `LAYOUT_VERSION` is another one.

The file can be deleted. Then the maps are laid out anew, so what came after the first layout may stand elsewhere. A damaged one is thrown away and told in the log.

## What is hidden

Hidden things and kinds change the layout, so each set of them has a map of its own, without an empty middle. A hidden piece only leaves its dot out, and so does the user's own node: the others stay. The settings are in `settings.yaml` (`settings/graph-map-keys.ts`).

## Making it and answering from it

- `map.ts` holds one map, made when `graph.map` is asked for and let go when nobody has asked anything for 10 minutes. Then the next question makes the same one again.
- It is made in slices (`slices.ts`): the work is a generator that says where it can pause, and the backend answers others between two slices.
- Who asks while one is made waits; of many changes one after another only the last is drawn. The map before answers until the new one is whole.
- **The mark** is a hash of the graph's nodes and links, of what is hidden, of the day and of all places (`drawn.ts`).
- **Levels** (`levels.ts`): at level L a unit is 2^L pixels. From the finest one up, dots that would touch become one, which knows how many it holds and which piece stands for it. Those are drawn larger than the room they stood in, so the dots of every level but the finest are then pushed apart (`apart.ts`), off each other and off the marks of topics and areas. Each level is cut into tiles of 512 pixels.
- `parts.ts` makes the answers, `cards.ts` the cards.

`node scripts/measure-map.ts` measures it with a made-up graph of 50,000 nodes and 160,000 links. On a Mac with an M-series chip and little else to do a new map takes about half a second, and no pause between slices is longer than 0.05 s; a part of
a map takes under 5 ms.

## Tests

`places.test.ts` (what is true of every map, and what may move), `map.test.ts` (the answers, marks, hiding, what is kept), both on made-up graphs (`test-graph.ts`); `settings/graph-map-keys.test.ts`; `interfaces/graph-map-api.test.ts`;
`e2e/graph-map.spec.ts` over the built backend.
