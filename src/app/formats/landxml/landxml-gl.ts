// =================================================================================================
// 【追加 0.484】LandXML の面を WebGL2 で描く部品 (TinGl・Gl3d・MapOverlay)。formats/landxml/landxml-draw.ts から使う。
//   ・TinGl: 三角形を高さの色と陰影で塗る (平面図と、地図への重ね描きで使う。0.482 に 27 にあったものを移した)。
//   ・Gl3d: 同じ面を斜めから見る 3D (ドラッグで回す、Shift+ドラッグか 2 本指で動かす、ホイールか指の広げ縮めで拡大縮小)。
//     線形 (縦断の計画の高さがあるもの) と座標点も重ねる。
//   ・MapOverlay: 平面直角座標を緯度経度に直して、国土地理院の地図の上に面 (WebGL)・線形・座標点を重ねる。
//     インターネットに繋がっているときだけ (繋がっていなければ「表示できません」)。背景の地図の画像だけを地理院から読む。
//   ・どれもネットには繋がず (地図の背景の画像を除く)、部品は増やさない。中身は textContent と属性で作る。
// =================================================================================================
import { LANDXML_MAP_POINTS, POINT_MAP_GRID_CELL, POINT_MAP_GRID_MAX } from '../../../common/limits';   // 【変更 0.516】上限は台帳から (【変更 0.814】地図の格子)
import * as L from 'leaflet';
import { ATTR, TILES, ensureLeafletCss, leafletCredit } from '../geo/geo-map';   // 【変更 0.1675】leafletCredit
import { PlaneCoords } from '../geo/plane-coords';
import { WheelZoomDir } from '../../base/view-prefs';
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ

export interface GlTin { pos: Float32Array; idx: Uint32Array; zmin: number; zmax: number; nPts: number; nTri: number }
type P2 = [number, number];
/** 平面の線 (線形)。z は点ごとの高さ (縦断の計画から。無ければ null) */
export interface SceneLine { name: string; en: P2[]; z: number[] | null }
interface SceneCg { name: string; code: string; e: number; n: number; z: number | null }
/** 3D と地図の重ね描きに渡すもの。tins の頂点は (東 - org[0], -(北 - org[1]), 高さ - zBase) */
export interface Scene {
  org: P2; zBase: number; tins: GlTin[]; zr: [number, number];
  box: { w: number; h: number; z0: number; z1: number; x0?: number; y0?: number };   // 範囲の大きさ (東西・南北・高さ。org・zBase を引いた後)。x0・y0 は範囲の始まり (省くと 0。0.590 の IFC だけが使う)
  lines: SceneLine[]; cg: SceneCg[]; zone: number | null; datum: string; csText: string;
}

// WebGL のシェーダを作ってつなぐ (失敗したら理由の文字で投げる)
export const compileGlProgram = (gl: WebGL2RenderingContext, vs: string, fs: string) => {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) throw new Error('シェーダを作れません');
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'シェーダの誤り');
    return s;
  };
  const prog = gl.createProgram();
  if (!prog) throw new Error('プログラムを作れません');
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'リンクの誤り');
  return prog;
};

// 高さの色 (青・緑・黄・茶) と、三角形の向きからの陰影 (北西の光)
const SHADE = `
vec3 ramp(float t) {
  vec3 a = vec3(0.20, 0.35, 0.65), b = vec3(0.25, 0.62, 0.45), c = vec3(0.90, 0.85, 0.40), d = vec3(0.62, 0.38, 0.22);
  if (t < 0.33) return mix(a, b, t / 0.33);
  if (t < 0.66) return mix(b, c, (t - 0.33) / 0.33);
  return mix(c, d, (t - 0.66) / 0.34);
}
vec3 shade(vec3 p, float t) {
  vec3 n = cross(dFdx(p), dFdy(p));
  float l = length(n);
  n = l > 1e-12 ? n / l : vec3(0.0, 0.0, 1.0);
  if (n.z < 0.0) n = -n;
  float s = 0.50 + 0.50 * max(dot(n, normalize(vec3(-0.5, 0.5, 0.75))), 0.0);
  return ramp(clamp(t, 0.0, 1.0)) * s;
}`;
const VS2D = `#version 300 es
in vec3 aPos;
uniform vec2 uC;
uniform float uK;
uniform vec2 uWH;
uniform float uSY;
out vec3 vP;
void main() {
  vP = vec3(aPos.x, uSY * aPos.y, aPos.z);
  gl_Position = vec4((aPos.x - uC.x) * uK * 2.0 / uWH.x, uSY * (aPos.y - uC.y) * uK * 2.0 / uWH.y, 0.0, 1.0);
}`;
const FS2D = `#version 300 es
precision highp float;
in vec3 vP;
uniform vec2 uZ;
uniform float uEx;
uniform float uA;
out vec4 o;
${SHADE}
void main() {
  vec3 c = shade(vec3(vP.xy, vP.z * uEx), (vP.z - uZ.x) / max(uZ.y - uZ.x, 1e-6));
  o = vec4(c * uA, uA);
}`;

