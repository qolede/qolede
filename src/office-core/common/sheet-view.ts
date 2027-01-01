import { SHEET_BIG_MERGES, SHEET_COLS, SHEET_COVERED_CELLS, SHEET_MERGE_COLS, SHEET_MERGE_PULL_ROWS, SHEET_MERGE_ROWS, SHEET_MERGE_SET_CELLS, SHEET_PRINT_CELLS, SHEET_ROWS, SHEET_VIRTUAL_CELLS, SHEET_WINDOW_CELLS } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { chartSvg } from '../odf/chart';
import { makeCondFormat } from '../ooxml/xlsx-cf';
import type { XlCfHit } from '../ooxml/xlsx-cf';
import { EMU_PER_PX, diagonalLinesCss, fontStack, imagePlaceholder, ptToPx, safeUrl } from './prelude';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import type { OfficeMediaRef } from './prelude';
import { colName, safeFormat } from '../ooxml/xlsx';
import { fitNumber } from './numfmt';
import type { XlAlign, XlBorderSide, XlCell, XlCol, XlRange, XlSheet, XlWorkbook, XlXf, XlLine } from '../ooxml/xlsx';
// 【追加 0.320】型。結合したセルの描き方 (左上のセル r0・c0 から rs 行 × cs 列。rl・cl は最後の見える行・列)
interface SvMerge { rs: number; cs: number; m: XlRange; r0: number; c0: number; rl: number; cl: number; }
import { Dml } from '../dml/render';
// -------------------------------------------------------------------------------------------------
// シートを表 (table) として描く
//
// ・列の幅・行の高さは Excel と同じ px にする (列幅は「標準の数字 1 文字の幅」
//   を単位にした値で入っているので、既定の書体から 1 文字の幅を決めて掛ける)。
// ・罫線は「セルの右と下」を描く。左隣・上隣のセルに付いた罫線もここで拾う
//   (Excel ではどちらのセルに付けても同じ線になるため)。
// ・行が多いシートは、見えている辺りから順に組み立てる (数万行でも止まらない)。
// ・図 (画像・図形) は、列と行の位置から重ね合わせる。
// -------------------------------------------------------------------------------------------------
let sheetSeq = 0;
export function maxDigitWidth(name: string | null | undefined, sz: number | null | undefined) {   // 標準の書体の数字 1 字の幅 px の見積り (列の幅の元)
  const n = name || '';
  const r = /Calibri/i.test(n) ? 0.477 : (/Arial|Helvetica|Tahoma|Verdana|Segoe/i.test(n) ? 0.53 : 0.55);
  return Math.max(5, Math.round(ptToPx(sz || 11) * r));
}
function defaultRowPt(name: string | null | undefined, sz: number) {   // 標準の書体と大きさから決めた行の高さ (pt、0.25 刻み)
  const n = name || '';
  if (/游|Yu /i.test(n)) return Math.round(sz * 1.7045 * 4) / 4;
  if (/Calibri/i.test(n)) return Math.round(sz * 1.3636 * 4) / 4;
  return Math.round(sz * 1.2273 * 4) / 4;
}
const BORDER_CSS: Record<string, [number, string]> = {
  thin: [1, 'solid'], medium: [2, 'solid'], thick: [3, 'solid'], dashed: [1, 'dashed'], dotted: [1, 'dotted'],
  hair: [1, 'dotted'], double: [3, 'double'], mediumDashed: [2, 'dashed'], dashDot: [1, 'dashed'],
  mediumDashDot: [2, 'dashed'], dashDotDot: [1, 'dashed'], mediumDashDotDot: [2, 'dashed'], slantDashDot: [2, 'dashed'],
  wavy: [4, 'solid'], hatched: [4, 'solid']   // 【追加 0.18191】三四郎の波線と斜線の帯。線は透明にして、背景の模様で描く (edgeArtCss)
};
/* 【追加 0.18191】波線・斜線の帯を、セルの辺に沿った背景で描く。側: 0 左・1 右・2 上・3 下。形は三四郎の印刷の絵に合わせた目安 */
function edgeArtCss(td: HTMLElement, sides: (XlBorderSide | null | undefined)[]) {
  const layers: string[][] = [];
  sides.forEach((s, i) => {
    if (!s || (s.style !== 'wavy' && s.style !== 'hatched')) return;
    const up = i < 2, color = s.color || '#000000';
    const shape = s.style === 'wavy' ? '<path d="M1 0Q4.4 1.5 2 3T1 6" fill="none" stroke="' + color + '"/>'
      : '<path d="M0 0h1v1H0zM2 0h1v1H2zM1 1h1v1H1zM3 1h1v1H3zM0 2h1v1H0zM2 2h1v1H2zM1 3h1v1H1zM3 3h1v1H3z" fill="' + color + '"/><path d="M0 8L4 4M0 11L4 7" stroke="' + color + '"/>';
    const len = s.style === 'wavy' ? 6 : 12, w = up ? 4 : len, h = up ? len : 4;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><g' + (up ? '' : ' transform="matrix(0 1 1 0 0 0)"') + '>' + shape + '</g></svg>';
    layers.push(['url("data:image/svg+xml,' + encodeURIComponent(svg) + '")', ['left top', 'right top', 'left top', 'left bottom'][i]!, up ? 'repeat-y' : 'repeat-x']);
  });
  if (!layers.length) return;
  td.style.backgroundImage = layers.map(l => l[0]).join(',');
  td.style.backgroundPosition = layers.map(l => l[1]).join(',');
  td.style.backgroundRepeat = layers.map(l => l[2]).join(',');
  td.style.backgroundOrigin = 'border-box';
}
/* 【追加 0.13301】2 点を結ぶ線の SVG。クリックは下のセルへ通す */
function lineSvg(a: { x: number; y: number }, b: { x: number; y: number }, l: Pick<XlLine, 'style' | 'color'>, arrow = 0) {   // arrow: 矢じり (1 = a の側、2 = b の側)
  const NS = 'http://www.w3.org/2000/svg';
  const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'ocs-line');
  svg.setAttribute('width', String(Math.max(1, Math.abs(b.x - a.x))));
  svg.setAttribute('height', String(Math.max(1, Math.abs(b.y - a.y))));
  svg.style.cssText = `position:absolute;left:${left}px;top:${top}px;overflow:visible;pointer-events:none`;
  const width = l.style === 2 ? 2 : l.style === 3 ? 3 : 1;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  for (const k of l.style === 7 ? [-1, 1] : [0]) {   // 二重線は、直角の向きに 1 px ずつ離した 2 本
    const dx = -(b.y - a.y) / len * k, dy = (b.x - a.x) / len * k;
    const el = document.createElementNS(NS, 'line');
    for (const [name, v] of [['x1', a.x - left + dx], ['y1', a.y - top + dy], ['x2', b.x - left + dx], ['y2', b.y - top + dy], ['stroke-width', width]] as const) el.setAttribute(name, String(v));
    el.setAttribute('stroke', l.color);
    if (l.style === 4) el.setAttribute('stroke-dasharray', '4 2');
    svg.appendChild(el);
  }
  for (const [bit, tip, from] of [[1, a, b], [2, b, a]] as const) {   // 線の色で塗った小さい三角
    if (!(arrow & bit)) continue;
    const ux = (tip.x - from.x) / len, uy = (tip.y - from.y) / len, long = 7 + width, half = 2 + width;
    const x = tip.x - left, y = tip.y - top, bx = x - ux * long, by = y - uy * long;
    const head = document.createElementNS(NS, 'polygon');
    head.setAttribute('points', `${x},${y} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}`);
    head.setAttribute('fill', l.color);
    svg.appendChild(head);
  }
  return svg;
}
// 【追加 0.614】画像を箱いっぱいに置く (ods の draw:image。xlsx の図は Dml.render が描く)
function picBox(m: OfficeMediaRef, box: { x: number; y: number; w: number; h: number }) {
  const wrap = htmlEl('div', 'oc-shape oc-pic');
  wrap.style.left = box.x + 'px';
  wrap.style.top = box.y + 'px';
  wrap.style.width = box.w + 'px';
  wrap.style.height = box.h + 'px';
  if (m.url) {
    const img = htmlEl('img');
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.src = m.url;
    wrap.appendChild(img);
  } else {
    const ph = imagePlaceholder(m.kind);
    ph.style.width = '100%';
    ph.style.height = '100%';
    wrap.appendChild(ph);
  }
  return wrap;
}
function borderCss(b: XlBorderSide) {   // 罫線 1 本の CSS
  const s = BORDER_CSS[b.style] || BORDER_CSS.thin;
  return s[0] + 'px ' + s[1] + ' ' + (b.style === 'wavy' || b.style === 'hatched' ? 'transparent' : b.color || '#000000');
}
/* 【追加 0.3483】Excel のセルの斜線 (up: 左下 → 右上、down: 左上 → 右下) の背景 (OOXML を OSS と比べた結果_20261212 の I5) */
export function diagonalCss(up: XlBorderSide | null | undefined, down: XlBorderSide | null | undefined): string {
  // 斜めの罫線の太さ (px) と色 (罫線が無ければ null)
  const px = (b: XlBorderSide | null | undefined) => b ? { w: (BORDER_CSS[b.style] || BORDER_CSS.thin)[0], color: b.color || '#000000' } : null;
  return diagonalLinesCss(px(up), px(down));
}
let measureCtx: CanvasRenderingContext2D | null | undefined;
/* 【追加 0.3483】文字の幅 (px)。縮小して全体を表示 (shrinkToFit) に使う。測れなければ null */
/* 【追加 0.14491】画面の組版での漢字 1 字の送り (px)。canvas で測る値は画素に丸められないので、要素を置いて測る。測れない所では 0 */
const advances = new Map<string, number>();   // 書体の指定 → 漢字 1 字の幅 (字の区切りごとに画面を測り直さない)
function advancePx(font: string): number {
  const seen = advances.get(font);
  if (seen !== undefined) return seen;
  const s = document.createElement('span');
  s.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre';
  s.style.font = font;
  s.textContent = '漢'.repeat(20);
  document.body.appendChild(s);
  const w = s.getBoundingClientRect().width / 20;
  s.remove();
  if (w > 0) advances.set(font, w);
  return w;
}
function textWidthPx(txt: string, font: string): number | null {
  if (measureCtx === undefined) { try { measureCtx = document.createElement('canvas').getContext('2d'); } catch { measureCtx = null; } }
  if (!measureCtx) return null;
  measureCtx.font = font;
  const w = measureCtx.measureText(txt).width;
  return Number.isFinite(w) && w > 0 ? w : null;
}
/* 【追加 0.14491】漢字 1 字の幅が字の大きさより 0.1px を超えて広い時に、詰める字の送り (CSS の値。詰めないときは空) */
function kanjiTighten(pt: number, bold: boolean, font?: string): string {
  const px = pt * 96 / 72;
  const wide = advancePx((bold ? 'bold ' : '') + px + 'px ' + (font ? JSON.stringify(font) + ', ' : '') + 'sans-serif');
  return wide - px > 0.1 ? (px - wide).toFixed(2) + 'px' : '';
}
/* 【追加 0.3483】ブックの中へのリンクを押したときに出す出来事の名前 (detail はリンクの場所 "シート!A1")。office-view が受けてシートを切り替える */
export const SHEET_LINK_EVENT = 'oc-sheet-link';

