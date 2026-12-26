// The pieces: points of light or of ink from afar; nearer, dots that can be clicked, a merged one with room for its number.

import type { Source } from "../gl.ts";
import { dotVertex, fragment } from "./common.ts";

export const dots: Source = {
  vertex: dotVertex(`
out vec2 q;
flat out float radius;
flat out vec3 hue;
flat out float fresh;
flat out float part;
flat out float light;
flat out float open;
flat out float merged;
void main() {
  int area = dotArea();
  open = areaOpen(area);
  float own = iOf.z, above = iOf.w;
  radius = mix(dotRadius(above, open), dotRadius(own, open), uApart);
  merged = mix(step(1.5, above), step(1.5, own), uApart);
  fresh = mix(iGoal.w, iWhat.z, uApart);
  radius *= 1. + .35 * fresh * (1. - open);
  // Those that lie on each other where a level begins share the light of the one they are.
  part = mix(1. / iWhat.w, 1., uApart * uApart);
  hue = dotColor();
  light = lightOf(area, .26) * dotSeen() * mix(mix(sqrt(areaCalm(area)), 1., .35), 1., open);
  float room = uPaper > .5 ? radius + 2.5 : max(radius * 2.6, radius + 7. * open + 2.);
  q = corner * room;
  gl_Position = onScreen(toWindow(dotPlace()) + q);
}`),
  fragment: fragment(`
uniform float uPaper;
uniform float uDotGain;
in vec2 q;
flat in float radius;
flat in vec3 hue;
flat in float fresh;
flat in float part;
flat in float light;
flat in float open;
flat in float merged;

vec4 inked(float d, float disc) {
  float edge = smoothstep(radius + 2.2, radius + 1.2, d) * open; // paper around it, so that neighbors stay apart
  vec3 body = mix(mix(hue, vec3(1.), .18 * (1. - fresh) * (1. - merged)), hue * .72, fresh * .7);
  float a = disc * mix(mix(.42, .95, fresh), 1., open);
  vec4 one = vec4(vec3(1.), 1.) * edge * .92 * (1. - a) + vec4(body * a, a);
  return one * (1. - pow(1. - min(part, 1.), 3.) * .85);
}
vec4 lit(float d, float disc) {
  float glow = exp(-max(d - radius * .35, 0.) / (radius * .62 + 1.4 * open)) * (1. - smoothstep(radius * 2.1, radius * 2.6 + 7. * open, d));
  vec3 star = mix(hue, vec3(1.), mix(.38, .85, fresh)) * disc * mix(.55, 1.35, fresh) + hue * glow * mix(.25, .8, fresh);
  float rim = smoothstep(1.7, .4, abs(d - radius + .9));
  vec3 lens = hue * hue * disc * .20 + hue * (disc * .07 + rim * .78 + glow * .16) + vec3(1.) * rim * .16 * fresh;
  vec3 single = mix(hue, vec3(1.), .62 + .3 * fresh) * disc * 1.05 + hue * glow * (.38 + .35 * fresh);
  return vec4(mix(star * uDotGain, mix(single, lens, merged), open), disc * open * .72 * merged) * part;
}
void main() {
  float d = length(q), disc = smoothstep(radius + .6, radius - .6, d);
  color = (uPaper > .5 ? inked(d, disc) : lit(d, disc)) * light;
  if (uPaper > .5 && color.a < .004) discard;
}`),
};

/** From each dot to the topic it is about: the lines of a constellation. */
export const spokes: Source = {
  vertex: dotVertex(`
uniform float uSpoke;
out float side;
out float along;
flat out vec4 line;
void main() {
  int area = dotArea();
  vec2 from = toWindow(dotPlace()), to = toWindow(iOf.xy), way = to - from;
  float len = length(way);
  vec2 across = len > .5 ? vec2(-way.y, way.x) / len : vec2(0.);
  along = corner.x * .5 + .5;
  side = corner.y * 1.3;
  float toTopic = iWhat.y > .5 ? 1. : .3 * areaMiddle(area);
  line = vec4(areaColor(area), 1.) * uSpoke * uSeen * toTopic * areaOpen(area) * mix(1. / iWhat.w, 1., uApart) * lightOf(area, .1) * smoothstep(900., 200., len);
  gl_Position = line.a < .003 ? vec4(2.) : onScreen(mix(from, to, along) + across * side);
}`),
  fragment: fragment(`
uniform float uPaper;
in float side;
in float along;
flat in vec4 line;
void main() {
  vec4 v = line * smoothstep(1.2, .3, abs(side)) * mix(.55, 1., along);
  color = uPaper > .5 ? v : vec4(v.rgb, 0.);
}`),
};
