// =================================================================================================
// 【追加 0.11081】3D Gaussian Splatting の描き手 3 つ (WebGPU・WebGL2・canvas)。設定「図面の描き方」(DrawEngine) に従う。
//   自動・WebGPU は WebGPU → WebGL2 → canvas の順に、使える物で描く。canvas は GPU を使わない予備で、点を間引いて楕円を重ね描く。
//   どれも奥から手前の順 (rust/kernels の gs_sort) に、半透明の楕円 (2 次元のガウス) を重ねる。1 つのガウスは f32 を 16 個
//   ([x y z 不透明度][r g b 共分散 xx][xy xz yy yz][zz 0 0 0]、points/gs/read.rs)。3 次元の共分散を目の座標・画素の 2 次元に直す式
//   (J W Σ Wᵀ Jᵀ + 0.3 I、固有値から長軸・短軸) は WebGL2 のシェーダー・WGSL・Rust (gs_project) で同じ。直すときは 3 つとも直す。
// =================================================================================================
import { compileGlProgram } from '../../../common/gl-common';
import { GS_CANVAS_SPLATS, GS_WORKGROUPS } from '../../../common/limits';
import { DrawEngine } from '../../base/view-prefs';

export type GsKind = 'webgpu' | 'webgl2' | 'canvas';   // 描き方の区分
export interface GsCam {   // 目の位置と画面の大きさ
  aa?: boolean;   // にじみ止め (mip) を掛けて学習したもの
  view: Float32Array;   // 世界 → 目 (WebGL の並び)
  proj: Float32Array;
  w: number; h: number; // 描き場の画素
  fx: number; fy: number; // 画素の焦点距離
  near: number;
  eye: [number, number, number];   // 【追加 0.12021】目の位置 (高次の色を作る)
  bg: [number, number, number];
}
export interface GsRenderer {   // 描く側の共通の口
  kind: GsKind;
  canvas: HTMLCanvasElement;
  setSplats(data: Float32Array): void;     // n × 16 個の f32
  setOrder(idx: Uint32Array): void;        // 奥から手前の番号
  setColors(rgba: Uint8Array | null): void; // 【0.11206】見る向きの色 (RGBA8 / 1 ガウス)。null は 0 次の色
  /* 【追加 0.12021】高次の係数 (gs_sh_ptr の並び) を渡し、以後は描き手が目の位置ごとに色を作る (setSplats の後に呼ぶ)。false なら作れないので setColors で渡す */
  setSh(sh: Uint8Array, deg: number): boolean;
  draw(cam: GsCam): void;
  dispose(): void;
}
/* canvas の描き手が使う射影 (rust/kernels の gs_project)。10 個の f32 / 1 つ */
export type GsProject = (cam: GsCam, every: number, max: number) => Float32Array;

// 【追加 0.12021】高次の球面調和関数の色 (rust/kernels の gs/read.rs の sh_color と同じ式)。目の位置が変わったコマの最初に、1 つのガウスにつき 1 回だけ GPU で作り、
//   色の表 (WebGL2 はテクスチャー、WebGPU はバッファー) に書く。0.12011 までは CPU で作っていたので、止まってからしか色を替えられなかった。
//   SH_SUM は、見る向き x y z と 0 次の色 rgb を用意した後に続ける文 (sh(k) は k 番目の係数。R・G・B の順に並ぶ)。GLSL と WGSL で同じ文を使う
const shBasis = (deg: number): string[] => [   // 係数ごとに掛ける、向き x y z の式 (次数 deg まで)
  '-0.4886025 * y', '0.4886025 * z', '-0.4886025 * x',
  ...(deg >= 2 ? ['1.0925484 * x * y', '-1.0925484 * y * z', '0.3153916 * (2.0 * z * z - x * x - y * y)', '-1.0925484 * x * z', '0.5462742 * (x * x - y * y)'] : []),
  ...(deg >= 3 ? ['-0.5900436 * y * (3.0 * x * x - y * y)', '2.8906114 * x * y * z', '-0.4570458 * y * (4.0 * z * z - x * x - y * y)', '0.3731763 * z * (2.0 * z * z - 3.0 * x * x - 3.0 * y * y)',
    '-0.4570458 * x * (4.0 * z * z - x * x - y * y)', '1.4453057 * z * (x * x - y * y)', '-0.5900436 * x * (x * x - 3.0 * y * y)'] : []),
];
const SH_SUM = (deg: number, v3: string): string => {   // rgb に高次の和を足す文 (v3 は 3 つ組の型の名前。GLSL は vec3、WGSL は vec3f)
  const b = shBasis(deg), kk = b.length;
  return b.map((e, j) => `  rgb += ${v3}(sh(${j}u), sh(${kk + j}u), sh(${2 * kk + j}u)) * (${e});`).join('\n');
};

