// 【追加 0.585】MicroStation の DGN V7 (ISFF) を読み、図形のモデル (model) に直す。
/*! DGN V7 の形式の決まりは ezdgn (https://github.com/monozukuri-ai/ezdgn、MIT、(c) 2026 neka-nat) の Rust のソースと文書で確かめた。
 *  コードは写さず、ここで書き直した。3D はすべて XY へ投影して読む。 */
//   ・座標は 32 ビットの中端 (16 ビットの語を入れ替えた並び)、実数は VAX の D 浮動小数。
//   ・セルの部品・複合の部品は、見出しの後ろに設計座標 (展開済み) で並ぶ。だから見出しは読み飛ばし、部品を普通の図形として描く。
//   ・共有セル (型 34 の定義・型 35 の配置) だけは部品が原点からの相対なので、配置ごとに変換して描く。
// 【変更 0.9421】記録を切り分けて数を求める所 (記録の切り分け・先頭の設定・色の表・共有セル・座標・楕円・文字の置き場・B スプラインの点) は
//   rust/kernels (dgn.rs の dgn7_read) に移した (作者の依頼「DGN V7/V8 の処理を Rust/WebAssembly に安全に移す」、2026-12-18)。
//   部品は「手順の並び」を返し、ここ (DgnReplay) が手順の順に図形・属性・文字・知らせを作る。0.9420 までの TypeScript をそのまま写したので、
//   図面は 1 ビットも同じ (tests/unit/ref/dgn-v7-ts.ts に凍結し、tests/unit/wasm-kernels-9421.test.ts が比べる)。
import { FormatError, UserError } from '../../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../common/limits';   // 【追加 0.760】
import { Bounds2D, CadArc, CadColor, CadDocument, CadEntity, CadHatch, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, Point2D } from '../common/model';
import { cadCurvePoints, cadEllipseEntity, cadEllipsePoints, type CadEllipseGeom } from '../common/curves';   // 【変更 0.1010】0.1009 まではこのファイルにあった
import { takeResult, withKernels, type KernelsExports } from '../../common/wasm/kernels';   // 【追加 0.9421】

type Xy = [number, number];   // 点 [x, y]
// 色表が無いファイルの色 (MicroStation の V7 の既定の 256 色。値は ezdgn の表と同じ)
function defaultColors(): Xy3[] {
  const c: Xy3[] = [[255, 255, 255], [0, 0, 255], [0, 255, 0], [255, 0, 0], [255, 255, 0], [255, 0, 255], [255, 127, 0], [0, 255, 255],
    [64, 64, 64], [192, 192, 192], [254, 0, 96], [160, 224, 0], [0, 254, 160], [128, 0, 160], [176, 176, 176]];
  for (let v = 240; v >= 30; v -= 15) {
    const band: Xy3[] = [[0, v, v], [v, v, v], [0, 0, v], [0, v, 0], [v, 0, 0], [v, v, 0], [v, 0, v], [v, Math.floor(v / 3) + 42, 0]];
    c.push(...band, ...band);
  }
  c[c.length - 1] = [192, 192, 192];
  c.push([28, 0, 100]);
  return c;
}
const DEFAULT_COLORS = defaultColors();
type Xy3 = [number, number, number];   // 点 [x, y, z]
// 線種 1〜7 (0 は実線)。長さは CadRenderer の線種の単位 (JWW と同じ)
const LINE_TYPES: Record<string, number[]> = {
  DGN_1: [0.5, -1.5], DGN_2: [4, -2], DGN_3: [8, -2], DGN_4: [4, -1.5, 0.5, -1.5], DGN_5: [2, -1.5],
  DGN_6: [4, -1.5, 0.5, -1.5, 0.5, -1.5], DGN_7: [8, -2, 3, -2]
};

