import type { ReactElement } from "react";

import styles from "./Page.module.css";

/** Stands where a page has nothing to show yet. */
export function NotBuilt(): ReactElement {
  return (
    <p className={styles.notBuilt} data-testid="not-built">
      Not built yet
    </p>
  );
}