/* 1 を超える不透明度 (SOG v3、1.5625 まで) の描き方 (splat-transform の utils/opacity.ts と同じ)。中心の「半径の u0 倍」を
   塗りつぶし、残りに正規分布の裾を引き伸ばす。u0 = √(r0² + q (A − 1)) − r0。r0・q は打ち切りが 3σ の時の値で、
   描く量が普通の形の A 倍になる。 */
export const GS_CORE = { r0: 0.5094617, q: 0.5398773 };
/* 楕円を打ち切る半径。濃さは exp(−r²) (r = 長軸・短軸を 1 とした距離) = exp(−(√2 r)² / 2) なので、3σ (glTF の KHR_gaussian_splatting の
   決まり・元の 3DGS と同じ) は r = 3/√2。 */
const CUT = '2.1213203';
const CUT2 = '4.5';   // CUT²
// A = −(中心からの距離)² (−CUT² で打ち切り)、a = 不透明度 → 画素の濃さ。GLSL と WGSL で同じ式
const CORE_U = `sqrt(${(GS_CORE.r0 * GS_CORE.r0).toFixed(7)} + ${GS_CORE.q} * (min(a, 1.5625) - 1.0)) - ${GS_CORE.r0}`;
const CORE_R = `max(0.0, sqrt(-A) - ${CUT} * u) / (1.0 - u)`;

