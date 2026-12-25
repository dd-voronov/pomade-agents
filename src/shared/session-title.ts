// What a session without a name is called: its first message, as one line. Claude Code records a long paste in tags of its own
// (`<pasted_content id="…">`), which the user never saw: they are no part of a title, nor of a message that is shown.

/** The tag that opens a paste, and the one that closes it. */
export const PASTE_OPENS = '<pasted_content(?: id="[^"]*")?>';
export const PASTE_CLOSES = '</pasted_content(?: id="[^"]*")?>';

const PASTE_TAGS_RE = new RegExp(`${PASTE_OPENS}|${PASTE_CLOSES}`, "g");

/** `text` as the user saw it: what was pasted stays, its tags go. */
export const withoutPasteTags = (text: string): string => text.replace(PASTE_TAGS_RE, "").trim();

/** The title a first message gives; `null`: there is no word in it. */
export const titleFrom = (firstMessage: string | null | undefined): string | null => withoutPasteTags(firstMessage ?? "").replace(/\s+/g, " ") || null;
