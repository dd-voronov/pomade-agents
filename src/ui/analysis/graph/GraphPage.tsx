// Analysis › Graph: the knowledge graph, looked through and searched.

import type { ReactElement } from "react";

import type { PageProps } from "../../core/page.ts";
import { ALL_PROJECTS } from "../../core/useScopeName.ts";
import { NotBuilt } from "../parts/NotBuilt.tsx";
import { Page, PageHead } from "../parts/Page.tsx";

export function GraphPage(_props: PageProps): ReactElement {
  return (
    <Page testId="graph">
      <PageHead title="Graph" scope={ALL_PROJECTS} />
      <NotBuilt />
    </Page>
  );
}
