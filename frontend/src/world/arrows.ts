/** Every trading day since 2000, as one arrow. */
import {
  ConeGeometry,
  CylinderGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CENTRE, DOME, NOISE, SKY, THICK } from './glsl.ts';
import { domeAt, type Shared } from './shield.ts';

/** Days in the air before an arrow lands. */
export const FLIGHT = 240;
const LONG = 0.36;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export type Landing = { at: [number, number, number]; kind: 0 | 1 | 2 | 3; deep: number };
/** Up days drop short. Down days hit, from the middle outwards in time, so a year is a ring. */
export function landings(depth: readonly number[], bell: ReadonlySet<number>): Landing[] {
  const hits = depth.reduce((n, d) => n + (d > 0 ? 1 : 0), 0);
  let k = 0;
  return depth.map((d, i) => {
    if (d <= 0) {
      // Thick in front of the shield, and thinner the further it is from it.
      const far = 1.0 + 7.5 * ((i * 0.754877) % 1) ** 0.9 * (0.45 + 0.55 * ((i * 0.324718) % 1));
      const angle = (((i * 0.569841) % 1) - 0.5) * 2.5;
      return {
        at: [far * Math.sin(angle) * 1.1, 0, far * Math.cos(angle) * 1.15],
        kind: 0,
        deep: 0,
      };
    }
    const r = 0.965 * Math.sqrt((k + 0.5) / hits);
    const angle = k++ * GOLDEN;
    const kind = d > 1 ? 2 : bell.has(i) ? 3 : 1;
    const deep = d > 1 ? THICK + 0.07 + 0.3 * (d - 1) : THICK * (0.25 + 0.6 * d);
    return {
      at: [r * Math.cos(angle), CENTRE + r * Math.sin(angle), domeAt(r) + THICK / 2],
      kind,
      deep,
    };
  });
}

export function arrows(shared: Shared, all: readonly Landing[]) {
  // One arrow along +y with its tip at the origin.
  const shaft = new CylinderGeometry(0.0034, 0.0034, LONG - 0.05, 5, 1, true);
  shaft.translate(0, -LONG / 2 - 0.025, 0);
  const tip = new ConeGeometry(0.0085, 0.05, 5, 1);
  tip.translate(0, -0.025, 0);
  const tail = [0, 1, 2].map((i) => {
    const fin = new CylinderGeometry(0.0005, 0.013, 0.075, 3, 1, true);
    fin.scale(1, 1, 0.12);
    fin.rotateY((i * Math.PI) / 3);
    fin.translate(0, -LONG + 0.04, 0);
    return fin;
  });
  const shape = mergeGeometries([shaft, tip, ...tail] as BufferGeometry[])!;
  const g = new InstancedBufferGeometry().copy(shape as InstancedBufferGeometry);
  const land = new Float32Array(all.length * 4);
  const own = new Float32Array(all.length * 4);
  all.forEach((a, i) => {
    land.set([...a.at, a.deep], i * 4);
    own.set([i, a.kind, (i * 0.618034) % 1, (i * 0.414214) % 1], i * 4);
  });
  g.setAttribute('land', new InstancedBufferAttribute(land, 4));
  g.setAttribute('own', new InstancedBufferAttribute(own, 4));
  g.instanceCount = all.length;
  const look = new ShaderMaterial({
    uniforms: {
      ...shared,
      uDay: { value: 0 },
      uBell: { value: 0 },
      uPick: { value: new Vector3(0, 1e6, 0) },
    },
    vertexShader: `attribute vec4 land, own; uniform float uDay, uBell;
      uniform vec3 uPick;
      varying vec3 vWorld, vN; varying float vAlong, vKind, vDown, vSeed, vGlow;
      void main() {
        float ground = step(own.y, .5);
        vec2 off = own.zw - .5;
        // The way it points when it lands: almost level into the shield, steep into the sand.
        vec3 dir = normalize(mix(vec3(off.x * .16, -.10 + off.y * .12, -1.), vec3(off.x * .9, -1., -.62 + off.y * .9), ground));
        float u = clamp((uDay - own.x + ${FLIGHT}.) / ${FLIGHT}., 0., 1.);
        float deep = land.w;
        if (own.y > 2.5) deep = mix(deep, ${(THICK + 0.1).toFixed(3)}, uBell);
        vec3 end = land.xyz + dir * mix(deep, .03 + .10 * own.z * own.z, ground);
        float away = mix(10., 8., ground) * (1. - u);
        float arch = mix(.9, 2.6, ground);
        vec3 tip = end - dir * away + vec3(0., arch * 4. * u * (1. - u) * .25, 0.);
        vec3 way = normalize(dir * mix(10., 8., ground) + vec3(0., arch * (1. - 2. * u), 0.));
        if (u >= 1.) way = dir;
        vec3 side = normalize(cross(way, vec3(0., 1., .001)));
        vec3 up = cross(side, way);
        mat3 turn = mat3(side, way, up);
        float shown = smoothstep(0., .12, u) * step(.0001, u);
        // Far away an arrow is thinner than a pixel. Keep it wide enough to see.
        float far = length(tip - cameraPosition);
        float wide = max(1., far * .17);
        vec3 p = position * vec3(wide, 1., wide) * shown;
        vWorld = tip + turn * p;
        vN = turn * normal;
        vAlong = -position.y / ${LONG.toFixed(3)};
        vKind = own.y; vSeed = own.z;
        vDown = step(1., u);
        vGlow = mix(1., step(uPick.x, own.x) * step(own.x, uPick.y) * 1.2 + .05, uPick.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
      }`,
    fragmentShader: `varying vec3 vWorld, vN; varying float vAlong, vKind, vDown, vSeed, vGlow; uniform float uBell;
      ${NOISE}${SKY}
      void main() {
        vec3 n = normalize(vN); vec3 view = normalize(cameraPosition - vWorld);
        if (dot(n, view) < 0.) n = -n;
        vec2 off = vWorld.xy - vec2(0., ${CENTRE.toFixed(3)});
        float behind = smoothstep(0., -.01, vWorld.z - (${DOME.toFixed(3)} * (1. - dot(off, off)) - ${(THICK / 2).toFixed(4)})) * vDown;
        float fin = smoothstep(.80, .84, vAlong);
        vec3 wood = mix(vec3(.20, .21, .30), vec3(.34, .35, .45), vSeed);
        wood = mix(wood, vec3(.86, .89, 1.), fin);
        float shade = vWorld.z > .3 ? 1. : sunlight(vWorld);
        vec3 c = wood * (sunColor() * (max(dot(n, uSun), 0.) * .55 + .12) * shade + skyColor(normalize(n + vec3(0., .6, 0.))) * .8);
        if (vKind > 1.5 && vKind < 2.5) c = mix(c, vec3(2.1, .22, .10) * vGlow, behind);
        if (vKind > 2.5) c = mix(c, vec3(1.1, 1.25, 1.7) * uBell, behind);
        gl_FragColor = vec4(fogged(c, vWorld), 1.);
      }`,
  });
  const mesh = new Mesh(g, look);
  mesh.frustumCulled = false;
  return mesh;
}
