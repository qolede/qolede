// 【追加 0.10742】図面の線・円・円弧・折れ線・SOLID・WIPEOUT を GPU (WebGL2) で描く再生器 (作者の決定 2026-12-19「③ を ② の前に、自前で」)。
//   ・Rust (rust/kernels/src/cad_gl.rs) が場面 (cad-draw-kernel.ts の sceneFor) を図面の座標の「かけら」(線分・塗りの四角) の並びにし、
//     ここで 1 度だけ GPU に送る。1 コマごとに送るのは倍率・ずらし・回転・レイヤの表示・色の表・線の太さの換算の値だけ。
//   ・線の太さ・破線の模様と位相・色・不透明度は canvas の描き方 (renderEntity) と同じ式をシェーダーで計算する。縁は画素の覆いで滑らかにする。
//   ・GPU の絵は画面の外の canvas に描き、描く順の所で図面の canvas に drawImage で重ねる (ビューポートの切り抜きもそのまま効く)。
//   ・まだ GPU で描かない図形 (文字・寸法・楕円・スプライン・点など) は、GPU の絵の後に今までの renderEntity で描く。
//     ハッチングと、後に GPU の塗り (SOLID・WIPEOUT) がある図形は描く順を守り、その所で GPU の絵を区切って重ねる (区切りが多すぎる図面は canvas で描く)。
//   ・WebGL2 が無い・失われた・倍率が大きすぎて GPU の数 (f32) の桁が足りないときは、偽を返して命令の束 (canvas) で描く。
import { CadHatch } from '../../../cad-engine/index';
import type { CadEntity } from '../../../cad-engine/index';
import { broken, canDraw, kern, kernGen, sceneFor } from './cad-draw-kernel';
import type { Cache, CadDrawScene } from './cad-draw-kernel';
import { DrawEngine } from '../../base/view-prefs';