export function dgnReadI32(b: Uint8Array, o: number) { return (b[o + 2] | (b[o + 3] << 8) | (b[o] << 16) | (b[o + 1] << 24)) | 0; }   // 位置 o の 32 ビット整数 (DGN V7 の並び: 上の 16 ビットが先、それぞれの中は下のバイトが先)
/* VAX D 浮動小数を IEEE に直す */
export function dgnReadVax(b: Uint8Array, o: number) {
  const hi0 = (b[o + 2] | (b[o + 3] << 8) | (b[o] << 16) | (b[o + 1] << 24)) >>> 0;
  const lo0 = (b[o + 6] | (b[o + 7] << 8) | (b[o + 4] << 16) | (b[o + 5] << 24)) >>> 0;
  const exp = (hi0 >>> 23) & 0xff;
  if (exp === 0) return 0;
  const sign = hi0 & 0x80000000 ? -1 : 1;
  // 仮数は VAX の 55 ビット (hi の下 23 + lo の 32)。値 = 0.1fff... × 2^(exp-128)
  const frac = (hi0 & 0x7fffff) * 4294967296 + lo0;
  return sign * (1 + frac / 36028797018963968) * 2 ** (exp - 129);
}

/*
 * 【追加 0.596、変更 0.599】太さの段階 0〜31 を mm にする (印刷はこの mm)。段階の幅はファイルに無く MicroStation 側の設定なので、一定の割合で増やす。
 * 画面は段階 0 が 1 画素、1 段で 0.25 画素ずつ太くする (拡大しても変わらない)。mm の 1 段 0.09 が画面の 0.25 画素に当たる。
 */
const DGN_WEIGHT_BASE_MM = 0.18, DGN_WEIGHT_STEP_MM = 0.09;
// 太さの段階 w を mm に
export const dgnWeightMm = (w: number) => DGN_WEIGHT_BASE_MM + DGN_WEIGHT_STEP_MM * w;
export const DGN_LW_BASE_MM = DGN_WEIGHT_BASE_MM;
export const DGN_LW_PX_PER_MM = 0.25 / DGN_WEIGHT_STEP_MM;

// 型 11 の曲線の点 (cadCurvePoints) は 0.1010 で cad-engine/common/curves.ts へ移した
export const dgnDefaultColors = () => DEFAULT_COLORS;   // V7 の既定の色表 (V8 でも使う)

// 楕円・円弧の図形 (CadEllipseGeom・cadEllipsePoints・cadEllipseEntity) は 0.1010 で cad-engine/common/curves.ts へ移した

/*
 * 【追加 0.593】CadArc の範囲は円全体で数える。半径の大きな短い円弧があると、全体を出したときに図面が小さくなる (実物 06944)。
 * 円弧の本当の広がりで図面の範囲を求め、そこからはみ出す円弧だけ折線に直す。
 * 【注 0.1362】CadArc.bounds が円弧の通る範囲だけになったので、今はほとんど折線にならない (残しておく)。
 */
export function tightenDgnArcs(ents: CadEntity[], bb: Float64Array = dgnBoxes(ents)) {
  // 【変更 0.9531】円弧の点は並びを作らずにたどる (折線に直すときだけ並べる)。図形の範囲は bb (dgnBoxes) を使い、
  //   折線に直した円弧の所は bb を書き直す (呼んだ側が直した後の範囲として使い回せる)。0.9521 までは円弧ごとに点の並びを作り、
  //   ほかの図形の範囲も図面全体の範囲と別に求め直していた
  const each = (a: CadArc, f: (x: number, y: number) => void) => {
    const c = a.center(), r = a.radius(), n = Math.max(4, Math.ceil((a.endAngle() - a.startAngle()) / 360 * 128));
    for (let i = 0; i <= n; i++) { const t = (a.startAngle() + (a.endAngle() - a.startAngle()) * i / n) * Math.PI / 180; f(c.x + r * Math.cos(t), c.y + r * Math.sin(t)); }
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { if (Number.isFinite(x) && Number.isFinite(y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } };   // 点を含むように範囲を広げる
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (e instanceof CadArc) each(e, add);
    else { add(bb[i * 4], bb[i * 4 + 1]); add(bb[i * 4 + 2], bb[i * 4 + 3]); }
  }
  const m = Math.max(x1 - x0, y1 - y0) * 0.25;   // 普通の円弧は描き方を変えない
  return ents.map((e, i) => {
    if (!(e instanceof CadArc)) return e;
    if (bb[i * 4] >= x0 - m && bb[i * 4 + 1] >= y0 - m && bb[i * 4 + 2] <= x1 + m && bb[i * 4 + 3] <= y1 + m) return e;
    const vs: CadPolyline['verticesArr'] = [];
    each(e, (x, y) => { vs.push(new CadPolyline.Vertex(new Point2D(x, y))); });
    const pl = new CadPolyline(vs, false, e.properties());
    const b = pl.bounds();
    bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
    return pl;
  });
}

/* 【追加 0.9531】図形ごとの範囲 [minX, minY, maxX, maxY] を並べたもの (図形の順) */
export function dgnBoxes(ents: CadEntity[]) {
  const bb = new Float64Array(ents.length * 4);
  for (let i = 0; i < ents.length; i++) {
    const b = ents[i].bounds();
    bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
  }
  return bb;
}

/* 【追加 0.9531】dgnBoxes の範囲を合わせたもの。CadDocument.bounds と同じ決まり (数でない範囲は除き、何も無ければ 0,0 の点)。keep で図形を選ぶ */
export function dgnBoxesUnion(bb: Float64Array, keep: (i: number) => boolean = () => true) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
  for (let i = 0; i * 4 < bb.length; i++) {
    const a = bb[i * 4], b = bb[i * 4 + 1], c = bb[i * 4 + 2], d = bb[i * 4 + 3];
    if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d)) || !keep(i)) continue;
    if (!any) { any = true; x0 = a; y0 = b; x1 = c; y1 = d; continue; }
    x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);   // Bounds2D.expand と同じ (-0 も)
  }
  return any ? new Bounds2D(x0, y0, x1, y1) : new Bounds2D(0, 0, 0, 0);
}

