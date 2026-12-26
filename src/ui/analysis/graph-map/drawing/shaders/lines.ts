// Curves: the strands between areas, the links of pieces and those of what is chosen; and the arrow at the end of a link.

import type { Source } from "../gl.ts";
import { areaVertex, fragment } from "./common.ts";

const LINE = `
layout(location=0) in vec2 corner;
layout(location=1) in vec4 iEnds;
layout(location=2) in vec4 iColorFrom;
layout(location=3) in vec4 iColorTo;
layout(location=4) in vec4 iHow; // width, bend, style, area (-1: none, it is never dimmed)
uniform float uAlpha;
uniform float uStub; // how long a link that is only begun is seen, in pixels

const float DASHED = 1., DOTTED = 2., BEGUN = 3.; // LINE_STYLE in lines.ts
bool is(float style) { return abs(iHow.z - style) < .5; }
vec2 bentMiddle(vec2 a, vec2 b) { vec2 way = b - a; return (a + b) * .5 + vec2(-way.y, way.x) * iHow.y; }
`;

export const curves: Source = {
  vertex: areaVertex(`${LINE}
out float side;
out float along;
out float run;
flat out float halfWide;
flat out vec4 how;
out vec4 line;
void main() {
  vec2 a = toWindow(iEnds.xy), b = toWindow(iEnds.zw), middle = bentMiddle(a, b);
  float len = length(b - a), t = corner.x * .5 + .5;
  if (is(BEGUN)) t *= min(1., uStub / max(len, 1.));
  vec2 at = mix(mix(a, middle, t), mix(middle, b, t), t);
  vec2 way = normalize(mix(middle - a, b - middle, t) + vec2(1e-5));
  halfWide = iHow.x * .5 + 1.;
  side = corner.y * halfWide;
  along = t;
  run = t * len;
  how = iHow;
  line = mix(iColorFrom, iColorTo, t) * uAlpha;
  if (iHow.w >= 0.) line *= lightOf(int(iHow.w), .22);
  if (is(BEGUN)) line *= 1. - smoothstep(.15, 1., run / uStub);
  gl_Position = onScreen(at + vec2(-way.y, way.x) * side);
}`),
  fragment: fragment(`
uniform float uPaper;
uniform float uTime;
uniform float uPulse; // how strongly a light runs along
in float side;
in float along;
in float run;
flat in float halfWide;
flat in vec4 how;
in vec4 line;
void main() {
  float a = smoothstep(halfWide, halfWide - 1.1, abs(side));
  if (how.z > .5 && how.z < 1.5) a *= smoothstep(.0, .12, abs(fract(run / 11.) - .5) - .12);
  if (how.z > 1.5 && how.z < 2.5) a *= smoothstep(.0, .2, abs(fract(run / 5.) - .5) - .18);
  float pulse = uPulse * exp(-pow((fract(along - uTime * .32 + how.y * 7.) - .5) * 15., 2.));
  vec4 v = line * a;
  color = uPaper > .5 ? v * (1. + pulse * .8) : vec4(v.rgb * (1. + pulse * 2.6), 0.);
}`),
};

export const arrows: Source = {
  vertex: areaVertex(`${LINE}
out vec2 q;
flat out vec4 line;
void main() {
  vec2 a = toWindow(iEnds.xy), b = toWindow(iEnds.zw);
  vec2 way = normalize(b - bentMiddle(a, b) + vec2(1e-5));
  q = corner;
  line = iColorTo * uAlpha * 1.35 * step(34., length(b - a)) * (is(BEGUN) ? 0. : 1.);
  if (iHow.w >= 0.) line *= lightOf(int(iHow.w), .22);
  vec2 at = b - way * 13. + way * corner.x * 5.5 + vec2(-way.y, way.x) * corner.y * 5.5;
  gl_Position = line.a < .01 ? vec4(2.) : onScreen(at);
}`),
  fragment: fragment(`
uniform float uPaper;
in vec2 q;
flat in vec4 line;
void main() {
  float edge = (1. - q.x) * .42 - abs(q.y);
  vec4 v = line * smoothstep(0., .16, edge) * smoothstep(-1., -.8, q.x);
  color = uPaper > .5 ? v : vec4(v.rgb, 0.);
}`),
};