const STRIDE = 16;
/** 線種の模様の値の上限の数 */
const MAX_DASH = 16;
/** 1 つの図面で GPU に送るかけらの上限 (およそ 64 MB) */
const MAX_INST = 1 << 20;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aHead;   // 種類・レイヤ・色・模様
layout(location=1) in vec4 aP01;
layout(location=2) in vec4 aP23;
layout(location=3) in vec4 aLine;   // 線の太さ (mm)・破線の始まり (図面の長さ)・線種の尺度・端を伸ばす印
uniform vec3 uView;      // 倍率・ずらし x・ずらし y (図面から引いた原点の分を含む)
uniform mat3 uDev;       // 仮の画面 (CSS 画素) → 実際の画素
uniform vec2 uSize;      // 実際の画素の幅・高さ
uniform float uK;        // CSS 画素あたりの実画素
uniform vec4 uLw;        // 画素/mm (0 は使わない)・基準の太さ・線幅を出すか・上限
uniform vec2 uLw2;       // 線幅の換算・表示の倍率 × 用紙合成の倍率
uniform sampler2D uVis;  // レイヤの表示
uniform sampler2D uCol;  // 色の表
uniform vec4 uBg;
out vec4 vColor;
out vec2 vEdge;          // 線の中心からの隔たり (実画素)・半分の太さ
out float vAlong;        // 破線の位置 (CSS 画素)
out float vT;            // 線分の始まりからの位置 (実画素)
flat out vec2 vEnds;     // 線分の長さ (実画素)・つなぎ目の印
flat out float vPat;
flat out float vLts;
flat out float vFill;
vec2 dev(vec2 p) {
  vec2 s = vec2(p.x * uView.x + uView.y, -p.y * uView.x + uView.z);
  return (uDev * vec3(s, 1.0)).xy;
}
vec4 clip(vec2 d) { return vec4(d.x / uSize.x * 2.0 - 1.0, 1.0 - d.y / uSize.y * 2.0, 0.0, 1.0); }
void main() {
  float t = aHead.x;
  float vis = texelFetch(uVis, ivec2(int(aHead.y), 0), 0).r;
  vPat = aHead.w; vLts = aLine.z;
  if (vis < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  int vid = gl_VertexID;
  if (t >= 1.5) {
    vColor = t >= 2.5 ? uBg : texelFetch(uCol, ivec2(int(aHead.z), 0), 0);
    vFill = 1.0; vEdge = vec2(0.0, 1.0); vAlong = 0.0;
    vec2 p = vid == 0 || vid == 3 ? aP01.xy : (vid == 1 ? aP01.zw : (vid == 2 || vid == 4 ? aP23.xy : aP23.zw));
    gl_Position = clip(dev(p));
    return;
  }
  vFill = 0.0;
  vColor = texelFetch(uCol, ivec2(int(aHead.z), 0), 0);
  // 線の太さ (renderEntity と同じ式。CSS 画素)
  float lw = aLine.x;
  float fixedPx = uLw.x > 0.0 ? min(8.0, 1.0 + (lw - uLw.y) * uLw.x) : 0.0;
  float w = fixedPx != 0.0 ? fixedPx : (uLw.z > 0.5 ? min(uLw.w, max(0.6, lw * uLw2.x)) : 1.0);
  float hw = w * uK * 0.5;
  vec2 a = dev(aP01.xy), b = dev(aP01.zw);
  vec2 d = b - a;
  float len = length(d);
  vec2 u = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-u.y, u.x);
  float ext = aLine.w;
  // 端の 1 画素を余分に覆い、FS で切る (つなぎ目の頭は線分の中だけ、終わりは丸く、切りっぱなしの端は滑らかに)
  float e0 = 1.0;
  float e1 = (ext >= 2.0 ? hw : 0.0) + 1.0;   // つなぎ目の終わりは丸く塗る分だけ伸ばす (曲がりの外の隙間を埋める)
  float side = (vid == 1 || vid == 2 || vid == 4) ? 1.0 : -1.0;
  bool atEnd = (vid == 2 || vid == 4 || vid == 5);
  float off = max(hw, 0.5) + 1.0;
  vec2 p = (atEnd ? b + u * e1 : a - u * e0) + n * side * off;
  vEdge = vec2(side * off, hw);
  float wl = length(aP01.zw - aP01.xy);
  float s = atEnd ? (len + e1) : -e0;
  vT = s; vEnds = vec2(len, ext);
  vAlong = (aLine.y * uView.x) + (len > 0.0 ? s / len * wl * uView.x : 0.0);
  gl_Position = clip(p);
}`;

const FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec2 vEdge;
in float vAlong;
in float vT;
flat in vec2 vEnds;
flat in float vPat;
flat in float vLts;
flat in float vFill;
uniform sampler2D uDash;   // 模様ごとに [数, 最大の値, 値…]
uniform vec2 uLw2;
out vec4 o;
void main() {
  float cover = 1.0;
  if (vFill < 0.5) {
    float hw = vEdge.y;
    float dist = abs(vEdge.x);
    // 細い線 (1 画素未満) は太さの割合だけ薄く (canvas の滑らかな線と同じ見え方)
    cover = hw < 0.5 ? clamp(0.5 + 0.5 - dist, 0.0, 1.0) * (hw * 2.0) : clamp(hw + 0.5 - dist, 0.0, 1.0);
    // 端: つなぎ目なら線分の中だけ (隣と重ねて濃くしない)、切りっぱなしの端は半画素で滑らかに
    bool j0 = mod(vEnds.y, 2.0) >= 1.0, j1 = vEnds.y >= 2.0;
    if (j0 && vT < 0.0) discard;
    if (j1 && vT >= vEnds.x) {
      // つなぎ目の終わりは丸く塗り、曲がりの外の隙間を埋める (次の線分と重なるのは丸の中だけ。色が不透明なら見た目は変わらない)
      float dd = length(vec2(vT - vEnds.x, vEdge.x));
      cover = hw < 0.5 ? clamp(1.0 - dd, 0.0, 1.0) * (hw * 2.0) : clamp(hw + 0.5 - dd, 0.0, 1.0);
    }
    if (!j0) cover *= clamp(vT + 0.5, 0.0, 1.0);
    if (!j1) cover *= clamp(vEnds.x - vT + 0.5, 0.0, 1.0);
    if (vPat >= 0.0) {
      int row = int(vPat);
      float cnt = texelFetch(uDash, ivec2(0, row), 0).r;
      float mx = texelFetch(uDash, ivec2(1, row), 0).r * uLw2.y * vLts;
      float k = (mx > 0.0 && mx < 1.0) ? 1.0 / mx : 1.0;
      int nc = int(cnt);
      int m = (nc % 2 == 1) ? nc * 2 : nc;   // 奇数の模様は 2 回つなぐ (canvas の setLineDash と同じ)
      float total = 0.0;
      for (int i = 0; i < 32; i++) {
        if (i >= m) break;
        float v = abs(texelFetch(uDash, ivec2(2 + i % nc, row), 0).r) * uLw2.y * vLts * k;
        total += (mx > 0.0 && mx < 1.0) ? v : max(0.3, v);
      }
      if (total > 0.0) {
        // 画素の幅 (前後 0.5) に入る「線のある所」の割合で覆う (canvas の破線の滑らかな端と同じ見え方)
        float pos = mod(max(vAlong, 0.0), total);
        float lo = pos - 0.5, hi = pos + 0.5, on = 0.0, acc = 0.0;
        for (int i = 0; i < 32; i++) {
          if (i >= m) break;
          float v = abs(texelFetch(uDash, ivec2(2 + i % nc, row), 0).r) * uLw2.y * vLts * k;
          v = (mx > 0.0 && mx < 1.0) ? v : max(0.3, v);
          if (i % 2 == 0) {
            for (int q = -1; q <= 1; q++) {
              float a0 = acc + float(q) * total, a1 = a0 + v;
              on += max(0.0, min(hi, a1) - max(lo, a0));
            }
          }
          acc += v;
        }
        cover *= clamp(on, 0.0, 1.0);
      }
    }
    if (cover <= 0.0) discard;
  }
  float a = vColor.a * cover;
  o = vec4(vColor.rgb * a, a);
}`;