// ---- WebGL2 ----
const TEX_W = 4096;
// 色を作る側 (色の表へ、1 画素 = 1 ガウス)。係数の表は 16 バイト = 1 テクセル (RGBA32UI)
const SH_VS = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;
// 球面調和関数 (deg 次まで) の色を足して、色の表へ書く画素側 (フラグメントシェーダー)
const shFs = (deg: number) => `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform highp sampler2D uTex;
uniform highp usampler2D uSh;
uniform vec3 uEye;
out vec4 o;
uvec4 w[4];
uint first;
float sh(uint k) { uint b = first + k; return (float((w[b >> 4u][(b >> 2u) & 3u] >> ((b & 3u) * 8u)) & 255u) - 128.0) * (2.0 / 127.0); }
void main() {
  uint i = uint(gl_FragCoord.y) * 4096u + uint(gl_FragCoord.x);
  uint t = i * 4u;
  vec3 p = texelFetch(uTex, ivec2(int(t & 4095u), int(t >> 12u)), 0).xyz;
  vec3 rgb = texelFetch(uTex, ivec2(int((t + 1u) & 4095u), int((t + 1u) >> 12u)), 0).xyz;
  uint at = i * ${3 * shBasis(deg).length}u;
  first = at & 15u;
  for (uint q = 0u; q < 4u; q++) { uint s = (at >> 4u) + q; w[q] = texelFetch(uSh, ivec2(int(s & 4095u), int(s >> 12u)), 0); }
  vec3 d = p - uEye;
  float l = length(d);
  if (l > 1e-12) d /= l;
  float x = d.x, y = d.y, z = d.z;
${SH_SUM(deg, 'vec3')}
  o = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;
const VS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uTex;
uniform highp sampler2D uCol;
uniform float uUseCol;
uniform mat4 uView, uProj;
uniform vec2 uViewport, uFocal;
uniform float uNear, uAa;
in uint aIdx;
in vec2 aCorner;
out vec4 vColor;
out vec2 vPos;
vec4 fetch(uint i, uint k) { uint t = i * 4u + k; return texelFetch(uTex, ivec2(int(t & 4095u), int(t >> 12u)), 0); }
void main() {
  vec4 t0 = fetch(aIdx, 0u), t1 = fetch(aIdx, 1u), t2 = fetch(aIdx, 2u), t3 = fetch(aIdx, 3u);
  vec4 cam = uView * vec4(t0.xyz, 1.0);
  float tz = -cam.z;
  vec4 clip = uProj * cam;
  vec2 ndc = clip.xy / clip.w;
  if (tz < uNear || abs(ndc.x) > 3.0 || abs(ndc.y) > 3.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  mat3 cov = mat3(t1.w, t2.x, t2.y,  t2.x, t2.z, t2.w,  t2.y, t2.w, t3.x);
  mat3 J = mat3(uFocal.x / tz, 0.0, 0.0,  0.0, uFocal.y / tz, 0.0,  uFocal.x * cam.x / (tz * tz), uFocal.y * cam.y / (tz * tz), 0.0);
  mat3 T = J * mat3(uView);
  mat3 V = T * cov * transpose(T);
  // にじみ止めを掛けて学習したものは、学習と同じ 0.1 画素² のぼかしを掛け、広がった分だけ薄くする
  float d = uAa > 0.5 ? 0.1 : 0.3;
  float a = V[0][0] + d, b = V[0][1], c = V[1][1] + d;
  float keep = uAa > 0.5 ? sqrt(max(0.0, V[0][0] * V[1][1] - b * b) / max(a * c - b * b, 1e-12)) : 1.0;
  float mid = 0.5 * (a + c);
  float rad = sqrt(max(0.25 * (a - c) * (a - c) + b * b, 0.0));
  float l1 = mid + rad, l2 = max(mid - rad, 0.1);
  vec2 dv = vec2(b, l1 - a);
  float dl = length(dv);
  dv = dl > 1e-9 ? dv / dl : vec2(1.0, 0.0);
  vec2 major = min(sqrt(2.0 * l1), 1024.0) * dv;
  vec2 minor = min(sqrt(2.0 * l2), 1024.0) * vec2(dv.y, -dv.x);
  // 中心が画面の外でも楕円が画面にかかれば描く (かからないものだけ捨てる)
  if (any(greaterThan(abs(ndc) - ${CUT} * (abs(major) + abs(minor)) * 2.0 / uViewport, vec2(1.0)))) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 rgb = t1.xyz;
  if (uUseCol > 0.5) rgb = texelFetch(uCol, ivec2(int(aIdx & 4095u), int(aIdx >> 12u)), 0).rgb;
  vColor = vec4(rgb, t0.w * keep);
  vPos = aCorner;
  vec2 off = aCorner.x * major + aCorner.y * minor;
  gl_Position = vec4(ndc + off * 2.0 / uViewport, 0.0, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec2 vPos;
out vec4 o;
void main() {
  float A = -dot(vPos, vPos);
  if (A < -${CUT2}) discard;
  float a = vColor.a;
  if (a > 1.0) { float u = ${CORE_U}; float r = ${CORE_R}; o = vec4(vColor.rgb, exp(-r * r)); return; }
  o = vec4(vColor.rgb, exp(A) * a);
}`;