/** 三角形の面を平面に塗る。sy は頂点の y の向き (-1: 北が下向きの座標、+1: 北が上向きの座標) */
export class TinGl {
  gl: WebGL2RenderingContext | null;
  prog: WebGLProgram | null = null;
  parts: { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; ib: WebGLBuffer | null; n: number }[] = [];
  raf = 0;
  err = '';
  canvas: HTMLCanvasElement;
  zr: [number, number];
  sy: number;
  ex: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(canvas: HTMLCanvasElement, tins: GlTin[], zr: [number, number], sy: number, ex = 2) { this.canvas = canvas; this.zr = zr; this.sy = sy; this.ex = ex;
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });   // 印刷で絵が消えないように残す
    const gl = this.gl;
    if (!gl) return;
    GlNote.watch(canvas);   // 【追加 0.1017】描画部品が止まったら知らせる
    try {
      this.prog = compileGlProgram(gl, VS2D, FS2D);
    } catch (e) { this.err = (e as Error).message; return; }
    const loc = gl.getAttribLocation(this.prog, 'aPos');
    for (const t of tins) {
      const vao = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, t.pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, t.idx, gl.STATIC_DRAW);
      this.parts.push({ vao, vb, ib, n: t.idx.length });
    }
    gl.bindVertexArray(null);
  }
  get ok() { return !!this.gl && !!this.prog; }
  // 次の描き直しまでにまとめる (動かしている間に何度も描かない)
  later(f: () => void) {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; f(); });
  }
  // 地図の上に重ねる TIN を、地図の中心・倍率に合わせて描く
  render(cx: number, cy: number, k: number, W: number, H: number, alpha = 1) {
    const gl = this.gl, prog = this.prog;
    if (!gl || !prog) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(W * dpr)), h = Math.max(1, Math.round(H * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    gl.uniform2f(u('uC'), cx, cy);
    gl.uniform1f(u('uK'), k);
    gl.uniform2f(u('uWH'), W, H);
    gl.uniform1f(u('uSY'), this.sy);
    gl.uniform2f(u('uZ'), this.zr[0], this.zr[1]);
    gl.uniform1f(u('uEx'), this.ex);
    gl.uniform1f(u('uA'), alpha);
    for (const p of this.parts) {
      gl.bindVertexArray(p.vao);
      gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
  }
  dispose() {
    if (this.raf) cancelAnimationFrame(this.raf);
    const gl = this.gl;
    if (gl) {
      for (const p of this.parts) { gl.deleteBuffer(p.vb); gl.deleteBuffer(p.ib); gl.deleteVertexArray(p.vao); }
      if (this.prog) gl.deleteProgram(this.prog);
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    this.canvas.remove();
  }
}

// ---- 3D ----
export type Vec3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 列を先にした 4×4 (WebGL の並び)
export const mat4Perspective = (fovy: number, aspect: number, n: number, f: number) => {
  const t = 1 / Math.tan(fovy / 2);
  return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
};
/** 【追加 0.11104】正射影 (縦の半分の幅 hh、横は aspect 倍。近い・遠いは目からの距離で、近いは負でもよい) */
export const mat4Ortho = (hh: number, aspect: number, n: number, f: number) => {
  const hw = hh * aspect;
  return new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
};
export const mat4LookAt = (eye: Vec3, c: Vec3, up: Vec3) => {
  const f = norm(sub(c, eye)), s = norm(cross(f, up)), u = cross(s, f);
  return new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]);
};
export const mat4MulF32 = (a: Float32Array, b: Float32Array) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
};