interface GlScene { gen: number; sceneId: number; lod: number; ox: number; oy: number; buf: WebGLBuffer; vao: WebGLVertexArrayObject; count: number;
  // hatch: 描く順を守る図形 (ハッチングと、後に GPU の塗りがある図形)
  breaks: { at: number; ent: number; hatch: boolean }[]; colKey: string; colTex: WebGLTexture; dashTex: WebGLTexture; runs: number }

let GL: { gl: WebGL2RenderingContext; cv: HTMLCanvasElement | OffscreenCanvas; prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; visTex: WebGLTexture } | null = null;
let glDead = false;
let glGen = 0;
const GLS = new WeakMap<Cache, GlScene | null>();

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {
  const sh = (t: number, src: string) => { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.debug('GPU の描き方を作れない', gl.getShaderInfoLog(s)); return null; } return s; };
  const v = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, FS);
  if (!v || !f) return null;
  const p = gl.createProgram()!;
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.debug('GPU の描き方をつなげない', gl.getProgramInfoLog(p)); return null; }
  return p;
}

/** GPU の描き場 (1 つを使い回す)。使えなければ null */
function glCtx() {
  if (GL) return GL;
  if (glDead || typeof document === 'undefined') return null;
  try {
    const cv = document.createElement('canvas');
    const gl = cv.getContext('webgl2', { antialias: false, premultipliedAlpha: true, alpha: true, depth: false, stencil: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
    if (!gl) { glDead = true; return null; }
    const prog = compile(gl);
    if (!prog) { glDead = true; return null; }
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); GL = null; glGen++; });
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const n of ['uView', 'uDev', 'uSize', 'uK', 'uLw', 'uLw2', 'uVis', 'uCol', 'uBg', 'uDash']) u[n] = gl.getUniformLocation(prog, n);
    const visTex = gl.createTexture()!;
    GL = { gl, cv, prog, u, visTex };
    glGen++;
    return GL;
  } catch (e) { console.debug('WebGL2 を使えない', e); glDead = true; return null; }
}

