// The little of WebGL2 the map needs: programs, many copies of one shape, and pictures that are drawn into and read again.

export interface Source {
  vertex: string;
  fragment: string;
}

export interface Program {
  use: () => void;
  /** `null`: this program has none of this name. */
  uniform: (name: string) => WebGLUniformLocation | null;
}

/** What WebGL makes is `null` only when the context is lost, and then nothing it is used for has an effect. */
export const made = <T>(thing: T | null): T => thing as T;

function shader(gl: WebGL2RenderingContext, type: number, text: string): WebGLShader {
  const one = made(gl.createShader(type));
  gl.shaderSource(one, text);
  gl.compileShader(one);
  if (gl.getShaderParameter(one, gl.COMPILE_STATUS) !== true && !gl.isContextLost()) throw new Error(`A shader of the map does not compile: ${gl.getShaderInfoLog(one) ?? ""}`);
  return one;
}

export function program(gl: WebGL2RenderingContext, source: Source): Program {
  const linked = made(gl.createProgram());
  for (const one of [shader(gl, gl.VERTEX_SHADER, source.vertex), shader(gl, gl.FRAGMENT_SHADER, source.fragment)]) {
    gl.attachShader(linked, one);
    gl.deleteShader(one);
  }
  gl.linkProgram(linked);
  if (gl.getProgramParameter(linked, gl.LINK_STATUS) !== true && !gl.isContextLost()) throw new Error(`A program of the map does not link: ${gl.getProgramInfoLog(linked) ?? ""}`);
  const known = new Map<string, WebGLUniformLocation | null>();
  return {
    use: () => gl.useProgram(linked),
    uniform: (name) => {
      let at = known.get(name);
      if (at === undefined) known.set(name, (at = gl.getUniformLocation(linked, name)));
      return at;
    },
  };
}

/** Corners of a shape that is drawn as a strip of triangles. */
export interface Shape {
  buffer: WebGLBuffer;
  corners: number;
}

export function shape(gl: WebGL2RenderingContext, corners: readonly number[]): Shape {
  const buffer = made(gl.createBuffer());
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
  return { buffer, corners: corners.length / 2 };
}

const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);

/** Many copies of one shape, each with numbers of its own. In the vertex shader the corner is at location 0, the copy's numbers from 1. */
export class Batch {
  count = 0;
  private readonly gl: WebGL2RenderingContext;
  private readonly vertices: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly corners: number;
  /** Numbers a copy has. */
  private readonly width: number;
  private room = 0;

  /** `widths`: how many numbers each attribute of a copy takes. */
  constructor(gl: WebGL2RenderingContext, of: Shape, widths: readonly number[]) {
    this.gl = gl;
    this.corners = of.corners;
    this.width = sum(widths);
    this.vertices = made(gl.createVertexArray());
    this.buffer = made(gl.createBuffer());
    gl.bindVertexArray(this.vertices);
    gl.bindBuffer(gl.ARRAY_BUFFER, of.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    widths.forEach((width, i) => {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, width, gl.FLOAT, false, this.width * 4, sum(widths.slice(0, i)) * 4);
      gl.vertexAttribDivisor(i + 1, 1);
    });
    gl.bindVertexArray(null);
  }

  fill(data: Float32Array, count = data.length / this.width): void {
    const { gl } = this;
    this.count = count;
    if (count === 0) return;
    const floats = count * this.width;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    if (floats > this.room) {
      this.room = Math.ceil(floats * 1.5);
      gl.bufferData(gl.ARRAY_BUFFER, this.room * 4, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, floats);
  }

  /** `corners`: only the first ones of the shape. */
  draw(corners = this.corners): void {
    if (this.count === 0) return;
    this.gl.bindVertexArray(this.vertices);
    this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, corners, this.count);
  }
}

/** A picture that is drawn into, with light brighter than white. */
export interface Target {
  texture: WebGLTexture;
  frame: WebGLFramebuffer;
  width: number;
  height: number;
}

export function smoothTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = made(gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** `old` when it has this size, else another one in its place. */
export function target(gl: WebGL2RenderingContext, width: number, height: number, old: Target | null): Target {
  if (old?.width === width && old.height === height) return old;
  if (old !== null) freeTarget(gl, old);
  const texture = smoothTexture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
  const frame = made(gl.createFramebuffer());
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, frame, width, height };
}

export function freeTarget(gl: WebGL2RenderingContext, { texture, frame }: Target): void {
  gl.deleteTexture(texture);
  gl.deleteFramebuffer(frame);
}

/** The context of a canvas, or `null` where the map cannot be drawn: no WebGL2, or none that holds more light than white. */
export function contextOf(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
  if (gl === null) return null;
  // A lost one gives no extensions; it comes back.
  if (gl.isContextLost()) return gl;
  return gl.getExtension("EXT_color_buffer_float") === null && gl.getExtension("EXT_color_buffer_half_float") === null ? null : gl;
}
