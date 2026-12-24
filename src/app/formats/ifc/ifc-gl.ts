// =================================================================================================
// 【追加 0.590】IFC の形状の 3D (IfcGl)。操作は Gl3d (点群や J-LandXML の 3D) と同じで、描く中身だけが違う:
//   ・物の色で塗る (半透明は後から重ねる)。後から少しずつ足せる (大きなモデルは読めた分から見える)。
//   ・選んだ物を光らせる (物の通し番号を見出しの R8 テクスチャで引くので、物がいくつあっても描く回数は増えない)。隠れていても薄く透けて見える。
//   ・クリックした所の物を返す (通し番号を色にして裏で描き、1 画素読む)。
//   ・【追加 0.2062】3D メッシュ (glTF・OBJ) の貼る画像 (テクスチャー)。uv と tex を持つ束は、その画像の色 × 頂点の色で塗る
//     (画像がまだ届いていない間は頂点の色だけ)。画像の向きは glTF の決まり (v が 0 で画像の上の行)。
//   ・【追加 0.2661】断面: X・Y・高さのどれかの向きの面で切り、片側を描かない (切った所の奥の面は断面の色で塗る)。
//     上の操作の帯の欄で向き・位置・どちら側を残すかを選ぶ。クリックで物を選ぶときも、切って消した側の物は選ばない
//   ・【追加 0.10811】物を隠す: 物ごとの印 (見出しの R8 テクスチャー) を「選んだ = 1」「隠した = 2」のビットにし、隠した物の頂点は
//     画面の外へ出して描かない (描く回数・バッファーは変えない)。クリックでも選ばない。帯の「隠す」「選んだ物だけ」「全部出す」
//   ・【追加 0.10812】断面を作り直した: 切る面は 6 つまで (uClips。残す側は n·x <= d)。向きは X・Y・高さ・押した面 (3D で面を押すと、
//     その面の向きで切る)・箱 (X・Y・高さの始めと終わりの 6 面)。切り口のふた (物の色を暗くして斜線) と切り口の線 (太い線) は、
//     計算の Worker (formats/ifc/mesh-tools、芯は rust/kernels の mesh_cut.rs) が三角形の写しから作る。閉じていない形はふたを作らず線だけ。
//     面を動かしている間も頼むが、Worker が前の答えを返すまでは最後の頼みだけを残す
//   ・【追加 0.10813】物の縁の線: 束を渡すときに同じ Worker が折れ目 (面の向きが 30 度より大きく変わる辺) と開いた縁を線分にして返し、
//     太さ 1 画素の線で面の上に描く。平らな面を割った三角形の辺・なめらかな曲面の細かい辺は描かない。帯の「縁の線」で消せる
//   ・【追加 0.10814】見方: 正射影 (遠近なし)・決まった向き (上・下・前・後・左・右・等角)・ホイールでカーソルの所へ寄る・
//     ドラッグで押した所 (光線が当たった面の点) を中心に回す。真上・真下まで回せる (Gl3d は 0.05〜1.5 の仰ぎ)
//   ・【追加 0.10815】断面「階」: 階 (IfcBuildingStorey) の床から階の高さの 4 割で水平に切り、その階より下も省いて、上から正射影で見る (平面図)。
//     断面「測点」: 線形 (IfcAlignment の線) の始点から水平の長さで測った所で、線の向きに直交する鉛直な面で切り、線の向きに正射影で見る (横断図)
// =================================================================================================
import { Gl3d, type Scene } from '../landxml/landxml-gl';
import { compileGlProgram, mat4LookAt, mat4MulF32, mat4Ortho, mat4Perspective } from '../../../common/gl-common';   // 【変更 0.10814】
import { IFC_VERTEX_BYTES, type IfcBatch } from './ifc-geom';
import { IFC_GLASS_SORT_PIECES, MESH_EDGE_SEGS } from '../../../common/limits';   // 【追加 0.787】【変更 0.10813】縁の線の上限
import { GlLines, MAX_CLIPS, setClipUniforms } from './gl-lines';   // 【追加 0.10812】
import { MeshTools, type CutResult } from './mesh-tools';   // 【追加 0.10812】