// WebGL2 で 3D Gaussian Splatting を描く描き手を作る。WebGL2 が使えなければ null
function webgl2Renderer(): GsRenderer | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  let prog: WebGLProgram;
  try { prog = compileGlProgram(gl, VS, FS); } catch (e) { console.debug('3DGS の WebGL2 のシェーダー', e); return null; }
  const U = (n: string) => gl.getUniformLocation(prog, n);   // シェーダーの uniform の場所
  const uTex = U('uTex'), uCol = U('uCol'), uUseCol = U('uUseCol'), uView = U('uView'), uProj = U('uProj'), uViewport = U('uViewport'), uFocal = U('uFocal'), uNear = U('uNear'), uAa = U('uAa');
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const cb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, cb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1].map(v => v * Number(CUT))), gl.STATIC_DRAW);
  const aCorner = gl.getAttribLocation(prog, 'aCorner');
  gl.enableVertexAttribArray(aCorner);
  gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ib);
  const aIdx = gl.getAttribLocation(prog, 'aIdx');
  gl.enableVertexAttribArray(aIdx);
  gl.vertexAttribIPointer(aIdx, 1, gl.UNSIGNED_INT, 0, 0);
  gl.vertexAttribDivisor(aIdx, 1);
  gl.bindVertexArray(null);
  const tex = gl.createTexture();
  const ctex = gl.createTexture();
  let count = 0, ordered = 0, useCol = false;
  let shProg: WebGLProgram | null = null, shTex: WebGLTexture | null = null, shFbo: WebGLFramebuffer | null = null, shRows = 0, shEye = '';
  const shVao = gl.createVertexArray();
  const paintSh = (eye: [number, number, number]) => {   // 【追加 0.12021】目の位置 eye から見た色を、色の表 (ctex) に描く。目が動いていなければ何もしない
    if (!shProg || eye.join() === shEye) return;
    shEye = eye.join();
    gl.bindFramebuffer(gl.FRAMEBUFFER, shFbo);
    gl.viewport(0, 0, TEX_W, shRows);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(shProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(shProg, 'uTex'), 0);
    gl.uniform1i(gl.getUniformLocation(shProg, 'uSh'), 1);
    gl.uniform3f(gl.getUniformLocation(shProg, 'uEye'), eye[0], eye[1], eye[2]);
    gl.bindVertexArray(shVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  return {
    kind: 'webgl2', canvas,
    setSh(sh, deg) {   // 高次の係数を表に載せ、色の表を描き先にする
      const fail = () => { shProg = null; gl.bindFramebuffer(gl.FRAMEBUFFER, null); return false; };   // 作れないので、色は setColors でもらう
      try {
        while (gl.getError() !== gl.NO_ERROR) { /* 前の誤りを捨てる */ }
        const per = TEX_W * 16, rows = Math.max(1, Math.ceil(sh.length / per));
        shRows = Math.max(1, Math.ceil(count / TEX_W));
        if (Math.max(rows, shRows) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return fail();
        const near = () => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); };   // 表は補間せずに引く
        shTex ??= gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, shTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, TEX_W, rows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);
        near();
        const row = new Uint8Array(per);
        for (let r = 0; r < rows; r++) {   // 部品の記憶の並びは 4 の倍数の位置とは限らないので、1 行ずつ写して送る
          const part = sh.subarray(r * per, (r + 1) * per);
          row.set(part); row.fill(0, part.length);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r, TEX_W, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(row.buffer));
        }
        gl.bindTexture(gl.TEXTURE_2D, ctex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TEX_W, shRows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        near();
        shFbo ??= gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, shFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ctex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE || gl.getError() !== gl.NO_ERROR) return fail();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        shProg = compileGlProgram(gl, SH_VS, shFs(deg));
      } catch (e) { console.debug('3DGS の高次の色を WebGL2 で作れない', e); return fail(); }
      shEye = ''; useCol = true;
      return true;
    },
    setSplats(data) {   // ガウスの値を表 (テクスチャー) に載せる
      const n = data.length / 16;
      const rows = Math.max(1, Math.ceil(n * 4 / TEX_W));
      if (rows > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error('ガウスが多すぎて WebGL2 の表に載りません');
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, rows, 0, gl.RGBA, gl.FLOAT, null);
      // 行ごとに足す (全体を 1 つの配列に写さない)
      const per = TEX_W * 4;
      for (let r = 0; r * TEX_W < n * 4; r++) {
        const from = r * per, to = Math.min(data.length, from + per);
        const row = to - from === per ? data.subarray(from, to) : (() => { const p = new Float32Array(per); p.set(data.subarray(from, to)); return p; })();
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r, TEX_W, 1, gl.RGBA, gl.FLOAT, row);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      count = n;
    },
    setColors(rgba) {   // 色を替える (null なら元の色)
      useCol = !!rgba && rgba.length > 0;
      if (!useCol || !rgba) return;
      const n = rgba.length / 4, rows = Math.max(1, Math.ceil(n / TEX_W));
      gl.bindTexture(gl.TEXTURE_2D, ctex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const full = new Uint8Array(TEX_W * rows * 4);
      full.set(rgba);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TEX_W, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, full);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    },
    setOrder(idx) {   // 描く順を入れる
      gl.bindBuffer(gl.ARRAY_BUFFER, ib);
      gl.bufferData(gl.ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW);
      ordered = idx.length;
    },
    draw(cam) {   // 今の見方で描く
      if (canvas.width !== cam.w) canvas.width = cam.w;
      if (canvas.height !== cam.h) canvas.height = cam.h;
      paintSh(cam.eye);
      gl.viewport(0, 0, cam.w, cam.h);
      gl.clearColor(cam.bg[0], cam.bg[1], cam.bg[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const n = Math.min(count, ordered);
      if (!n) return;
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(uTex, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, ctex);
      gl.uniform1i(uCol, 1);
      gl.uniform1f(uUseCol, useCol ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniformMatrix4fv(uView, false, cam.view);
      gl.uniformMatrix4fv(uProj, false, cam.proj);
      gl.uniform2f(uViewport, cam.w, cam.h);
      gl.uniform2f(uFocal, cam.fx, cam.fy);
      gl.uniform1f(uNear, cam.near);
      gl.uniform1f(uAa, cam.aa ? 1 : 0);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      gl.bindVertexArray(null);
    },
    dispose() {   // WebGL の物を放す
      gl.deleteTexture(shTex); gl.deleteFramebuffer(shFbo); gl.deleteVertexArray(shVao); gl.deleteProgram(shProg);
      gl.deleteTexture(tex); gl.deleteTexture(ctex); gl.deleteBuffer(cb); gl.deleteBuffer(ib); gl.deleteVertexArray(vao); gl.deleteProgram(prog);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

// ---- WebGPU ----
const WGSL = /* wgsl */ `
struct U { view: mat4x4f, proj: mat4x4f, viewport: vec2f, focal: vec2f, near: f32, pad0: f32, pad1: f32, pad2: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> sp: array<vec4f>;
@group(0) @binding(2) var<storage, read> order: array<u32>;
@group(0) @binding(3) var<storage, read> cols: array<u32>;
struct VOut { @builtin(position) pos: vec4f, @location(0) color: vec4f, @location(1) p: vec2f };
@vertex fn vs(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VOut {
  var o: VOut;
  o.pos = vec4f(0.0, 0.0, 2.0, 1.0); o.color = vec4f(0.0); o.p = vec2f(0.0);
  let i = order[iid];
  let t0 = sp[i * 4u]; let t1 = sp[i * 4u + 1u]; let t2 = sp[i * 4u + 2u]; let t3 = sp[i * 4u + 3u];
  let cam = u.view * vec4f(t0.xyz, 1.0);
  let tz = -cam.z;
  let clip = u.proj * cam;
  let ndc = clip.xy / clip.w;
  if (tz < u.near || abs(ndc.x) > 3.0 || abs(ndc.y) > 3.0) { return o; }
  let cov = mat3x3f(vec3f(t1.w, t2.x, t2.y), vec3f(t2.x, t2.z, t2.w), vec3f(t2.y, t2.w, t3.x));
  let J = mat3x3f(vec3f(u.focal.x / tz, 0.0, 0.0), vec3f(0.0, u.focal.y / tz, 0.0), vec3f(u.focal.x * cam.x / (tz * tz), u.focal.y * cam.y / (tz * tz), 0.0));
  let W = mat3x3f(u.view[0].xyz, u.view[1].xyz, u.view[2].xyz);
  let T = J * W;
  let V = T * cov * transpose(T);
  let d = select(0.3, 0.1, u.pad1 > 0.5);
  let a = V[0][0] + d; let b = V[0][1]; let c = V[1][1] + d;
  let keep = select(1.0, sqrt(max(0.0, V[0][0] * V[1][1] - b * b) / max(a * c - b * b, 1e-12)), u.pad1 > 0.5);
  let mid = 0.5 * (a + c);
  let rad = sqrt(max(0.25 * (a - c) * (a - c) + b * b, 0.0));
  let l1 = mid + rad; let l2 = max(mid - rad, 0.1);
  var dv = vec2f(b, l1 - a);
  let dl = length(dv);
  dv = select(vec2f(1.0, 0.0), dv / dl, dl > 1e-9);
  let major = min(sqrt(2.0 * l1), 1024.0) * dv;
  let minor = min(sqrt(2.0 * l2), 1024.0) * vec2f(dv.y, -dv.x);
  if (any(abs(ndc) - ${CUT} * (abs(major) + abs(minor)) * 2.0 / u.viewport > vec2f(1.0))) { return o; }
  var corner = vec2f(-${CUT}, -${CUT});
  if (vid == 1u) { corner = vec2f(${CUT}, -${CUT}); } else if (vid == 2u) { corner = vec2f(-${CUT}, ${CUT}); } else if (vid == 3u) { corner = vec2f(${CUT}, ${CUT}); }
  let off = corner.x * major + corner.y * minor;
  o.pos = vec4f(ndc + off * 2.0 / u.viewport, 0.0, 1.0);
  var rgb = t1.xyz;
  if (u.pad0 > 0.5) { rgb = unpack4x8unorm(cols[i]).rgb; }
  o.color = vec4f(rgb, t0.w * keep);
  o.p = corner;
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let A = -dot(i.p, i.p);
  if (A < -${CUT2}) { discard; }
  let a = i.color.a;
  if (a > 1.0) { let u = ${CORE_U}; let r = ${CORE_R}; return vec4f(i.color.rgb, exp(-r * r)); }
  return vec4f(i.color.rgb, exp(A) * a);
}
`;
// 【追加 0.12021】色を作る計算の段 (1 ガウス = 1 回)。係数の並びは詰めたバイトの並びのまま読む
const shWgsl = (deg: number) => /* wgsl */ `
struct E { eye: vec3f, count: u32 };
@group(0) @binding(0) var<uniform> e: E;
@group(0) @binding(1) var<storage, read> sp: array<vec4f>;
@group(0) @binding(2) var<storage, read> shb: array<u32>;
@group(0) @binding(3) var<storage, read_write> cols: array<u32>;
var<private> first: u32;
fn sh(k: u32) -> f32 { let b = first + k; return (f32((shb[b >> 2u] >> ((b & 3u) * 8u)) & 255u) - 128.0) * (2.0 / 127.0); }
@compute @workgroup_size(256) fn cs(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= e.count) { return; }
  first = i * ${3 * shBasis(deg).length}u;
  var rgb = sp[i * 4u + 1u].xyz;
  var d = sp[i * 4u].xyz - e.eye;
  let l = length(d);
  if (l > 1e-12) { d = d / l; }
  let x = d.x; let y = d.y; let z = d.z;
${SH_SUM(deg, 'vec3f')}
  cols[i] = pack4x8unorm(vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), 1.0));
}
`;
type Gpu = { [k: string]: any };   // eslint-disable-line @typescript-eslint/no-explicit-any
const BUF = { COPY_DST: 0x8, UNIFORM: 0x40, STORAGE: 0x80 };

// WebGPU で 3D Gaussian Splatting を描く描き手を作る (点をストレージのバッファーに置き、奥から手前の順に半透明の楕円を重ねる)。WebGPU が使えなければ null
async function webgpuRenderer(): Promise<GsRenderer | null> {
  const nav = navigator as unknown as { gpu?: Gpu };
  if (!nav.gpu) return null;
  const adapter = await nav.gpu.requestAdapter();
  if (!adapter) return null;
  const device: Gpu = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 1 << 30), maxBufferSize: Math.min(adapter.limits.maxBufferSize, 1 << 30) } });
  let lost = false;
  device.lost?.then(() => { lost = true; });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('webgpu') as unknown as Gpu | null;
  if (!ctx) return null;
  const format = nav.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const module = device.createShaderModule({ code: WGSL });
  const info = await module.getCompilationInfo?.();
  if (info?.messages?.some((m: Gpu) => m.type === 'error')) throw new Error('WGSL: ' + info.messages.map((m: Gpu) => m.message).join(' / '));
  const blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };
  const pipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format, blend }] },
    primitive: { topology: 'triangle-strip' },
  });
  const ub = device.createBuffer({ size: 160, usage: BUF.UNIFORM | BUF.COPY_DST });
  let sb: Gpu | null = null, ob: Gpu | null = null, cb: Gpu | null = null, bind: Gpu | null = null, count = 0, ordered = 0, useCol = false;
  const mk = (data: ArrayBufferView): Gpu => {   // データを GPU のバッファーに置く
    const b = device.createBuffer({ size: Math.max(16, (data.byteLength + 3) & ~3), usage: BUF.STORAGE | BUF.COPY_DST });
    device.queue.writeBuffer(b, 0, data.buffer, data.byteOffset, data.byteLength);
    return b;
  };
  let shPipe: Gpu | null = null, shb: Gpu | null = null, eb: Gpu | null = null, shBind: Gpu | null = null, shEye = '';
  return {
    kind: 'webgpu', canvas,
    setSh(sh, deg) {   // 高次の係数を装置に載せ、色を作る段を用意する
      if (!sb || !count || Math.ceil(count / 256) > GS_WORKGROUPS) return false;
      const whole = sh.byteLength & ~3, tail = new Uint8Array(4);   // 送る長さは 4 の倍数だけ
      tail.set(sh.subarray(whole));
      shb?.destroy(); cb?.destroy(); eb?.destroy();
      shb = device.createBuffer({ size: whole + 4, usage: BUF.STORAGE | BUF.COPY_DST });
      device.queue.writeBuffer(shb, 0, sh.buffer, sh.byteOffset, whole);
      device.queue.writeBuffer(shb, whole, tail);
      cb = device.createBuffer({ size: Math.max(16, count * 4), usage: BUF.STORAGE | BUF.COPY_DST });
      eb = device.createBuffer({ size: 16, usage: BUF.UNIFORM | BUF.COPY_DST });
      shPipe = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: shWgsl(deg) }), entryPoint: 'cs' } });
      shBind = device.createBindGroup({ layout: shPipe!.getBindGroupLayout(0), entries: [eb, sb, shb, cb].map((buffer, binding) => ({ binding, resource: { buffer } })) });
      shEye = ''; useCol = true; bind = null;
      return true;
    },
    setSplats(data) { sb?.destroy(); sb = mk(data); count = data.length / 16; bind = null; },   // ガウスの値を装置に載せる
    setOrder(idx) { ob?.destroy(); ob = mk(idx); ordered = idx.length; bind = null; },   // 描く順を入れる
    setColors(rgba) { useCol = !!rgba && rgba.length > 0; if (useCol && rgba) { cb?.destroy(); cb = mk(rgba); bind = null; } },   // 色を替える (null なら元の色)
    draw(cam) {   // 今の見方で描く
      if (lost) throw new Error('WebGPU の装置が失われました');
      if (canvas.width !== cam.w) canvas.width = cam.w;
      if (canvas.height !== cam.h) canvas.height = cam.h;
      const ud = new Float32Array(40);
      ud.set(cam.view, 0); ud.set(cam.proj, 16);
      ud.set([cam.w, cam.h, cam.fx, cam.fy, cam.near, useCol ? 1 : 0, cam.aa ? 1 : 0, 0], 32);
      device.queue.writeBuffer(ub, 0, ud);
      const enc = device.createCommandEncoder();
      if (shPipe && cam.eye.join() !== shEye) {   // 【追加 0.12021】目が動いたコマは、描く前に色を作る
        shEye = cam.eye.join();
        const eu = new Float32Array(4);
        eu.set(cam.eye); new Uint32Array(eu.buffer)[3] = count;
        device.queue.writeBuffer(eb, 0, eu);
        const cp = enc.beginComputePass();
        cp.setPipeline(shPipe);
        cp.setBindGroup(0, shBind);
        cp.dispatchWorkgroups(Math.ceil(count / 256));
        cp.end();
      }
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), clearValue: { r: cam.bg[0], g: cam.bg[1], b: cam.bg[2], a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
      const n = Math.min(count, ordered);
      if (n && sb && ob) {
        cb ??= mk(new Uint8Array(16));
        bind ??= device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: { buffer: sb } }, { binding: 2, resource: { buffer: ob } }, { binding: 3, resource: { buffer: cb } }] });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bind);
        pass.draw(4, n);
      }
      pass.end();
      device.queue.submit([enc.finish()]);
    },
    dispose() { shb?.destroy(); eb?.destroy(); sb?.destroy(); ob?.destroy(); cb?.destroy(); ub.destroy(); try { ctx.unconfigure?.(); } catch { /* 無視 */ } device.destroy?.(); },   // WebGPU の物を放す
  };
}