// ---- 【追加 0.9421】部品 (rust/kernels の dgn.rs) が返す手順を図形にする所 (V7・V8 で共用) -------------------------------
/* 手順の番号 (dgn.rs の BEGIN など)。引数の並びは dgn.rs の定義の注釈のとおり。P4 は属性の 4 つの数 (V7: 段・色・線種・太さ、V8: レベルの番号・色・線種・太さ) */
export const DGN_OP = {
  BEGIN: 1, END: 2, FAIL: 3, NOTE: 4, PROPS: 10, LINE: 11, POINT: 12, POLY: 13, CURVE: 14, ELLIPSE: 15, HATCH: 16, FILL: 17, HOLE: 18,
  H7B: 19, H7P: 20, H7E: 21, H7END: 22, TEXT: 23, TAG: 24, DIMTEXT: 25, COLORS: 26, LEVEL: 27, MODEL_OK: 28, INFO7: 29, INFO8: 30, MODEL: 31, LTDEF: 32, LSTYLE: 33, EXTCOLORS: 34
} as const;
// 知らせ・例外の文 (0.9420 までの TypeScript の文のまま)
const CFB_MSG = ['短すぎる', 'セクタの大きさ', 'DIFAT が輪になっている', 'DIFAT', '鎖が壊れている', '流れの大きさがファイルより大きい', '流れが途中で切れている',
  '流れが足りない', '小さな流れの大きさがルートの流れより大きい', '小さな流れが切れている'];