const SEL_W = 4096;
const EDGE_COS = Math.cos(Math.PI / 6);   // 【追加 0.10813】縁の線にする折れ角 (30 度)
const SEL = 1, HID = 2;   // 【追加 0.10811】物ごとの印のビット (選んだ・隠した)
// 【追加 0.10814】見方: 仰ぎの限り (真上・真下の少し手前。真上ちょうどでは画面の上の向きが決まらない) と決まった向き (yaw・pitch)
const PITCH_MAX = Math.PI / 2 - 1e-3;
const VIEWS: Record<string, [number, number]> = { top: [0, PITCH_MAX], bottom: [0, -PITCH_MAX], front: [0, 0], back: [Math.PI, 0], right: [Math.PI / 2, 0], left: [-Math.PI / 2, 0], iso: [Math.PI / 4, Math.atan(1 / Math.SQRT2)] };
const v3n = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };   // 長さを 1 にしたベクトル (長さ 0 はそのまま)
const v3x = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];   // 外積
/** v を単位の向き k の周りに角 a だけ回す (Rodrigues) */
function v3rot(v: number[], k: number[], a: number): number[] {
  const c = Math.cos(a), s = Math.sin(a), d = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - c), x = v3x(k, v);
  return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d];
}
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
  int f = int(texelFetch(uSel, ivec2(e & ${SEL_W - 1}, e >> 12), 0).r * 255.0 + 0.5);   // 【変更 0.10811】印のビット (1 選んだ・2 隠した)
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
uniform vec4 uClips[${MAX_CLIPS}];   // 【変更 0.10812】断面の面 (uNC 個。残す側は dot(位置, xyz) <= w)。0.10811 までは 1 つの uClip
uniform int uNC;
uniform float uXray;
uniform sampler2D uTex;
uniform float uUseTex;
uniform float uCut;
out vec4 o;
void main() {
  for (int i = 0; i < ${MAX_CLIPS}; i++) { if (i >= uNC) break; if (dot(vP, uClips[i].xyz) > uClips[i].w) discard; }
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
  if (uNC > 0 && !gl_FrontFacing) c = mix(base, vec3(0.75, 0.2, 0.2), 0.55) * 0.8;   // 切り口から見える奥の面 (ふたの無い開いた形)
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
  if ((f & 2) != 0) { vC = vec4(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }   // 【追加 0.10811】隠した物は選ばない
  int e = s + 1;
  vC = vec4(float(e & 255), float((e >> 8) & 255), float((e >> 16) & 255), 255.0) / 255.0;
  gl_Position = uM * vec4(aPos, 1.0);
}`;
const FSP = `#version 300 es
precision highp float;
flat in vec4 vC;
in vec3 vP;
uniform vec4 uClips[${MAX_CLIPS}];
uniform int uNC;
out vec4 o;
void main() {
  for (int i = 0; i < ${MAX_CLIPS}; i++) { if (i >= uNC) break; if (dot(vP, uClips[i].xyz) > uClips[i].w) discard; }
  o = vC;
}`;
// 【追加 0.10812】切り口のふた: 頂点は位置・通し番号・面の番号と物の色。自分の面では切らず (面の上にあるので)、ほかの面の外は描かない。
//   色は物の色を暗くして、画面に 8 画素おきの斜線
const VSC = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aOrd;
layout(location = 2) in float aPl;
layout(location = 3) in vec4 aCol;
uniform mat4 uM;
uniform highp sampler2D uSel;
out vec3 vP;
flat out vec4 vC;
flat out float vPl;
flat out float vS;
void main() {
  int e = int(aOrd);
  int f = int(texelFetch(uSel, ivec2(e & ${SEL_W - 1}, e >> 12), 0).r * 255.0 + 0.5);
  vP = aPos; vC = aCol; vPl = aPl; vS = float(f & 1);
  gl_Position = (f & 2) != 0 ? vec4(2.0, 2.0, 2.0, 1.0) : uM * vec4(aPos, 1.0);
}`;
const FSC = `#version 300 es
precision highp float;
in vec3 vP;
flat in vec4 vC;
flat in float vPl;
flat in float vS;
uniform vec4 uClips[${MAX_CLIPS}];
uniform int uNC;
out vec4 o;
void main() {
  for (int i = 0; i < ${MAX_CLIPS}; i++) { if (i >= uNC) break; if (float(i) == vPl) continue; if (dot(vP, uClips[i].xyz) > uClips[i].w) discard; }
  vec3 c = vC.rgb * 0.62 + 0.08;
  if (mod(gl_FragCoord.x + gl_FragCoord.y, 8.0) < 1.25) c *= 0.55;
  if (vS > 0.5) c = mix(c, vec3(1.0, 0.55, 0.1), 0.6);
  o = vec4(c, 1.0);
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
  const close = () => { if (cur && cnt) { cur.c = [sx / cnt, sy / cnt, sz / cnt]; out.push(cur); } };   // まとまりの中心を決めて並びに入れる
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
  /** 物ごとの印 (通し番号の順)。ビット 1 = 選んだ、2 = 隠した (【変更 0.10811】0.11100 までは選んだ物だけ 255) */
  selData = new Uint8Array(SEL_W);
  /** 【追加 0.10811】物の数 (通し番号の上限 + 1)。「選んだ物だけ」で残りを隠すのに使う */
  nOrd = 0;
  /** 【追加 0.10811】隠した物が変わったとき (木の目の印を直す) */
  onVis: (() => void) | null = null;
  visEls: { hide: HTMLButtonElement; only: HTMLButtonElement; all: HTMLButtonElement; edge: HTMLInputElement; edgeL: HTMLLabelElement } | null = null;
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
  /**
   * 【追加 0.2661】断面: 軸 (-1 なし・0 X・1 Y・2 高さ・【追加 0.10812】3 押した面・4 箱)、位置 (範囲の中の割合 0〜1)、
   * flip は残す側を逆に (ふつうは小さい側を残す)。face は押した面 (法線は目の側・押した点)、box は箱の X・Y・高さの始めと終わり (割合)、
   * caps は切り口のふたを作るか
   */
  cut = { axis: -1, at: 0.5, flip: false, face: null as { n: number[]; p: number[] } | null, box: [0, 1, 0, 1, 0, 1], caps: true, pick: 0 };
  /** 【追加 0.10815】階 (床と次の階の床の高さ。見る側が入れる)・線形の線 (addLine で受けた点の並び) */
  storeys: { name: string; z0: number; z1: number }[] = [];
  aligns: Float32Array[] = [];
  /** 【追加 0.10812】次に 3D を押したら、その面で切る */
  awaitFace = false;
  /** 【追加 0.10812】選んだ物の範囲 (箱で切るときに使う。見る側が入れる) */
  selBox: (() => number[] | null) | null = null;
  tools: MeshTools | null = null;
  progC: WebGLProgram | null = null;
  lineGl: GlLines | null = null;
  capPart: { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; cb: WebGLBuffer | null; n: number } | null = null;
  cutLines: ReturnType<GlLines['add']> = null;
  /** 【追加 0.10813】物の縁の線 (束ごと)・描くか・上限を超えて作らなかったか */
  edgeSets: NonNullable<ReturnType<GlLines['add']>>[] = [];
  edgesOn = true;
  edgesFull = false;
  /** 【追加 0.10814】正射影・回す中心 (押した所の面の点)・見方の欄 */
  ortho = false;
  pivot: number[] | null = null;
  private pivotSeq = 0;
  camEls: { sel: HTMLSelectElement; ortho: HTMLInputElement } | null = null;
  camPanel: HTMLElement | null = null;
  private cutTimer = 0;
  private cutNote = '';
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
      this.progC = compileGlProgram(gl, VSC, FSC);   // 【追加 0.10812】
      this.lineGl = new GlLines(gl);
    } catch (e) { this.err = (e as Error).message; return; }
    this.selTex = gl.createTexture();
    this.allocSel();
    // 断面の欄は、上の操作の帯 (.ifc-bar) の終わりに置く (3D の下の端は表示の操作の欄が重なるため)。帯が無ければ 3D の左下
    this.cutPanel = this.makeCutPanel();
    const bar = view.parentElement?.parentElement?.querySelector(':scope > .ifc-bar');
    (bar || view).appendChild(this.cutPanel);
    this.visPanel = this.makeVisPanel();   // 【追加 0.10811】隠す・選んだ物だけ・全部出す (断面の欄の前)
    this.cutPanel.before(this.visPanel);
    this.camPanel = this.makeCamPanel();   // 【追加 0.10814】見方 (隠すの欄の前)
    this.visPanel.before(this.camPanel);
    const c = this.canvas;
    c.addEventListener('wheel', () => { this.touched = true; }, { passive: true });
    c.addEventListener('pointerdown', e => {
      this.touched = true;
      this.downAt = e.button === 0 && !e.shiftKey ? [e.clientX, e.clientY] : null;
      if (this.downAt && !this.awaitFace) { const r = c.getBoundingClientRect(); void this.pivotAt(e.clientX - r.left, e.clientY - r.top); }   // 【追加 0.10814】
    });
    c.addEventListener('pointerup', e => {
      const d = this.downAt;
      this.downAt = null;
      if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4) return;
      const r = c.getBoundingClientRect();
      if (this.awaitFace) { void this.faceAt(e.clientX - r.left, e.clientY - r.top); return; }   // 【追加 0.10812】押した面で切る
      if (!this.onPick) return;
      this.onPick(this.pick(e.clientX - r.left, e.clientY - r.top));
    });
  }
  get ready() { return this.ok && !!this.prog && !!this.progP; }   // 描く用意ができているか
  private allocSel() {   // 選びの印の表 (テクスチャー) を作る
    const gl = this.gl as WebGL2RenderingContext;
    gl.bindTexture(gl.TEXTURE_2D, this.selTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SEL_W, this.selData.length / SEL_W, 0, gl.RED, gl.UNSIGNED_BYTE, this.selData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  /** 物の数が増えても選択の見出しに入るようにする */
  reserve(nElems: number) {
    if (nElems > this.nOrd) this.nOrd = nElems;   // 【追加 0.10811】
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
    // 【追加 0.10812】断面のふた・線・押した面のために、三角形の写しを計算の Worker へ (Worker は初めの束で起こす)
    if (!this.tools) {
      this.tools = new MeshTools();
      this.tools.onEdges = (_k, l) => this.addEdges(l);   // 【追加 0.10813】
    }
    this.tools.add(b.data, b.idx, this.edgesFull ? undefined : EDGE_COS);
    if (this.cut.axis >= 0) this.requestCut();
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
  addLine(d: Float32Array) {   // 線の集まりを足す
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
    if (d.length >= 6) { this.aligns.push(d); this.syncCutPanel(); }   // 【追加 0.10815】測点で切るために持つ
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
    this.syncCutPanel();   // 【追加 0.10812】「選んだ物の範囲」のボタン
  }
  /** 【追加 0.10811】印を GPU に送り直して描く */
  private upload() {
    const gl = this.gl;
    if (!gl || !this.ready) return;
    gl.bindTexture(gl.TEXTURE_2D, this.selTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SEL_W, this.selData.length / SEL_W, gl.RED, gl.UNSIGNED_BYTE, this.selData);
    this.schedule();
  }
  /** 【追加 0.10811】物を隠す・出す (通し番号) */
  setHidden(ords: Iterable<number>, hide: boolean) {
    const d = this.selData;
    for (const o of ords) if (o >= 0 && o < d.length) d[o] = hide ? d[o] | HID : d[o] & ~HID;
    this.visChanged();
  }
  /** 【追加 0.10811】隠した物か */
  isHidden(o: number) { return o >= 0 && o < this.selData.length && (this.selData[o] & HID) !== 0; }
  /** 【追加 0.10811】隠した物の数 */
  hiddenCount() { let n = 0; const d = this.selData; for (let i = 0; i < this.nOrd && i < d.length; i++) if (d[i] & HID) n++; return n; }
  /** 【追加 0.10811】選んだ物を隠す */
  hideSelected() { const d = this.selData; for (let i = 0; i < d.length; i++) if (d[i] & SEL) d[i] |= HID; this.visChanged(); }
  /** 【追加 0.10811】選んだ物だけを出し、ほかは隠す (選んだ物が無ければ何もしない) */
  showOnlySelected() {
    if (!this.hasSel) return;
    const d = this.selData;
    for (let i = 0; i < d.length; i++) d[i] = d[i] & SEL ? d[i] & ~HID : d[i] | HID;
    this.visChanged();
  }
  /** 【追加 0.10811】隠した物を全部出す */
  showAll() { const d = this.selData; for (let i = 0; i < d.length; i++) d[i] &= ~HID; this.visChanged(); }
  private visChanged() { this.upload(); this.syncVisPanel(); this.onVis?.(); if (this.cut.axis >= 0) this.requestCut(); }
  // 【追加 0.10811】隠す・選んだ物だけ・全部出すのボタン
  private makeVisPanel(): HTMLElement {
    const box = document.createElement('span');
    box.className = 'ifc-vis';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '表示する物');
    const b = (t: string, title: string, fn: () => void) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.title = title; x.addEventListener('click', fn); box.appendChild(x); return x; };   // 道具のボタンを 1 つ作る
    const hide = b('隠す', '選んだ物を隠す (木の行の ● を押しても隠せる)', () => this.hideSelected());
    const only = b('選んだ物だけ', '選んだ物だけを出し、ほかを隠す', () => this.showOnlySelected());
    const all = b('全部出す', '隠した物を全部出す', () => this.showAll());
    // 【追加 0.10813】縁の線
    const edgeL = document.createElement('label');
    const edge = document.createElement('input');
    edge.type = 'checkbox'; edge.checked = this.edgesOn;
    edge.addEventListener('change', () => this.setEdges(edge.checked));
    edgeL.title = '物の縁 (面の折れ目と開いた縁) を線で描く';
    edgeL.append(edge, '縁の線');
    box.appendChild(edgeL);
    this.visEls = { hide, only, all, edge, edgeL };
    this.syncVisPanel();
    return box;
  }
  private syncVisPanel() {   // 表示・非表示の欄を今の状態に合わせる
    const e = this.visEls;
    if (!e) return;
    e.hide.disabled = e.only.disabled = !this.hasSel;
    const n = this.hiddenCount();
    e.all.disabled = n === 0;
    e.all.textContent = n ? '全部出す (' + n.toLocaleString('ja-JP') + ' 物を隠し中)' : '全部出す';
    e.edge.checked = this.edgesOn;
    e.edgeL.title = '物の縁 (面の折れ目と開いた縁) を線で描く' + (this.edgesFull ? '。形が多いので、後から読んだ物には縁の線を作っていません' : '');
  }
  /** 範囲が画面に入るところまで寄る */
  focus(box: number[]) {
    this.target = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2];
    this.dist = Math.max(this.radius * 0.02, Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]) * 1.4 * this.wide());
    this.schedule();
  }
  private matrix(w: number, h: number) {   // 見る向きと投影を合わせた行列
    const far = this.dist + this.radius * 3;
    const lookAt = mat4LookAt(this.eye(), this.target, [0, 0, 1]);
    if (this.ortho) return mat4MulF32(mat4Ortho(this.dist * Math.tan(Math.PI / 8), w / h, this.dist - this.radius * 3, far), lookAt);   // 【追加 0.10814】
    const near = Math.max(this.dist - this.radius * 1.6, this.dist * 0.01);
    return mat4MulF32(mat4Perspective(Math.PI / 4, w / h, near, far), lookAt);
  }
  /** 【追加 0.10814】画面の向き (目→注目点 f・右 r・上 u) */
  private basis() {
    const e = this.eye(), t = this.target;
    const f = v3n([t[0] - e[0], t[1] - e[1], t[2] - e[2]]), r = v3n(v3x(f, [0, 0, 1])), u = v3x(r, f);
    return { e, f, r, u };
  }
  /** 【追加 0.10814】画面の点を、注目点を通り画面に平行な面の上の点にする (カーソルの所へ寄るときの中心) */
  private focalAt(x: number, y: number): number[] {
    const { r, u } = this.basis(), t = this.target;
    const k = this.dist * Math.tan(Math.PI / 8), asp = this.W / Math.max(1, this.H);
    const nx = (2 * x / Math.max(1, this.W) - 1) * k * asp, ny = (1 - 2 * y / Math.max(1, this.H)) * k;
    return [t[0] + r[0] * nx + u[0] * ny, t[1] + r[1] * nx + u[1] * ny, t[2] + r[2] * nx + u[2] * ny];
  }
  /** 【追加 0.10814】ホイール: カーソルの下の点が画面の同じ所に残るように寄る・離れる */
  override zoomAt(f: number, x: number, y: number) {
    const p = this.focalAt(x, y), d0 = this.dist;
    this.zoomBy(f);
    const k = this.dist / d0;
    this.target = [p[0] + (this.target[0] - p[0]) * k, p[1] + (this.target[1] - p[1]) * k, p[2] + (this.target[2] - p[2]) * k];
    this.touched = true;
    this.schedule();
  }
  /** 【追加 0.10814】ドラッグで回す。押した所に面があればその点を中心に (目と注目点をいっしょに回す)、無ければ注目点の周り */
  override orbit(dYaw: number, dPitch: number) {
    const p0 = this.pitch, p1 = Math.min(PITCH_MAX, Math.max(-PITCH_MAX, p0 + dPitch)), c = this.pivot;
    if (c) {
      let v = [this.target[0] - c[0], this.target[1] - c[1], this.target[2] - c[2]];
      v = v3rot(v, [0, 0, 1], dYaw);
      this.yaw += dYaw;
      if (p1 !== p0) v = v3rot(v, this.basis().r, -(p1 - p0));   // 仰ぎを上げる = 右の向きの周りに負の向きに回す
      this.target = [c[0] + v[0], c[1] + v[1], c[2] + v[2]];
    } else this.yaw += dYaw;
    this.pitch = p1;
    this.schedule();
  }
  /** 【追加 0.10814】決まった向きから見る (全体が入るように寄り直す)。等角は右前の上から */
  setView(v: string) {
    const a = VIEWS[v];
    if (!a) return;
    this.fit();
    this.dist *= this.wide();
    this.yaw = a[0];
    this.pitch = a[1];
    this.pivot = null;
    this.touched = true;
    this.schedule();
  }
  /** 【追加 0.10814】正射影にするか */
  setOrtho(on: boolean) {
    this.ortho = on;
    if (this.camEls) this.camEls.ortho.checked = on;
    this.schedule();
  }
  /** 【追加 0.10814】回す中心を、押した所の面の点にする (当たらなければ注目点の周り) */
  private async pivotAt(x: number, y: number) {
    const t = this.tools;
    this.pivot = null;
    if (!t?.ok) return;
    const { o, dir } = this.rayAt(x, y);
    const seq = ++this.pivotSeq;
    const hit = await t.ray(o, dir, this.clipPlanes(), this.selData);
    if (seq === this.pivotSeq) this.pivot = hit ? hit.p : null;
  }
  /** 【追加 0.10814】見方の欄: 向き・正射影 */
  private makeCamPanel(): HTMLElement {
    const box = document.createElement('span');
    box.className = 'ifc-cam';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '見方');
    const sel = document.createElement('select');
    sel.title = '決まった向きから見る (全体が入るように寄り直す)';
    sel.setAttribute('aria-label', '見る向き');
    for (const [v, t] of [['', '向き'], ['top', '上'], ['front', '前'], ['right', '右'], ['back', '後'], ['left', '左'], ['bottom', '下'], ['iso', '等角']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
    sel.addEventListener('change', () => { if (sel.value) this.setView(sel.value); sel.value = ''; });
    sel.addEventListener('keydown', e => e.stopPropagation());   // 矢印でファイルが動かないように
    const l = document.createElement('label');
    const ortho = document.createElement('input');
    ortho.type = 'checkbox'; ortho.checked = this.ortho;
    ortho.addEventListener('change', () => this.setOrtho(ortho.checked));
    l.title = '正射影 (遠近を付けない。平行な線は平行のまま、図面のように見える)';
    l.append(ortho, '正射影');
    box.append(sel, l);
    this.camEls = { sel, ortho };
    return box;
  }
  /** 【追加 0.2661】断面の面 (残す側は dot(位置, n) <= d)。切っていない・範囲がまだ無いときは null。【変更 0.10812】面が 2 つ以上 (箱) なら最初の面 */
  cutPlane(): [number, number, number, number] | null {
    const ps = this.clipPlanes();
    return ps.length ? ps[0] as [number, number, number, number] : null;
  }
  /** 【追加 0.10812】範囲の角を向き n に当てた最小と最大 */
  private spanOn(n: number[]): [number, number] {
    const b = this.bounds;
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 8; c++) {
      const v = (c & 1 ? b[3] : b[0]) * n[0] + (c & 2 ? b[4] : b[1]) * n[1] + (c & 4 ? b[5] : b[2]) * n[2];
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    return [lo, hi];
  }
  /** 【追加 0.10812】切る面の並び (1 つ 4 つの数 nx ny nz d、残す側は n·x <= d)。切っていなければ空 */
  clipPlanes(): number[][] {
    const a = this.cut.axis, b = this.bounds;
    if (!(b[3] >= b[0])) return [];
    const at = Math.min(1, Math.max(0, this.cut.at));
    if (a >= 0 && a <= 2) {
      const v = b[a] + (b[a + 3] - b[a]) * at;
      const n = [0, 0, 0, v];
      n[a] = 1;
      return [this.cut.flip ? [-n[0], -n[1], -n[2], -v] : n];
    }
    if (a === 3) {
      const f = this.cut.face;
      if (!f) return [];
      const [lo, hi] = this.spanOn(f.n);
      const v = lo + (hi - lo) * at;
      return [this.cut.flip ? [-f.n[0], -f.n[1], -f.n[2], -v] : [f.n[0], f.n[1], f.n[2], v]];
    }
    if (a === 5) {   // 【追加 0.10815】測点: 線の先の側を残す (線の向き t、残す側は t·x >= t·P)
      const st = this.station();
      if (!st) return [];
      const [p, t] = st;
      const v = -(t[0] * p[0] + t[1] * p[1]);
      return [this.cut.flip ? [t[0], t[1], 0, -v] : [-t[0], -t[1], 0, v]];
    }
    if (a === 6) {   // 【追加 0.10815】階: 床から高さの at の所より上と、床より 15 % 下より下を省く
      const sy = this.storeys[this.cut.pick];
      if (!sy) return [];
      const h = sy.z1 - sy.z0;
      return [[0, 0, 1, sy.z0 + h * at], [0, 0, -1, -(sy.z0 - h * 0.15)]];
    }
    if (a === 4) {
      const x = this.cut.box, out: number[][] = [];
      for (let k = 0; k < 3; k++) {
        const lo = b[k] + (b[k + 3] - b[k]) * Math.min(x[k * 2], x[k * 2 + 1]), hi = b[k] + (b[k + 3] - b[k]) * Math.max(x[k * 2], x[k * 2 + 1]);
        const n = [0, 0, 0];
        if (lo > b[k]) { n[k] = -1; out.push([...n, -lo]); }
        if (hi < b[k + 3]) { const m = [0, 0, 0]; m[k] = 1; out.push([...m, hi]); }
      }
      return out;
    }
    return [];
  }
  /** 【追加 0.10815】階の一覧を入れる (見る側が、階の物の範囲から床の高さを決めて渡す) */
  setStoreys(list: { name: string; z0: number; z1: number }[]) {
    this.storeys = list.filter(x => Number.isFinite(x.z0) && x.z1 > x.z0);
    if (this.cut.axis === 6 && !this.storeys[this.cut.pick]) this.setCut({ axis: -1 });
    this.syncCutPanel();
  }
  /** 【追加 0.10815】線形の水平の長さ (点ごとの累計) */
  private alignLen(d: Float32Array): Float64Array {
    const n = d.length / 3, c = new Float64Array(n);
    for (let i = 1; i < n; i++) c[i] = c[i - 1] + Math.hypot(d[i * 3] - d[i * 3 - 3], d[i * 3 + 1] - d[i * 3 - 2]);
    return c;
  }
  /** 【追加 0.10815】測点 (選んだ線形の at の割合の長さ) の点・水平の向き・始点からの長さ・全長 */
  station(): [number[], number[], number, number] | null {
    const d = this.aligns[this.cut.pick];
    if (!d) return null;
    const c = this.alignLen(d), n = c.length, L = c[n - 1];
    if (!(L > 0)) return null;
    const s = L * Math.min(1, Math.max(0, this.cut.at));
    let i = 1;
    while (i < n - 1 && (c[i] < s || c[i] === c[i - 1])) i++;
    while (i > 1 && c[i] === c[i - 1]) i--;   // 長さ 0 の区間は飛ばす
    const k = c[i] > c[i - 1] ? (s - c[i - 1]) / (c[i] - c[i - 1]) : 0;
    const a = i - 1;
    const p = [d[a * 3] + (d[i * 3] - d[a * 3]) * k, d[a * 3 + 1] + (d[i * 3 + 1] - d[a * 3 + 1]) * k, d[a * 3 + 2] + (d[i * 3 + 2] - d[a * 3 + 2]) * k];
    const tx = d[i * 3] - d[a * 3], ty = d[i * 3 + 1] - d[a * 3 + 1], tl = Math.hypot(tx, ty) || 1;
    return [p, [tx / tl, ty / tl], s, L];
  }
  /** 【追加 0.10815】階・測点で切ったときの見方 (階は上から、測点は線の向きに、正射影で) */
  private cutView(first: boolean) {
    const a = this.cut.axis;
    if (a === 6) {
      const sy = this.storeys[this.cut.pick], b = this.bounds;
      if (!sy || !(b[3] >= b[0])) return;
      if (first) { this.yaw = 0; this.pitch = PITCH_MAX; this.setOrtho(true); this.dist = Math.max(b[3] - b[0], b[4] - b[1]) * 0.6 / Math.tan(Math.PI / 8) * this.wide(); }
      this.target = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, sy.z0];
    } else if (a === 5) {
      const st = this.station();
      if (!st) return;
      const [p, t] = st;
      const sign = this.cut.flip ? -1 : 1;
      // 目は測点の手前 (残した側の反対) から、線の向き (反転なら逆向き) に見る
      this.yaw = Math.atan2(-t[0] * sign, t[1] * sign);
      this.pitch = 0;
      if (first) { this.setOrtho(true); this.dist = Math.min(this.radius, Math.max(this.radius * 0.02, 12)) / Math.tan(Math.PI / 8); }   // 縦の半分で 12 (道の幅が入るくらい)
      this.target = [p[0], p[1], p[2]];
    } else return;
    this.pivot = null;
    this.touched = true;
    this.schedule();
  }
  /** 【追加 0.2661】断面の位置 (モデルの座標)。切っていなければ NaN */
  cutValue(): number {
    const p = this.cutPlane();
    return p ? (this.cut.flip ? -p[3] : p[3]) : NaN;
  }
  /** 断面の向き・位置・残す側を変える */
  setCut(c: Partial<IfcGl['cut']>) {
    const prev = this.cut.axis, prevPick = this.cut.pick;
    Object.assign(this.cut, c);
    if (this.cut.axis !== 3) this.awaitFace = false;
    if (this.cut.axis === 5 || this.cut.axis === 6) this.cutView(prev !== this.cut.axis || prevPick !== this.cut.pick);   // 【追加 0.10815】
    this.syncCutPanel();
    this.requestCut();
    this.schedule();
  }
  private setClip(prog: WebGLProgram) {   // 切る面を描く部品に渡す
    setClipUniforms(this.gl as WebGL2RenderingContext, prog, this.clipPlanes());   // 【変更 0.10812】6 つまで
  }
  /** 【追加 0.10812】切り口の線とふたを計算の Worker に頼む (少し待ってまとめる) */
  requestCut() {
    clearTimeout(this.cutTimer);
    this.cutTimer = window.setTimeout(() => {
      const ps = this.clipPlanes(), t = this.tools;
      if (!ps.length || !t) { this.setCutResult(null); return; }
      t.cut(ps, this.selData, this.cut.caps, r => { if (r) this.setCutResult(r); else if (!t.ok) { this.cutNote = '切り口は作れません (' + t.broken + ')'; this.syncCutPanel(); } });
    }, 40);
  }
  /** 【追加 0.10812】切り口の線とふたを GPU に置き換える */
  private setCutResult(r: CutResult | null) {
    const gl = this.gl;
    if (!gl || !this.ready) return;
    if (this.cutLines && this.lineGl) { this.lineGl.sets = this.lineGl.sets.filter(x => x !== this.cutLines); gl.deleteBuffer(this.cutLines.vb); gl.deleteVertexArray(this.cutLines.vao); this.cutLines = null; }
    if (this.capPart) { gl.deleteBuffer(this.capPart.vb); gl.deleteBuffer(this.capPart.cb); gl.deleteVertexArray(this.capPart.vao); this.capPart = null; }
    if (r && this.clipPlanes().length) {
      this.cutLines = this.lineGl?.add(r.lines) ?? null;
      const n = Math.floor(r.caps.length / 5);
      if (n) {
        const vao = gl.createVertexArray(), vb = gl.createBuffer(), cb = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vb);
        gl.bufferData(gl.ARRAY_BUFFER, r.caps, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
        gl.bindBuffer(gl.ARRAY_BUFFER, cb);
        gl.bufferData(gl.ARRAY_BUFFER, r.cols, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        gl.bindVertexArray(null);
        this.capPart = { vao, vb, cb, n };
      }
      this.cutNote = this.tools?.full ? '形が多いので、後から読んだ物には切り口を作っていません' : '';
    }
    this.syncCutPanel();
    this.schedule();
  }
  /** 【追加 0.10813】Worker が作った縁の線を GPU に置く (上限を超えたら、それより後は作らない) */
  private addEdges(l: Float32Array) {
    if (!this.lineGl || this.edgesFull) return;
    if (this.edgeCount() + l.length / 10 > MESH_EDGE_SEGS) { this.edgesFull = true; this.syncVisPanel(); return; }
    const s = this.lineGl.add(l);
    if (!s) return;
    this.lineGl.sets = this.lineGl.sets.filter(x => x !== s);   // 切り口の線とは別に持つ
    this.edgeSets.push(s);
    this.canvas.dataset.edges = String(this.edgeCount());   // 試験が縁の線の届くのを待てるように
    if (this.edgesOn) this.schedule();
  }
  /** 【追加 0.10813】縁の線の数 */
  edgeCount() { return this.edgeSets.reduce((a, s) => a + s.n, 0); }
  /** 【追加 0.10813】縁の線を描くか */
  setEdges(on: boolean) {
    this.edgesOn = on;
    this.syncVisPanel();
    this.schedule();
  }
  /** 【追加 0.10812】切り口の線分とふたの三角形の数 (試験と知らせに) */
  cutStats() { return { lines: this.cutLines?.n ?? 0, caps: (this.capPart?.n ?? 0) / 3 }; }
  /** 【追加 0.10812】画面の点 (CSS の画素) から奥へ向かう光線 (始点と向き) */
  rayAt(x: number, y: number): { o: number[]; dir: number[] } {
    const { e, f } = this.basis(), p = this.focalAt(x, y);
    // 【変更 0.10814】正射影は、画面の点の真後ろの目の高さから画面に垂直に (目の後ろの物も拾えるよう範囲の分だけ下げる)
    if (this.ortho) { const b = this.dist + this.radius * 3; return { o: [p[0] - f[0] * b, p[1] - f[1] * b, p[2] - f[2] * b], dir: f }; }
    return { o: e, dir: v3n([p[0] - e[0], p[1] - e[1], p[2] - e[2]]) };
  }
  /** 【追加 0.10812】押した所の面 (光線が当たった一番近い三角形) で切る */
  async faceAt(x: number, y: number) {
    const t = this.tools;
    if (!t) return;
    const { o, dir } = this.rayAt(x, y);
    const hit = await t.ray(o, dir, [], this.selData);
    if (!hit) { this.cutNote = t.ok ? '面に当たりませんでした。物の上を押してください' : '面を選べません (' + t.broken + ')'; this.syncCutPanel(); return; }
    // 法線は目の側。残す側は法線の逆 (押した面の奥) で、押した面の少し奥から始める
    const [lo, hi] = this.spanOn(hit.n);
    const v = hit.p[0] * hit.n[0] + hit.p[1] * hit.n[1] + hit.p[2] * hit.n[2];
    const at = hi > lo ? (v - lo) / (hi - lo) : 0.5;
    this.awaitFace = false;
    this.cutNote = '';
    this.setCut({ axis: 3, face: { n: hit.n, p: hit.p }, at: Math.min(1, Math.max(0, at - 0.002)), flip: false });
  }
  // 断面の欄: 向き (なし・高さ・X・Y・押した面・箱)・位置 (つまみ)・残す側 (反転)・ふた・位置の値。箱は 3 つの向きの始めと終わりのつまみ
  private makeCutPanel(): HTMLElement {
    const box = document.createElement('div');
    box.className = 'ifc-cut';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '断面');
    const stop = (el: HTMLElement) => el.addEventListener('keydown', e => e.stopPropagation());   // 矢印でファイルが動かないように
    const sel = document.createElement('select');
    sel.title = '断面: 切る向き (切った片側を描かない)';
    sel.setAttribute('aria-label', '断面の向き');
    for (const [v, t] of [['-1', '断面なし'], ['2', '断面 高さ'], ['0', '断面 X'], ['1', '断面 Y'], ['3', '断面 押した面'], ['4', '断面 箱'], ['6', '断面 階'], ['5', '断面 測点']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
    // 【追加 0.10815】階・線形を選ぶ
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', '切る階・線形');
    pick.addEventListener('change', () => this.setCut({ pick: Number(pick.value) }));
    const range = (title: string, v: number) => { const r = document.createElement('input'); r.type = 'range'; r.min = '0'; r.max = '1000'; r.value = String(v); r.title = title; r.setAttribute('aria-label', title); stop(r); return r; };   // つまみ (0 〜 1000) を 1 つ作る
    const at = range('断面の位置', 500);
    const flip = document.createElement('button');
    flip.type = 'button'; flip.textContent = '反転';
    flip.title = '残す側を逆にする (高さなら、下を残す ↔ 上を残す)';
    const again = document.createElement('button');
    again.type = 'button'; again.textContent = '面を選び直す';
    again.title = '次に 3D で押した面の向きで切る';
    const capL = document.createElement('label');
    const cap = document.createElement('input');
    cap.type = 'checkbox'; cap.checked = this.cut.caps;
    capL.title = '切り口を物の色の斜線で塗る (閉じていない形は塗らず、切り口の線だけ)';
    capL.append(cap, 'ふた');
    // 箱: X・Y・高さの始めと終わり
    const boxEl = document.createElement('span');
    boxEl.className = 'ifc-cut-box';
    const bx: HTMLInputElement[] = [];
    ['X', 'Y', '高さ'].forEach((n, k) => {
      const l = document.createElement('span');
      l.textContent = n;
      const a = range('箱の ' + n + ' の始め', 0), b = range('箱の ' + n + ' の終わり', 1000);
      bx.push(a, b);
      l.append(a, b);
      boxEl.appendChild(l);
      const on = () => { const v = [...this.cut.box]; v[k * 2] = Number(a.value) / 1000; v[k * 2 + 1] = Number(b.value) / 1000; this.setCut({ box: v }); };   // つまみの値で切り抜く箱の両端を変える
      a.addEventListener('input', on); b.addEventListener('input', on);
    });
    const fromSel = document.createElement('button');
    fromSel.type = 'button'; fromSel.textContent = '選んだ物の範囲';
    fromSel.title = '選んだ物を囲む箱で切る (少し広げる)';
    boxEl.appendChild(fromSel);
    const val = document.createElement('span');
    val.className = 'ifc-cut-val';
    stop(sel); stop(flip); stop(again); stop(cap); stop(fromSel); stop(pick);
    sel.addEventListener('change', () => {
      const a = Number(sel.value);
      if (a === 3) { this.awaitFace = true; this.cutNote = ''; this.setCut({ axis: 3, face: null, flip: false }); return; }
      this.setCut({ axis: a, at: a === this.cut.axis ? this.cut.at : a === 6 ? 0.4 : 0.5, pick: a === this.cut.axis ? this.cut.pick : 0, flip: a === this.cut.axis && this.cut.flip });
    });
    at.addEventListener('input', () => this.setCut({ at: Number(at.value) / 1000 }));
    flip.addEventListener('click', () => this.setCut({ flip: !this.cut.flip }));
    again.addEventListener('click', () => { this.awaitFace = true; this.syncCutPanel(); });
    cap.addEventListener('change', () => this.setCut({ caps: cap.checked }));
    fromSel.addEventListener('click', () => {
      const s = this.selBox?.(), b = this.bounds;
      if (!s || !(b[3] >= b[0])) return;
      const v: number[] = [];
      for (let k = 0; k < 3; k++) {
        const w = b[k + 3] - b[k] || 1, m = (s[k + 3] - s[k]) * 0.05 + w * 0.002;
        v.push(Math.max(0, (s[k] - m - b[k]) / w), Math.min(1, (s[k + 3] + m - b[k]) / w));
      }
      this.setCut({ box: v });
    });
    box.append(sel, pick, at, again, boxEl, flip, capL, val);
    this.cutEls = { sel, at, flip, val, again, boxEl, bx, cap, fromSel, pick };
    this.syncCutPanel();
    return box;
  }
  private cutEls: { sel: HTMLSelectElement; at: HTMLInputElement; flip: HTMLButtonElement; val: HTMLElement; again: HTMLButtonElement; boxEl: HTMLElement; bx: HTMLInputElement[]; cap: HTMLInputElement; fromSel: HTMLButtonElement; pick: HTMLSelectElement } | null = null;
  private syncCutPanel() {   // 断面の欄を今の状態に合わせる
    const e = this.cutEls;
    if (!e) return;
    const a = this.cut.axis, on = a >= 0;
    // 【追加 0.10815】階・測点は、階・線形があるときだけ選べる
    (e.sel.querySelector('option[value="6"]') as HTMLOptionElement).hidden = !this.storeys.length;
    (e.sel.querySelector('option[value="5"]') as HTMLOptionElement).hidden = !this.aligns.length;
    e.sel.value = String(a);
    const list = a === 6 ? this.storeys.map(x => x.name) : a === 5 ? this.aligns.map((_, i) => '線形 ' + (i + 1)) : [];
    if (e.pick.options.length !== list.length || [...e.pick.options].some((o, i) => o.textContent !== list[i])) e.pick.replaceChildren(...list.map((t, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = t; return o; }));
    e.pick.hidden = list.length < (a === 6 ? 1 : 2);
    e.pick.value = String(this.cut.pick);
    e.pick.title = a === 6 ? '切る階 (その階を上から平面図のように見る)' : '切る線形';
    e.at.value = String(Math.round(this.cut.at * 1000));
    e.at.hidden = !(a >= 0 && a <= 2 || a === 3 && !!this.cut.face || a === 5 || a === 6);
    e.at.title = a === 6 ? '切る高さ (階の床から次の階の床までの割合)' : a === 5 ? '測点 (線形の始点から終点まで)' : '断面の位置';
    e.flip.hidden = !(a >= 0 && a <= 3 || a === 5) || a === 3 && !this.cut.face;
    e.again.hidden = a !== 3 || this.awaitFace;
    e.boxEl.hidden = a !== 4;
    e.fromSel.disabled = !this.hasSel;
    this.cut.box.forEach((v, i) => { e.bx[i].value = String(Math.round(v * 1000)); });
    (e.cap.parentElement as HTMLElement).hidden = !on;
    e.cap.checked = this.cut.caps;
    e.val.hidden = !on;
    e.flip.setAttribute('aria-pressed', String(this.cut.flip));
    const fmt = (d: number) => d.toLocaleString('ja-JP', { maximumFractionDigits: 3 });   // 長さを小数 3 桁までの文字に
    let t = '';
    if (a >= 0 && a <= 2) {
      const v = this.cutValue();
      // 位置はモデルの端からの距離で出す (読み込みで原点を寄せることがあり、座標そのものは図面の値と合わないため)
      const d = Number.isFinite(v) ? v - this.bounds[a] : NaN;
      if (Number.isFinite(d)) t = ['X', 'Y', '高さ'][a] + ': ' + (a === 2 ? '下端' : '端') + 'から ' + fmt(d) + (this.cut.flip ? ' より先を表示' : ' までを表示');
    } else if (a === 3) {
      const f = this.cut.face, p = this.clipPlanes()[0];
      if (this.awaitFace || !f) t = '3D で切りたい面を押してください';
      else if (p) {
        const d = (this.cut.flip ? -p[3] : p[3]) - (f.p[0] * f.n[0] + f.p[1] * f.n[1] + f.p[2] * f.n[2]);
        t = '押した面から ' + fmt(-d) + ' 奥' + (this.cut.flip ? ' より手前を表示' : ' から先を表示');
      }
    } else if (a === 6) {   // 【追加 0.10815】
      const sy = this.storeys[this.cut.pick];
      if (sy) t = sy.name + ': 床から ' + fmt((sy.z1 - sy.z0) * this.cut.at) + ' で切り、上から見る';
    } else if (a === 5) {
      const st = this.station();
      if (st) t = '測点: 始点から ' + fmt(st[2]) + ' (全長 ' + fmt(st[3]) + ')' + (this.cut.flip ? '・手前を表示' : '');
    } else if (a === 4) {
      const b = this.bounds, x = this.cut.box;
      if (b[3] >= b[0]) t = '箱 ' + [0, 1, 2].map(k => fmt((b[k + 3] - b[k]) * Math.abs(x[k * 2 + 1] - x[k * 2]))).join(' × ');
    }
    e.val.textContent = this.cutNote ? (t ? t + ' ・ ' : '') + this.cutNote : t;
  }
  override draw() {   // 3D を描く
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
    const u = (n: string) => gl.getUniformLocation(prog, n);   // シェーダーの uniform の場所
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
    const texFor = (p: Part, xray: boolean) => {   // 部分に貼る画像を選ぶ (透かしの描画では貼らない)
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
    // 【追加 0.10812】面は少し奥へずらして描き、同じ所の線 (切り口の線) が面に沈まないようにする
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    each(this.parts);
    const clips = this.clipPlanes();
    if (this.capPart && this.progC && clips.length) {   // 【追加 0.10812】切り口のふた
      const pc = this.progC;
      gl.useProgram(pc);
      gl.uniformMatrix4fv(gl.getUniformLocation(pc, 'uM'), false, m);
      setClipUniforms(gl, pc, clips);
      gl.uniform1i(gl.getUniformLocation(pc, 'uSel'), 0);
      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(this.capPart.vao);
      gl.drawArrays(gl.TRIANGLES, 0, this.capPart.n);
      gl.useProgram(prog);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    if (this.lineGl && this.edgesOn && this.edgeSets.length) {   // 【追加 0.10813】物の縁の線 (太さ 1 画素)
      this.lineGl.draw(m, [w, h], dpr, [0.18, 0.18, 0.18, 1], [0.85, 0.35, 0.05, 1], clips, this.selTex, this.edgeSets);
      gl.useProgram(prog);
    }
    if (this.lineGl && this.cutLines && clips.length) {   // 【追加 0.10812】切り口の線 (太さ 2 画素)
      this.lineGl.draw(m, [w, h], 2 * dpr, [0.08, 0.08, 0.08, 1], [0.9, 0.4, 0.05, 1], clips, this.selTex, [this.cutLines]);
      gl.useProgram(prog);
    }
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
      const uf = (n: string) => gl.getUniformLocation(progF, n);   // シェーダーの uniform の場所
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
    gl.activeTexture(gl.TEXTURE0);   // 【追加 0.10811】隠した物は選ばない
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
  override dispose() {   // 欄と WebGL の物を放す
    this.cutPanel?.remove();   // 【追加 0.2661】
    this.visPanel?.remove();   // 【追加 0.10811】
    this.camPanel?.remove();   // 【追加 0.10814】
    clearTimeout(this.cutTimer);   // 【追加 0.10812】
    this.tools?.dispose();
    this.tools = null;
    const gl = this.gl;
    if (gl) {
      for (const p of this.glass) { gl.deleteBuffer(p.vb); gl.deleteBuffer(p.ib); gl.deleteVertexArray(p.vao); }
      for (const p of [...this.parts, ...this.glass]) if (p.ub) gl.deleteBuffer(p.ub);   // 【追加 0.2062】
      for (const x of this.texs) if (x) gl.deleteTexture(x.t);
      this.texs = [];
      if (this.prog) gl.deleteProgram(this.prog);
      if (this.progP) gl.deleteProgram(this.progP);
      if (this.progC) gl.deleteProgram(this.progC);   // 【追加 0.10812】
      if (this.capPart) { gl.deleteBuffer(this.capPart.vb); gl.deleteBuffer(this.capPart.cb); gl.deleteVertexArray(this.capPart.vao); }
      for (const x of this.edgeSets) { gl.deleteBuffer(x.vb); gl.deleteVertexArray(x.vao); }
      this.edgeSets = [];
      this.lineGl?.dispose();
      if (this.selTex) gl.deleteTexture(this.selTex);
      if (this.fbo) { gl.deleteFramebuffer(this.fbo); gl.deleteTexture(this.fboTex); gl.deleteRenderbuffer(this.fboDepth); }
    }
    super.dispose();
  }
}
