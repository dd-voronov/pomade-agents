// Who wrote a message that arrived as the user's. Pomade types the texts of apps into an agent's input box, so the transcript has
// them as typed by the user. What tells them apart is what the app knows of the session: a Runner job or an agent provider
// started it. Where that leaves a doubt, the message is the user's or the app's by the better guess, with the reason (`unsure`).

import { isPomadeFileContext } from "../stores/prompts.ts";
import { isOnePaste } from "./message-parts.ts";
import type { Authorship } from "./reading.ts";

/** What the app knows of how a session was started. */
export interface StartedBy {
  /** The Runner job that started it. */
  runnerJob: string | null;
  /** The app of the agent provider whose session it is. */
  app: string | null;
}

/** An app that writes to an agent may say so itself, as pomade-crew's first mate does. */
const SAYS_SO_RE = /^\[[\w-]+\] context \(not the user\)/;

export function authorshipOf({ runnerJob, app }: StartedBy): Authorship {
  return {
    of({ text, raw, first }) {
      if (isPomadeFileContext(text)) return { author: "app", name: "Pomade" };
      if (SAYS_SO_RE.test(text)) return { author: "app", name: app ?? "an app" };
      if (first && runnerJob !== null) return { author: "app", name: `Runner job "${runnerJob}"` };
      if (app === null) return { author: "user" };
      if (first) return { author: "app", name: app };
      // The user writes in these sessions too. A long text an app sends comes as one paste.
      if (isOnePaste(raw)) return { author: "app", name: app, unsure: "may be the user's paste" };
      return { author: "user", unsure: `${app} may have written it` };
    },
  };
}
