// The button of a filter: its name, or what it is set to, on an accent; a click opens its menu under it. `FilterMenu` is the button
// with a menu of one value of several, "All …" first; the Sessions toolbar opens menus of its own.

import { useState, type ReactElement, type ReactNode } from "react";

import styles from "./FilterButton.module.css";
import { SEARCH_FROM, foundOptions, type FilterOption } from "./filter-model.ts";
import { CaretIcon } from "./icons.tsx";
import { Menu, type MenuAnchor, type MenuEntry } from "./Menu.tsx";

export interface FilterButtonProps {
  name: string;
  /** What it is set to, as the button says it; `null`: off. */
  value: string | null;
  title?: string | undefined;
  icon?: ReactNode;
  open: boolean;
  /** Tells it apart in tests, `filter-<id>`, and in a toolbar's styles, `data-filter`. */
  id: string;
  /** The button's box: where the menu goes. */
  onOpen: (anchor: DOMRect) => void;
}

export function FilterButton({ name, value, title, icon, open, id, onOpen }: FilterButtonProps): ReactElement {
  return (
    <button
      type="button"
      className={styles.button}
      title={title}
      aria-haspopup="menu"
      aria-expanded={open}
      data-on={value === null ? undefined : ""}
      data-filter={id}
      data-testid={`filter-${id}`}
      onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}
    >
      {icon}
      <span className={styles.label} data-part="label">
        {value ?? name}
      </span>
      <span className={styles.caret}>
        <CaretIcon size={12} />
      </span>
    </button>
  );
}

export interface FilterMenuProps {
  name: string;
  id: string;
  /** The first item, which turns it off: "All projects". */
  all: string;
  options: readonly FilterOption[];
  /** The id of the option it is set to; `null`: off. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** The tooltip while it is off. */
  title?: string;
}

/** A filter set to one of `options`. With many of them the menu has a search field. */
export function FilterMenu({ name, id, all, options, value, onChange, title }: FilterMenuProps): ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const [query, setQuery] = useState("");
  const label = value === null ? null : (options.find((option) => option.id === value)?.label ?? value);
  const found = foundOptions(options, query);
  const entries: MenuEntry[] = [
    ...(options.length > SEARCH_FROM ? [{ kind: "search" as const, value: query, placeholder: `Search ${name.toLowerCase()}s`, onChange: setQuery }] : []),
    ...(query.trim() === "" ? [{ kind: "item" as const, id: `filter-${id}-all`, label: all, checked: value === null, run: () => onChange(null) }, { kind: "separator" as const }] : []),
    ...found.map(
      (option): MenuEntry => ({
        kind: "item",
        id: `filter-${id}-${option.id}`,
        label: option.label,
        checked: option.id === value,
        ...(option.count === undefined ? {} : { trail: String(option.count) }),
        ...(option.glyph === undefined ? {} : { glyph: option.glyph }),
        run: () => onChange(option.id),
      }),
    ),
    ...(found.length === 0 && query.trim() !== "" ? [{ kind: "note" as const, text: "Nothing found" }] : []),
  ];
  return (
    <>
      <FilterButton
        name={name}
        id={id}
        value={label}
        title={label === null ? title : `${name}: ${label}`}
        open={anchor !== null}
        onOpen={(box) => {
          setQuery("");
          setAnchor(box);
        }}
      />
      {anchor !== null && (
        <Menu label={`${name} filter`} testId="filter-menu" anchor={anchor} onClose={() => setAnchor(null)} entries={entries} />
      )}
    </>
  );
}
