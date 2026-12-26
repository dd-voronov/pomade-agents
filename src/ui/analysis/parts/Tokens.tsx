// Tokens spent: the new ones, and in brackets, quieter, those read from the cache.

import type { ReactElement } from "react";

import type { TokenTotals } from "../../../shared/sessions.ts";
import { tokenPair } from "./format.ts";
import styles from "./Tokens.module.css";

export function Tokens({ of }: { of: TokenTotals }): ReactElement {
  const { main, cached, title } = tokenPair(of);
  return (
    <span className={styles.pair} title={title} data-testid="tokens">
      {main}
      {cached !== null && <span className={styles.cached}> ({cached})</span>}
    </span>
  );
}
