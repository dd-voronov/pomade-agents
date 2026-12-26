// What the agent of an assignment is told: all of it, for it starts with nothing else and the one that starts it only passes it on.
//
// The numbers stand in it, and its skill has it write them in each command: by them its transcript is found again, and what it spent (`spentOnWork`).

const listed = (numbers: readonly number[]): string => (numbers.length < 2 ? numbers.join("") : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1) ?? ""}`);

export function taskFor(works: readonly number[], skillPath: string): string {
  const some = works.length > 1;
  return [
    `Do ${some ? "the works" : "work"} ${listed(works)} of the session analysis${some ? ", in this order" : ""}.`,
    `Read the file ${skillPath} and follow it to its end${some ? ", for each of these works" : ""}.`,
    "Do it yourself: start no sub-agent.",
    `Your last message is only what the skill asks for${some ? ", one line for each work" : ""}.`,
  ].join(" ");
}
