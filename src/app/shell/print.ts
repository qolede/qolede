import { errName, failText } from '../../common/errors';   // 【追加 0.846】
import { NativePdfBar } from '../base/view-prefs';   // 【追加 0.918】
import { devLog } from '../../common/ignore';   // 【追加 0.863】
import { PPTX_PRINT_SLIDES, PRINT_IMAGE_PIXELS, PRINT_IMAGE_SIDE_PX } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { anchorPop, coveredByOverlay, focusFirstShown, focusInside, global, hidePop, holdNavKeys, initPop, imeBusy, isShown, isTypingTarget, must, NAV_KEYS, pageEl, pressable, showPop, showToast } from '../base/prelude';
import { DczPaper } from '../formats/cad/dcz-paper-view';
import { CadRenderer } from '../formats/cad/cad-renderer';
import { AppState } from '../base/app-state';
import { recordCountText, recordListPlace, recordListTitle, recordTableData } from '../delivery/record-table';
import { PdfDisplay, PdfFocus, PdfPane } from '../formats/pdf/pdf-view';
import { ImageHold } from './image-hold';   // 【追加 0.604】
import { OfficeView } from '../formats/office/office-view';
import { OoxmlLib } from '../formats/office/ooxml-lib';
import type { XlPaper } from '../../office-core/ooxml/xlsx';
import { TextView } from '../formats/text/text-view';
import { Icons } from '../delivery/file-kinds';
import { AuthList } from '../delivery/auth-list';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { TiffPager } from '../formats/image/tiff-pager';
import type { LayerCache } from '../formats/cad/cad-renderer';
import type { FileRec } from '../base/file-rec';
import { htmlEl, nameRowControls } from '../../common/text/html';   // 【変更 0.1971】nameRowControls 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
// 【修正 0.948】@page の content に入れる CSS の文字列。制御文字 (\f も CSS では改行) は空白にする。0.946 までは \r \n だけを
// 空白にしていたので、ZIP の中のフォルダの名前に \f があると、そこで文字列が終わって残りが印刷の CSS として読まれた
export const printCssStr = (v: unknown) => '"' + String(v).replace(/[\\"]/g, '\\$&').replace(/[\u0000-\u001f\u007f]+/g, ' ') + '"';
import type { AuthItem, AuthRow } from '../delivery/auth-list';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { jaStamp, localDate } from '../../common/date-text';   // 【追加 0.1951】
import { ViewTurn } from '../base/view-turn';   // 【追加 0.2261】回した表示の欄を印刷の間だけ戻す
// 【追加 0.344】型。図面の印刷の設定 (CadPrint.plan・buildSvg に渡す)、印刷の設定の控え (localStorage に覚える)、
// 今表示しているものの種類 (PrintUi.current の結果。token は run で足す開き直しの世代)
interface CadPrintOpts { paper: string; orient: string; range: string; mono: boolean; lw: string; footer: boolean; title?: string; }
interface PrintPrefs {   // 印刷の設定
  [k: string]: string | boolean;
  cadPaper: string; cadOrient: string; cadRange: string; mono: boolean; lw: string; footer: boolean;
  imgPaper: string; imgOrient: string; docPaper: string; docOrient: string; authPaper: string; authCols: string; recPaper: string;
  // 【追加 0.965】工事写真台帳 (範囲・並び・1 ページの枚数・分類の見出し・説明を詳しく・表紙・高画質・部に分ける)
  albumRange: string; albumSort: string; albumPer: string; albumCls: string; albumDetail: boolean; albumCover: boolean; albumHi: boolean; albumSplit: boolean;
  albumPaper: string; albumRefs: boolean;   // 【追加 0.3443】用紙・巻末の参考図
  slideRange: string;   // 【追加 0.3342】PowerPoint の印刷の範囲 ('cur' 表示中の 1 枚・'all' 全スライド)
}
interface PrintCur { kind: string; fd: FileRec | null; mode?: string | null; renderer?: CadRenderer; sub?: string; token?: number; }   // 今印刷しようとしているもの
// =================================================================================================
// 【追加 0.201】印刷 (PrintUi・SvgPrintContext・CadPrint)
//
// 方針 (reports/印刷機能の検討_0194.md の第 1 段・第 2 段):
//   ・ツールバーの 🖨 か Ctrl+P で印刷パネルを出し、「印刷」で Edge の印刷画面を開く。
//   ・印刷するものは 1 つの要素 (印刷の的) に決め、その要素と祖先だけを残して
//     ほかを印刷から外す (.pr-target / .pr-anc / .pr-hide)。画面の部品は紙に出ない。
//   ・文字・Markdown・xls・doc (内蔵 OfficeCore)・フォルダの管理項目一覧表は、
//     画面の HTML をそのまま印刷する (文字はくっきり、メモリーもほぼ増えない)。
//   ・写真・TIFF は表示中の画像をそのまま用紙に合わせて出す。
//   ・図面は SVG (線のまま) に書き出して印刷する。CadRenderer の描画コードを
//     そのまま使い、描き先 (ctx) だけを SVG を書き出すもの (SvgPrintContext) に替える。
//     画像にすると 50 枚で数 GB 増えるのに対し、線のままなら 0.5 GB 程度で済む (実測)。
//   ・docx・pptx は表示中のページを印刷用の解像度で描き直す (200dpi、メモリーの
//     少ない PC では 150dpi)。xlsx と PDFium は表示中の絵をそのまま出す。
//   ・PDF は Edge 自身の印刷 (標準PDF) が一番きれいなので、自前では印刷しない。
//   ・パネルを通さずに Edge のメニューから印刷されたときも、beforeprint で
//     同じ準備を (待たずにできる範囲で) してから印刷させる。
// =================================================================================================
// SVG を書き出すときの Path2D の代わり (下の SvgPrintContext が使う)
class SvgPrintPath {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare ops: any[];
  // Path2D の代わり。命令を覚えておき、塗る・引くときに ctx の変換で書き出す。
  constructor() { this.ops = []; }
  moveTo(x: number, y: number) { this.ops.push(['moveTo', x, y]); }   // 道筋の始まりを控える
  lineTo(x: number, y: number) { this.ops.push(['lineTo', x, y]); }   // 直線を控える
  closePath() { this.ops.push(['closePath']); }   // 閉じる操作を控える
  rect(x: number, y: number, w: number, h: number) { this.ops.push(['rect', x, y, w, h]); }   // 四角を控える
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) { this.ops.push(['arc', x, y, r, a0, a1, ccw]); }   // 円弧を控える
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean) { this.ops.push(['ellipse', x, y, rx, ry, rot, a0, a1, ccw]); }
  // 【追加 0.4441】ハッチングの輪は LoopPath (common/loop-path) が小さな道を addPath で足す
  addPath(p: unknown) { if (p instanceof SvgPrintPath) for (const op of p.ops) this.ops.push(op); }
}
// canvas の 2D 描画命令を受け取り、SVG の文字列を組み立てる描き先。
// CadRenderer が使う命令 (線・円弧・楕円・塗り・切り抜き・文字・変換・線種) を備える。
// 座標は呼ばれた時点の変換行列で SVG の座標に直してから書くので、
// 出来上がる SVG は変換の入れ子を持たない (印刷のときに一番素直に扱える)。
// canvas の 2D と同じ呼び方を受けて SVG の要素にする描き先 (図面を印刷・PDF に描くため。白黒にもできる)
export class SvgPrintContext {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare mono: boolean;
  declare out: any[];
  declare defs: any[];
  declare clipSeq: number;
  declare pending: { key: any; attrs: any; d: any[]; } | null;
  declare st: any;
  declare stack: any[];
  declare _d: string;
  declare _has: boolean;
  declare _cx: number;
  declare _cy: number;
  declare _sx: number;
  declare _sy: number;
  declare _measure: CanvasRenderingContext2D | null;
  constructor(opts: any = {}) {
    this.mono = !!opts.mono;
    this.out = [];            // 書き出した SVG の部品
    this.defs = [];
    this.clipSeq = 0;
    this.pending = null;      // 同じ見た目の線をまとめて 1 つの path にする
    this.st = this._initState();
    this.stack = [];
    this._d = '';
    this._has = false;
    this._cx = 0; this._cy = 0; this._sx = 0; this._sy = 0;
    this._measure = null;
  }
  _initState() {   // 描く状態の初めの値 (canvas の既定と同じ)
    return {
      m: [1, 0, 0, 1, 0, 0], strokeStyle: '#000000', fillStyle: '#000000', lineWidth: 1,
      dash: [] as number[], lineDashOffset: 0, globalAlpha: 1, font: '10px sans-serif',
      textAlign: 'start', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter', clips: 0
    };
  }
  // ---- 状態 (canvas と同じ名前の属性) ----
  get strokeStyle() { return this.st.strokeStyle; } set strokeStyle(v) { this.st.strokeStyle = v; }
  get fillStyle() { return this.st.fillStyle; } set fillStyle(v) { this.st.fillStyle = v; }   // 塗りの色
  get lineWidth() { return this.st.lineWidth; } set lineWidth(v) { if (v > 0 && isFinite(v)) this.st.lineWidth = v; }   // 線の太さ (0 以下・有限でない値は無視)
  get lineDashOffset() { return this.st.lineDashOffset; } set lineDashOffset(v) { if (isFinite(v)) this.st.lineDashOffset = v; }   // 破線の始まりのずれ
  get globalAlpha() { return this.st.globalAlpha; } set globalAlpha(v) { if (v >= 0 && v <= 1) this.st.globalAlpha = v; }
  // 【追加 0.579】false のとき画像に補間をかけない (SVG の image-rendering)。save・restore で戻る
  get imageSmoothingEnabled() { return this.st.smooth !== false; } set imageSmoothingEnabled(v) { this.st.smooth = !!v; }
  get font() { return this.st.font; } set font(v) { this.st.font = v; }   // 文字の書体
  get textAlign() { return this.st.textAlign; } set textAlign(v) { this.st.textAlign = v; }   // 文字の横の揃え
  get textBaseline() { return this.st.textBaseline; } set textBaseline(v) { this.st.textBaseline = v; }   // 文字の縦の揃え
  get lineCap() { return this.st.lineCap; } set lineCap(v) { this.st.lineCap = v; }   // 線の端の形
  get lineJoin() { return this.st.lineJoin; } set lineJoin(v) { this.st.lineJoin = v; }   // 線の角の形
  setLineDash(a: number[]) { this.st.dash = Array.isArray(a) ? a.filter(x => Number.isFinite(x) && x >= 0) : []; }   // 破線の長さの並び (正しくない値は除く)
  getLineDash() { return this.st.dash.slice(); }   // 破線の長さの並びの写し
  save() {
    // 【修正 0.205】積む状態は開いている切り抜きの数ごと残し、新しい状態は 0 から数える。
    // (内側の restore が外側の切り抜きまで閉じていた)
    this.stack.push({ ...this.st, m: this.st.m.slice(), dash: this.st.dash.slice() });
    this.st.clips = 0;
  }
  restore() {   // 積んだ状態を戻す
    if (!this.stack.length) return;
    // save の後に開いた切り抜きの <g> を閉じる
    if (this.st.clips > 0) { this._flush(); for (let i = 0; i < this.st.clips; i++) this.out.push('</g>'); }
    this.st = this.stack.pop();
  }
  // ---- 変換 ----
  setTransform(a?: number | DOMMatrix2DInit, b?: number, c?: number, d?: number, e?: number, f?: number) {
    if (typeof a === 'object' && a) { const o = a; a = o.a; b = o.b; c = o.c; d = o.d; e = o.e; f = o.f; }
    this.st.m = [a, b, c, d, e, f];
  }
  resetTransform() { this.st.m = [1, 0, 0, 1, 0, 0]; }   // 変換を元に戻す
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {   // 今の変換に行列を掛ける
    const m = this.st.m;
    this.st.m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
  }
  translate(x: number, y: number) { this.transform(1, 0, 0, 1, x, y); }   // 平行移動
  scale(x: number, y: number) { this.transform(x, 0, 0, y, 0, 0); }   // 拡大・縮小
  rotate(r: number) { const c = Math.cos(r), s = Math.sin(r); this.transform(c, s, -s, c, 0, 0); }   // 回転 (ラジアン)
  _p(x: number, y: number) {   // 今の変換で写した点を「x y」の字にする
    const m = this.st.m;
    return SvgPrintContext.n(m[0] * x + m[2] * y + m[4]) + ' ' + SvgPrintContext.n(m[1] * x + m[3] * y + m[5]);
  }
  _k() { const m = this.st.m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; }   // 今の変換の平均の倍率 (線の太さに掛ける)
  static n(v: number) { return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '0'; }   // 数を小数 2 桁の字にする (有限でなければ 0)
  static esc(s: unknown) { return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); }
  // ---- 経路 ----
  beginPath() { this._d = ''; this._has = false; }
  moveTo(x: number, y: number) { this._d += 'M' + this._p(x, y); this._has = true; this._cx = this._sx = x; this._cy = this._sy = y; }   // 道筋を (x, y) から始める
  lineTo(x: number, y: number) { if (!this._has) { this.moveTo(x, y); return; } this._d += 'L' + this._p(x, y); this._cx = x; this._cy = y; }   // (x, y) まで直線を引く (始まりが無ければ moveTo)
  closePath() { if (this._has) { this._d += 'Z'; this._cx = this._sx; this._cy = this._sy; } }   // 道筋を閉じる
  rect(x: number, y: number, w: number, h: number) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }   // 四角の道筋
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) { this.ellipse(x, y, r, r, 0, a0, a1, ccw); }
  // 円弧・楕円弧は 90° 以下に分けた 3 次ベジェにする (どんな変換の下でも形が崩れない)
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean) {
    if (!(rx >= 0 && ry >= 0) || !Number.isFinite(a0) || !Number.isFinite(a1)) return;
    const TAU = Math.PI * 2;
    let sweep;
    if (!ccw) { sweep = a1 - a0; if (sweep >= TAU) sweep = TAU; else { sweep %= TAU; if (sweep < 0) sweep += TAU; } }
    else { sweep = a0 - a1; if (sweep >= TAU) sweep = TAU; else { sweep %= TAU; if (sweep < 0) sweep += TAU; } sweep = -sweep; }
    const cr = Math.cos(rot || 0), sr = Math.sin(rot || 0);
    const P = (t: number) => { const c = Math.cos(t), s = Math.sin(t); return [x + rx * c * cr - ry * s * sr, y + rx * c * sr + ry * s * cr]; };   // 楕円の弧の角度 t の点
    const D = (t: number) => { const c = Math.cos(t), s = Math.sin(t); return [-rx * s * cr - ry * c * sr, -rx * s * sr + ry * c * cr]; };   // 楕円の弧の角度 t の向き
    const p0 = P(a0);
    if (this._has) this.lineTo(p0[0], p0[1]); else this.moveTo(p0[0], p0[1]);
    if (sweep === 0) return;
    const segs = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
    const dt = sweep / segs, k = 4 / 3 * Math.tan(dt / 4);
    let t = a0;
    for (let i = 0; i < segs; i++) {
      const t1 = t + dt, q0 = P(t), q1 = P(t1), d0 = D(t), d1 = D(t1);
      this._d += 'C' + this._p(q0[0] + k * d0[0], q0[1] + k * d0[1]) + ' ' + this._p(q1[0] - k * d1[0], q1[1] - k * d1[1]) + ' ' + this._p(q1[0], q1[1]);
      this._cx = q1[0]; this._cy = q1[1];
      t = t1;
    }
  }
  // Path2D の代わりに覚えた命令を、今の変換で書き出す
  _pathD(path?: unknown) {
    if (!(path instanceof SvgPrintPath)) return this._d;
    const saveD = this._d, saveHas = this._has, sx = this._sx, sy = this._sy, cx = this._cx, cy = this._cy;
    this._d = ''; this._has = false;
    for (const op of path.ops) (this as any)[op[0]].apply(this, op.slice(1));
    const d = this._d;
    this._d = saveD; this._has = saveHas; this._sx = sx; this._sy = sy; this._cx = cx; this._cy = cy;
    return d;
  }
  // ---- 色 ----
  _color(c: unknown) {
    if (typeof c !== 'string') return '#000000';
    if (!this.mono) return c;
    // 白黒: 白はそのまま (白抜き)、それ以外はすべて黒にする
    const s = c.trim().toLowerCase();
    if (s === '#fff' || s === '#ffffff' || s === 'white' || /^rgba?\(\s*255\s*,\s*255\s*,\s*255\b/.test(s)) return '#ffffff';
    const a = /^rgba\([^)]*,\s*([0-9.]+)\s*\)$/.exec(s);
    return a ? 'rgba(0,0,0,' + a[1] + ')' : '#000000';
  }
  // ---- 書き出し ----
  _emit(key: string, attrs: string, d: string) {
    if (!d) return;
    if (this.pending && this.pending.key === key) { this.pending.d.push(d); return; }
    this._flush();
    this.pending = { key, attrs, d: [d] };
  }
  _flush() {   // ためた <path> を書き出す
    const p = this.pending;
    if (!p) return;
    this.out.push('<path' + p.attrs + ' d="' + p.d.join('') + '"/>');
    this.pending = null;
  }
  // 今の道筋を線で描く (太さは変換の倍率を掛ける)
  stroke(path?: unknown) {
    const d = this._pathD(path);
    if (!d) return;
    const k = this._k();
    const w = SvgPrintContext.n(this.st.lineWidth * k);
    const col = this._color(this.st.strokeStyle);
    const dash = this.st.dash.length ? this.st.dash.map((v: number) => SvgPrintContext.n(v * k)).join(' ') : '';
    const off = dash && this.st.lineDashOffset ? SvgPrintContext.n(this.st.lineDashOffset * k) : '';
    const al = this.st.globalAlpha < 1 ? SvgPrintContext.n(this.st.globalAlpha) : '';
    const cap = this.st.lineCap !== 'butt' ? this.st.lineCap : '';
    const key = 'S|' + col + '|' + w + '|' + dash + '|' + off + '|' + al + '|' + cap;
    let attrs = ' fill="none" stroke="' + SvgPrintContext.esc(col) + '" stroke-width="' + w + '"';
    if (dash) attrs += ' stroke-dasharray="' + dash + '"';
    if (off) attrs += ' stroke-dashoffset="' + off + '"';
    if (al) attrs += ' stroke-opacity="' + al + '"';
    if (cap) attrs += ' stroke-linecap="' + cap + '"';
    this._emit(key, attrs, d);
  }
  fill(a?: unknown, b?: unknown) {   // 塗る (引数は canvas と同じ: 道筋と塗り方のどちらも省ける)
    const path = (a instanceof SvgPrintPath) ? a : null;
    const rule = (typeof a === 'string') ? a : (typeof b === 'string' ? b : 'nonzero');
    const d = this._pathD(path);
    if (!d) return;
    const col = this._color(this.st.fillStyle);
    const al = this.st.globalAlpha < 1 ? SvgPrintContext.n(this.st.globalAlpha) : '';
    let attrs = ' fill="' + SvgPrintContext.esc(col) + '" stroke="none"';
    if (rule === 'evenodd') attrs += ' fill-rule="evenodd"';
    if (al) attrs += ' fill-opacity="' + al + '"';
    // 塗りは重なり順が見た目に効くので、まとめない
    this._flush();
    this.out.push('<path' + attrs + ' d="' + d + '"/>');
  }
  clip(a?: unknown, b?: unknown) {   // 切り抜く (引数は fill と同じ)
    const path = (a instanceof SvgPrintPath) ? a : null;
    const rule = (typeof a === 'string') ? a : (typeof b === 'string' ? b : 'nonzero');
    const d = this._pathD(path);
    this._flush();
    const id = 'qdpc' + (++this.clipSeq) + '_' + (SvgPrintContext as any).seq;
    this.defs.push('<clipPath id="' + id + '"><path d="' + (d || 'M0 0') + '"' + (rule === 'evenodd' ? ' clip-rule="evenodd"' : '') + '/></clipPath>');
    this.out.push('<g clip-path="url(#' + id + ')">');
    this.st.clips++;
  }
  fillRect(x: number, y: number, w: number, h: number) { const d = this._d, has = this._has; this.beginPath(); this.rect(x, y, w, h); this.fill(); this._d = d; this._has = has; }   // 四角を塗る (作りかけの道筋は変えない)
  strokeRect(x: number, y: number, w: number, h: number) { const d = this._d, has = this._has; this.beginPath(); this.rect(x, y, w, h); this.stroke(); this._d = d; this._has = has; }   // 四角の線を引く (作りかけの道筋は変えない)
  clearRect() {}
  // ---- 文字 ----
  _fontParts() {
    const f = this.st.font || '';
    const m = /(?:^|\s)([0-9.]+)px\s+(.+)$/.exec(f);
    const size = m ? parseFloat(m[1]) : 10;
    const family = m ? m[2] : 'sans-serif';
    return { size, family, weight: /\bbold\b/.test(f) ? 'bold' : '', italic: /\bitalic\b/.test(f) };
  }
  // 文字を書く (書体・揃え・変換を SVG の text に)
  fillText(text: unknown, x: number, y: number) {
    if (text === null || text === undefined || text === '') return;
    this._flush();
    const fp = this._fontParts();
    const m = this.st.m;
    const al = this.st.textAlign;
    const anchor = (al === 'center') ? 'middle' : ((al === 'right' || al === 'end') ? 'end' : 'start');
    const bl = this.st.textBaseline;
    const base = bl === 'top' ? 'text-before-edge' : bl === 'middle' ? 'central' : bl === 'bottom' ? 'text-after-edge' :
      bl === 'hanging' ? 'hanging' : bl === 'ideographic' ? 'ideographic' : 'alphabetic';
    const col = this._color(this.st.fillStyle);
    let s = '<text transform="matrix(' + m.map(SvgPrintContext.n).join(' ') + ')" x="' + SvgPrintContext.n(x) + '" y="' + SvgPrintContext.n(y) +
      '" font-size="' + SvgPrintContext.n(fp.size) + '" font-family="' + SvgPrintContext.esc(fp.family) + '" fill="' + SvgPrintContext.esc(col) + '"';
    if (anchor !== 'start') s += ' text-anchor="' + anchor + '"';
    if (base !== 'alphabetic') s += ' dominant-baseline="' + base + '"';
    if (fp.weight) s += ' font-weight="bold"';
    if (fp.italic) s += ' font-style="italic"';
    if (this.st.globalAlpha < 1) s += ' fill-opacity="' + SvgPrintContext.n(this.st.globalAlpha) + '"';
    // 【変更 0.209】空白を詰めない (SVG の文字は既定で続く空白を 1 つにし、前後の空白を落とす)
    this.out.push(s + ' style="white-space:pre">' + SvgPrintContext.esc(text) + '</text>');
  }
  strokeText(text: unknown, x: number, y: number) { this.fillText(text, x, y); }   // 文字の輪郭も塗りで描く
  measureText(text: string) {   // 文字の幅を canvas で測る
    if (!this._measure) this._measure = must(document.createElement('canvas').getContext('2d'), '文字の幅を測る canvas');
    this._measure.font = this.st.font;
    return this._measure.measureText(text);
  }
  // ---- 画像 (図面の中の画像。ほぼ使われないが、来たら画像のまま入れる) ----
  // img は canvas の drawImage に渡すもの (img・canvas・video。大きさの名前が違うので any)
  drawImage(img: any, a: number, b: number, c?: number, d?: number, e?: number, f?: number, g?: number, h?: number) {
    let sx = 0, sy = 0, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number;
    const iw = img.naturalWidth || img.videoWidth || img.width, ih = img.naturalHeight || img.videoHeight || img.height;
    if (arguments.length >= 9) { sx = a; sy = b; sw = c ?? 0; sh = d ?? 0; dx = e ?? 0; dy = f ?? 0; dw = g ?? 0; dh = h ?? 0; }
    else { sw = iw; sh = ih; dx = a; dy = b; dw = (arguments.length >= 5) ? c ?? iw : iw; dh = (arguments.length >= 5) ? d ?? ih : ih; }
    if (!(sw > 0 && sh > 0 && dw && dh)) return;
    let url = '';
    try {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(sw)); cv.height = Math.max(1, Math.round(sh));
      must(cv.getContext('2d'), '画像を写す canvas').drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      url = cv.toDataURL('image/png');
    } catch { return; }
    this._flush();
    this.out.push('<image transform="matrix(' + this.st.m.map(SvgPrintContext.n).join(' ') + ')" x="' + SvgPrintContext.n(dx) + '" y="' + SvgPrintContext.n(dy) +
      '" width="' + SvgPrintContext.n(dw) + '" height="' + SvgPrintContext.n(dh) + '" preserveAspectRatio="none"' + (this.st.smooth === false ? ' style="image-rendering:pixelated"' : '') + ' href="' + url + '"/>');
  }
  // 書き終えた SVG 本体 (<svg> の中身)
  finish() {
    this._flush();
    while (this.stack.length) this.restore();
    for (let i = 0; i < this.st.clips; i++) this.out.push('</g>');
    this.st.clips = 0;
    return (this.defs.length ? '<defs>' + this.defs.join('') + '</defs>' : '') + this.out.join('');
  }
}
// -------------------------------------------------------------------------------------------------
// 図面を SVG に書き出す。表示中の CadRenderer が組み上げた図形の控え (レイヤー別の
// キャッシュ・ビューポート・用紙の外形) をそのまま使い、変換と線幅だけを紙に合わせる。
export const CadPrint = {
  U: 5,   // SVG の 1 単位 = 0.2 mm (紙の上)。細い線 (0.13 mm) もそのままの太さで出せる
  // 印刷する範囲 (図面の座標) と、図面の用紙の大きさが mm で分かるか
  region(src: CadRenderer, range: string) {
    // 【追加 0.1170】図枠ごとに印刷するときの 1 枚 (prepareCad が _printFrame に入れる)
    const fr = (src as any)._printFrame as number[] | undefined;
    if (range === 'frame' && fr) return { minX: fr[0], minY: fr[1], maxX: fr[2], maxY: fr[3] };
    if (range === 'view' && src.canvas) {
      // 【変更 0.213】回しているときは、回す前の仮の画面の四隅 (_vsize)
      const { w, h } = src._vsize ? src._vsize() : { w: src.canvas.clientWidth || 1000, h: src.canvas.clientHeight || 700 };
      const a = src._screenToWorld(0, 0), b = src._screenToWorld(w, h);
      return { minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]), maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]) };
    }
    const r = (range === 'sheet' && src._sheetRect) ? src._sheetRect : (src._viewBounds || src._sheetRect || src.doc.effectiveBounds());
    return { minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY };
  },
  // 【追加 0.705】図面の 1 単位の mm。図面の単位が分からない形式 (1 のまま) では、画面の線の太さと同じく今のシートの用紙の単位
  // (インチの用紙は 25.4) を使う。0.701 までは用紙の名前と縮尺の注記で 1 のままにし、36×24 インチの用紙を「36×24mm」、
  // A3 に合わせる倍率を「約 1167%」(実際は約 46%) と出した (0.701 のレビューの CAD のインチの用紙の印刷縮尺)
  mmPerUnitOf(src: CadRenderer) {
    let mm = 1;
    try { mm = src._lwPolicy().mmPerUnit || 1; } catch {}
    return mm === 1 ? (src._paperMmPerUnit || 1) : mm;
  },
  // 図面の用紙の名前 (A1 など)。用紙の外形が分かり、mm 単位のときだけ
  sheetName(src: CadRenderer) {
    const r = src._sheetRect;
    if (!r) return '';
    const mmPerUnit = CadPrint.mmPerUnitOf(src);   // 【変更 0.705】
    const w = (r.maxX - r.minX) * mmPerUnit, h = (r.maxY - r.minY) * mmPerUnit;
    const L = Math.max(w, h), S = Math.min(w, h);
    for (const [name, ps] of Object.entries(PrintUi.PAPERS)) {
      if (Math.abs(L - ps[1]) <= ps[1] * 0.02 && Math.abs(S - ps[0]) <= ps[0] * 0.02) return name;
    }
    return Math.round(w) + '×' + Math.round(h) + 'mm';
  },
  // 図面 → 紙 の倍率 (紙の mm / 図面の mm) を「1/2」などの読みやすい形に
  ratioLabel(r: number) {
    if (!(r > 0) || !Number.isFinite(r)) return '';
    if (Math.abs(r - 1) < 0.01) return '等倍';
    const inv = 1 / r;
    // 【修正 0.209】拡大 (r > 1) は r そのものを比べる (0.208 は 1/r を比べていたので「2倍」が出なかった)
    const q = r < 1 ? inv : r;
    for (const d of [2, 3, 4, 5, 10]) if (Math.abs(q - d) / d < 0.012) return (r < 1 ? '1/' + d : d + '倍');
    if (Math.abs(r - Math.SQRT1_2) < 0.01) return '約 71%';
    if (Math.abs(r - Math.SQRT2) < 0.02) return '約 141%';
    return '約 ' + Math.round(r * 100) + '%';
  },
  // 印刷の設定から、紙の大きさ・向き・倍率を決める
  plan(src: CadRenderer, o: CadPrintOpts) {
    const reg = CadPrint.region(src, o.range);
    // 【変更 0.213】画面で 90・270 度回しているときは、回した向きで紙に置く (紙の上の幅と高さが入れ替わる)
    const odd = ((src.rot || 0) % 180) !== 0;
    const ew = Math.max(1e-9, reg.maxX - reg.minX), eh = Math.max(1e-9, reg.maxY - reg.minY);
    const rw = odd ? eh : ew, rh = odd ? ew : eh;
    const ps = PrintUi.PAPERS[o.paper] || PrintUi.PAPERS.A3;
    const land = o.orient === 'land' || (o.orient !== 'port' && rw >= rh);
    const PW = land ? ps[1] : ps[0], PH = land ? ps[0] : ps[1];
    // 図面の用紙ごと縮小するときは余白無し (図面の用紙の余白がそのまま残る)
    const sheet = o.range === 'sheet' && !!src._sheetRect;
    const margin = sheet ? 0 : 7;
    // 【追加 0.705】用紙ごとでフッターを入れるときは、上下に 6 mm 空けて図面を置く (フッターの文字は下の端から 5.4 mm まで)。上下を同じにするので、
    // 回して置いても図面は真ん中のまま。0.701 までは余白 0 のまま下の端から 3 mm にフッターを重ね、図面の表題欄などを隠した
    // (0.701 のレビューの CAD 用紙印刷のフッター)。フッターを外せば今までどおり等倍で置く
    const marginY = sheet && o.footer ? 6 : margin;
    const scale = Math.min((PW - 2 * margin) / rw, (PH - 2 * marginY) / rh);   // 紙の mm / 図面の 1 単位
    const mmPerUnit = CadPrint.mmPerUnitOf(src);   // 【変更 0.705】
    return { reg, PW, PH, margin, marginY, scale, ratio: scale / mmPerUnit, mmPerUnit };
  },
  // SVG の文字列を作る。o: { paper, orient, range, mono, lw, footer, title }
  buildSvg(src: CadRenderer, o: CadPrintOpts) {
    CadRenderer.printing = true;   // 【追加 0.13051】白い紙には、今までどおり明るい色を濃くして刷る
    try { return DczPaper.asDrawn(src, () => CadPrint.svgOf(src, o)); } finally { CadRenderer.printing = false; }
  },
  svgOf(src: CadRenderer, o: CadPrintOpts) {
    const p = CadPrint.plan(src, o);
    const U = CadPrint.U;
    const ctx = new SvgPrintContext({ mono: o.mono });
    (ctx as any).pxPerUnit = 300 / 25.4 / U;   // 【追加 0.579】拡大か縮小かは 300 dpi の紙として決める
    (SvgPrintContext as any).seq++;
    const W = p.PW * U, H = p.PH * U;
    const fake = { width: W, height: H, clientWidth: W, clientHeight: H, getContext: () => ctx };
    // 表示中の Renderer の控えを借りた、印刷専用の Renderer (イベントは付けない)
    const r = Object.create(CadRenderer.prototype);
    Object.assign(r, src);
    r.canvas = fake;
    r.ctx = ctx;
    r.isThumbnail = false;
    r.superSample = 1;
    r.theme = 'white';
    r.view = { scale: p.scale * U, tx: 0, ty: 0 };
    // 【変更 0.213】画面と同じ向きに回して紙に描く。描くのは回す前の仮の紙 (VW × VH) で、
    // 全体を回して実際の紙 (W × H) へ写す (文字の下の注記は回さない)
    r.rot = src.rot || 0;
    const VW = (r.rot % 180) ? H : W, VH = (r.rot % 180) ? W : H;
    const cx = (p.reg.minX + p.reg.maxX) / 2, cy = (p.reg.minY + p.reg.maxY) / 2;
    r.view.tx = VW / 2 - cx * r.view.scale;
    r.view.ty = VH / 2 + cy * r.view.scale;
    ctx.save();
    ctx.setTransform(...(r._rotMatrix(1, W, H) as [number, number, number, number, number, number]));
    r._lastLineWidth = r._lastColor = r._lastDashKey = undefined;
    r._dashLastPoint = null;
    // 線の太さ:
    //   asis   … 図面の指定 (mm) のまま紙に出す (縮小しても線は細くならない。CAD の印刷の普通)
    //   scaled … 図面ごと縮める (コピー機で縮小したのと同じ)
    //   thin   … すべて 0.13 mm
    // 【変更 0.209】scaled も fitScale で表す。0.208 は scaleLineWeight にしていたので、ビューポートの中の線は
    // 合成の縮尺 (例 1/100) をもう一度掛けられて、最も細い線になっていた。
    r.scaleLineWeight = false;
    r._printing = true;
    if (o.lw === 'thin') { r.resolveStrokeWidth = () => 0.13; r._printLwMm = 0.13; }   // 【変更 0.10791】命令の束 (common/draw.rs) にも同じ太さを渡す
    const baseRender = CadRenderer.prototype.renderEntitiesByLayer;
    r.renderEntitiesByLayer = function (cache: LayerCache, cs = 1.0) {
      let mpu = 1;
      try { mpu = this._lwPolicy().mmPerUnit || 1; } catch {}
      // 【変更 0.953】「縮小に合わせて」は、図面の 1 単位の mm を印刷の計画と同じ値 (単位の分からない図面でインチの用紙なら 25.4) で割る。
      // 0.952 までは線の太さの方だけ 1 のままで、インチの用紙のシートで線が 25.4 倍の太さになった (0.952 のレビュー V-4)
      this.fitScale = (o.lw === 'scaled' ? U * p.scale * mpu / (p.mmPerUnit || mpu) : U * mpu) / (cs || 1);
      return baseRender.call(this, cache, cs);
    };
    // 表示中の範囲だけを印刷するときは、範囲の外の図形を書き出さない (SVG を小さくする)
    r._cullRect = (o.range === 'view' || o.range === 'frame') ? {   // 【変更 0.1170】図枠も
      minX: p.reg.minX - (p.reg.maxX - p.reg.minX) * 0.05, maxX: p.reg.maxX + (p.reg.maxX - p.reg.minX) * 0.05,
      minY: p.reg.minY - (p.reg.maxY - p.reg.minY) * 0.05, maxY: p.reg.maxY + (p.reg.maxY - p.reg.minY) * 0.05
    } : null;
    // 塗りの境界 (Path2D) は、描いている間だけ SVG 用の代わりに差し替える (同期処理なので安全)
    const RealPath2D = global.Path2D;
    global.Path2D = SvgPrintPath;
    // 【追加 0.207】表示中の範囲は、その四角で図面全体を切り抜く (_cullRect は間引きだけで、
    // 境目をまたぐ線や用紙の余った部分の図形はそのまま出ていた)。余白の文字はこの外に描く。
    const viewClip = (o.range === 'view' || o.range === 'frame');   // 【変更 0.1170】図枠もその四角で切り抜く
    if (viewClip) {
      const a = r.toScreen(p.reg.minX, p.reg.minY), b = r.toScreen(p.reg.maxX, p.reg.maxY);
      ctx.save();
      ctx.beginPath();
      ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      ctx.clip();
    }
    try {
      r.renderEntitiesByLayer(r._byLayerCache, r._compositionScale);
      for (const vpc of (r._viewportClips || [])) {
        ctx.save();
        CadRenderer.clipViewport(ctx, r, vpc);   // 【変更 0.1179】多角形のビューポートも画面と同じに切る
        r.renderEntitiesByLayer(vpc.layerCache, vpc.compositionScale);
        ctx.restore();
      }
    } finally {
      global.Path2D = RealPath2D;
      if (viewClip) ctx.restore();
      ctx.restore();   // 【追加 0.213】回転
    }
    let body = ctx.finish();
    if (o.footer) {
      const sn = CadPrint.sheetName(src);
      const parts = [o.title || ''];
      if (sn) parts.push(sn + ' → ' + o.paper);
      else parts.push(o.paper);
      if (sn) parts.push(CadPrint.ratioLabel(p.ratio));
      else parts.push('用紙に合わせて縮小');
      if (o.range === 'view') parts.push('表示中の範囲');
      if (o.range === 'frame' && (src as any)._printFrameLabel) parts.push((src as any)._printFrameLabel);   // 【追加 0.1170】
      parts.push(PrintUi.today());
      body += '<text x="' + (W - 4 * U) + '" y="' + (H - 3 * U) + '" font-size="' + (2.4 * U) + '" text-anchor="end" fill="#555" stroke="#fff" stroke-width="' + (0.8 * U) + '" paint-order="stroke" style="white-space:pre" font-family="\'MS Gothic\', sans-serif">' +
        SvgPrintContext.esc(parts.filter(Boolean).join('  ')) + '</text>';
    }
    return {
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + p.PW + 'mm" height="' + p.PH + 'mm" style="display:block">' + body + '</svg>',
      plan: p
    };
  }
};
// -------------------------------------------------------------------------------------------------
const PrintUi_ = {
  KEY: 'edeliv-viewer-print',
  // 用紙 (短辺, 長辺) mm。B4 は JIS
  PAPERS: { A4: [210, 297], A3: [297, 420], B4: [257, 364], A2: [420, 594], A1: [594, 841], A0: [841, 1189] } as Record<string, number[]>,
  prefs: { cadPaper: 'A3', cadOrient: 'auto', cadRange: 'fit', mono: true, lw: 'asis', footer: true,
    imgPaper: 'A4', imgOrient: 'auto', docPaper: 'A4', docOrient: 'port', authPaper: 'A4-port', authCols: 'std', recPaper: 'A4-land',
    albumRange: 'here', albumSort: 'class', albumPer: '3', albumCls: 'head', albumDetail: false, albumCover: true, albumHi: false, albumSplit: true, albumPaper: 'A4-port', albumRefs: true, slideRange: 'cur' } as PrintPrefs,   // 【変更 0.241】authPaper 既定を A4 縦に、authCols を足した
  busy: false,        // パネルから準備して印刷している最中
  prepared: false,    // 印刷の準備が済んで、後片付けを待っている
  marked: [] as Element[],
  undo: [] as (() => void)[],
  // 覚えた印刷の設定を読み、印刷のボタンと欄の受け口をつなぐ
  init() {
    try {
      const v = JSON.parse(localStorage.getItem(PrintUi.KEY) || '{}');
      for (const k of Object.keys(PrintUi.prefs)) if (v[k] !== undefined && typeof v[k] === typeof PrintUi.prefs[k]) PrintUi.prefs[k] = v[k];
      // 【追加 0.241】0.240 までに覚えた信憑性確認・改ざん検知の用紙 (既定の A4 横) は、標準の列に合わせて一度だけ A4 縦に戻す
      if (v.authCols === undefined) PrintUi.prefs.authPaper = 'A4-port';
    } catch {}
    // ⚙ の左にボタンを置く
    const set = document.getElementById('tb-settings');
    const btn = document.createElement('button');
    btn.className = 'tb-btn';
    btn.id = 'tb-print';
    btn.title = '印刷 (Ctrl+P)';
    btn.setAttribute('aria-controls', 'print-pop');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = Icons.html('print') + '<span class="tb-lbl">印刷</span>';   // 【変更 0.210】絵文字をやめた (0.211 で文字も)
    btn.setAttribute('aria-label', '印刷');
    if (set?.parentNode) set.parentNode.insertBefore(btn, set);
    PrintUi.btn = btn;
    const pop = document.createElement('div');
    pop.id = 'print-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '印刷');
    pop.hidden = true;
    document.body.appendChild(pop);
    PrintUi.pop = pop;
    initPop(pop, btn, () => PrintUi.close());   // 【追加 0.1244】ブラウザのポップオーバーに (外を押す・Esc で閉じるのはブラウザ)
    // 【追加 0.903】パネルの中で押した送りのキー (← → ・Space など) を裏のビューワへ渡さない (0.877 のレビューの K8)。チェックボックスに
    // フォーカスがあるときの ← → が、パネルを開いたままファイルを送らないように (0.903 でチェックボックスは打ち込む欄の扱いをやめた)
    holdNavKeys(pop);
    const root = document.createElement('div');
    root.id = 'print-root';
    document.body.appendChild(root);
    PrintUi.root = root;
    btn.addEventListener('click', () => { if (pop.hidden) PrintUi.open(); else PrintUi.close(); });
    // Ctrl+P は Edge の印刷をすぐ出さず、このパネルを開く (文字入力中も)
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'p' || e.key === 'P')) {
        // 【修正 0.901】押したままの繰り返しは受けない (0.877 のレビューの R6)。0.900 までは 1 回目でパネルが開き、
        // 繰り返しの 2 回目で印刷が走った (用紙・向きを選ぶ間が無い)。Edge の印刷の画面も出さない
        if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
        // 標準PDFで「共通キー優先」のときは、これまでどおり PDF 側の印刷へ渡す
        const c = PrintUi.current();
        if (c.kind === 'pdf' && c.mode !== 'pdfjs' && PdfFocus.enabled()) return;
        e.preventDefault();
        e.stopPropagation();
        // 【追加 0.952】ヘルプ・読み取り結果の一覧などの下に隠れるときは開かない (パネルが窓の裏に開き、フォーカスも裏へ移った)
        if (c.kind !== 'auth' && c.kind !== 'inspect' && coveredByOverlay()) { showToast('先に開いている画面を閉じてください', 'warning'); return; }
        if (c.kind === 'auth') { if (!(document.getElementById('auth-print') as HTMLButtonElement).disabled) PrintUi.run(); else showToast('調べ終わると印刷できます', 'warning'); }   // 【追加 0.219】
        else if (c.kind === 'inspect') { if (!(document.getElementById('inspect-print') as HTMLButtonElement).disabled) PrintUi.run(); else showToast('印がまだありません', 'warning'); }   // 【追加 0.1063】
        else if (PrintUi.pop.hidden) PrintUi.open(); else PrintUi.run();
      } else if (e.key === 'Escape' && !PrintUi.pop.hidden && imeBusy(e)) {
        // 【変更 0.1244】Esc で閉じるのはブラウザのポップオーバー。表紙の欄の変換を取り消す Esc (0.1153 の R2) では閉じないよう、
        // keydown を取り消してブラウザに閉じさせない。欄は最前面に出るので、ヘルプなどの下に隠れること (0.902 の U10) は無い
        e.preventDefault();
      } else if (!PrintUi.pop.hidden && !e.ctrlKey && !e.altKey && !e.metaKey && NAV_KEYS.includes(e.key) && !focusInside(PrintUi.pop) &&
        !isTypingTarget(e.target) && !(e.key === ' ' && pressable(e.target)) && !coveredByOverlay()) {
        // 【追加 0.903】パネルの外 (Tab で抜けた先の body など) で送りのキーを押したら、先にパネルを閉じる (0.877 のレビューの K8)。
        // 0.902 まではパネルを開いたままファイルが変わり、パネルの説明が前のファイルのまま残った。外を押したときと同じく閉じて、キーはそのまま通す
        PrintUi.close();
      }
    }, true);
    // 【変更 0.1244】外を押したときに閉じるのはブラウザのポップオーバー (0.1243 までは document の pointerdown)
    // Edge のメニューなど、パネルを通さずに印刷されたとき
    window.addEventListener('beforeprint', () => {
      if (PrintUi.prepared) return;
      try { PrintUi.prepareSync(); } catch (e) { console.warn('印刷の準備に失敗しました', e); PrintUi.cleanup(); }
    });
    window.addEventListener('afterprint', () => PrintUi.cleanup());
  },
  save() { try { localStorage.setItem(PrintUi.KEY, JSON.stringify(PrintUi.prefs)); } catch {} },   // 印刷の設定を保存する
  today() {   // 今日の日付の字
    return localDate(Date.now());   // 【変更 0.1951】common/date-text の 1 つを使う
  },
  shown(id: string) {   // id の要素が見えているか
    const el = document.getElementById(id);
    return !!(el && el.style.display !== 'none' && getComputedStyle(el).display !== 'none');
  },
  // 今表示しているものの種類
  current(): PrintCur {
    const i = AppState.currentIndex;
    const fd = (i >= 0 && i < AppState.files.length) ? AppState.files[i] : null;
    if (AuthList.isOpen()) return { kind: 'auth', fd };   // 【追加 0.219】信憑性確認・改ざん検知の一覧
    if (PrintUi.inspect?.isOpen()) return { kind: 'inspect', fd };   // 【追加 0.1063】検査の印の一覧
    const start = document.getElementById('start-screen');
    if (!fd || (start && start.style.display !== 'none')) return { kind: 'none', fd: null };
    if (fd.type === 'folder' && PrintUi.shown('view-folder')) return { kind: 'folder', fd };
    if (fd.type === 'dvi' && PdfPane.session?.pdf) return { kind: 'dvi', fd };   // 【追加 0.12371】
    if (PdfDisplay.isPdf(fd)) return { kind: 'pdf', fd, mode: PdfDisplay.activeMode };
    const r = window.currentCadRenderer;
    if (PrintUi.shown('view-cad-drawing') && r && r.doc && r.ctx) return { kind: 'cad', fd, renderer: r };
    if (PrintUi.tiffPane(fd)) return { kind: 'image', fd };   // 【追加 0.687】窓で描いている TIFF も画像として印刷する
    if (PrintUi.shown('view-image') && pageEl('view-image').getAttribute('src')) return { kind: 'image', fd };
    // 【追加 0.964】点群の表示 (WebGL) は印刷できない (黒い四角になった。0.963 のレビュー U-6)
    if (PrintUi.shown('view-md') && TextView.mode === 'points') return { kind: 'none', fd: null };
    if (PrintUi.shown('view-md') && (TextView as any).mdEl && (TextView as any).mdEl.childElementCount) return { kind: 'md', fd };
    if (PrintUi.shown('view-text') && pageEl('view-text').textContent) return { kind: 'text', fd };
    if (PrintUi.shown('view-office')) {
      if (OfficeView.lib) return { kind: 'ooxml', fd, sub: OfficeView.lib.kind };
      if (OfficeView.content) return { kind: 'office', fd };
    }
    return { kind: 'none', fd };
  },
  // 【追加 0.902】印刷できないときの文。ファイルを開いているとき (点群・動画・音声・対応していない形式・読み込めなかったもの) は、
  // 「ファイルを開いてから」ではなく、この表示が印刷できないことを伝える
  noneText(fd: FileRec | null): string {
    return fd && fd.type !== 'folder'
      ? 'この表示は印刷できません (点群・一部の 3D 表示・動画・音声・対応していない形式・読み込めなかったファイルなど)。'
      : '印刷できるものを表示していません。ファイルを開いてから印刷してください。';
  },
  // ---- パネル ----
  backFocus: null as HTMLElement | null,   // 【追加 0.903】開く前にフォーカスのあった所 (閉じたら戻す。K8)
  // 印刷の欄を開く (今の表示の種類に合わせた項目を出す)
  open() {
    const cur = PrintUi.current();
    PrintUi.cur = cur;
    const pop = PrintUi.pop;
    if (pop.hidden) PrintUi.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const esc = SvgPrintContext.esc;
    const opt = (name: string, value: unknown, list: string[][]) => '<select data-pref="' + name + '">' + list.map(([v, t]) =>   // 選ぶ欄の HTML
      '<option value="' + v + '"' + (String(value) === String(v) ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>';
    const papers = Object.keys(PrintUi.PAPERS).map(k => [k, k + ' (' + PrintUi.PAPERS[k][0] + '×' + PrintUi.PAPERS[k][1] + ')']);
    const row = (label: string, html: string) => '<div class="set-row"><div class="set-label">' + label + '</div><div class="set-value">' + html + '</div></div>';
    // 【追加 0.965】工事写真台帳の設定を出しているときは、台帳の中身にする
    const PhotoAlbum = PrintUi.album;
    if (PhotoAlbum?.active) {
      pop.innerHTML = PhotoAlbum.panelHtml();
      showPop(pop, PrintUi.btn);   // 【変更 0.1244】popover
      anchorPop(pop, PrintUi.btn);   // 【追加 0.996】印刷のボタンのすぐ下に
      PrintUi.btn.setAttribute('aria-expanded', 'true');
      PhotoAlbum.bindPanel(pop);
      const ag = pop.querySelector('#pr-go');
      if (ag) ag.addEventListener('click', () => PrintUi.run());
      pop.querySelector('#pr-close').addEventListener('click', () => PrintUi.close());
      pop.querySelector('#pr-x').addEventListener('click', () => PrintUi.close());
      if (!focusInside(pop)) { const f = (ag || pop.querySelector('#pr-close')) as HTMLElement | null; if (f) f.focus(); }
      return;
    }
    const p = PrintUi.prefs;
    let h = '<h2>印刷</h2><button type="button" class="pop-close" id="pr-x" aria-label="印刷を閉じる" title="閉じる (Esc)">&times;</button>';   // 【変更 0.210】×
    const name = cur.fd ? esc(cur.fd.name) : '';
    let can = true;
    const note = [];
    switch (cur.kind) {
      case 'inspect':   // 【追加 0.1063】
        h += '<p class="pr-what">検査の印の一覧</p>';
        note.push('一覧の「印刷…」で印刷します。');
        can = false;
        break;
      case 'auth':   // 【追加 0.219】一覧の上に出すことは普段ないが、念のため
        h += '<p class="pr-what">工事写真の信憑性確認・改ざん検知の一覧</p>';
        note.push('一覧の「印刷…」で印刷します。用紙は一覧の右上で選べます。');
        can = false;
        break;
      case 'cad': {
        const sn = CadPrint.sheetName(must(cur.renderer, '印刷する図面'));
        h += '<p class="pr-what">図面: ' + name + (sn ? ' <span class="set-note">(図面の用紙 ' + esc(sn) + ')</span>' : '') + '</p>';
        h += row('用紙', opt('cadPaper', p.cadPaper, papers));
        h += row('向き', opt('cadOrient', p.cadOrient, [['auto', '図面に合わせる'], ['land', '横'], ['port', '縦']]));
        // 【追加 0.1170】図面に図枠が 2 つ以上並んでいれば「図枠ごと」(1 枚ずつ用紙に合わせる)
        const nfr = must(cur.renderer, '印刷する図面').frames().length;
        const ranges = [['fit', '図面全体を用紙に合わせる'], ['sheet', '図面の用紙ごと縮小 (A1→A3 は 1/2)'], ['view', '表示中の範囲']];
        if (nfr >= 2) ranges.push(['frames', '図枠ごと (' + nfr + ' 枚、1 枚ずつ用紙に合わせる)']);
        h += row('範囲', opt('cadRange', p.cadRange === 'frames' && nfr < 2 ? 'fit' : p.cadRange, ranges) +
          '<span class="set-note" id="pr-scale"></span>');
        h += row('色', opt('mono', p.mono ? '1' : '0', [['1', '白黒 (線をすべて黒)'], ['0', 'カラー']]));
        h += row('線の太さ', opt('lw', p.lw, [['asis', '図面の指定どおり (mm)'], ['scaled', '縮小に合わせて細く'], ['thin', 'すべて細線 (0.13 mm)']]));
        h += row('余白', '<label><input type="checkbox" data-pref="footer"' + (p.footer ? ' checked' : '') + '>ファイル名・縮尺・日付を入れる</label>');
        note.push('図面は線のまま (ベクトル) 印刷するので、拡大しても線がにじみません。');
        break;
      }
      case 'image':
        h += '<p class="pr-what">画像: ' + name + '</p>';
        h += row('用紙', opt('imgPaper', p.imgPaper, papers));
        h += row('向き', opt('imgOrient', p.imgOrient, [['auto', '画像に合わせる'], ['land', '横'], ['port', '縦']]));
        h += row('余白', '<label><input type="checkbox" data-pref="footer"' + (p.footer ? ' checked' : '') + '>ファイル名と日付を入れる</label>');
        if (TiffPager.fileData === cur.fd && TiffPager.count > 1) note.push('TIFF は表示中のページ (' + (TiffPager.index + 1) + ' / ' + TiffPager.count + ') を印刷します。');
        break;
      case 'folder': {   // 【変更 0.246】管理項目一覧は印刷用の表を組み直す (prepareRecords)
        const d = recordTableData(must(cur.fd, '印刷するファイル').id);
        if (!d.withFields.length) {
          can = false;
          h += '<p class="set-note pr-msg">この一覧には印刷する管理項目がありません。</p>';
          break;
        }
        h += '<p class="pr-what">' + esc(recordListTitle(must(cur.fd, '印刷するファイル').id)) + ' <span class="set-note">(' + esc(recordCountText(d)) + ')</span></p>';
        h += row('用紙', opt('recPaper', p.recPaper, [['A4-port', 'A4 縦'], ['A4-land', 'A4 横'], ['A3-port', 'A3 縦'], ['A3-land', 'A3 横'], ['B4-port', 'B4 縦'], ['B4-land', 'B4 横']]));
        note.push('全 ' + d.withFields.length + ' 件を印刷します (サムネイルは印刷しません)。1 ページ目の上に表題・場所・工事名称などを入れ、各ページにページ番号を入れます。');
        note.push('長い値は折り返します。列が多くて用紙の幅に収まらないときは縮めます。字が小さすぎるときは、用紙を横にするか A3 にしてください。');
        if (d.withFields.length > 300) {
          const [pap, ori] = String(p.recPaper || 'A4-land').split('-');
          const pd = PrintUi.PAPERS[pap] || PrintUi.PAPERS.A4;
          const ph = (ori === 'port' ? pd[1] : pd[0]) - 26;
          note.push('およそ ' + Math.max(1, Math.ceil(d.withFields.length / Math.max(10, Math.floor((ph - 6) / 4.6)))) + ' ページになります (値の長さで変わります)。');
        }
        break;
      }
      case 'text': case 'md': case 'office': {
        const what = cur.kind === 'md' && TextView.mode === 'map' ? '地図 (画面のまま)' : cur.kind === 'md' && TextView.mode === 'draw' ? '図 (画面のまま)' : cur.kind === 'md' && TextView.mode === 'tree' ? '木 (開いている枝のまま)' : cur.kind === 'md' && !TextView.isMd ? '表示 (画面のまま)' : { text: '文字', md: 'Markdown', office: '文書' }[cur.kind];   // 【変更 0.390】
        h += '<p class="pr-what">' + what + ': ' + name + '</p>';
        const isWordPages = cur.kind === 'office' && OfficeView.content && OfficeView.content.querySelector('.ofd-page');
        if (isWordPages) note.push('用紙の大きさで全ページを印刷します。');   // 【変更 0.14801】一太郎・花子・PowerPoint などもここを通る
        else {
          h += row('用紙', opt('docPaper', p.docPaper, papers.slice(0, 3)));
          h += row('向き', opt('docOrient', p.docOrient, [['port', '縦'], ['land', '横']]));
          note.push('用紙の幅に収まらないときは、幅に合わせて縮めます。');
        }
        if (cur.kind === 'office' && OfficeView.sheet) {
          const sv = (OfficeView.sheet as unknown as { view?: { virtual?: boolean } }).view;
          note.push(sv?.virtual ? '行の多い表は、先頭から決まった行の数までを印刷します。'   // 【追加 0.962】行を仮想化した表
            : '表は読み込み済みの行まで印刷します。下までスクロールすると残りの行も読み込まれます。');
        }   // 【修正 0.902】CSV の表でも「Excel は…」と出ていた (U11)
        break;
      }
      case 'ooxml':
        h += '<p class="pr-what">文書: ' + name + '</p>';
        if (cur.sub === 'xlsx') note.push('Excel (xlsx) は、表示中の範囲を画面の解像度のまま印刷します。きれいに印刷したいときは Excel をお使いください。');
        else {
          const v = must(OfficeView.lib, 'Office の表示').viewer;
          const pg = (cur.sub === 'docx' ? v.topVisiblePage : v.topVisibleSlide) | 0;
          // 【追加 0.3342】PowerPoint は全スライドも印刷できる (作者の依頼「他に改良すべき項目」の 4)。1 枚を A4 の 1 ページに
          const n = cur.sub === 'pptx' ? (v.slideCount | 0) : 0;
          if (cur.sub === 'pptx') h += row('範囲', opt('slideRange', p.slideRange, [['cur', '表示中のスライド (' + (pg + 1) + ' 枚目)'], ['all', '全スライド' + (n ? ' (' + n + ' 枚)' : '')]]));
          if (cur.sub === 'pptx' && p.slideRange === 'all') {
            note.push('全スライドを 1 枚ずつ A4 の 1 ページに ' + PrintUi.dpi() + 'dpi の画像にして印刷します。' + (n > PPTX_PRINT_SLIDES ? '多すぎるので先頭の ' + PPTX_PRINT_SLIDES + ' 枚までです。' : ''));
            if (n > 30) note.push('枚数が多いので、準備に時間がかかります (1 枚 1 秒ほど)。');
          } else note.push('表示中の' + (cur.sub === 'docx' ? 'ページ' : 'スライド') + ' (' + (pg + 1) + ' 枚目) を ' + PrintUi.dpi() + 'dpi の画像にして印刷します。');
        }
        break;
      case 'dvi':   // 【追加 0.12371】組み直した PDF を別のタブで開いて、ブラウザーの PDF の印刷を使う
        can = false;
        h += '<p class="pr-what">DVI: ' + name + '</p><p class="set-note pr-msg">DVI は PDF に直したものを別のタブで開いて、そのタブの印刷ボタン (🖨) か Ctrl+P で印刷してください。</p>' +
          '<p><button type="button" class="pr-btn" id="pr-dvi-open">PDF にして開く</button></p>';
        break;
      case 'pdf':
        h += '<p class="pr-what">PDF: ' + name + '</p>';
        if (cur.mode === 'pdfjs') {
          can = false;
          h += '<p class="set-note pr-msg">PDF は「標準PDF」に切り替えて、Edge の PDF の印刷を使うのが一番きれいです。</p>' +
            '<p><button type="button" class="pr-btn" id="pr-to-native">標準PDFに切り替える</button></p>';
        } else {
          can = false;
          // 【変更 0.918】⚙ の「標準PDFのツールバー」で隠しているときは、印刷ボタン (🖨) が出ていない
          h += NativePdfBar.shown()   // 【変更 0.938】Firefox では隠せない (Fable レビュー B5)
            ? '<p class="set-note pr-msg">PDF の右上の印刷ボタン (🖨) か、PDF の上をクリックしてから Ctrl+P を押すと、Edge の PDF の印刷になります。</p>'
            : '<p class="set-note pr-msg">PDF の上をクリックしてから Ctrl+P を押すと、Edge の PDF の印刷になります。標準PDFのツールバー (印刷ボタン 🖨 など) は隠しています。出すときは ⚙ の「標準PDFのツールバー」をオンにしてください。</p>';
        }
        break;
      default:
        can = false;
        // 【修正 0.902】ファイルを開いているのに「ファイルを開いてから」と出ていた (点群・動画・対応していない形式など。0.877 のレビューの U11)
        h += '<p class="set-note pr-msg">' + PrintUi.noneText(cur.fd) + '</p>';
    }
    if (can) note.push('印刷画面の「送信先」で「PDF に保存」を選ぶと PDF にできます。用紙の大きさは印刷画面でも同じものを選んでください。');
    // 【追加 0.863】印刷の予告 (改良案 U19)。用紙・向き・倍率と、どの絵で出るか (経路) を 1 行で。下の選択を変えると出し直す
    if (can) h = h.replace(/(<p class="pr-what">[\s\S]*?<\/p>)/, '$1<p class="pr-preflight" id="pr-preflight" role="status"></p>');
    if (note.length) h += '<div class="set-note pr-notes">' + note.map(t => '<p>' + esc(t) + '</p>').join('') + '</div>';
    if (PrintUi.album) h += PrintUi.album.entryHtml();   // 【追加 0.965】
    if (PrintUi.catalog) h += PrintUi.catalog.entryHtml();   // 【追加 0.1067】成果品の目録
    h += '<div class="pr-actions">' + (can ? '<button type="button" class="pr-btn pr-go" id="pr-go">印刷…</button>' : '') +
      '<button type="button" class="pr-btn" id="pr-close">閉じる</button></div>';
    pop.innerHTML = h;
    nameRowControls(pop);   // 【追加 0.1971】
    showPop(pop, PrintUi.btn);   // 【変更 0.1244】popover
    anchorPop(pop, PrintUi.btn);   // 【追加 0.996】印刷のボタンのすぐ下に出す (⚙・「…」と同じ。0.995 までは窓の右上)
    PrintUi.btn.setAttribute('aria-expanded', 'true');
    pop.querySelectorAll('[data-pref]').forEach((el: HTMLInputElement) => el.addEventListener('change', () => {
      const k = el.dataset.pref || '';
      if (el.type === 'checkbox') PrintUi.prefs[k] = el.checked;
      else if (k === 'mono') PrintUi.prefs.mono = (el.value === '1');
      else PrintUi.prefs[k] = el.value;
      PrintUi.save();
      PrintUi.updateScaleNote();
      PrintUi.updatePreflight();   // 【追加 0.863】
      if (k === 'recPaper' || k === 'slideRange') {   // 【変更 0.3342】スライドの範囲も注意書きが変わる
        PrintUi.open();   // 【追加 0.246】ページ数の目安を出し直す
        // 【修正 0.903】作り直した後は、同じ選択欄へフォーカスを戻す (K8)。0.902 までは「印刷…」へ飛び、矢印キーで用紙を選び直している
        // 途中の Enter で印刷が始まった
        const again = k === 'slideRange' ? PrintUi.pop.querySelector('[data-pref="slideRange"]') as HTMLElement | null
          : PrintUi.pop.querySelector('[data-pref="recPaper"]') as HTMLElement | null;
        if (again) again.focus();
      }
    }));
    const go = pop.querySelector('#pr-go');
    if (go) { go.addEventListener('click', () => PrintUi.run()); go.focus(); }
    pop.querySelector('#pr-close').addEventListener('click', () => PrintUi.close());
    pop.querySelector('#pr-x').addEventListener('click', () => PrintUi.close());
    if (PrintUi.album) PrintUi.album.bindEntry(pop);   // 【追加 0.965】
    if (PrintUi.catalog) PrintUi.catalog.bindEntry(pop);   // 【追加 0.1067】
    // 【追加 0.12371】「標準PDFビューワで開く」と同じ行き先 (作った PDF の blob:)
    pop.querySelector('#pr-dvi-open')?.addEventListener('click', () => pageEl('pdf-native').click());
    const nat = pop.querySelector('#pr-to-native');
    if (nat) nat.addEventListener('click', () => { PrintUi.close(); const b = document.getElementById('tb-pdf-native'); if (b) b.click(); });
    PrintUi.updateScaleNote();
    PrintUi.updatePreflight();   // 【追加 0.863】
  },
  // 【追加 0.901】表示が変わったときに、開いているパネルを今の表示に合わせて作り直す (0.877 のレビューの R5)。showPreview の終わりが呼ぶ。
  // 0.900 まではパネルが前のファイルの名前・設定のまま残り、「印刷…」を押すと今のファイルが別の設定 (図面なら図面の側の用紙) で
  // 印刷された。読み込みの途中で開いた「印刷できるものを表示していません」も、表示が出た後までそのままだった。
  // 準備中 (busy) は触らない。フォーカスがパネルの外にあったら、作り直した後で元へ戻す (送りのキーを奪わない)
  sync() {
    const pop = PrintUi.pop;
    if (!pop || pop.hidden || PrintUi.busy) return;
    const act = document.activeElement as HTMLElement | null;
    PrintUi.open();
    if (act && act !== document.body && !pop.contains(act) && act.isConnected && document.activeElement !== act) act.focus({ preventScroll: true });
  },
  // 【追加 0.863】印刷の予告の 1 行。押す前に、用紙・向き・倍率と、どの絵で出るか (経路) を読めるようにする
  preflight(): string {
    const cur = PrintUi.cur, p = PrintUi.prefs;
    if (!cur) return '';
    // 用紙の向きの字 (自動なら auto の字)
    const ori = (o: string, auto: string) => o === 'land' ? '横' : o === 'port' ? '縦' : auto;
    switch (cur.kind) {
      case 'cad': {
        const o = PrintUi.cadOptions(cur);
        const pl = CadPrint.plan(must(cur.renderer, '印刷する図面'), o);
        const sn = CadPrint.sheetName(must(cur.renderer, '印刷する図面'));
        const range = o.range === 'frames' ? '図枠ごと (' + must(cur.renderer, '印刷する図面').frames().length + ' 枚)' : o.range === 'view' ? '表示中の範囲' : o.range === 'sheet' && cur.renderer && cur.renderer._sheetRect ? '図面の用紙ごと' : '図面全体';
        return o.paper + ' ' + (pl.PW > pl.PH ? '横' : '縦') + '・' + range + '・' + (sn ? '図面の ' + CadPrint.ratioLabel(pl.ratio) : '用紙に合わせて縮小') +
          '・' + (o.mono ? '白黒' : 'カラー') + '・線のまま (ベクトル) で描き直して印刷';
      }
      case 'image':
        return p.imgPaper + ' ' + ori(p.imgOrient, '向きは画像に合わせる') + '・用紙に合わせて拡大縮小・元の画像から印刷' +
          (TiffPager.fileData === cur.fd && TiffPager.count > 1 ? ' (表示中のページ)' : '');
      case 'folder': {
        const [pap, o] = String(p.recPaper || 'A4-land').split('-');
        return pap + ' ' + ori(o, '') + '・管理項目の表を組み直して印刷 (サムネイルは入らない)';
      }
      case 'text': case 'md': case 'office': {
        const isWordPages = cur.kind === 'office' && OfficeView.content && OfficeView.content.querySelector('.ofd-page');
        if (isWordPages) return '文書の用紙の大きさ・全ページ・表示の内容を印刷';
        const map = cur.kind === 'md' && (TextView.mode === 'map' || TextView.mode === 'draw');
        const own = PrintUi.sheetPaper(cur.kind);
        return (own ? 'ファイルの用紙の設定 (' + Math.round(own.w) + ' × ' + Math.round(own.h) + ' mm)' : p.docPaper + ' ' + ori(p.docOrient, '')) + '・幅に収まらなければ縮める・' + (map ? '画面の表示のまま印刷' : '表示の内容を組み直して印刷');
      }
      case 'ooxml':
        return cur.sub === 'xlsx' ? '表示中の範囲・画面の解像度のまま画像で印刷'
          : 'A4 (向きは中身に合わせる)・' + (cur.sub === 'pptx' && p.slideRange === 'all' ? '全スライドを 1 枚ずつ' : '表示中の 1 枚を') + ' ' + PrintUi.dpi() + 'dpi の画像にして印刷';   // 【変更 0.3342】
      default:
        return '';
    }
  },
  updatePreflight() {   // 印刷の前の知らせ (#pr-preflight) を書き直す
    const el = PrintUi.pop && PrintUi.pop.querySelector('#pr-preflight');
    if (!el) return;
    let t = '';
    try { t = PrintUi.preflight(); } catch (e) { devLog('PrintUi.preflight', e); }
    el.textContent = t ? '予告: ' + t : '';
    (el as HTMLElement).hidden = !t;
  },
  // 図面: 選んだ用紙での縮尺を見せる
  updateScaleNote() {
    const el = PrintUi.pop && PrintUi.pop.querySelector('#pr-scale');
    const cur = PrintUi.cur;
    if (!el || !cur || cur.kind !== 'cad') return;
    try {
      const o = PrintUi.cadOptions(cur);
      const p = CadPrint.plan(cur.renderer, o);
      const sn = CadPrint.sheetName(cur.renderer);
      el.textContent = (sn ? '図面の ' + CadPrint.ratioLabel(p.ratio) + ' で印刷します' : '用紙に合わせて縮小します') +
        ' (' + o.paper + (p.PW > p.PH ? ' 横' : ' 縦') + ')' + (o.range === 'sheet' && !cur.renderer._sheetRect ? '。図面の用紙が分からないので、図面全体を合わせます' : '');
    } catch { el.textContent = ''; }
  },
  // 印刷の欄を閉じる (フォーカスを開く前の所へ戻し、写真台帳の準備を止める)
  close() {
    if (!PrintUi.pop) return;
    // 【追加 0.903】フォーカスがパネルの中にあれば、閉じた後に、開く前の所 (「印刷」のボタン・ツリーなど。見えなくなっていたら
    // 「印刷」のボタン、それも「…」に入っているときは「…」) へ戻す (K8)。0.902 までは body に落ち、次の Tab は先頭の「ツリー」からに
    // なった。フォーカスがパネルの外にあるとき (外を押して閉じたなど) は動かさない
    // 【追加 0.965】写真台帳の準備中なら止め、次に開くときは普段の印刷から
    if (PrintUi.album) { if (PrintUi.album.running) PrintUi.album.stop(); PrintUi.album.active = false; }
    const back = !PrintUi.pop.hidden && focusInside(PrintUi.pop);
    const to = PrintUi.backFocus;
    PrintUi.backFocus = null;
    hidePop(PrintUi.pop);   // 【変更 0.1244】popover
    PrintUi.btn.setAttribute('aria-expanded', 'false');
    if (!back) return;
    if (to?.isConnected && isShown(to)) to.focus({ preventScroll: true });
    else if (!focusFirstShown(PrintUi.btn.id, 'tb-more')) (document.activeElement as HTMLElement).blur();
  },
  cadOptions(cur: PrintCur): CadPrintOpts {   // 設定から CAD の印刷の指定を作る
    const p = PrintUi.prefs;
    // 【変更 0.1170】「図枠ごと」は図枠が 2 つ以上あるときだけ (無い図面では図面全体)
    const range = p.cadRange === 'frames' && !(cur.renderer && cur.renderer.frames().length >= 2) ? 'fit' : p.cadRange;
    return { paper: p.cadPaper, orient: p.cadOrient, range, mono: p.mono, lw: p.lw, footer: p.footer, title: cur.fd ? cur.fd.name : '' };
  },
  // PC のメモリーが少ないときは解像度を下げる (Edge が教える目安。8 以上は 8)
  dpi() { const m = (navigator as any).deviceMemory; return (m && m <= 4) ? 150 : 200; },
  // ---- 準備と後片付け ----
  pageStyle(css: string) {
    let st = document.getElementById('print-page-style');
    if (!st) { st = document.createElement('style'); st.id = 'print-page-style'; document.head.appendChild(st); }
    st.textContent = '@media print { ' + css + ' }';
  },
  // 印刷する要素と、その祖先だけを残す
  markTarget(target: Element) {
    PrintUi.unmark();
    document.documentElement.classList.add('qd-printing');
    for (let n = target; n && n !== document.body && n.parentElement; n = n.parentElement) {
      n.classList.add(n === target ? 'pr-target' : 'pr-anc');
      PrintUi.marked.push(n);
      for (const s of n.parentElement.children) {
        if (s !== n && !s.classList.contains('pr-hide')) { s.classList.add('pr-hide'); PrintUi.marked.push(s); }
      }
    }
  },
  unmark() {   // 印刷のために付けた印 (クラス) を外す
    for (const n of PrintUi.marked) n.classList.remove('pr-target', 'pr-anc', 'pr-hide');
    PrintUi.marked = [];
    document.documentElement.classList.remove('qd-printing');
  },
  cleanup() {   // 印刷が終わった後の片付け
    PrintUi.unmark();
    for (const f of PrintUi.undo.splice(0)) { try { f(); } catch {} }
    if (PrintUi.root) PrintUi.root.textContent = '';
    const st = document.getElementById('print-page-style');
    if (st) st.textContent = '';
    PrintUi.prepared = false;
  },
  // 1 枚の用紙 (mm) を作る
  page(W: number, H: number) {
    const pg = document.createElement('div');
    pg.className = 'pr-page';
    // 高さをわずかに小さくして、余分な白紙のページが出ないようにする
    pg.style.width = W + 'mm';
    pg.style.height = (H - 0.6) + 'mm';
    PrintUi.root.appendChild(pg);
    return pg;
  },
  footer(pg: HTMLElement, text: string) {   // ページに下の欄 (フッター) を足す
    const f = document.createElement('div');
    f.className = 'pr-footer';
    f.textContent = text;
    pg.appendChild(f);
  },
  sheetPaper(kind: string) {   // 【追加 0.14351】表示中の表の、ファイルに保存された用紙 (無ければ null)
    const view = kind === 'office' && OfficeView.sheet ? (OfficeView.sheet as unknown as { view?: { sh?: { paper?: XlPaper } } }).view : null;
    return view?.sh?.paper ?? null;
  },
  paperDims(name: string, orient: string, landscapeHint: boolean) {   // 用紙の [幅, 高さ] (向きは指定か、auto なら中身の横長に合わせる)
    const ps = PrintUi.PAPERS[name] || PrintUi.PAPERS.A4;
    const land = orient === 'land' || (orient === 'auto' && landscapeHint);
    return land ? [ps[1], ps[0]] : [ps[0], ps[1]];
  },
  // 画像を 1 枚の用紙に置く
  imagePage(src: string, iw: number, ih: number, paper: string, orient: string, footerText: string, marginMm?: number) {
    const [W, H] = PrintUi.paperDims(paper, orient, iw > ih);
    PrintUi.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 0; }');
    const pg = PrintUi.page(W, H);
    pg.style.padding = (marginMm === undefined ? 10 : marginMm) + 'mm';
    pg.classList.add('pr-imgpage');
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    pg.appendChild(img);
    if (footerText) PrintUi.footer(pg, footerText);
    return img;
  },
  /* 【追加 0.786】印刷できなかったことだけを書いた A4 の 1 枚 (ファイル名も写真も載せない) */
  failPage() {
    PrintUi.pageStyle('@page { size: 210mm 297mm; margin: 0; }');
    const pg = PrintUi.page(210, 297);
    pg.style.padding = '20mm';
    const t = document.createElement('div');
    t.className = 'pr-failnote';
    t.textContent = '写真を印刷できませんでした。写真の読み込みが終わっていないか、印刷用の画像を作れませんでした。' +
      '読み込みが終わってから、画面の右下の印刷パネルから印刷してください。';
    pg.appendChild(t);
    PrintUi.markTarget(PrintUi.root);
  },
  // 画面の HTML をそのまま印刷する (文字・Markdown・内蔵の Office・一覧表)
  prepareLive(cur: PrintCur) {
    const p = PrintUi.prefs;
    let target = null;
    if (cur.kind === 'text') target = document.getElementById('view-text');
    else if (cur.kind === 'md') target = (TextView as any).mdEl;
    else target = OfficeView.el;
    if (!target) return false;
    // 【追加 0.2261】表示の欄ごと回している (base/view-turn) ときは、紙には回さない向きで出す (印刷が終われば回した向きに戻す)。
    //   0.2221〜0.2241 は回した欄の transform と、右の表示の欄の大きさに合わせた幅・高さのまま紙に出し、横に倒した文書は紙の上でも横倒しで
    //   欄の大きさに切れた
    const turned = ViewTurn.el;
    if (turned && (turned === target || turned.contains(target) || target.contains(turned))) {
      ViewTurn.clear(turned);
      PrintUi.undo.push(() => { if (ViewTurn.el === turned) ViewTurn.apply(turned); });
    }
    if (cur.kind === 'text' || cur.kind === 'md') { target.classList.add('pr-plain'); PrintUi.undo.push(() => target.classList.remove('pr-plain')); }
    // 【追加 0.781】表計算の行は見えるところから順に作るので、まだ作っていない行があれば、紙の先頭に何行が欠けているかを書く。
    // 0.760 までは、ブラウザーのメニューから直接印刷すると知らせずに途中までを印刷した (0.701 のレビューの直接印刷の表計算の未読の行)
    // 【変更 0.962】OfficeView.sheet は { root, start, destroy, view } なので、行の数は view から読む (0.961 までは sheet から読んで、知らせが出なかった)。
    // 行を仮想化した大きな表は、見ている所の行しか作っていないので、先頭から SHEET_PRINT_CELLS までの行を作り直して印刷し、終わったら戻す
    const sheetView = cur.kind === 'office' && OfficeView.sheet ? (OfficeView.sheet as unknown as { view?: { next?: number; vr?: unknown[]; virtual?: boolean; printRows?: () => { rows: number; total: number; end: () => void } } }).view : null;
    let printed: { rows: number; total: number } | null = null;
    if (sheetView?.virtual && sheetView.printRows) {
      const pr = sheetView.printRows();
      PrintUi.undo.push(() => pr.end());
      printed = pr;
    } else if (sheetView && Array.isArray(sheetView.vr) && typeof sheetView.next === 'number') printed = { rows: sheetView.next, total: sheetView.vr.length };
    if (printed && printed.rows < printed.total) {
      const note = document.createElement('div');
      note.className = 'pr-note';
      note.textContent = sheetView?.virtual
        ? '※ この表は行が多いため、' + printed.total.toLocaleString('ja-JP') + ' 行のうち先頭の ' + printed.rows.toLocaleString('ja-JP') + ' 行までを印刷しています。'
        : '※ この表は ' + printed.total.toLocaleString('ja-JP') + ' 行のうち、読み込んだ ' + printed.rows.toLocaleString('ja-JP') + ' 行までを印刷しています。残りの行も印刷するには、表を下までスクロールしてから印刷してください。';
      target.insertBefore(note, target.firstChild);
      PrintUi.undo.push(() => note.remove());
      // 【追加 0.964】表の器の高さ (全部の行の高さ) を外す。0.963 は作っていない行の分が白い紙になり、10 万行の表で 870 枚ほど白紙が続いた
      // (0.963 のレビュー F-2)
      for (const w of Array.from((target as HTMLElement).querySelectorAll('.ocs-wrap')) as HTMLElement[]) {
        const mh = w.style.minHeight;
        if (!mh) continue;
        w.style.minHeight = '';
        PrintUi.undo.push(() => { w.style.minHeight = mh; });
      }
    }
    // 内蔵 Office の拡大縮小は外しておく (紙の上は実寸)
    if (cur.kind === 'office' && OfficeView.content && OfficeView.content.style.zoom) {
      const c = OfficeView.content, z = c.style.zoom;
      c.style.zoom = '';
      PrintUi.undo.push(() => { c.style.zoom = z; });
    }
    const firstPage = cur.kind === 'office' && OfficeView.content ? OfficeView.content.querySelector('.ofd-page') : null;
    if (firstPage) {
      // Word: 文書の用紙の大きさのまま (余白は文書の中にある)
      const r = firstPage.getBoundingClientRect();
      // 【修正 0.964】mm を整数に丸めない。レターの 279.4 mm が 279 mm になり、毎ページの後に白紙が入った (0.963 のレビュー U-5)
      const mmW = (r.width * 25.4 / 96).toFixed(2), mmH = (r.height * 25.4 / 96).toFixed(2);
      PrintUi.pageStyle('@page { size: ' + mmW + 'mm ' + mmH + 'mm; margin: 0; }');
    } else {
      // 【追加 0.14351】表にファイルの用紙の設定 (三四郎) があれば、設定の用紙・向きより先に、それと余白を使う
      const own = PrintUi.sheetPaper(cur.kind);
      const [W, H] = own ? [own.w, own.h] : PrintUi.paperDims(p.docPaper, p.docOrient, false);
      const [mt, mb, ml, mr] = own ? own.margin : [12, 12, 12, 12];
      PrintUi.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: ' + mt + 'mm ' + mr + 'mm ' + mb + 'mm ' + ml + 'mm; }');
      // 幅が用紙に収まらないときは縮める
      const avail = (W - ml - mr) * 96 / 25.4;
      const inner = (cur.kind === 'office' && OfficeView.content) ? OfficeView.content : target;
      const cw = Math.max(inner.scrollWidth || 0, target.scrollWidth || 0);
      if (cur.kind !== 'text' && cur.kind !== 'md' && cw > avail) {
        const z = Math.max(0.2, avail / cw);
        target.style.setProperty('--pr-zoom', String(z));
        PrintUi.undo.push(() => target.style.removeProperty('--pr-zoom'));
      }
    }
    PrintUi.markTarget(target);
    return true;
  },
  prepareCad(cur: PrintCur) {   // CAD の図面を印刷のページにする
    const o = PrintUi.cadOptions(cur);
    if (o.range === 'frames') { PrintUi.prepareCadFrames(cur, o); return; }   // 【追加 0.1170】
    const res = CadPrint.buildSvg(must(cur.renderer, '印刷する図面'), o);
    PrintUi.pageStyle('@page { size: ' + res.plan.PW + 'mm ' + res.plan.PH + 'mm; margin: 0; }');
    const pg = PrintUi.page(res.plan.PW, res.plan.PH);
    pg.innerHTML = res.svg;
    PrintUi.markTarget(PrintUi.root);
  },
  // 【追加 0.1170】図枠ごとに 1 枚ずつ。用紙の向きは 1 枚目の図枠に合わせてそろえる (@page の大きさは 1 つだけなので)
  prepareCadFrames(cur: PrintCur, o: CadPrintOpts) {
    const r = must(cur.renderer, '印刷する図面') as any;
    const fs = r.frames();
    let size: { PW: number; PH: number } | null = null;
    try {
      fs.forEach((f: number[], i: number) => {
        r._printFrame = f;
        r._printFrameLabel = '図枠 ' + (i + 1) + ' / ' + fs.length;
        let oo: CadPrintOpts = { ...o, range: 'frame' };
        if (size) oo = { ...oo, orient: size.PW > size.PH ? 'land' : 'port' };
        const res = CadPrint.buildSvg(r, oo);
        if (!size) size = { PW: res.plan.PW, PH: res.plan.PH };
        const pg = PrintUi.page(res.plan.PW, res.plan.PH);
        pg.innerHTML = res.svg;
      });
    } finally { r._printFrame = undefined; r._printFrameLabel = undefined; }
    if (size) PrintUi.pageStyle('@page { size: ' + (size as { PW: number }).PW + 'mm ' + (size as { PH: number }).PH + 'mm; margin: 0; }');
    PrintUi.markTarget(PrintUi.root);
  },
  // 【変更 0.215】async にした。回しているときは回した画像を Blob で作る (下の rotatedImage)。
  //   回した画像を作れないときは、元の向きへ黙って戻さず、理由を出して印刷を止める
  //   (外部のコードレビュー_0213 の R2)。
  async prepareImage(cur: PrintCur) {
    PrintUi.checkImageReady(cur.fd);   // 【追加 0.604】
    const el = document.getElementById('view-image') as HTMLImageElement;
    const p = PrintUi.prefs;
    const ft = p.footer ? (must(cur.fd, '印刷するファイル').name + (TiffPager.fileData === cur.fd && TiffPager.count > 1 ? '  ' + (TiffPager.index + 1) + ' / ' + TiffPager.count + ' ページ' : '') + '  ' + PrintUi.today()) : '';
    const rot = (AppState.imgState as any).rot || 0;
    let img;
    // 【追加 0.687】窓で描いている TIFF は、原寸の絵が無いので、印刷のときに PDFium で描く (表示の向きで、2400 万画素まで)
    const tp = PrintUi.tiffPane(cur.fd) ? await PdfPane.printImage() : null;
    if (tp) {
      PrintUi.undo.push(() => URL.revokeObjectURL(tp.src));
      img = PrintUi.imagePage(tp.src, tp.w, tp.h, p.imgPaper, p.imgOrient, ft);
    } else if (rot) {
      const rr = await PrintUi.rotatedImage(el, rot, must(cur.fd, '印刷するファイル').name);
      PrintUi.undo.push(() => URL.revokeObjectURL(rr.src));
      img = PrintUi.imagePage(rr.src, rr.w, rr.h, p.imgPaper, p.imgOrient, ft);
    } else {
      img = PrintUi.imagePage(el.currentSrc || el.src, el.naturalWidth, el.naturalHeight, p.imgPaper, p.imgOrient, ft);
    }
    PrintUi.markTarget(PrintUi.root);
    // 【変更 0.215】読めなかった画像では印刷へ進まない (0.214 までは decode の失敗を握りつぶしていた)
    try { await img.decode(); } catch (e) {
      if (!(img.naturalWidth > 0)) throw new Error('印刷する画像を読み込めませんでした。', { cause: e });
    }
    return img;
  },
  // 【追加 0.213・変更 0.215】表示中の画像を rot 度 (時計回り) 回した canvas。作れないときは例外。
  // 大きすぎる画像は 2,400 万画素 (A4 でおよそ 500dpi) まで、また一辺 16,384 画素までに縮める。
  // 0.214 までは総画素数しか見ず、100000×10 のような細長い画像では canvas が作れず、
  // toDataURL が「data:,」を返したまま印刷へ進んだ (外部のコードレビュー_0213 の R2)。
  rotatedCanvas(el: HTMLImageElement, rot: number) {
    const nw = el.naturalWidth, nh = el.naturalHeight;
    if (!(nw > 0 && nh > 0)) throw new Error('表示中の画像の大きさが分かりません。');
    const SIDE = PRINT_IMAGE_SIDE_PX;
    const k = Math.min(1, Math.sqrt(PRINT_IMAGE_PIXELS / (nw * nh)), SIDE / nw, SIDE / nh);
    const iw = Math.max(1, Math.round(nw * k)), ih = Math.max(1, Math.round(nh * k));
    const odd = rot % 180 !== 0;
    const c = document.createElement('canvas');
    c.width = odd ? ih : iw;
    c.height = odd ? iw : ih;
    const g = c.getContext('2d');
    if (!g || c.width !== (odd ? ih : iw) || c.height !== (odd ? iw : ih)) {
      c.width = c.height = 0;
      throw new Error('回した画像を作れませんでした (画像が大きすぎます)。');
    }
    g.translate(c.width / 2, c.height / 2);
    g.rotate(rot * Math.PI / 180);
    g.drawImage(el, -iw / 2, -ih / 2, iw, ih);
    return c;
  },
  // 【変更 0.215】Blob にして Object URL で返す ({ src, w, h })。0.214 までは同期の toDataURL で、
  // 色のある 2,400 万画素の PNG では 2 秒ほど画面が止まり、55 MB の文字列を持った
  // (コードレビュー_0213 の N3)。URL は呼び出し側が印刷の後片付けで revoke する。
  async rotatedImage(el: HTMLImageElement, rot: number, name: string) {
    const c = PrintUi.rotatedCanvas(el, rot);
    try {
      // 写真 (JPEG) は JPEG、ほかは PNG にする (TIFF の白黒の図面を JPEG にすると線がにじむ)
      const jpeg = /\.(jpe?g)$/i.test(String(name || ''));
      const blob: any = await new Promise(res => {
        try { if (jpeg) c.toBlob(res, 'image/jpeg', 0.95); else c.toBlob(res, 'image/png'); } catch { res(null); }
      });
      if (!blob || !blob.size) throw new Error('回した画像を作れませんでした。');
      return { src: URL.createObjectURL(blob), w: c.width, h: c.height };
    } finally {
      c.width = c.height = 0;
    }
  },
  // 【追加 0.215】パネルを通さない印刷の画像。回した画像を作れなければ準備しない (false)
  prepareImageSync(cur: PrintCur) {
    // 【追加 0.687】窓で描いている TIFF は、待てないので画面の絵を印刷する (きれいに印刷するには右下の印刷パネルから)
    if (PrintUi.tiffPane(cur.fd)) return PrintUi.snapshotCanvas(pageEl('view-pdf'), cur);
    const wait = PrintUi.imageWaitNote(cur.fd);
    if (wait) { showToast(wait, 'warn'); return false; }   // 【追加 0.604】
    const el = document.getElementById('view-image') as HTMLImageElement;
    const p = PrintUi.prefs;
    const ft = p.footer ? (must(cur.fd, '印刷するファイル').name + (TiffPager.fileData === cur.fd && TiffPager.count > 1 ? '  ' + (TiffPager.index + 1) + ' / ' + TiffPager.count + ' ページ' : '') + '  ' + PrintUi.today()) : '';
    const rot = (AppState.imgState as any).rot || 0;
    if (rot) {
      const rr = PrintUi.rotatedImageSync(el, rot, must(cur.fd, '印刷するファイル').name);
      if (!rr) { showToast('回した画像を作れませんでした。右下の印刷パネルから印刷してください', 'warn'); return false; }
      PrintUi.imagePage(rr.src, rr.w, rr.h, p.imgPaper, p.imgOrient, ft);
    } else {
      if (!(el.naturalWidth > 0)) return false;
      PrintUi.imagePage(el.currentSrc || el.src, el.naturalWidth, el.naturalHeight, p.imgPaper, p.imgOrient, ft);
    }
    PrintUi.markTarget(PrintUi.root);
    return true;
  },
  // 【追加 0.215】パネルを通さない印刷 (beforeprint、待てない) のための同期版。作れなければ null
  rotatedImageSync(el: HTMLImageElement, rot: number, name: string) {
    let c = null;
    try {
      c = PrintUi.rotatedCanvas(el, rot);
      const jpeg = /\.(jpe?g)$/i.test(String(name || ''));
      const src = jpeg ? c.toDataURL('image/jpeg', 0.95) : c.toDataURL('image/png');
      if (!/^data:image\/(jpeg|png);base64,./.test(src.slice(0, 40))) return null;   // 「data:,」は失敗
      return { src, w: c.width, h: c.height };
    } catch (e) {
      console.debug('回した画像を作れませんでした', e);
      return null;
    } finally {
      if (c) c.width = c.height = 0;
    }
  },
  // 【追加 0.687】fd の TIFF を、PdfPane で窓だけ描いているか
  tiffPane(fd: FileRec | null) {
    const s = PdfPane.session;
    return !!(fd && s && s.tiff && s.pdf && s.fileData === fd && PdfPane.current(s) && PrintUi.shown('view-pdf'));
  },
  // 画面の canvas をそのまま 1 枚に (xlsx・PDFium・パネルを通さないとき)
  snapshotCanvas(container: Element, cur: PrintCur) {
    let best = null, area = 0;
    for (const c of container.querySelectorAll('canvas')) {
      const r = c.getBoundingClientRect();
      const vis = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      if (vis > area && c.width > 0 && c.height > 0) { best = c; area = vis; }
    }
    if (!best) return false;
    let url;
    try { url = best.toDataURL('image/png'); } catch { return false; }
    const p = PrintUi.prefs;
    PrintUi.imagePage(url, best.width, best.height, p.imgPaper, 'auto', p.footer ? must(cur.fd, '印刷するファイル').name + '  ' + PrintUi.today() : '');
    PrintUi.markTarget(PrintUi.root);
    return true;
  },
  // docx・pptx の表示中のページを印刷用の解像度で描き直す
  async prepareOoxml(cur: PrintCur) {
    const kind = cur.sub;
    if (kind === 'xlsx') return PrintUi.snapshotCanvas(OfficeView.el, cur);
    const v = must(OfficeView.lib, 'Office の表示').viewer;
    const idx = Math.max(0, (kind === 'docx' ? v.topVisiblePage : v.topVisibleSlide) | 0);
    // 【修正 0.205】待つ前にファイルを控える (待つ間に別の文書へ移っても、控えた文書だけを読む)
    const file = OfficeView.file;
    if (!file) return false;
    const m = await OoxmlLib.module(must(kind, 'Office の種類'));
    PrintUi.checkSame(cur);
    const buf = await (OfficeView.libSource || file).arrayBuffer();   // 【変更 0.14671】表示に使った中身を読み直す
    PrintUi.checkSame(cur);
    const lg = OfficeView.lib && OfficeView.lib.legacy;   // 【追加 0.485】古い形式 (doc・ppt) は、開いたときと同じ旧形式の読みで読み直す
    const od = OfficeView.lib && OfficeView.lib.odf;   // 【追加 0.1115】OpenDocument (odt・odp) も、開いたときと同じ読みで
    const opts = Object.assign(await OoxmlLib.baseOptions(), lg ? await OoxmlLib.legacy(lg) : od ? await OoxmlLib.odf(od) : {});   // 【変更 0.1106】数式・新しいグラフなどの部品と地域の書式を、表示と同じに渡す
    PrintUi.checkSame(cur);
    const dpi = PrintUi.dpi();
    let doc = null, bmp = null;
    try {
      let Wmm, Hmm;
      if (kind === 'docx') {
        doc = await m.DocxDocument.load(buf, opts);
        // 【追加 0.828】load の直後のページ割りは仮のもの (後から段落を流し込み直す)。@silurus/ooxml の説明どおり、
        // ページ割りが決まるのを待ってから描く。待つ関数の無い版でも落ちないよう、あるときだけ呼ぶ。
        // pptx は renderSlideToBitmap がそのスライドの読み終わりを自分で待つので要らない。
        if (typeof doc.waitUntilLayoutComplete === 'function') await doc.waitUntilLayoutComplete();
        PrintUi.checkSame(cur);
        const sz = doc.pageSize(idx) || doc.pageSize(0);
        Wmm = sz.widthPt * 25.4 / 72; Hmm = sz.heightPt * 25.4 / 72;
        bmp = await doc.renderPageToBitmap(idx, { width: Math.round(Wmm / 25.4 * dpi), dpr: 1 });
      } else {
        doc = await m.PptxPresentation.load(buf, opts);
        const sw = doc.slideWidth || 16, sh = doc.slideHeight || 9;
        const [W, H] = PrintUi.paperDims('A4', 'auto', sw >= sh);
        const k = Math.min((W - 16) / sw, (H - 16) / sh);
        Wmm = sw * k; Hmm = sh * k;
        // 【追加 0.3342】全スライド: 1 枚ずつ描いて PNG にし、A4 の 1 ページずつに置く (canvas・絵はすぐ捨てる)
        if (PrintUi.prefs.slideRange === 'all') {
          const n = Math.min(doc.slideCount | 0, PPTX_PRINT_SLIDES);
          if (!n) return false;
          const go = PrintUi.pop && PrintUi.pop.querySelector('#pr-go');
          const imgs: HTMLImageElement[] = [];
          for (let i = 0; i < n; i++) {
            if (go) go.textContent = '準備しています… ' + (i + 1) + ' / ' + n;
            const b = await doc.renderSlideToBitmap(i, { width: Math.round(Wmm / 25.4 * dpi), dpr: 1 });
            const bw = b.width, bh = b.height;
            let url: string | null;
            try { url = await PrintUi.bitmapUrl(b); } finally { if (b && b.close) { try { b.close(); } catch (e) { devLog('印刷のスライドの絵を閉じる', e); } } }
            PrintUi.checkSame(cur);
            if (!url) return false;
            imgs.push(PrintUi.imagePage(url, bw, bh, 'A4', 'auto', PrintUi.prefs.footer ? must(cur.fd, '印刷するファイル').name + '  ' + (i + 1) + ' / ' + n + ' 枚目  ' + PrintUi.today() : '', 8));
          }
          for (const im of imgs) { try { await im.decode(); } catch (e) { devLog('印刷のスライドの画像を待つ', e); } }
          PrintUi.markTarget(PrintUi.root);
          return true;
        }
        bmp = await doc.renderSlideToBitmap(idx, { width: Math.round(Wmm / 25.4 * dpi), dpr: 1 });
      }
      const url = await PrintUi.bitmapUrl(bmp);
      if (!url) return false;
      let img;
      if (kind === 'docx') {
        // Word は文書の用紙の大きさのまま (余白は文書の中にある)
        const W = Math.round(Wmm * 10) / 10, H = Math.round(Hmm * 10) / 10;
        PrintUi.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 0; }');
        const pg = PrintUi.page(W, H);
        pg.classList.add('pr-imgpage');
        img = document.createElement('img');
        img.src = url;
        pg.appendChild(img);
      } else {
        img = PrintUi.imagePage(url, bmp.width, bmp.height, 'A4', 'auto', PrintUi.prefs.footer ? must(cur.fd, '印刷するファイル').name + '  ' + (idx + 1) + ' 枚目  ' + PrintUi.today() : '', 8);
      }
      try { await img.decode(); } catch {}
      PrintUi.markTarget(PrintUi.root);
      return true;
    } finally {
      if (bmp && bmp.close) { try { bmp.close(); } catch {} }
      if (doc) { try { doc.destroy(); } catch {} }
    }
  },
  /* 描いた絵 (ImageBitmap) を白地の PNG にして Blob URL を返す (後片付けで手放す)。canvas はすぐ捨てる。【変更 0.3342】prepareOoxml から切り出した */
  async bitmapUrl(bmp: { width: number; height: number } & CanvasImageSource): Promise<string | null> {
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const g = must(cv.getContext('2d'), '印刷用の canvas');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob | null>(res => cv.toBlob(res, 'image/png'));
    cv.width = cv.height = 1;
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    PrintUi.undo.push(() => URL.revokeObjectURL(url));
    return url;
  },
  // 【追加 0.246】フォルダの管理項目一覧を印刷用の表に組む (reports/管理項目一覧の改善案_0243.md の 1-B)。
  // 画面の表 (先頭 500 件・「…」で省略) ではなく、管理項目から全件を組み直す。1 ページ目の上に表題の欄、
  // 2 ページ目から左上に表題・右上に工事名称と出力日時、下にページ番号 (prepareAuth と同じ @page の余白の箱)。
  prepareRecords(cur: PrintCur) {
    const id = cur.fd && cur.fd.id;
    if (!id) return false;
    const d = recordTableData(id);
    if (!d.withFields.length) { showToast('この一覧には印刷する管理項目がありません', 'warning'); return false; }
    const [pap, ori] = String(PrintUi.prefs.recPaper || 'A4-land').split('-');
    const pd = PrintUi.PAPERS[pap] || PrintUi.PAPERS.A4;
    const W = ori === 'port' ? pd[0] : pd[1], H = ori === 'port' ? pd[1] : pd[0];
    const MX = 9;
    const info = (AppState as any).projectInfo || {};
    const title = recordListTitle(id);
    const stamp = jaStamp(Date.now());   // 【変更 0.1951】common/date-text の 1 つを使う (2 か所に同じ式があった)
    const cssStr = printCssStr;   // 【変更 0.948】2 か所で同じものを書いていたのを 1 つに
    const runHead = (info.name ? (info.nameLabel || '工事名称') + ': ' + info.name + '　　' : (info.folder ? '電子成果品: ' + info.folder + '　　' : '')) + '出力日時: ' + stamp;
    const mfont = 'font-family: "Yu Gothic UI", "Meiryo", sans-serif; color: #333; ';
    PrintUi.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 14mm ' + MX + 'mm 12mm; ' +
      '@top-left { content: ' + cssStr(title) + '; font-size: 7.5pt; ' + mfont + '} ' +
      '@top-right { content: ' + cssStr(runHead) + '; font-size: 7.5pt; ' + mfont + '} ' +
      '@bottom-center { content: counter(page) " / " counter(pages); font-size: 8pt; ' + mfont + '} } ' +
      '@page :first { @top-left { content: ""; } @top-right { content: ""; } }');   // none だと Edge の見出しが入る (0.243)
    const box = htmlEl('div', 'pr-rec');
    // ---- 表題の欄 ----
    const head = htmlEl('div', 'pr-rec-head');
    head.appendChild(htmlEl('h1', '', title));
    const line = (pairs: string[][]) => {   // 見出しと値の組を 1 行に並べる
      const p = htmlEl('p', 'pr-rec-line');
      pairs.filter(x => x[1]).forEach(([k, v]) => {
        const s = htmlEl('span', 'pr-rec-item');
        if (k) s.appendChild(htmlEl('b', '', k + ': '));
        s.appendChild(document.createTextNode(v));
        p.appendChild(s);
      });
      if (p.childNodes.length) head.appendChild(p);
    };
    line([['場所', recordListPlace(id)], ['', recordCountText(d)]]);
    line([[info.nameLabel || '工事名称', info.name], ['発注者', info.orderer], ['受注者', info.contractor]]);
    line([['出力日時', stamp], ['出力ソフトウェア', 'Qolédé ' + APP_VERSION]]);
    box.appendChild(head);
    const maps = d.withFields.map(r => new Map(r.f.fields));
    const heads = ['#', 'ファイル名'].concat(d.cols);
    const cell = (n: number, k: number) => k === 0 ? String(n + 1) : k === 1 ? d.withFields[n].f.name : (maps[n].get(d.cols[k - 2]) || '');
    // ---- 列の幅: 値の長さから決める (表の組み方は fixed。紙に出る幅が値で決まり、ページで変わらない) ----
    //   ・値が短い列 (番号・日付・ファイル名など、半角 16 字ぶんまで) はちょうどの幅で折り返さない
    //   ・長い列 (写真タイトル・写真区分など) は残りの幅を長さに応じて分け、折り返す
    //   ・用紙の幅に収まらなければ字を 60% まで小さくし、なお収まらなければ文字の途中でも折り返して知らせる
    //     (CSS の zoom は印刷で幅がずれたので使わず、字の大きさと列の幅を同じ割合で縮める)
    const dw = (v: unknown) => { let n = 0; for (const ch of String(v)) n += /[ -~｡-ﾟ]/.test(ch) ? 1 : 2; return n; };
    const FONT = 7.5, UNIT = FONT * 25.4 / 72 / 2, PAD = 2.4;   // 字の大きさ (pt)、半角 1 字の幅と、セルの余白・罫線 (mm)
    const units = heads.map((hd, k) => {
      let m = Math.min(dw(hd), 8);   // 見出しは折り返してよい
      for (let n = 0; n < d.withFields.length; n++) { const w = dw(cell(n, k)); if (w > m) m = w; }
      return Math.max(m, 2) + 1;
    });
    const SHORT = 17, LONG_MIN = 16, LONG_MAX = 120;
    const isShort = units.map(u => u <= SHORT);
    const availMm = W - 2 * MX;
    const baseU = units.reduce((t, u, k) => t + (isShort[k] ? u : LONG_MIN), 0);
    const padMm = units.length * PAD;
    let sc = 1, tight = false, widths;
    if (baseU * UNIT + padMm <= availMm) {
      // 残りを長い列に、長さに応じて分ける (多くても LONG_MAX 字ぶん。長い列が無ければ短い列を広げる)
      const want = units.map((u, k) => isShort[k] ? 0 : Math.min(u, LONG_MAX));
      const wantSum = want.reduce((t, v) => t + v, 0);
      const rest = availMm - padMm - units.reduce((t, u, k) => t + (isShort[k] ? u * UNIT : 0), 0);
      // 【変更 0.781】最低の幅に満たない長い列は最低の幅に決め、その分を残りの長い列から引いてから分け直す (合計が本文の幅を超えない)。
      // 0.760 までは最低の幅へ広げた分を差し引かず、A4 縦で表が本文の幅を 8.59 mm はみ出した (0.680 のレビューの管理項目一覧の印刷の幅)。
      // 最低の幅に届かない列が無ければ、今までと同じ分け方
      const fixed = new Set<number>();
      let share: number[] = [];
      for (let guard = 0; guard <= units.length; guard++) {
        const free = want.map((w, k) => (!isShort[k] && !fixed.has(k) ? w : 0));
        const freeSum = free.reduce((t, v) => t + v, 0);
        const budget = rest - fixed.size * LONG_MIN * UNIT;
        share = units.map((_u, k) => isShort[k] ? 0 : fixed.has(k) ? LONG_MIN * UNIT : (freeSum ? budget * free[k] / freeSum : LONG_MIN * UNIT));
        const low = share.findIndex((v, k) => !isShort[k] && !fixed.has(k) && v < LONG_MIN * UNIT);
        if (low < 0) break;
        fixed.add(low);
      }
      widths = units.map((u, k) => isShort[k] ? u * UNIT + PAD : (wantSum ? share[k] : LONG_MIN * UNIT) + PAD);
    } else {
      sc = (availMm - padMm) / (baseU * UNIT);
      if (sc < 0.6) { sc = 0.6; tight = true; }
      widths = units.map((u, k) => (isShort[k] ? u : LONG_MIN) * UNIT * sc + PAD);
      if (tight) { const f = availMm / widths.reduce((t, v) => t + v, 0); widths = widths.map(w => w * f); }
    }
    const tableMm = widths.reduce((t, v) => t + v, 0);
    const tb = htmlEl('table', 'pr-rec-tbl');
    const cg = htmlEl('colgroup');
    widths.forEach(w => { const c = htmlEl('col'); c.style.width = (Math.floor(w * 100) / 100) + 'mm'; cg.appendChild(c); });
    tb.appendChild(cg);
    tb.style.width = (Math.floor(tableMm * 100) / 100) + 'mm';
    if (sc < 1) tb.style.fontSize = (Math.floor(FONT * sc * 100) / 100) + 'pt';
    if (tight) {
      tb.classList.add('pr-rec-tight');
      showToast('印刷: 列が多くて用紙の幅に収まらないので、文字の途中でも折り返します。用紙を横にするか A3 にすると読みやすくなります。', 'warning');
    }
    const th = htmlEl('thead'), hr = htmlEl('tr');
    heads.forEach((hd, k) => hr.appendChild(htmlEl('th', k === 0 ? 'c-no' : '', hd)));
    th.appendChild(hr);
    tb.appendChild(th);
    const body = htmlEl('tbody');
    for (let n = 0; n < d.withFields.length; n++) {
      const tr = htmlEl('tr');
      heads.forEach((_hd, k) => tr.appendChild(htmlEl('td', k === 0 ? 'c-no' : (isShort[k] ? 'c-short' : ''), cell(n, k))));
      body.appendChild(tr);
    }
    tb.appendChild(body);
    box.appendChild(tb);
    PrintUi.root.appendChild(box);
    PrintUi.markTarget(PrintUi.root);
    return true;
  },
  // 【追加 0.219】信憑性確認・改ざん検知の一覧を印刷用の表に組む (画面の一覧と同じ行・同じ中身)
  // 【変更 0.241】PhotoManager の「信憑性確認結果」を参考に、表紙・確認が必要な写真・明細 (分類の見出し付き)
  // の 3 部に組む。2 ページ目から右上に工事名称と出力日時、下にページ番号 (@page の余白の箱)。
  prepareAuth() {
    const all = AuthList.rows;
    if (!all.length) return false;
    const [pap, ori] = String(PrintUi.prefs.authPaper || 'A4-port').split('-');
    const d = PrintUi.PAPERS[pap] || PrintUi.PAPERS.A4;
    const W = ori === 'port' ? d[0] : d[1], H = ori === 'port' ? d[1] : d[0];
    const info = (AppState as any).projectInfo || {};
    const stamp = jaStamp(Date.now());   // 【変更 0.1951】common/date-text の 1 つを使う (2 か所に同じ式があった)
    const cssStr = printCssStr;   // 【変更 0.948】2 か所で同じものを書いていたのを 1 つに
    const runHead = (info.name ? (info.nameLabel || '工事名称') + ': ' + info.name + '　　' : (info.folder ? '電子成果品: ' + info.folder + '　　' : '')) + '出力日時: ' + stamp;
    const mfont = 'font-family: "Yu Gothic UI", "Meiryo", sans-serif; color: #333; ';
    PrintUi.pageStyle('@page { size: ' + W + 'mm ' + H + 'mm; margin: 14mm 9mm 12mm; ' +
      '@top-right { content: ' + cssStr(runHead) + '; font-size: 7.5pt; ' + mfont + '} ' +
      '@bottom-center { content: counter(page) " / " counter(pages); font-size: 8pt; ' + mfont + '} } ' +
      '@page :first { @top-right { content: ""; } }');   // 【変更 0.243】none だと Edge の見出し (日付・題名) が表紙に入る
    const STAT = ['ok', 'ng', 'ng-img', 'ng-date', 'partial', 'none', 'error'];
    const count = (rows: AuthRow[]) => {   // 検証の結果ごとの数を数える
      const c: Record<string, number> = {};
      STAT.forEach(k => { c[k] = 0; });
      c.wait = 0;   // 【修正 0.506】まだ調べていない写真は「読めません」に数えない (ブラウザーのメニューからの印刷は、調べ終わる前にも来る)
      rows.forEach(x => { if (!x.r) { c.wait++; return; } const st = x.r.status; c[STAT.includes(st) ? st : 'error']++; });
      return c;
    };
    const photos = all.filter(x => x.sec < 2), refs = all.filter(x => x.sec === 2), others = all.filter(x => x.sec === 3);
    const box = htmlEl('div', 'pr-auth');

    // ---- 表紙 ----
    const cover = htmlEl('section', 'pr-auth-cover');
    cover.appendChild(htmlEl('h1', '', 'デジタル工事写真　信憑性確認・改ざん検知結果'));
    const it = htmlEl('table', 'pr-auth-info');
    const addInfo = (k: string, v: string) => { if (!v) return; const tr = htmlEl('tr'); tr.appendChild(htmlEl('th', '', k)); tr.appendChild(htmlEl('td', '', v)); it.appendChild(tr); };   // 項目名と値の行を表に足す (値が空なら足さない)
    addInfo('出力日時', stamp);
    addInfo(info.nameLabel || '工事名称', info.name);
    addInfo('発注者', info.orderer);
    addInfo('受注者', info.contractor);
    addInfo('電子成果品', info.folder);
    addInfo('出力ソフトウェア', 'Qolédé ' + APP_VERSION);
    cover.appendChild(it);
    cover.appendChild(htmlEl('h2', '', 'チェック結果'));
    const ct = htmlEl('table', 'pr-auth-count');
    const line = (tb: HTMLElement, label: string, n: number, desc: string, cls?: string) => {   // 結果の種類・数・説明の行を表に足す
      const tr = htmlEl('tr', cls || '');
      tr.appendChild(htmlEl('th', '', label));
      tr.appendChild(htmlEl('td', 'c-n', String(n)));
      tr.appendChild(htmlEl('td', 'c-u', '枚'));
      tr.appendChild(htmlEl('td', 'c-d', desc || ''));
      tb.appendChild(tr);
    };
    const c: any = count(photos);
    line(ct, '対象写真', photos.length, refs.length || others.length ? '参考図・PHOTO フォルダの外の画像は下に別に数える' : '', 'c-total');
    line(ct, 'OK', c.ok, '信憑性確認・改ざん検知値と一致 (正常)');
    line(ct, 'NG', c.ng, '画像と撮影日時の両方が一致しない', c.ng ? 'c-bad' : '');
    line(ct, 'NG(画像)', c['ng-img'], '画像が一致しない', c['ng-img'] ? 'c-bad' : '');
    line(ct, 'NG(撮影日時)', c['ng-date'], '撮影日時が一致しない', c['ng-date'] ? 'c-bad' : '');
    if (c.partial) line(ct, '一部未照合', c.partial, 'レイヤー化写真の一部の画像だけ照合できた', 'c-part');
    line(ct, '対象外', c.none, 'J-COMSIA 方式の信憑性確認・改ざん検知値が無い');
    if (c.wait) line(ct, '未確認', c.wait, '印刷の時点でまだ調べ終わっていない (この結果は途中までのもの)', 'c-bad');
    if (c.error) line(ct, '読めません', c.error, 'ファイルが壊れているなどで読めない');
    cover.appendChild(ct);
    if (refs.length || others.length) {
      const brief = (rows: AuthRow[]) => {   // 結果の数を短い 1 行にまとめる
        const k: any = count(rows);
        return [['OK', k.ok], ['NG', k.ng + k['ng-img'] + k['ng-date']], ['一部未照合', k.partial], ['対象外', k.none], ['読めません', k.error]]
          .filter(p => p[1]).map(p => p[0] + ' ' + p[1]).join('・');
      };
      const et = htmlEl('table', 'pr-auth-count pr-auth-extra');
      if (refs.length) line(et, '参考図 (PHOTO/DRA)', refs.length, brief(refs), (count(refs) as any).ng + count(refs)['ng-img'] + count(refs)['ng-date'] ? 'c-bad' : '');
      if (others.length) line(et, 'PHOTO フォルダの外の画像', others.length, brief(others), (count(others) as any).ng + count(others)['ng-img'] + count(others)['ng-date'] ? 'c-bad' : '');
      cover.appendChild(et);
    }
    const bad: AuthItem[] = [];
    all.forEach((x, i) => { if (x.r && (/^ng/.test(x.r.status) || x.r.status === 'partial')) bad.push({ x, i }); });
    if (AuthList.ngOnly) cover.appendChild(htmlEl('p', 'pr-auth-sum', bad.length ? 'NG・一部未照合の写真だけを印刷 (全件の明細は省く)' : 'NG・一部未照合の写真はありません。'));
    const nt = document.querySelector('#overlay-auth .auth-note');
    if (nt) {
      const how = htmlEl('div', 'pr-auth-how');
      how.appendChild(htmlEl('h2', '', '照合のしかた'));
      how.appendChild(htmlEl('p', 'pr-auth-note', nt.textContent.replace(/\s+/g, ' ').trim()));
      cover.appendChild(how);
    }
    box.appendChild(cover);

    // ---- 表 (標準と詳しく) ----
    const shot = (v: unknown) => String(v || '').replace(/^(\d{4}):(\d\d):(\d\d)/, '$1/$2/$3');
    // 写真のファイルは名前だけ、ほかは頭のフォルダを除いたパス
    const shortName = (x: AuthRow) => /(^|\/)PHOTO\/(PIC|DRA)\/[^/]+$/i.test(x.path) ? x.path.split('/').pop() : x.path.split('/').slice(1).join('/') || x.path;
    // 写真の真正性の確認の結果を表にする (mode は詳しい表か一覧か、heads は見出しの行を付けるか)
    const table = (list: AuthItem[], mode: string, heads: boolean) => {
      const withTitle = list.some(t => t.x?.title);
      let cols = mode === 'detail'
        ? [['No.', 'c-no'], ['写真タイトル', 'c-title'], ['ファイル', 'c-path'], ['信憑性確認・改ざん検知', 'c-res'], ['画像', 'c-yn'], ['撮影日時の値', 'c-yn'], ['撮影日時', 'c-shot'], ['作成ソフト・備考', 'c-soft']]
        : [['No.', 'c-no'], ['写真タイトル', 'c-title'], ['ファイル名', 'c-file'], ['撮影日時', 'c-shot'], ['信憑性確認・改ざん検知', 'c-res']];
      const keep = cols.map(cd => withTitle || cd[1] !== 'c-title');
      cols = cols.filter((_cd, k) => keep[k]);
      const tb = htmlEl('table', 'pr-auth-tbl');
      const th = htmlEl('thead'), hr = htmlEl('tr');
      cols.forEach(cd => hr.appendChild(htmlEl('th', cd[1], cd[0])));
      th.appendChild(hr);
      tb.appendChild(th);
      const body = htmlEl('tbody');
      (heads ? AuthList.withHeads(list) : list).forEach(t => {
        if (t.head !== undefined) {
          const tr = htmlEl('tr', 'pr-auth-head');
          const td = htmlEl('td', '', t.head) as HTMLTableCellElement;
          td.colSpan = cols.length;
          td.style.paddingLeft = (1.2 + t.depth * 3.5) + 'mm';
          tr.appendChild(td);
          body.appendChild(tr);
          return;
        }
        const { x, i } = t;
        const cc = AuthList.cells(x, i);   // No.・場所・結果・画像・撮影日時の値・撮影日時・作成ソフト・備考
        const vals = (mode === 'detail'
          ? [cc[0], x.title || '', cc[1], cc[2], cc[3], cc[4], shot(x.r && x.r.shotAt), cc[6]]
          : [cc[0], x.title || '', shortName(x), shot(x.r && x.r.shotAt), cc[2]]).filter((_v, k) => keep[k]);
        const tr = htmlEl('tr', AuthList.rowClass(x));
        vals.forEach((v, k) => tr.appendChild(htmlEl('td', cols[k][1], v)));
        body.appendChild(tr);
      });
      tb.appendChild(body);
      return tb;
    };

    // ---- 確認が必要な写真 (NG・一部未照合) ----
    if (bad.length) {
      const sec = htmlEl('section', 'pr-auth-bad');
      sec.appendChild(htmlEl('h2', '', '確認が必要な写真 (NG・一部未照合)　' + bad.length + ' 枚'));
      sec.appendChild(table(bad, 'detail', false));
      box.appendChild(sec);
    }
    // ---- 明細 ----
    if (!AuthList.ngOnly) {
      const sec = htmlEl('section', 'pr-auth-list');
      sec.appendChild(htmlEl('h2', '', '信憑性確認・改ざん検知結果 (明細)'));
      sec.appendChild(table(all.map((x, i) => ({ x, i })), PrintUi.prefs.authCols === 'detail' ? 'detail' : 'std', true));
      box.appendChild(sec);
    }
    // 表紙に出せなかったものを知らせる (印刷は止めない)。markTarget より前に出して、紙には載せない
    const warn = [];
    if (!info.name) warn.push('工事名称 (INDEX_C.XML) が見つかりません');
    if (photos.length && !photos.some(x => x.heads?.length)) warn.push('写真の分類 (PHOTO.XML) が読めないので、場所の名前順にします');
    if (warn.length && typeof showToast === 'function') showToast('印刷: ' + warn.join('。') + '。', 'warning');
    PrintUi.root.appendChild(box);
    PrintUi.markTarget(PrintUi.root);
    return true;
  },
  // 【追加 0.604】写真を切り替えている途中 (前の写真を薄く残して次を読み込んでいる間) は、画像の印刷を始めない。
  // 前の画像と次のファイル名の組み合わせで印刷の準備ができていた (コードレビュー_0602 の R6)。文は画面の札「読み込み中: …」に合わせる
  HOLD_MSG: '読み込み中です (薄く見えているのは前の写真)。表示されてから印刷してください',
  // 【追加 0.12185】まだ何も描けていない画像 (展開に時間のかかる TIFF を開いた直後) の案内。0.12184 までは、空の <img> で準備を
  // 始め、「印刷する画像を読み込めませんでした」と、壊れた画像のように知らせていた
  NOT_YET_MSG: '画像を読み込み中です。表示されてから印刷してください',
  /* 今は画像を印刷できない理由 (印刷してよければ空) */
  imageWaitNote(fd: FileRec | null): string {
    if (ImageHold.isHolding()) return PrintUi.HOLD_MSG;
    const drawn = PrintUi.tiffPane(fd) ? !!PdfPane.session?.base : !!ImageHold.el.getAttribute('src');   // 窓で描く TIFF は、最初のページの大きさが決まるまで描けない
    return drawn ? '' : PrintUi.NOT_YET_MSG;
  },
  checkImageReady(fd: FileRec | null) {   // 写真を切り替えている途中・描けていないうちは印刷しない (名前が PrintHolding の誤りを投げる)
    const note = PrintUi.imageWaitNote(fd);
    if (note) { const e = new Error(note); e.name = 'PrintHolding'; throw e; }
  },
  // 【追加 0.205】印刷の準備を始めたときと表示中のファイルが違えば中止する
  checkSame(cur: PrintCur) {
    const i = AppState.currentIndex;
    const fd = (i >= 0 && i < AppState.files.length) ? AppState.files[i] : null;
    // 【修正 0.207】開き直しの世代も比べる (別のファイルへ移って戻った場合も中止する)
    if (fd !== cur.fd || AppState.previewToken !== cur.token) { const e = new Error('moved'); e.name = 'PrintMoved'; throw e; }
  },
  // パネルの「印刷」
  async run() {
    if (PrintUi.busy) return;
    if (PrintUi.album?.active && PrintUi.pop && !PrintUi.pop.hidden) { await PrintUi.album.run(); return; }   // 【追加 0.965】
    const cur: any = PrintUi.current();
    if (!['cad', 'image', 'text', 'md', 'office', 'folder', 'ooxml', 'auth', 'inspect'].includes(cur.kind)) { PrintUi.open(); return; }
    const wait = cur.kind === 'image' ? PrintUi.imageWaitNote(cur.fd) : '';
    if (wait) { showToast(wait, 'warn'); return; }   // 【追加 0.604】R6
    PrintUi.busy = true;
    cur.token = AppState.previewToken;   // 【追加 0.207】
    const go = PrintUi.pop.querySelector('#pr-go');
    if (go) { go.disabled = true; go.textContent = '準備しています…'; }
    let ok = false, moved = false;
    try {
      PrintUi.cleanup();
      if (cur.kind === 'cad') { PrintUi.prepareCad(cur); ok = true; }
      else if (cur.kind === 'auth') ok = PrintUi.prepareAuth();   // 【追加 0.219】
      else if (cur.kind === 'inspect') ok = !!PrintUi.inspect && PrintUi.inspect.prepare();   // 【追加 0.1063】
      else if (cur.kind === 'folder') ok = PrintUi.prepareRecords(cur);   // 【追加 0.246】
      else if (cur.kind === 'image') { await PrintUi.prepareImage(cur); ok = true; }   // 【変更 0.215】失敗は例外で止める
      else if (cur.kind === 'ooxml') ok = await PrintUi.prepareOoxml(cur);
      else ok = PrintUi.prepareLive(cur);
      if (ok) PrintUi.checkSame(cur);
    } catch (e) {
      if (errName(e) === 'PrintMoved') { moved = true; showToast('準備中に表示が変わったため、印刷を中止しました', 'warn'); }
      else if (errName(e) === 'PrintHolding') showToast(PrintUi.imageWaitNote(cur.fd) || PrintUi.NOT_YET_MSG, 'warn');   // 【追加 0.604】
      else { console.error(e); showToast(failText('この内容', e, '印刷'), 'error'); }
      ok = false;
    }
    PrintUi.busy = false;
    if (!ok) {
      PrintUi.cleanup();
      if (go) { go.disabled = false; go.textContent = '印刷…'; }
      if (moved) PrintUi.sync();   // 【追加 0.901】準備中に表示が変わったら、パネルも今の表示に合わせる (R5)
      return;
    }
    PrintUi.close();
    PrintUi.prepared = true;
    // 描画が反映されてから印刷画面を開く
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
    try { PrintUi.checkSame(cur); } catch {
      PrintUi.cleanup();
      showToast('準備中に表示が変わったため、印刷を中止しました', 'warn');
      return;
    }
    try { window.print(); } finally {
      // Edge の印刷画面は閉じるまで戻ってこない。閉じた後で片付ける (afterprint と二重でも害は無い)
      setTimeout(() => PrintUi.cleanup(), 0);
    }
  },
  /* 【追加 0.1067】今の表示と関係のない紙面 (成果品の目録など) を印刷する。prepare は PrintUi.root に紙面を入れて true を返す */
  async printWith(prepare: () => boolean) {
    if (PrintUi.busy) return;
    PrintUi.busy = true;
    let ok = false;
    try { PrintUi.cleanup(); ok = prepare(); }
    catch (e) { console.error(e); showToast(failText('この内容', e, '印刷'), 'error'); ok = false; }
    PrintUi.busy = false;
    if (!ok) { PrintUi.cleanup(); return; }
    PrintUi.close();
    PrintUi.prepared = true;
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
    try { window.print(); } finally { setTimeout(() => PrintUi.cleanup(), 0); }
  },
  // パネルを通さずに印刷されたときの準備 (待たずにできることだけ)
  prepareSync() {
    const cur = PrintUi.current();
    PrintUi.cleanup();
    let ok = false;
    if (cur.kind === 'cad') { PrintUi.prepareCad(cur); ok = true; }
    else if (cur.kind === 'auth') ok = PrintUi.prepareAuth();   // 【追加 0.219】
    else if (cur.kind === 'inspect') ok = !!PrintUi.inspect && PrintUi.inspect.prepare();   // 【追加 0.1063】
    else if (cur.kind === 'image') {
      ok = PrintUi.prepareImageSync(cur);   // 【変更 0.215】
      // 【追加 0.786】写真を準備できなかったとき (切り替えの読み込み中・読めない・回した画像を作れない) は、ビューアーの画面を
      // 印刷させず、印刷できなかったことだけを書いた 1 枚にする (beforeprint では印刷を止められない)。0.766 までは準備をやめて画面が
      // そのまま印刷され、前の写真と次のファイル名が紙に並ぶことがあった (0.701 のレビューの画像切替中のブラウザー直接印刷、0.602 の R6 の続き)
      if (!ok) { PrintUi.cleanup(); PrintUi.failPage(); ok = true; }
    }
    else if (cur.kind === 'folder') ok = PrintUi.prepareRecords(cur);   // 【追加 0.246】
    else if (['text', 'md', 'office'].includes(cur.kind)) ok = PrintUi.prepareLive(cur);
    else if (cur.kind === 'ooxml') ok = PrintUi.snapshotCanvas(OfficeView.el, cur);
    else if (cur.kind === 'pdf' && cur.mode === 'pdfjs') ok = PrintUi.snapshotCanvas(pageEl('view-pdf'), cur);
    if (ok) PrintUi.prepared = true;
    else PrintUi.cleanup();
  }
};
// 【追加 0.965】工事写真台帳 (delivery/photo-album-print) がつなぐ口。印刷から台帳の部品を import すると回り込みになるので、台帳の側が自分を入れる
interface PrintAlbumHook {
  active: boolean; running: boolean;
  entryHtml(): string; bindEntry(pop: HTMLElement): void; panelHtml(): string; bindPanel(pop: HTMLElement): void; run(): Promise<void>; stop(): void;
}
// 【追加 0.306】型 (中身は PrintUi_ のとおり。後から足す値はここに足す)
export type PrintUiType = typeof PrintUi_ & {
  album: PrintAlbumHook | null;
  inspect: { isOpen(): boolean; prepare(): boolean } | null;   // 【追加 0.1063】検査の印の一覧 (delivery/inspect-panel が入れる)
  catalog: { entryHtml(): string; bindEntry(pop: HTMLElement): void } | null;   // 【追加 0.1067】成果品の目録 (delivery/catalog-print が入れる)
  btn: any;
  cur: any;
  pop: any;
  root: any;
};
export const PrintUi: PrintUiType = PrintUi_ as PrintUiType;
PrintUi.album = null;   // 【追加 0.965】delivery/photo-album-print が入れる
PrintUi.inspect = null;   // 【追加 0.1063】delivery/inspect-panel が入れる
PrintUi.catalog = null;   // 【追加 0.1067】delivery/catalog-print が入れる

