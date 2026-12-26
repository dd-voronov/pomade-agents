// A transcript's lines as they come out of a copy, one at a time: a transcript may be 100 MB, so it is never held whole.
// As in the stores' parser, a last line without its newline is still being written and is left out.

const NEWLINE = 0x0a;

/** Cuts the chunks of a transcript into its whole lines, numbered from 1. */
export function lineSplitter(): (chunk: Buffer) => Generator<{ line: number; text: string }> {
  /** The pieces of a line that goes on from chunk to chunk. */
  let begun: Buffer[] = [];
  let line = 0;
  return function* split(chunk) {
    let from = 0;
    for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, from)) {
      const rest = chunk.subarray(from, end);
      line += 1;
      const text = (begun.length === 0 ? rest : Buffer.concat([...begun, rest])).toString("utf8");
      begun = [];
      from = end + 1;
      yield { line, text };
    }
    // A copy of its own: whoever gives the chunks may use their memory again.
    if (from < chunk.length) begun.push(Buffer.from(chunk.subarray(from)));
  };
}

/** The whole lines of `content`, numbered from 1. */
export async function* linesOf(content: AsyncIterable<Buffer>): AsyncGenerator<{ line: number; text: string }> {
  const split = lineSplitter();
  for await (const chunk of content) yield* split(chunk);
}
