// A text in lines of a width.

/** The lines of a text that is at most `width` wide. */
export function linesOf(text: string, width: number, most: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const longer = line === "" ? word : `${line} ${word}`;
    if (line !== "" && measure(longer) > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  lines.push(line);
  const shown = lines.slice(0, most).map((one) => cut(one, width, measure));
  if (lines.length > most) shown[most - 1] = `${(shown[most - 1] ?? "").replace(/[\s.,;:…]+$/, "")}…`;
  return shown;
}
/** A word that is longer than a line, such as a path, is cut. */
function cut(line: string, width: number, measure: (text: string) => number): string {
  if (measure(line) <= width * 1.15) return line;
  let end = line.length;
  while (end > 1 && measure(`${line.slice(0, end)}…`) > width) end = Math.floor(end * 0.9);
  return `${line.slice(0, end)}…`;
}