/** 色の文字 (#rrggbb・rgba(…)・名前) を 0〜255 の 4 つに */
let parseCtx: CanvasRenderingContext2D | null = null;
export function rgba(s: string): [number, number, number, number] {
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) { const v = parseInt(m[1], 16); return [v >> 16, (v >> 8) & 255, v & 255, 255]; }
  m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 255]; }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 255 : Math.round(Math.max(0, Math.min(1, +m[4])) * 255)];
  if (!parseCtx && typeof document !== 'undefined') parseCtx = document.createElement('canvas').getContext('2d');
  if (parseCtx) { parseCtx.fillStyle = '#000'; parseCtx.fillStyle = s; const t = String(parseCtx.fillStyle); if (t !== s) return rgba(t); }
  return [0, 0, 0, 255];
}

function tex2d(gl: WebGL2RenderingContext, t: WebGLTexture, ifmt: number, w: number, h: number, fmt: number, type: number, data: ArrayBufferView) {
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
}

function freeGl(g: GlScene) {
  if (!GL || g.gen !== glGen) return;
  const gl = GL.gl;
  gl.deleteBuffer(g.buf); gl.deleteVertexArray(g.vao); gl.deleteTexture(g.colTex); gl.deleteTexture(g.dashTex);
}

/** 場面を GPU に送る (倍率 lod で円弧を割る) */
function upload(r: any, sc: CadDrawScene, cache: Cache, lod: number): GlScene | null {
  const G = glCtx();
  if (!G) return null;
  const gl = G.gl;
  const k = kern();
  const vb = r._viewBounds || r.doc?.effectiveBounds?.();
  const ox = vb && Number.isFinite(vb.minX + vb.maxX) ? (vb.minX + vb.maxX) / 2 : 0;
  const oy = vb && Number.isFinite(vb.minY + vb.maxY) ? (vb.minY + vb.maxY) / 2 : 0;
  let n: number;
  try { n = k.cad_gl_build(sc.id, lod, ox, oy); } catch (e) { broken(e); return null; }
  if (n < 0 || n > MAX_INST) { try { k.cad_gl_release(); } catch (e) { broken(e); } return null; }
  const inst = new Float32Array(k.memory.buffer, k.cad_gl_inst_ptr() >>> 0, k.cad_gl_inst_len() >>> 0);
  const jsl = new Uint32Array(k.memory.buffer, k.cad_gl_js_ptr() >>> 0, k.cad_gl_js_len() >>> 0).slice();
  const buf = gl.createBuffer()!, vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW);
  for (let a = 0; a < 4; a++) {
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 4, gl.FLOAT, false, STRIDE * 4, a * 16);
    gl.vertexAttribDivisor(a, 1);
  }
  gl.bindVertexArray(null);
  // GPU の塗り (SOLID・WIPEOUT) の最後の位置。その前にある JS の図形は、後の塗りに隠れることがあるので描く順を守る
  let lastFill = -1;
  for (let i = n - 1; i >= 0; i--) if (inst[i * STRIDE] >= 1.5) { lastFill = i; break; }
  const breaks: GlScene['breaks'] = [];
  let runs = 1, prevAt = -1;
  for (let i = 0; i < jsl.length; i += 2) {
    const ent = sc.ents[jsl[i + 1]];
    const at = jsl[i];
    const hatch = ent instanceof CadHatch || at <= lastFill;
    if (hatch && at !== prevAt) { runs++; prevAt = at; }
    breaks.push({ at, ent: jsl[i + 1], hatch });
  }
  try { k.cad_gl_release(); } catch (e) { broken(e); }
  // 線種の模様の表 ([数, 最大の値, 値…])
  const pats: number[][] = sc.dashes;
  const dw = MAX_DASH + 2, dh = Math.max(1, pats.length);
  const dd = new Float32Array(dw * dh);
  pats.forEach((p, i) => {
    let mx = 0;
    for (const v of p) mx = Math.max(mx, Math.abs(v));
    dd[i * dw] = Math.min(p.length, MAX_DASH); dd[i * dw + 1] = mx;
    for (let j = 0; j < Math.min(p.length, MAX_DASH); j++) dd[i * dw + 2 + j] = Math.abs(p[j]);
  });
  const dashTex = gl.createTexture()!;
  tex2d(gl, dashTex, gl.R32F, dw, dh, gl.RED, gl.FLOAT, dd);
  const g: GlScene = { gen: glGen, sceneId: sc.id, lod, ox, oy, buf, vao, count: n, breaks, colKey: '', colTex: gl.createTexture()!, dashTex, runs };
  void cache;
  return g;
}

