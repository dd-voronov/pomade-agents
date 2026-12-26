// What the map's shaders share. A place on the map is in the map's units; `toWindow` gives pixels of the page, from the top left.
//
// Colors are premultiplied by their alpha. A color with alpha 0 is light that only adds.

const VERSION = `#version 300 es
precision highp float;
precision highp int;
`;

const CAMERA = `
uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uWindow;
uniform float uPaper; // 1: ink on paper, 0: light in the night

vec2 toWindow(vec2 place) { return (place - uCenter) * uScale + uWindow * .5; }
vec4 onScreen(vec2 at) { return vec4(at.x / uWindow.x * 2. - 1., 1. - at.y / uWindow.y * 2., 0., 1.); }
`;

/** Of each area its color, how far it is open (0 a cloud seen from afar, 1 its single dots), and whether it stays lit when the others are dimmed. */
const AREAS = `
uniform sampler2D uAreas;
uniform float uDim; // how much all is dimmed that does not belong to what is chosen

vec3 areaColor(int area) { return texelFetch(uAreas, ivec2(area, 0), 0).rgb; }
float areaOpen(int area) { return texelFetch(uAreas, ivec2(area, 1), 0).x; }
float lightOf(int area, float dimmed) { return mix(1., mix(dimmed, 1., texelFetch(uAreas, ivec2(area, 1), 0).y), uDim); }
`;

/** A dot. Between two levels it comes out of the one it goes into; when another map takes the place of this one, it glides to where its piece stands there. */
const DOT = `
layout(location=0) in vec2 corner;
layout(location=1) in vec4 iPlace; // x y, and x y of the dot of the level above that it goes into
layout(location=2) in vec4 iOf;    // x y of its topic or area, pieces, pieces of the one it goes into
layout(location=3) in vec4 iWhat;  // area, 1 with a topic, share of new pieces, how many dots go into that one
layout(location=4) in vec4 iGoal;  // x y on the next map, its color there (-1: the same; -2: it is not there), share of new pieces of the one it goes into

uniform float uApart; // 0 all in the ones they go into, 1 each at its own place
uniform float uGlide; // 0 here, 1 where it stands on the next map
uniform float uSeen;
uniform float uClose; // 1 close up, where single pieces are read
uniform float uMean;  // pieces in a dot, on average

int dotArea() { return int(iWhat.x); }
vec2 dotPlace() { return mix(mix(iPlace.zw, iPlace.xy, uApart), iGoal.xy, uGlide); }
float dotSeen() { return uSeen * (iGoal.z < -1.5 ? 1. - uGlide : 1.); }
vec3 dotColor() {
  vec3 here = areaColor(dotArea());
  if (iGoal.z < 0.) return here;
  return mix(here, vec3(floor(iGoal.z / 65536.), floor(mod(iGoal.z / 256., 256.)), mod(iGoal.z, 256.)) / 255., uGlide);
}

// The same as asideOf and radiusOf in dots.ts.
vec2 aside(vec2 at, float open, float radius) {
  bool topic = iWhat.y > .5;
  vec2 middle = toWindow(iOf.xy) + vec2(0., topic ? 9. : 20.);
  vec2 size = (topic ? vec2(54., 25.) : vec2(62., 44.)) + radius;
  vec2 way = (at - middle) / size;
  float far = length(way);
  if (far >= 1. || far < .01) return at;
  return mix(at, middle + way / far * size, open * (1. - uGlide) * (1. - smoothstep(20., 34., uScale)));
}
float dotRadius(float pieces, float open) {
  float cloud = .6 + .7 * sqrt(pieces / uMean);
  float single = pieces > 1.5 ? min(6.5 + 1.2 * sqrt(pieces), 18.) : mix(2.9, 4.6, uClose);
  return mix(cloud, single, open);
}
`;

export const cameraVertex = (body: string): string => `${VERSION}${CAMERA}${body}`;
export const areaVertex = (body: string): string => `${VERSION}${CAMERA}${AREAS}${body}`;
export const dotVertex = (body: string): string => `${VERSION}${CAMERA}${AREAS}${DOT}${body}`;
export const fragment = (body: string): string => `${VERSION}out vec4 color;\n${body}`;

/** Covers all that is drawn into; `uv` from the bottom left. */
export const WHOLE = `${VERSION}
layout(location=0) in vec2 corner;
out vec2 uv;
void main() { uv = corner * .5 + .5; gl_Position = vec4(corner, 0., 1.); }
`;
