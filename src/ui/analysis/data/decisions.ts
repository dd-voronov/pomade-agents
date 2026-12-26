/** Suggestions to decide on and open contradictions together. One that is not known, as with a graph that cannot be read, counts as none;
 *  `null`: neither is known. */
export const decisions = (suggestions: number | null, contradictions: number | null): number | null =>
  suggestions === null && contradictions === null ? null : (suggestions ?? 0) + (contradictions ?? 0);
