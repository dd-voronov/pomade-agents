// Sessions › Numbers: what the sessions of the tab’s project cost and took.

import type { ReactElement } from "react";

import type { PageProps } from "../../core/page.ts";
import { useScopeName } from "../../core/useScopeName.ts";
import { NotBuilt } from "../parts/NotBuilt.tsx";
import { Page, PageHead } from "../parts/Page.tsx";

export function NumbersPage({ host }: PageProps): ReactElement {
  return (
    <Page testId="numbers">
      <PageHead title="Numbers" scope={useScopeName(host)} />
      <NotBuilt />
    </Page>
  );
}
