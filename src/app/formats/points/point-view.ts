// =================================================================================================
// 【追加 0.503】3D 点群の表示 (PointView): WebGL2 で点を描き、回転・移動・拡大縮小ができる (作者の依頼)
//
// 読み取りと間引きは PointRead (formats/points/point-read.ts)。ここは画面の部分で、地図の背景 (国土地理院のタイル) のほかはネットに繋がない。
//   ・回転: 左ドラッグ / 1 本指ドラッグ / ← → ↑ ↓
//   ・移動: 右ドラッグ・Shift+左ドラッグ / 2 本指ドラッグ / Shift+矢印
//   ・拡大縮小: ホイール / ピンチ / + −    ・全体: 0・ダブルクリック・「全体」    ・真上: 1 (「真上」)
//   ・色: 色 (RGB)・高さ・強度・分類。点の大きさ、背景の明暗、X と Y の入れ替え (測量の X=北・Y=東)。
//   ・図は textContent と属性で作る (中身を HTML として読まない)。
// =================================================================================================
import { meshTextureFile } from '../step/mesh-side';
import { downloadBlob } from '../../../common/dispose';
import { FormatError, errorKind, failReason, failText } from '../../../common/errors';   // 【追加 0.846】
import { WheelZoomDir } from '../../base/view-prefs';   // 【追加 0.859】
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { PointRead, plyFaceCount } from './point-read';
import type { PointSet } from './point-read';
import { compileGlProgram, mat4LookAt, mat4MulF32, mat4Perspective } from '../../../common/gl-common';   // 0.484 の 3D (Gl3d) と行列・シェーダの部品を共有する【変更 0.10814】
import { PlaneCoords, zoneOfEpsg } from '../geo/plane-coords';   // 【変更 0.1513】zoneOfEpsg も (0.1512 までは point-grid の別のもの)
import { PointMap } from './point-map';
import { Busy } from '../../base/busy';   // 【追加 0.864】
import { PanelPlace } from '../../shell/panel-place';   // 【追加 0.926】
import { Reopen } from '../../shell/unsupported';   // 【追加 0.901】
import { GridView, sniffGridFile } from '../geo/grid-view';   // 【追加 0.958】
import { StepView } from '../step/step-view';   // 【追加 0.6073】面のある PLY
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { MEASURE_LABEL, MEASURE_MIN, MEASURE_POINTS, measureCsv, measureValues } from './point-measure';   // 【追加 0.1072】
import type { MeasureKind, MeasureResult } from './point-measure';
import { ProfileView, bandCsv, extractBand, shiftLine } from './point-profile';   // 【追加 0.1073】
import type { ProfilePaint } from './point-profile';
import { NO_DIFF, diffRgb, diffShownMask } from './point-compare';   // 【追加 0.1074】
import { ComparePanel } from './point-compare-panel';
import { cropKeep, epsgOf, lasBytes, pointsCsv } from './point-crop';   // 【追加 0.1076】【変更 0.9811】cropKeep
import { classBits, releasePts, withPts } from './point-wasm';   // 【追加 0.9811】
import { takeF64 } from '../../../common/wasm/kernels';   // 【追加 0.11946】
import { GRID_STAT_LABEL, cloudToGrid, gridAsc } from './point-grid';   // 【追加 0.1077】
import type { GridStat } from './point-grid';
import { autoCell } from './point-compare';
import type { GridCrs } from '../geo/grid-read';
import { EDL_FS, EDL_VS, classCounts, className, classColor, classTable, drawLegend, percentileRange, rampRgb } from './point-style';   // 【追加 0.1071】
import { GsView } from './gs-view';   // 【追加 0.11081】3D Gaussian Splatting
import { htmlButton, htmlEl } from '../../../common/text/html';   // 【変更 0.1733】htmlButton 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)

type Mode = 'rgb' | 'height' | 'inten' | 'class' | 'diff';   // 点の色の付け方
const MODE_LABEL: Record<Mode, string> = { rgb: '色 (RGB)', height: '高さ', inten: '強度', class: '分類', diff: '差 (比べた相手)' };   // 【変更 0.1074】差

// 下のシェーダーの説明 (シェーダーの中に書くと 1 つの HTML に残るので、ここに「行 … 説明」で並べる)
//   in float aDiff;  … 【追加 0.1074】比べた相手との差 (3e38 は比べられない点)
//   in float aKeep;  … 【追加 0.1076】切り出しで残した点 (0 は描かない)
//   uniform vec2 uRange;  … 【変更 0.1071】色の範囲 (高さは原点からの差、強度は 0〜1)。0.1070 までは uZ (高さの全体の範囲) だけ
//   uniform bool uHide;  … 【追加 0.1071】範囲の外の点を描かない
//   uniform vec3 uClip;  … 断面: 軸 (0 X・1 Y・2 高さ。負なら無し)・下限・上限 (原点からの差)
//   uniform sampler2D uClsTex;  … 【追加 0.1071】分類の色と表示の入り切り (256 × 1。A が 0 なら描かない)
//   uniform float uTol;  … 【追加 0.1074】差の規格値 (± の幅)
//   uniform int uDiffShow;  … 【追加 0.1074】0 すべて・1 比べられない点を隠す・2 規格値の外だけ
const VS = `#version 300 es
in vec3 aPos;
in vec3 aCol;
in float aInt;
in float aCls;
in float aDiff;
in float aKeep;
uniform mat4 uVP;
uniform float uSize;
uniform vec2 uRange;
uniform bool uHide;
uniform int uMode;
uniform bool uSwap;
uniform vec3 uClip;
uniform sampler2D uClsTex;
uniform float uTol;
uniform int uDiffShow;
out vec3 vC;
vec3 ramp(float t) {
  vec3 a = vec3(0.17, 0.25, 0.75), b = vec3(0.10, 0.70, 0.75), c = vec3(0.45, 0.85, 0.30), d = vec3(0.98, 0.85, 0.20), e = vec3(0.90, 0.20, 0.15);
  if (t < 0.25) return mix(a, b, t / 0.25);
  if (t < 0.5) return mix(b, c, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c, d, (t - 0.5) / 0.25);
  return mix(d, e, (t - 0.75) / 0.25);
}
void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
void main() {
  if (uClip.x >= -0.5) {
    float cv = uClip.x < 0.5 ? aPos.x : (uClip.x < 1.5 ? aPos.y : aPos.z);
    if (cv < uClip.y || cv > uClip.z) { hide(); return; }
  }
  if (aKeep < 0.5) { hide(); return; }
  vec4 ct = texelFetch(uClsTex, ivec2(clamp(int(aCls + 0.5), 0, 255), 0), 0);
  if (ct.a < 0.5) { hide(); return; }
  bool nod = aDiff > 1e37;
  if (uDiffShow >= 1 && nod) { hide(); return; }
  if (uDiffShow == 2 && abs(aDiff) <= uTol) { hide(); return; }
  float v = uMode == 1 ? aPos.z : aInt;
  if (uHide && (uMode == 1 || uMode == 2) && (v < uRange.x || v > uRange.y)) { hide(); return; }
  vec3 p = uSwap ? aPos.yxz : aPos;
  gl_Position = uVP * vec4(p, 1.0);
  gl_PointSize = uSize;
  float t = clamp((v - uRange.x) / max(uRange.y - uRange.x, 1e-6), 0.0, 1.0);
  if (uMode == 0) vC = aCol;
  else if (uMode == 1) vC = ramp(t);
  else if (uMode == 2) vC = vec3(t) * 0.9 + 0.1;
  else if (uMode == 4) vC = nod ? vec3(0.45) : aDiff > uTol ? vec3(0.85, 0.1, 0.6) : aDiff < -uTol ? vec3(0.1, 0.1, 0.45) : ramp((aDiff / uTol + 1.0) * 0.5);
  else vC = ct.rgb;
}`;
// 下のシェーダーの説明 (シェーダーの中に書くと 1 つの HTML に残るので、ここに「行 … 説明」で並べる)
//   uniform bool uRound;  … 【追加 0.1071】丸い点
const FS = `#version 300 es
precision mediump float;
in vec3 vC;
uniform bool uRound;
out vec4 o;
void main() {
  if (uRound) { vec2 q = gl_PointCoord - 0.5; if (dot(q, q) > 0.25) discard; }
  o = vec4(vC, 1.0);
}`;

// 【追加 0.1074】比べる設計面 (三角形を一色で薄く)
const MESH_VS = `#version 300 es
in vec3 aPos;
uniform mat4 uVP;
uniform bool uSwap;
void main() { vec3 p = uSwap ? aPos.yxz : aPos; gl_Position = uVP * vec4(p, 1.0); }`;
const MESH_FS = `#version 300 es
precision mediump float;
uniform vec4 uCol;
out vec4 o;
void main() { o = uCol; }`;

