// How much two suggestions say the same: the words they share, without endings and the small words. It only picks what an agent has to look at;
// whether two rules mean the same the agent judges.

const SMALL = new Set("a an and any are as at be been before by can do does each every for from has have if in into is it its more no not of on once one only or so than that the their them then there these they this to use used user was were what when where which while who will with without you your".split(" "));

/** Two texts at or above this must be told apart by whoever hands in the later one. */
export const NEAR = 0.45;

const flat = (text: string): string => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
const stem = (word: string): string => (word.length > 4 ? word.replace(/(?:ing|ed|es|s|e)$/u, "") : word.replace(/s$/u, ""));
const wordsOf = (text: string): Set<string> => new Set(flat(text).split(" ").filter((word) => word.length > 1 && !SMALL.has(word)).map(stem));

/** The same words in the same order: case, spaces and punctuation make no difference. */
export const isSame = (a: string, b: string): boolean => flat(a) === flat(b);

/** From 0 to 1. */
export function likeness(a: string, b: string): number {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (x.size === 0 || y.size === 0) return 0;
  return (2 * [...x].filter((word) => y.has(word)).length) / (x.size + y.size);
}
