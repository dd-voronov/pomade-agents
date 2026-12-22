// The top-level strings of a Codex `config.toml`, which hold its default model, effort and approvals.

/** The top-level string keys of a TOML file (those before its first table), e.g. `model = "gpt-5"`. */
export function tomlTopLevelStrings(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) break;
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (match === null) continue;
    const [, key = "", basic, literal] = match;
    out[key] = literal ?? (basic ?? "").replace(/\\(["\\])/g, "$1");
  }
  return out;
}
