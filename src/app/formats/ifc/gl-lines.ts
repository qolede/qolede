// =================================================================================================
// 【追加 0.10812】WebGL2 の太い線 (線分を画面の四角形にして描く)。WebGL の線 (gl.LINES) は太さ 1 しか確かでないので、
// 線分 1 本を 4 頂点の帯 (TRIANGLE_STRIP) にし、画面の上で線の向きに直交する向きへ幅の半分ずつ広げる (線分ごとに 1 つの描き方の実体)。
// 3D の断面の切り口の線 (0.10812)・物の縁の線 (0.10813) が使う。2D の図面の再生器 (描画スレッド) と同じやり方。
//   線分の並び: 1 本 10 個の数 (始点 x y z・通し番号・面の番号, 終点 x y z・通し番号・面の番号) = mesh_cut.rs の切り口の線の並び。
//   通し番号の物を隠したら描かない (物ごとの印のテクスチャー uSel のビット 2)。面の番号 pl の面では切らず、ほかの面の外は描かない
//   (切り口の線はその面の上にあるので、その面で切ると半分消える)。pl が負なら全部の面で切る。
// =================================================================================================
import { compileGlProgram } from '../../../common/gl-common';   // 【変更 0.10814】

export const MAX_CLIPS = 6;
const SEL_W = 4096;
const VS = `#version 300 es
layout(location = 0) in vec3 aA;
layout(location = 1) in float aOrd;
layout(location = 2) in float aPl;
layout(location = 3) in vec3 aB;
uniform mat4 uM;
uniform vec2 uRes;
uniform float uW;
uniform highp sampler2D uSel;
out vec3 vP;
flat out float vPl;
flat out float vS;
void main() {
  int e = int(aOrd);
  int f = e >= 0 ? int(texelFetch(uSel, ivec2(e & ${SEL_W - 1}, e >> 12), 0).r * 255.0 + 0.5) : 0;
  vPl = aPl;
  vS = float(f & 1);
  int id = gl_VertexID;
  float end = float(id & 1), side = (id >> 1) == 0 ? -1.0 : 1.0;
  vP = mix(aA, aB, end);
  vec4 pa = uM * vec4(aA, 1.0), pb = uM * vec4(aB, 1.0);
  if ((f & 2) != 0 || pa.w <= 0.0 || pb.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 sa = pa.xy / pa.w * uRes, sb = pb.xy / pb.w * uRes;
  vec2 d = sb - sa;
  float l = length(d);
  vec2 dir = l > 1e-6 ? d / l : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  vec4 p = end > 0.5 ? pb : pa;
  p.xy += n * side * uW / uRes * p.w;
  gl_Position = p;
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vP;
flat in float vPl;
flat in float vS;
uniform vec4 uClips[${MAX_CLIPS}];
uniform int uNC;
uniform vec4 uCol;
uniform vec4 uSelCol;
out vec4 o;
void main() {
  for (int i = 0; i < ${MAX_CLIPS}; i++) {
    if (i >= uNC) break;
    if (float(i) == vPl) continue;
    if (dot(vP, uClips[i].xyz) > uClips[i].w) discard;
  }
  o = vS > 0.5 ? uSelCol : uCol;
}`;

type LineSet = { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; n: number };   // GPU に載せた線の組

/** 太い線の束 (線分の並びを何組でも持つ)。描くのは draw */
export class GlLines {
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  sets: LineSet[] = [];
  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = compileGlProgram(gl, VS, FS);
  }
  /** 線分の並び (1 本 10 個の数) を足す */
  add(d: Float32Array): LineSet | null {
    const gl = this.gl, n = Math.floor(d.length / 10);
    if (!n) return null;
    const vao = gl.createVertexArray(), vb = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, d.subarray(0, n * 10), gl.STATIC_DRAW);
    const at = (loc: number, size: number, off: number) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 40, off); gl.vertexAttribDivisor(loc, 1); };   // 線ごとの値を頂点の属性に結び付ける
    at(0, 3, 0); at(1, 1, 12); at(2, 1, 16); at(3, 3, 20);
    gl.bindVertexArray(null);
    const s = { vao, vb, n };
    this.sets.push(s);
    return s;
  }
  /** 全部捨てる */
  clear() {
    const gl = this.gl;
    for (const s of this.sets) { gl.deleteBuffer(s.vb); gl.deleteVertexArray(s.vao); }
    this.sets = [];
  }
  get count() { return this.sets.reduce((a, s) => a + s.n, 0); }   // 線の点の数の合計
  /** 描く。m は場面の行列、res は描く欄の画素 (幅・高さ)、w は線の太さ (画素)、clips は切る面 (残す側は n·x <= d)、selTex は物ごとの印 */
  draw(m: Float32Array, res: [number, number], w: number, col: [number, number, number, number], selCol: [number, number, number, number], clips: number[][], selTex: WebGLTexture | null, sets = this.sets) {
    if (!sets.length) return;
    const gl = this.gl, p = this.prog;
    gl.useProgram(p);
    const u = (n: string) => gl.getUniformLocation(p, n);   // シェーダーの uniform の場所
    gl.uniformMatrix4fv(u('uM'), false, m);
    gl.uniform2f(u('uRes'), res[0], res[1]);
    gl.uniform1f(u('uW'), w);
    gl.uniform4f(u('uCol'), col[0], col[1], col[2], col[3]);
    gl.uniform4f(u('uSelCol'), selCol[0], selCol[1], selCol[2], selCol[3]);
    setClipUniforms(gl, p, clips);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, selTex);
    gl.uniform1i(u('uSel'), 0);
    for (const s of sets) { gl.bindVertexArray(s.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n); }
    gl.bindVertexArray(null);
  }
  dispose() { this.clear(); this.gl.deleteProgram(this.prog); }   // 線と WebGL の物を放す
}

/** 切る面の uniform (uClips・uNC) を入れる */
export function setClipUniforms(gl: WebGL2RenderingContext, prog: WebGLProgram, clips: number[][]) {
  const n = Math.min(MAX_CLIPS, clips.length);
  const a = new Float32Array(MAX_CLIPS * 4);
  for (let i = 0; i < n; i++) a.set(clips[i].slice(0, 4), i * 4);
  gl.uniform4fv(gl.getUniformLocation(prog, 'uClips'), a);
  gl.uniform1i(gl.getUniformLocation(prog, 'uNC'), n);
}
