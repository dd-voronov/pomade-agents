// The tar format, as much of it as a copy needs: regular files with a path, a size and a modified time,
// written and read as a stream, so a file of any size passes through in small pieces. What is written here
// `tar -xzf` unpacks; what is read here is only what was written here.
//
// A path the plain header cannot hold (over 100 bytes, or not ASCII) goes into an extended header (pax) before it.

const BLOCK = 512;
const NAME_BYTES = 100;
/** The largest size the header's eleven octal digits hold. */
const MAX_SIZE = 0o77777777777;
/** What an extended header may hold: one path. */
const MAX_EXTENDED = 64 * 1024;

export interface TarFile {
  path: string;
  size: number;
  mtimeMs: number;
}

/** Bytes that are not a whole archive as `packFile` and `TAR_END` write it. */
export class TarError extends Error {}

/** Ends an archive. */
export const TAR_END = Buffer.alloc(2 * BLOCK);

const padding = (size: number): number => (BLOCK - (size % BLOCK)) % BLOCK;
const octal = (value: number, digits: number): string => `${value.toString(8).padStart(digits, "0")}\0`;

function checksum(block: Buffer): number {
  let sum = 0;
  // The checksum's own field counts as spaces.
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : (block[i] ?? 0);
  return sum;
}

function header(name: string, size: number, mtimeMs: number, type: "0" | "x"): Buffer {
  const block = Buffer.alloc(BLOCK);
  block.write(name, 0, NAME_BYTES, "latin1");
  block.write(octal(0o600, 7), 100, "latin1");
  block.write(octal(0, 7), 108, "latin1");
  block.write(octal(0, 7), 116, "latin1");
  block.write(octal(size, 11), 124, "latin1");
  block.write(octal(Math.max(0, Math.floor(mtimeMs / 1000)), 11), 136, "latin1");
  block.write(type, 156, "latin1");
  block.write("ustar\0" + "00", 257, "latin1");
  block.write(`${checksum(block).toString(8).padStart(6, "0")}\0 `, 148, "latin1");
  return block;
}

/** `<length> path=<path>\n`, the length counting its own digits. */
function pathRecord(path: string): Buffer {
  const rest = Buffer.byteLength(` path=${path}\n`);
  let length = rest;
  while (String(length).length + rest !== length) length = String(length).length + rest;
  return Buffer.from(`${length} path=${path}\n`);
}

/** One file of an archive. `content` must give exactly `file.size` bytes. */
export async function* packFile(file: TarFile, content: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  if (file.size > MAX_SIZE) throw new Error(`${file.path} is too large for a copy`);
  const plain = file.path.length <= NAME_BYTES && /^[\x20-\x7e]+$/.test(file.path);
  if (!plain) {
    const record = pathRecord(file.path);
    yield Buffer.concat([header("path", record.length, file.mtimeMs, "x"), record, Buffer.alloc(padding(record.length))]);
  }
  yield header(plain ? file.path : "long-path", file.size, file.mtimeMs, "0");
  let bytes = 0;
  for await (const chunk of content) {
    bytes += chunk.length;
    yield chunk;
  }
  if (bytes !== file.size) throw new Error(`${file.path} gave ${bytes} bytes instead of ${file.size}`);
  yield Buffer.alloc(padding(file.size));
}

const textOf = (block: Buffer, from: number, length: number): string => {
  const field = block.subarray(from, from + length);
  const end = field.indexOf(0);
  return field.toString("latin1", 0, end === -1 ? length : end);
};

function numberOf(block: Buffer, from: number, length: number): number {
  const text = textOf(block, from, length).trim();
  if (!/^[0-7]+$/.test(text)) throw new TarError("a header is damaged");
  return Number.parseInt(text, 8);
}

/** The files of an archive in order, each with its content, to be read before the next one; what is left of it
 *  is skipped. The bytes are read to their end, so what checks them (gzip) checks them all. */
export async function* unpackFiles(bytes: AsyncIterable<Buffer>): AsyncGenerator<{ file: TarFile; content: AsyncGenerator<Buffer> }> {
  const source = bytes[Symbol.asyncIterator]();
  let held: Buffer = Buffer.alloc(0);

  /** The next `size` bytes, as they come. */
  async function* next(size: number): AsyncGenerator<Buffer> {
    let left = size;
    while (left > 0) {
      if (held.length === 0) {
        const read = await source.next();
        if (read.done === true) throw new TarError("it ends in the middle of a file");
        held = read.value;
        continue;
      }
      const piece = held.subarray(0, left);
      held = held.subarray(piece.length);
      left -= piece.length;
      yield piece;
    }
  }
  const whole = async (size: number): Promise<Buffer> => {
    const pieces: Buffer[] = [];
    for await (const piece of next(size)) pieces.push(piece);
    return Buffer.concat(pieces);
  };

  try {
    let path: string | null = null;
    for (;;) {
      const block = await whole(BLOCK);
      if (block.every((byte) => byte === 0)) break;
      if (numberOf(block, 148, 8) !== checksum(block)) throw new TarError("a header is damaged");
      const size = numberOf(block, 124, 12);
      const type = textOf(block, 156, 1);
      if (type === "x") {
        if (size > MAX_EXTENDED) throw new TarError("an extended header is too long");
        path = /^\d+ path=([^\n]+)\n$/.exec((await whole(size)).toString("utf8"))?.[1] ?? null;
        if (path === null) throw new TarError("an extended header names no path");
        await whole(padding(size));
        continue;
      }
      if (type !== "0") throw new TarError(`it holds an entry of the type ${JSON.stringify(type)}`);
      let left = size;
      const content = (async function* (): AsyncGenerator<Buffer> {
        while (left > 0) {
          for await (const piece of next(Math.min(left, BLOCK * 512))) {
            left -= piece.length;
            yield piece;
          }
        }
      })();
      yield { file: { path: path ?? textOf(block, 0, NAME_BYTES), size, mtimeMs: numberOf(block, 136, 12) * 1000 }, content };
      path = null;
      for await (const _skipped of next(left));
      await whole(padding(size));
    }
    while ((await source.next()).done !== true);
  } finally {
    await source.return?.();
  }
}