// ---- canvas (GPU を使わない予備) ----
const CANVAS_MAX = GS_CANVAS_SPLATS;   // 1 コマに描く楕円の数の上限 (これより多いときは並びの中の every 個おきに間引く)
/* GPU を使わない描き手 (一覧の縮小画像も使う) */
export function canvasRenderer(project: GsProject): GsRenderer | null {
  const canvas = document.createElement('canvas');
  const c2 = canvas.getContext('2d', { alpha: false });
  if (!c2) return null;
  let total = 0;
  return {
    kind: 'canvas', canvas,
    setSplats(data) { total = data.length / 16; },   // ガウスの数を控える
    setOrder() { /* 並びは部品の中 (gs_project が読む) */ },   // 何もしない
    setColors() { /* 色も部品の中 (gs_project が作る) */ },   // 何もしない
    setSh() { return true; },   // 【追加 0.12021】gs_project が目の位置ごとに作る
    draw(cam) {   // 部品が求めた楕円を 1 つずつ塗る
      if (canvas.width !== cam.w) canvas.width = cam.w;
      if (canvas.height !== cam.h) canvas.height = cam.h;
      c2.setTransform(1, 0, 0, 1, 0, 0);
      c2.fillStyle = 'rgb(' + Math.round(cam.bg[0] * 255) + ',' + Math.round(cam.bg[1] * 255) + ',' + Math.round(cam.bg[2] * 255) + ')';
      c2.fillRect(0, 0, cam.w, cam.h);
      const every = Math.max(1, Math.ceil(total / CANVAS_MAX));
      const p = project(cam, every, CANVAS_MAX);
      for (let i = 0; i + 10 <= p.length; i += 10) {
        // 単位の円 (半径 1.7 ≒ exp(-A) が 0.06 の所) を、長軸・短軸の向きの楕円に写して塗る。間引いた分だけ濃くする
        c2.setTransform(p[i + 2] / 2, p[i + 3] / 2, p[i + 4] / 2, p[i + 5] / 2, p[i], p[i + 1]);
        c2.globalAlpha = Math.min(1, p[i + 9] * 0.85 * (every > 1 ? Math.min(3, Math.sqrt(every)) : 1));
        c2.fillStyle = 'rgb(' + ((p[i + 6] * 255) | 0) + ',' + ((p[i + 7] * 255) | 0) + ',' + ((p[i + 8] * 255) | 0) + ')';
        c2.beginPath();
        c2.arc(0, 0, 1.7, 0, Math.PI * 2);
        c2.fill();
      }
      c2.globalAlpha = 1;
      c2.setTransform(1, 0, 0, 1, 0, 0);
    },
    dispose() { canvas.width = canvas.height = 0; },   // 画面の置き場を放す
  };
}

/* 設定「図面の描き方」に従って描き手を作る (使えない物は飛ばす)。canvas は必ず作れる */
export async function makeGsRenderer(project: GsProject, skip: GsKind[] = []): Promise<GsRenderer> {
  const want = DrawEngine.current;
  const order: GsKind[] = want === 'canvas' ? ['canvas'] : want === 'webgl2' ? ['webgl2', 'canvas'] : ['webgpu', 'webgl2', 'canvas'];
  for (const k of order) {
    if (skip.includes(k)) continue;
    try {
      const r = k === 'webgpu' ? await webgpuRenderer() : k === 'webgl2' ? webgl2Renderer() : canvasRenderer(project);
      if (r) return r;
    } catch (e) { console.debug('3DGS の描き手 ' + k + ' を使えない', e); }
  }
  return canvasRenderer(project)!;
}
