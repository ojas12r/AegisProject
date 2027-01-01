/**
 * The page is one place: a shield on an empty plain, and every trading day since 2000 shot at it.
 * Scrolling sets the time, and the time sets everything else, so scrolling back shows the same picture.
 * Only the clouds and the dust run on their own clock.
 */
import {
  HalfFloatType,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type Mesh,
  type Points,
  type ShaderMaterial,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { dust, name, NAME, sky } from './air.ts';
import { arrows, FLIGHT, landings } from './arrows.ts';
import { yearOf } from './days.ts';
import { CENTRE, NOISE } from './glsl.ts';
import { apart, bell, daysSeen, dusk, eyeAt, lookAt, pick, votesSeen, wall } from './path.ts';
import { domeAt, ground, line, RINGS, shield, type Held, type Shared } from './shield.ts';
import { step } from './timeline.ts';

export type Data = {
  from: string;
  gaps: number[];
  depth: number[];
  loss: number[];
  bell: number[];
  votes: { date: string; call: 'BUY' | 'SELL' | 'HOLD'; stance: Record<string, number> }[];
  book: Held[];
  invested: number;
};
/** Where a label points, in pixels: the thing itself, then the spot for the words. */
export type Spot = { x: number; y: number; toX: number; toY: number };
export type Report = {
  time: number;
  vote: number;
  day: number;
  dark: boolean;
  rings: Spot[];
  held: Spot[];
};
export type Options = {
  canvas: HTMLCanvasElement;
  data: Data;
  onFrame: (r: Report) => void;
  onLoad?: (part: number) => void;
};

/** What to give up, step by step, when frames take too long. Never draw below the screen's own pixels. */
const LEVELS = [
  { ratio: 2, samples: 4, bloom: 0.5 },
  { ratio: 1.5, samples: 4, bloom: 0.4 },
  { ratio: 1.25, samples: 2, bloom: 0.35 },
  { ratio: 1, samples: 2, bloom: 0.3 },
  { ratio: 1, samples: 0, bloom: 0.25 },
];
/** Graphics built into a processor start two steps down, so they never begin with a stutter. */
const SMALL =
  /intel|iris|uhd|radeon(\(tm\))? graphics|vega \d|mali|adreno|powervr|swiftshader|llvmpipe/i;
/** Where the words for each ring stand, as an angle on a circle outside the shield. */
const LABELS = [0.95, 0.5, 0.06, -0.38, -0.82];

export class World {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(34, 1, 0.05, 400);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private lens: ShaderPass;
  private shared: Shared;
  private shield: ReturnType<typeof shield>;
  private line: ReturnType<typeof line>;
  private arrows: Mesh;
  private dust: Points;
  private word: Mesh;
  private sand: Mesh;
  private time = 0;
  private goal = 0;
  private pointer = new Vector2();
  private lean = new Vector2();
  private frame = 0;
  private last = 0;
  private level: number;
  private settled = false;
  private before = 0;
  private sum = 0;
  private frames = 0;
  private ratio: number;
  private drawn = 0;
  private narrow = false;
  private width = 1;
  private height = 1;
  private year: [number, number];
  private look = new Vector3();
  private v = new Vector3();

  constructor(private o: Options) {
    const touch = matchMedia('(pointer: coarse)').matches;
    const r = new WebGLRenderer({
      canvas: o.canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer = r;
    const gl = r.getContext();
    const card = gl.getExtension('WEBGL_debug_renderer_info');
    const chip = card ? String(gl.getParameter(card.UNMASKED_RENDERER_WEBGL)) : '';
    this.level = touch || SMALL.test(chip) ? 2 : 0;
    this.ratio = Math.min(devicePixelRatio, LEVELS[this.level].ratio);
    r.toneMapping = NeutralToneMapping;
    this.shared = {
      uTime: { value: 0 },
      uDusk: { value: 0 },
      uHaze: { value: 0.03 },
      uSun: { value: new Vector3(-0.62, 0.55, 0.56).normalize() },
    };

    const target = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      samples: LEVELS[this.level].samples,
    });
    this.composer = new EffectComposer(r, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(1, 1), 0.2, 0.35, 0.95);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.lens = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uTime: this.shared.uTime, uAspect: { value: 1 } },
      vertexShader:
        'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uAspect; varying vec2 vUv; ${NOISE}
        void main() {
          vec2 q = (vUv - .5) * vec2(uAspect, 1.);
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          c *= 1. - smoothstep(.2, 1.3, dot(q, q)) * .3;
          c += (hash(gl_FragCoord.xy + fract(uTime) * 61.) - .5) * .022;
          gl_FragColor = vec4(c, 1.);
        }`,
    });
    this.composer.addPass(this.lens);
    o.onLoad?.(0.2);

    const { data } = o;
    this.year = yearOf(data, 2020);
    this.shield = shield(this.shared);
    this.arrows = arrows(this.shared, landings(data.depth, new Set(data.bell)));
    this.line = line(this.shared, data.book);
    this.sand = ground(this.shared, this.line.standing);
    this.dust = dust(this.shared, touch ? 140 : 320);
    this.word = name(this.shared);
    this.scene.add(
      sky(this.shared),
      this.sand,
      this.shield.group,
      this.arrows,
      this.line.mesh,
      this.word,
      this.dust,
    );
    o.onLoad?.(0.5);
    this.resize();
    addEventListener('resize', this.resize);
    addEventListener('pointermove', this.point, { passive: true });
    document.addEventListener('visibilitychange', this.wake);
  }

  /** Compile the shaders and draw each chapter once behind the loading screen, so nothing stutters later. */
  async ready() {
    this.renderer.setRenderTarget(this.composer.renderTarget1);
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.o.onLoad?.(0.8);
    for (const t of [1.5, 2.6, 3.5, 4.6, 0]) {
      this.time = t;
      this.draw();
      await new Promise((next) => setTimeout(next));
    }
    this.o.onLoad?.(1);
    this.wake();
  }

  resize = () => {
    // The canvas keeps its size when a phone's address bar slides, so nothing is rebuilt then.
    const { clientWidth, clientHeight } = this.o.canvas;
    if (clientWidth === this.width && clientHeight === this.height && this.ratio === this.drawn)
      return;
    this.width = clientWidth || innerWidth;
    this.height = clientHeight || innerHeight;
    this.drawn = this.ratio;
    this.narrow = this.width / this.height < 0.9;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(this.width, this.height);
    const glow = LEVELS[this.level].bloom * this.ratio;
    this.bloom.setSize(this.width * glow, this.height * glow);
    this.camera.aspect = this.width / this.height;
    this.camera.fov = this.narrow ? 48 : 34;
    this.camera.updateProjectionMatrix();
    this.lens.uniforms.uAspect.value = this.camera.aspect;
    const lens = 2 * Math.tan((this.camera.fov * Math.PI) / 360);
    (this.dust.material as ShaderMaterial).uniforms.uScale.value =
      (this.height * this.ratio) / lens;
    // Keep the whole name inside the window.
    const across = (eyeAt(0)[2] * (this.narrow ? 1.28 : 1) - NAME.z) * lens * this.camera.aspect;
    this.word.scale.setScalar(Math.min(1, (across * 0.9) / NAME.wide));
    this.wake();
  };

  private point = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.pointer.set((e.clientX / this.width) * 2 - 1, (e.clientY / this.height) * 2 - 1);
  };

  /** Scene time from the scroll position. */
  seek(time: number) {
    this.goal = time;
  }

  wake = () => {
    if (document.hidden) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    } else if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  };

  private tick = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.shared.uTime.value += dt;
    this.time += (this.goal - this.time) * (1 - Math.exp(-dt * 7));
    this.lean.lerp(this.pointer, 1 - Math.exp(-dt * 2.4));
    this.adapt(dt);
    // Under the last section the page covers the scene, so there is nothing to draw.
    if (this.time < 5.6 || this.goal < 5.6) this.draw();
    this.frame = requestAnimationFrame(this.tick);
  };

  /** Step down when frames are slow. Step back if that did not help: then the limit is elsewhere. */
  private adapt(dt: number) {
    if (this.settled || dt >= 0.1) return;
    this.sum += dt;
    if (++this.frames < 45) return;
    const mean = this.sum / this.frames;
    this.sum = this.frames = 0;
    if (this.before && mean > this.before * 0.92) {
      this.settled = true;
      this.setLevel(this.level - 1);
    } else if (mean > 1 / 48 && this.level < LEVELS.length - 1) {
      this.before = mean;
      this.setLevel(this.level + 1);
    } else this.before = 0;
  }

  private setLevel(level: number) {
    this.level = level;
    this.ratio = Math.min(devicePixelRatio, LEVELS[level].ratio);
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      t.samples = LEVELS[level].samples;
      t.dispose();
    }
    this.drawn = 0;
    this.resize();
  }

  /** For stills: an exact time, an exact clock, one frame. */
  pose(time: number, clock = 12) {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
    this.time = this.goal = time;
    this.shared.uTime.value = clock;
    this.draw();
  }

  private spot(x: number, y: number, z: number): [number, number] {
    this.v.set(x, y, z).project(this.camera);
    return [((this.v.x + 1) / 2) * this.width, ((1 - this.v.y) / 2) * this.height];
  }

  private draw() {
    const t = this.time;
    const { camera, shared, narrow, shield } = this;
    const { votes, depth } = this.o.data;
    const [x, y, z] = eyeAt(t);
    const [lx, ly, lz] = lookAt(t);
    // A tall window puts the words above or below the shield instead of beside it.
    const back = narrow ? 1.28 + 0.1 * step(2.9, 3.15, t) - 0.1 * step(3.95, 4.25, t) : 1;
    const low = narrow ? 0.62 * step(0.7, 1.1, t) - 1.32 * step(1.95, 2.2, t) : 0;
    const beside = narrow ? 0.05 : 1;
    const ahead = narrow ? lz * (1 - 0.6 * step(1.95, 2.15, t) * (1 - step(2.9, 3.05, t))) : lz;
    camera.position.set(
      (x - lx) * back + lx * beside + this.lean.x * 0.14,
      Math.max(0.3, y - this.lean.y * 0.08),
      ahead + (z - lz) * back,
    );
    this.look.set(lx * beside, ly - low, ahead);
    camera.lookAt(this.look);
    camera.updateMatrixWorld();

    const dark = dusk(t);
    shared.uDusk.value = dark;
    shared.uHaze.value = 0.034 - 0.008 * dark;

    // The rings stand apart and lean the way each vote went, blending from one recorded day to the next.
    const open = apart(t);
    const at = votesSeen(t) * (votes.length - 1);
    const [a, b] = [votes[Math.floor(at)], votes[Math.ceil(at)]];
    const k = step(0.15, 0.85, at - Math.floor(at));
    shield.rings.forEach((ring, i) => {
      const from = a.stance[RINGS[i].name] ?? 0;
      const to = b.stance[RINGS[i].name] ?? 0;
      ring.rotation.x = (from + (to - from) * k) * 0.62 * open;
      ring.position.z = open * (i - 2) * 0.07;
    });
    shield.boss.position.z = open * 0.24;

    const day = daysSeen(t) * depth.length;
    const u = (this.arrows.material as ShaderMaterial).uniforms;
    u.uDay.value = t < 2.02 ? -FLIGHT : day;
    u.uBell.value = bell(t);
    u.uPick.value.set(...this.year, pick(t));
    this.arrows.visible = t > 2;
    this.line.mesh.visible = t > 2.95;
    this.line.pose(wall(t));
    (this.sand.material as ShaderMaterial).uniforms.uUp.value = wall(t);
    this.word.visible = t < 1.15;
    this.word.position.y = -1.1 * step(0.45, 1.1, t); // it sinks into the sand
    shield.held.visible = t > 2.02;
    this.dust.visible = t < 5;

    this.bloom.strength = 0.08 + 0.14 * dark;
    this.renderer.toneMappingExposure = 1.05 + 0.45 * dark;
    this.composer.render();

    const showRings = t > 1 && t < 2.05;
    const showHeld = t > 4.2 && t < 5.1;
    this.o.onFrame({
      time: t,
      vote: Math.round(at),
      day: Math.min(depth.length - 1, Math.floor(day)),
      dark: dark > 0.5,
      rings: showRings
        ? RINGS.map((ring, i) => {
            const r = (ring.in + ring.out) / 2;
            const g = LABELS[i];
            const [px, py] = this.spot(
              r * Math.cos(g * 0.8),
              CENTRE + r * Math.sin(g * 0.8),
              domeAt(r) + (i - 2) * 0.07 * open,
            );
            const [toX, toY] = this.spot(1.17 * Math.cos(g * 0.55), CENTRE + 0.92 * Math.sin(g), 0);
            return { x: px, y: py, toX, toY };
          })
        : [],
      held: showHeld
        ? this.line.top.map((p) => {
            const [px, py] = this.spot(p.x, p.y, p.z);
            return { x: px, y: py, toX: px, toY: py };
          })
        : [],
    });
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    removeEventListener('resize', this.resize);
    removeEventListener('pointermove', this.point);
    document.removeEventListener('visibilitychange', this.wake);
    this.scene.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      for (const x of [m.material].flat()) x?.dispose?.();
    });
    this.composer.dispose();
    this.renderer.dispose();
  }
}
