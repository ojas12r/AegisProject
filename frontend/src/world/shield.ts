/** The shield: one ring for each vote, as wide as its weight, around a boss. Also the smaller ones in the line. */
import {
  CatmullRomCurve3,
  CircleGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  Quaternion,
  ShaderMaterial,
  TubeGeometry,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CENTRE, DOME, NOISE, SKY, THICK } from './glsl.ts';
import { VOICES } from './voices.ts';

export type Shared = Record<'uTime' | 'uDusk' | 'uHaze' | 'uSun', IUniform>;

const BOSS = 0.17;
export const RINGS = VOICES.reduce<{ name: string; out: number; in: number }[]>(
  (all, [name, , w]) => {
    const out = all.length ? all[all.length - 1].in : 1;
    return [...all, { name, out, in: out - w * (1 - BOSS) }];
  },
  [],
);

export const domeAt = (r: number) => DOME * (1 - r * r);

/** A band of the dome between two radii, with rounded edges, turned to face +z. */
function band(from: number, to: number, kind: number, thick = THICK, around = 192) {
  const gap = from > 0 ? 0.006 : 0;
  const [a, b] = [from + gap, to - 0.006];
  const points: Vector2[] = [];
  const round = Math.min(thick * 0.42, (b - a) * 0.2);
  const face = (side: number, start: number, end: number) => {
    for (let i = 0; i <= 14; i++) {
      const r = start + ((end - start) * i) / 14;
      const edge = Math.min(b - r, from > 0 ? r - a : 1);
      const k = Math.max(0, 1 - edge / round);
      points.push(new Vector2(r, domeAt(r) + side * (thick / 2) * (1 - 0.75 * k * k)));
    }
  };
  face(-1, a, b);
  face(1, b, a);
  if (from > 0) points.push(points[0].clone());
  const g = new LatheGeometry(points, around);
  g.rotateX(Math.PI / 2);
  const n = g.attributes.position.count;
  g.setAttribute('kind', new Float32BufferAttribute(new Float32Array(n).fill(kind), 1));
  g.deleteAttribute('uv');
  return g;
}

/**
 * Worked steel. The engraving says what each voice looks at: a price line, 16 inputs, 20 days in a row,
 * an empty band for the news that is missing, and the teeth of a rough market.
 */