/* 番号から文と例外の種類を返す。data は名前などのバイト列、num は位置などの数 */
export function dgnMessage(code: number, data: Uint8Array, num: number): { msg: string; cls: 'format' | 'user' | 'range' } {
  if (code >= 20 && code < 30) return { msg: 'DGN V8 の複合文書が読めません: ' + CFB_MSG[code - 20], cls: 'format' };
  switch (code) {
    case 1: return { msg: '短い', cls: 'format' };
    case 2: return { msg: '頂点が足りない', cls: 'format' };
    case 3: return { msg: '文字が足りない', cls: 'format' };
    case 4: return { msg: 'B スプラインの極の数が合わない', cls: 'format' };
    case 5: return { msg: '3D の共有セルは未対応', cls: 'format' };
    case 6: { let s = ''; for (const c of data) s += String.fromCharCode(c); return { msg: '定義が無い: ' + s, cls: 'format' }; }
    case 7: return { msg: '変換の行列が壊れている', cls: 'format' };
    case 8: return { msg: 'Offset is outside the bounds of the DataView', cls: 'range' };   // JS の DataView の範囲の外 (V8 の文)
    case 9: return { msg: 'モデルの見出しが見つかりません', cls: 'format' };
    case 10: return { msg: 'DGN V8 の zlib の見出しが正しくありません。', cls: 'format' };
    case 11: return { msg: 'W2D の圧縮データが壊れています。', cls: 'format' };
    case 12: return { msg: 'W2D の展開後の大きさが上限を超えました。', cls: 'user' };
    case 30: return { msg: 'DGN V8 の複合文書が読めません: ファイルが途中で切れていて、目次 (FAT・ディレクトリ) の後ろが欠けています。', cls: 'format' };
    case 31: return { msg: 'この複合文書は DGN V8 ではありません。', cls: 'user' };
    case 32: return { msg: 'DGN の先頭の設定 (TCB) がありません。', cls: 'format' };
    case 33: return { msg: 'offset is out of bounds', cls: 'range' };   // JS の TypedArray の set の位置が負 (V8 の文)
    case 40: return { msg: 'レコードの見出しが途中で切れている: ' + num, cls: 'format' };
    case 41: return { msg: 'レコードが途中で切れている: ' + num, cls: 'format' };
    case 42: return { msg: 'TCB が短いので単位を読めない', cls: 'format' };
    case 43: return { msg: '頁が途中で切れている', cls: 'format' };
    case 44: return { msg: 'オブジェクトの長さが正しくない', cls: 'format' };
    default: return { msg: 'DGN の読み取りの部品の不明な知らせ ' + code, cls: 'format' };
  }
}
/* 全体が読めないときの例外 (0.9420 までと同じ種類) */
export function dgnError(code: number): Error {
  const m = dgnMessage(code, new Uint8Array(0), 0);
  return m.cls === 'user' ? new UserError(m.msg) : m.cls === 'range' ? new RangeError(m.msg) : new FormatError(m.msg);
}
/* UTF-16LE のバイト列 (部品が TextDecoder と同じに直したもの) を文字にする。BOM は外さない */
export function dgnUnits(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2048) s += String.fromCharCode(...new Uint16Array(b.slice(i, Math.min(b.length, i + 2048)).buffer));
  return s;
}

/* 【追加 0.3232】測った長さ (マスター単位) を、小数 4 桁までで書く (末尾の 0 は落とす) */
function fmtDimValue(v: number) {
  return Number.isFinite(v) ? String(Number(v.toFixed(4))) : '';
}
/*
 * 【追加 0.3232】寸法の文字。上 = 属性 0x56de の種類 5 の切れ端 (+70 から NUL まで) をつないだもの、
 * 下 = 本体の末尾 (点と向きの表の後ろ、属性の前) の文字列。切れ端が無いときは本体の 1 つ目が上、2 つ目以降が下。
 * 【変更 0.9421】切れ目を探すのは rust/kernels (dgn.rs の dimension)。ここは文字にしてつなぐ
 */
function dimTexts(decode: (raw: Uint8Array) => string, runsRaw: Uint8Array[], tailRaw: Uint8Array[]): { upper: string | null; lower: string[] | null } {
  const runs = runsRaw.map(r => decode(r).replace(/ $/, ''));
  const tail = tailRaw.map(r => decode(r));
  const joined = runs.join('').replace(/\s+/g, ' ').trim();
  if (joined) return { upper: joined, lower: tail.length ? tail : null };
  if (tail.length) return { upper: tail[0], lower: tail.length > 1 ? tail.slice(1) : null };
  return { upper: null, lower: null };
}

interface DgnFrame { kind: number; label: string; dead: boolean; }   // 手順の区切り (BEGIN〜END) 1 つ (dead は途中で止まった印)
/*
 * 手順の並びを頭から行う。区切り (BEGIN〜END) は 0.9420 までの try〜catch に当たり、部品の中で止まった (FAIL) か、ここで例外が出たら、
 * 区切りの名前で知らせて、その区切りの残りを飛ばす。V7・V8 の違い (属性・文字・モデル) は継いだ側が持つ
 */
