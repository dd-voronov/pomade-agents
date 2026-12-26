// Which works one agent gets together, by their estimated size: one that starts anew reads some 35,000 tokens before it begins, and pieces read side
// by side are understood better.
//
// The limits are soft: a work that is over its limit by itself goes alone. Works are taken in their order, those of the same source as the first
// one before others, then those of the same project; what does not fit is passed over. No better packing is looked for.

/** The text of the pieces, for a step that reads all of it. A piece is under 88,000 by the estimate, which is up to 12% too low. */
export const READ_TOKENS = 90_000;
/** The same with the finds made of it and what is known like them. The text is there to look things up in, so what was read together stays together. */
export const REVIEW_TOKENS = 100_000;
/** Finds with all that is known like them: no text, but every line of it has to be held against others. */
export const COMPARE_TOKENS = 70_000;
/** So that an agent which breaks off leaves little undone. */
export const WORKS_MAX = 8;

export interface Packable {
  tokens: number;
  /** What tells its source from others. */
  source: string;
  project: string | null;
}

export interface Pack<T> {
  works: T[];
  /** Nothing more goes in: something was left out for lack of room, or there is none. */
  full: boolean;
}

/** Take from `all`, which is not empty, what one agent gets, `most` tokens together. `inOrder`: of a source nothing is taken past a work that was left out. */
export function pack<T extends Packable>(all: readonly [T, ...T[]], most: number, inOrder = false): Pack<T> {
  const [first] = all;
  const far = ({ source, project }: Packable): number => (source === first.source ? 0 : project === first.project ? 1 : 2);
  const works: T[] = [];
  const passed = new Set<string>();
  let tokens = 0;
  let full = false;
  for (const one of [...all].sort((a, b) => far(a) - far(b))) {
    if (inOrder && passed.has(one.source)) continue;
    if (works.length > 0 && (works.length === WORKS_MAX || tokens + one.tokens > most)) {
      full = true;
      passed.add(one.source);
      continue;
    }
    works.push(one);
    tokens += one.tokens;
  }
  return { works, full: full || works.length === WORKS_MAX || tokens >= most };
}