const VS3D = `#version 300 es
in vec3 aPos;
uniform mat4 uM;
uniform float uVex;
out vec3 vP;
void main() {
  vP = vec3(aPos.x, -aPos.y, aPos.z * uVex);
  gl_Position = uM * vec4(vP, 1.0);
}`;
const FS3D = `#version 300 es
precision highp float;
in vec3 vP;
uniform vec2 uZ;
uniform float uVex;
out vec4 o;
${SHADE}
void main() { o = vec4(shade(vP, (vP.z / uVex - uZ.x) / max(uZ.y - uZ.x, 1e-6)), 1.0); }`;
const VSF = `#version 300 es
in vec3 aPos;
uniform mat4 uM;
uniform float uVex;
uniform float uPt;
void main() {
  gl_Position = uM * vec4(aPos.x, aPos.y, aPos.z * uVex, 1.0);
  gl_PointSize = uPt;
}`;
const FSF = `#version 300 es
precision highp float;
uniform vec4 uCol;
out vec4 o;
void main() { o = uCol; }`;

// TIN・線を WebGL で出す 3D (回す・動かす・拡大縮小・高さの強調)
export class Gl3d {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | null;
  progT: WebGLProgram | null = null;
  progF: WebGLProgram | null = null;
  parts: { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; ib: WebGLBuffer | null; n: number }[] = [];
  lines: { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; n: number; name: string }[] = [];
  pts: { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; n: number } | null = null;
  yaw = 0.6; pitch = 0.8; dist = 1; vex = 1.5;
  target: Vec3 = [0, 0, 0];
  radius = 1;
  W = 800; H = 500;
  raf = 0;
  down = new Map<number, [number, number]>();
  lastPinch = 0;
  ro: ResizeObserver | null = null;
  err = '';
  protected view: HTMLElement;
  protected scene: Scene;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(view: HTMLElement, scene: Scene, _info: HTMLElement) { this.view = view; this.scene = scene;   // 【変更 0.1012】_info は使わない (呼ぶ側の形を変えないため受けるだけ。0.1011 までは使わない private の欄)
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ld-gl3d';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', '3D の面');
    view.appendChild(this.canvas);
    this.gl = this.canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true });   // 印刷で絵が消えないように残す
    const gl = this.gl;
    if (!gl) return;
    GlNote.watch(this.canvas);   // 【追加 0.1017】描画部品が止まったら知らせる
    try {
      this.progT = compileGlProgram(gl, VS3D, FS3D);
      this.progF = compileGlProgram(gl, VSF, FSF);
    } catch (e) { this.err = (e as Error).message; return; }
    const lt = gl.getAttribLocation(this.progT, 'aPos');
    for (const t of scene.tins) {
      const vao = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, t.pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(lt);
      gl.vertexAttribPointer(lt, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, t.idx, gl.STATIC_DRAW);
      this.parts.push({ vao, vb, ib, n: t.idx.length });
    }
    const lf = gl.getAttribLocation(this.progF, 'aPos');
    const flat = (data: Float32Array) => {
      const vao = gl.createVertexArray(), vb = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(lf);
      gl.vertexAttribPointer(lf, 3, gl.FLOAT, false, 0, 0);
      return { vao, vb };
    };
    // 線 (高さのあるもの) は (東, 北, 高さ) をそのまま。座標点は点で
    for (const ln of scene.lines) {
      if (!ln.z || ln.en.length < 2) continue;
      const d = new Float32Array(ln.en.length * 3);
      ln.en.forEach((p, i) => { d[i * 3] = p[0] - scene.org[0]; d[i * 3 + 1] = p[1] - scene.org[1]; d[i * 3 + 2] = (ln.z as number[])[i] - scene.zBase; });
      const b = flat(d);
      this.lines.push({ ...b, n: ln.en.length, name: ln.name });
    }
    const cg = scene.cg.filter(c => c.z !== null);
    if (cg.length) {
      const d = new Float32Array(cg.length * 3);
      cg.forEach((c, i) => { d[i * 3] = c.e - scene.org[0]; d[i * 3 + 1] = c.n - scene.org[1]; d[i * 3 + 2] = (c.z as number) - scene.zBase; });
      this.pts = { ...flat(d), n: cg.length };
    }
    gl.bindVertexArray(null);
    this.measure();
    this.fit();
    this.ro = new ResizeObserver(() => { this.measure(); this.schedule(); });
    this.ro.observe(view);
    this.bind();
  }
  get ok() { return !!this.gl && !!this.progT && !!this.progF; }
  measure() {
    const r = this.view.getBoundingClientRect();
    if (r.width > 20 && r.height > 20) { this.W = r.width; this.H = r.height; }
  }
  // 全体が入る向きと距離に戻す
  fit() {
    const b = this.scene.box;
    this.target = [(b.x0 || 0) + b.w / 2, (b.y0 || 0) + b.h / 2, (b.z0 + b.z1) / 2 * this.vex];
    this.radius = Math.max(1e-3, Math.hypot(b.w, b.h, (b.z1 - b.z0) * this.vex) / 2);
    this.dist = this.radius * 2.4;
    this.yaw = 0.6;
    this.pitch = 0.8;
    this.schedule();
  }
  setVex(v: number) {
    const k = v / this.vex;
    this.target[2] *= k;
    this.vex = v;
    this.radius = Math.hypot(this.scene.box.w, this.scene.box.h, (this.scene.box.z1 - this.scene.box.z0) * v) / 2;
    this.schedule();
  }
  zoomBy(f: number) { this.dist = Math.min(this.radius * 30, Math.max(this.radius * 0.02, this.dist / f)); this.schedule(); }
  /** 【追加 0.11104】ホイールの拡大縮小 (x・y はカーソルの CSS の画素)。ここでは真ん中に向けて。IfcGl はカーソルの所へ寄る */
  zoomAt(f: number, _x: number, _y: number) { this.zoomBy(f); }
  /** 【追加 0.11104】ドラッグで回す (向きの角の増し分)。IfcGl は押した所を中心に回す */
  orbit(dYaw: number, dPitch: number) { this.yaw += dYaw; this.pitch = Math.min(1.5, Math.max(0.05, this.pitch + dPitch)); this.schedule(); }
  eye(): Vec3 {
    const cp = Math.cos(this.pitch);
    return [this.target[0] + this.dist * Math.sin(this.yaw) * cp, this.target[1] - this.dist * Math.cos(this.yaw) * cp, this.target[2] + this.dist * Math.sin(this.pitch)];
  }
  pan(dx: number, dy: number) {
    const f = norm(sub(this.target, this.eye()));
    const r = norm(cross(f, [0, 0, 1]));
    const u = cross(r, f);
    const s = this.dist * Math.tan(Math.PI / 8) * 2 / this.H;
    for (let i = 0; i < 3; i++) this.target[i] += (-r[i] * dx + u[i] * dy) * s;
    this.schedule();
  }
  // 3D をマウス・ホイール・2 本指で回す・動かす・拡大縮小する受け口をつなぐ
  bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('wheel', e => { e.preventDefault(); if (!e.deltaY) return; this.zoomAt(WheelZoomDir.isZoomIn(e.deltaY) ? 1.2 : 1 / 1.2, e.offsetX, e.offsetY); }, { passive: false });   // 【変更 0.506】ホイールの向きの設定に従う
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); this.down.set(e.pointerId, [e.clientX, e.clientY]); this.lastPinch = 0; });
    c.addEventListener('pointermove', e => {
      const p = this.down.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p[0], dy = e.clientY - p[1];
      this.down.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.down.size === 1) {
        if (e.shiftKey || e.buttons === 2 || e.buttons === 4) this.pan(dx, dy);
        else this.orbit(-dx * 0.005, dy * 0.005);   // 【変更 0.11104】orbit に分けた (回し方は同じ)
      } else if (this.down.size === 2) {       // 2 本指: 広げ縮めで拡大縮小、動かして移動
        const [a, b] = Array.from(this.down.values());
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (this.lastPinch > 0 && d > 0) this.zoomBy(d / this.lastPinch);
        this.lastPinch = d;
        this.pan(dx / 2, dy / 2);
      }
    });
    // 指を離した (2 本指の拡大の基準を消す)
    const up = (e: PointerEvent) => { this.down.delete(e.pointerId); this.lastPinch = 0; };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
  }
  schedule() {
    if (this.raf || !this.ok) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }
  protected bgColor() {
    const dark = getComputedStyle(this.view).getPropertyValue('--view-panel').trim();
    const bg = /^#([0-9a-f]{6})$/i.exec(dark);
    return bg ? [parseInt(bg[1].slice(0, 2), 16), parseInt(bg[1].slice(2, 4), 16), parseInt(bg[1].slice(4, 6), 16)].map(v => v / 255) : [0.12, 0.12, 0.12];
  }
  // 3D を 1 枚描く (面と線)
  draw() {
    const gl = this.gl, progT = this.progT, progF = this.progF;
    if (!gl || !progT || !progF) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.W * dpr)), h = Math.max(1, Math.round(this.H * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const c = this.bgColor();
    gl.clearColor(c[0], c[1], c[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const near = Math.max(this.dist - this.radius * 1.6, this.dist * 0.01), far = this.dist + this.radius * 3;
    const m = mat4MulF32(mat4Perspective(Math.PI / 4, w / h, near, far), mat4LookAt(this.eye(), this.target, [0, 0, 1]));
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.useProgram(progT);
    const ut = (n: string) => gl.getUniformLocation(progT, n);
    gl.uniformMatrix4fv(ut('uM'), false, m);
    gl.uniform1f(ut('uVex'), this.vex);
    gl.uniform2f(ut('uZ'), this.scene.zr[0], this.scene.zr[1]);
    for (const p of this.parts) { gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0); }
    // 線・座標点は、面に隠れても見えるようにいちばん手前に重ねる
    gl.depthFunc(gl.ALWAYS);
    gl.useProgram(progF);
    const uf = (n: string) => gl.getUniformLocation(progF, n);
    gl.uniformMatrix4fv(uf('uM'), false, m);
    gl.uniform1f(uf('uVex'), this.vex);
    gl.uniform4f(uf('uCol'), 1.0, 0.45, 0.05, 1);
    gl.uniform1f(uf('uPt'), 4);
    for (const l of this.lines) { gl.bindVertexArray(l.vao); gl.drawArrays(gl.LINE_STRIP, 0, l.n); gl.drawArrays(gl.POINTS, 0, l.n); }
    if (this.pts) {
      gl.uniform4f(uf('uCol'), 0.1, 0.55, 1.0, 1);
      gl.uniform1f(uf('uPt'), 9);
      gl.bindVertexArray(this.pts.vao);
      gl.drawArrays(gl.POINTS, 0, this.pts.n);
    }
    gl.bindVertexArray(null);
  }
  dispose() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.ro) this.ro.disconnect();
    const gl = this.gl;
    if (gl) {
      for (const p of this.parts) { gl.deleteBuffer(p.vb); gl.deleteBuffer(p.ib); gl.deleteVertexArray(p.vao); }
      for (const l of this.lines) { gl.deleteBuffer(l.vb); gl.deleteVertexArray(l.vao); }
      if (this.pts) { gl.deleteBuffer(this.pts.vb); gl.deleteVertexArray(this.pts.vao); }
      if (this.progT) gl.deleteProgram(this.progT);
      if (this.progF) gl.deleteProgram(this.progF);
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    this.canvas.remove();
  }
}

