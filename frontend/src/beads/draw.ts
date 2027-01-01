/** Draws round beads and their shadows. Each bead is one flat square with a sphere worked out inside it. */
const VERTEX = `#version 300 es
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 bead;
layout(location = 2) in vec4 tint;
uniform vec2 uHalf; uniform vec2 uLean; uniform float uShadow;
out vec2 vAt; out vec4 vTint; out float vLift; out float vSize;
const float EYE = 16.;
void main() {
  vec3 p = bead.xyz; float r = bead.w;
  vAt = corner; vTint = tint; vLift = p.z; vSize = r;
  if (uShadow > .5) {
    // The light is up and to the left, in front of the wall.
    float soft = r * .55 + p.z * .30;
    p.xy += vec2(.42, -.62) * (r * .9 + p.z * .8);
    p.z = 0.; r += soft; vSize = soft / r;
  }
  p.xy += uLean * p.z * .12;
  float near = EYE / (EYE - p.z);
  vec2 at = (p.xy + corner * r * 1.04) * near;
  gl_Position = vec4(at / uHalf, clamp(-p.z / 40., -.9, .9), 1.);
}`;

const BEAD = `#version 300 es
precision highp float;
in vec2 vAt; in vec4 vTint; in float vLift; in float vSize;
uniform vec3 uGround;
out vec4 color;
float box(vec2 p, vec2 at, vec2 half_, float soft) {
  vec2 d = abs(p - at) - half_;
  return smoothstep(soft, -soft, max(d.x, d.y));
}
void main() {
  vec2 q = vAt * 1.04; float d = dot(q, q);
  float w = fwidth(length(q));
  float edge = 1. - smoothstep(1. - w, 1. + w * .5, length(q));
  if (edge <= 0.) discard;
  vec3 n = vec3(q, sqrt(max(0., 1. - d)));
  vec3 light = normalize(vec3(-.45, .62, .64));
  vec3 base = vTint.rgb;
  float lit = max(dot(n, light), 0.);
  vec3 c = base * (.36 + .80 * lit);
  // Light coming back off the wall, around the lower edge.
  float under = pow(1. - n.z, 2.2);
  c += uGround * under * (.20 + .28 * max(dot(n, -light), 0.));
  // A window and its second pane, reflected.
  vec3 r = reflect(vec3(0., 0., -1.), n);
  vec2 s = r.xy / (1.35 + r.z);
  float sharp = smoothstep(.02, .6, vSize);
  float pane = box(s, vec2(-.27, .37), vec2(.085, .13), .02) + box(s, vec2(-.07, .37), vec2(.085, .13), .02);
  float blur = exp(-dot(s - vec2(-.2, .34), s - vec2(-.2, .34)) * 26.);
  c += mix(vec3(blur * .5), vec3(pane * .62 + blur * .10), sharp);
  c += .10 * sharp * smoothstep(.1, -.9, r.y) * (1. - n.z) * uGround;
  color = vec4(c * edge, edge) * vTint.a;
}`;

const SHADOW = `#version 300 es
precision highp float;
in vec2 vAt; in vec4 vTint; in float vLift; in float vSize;
uniform vec3 uGround;
out vec4 color;
void main() {
  float d = length(vAt) * 1.04;
  float a = smoothstep(1., 1. - 2. * min(vSize, .5), d) * .34 * exp(-vLift * 2.2) * vTint.a;
  color = vec4(uGround * uGround * .18 * a, a);
}`;

export class Painter {
  private gl: WebGL2RenderingContext;
  private programs: { shadow: Program; bead: Program };
  private spots: WebGLBuffer;
  private tints: WebGLBuffer;
  private half: [number, number] = [8, 5];

  constructor(
    private canvas: HTMLCanvasElement,
    private count: number,
  ) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.gl = gl;
    this.programs = { shadow: program(gl, VERTEX, SHADOW), bead: program(gl, VERTEX, BEAD) };
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const own = (at: number, type: number, size: number) => {
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, count * size, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 4, type, type === gl.UNSIGNED_BYTE, 0, 0);
      gl.vertexAttribDivisor(at, 1);
      return buffer;
    };
    this.spots = own(1, gl.FLOAT, 16);
    this.tints = own(2, gl.UNSIGNED_BYTE, 4);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  resize(width: number, height: number, ratio: number) {
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.half = [(5 * width) / height, 5];
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  /** `spots` holds x, y, height off the wall and radius. `tints` holds red, green, blue and how solid it is. */
  draw(spots: Float32Array, tints: Uint8Array, ground: number[], lean: [number, number]) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spots);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, spots);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tints);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, tints);
    gl.clearColor(ground[0], ground[1], ground[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const key of ['shadow', 'bead'] as const) {
      const p = this.programs[key];
      gl.useProgram(p.id);
      gl.uniform2f(p.half, this.half[0], this.half[1]);
      gl.uniform2f(p.lean, lean[0], lean[1]);
      gl.uniform1f(p.shadow, key === 'shadow' ? 1 : 0);
      gl.uniform3f(p.ground, ground[0], ground[1], ground[2]);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    }
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

type Program = {
  id: WebGLProgram;
  half: WebGLUniformLocation | null;
  lean: WebGLUniformLocation | null;
  shadow: WebGLUniformLocation | null;
  ground: WebGLUniformLocation | null;
};
function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const id = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(id, shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS))
    throw new Error(
      gl
        .getAttachedShaders(id)!
        .map((s) => gl.getShaderInfoLog(s))
        .join('\n') || 'The beads could not be drawn',
    );
  const at = (name: string) => gl.getUniformLocation(id, name);
  return { id, half: at('uHalf'), lean: at('uLean'), shadow: at('uShadow'), ground: at('uGround') };
}