/* 行 r を含む範囲 (並びで最初のもの) を返す。範囲が重ならないときは二分探索する (範囲も行も多いと、行ごとに頭から探すと遅い) */
export function rowRunFinder<T extends { r1: number; r2: number }>(runs: T[]): (r: number) => T | undefined {
  const sorted = [...runs].sort((a, b) => a.r1 - b.r1);
  if (sorted.some((u, i) => i > 0 && u.r1 <= sorted[i - 1]!.r2)) return r => runs.find(u => r >= u.r1 && r <= u.r2);
  return r => {
    let l = 0, h = sorted.length;
    while (l < h) { const m = (l + h) >> 1; if (sorted[m]!.r1 <= r) l = m + 1; else h = m; }
    const u = sorted[l - 1];
    return u && r <= u.r2 ? u : undefined;
  };
}
/* 【追加 0.874】昇順の並び a の中で、v 以上の最初の要素の添字 (無ければ a.length) */
function lowerIdx(a: number[], v: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < v) lo = mid + 1; else hi = mid; }
  return lo;
}
// 【追加 0.12971】.xls の標準の表示形式は、列が広くても 11 文字まで (Excel と同じ)。負の数の「−」は数えないので 12 文字まで
export const xlsGeneralWidth = (v: number, chars: number) => (v < 0 ? 12 : Math.min(chars, 11));

