// The kinds of rows Live now leaves out, remembered on this Mac in the frame's own storage. Storage
// that is blocked or full leaves the choice until the frame reloads.

import { useState } from "react";

import { rowFiltersOf, type RowFilter } from "./live-now-model.ts";

const STORAGE_KEY = "pomade-agents.live-now.filters";

function stored(): RowFilter[] {
  try {
    return rowFiltersOf(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

export function useRowFilters(): [readonly RowFilter[], (filters: readonly RowFilter[]) => void] {
  const [filters, setFilters] = useState<readonly RowFilter[]>(stored);
  const choose = (next: readonly RowFilter[]): void => {
    setFilters(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Not remembered; the choice holds until the frame reloads.
    }
  };
  return [filters, choose];
}
