// The options of a filter set to one of several values (`FilterMenu` of `FilterButton.tsx`).

import type { ReactNode } from "react";

export interface FilterOption {
  id: string;
  label: string;
  /** How many there are of it. */
  count?: number;
  glyph?: ReactNode;
}

/** With more options than this the menu is searched. */
export const SEARCH_FROM = 12;

/** Those whose label has every word of `query`. */
export function foundOptions(options: readonly FilterOption[], query: string): FilterOption[] {
  const words = query.toLowerCase().split(/\s+/);
  return options.filter((option) => words.every((word) => option.label.toLowerCase().includes(word)));
}
