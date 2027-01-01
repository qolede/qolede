// 【追加 0.10742】図面の線・円・円弧・折れ線・SOLID・WIPEOUT を GPU (WebGL2) で描く再生器 (作者の決定 2026-12-19「③ を ② の前に、自前で」)。
//   ・Rust (rust/kernels/src/cad/common/gl.rs) が場面 (app/formats/cad/cad-draw-wasm.ts の sceneFor) を図面の座標の「かけら」(線分・塗りの四角) の並びにし、
//     ここで 1 度だけ GPU に送る。1 コマごとに送るのは倍率・ずらし・回転・レイヤの表示・色の表・線の太さの換算の値だけ。
//   ・線の太さ・破線の模様と位相・色・不透明度は canvas の描き方 (renderEntity) と同じ式をシェーダーで計算する。縁は画素の覆いで滑らかにする。
//   ・GPU の絵は画面の外の canvas に描き、描く順の所で図面の canvas に drawImage で重ねる (ビューポートの切り抜きもそのまま効く)。
//   ・まだ GPU で描かない図形 (文字・寸法・楕円・スプライン・点など) は、GPU の絵の後に今までの renderEntity で描く。
//     ハッチングと、後に GPU の塗り (SOLID・WIPEOUT) がある図形は描く順を守り、その所で GPU の絵を区切って重ねる (区切りが多すぎる図面は canvas で描く)。
//   ・WebGL2 が無い・失われた・倍率が大きすぎて GPU の数 (f32) の桁が足りないときは、偽を返して命令の束 (canvas) で描く。
import { CadHatch } from '../../../cad-engine/index';
import { jwwKeepOrder } from './cad-gl-order';   // 【追加 0.14351】
import type { CadEntity } from '../../../cad-engine/index';
import { broken, canDraw, kern, kernGen, sceneFor, segVisible } from './cad-draw-wasm';
import type { Cache, CadDrawScene } from './cad-draw-wasm';
import { DrawEngine } from '../../base/view-prefs';
import { DASH_ROW, MAX_DASH, SMALL_FILL, webgpuBackend, webgpuFail } from './cad-gpu';
import { compileGlProgram, rgba } from '../../../common/gl-common';   // 【追加 0.10814】

const STRIDE = 16;
/* 1 つの図面で GPU に送るかけらの上限 (およそ 64 MB) */
const MAX_INST = 1 << 20;

