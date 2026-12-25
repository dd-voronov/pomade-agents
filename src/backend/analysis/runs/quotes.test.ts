// Where a quote stands in the text of a piece.

import { expect, it } from "vitest";

import { quoteFinder } from "./quotes.ts";

const TEXT = `== 2026-11-20 (UTC) ==
L1 09:01 USER: Read the questions aloud.
 Nora “learns” by ear –
 always.
L3 23:59:07 [took 3 min] AGENT did: Bash npm test
== 2026-11-21 (UTC) ==
L9 00:02 AGENT: Read the questions aloud. L4 12:00 is no entry.
L12 (goes on)
 the end of a long text
`;
const place = quoteFinder(TEXT);

it.each<[string, number | undefined, unknown]>([
  ["read the  questions aloud", undefined, { line: 1, at: "2026-11-20T09:01Z" }],
  ["Read the questions aloud", 9, { line: 9, at: "2026-11-21T00:02Z" }],
  ["Read the questions aloud", 3, { line: 1, at: "2026-11-20T09:01Z" }],
  ['"Nora "learns" by ear - always."', undefined, { line: 1, at: "2026-11-20T09:01Z" }],
  ["Read … by ear ... always", undefined, { line: 1, at: "2026-11-20T09:01Z" }],
  ["npm test", undefined, { line: 3, at: "2026-11-20T23:59Z" }],
  ["the end of a long text", undefined, { line: 12, at: null }],
  ["always … Read", undefined, null],
  ["by ear … npm test", undefined, null],
  ["nobody said it", undefined, null],
  ["ead the questions", undefined, null],
  ["the end of a lon", undefined, null],
  ["…", undefined, null],
])("%s, near %s", (quote, near, expected) => {
  expect(place(quote, near)).toEqual(expected);
});
