// The frame of a page of the analysis, and of Numbers: a head with its title, a toolbar if it has one, and one body that scrolls.

import type { ReactElement, ReactNode, Ref } from "react";

import styles from "./Page.module.css";

/** The page itself; `Page.module.css` measures it as the container `page`. */
export function Page({ testId, children }: { testId: string; children: ReactNode }): ReactElement {
  return (
    <div className={styles.page} data-testid={testId}>
      {children}
    </div>
  );
}

export interface PageTitleProps {
  title: string;
  /** Whose the page is, as `useScopeName` or `ALL_PROJECTS` has it; it goes first when there is no room. */
  scope: string;
  /** Larger, with the scope under it: for a page whose head has several rows and a grid of its own. */
  large?: boolean;
}

export function PageTitle({ title, scope, large = false }: PageTitleProps): ReactElement {
  return (
    <div className={styles.title} data-large={large ? "" : undefined}>
      <h1>{title}</h1>
      <span className={styles.scope} data-testid="page-scope">
        {scope}
      </span>
    </div>
  );
}

/** The head of one row. `children`: at the right end. */
export function PageHead({ title, scope, children }: { title: string; scope: string; children?: ReactNode }): ReactElement {
  return (
    <header className={styles.head}>
      <PageTitle title={title} scope={scope} />
      {children !== undefined && <span className={styles.end}>{children}</span>}
    </header>
  );
}

/** The row under the head: filters, states, search. */
export function PageToolbar({ children }: { children: ReactNode }): ReactElement {
  return <div className={styles.toolbar}>{children}</div>;
}

/** What scrolls. */
export function PageBody({ scroll, children }: { scroll?: Ref<HTMLDivElement>; children: ReactNode }): ReactElement {
  return (
    <div ref={scroll} className={styles.body}>
      {children}
    </div>
  );
}