export const steel = (shared: Shared, line = false) =>
  new ShaderMaterial({
    uniforms: { ...shared, uDull: { value: 0 } },
    vertexShader: `attribute float kind; varying vec3 vWorld, vLocal, vN; varying float vKind, vSeed; varying mat3 vTurn;
      void main() {
        mat4 at = modelMatrix ${line ? '* instanceMatrix' : ''};
        vLocal = position; vKind = kind; vSeed = ${line ? 'float(gl_InstanceID)' : '0.'};
        vec4 w = at * vec4(position, 1.); vWorld = w.xyz;
        vTurn = mat3(normalize(at[0].xyz), normalize(at[1].xyz), normalize(at[2].xyz));
        vN = normal;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `varying vec3 vWorld, vLocal, vN; varying float vKind, vSeed; varying mat3 vTurn; uniform float uDull;
      ${NOISE}${SKY}
      float groove(float x, float w) { return smoothstep(w, w * .35, abs(x)); }
      /** How deep the engraving is at a point, in front only. */
      float cut(vec2 p) {
        float r = length(p), a = atan(p.y, p.x), h = 0.;
        float turn = a / 6.2831853 + .5;
        if (vKind < .5) {
          vec2 on = vec2(cos(a), sin(a));
          float walk = (noise(on * 7. + 20.) - .5) * .085 + (noise(on * 20. + 50.) - .5) * .035;
          h += groove(r - .874 - walk, .0065);
          h += groove(r - .965, .004) + groove(r - .785, .004);
        } else if (vKind < 1.5) {
          float k = fract(turn * 16.) - .5;
          float tall = .12 * (.35 + .65 * hash1(floor(turn * 16.) + 3.));
          h += groove(k * r * .3927, .012) * step(.578, r) * step(r, .578 + tall);
          h += groove(r - .562, .0035);
        } else if (vKind < 2.5) {
          float k = (fract(turn * 20.) - .5) * r * .31416;
          float d = length(vec2(k, r - .476));
          h += groove(d - .024, .006) + smoothstep(.015, .008, d) * .8;
        } else if (vKind < 3.5) {
          h += groove(r - .395, .003) + groove(r - .305, .003);
        } else if (vKind < 4.5) {
          float k = abs(fract(turn * 30.) - .5) * 2.;
          h += groove(r - .2 - k * .055, .0055);
        } else {
          h += groove(r - .125, .004) + groove(r - .06, .004);
        }
        return h;
      }
      void main() {
        vec3 view = normalize(cameraPosition - vWorld);
        vec3 local = normalize(vN);
        float front = smoothstep(.3, .7, local.z);
        float strap = step(5.5, vKind);
        float back = max(smoothstep(.3, .7, -local.z), strap);
        front *= 1. - strap;
        float r = length(vLocal.xy);
        vec2 e = vec2(.0016, 0.);
        float here = cut(vLocal.xy);
        vec2 slope = vec2(cut(vLocal.xy + e) - here, cut(vLocal.xy + e.yx) - here) * front * 1.5;
        // Hammer marks and wear.
        vec2 q = vLocal.xy * 9. + vSeed * 7.;
        slope += (vec2(noise(q), noise(q + 31.)) - .5) * mix(.055, .22, back);
        slope += (vec2(noise(q * 9.), noise(q * 9. + 9.)) - .5) * .045;
        vec3 n = normalize(vTurn * normalize(local + vec3(slope, 0.)));
        if (dot(n, view) < 0.) n = -n;
        float news = step(2.5, vKind) * step(vKind, 3.5);
        float wear = fbm(vLocal.xy * 5. + vKind * 3. + vSeed);
        float dull = max(news * front, back * .85);
        vec3 metal = mix(vec3(.62, .66, .74), vec3(.33, .36, .45), smoothstep(.35, .7, wear));
        metal = mix(metal, mix(vec3(.16, .19, .29), vec3(.34, .38, .50), wear), dull);
        metal = mix(metal, vec3(.62, .66, .76), strap);
        // News has nothing to read, so its ring stays dark.
        metal = mix(metal, vec3(.045, .055, .10), news * front);
        metal *= 1. - .75 * here * front;
        // The steel was turned on a lathe, so its highlight runs across the rings.
        vec3 ring = normalize(vTurn * vec3(-vLocal.y, vLocal.x, 1e-4));
        vec3 bounce = reflect(-view, n);
        vec3 seen = vec3(0.);
        for (int i = -2; i <= 2; i++) seen += skyColor(normalize(bounce + cross(ring, n) * float(i) * .17));
        seen *= .2;
        seen = mix(seen, vec3(dot(seen, vec3(.3, .5, .2))), .42); // steel is greyer than the sky in it
        seen *= mix(.34, 1., smoothstep(-.35, .15, bounce.y));
        float shade = dot(n, uSun) > 0. ? sunlight(vWorld - vec3(0., 0., .2)) : 0.;
        shade = ${line ? 'shade' : 'smoothstep(-.05, .1, dot(n, uSun))'};
        vec3 half_ = normalize(view + uSun);
        float along = dot(half_, ring);
        float gloss = pow(max(0., sqrt(1. - along * along)), 90.) * pow(max(dot(n, half_), 0.), 7.);
        float rim = pow(1. - max(dot(n, view), 0.), 5.);
        vec3 c = seen * (metal + (1. - metal) * rim * .7) * 1.25;
        c += sunColor() * metal * (gloss * .62 + max(dot(n, uSun), 0.) * .17) * shade;
        // From behind, the far sky and the sand still give the hammered steel a shape.
        c += metal * back * skyColor(vec3(0., .25, 1.)) * (.35 + .9 * pow(max(dot(n, normalize(vec3(.5, .55, -.6))), 0.), 6.));
        c *= mix(1., .55, exp(-max(vWorld.y, 0.) * 5.));
        gl_FragColor = vec4(fogged(c, vWorld), 1.);
      }`,
  });

export function shield(shared: Shared) {
  const look = steel(shared);
  const group = new Group();
  const rings = RINGS.map((ring, i) => {
    const mesh = new Mesh(band(ring.in, ring.out, i), look);
    group.add(mesh);
    return mesh;
  });
  const boss = new Mesh(band(0, BOSS, 5, THICK, 96), look);
  const held = new Mesh(grip(), look);
  group.add(boss, held);
  group.position.y = CENTRE;
  return { group, rings, boss, held };
}

/** What the arm goes through, and what the hand holds. Only seen from behind. */
function grip() {
  const tube = (points: [number, number, number][], thick: number, flat: number) => {
    const g = new TubeGeometry(
      new CatmullRomCurve3(points.map((p) => new Vector3(...p))),
      60,
      thick,
      12,
    );
    const at = g.attributes.position;
    // Press the tube into a strap, across its own line.
    for (let i = 0; i < at.count; i++)
      at.setX(i, points[0][0] + (at.getX(i) - points[0][0]) * flat);
    g.computeVertexNormals();
    return g;
  };
  const parts = [
    tube(
      [
        [0, -0.5, 0.15],
        [0, -0.4, 0.1],
        [0, -0.2, -0.03],
        [0, 0, -0.07],
        [0, 0.2, -0.03],
        [0, 0.4, 0.1],
        [0, 0.5, 0.15],
      ],
      0.018,
      5.2,
    ),
    tube(
      [
        [0.8, -0.17, 0.07],
        [0.79, -0.13, 0.0],
        [0.77, 0, -0.05],
        [0.79, 0.13, 0.0],
        [0.8, 0.17, 0.07],
      ],
      0.02,
      1,
    ),
  ];
  for (const [x, y] of [
    [0, -0.5],
    [0, 0.5],
    [0.8, -0.18],
    [0.8, 0.18],
  ]) {
    const plate = new CylinderGeometry(0.085, 0.095, 0.02, 40);
    plate.rotateX(Math.PI / 2);
    plate.translate(x, y, domeAt(Math.hypot(x, y)) - THICK / 2 - 0.006);
    parts.push(plate as unknown as TubeGeometry);
  }
  const g = mergeGeometries(parts)!;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  g.setAttribute('kind', new Float32BufferAttribute(new Float32Array(n).fill(6), 1));
  return g;
}

export type Held = readonly [ticker: string, weight: number, risk: number];
/** The line of shields, one for each stock. Size is weight. The ones that are not held lie on the ground. */
export function line(shared: Shared, book: readonly Held[]) {
  const shape = mergeGeometries([
    ...RINGS.map((r, i) => band(r.in, r.out, i, 0.06, 72)),
    band(0, BOSS, 5, 0.06, 36),
  ])!;
  const mesh = new InstancedMesh(shape, steel(shared, true), book.length);
  mesh.frustumCulled = false;
  const most = Math.max(...book.map((b) => b[1]));
  // Tallest in the middle, as a line of people would stand.
  const order = book.map((_, i) => i).sort((a, b) => book[b][1] - book[a][1]);
  const place = book.map((b) => ({
    size: b[1] ? 0.95 * Math.sqrt(b[1] / most) : 0.42,
    x: 0,
    z: 0,
  }));
  let left = 0;
  let right = 0;
  order.forEach((i, k) => {
    const p = place[i];
    const wide = p.size * (book[i][1] ? 0.9 : 1.12);
    if (!k) left = right = wide;
    else if (k % 2) p.x = (right += wide * 2) - wide;
    else p.x = -((left += wide * 2) - wide);
    p.z = -6.4 + Math.abs(p.x) * 0.07 + (k % 2) * 0.12;
  });
  const top = place.map((p) => new Vector3(p.x, p.size * 2 + 0.16, p.z));
  const standing = place.filter((_, i) => book[i][1]).map((p) => new Vector3(p.x, p.z, p.size));
  const m = new Matrix4();
  const turn = new Quaternion();
  const X = new Vector3(1, 0, 0);
  const at = new Vector3();
  const size = new Vector3();
  const pose = (up: number) => {
    place.forEach((p, i) => {
      const own = Math.min(1, Math.max(0, up * 1.7 - Math.abs(p.x) * 0.09));
      const k = book[i][1] ? own * own * (3 - 2 * own) : 0;
      turn.setFromAxisAngle(X, -(1 - k) * (Math.PI / 2 - 0.06) - k * 0.09);
      at.set(p.x, 0.04 + k * p.size * 0.97, p.z);
      mesh.setMatrixAt(i, m.compose(at, turn, size.setScalar(p.size)));
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  pose(0);
  return { mesh, pose, top, standing };
}

/** Sand, with the shadows of the shield and of the line on it. `standing` holds x, z and size. */
export function ground(shared: Shared, standing: readonly Vector3[]) {
  const g = new CircleGeometry(150, 64);
  g.rotateX(-Math.PI / 2);
  const mesh = new Mesh(
    g,
    new ShaderMaterial({
      uniforms: { ...shared, uStanding: { value: standing }, uUp: { value: 0 } },
      vertexShader:
        'varying vec3 vWorld; void main() { vWorld = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.); }',
      fragmentShader: `varying vec3 vWorld; uniform vec3 uStanding[${standing.length}]; uniform float uUp; ${NOISE}${SKY}
        // How the sand slopes: ripples bent by slow noise, low dunes, and grain.
        vec2 slope(vec2 p, float far) {
          vec3 bend = fbmd(p * .9), size = noised(p * .55);
          float turn = p.y * 17. + bend.x * 11. + p.x * 1.6;
          vec2 ripple = cos(turn) * .5 * (vec2(1.6, 17.) + bend.yz * 9.9) * (.35 + .65 * size.x)
            + (sin(turn) * .5 + .5) * .3575 * size.yz;
          return ripple * .013 + fbmd(p * .8).yz * .128 + noised(p * 26.).yz * .091 * exp(-far * .12);
        }
        void main() {
          vec2 p = vWorld.xz; float far = length(vWorld - cameraPosition);
          vec2 down = slope(p, far) * exp(-far * .06);
          vec3 n = normalize(vec3(-down.x, 1., -down.y));
          float shade = sunlight(vWorld);
          float near = 0.;
          if (uUp > 0.) for (int i = 0; i < ${standing.length}; i++) {
            vec3 s = uStanding[i];
            float t = (s.y - vWorld.z) / uSun.z;
            vec3 q = vWorld + uSun * t;
            float soft = .03 + .06 * max(t, 0.);
            shade *= 1. - uUp * step(0., t) * (1. - smoothstep(s.z - soft, s.z + soft, length(q.xy - vec2(s.x, s.z))));
            near += uUp * exp(-length((p - s.xy) * vec2(1. / s.z, 1.) * vec2(1.2, 1.)) * 3.5);
          }
          vec3 sand = mix(vec3(.115, .195, .40), vec3(.20, .30, .50), noise(p * 2.1));
          sand *= .88 + .24 * hash(floor(p * 300.));
          float foot = (1. - .75 * exp(-length(vec2(p.x * .55, p.y)) * 3.2)) * (1. - .7 * min(near, 1.));
          vec3 c = sand * (sunColor() * max(dot(n, uSun), 0.) * shade * .36 + skyColor(vec3(n.x, .55, n.z)) * .75 * foot);
          gl_FragColor = vec4(fogged(c, vWorld), 1.);
        }`,
    }),
  );
  mesh.renderOrder = 1; // after what stands on it, so hidden sand is never worked out
  return mesh;
}