export abstract class DgnReplay {
  dimStar = false;   // 寸法の文字の * を測った長さに置き換える (V7)
  out: CadEntity[] = [];
  declare t: Float64Array;
  declare pool: Uint8Array;
  i = 0;
  frames: DgnFrame[] = [];
  fillTarget: CadHatch | null = null;
  abstract props(a: number, b: number, c: number, d: number): EntityProperties;
  abstract decode(raw: Uint8Array): string;
  /* 文字の角度 (部品の数) を度に */
  abstract textDeg(rot: number): number;
  /* 区切りの名前。kind 5・6 は名前のバイト列 (UTF-16) を持つ */
  abstract frameLabel(kind: number, a: number, b: number, name: Uint8Array | null): string;
  /* V8 だけの手順 (TAG・DIMTEXT・LEVEL・MODEL・MODEL_OK・INFO8) と V7 の COLORS・INFO7。引数を読んで行う (dead なら読むだけ) */
  abstract extra(op: number, dead: boolean): void;
  /* 区切りの始まりと終わり (V7 の共有セルの上限・V8 のモデル) */
  onBegin(_f: DgnFrame): void { /* 継いだ側 */ }
  onEnd(_f: DgnFrame): void { /* 継いだ側 */ }   // 組の終わりに呼ぶ
  onFail(_f: DgnFrame): void { /* 継いだ側 */ }   // 組を読めなかったときに呼ぶ

  n() { return this.t[this.i++]; }   // 次の数を 1 つ取り出す
  bytes(): Uint8Array { const o = this.n(), l = this.n(); return l < 0 ? new Uint8Array(0) : this.pool.subarray(o, o + l); }   // 次のバイト列を取り出す (長さが負なら空)
  pts(): Xy[] { const n = this.n(), out: Xy[] = new Array(n); for (let k = 0; k < n; k++) out[k] = [this.t[this.i + 2 * k], this.t[this.i + 2 * k + 1]]; this.i += 2 * n; return out; }   // 次の点の並びを取り出す
  skipPts() { const n = this.n(); this.i += 2 * n; }   // 点の並びを読み飛ばす
  p4(): EntityProperties | null { const a = this.n(), b = this.n(), c = this.n(), d = this.n(); return this.dead() ? null : this.props(a, b, c, d); }   // 次の 4 つの数から属性を作る (捨てる組の中なら null)
  /* 4 つの数を読むだけ (属性は後で求める) */
  raw4(): [number, number, number, number] { return [this.n(), this.n(), this.n(), this.n()]; }
  geom(): CadEllipseGeom { const c: Xy = [this.n(), this.n()]; return { c, ux: this.n(), uy: this.n(), vx: this.n(), vy: this.n(), start: this.n(), sweep: this.n() }; }   // 次の数からだ円の形を取り出す
  dead() { const f = this.frames[this.frames.length - 1]; return !!f && f.dead; }   // 今の組を捨てているか
  poly(pts: Xy[], closed: boolean, props: EntityProperties) {   // 点の並びを折れ線にして足す (2 点以上のとき)
    const c = pts.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (c.length >= 2) this.out.push(new CadPolyline(c.map(p => new CadPolyline.Vertex(new Point2D(p[0], p[1]))), closed, props));
  }

