// Things with a shape, one for each kind (`SHAPE` in map-looks.ts), and words, which are pictures by then.

import type { Source } from "../gl.ts";
import { cameraVertex, fragment } from "./common.ts";

export const marks: Source = {
  vertex: cameraVertex(`
layout(location=0) in vec2 corner;
layout(location=1) in vec4 iAt; // x y, radius, shape
layout(location=2) in vec4 iColor;
layout(location=3) in vec4 iHow; // glow, 1 hollow, white in the middle, ring
out vec2 q;
flat out float radius;
flat out float form;
flat out vec4 hue;
flat out vec4 how;
void main() {
  hue = iColor;
  how = iHow;
  radius = iAt.z;
  form = iAt.w;
  q = corner * (radius * (1.6 + 4. * how.x) + 5.);
  gl_Position = onScreen(toWindow(iAt.xy) + q);
}`),
  fragment: fragment(`
uniform float uPaper;
in vec2 q;
flat in float radius;
flat in float form;
flat in vec4 hue;
flat in vec4 how;

float outside(vec2 p, float r) {
  if (form < .5) return length(p) - r;
  if (form < 1.5) { vec2 d = abs(p) - r * .82 + 1.2; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - 1.2; }
  if (form < 2.5) return (abs(p.x) + abs(p.y) - r * 1.22) * .707;
  if (form < 3.5) { p.y -= r * .2; p.x = abs(p.x); return max(p.x * .866 - p.y * .5, p.y) - r * .62; }
  p = abs(p);
  return max(p.x * .866 + p.y * .5, p.y) - r * .92;
}
vec4 over(vec4 under, vec3 top, float a) { return under * (1. - a) + vec4(top, 1.) * a; }

vec4 inked(float d, float fill) {
  float halo = smoothstep(2.6, 1.6, d);
  float ring = how.w * smoothstep(1.5, .5, abs(d - 5.));
  vec4 v = vec4(hue.rgb, 1.) * how.x * .20 * exp(-max(d, 0.) / (radius * 1.1 + 2.));
  v = v * (1. - halo * .95) + vec4(halo * .95);
  v = over(v, mix(hue.rgb, vec3(1.), how.z * smoothstep(-radius * .45 + .8, -radius * .45 - .8, d)), fill);
  return over(v, hue.rgb, ring);
}
vec4 lit(float d, float body, float fill) {
  float glow = exp(-max(d, 0.) / (radius * .55 + 1.)) * .5 + exp(-max(d, 0.) / (radius * 1.5 + 3.)) * .22;
  float fade = 1. - smoothstep(.7, 1., length(q) / (radius * (1.6 + 4. * how.x) + 5.));
  float ring = how.w * smoothstep(1.6, .3, abs(d - 6.));
  float hot = body * smoothstep(radius * .25, -radius * .7, d);
  return vec4(mix(hue.rgb, vec3(1.), how.z * .9 * hot + .18) * fill * 1.15 + hue.rgb * (glow * how.x * fade + ring * .9), body * .85);
}
void main() {
  float d = outside(q, radius), body = smoothstep(.6, -.6, d), hole = smoothstep(.6, -.6, d + 1.5 + radius * .12);
  float fill = mix(body, body - hole, how.y);
  color = (uPaper > .5 ? inked(d, fill) : lit(d, body, fill)) * hue.a;
}`),
};

export const words: Source = {
  vertex: cameraVertex(`
layout(location=0) in vec2 corner;
layout(location=1) in vec4 iBox; // x y of the top left in the window, width, height
layout(location=2) in vec4 iFrom; // the same in the picture of all words, from 0 to 1
layout(location=3) in float iAlpha;
out vec2 uv;
flat out float alpha;
void main() {
  vec2 t = corner * .5 + .5;
  uv = iFrom.xy + t * iFrom.zw;
  alpha = iAlpha;
  gl_Position = onScreen(iBox.xy + t * iBox.zw);
}`),
  fragment: fragment(`
uniform sampler2D uWritten;
in vec2 uv;
flat in float alpha;
void main() { color = texture(uWritten, uv) * alpha; }`),
};
