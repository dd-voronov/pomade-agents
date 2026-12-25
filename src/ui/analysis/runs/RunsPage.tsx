// Analysis › Runs: what was read, is being read and waits.

import type { ReactElement } from "react";

import type { PageProps } from "../../core/page.ts";
import { ALL_PROJECTS } from "../../core/useScopeName.ts";
import { NotBuilt } from "../parts/NotBuilt.tsx";
import { Page, PageHead } from "../parts/Page.tsx";

export function RunsPage(_props: PageProps): ReactElement {
  return (
    <Page testId="runs">
      <PageHead title="Runs" scope={ALL_PROJECTS} />
      <NotBuilt />
    </Page>
  );
}