  run(t: Float64Array, pool: Uint8Array) {   // 部品の読んだ記録 t をたどり、図形を作る
    this.t = t; this.pool = pool; this.i = 0;
    let h7: { p: [number, number, number, number]; loop: Point2D[] } | null = null;
    while (this.i < t.length) {
      const op = this.n(), at = this.i;
      try {
        switch (op) {
          case DGN_OP.BEGIN: {
            const kind = this.n(), a = this.n(), b = this.n(), name = kind === 5 || kind === 6 ? this.bytes() : null;
            const up = this.dead();
            const f: DgnFrame = { kind, label: up ? '' : this.frameLabel(kind, a, b, name), dead: up };
            this.frames.push(f);
            if (!up) this.onBegin(f);
            break;
          }
          case DGN_OP.END: { const f = this.frames.pop(); if (f && !f.dead) this.onEnd(f); break; }
          case DGN_OP.FAIL: {
            const code = this.n(), data = this.bytes(), num = this.n();
            const f = this.frames[this.frames.length - 1];
            if (f && !f.dead) {
              // 【変更 0.9681】範囲の外 (cls 'range') は RangeError で渡す (ParseWarn.skip が英語の文でなく「範囲の外」の日本語にする。0.9601 の直しと同じ)
              const m = dgnMessage(code, data, num);
              ParseWarn.skip(f.label, m.cls === 'range' ? new RangeError(m.msg) : new Error(m.msg)); f.dead = true; this.onFail(f);
            }
            break;
          }
          case DGN_OP.NOTE: {
            const label = this.n(), code = this.n(), num = this.n();
            if (this.dead()) break;
            const where = label === 1 ? 'DGN' : 'DGN V8', e = new Error(dgnMessage(code, new Uint8Array(0), num).msg);
            // 【変更 0.9631】レコードの見出し・レコードが途中で切れている (40・41) は、状態の欄にも「途中で切れている」と出す (ParseWarn.cut)
            if (code === 40 || code === 41) ParseWarn.cut(where, e); else ParseWarn.skip(where, e);
            break;
          }
          case DGN_OP.PROPS: this.p4(); break;
          case DGN_OP.LINE: { const x1 = this.n(), y1 = this.n(), x2 = this.n(), y2 = this.n(), p = this.p4(); if (p) this.out.push(new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), p)); break; }
          case DGN_OP.POINT: { const x = this.n(), y = this.n(), p = this.p4(); if (p) this.out.push(new CadPoint(new Point2D(x, y), p)); break; }
          case DGN_OP.POLY: { const closed = this.n() === 1, pts = this.pts(), p = this.p4(); if (p) this.poly(pts, closed, p); break; }
          case DGN_OP.CURVE: { const pts = this.pts(), p = this.p4(); if (p) this.poly(cadCurvePoints(pts), false, p); break; }
          case DGN_OP.ELLIPSE: { const g = this.geom(), p = this.p4(); if (p) { const e = cadEllipseEntity(g, p); if (e) this.out.push(e); } break; }
          case DGN_OP.HATCH: { const pts = this.pts(), p = this.p4(); if (p) this.out.push(new CadHatch([pts.map(q => new Point2D(q[0], q[1]))], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, p)); break; }
          case DGN_OP.FILL: {
            const set = this.n() === 1, pts = this.pts(), p = this.p4();
            if (p) { const h = new CadHatch([pts.map(q => new Point2D(q[0], q[1]))], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, p); this.out.push(h); if (set) this.fillTarget = h; }
            break;
          }
          case DGN_OP.HOLE: { const pts = this.pts(); if (!this.dead()) (this.fillTarget as CadHatch).boundariesArr.push(pts.map(q => new Point2D(q[0], q[1]))); break; }
          case DGN_OP.H7B: { const p = this.raw4(); h7 = this.dead() ? null : { p, loop: [] }; break; }
          case DGN_OP.H7P: { const pts = this.pts(); if (h7) for (const q of pts) h7.loop.push(new Point2D(q[0], q[1])); break; }
          case DGN_OP.H7E: { const g = this.geom(); if (h7) for (const q of cadEllipsePoints(g)) h7.loop.push(new Point2D(q[0], q[1])); break; }
          case DGN_OP.H7END: { const h = h7; h7 = null; if (h && h.loop.length >= 3) this.out.push(new CadHatch([h.loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, this.props(...h.p))); break; }
          case DGN_OP.TEXT: {
            const raw = this.bytes(), x = this.n(), y = this.n(), hh = this.n(), rot = this.n(), wf = this.n(), p = this.raw4();
            if (this.dead()) break;
            const str = this.decode(raw);
            if (!str || !(hh > 0)) break;
            const t = new CadText(new Point2D(x, y), hh, str, this.textDeg(rot), wf, '', 0, 0, null, false, this.props(...p));
            t.literal = true;
            this.out.push(t);
            break;
          }
          case DGN_OP.DIMTEXT: {
            const n = () => this.n();
            const cx = n(), cy = n(), up: [number, number] = [n(), n()], ang = n(), th = n(), gap = n(), lifted = n() === 1, meas = n();
            const runsRaw: Uint8Array[] = [], tailRaw: Uint8Array[] = [];
            for (let k = n(); k > 0; k--) runsRaw.push(this.bytes());
            for (let k = n(); k > 0; k--) tailRaw.push(this.bytes());
            const pq = this.raw4();
            if (this.dead()) break;
            const props = this.props(...pq);
            const { upper, lower } = dimTexts(raw => this.decode(raw), runsRaw, tailRaw);
            const top = upper ?? (lower === null ? fmtDimValue(meas) : '');
            const put = (str: string, off: number) => {   // 文字を 1 行、上の向きに off だけずらして置く
              const t = (this.dimStar ? str.replaceAll('*', fmtDimValue(meas)) : str).trim();
              if (!t) return;
              const p = new Point2D(cx + up[0] * off, cy + up[1] * off);
              const e = new CadText(p, th, t, ang * 180 / Math.PI, 1, '', 1, 2, p, false, props);
              e.literal = true;
              this.out.push(e);
            };
            const lines = lower ?? [];
            // 文字の中心が寸法線から離してあれば (値 2 が 0 でない)、上の文字はそこ、下の文字はその下に。
            // 寸法線の上にあれば、上の文字は寸法線の上 (すき間 + 高さの半分)、下の文字は寸法線の下 (DXF の書き出しと同じ並び)
            const first = lifted ? 0 : gap + th / 2, below = lifted ? -th * 1.5 : -(gap + th / 2);
            put(top, first);
            lines.forEach((l, i) => put(l, below - i * th * 1.5));
            break;
          }
          default: this.extra(op, this.dead());
        }
      } catch (e) {
        // 手順の途中で JS が止まった: 0.9420 までもそこで止まっていた。いちばん内の区切りの名前で知らせ、その区切りの残りを飛ばす
        const f = this.frames[this.frames.length - 1];
        if (!f || f.dead) throw e;
        ParseWarn.skip(f.label, e);
        f.dead = true;
        this.onFail(f);
        this.i = Math.max(this.i, at);
        this.skipOp(op, at);
      }
    }
  }
  /* 例外の後、その手順の引数を読み飛ばす (どこまで読んだか分からないので、頭から数え直す) */
  skipOp(op: number, at: number) {
    this.i = at;
    const t = this.t;
    const pts = () => { const n = t[this.i++]; this.i += 2 * n; };   // 点の並びを読み飛ばす
    switch (op) {
      case DGN_OP.LINE: this.i += 8; break;
      case DGN_OP.POINT: this.i += 6; break;
      case DGN_OP.POLY: this.i++; pts(); this.i += 4; break;
      case DGN_OP.CURVE: case DGN_OP.HATCH: pts(); this.i += 4; break;
      case DGN_OP.FILL: this.i++; pts(); this.i += 4; break;
      case DGN_OP.HOLE: case DGN_OP.H7P: pts(); break;
      case DGN_OP.ELLIPSE: this.i += 12; break;
      case DGN_OP.H7E: this.i += 8; break;
      case DGN_OP.TEXT: this.i += 2 + 5 + 4; break;
      case DGN_OP.DIMTEXT: { this.i += 9; for (let k = this.n(); k > 0; k--) this.bytes(); for (let k = this.n(); k > 0; k--) this.bytes(); this.i += 4; break; }
      default: this.extraSkip(op);
    }
  }
  abstract extraSkip(op: number): void;
}