/* 【追加 0.769】座標系の手がかり (EPSG:… か WKT) から、座標の単位の表示 ('m' か 'ft') */
export function pointUnit(cs: string): string {
  if (!cs) return 'm';
  if (/UNIT\s*[[(]\s*"(?:US survey foot|foot|feet|ft|international foot|foot_us|us_survey_foot)/i.test(cs) || /LENGTHUNIT\s*[[(]\s*"[^"]*f(?:oo|ee)t/i.test(cs)) return 'ft';
  return 'm';
}
/*
 * 【追加 0.769】WKT の一番外の座標系の EPSG 番号 (WKT1 の AUTHORITY["EPSG","6677"]、WKT2 の ID["EPSG",6677])。無ければ ''。
 * 楕円体・単位などの入れ子の識別子は採らない
 */
export function wktRootEpsg(wkt: string): string {
  let depth = 0, inStr = false, found = '';
  const re = /(?:AUTHORITY|ID)\s*[[(]\s*"EPSG"\s*,\s*"?(\d{4,5})"?/iy;
  for (let i = 0; i < wkt.length; i++) {
    const c = wkt[i];
    if (inStr) { if (c === '"') { if (wkt[i + 1] === '"') i++; else inStr = false; } continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '[' || c === '(') { depth++; continue; }
    if (c === ']' || c === ')') { depth--; continue; }
    if (depth === 1 && /[AIai]/.test(c) && !/[A-Za-z_]/.test(wkt[i - 1] || '')) {
      re.lastIndex = i;
      const m = re.exec(wkt);
      if (m) found = m[1];
    }
  }
  return found;
}
export const PointView = {
  host: null as HTMLElement | null,
  gen: 0,
  meshHost: null as HTMLElement | null,   // 【追加 0.6073】面のある PLY を 3D メッシュの画面で見ている入れ物 (後片付けで閉じる)
  ps: null as PointSet | null,
  canvas: null as HTMLCanvasElement | null,
  gl: null as WebGL2RenderingContext | null,
  prog: null as WebGLProgram | null,
  vao: null as WebGLVertexArrayObject | null,
  bufs: [] as WebGLBuffer[],
  raf: 0,
  ro: null as ResizeObserver | null,
  cleanup: [] as (() => void)[],
  // 視点: 目標 (原点からの差) ・ 向き (yaw: Z 軸まわり、pitch: 仰角) ・ 距離
  tg: [0, 0, 0] as number[], yaw: -Math.PI / 2, pitch: Math.PI / 6, dist: 100, radius: 100,
  mode: 'rgb' as Mode,
  size: 2,
  dark: true,
  swap: false,
  tokyo: false,   // 【追加 0.769】座標系が旧日本測地系と分かった
  unit: 'm',      // 【追加 0.769】座標の単位の表示 (m か ft)
  // 断面 (薄い板): 軸 (-1 は無し)・位置 (0〜1)・厚さ (m)
  clipAxis: -1,
  clipAt: 0.5,
  clipTh: 1,
  // 距離の測定: 測る点 (原点からの差。ファイルの x y z のまま) を 2 つまで
  measuring: false,
  picks: [] as number[][],
  pickIdx: [] as number[],                 // 【追加 0.1072】選んだ点の番号 (ダブルクリックで同じ点が続けて入るのを除く)
  measKind: 'dist' as MeasureKind,         // 【追加 0.1072】測るもの (点・距離・角度・面積・折れ線)
  results: [] as MeasureResult[],          // 【追加 0.1072】測った結果 (点群ごと。消すまで残す)
  kindSel: null as HTMLSelectElement | null,
  resBox: null as HTMLElement | null,
  sideEl: null as HTMLElement | null,
  // 【追加 0.1073】断面図: 平面で指した線 A → B (原点からの差)、帯の幅、ずらした量
  profPicking: false,
  profA: null as number[] | null,
  profB: null as number[] | null,
  profW: 1,
  profShift: 0,
  prof: null as ProfileView | null,
  profBtn: null as HTMLButtonElement | null,
  toolsEl: null as HTMLElement | null,
  // 【追加 0.1074】設計面と比べる
  cmp: null as ComparePanel | null,
  file: null as File | null,   // 【追加 0.1075】出している点群のファイル
  // 【追加 0.1076】切り出し
  cropping: false,                         // 多角形を描いている
  cropPoly: [] as number[],                // 画面の多角形 (CSS 画素。x0, y0, x1, y1, …)
  cropMouse: null as [number, number] | null,
  cropClosed: false,                       // 多角形を閉じた (内側・外側を選ぶ前)
  keep: null as Uint8Array | null,         // 残した点 (null は全部)
  keepBuf: null as WebGLBuffer | null,
  cropBox: null as HTMLElement | null,
  cropStat: null as HTMLElement | null,
  cropInfo: null as HTMLElement | null,
  cropBtn: null as HTMLButtonElement | null,
  cropApply: [] as HTMLButtonElement[],
  // 【追加 0.1077】点群から格子
  gridBox: null as HTMLElement | null,
  gridBtn: null as HTMLButtonElement | null,
  photoBox: null as HTMLElement | null,          // 【追加 0.1426】E57 の写真の欄
  photoBtn: null as HTMLButtonElement | null,
  photoUrl: '',
  cmpBtn: null as HTMLButtonElement | null,
  diff: null as Float32Array | null,
  diffBuf: null as WebGLBuffer | null,
  cmpTol: 0.05,
  cmpShow: 0,
  meshProg: null as WebGLProgram | null,
  meshVao: null as WebGLVertexArrayObject | null,
  meshBufs: [] as WebGLBuffer[],
  meshN: 0,
  resList: null as HTMLElement | null,
  vp: null as Float32Array | null,
  ov: null as HTMLCanvasElement | null,
  info: null as HTMLElement | null,
  hint: null as HTMLElement | null,
  modeSel: null as HTMLSelectElement | null,
  measBtn: null as HTMLButtonElement | null,
  mapBtn: null as HTMLButtonElement | null,
  // 地図 (平面直角座標の点を国土地理院の地図に重ねる)
  pmap: null as PointMap | null,
  mapOn: false,
  zone: null as number | null,
  mapBox: null as HTMLElement | null,
  zoneSel: null as HTMLSelectElement | null,
  baseSel: null as HTMLSelectElement | null,
  mapInfo: null as HTMLElement | null,
  clipInfo: null as HTMLElement | null,
  measInfo: null as HTMLElement | null,
  // 【追加 0.1071】見やすさ: 陰影 (EDL)・丸い点・色の範囲・範囲の外を隠す・分類の入り切り・凡例
  edl: true,
  edlOk: true,             // 奥行きの画像が作れないとき false (陰影なしで描く)
  round: false,
  rangeH: null as [number, number] | null,   // 高さの色の範囲 (座標の値)。null は全体
  rangeI: null as [number, number] | null,   // 強度の色の範囲 (0〜1)。null は全体
  hideOut: false,
  hidden: new Set<number>(),                 // 描かない分類
  clsTex: null as WebGLTexture | null,
  edlProg: null as WebGLProgram | null,
  fbo: null as WebGLFramebuffer | null,
  fboCol: null as WebGLTexture | null,
  fboDep: null as WebGLTexture | null,
  fboW: 0, fboH: 0,
  edlBtn: null as HTMLButtonElement | null,
  styleBtn: null as HTMLButtonElement | null,
  panel: null as HTMLElement | null,
  legend: null as HTMLCanvasElement | null,
  rangeBox: null as HTMLElement | null,
  rangeLo: null as HTMLInputElement | null,
  rangeHi: null as HTMLInputElement | null,
  rangeUnit: null as HTMLElement | null,

  // host に点群の画面を作って、file を読み込んで出す。返り値は読み込みを終えたときに解ける (止められたら null)
  // 【変更 0.11081】asPoints: 3D Gaussian Splatting の PLY も位置と色の点だけで開く (「点群として開く」から)
  async show(host: HTMLElement, file: File, alive: () => boolean = () => true, asPoints = false): Promise<PointSet | null> {
    PointView.dispose();
    const my = ++PointView.gen;
    const live = () => PointView.gen === my && alive();   // この表示がまだ続いているか
    host.textContent = '';
    host.classList.add('pv-host');
    PointView.host = host;
    PointView.file = file;
    const wrap = document.createElement('div');
    wrap.className = 'pv-wrap';
    host.appendChild(wrap);
    // 【追加 0.11081】3D Gaussian Splatting (3DGS の PLY・.splat) は ガウスの楕円を重ねる画面 (GsView) で開く。PLY は点群として開き直せる
    if (!asPoints && await GsView.sniff(file)) {
      if (!live()) return null;
      void GsView.show(wrap, file, live, /\.ply$/i.test(file.name) ? () => { void PointView.show(host, file, alive, true); } : undefined);
      return null;
    }
    // 【変更 0.864】待ちの表示を共通の型 (Busy) にした。長くかかったら「中止」を出す (読み取りは alive で止まる)
    const busy = Busy.show(wrap, '点群を読み込んでいます', {
      cancel: () => { PointView.gen++; Busy.stopped(wrap, '点群の読み込み', Reopen.run ? Reopen.button() : null); }   // 【修正 0.901】読み直すボタン (R3)
    });
    try {
      const ps = await PointRead.read(file, {
        alive: live,
        progress: (f, s) => busy.set(f, s)
      });
      if (!live()) return null;
      busy.done();
      if (!ps) throw new FormatError('読み取れる点がありませんでした');
      wrap.textContent = '';
      PointView.build(wrap, ps);
      PointView.offerGrid(host, file, alive);   // 【追加 0.958】格子に並んだ X Y Z なら「段彩」も
      PointView.offerMesh(host, file, alive);   // 【追加 0.6073】面のある PLY なら「面 (3D)」も
      return ps;
    } catch (e) {
      if (!live()) return null;
      busy.done();
      wrap.textContent = '';
      const box = document.createElement('div');
      box.className = 'pv-msg';
      const h = document.createElement('div');
      h.className = 'pv-msg-title';
      h.textContent = '点群を表示できません';
      const p = document.createElement('div');
      p.textContent = failText('この点群', e);
      box.append(h, p);
      if (Reopen.run && errorKind(e) !== 'format') box.appendChild(Reopen.button());   // 【追加 0.901】一時的な失敗の後に読み直せるように (R3)
      wrap.appendChild(box);
      return null;
    }
  },

  // 【追加 0.958】点が等間隔の格子に並んだ文字 (グリッドデータ) なら、操作に「段彩」を足す (GridView に替える。そこから点群に戻れる)
  offerGrid(host: HTMLElement, file: File, alive: () => boolean) {
    const gen = PointView.gen;
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
      let k;
      try { k = await sniffGridFile(file, file.name); } catch { return; }   // 見分けられなければ出さない
      if (k !== 'xyz' || gen !== PointView.gen || !PointView.canvas) return;
      const tools = PointView.host && PointView.host.querySelector('.pv-tools');
      if (!tools) return;
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = '段彩'; b.title = '格子に並んだ点 (グリッドデータ) を高さの段彩の図・3D の面で見る';
      b.addEventListener('click', () => {
        PointView.dispose();
        void GridView.show(host, file, 'xyz', alive, () => { GridView.dispose(); void PointView.show(host, file, alive); });
      });
      tools.appendChild(b);
    })();
  },
  // 【追加 0.6073】面 (face) のある PLY (写真測量・3D スキャナーのメッシュ) なら、操作に「面 (3D)」を足す。押すと 3D メッシュの画面 (StepView。
  //   glTF・OBJ・STL と同じ) で面を描き、「点群に戻る」で戻る。全対応形式の OSS との突き合わせ 5 回目 (three.js の PLYLoader は面も読む)。
  //   0.6072 までは面のある PLY も点だけで出した
  offerMesh(host: HTMLElement, file: File, alive: () => boolean) {
    if (!/\.ply$/i.test(file.name)) return;
    const gen = PointView.gen;
    void (async () => {
      let faces = 0;
      try { faces = plyFaceCount(new Uint8Array(await file.slice(0, 1 << 16).arrayBuffer())); } catch { return; }
      if (!faces || gen !== PointView.gen || !PointView.canvas) return;
      const tools = PointView.host && PointView.host.querySelector('.pv-tools');
      if (!tools) return;
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = '面 (3D)'; b.title = 'この PLY には面が ' + faces.toLocaleString('ja-JP') + ' 個あります。面を 3D の形として見る';
      b.addEventListener('click', () => {
        PointView.dispose();
        PointView.meshHost = host;
        const back = () => { PointView.meshHost = null; StepView.dispose(); void PointView.show(host, file, alive); };   // 面の表示をやめて点群に戻る
        void StepView.show(host, file, 'ply', alive, notes => { if (StepView.info) StepView.info.textContent += ' ・ ' + notes.join(' ・ '); }, undefined, undefined, back);   // 知らせは 3D の欄の文に足す
      });
      tools.appendChild(b);
    })();
  },
  // 点群の表示 (3D の canvas・道具の帯・欄) を作る
  build(wrap: HTMLElement, ps: PointSet) {
    PointView.ps = ps;
    const P = PointView;
    const canvas = document.createElement('canvas');
    canvas.className = 'pv-canvas';
    wrap.appendChild(canvas);
    P.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) {
      const box = document.createElement('div');
      box.className = 'pv-msg';
      box.textContent = GlNote.unavailable('点群');   // 【変更 0.1017】ほかの 3D と同じ文に、何をすればよいかを足した
      wrap.appendChild(box);
      return;
    }
    P.gl = gl;
    GlNote.watch(canvas);   // 【追加 0.1017】描画部品が止まったら知らせる
    const prog = compileGlProgram(gl, VS, FS);
    P.prog = prog;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const attr = (name: string, data: ArrayBufferView | null, size: number, type: number, normalized: boolean, fallback: number[]) => {   // 頂点の属性を結び付ける (データが無ければ決まった値)
      const loc = gl.getAttribLocation(prog, name);
      if (loc < 0) return;
      if (data) {
        const b = gl.createBuffer();
        if (b) P.bufs.push(b);
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
      } else {
        gl.disableVertexAttribArray(loc);
        gl.vertexAttrib4f(loc, fallback[0], fallback[1], fallback[2], fallback[3] ?? 0);
      }
    };
    attr('aPos', ps.pos, 3, gl.FLOAT, false, [0, 0, 0, 1]);
    attr('aCol', ps.col, 3, gl.UNSIGNED_BYTE, true, [0.8, 0.8, 0.8, 1]);
    attr('aInt', ps.inten, 1, gl.FLOAT, false, [0.5, 0, 0, 1]);
    attr('aCls', ps.cls, 1, gl.UNSIGNED_BYTE, false, [0, 0, 0, 1]);
    attr('aDiff', null, 1, gl.FLOAT, false, [NO_DIFF, 0, 0, 1]);   // 【追加 0.1074】比べるまでは「比べられない」
    attr('aKeep', null, 1, gl.FLOAT, false, [1, 0, 0, 1]);          // 【追加 0.1076】切り出すまでは全部
    gl.bindVertexArray(null);
    P.vao = vao;
    gl.enable(gl.DEPTH_TEST);
    // 【追加 0.1071】分類の色と入り切りの表 (点のシェーダが引く)・陰影のシェーダ
    P.clsTex = gl.createTexture();
    P.uploadClasses();
    try { P.edlProg = compileGlProgram(gl, EDL_VS, EDL_FS); } catch { P.edlOk = false; }

    // 画面の操作の部品
    const tools = document.createElement('div');
    tools.className = 'pv-tools';
    const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, title?: string) => {   // 要素を作る (中身の文字と title も入れる)
      const e = document.createElement(tag);
      if (text !== undefined) e.textContent = text;
      if (title) e.title = title;
      return e;
    };
    const modes: Mode[] = ['height'];
    if (ps.col) modes.unshift('rgb');
    if (ps.inten) modes.push('inten');
    if (ps.cls) modes.push('class');
    P.mode = modes[0];
    const sel = mk('select', undefined, '点の色の付け方');
    for (const m of modes) { const o = mk('option', MODE_LABEL[m]); o.value = m; sel.appendChild(o); }
    sel.addEventListener('change', () => { P.mode = sel.value as Mode; P.syncStyle(); P.schedule(); if (P.pmap) P.pmap.recolor(P.mode === 'diff' ? 'height' : P.mode); });
    P.modeSel = sel;
    const sz = mk('select', undefined, '点の大きさ');
    [1, 2, 3, 4, 6].forEach(v => { const o = mk('option', '点 ' + v); o.value = String(v); if (v === P.size) o.selected = true; sz.appendChild(o); });
    sz.addEventListener('change', () => { P.size = Number(sz.value); P.schedule(); P.syncMap(); });
    const btn = (text: string, title: string, fn: () => void) => htmlButton(text, title, () => { fn(); P.focus(); });   // 【変更 0.1733】htmlButton
    const bg = btn('背景', '背景の明暗を切り替える', () => { P.dark = !P.dark; P.syncStyle(); P.schedule(); });
    const sw = mk('label', undefined, '測量の座標 (X が北・Y が東) のときは入れ替える');
    const swc = mk('input'); swc.type = 'checkbox';
    // 【修正 0.769】入れ替えの設定は点群を替えても残るので、印もそれに合わせる。0.766 までは印だけ外れ、見た目と表示・地図・測定の向きが食い違った
    // (0.680 のレビューの点群 XY 切替状態)
    swc.checked = P.swap;
    swc.addEventListener('change', () => { P.swap = swc.checked; P.fit(); if (P.mapOn) P.setMap(true); });
    sw.append(swc, document.createTextNode('X↔Y'));
    const meas = btn('測定', '点をクリックして、座標・距離・角度・面積・折れ線の長さを測る (もう一度押すと終わる)', () => { P.setMeasure(!P.measuring); });
    meas.setAttribute('aria-pressed', 'false');
    // 【追加 0.1072】測るものを選ぶ (測定中だけ出す)
    const kindSel = mk('select', undefined, '測るもの');
    for (const k of ['point', 'dist', 'angle', 'area', 'line'] as MeasureKind[]) { const o = mk('option', MEASURE_LABEL[k]); o.value = k; if (k === P.measKind) o.selected = true; kindSel.appendChild(o); }
    kindSel.hidden = true;
    kindSel.addEventListener('change', () => { P.measKind = kindSel.value as MeasureKind; P.picks = []; P.pickIdx = []; P.showHint(); P.showMeasure(); P.schedule(); });
    P.kindSel = kindSel;
    // 【追加 0.1073】断面図 (平面で 2 点を指した線に沿った帯の点を、横に距離・縦に高さで見る)
    const profBtn = btn('断面図', '平面で 2 点 (A・B) をクリックし、その線に沿った断面図を下に出す (もう一度押すと閉じる)', () => { if (P.prof || P.profPicking) P.closeProfile(); else P.startProfile(); });
    profBtn.setAttribute('aria-pressed', 'false');
    P.profBtn = profBtn;
    // 【追加 0.1074】設計面 (LandXML の TIN) と比べる (出来形のヒートマップ)
    const cmpBtn = btn('比べる', '設計面 (LandXML の面) や別の点群との高さの差で色を付け、規格値の内の割合・土量 (盛土・切土) などを数える (もう一度押すと閉じる)', () => { if (P.cmp) P.closeCompare(); else P.openCompare(); });
    cmpBtn.setAttribute('aria-pressed', 'false');
    P.cmpBtn = cmpBtn;
    // 【追加 0.1076】切り出し (画面に多角形を描いて、内側か外側を残す) と書き出し (LAS・CSV)
    const cropBtn = btn('切り出し', '画面に多角形を描いて、その内側か外側の点だけを残す。残した点を LAS・CSV に書き出す', () => { if (P.cropBox && !P.cropBox.hidden) P.closeCrop(); else P.openCrop(); });
    cropBtn.setAttribute('aria-pressed', 'false');
    P.cropBtn = cropBtn;
    // 【追加 0.1077】点群から格子 (升ごとの高さ) を作り、段彩・3D で見る・ASC で書き出す
    const gridBtn = btn('格子', '点群から升ごとの高さの格子 (グリッドデータ) を作り、段彩・等高線・3D の面で見る。ESRI ASCII グリッドに書き出す', () => P.toggleGrid());
    gridBtn.setAttribute('aria-pressed', 'false');
    P.gridBtn = gridBtn;
    // 【追加 0.1426】E57 の中の写真 (images2D) を見る・保存する
    const photoBtn = btn('写真 ' + (ps.images?.length || 0), 'E57 に入っている写真 (走査のときに撮った JPEG・PNG) を見る・保存する', () => P.togglePhotos());
    photoBtn.setAttribute('aria-pressed', 'false');
    photoBtn.hidden = !ps.images?.length;
    P.photoBtn = photoBtn;
    const clipSel = mk('select', undefined, '断面 (薄い板だけを見る): 切る向き');
    for (const [v, t] of [['-1', '断面なし'], ['0', '断面 X'], ['1', '断面 Y'], ['2', '断面 高さ']]) { const o = mk('option', t); o.value = v; clipSel.appendChild(o); }
    const clipAt = mk('input'); clipAt.type = 'range'; clipAt.min = '0'; clipAt.max = '1000'; clipAt.value = '500'; clipAt.title = '断面の位置'; clipAt.hidden = true;
    const clipTh = mk('select', undefined, '断面の厚さ'); clipTh.hidden = true;
    for (const v of [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50]) { const o = mk('option', '厚さ ' + v + ' m'); o.value = String(v); if (v === P.clipTh) o.selected = true; clipTh.appendChild(o); }
    const clipChange = () => {   // 断面の設定が変わったとき
      P.clipAxis = Number(clipSel.value); P.clipAt = Number(clipAt.value) / 1000; P.clipTh = Number(clipTh.value);
      clipAt.hidden = clipTh.hidden = P.clipAxis < 0;
      P.showClipInfo(); P.schedule(); P.syncMap();
    };
    // 【変更 0.953】X↔Y を入れているときは、画面の上の軸が入れ替わるので、見る向きも入れ替える。0.952 までは断面を真横 (板の縁) から
    // 見て、細い縦の線になった (0.952 のレビュー T-3)
    clipSel.addEventListener('change', () => {
      clipChange();
      const a = P.swap && P.clipAxis >= 0 && P.clipAxis < 2 ? 1 - P.clipAxis : P.clipAxis;
      if (a === 0) { P.yaw = 0; P.pitch = 0; P.fit(); } else if (a === 1) P.side(); else if (a === 2) P.top();
    });
    clipAt.addEventListener('input', clipChange);
    clipTh.addEventListener('change', () => { clipChange(); P.focus(); });
    // 【追加 0.1071】陰影 (EDL) の入り切りと、色の範囲・分類の欄
    const edlBtn = btn('陰影', '奥行きの差で点の縁を暗くして、形を読みやすくする (Eye-Dome Lighting)', () => { P.edl = !P.edl; edlBtn.setAttribute('aria-pressed', String(P.edl)); P.schedule(); });
    edlBtn.setAttribute('aria-pressed', String(P.edl));
    P.edlBtn = edlBtn;
    const styleBtn = btn('色・分類', '色の範囲 (高さ・強度)・範囲の外を隠す・分類ごとの表示・丸い点', () => P.togglePanel());
    styleBtn.setAttribute('aria-pressed', 'false');
    P.styleBtn = styleBtn;
    tools.append(sel, sz, btn('全体', '全体を見る (0)', () => P.fit()), btn('真上', '真上から見る (1)', () => P.top()), btn('側面', '横から見る (2)', () => P.side()), bg, edlBtn, styleBtn, sw, meas, kindSel, profBtn, cmpBtn, cropBtn, gridBtn, photoBtn, clipSel, clipAt, clipTh);
    P.measBtn = meas;
    // 地図: 平面直角座標の第 I〜XIX 系を選ぶ (LAS に EPSG 番号があれば自動で選ぶ)
    const mapBtn = btn('地図', '国土地理院の地図に重ねる (平面直角座標。インターネットに繋がっているときだけ背景が出る)', () => P.setMap(!P.mapOn));
    mapBtn.setAttribute('aria-pressed', 'false');
    const zoneSel = mk('select', undefined, '平面直角座標系 (地図に重ねるときの系)');
    { const o = mk('option', '系を選ぶ'); o.value = ''; zoneSel.appendChild(o); }
    for (let z = 1; z <= 19; z++) { const o = mk('option', '第 ' + z + ' 系'); o.value = String(z); zoneSel.appendChild(o); }
    const guess = P.guessZone(ps);
    if (guess) zoneSel.value = String(guess);
    P.zone = guess;
    zoneSel.hidden = true;
    zoneSel.addEventListener('change', () => { P.zone = zoneSel.value ? Number(zoneSel.value) : null; if (P.mapOn) P.setMap(true); });
    const baseSel = mk('select', undefined, '地図の背景'); baseSel.hidden = true;
    for (const [v, t] of [['std', '標準地図'], ['photo', '写真']]) { const o = mk('option', t); o.value = v; baseSel.appendChild(o); }
    baseSel.addEventListener('change', () => { if (P.pmap) P.pmap.setBase(baseSel.value as 'std' | 'photo'); });
    tools.append(mapBtn, zoneSel, baseSel);
    P.zoneSel = zoneSel; P.baseSel = baseSel; P.mapBtn = mapBtn;
    wrap.appendChild(tools);
    PanelPlace.attach('pv', tools);   // 【追加 0.926】つまみで 6 か所に動かせる
    const ov = mk('canvas'); ov.className = 'pv-over'; wrap.appendChild(ov); P.ov = ov;
    // 【追加 0.1071】凡例 (高さ・強度の色の段) と、色・分類の欄
    const legend = mk('canvas'); legend.className = 'pv-legend'; legend.setAttribute('aria-hidden', 'true'); wrap.appendChild(legend); P.legend = legend;
    // 欄は右の列に縦に積む (色・分類の欄の下に測った結果)
    const side = mk('div'); side.className = 'pv-side'; wrap.appendChild(side);
    P.sideEl = side; P.toolsEl = tools;
    P.buildPanel(side, ps);
    P.buildResults(side);
    const info = mk('div'); info.className = 'pv-info'; info.setAttribute('role', 'status');
    P.info = info;
    wrap.appendChild(info);
    const hint = mk('div', 'ドラッグで回転 ・ 右ドラッグ / Shift+ドラッグで移動 ・ ホイールで拡大縮小 ・ 0 で全体');
    hint.className = 'pv-hint';
    P.hint = hint;
    wrap.appendChild(hint);

    // 表示の範囲
    const mn = ps.min, mx = ps.max;
    // 【追加 0.769】座標の単位。座標系の手がかりがフィート (米国測量フィートなど) なら ft と書く。0.766 までは何でも m と書き、
    // フィートの座標の差をメートルとして見せた (0.680 のレビューの LAS 測定距離単位)
    P.unit = pointUnit(ps.cs || '');
    const U = ' ' + P.unit;
    const lines = [
      ps.format + ' ・ 表示 ' + ps.n.toLocaleString('ja-JP') + ' 点' + (ps.total > ps.n ? ' / 全体 ' + ps.total.toLocaleString('ja-JP') + ' 点 (間引き)' : ''),
      '範囲 X ' + (mx[0] - mn[0]).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + U + ' ・ Y ' + (mx[1] - mn[1]).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + U + ' ・ 高さ ' + mn[2].toLocaleString('ja-JP', { maximumFractionDigits: 2 }) + ' 〜 ' + mx[2].toLocaleString('ja-JP', { maximumFractionDigits: 2 }) + U
    ].concat(P.unit === 'm' ? [] : ['座標の単位はフィート (' + (/survey|ftUS|us[-_ ]?f/i.test(ps.cs || '') ? '米国測量フィート' : 'フィート') + ') です。距離・範囲もフィートで出します']).concat(ps.notes);
    for (const l of lines) { const d = mk('div', l); info.appendChild(d); }
    P.clipInfo = mk('div'); P.clipInfo.hidden = true; info.appendChild(P.clipInfo);
    P.measInfo = mk('div'); P.measInfo.hidden = true; info.appendChild(P.measInfo);
    P.cropInfo = mk('div'); P.cropInfo.hidden = true; info.appendChild(P.cropInfo);   // 【追加 0.1076】
    P.mapInfo = mk('div'); P.mapInfo.hidden = true; info.appendChild(P.mapInfo);
    P.mapBox = wrap;

    P.fit();
    P.syncStyle();   // 【追加 0.1071】単位が決まってから凡例を描く
    P.bind(canvas);   // 【変更 0.1971】入れ物 (wrap) は名前を付けるのに使っていただけなので渡さない
    const ro = new ResizeObserver(() => { P.layoutSide(); P.schedule(); });
    ro.observe(wrap);
    P.ro = ro;
    P.schedule();
  },

  focus() { if (PointView.host) PointView.host.focus({ preventScroll: true }); },   // キーの操作を受けられるようにする
  /* 【追加 0.1072】右の列 (色・分類と測った結果) が上の操作と重なるなら、操作の下から始める */
  layoutSide() {
    const P = PointView, side = P.sideEl, tools = P.toolsEl, wrap = P.mapBox;
    if (!side || !tools || !wrap) return;
    const w = wrap.getBoundingClientRect(), t = tools.getBoundingClientRect();
    const overlap = t.top < w.top + w.height / 2 && t.right > w.right - side.offsetWidth - 16;
    side.style.top = (overlap ? Math.round(t.bottom - w.top + 8) : 8) + 'px';
  },

  // ---- 【追加 0.1071】見やすさ (色の範囲・分類・陰影・凡例) ----
  /* 分類の色と入り切りの表を描画部品に渡す */
  uploadClasses() {
    const gl = PointView.gl;
    if (!gl || !PointView.clsTex) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, PointView.clsTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, classTable(PointView.hidden));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  },
  /* 陰影のための色と奥行きの画像 (画面と同じ大きさ)。作れなければ false (陰影なしで描く) */
  ensureFbo(w: number, h: number): boolean {
    const P = PointView, gl = P.gl;
    if (!gl) return false;
    if (P.fbo && P.fboW === w && P.fboH === h) return true;
    P.dropFbo();
    const tex = (fmt: number, f: number, t: number) => {   // 描画先の画像を作る
      const x = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, x);
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, f, t, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return x;
    };
    gl.activeTexture(gl.TEXTURE1);
    P.fboCol = tex(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
    P.fboDep = tex(gl.DEPTH_COMPONENT32F, gl.DEPTH_COMPONENT, gl.FLOAT);
    gl.activeTexture(gl.TEXTURE0);
    P.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, P.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, P.fboCol, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, P.fboDep, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) { P.dropFbo(); P.edlOk = false; return false; }
    P.fboW = w; P.fboH = h;
    return true;
  },
  dropFbo() {   // 画面の外の描き先 (FBO) を捨てる
    const P = PointView, gl = P.gl;
    if (gl) {
      if (P.fbo) gl.deleteFramebuffer(P.fbo);
      if (P.fboCol) gl.deleteTexture(P.fboCol);
      if (P.fboDep) gl.deleteTexture(P.fboDep);
    }
    P.fbo = null; P.fboCol = null; P.fboDep = null; P.fboW = 0; P.fboH = 0;
  },
  /* 今の色の付け方の色の範囲 (高さは座標の値、強度は 0〜1) */
  colorRange(): [number, number] {
    const P = PointView, ps = P.ps;
    if (!ps) return [0, 1];
    if (P.mode === 'height') return P.rangeH || [ps.min[2], ps.max[2]];
    if (P.mode === 'inten') return P.rangeI || [0, 1];
    return [0, 1];
  },
  /* 描いている点か (断面は見ない)。隠した分類も範囲の外を隠すことも無ければ null (全部描く) */
  shownTest(): ((i: number) => boolean) | null {
    const m = PointView.shownMask();
    return m ? (i: number) => m[i] !== 0 : null;
  },
  /* 【追加 0.9811】描いている点の印 (0 で描かない。断面は見ない)。隠した分類も範囲の外を隠すことも切り出しも無ければ null (全部描く)。
   *  隠した分類・範囲の外・切り出しで外した点の決まりは計算の部品 (rust/kernels の points/view.rs の pts_view_shown。0.9810 までの TypeScript は tests/unit/ref/point-ops-ts.ts) */
  shownMask(): Uint8Array | null {
    const P = PointView, ps = P.ps;
    if (!ps) return null;
    const hid = P.hidden;
    const byRange = P.hideOut && (P.mode === 'height' || P.mode === 'inten');
    const keep = P.keep;   // 【追加 0.1076】切り出しで外した点
    if (!hid.size && !byRange && !keep) return null;
    const [lo, hi] = P.colorRange();
    return withPts((q) => {
      const height = P.mode === 'height';
      q.k.pts_view_shown(ps.n, byRange && height ? q.hold(ps.pos) : 0, q.put(keep), q.hold(ps.cls), q.put(classBits(hid)), hid.size ? 1 : 0, hid.has(0) ? 1 : 0,
        byRange ? 1 : 0, lo, hi, height ? 1 : 0, ps.org[2], byRange && !height ? q.hold(ps.inten) : 0);
      return q.u8();
    }, ps.pos);
  },
  togglePanel(open?: boolean) {   // 操作の盤を開く・閉じる (open が無ければ切り替え)
    const P = PointView;
    if (!P.panel) return;
    const on = open === undefined ? P.panel.hidden : open;
    P.panel.hidden = !on;
    P.layoutSide();
    if (P.styleBtn) P.styleBtn.setAttribute('aria-pressed', String(on));
    if (!on) P.focus();
  },
  /* 色・分類の欄 (右上に出す)。色の範囲は高さ・強度のときだけ、分類は点に分類があるときだけ */
  buildPanel(wrap: HTMLElement, ps: PointSet) {
    const P = PointView;
    const panel = htmlEl('div', 'pv-panel');
    panel.hidden = true;
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '色・分類');
    const head = htmlEl('div', 'pv-panel-head');
    const close = htmlEl('button', 'pv-panel-close', '閉じる'); close.type = 'button';
    close.addEventListener('click', () => P.togglePanel(false));
    head.append(htmlEl('span', undefined, '色・分類'), close);
    panel.appendChild(head);
    panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); P.togglePanel(false); } else if (e.key.startsWith('Arrow')) e.stopPropagation(); });
    // 点の形
    const rl = htmlEl('label', 'pv-row');
    const rc = htmlEl('input'); rc.type = 'checkbox'; rc.checked = P.round;
    rc.addEventListener('change', () => { P.round = rc.checked; P.schedule(); });
    rl.append(rc, document.createTextNode('丸い点 (四角でなく丸く描く)'));
    panel.appendChild(rl);
    // 色の範囲
    const rb = htmlEl('div', 'pv-sec');
    P.rangeBox = rb;
    const rt = htmlEl('div', 'pv-sec-title', '色の範囲');
    const lo = htmlEl('input'); lo.type = 'number'; lo.step = 'any'; lo.title = '下限'; lo.setAttribute('aria-label', '色の範囲の下限');
    const hi = htmlEl('input'); hi.type = 'number'; hi.step = 'any'; hi.title = '上限'; hi.setAttribute('aria-label', '色の範囲の上限');
    const unit = htmlEl('span');
    P.rangeLo = lo; P.rangeHi = hi; P.rangeUnit = unit;
    const setRange = (r: [number, number] | null) => {   // 色分けの範囲を今の色分けに入れる
      if (P.mode === 'height') P.rangeH = r; else if (P.mode === 'inten') P.rangeI = r;
      P.syncStyle(); P.schedule();
    };
    const fromInputs = () => {   // 入力欄の値を範囲にする
      const k = P.mode === 'inten' ? 100 : 1;
      const a = parseFloat(lo.value) / k, b = parseFloat(hi.value) / k;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return;
      setRange(a <= b ? [a, b] : [b, a]);
    };
    lo.addEventListener('change', fromInputs); hi.addEventListener('change', fromInputs);
    const auto = htmlEl('button', undefined, '自動'); auto.type = 'button'; auto.title = '上と下の外れ (2% ずつ) を除いた範囲にする';
    auto.addEventListener('click', () => {
      if (P.mode === 'height') {
        const r = percentileRange(ps.pos, ps.n, 3, 2, ps.min[2] - ps.org[2], ps.max[2] - ps.org[2], 0.02, 0.02, ps.pos);
        if (r) setRange([r[0] + ps.org[2], r[1] + ps.org[2]]);
      } else if (P.mode === 'inten' && ps.inten) {
        const r = percentileRange(ps.inten, ps.n, 1, 0, 0, 1, 0.02, 0.02, ps.pos);
        if (r) setRange(r);
      }
    });
    const all = htmlEl('button', undefined, '全体'); all.type = 'button'; all.title = '全部の点の範囲に戻す';
    all.addEventListener('click', () => setRange(null));
    const row1 = htmlEl('div', 'pv-row');
    row1.append(lo, htmlEl('span', undefined, '〜'), hi, unit);
    const row2 = htmlEl('div', 'pv-row');
    row2.append(auto, all);
    const hl = htmlEl('label', 'pv-row');
    const hc = htmlEl('input'); hc.type = 'checkbox'; hc.checked = P.hideOut;
    hc.addEventListener('change', () => { P.hideOut = hc.checked; P.refreshProfile(); P.schedule(); });
    hl.append(hc, document.createTextNode('範囲の外の点を隠す'));
    rb.append(rt, row1, row2, hl);
    panel.appendChild(rb);
    // 分類
    if (ps.cls) {
      const cnt = classCounts(ps.cls, ps.n, ps.pos);
      const cb = htmlEl('div', 'pv-sec');
      const ct = htmlEl('div', 'pv-sec-title', '分類 (点の数)');
      const boxes: [number, HTMLInputElement][] = [];
      const apply = () => { P.hidden = new Set(boxes.filter(b => !b[1].checked).map(b => b[0])); P.uploadClasses(); P.refreshProfile(); P.schedule(); };   // 分類のチェックに合わせて表示を直す
      const allOn = htmlEl('button', undefined, 'すべて'); allOn.type = 'button';
      const allOff = htmlEl('button', undefined, 'なし'); allOff.type = 'button';
      allOn.addEventListener('click', () => { boxes.forEach(b => { b[1].checked = true; }); apply(); });
      allOff.addEventListener('click', () => { boxes.forEach(b => { b[1].checked = false; }); apply(); });
      const r0 = htmlEl('div', 'pv-row');
      r0.append(allOn, allOff);
      cb.append(ct, r0);
      for (let k = 0; k < 256; k++) {
        if (!cnt[k]) continue;
        const l = htmlEl('label', 'pv-row pv-cls');
        const c = htmlEl('input'); c.type = 'checkbox'; c.checked = !P.hidden.has(k);
        c.addEventListener('change', apply);
        const sw = htmlEl('span', 'pv-swatch');
        const [r, g, b] = classColor(k);
        sw.style.background = 'rgb(' + r + ',' + g + ',' + b + ')';
        l.append(c, sw, htmlEl('span', undefined, k + ' ' + className(k)), htmlEl('span', 'pv-num', cnt[k].toLocaleString('ja-JP')));
        cb.appendChild(l);
        boxes.push([k, c]);
      }
      panel.appendChild(cb);
    }
    wrap.appendChild(panel);
    P.panel = panel;
    P.syncStyle();
  },
  /* 色の付け方に合わせて、範囲の欄と凡例を直す */
  syncStyle() {
    const P = PointView, ps = P.ps;
    if (!ps) return;
    P.refreshProfile();   // 【追加 0.1073】断面図の色も合わせる
    const ranged = P.mode === 'height' || P.mode === 'inten';
    if (P.rangeBox) P.rangeBox.hidden = !ranged;
    const [lo, hi] = P.colorRange();
    const pct = P.mode === 'inten';
    const f = (v: number) => pct ? String(Math.round(v * 1000) / 10) : String(Math.round(v * 1000) / 1000);   // 範囲の値を入力欄の文字に
    if (P.rangeLo && P.rangeHi && ranged) { P.rangeLo.value = f(lo); P.rangeHi.value = f(hi); }
    if (P.rangeUnit) P.rangeUnit.textContent = pct ? '%' : P.unit;
    const tt = P.rangeBox && P.rangeBox.querySelector('.pv-sec-title');
    if (tt) tt.textContent = '色の範囲 (' + (pct ? '強度' : '高さ') + ')';
    const lg = P.legend;
    if (!lg) return;
    if (P.mode === 'diff') {   // 【追加 0.1074】差の凡例 (規格値の幅。外は端の色)
      lg.hidden = false;
      const t = P.cmpTol;
      drawLegend(lg, -t, t, (u: number) => diffRgb((u * 2 - 1) * t, t), (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.round(Math.abs(v) * 1000), '差 (mm)', getComputedStyle(lg).color || '#ddd');
      return;
    }
    lg.hidden = !ranged;
    if (!ranged) return;
    // 凡例の目盛の字 (強度は %、高さは小数 2 桁まで)
    const fmt = (v: number) => pct ? Math.round(v * 100) + '%' : v.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
    const col = pct ? (t: number): [number, number, number] => { const g = Math.round((t * 0.9 + 0.1) * 255); return [g, g, g]; } : rampRgb;
    drawLegend(lg, lo, hi, col, fmt, pct ? '強度' : '高さ (' + P.unit + ')', getComputedStyle(lg).color || '#ddd');
  },

  // 全体が見えるよう、目標と距離を合わせる
  fit() {
    const ps = PointView.ps;
    if (!ps) return;
    const c = PointView.center();
    const r = Math.max(1e-6, PointView.radiusOf());
    PointView.tg = c;
    PointView.radius = r;
    PointView.dist = r * 2.2;
    PointView.schedule();
  },
  center(): number[] {   // 点群の中心 (描く座標)
    const ps = PointView.ps as PointSet;
    // 点群の範囲の中心 (原点 org からの位置。縦横を入れ替える設定なら x と y を入れ替える)
    const mid = (a: number) => (ps.min[a] + ps.max[a]) / 2 - ps.org[a];
    const c = [mid(0), mid(1), mid(2)];
    return PointView.swap ? [c[1], c[0], c[2]] : c;
  },
  radiusOf() {   // 点群を囲む球の半径
    const ps = PointView.ps as PointSet;
    return Math.hypot(ps.max[0] - ps.min[0], ps.max[1] - ps.min[1], ps.max[2] - ps.min[2]) / 2;
  },
  top() { PointView.yaw = -Math.PI / 2; PointView.pitch = Math.PI / 2 - 0.0001; PointView.fit(); },   // 真上から見る
  side() { PointView.yaw = -Math.PI / 2; PointView.pitch = 0; PointView.fit(); },   // 真横から見る
  zoomBy(f: number) {   // f 倍に近づく (近さと遠さに限りがある)
    PointView.dist = Math.min(PointView.radius * 60, Math.max(PointView.radius * 0.001, PointView.dist / f));
    PointView.schedule();
  },
  rotate(dyaw: number, dpitch: number) {   // 見る向きを回す (真上・真下を越えない)
    PointView.yaw += dyaw;
    PointView.pitch = Math.max(-Math.PI / 2 + 0.0001, Math.min(Math.PI / 2 - 0.0001, PointView.pitch + dpitch));
    PointView.schedule();
  },
  // 画面の右・上へ dx, dy 画素ぶん動かす (見ているものが動く向き)
  pan(dx: number, dy: number) {
    const P = PointView;
    const h = P.canvas ? P.canvas.clientHeight || 1 : 1;
    const k = 2 * P.dist * Math.tan(Math.PI / 8) / h;   // 1 画素の長さ (目標の距離で)
    const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw), sp = Math.sin(P.pitch), cp = Math.cos(P.pitch);
    // 視線は (cos p cos y, cos p sin y, sin p) の逆向き。画面の右は (-sin y, cos y, 0)、上は (-sin p cos y, -sin p sin y, cos p)
    const rx = -sy, ry = cy;
    const ux = -sp * cy, uy = -sp * sy, uz = cp;
    P.tg[0] -= (rx * dx - ux * dy) * k;
    P.tg[1] -= (ry * dx - uy * dy) * k;
    P.tg[2] -= (-uz * dy) * k;
    P.schedule();
  },

  // 3D を回す・動かす・拡大縮小する・点を押す受け口をつなぐ
  bind(canvas: HTMLCanvasElement) {
    const P = PointView;
    const host = P.host as HTMLElement;
    const ptr = new Map<number, [number, number]>();
    let pinch = 0, mx = 0, my = 0, moved = 0, multi = false;
    // 【変更 0.3754】付けたイベントは 1 つの AbortController の signal でまとめて外す (新しい書き方の 2 回目の K3。0.3753 までは付けるたびに
    // removeEventListener の関数を後片付けの並びに積んでいた)
    const ac = new AbortController();
    P.cleanup.push(() => ac.abort());
    const on = <E extends Event>(t: EventTarget, type: string, fn: (e: E) => void, opt?: AddEventListenerOptions) => {   // 操作の受け口を付ける (片付けのときにまとめて外れる)
      t.addEventListener(type, fn as EventListener, { ...opt, signal: ac.signal });
    };
    on<PointerEvent>(canvas, 'pointerdown', e => {
      canvas.setPointerCapture(e.pointerId);
      ptr.set(e.pointerId, [e.clientX, e.clientY]);
      pinch = 0; mx = e.clientX; my = e.clientY; moved = 0;
      // 【追加 0.859】2 本目の指が置かれたら、全部の指が離れるまで測定のクリックにしない。0.858 までは、動かさずに置いた 2 本指の
      //   2 本目を離した時点で「1 本・動いていない」と見て、意図しない点を測定に採った (0.813 のレビュー)
      multi = ptr.size >= 2;   // 1 本目を置いたときに戻る
      // 【修正 0.886】2 本目を置いた時点の指の間を、ピンチの基準にする。0.885 までは最初の動きを基準にしただけで、最初の動きの分の
      //   拡大縮小が効かなかった (0.813 の追加レビューの点群ピンチ初動)
      if (ptr.size >= 2) { const [a, b] = Array.from(ptr.values()); pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
      P.focus();
    });
    on<PointerEvent>(canvas, 'pointermove', e => {
      const prev = ptr.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
      moved += Math.abs(dx) + Math.abs(dy);
      ptr.set(e.pointerId, [e.clientX, e.clientY]);
      if (P.cropping && (P.cropPoly.length || P.cropClosed)) return;   // 【追加 0.1076】頂点を置き始めたら、見る向きを変えない (多角形は今の向きで切る)
      if (ptr.size >= 2) {                           // 2 本指: 移動とピンチ
        const [a, b] = Array.from(ptr.values());
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch > 0 && d > 0) P.zoomBy(d / pinch);
        pinch = d;
        P.pan(dx / 2, dy / 2);
      } else if (e.buttons & 2 || e.shiftKey || e.ctrlKey) {   // 右ドラッグ・Shift/Ctrl+ドラッグ: 移動
        P.pan(dx, dy);
      } else {                                       // 左ドラッグ・1 本指: 回転
        P.rotate(-dx * 0.006, dy * 0.006);
      }
    });
    const up = (e: PointerEvent) => { ptr.delete(e.pointerId); pinch = 0; };   // 指やマウスを離したとき
    on<PointerEvent>(canvas, 'pointerup', e => {
      const click = moved < 5 && ptr.size === 1 && !multi && (P.measuring || P.profPicking || P.cropping) && e.button === 0;
      up(e);
      if (click && P.cropping) { const r = canvas.getBoundingClientRect(); P.cropVertex(e.clientX - r.left, e.clientY - r.top); return; }   // 【追加 0.1076】
      if (click) P.pick(e.clientX, e.clientY);
    });
    // 【追加 0.1076】多角形の次の辺をカーソルまで描く
    on<PointerEvent>(canvas, 'pointermove', e => {
      if (!P.cropping || !P.cropPoly.length) return;
      const r = canvas.getBoundingClientRect();
      P.cropMouse = [e.clientX - r.left, e.clientY - r.top];
      P.drawOverlay();
    });
    on<PointerEvent>(canvas, 'pointercancel', up);
    on<MouseEvent>(canvas, 'contextmenu', e => e.preventDefault());
    on<WheelEvent>(canvas, 'wheel', e => {
      e.preventDefault();
      if (!e.deltaY) return;   // 【追加 0.952】横だけの動き (トラックパッドの横の払い・チルトホイール・Windows の Shift + ホイール) では拡大縮小しない (いつも縮んだ)
      P.zoomBy(WheelZoomDir.isZoomIn(e.deltaY) ? 1.2 : 1 / 1.2);   // 0.484 の 3D と同じ刻み   // 【変更 0.859】ホイールの向きの設定に従う (LandXML は 0.506 で直っていて、点群だけ残っていた。0.723 のレビュー)
    }, { passive: false });
    // 【変更 0.1072】面積・折れ線を測っているときのダブルクリックは、測り終える (全体に合わせない)
    on<MouseEvent>(canvas, 'dblclick', () => { if (P.cropping) { P.finishCropPoly(); return; } if (P.measuring && MEASURE_POINTS[P.measKind] === 0) P.finishMeasure(); else P.fit(); });
    void mx; void my;
    on<KeyboardEvent>(host, 'keydown', e => {
      if (P.profPicking && e.key === 'Escape') { P.closeProfile(); e.stopPropagation(); return; }   // 【追加 0.1073】
      if (P.cropping) {   // 【追加 0.1076】
        const tg0 = (e.target as HTMLElement).tagName;
        if (tg0 === 'SELECT' || tg0 === 'INPUT' || tg0 === 'BUTTON') return;
        if (e.key === 'Escape') { if (P.cropPoly.length || P.cropClosed) P.clearCropPoly(); else P.closeCrop(); e.stopPropagation(); return; }
        if (e.key === 'Enter') { P.finishCropPoly(); e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Backspace') { if (!P.cropClosed) { P.cropPoly.splice(-2, 2); P.showHint(); P.drawOverlay(); } e.preventDefault(); e.stopPropagation(); return; }
      }
      if (!P.measuring) return;
      const tg = (e.target as HTMLElement).tagName;
      if (tg === 'SELECT' || tg === 'INPUT' || tg === 'BUTTON' || tg === 'TEXTAREA') return;
      // 【追加 0.1072】途中の点があれば Esc はその点を捨てる (もう一度で測定を終える)。Enter で面積・折れ線を測り終える、Backspace で 1 点戻す
      if (e.key === 'Escape') { if (P.picks.length) { P.picks = []; P.pickIdx = []; P.showMeasure(); P.schedule(); } else P.setMeasure(false); e.stopPropagation(); }
      else if (e.key === 'Enter') { P.finishMeasure(); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'Backspace') { P.picks.pop(); P.pickIdx.pop(); P.showMeasure(); P.schedule(); e.preventDefault(); e.stopPropagation(); }
    });
    // キーボード: 画面にフォーカスがあるあいだは ← → が前後のファイルへ行かないよう、ここで受け止める
    on<KeyboardEvent>(host, 'keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // 【修正 0.769】選択欄・スライダー・ボタンにフォーカスがあるときは、その部品のキー操作 (値を変える・押す) に任せる。0.766 までは
      // 矢印をカメラの回転に使い、色・断面の位置などをキーボードで変えられなかった (0.723 のレビューの点群選択欄キー操作)。
      // ファイルの送りへは渡さない (全体のキー操作は SELECT・INPUT を見ない)
      const tg = (e.target as HTMLElement).tagName;
      if (tg === 'SELECT' || tg === 'INPUT' || tg === 'BUTTON' || tg === 'TEXTAREA') {
        if (e.key.startsWith('Arrow')) e.stopPropagation();
        return;
      }
      const step = Math.PI / 36;
      let hit = true;
      switch (e.key) {
        case 'ArrowLeft': e.shiftKey ? P.pan(40, 0) : P.rotate(step, 0); break;
        case 'ArrowRight': e.shiftKey ? P.pan(-40, 0) : P.rotate(-step, 0); break;
        case 'ArrowUp': e.shiftKey ? P.pan(0, 40) : P.rotate(0, -step); break;
        case 'ArrowDown': e.shiftKey ? P.pan(0, -40) : P.rotate(0, step); break;
        case '+': case '=': P.zoomBy(1.25); break;
        case '-': case '_': P.zoomBy(0.8); break;
        case '0': P.fit(); break;
        case '1': P.top(); break;
        case '2': P.side(); break;
        default: hit = false;
      }
      if (hit) { e.preventDefault(); e.stopPropagation(); }
    });
    // 【変更 0.1971】名前は絵 (canvas) に付ける。0.1970 までは操作の部品を含む入れ物を role=img にしていたので、中の選ぶ欄・ボタン
    //   (色・大きさ・測定・断面図など) が読み上げソフトから見えなかった (img の中身は飾りとして扱われる)
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '3D 点群の表示');
  },

  schedule() {   // 次のコマで 1 度だけ描く
    if (PointView.raf || !PointView.gl) return;
    PointView.raf = requestAnimationFrame(() => { PointView.raf = 0; PointView.draw(); });
  },
  // 点群を WebGL で 1 枚描く
  draw() {
    const P = PointView, gl = P.gl, canvas = P.canvas, ps = P.ps;
    if (!gl || !canvas || !P.prog || !ps || !P.vao) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const bg = P.dark ? [0.08, 0.09, 0.11] : [0.96, 0.96, 0.97];
    // 【追加 0.1071】陰影 (EDL) は、色と奥行きを画像に描いてから、全画面の三角形で陰を付けて写す
    const edl = P.edl && P.edlOk && !!P.edlProg && P.ensureFbo(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, edl ? P.fbo : null);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const cp = Math.cos(P.pitch), sp = Math.sin(P.pitch);
    const eye = [P.tg[0] + P.dist * cp * Math.cos(P.yaw), P.tg[1] + P.dist * cp * Math.sin(P.yaw), P.tg[2] + P.dist * sp];
    const near = Math.max(P.dist * 0.002, P.radius * 1e-4), far = P.dist + P.radius * 6;
    const vp = mat4MulF32(mat4Perspective(Math.PI / 4, w / h, near, far), mat4LookAt(eye as [number, number, number], P.tg as [number, number, number], [0, 0, 1]));
    gl.useProgram(P.prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(P.prog, 'uVP'), false, vp);
    gl.uniform1f(gl.getUniformLocation(P.prog, 'uSize'), Math.max(1, P.size * dpr));
    const rg = P.colorRange();
    const ro = P.mode === 'height' ? ps.org[2] : 0;
    gl.uniform2f(gl.getUniformLocation(P.prog, 'uRange'), rg[0] - ro, rg[1] - ro);
    gl.uniform1i(gl.getUniformLocation(P.prog, 'uHide'), P.hideOut ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(P.prog, 'uRound'), P.round ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, P.clsTex);
    gl.uniform1i(gl.getUniformLocation(P.prog, 'uClsTex'), 0);
    gl.uniform1i(gl.getUniformLocation(P.prog, 'uMode'), { rgb: 0, height: 1, inten: 2, class: 3, diff: 4 }[P.mode]);
    gl.uniform1f(gl.getUniformLocation(P.prog, 'uTol'), Math.max(1e-6, P.cmpTol));
    gl.uniform1i(gl.getUniformLocation(P.prog, 'uDiffShow'), P.diff ? P.cmpShow : 0);
    gl.uniform1i(gl.getUniformLocation(P.prog, 'uSwap'), P.swap ? 1 : 0);
    const cl = P.clipRange();
    gl.uniform3f(gl.getUniformLocation(P.prog, 'uClip'), P.clipAxis, cl[0], cl[1]);
    P.vp = vp;
    gl.bindVertexArray(P.vao);
    gl.drawArrays(gl.POINTS, 0, ps.n);
    gl.bindVertexArray(null);
    // 【追加 0.1074】比べている設計面を薄く (奥行きは書かない)
    if (P.meshProg && P.meshVao && P.meshN) {
      gl.useProgram(P.meshProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(P.meshProg, 'uVP'), false, vp);
      gl.uniform1i(gl.getUniformLocation(P.meshProg, 'uSwap'), P.swap ? 1 : 0);
      gl.uniform4f(gl.getUniformLocation(P.meshProg, 'uCol'), 1, 0.48, 0, P.dark ? 0.22 : 0.28);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.bindVertexArray(P.meshVao);
      gl.drawElements(gl.TRIANGLES, P.meshN, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    if (edl && P.edlProg) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.DEPTH_TEST);
      const ep = P.edlProg;
      gl.useProgram(ep);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, P.fboCol); gl.uniform1i(gl.getUniformLocation(ep, 'uCol'), 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, P.fboDep); gl.uniform1i(gl.getUniformLocation(ep, 'uDep'), 2);
      gl.uniform2f(gl.getUniformLocation(ep, 'uPx'), 1 / w, 1 / h);
      gl.uniform1f(gl.getUniformLocation(ep, 'uNear'), near);
      gl.uniform1f(gl.getUniformLocation(ep, 'uFar'), far);
      gl.uniform1f(gl.getUniformLocation(ep, 'uStr'), 1);
      gl.uniform1f(gl.getUniformLocation(ep, 'uRad'), Math.max(1, 1.4 * dpr));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST);
    }
    P.drawOverlay();
  },

  // 断面の下限・上限 (原点からの差。軸ごと)
  clipRange(): [number, number] {
    const ps = PointView.ps;
    if (!ps || PointView.clipAxis < 0) return [0, 0];
    const a = PointView.clipAxis, lo = ps.min[a] - ps.org[a], hi = ps.max[a] - ps.org[a];
    const c = lo + (hi - lo) * PointView.clipAt, h = PointView.clipTh / 2;
    return [c - h, c + h];
  },
  showClipInfo() {   // 断面の板の位置と厚さの説明を書き直す
    const P = PointView, ps = P.ps;
    if (!P.clipInfo || !ps) return;
    P.clipInfo.hidden = P.clipAxis < 0;
    if (P.clipAxis < 0) return;
    const r = P.clipRange(), a = P.clipAxis, org = ps.org[a];
    P.clipInfo.textContent = '断面 ' + ['X', 'Y', '高さ'][a] + ' = ' + (org + (r[0] + r[1]) / 2).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + ' ' + P.unit + ' ・ 厚さ ' + P.clipTh + ' ' + P.unit + ' (この板の点だけを表示)';
  },

  // 【追加 0.769】地図の点の大きさと断面を 3D の設定に合わせる。0.766 までは地図の点はいつも 2 画素で、選んだ大きさが効かなかった
  // (0.680 のレビューの点群地図の点サイズ)。断面も 3D と同じ板だけを出す
  syncMap() {
    const P = PointView, pm = P.pmap;
    if (!pm) return;
    pm.size = Math.max(1, Math.min(6, P.size));
    const cl = P.clipRange();
    pm.clip = P.clipAxis >= 0 ? { axis: P.clipAxis, lo: cl[0], hi: cl[1] } : null;
    pm.schedule();
  },
  // ---- 地図 ----
  // LAS の座標系の手がかり (EPSG 番号・WKT の文字) から、平面直角座標の系を見つける
  guessZone(ps: PointSet): number | null {
    const cs = ps.cs || '';
    PointView.tokyo = false;
    if (!cs) return null;
    // 【修正 0.769】WKT は一番外の座標系 (PROJCS・PROJCRS など) の識別子を使う。0.766 までは文字の先頭から最初の EPSG を採り、
    // 入れ子の楕円体 (7019 など) の番号で系を選べなかった (0.723 のレビューの LAS の WKT 入れ子識別子)
    const m = /^EPSG:(\d{4,5})$/i.exec(cs) || /^(\d{4,5})$/.exec(cs);
    const code = m ? m[1] : wktRootEpsg(cs);
    const inf = PlaneCoords.info({ name: cs, epsgCode: code || '' });
    // 【修正 0.769】旧日本測地系 (Tokyo Datum) と分かったら、自動では重ねない (数百 m ずれる)。0.766 までは JGD2011 として重ねた
    // (0.680 のレビューの LAS 旧日本測地系)。系は手で選べば、JGD2011 として重ねる (断り書きを出す)
    if (inf.datum === 'tokyo') { PointView.tokyo = true; return null; }
    return inf.zone;
  },
  // 地図の上に点群を重ねるかを切り替える
  setMap(on: boolean) {
    const P = PointView, ps = P.ps;
    if (!ps || !P.mapBox) return;
    if (P.pmap) { P.pmap.dispose(); P.pmap = null; }
    P.mapOn = on;
    if (P.mapBtn) P.mapBtn.setAttribute('aria-pressed', String(on));
    if (P.zoneSel) P.zoneSel.hidden = !on;
    if (P.baseSel) P.baseSel.hidden = !on;
    if (P.canvas) P.canvas.style.display = on ? 'none' : 'block';
    if (P.ov) P.ov.style.display = on ? 'none' : 'block';
    const mi = P.mapInfo;
    if (mi) mi.hidden = !on;
    if (!on) { P.schedule(); return; }
    if (!P.zone) {
      if (mi) mi.textContent = P.tokyo ? '地図: この点群は旧日本測地系 (Tokyo Datum) なので、自動では重ねません (数百 m ずれます)。系を選ぶと JGD2011 とみなして重ねます'
        : '地図: 平面直角座標系 (第 I〜XIX 系) を選んでください';
      return;
    }
    try {
      P.pmap = new PointMap(P.mapBox, ps, P.zone, P.swap, P.mode === 'diff' ? 'height' : P.mode);
      P.syncMap();
      if (P.baseSel) P.pmap.setBase(P.baseSel.value as 'std' | 'photo');
      if (mi) mi.textContent = '地図: 第 ' + P.zone + ' 系 (JGD2011) として重ねています' + (P.tokyo ? ' (元は旧日本測地系なので、数百 m ずれます)' : '') + (navigator.onLine ? '' : ' (インターネットに繋がっていないため、背景の地図は出ません)') + ' ・ 向きが合わなければ X↔Y か系を変えてください';
    } catch (e) {
      if (mi) mi.textContent = '地図に重ねられません。' + failReason(e);
    }
  },

  // ---- 測定 (【変更 0.1072】距離だけでなく、点・角度・面積・折れ線。結果は一覧に残す) ----
  setMeasure(on: boolean) {
    const P = PointView;
    if (on && (P.profPicking)) { P.profPicking = false; P.profA = null; if (P.profBtn) P.profBtn.setAttribute('aria-pressed', String(!!P.prof)); }
    P.measuring = on;
    P.picks = []; P.pickIdx = [];
    if (P.measBtn) P.measBtn.setAttribute('aria-pressed', String(on));
    if (P.kindSel) P.kindSel.hidden = !on;
    if (P.canvas) P.canvas.style.cursor = on ? 'crosshair' : '';
    P.showHint();
    P.showMeasure();
    P.renderResults();
    P.schedule();
  },
  showHint() {   // 計測の操作の案内を出す
    const P = PointView;
    if (!P.hint) return;
    const k = P.measKind;
    if (P.cropping) { P.hint.textContent = P.cropClosed ? '切り出し: 右の欄で「内側を残す」か「外側を残す」を選ぶ ・ Esc で描き直す' : '切り出し: 画面で多角形の頂点をクリック (' + P.cropPoly.length / 2 + ' 点) ・ Enter かダブルクリックで閉じる ・ Backspace で 1 点戻す ・ Esc で取り消し ・ 回転・移動は頂点を置く前に'; return; }   // 【追加 0.1076】
    if (P.profPicking) { P.hint.textContent = '断面図: 平面で線の始め (A) と終わり (B) の点をクリック ・ Esc で取り消し'; return; }
    P.hint.textContent = !P.measuring ? 'ドラッグで回転 ・ 右ドラッグ / Shift+ドラッグで移動 ・ ホイールで拡大縮小 ・ 0 で全体'
      : '測定中 (' + MEASURE_LABEL[k] + '): 点をクリック' + (MEASURE_POINTS[k] === 0 ? ' ・ Enter かダブルクリックで終える' : '') + ' ・ Backspace で 1 点戻す ・ Esc で取り消し ・ 回転などの操作はそのまま使えます';
  },
  // クリックした場所に一番近い (手前の) 点を取る。見えている点 (断面の外は除く) だけが対象
  pick(cx: number, cy: number) {
    const P = PointView, ps = P.ps, vp = P.vp, cv = P.canvas;
    if (!ps || !vp || !cv) return;
    const r = cv.getBoundingClientRect();
    const px = cx - r.left, py = cy - r.top, W = r.width, H = r.height;
    const R2 = 14 * 14;
    const cl = P.clipRange(), ca = P.clipAxis;
    // 【変更 0.813】描いた点の上 (点の半径の内) にある点のうち一番手前を選ぶ。その中に無ければ、カーソルに一番近い点 (同じ近さなら手前)。
    // 0.766 までは 14 px の内で一番手前を選び、カーソルの真下の点より、離れた手前の点を測った (0.680 のレビューの点群測定のクリック位置)
    const hit = Math.max(1, P.size) / 2 + 1, H2 = hit * hit;
    // 【変更 0.9811】点を探す回りは計算の部品 (points/view.rs の pts_view_pick)。隠した分類・範囲の外の点は選ばない (0.1071)
    let shown = P.shownMask();
    if (P.diff && P.cmpShow) shown = diffShownMask(P.diff, P.cmpShow, P.cmpTol, shown);   // 【追加 0.14371】差の絞り込みで画面に出ていない点は選ばない
    const best = withPts((q) => q.k.pts_view_pick(ps.n, q.hold(ps.pos), ca, cl[0], cl[1], q.put(shown), P.swap ? 1 : 0, q.f64(vp), W, H, px, py, R2, H2), ps.pos);
    if (best < 0) return;
    if (P.profPicking) { P.profPick(best); return; }   // 【追加 0.1073】断面図の線の端
    P.addPick(best);
  },
  /* 【追加 0.1072】選んだ点を足す。その種類の点の数になったら測り終える */
  addPick(i: number) {
    const P = PointView, ps = P.ps;
    if (!ps) return;
    const n = MEASURE_POINTS[P.measKind];
    if (n === 0 && P.pickIdx.length && P.pickIdx[P.pickIdx.length - 1] === i) return;   // ダブルクリックの 2 回目
    P.picks.push([ps.pos[i * 3], ps.pos[i * 3 + 1], ps.pos[i * 3 + 2]]);
    P.pickIdx.push(i);
    if (n > 0 && P.picks.length >= n) { P.finishMeasure(); return; }
    P.showMeasure();
    P.schedule();
  },
  /* 【追加 0.1072】今の点で測り終えて、結果を一覧に足す (点が足りなければ何もしない) */
  finishMeasure() {
    const P = PointView, ps = P.ps;
    if (!ps || !P.measuring) return;
    const k = P.measKind;
    if (P.picks.length < MEASURE_MIN[k]) return;
    const extra: [string, string][] = [];
    if (k === 'point') {
      const i = P.pickIdx[0];
      if (ps.cls) extra.push(['分類', ps.cls[i] + ' ' + className(ps.cls[i])]);
      if (ps.inten) extra.push(['強度', Math.round(ps.inten[i] * 1000) / 10 + ' %']);
      if (ps.col) extra.push(['色', 'RGB ' + ps.col[i * 3] + ' ' + ps.col[i * 3 + 1] + ' ' + ps.col[i * 3 + 2]]);
    }
    P.results.push({ kind: k, pts: P.picks.slice(), values: measureValues(k, P.picks, ps.org, P.unit, extra) });
    P.picks = []; P.pickIdx = [];
    P.showMeasure();
    P.renderResults();
    P.schedule();
  },
  /* 【追加 0.1072】測った結果の一覧 (右下)。結果があるか、測定中のときだけ出す */
  buildResults(wrap: HTMLElement) {
    const P = PointView;
    const box = document.createElement('div');
    box.className = 'pv-results';
    box.hidden = true;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', '測った結果');
    const head = document.createElement('div');
    head.className = 'pv-panel-head';
    const t = document.createElement('span'); t.textContent = '測った結果';
    const bs = document.createElement('span');
    // 見出しの横にボタンを 1 つ足す
    const b = (text: string, title: string, fn: () => void) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = text; x.title = title; x.addEventListener('click', fn); bs.appendChild(x); return x; };
    b('CSV', '測った結果を CSV で保存する', () => P.saveResults());
    b('すべて消す', '測った結果を全部消す', () => { P.results = []; P.renderResults(); P.schedule(); });
    head.append(t, bs);
    const list = document.createElement('ol');
    list.className = 'pv-res-list';
    box.append(head, list);
    box.addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) e.stopPropagation(); });
    wrap.appendChild(box);
    P.resBox = box; P.resList = list;
  },
  // 測った結果の一覧を書き直す
  renderResults() {
    const P = PointView, box = P.resBox, list = P.resList;
    if (!box || !list) return;
    box.hidden = !P.results.length && !P.measuring;
    P.layoutSide();
    list.textContent = '';
    if (!P.results.length) { const li = document.createElement('li'); li.className = 'pv-res-empty'; li.textContent = 'まだありません'; list.appendChild(li); return; }
    P.results.forEach((r, i) => {
      const li = document.createElement('li');
      const h = document.createElement('div');
      h.className = 'pv-res-head';
      const name = document.createElement('b'); name.textContent = '#' + (i + 1) + ' ' + MEASURE_LABEL[r.kind];
      const del = document.createElement('button'); del.type = 'button'; del.textContent = '×'; del.title = 'この結果を消す'; del.setAttribute('aria-label', '#' + (i + 1) + ' を消す');
      del.addEventListener('click', () => { P.results.splice(i, 1); P.renderResults(); P.schedule(); });
      h.append(name, del);
      const v = document.createElement('div');
      v.textContent = r.values.map(([k, x]) => k + ' ' + x).join(' ・ ');
      li.append(h, v);
      list.appendChild(li);
    });
  },
  saveResults() {   // 計測の結果を CSV で保存する
    const P = PointView, ps = P.ps;
    if (!ps || !P.results.length) return;
    const blob = new Blob(['\ufeff' + measureCsv(P.results, ps.org, P.unit)], { type: 'text/csv' });
    downloadBlob(blob, '点群の測定.csv');   // 【変更 0.1249】共通の downloadBlob に
  },
  showMeasure() {   // 計測の欄を書き直す
    const P = PointView, el = P.measInfo;
    if (!el) return;
    el.hidden = !P.measuring;
    if (!P.measuring) return;
    const k = P.measKind, n = MEASURE_POINTS[k], got = P.picks.length;
    if (!got && P.results.length) {   // 直前の結果 (一覧の最後) を 1 行で
      const r = P.results[P.results.length - 1];
      el.textContent = MEASURE_LABEL[r.kind] + ': ' + r.values.slice(0, 4).map(([a, b]) => a + ' ' + b).join(' ・ ');
      return;
    }
    el.textContent = '測定 (' + MEASURE_LABEL[k] + '): ' + (n ? (got + 1) + ' 点目をクリック' : got + ' 点。' + (got >= MEASURE_MIN[k] ? 'Enter かダブルクリックで終える' : '点をクリック'));
  },
  /* 原点からの差の点を画面の位置 (CSS 画素) にする。後ろ (見る人の後ろ) なら null */
  toScreen(p: number[], W: number, H: number): [number, number] | null {
    const P = PointView, vp = P.vp;
    if (!vp) return null;
    const x = P.swap ? p[1] : p[0], y = P.swap ? p[0] : p[1], z = p[2];
    const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (w <= 0) return null;
    return [((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w * 0.5 + 0.5) * W, (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w * 0.5) * H];
  },
  // 3D の上に重ねる印 (測った点と線・断面の線・切り出しの枠) を描く
  drawOverlay() {
    const P = PointView, ov = P.ov, cv = P.canvas, vp = P.vp;
    if (!ov || !cv || !vp) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (ov.width !== Math.round(W * dpr) || ov.height !== Math.round(H * dpr)) { ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); }
    const c = ov.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    c.font = '13px sans-serif';
    // 【変更 0.1072】残した結果 (黄) と、測っている途中の点 (水色) を描く
    const shape = (pts: number[][], kind: MeasureKind, color: string, label: string) => {
      const q = pts.map(p => P.toScreen(p, W, H));
      if (q.some(v => !v)) return;
      const s = q as [number, number][];
      c.lineWidth = 2; c.strokeStyle = color; c.fillStyle = color;
      if (s.length > 1) {
        c.beginPath(); c.moveTo(s[0][0], s[0][1]);
        for (let i = 1; i < s.length; i++) c.lineTo(s[i][0], s[i][1]);
        if (kind === 'area' && s.length > 2) { c.closePath(); c.globalAlpha = 0.18; c.fill(); c.globalAlpha = 1; }
        c.stroke();
      }
      for (const v of s) { c.beginPath(); c.arc(v[0], v[1], 4.5, 0, Math.PI * 2); c.stroke(); }
      if (!label) return;
      let lx = 0, ly = 0;
      if (kind === 'angle') { lx = s[1][0]; ly = s[1][1]; }
      else if (kind === 'dist') { lx = (s[0][0] + s[1][0]) / 2; ly = (s[0][1] + s[1][1]) / 2; }
      else if (kind === 'line') { lx = s[s.length - 1][0]; ly = s[s.length - 1][1]; }
      else { for (const v of s) { lx += v[0] / s.length; ly += v[1] / s.length; } }
      const tw = c.measureText(label).width;
      c.fillStyle = 'rgba(0,0,0,0.75)'; c.fillRect(lx - tw / 2 - 5, ly - 22, tw + 10, 20);
      c.fillStyle = color; c.fillText(label, lx - tw / 2, ly - 7);
    };
    P.results.forEach((r, i) => {
      const v = r.values[r.kind === 'point' ? 2 : 0];
      shape(r.pts, r.kind, '#ffcc00', '#' + (i + 1) + ' ' + (r.kind === 'point' ? 'z ' : '') + v[1]);
    });
    if (P.measuring && P.picks.length) shape(P.picks, P.measKind, '#4dd0e1', '');
    // 【追加 0.1073】断面図の線と帯 (紫)
    const A = P.profA, B = P.profB;
    if (A) {
      c.strokeStyle = '#e040fb'; c.fillStyle = '#e040fb'; c.lineWidth = 2;
      const a = P.toScreen(A, W, H);
      if (a) { c.beginPath(); c.arc(a[0], a[1], 5, 0, Math.PI * 2); c.stroke(); c.fillText('A', a[0] + 7, a[1] - 7); }
      if (B) {
        const [l1, l2] = shiftLine(A, B, P.profW / 2), [r1, r2] = shiftLine(A, B, -P.profW / 2);
        const q = [l1, l2, r2, r1].map(p => P.toScreen(p, W, H)), b = P.toScreen(B, W, H);
        if (q.every(v => v)) {
          const s = q as [number, number][];
          c.beginPath(); c.moveTo(s[0][0], s[0][1]); for (let i = 1; i < 4; i++) c.lineTo(s[i][0], s[i][1]); c.closePath();
          c.globalAlpha = 0.2; c.fill(); c.globalAlpha = 1; c.lineWidth = 1; c.stroke();
        }
        if (a && b) { c.lineWidth = 2; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); c.fillText('B', b[0] + 7, b[1] - 7); }
      }
    }
    P.drawCropPoly(c);   // 【追加 0.1076】
  },
  /* 【追加 0.1076】切り出しの多角形 (画面の座標で持つので、そのまま描く) */
  drawCropPoly(c: CanvasRenderingContext2D) {
    const P = PointView, q = P.cropPoly;
    if (!P.cropping || !q.length) return;
    c.lineWidth = 2; c.strokeStyle = '#ff9f1a'; c.fillStyle = '#ff9f1a';
    c.beginPath(); c.moveTo(q[0], q[1]);
    for (let k = 2; k < q.length; k += 2) c.lineTo(q[k], q[k + 1]);
    if (P.cropClosed) { c.closePath(); c.globalAlpha = 0.15; c.fill(); c.globalAlpha = 1; }
    else if (P.cropMouse) { c.lineTo(P.cropMouse[0], P.cropMouse[1]); c.setLineDash([5, 4]); c.lineTo(q[0], q[1]); }
    c.stroke(); c.setLineDash([]);
    for (let k = 0; k < q.length; k += 2) { c.beginPath(); c.arc(q[k], q[k + 1], 3.5, 0, Math.PI * 2); c.fill(); }
  },
  // ---- 【追加 0.1076】切り出し・書き出し ----
  openCrop() {
    const P = PointView, ps = P.ps, side = P.sideEl;
    if (!ps || !side) return;
    if (P.measuring) P.setMeasure(false);
    if (P.profPicking) P.closeProfile();
    if (!P.cropBox) P.buildCrop(side, ps);
    if (P.cropBox) P.cropBox.hidden = false;
    if (P.cropBtn) P.cropBtn.setAttribute('aria-pressed', 'true');
    P.startCropPoly();
    P.layoutSide();
  },
  closeCrop() {   // 切り出しを閉じる
    const P = PointView;
    P.cropping = false; P.cropPoly = []; P.cropClosed = false; P.cropMouse = null;
    if (P.cropBox) P.cropBox.hidden = true;
    if (P.cropBtn) P.cropBtn.setAttribute('aria-pressed', 'false');
    if (P.canvas && !P.measuring) P.canvas.style.cursor = '';
    P.layoutSide(); P.showHint(); P.schedule(); P.focus();
  },
  startCropPoly() {   // 切り出しの囲みを描き始める
    const P = PointView;
    P.cropping = true; P.cropPoly = []; P.cropClosed = false; P.cropMouse = null;
    if (P.canvas) P.canvas.style.cursor = 'crosshair';
    P.syncCrop(); P.showHint(); P.schedule();
  },
  clearCropPoly() { PointView.startCropPoly(); },   // 囲みを初めから描き直す
  cropVertex(x: number, y: number) {   // 囲みに頂点を足す
    const P = PointView, q = P.cropPoly;
    if (P.cropClosed) return;
    const n = q.length;
    if (n && Math.hypot(q[n - 2] - x, q[n - 1] - y) < 4) return;   // ダブルクリックの 2 回目など、同じ所は足さない
    q.push(x, y);
    P.showHint(); P.drawOverlay();
  },
  finishCropPoly() {   // 囲みを閉じる (3 点以上のとき)
    const P = PointView;
    if (!P.cropping || P.cropClosed || P.cropPoly.length < 6) return;
    P.cropClosed = true; P.cropMouse = null;
    P.syncCrop(); P.showHint(); P.drawOverlay();
  },
  /* 多角形の内側 (inside) か外側の点だけを残す (前に残した点と重ねる) */
  applyCrop(inside: boolean) {
    const P = PointView, ps = P.ps, vp = P.vp, cv = P.canvas;
    if (!ps || !vp || !cv || !P.cropClosed) return;
    P.setKeep(cropKeep(ps.pos, ps.n, vp, P.swap, cv.clientWidth, cv.clientHeight, P.cropPoly, P.keep, inside));   // 【変更 0.9811】計算の部品
    P.startCropPoly();
  },
  /* 残す点を描画部品に渡す (null は全部に戻す) */
  setKeep(keep: Uint8Array | null) {
    const P = PointView, gl = P.gl;
    if (!gl || !P.prog || !P.vao) return;
    P.keep = keep;
    const loc = gl.getAttribLocation(P.prog, 'aKeep');
    gl.bindVertexArray(P.vao);
    if (keep && loc >= 0) {
      if (!P.keepBuf) P.keepBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, P.keepBuf);
      gl.bufferData(gl.ARRAY_BUFFER, keep, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 1, gl.UNSIGNED_BYTE, false, 0, 0);
    } else if (loc >= 0) {
      gl.disableVertexAttribArray(loc);
      gl.vertexAttrib4f(loc, 1, 0, 0, 1);
    }
    gl.bindVertexArray(null);
    if (!keep && P.keepBuf) { gl.deleteBuffer(P.keepBuf); P.keepBuf = null; }
    P.refreshProfile();
    P.syncCrop();
    P.schedule();
  },
  /* 残した点の広がりに見る範囲を合わせる (残していなければ全体) */
  fitKept() {
    const P = PointView, ps = P.ps, k = P.keep;
    if (!ps || !k) { P.fit(); return; }
    const b = withPts(q => { q.k.point_kept_box(q.hold(ps.pos), q.put(k), ps.n); return takeF64(q.k); }, ps.pos);   // 【変更 0.11946】範囲は points/measure.rs
    if (!b.length) return;
    const mn = b.subarray(0, 3), mx = b.subarray(3);
    const c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    P.tg = P.swap ? [c[1], c[0], c[2]] : c;
    P.radius = Math.max(1e-6, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2);
    P.dist = P.radius * 2.2;
    P.schedule();
  },
  /* 残した点の数 (use があればそれも満たす点) */
  countKept(use?: Uint8Array | null): number {   // 【変更 0.9811】use は印の並び。数えるのは計算の部品 (pts_view_count)
    const P = PointView, ps = P.ps;
    if (!ps) return 0;
    const keep = P.keep;
    return withPts((q) => q.k.pts_view_count(ps.n, q.put(keep), q.put(use)), ps.pos);
  },
  syncCrop() {   // 切り出しの欄を今の状態に合わせる
    const P = PointView, ps = P.ps;
    if (!ps) return;
    const kept = P.keep ? P.countKept() : ps.n;
    const t = '残した点 ' + kept.toLocaleString('ja-JP') + ' / ' + ps.n.toLocaleString('ja-JP') + ' 点';
    if (P.cropStat) P.cropStat.textContent = t + (ps.total > ps.n ? ' (読み込みで全体 ' + ps.total.toLocaleString('ja-JP') + ' 点から間引いた点。書き出すのもこの点です)' : '');
    if (P.cropInfo) { P.cropInfo.hidden = !P.keep; P.cropInfo.textContent = '切り出し: ' + t; }
    for (const b of P.cropApply) b.disabled = !P.cropClosed;
  },
  // 切り出し・書き出しの欄を作る
  buildCrop(wrap: HTMLElement, ps: PointSet) {
    const P = PointView;
    const box = htmlEl('div', 'pv-panel pv-crop');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', '切り出し・書き出し');
    const head = htmlEl('div', 'pv-panel-head');
    const close = htmlEl('button', 'pv-panel-close', '閉じる'); close.type = 'button'; close.title = '欄を閉じる (残した点はそのまま)';
    close.addEventListener('click', () => P.closeCrop());
    head.append(htmlEl('span', undefined, '切り出し・書き出し'), close);
    box.appendChild(head);
    box.addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) e.stopPropagation(); });
    // 道具の欄にボタンを作る
    const b = (text: string, title: string, fn: () => void) => { const x = htmlEl('button', undefined, text); x.type = 'button'; x.title = title; x.addEventListener('click', () => { fn(); P.focus(); }); return x; };
    const s1 = htmlEl('div', 'pv-sec');
    s1.appendChild(htmlEl('div', 'pv-sec-title', '多角形で切る (今の見る向きで)'));
    const inB = b('内側を残す', '多角形の内側に写る点だけを残す', () => P.applyCrop(true));
    const outB = b('外側を残す', '多角形の内側に写る点を外す', () => P.applyCrop(false));
    P.cropApply = [inB, outB];
    const r1 = htmlEl('div', 'pv-row'); r1.append(inB, outB);
    const r2 = htmlEl('div', 'pv-row');
    r2.append(b('描き直す', '多角形を消して描き直す', () => P.startCropPoly()), b('残した点に合わせる', '残した点が画面いっぱいになるように見る', () => P.fitKept()), b('全部に戻す', '切り出しをやめて、全部の点を出す', () => P.setKeep(null)));
    const stat = htmlEl('div', 'pv-cmp-status', ''); stat.setAttribute('role', 'status');
    P.cropStat = stat;
    s1.append(r1, r2, stat);
    const s2 = htmlEl('div', 'pv-sec');
    s2.appendChild(htmlEl('div', 'pv-sec-title', '書き出す'));
    const hl = htmlEl('label', 'pv-row');
    const hc = htmlEl('input'); hc.type = 'checkbox'; hc.checked = true;
    hl.append(hc, document.createTextNode('隠した分類・範囲の外の点は書き出さない'));
    // 書き出す点を選ぶ関数。「隠した点は書き出さない」なら表示中の点、そうでなければ切り出した点 (無ければ全部)
    const use = () => (hc.checked ? P.shownMask() : null) || P.keep;   // 【変更 0.9811】印の並び (null は全部)
    const base = (P.file ? P.file.name : '点群').replace(/\.[^.]+$/, '') + (P.keep ? '_切り出し' : '');
    const r3 = htmlEl('div', 'pv-row');
    r3.append(
      b('LAS', '残した点を LAS 1.2 で保存する (座標は 1 mm 刻み。色・強度・分類も)', () => {
        const u = use(), n = P.countKept(u);
        if (!n) { stat.textContent = '書き出す点がありません'; return; }
        P.download(new Blob([lasBytes(ps, u, epsgOf(ps.cs, wktRootEpsg))], { type: 'application/octet-stream' }), base + (P.keep ? '' : '_書き出し') + '.las');
      }),
      b('CSV', '残した点を CSV で保存する (座標・強度・分類・色、比べているときは差も)', () => {
        const u = use();
        if (!P.countKept(u)) { stat.textContent = '書き出す点がありません'; return; }
        P.download(new Blob(['\ufeff', ...pointsCsv(ps, u, P.unit, P.diff)], { type: 'text/csv' }), base + (P.keep ? '' : '_書き出し') + '.csv');
      }));
    s2.append(hl, r3);
    box.append(s1, s2);
    wrap.appendChild(box);
    P.cropBox = box;
  },
  // ---- 【追加 0.1077】点群から格子 ----
  toggleGrid(open?: boolean) {
    const P = PointView, ps = P.ps, side = P.sideEl;
    if (!ps || !side) return;
    if (!P.gridBox) P.buildGrid(side, ps);
    const box = P.gridBox as HTMLElement;
    const on = open === undefined ? box.hidden : open;
    box.hidden = !on;
    if (P.gridBtn) P.gridBtn.setAttribute('aria-pressed', String(on));
    P.layoutSide();
    if (!on) P.focus();
  },
  // ---- 【追加 0.1426】E57 の写真 ----
  togglePhotos(open?: boolean) {
    const P = PointView, ps = P.ps, side = P.sideEl;
    if (!ps || !side || !ps.images?.length) return;
    if (!P.photoBox) P.buildPhotos(side, ps);
    const box = P.photoBox as HTMLElement;
    const on = open === undefined ? box.hidden : open;
    box.hidden = !on;
    if (P.photoBtn) P.photoBtn.setAttribute('aria-pressed', String(on));
    P.layoutSide();
    if (!on) P.focus();
  },
  // E57 の写真の欄を作る
  buildPhotos(wrap: HTMLElement, ps: PointSet) {
    const P = PointView;
    const box = htmlEl('div', 'pv-panel pv-photos');
    box.hidden = true;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'E57 の写真');
    const head = htmlEl('div', 'pv-panel-head');
    const close = htmlEl('button', 'pv-panel-close', '閉じる'); close.type = 'button';
    close.addEventListener('click', () => P.togglePhotos(false));
    head.append(htmlEl('span', undefined, 'E57 の写真 (' + ps.images!.length + ' 枚)'), close);
    box.appendChild(head);
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); P.togglePhotos(false); } else if (e.key.startsWith('Arrow')) e.stopPropagation(); });
    const sel = htmlEl('select'); sel.title = '写真を選ぶ'; sel.setAttribute('aria-label', '写真を選ぶ');
    ps.images!.forEach((im, i) => { const o = htmlEl('option', undefined, (i + 1) + '. ' + im.name + ' (' + im.rep + (im.w && im.h ? '、' + im.w + ' × ' + im.h : '') + '、' + im.type.toUpperCase() + ')'); o.value = String(i); sel.appendChild(o); });
    const save = htmlEl('button', undefined, '保存'); save.type = 'button'; save.title = '写真をファイルに保存する';
    const img = htmlEl('img', 'pv-photo-img'); img.alt = '';
    const stat = htmlEl('div', 'pv-cmp-status', ''); stat.setAttribute('role', 'status');
    let cur: Blob | null = null, seq = 0;
    const show = async () => {   // 選んだ写真を出す
      const file = P.file, im = ps.images![Number(sel.value)];
      if (!file || !im) return;
      const my = ++seq;
      stat.textContent = '読んでいます…'; cur = null;
      try {
        const b = await PointRead.e57Image(file, im);
        if (my !== seq || P.photoBox !== box) return;
        if (P.photoUrl) URL.revokeObjectURL(P.photoUrl);
        P.photoUrl = URL.createObjectURL(b); cur = b;
        img.src = P.photoUrl; img.alt = im.name;
        stat.textContent = '';
      } catch (e) {
        if (my === seq) { img.removeAttribute('src'); stat.textContent = failText('この写真', e); }
      }
    };
    sel.addEventListener('change', () => void show());
    save.addEventListener('click', () => {
      const im = ps.images![Number(sel.value)];
      if (cur && im) P.download(cur, (P.file ? P.file.name.replace(/\.[^.]+$/, '') : 'E57') + '_' + im.name.replace(/[\\/:*?"<>|]/g, '_') + (im.type === 'png' ? '.png' : '.jpg'));
    });
    const r1 = htmlEl('div', 'pv-row'); r1.append(sel, save);
    box.append(r1, img, stat);
    wrap.appendChild(box);
    P.photoBox = box;
    void show();
  },
  /* 格子の座標系 (地図に重ねる系)。選んだ系、無ければ LAS の EPSG 番号から */
  gridCrs(): GridCrs {
    const P = PointView, ps = P.ps as PointSet;
    if (P.tokyo) return { kind: 'tokyo', label: '旧日本測地系 (点群の座標系)' };
    // 【変更 0.1513】EPSG の番号は plane-coords の zoneOfEpsg で見る (JGD2024 の複合の座標系も。旧日本測地系の番号なら旧日本測地系)。
    // 0.1512 までは JGD2011・JGD2000 の番号だけを見ていた
    const ez = P.zone ? null : zoneOfEpsg(epsgOf(ps.cs, wktRootEpsg));
    if (ez?.tokyo) return { kind: 'tokyo', label: '旧日本測地系 (点群の座標系)' };
    const z = P.zone || ez?.zone;
    return z ? { kind: 'plane', zone: z, label: '平面直角座標 第 ' + z + ' 系 (点群の座標系)' } : { kind: 'unknown', label: '点群の座標のまま (座標系は分かりません)' };
  },
  // 点群から格子 (DEM) を作る欄を作る
  buildGrid(wrap: HTMLElement, ps: PointSet) {
    const P = PointView;
    const box = htmlEl('div', 'pv-panel pv-grid');
    box.hidden = true;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', '点群から格子');
    const head = htmlEl('div', 'pv-panel-head');
    const close = htmlEl('button', 'pv-panel-close', '閉じる'); close.type = 'button';
    close.addEventListener('click', () => P.toggleGrid(false));
    head.append(htmlEl('span', undefined, '点群から格子 (グリッドデータ)'), close);
    box.appendChild(head);
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); P.toggleGrid(false); } else if (e.key.startsWith('Arrow')) e.stopPropagation(); });
    const auto = autoCell(ps.min, ps.max, ps.n);
    const cellSel = htmlEl('select'); cellSel.title = '升の大きさ'; cellSel.setAttribute('aria-label', '升の大きさ');
    for (const v of [0.1, 0.25, 0.5, 1, 2, 5, 10, 20]) { const o = htmlEl('option', undefined, '升 ' + v + ' m' + (v === auto ? ' (点の間隔から)' : '')); o.value = String(v); cellSel.appendChild(o); }
    if (!Array.from(cellSel.options).some(o => Number(o.value) === auto)) { const o = htmlEl('option', undefined, '升 ' + auto + ' m (点の間隔から)'); o.value = String(auto); cellSel.appendChild(o); }
    cellSel.value = String(auto);
    const statSel = htmlEl('select'); statSel.title = '升の高さの取り方'; statSel.setAttribute('aria-label', '升の高さの取り方');
    for (const k of ['mean', 'min', 'max'] as GridStat[]) { const o = htmlEl('option', undefined, GRID_STAT_LABEL[k]); o.value = k; statSel.appendChild(o); }
    const hl = htmlEl('label', 'pv-row');
    const hc = htmlEl('input'); hc.type = 'checkbox'; hc.checked = true;
    hl.append(hc, document.createTextNode('隠した分類・切り出しで外した点は使わない'));
    const note = htmlEl('div', 'pv-cmp-status', '地表の格子 (DEM) にするときは、「色・分類」で地表 (2) だけを出してから作ってください');
    const stat = htmlEl('div', 'pv-cmp-status', ''); stat.setAttribute('role', 'status');
    const make = () => {   // 今の設定で格子を作る
      const use = hc.checked ? P.shownMask() : null;
      const g = cloudToGrid(ps, Number(cellSel.value), statSel.value as GridStat, use, P.swap, P.gridCrs());
      if (!g) stat.textContent = '格子にする点がありません';
      return g;
    };
    // 道具の欄にボタンを作る
    const b = (text: string, title: string, fn: () => void) => { const x = htmlEl('button', undefined, text); x.type = 'button'; x.title = title; x.addEventListener('click', fn); return x; };
    const r1 = htmlEl('div', 'pv-row'); r1.append(cellSel, statSel);
    const r2 = htmlEl('div', 'pv-row');
    r2.append(
      b('段彩で見る', '格子を段彩・等高線・3D の面で見る (「点群」で点群に戻る。点群は読み直す)', () => {
        const g = make(), host = P.host, file = P.file;
        if (!g || !host || !file) return;
        P.dispose();
        GridView.showData(host, g, () => { GridView.dispose(); void PointView.show(host, file); });
      }),
      b('ASC', '格子を ESRI ASCII グリッド (.asc) で保存する', () => {
        const g = make();
        if (!g) return;
        stat.textContent = g.nx + ' × ' + g.ny + ' 升 (升 ' + g.aff.a + ' m) を書き出しました';
        P.download(new Blob(gridAsc(g), { type: 'text/plain' }), (P.file ? P.file.name.replace(/\.[^.]+$/, '') : '点群') + '_格子' + g.aff.a + 'm.asc');
      }));
    box.append(r1, hl, r2, note, stat);
    wrap.appendChild(box);
    P.gridBox = box;
  },
  download(blob: Blob, name: string) {   // ファイルに保存する
    downloadBlob(blob, name);   // 【変更 0.1249】共通の downloadBlob に
  },
  // ---- 【追加 0.1073】断面図 ----
  startProfile() {
    const P = PointView;
    if (P.measuring) P.setMeasure(false);
    P.closeProfile();
    P.profPicking = true; P.profA = null; P.profB = null; P.profShift = 0;
    if (P.profBtn) P.profBtn.setAttribute('aria-pressed', 'true');
    if (P.canvas) P.canvas.style.cursor = 'crosshair';
    P.top();
    P.showHint();
  },
  profPick(i: number) {   // 断面の端の点を選ぶ
    const P = PointView, ps = P.ps;
    if (!ps) return;
    const p = [ps.pos[i * 3], ps.pos[i * 3 + 1], ps.pos[i * 3 + 2]];
    if (!P.profA) { P.profA = p; P.schedule(); return; }
    if (Math.hypot(p[0] - P.profA[0], p[1] - P.profA[1]) <= 0) return;   // 同じ所は線にならない
    P.profB = p;
    P.profPicking = false;
    if (P.canvas) P.canvas.style.cursor = '';
    P.showHint();
    P.openProfile();
  },
  /* 点の色の付け方 (今のもの。断面図が使う)。【変更 0.11971】点ごとの色は rust/kernels の pts_prof_draw が決める */
  profilePaint(): ProfilePaint {
    const P = PointView, ps = P.ps as PointSet;
    const [lo, hi] = P.colorRange();
    const [mode, data]: [ProfilePaint['mode'], ProfilePaint['data']] = P.mode === 'diff' ? [4, P.diff] : P.mode === 'rgb' && ps.col ? [0, ps.col]
      : P.mode === 'class' ? [3, ps.cls] : P.mode === 'inten' ? [2, ps.inten] : [1, null];
    return { mode, data, lo, hi, tol: P.cmpTol, table: classTable(new Set()) };
  },
  // 2 点の間の断面の図を開く
  openProfile() {
    const P = PointView, ps = P.ps, wrap = P.mapBox;
    if (!ps || !wrap || !P.profA || !P.profB) return;
    // 数の表し方 (小数 2 桁まで)
    const f = (v: number) => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
    P.prof = new ProfileView(wrap, {
      unit: P.unit, org: ps.org, width: P.profW,
      pos: ps.pos, paint: () => P.profilePaint(),
      dark: () => P.dark,
      title: () => {
        const A = P.profA as number[], B = P.profB as number[];
        return 'A (' + f(A[0] + ps.org[0]) + ', ' + f(A[1] + ps.org[1]) + ') → B (' + f(B[0] + ps.org[0]) + ', ' + f(B[1] + ps.org[1]) + ')' +
          (P.profShift ? ' ・ 最初の線から ' + (P.profShift > 0 ? '左へ ' : '右へ ') + f(Math.abs(P.profShift)) + ' ' + P.unit : '') + ' ・ 幅 ' + P.profW + ' ' + P.unit;
      },
      onStep: (dir, step) => {
        if (!P.profA || !P.profB) return;
        [P.profA, P.profB] = shiftLine(P.profA, P.profB, dir * step);
        P.profShift += dir * step;
        P.updateProfile(true); P.schedule();
      },
      onSwap: () => { const t = P.profA; P.profA = P.profB; P.profB = t; P.profShift = -P.profShift; P.updateProfile(false); P.schedule(); },
      onWidth: w => { P.profW = w; P.updateProfile(true); P.schedule(); },
      onClose: () => P.closeProfile(),
      saveCsv: () => P.saveProfileCsv(),
      surface: () => {   // 【追加 0.1074】比べている設計面の線
        const cmp = P.cmp, A = P.profA, B = P.profB;
        if (!cmp || !cmp.diff || !A || !B) return null;
        const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
        return (t: number) => cmp.zAt(A[0] + (B[0] - A[0]) * t / L, A[1] + (B[1] - A[1]) * t / L);
      }
    });
    wrap.classList.add('pv-has-prof');
    P.layoutSide();
    P.updateProfile(false);
    P.schedule();
  },
  updateProfile(keep: boolean) {   // 断面の帯の点を取り直して断面図を描く
    const P = PointView, ps = P.ps;
    if (!ps || !P.prof || !P.profA || !P.profB) return;
    const band = extractBand(ps.pos, ps.n, P.profA, P.profB, P.profW, P.shownMask());
    P.prof.setBand(band, Math.hypot(P.profB[0] - P.profA[0], P.profB[1] - P.profA[1]), keep);
  },
  /* 色・分類を変えたとき、断面図も描き直す */
  refreshProfile() { if (PointView.prof) PointView.updateProfile(true); if (PointView.cmp) PointView.cmp.refresh(); },
  saveProfileCsv() {   // 断面の点を CSV で保存する
    const P = PointView, ps = P.ps, pr = P.prof;
    if (!ps || !pr || !pr.band) return;
    const blob = new Blob(['\ufeff', ...bandCsv(pr.band, ps.pos, ps.org, P.unit)], { type: 'text/csv' });
    downloadBlob(blob, '断面図の点.csv');   // 【変更 0.1249】共通の downloadBlob に
  },
  closeProfile() {   // 断面図を閉じる
    const P = PointView;
    if (P.prof) { P.prof.dispose(); P.prof = null; }
    P.profPicking = false; P.profA = null; P.profB = null; P.profShift = 0;
    if (P.mapBox) P.mapBox.classList.remove('pv-has-prof');
    if (P.profBtn) P.profBtn.setAttribute('aria-pressed', 'false');
    if (P.canvas && !P.measuring) P.canvas.style.cursor = '';
    P.layoutSide();
    P.showHint();
    P.schedule();
  },

  // ---- 【追加 0.1074】設計面と比べる ----
  openCompare() {
    const P = PointView, ps = P.ps, side = P.sideEl;
    if (!ps || !side || P.cmp) return;
    P.cmp = new ComparePanel(side, {
      ps, unit: P.unit, file: P.file,
      shown: () => P.shownTest(),
      hidden: () => P.hidden,
      apply: d => P.setDiff(d),
      changed: () => { if (P.cmp) { P.cmpTol = P.cmp.tol; P.cmpShow = P.cmp.show; } P.syncStyle(); P.schedule(); },
      mesh: m => P.setMesh(m),
      close: () => P.closeCompare()
    });
    P.cmpTol = P.cmp.tol; P.cmpShow = P.cmp.show;
    if (P.cmpBtn) P.cmpBtn.setAttribute('aria-pressed', 'true');
    P.layoutSide();
  },
  closeCompare() {   // 比べる表示を閉じる
    const P = PointView;
    if (P.cmp) { P.cmp.dispose(); P.cmp = null; }
    P.setDiff(null);
    P.setMesh(null);
    if (P.cmpBtn) P.cmpBtn.setAttribute('aria-pressed', 'false');
    P.layoutSide();
    P.focus();
  },
  /* 点ごとの差を描画部品に渡し、色の付け方を「差」にする (null は元に戻す) */
  setDiff(d: Float32Array | null) {
    const P = PointView, gl = P.gl, sel = P.modeSel;
    if (!gl || !P.prog || !P.vao) return;
    P.diff = d;
    const loc = gl.getAttribLocation(P.prog, 'aDiff');
    gl.bindVertexArray(P.vao);
    if (d && loc >= 0) {
      if (!P.diffBuf) P.diffBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, P.diffBuf);
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 1, gl.FLOAT, false, 0, 0);
    } else if (loc >= 0) {
      gl.disableVertexAttribArray(loc);
      gl.vertexAttrib4f(loc, NO_DIFF, 0, 0, 1);
    }
    gl.bindVertexArray(null);
    if (!d && P.diffBuf) { gl.deleteBuffer(P.diffBuf); P.diffBuf = null; }
    if (sel) {
      let opt = Array.from(sel.options).find(o => o.value === 'diff');
      if (d && !opt) { opt = document.createElement('option'); opt.value = 'diff'; opt.textContent = MODE_LABEL.diff; sel.appendChild(opt); }
      if (!d && opt) opt.remove();
    }
    if (d) P.mode = 'diff';
    else if (P.mode === 'diff') P.mode = (sel?.options[0] ? sel.options[0].value : 'height') as Mode;
    if (sel) sel.value = P.mode;
    if (P.pmap) P.pmap.recolor(P.mode === 'diff' ? 'height' : P.mode);
    P.syncStyle();
    P.schedule();
  },
  /* 設計面の三角形を描画部品に渡す (null は消す) */
  setMesh(m: { v: Float32Array; i: Uint32Array } | null) {
    const P = PointView, gl = P.gl;
    if (!gl) return;
    for (const b of P.meshBufs) gl.deleteBuffer(b);
    P.meshBufs = [];
    if (P.meshVao) { gl.deleteVertexArray(P.meshVao); P.meshVao = null; }
    P.meshN = 0;
    if (m?.i.length) {
      if (!P.meshProg) { try { P.meshProg = compileGlProgram(gl, MESH_VS, MESH_FS); } catch { P.schedule(); return; } }
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vb = gl.createBuffer(), ib = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(P.meshProg, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      if (vb) P.meshBufs.push(vb);
      if (ib) P.meshBufs.push(ib);
      P.meshVao = vao; P.meshN = m.i.length;
    }
    P.refreshProfile();
    P.schedule();
  },

  // 点群の表示を片付ける (描く予約・付けた受け口・GPU の入れ物・地図)
  dispose() {
    const P = PointView;
    P.gen++;
    GsView.dispose();   // 【追加 0.11081】
    // 【追加 0.6073】面のある PLY を 3D メッシュの画面で見ていたら、それも閉じる (同じ入れ物のときだけ)
    if (P.meshHost) { if (StepView.host === P.meshHost) StepView.dispose(); P.meshHost = null; }
    if (P.raf) cancelAnimationFrame(P.raf);
    P.raf = 0;
    for (const f of P.cleanup) { try { f(); } catch { /* 無視 */ } }
    P.cleanup = [];
    if (P.ro) { P.ro.disconnect(); P.ro = null; }
    const gl = P.gl;
    if (gl) {
      for (const b of P.bufs) gl.deleteBuffer(b);
      if (P.vao) gl.deleteVertexArray(P.vao);
      if (P.prog) gl.deleteProgram(P.prog);
      if (P.edlProg) gl.deleteProgram(P.edlProg);   // 【追加 0.1071】
      if (P.clsTex) gl.deleteTexture(P.clsTex);
      for (const b of P.meshBufs) gl.deleteBuffer(b);   // 【追加 0.1074】
      if (P.meshVao) gl.deleteVertexArray(P.meshVao);
      if (P.meshProg) gl.deleteProgram(P.meshProg);
      if (P.diffBuf) gl.deleteBuffer(P.diffBuf);
      if (P.keepBuf) gl.deleteBuffer(P.keepBuf);   // 【追加 0.1076】
      P.dropFbo();
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    P.bufs = []; P.vao = null; P.prog = null; P.gl = null; P.canvas = null; P.ps = null;
    releasePts();   // 【追加 0.9811】点群の並びを置いた計算の部品を放す
    if (P.host) { P.host.classList.remove('pv-host'); P.host.textContent = ''; }
    P.host = null; P.info = null; P.hint = null; P.modeSel = null; P.measBtn = null; P.clipInfo = null; P.measInfo = null; P.ov = null; P.vp = null;
    P.sideEl = null; P.toolsEl = null;
    if (P.prof) { P.prof.dispose(); P.prof = null; }
    P.profPicking = false; P.profA = null; P.profB = null; P.profShift = 0; P.profBtn = null;
    if (P.cmp) { P.cmp.dispose(); P.cmp = null; }   // 【追加 0.1074】
    P.cropping = false; P.cropPoly = []; P.cropClosed = false; P.cropMouse = null; P.keep = null; P.keepBuf = null;   // 【追加 0.1076】
    P.cropBox = null; P.cropStat = null; P.cropInfo = null; P.cropBtn = null; P.cropApply = [];
    P.gridBox = null; P.gridBtn = null;   // 【追加 0.1077】
    if (P.photoUrl) URL.revokeObjectURL(P.photoUrl);   // 【追加 0.1426】
    P.photoBox = null; P.photoBtn = null; P.photoUrl = '';
    P.file = null; P.cmpBtn = null; P.diff = null; P.diffBuf = null; P.meshProg = null; P.meshVao = null; P.meshBufs = []; P.meshN = 0; P.cmpShow = 0;
    P.measuring = false; P.picks = []; P.pickIdx = []; P.results = []; P.kindSel = null; P.resBox = null; P.resList = null; P.clipAxis = -1;
    // 【追加 0.1071】範囲と分類の入り切りは点群ごと (陰影・丸い点は残す)
    P.edlProg = null; P.clsTex = null; P.edlOk = true; P.rangeH = null; P.rangeI = null; P.hideOut = false; P.hidden = new Set();
    P.edlBtn = null; P.styleBtn = null; P.panel = null; P.legend = null; P.rangeBox = null; P.rangeLo = null; P.rangeHi = null; P.rangeUnit = null;
    if (P.pmap) { P.pmap.dispose(); P.pmap = null; }
    P.mapOn = false; P.mapBox = null; P.zoneSel = null; P.baseSel = null; P.mapInfo = null; P.mapBtn = null; P.zone = null;
  },

  // 表示の振り分け (shell/preview-strategies) から呼ぶ
  async load(fileData: FileRec, alive: () => boolean) {
    const host = document.getElementById('view-points');
    if (!host) return;
    host.style.display = 'flex';
    GsView.siblings = name => meshTextureFile(fileData, name);   // LCC (.lcc・.lcc2) の相手のファイルを同じフォルダから
    await PointView.show(host, fileOf(fileData), alive);
  }
};

// 【追加 0.11202】KHR_gaussian_splatting の GLB を、3D・部品の画面 (StepView) から点群の画面へ渡す口
StepView.openGaussian = (host, file, alive) => { void PointView.show(host, file, alive); };
