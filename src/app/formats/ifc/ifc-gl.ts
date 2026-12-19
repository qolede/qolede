// =================================================================================================
// 【追加 0.590】IFC の形状の 3D (IfcGl)。操作は Gl3d (点群や J-LandXML の 3D) と同じで、描く中身だけが違う:
//   ・物の色で塗る (半透明は後から重ねる)。後から少しずつ足せる (大きなモデルは読めた分から見える)。
//   ・選んだ物を光らせる (物の通し番号を見出しの R8 テクスチャで引くので、物がいくつあっても描く回数は増えない)。隠れていても薄く透けて見える。
//   ・クリックした所の物を返す (通し番号を色にして裏で描き、1 画素読む)。
//   ・【追加 0.2062】3D メッシュ (glTF・OBJ) の貼る画像 (テクスチャー)。uv と tex を持つ束は、その画像の色 × 頂点の色で塗る
//     (画像がまだ届いていない間は頂点の色だけ)。画像の向きは glTF の決まり (v が 0 で画像の上の行)。
//   ・【追加 0.2661】断面: X・Y・高さのどれかの向きの面で切り、片側を描かない (切った所の奥の面は断面の色で塗る)。
//     上の操作の帯の欄で向き・位置・どちら側を残すかを選ぶ。クリックで物を選ぶときも、切って消した側の物は選ばない
//   ・【追加 0.11101】物を隠す: 物ごとの印 (見出しの R8 テクスチャー) を「選んだ = 1」「隠した = 2」のビットにし、隠した物の頂点は
//     画面の外へ出して描かない (描く回数・バッファーは変えない)。クリックでも選ばない。帯の「隠す」「選んだ物だけ」「全部出す」
// =================================================================================================
import { compileGlProgram, Gl3d, mat4LookAt, mat4MulF32, mat4Perspective, type Scene } from '../landxml/landxml-gl';
import { IFC_VERTEX_BYTES, type IfcBatch } from './ifc-geom';
import { IFC_GLASS_SORT_PIECES } from '../../../common/limits';   // 【追加 0.787】

