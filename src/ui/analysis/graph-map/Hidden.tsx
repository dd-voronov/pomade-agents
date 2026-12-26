// What is hidden from the map: a button with how many, and its list. First whole kinds with a switch each, then single nodes, then a field to hide
// another one.

import { useRef, useState, type ReactElement } from "react";

import type { GraphMap, GraphMapSettings, SetGraphMapParams } from "../../../shared/graph-map.ts";
import { Button } from "../../core/Button.tsx";
import { EyeOffIcon } from "../../core/icons.tsx";
import { Popup } from "../../core/Popup.tsx";
import { Switch } from "../../core/Switch.tsx";
import { countText, numberText } from "../parts/format.ts";
import { Finder, type FinderProps } from "./Finder.tsx";
import styles from "./GraphMap.module.css";
import { hiddenCount, hiddenNow, kindsText } from "./map-words.ts";
import { Mark } from "./Mark.tsx";

export interface HiddenProps extends Pick<FinderProps, "host" | "questions"> {
  map: GraphMap;
  settings: GraphMapSettings;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (params: SetGraphMapParams) => void;
}

const WIDTH = 328;

export function Hidden({ host, questions, map, settings, open, onOpen, onChange }: HiddenProps): ReactElement {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const single = hiddenNow(map.hidden, settings, map.user?.id ?? null);
  const why = settings.off;
  return (
    <>
      <button ref={setAnchor} type="button" className={styles.quiet} title="What the map leaves out" aria-expanded={open} aria-haspopup="dialog" data-testid="map-hidden" onClick={() => onOpen(!open)}>
        <EyeOffIcon size={14} />
        Hidden <span className={styles.n}>{numberText(hiddenCount(single, map.hiddenKinds, settings))}</span>
      </button>
      {open && anchor !== null && (
        <Popup anchor={anchor} label="Hidden from the map" width={WIDTH} testId="map-hidden-list" onClose={() => onOpen(false)}>
          <div ref={list} className={styles.pop}>
            <h2>Hide a whole kind</h2>
            <p>Later ones of it are hidden too. The list and the search still have them.</p>
            {why !== null && <p className={styles.absent}>{why}</p>}
            {map.hiddenKinds.map(({ kind, count }) => {
              const on = settings.hiddenKinds.includes(kind);
              const name = kindsText(kind);
              return (
                <div key={kind} className={styles.popRow} data-testid={`hide-kind-${kind}`}>
                  <Mark kind={kind} />
                  <span>
                    {name} <small>{numberText(count)}</small>
                  </span>
                  <Switch
                    on={on}
                    disabled={why !== null}
                    label={`Hide all ${name.toLowerCase()}`}
                    title={why ?? (on ? `All ${name.toLowerCase()} are hidden, also those that come later` : `Hide all ${name.toLowerCase()}, also those that come later`)}
                    testId={`hide-kind-${kind}-switch`}
                    onChange={(hide) => onChange(hide ? { hideKinds: [kind] } : { showKinds: [kind] })}
                  />
                </div>
              );
            })}
            <h2>Single ones</h2>
            {single.length === 0 && <p className={styles.nothing}>None is hidden</p>}
            <div className={styles.singles}>
              {single.map(({ id, name, kind, count }) => (
                <div key={id} className={styles.popRow} data-testid="hidden-row" data-id={id}>
                  <Mark kind={kind} />
                  <span title={name}>
                    {name} {kind !== null && <small>{countText(count, "piece")}</small>}
                  </span>
                  <Button disabled={why !== null} data-testid="hidden-show" onClick={() => onChange({ show: [id] })}>
                    Show
                  </Button>
                </div>
              ))}
            </div>
            <Finder host={host} questions={questions} areas={map.areas} placeholder="Hide another one" testId="hide-another" toHide onPick={(id) => onChange({ hide: [id] })} />
          </div>
        </Popup>
      )}
    </>
  );
}
