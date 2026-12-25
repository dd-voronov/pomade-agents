// Analysis › Suggestions: what to do differently, for the user to decide, and the contradictions in the graph.

import type { ReactElement } from "react";

import type { PageProps } from "../../core/page.ts";
import { ALL_PROJECTS } from "../../core/useScopeName.ts";
import { NotBuilt } from "../parts/NotBuilt.tsx";
import { Page, PageHead } from "../parts/Page.tsx";

export function SuggestionsPage(_props: PageProps): ReactElement {
  return (
    <Page testId="suggestions">
      <PageHead title="Suggestions" scope={ALL_PROJECTS} />
      <NotBuilt />
    </Page>
  );
}
