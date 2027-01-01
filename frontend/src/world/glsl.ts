/** Shared by every material: noise, the sky, and the one sun. The shield stands at the origin, facing +z. */
export const CENTRE = 1.02; // height of the middle of the shield. Its radius is 1
export const THICK = 0.045;
export const DOME = 0.24;

export const NOISE = /* glsl */ `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0., a = .5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; }
  return v;
}
// The same noise with its slope: value, then d/dx and d/dy. One look at the noise instead of three.
vec3 noised(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3. - 2. * f), du = 6. * f * (1. - f);
  float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + vec2(1, 1));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}
vec3 fbmd(vec2 p) {
  vec3 v = vec3(0.); float a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6), turn = mat2(1.);
  for (int i = 0; i < 4; i++) { vec3 n = noised(p); v += a * vec3(n.x, n.yz * turn); p = m * p; turn = m * turn; a *= .5; }
  return v;
}`;

/** The sky is also the haze that distance fades into, and what the steel reflects. */
export const SKY = /* glsl */ `
uniform float uTime, uDusk, uHaze;
uniform vec3 uSun;
vec3 skyColor(vec3 d) {
  float up = clamp(d.y, -1., 1.);
  vec3 day = mix(vec3(.15, .30, .92), vec3(.010, .045, .60), smoothstep(-.03, .46, up));
  day = mix(day, vec3(.03, .075, .46), smoothstep(0., -.35, up));
  vec3 dusk = mix(vec3(.026, .050, .21), vec3(.002, .005, .032), smoothstep(-.04, .40, up));
  dusk = mix(dusk, vec3(.008, .012, .045), smoothstep(0., -.35, up));
  float near = max(dot(d, uSun), 0.);
  float low = exp(-abs(up) * 5.) * pow(max(dot(normalize(d.xz + 1e-5), normalize(uSun.xz)), 0.), 2.);
  day += vec3(.36, .56, .62) * (pow(near, 6.) * .7 + low * .42);
  dusk += vec3(.15, .19, .38) * (pow(near, 5.) * .35 + low * .30);
  return mix(day, dusk, uDusk);
}
vec3 sunColor() { return mix(vec3(2.9, 3.0, 2.8), vec3(.62, .80, 1.20), uDusk); }
vec3 fogged(vec3 c, vec3 p) {
  vec3 ray = p - cameraPosition; float far = length(ray);
  return mix(c, skyColor(ray / far), 1. - exp(-pow(far * uHaze, 1.5)));
}
/** How much sun reaches a point past the shield. */
float sunlight(vec3 p) {
  float t = -p.z / uSun.z;
  if (t <= 0.) return 1.;
  vec3 q = p + uSun * t;
  float soft = .012 + .05 * t;
  return smoothstep(1. - soft, 1. + soft, length(q.xy - vec2(0., ${CENTRE.toFixed(3)})));
}`;
