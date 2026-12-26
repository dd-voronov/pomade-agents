// Copying a text to the clipboard from an app frame: `navigator.clipboard` where the frame may use
// it, else the browser's own copy of a selected text field.

/** Whether `text` is on the clipboard now: a frame without the focus, or without the right to, may get neither way. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    try {
      return document.execCommand("copy");
    } finally {
      area.remove();
    }
  }
}
