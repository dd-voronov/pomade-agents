// Writes words into one picture on the graphics card, each once; from there they are only moved, so that a hundred of them cost nothing.

import { made, smoothTexture } from "./gl.ts";
import { WORD_COLORS, type Look, type WordColor } from "../../parts/map-looks.ts";

/** The picture's size. Close up it has room for about 250 texts of three lines. */
const WIDE = 2048;
const HIGH = 4096;
/** New words a picture of the map, so that none of them waits long for its words. */
const AT_ONCE = 14;
/** Around the words, for their halo. */
const PAD = 4;
const HALO = 3.5;

export interface Style {
  size: number;
  weight: number;
  color: WordColor;
  /** The longest line, in pixels; absent: one line, however long. */
  wrap?: number;
  /** At most so many lines, the last one with "…"; absent: 3. */
  lines?: number;
  /** A small line under it. */
  under?: string;
  /** Without what sets it apart from the map behind. */
  bare?: boolean;
}

/** A word's size in pixels of the page, and its place in the picture from 0 to 1. */
export interface Written {
  width: number;
  height: number;
  u: number;
  v: number;
  du: number;
  dv: number;
}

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

const smallOf = (size: number): number => Math.max(10.5, size * 0.72);

export class Writer {
  readonly texture: WebGLTexture;
  private readonly gl: WebGL2RenderingContext;
  private readonly pen: CanvasRenderingContext2D;
  private readonly family = getComputedStyle(document.documentElement).getPropertyValue("--font-ui") || "system-ui";
  private look: Look;
  private density: number;
  private readonly known = new Map<string, Written>();
  /** Where the next word goes, and how high the row is. */
  private next = { x: 0, y: 0, row: 0 };
  private full = false;
  private left = AT_ONCE;

  constructor(gl: WebGL2RenderingContext, look: Look, density: number) {
    this.gl = gl;
    this.look = look;
    this.density = density;
    // Read back often: kept in memory, not on the graphics card.
    this.pen = made(document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
    this.texture = smoothTexture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, WIDE, HIGH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  /** Before each picture of the map: with other colors or another density, or without room, all is written anew. */
  begin(look: Look, density: number): void {
    this.left = AT_ONCE;
    if (look === this.look && density === this.density && !this.full) return;
    this.look = look;
    this.density = density;
    this.full = false;
    this.known.clear();
    this.next = { x: 0, y: 0, row: 0 };
    this.left = Infinity;
  }

  /** `null`: it is not written yet and has to wait for one of the next pictures. */
  write(text: string, style: Style): Written | null {
    const key = `${style.size}|${style.weight}|${style.color}|${style.wrap ?? ""}|${style.under ?? ""}|${text}`;
    const old = this.known.get(key);
    if (old !== undefined) return old;
    if (this.left <= 0 || this.full) return null;
    this.left--;
    const word = this.draw(text, style);
    if (word !== null) this.known.set(key, word);
    return word;
  }

  private draw(text: string, style: Style): Written | null {
    const { pen, density } = this;
    const { size, weight, wrap, under } = style;
    const font = `${weight} ${size}px ${this.family}`;
    const small = smallOf(size);
    const smallFont = `450 ${small}px ${this.family}`;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.font = font;
    const lines = wrap === undefined ? [text] : linesOf(text, wrap, style.lines ?? 3, (part) => pen.measureText(part).width);
    let wide = Math.max(...lines.map((line) => pen.measureText(line).width));
    if (under !== undefined) {
      pen.font = smallFont;
      wide = Math.max(wide, pen.measureText(under).width);
    }
    const high = Math.round(size * 1.28);
    const width = Math.ceil(wide) + PAD * 2;
    const height = lines.length * high + (under === undefined ? 0 : Math.round(small * 1.35)) + PAD * 2;
    const at = this.roomFor(Math.ceil(width * density), Math.ceil(height * density));
    if (at === null) return null;

    this.clean(at.w, at.h);
    lines.forEach((line, i) => this.put(line, width / 2, PAD + high * i + size * 0.98, font, style.color, style.bare ?? false));
    if (under !== undefined) this.put(under, width / 2, PAD + high * lines.length + small, smallFont, "soft", false);
    this.upload(at);
    return { width: at.w / density, height: at.h / density, u: at.x / WIDE, v: at.y / HIGH, du: at.w / WIDE, dv: at.h / HIGH };
  }

  private roomFor(w: number, h: number): { x: number; y: number; w: number; h: number } | null {
    const { x: end, y: top, row: tall } = this.next;
    if (end + w > WIDE) this.next = { x: 0, y: top + tall, row: 0 };
    const { x, y, row } = this.next;
    if (w > WIDE || y + h > HIGH) {
      this.full = w <= WIDE;
      return null;
    }
    this.next = { x: x + w + 1, y, row: Math.max(row, h + 1) };
    return { x, y, w, h };
  }

  private clean(w: number, h: number): void {
    const { pen, density } = this;
    const { canvas } = pen;
    if (canvas.width < w) canvas.width = w;
    if (canvas.height < h) canvas.height = h;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.setTransform(density, 0, 0, density, 0, 0);
    pen.textAlign = "center";
    pen.textBaseline = "alphabetic";
    pen.lineJoin = "round";
  }

  private put(text: string, x: number, y: number, font: string, color: WordColor, bare: boolean): void {
    const { pen } = this;
    const colors = WORD_COLORS[this.look];
    pen.font = font;
    if (!bare) {
      pen.strokeStyle = colors.halo;
      pen.lineWidth = HALO;
      pen.strokeText(text, x, y);
    }
    pen.fillStyle = colors[color];
    pen.fillText(text, x, y);
  }

  private upload({ x, y, w, h }: { x: number; y: number; w: number; h: number }): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, this.pen.getImageData(0, 0, w, h));
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }
}
