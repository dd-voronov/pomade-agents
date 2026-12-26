// "Open", beside what an agent works on: a tab on its session.

import type { ReactElement } from "react";

import type { LeadTold } from "../../../shared/analysis-leads.ts";
import { Button } from "../../core/Button.tsx";

export function OpenLead({ lead, onOpen }: { lead: LeadTold; onOpen: (lead: LeadTold) => void }): ReactElement {
  return (
    <Button title="Open session in a new tab" data-testid="open-lead" onClick={() => onOpen(lead)}>
      Open
    </Button>
  );
}
