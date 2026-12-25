// Hides secrets in the prepared text. Transcripts hold live ones, and the text goes to agents and into a graph.
//
// Rules, no model: the shapes the vendors give their keys, values assigned to a name that says what they are
// (`api_key=…`), a password in a sentence ("the password is …"), and one inside a URL. Each is precise rather than complete: a
// rule for "looks random" would hide commits, ids and hashes. So this is one guard among several, not a promise.
//
// A secret found once is hidden everywhere in the session, also where nothing beside it tells what it is: a
// key shown by a command as `API_KEY=…` and pasted alone further on. For that the whole transcript is looked through (`learn`), tool
// results included, though they are not part of the text.

/** What stands in a secret's place. */
export const hidden = (kind: string): string => `<hidden: ${kind}>`;

interface Rule {
  kind: string;
  /** Global. The secret is the group `secret`, or all of the match. */
  shape: RegExp;
  /** False: it only looks like one. */
  holds?: (value: string) => boolean;
}

const PLACEHOLDER_RE =
  /^(?:x{3,}|\*{3,}|\.{3,}|-{3,}|_{3,}|redacted|removed|null|none|nil|undefined|nan|true|false|changeme\d*|your[_-]?\w*|\$\{?.*|\{\{.*|<.*|%[sdv]|process\.env\..*|os\.environ.*|env\..*)$/i;
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** How many of small letters, capitals and digits it has. */
const classes = (value: string): number => [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(value)).length;

function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / value.length) * Math.log2(n / value.length);
  return bits;
}

const notAWord = (value: string): boolean => !PLACEHOLDER_RE.test(value) && !/^[A-Za-z][A-Za-z-]*$/.test(value);

/** Words with dashes between them, as a branch or a folder has for a name. */
function isSlug(value: string): boolean {
  const parts = value.split(/[-_.]/);
  return parts.length > 2 && parts.filter((part) => /^[a-z]{2,}$/i.test(part)).length * 2 >= parts.length;
}

/** A value assigned to a telling name: no code, path, URL, hash, id, counter or placeholder. */
function assigned(value: string): boolean {
  if (value.length < 10 || value.length > 200) return false;
  if (/[{}[\]()<>,;`\\|&]/.test(value) || value.includes("://") || /^~?\//.test(value)) return false;
  if (PLACEHOLDER_RE.test(value) || /^[0-9a-f]+$/i.test(value) || UUID_RE.test(value) || isSlug(value)) return false;
  return classes(value) >= 2 && entropy(value) >= 3;
}

/** A password in a sentence may be a short one, but not a plain word, a path or a file's name. */
function said(value: string): boolean {
  if (/[/\\()<>{}[\]`]/.test(value) || PLACEHOLDER_RE.test(value)) return false;
  return /\p{L}/u.test(value) && /[\d!@#$%^&*+=?~]/.test(value) && !/^\p{L}+[?!]+$/u.test(value) && !/\.\p{L}{1,5}$/u.test(value);
}

const RULES: readonly Rule[] = [
  { kind: "private key", shape: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?:\s+[A-Za-z0-9+/=]{16,})*)/g },
  { kind: "GitLab token", shape: /glpat-[A-Za-z0-9_-]{20,}/g },
  { kind: "GitHub token", shape: /github_pat_[A-Za-z0-9_]{22,}|gh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: "AWS key id", shape: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "Slack token", shape: /xox[abeprs]-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9_/-]{20,}/g },
  { kind: "Google key", shape: /(?<![A-Za-z0-9+/=_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9+/=_-])|GOCSPX-[A-Za-z0-9_-]{20,}/g },
  { kind: "Anthropic key", shape: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "Stripe key", shape: /\b[rs]k_live_[A-Za-z0-9]{16,}/g },
  { kind: "OpenAI key", shape: /(?<![A-Za-z0-9])sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, holds: (value) => classes(value) >= 3 },
  { kind: "npm token", shape: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: "PyPI token", shape: /pypi-[A-Za-z0-9_-]{50,}/g },
  { kind: "SendGrid key", shape: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { kind: "Hugging Face token", shape: /\bhf_[A-Za-z0-9]{34}\b/g },
  { kind: "token", shape: /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g },
  { kind: "password", shape: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']*:(?<secret>[^\s/@"']{3,})@/gi, holds: (value) => !PLACEHOLDER_RE.test(value) },
  { kind: "token", shape: /\bbearer\s+(?<secret>[A-Za-z0-9._~+/-]{16,}=*)/gi, holds: notAWord },
  { kind: "token", shape: /\bauthorization\s*["']?\s*[:=]\s*["']?(?:[A-Za-z][A-Za-z0-9-]*\s+)?(?<secret>[A-Za-z0-9._~+/-]{12,}=*)/gi, holds: notAWord },
  {
    kind: "secret",
    shape:
      /(?<![A-Za-z0-9])(?:password|passwd|passphrase|pwd|api[_-]?key|private[_-]?key|(?:access|auth|refresh|client|session)[_-]?(?:token|key|secret)|secret(?:[_-]?access)?(?:[_-]?key)?|token)["']?\s*[:=]\s*["']?(?<secret>[^\s"']{8,})/gi,
    holds: assigned,
  },
  {
    kind: "password",
    shape: /(?<![\p{L}\d])(?:password|passphrase|passcode|passwort|contraseña|пароль)["'`]?(?:\s*[:=]\s*|\s+(?:is|was|это|—|–|-)\s+)["'`«]?(?<secret>[^\s"'`»]{6,64})/giu,
    holds: said,
  },
];

/** What a text with a secret in it has, whichever rule finds it; most texts have none of these. */
const HINT_RE = /glpat-|github_pat_|gh[pousr]_|AKIA|ASIA|xox[abeprs]-|hooks\.slack|AIza|GOCSPX|sk-|[rs]k_live|npm_|pypi-|SG\.|hf_|eyJ|PRIVATE KEY|:\/\/[^\s/:@]*:[^\s/@]+@|bearer|authorization|passw|passphrase|passcode|pwd|api[_-]?key|secret|token|private[_-]?key|(?:access|auth|session)[_-]?key|contraseña|пароль/i;

/** Punctuation that belongs to the sentence or the code around a value. */
const TAIL_RE = /[,;.:)\]}>]+$/;
/** A shorter one, hidden wherever it appears, would take ordinary words with it. */
const EVERYWHERE_MIN = 8;

interface Found {
  start: number;
  end: number;
  kind: string;
}

function find(text: string): Found[] {
  if (!HINT_RE.test(text)) return [];
  const found: Found[] = [];
  for (const { kind, shape, holds } of RULES) {
    for (const match of text.matchAll(shape)) {
      const secret = match.groups?.secret;
      const start = secret === undefined ? match.index : match.index + match[0].lastIndexOf(secret);
      const whole = secret ?? match[0];
      const value = secret === undefined ? whole : whole.replace(TAIL_RE, "");
      const end = start + value.length;
      if (value === "" || holds?.(value) === false || found.some((other) => start < other.end && end > other.start)) continue;
      found.push({ start, end, kind });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

export interface Secrets {
  /** Look through a text for secrets, to hide them wherever they are. */
  learn(text: string): void;
  /** `text` with every secret found so far, and those in it, hidden. */
  hide(text: string): string;
}

export function createSecrets(): Secrets {
  const known = new Map<string, string>();
  let anywhere: RegExp | null = null;
  const learn = (text: string): void => {
    for (const { start, end, kind } of find(text)) {
      const value = text.slice(start, end);
      if (value.length < EVERYWHERE_MIN || known.has(value)) continue;
      known.set(value, kind);
      anywhere = null;
    }
  };
  return {
    learn,
    hide(text) {
      learn(text);
      let out = "";
      let at = 0;
      for (const { start, end, kind } of find(text)) {
        out += text.slice(at, start) + hidden(kind);
        at = end;
      }
      out += text.slice(at);
      if (known.size === 0) return out;
      // The longest first: one secret may begin with another.
      anywhere ??= new RegExp([...known.keys()].sort((a, b) => b.length - a.length).map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
      return out.replace(anywhere, (value) => hidden(known.get(value) ?? "secret"));
    },
  };
}