// DGN V7 の読み取り。【変更 0.9421】部品 (dgn7_read) の手順を図形にして out に足す
export class DgnV7Reader extends DgnReplay {
  override dimStar = true;
  three = false;
  colors: Xy3[] = DEFAULT_COLORS;
  levels = new Set<number>();
  propsCache = new Map<number, EntityProperties>();
  info: number[] = [];

  static parse(buffer: ArrayBuffer) { return new DgnV7Reader().read(new Uint8Array(buffer)); }   // DGN V7 を読んで図面にする

  // 部品に記録を読ませ、手順を図形にし、最後に図面 (CadDocument) にして返す
  read(b: Uint8Array) {
    const { st, t, pool } = withKernels((k: KernelsExports, put) => {
      const d = put(b);
      const st = k.dgn7_read(d.ptr, d.len) >>> 0;
      const t = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
      k.f64_free();
      return { st, t, pool: takeResult(k) };
    });
    this.run(t, pool);
    if (st) throw dgnError(st);
    const [three, u0, u1, hasUnit, unsupportedDim] = this.info;
    this.three = three === 1;
    if (unsupportedDim) ParseWarn.skip('DGN', new Error('寸法の要素 (型 33) ' + unsupportedDim + ' 件は描いていません'));
    const layers: Record<string, CadLayer> = {};
    for (const lv of Array.from(this.levels).sort((x, y) => x - y)) {
      const name = DgnV7Reader.levelName(lv);
      layers[name] = new CadLayer(name, CadColor.byIndex(7), true, true);
    }
    const doc = new CadDocument(new CadHeader({}), layers, {}, tightenDgnArcs(this.out), [], LINE_TYPES);
    // 線幅は mm。DGN の座標はマスター単位 (m のことも mm のこともある) なので、図面の広がりを A1 の紙に当てて換算する
    const bd = doc.bounds(), span = Math.max(bd.width(), bd.height());
    const unit = hasUnit ? String.fromCharCode(u0, u1).replace(/[^\x20-\x7e]/g, '').trim() : '';
    (doc.header() as CadHeader).variables = {
      $DGNVERSION: this.three ? 'V7 3D (XY へ投影)' : 'V7 2D',
      $DGNMASTERUNIT: unit,
      $MMPERUNIT: span > 0 && Number.isFinite(span) ? 841 / span : 1,
      $LWPXPERMM: DGN_LW_PX_PER_MM,
      $LWPXBASEMM: DGN_LW_BASE_MM
    };
    return doc;
  }

