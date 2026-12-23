// How the UI writes the label of a provider's role, which is the provider's own text.

/** A role's label inside a sentence: "First mate" is "first mate"; a first word that is not plainly
 *  capitalised ("QA lead") stays. */
export function roleInText(label: string): string {
  return /^\p{Lu}\p{Ll}+(?!\S)/u.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}
