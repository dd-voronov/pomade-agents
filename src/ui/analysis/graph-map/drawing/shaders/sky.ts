// What lies under the dots. `splat` gathers their light into a small soft picture, the cloud; `night` makes gas of it, `ink` washes of color.

import type { Source } from "../gl.ts";
import { WHOLE, dotVertex, fragment } from "./common.ts";

export const splat: Source = {
  vertex: dotVertex(`
uniform float uSoft; // how wide a dot's light falls, in pixels
uniform float uGain;
out vec2 q;
flat out vec4 light;
void main() {
  q = corner * 2.6;
  float wide = uSoft / uScale;
  float strength = iOf.z / (6.2832 * wide * wide) * uGain * areaCalm(dotArea()) * lightOf(dotArea(), .4) * dotSeen();
  light = vec4(dotColor(), 1.) * strength;
  gl_Position = onScreen(toWindow(dotPlace()) + q * uSoft);
}`),
  fragment: fragment(`
in vec2 q;
flat in vec4 light;
void main() { color = light * exp(-.5 * dot(q, q)); }`),
};

const CLOUD = `
in vec2 uv;
uniform sampler2D uCloud;
uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uWindow;
uniform float uOpenAll; // 0 the whole map, 1 near enough for single dots
uniform vec2 uTexel;

float random(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(random(i), random(i + vec2(1, 0)), f.x), mix(random(i + vec2(0, 1)), random(i + vec2(1, 1)), f.x), f.y);
}
float layered(vec2 p) {
  float all = 0., part = .5;
  for (int i = 0; i < 4; i++) { all += part * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; part *= .5; }
  return all;
}
vec4 cloudAt(vec2 at) {
  vec2 d = uTexel * .75;
  return (texture(uCloud, at + d) + texture(uCloud, at - d) + texture(uCloud, at + vec2(d.x, -d.y)) + texture(uCloud, at + vec2(-d.x, d.y))) * .25;
}
vec2 inWindow() { return vec2(uv.x, 1. - uv.y) * uWindow; }
vec2 onMap() { return (inWindow() - uWindow * .5) / uScale + uCenter; }
// Noise is fixed to the map and blends into finer noise at each doubling of the scale.
float doubling() { return exp2(floor(log2(uScale))); }
float toNext() { return smoothstep(0., 1., fract(log2(uScale))); }
`;

/** Gas that glows where pieces are, torn into veils. */
export const night: Source = {
  vertex: WHOLE,
  fragment: fragment(`${CLOUD}
float veil(vec2 p) { return layered(p + 1.7 * layered(p * .7 + 3.)); }
void main() {
  vec2 p = onMap() * doubling() / 95.;
  float tear = smoothstep(.18, .78, mix(veil(p), veil(p * 2.), toNext()));
  float middle = smoothstep(1.1, 0., length((uv - vec2(.46, .56)) * vec2(1.1, 1.3)));
  vec3 sky = mix(vec3(.016, .023, .058), vec3(.029, .034, .086), middle);

  vec4 cloud = cloudAt(uv);
  vec3 hue = cloud.rgb / max(cloud.a, 1e-4);
  float much = cloud.a * 3.4;
  float thin = 1. - exp(-much * 2.2), full = 1. - exp(-much * .85);
  vec3 deep = mix(hue * hue, hue, .35);
  // A wide faint breath, veils in it, and a core where pieces are dense.
  vec3 gas = deep * (thin * .10 + thin * tear * .42 + full * full * (.18 + .55 * tear));
  gas += mix(deep, vec3(1.), .22) * pow(full, 4.) * .34 * tear * tear;
  color = vec4(sky + gas * mix(1., .3, smoothstep(0., .55, uOpenAll)), 1.);
}`),
};

/** Washes laid over each other, one for each doubling, each with the darker edge that drying leaves: like the heights on a map. */
export const ink: Source = {
  vertex: WHOLE,
  fragment: fragment(`${CLOUD}
void main() {
  vec4 cloud = cloudAt(uv);
  vec3 hue = cloud.rgb / max(cloud.a, 1e-4);
  float grain = layered(inWindow() * .9) - .5;
  vec2 p = onMap() * doubling();
  float uneven = mix(layered(p / 60.), layered(p / 30.), toNext()) - .5;
  float height = log2(max(cloud.a, 1e-5) * 26. * (1. + .22 * uneven));
  float slope = max(fwidth(height), 1e-4);
  float strength = mix(1., .42, uOpenAll);
  vec3 paper = vec3(1.);
  for (int i = 0; i < 5; i++) {
    float above = height - float(i) * 1.02, steps = above / slope;
    float inside = smoothstep(-.7, .7, steps);
    float rim = exp(-max(above, 0.) * 7.) * inside;
    float line = smoothstep(1.35, .35, abs(steps)) * smoothstep(.9, .25, slope);
    vec3 wash = mix(vec3(1.), hue, (.075 + .09 * rim + .05 * grain * inside) * strength);
    paper *= mix(vec3(1.), wash, inside);
    paper = mix(paper, hue * .82, line * (i == 0 ? .5 : .2) * mix(1., .55, uOpenAll));
  }
  color = vec4(paper, 1.);
}`),
};