// Excel 形式のシート 1 枚を表 (table) で出す。行は見えている辺りだけ作り (仮想化)、
// 固定した行と列・結合・条件付き書式・図・グラフ・印刷を受け持つ
export class SheetView {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare wb: XlWorkbook;
  declare cf: ((r: number, c: number) => XlCfHit | null) | null;   // 【追加 0.14011】条件付き書式の判定
  declare sh: XlSheet;
  declare scroller: HTMLElement;
  declare id: string;
  declare rulesDone: Set<number>;
  declare rules: string[];
  declare next: number;
  declare busy: boolean;
  declare dead: boolean;
  declare _onScroll: () => void;
  declare mdw: number;
  declare colInfo: Map<number, XlCol>;
  declare colPx: (c: number) => number;
  declare rowPx: (r: number) => number;
  declare cut: boolean;
  declare maxR: number;
  declare maxC: number;
  declare rhW: number;
  declare hdrH: number;
  declare totalW: number;
  declare totalH: number;
  declare vc: number[];
  declare vr: number[];
  declare colLeft: number[];
  declare rowTop: number[];
  declare vcIdx: Map<number, number>;
  declare nextCol: Map<number, number>;
  declare nextRow: Map<number, number>;
  declare mergeAt: Map<number, SvMerge>;
  declare covered: Set<number>;
  declare bigMerges: SvMerge[];   // 【追加 0.900】広い結合 (隠れるセルを covered に入れず、矩形のまま持つもの)
  declare K: (r: number, c: number) => number;
  declare frozenR: number;
  declare frozenC: number;
  declare styleEl: HTMLElement;
  declare tbody: HTMLElement;
  declare draw: HTMLElement;
  declare back: HTMLElement | undefined;   // 【追加 0.13541】セルの後ろの物の層
  declare root: HTMLElement;
  declare wrap: HTMLElement;
  declare fzLeft: Map<number, number>;
  declare fzTop: Map<number, number>;
  declare drawCtx: any;
  // 【追加 0.962】行の仮想化 (見える行 × 列が SHEET_VIRTUAL_CELLS を超える表)。win は今作ってある行の範囲 (vr の添字、a 以上 b 未満)。
  // clipAt は、作る範囲の上端で切った結合 (左上のセルの番号 → 上端から始まる結合)
  declare virtual: boolean;
  declare countCols: number;   // 行数を決めるときに数える列の数 (グラフを置くためだけに広げた列は数えない)
  declare win: { a: number; b: number; f?: number } | null;   // 【変更 0.4881】f: 作ったときの固定した行の数
  declare clipAt: Map<number, SvMerge>;
  declare printing: boolean;
  declare lastRow: number;   // 仮想化した表で作った最後の行 (これを越える結合は、ここで切る。0 は切らない)
  declare _ro: ResizeObserver | null;
  declare thumbPx: number;   // 【追加 0.5511】縮小画像を作るときの、作る行の高さの目安 (0 はふつうの表示)
  constructor(wb: XlWorkbook, sh: XlSheet, scroller: HTMLElement) {
    this.wb = wb;
    this.sh = sh;
    this.cf = makeCondFormat(sh, wb.date1904);
    this.scroller = scroller;
    this.id = 'ocs' + (++sheetSeq);
    this.rulesDone = new Set();
    this.rules = [];
    this.next = 0;
    this.busy = false;
    this.dead = false;
    this._onScroll = () => this._maybeMore();
    this.virtual = false;
    this.win = null;
    this.clipAt = new Map();
    this.printing = false;
    this.lastRow = 0;
    this._ro = null;
    this.thumbPx = 0;
  }
  /* 【追加 0.3483】セル (行 r・列 c) が左上に見えるように動かす (ブックの中へのリンク)。固定した行・列の分は除く */
  scrollToCell(r: number, c: number) {
    if (this.dead || !this.rowTop || !this.colLeft) return;
    const z = parseFloat(this.root?.style.zoom || '') || 1;
    const fy = this.frozenR > 0 && this.rowTop[this.frozenR + 1] !== undefined ? this.rowTop[this.frozenR + 1] : this.hdrH;
    const fx = this.frozenC > 0 && this.colLeft[this.frozenC + 1] !== undefined ? this.colLeft[this.frozenC + 1] : this.rhW;
    const y = this.rowTop[Math.min(r, this.maxR + 1)], x = this.colLeft[Math.min(c, this.maxC + 1)];
    if (r > this.frozenR && y !== undefined) this.scroller.scrollTop = Math.max(0, (y - fy) * z);
    if (c > this.frozenC && x !== undefined) this.scroller.scrollLeft = Math.max(0, (x - fx) * z);
  }
  destroy() {   // 表の表示を片付ける
    this.dead = true;
    this.scroller.removeEventListener('scroll', this._onScroll);
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
  }
  // 組み立てた要素を返す (中身の大部分は後から足していく)
  async build(drawCtx?: any) {
    const wb = this.wb, sh = this.sh;
    const df = wb.defaultFont || { name: 'ＭＳ Ｐゴシック', sz: 11 };
    this.mdw = maxDigitWidth(df.name, df.sz);
    const defRowPx = Math.round(ptToPx(sh.defRowHt || defaultRowPt(df.name, df.sz)));
    const defColPx = sh.defColW ? Math.round(sh.defColW * this.mdw) : Math.round((sh.baseColW + 0.43) * this.mdw + 5);
    // 列の情報 (幅・非表示・列の書式)
    const colInfo = new Map<number, XlCol>();
    for (const c of sh.cols) {
      // 【修正 0.185】min が 0 以下 (負の数) だと上の打ち切りが効かず、何兆回も回った
      for (let k = Math.max(1, c.min); k <= c.max && k <= SHEET_COLS; k++) {
        if (k > 2048 && c.max - c.min > 4096) break;   // 「全列」指定は先頭だけ見れば足りる
        colInfo.set(k, c);
      }
    }
    this.colInfo = colInfo;
    this.colPx = (c) => {
      const ci = colInfo.get(c);
      if (ci && (ci.hidden)) return 0;
      if (ci && ci.width !== null && ci.width !== undefined) return Math.round(ci.width * this.mdw);
      return defColPx;
    };
    const runAt = rowRunFinder(sh.rowRuns || []);
    this.rowPx = (r) => {
      // 【追加 0.818】rows に無い行は、続いた行の高さ・非表示を見る (ods の 1,025 行目からの繰り返し)
      const ri = sh.rows.get(r) || runAt(r);
      if (ri?.hidden) return 0;
      if (sh.zeroHeight && !ri?.ht) return 0;
      if (ri && ri.ht !== null && ri.ht !== undefined) return Math.round(ptToPx(ri.ht));
      return defRowPx;
    };
    // 使われている範囲 (値のあるセル・塗りや罫線のあるセル・結合・図)
    let maxR = 0, maxC = 0;
    const visibleStyle = (s: number) => {   // 塗りか罫線のある書式か (文字が無くても見える)
      const x = wb.xfs[s];
      return x && (x.fill || (x.border && (x.border.l || x.border.r || x.border.t || x.border.b)));
    };
    for (const [r, row] of sh.rows) {
      for (const [c, cell] of row.cells) {
        if ((cell.v !== null && cell.v !== '') || visibleStyle(cell.s)) {
          if (r > maxR) maxR = r;
          if (c > maxC) maxC = c;
        }
      }
    }
    // 【変更 0.3541】下で捨てる大きすぎる結合 (A1:A1048576 など) では、表の大きさを広げない。0.3540 までは先に広げたので、空の行が 104 万行並んだ
    // (0.418 のレビューの O6)
    for (const m of sh.merges) {
      if (m.r2 - m.r1 > SHEET_MERGE_ROWS || m.c2 - m.c1 > SHEET_MERGE_COLS) continue;
      maxR = Math.max(maxR, m.r2); maxC = Math.max(maxC, m.c2);
    }
    let dataC = maxC;   // グラフの他の物までの右端
    for (const d of sh.drawings) {
      const e = d.to || d.from;
      if (e) { maxR = Math.max(maxR, e.r + 1); maxC = Math.max(maxC, e.c + 1); if (!d.chart) dataC = Math.max(dataC, e.c + 1); }
    }
    this.cut = maxC > 1024;
    maxC = Math.min(maxC, 1024);
    // 【修正 0.185】行も Excel の最大 (1,048,576 行) で抑える。0.184 は行番号や結合の範囲に
    // とても大きな値 (例: r="2000000000") が書かれていると、その数だけ行を並べようとして固まった。
    maxR = Math.min(maxR, SHEET_ROWS);
    this.maxR = maxR;
    this.maxC = maxC;
    // 見える行・列と、その位置 (px)
    const vc: number[] = [], colLeft = [0];
    this.rhW = Math.max(32, 12 + String(maxR || 1).length * 8);
    this.hdrH = 20;
    let x = this.rhW;
    for (let c = 1; c <= maxC; c++) {
      const w = this.colPx(c);
      colLeft[c] = x;
      if (w > 0) vc.push(c);
      x += w;
    }
    colLeft[maxC + 1] = x;
    this.totalW = x;
    const vr: number[] = [], rowTop = [0];
    let y = this.hdrH;
    for (let r = 1; r <= maxR; r++) {
      const hh = this.rowPx(r);
      rowTop[r] = y;
      if (hh > 0) vr.push(r);
      y += hh;
    }
    rowTop[maxR + 1] = y;
    this.totalH = y;
    this.vc = vc;
    this.countCols = Math.max(1, vc.filter(c => c <= dataC).length);
    this.vr = vr;
    this.virtual = vr.length * this.countCols > SHEET_VIRTUAL_CELLS;   // 【追加 0.962】
    this.colLeft = colLeft;
    this.rowTop = rowTop;
    this.vcIdx = new Map(vc.map((c, i) => [c, i]));
    this.nextCol = new Map();
    for (let i = 0; i < vc.length; i++) this.nextCol.set(vc[i], vc[i + 1] || 0);
    this.nextRow = new Map();
    for (let i = 0; i < vr.length; i++) this.nextRow.set(vr[i], vr[i + 1] || 0);
    // 結合
    this.mergeAt = new Map();
    this.covered = new Set();
    this.bigMerges = [];
    const K = (r: number, c: number) => r * 16385 + c;   // 行と列を 1 つの番号に
    this.K = K;
    for (const m of sh.merges) {
      if (m.r2 - m.r1 > SHEET_MERGE_ROWS || m.c2 - m.c1 > SHEET_MERGE_COLS) continue;   // 【変更 0.185】先に見る (無駄な絞り込みをしない)
      // 【修正 0.874】(0.418 のレビュー O6 の再検討) 結合にかかる「見える行・列」を、並び (昇順) の中の添字の範囲で出す。0.873 までは結合ごとに
      // 全部の行・列を filter でなめたので、結合の数 × 行の数の手間になり、繰り返しの行に結合のある ods (0.820 から行の数だけ結合を写す) で
      // 数万行の表を作るのに十数秒かかった。出る表は同じ
      const ra = lowerIdx(vr, m.r1), rb = lowerIdx(vr, m.r2 + 1), ca = lowerIdx(vc, m.c1), cb = lowerIdx(vc, Math.min(m.c2, maxC) + 1);
      if (rb <= ra || cb <= ca) continue;
      const r0 = vr[ra], c0 = vc[ca];
      // 【修正 0.900】広い結合は、隠れるセルを 1 つずつ Set に入れず、矩形のまま持って引く (isCovered)。0.887 までは 10 万行 × 1,000 列の結合 1 つ
      // (1 KB の fods) で 1 億個を Set に入れようとして 5 秒固まり、「Set maximum size exceeded」で開けなかった (0.877 のレビュー R4)。
      // 小さい結合は今までどおり Set (引くのが速い)。Set の合計が上限に届いた後の小さい結合も矩形で持つ。どちらにも入らない結合は、結合として扱わない
      const sm: SvMerge = { rs: rb - ra, cs: cb - ca, m, r0, c0, rl: vr[rb - 1], cl: vc[cb - 1] };
      const hidden = sm.rs * sm.cs - 1;
      const inSet = this.covered.size + hidden <= SHEET_COVERED_CELLS;
      if (hidden > SHEET_MERGE_SET_CELLS || !inSet) {
        if (this.bigMerges.length < SHEET_BIG_MERGES) this.bigMerges.push(sm);
        else if (!inSet) continue;
        else for (let i = ra; i < rb; i++) for (let j = ca; j < cb; j++) if (i !== ra || j !== ca) this.covered.add(K(vr[i], vc[j]));
      } else for (let i = ra; i < rb; i++) for (let j = ca; j < cb; j++) if (i !== ra || j !== ca) this.covered.add(K(vr[i], vc[j]));
      this.mergeAt.set(K(r0, c0), sm);
    }
    // 固定 (ウィンドウ枠の固定)
    this.frozenR = sh.freeze ? sh.freeze.rows : 0;
    this.frozenC = sh.freeze ? sh.freeze.cols : 0;

    // 器
    const root = htmlEl('div', 'ocs-root ' + this.id);
    this.styleEl = htmlEl('style');
    root.appendChild(this.styleEl);
    if (this.cut) root.appendChild(htmlEl('div', 'oc-note', '列が多いため、1,024 列目 (' + colName(1024) + ' 列) までを表示しています。'));
    const wrap = htmlEl('div', 'ocs-wrap');
    wrap.style.width = this.totalW + 'px';
    wrap.style.minHeight = this.totalH + 'px';
    wrap.style.fontFamily = fontStack([df.name]);
    wrap.style.fontSize = (df.sz || 11) + 'pt';
    if (!sh.showGrid) wrap.classList.add('ocs-nogrid');
    if (this.virtual) wrap.classList.add('ocs-virtual');   // 【追加 0.962】スクロールの位置を行の作り直しに引きずらせない (overflow-anchor)
    const tbl = htmlEl('table', 'ocs-grid');
    tbl.style.width = this.totalW + 'px';
    const cg = htmlEl('colgroup');
    const c0 = htmlEl('col');
    c0.style.width = this.rhW + 'px';
    cg.appendChild(c0);
    for (const c of vc) { const e = htmlEl('col'); e.style.width = this.colPx(c) + 'px'; cg.appendChild(e); }
    tbl.appendChild(cg);
    const thead = htmlEl('thead');
    const htr = htmlEl('tr');
    htr.style.height = this.hdrH + 'px';
    htr.appendChild(htmlEl('th', 'ocs-corner'));
    for (const c of vc) {
      const th = htmlEl('th', 'ocs-ch', colName(c));
      if (c <= this.frozenC) th.classList.add('ocs-fz');
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    tbl.appendChild(thead);
    this.tbody = htmlEl('tbody');
    tbl.appendChild(this.tbody);
    if (sh.drawings.some(d => d.behind)) {   // 【追加 0.13541】セルの後ろの物の層。表の地は透かし、塗りの無いセルから見える
      wrap.classList.add('ocs-hasback');
      this.back = htmlEl('div', 'ocs-draw ocs-back');
      wrap.appendChild(this.back);
    }
    wrap.appendChild(tbl);
    this.draw = htmlEl('div', 'ocs-draw');
    wrap.appendChild(this.draw);
    root.appendChild(wrap);
    this.root = root;
    this.wrap = wrap;
    // 固定する列の左端 (行見出しの右から)
    this.fzLeft = new Map();
    let fl = this.rhW;
    for (const c of vc) { if (c > this.frozenC) break; this.fzLeft.set(c, fl); fl += this.colPx(c); }
    this.fzTop = new Map();
    let ft = this.hdrH;
    for (const r of vr) { if (r > this.frozenR) break; this.fzTop.set(r, ft); ft += this.rowPx(r); }
    if (!maxR || !maxC) {
      const empty = htmlEl('div', 'oc-note', 'このシートには何も入っていません。');
      root.insertBefore(empty, wrap);
      wrap.style.display = 'none';
    }
    this.drawCtx = drawCtx;
    return root;
  }
  // 画面に入れた後に呼ぶ。最初の分の行を組み、図を置き、以降はスクロールに合わせて足す。
  async start() {
    if (this.dead) return;   // 【追加 0.212】destroy 済みなら登録しない
    if (this.virtual) { await this._startVirtual(); return; }   // 【追加 0.962】
    this._renderChunk(true);
    this.scroller.addEventListener('scroll', this._onScroll, { passive: true });
    await this._placeDrawings();
    if (!this.thumbPx) this._maybeMore();   // 【変更 0.5511】縮小画像は続きの行を足さない
  }
  // 下の端が近づいたら続きの行を足す (縮小画像のときは足さない)
  _maybeMore() {
    if (this.dead || this.busy || this.next >= this.vr.length) return;
    const last = this.tbody.lastElementChild;
    const sr = this.scroller.getBoundingClientRect();
    const lb = last ? last.getBoundingClientRect().bottom : sr.top;
    if (lb > sr.bottom + Math.max(800, sr.height * 1.5)) return;
    this.busy = true;
    requestAnimationFrame(() => {
      this.busy = false;
      if (this.dead) return;
      this._renderChunk(false);
      this._maybeMore();
    });
  }
  // ---- 【追加 0.962】行の仮想化 (0.877 のレビューの P7) -------------------------------------------------
  // 0.961 までは、表の末尾へスクロールの つまみ を一気に動かすと、末尾までの行を全部作るまで (数万行 × 数十列の表で数十秒) 固まり、作った行は
  // 捨てなかった。見える行 × 列が SHEET_VIRTUAL_CELLS を超える表は、見ている所の上下 (余白を含めて SHEET_WINDOW_CELLS ほど) の行だけを作り、
  // スクロールして外れたら作り直す。上の作っていない行の分は、高さだけの行 (ocs-spacer) で埋める (表の高さ・図の位置・行の位置は今までと同じ)。
  //   ・固定した行 (ウィンドウ枠の固定) は、いつも先頭に作る (sticky で上に留まる)。
  //   ・作る範囲の上端にかかる結合は、結合の始まりの行から作る (SHEET_MERGE_PULL_ROWS 行まで)。それより高い結合は上端で切って作る (clipAt)。
  //   ・ブラウザーの「ページ内検索」は作ってある行の中だけを探す。印刷は先頭から SHEET_PRINT_CELLS までの行を作って印刷する (printRows)。
  async _startVirtual() {
    this._onScroll = () => this._schedule();
    this.scroller.addEventListener('scroll', this._onScroll, { passive: true });
    if (typeof ResizeObserver !== 'undefined') { this._ro = new ResizeObserver(() => this._schedule()); this._ro.observe(this.scroller); }
    this._window();
    await this._placeDrawings();
  }
  _schedule() {   // 次のコマで 1 度だけ描く
    if (this.dead || this.busy || this.printing) return;
    this.busy = true;
    requestAnimationFrame(() => { this.busy = false; if (!this.dead && !this.printing) this._window(); });
  }
  /* 倍率を変えた後などに、見ている所の行を作り直す */
  refresh() { if (this.virtual) this._schedule(); }
  /* 表の上端から y (px、表の座標) の所にある行の、vr の添字 */
  _rowIndexAt(y: number) {
    const vr = this.vr, top = this.rowTop;
    let lo = 0, hi = vr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (top[vr[m]] + this.rowPx(vr[m]) <= y) lo = m + 1; else hi = m; }
    return Math.min(lo, Math.max(0, vr.length - 1));
  }
  /* 今見ている範囲 (表の座標の px) */
  _viewRange(): { y0: number; y1: number } {
    const sr = this.scroller.getBoundingClientRect(), wr = this.wrap.getBoundingClientRect();
    // 拡大縮小 (CSS の zoom) をしていると、画面の上の長さは表の座標と違う。表の高さとの比で戻す
    const s = wr.height > 0 && this.totalH > 0 ? wr.height / this.totalH : 1;
    const vh = Math.max(sr.height, 200);
    return { y0: (sr.top - wr.top) / s, y1: (sr.top - wr.top + vh) / s };
  }
  /* 固定した行の数 (vr の先頭から) */
  _frozenCount() { let f = 0; while (f < this.vr.length && this.vr[f] <= this.frozenR) f++; return f; }
  // 見えている範囲の前後に余裕を持たせた行を作り、範囲の外の行は外す
  _window(force = false) {
    if (this.dead || !this.vr.length) return;
    const { y0, y1 } = this._viewRange();
    const span = Math.max(200, y1 - y0);
    const f = this._frozenCount();
    let i0 = Math.max(f, this._rowIndexAt(Math.max(0, y0 - span * 0.5)));
    let i1 = Math.min(this.vr.length, this._rowIndexAt(y1 + span * 0.5) + 1);
    if (i1 <= i0) i1 = Math.min(this.vr.length, i0 + 1);
    if (!force && this.win && i0 >= this.win.a && i1 <= this.win.b) return;   // まだ作ってある範囲の中
    // 余白: セルの数のめやす (SHEET_WINDOW_CELLS) までを上下に半分ずつ足す (見ている所は必ず作る)
    const budgetRows = Math.floor(SHEET_WINDOW_CELLS / Math.max(1, this.vc.length));
    const spare = Math.max(0, budgetRows - (i1 - i0)) >> 1;
    let a = Math.max(f, i0 - spare), b = Math.min(this.vr.length, i1 + spare);
    a = this._pullForMerges(a, f);
    b = this._pushForMerges(a, b);
    this._renderRange(f, a, b);
  }
  /* 作る範囲の中で始まって下端 b を越える結合は、SHEET_MERGE_PULL_ROWS 行までなら終わりの行まで作る (それより長い結合は下端で切る。_row) */
  _pushForMerges(a: number, b: number) {
    if (b >= this.vr.length) return b;
    const first = this.vr[a], last = this.vr[b - 1];
    let to = b;
    for (const m of this.mergeAt.values()) {
      if (m.r0 < first || m.r0 > last || m.rl <= last) continue;
      const ib = lowerIdx(this.vr, m.rl + 1);
      if (ib - b <= SHEET_MERGE_PULL_ROWS) to = Math.max(to, ib);
    }
    return Math.min(this.vr.length, to);
  }
  /* 作る範囲の上端 a にかかる結合を、始まりの行まで戻して作る。高すぎる結合は上端で切る (clipAt に入れる) */
  _pullForMerges(a: number, f: number) {
    this.clipAt = new Map();
    if (a <= f || a >= this.vr.length) return a;
    const R = this.vr[a];
    let pullTo = a;
    const tall: SvMerge[] = [];
    const visit = (m: SvMerge) => {   // 上から続く結合のセルが見えるよう、描き始めの行を決める
      if (!(m.r0 < R && m.rl >= R)) return;
      const ia = lowerIdx(this.vr, m.r0);
      if (a - ia <= SHEET_MERGE_PULL_ROWS) pullTo = Math.min(pullTo, Math.max(f, ia));
      else tall.push(m);
    };
    for (const m of this.mergeAt.values()) visit(m);
    if (pullTo < a) {
      // 戻した先の上端にかかる結合があれば、それも同じように見る (1 回だけ。残りは切る)
      const R2 = this.vr[pullTo];
      for (const m of this.mergeAt.values()) if (m.r0 < R2 && m.rl >= R2 && !tall.includes(m)) tall.push(m);
    }
    const top = this.vr[pullTo];
    const ia = pullTo;
    for (const m of tall) {
      if (!(m.r0 < top && m.rl >= top)) continue;
      const rb = lowerIdx(this.vr, m.rl + 1);
      this.clipAt.set(this.K(top, m.c0), { ...m, r0: top, rs: rb - ia });
    }
    return pullTo;
  }
  _renderRange(f: number, a: number, b: number) {
    // 【追加 0.4881】結合の無い表で、前に作った範囲と重なるときは、重なる行をそのまま残し、外れた行を外して足りない行だけを作る
    //   (84 回目のコード全体レビュー、速さ 2/2)。0.4861 までは毎回すべての行を作り直し、列の多い表 (40 列) を続けて巻くと
    //   作り直すたびに 0.2 秒止まった。結合があると、範囲の端で結合を切る・始まりの行から作る (_pullForMerges・lastRow) ので今までどおり
    if (this.win && this.win.f === f && !this.mergeAt.size && !this.clipAt.size && a < this.win.b && b > this.win.a) { this._shiftRange(f, a, b); return; }
    const frag = document.createDocumentFragment();
    this.lastRow = b < this.vr.length ? this.vr[b - 1] : 0;   // 下端で切る結合 (_row)
    for (let i = 0; i < f; i++) frag.appendChild(this._row(this.vr[i]));
    const above = this._aboveH(f, a);
    if (above > 0) {
      const sp = htmlEl('tr', 'ocs-spacer');
      sp.style.height = above + 'px';
      const td = htmlEl('td');
      td.colSpan = this.vc.length + 1;
      sp.appendChild(td);
      frag.appendChild(sp);
    }
    for (let i = a; i < b; i++) frag.appendChild(this._row(this.vr[i]));
    this.tbody.textContent = '';
    this.tbody.appendChild(frag);
    this.win = { a, b, f };
    this.next = b;
    this._flushRules();
  }
  /* 【追加 0.4881】上の空けた所の高さ (固定した行の下から、作る範囲の最初の行の上端まで) */
  _aboveH(f: number, a: number) {
    return a > f ? this.rowTop[this.vr[a]] - (f > 0 ? this.rowTop[this.vr[f - 1]] + this.rowPx(this.vr[f - 1]) : this.hdrH) : 0;
  }
  _flushRules() {   // たまったスタイルの規則を書き込む
    if (this.rules.length) {
      this.styleEl.textContent += this.rules.join('\n') + '\n';
      this.rules = [];
    }
  }
  /* 【追加 0.4881】作ってある範囲 win から [a, b) へ: 外れた行を外し、上と下に足りない行を作って足す (結合の無い表だけ。_renderRange) */
  _shiftRange(f: number, a: number, b: number) {
    const tb = this.tbody, old = this.win!;
    let sp = tb.children[f] as HTMLElement | undefined;
    if (sp && !sp.classList.contains('ocs-spacer')) sp = undefined;
    const first = f + (sp ? 1 : 0);   // 作ってある範囲の最初の行の、tbody の中の位置
    // 下の外れた行・上の外れた行を外す (後ろから)
    for (let i = old.b - 1; i >= old.a; i--) if (i >= b || i < a) tb.children[first + (i - old.a)].remove();
    // 上に足りない行
    if (a < old.a) {
      const frag = document.createDocumentFragment();
      for (let i = a; i < old.a; i++) frag.appendChild(this._row(this.vr[i]));
      tb.insertBefore(frag, tb.children[first] || null);
    }
    // 下に足りない行
    if (b > old.b) {
      const frag = document.createDocumentFragment();
      for (let i = old.b; i < b; i++) frag.appendChild(this._row(this.vr[i]));
      tb.appendChild(frag);
    }
    // 上の空けた所
    const above = this._aboveH(f, a);
    if (above > 0) {
      if (!sp) {
        sp = htmlEl('tr', 'ocs-spacer');
        const td = htmlEl('td');
        td.colSpan = this.vc.length + 1;
        sp.appendChild(td);
        tb.insertBefore(sp, tb.children[f] || null);
      }
      sp.style.height = above + 'px';
    } else if (sp) sp.remove();
    this.win = { a, b, f };
    this.next = b;
    this._flushRules();
  }
  /* 印刷のために、先頭から SHEET_PRINT_CELLS までの行を作る。返り値は作った行の数。end() で見ている所の行に戻す */
  printRows(cells = SHEET_PRINT_CELLS): { rows: number; total: number; end: () => void } {
    const total = this.vr.length;
    if (!this.virtual || this.dead) return { rows: Math.min(this.next, total), total, end: () => {} };
    this.printing = true;
    const n = Math.min(total, Math.max(1, Math.floor(cells / this.countCols)));
    this.clipAt = new Map();
    this._renderRange(0, 0, n);
    return { rows: n, total, end: () => { this.printing = false; if (!this.dead) this._window(true); } };
  }
  // 続きの行をひとまとまり (セルの数でおよそ 6,000〜12,000) 作って足す
  _renderChunk(firstChunk: boolean) {
    const budget = firstChunk ? 6000 : 12000;
    let n = Math.max(firstChunk ? 40 : 60, Math.floor(budget / this.countCols));
    const frag = document.createDocumentFragment();
    let end = Math.min(this.vr.length, this.next + n);
    if (firstChunk && this.thumbPx > 0) end = this._thumbEnd(end);
    for (let i = this.next; i < end; i++) frag.appendChild(this._row(this.vr[i]));
    this.next = end;
    this.tbody.appendChild(frag);
    if (this.rules.length) {
      this.styleEl.textContent += this.rules.join('\n') + '\n';
      this.rules = [];
    }
  }
  /*
   * 【追加 0.5511】縮小画像では、上から thumbPx までにかかる行だけを作る (速さ 10 回目)。0.5501 までは最初の塊 (6,000 セルほど) を全部作り、
   * 縮小画像の枠 (640 × 480) の外の行の要素も写しの前に 1 つずつ大きさを測った (400 行 × 6 列の xlsx 30 個の一覧で 1 つ 0.2 秒ほど)。
   * 作った行にかかる結合は、その終わりの行まで作る (結合を途中で切ると、結合したセルの中の文字の位置が変わるため)。end (ふつうの最初の塊) は越えない
   */
  _thumbEnd(end: number): number {
    const vr = this.vr;
    let e = Math.min(end, Math.max(1, lowerIdx(vr.map(r => this.rowTop[r]), this.thumbPx)));
    for (let guard = 0; e < end && guard < 64; guard++) {
      const last = vr[e - 1];
      let need = last;
      for (const m of this.sh.merges) if (m.r1 <= last && m.r2 > need) need = m.r2;
      if (need === last) break;
      e = Math.min(end, lowerIdx(vr, need + 1));
    }
    return e;
  }
  // 書式番号ごとの CSS (書体・色・塗り) は 1 回だけ作る
  _cls(s: number) {
    if (!this.rulesDone.has(s)) {
      this.rulesDone.add(s);
      const x = this.wb.xfs[s];
      const d = [];
      if (x?.font) {
        const fo = x.font;
        if (fo.name || fo.nameEa) d.push('font-family:' + fontStack([fo.name, fo.nameEa]));   // 【変更 0.3384】nameEa: 日本語の書体 (ODS)
        if (fo.sz) d.push('font-size:' + fo.sz + 'pt');
        if (fo.b) d.push('font-weight:bold');
        if (fo.i) d.push('font-style:italic');
        const deco = [];
        if (fo.u) deco.push('underline');
        if (fo.strike) deco.push('line-through');
        if (deco.length) d.push('text-decoration:' + deco.join(' ') + (fo.u === 'double' ? ';text-decoration-style:double' : ''));
        if (fo.color) d.push('color:' + fo.color);
      }
      if (x?.fill) d.push('background-color:' + x.fill);
      if (d.length) this.rules.push('.' + this.id + ' .x' + s + '{' + d.join(';') + '}');
    }
    return 'x' + s;
  }
  /* 【追加 0.900】結合に隠れるセルか (結合の左上のセルは隠れない)。小さい結合は covered、広い結合は矩形で引く (R4) */
  isCovered(r: number, c: number) {
    if (this.covered.has(this.K(r, c))) return true;
    for (const b of this.bigMerges) if (r >= b.r0 && r <= b.rl && c >= b.c0 && c <= b.cl && (r !== b.r0 || c !== b.c0)) return true;
    return false;
  }
  /* 【追加 0.14011】条件付き書式の性質 (書体・塗り・罫線・表示形式) を td に当て、中身を書くのに使う書式を返す */
  _cfApply(td: HTMLElement, xf: XlXf, cf: XlCfHit): XlXf {
    const d = cf.dxf, fill = cf.fill || d.fill;
    if (fill) td.style.backgroundColor = fill;
    if (d.color) td.style.color = d.color;
    if (d.b !== undefined) td.style.fontWeight = d.b ? 'bold' : 'normal';
    if (d.i !== undefined) td.style.fontStyle = d.i ? 'italic' : 'normal';
    if (d.u !== undefined || d.strike !== undefined) {
      const deco = [(d.u ?? !!xf.font?.u) && 'underline', (d.strike ?? !!xf.font?.strike) && 'line-through'].filter(Boolean);
      td.style.textDecoration = deco.join(' ') || 'none';
    }
    const b = xf.border || { l: null, r: null, t: null, b: null };
    return {
      ...xf, fill: fill || xf.fill, fmt: d.fmt || xf.fmt,
      border: d.bl || d.br || d.bt || d.bb ? { ...b, l: d.bl || b.l, r: d.br || b.r, t: d.bt || b.t, b: d.bb || b.b } : xf.border,
    };
  }
  /* 【追加 0.14011】データバーとアイコン */
  _cfMarks(td: HTMLElement, cf: XlCfHit, hPx: number) {
    let div = td.firstElementChild as HTMLElement | null;
    if (!div) { div = htmlEl('div', 'cv'); div.style.height = Math.max(0, hPx - 1) + 'px'; td.appendChild(div); }
    if (cf.hideValue) div.textContent = '';
    if (cf.bar) {
      const p = (cf.bar.ratio * 100).toFixed(1) + '%';
      div.style.backgroundImage = 'linear-gradient(to right, ' + cf.bar.color + ' ' + p + ', transparent ' + p + ')';
      div.style.backgroundSize = '100% 80%';
      div.style.backgroundPosition = 'center';
      div.style.backgroundRepeat = 'no-repeat';
    }
    if (cf.icon) {
      const e = htmlEl('span', null, cf.icon.ch);
      e.style.color = cf.icon.color;
      e.style.marginRight = 'auto';
      e.style.alignSelf = 'center';
      div.prepend(e);
    }
  }
  _cell(r: number, c: number) {   // (r, c) のセル (無ければ undefined)
    const row = this.sh.rows.get(r);
    return row ? row.cells.get(c) : undefined;
  }
  // セルの書式の番号。セルに無ければ行の書式、それも無ければ列の書式
  _xfIndex(r: number, c: number) {
    const cell = this._cell(r, c);
    if (cell) return cell.s;
    const row = this.sh.rows.get(r);
    if (row && row.s !== null && row.s !== undefined) return row.s;
    const ci = this.colInfo.get(c);
    return ci?.s ? ci.s : 0;
  }
  _xf(r: number, c: number) {   // (r, c) の書式
    return this.wb.xfs[this._xfIndex(r, c)] || this.wb.xfs[0];
  }
  _empty(r: number, c: number) {   // (r, c) が空か
    const cell = this._cell(r, c);
    return !cell || cell.v === null || cell.v === '';
  }
  // 行 1 つ (tr) を作る。行の見出し・固定・結合・はみ出す文字・空のセルを扱う
  _row(r: number) {
    const tr = htmlEl('tr');
    const rh = this.rowPx(r);
    tr.style.height = rh + 'px';
    const th = htmlEl('th', 'ocs-rh', String(r));
    if (this.wb.format === 'jsd' && rh < 11) th.style.fontSize = Math.max(1, rh - 1) + 'px';   // 【追加 0.13321】行の番号の字で行が高くならないように
    if (r <= this.frozenR) { th.classList.add('ocs-fz'); th.style.top = this.fzTop.get(r) + 'px'; }
    tr.appendChild(th);
    const K = this.K;
    const sh = this.sh;
    for (const c of this.vc) {
      const key = K(r, c);
      const clip = this.clipAt.size ? this.clipAt.get(key) : undefined;   // 【追加 0.962】上端で切った結合
      if (!clip && this.isCovered(r, c)) continue;
      let merge = clip || this.mergeAt.get(key);
      if (merge && this.lastRow && merge.rl > this.lastRow) merge = { ...merge, rl: this.lastRow, rs: lowerIdx(this.vr, this.lastRow + 1) - lowerIdx(this.vr, merge.r0) };   // 【追加 0.962】
      const cell = merge ? this._cell(merge.m.r1, merge.m.c1) : this._cell(r, c);
      const s = merge ? this._xfIndex(merge.m.r1, merge.m.c1) : this._xfIndex(r, c);
      let xf = this.wb.xfs[s] || this.wb.xfs[0];
      const td = htmlEl('td', this._cls(s));
      // 【追加 0.14011】条件付き書式: 当たった性質をセルの書式に重ねる (結合は左上のセルで判定)
      const cf = this.cf?.(merge ? merge.m.r1 : r, merge ? merge.m.c1 : c) || null;
      if (cf) xf = this._cfApply(td, xf, cf);
      let hPx = rh, wPx = this.colPx(c);
      let rightC = c, bottomR = r;
      if (merge) {
        if (merge.rs > 1) td.rowSpan = merge.rs;
        if (merge.cs > 1) td.colSpan = merge.cs;
        hPx = this.rowTop[merge.rl] + this.rowPx(merge.rl) - this.rowTop[merge.r0];
        wPx = this.colLeft[merge.cl] + this.colPx(merge.cl) - this.colLeft[merge.c0];
        rightC = merge.cl;
        bottomR = merge.rl;
      }
      // 罫線 (右と下。左端の列・先頭の行だけは左と上も)
      const b = xf.border;
      const nc = this.nextCol.get(rightC), nr = this.nextRow.get(bottomR);
      const rEdge = (merge ? this._xf(merge.r0, rightC).border : b);
      const re = (rEdge && rEdge.r) || (nc ? (this._xf(r, nc).border || {}).l : null);
      const bEdge = (merge ? this._xf(bottomR, merge.c0).border : b);
      const be = (bEdge && bEdge.b) || (nr ? (this._xf(nr, c).border || {}).t : null);
      if (re) td.style.borderRight = borderCss(re);
      else {
        const fc = xf.fill || (nc ? this._xf(r, nc).fill : null);
        if (fc) td.style.borderRightColor = fc;
      }
      if (be) td.style.borderBottom = borderCss(be);
      else {
        const fc = xf.fill || (nr ? this._xf(nr, c).fill : null);
        if (fc) td.style.borderBottomColor = fc;
      }
      if (b?.l && c === this.vc[0]) td.style.borderLeft = borderCss(b.l);
      if (b?.t && r === this.vr[0]) td.style.borderTop = borderCss(b.t);
      if (b?.up || b?.down) td.style.backgroundImage = diagonalCss(b.up, b.down);   // 【追加 0.3483】斜線
      edgeArtCss(td, [c === this.vc[0] ? b?.l : null, re, r === this.vr[0] ? b?.t : null, be]);   // 【追加 0.18191】
      // 固定
      const fzr = r <= this.frozenR, fzc = c <= this.frozenC;
      if (fzr || fzc) {
        td.classList.add('ocs-fzc');
        if (fzr) td.style.top = this.fzTop.get(r) + 'px';
        if (fzc) td.style.left = this.fzLeft.get(c) + 'px';
        if (fzr && fzc) td.style.zIndex = '3';
      }
      if (cell && cell.v !== null && cell.v !== '') this._content(td, cell, xf, r, c, hPx, wPx, merge, sh);
      if (cf) this._cfMarks(td, cf, hPx);
      if (cell?.f) td.title = '=' + cell.f.replace(/^=/, '');   // 【追加 0.614】数式 (ods)。xlsx・xls は数式を持たない
      // 【追加 0.3534】セルのメモ: 右上の赤い三角と、上に置くと出る文字 (作者: 本文)
      const note = sh.notes?.get(r + ',' + c);
      if (note) {
        td.classList.add('ocs-note');
        // Excel は本文の頭に「作者:」を入れて保存するので、そのときは作者を重ねない
        const head = note.author && !note.text.startsWith(note.author + ':') ? note.author + ':\n' : '';
        td.title = (td.title ? td.title + '\n' : '') + head + note.text;
      }
      tr.appendChild(td);
    }
    return tr;
  }
  // セル 1 つの中身を書く。表示形式・揃え・折り返し・縮小・回転・字下げ・データバーとアイコン・リンクを当てる
  _content(td: HTMLElement, cell: XlCell, xf: XlXf, r: number, c: number, hPx: number, wPx: number, merge: SvMerge | undefined, sh: XlSheet) {
    const al: Partial<XlAlign> = xf.align || {};
    let txt = '', color = null;
    const fmt = xf.fmt || 'General';
    if (cell.t === 's') {
      txt = String(cell.v);
      if (fmt !== 'General' && fmt !== '@') { const o = safeFormat(txt, fmt); txt = o.text; color = o.color; }
    } else if (cell.t === 'b') txt = cell.v ? 'TRUE' : 'FALSE';
    else if (cell.t === 'e') txt = String(cell.v);
    else if (typeof cell.v === 'number') {
      if (cell.v === 0 && !sh.showZeros) return;
      const chars = Math.floor(wPx / this.mdw);
      const o = safeFormat(cell.v, fmt, { date1904: this.wb.date1904, width: this.wb.format === 'xls' && fmt === 'General' ? xlsGeneralWidth(cell.v, chars) : chars });
      txt = o.text;
      color = o.color;
      if (this.wb.fitGeneral && fmt === 'General') txt = fitNumber(cell.v, txt, Math.floor(wPx / this.mdw) - 1);   // 【追加 0.11991】
      // 【追加 0.13091】Excel: 数や日付が列の幅を超えて桁が切れるときは ### (左の桁が切れて別の数に見えないように)。
      // 縮小・折り返し・回転・選択範囲内で中央は対象外。標準の形式は整数だけ (小数は Excel では桁を減らして出るので、そのまま)
      else if ((this.wb.format === 'xlsx' || this.wb.format === 'xls') && txt && (fmt !== 'General' || Number.isInteger(cell.v))
        && !al.shrink && !al.wrap && !al.rot && !['centerContinuous', 'justify', 'distributed'].includes(al.h || '') && !['justify', 'distributed'].includes(al.v || '')) {
        const f = xf.font, font = (f?.i ? 'italic ' : '') + (f?.b ? 'bold ' : '') + (f?.sz || this.wb.defaultFont.sz) + 'pt ' + fontStack([f?.name || this.wb.defaultFont.name]);
        if ((textWidthPx(txt.trimStart(), font) ?? 0) > wPx - 2) { td.title = txt.trim(); txt = '#'.repeat(Math.max(1, Math.floor(wPx / this.mdw) - 1)); }
      }
      // 【追加 0.12641】Lotus 1-2-3: 表示形式のある数が列に入らないときは ### (左の桁が切れて別の数に見えないように)
      else if (this.wb.format === 'lotus' && fmt !== 'General' && txt) {
        const f = xf.font, font = (f?.i ? 'italic ' : '') + (f?.b ? 'bold ' : '') + (f?.sz || this.wb.defaultFont.sz) + 'pt ' + fontStack([f?.name || this.wb.defaultFont.name]);
        if ((textWidthPx(txt, font) ?? 0) > wPx - 4) txt = '#'.repeat(Math.max(1, Math.floor(wPx / this.mdw) - 1));
      }
    } else txt = String(cell.v);
    let ha = al.h || 'general';
    if (ha === 'general') ha = cell.t === 's' ? 'left' : (cell.t === 'b' || cell.t === 'e' ? 'center' : 'right');
    if (ha === 'centerContinuous') ha = 'center';
    if (ha === 'fill') ha = 'left';
    const va = al.v || (merge && this.wb.format === 'jsd' ? 'center' : 'bottom');   // 【変更 0.13321】三四郎の結合したセルは縦の中央
    // 【変更 0.14351】三四郎の均等割付は折り返さない (幅より長い字は左から 1 行で出す)
    const wrap = !!al.wrap || ha === 'justify' || (ha === 'distributed' && this.wb.format !== 'jsd') || va === 'justify' || va === 'distributed';
    const div = htmlEl('div', 'cv');
    // 【変更 0.13321】三四郎: 太い罫線の分だけ中身を低くして、行が決めた高さより高くならないようにする (高くなると、直線の位置が行とずれる)
    const bw = this.wb.format === 'jsd' ? Math.max(1, parseFloat(td.style.borderBottomWidth) || 1) + (parseFloat(td.style.borderTopWidth) || 0) : 1;
    div.style.height = Math.max(0, hPx - bw) + 'px';
    div.style.alignItems = va === 'top' ? 'flex-start' : (va === 'center' ? 'center' : (va === 'bottom' ? 'flex-end' : 'stretch'));
    div.style.justifyContent = ha === 'center' ? 'center' : (ha === 'right' ? 'flex-end' : 'flex-start');
    const span = htmlEl('span', wrap ? 'w' : null);
    // 【変更 0.781】セルごとのリンクが無ければ、広い範囲のリンク (linkRanges) から引く
    // 【変更 0.939】描く所でも safeUrl を通す (R-05。読み取りの側で通してあるが、Word の側と同じく二重に確かめる)
    // 【変更 0.3483】"#" で始まるものはブックの中へのリンク。押すとシートを切り替える出来事 (SHEET_LINK_EVENT) を出す (I4)
    const rawLink = sh.links.get(r + ',' + c) ?? (sh.linkRanges ? sh.linkRanges.find(g => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2)?.url : undefined);
    const inner = typeof rawLink === 'string' && rawLink.startsWith('#') ? rawLink.slice(1) : null;
    const link = inner === null ? safeUrl(rawLink) || undefined : undefined;
    const holder = link ? (() => { const a = htmlEl('a'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; span.appendChild(a); return a; })()
      : inner ? (() => {
        const a = htmlEl('a'); a.href = '#'; a.title = inner;
        a.addEventListener('click', ev => { ev.preventDefault(); a.dispatchEvent(new CustomEvent(SHEET_LINK_EVENT, { bubbles: true, detail: inner })); });
        span.appendChild(a); return a;
      })() : span;
    if (cell.rich && cell.t === 's' && txt === String(cell.v)) {
      for (const run of cell.rich) {
        const rs = htmlEl('span', null, run.text);
        const fo = run.font;
        if (fo) {
          if (fo.name || fo.nameEa) rs.style.fontFamily = fontStack([fo.name, fo.nameEa]);   // 【変更 0.3384】
          if (fo.sz) rs.style.fontSize = fo.sz + 'pt';
          rs.style.fontWeight = fo.b ? 'bold' : 'normal';
          rs.style.fontStyle = fo.i ? 'italic' : 'normal';
          const deco = [];
          if (fo.u) deco.push('underline');
          if (fo.strike) deco.push('line-through');
          rs.style.textDecoration = deco.length ? deco.join(' ') : 'none';
          if (fo.color) rs.style.color = fo.color;
          if (fo.va) { rs.style.verticalAlign = fo.va === 'superscript' ? 'super' : 'sub'; rs.style.fontSize = 'smaller'; }
        }
        holder.appendChild(rs);
      }
    } else holder.appendChild(document.createTextNode(txt));
    if (color) span.style.color = color;
    // 【追加 0.18001】字の横の伸び (三四郎の横倍角など)。折り返し・回転・縦書きでない 1 行だけ。寄せた側を動かさずに伸ばす
    // 【変更 0.14351】途中で見た目の変わる字は、どの区切りも同じ倍率ならその倍率 (空白だけの区切りは数えない)
    const marked = cell.rich?.filter(run => run.text.trim()) ?? [], same = marked.length && marked.every(run => run.font?.xs === marked[0]!.font?.xs);
    const xs = same ? marked[0]!.font?.xs : xf.font?.xs;
    if (xs && !wrap && !al.rot) Object.assign(span.style, { display: 'inline-block', transform: 'scaleX(' + xs.toFixed(3) + ')', transformOrigin: (ha === 'center' || ha === 'right' ? ha : 'left') + ' center' });
    if (wrap) span.style.textAlign = ha === 'justify' || ha === 'distributed' ? 'justify' : ha;
    // 【追加 0.3483】均等割り付け (distributed) は最後の行も両端にそろえ、字の間も空ける (Excel と同じ。0.3482 までは
    //   1 行の文字が左に寄った。OOXML を OSS と比べた結果_20261212 の E8)
    if (ha === 'distributed') { span.style.textAlignLast = 'justify'; span.style.setProperty('text-justify', 'inter-character'); span.style.width = '100%'; }
    if (ha === 'distributed' && this.wb.format === 'jsd' && !wrap) { span.style.whiteSpace = 'pre'; div.style.justifyContent = 'flex-start'; }
    // 【追加 0.3483】縮小して全体を表示 (shrinkToFit): 折り返さない 1 行の文字がセルの幅を超えれば、字を小さくする (E7)
    if (al.shrink && !wrap && !(al.rot) && txt && !(cell.rich && cell.t === 's')) {
      const f = xf.font, ptSz = f?.sz || this.wb.defaultFont?.sz || 11;
      const fam = fontStack([f?.name || this.wb.defaultFont?.name || 'ＭＳ Ｐゴシック']);
      const tw = textWidthPx(txt, (f?.i ? 'italic ' : '') + (f?.b ? 'bold ' : '') + ptSz + 'pt ' + fam);
      const room = wPx - 4 - (al.indent ? Math.round(al.indent * this.mdw * 1.3) : 0);
      if (tw && room > 0 && tw > room) span.style.fontSize = Math.max(1, Math.floor(ptSz * room / tw * 10) / 10) + 'pt';
    }
    if (al.indent) {
      const ip = Math.round(al.indent * this.mdw * 1.3);
      if (ha === 'right') span.style.paddingRight = ip + 'px'; else span.style.paddingLeft = ip + 'px';
    }
    // 【追加 0.14491】三四郎: セルの行間と、内側の左・上の余白
    if (al.lh) span.style.lineHeight = String(+(1 + al.lh / 100).toFixed(2));
    if (al.padL) span.style.paddingLeft = (al.padL * 96 / 2540).toFixed(2) + 'px';
    if (al.padT) span.style.paddingTop = (al.padT * 96 / 2540).toFixed(2) + 'px';
    // 文字の向き
    const rot = al.rot || 0;
    if (rot === 255) {
      span.style.writingMode = 'vertical-rl'; span.style.textOrientation = 'upright';
      // 【追加 0.13351】三四郎の均等の縦の寄せ: 字を上の端と下の端まで広げる
      if (va === 'distributed' && this.wb.format === 'jsd') { span.style.height = '100%'; span.style.textAlignLast = 'justify'; }
    }
    else if (rot > 0 && rot <= 180) {
      const deg = rot <= 90 ? -rot : rot - 90;
      span.style.transform = 'rotate(' + deg + 'deg)';
      span.style.whiteSpace = 'nowrap';
    }
    // 【追加 0.1139】選択範囲内で中央 (centerContinuous): 右に続く空のセルのうち、同じく「選択範囲内で中央」のものまでを
    // 1 つの幅として、その真ん中に置く (折り返す文字はその幅で折り返す)。0.1138 までは、そのセルの中の中央にした
    let across = 0;
    const spanning = !!al.across && cell.t === 's' && !!txt;   // 1-2-3 の「列にまたがる寄せ」(寄せは左・中央・右のまま)
    if (al.span && cell.t === 's' && txt && !merge && rot !== 255) {
      // 【追加 0.14351】三四郎の列をまたぐ指定: 右に続く決まった数の列までを 1 つの幅にする (値や結合のあるセルの手前まで)
      let cc = c;
      for (let k = 0; k < al.span; k++) {
        const vi = this.vcIdx.get(cc);
        if (vi === undefined) break;
        cc = this.vc[vi + 1];
        if (!cc || !this._empty(r, cc) || this.isCovered(r, cc) || this.mergeAt.has(this.K(r, cc))) break;
        across += this.colPx(cc);
      }
      if (across) {
        td.classList.add('ov');
        div.style.width = (wPx + across) + 'px';
      }
    } else if ((al.h === 'centerContinuous' || spanning) && !merge && rot !== 255) {
      let cc = c;
      for (let k = 0; k < 256; k++) {
        const vi = this.vcIdx.get(cc);
        if (vi === undefined) break;
        cc = this.vc[vi + 1];
        if (!cc || !this._empty(r, cc) || this.isCovered(r, cc) || this.mergeAt.has(this.K(r, cc))) break;
        const x = this._xf(r, cc);
        if (!x.align || (spanning ? !x.align.across : x.align.h !== 'centerContinuous')) break;
        across += this.colPx(cc);
      }
      if (across) {
        td.classList.add('ov');
        div.style.width = (wPx + across) + 'px';
      }
    }
    // 【追加 0.14491】三四郎は、折り返しの指定の無いセルの数や日付も折り返さず、左寄せなら文字と同じように空いた右へはみ出す
    const jsdNumber = this.wb.format === 'jsd' && typeof cell.v === 'number' && !wrap && !rot;
    if (jsdNumber) span.style.whiteSpace = 'nowrap';
    // 折り返さない文字は、空いている隣のセルへはみ出す (Excel と同じ)
    if (!across && !wrap && (!merge || this.wb.format === 'jsd') && (cell.t === 's' || jsdNumber && ha === 'left') && !rot) {   // 【変更 0.13321】三四郎は結合したセルもはみ出す
      const avail = (dir: number) => {   // dir の側に続く空きのセルの幅の合計
        let w = 0, cc = merge && dir > 0 ? merge.cl : c;
        for (let k = 0; k < 64; k++) {
          const vi = this.vcIdx.get(cc);
          if (vi === undefined) break;
          cc = this.vc[vi + dir];
          if (!cc || !this._empty(r, cc) || this.isCovered(r, cc) || this.mergeAt.has(this.K(r, cc))) break;
          w += this.colPx(cc);
        }
        return w;
      };
      let left = 0, right = 0, cutL = 0, cutR = 0;
      if (ha === 'left') right = avail(1);
      else if (ha === 'right') left = avail(-1);
      else if (ha === 'center') {
        const l = avail(-1), rr = avail(1);
        // 【追加 0.12661】Lotus 1-2-3: 中央寄せの長い文字は、片側がふさがっていても、空いた側へはみ出す (位置はセルの中央のまま)
        const m = this.wb.format === 'lotus' ? Math.max(l, rr) : Math.min(l, rr);
        left = m; right = m;
        if (m > l) cutL = m - l;
        if (m > rr) cutR = m - rr;
      }
      if (left || right) {
        td.classList.add('ov');
        div.style.width = (wPx + left + right) + 'px';
        if (left) div.style.marginLeft = (-left) + 'px';
        if (cutL || cutR) div.style.clipPath = 'inset(0 ' + cutR + 'px 0 ' + cutL + 'px)';
      }
    }
    div.appendChild(span);
    td.appendChild(div);
  }
  // シートの図・グラフ・図形を、つないだセルの位置から px にして重ねる
  async _placeDrawings() {
    const sh = this.sh;
    if (!sh.drawings.length) return;
    const colX = (c0: number, off: number, frac?: number) => {   // 列と列の中のずれを、横の位置に
      const c = c0 + 1;
      const base = c <= this.maxC + 1 ? this.colLeft[c] : this.colLeft[this.maxC + 1] + (c - this.maxC - 1) * 64;
      const w = this.colPx(c);
      return base + (frac !== undefined ? frac * (w || 0) : Math.min(off / EMU_PER_PX, w || 0));
    };
    const rowY = (r0: number, off: number, frac?: number) => {   // 行と行の中のずれを、縦の位置に
      const r = r0 + 1;
      const base = r <= this.maxR + 1 ? this.rowTop[r] : this.rowTop[this.maxR + 1] + (r - this.maxR - 1) * 20;
      const hh = this.rowPx(r);
      return base + (frac !== undefined ? frac * (hh || 0) : Math.min(off / EMU_PER_PX, hh || 0));
    };
    const df: Partial<XlWorkbook['defaultFont']> = this.wb.defaultFont || {};
    for (const d of sh.drawings) {
      if (this.dead) return;
      if (d.line) {   // 【追加 0.13301】直線 (三四郎)。点は列・行の境目と、その半分
        const at = ([c, r, hx, hy]: XlLine['a']) => ({ x: colX(c, 0) + (hx ? (this.colPx(c + 1) || 0) / 2 : 0), y: rowY(r, 0) + (hy ? (this.rowPx(r + 1) || 0) / 2 : 0) });
        this.draw.appendChild(lineSvg(at(d.line.a), at(d.line.b), d.line));
        continue;
      }
      let box;
      if (d.kind === 'absoluteAnchor' && d.pos && d.ext) {
        box = { x: this.rhW + d.pos.x / EMU_PER_PX, y: this.hdrH + d.pos.y / EMU_PER_PX, w: d.ext.cx / EMU_PER_PX, h: d.ext.cy / EMU_PER_PX };
      } else if (d.from) {
        const x1 = colX(d.from.c, d.from.cOff, d.from.cFrac), y1 = rowY(d.from.r, d.from.rOff, d.from.rFrac);
        if (d.kind === 'twoCellAnchor' && d.to) box = { x: x1, y: y1, w: colX(d.to.c, d.to.cOff, d.to.cFrac) - x1, h: rowY(d.to.r, d.to.rOff, d.to.rFrac) - y1 };
        else if (d.ext) box = { x: x1, y: y1, w: d.ext.cx / EMU_PER_PX, h: d.ext.cy / EMU_PER_PX };
      }
      if (d.diag && box) {   // 1-2-3 の直線 (幅か高さが 0 の横線・縦線もある)
        const [x0, y0, x1, y1] = d.diag.ends || (d.diag.up ? [0, 1, 1, 0] : [0, 0, 1, 1]), at = (x: number, y: number) => ({ x: box.x + box.w * x, y: box.y + box.h * y });
        const pts = d.diag.pts || [[x0!, y0!], [x1!, y1!]], arrow = d.diag.arrow || 0;
        // 折れ線は区切りごとの直線。矢じりは始めと終わりの区切りだけ
        for (let i = 1; i < pts.length; i++) this.draw.appendChild(lineSvg(at(...pts[i - 1]!), at(...pts[i]!), d.diag, (i === 1 ? arrow & 1 : 0) | (i === pts.length - 1 ? arrow & 2 : 0)));
        continue;
      }
      if (!box || box.w <= 0 || box.h <= 0) continue;
      const layer = d.behind && this.back || this.draw;
      if (d.text !== undefined) {   // 【追加 0.13541】文字の枠
        const e = htmlEl('div', 'oc-shape ocs-text', d.text);
        e.style.cssText = 'left:' + box.x + 'px;top:' + box.y + 'px;width:' + box.w + 'px;height:' + box.h + 'px';
        if (d.box) {   // 【追加 0.13541】塗りは指定があるときだけ。字の色・大きさ・書体も指定に合わせる
          const t = d.box;
          e.classList.add('ocs-tbox');
          Object.assign(e.style, { background: t.fill || '', color: t.color || '#000000', fontSize: t.sz ? t.sz + 'pt' : '', fontWeight: t.b ? 'bold' : '', fontStyle: t.i ? 'italic' : '', fontFamily: t.font ? JSON.stringify(t.font) + ', sans-serif' : '' });
          if (t.pad) {   // 【追加 0.13871】指定のある枠は、その余白にする (0.01 mm → px)。指定の無い枠はこれまでどおり
            const [top, bottom, left, right] = t.pad.map(v => +(v * 96 / 2540).toFixed(2));
            Object.assign(e.style, { padding: top + 'px ' + right + 'px ' + bottom + 'px ' + left + 'px', boxSizing: 'border-box' });
          }
          if (t.border) Object.assign(e.style, { border: t.border, boxSizing: 'border-box' });
          if (t.radius) e.style.borderRadius = t.radius;
          // 2 行が入らない高さの枠で折り返すと、字が枠の外に落ちる (全角の数字 2 字が 1 字ずつに割れる)。行は改行の所だけで分ける
          if (t.oneLine && (d.text?.includes('\n') || box.h < 2 * 1.2 * (t.sz ? t.sz * 96 / 72 : 11))) e.style.whiteSpace = 'pre';
          if (t.center) Object.assign(e.style, { display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' });
          // 【追加 0.14351】行の送りと、途中で見た目の変わる字 (三四郎の文字の枠)
          const lineOf = typeof t.line === 'object' ? 'calc(1em + ' + t.line.add.toFixed(2) + 'px)' : t.line;
          if (lineOf) e.style.lineHeight = lineOf;
          // 【追加 0.14431】三四郎の文字の枠: 画面の字の幅が画素に丸められて広くなると、行が増えて枠からはみ出す。
          // 丸めない幅で組むように指定し、それでも漢字 1 字が字の大きさより広い時は、その分だけ字の送りを詰める
          if (this.wb.format === 'jsd') {
            e.style.textRendering = 'geometricPrecision';
            e.style.letterSpacing = kanjiTighten(t.sz || this.wb.defaultFont.sz!, !!t.b, t.font);
          }
          if (t.runs) e.replaceChildren(...t.runs.map(run => {
            const s = htmlEl('span', null, run.text);
            Object.assign(s.style, { fontSize: run.sz ? run.sz + 'pt' : '', fontWeight: run.b ? 'bold' : 'normal', fontStyle: run.i ? 'italic' : 'normal', color: run.color || '', fontFamily: run.font ? JSON.stringify(run.font) + ', sans-serif' : '', lineHeight: typeof t.line === 'object' ? lineOf! : '' });
            // 【追加 0.14491】字の送りは段ごとに、その段の字の大きさ・太さ・書体で測る (枠の値を引き継ぐと、大きさの違う段で行が増える)
            if (this.wb.format === 'jsd') s.style.letterSpacing = kanjiTighten(run.sz || t.sz || this.wb.defaultFont.sz!, !!run.b, run.font || t.font) || 'normal';
            return s;
          }));
        }
        if (d.button) e.classList.add('ocs-btn');   // 【追加 0.18001】
        layer.appendChild(e);
        continue;
      }
      if (d.chart) { layer.appendChild(picBox({ url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(chartSvg(d.chart, Math.max(1, Math.round(box.w)), Math.max(1, Math.round(box.h)))), kind: 'svg' }, box)); continue; }
      if (d.pic) { layer.appendChild(picBox(d.pic, box)); continue; }   // 【追加 0.614】画像そのもの (ods)
      try {
        if (d.tree === undefined || !d.ctx) continue;
        // 【変更 0.10672】図は部品が読んだ要素の木の字 (0.10671 までは要素を Dml.render に)
        const el = await Dml.renderTree(d.tree, box, Object.assign({ defaultSz: 11, defaultFont: df.name }, d.ctx));
        if (el && !this.dead) this.draw.appendChild(el);
      } catch { /* 1 つの図が壊れていても他は描く */ }
    }
  }
}
