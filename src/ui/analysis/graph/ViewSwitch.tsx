// "List · Map": the two ways the Graph page shows the graph.

import type { ReactElement } from "react";

import type { GraphView } from "./graph-model.ts";
import styles from "./ViewSwitch.module.css";

const VIEWS: readonly { view: GraphView; name: string; title: string }[] = [
  { view: "list", name: "List", title: "Pieces and topics, one under the other" },
  { view: "map", name: "Map", title: "The whole graph as a map of its topics" },
];

export function ViewSwitch({ view, onView }: { view: GraphView; onView: (view: GraphView) => void }): ReactElement {
  return (
    <div className={styles.switch} role="group" aria-label="View">
      {VIEWS.map((one) => (
        <button key={one.view} type="button" title={one.title} aria-pressed={one.view === view} data-testid={`view-${one.view}`} onClick={() => onView(one.view)}>
          {one.name}
        </button>
      ))}
    </div>
  );
}