const SEL_W = 4096;
const SEL = 1, HID = 2;   // 【追加 0.11101】物ごとの印のビット (選んだ・隠した)
const VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNor;
layout(location = 2) in vec4 aCol;
layout(location = 3) in float aOrd;
layout(location = 4) in vec2 aUv;
uniform mat4 uM;
uniform highp sampler2D uSel;
out vec3 vN;
out vec4 vC;
out vec2 vUv;
out vec3 vP;
flat out float vS;
void main() {
  int e = int(aOrd);
  vP = aPos;
  int f = int(texelFetch(uSel, ivec2(e & ${SEL_W - 1}, e >> 12), 0).r * 255.0 + 0.5);   // 【変更 0.11101】印のビット (1 選んだ・2 隠した)
  vS = float(f & 1);
  if ((f & 2) != 0) { vN = vec3(0.0); vC = vec4(0.0); vUv = vec2(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }   // 隠した物は画面の外へ (三角形ごと省かれる)
  vN = aNor;
  vC = aCol;
  vUv = aUv;
  gl_Position = uM * vec4(aPos, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vN;
in vec4 vC;
in vec2 vUv;
in vec3 vP;
flat in float vS;
uniform vec4 uClip;   // 断面: 残す側は dot(位置, xyz) <= w。xyz が 0 なら切らない
uniform float uXray;
uniform sampler2D uTex;
uniform float uUseTex;
uniform float uCut;
out vec4 o;
void main() {
  if (dot(uClip.xyz, uClip.xyz) > 0.0 && dot(vP, uClip.xyz) > uClip.w) discard;
  if (uXray > 0.5) {
    if (vS < 0.5) discard;
    o = vec4(1.0, 0.55, 0.1, 0.3);
    return;
  }
  vec3 base = vC.rgb;
  if (uUseTex > 0.5) {
    vec4 t = texture(uTex, vUv);
    if (uCut > 0.5 && t.a < 0.5) discard;
    base *= t.rgb;
  }
  float l = length(vN);
  vec3 n = l > 1e-6 ? vN / l : vec3(0.0, 0.0, 1.0);
  float s = 0.58 + 0.27 * abs(dot(n, normalize(vec3(-0.5, 0.5, 0.75)))) + 0.15 * abs(n.x);
  vec3 c = base * s;
  if (vS > 0.5) c = mix(c, vec3(1.0, 0.55, 0.1), 0.7);
  if (dot(uClip.xyz, uClip.xyz) > 0.0 && !gl_FrontFacing) c = mix(base, vec3(0.75, 0.2, 0.2), 0.55) * 0.8;   // 切り口から見える奥の面
  o = vec4(c, vS > 0.5 ? max(vC.a, 0.85) : vC.a);
}`;
const VSP = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 3) in float aOrd;
uniform mat4 uM;
uniform highp sampler2D uSel;
flat out vec4 vC;
out vec3 vP;
void main() {
  vP = aPos;
  int s = int(aOrd);
  int f = int(texelFetch(uSel, ivec2(s & ${SEL_W - 1}, s >> 12), 0).r * 255.0 + 0.5);
  if ((f & 2) != 0) { vC = vec4(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }   // 【追加 0.11101】隠した物は選ばない
  int e = s + 1;
  vC = vec4(float(e & 255), float((e >> 8) & 255), float((e >> 16) & 255), 255.0) / 255.0;
  gl_Position = uM * vec4(aPos, 1.0);
}`;
const FSP = `#version 300 es
precision highp float;
flat in vec4 vC;
in vec3 vP;
uniform vec4 uClip;
out vec4 o;
void main() {
  if (dot(uClip.xyz, uClip.xyz) > 0.0 && dot(vP, uClip.xyz) > uClip.w) discard;
  o = vC;
}`;

type Part = { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; ib: WebGLBuffer | null; n: number; ub?: WebGLBuffer | null; tex?: number };
/** 【追加 0.787】半透明のバッチの中の 1 つの物の三角形の範囲 (索引の start から n 個) と、その重心 */
export type GlassPiece = { part: Part; start: number; n: number; c: [number, number, number] };

/**
 * 【追加 0.787】半透明のバッチを、物の通し番号 (頂点の 28 バイト目) が続く三角形の並びごとに分け、範囲と重心を返す。
 * 1 つの物の三角形はバッチの中で続いて書かれる (formats/ifc/ifc-geom の addElement)
 */
export function glassPieces(part: Part, data: ArrayBuffer, idx: Uint32Array): GlassPiece[] {
  const f = new Float32Array(data), stride = IFC_VERTEX_BYTES / 4;
  const out: GlassPiece[] = [];
  let cur: GlassPiece | null = null, ord = NaN, sx = 0, sy = 0, sz = 0, cnt = 0;
  const close = () => { if (cur && cnt) { cur.c = [sx / cnt, sy / cnt, sz / cnt]; out.push(cur); } };
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const o = f[idx[t] * stride + 7];
    if (!cur || o !== ord) { close(); cur = { part, start: t, n: 0, c: [0, 0, 0] }; ord = o; sx = sy = sz = 0; cnt = 0; }
    for (let k = 0; k < 3; k++) { const v = idx[t + k] * stride; sx += f[v]; sy += f[v + 1]; sz += f[v + 2]; cnt++; }
    cur.n += 3;
  }
  close();
  return out;
}
/** 【追加 0.787】目からの距離が遠い順に並べる (半透明の面は奥から描く) */
export function sortGlass<T extends { c: [number, number, number] }>(pieces: T[], eye: [number, number, number]): T[] {
  // 片の中心から目までの距離の 2 乗
  const d = (p: T) => (p.c[0] - eye[0]) ** 2 + (p.c[1] - eye[1]) ** 2 + (p.c[2] - eye[2]) ** 2;
  return pieces.map(p => [d(p), p] as [number, T]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
}

// IFC の形状を WebGL で出す 3D (半透明の面は奥から、選んだ物の色付け、切断面)
export class IfcGl extends Gl3d {
  prog: WebGLProgram | null = null;
  progP: WebGLProgram | null = null;
  glass: Part[] = [];
  declare parts: Part[];   // 【追加 0.2062】Gl3d の parts に、貼る画像の uv のバッファーと番号を足した形
  // 【追加 0.787】半透明の面を奥から描くための、物ごとの範囲 (多すぎるときはバッチごと) と、並べたときの目の位置
  glassPieces: GlassPiece[] = [];
  glassOrder: GlassPiece[] = [];
  glassEye = '';
  selTex: WebGLTexture | null = null;
  /** 物ごとの印 (通し番号の順)。ビット 1 = 選んだ、2 = 隠した (【変更 0.11101】0.11100 までは選んだ物だけ 255) */
  selData = new Uint8Array(SEL_W);
  /** 【追加 0.11101】物の数 (通し番号の上限 + 1)。「選んだ物だけ」で残りを隠すのに使う */
  nOrd = 0;
  /** 【追加 0.11101】隠した物が変わったとき (木の目の印を直す) */
  onVis: (() => void) | null = null;
  visEls: { hide: HTMLButtonElement; only: HTMLButtonElement; all: HTMLButtonElement } | null = null;
  visPanel: HTMLElement | null = null;
  fbo: WebGLFramebuffer | null = null;
  fboTex: WebGLTexture | null = null;
  fboDepth: WebGLRenderbuffer | null = null;
  fboW = 0; fboH = 0;
  bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  touched = false;      // 利用者が動かした後は、読み足しても向きを戻さない
  hasSel = false;
  onPick: ((ord: number) => void) | null = null;
  // 【追加 0.2062】貼る画像 (番号は束の tex)。cut は透明な所を描かない
  texs: { t: WebGLTexture; cut: boolean }[] = [];
  /** 【追加 0.2661】断面: 軸 (-1 なし・0 X・1 Y・2 高さ)、位置 (範囲の中の割合 0〜1)、flip は残す側を逆に (ふつうは小さい側を残す) */
  cut = { axis: -1, at: 0.5, flip: false };
  cutPanel: HTMLElement | null = null;
  private downAt: [number, number] | null = null;
  // 3D の表示を作る (形が来るまでは空の場面)
  constructor(view: HTMLElement, info: HTMLElement) {
    const scene: Scene = { org: [0, 0], zBase: 0, tins: [], zr: [0, 1], box: { w: 1, h: 1, z0: 0, z1: 1, x0: 0, y0: 0 }, lines: [], cg: [], zone: null, datum: '', csText: '' };
    super(view, scene, info);
    this.canvas.setAttribute('aria-label', 'IFC の形状の 3D');
    this.vex = 1;
    const gl = this.gl;
    if (!gl || !this.ok) return;
    try {
      this.prog = compileGlProgram(gl, VS, FS);
      this.progP = compileGlProgram(gl, VSP, FSP);
    } catch (e) { this.err = (e as Error).message; return; }
    this.selTex = gl.createTexture();
    this.allocSel();
    // 断面の欄は、上の操作の帯 (.ifc-bar) の終わりに置く (3D の下の端は表示の操作の欄が重なるため)。帯が無ければ 3D の左下
    this.cutPanel = this.makeCutPanel();
    const bar = view.parentElement?.parentElement?.querySelector(':scope > .ifc-bar');
    (bar || view).appendChild(this.cutPanel);
    this.visPanel = this.makeVisPanel();   // 【追加 0.11101】隠す・選んだ物だけ・全部出す (断面の欄の前)
    this.cutPanel.before(this.visPanel);
    const c = this.canvas;
    c.addEventListener('wheel', () => { this.touched = true; }, { passive: true });
    c.addEventListener('pointerdown', e => { this.touched = true; this.downAt = e.button === 0 && !e.shiftKey ? [e.clientX, e.clientY] : null; });
    c.addEventListener('pointerup', e => {
      const d = this.downAt;
      this.downAt = null;
      if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4 || !this.onPick) return;
      const r = c.getBoundingClientRect();
      this.onPick(this.pick(e.clientX - r.left, e.clientY - r.top));
    });
  }
  get ready() { return this.ok && !!this.prog && !!this.progP; }
  private allocSel() {
    const gl = this.gl as WebGL2RenderingContext;
    gl.bindTexture(gl.TEXTURE_2D, this.selTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SEL_W, this.selData.length / SEL_W, 0, gl.RED, gl.UNSIGNED_BYTE, this.selData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  /** 物の数が増えても選択の見出しに入るようにする */
  reserve(nElems: number) {
    if (nElems > this.nOrd) this.nOrd = nElems;   // 【追加 0.11101】
    if (nElems <= this.selData.length || !this.gl) return;
    const h = Math.ceil(Math.max(nElems, this.selData.length * 2) / SEL_W);
    const x = new Uint8Array(h * SEL_W);
    x.set(this.selData);
    this.selData = x;
    this.allocSel();
  }
  // Worker から届いた三角形のまとまりを GPU に送る
  addBatch(b: IfcBatch) {
    const gl = this.gl;
    if (!gl || !this.ready) return;
    const vao = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, b.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, IFC_VERTEX_BYTES, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, IFC_VERTEX_BYTES, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, IFC_VERTEX_BYTES, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, IFC_VERTEX_BYTES, 28);
    let ub: WebGLBuffer | null = null;
    if (b.uv && typeof b.tex === 'number') {   // 【追加 0.2062】テクスチャーの座標は別のバッファー
      ub = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ub);
      gl.bufferData(gl.ARRAY_BUFFER, b.uv, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, b.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const part: Part = { vao, vb, ib, n: b.idx.length, ...(ub ? { ub, tex: b.tex } : {}) };
    (b.alpha ? this.glass : this.parts).push(part);
    if (b.alpha) {   // 【追加 0.787】
      const ps = glassPieces(part, b.data, b.idx);
      if (this.glassPieces.length + ps.length <= IFC_GLASS_SORT_PIECES) this.glassPieces.push(...ps);
      else {   // 多すぎるときはバッチを 1 つの塊として並べる (重心はバッチ全体)
        const all = ps.length ? ps : [];
        const n = all.reduce((s, p) => s + p.n, 0) || 1;
        const c: [number, number, number] = [0, 0, 0];
        for (const p of all) for (let k = 0; k < 3; k++) c[k] += p.c[k] * p.n / n;
        this.glassPieces.push({ part, start: 0, n: b.idx.length, c });
      }
      this.glassEye = '';
    }
    this.schedule();
  }
  /**
   * 【追加 0.2062】i 番の貼る画像を GPU に渡す。src の大きさは呼び手が MAX_TEXTURE_SIZE 以下にする。
   * 縮めて見たときのちらつきを抑えるため段々の縮小 (mipmap) を作る。wrap は端の扱い (横・縦。WebGL の REPEAT・CLAMP_TO_EDGE・MIRRORED_REPEAT の数)
   */
  setTexture(i: number, src: TexImageSource, wrap: [number, number], cut: boolean) {
    const gl = this.gl;
    if (!gl || !this.ready || !(i >= 0)) return;
    const t = gl.createTexture();
    if (!t) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);   // 色は sRGB のまま (頂点の色と同じく直さずに掛ける)
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    // 繰り返しの仕方 (端で止める・鏡で返す、それ以外は繰り返す)
    const w = (v: number) => v === gl.CLAMP_TO_EDGE || v === gl.MIRRORED_REPEAT ? v : gl.REPEAT;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w(wrap[0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w(wrap[1]));
    gl.activeTexture(gl.TEXTURE0);
    const old = this.texs[i];
    if (old) gl.deleteTexture(old.t);
    this.texs[i] = { t, cut };
    this.schedule();
  }
  /** 【追加 0.2062】GPU が受け取れる画像の一辺の画素の上限 (WebGL が使えなければ 0) */
  get maxTextureSize(): number { const gl = this.gl; return gl && this.ready ? gl.getParameter(gl.MAX_TEXTURE_SIZE) as number : 0; }
  addLine(d: Float32Array) {
    const gl = this.gl;
    if (!gl || !this.ready) return;
    const vao = gl.createVertexArray(), vb = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.progF as WebGLProgram, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.lines.push({ vao, vb, n: d.length / 3, name: '' });
    for (let i = 0; i < d.length; i += 3) this.grow(d[i], d[i + 1], d[i + 2], d[i], d[i + 1], d[i + 2]);
    this.schedule();
  }
  /** 範囲を広げる */
  grow(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const b = this.bounds;
    if (x0 < b[0]) b[0] = x0; if (y0 < b[1]) b[1] = y0; if (z0 < b[2]) b[2] = z0;
    if (x1 > b[3]) b[3] = x1; if (y1 > b[4]) b[4] = y1; if (z1 > b[5]) b[5] = z1;
  }
  /** 範囲を確かめて、まだ触っていなければ全体が入る向きにする */
  refit() {
    const b = this.bounds;
    if (!(b[3] >= b[0])) return;
    const s = this.scene.box;
    s.x0 = b[0]; s.y0 = b[1]; s.w = b[3] - b[0]; s.h = b[4] - b[1]; s.z0 = b[2]; s.z1 = b[5];
    this.radius = Math.max(1e-3, Math.hypot(s.w, s.h, s.z1 - s.z0) / 2);
    this.syncCutPanel();   // 【追加 0.2661】範囲が広がると断面の位置の値も変わる
    if (!this.touched) { this.fit(); this.dist *= this.wide(); } else this.schedule();
  }
  // Gl3d の距離は横長の枠の決め方。3 つに分けた縦長の枠では左右が切れるので、その分だけ離れる
  private wide() { return Math.max(1, this.H / Math.max(1, this.W)); }
  /** 選んだ物を光らせる (物の通し番号) */
  setSelected(ords: number[]) {
    const gl = this.gl;
    if (!gl || !this.ready) return;
    const d = this.selData;
    for (let i = 0; i < d.length; i++) d[i] &= ~SEL;
    for (const o of ords) if (o >= 0 && o < d.length) d[o] |= SEL;
    this.hasSel = ords.length > 0;
    this.upload();
    this.syncVisPanel();
  }
  /** 【追加 0.11101】印を GPU に送り直して描く */
  private upload() {
    const gl = this.gl;
    if (!gl || !this.ready) return;
    gl.bindTexture(gl.TEXTURE_2D, this.selTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SEL_W, this.selData.length / SEL_W, gl.RED, gl.UNSIGNED_BYTE, this.selData);
    this.schedule();
  }
  /** 【追加 0.11101】物を隠す・出す (通し番号) */
  setHidden(ords: Iterable<number>, hide: boolean) {
    const d = this.selData;
    for (const o of ords) if (o >= 0 && o < d.length) d[o] = hide ? d[o] | HID : d[o] & ~HID;
    this.visChanged();
  }
  /** 【追加 0.11101】隠した物か */
  isHidden(o: number) { return o >= 0 && o < this.selData.length && (this.selData[o] & HID) !== 0; }
  /** 【追加 0.11101】隠した物の数 */
  hiddenCount() { let n = 0; const d = this.selData; for (let i = 0; i < this.nOrd && i < d.length; i++) if (d[i] & HID) n++; return n; }
  /** 【追加 0.11101】選んだ物を隠す */
  hideSelected() { const d = this.selData; for (let i = 0; i < d.length; i++) if (d[i] & SEL) d[i] |= HID; this.visChanged(); }
  /** 【追加 0.11101】選んだ物だけを出し、ほかは隠す (選んだ物が無ければ何もしない) */
  showOnlySelected() {
    if (!this.hasSel) return;
    const d = this.selData;
    for (let i = 0; i < d.length; i++) d[i] = d[i] & SEL ? d[i] & ~HID : d[i] | HID;
    this.visChanged();
  }
  /** 【追加 0.11101】隠した物を全部出す */
  showAll() { const d = this.selData; for (let i = 0; i < d.length; i++) d[i] &= ~HID; this.visChanged(); }
  private visChanged() { this.upload(); this.syncVisPanel(); this.onVis?.(); }
  // 【追加 0.11101】隠す・選んだ物だけ・全部出すのボタン
  private makeVisPanel(): HTMLElement {
    const box = document.createElement('span');
    box.className = 'ifc-vis';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '表示する物');
    const b = (t: string, title: string, fn: () => void) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.title = title; x.addEventListener('click', fn); box.appendChild(x); return x; };
    const hide = b('隠す', '選んだ物を隠す (木の行の ● を押しても隠せる)', () => this.hideSelected());
    const only = b('選んだ物だけ', '選んだ物だけを出し、ほかを隠す', () => this.showOnlySelected());
    const all = b('全部出す', '隠した物を全部出す', () => this.showAll());
    this.visEls = { hide, only, all };
    this.syncVisPanel();
    return box;
  }
  private syncVisPanel() {
    const e = this.visEls;
    if (!e) return;
    e.hide.disabled = e.only.disabled = !this.hasSel;
    const n = this.hiddenCount();
    e.all.disabled = n === 0;
    e.all.textContent = n ? '全部出す (' + n.toLocaleString('ja-JP') + ' 物を隠し中)' : '全部出す';
  }
  /** 範囲が画面に入るところまで寄る */
  focus(box: number[]) {
    this.target = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2];
    this.dist = Math.max(this.radius * 0.02, Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]) * 1.4 * this.wide());
    this.schedule();
  }
  private matrix(w: number, h: number) {
    const near = Math.max(this.dist - this.radius * 1.6, this.dist * 0.01), far = this.dist + this.radius * 3;
    return mat4MulF32(mat4Perspective(Math.PI / 4, w / h, near, far), mat4LookAt(this.eye(), this.target, [0, 0, 1]));
  }
  /** 【追加 0.2661】断面の面 (残す側は dot(位置, n) <= d)。切っていない・範囲がまだ無いときは null */
  cutPlane(): [number, number, number, number] | null {
    const a = this.cut.axis, b = this.bounds;
    if (a < 0 || a > 2 || !(b[a + 3] >= b[a])) return null;
    const v = b[a] + (b[a + 3] - b[a]) * Math.min(1, Math.max(0, this.cut.at));
    const n: [number, number, number, number] = [0, 0, 0, v];
    n[a] = 1;
    return this.cut.flip ? [-n[0], -n[1], -n[2], -v] : n;
  }
  /** 【追加 0.2661】断面の位置 (モデルの座標)。切っていなければ NaN */
  cutValue(): number {
    const p = this.cutPlane();
    return p ? (this.cut.flip ? -p[3] : p[3]) : NaN;
  }
  /** 断面の向き・位置・残す側を変える */
  setCut(c: Partial<IfcGl['cut']>) {
    Object.assign(this.cut, c);
    this.syncCutPanel();
    this.schedule();
  }
  private setClip(prog: WebGLProgram) {
    const gl = this.gl as WebGL2RenderingContext, p = this.cutPlane();
    gl.uniform4f(gl.getUniformLocation(prog, 'uClip'), p ? p[0] : 0, p ? p[1] : 0, p ? p[2] : 0, p ? p[3] : 0);
  }
  // 断面の欄: 向き (なし・X・Y・高さ)・位置 (つまみ)・残す側 (反転)・位置の値
  private makeCutPanel(): HTMLElement {
    const box = document.createElement('div');
    box.className = 'ifc-cut';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '断面');
    const stop = (el: HTMLElement) => el.addEventListener('keydown', e => e.stopPropagation());   // 矢印でファイルが動かないように
    const sel = document.createElement('select');
    sel.title = '断面: 切る向き (切った片側を描かない)';
    sel.setAttribute('aria-label', '断面の向き');
    for (const [v, t] of [['-1', '断面なし'], ['2', '断面 高さ'], ['0', '断面 X'], ['1', '断面 Y']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
    const at = document.createElement('input');
    at.type = 'range'; at.min = '0'; at.max = '1000'; at.value = '500';
    at.title = '断面の位置'; at.setAttribute('aria-label', '断面の位置');
    const flip = document.createElement('button');
    flip.type = 'button'; flip.textContent = '反転';
    flip.title = '残す側を逆にする (高さなら、下を残す ↔ 上を残す)';
    const val = document.createElement('span');
    val.className = 'ifc-cut-val';
    stop(sel); stop(at); stop(flip);
    sel.addEventListener('change', () => this.setCut({ axis: Number(sel.value) }));
    at.addEventListener('input', () => this.setCut({ at: Number(at.value) / 1000 }));
    flip.addEventListener('click', () => this.setCut({ flip: !this.cut.flip }));
    box.append(sel, at, flip, val);
    this.cutEls = { sel, at, flip, val };
    this.syncCutPanel();
    return box;
  }
  private cutEls: { sel: HTMLSelectElement; at: HTMLInputElement; flip: HTMLButtonElement; val: HTMLElement } | null = null;
  private syncCutPanel() {
    const e = this.cutEls;
    if (!e) return;
    const on = this.cut.axis >= 0;
    e.sel.value = String(this.cut.axis);
    e.at.value = String(Math.round(this.cut.at * 1000));
    e.at.hidden = e.flip.hidden = e.val.hidden = !on;
    e.flip.setAttribute('aria-pressed', String(this.cut.flip));
    const v = this.cutValue();
    // 位置はモデルの端からの距離で出す (読み込みで原点を寄せることがあり、座標そのものは図面の値と合わないため)
    const d = on && Number.isFinite(v) ? v - this.bounds[this.cut.axis] : NaN;
    e.val.textContent = Number.isFinite(d) ? ['X', 'Y', '高さ'][this.cut.axis] + ': ' + (this.cut.axis === 2 ? '下端' : '端') + 'から ' +
      d.toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + (this.cut.flip ? ' より先を表示' : ' までを表示') : '';
  }
  override draw() {
    const gl = this.gl, prog = this.prog, progF = this.progF;
    if (!gl || !prog || !progF) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.W * dpr)), h = Math.max(1, Math.round(this.H * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const c = this.bgColor();
    gl.clearColor(c[0], c[1], c[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const m = this.matrix(w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.useProgram(prog);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    gl.uniformMatrix4fv(u('uM'), false, m);
    gl.uniform1f(u('uXray'), 0);
    this.setClip(prog);   // 【追加 0.2661】
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.selTex);
    gl.uniform1i(u('uSel'), 0);
    // 【変更 0.2062】貼る画像のある束は、その画像を 1 番に結んで描く (画像がまだ無い束・透かしで描くときは頂点の色だけ)
    gl.uniform1i(u('uTex'), 1);
    const uUse = u('uUseTex'), uCut = u('uCut');
    let texOn = false;
    const texFor = (p: Part, xray: boolean) => {
      const tx = !xray && p.tex !== undefined ? this.texs[p.tex] : undefined;
      if (tx) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tx.t); gl.activeTexture(gl.TEXTURE0); gl.uniform1f(uCut, tx.cut ? 1 : 0); }
      if (!!tx !== texOn) { texOn = !!tx; gl.uniform1f(uUse, texOn ? 1 : 0); }
    };
    gl.uniform1f(uUse, 0);
    const each = (list: Part[], xray = false) => { for (const p of list) { texFor(p, xray); gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0); } };
    // 【変更 0.787】半透明の面は、目から遠い物から描く (目が動いたら並べ直す)。0.766 までは読んだ順に描き、奥の面が手前の面の色を
    // 弱めて、前後が色から読み取れなかった (0.680 のレビューの IFC 半透明描画順)。物の中の三角形どうしの順は今までどおり
    const eachGlass = () => {
      const e = this.eye(), key = e.join(',');
      if (key !== this.glassEye) { this.glassOrder = sortGlass(this.glassPieces, e as [number, number, number]); this.glassEye = key; }
      let vao: WebGLVertexArrayObject | null = null;
      for (const p of this.glassOrder) {
        if (p.part.vao !== vao) { vao = p.part.vao; texFor(p.part, false); gl.bindVertexArray(vao); }
        gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, p.start * 4);
      }
    };
    each(this.parts);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    eachGlass();
    if (this.hasSel) {   // 隠れている所も透かして見せる
      gl.depthFunc(gl.ALWAYS);
      gl.uniform1f(u('uXray'), 1);
      each(this.parts, true);
      eachGlass();
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    if (this.lines.length) {   // 線形は面に隠れても見えるように手前へ
      gl.depthFunc(gl.ALWAYS);
      gl.useProgram(progF);
      const uf = (n: string) => gl.getUniformLocation(progF, n);
      gl.uniformMatrix4fv(uf('uM'), false, m);
      gl.uniform1f(uf('uVex'), 1);
      gl.uniform4f(uf('uCol'), 1.0, 0.45, 0.05, 1);
      gl.uniform1f(uf('uPt'), 1);
      for (const l of this.lines) { gl.bindVertexArray(l.vao); gl.drawArrays(gl.LINE_STRIP, 0, l.n); }
    }
    gl.bindVertexArray(null);
  }
  /** 画面の座標 (CSS の画素) にある物の通し番号。何も無ければ -1 */
  pick(x: number, y: number) {
    const gl = this.gl, prog = this.progP;
    if (!gl || !prog) return -1;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.W * dpr)), h = Math.max(1, Math.round(this.H * dpr));
    if (!this.fbo || this.fboW !== w || this.fboH !== h) {
      if (!this.fbo) { this.fbo = gl.createFramebuffer(); this.fboTex = gl.createTexture(); this.fboDepth = gl.createRenderbuffer(); }
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.fboDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.fboDepth);
      this.fboW = w; this.fboH = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uM'), false, this.matrix(w, h));
    this.setClip(prog);   // 【追加 0.2661】切って消した側の物は選ばない
    gl.activeTexture(gl.TEXTURE0);   // 【追加 0.11101】隠した物は選ばない
    gl.bindTexture(gl.TEXTURE_2D, this.selTex);
    gl.uniform1i(gl.getUniformLocation(prog, 'uSel'), 0);
    for (const p of [...this.parts, ...this.glass]) { gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0); }
    gl.bindVertexArray(null);
    const px = new Uint8Array(4);
    gl.readPixels(Math.round(x * dpr), h - 1 - Math.round(y * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.schedule();
    return (px[0] | px[1] << 8 | px[2] << 16) - 1;
  }
  override dispose() {
    this.cutPanel?.remove();   // 【追加 0.2661】
    this.visPanel?.remove();   // 【追加 0.11101】
    const gl = this.gl;
    if (gl) {
      for (const p of this.glass) { gl.deleteBuffer(p.vb); gl.deleteBuffer(p.ib); gl.deleteVertexArray(p.vao); }
      for (const p of [...this.parts, ...this.glass]) if (p.ub) gl.deleteBuffer(p.ub);   // 【追加 0.2062】
      for (const x of this.texs) if (x) gl.deleteTexture(x.t);
      this.texs = [];
      if (this.prog) gl.deleteProgram(this.prog);
      if (this.progP) gl.deleteProgram(this.progP);
      if (this.selTex) gl.deleteTexture(this.selTex);
      if (this.fbo) { gl.deleteFramebuffer(this.fbo); gl.deleteTexture(this.fboTex); gl.deleteRenderbuffer(this.fboDepth); }
    }
    super.dispose();
  }
}