// ---- 国土地理院の地図への重ね描き ----
const R_MERC = 6378137;
const MAP_CG_MAX = LANDXML_MAP_POINTS;   // 【追加 0.506】地図に載せる座標点の上限 (これを超えたら間引く。Leaflet の部品を点の数だけ作るため)
// 経緯度を球のメルカトル図法の x・y (メートル) に
const mercX = (lon: number) => R_MERC * lon * Math.PI / 180;
const mercY = (lat: number) => R_MERC * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));

// TIN を地図 (Leaflet) の上に半透明で重ねる
export class MapOverlay {
  map: L.Map | null = null;
  tin: TinGl | null = null;
  canvas: HTMLCanvasElement | null = null;
  alpha = 0.6;
  base: keyof typeof TILES = 'std';
  raf = 0;
  m0: P2 = [0, 0];
  secLat = 1.2;
  tile: L.TileLayer | null = null;
  note = '';
  ro: ResizeObserver | null = null;
  bounds: L.LatLngBounds | null = null;
  private view: HTMLElement;
  private scene: Scene;
  private info: HTMLElement;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(view: HTMLElement, scene: Scene, info: HTMLElement) { this.view = view; this.scene = scene; this.info = info;
    // 【修正 0.506】組み立ての途中で投げても (緯度経度に直せない座標など)、作りかけの地図を残さない
    try { this.build(); } catch (e) { this.dispose(); throw e; }
  }
  // 平面直角座標 → (緯度, 経度)
  private build() {
    const { view, scene } = this;
    const zone = scene.zone;
    if (!zone) return;
    ensureLeafletCss();
    const el = document.createElement('div');
    el.className = 'ld-map';
    view.appendChild(el);
    const map = L.map(el, { zoomControl: true, attributionControl: false, zoomAnimation: false, keyboard: false, zoomSnap: 0.25, preferCanvas: true });
    this.map = map;
    leafletCredit(map);   // 【変更 0.1675】geo-map の 1 つ
    const [ox, oy] = scene.org;
    const { w, h } = scene.box;
    // 範囲の格子だけ正確に変換し、あいだは補間する (数百万の点でも速く、数 km の範囲で誤差は 1 mm より小さい)
    // 【変更 0.814】格子の点の数を縦と横で別に、範囲の長さに合わせる (1 マスは 1 km まで、1 辺 17〜257 点)。0.766 までは 17×17 で、
    // 細長い広い範囲では補間で数 m ずれた (0.720 のレビューの点群・LandXML 地図補間精度)
    const gN = (len: number) => Math.min(POINT_MAP_GRID_MAX, Math.max(17, Math.ceil(len / POINT_MAP_GRID_CELL) + 1));
    const GX = gN(w), GY = gN(h);
    const gx = new Float64Array(GX * GY), gy = new Float64Array(GX * GY);
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const [lat, lon] = PlaneCoords.toLatLon(zone, oy + h * j / (GY - 1), ox + w * i / (GX - 1));
      gx[j * GX + i] = mercX(lon); gy[j * GX + i] = mercY(lat);
    }
    const [cLat, cLon] = PlaneCoords.toLatLon(zone, oy + h / 2, ox + w / 2);
    this.m0 = [mercX(cLon), mercY(cLat)];   // 【変更 0.814】格子の真ん中の点の代わりに、範囲の真ん中を直接変換する
    this.secLat = 1 / Math.cos(cLat * Math.PI / 180);
    const interp = (e: number, n: number): P2 => {
      const u = Math.min(GX - 1.000001, Math.max(0, (e - ox) / (w || 1) * (GX - 1))), v = Math.min(GY - 1.000001, Math.max(0, (n - oy) / (h || 1) * (GY - 1)));
      const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
      const a = j * GX + i;
      const x = gx[a] * (1 - fu) * (1 - fv) + gx[a + 1] * fu * (1 - fv) + gx[a + GX] * (1 - fu) * fv + gx[a + GX + 1] * fu * fv;
      const y = gy[a] * (1 - fu) * (1 - fv) + gy[a + 1] * fu * (1 - fv) + gy[a + GX] * (1 - fu) * fv + gy[a + GX + 1] * fu * fv;
      return [x, y];
    };
    // 背景
    this.setBase(this.base);
    // 面 (WebGL): 頂点を地図の座標 (メルカトル) に直した別の配列を作る
    if (scene.tins.length) {
      const tins: GlTin[] = scene.tins.map(t => {
        const pos = new Float32Array(t.pos.length);
        for (let i = 0; i < t.nPts; i++) {
          const [mx, my] = interp(t.pos[i * 3] + ox, oy - t.pos[i * 3 + 1]);
          pos[i * 3] = mx - this.m0[0]; pos[i * 3 + 1] = my - this.m0[1]; pos[i * 3 + 2] = t.pos[i * 3 + 2];
        }
        return { ...t, pos };
      });
      const cv = document.createElement('canvas');
      cv.className = 'ld-gl-over';
      map.getContainer().appendChild(cv);
      const tg = new TinGl(cv, tins, scene.zr, 1, 2 * this.secLat);
      if (tg.ok) { this.tin = tg; this.canvas = cv; } else { tg.dispose(); this.note = GlNote.short('面'); }   // 【変更 0.1017】
    }
    // 線形・座標点 (Leaflet の図形。属性は textContent の吹き出し)
    const latlng = (e: number, n: number): L.LatLngTuple => PlaneCoords.toLatLon(zone, n, e);
    for (const ln of scene.lines) {
      if (ln.en.length < 2) continue;
      // 【修正 0.506】吹き出しは文字列を渡すと Leaflet が HTML として入れる。線形の名前はファイルの中身なので、要素で渡す
      // (0.484 〜 0.503 は、名前に img の onerror などを書いた LandXML で、線形にポインターを当てるとスクリプトが動いた)
      const tip = document.createElement('span');
      tip.textContent = ln.name;
      L.polyline(ln.en.map(p => latlng(p[0], p[1])), { color: '#ff7a1a', weight: 4, opacity: 0.95 }).bindTooltip(tip, { sticky: true }).addTo(map);
    }
    const cgStep = Math.ceil(scene.cg.length / MAP_CG_MAX) || 1;
    if (cgStep > 1) this.note = '座標点が多いので ' + cgStep + ' 点に 1 点だけ描いています';
    for (let i = 0; i < scene.cg.length; i += cgStep) {
      const c = scene.cg[i];
      const m = L.circleMarker(latlng(c.e, c.n), { radius: 7, color: '#fff', weight: 2, fillColor: '#1c7ed6', fillOpacity: 0.95 }).addTo(map);
      m.bindPopup(() => { const d = document.createElement('div'); d.textContent = c.name + (c.code ? ' (' + c.code + ')' : '') + (c.z !== null ? ' ・ 標高 ' + c.z.toFixed(3) + ' m' : ''); return d; });
    }
    // 全体を入れる
    const sw = PlaneCoords.toLatLon(zone, oy, ox), ne = PlaneCoords.toLatLon(zone, oy + h, ox + w);
    const se = PlaneCoords.toLatLon(zone, oy, ox + w), nw = PlaneCoords.toLatLon(zone, oy + h, ox);
    this.bounds = L.latLngBounds([sw, ne, se, nw]);
    map.fitBounds(this.bounds, { padding: [24, 24], maxZoom: 18 });
    map.on('move zoom resize viewreset', () => this.schedule());
    // 【修正 0.506】ツリーの幅を変えたときなど、枠の大きさが変わったら地図に知らせる (Leaflet が見るのは窓の大きさだけ)。0.503 までは地図の端が灰色のまま、面の位置もずれた
    this.ro = new ResizeObserver(() => { if (this.map) { this.map.invalidateSize(); this.schedule(); } });
    this.ro.observe(el);
    this.schedule();
  }
  // 地図の下絵を替える (読めないタイルが多ければ知らせる)
  setBase(k: keyof typeof TILES) {
    const map = this.map;
    if (!map) return;
    this.base = k;
    if (this.tile) map.removeLayer(this.tile);
    let ok = 0, ng = 0;
    const t = L.tileLayer(TILES[k].url, { maxZoom: 18, maxNativeZoom: TILES[k].max, attribution: ATTR, crossOrigin: false });
    t.on('tileload', () => { ok++; });
    t.on('tileerror', () => {
      ng++;
      if (!ok && ng === 4) this.info.textContent = '地図の画像を読めません (国土地理院のサーバに届きません)。面と線は描いています';
    });
    t.addTo(map);
    t.bringToBack();
    this.tile = t;
  }
  setAlpha(a: number) { this.alpha = a; this.schedule(); }
  fit() { if (this.map && this.bounds) this.map.fitBounds(this.bounds, { padding: [24, 24], maxZoom: 18 }); }
  zoomBy(f: number) { if (this.map) { if (f > 1) this.map.zoomIn(); else this.map.zoomOut(); } }
  schedule() {
    if (this.raf || !this.tin) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }
  draw() {
    const map = this.map, tg = this.tin;
    if (!map || !tg) return;
    const s = map.getSize();
    const c = map.getCenter();
    const cx = mercX(c.lng) - this.m0[0], cy = mercY(c.lat) - this.m0[1];
    const k = 256 * 2 ** map.getZoom() / (2 * Math.PI * R_MERC);
    tg.render(cx, cy, k, s.x, s.y, this.alpha);
  }
  dispose() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.ro) { this.ro.disconnect(); this.ro = null; }
    if (this.tin) { this.tin.dispose(); this.tin = null; }
    if (this.map) { try { this.map.remove(); } catch { /* 片付けの失敗は無視 */ } this.map = null; }
    this.view.querySelectorAll('.ld-map').forEach(e => e.remove());
  }
}