  static levelName(lv: number) { return 'Lv' + String(lv).padStart(2, '0'); }   // レイヤの名前 (Lv と 2 桁の番号)

  props(level: number, color: number, style: number, weight: number) {   // レイヤ・色・線種・太さから属性を作る (同じ組み合わせは使い回す)
    const key = (level << 16) | (color << 8) | (weight << 3) | style;
    let p = this.propsCache.get(key);
    if (!p) {
      const c = this.colors[color];
      p = EntityProperties.of(DgnV7Reader.levelName(level), new CadColor(CadColor.RGB, c[0], c[1], c[2]), style ? 'DGN_' + style : '', dgnWeightMm(weight));
      this.propsCache.set(key, p);
      this.levels.add(level);
    }
    return p;
  }
  decode(raw: Uint8Array) { return DgnV7Reader.decodeText(raw); }   // 文字のバイト列を字にする
  textDeg(rot: number) { return rot; }   // 文字の角度 (V7 は度のまま)
  frameLabel(_kind: number, a: number, b: number) { return 'DGN 型 ' + a + ' (' + b + ')'; }
  // 【追加 0.760】共有セルの配置を数えきれないほど並べた細工で、図形が際限なく増えた (DGN V8 は CAD_EXPAND_DOC_ENTITIES で止めている)。V7 も同じ上限にする
  override onBegin(f: { kind: number; dead: boolean }) { if (f.kind === 2 && !(this.out.length <= CAD_EXPAND_DOC_ENTITIES)) f.dead = true; }
  extra(op: number, dead: boolean) {   // V7 だけの記録 (色の表など) を読む
    if (op === DGN_OP.COLORS) {
      const c: Xy3[] = new Array(256);
      for (let k = 0; k < 256; k++) c[k] = [this.t[this.i + 3 * k], this.t[this.i + 3 * k + 1], this.t[this.i + 3 * k + 2]];
      this.i += 768;
      if (!dead) this.colors = c;
    } else if (op === DGN_OP.INFO7) { this.info = [this.n(), this.n(), this.n(), this.n(), this.n()]; }
    else throw new Error('DGN V7 の手順が分かりません: ' + op);
  }
  extraSkip(op: number) { this.i += op === DGN_OP.COLORS ? 768 : op === DGN_OP.INFO7 ? 5 : 0; }   // V7 だけの記録を読み飛ばす

  /* 文字。ff fd で始まれば 16 ビット (UTF-16LE)、ほかは日本語の DGN の習慣で cp932 */
  static decodeText(raw: Uint8Array) {
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfd) return new TextDecoder('utf-16le').decode(raw.subarray(2)).replace(/\0+$/, '');
    return new TextDecoder('shift_jis').decode(raw).replace(/\0+$/, '');
  }
}