// 下のシェーダーの説明 (シェーダーの中に書くと 1 つの HTML に残るので、ここに「行 … 説明」で並べる)
//   layout(location=0) in vec4 aHead;  … 種類・レイヤ・色・模様
//   layout(location=3) in vec4 aLine;  … 線の太さ (mm)・破線の始まり (図面の長さ)・線種の尺度・端を伸ばす印
//   uniform vec3 uView;  … 倍率・ずらし x・ずらし y (図面から引いた原点の分を含む)
//   uniform mat3 uDev;  … 仮の画面 (CSS 画素) → 実際の画素
//   uniform vec2 uSize;  … 実際の画素の幅・高さ
//   uniform float uK;  … CSS 画素あたりの実画素
//   uniform vec4 uLw;  … 画素/mm (0 は使わない)・基準の太さ・線幅を出すか・上限
//   uniform vec2 uLw2;  … 線幅の換算・表示の倍率 × 用紙合成の倍率
//   uniform sampler2D uVis;  … レイヤの表示
//   uniform sampler2D uCol;  … 色の表
//   out vec2 vEdge;  … 線の中心からの隔たり (実画素)・半分の太さ
//   out float vAlong;  … 破線の位置 (CSS 画素)
//   out float vT;  … 線分の始まりからの位置 (実画素)
//   flat out vec2 vEnds;  … 線分の長さ (実画素)・つなぎ目の印
//   float lw = aLine.x;  … 線の太さ (renderEntity と同じ式。CSS 画素)
//   float e0 = 1.0;  … 端の 1 画素を余分に覆い、FS で切る (つなぎ目の頭は線分の中だけ、終わりは丸く、切りっぱなしの端は滑らかに)
//   float e1 = (ext >= 2.0 ? hw : 0.0) + 1.0;  … つなぎ目の終わりは丸く塗る分だけ伸ばす (曲がりの外の隙間を埋める)
// 【追加】小さい塗り (画面で縦横とも SMALL_FILL 画素未満) は、4 点を囲む四角を出し、FS で画素の中心が塗りに入れば全部 (今までの塗りと同じ。並んだ塗りの境目が薄くならない)、
//   入らなければ画素の中の 4 点 (斜めに並べる) が塗りに入る割合で覆う。
//   そのまま三角で塗ると画素の中心を含む所だけになり、弁の印のような小さい塗りが欠けたり消えたりする。線と大きい塗りは変えない
const VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aHead;
layout(location=1) in vec4 aP01;
layout(location=2) in vec4 aP23;
layout(location=3) in vec4 aLine;
uniform vec3 uView;
uniform mat3 uDev;
uniform vec2 uSize;
uniform float uK;
uniform vec4 uLw;
uniform vec2 uLw2;
uniform sampler2D uVis;
uniform sampler2D uCol;
uniform vec4 uBg;
out vec4 vColor;
out vec2 vEdge;
out float vAlong;
out float vT;
flat out vec2 vEnds;
flat out float vPat;
flat out float vLts;
flat out float vFill;
flat out float vLen;
flat out vec4 vQa;
flat out vec4 vQb;
out vec2 vPos;
vec2 dev(vec2 p) {
  vec2 s = vec2(p.x * uView.x + uView.y, -p.y * uView.x + uView.z);
  return (uDev * vec3(s, 1.0)).xy;
}
vec4 clip(vec2 d) { return vec4(d.x / uSize.x * 2.0 - 1.0, 1.0 - d.y / uSize.y * 2.0, 0.0, 1.0); }
void main() {
  float t = aHead.x;
  float vis = texelFetch(uVis, ivec2(int(aHead.y), 0), 0).r;
  vPat = aHead.w; vLts = aLine.z; vLen = 0.0;
  vQa = vec4(0.0); vQb = vec4(0.0); vPos = vec2(0.0);
  if (vis < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  int vid = gl_VertexID;
  if (t >= 1.5) {
    vColor = t >= 2.5 ? uBg : texelFetch(uCol, ivec2(int(aHead.z), 0), 0);
    vFill = 1.0; vEdge = vec2(0.0, 1.0); vAlong = 0.0;
    vec2 p = vid == 0 || vid == 3 ? aP01.xy : (vid == 1 ? aP01.zw : (vid == 2 || vid == 4 ? aP23.xy : aP23.zw));
    vec2 q0 = dev(aP01.xy), q1 = dev(aP01.zw), q2 = dev(aP23.xy), q3 = dev(aP23.zw);
    vec2 lo = min(min(q0, q1), min(q2, q3)), hi = max(max(q0, q1), max(q2, q3));
    if (max(hi.x - lo.x, hi.y - lo.y) < ${SMALL_FILL}.0) {
      vPos = vec2(vid == 1 || vid == 2 || vid == 4 ? hi.x + 0.5 : lo.x - 0.5, vid == 2 || vid == 4 || vid == 5 ? hi.y + 0.5 : lo.y - 0.5);
      vQa = vec4(q0, q1); vQb = vec4(q2, q3); vFill = 2.0;
      gl_Position = clip(vPos);
      return;
    }
    gl_Position = clip(dev(p));
    return;
  }
  vFill = 0.0;
  vColor = texelFetch(uCol, ivec2(int(aHead.z), 0), 0);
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
  float e0 = 1.0;
  float e1 = (ext >= 2.0 ? hw : 0.0) + 1.0;
  float side = (vid == 1 || vid == 2 || vid == 4) ? 1.0 : -1.0;
  bool atEnd = (vid == 2 || vid == 4 || vid == 5);
  float off = max(hw, 0.5) + 1.0;
  vec2 p = (atEnd ? b + u * e1 : a - u * e0) + n * side * off;
  vEdge = vec2(side * off, hw);
  float wl = length(aP01.zw - aP01.xy);
  vLen = wl * uView.x;
  float s = atEnd ? (len + e1) : -e0;
  vT = s; vEnds = vec2(len, ext);
  vAlong = (aLine.y * uView.x) + (len > 0.0 ? s / len * wl * uView.x : 0.0);
  gl_Position = clip(p);
}`;

// 下のシェーダーの説明 (シェーダーの中に書くと 1 つの HTML に残るので、ここに「行 … 説明」で並べる)
//   uniform sampler2D uDash;  … 模様ごとに [数, 最大の値, 値…]
//   cover = hw < 0.5 ? clamp(0.5 + 0.5 - dist, 0.0, 1.0) * (hw * 2.0) : cl…  … 細い線 (1 画素未満) は太さの割合だけ薄く (canvas の滑らかな線と同じ見え方)
//   bool j0 = mod(vEnds.y, 2.0) >= 1.0, j1 = vEnds.y >= 2.0;  … 端: つなぎ目なら線分の中だけ (隣と重ねて濃くしない)、切りっぱなしの端は半画素で滑らかに
//   float dd = length(vec2(vT - vEnds.x, vEdge.x));  … つなぎ目の終わりは丸く塗り、曲がりの外の隙間を埋める (次の線分と重なるのは丸の中だけ。色が不透明なら見た目は変わらない)
//   float f = vLts == 0.0 ? 1.0 : …  … 尺度 0 は画面の画素の模様 (Jw_cad の点線・鎖線)。倍率を掛けない
//   if (vLts < -1e29) …  … 【追加 0.14061】画面の模様の直線は、整数個の模様が入るように伸ばす (cad-renderer の jwwScreenFit と同じ)
//   int m = (nc % 2 == 1) ? nc * 2 : nc;  … 奇数の模様は 2 回つなぐ (canvas の setLineDash と同じ)
//   float pos = mod(max(vAlong, 0.0), total);  … 画素の幅 (前後 0.5) に入る「線のある所」の割合で覆う (canvas の破線の滑らかな端と同じ見え方)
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
flat in float vLen;
flat in vec4 vQa;
flat in vec4 vQb;
in vec2 vPos;
uniform sampler2D uDash;
uniform vec2 uLw2;
out vec4 o;
float edge(vec2 a, vec2 b, vec2 p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
bool inTri(vec2 a, vec2 b, vec2 c, vec2 p) {
  float s = edge(a, b, c);
  return s != 0.0 && edge(a, b, p) * sign(s) >= -0.02 && edge(b, c, p) * sign(s) >= -0.02 && edge(c, a, p) * sign(s) >= -0.02;
}
void main() {
  float cover = 1.0;
  if (vFill > 1.5) {
    float n = inTri(vQa.xy, vQa.zw, vQb.xy, vPos) || inTri(vQa.xy, vQb.xy, vQb.zw, vPos) ? 4.0 : 0.0;
    for (int i = 0; i < 4 && n < 4.0; i++) {
      vec2 p = vPos + (i == 0 ? vec2(-0.375, -0.125) : i == 1 ? vec2(0.125, -0.375) : i == 2 ? vec2(0.375, 0.125) : vec2(-0.125, 0.375));
      if (inTri(vQa.xy, vQa.zw, vQb.xy, p) || inTri(vQa.xy, vQb.xy, vQb.zw, p)) n += 1.0;
    }
    cover = n / 4.0;
    if (n == 0.0) discard;
  } else if (vFill < 0.5) {
    float hw = vEdge.y;
    float dist = abs(vEdge.x);
    cover = hw < 0.5 ? clamp(0.5 + 0.5 - dist, 0.0, 1.0) * (hw * 2.0) : clamp(hw + 0.5 - dist, 0.0, 1.0);
    bool j0 = mod(vEnds.y, 2.0) >= 1.0, j1 = vEnds.y >= 2.0;
    if (j0 && vT < 0.0) discard;
    if (j1 && vT >= vEnds.x) {
      float dd = length(vec2(vT - vEnds.x, vEdge.x));
      cover = hw < 0.5 ? clamp(1.0 - dd, 0.0, 1.0) * (hw * 2.0) : clamp(hw + 0.5 - dd, 0.0, 1.0);
    }
    if (!j0) cover *= clamp(vT + 0.5, 0.0, 1.0);
    if (!j1) cover *= clamp(vEnds.x - vT + 0.5, 0.0, 1.0);
    if (vPat >= 0.0) {
      int row = int(vPat);
      float cnt = texelFetch(uDash, ivec2(0, row), 0).r;
      float f = vLts == 0.0 ? 1.0 : uLw2.y * vLts;
      int nc = int(abs(cnt));
      float mn = cnt < 0.0 ? 1.0 : 0.0;
      bool screen = vLts <= 0.0;
      if (vLts < -1e29) {
        float p = 0.0;
        for (int i = 0; i < ${MAX_DASH}; i++) { if (i >= nc) break; p += abs(texelFetch(uDash, ivec2(2 + i, row), 0).r); }
        f = (p > 0.0 && vLen > 0.0) ? vLen / (max(1.0, floor(vLen / p + 1e-4)) * p) : 1.0;
      }
      float mx = texelFetch(uDash, ivec2(1, row), 0).r * f;
      float k = (!screen && mx > 0.0 && mx < 1.0) ? 1.0 / mx : 1.0;
      int m = (nc % 2 == 1) ? nc * 2 : nc;
      float total = 0.0;
      for (int i = 0; i < ${MAX_DASH * 2}; i++) {
        if (i >= m) break;
        float v = abs(texelFetch(uDash, ivec2(2 + i % nc, row), 0).r) * f * k;
        v = (screen || (mx > 0.0 && mx < 1.0)) ? v : max(0.3, v);
        total += i % 2 == 0 ? max(mn, v) : v;
      }
      if (total > 0.0) {
        float pos = mod(max(vAlong, 0.0), total);
        float lo = pos - 0.5, hi = pos + 0.5, on = 0.0, acc = 0.0;
        for (int i = 0; i < ${MAX_DASH * 2}; i++) {
          if (i >= m) break;
          float v = abs(texelFetch(uDash, ivec2(2 + i % nc, row), 0).r) * f * k;
          v = (screen || (mx > 0.0 && mx < 1.0)) ? v : max(0.3, v);
          if (i % 2 == 0) {
            v = max(mn, v);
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

/*
 * 【追加 0.10743】GPU の描き方 (WebGL2・WebGPU) の共通の口。かけらの並び・色の表・模様の表を場面ごとに置き、
 * 1 コマの値とレイヤの表示を渡して、かけらの範囲 [from, to) を透明な画面の外の canvas に描く
 */
export interface GpuBackend {
  kind: 'webgl2' | 'webgpu';
  /* 描き場を作り直した回数 (失われたら変わる。場面は置き直す) */
  gen(): number;
  canvas(): HTMLCanvasElement;
  makeScene(inst: Float32Array, dash: Float32Array, dashRows: number): unknown;
  freeScene(h: unknown): void;
  setColors(h: unknown, rgba: Uint8Array, n: number): void;
  /* 1 コマを始める。u は [倍率, ずらし x, ずらし y, k, a, b, c, d, e, f, 幅, 高さ, 画素/mm, 基準, 出すか, 上限, 換算, 表示の倍率×用紙合成, 背景 r, g, b] */
  begin(h: unknown, W: number, H: number, u: Float32Array, vis: Uint8Array): void;
  draw(h: unknown, from: number, to: number): void;
  end(h: unknown): void;
}

interface GlScene { be: GpuBackend; gen: number; kgen: number; sceneId: number; lod: number; ox: number; oy: number; h: unknown; count: number;   // GPU に載せた図面 1 枚 (作ったときの尺度と原点)
  // hatch: 描く順を守る図形 (ハッチングと、後に GPU の塗りがある図形)
  breaks: { at: number; ent: number; hatch: boolean }[]; colKey: string; runs: number }

// ---------------------------------------------------------------------------------------------------
// WebGL2 の描き場
let GL: { gl: WebGL2RenderingContext; cv: HTMLCanvasElement; prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; visTex: WebGLTexture } | null = null;
let glDead = false;
let glGen = 0;
const GLS = new WeakMap<Cache, GlScene | null>();

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {   // 描画のプログラム (シェーダー) を組む (組めなければ null)
  try { return compileGlProgram(gl, VS, FS); }   // 【変更 0.10814】src/common/gl-common.ts の共通の関数で組む
  catch (e) { console.debug('GPU の描き方を作れない', e); return null; }
}

/* GPU の描き場 (1 つを使い回す)。使えなければ null */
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

// 【変更 0.10814】色の文字の読み rgba は src/common/gl-common.ts に移した

function tex2d(gl: WebGL2RenderingContext, t: WebGLTexture, ifmt: number, w: number, h: number, fmt: number, type: number, data: ArrayBufferView) {   // 数の表を 2 次元のテクスチャに入れる (補間なし)
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
}

interface GlHandle { buf: WebGLBuffer; vao: WebGLVertexArrayObject; colTex: WebGLTexture; dashTex: WebGLTexture }   // WebGL に載せた図面の置き場
const webgl2: GpuBackend = {
  kind: 'webgl2',
  gen: () => glGen,
  canvas: () => GL!.cv,
  makeScene(inst, dash, rows) {   // 図形の表を GPU に載せる
    const gl = GL!.gl;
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
    const dashTex = gl.createTexture()!;
    tex2d(gl, dashTex, gl.R32F, DASH_ROW, rows, gl.RED, gl.FLOAT, dash);
    const h: GlHandle = { buf, vao, colTex: gl.createTexture()!, dashTex };
    return h;
  },
  freeScene(h) {   // 図形の表を放す
    if (!GL) return;
    const gl = GL.gl, g = h as GlHandle;
    gl.deleteBuffer(g.buf); gl.deleteVertexArray(g.vao); gl.deleteTexture(g.colTex); gl.deleteTexture(g.dashTex);
  },
  setColors(h, cols, n) { const gl = GL!.gl; tex2d(gl, (h as GlHandle).colTex, gl.RGBA8, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, cols); },   // 線の色を載せ替える
  begin(h, W, H, u, vis) {   // 描き始め (画面の大きさ・見方・表示の印を渡す)
    const G = GL!, gl = G.gl, g = h as GlHandle;
    if (G.cv.width !== W) G.cv.width = W;
    if (G.cv.height !== H) G.cv.height = H;
    gl.viewport(0, 0, W, H);
    gl.useProgram(G.prog);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    tex2d(gl, G.visTex, gl.R8, Math.max(1, vis.length), 1, gl.RED, gl.UNSIGNED_BYTE, vis.length ? vis : new Uint8Array(1));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.visTex); gl.uniform1i(G.u.uVis, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, g.colTex); gl.uniform1i(G.u.uCol, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, g.dashTex); gl.uniform1i(G.u.uDash, 2);
    gl.uniform3f(G.u.uView, u[0], u[1], u[2]);
    gl.uniform1f(G.u.uK, u[3]);
    gl.uniformMatrix3fv(G.u.uDev, false, [u[4], u[5], 0, u[6], u[7], 0, u[8], u[9], 1]);
    gl.uniform2f(G.u.uSize, u[10], u[11]);
    gl.uniform4f(G.u.uLw, u[12], u[13], u[14], u[15]);
    gl.uniform2f(G.u.uLw2, u[16], u[17]);
    gl.uniform4f(G.u.uBg, u[18], u[19], u[20], 1);
    gl.bindVertexArray(g.vao);
  },
  draw(h, from, to) {   // from から to までの図形を描く
    const gl = GL!.gl, g = h as GlHandle;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // 区切りの頭から描く: 属性の位置をずらす
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
    for (let a = 0; a < 4; a++) gl.vertexAttribPointer(a, 4, gl.FLOAT, false, STRIDE * 4, from * STRIDE * 4 + a * 16);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, to - from);
  },
  end() { GL!.gl.bindVertexArray(null); },   // 描き終わり
};

/* 使う GPU の描き方 (設定「図面の描き方」と、使えるかで決める)。null は canvas */
function pickBackend(): GpuBackend | null {
  const want = DrawEngine.current;
  if (want === 'canvas') return null;
  // 【変更 0.10744】自動 (既定) も WebGPU から試す (作者の決定 2026-12-19)。WebGPU → WebGL2 → canvas (命令の束) の順に落ちる
  if (want === 'webgpu' || want === 'auto') {
    const be = webgpuBackend();
    if (be) return be;
  }
  if (glDead) return null;
  return glCtx() ? webgl2 : null;
}

/* 場面を GPU に送る (倍率 lod で円弧を割る) */
function upload(be: GpuBackend, r: any, sc: CadDrawScene, lod: number): GlScene | null {
  const k = kern();
  const vb = r._viewBounds || r.doc?.effectiveBounds?.();
  const ox = vb && Number.isFinite(vb.minX + vb.maxX) ? (vb.minX + vb.maxX) / 2 : 0;
  const oy = vb && Number.isFinite(vb.minY + vb.maxY) ? (vb.minY + vb.maxY) / 2 : 0;
  let n: number;
  try { n = k.cad_gl_build(sc.id, lod, ox, oy); } catch (e) { broken(e); return null; }
  if (n < 0 || n > MAX_INST) { try { k.cad_gl_release(); } catch (e) { broken(e); } return null; }
  const inst = new Float32Array(k.memory.buffer, k.cad_gl_inst_ptr() >>> 0, k.cad_gl_inst_len() >>> 0);
  const jsl = new Uint32Array(k.memory.buffer, k.cad_gl_js_ptr() >>> 0, k.cad_gl_js_len() >>> 0).slice();
  // GPU の塗り (SOLID・WIPEOUT) の最後の位置。その前にある JS の図形は、後の塗りに隠れることがあるので描く順を守る
  let lastFill = -1;
  for (let i = n - 1; i >= 0; i--) if (inst[i * STRIDE] >= 1.5) { lastFill = i; break; }
  const breaks: GlScene['breaks'] = [];
  let runs = 1, prevAt = -1;
  // 【追加 0.14351】Jw_cad の図面は、後で描くと見た目が変わる図形だけ順を守る (cad-gl-order)
  const R = r.constructor;
  const keep = r.doc?._jww ? jwwKeepOrder(r.doc, sc.ents, jsl.filter((_, i) => i % 2 === 1), e => R.cullBounds(e)) : null;
  for (let i = 0; i < jsl.length; i += 2) {
    const ent = sc.ents[jsl[i + 1]];
    const at = jsl[i];
    const hatch = keep ? keep.has(jsl[i + 1]!) : ent instanceof CadHatch || at <= lastFill;
    if (hatch && at !== prevAt) { runs++; prevAt = at; }
    breaks.push({ at, ent: jsl[i + 1], hatch });
  }
  // 線種の模様の表 ([数, 最大の値, 値…])
  const pats: number[][] = sc.dashes;
  const dw = DASH_ROW, dh = Math.max(1, pats.length);
  const dd = new Float32Array(dw * dh);
  pats.forEach((p, i) => {
    let mx = 0;
    for (const v of p) mx = Math.max(mx, Math.abs(v));
    dd[i * dw] = Math.min(p.length, MAX_DASH) * (r.doc._dcz ? -1 : 1); dd[i * dw + 1] = mx;   // 数が負の模様は、点 (線のある所) を 1 画素より短くしない (DynaCAD)
    for (let j = 0; j < Math.min(p.length, MAX_DASH); j++) dd[i * dw + 2 + j] = Math.abs(p[j]);
  });
  let h: unknown;
  try { h = be.makeScene(inst, dd, dh); } finally { try { k.cad_gl_release(); } catch (e) { broken(e); } }
  return { be, gen: be.gen(), kgen: kernGen(), sceneId: sc.id, lod, ox, oy, h, count: n, breaks, colKey: '', runs };
}

/* 【追加 0.10742】GPU で描くかの切り替え (試験・比べるため)。【追加 0.10743】used は最後に描いた GPU の描き方 */
export const CadGl = { enabled: true, lastMs: 0, /* 区切りの上限 (描く順を守る図形の所で GPU の絵を重ねる回数。超えたら canvas で描く) */ maxRuns: 64, used: '' as '' | 'webgl2' | 'webgpu' };

/*
 * 仕分け先を GPU で描く (_renderGen の代わり)。描けたら真。描けない図面・状態なら偽 (呼んだ側が命令の束か JS で描く)
 * 【変更 0.12182】GPU の絵の上に canvas で描く文字などは、持ち時間を使い切ったら区切る (yield。命令の束・JS の描き方と同じ)。0.12181 までは
 *   ここだけ区切らず、文字の多い図面を動かすたびに画面が止まった (6.2 万文字で約 0.6 秒)
 */
export function* glDraw(r: any, cache: Cache, compositionScale: number): Generator<void, boolean> {
  CadGl.used = '';
  if (!CadGl.enabled || r.isThumbnail || r._printing || !canDraw(r, cache) || (r.rasterImgs && r.rasterImgs.size)) return false;   // 【追加 0.11191】ラスタ画像のある図面は canvas の束で描く (画像を図形の下・順に重ねるため)   // 【変更 0.10791】印刷は SVG に書くので GPU を使わない
  const ctx: CanvasRenderingContext2D = r.ctx;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  if (!(W > 0 && H > 0)) return false;
  const be = pickBackend();
  if (!be) return false;
  let sc: CadDrawScene | null;
  try { sc = sceneFor(r, cache); } catch (e) { broken(e); return false; }
  if (!sc) return false;
  if (sc.dashes.some(p => p.length > MAX_DASH)) return false;
  const scale = r.view.scale;
  // 円弧の割りは倍率の 1/4〜1 倍の間で使い回す (割るときは 2 倍の細かさで)
  let g = GLS.get(cache);
  if (g === null && GLS.has(cache)) return false;
  if (!g || g.be !== be || g.gen !== be.gen() || g.sceneId !== sc.id || !(scale <= g.lod && scale >= g.lod / 4) || g.kgen !== kernGen()) {
    if (g && g.gen === g.be.gen()) g.be.freeScene(g.h);
    g = upload(be, r, sc, scale * 2);
    GLS.set(cache, g);
    if (!g) return false;
  }
  if (g.runs > CadGl.maxRuns) return false;
  // 図面の原点を引いた座標で、f32 の桁が足りるか
  const vb = r._viewBounds;
  if (vb) {
    const span = Math.max(Math.abs(vb.maxX - g.ox), Math.abs(vb.minX - g.ox), Math.abs(vb.maxY - g.oy), Math.abs(vb.minY - g.oy));
    if (span * scale > (1 << 20)) return false;
  }
  const t0 = performance.now();
  // 色の表 (テーマ・レイヤの色が変わったら送り直す)
  if (g.colKey !== sc.colorKey) {
    const n = Math.max(1, sc.colors.length);
    const cols = new Uint8Array(n * 4);
    sc.colors.forEach((s, i) => cols.set(rgba(s), i * 4));
    be.setColors(g.h, cols, n);
    g.colKey = sc.colorKey;
  }
  const layers = sc.layers.map(ln => r.doc.layer(ln));
  const segVis = segVisible(r, sc, layers);
  const vis = new Uint8Array(segVis.map(v => v ? 255 : 0));
  // 1 コマの値
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const c = r._csize();
  const m = r._rotMatrix(dpr, c.w, c.h);   // [a, b, c, d, e, f]
  const pol = r._lwPolicy();
  const effectiveScale = scale * compositionScale;
  const unitMm = pol.mmPerUnit === 1 ? (r._paperMmPerUnit || 1) : pol.mmPerUnit;
  const lwScale = (r.scaleLineWeight ? effectiveScale : (r.fitScale * compositionScale)) / unitMm;
  const cap = Math.max(2, Math.min(6, (r.canvas.width || 900) * 0.004));
  const pxPerMm = pol.pxPerMm && !r.scaleLineWeight ? pol.pxPerMm : 0;
  const bg = rgba(r.bgColor());
  const u = new Float32Array([scale, g.ox * scale + r.view.tx, -g.oy * scale + r.view.ty, Math.hypot(m[0], m[1]),
    m[0], m[1], m[2], m[3], m[4], m[5], W, H, pxPerMm, pol.pxBaseMm || 0, pol.show ? 1 : 0, cap, lwScale, effectiveScale,
    bg[0] / 255, bg[1] / 255, bg[2] / 255]);
  // 【追加 0.10744】GPU が描く途中で例外を出したら、その描き方をやめて偽を返す (呼んだ側が canvas で描き直す)
  let gpuErr = false;
  const gpu = (f: () => void) => { try { f(); } catch (e) { gpuErr = true; throw e; } };   // GPU の処理を呼ぶ (失敗したら GPU の誤りとして印を付けて投げ直す)
  try {
    gpu(() => be.begin(g!.h, W, H, u, vis));
    const cv = be.canvas();
    // 区切りごとに GPU で描いて重ね、描く順を守る図形を描く。ほかの JS の図形は最後にまとめて描く
    const late: { ent: number; layer: number }[] = [];
    // 【変更 0.14411】図形の画層は、画層ごとの件数の積み上げを二分して引く (図形 1 つごとに画層を頭から数えていた)
    let sum = 0;
    const layerEnds = sc!.layerCounts.map(n => (sum += n));
    const layerOfEnt = (i: number) => { let lo = 0, hi = layerEnds.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (i < layerEnds[m]!) hi = m; else lo = m + 1; } return lo; };
    const cull = r._cullRect;
    const R = r.constructor;
    const drawJs = (ei: number, li: number) => {   // GPU で描けない図形 1 つを JS で描く
      const layer = layers[li];
      if (!segVis[li]) return;
      const ent: CadEntity = sc!.ents[ei];
      if (cull) {
        const b = R.cullBounds(ent);
        if (b && (b.maxX < cull.minX || b.minX > cull.maxX || b.maxY < cull.minY || b.minY > cull.maxY)) return;
      }
      r._dashLastPoint = null; r._dashLastLineType = null;
      r._layerAlpha = layer.alpha;
      r.renderEntity(ent, layer.color, compositionScale);
    };
    const flush = (from: number, to: number) => {   // 命令の from 〜 to を GPU で描いて、画面に重ねる
      if (to <= from) return;
      gpu(() => be.draw(g!.h, from, to));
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
    gpu(() => be.end(g!.h));
    for (const l of late) { if (r._sliceDue()) yield; drawJs(l.ent, l.layer); }
  } catch (e) {
    if (!gpuErr) throw e;   // 図形を描く所 (renderEntity) の例外は今までどおり
    if (be.kind === 'webgpu') webgpuFail(e); else { console.debug('WebGL2 をやめて canvas で描く', e); glDead = true; }
    GLS.delete(cache);
    return false;
  }
  CadGl.lastMs = performance.now() - t0;
  CadGl.used = be.kind;
  return true;
}
