/** The sky, the dust in it, and the name standing on the sand. */
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  ExtrudeGeometry,
  Mesh,
  Points,
  ShaderMaterial,
  ShapePath,
  SphereGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NOISE, SKY } from './glsl.ts';
import data from './letters.json';
import type { Shared } from './shield.ts';

export function sky(shared: Shared) {
  const mesh = new Mesh(
    new SphereGeometry(140, 48, 32),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: { ...shared },
      vertexShader:
        'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.); }',
      fragmentShader: `varying vec3 vDir; ${NOISE}${SKY}
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColor(d);
          vec2 at = d.xz / (abs(d.y) + .22);
          float where_ = smoothstep(.01, .10, d.y) * smoothstep(.95, .2, d.y);
          float cloud = where_ > 0. ? fbm(at * 1.1 + uTime * .006) * fbm(at * 2.6 - uTime * .009 + 9.) : 0.;
          c = mix(c, c * 1.25 + mix(vec3(.07, .09, .13), vec3(.010, .014, .045), uDusk), smoothstep(.14, .42, cloud) * where_ * .8);
          gl_FragColor = vec4(c, 1.);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2; // last, so only the sky that shows is worked out
  return mesh;
}

export function dust(shared: Shared, count: number) {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  const seed = new Float32Array(count * 4).map((_, i) => (i * 0.754877666 + (i % 7) * 0.13) % 1);
  g.setAttribute('seed', new BufferAttribute(seed, 4));
  const points = new Points(
    g,
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { ...shared, uScale: { value: 1 } },
      vertexShader: `attribute vec4 seed; uniform float uScale; varying float vA; ${NOISE}${SKY}
        void main() {
          vec3 box = vec3(12., 5., 12.);
          vec3 p = seed.xyz * box + vec3(uTime * .10 + sin(uTime * .4 + seed.w * 40.) * .2, uTime * .02, -uTime * .16);
          p = mod(p - cameraPosition + box * .5, box) - box * .5 + cameraPosition;
          vec4 v = viewMatrix * vec4(p, 1.); float d = -v.z;
          gl_PointSize = uScale * (.006 + .012 * seed.w * seed.w) / max(d, .3);
          vA = smoothstep(.6, 1.8, d) * smoothstep(6., 3., d) * step(.02, p.y) * .5;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `varying float vA; ${SKY} void main() {
          float r = length(gl_PointCoord - .5) * 2.;
          gl_FragColor = vec4(mix(vec3(1.), vec3(.35, .42, .8), uDusk), vA * exp(-r * r * 3.) * smoothstep(1., .7, r));
        }`,
    }),
  );
  points.frustumCulled = false;
  return points;
}

export const NAME = { wide: 4.7, z: 2.3 };
export function name(shared: Shared) {
  const scale = NAME.wide / data.width;
  const parts = data.letters.map((letter) => {
    const path = new ShapePath();
    for (const [verb, ...n] of letter as [string, ...number[]][]) {
      if (verb === 'M') path.moveTo(n[0], n[1]);
      else if (verb === 'L') path.lineTo(n[0], n[1]);
      else if (verb === 'Q') path.quadraticCurveTo(n[0], n[1], n[2], n[3]);
      else path.bezierCurveTo(n[0], n[1], n[2], n[3], n[4], n[5]);
    }
    return new ExtrudeGeometry(path.toShapes(), {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.005,
      bevelSegments: 2,
      curveSegments: 16,
    });
  });
  const g = mergeGeometries(parts)!;
  g.translate(-data.width / 2, 0, -0.06);
  g.scale(scale, scale, scale);
  const mesh = new Mesh(
    g,
    new ShaderMaterial({
      uniforms: { ...shared },
      vertexShader:
        'varying vec3 vWorld, vN; void main() { vWorld = (modelMatrix * vec4(position, 1.)).xyz; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.); }',
      fragmentShader: `varying vec3 vWorld, vN; ${NOISE}${SKY}
        void main() {
          vec3 n = normalize(vN); vec3 view = normalize(cameraPosition - vWorld);
          vec3 paint = vec3(.93, .95, 1.);
          vec3 c = paint * (sunColor() * max(dot(n, uSun), 0.) * .30 + skyColor(normalize(n + vec3(0., .3, 0.))) * .5);
          c *= mix(1., .72, exp(-vWorld.y * 9.));
          gl_FragColor = vec4(fogged(c, vWorld), 1.);
        }`,
    }),
  );
  mesh.position.z = NAME.z;
  return mesh;
}