/** 【追加 0.10742】GPU で描くかの切り替え (試験・比べるため) */
export const CadGl = { enabled: true, lastMs: 0, /** 区切りの上限 (描く順を守る図形の所で GPU の絵を重ねる回数。超えたら canvas で描く) */ maxRuns: 64 };

/**
 * 仕分け先を GPU で描く (_renderGen の代わり)。描けたら真。描けない図面・状態なら偽 (呼んだ側が命令の束か JS で描く)
 */
export function glDraw(r: any, cache: Cache, compositionScale: number): boolean {
  if (!CadGl.enabled || DrawEngine.current === 'canvas' || glDead || r.isThumbnail || !canDraw(r, cache)) return false;
  const ctx: CanvasRenderingContext2D = r.ctx;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  if (!(W > 0 && H > 0)) return false;
  const G = glCtx();
  if (!G) return false;
  let sc: CadDrawScene | null;
  try { sc = sceneFor(r, cache); } catch (e) { broken(e); return false; }
  if (!sc) return false;
  if (sc.dashes.some(p => p.length > MAX_DASH)) return false;
  const scale = r.view.scale;
  // 円弧の割りは倍率の 1/2〜2 倍の間で使い回す (割るときは 2 倍の細かさで)
  let g = GLS.get(cache);
  if (g === null && GLS.has(cache)) return false;
  if (!g || g.gen !== glGen || g.sceneId !== sc.id || !(scale <= g.lod && scale >= g.lod / 4) || (g as any).kgen !== kernGen()) {
    if (g) freeGl(g);
    g = upload(r, sc, cache, scale * 2);
    if (g) (g as any).kgen = kernGen();
    GLS.set(cache, g);
    if (!g) return false;
  }
  if (g.runs > CadGl.maxRuns) return false;
  // 図面の原点を引いた座標で、f32 の桁が足りるか (画面の上で 1/8 画素より粗くならない)
  const vb = r._viewBounds;
  if (vb) {
    const span = Math.max(Math.abs(vb.maxX - g.ox), Math.abs(vb.minX - g.ox), Math.abs(vb.maxY - g.oy), Math.abs(vb.minY - g.oy));
    if (span * scale > (1 << 20)) return false;
  }
  const t0 = performance.now();
  const gl = G.gl;
  const cv = G.cv as HTMLCanvasElement;
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  gl.viewport(0, 0, W, H);
  gl.useProgram(G.prog);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  // 色の表 (テーマ・レイヤの色が変わったら送り直す)
  if (g.colKey !== sc.colorKey) {
    const cols = new Uint8Array(Math.max(1, sc.colors.length) * 4);
    sc.colors.forEach((s, i) => cols.set(rgba(s), i * 4));
    tex2d(gl, g.colTex, gl.RGBA8, Math.max(1, sc.colors.length), 1, gl.RGBA, gl.UNSIGNED_BYTE, cols);
    g.colKey = sc.colorKey;
  }
  const layers = sc.layers.map(ln => r.doc.layer(ln));
  const vis = new Uint8Array(layers.map(l => (l.visible && l.plottable) ? 255 : 0));
  tex2d(gl, G.visTex, gl.R8, Math.max(1, vis.length), 1, gl.RED, gl.UNSIGNED_BYTE, vis.length ? vis : new Uint8Array(1));
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.visTex); gl.uniform1i(G.u.uVis, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, g.colTex); gl.uniform1i(G.u.uCol, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, g.dashTex); gl.uniform1i(G.u.uDash, 2);
  // 1 コマの値
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const c = r._csize();
  const m = r._rotMatrix(dpr, c.w, c.h);   // [a, b, c, d, e, f]
  gl.uniform3f(G.u.uView, scale, g.ox * scale + r.view.tx, -g.oy * scale + r.view.ty);
  gl.uniformMatrix3fv(G.u.uDev, false, [m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]);
  gl.uniform2f(G.u.uSize, W, H);
  gl.uniform1f(G.u.uK, Math.hypot(m[0], m[1]));
  const pol = r._lwPolicy();
  const effectiveScale = scale * compositionScale;
  const unitMm = pol.mmPerUnit === 1 ? (r._paperMmPerUnit || 1) : pol.mmPerUnit;
  const lwScale = (r.scaleLineWeight ? effectiveScale : (r.fitScale * compositionScale)) / unitMm;
  const cap = Math.max(2, Math.min(6, (r.canvas.width || 900) * 0.004));
  const pxPerMm = pol.pxPerMm && !r.scaleLineWeight ? pol.pxPerMm : 0;
  gl.uniform4f(G.u.uLw, pxPerMm, pol.pxBaseMm || 0, pol.show ? 1 : 0, cap);
  gl.uniform2f(G.u.uLw2, lwScale, effectiveScale);
  const bg = rgba(r.constructor.themeBg(r.theme));
  gl.uniform4f(G.u.uBg, bg[0] / 255, bg[1] / 255, bg[2] / 255, 1);
  gl.bindVertexArray(g.vao);
  // 区切りごとに GPU で描いて重ね、ハッチングを描く。ほかの JS の図形は最後にまとめて描く
  const late: { ent: number; layer: number }[] = [];
  const layerOfEnt = (i: number) => { let s = 0; for (let l = 0; l < sc!.layerCounts.length; l++) { s += sc!.layerCounts[l]; if (i < s) return l; } return sc!.layerCounts.length - 1; };
  const cull = r._cullRect;
  const R = r.constructor;
  const drawJs = (ei: number, li: number) => {
    const layer = layers[li];
    if (!layer.visible || !layer.plottable) return;
    const ent: CadEntity = sc!.ents[ei];
    if (cull) {
      const b = R.cullBounds(ent);
      if (b && (b.maxX < cull.minX || b.minX > cull.maxX || b.maxY < cull.minY || b.minY > cull.maxY)) return;
    }
    r._dashLastPoint = null; r._dashLastLineType = null;
    r._layerAlpha = layer.alpha;
    r.renderEntity(ent, layer.color, compositionScale);
  };
  const flush = (from: number, to: number) => {
    if (to <= from) return;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // 区切りの頭から描く: 属性の位置をずらして描く
    for (let a = 0; a < 4; a++) { gl.bindBuffer(gl.ARRAY_BUFFER, g!.buf); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, STRIDE * 4, from * STRIDE * 4 + a * 16); }
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, to - from);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cv, 0, 0);
    ctx.restore();
  };
  r._lastLineWidth = undefined; r._lastColor = undefined; r._lastDashKey = undefined;
  let from = 0;
  for (const b of g.breaks) {
    const li = layerOfEnt(b.ent);
    if (!b.hatch) { late.push({ ent: b.ent, layer: li }); continue; }
    flush(from, b.at);
    from = b.at;
    drawJs(b.ent, li);
  }
  flush(from, g.count);
  gl.bindVertexArray(null);
  for (const l of late) drawJs(l.ent, l.layer);
  CadGl.lastMs = performance.now() - t0;
  return true;
}
