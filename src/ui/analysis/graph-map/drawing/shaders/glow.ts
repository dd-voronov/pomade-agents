// Night: what is bright spills over. The scene is made smaller step by step, keeping only what is bright, and larger again, each step softer;
// `finish` lays that over the scene and brings all of it into what a screen can show.

import type { Source } from "../gl.ts";
import { WHOLE, fragment } from "./common.ts";

export const smaller: Source = {
  vertex: WHOLE,
  fragment: fragment(`
in vec2 uv;
uniform sampler2D uFrom;
uniform vec2 uTexel;
uniform float uFirst;
void main() {
  vec4 all = texture(uFrom, uv) * 4.;
  all += texture(uFrom, uv + uTexel) + texture(uFrom, uv - uTexel) + texture(uFrom, uv + vec2(uTexel.x, -uTexel.y)) + texture(uFrom, uv + vec2(-uTexel.x, uTexel.y));
  vec3 c = all.rgb / 8.;
  if (uFirst > .5) c = min(c * smoothstep(.32, .95, max(c.r, max(c.g, c.b))), vec3(2.2));
  color = vec4(c, 1.);
}`),
};

export const larger: Source = {
  vertex: WHOLE,
  fragment: fragment(`
in vec2 uv;
uniform sampler2D uFrom;
uniform vec2 uTexel;
void main() {
  vec4 all = texture(uFrom, uv + vec2(-2, 0) * uTexel) + texture(uFrom, uv + vec2(2, 0) * uTexel) + texture(uFrom, uv + vec2(0, 2) * uTexel) + texture(uFrom, uv + vec2(0, -2) * uTexel);
  all += 2. * (texture(uFrom, uv + uTexel) + texture(uFrom, uv - uTexel) + texture(uFrom, uv + vec2(1, -1) * uTexel) + texture(uFrom, uv + vec2(-1, 1) * uTexel));
  color = all / 12. * .8;
}`),
};

export const finish: Source = {
  vertex: WHOLE,
  fragment: fragment(`
in vec2 uv;
uniform sampler2D uScene;
uniform sampler2D uGlow;
uniform float uSpill;
float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main() {
  vec3 c = texture(uScene, uv).rgb + texture(uGlow, uv).rgb * uSpill;
  float bright = max(max(c.r, c.g), c.b);
  c = mix(c, vec3(bright), smoothstep(1.1, 3.2, bright) * .5);
  c = c / (1. + max(bright - .75, 0.) * .62);
  color = vec4(c + (dither(gl_FragCoord.xy) - .5) / 255. * 1.5, 1.);
}`),
};
