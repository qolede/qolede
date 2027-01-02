import { fontStack } from '../common/prelude';
import { JtdAdvance } from './advance';   // 【追加 0.12111】
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import type { JtdBlock, JtdBox, JtdImage, JtdToken, JtdVector } from './entry';
import type { JtdxLine, JtdxBlock, JtdxBlocks, JtdxPara, JtdxTable, JtdxFeed, JtdxIndent, JtdxPageSetup, JtdxRow, JtdxCell, JtdxCharStyle, JtdxRun, JtdxTextBox, JtdxBackground } from './jtdx';
import { flowTextBoxes } from './box-flow';   // 【追加 0.18231】
import { clipText } from '../../common/text/clip';   // 【追加 0.1971】
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9
// 【追加 0.3541】数の並びの最大 (少なくとも init、さらに 1 以上)。Math.max(...並び) は要素が十数万で例外になるので 1 つずつ比べる
const maxOf = (xs: number[], init: number) => { let m = Math.max(init, 1); for (const x of xs) if (x > m) m = x; return m; };
// 【追加 0.314】型。readJtd (jtd-read) の結果
export interface JtdModel {
  blocks: JtdBlock[]; boxes: JtdBox[]; images: JtdImage[]; vectors: JtdVector[];
  snapTexts?: { n: number; texts: { s: string; font: string | null }[] }[]; warnings: string[]; stats: any;   // snapTexts は読めなかったシートには無い (0.327)
  formatted: { lines?: JtdxLine[]; blocks: JtdxBlocks; page: JtdxPageSetup | null; sheets?: Map<number, JtdxPageSetup>; fonts: Map<number, string>; textBoxes?: JtdxTextBox[]; fixedFrames?: number[]; textFrames?: number[]; wrapFrames?: number[]; rightFrames?: number[]; overFrames?: number[]; bandFrames?: number[]; centerFrames?: number[]; bodyFrames?: number[]; fitFrames?: number[]; frameOrder?: [number, number, number?][]; inlineFrames?: [number, number, number][]; figures?: Map<number, JtdVector>; oldRows?: boolean; oldFigs?: boolean; background?: JtdxBackground | null; footnotes?: { marker: string; blocks: JtdxBlocks }[]; docByCount?: boolean } | null; anchors: JtdToken[];   // 【変更 0.1020】textBoxes: 文字枠、fixedFrames: 用紙に固定した枠の番号
}
/* 画像の URL の控え (文書を閉じるときに片付ける)。of: 画像 → URL、closed: 閉じた印 */
export type JtdUrls = string[] & { of?: Map<object, string>; closed?: boolean };
/* 組んでいる用紙 1 枚 */
interface JtdPage { el: HTMLElement; body: HTMLElement; cols: HTMLElement[] | null; ci: number; h0: number; n: number; style?: number; base?: HTMLElement; outer?: { cols: HTMLElement[]; ci: number } /* 【追加 0.18161】区間の段組を開いている間の、上下 2 段の段 */; }   // 【追加 0.12211】style: 用紙のスタイルの番号
/* 罫線を引く行 (要素に罫線の情報と格子の単位を持たせる) */
interface JtdRuledEl extends HTMLElement { _jtdRow?: JtdxRow; _jtdUnit?: number; }
/* 【追加 0.12801】2 点を結ぶ線の端になる行。_jtdEnds: 本文の段落・表の行に付ける [線の番号, 0 始点・1 終点] */
type JtdEnds = { _jtdEnds?: [number, number][] };
interface JtdCellEl extends HTMLTableCellElement { _jtdCell?: JtdxCell; }   // 【追加 0.1026】縦の結合に使う
// A4 縦 (96dpi で 794 × 1123 px、上下 25mm・左右 20mm の余白) の用紙に段落と表を流し込む。
// 用紙からはみ出した段落・表の行は次の用紙へ送る (1 段落が 1 枚より長いときは、その用紙が縦に伸びる)。
// 【追加 0.257】画像・図形の高さの上限。用紙の中の高さ 935px (1123 − 94 × 2) から、一緒に次の用紙へ送られる見出し
// (「文書の中の画像」・説明・「画像 1 (…)」の 3 行、計 110px ほど) と余白を引いた値。
// 0.256 は幅だけで縮めたので、縦長の画像で用紙が伸びた (Claude のコードレビュー_0256 の C1)
const JTD_MAX_H = 760;
// 【追加 0.260】書式付きで読めたのに /DocumentViewStyles が無い・読めないときの用紙 (一太郎の既定値。jtd_ezpz.js と同じ)
const JTD_PAGE = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5 };
// 【追加 0.6901】字送りを詰める割合。0.6550 までは 1% 詰めていた (端数の丸めで、1 行の字数ちょうどの行が折り返さないため) が、一太郎ビューアの
// PDF と 40 文書で比べると、Qolédé の字送りが 31 文書で狭く (中央値 1.4%)、行の終わりで 1〜5 mm ずれていた。丸めの分だけ (0.1%) 詰める
const FIT_PITCH = 0.999;
const SIDE_ROOM_BAND = 98;   // 【追加 0.12571】語 25 に 4 のある絵は、横がこれ (mm) 以上空いていれば文字が横に並ぶ (一太郎の PDF のある 140 文書で、45・98・並ばせない の 3 通りを測って決めた)
// 【追加 0.18331】書体の指定が無い字を表示する書体 (30-viewers.css の .ofd-page と同じ)。字の幅はこの書体で測る
const PAGE_FONT = '"Yu Mincho", "游明朝", "MS Mincho", serif';
const LOGO_MAX_MM = 15, LOGO_GAP_MM = 2;   // 【追加 0.18231】重なる字だけを送る絵の幅と高さの上限 (【変更 0.18271】45 → 15。小さい写真や図まで送っていた) と、絵の左右のあき (語 20 = 200)
const SIDE_ROOM = 45;   // 【追加 0.12421】絵の横がこれ (mm) 以上空いていれば、文字は絵をよけて横に並ぶ (一太郎の PDF 503 件で数えた)
/* 【追加 0.12121】古い一太郎の下線の線種 (罫線と同じ番号) を CSS の線の形に。4〜6・9〜11 破線、7 二重線、8・15 点線、12〜14 波線、3・6・15 は太く */
function oldLine(el: HTMLElement, kind: number) {
  const shape = kind === 7 ? 'double' : kind === 8 || kind === 15 ? 'dotted' : kind >= 12 && kind <= 14 ? 'wavy' : (kind >= 4 && kind <= 6) || (kind >= 9 && kind <= 11) ? 'dashed' : '';
  if (shape) el.style.textDecorationStyle = shape;
  if (kind === 3 || kind === 6 || kind === 13 || kind === 15) el.style.textDecorationThickness = '3px';   // 【変更 0.12301】13 は太い波線
}
/* 【追加 0.12751】新しい一太郎の下線・取り消し線の線の種類 (id 13 の下の 4 ビットが下線、ビット 8〜11 が取り消し線)。
   下線: 1 実線、2 太線、4 点線、6 太い点線、7 二重線、12 波線、13 太い波線、14 二重の波線 (CSS では波線)。
   取り消し線: 1・4・8 実線、2・3 太線、7 二重線。ほかの番号は見つかっていないので実線 */
function lineKind(el: HTMLElement, kind: number) {
  const shape = kind === 7 ? 'double' : kind === 4 || kind === 6 ? 'dotted' : kind >= 12 && kind <= 14 ? 'wavy' : '';
  if (shape) el.style.textDecorationStyle = shape;
  if (kind === 2 || kind === 3 || kind === 6 || kind === 13) el.style.textDecorationThickness = '2px';
}
const GRID_FILL = 0.79;   // 【追加 0.12311】行取りで 1 行に入る字の大きさ (行送りに対する割合)
const GAPS = /[^\x00-\xff　｡-ﾟ、。，．・：；！？（）［］｛｝「」『』【】〔〕〈〉《》]/;   // 【追加 0.12221】欧文の書体の英数字との間をあける字
/** 【追加 0.14521】表の行の行間の半分 (px)。行の最初の段落の、行の高さと字の大きさの差の半分。行の高さが決まっていなければ 0 */
export function rowLift(el: Element): number {
  const cs = getComputedStyle(el.nodeName === 'P' ? el : el.querySelector('p') || el);
  const half = (parseFloat(cs.lineHeight) - parseFloat(cs.fontSize)) / 2;
  return half > 0 ? half : 0;
}
/** 【追加 0.18171】矢印 (塗らない V 形、片側 30 度) の道。先端 (x, y) と、線のもう一方の端 (fx, fy)、腕の長さ len */
export function arrowPath(x: number, y: number, fx: number, fy: number, len: number): string {
  const a = Math.atan2(fy - y, fx - x), f = (v: number) => v.toFixed(2), arm = (d: number) => f(x + len * Math.cos(a + d)) + ' ' + f(y + len * Math.sin(a + d));
  return 'M' + arm(Math.PI / 6) + 'L' + f(x) + ' ' + f(y) + 'L' + arm(-Math.PI / 6);
}
/** 【追加 0.18121】2 点を結ぶ線の型 2 の道。dir: 0「(」・2「)」(縦向き)、1 上向き・3 下向き (横向き)。form 0 は角の丸いかぎ、ほかは中かっこ。
 *  直線の部分は始点と終点を結ぶ位置で、両端は開く側へ半径 r だけ曲げ、中かっこの突き出しは反対の側へ r だけ出る。tip は突き出しの位置 (無ければ中央) */
export function bracketPath(dir: number, form: number, x1: number, y1: number, x2: number, y2: number, r: number, tip?: number): string {
  const tall = dir === 0 || dir === 2, from = tall ? Math.min(y1, y2) : x1, to = tall ? Math.max(y1, y2) : x2, line = tall ? x1 : y1;
  const open = dir === 0 || dir === 3 ? (tall ? 1 : -1) : (tall ? -1 : 1);   // 開く側 (縦向きは右が +、横向きは下が +)
  const q = Math.max(0, Math.min(r, (to - from) / (form ? 4 : 2))), f = (v: number) => v.toFixed(2);
  const P = (along: number, side: number) => tall ? f(line + side) + ' ' + f(along) : f(along) + ' ' + f(line + side);
  let d = 'M' + P(from, open * q) + 'Q' + P(from, 0) + ' ' + P(from + q, 0);
  if (form) {
    const m = Math.max(from + 2 * q, Math.min(to - 2 * q, tip ?? (from + to) / 2));
    d += 'L' + P(m - q, 0) + 'Q' + P(m, 0) + ' ' + P(m, -open * q) + 'Q' + P(m, 0) + ' ' + P(m + q, 0);
  }
  return d + 'L' + P(to - q, 0) + 'Q' + P(to, 0) + ' ' + P(to, open * q);
}
/** 【追加 0.18091】入れ子の四角で変わる塗り。【変更 0.18091】中心は枠の左上の角 (位置 0) で、右の辺と下の辺 (位置 1) へ向かう。2 つの三角形を直線のグラデーションで塗った SVG を背景にする */
export function squareGradient(fill: [number, string][]): string {
  const stops = fill.map(([p, c]) => '<stop offset="' + p + '" stop-color="' + c + '"/>').join('');
  const sides = [['0,0 100,0 100,100', 100, 0], ['0,0 100,100 0,100', 0, 100]] as const;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">' + sides.map(([pts, x, y], i) =>
    '<linearGradient id="g' + i + '" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + x + '" y2="' + y + '">' + stops + '</linearGradient>'
    + '<polygon points="' + pts + '" fill="url(#g' + i + ')" stroke="url(#g' + i + ')" stroke-width="0.3"/>').join('') + '</svg>';
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") 0 0 / 100% 100% no-repeat';
}
const DOT = 'radial-gradient(circle, #444 0.5px, transparent 0.9px)';   // 【追加 0.12151】網掛けの点 1 つ
/* 【追加 0.12151】古い一太郎の網掛け。黒い点と斜線の模様を字の後ろに敷く (1 ごくまばらな点・2 まばらな点・3 細かい点・5 左上から右下への斜線。一太郎ビューアの表示に合わせた。ほかの番号は見つかっていない) */
const OLD_TONES: Record<number, [string, string]> = {
  1: [DOT, '6px 6px'], 2: [DOT, '4px 4px'], 3: [DOT, '2.5px 2.5px'], 5: ['linear-gradient(to top right, transparent 42%, #444 44%, #444 56%, transparent 58%)', '6px 6px']
};
const VARIED = /^["']?(ＭＳ\s?Ｐ|ＭＳ\s?ＵＩ|ＭＳ\s?UI|MS\s?P|MS\s?UI|HGP|HGS|ＨＧＰ|ＨＧＳ)/;   // 【追加 0.12211】字ごとに幅の違う書体の名前の頭
const UPRIGHT = /[（）〔〕［］｛｝〈〉《》「」『』【】ー―－‐～…‥｜＝]/;   // 【追加 0.12151】縦書きで向きの変わる字
/* 【追加 0.12151】古い一太郎の取消線・囲み・縦書き用の字形・網掛けを付ける */
function oldFace(el: HTMLElement, { strike, box, upright, tone }: NonNullable<JtdxCharStyle['old']>) {
  if (box) el.style.outline = '1px solid';   // 字の幅を変えない線
  if (upright) for (const n of [...el.childNodes]) {   // かっこと長い棒を 90 度回す (CSS の "vert" は横書きでは効かない)。タブなどの箱はそのまま
    if (n.nodeType === 3) n.replaceWith(...[...(n.textContent || '')].map(c => {
      if (!UPRIGHT.test(c)) return document.createTextNode(c);
      const q = htmlEl('span');
      q.textContent = c; q.style.display = 'inline-block'; q.style.transform = 'rotate(90deg)'; q.style.transformOrigin = '0.5em 50%';
      return q;
    }));
  }
  if (strike) { const s = htmlEl('s'); s.append(...el.childNodes); el.append(s); }
  const t = OLD_TONES[tone];
  if (t) { el.style.backgroundImage = t[0]; el.style.backgroundSize = t[1]; el.style.printColorAdjust = 'exact'; }
}
// 【追加 0.18231】大きい字が全角 1 字ぶんまで (【変更 0.18271】半角 2 字を含む) の欄を右へ送る量 (px)。unit: 本文の目盛り 1 つの幅 (px)、bodyPt: 本文の字の大きさ (0 は対象外)
export function bigTickShift(p: JtdxPara, c: { left: number; right: number }, bodyPt: number, unit: number): number {
  if (!bodyPt || c.right - c.left > 4) return 0;
  const seen = p.runs.filter(r => /\S/.test(r.text));
  const wide = [...seen.map(r => r.text).join('').trim()].reduce((n, ch) => n + (ch <= '\u00ff' || (ch >= '\uff61' && ch <= '\uff9f') ? 1 : 2), 0);
  const size = seen[0]?.style?.sizePt || 0;
  if (!seen.length || wide > 2 || seen.some(r => r.style?.sizePt !== size) || size < bodyPt * 1.5) return 0;
  return Math.max(0, c.left * (size * 25.4 / 72 / 4 * 96 / 25.4 - unit));
}
// 【追加 0.18231】絵 img と重なる行は、重なる最初の字の前に空きを入れて「絵の右端 + あき」へ送る。空白は数えたまま、段落は寄せない
export function clearLogo(img: HTMLImageElement, gap: number) {
  const page = img.parentElement, ir = img.getBoundingClientRect();
  if (!page || !(ir.width > 0)) return;
  const scale = ir.width / (parseFloat(img.style.width) || ir.width);
  const L = ir.left - gap * scale, R = ir.right + gap * scale;
  const rg = document.createRange();
  for (const p of page.querySelectorAll<HTMLElement>('.ofd-p')) {
    if (p.closest('.jtd-tbox')) continue;   // 【追加 0.18271】文字枠の中の字は送らない
    const pr = p.getBoundingClientRect();
    if (pr.bottom <= ir.top || pr.top >= ir.bottom) continue;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    const done = new Set<number>();   // 送った行 (字の上端)
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (let node of nodes) {
      for (let at = 0; at < node.length;) {
        const len = node.data.codePointAt(at)! > 0xffff ? 2 : 1;
        if (!/[\s\u200b]/.test(node.data.slice(at, at + len))) {
          rg.setStart(node, at); rg.setEnd(node, at + len);
          const r = rg.getBoundingClientRect(), mid = (r.top + r.bottom) / 2, line = Math.round(r.top);
          if (mid > ir.top && mid < ir.bottom && r.right > L && r.left < R && !done.has(line)) {
            done.add(line);
            const sp = htmlEl('span', 'jtd-logo-gap');
            sp.style.display = 'inline-block';
            sp.style.width = ((R - r.left) / scale).toFixed(1) + 'px';
            const rest = at ? node.splitText(at) : node;
            rest.before(sp);
            node = rest; at = 0;
          }
        }
        at += len;
      }
    }
  }
}
export async function renderJtd(model: JtdModel, host: HTMLElement, stale: (() => boolean) | null | undefined, urls: JtdUrls | null | undefined, sheetNote: string) {   // 【変更 0.252】urls: 画像の URL (0.253 sheetNote: シートの説明)
  const pages: JtdPage[] = [];
  // 【追加 0.260】書式付きで読めた文書 (model.formatted) は、用紙・余白・文字の大きさ・行数を文書の設定に合わせ、
  // 文字の書式・段落の揃えと字下げ・表の列を付けて組み、画像・図形を Frame の座標の位置に重ねる。読めないときは 0.259 までと同じ
  const fm = model.formatted;
  const fmTabMm = (fm && fm.blocks && fm.blocks.tabMm) || 0;   // 【追加 0.383】文書のタブ位置の間隔 (mm。無ければ 0)
  let ps: JtdxPageSetup | null = fm ? (fm.page || JTD_PAGE as JtdxPageSetup) : null;   // JTD_PAGE は段組・縦書き・ページ番号を持たない (どれも無しと同じ)
  const MM = 96 / 25.4;
  const paperOf = () => (ps ? ps.paperMm.map(v => Math.round(v * MM)) : [794, 1123]);   // 用紙の幅と高さ (px。設定が無ければ A4)
  let [paperW, paperH] = paperOf();
  const padsOf = () => (ps ? ps.marginsMm.map(v => Math.round(v * MM)) : [94, 94, 76, 76]);   // 余白 (上・下・左・右、px)
  let [padT, padB, padL, padR] = padsOf();
  let innerW = paperW - padL - padR;   // 0.259 までの 642px (A4 から左右の余白を引いた幅)
  // 【変更 0.12141】標準の字間のある横書きの文書で、1 行の字数 × 字送りと、用紙と余白から決まる幅との差 (px、1 字より小さいときだけ)。
  // 一太郎は字数で折り返し、折り返した行の右端は用紙と余白の幅にそろえる (0.12111 は、行の長さそのものを字数 × 字送りにしていた)
  const advPxOf = () => ps && ps.charPitch !== undefined && !ps.vertical && !(ps.columns > 1) ? ps.fontPt / 72 * 96 * (1 + ps.charPitch) : 0;   // 字送り (px。標準の字間が無い・縦書き・段組なら 0)
  let advPx = advPxOf();
  const spareOf = () => { const d = Math.round(advPx * (ps?.charsPerLine ?? 0)) - innerW; return advPx && Math.abs(d) < advPx ? d : 0; };   // 1 行の字数 × 字送りと本文の幅の差 (px。1 字以上違えば 0)
  let spare = spareOf();
  // 【追加 0.273】段組。本文は段の幅 (colW) で組み、段が埋まったら次の段、最後の段が埋まったら次の用紙へ送る。
  // 1 行の字数・字送り・タブ・表の格子は 1 段の幅で数える (段組の文書の 1 行の字数は 1 段の字数)
  // 【追加 0.275】縦書き (/DocumentViewStyles の 1002 のマスク 3 のビット 4)。本文を右から左へ縦に組む (CSS の vertical-rl)。
  // 1 行の字数は縦の字数 (本文の高さ ÷ 字数が字送り)、行数は横に並ぶ行の数 (本文の幅 ÷ 行数が行送り)。
  // 縦書きでは表の罫線・画像の重ね合わせは使わない (画像・図形は本文の後ろにまとめる)。段組は 0.1201 から (下の vCols)。
  // 【変更 0.6902】表のある縦書きの文書も縦に組む。表は縦書きの本文の中で 90 度回る (一太郎と同じく、行が右から左へ並び、
  // セルの位置は上から測る。CSS の縦書きの表がそのとおりに組む)。0.275〜0.6901 は表を縦に組めず、表のある縦書きの文書を横書きで組んだ
  // (一太郎の PDF と比べると、席次表・組織人員表などの 4 文書が横書きになっていた)
  const vert = !!(ps?.vertical && fm);
  let innerH = paperH - padT - padB;
  // 【追加 0.1201】縦書きの段組。段は用紙の上から下へ積み、各段の中で行を右から左へ並べる (0.1200 までは 1 段で組み、1 行が本文の高さ
  // いっぱいに伸びた)。段数が 1002 に無く本文の先頭の 0020 レコードにだけある文書 (vMark) は、その段数を使い、1 段の行の字数は、段の長さを
  // 1 行の字数で本文の高さを割った字送りで割って丸めた数 (ちょうど半分は切り捨て)、字はその字数で段の長さいっぱいに並べる。一太郎の PDF の字の
  // 位置で確かめた: N_A4TT3_23_28_10 は 83.7 mm ÷ 3.56 mm = 23.50 で 23 字 (字送り 3.64 mm)、N_B5YT2_24_43_9 は 77.5 ÷ 3.24 = 23.9 で 24 字。
  // ezpz は入るより 1 字少なくする (20 of 21.5) が、この 2 つでは 1〜2 字足りなかった。1002 の段組は 1 字を文字の大きさの 1.031 倍の升に置き、1 行の字数
  // (段に入らなければ入るだけ) の升の長さを行の長さにする。ezpzfile-jtd 0.5.5〜0.5.7 の layout.rs (layout_with の short_cols・COL_CELL)
  // と doc.rs (段数の印の読み方は jtdx の 0020 を参照)。一太郎の PDF (N_A4TT3_23_28_10・N_B5YT2_24_43_9) で段数と枚数を確かめた
  const vMark = vert && ps && ps.columns <= 1 && fm && fm.blocks.colsMark && fm.blocks.colsMark > 1 ? fm.blocks.colsMark : 0;
  let vCols = !vert || !ps ? 1 : vMark || (ps.columns > 1 ? ps.columns : 1);
  const vGapPx = vCols > 1 && ps ? (ps.colGapRawMm || (vMark ? 0 : ps.colGapMm)) * MM : 0;
  const vColH = vCols > 1 ? (innerH - vGapPx * (vCols - 1)) / vCols : innerH;
  if (vCols > 1 && ps && vColH < ps.fontPt * 2 * 96 / 72) vCols = 1;   // 段が 2 字より短ければ段組にしない (ezpz と同じ)
  let vLineH = vColH, vCharMm: number | null = null;   // 1 段の行の長さ (px) と字送り (mm)
  if (vCols > 1 && ps) {
    const colMm = vColH / MM, sizeMm = ps.fontPt * 25.4 / 72;
    const pitch = (ps.paperMm[1] - ps.marginsMm[0] - ps.marginsMm[1]) / ps.charsPerLine;
    if (vMark && pitch > sizeMm * 0.8) { vCharMm = colMm / Math.max(4, Math.round(colMm / pitch - 0.01)); vLineH = vColH; }
    else { vCharMm = sizeMm * 1.031; vLineH = Math.min(colMm, Math.min(ps.charsPerLine, Math.max(4, Math.round(colMm / vCharMm))) * vCharMm) * MM; }
  }
  // 【追加 0.12251】上下 2 段 (A3 縦の新旧対照表など)。1002 の段の値 2 は、横書きの文書では左右 3 段ではなく
  // 上下 2 段だった (一太郎の PDF。見本 2,000 件のうち 5 件で、すべて。/PageMark で 1 枚に 3 段以上あるときだけ左右 3 段にする)
  // 【追加 0.12851】横書きで、本文の段組の始まりと終わりの記録 (0020) で区切った区間を段組にする。段数の記録があっても一太郎が 1 段にする
  // 文書があるので、/PageMark が段の記録を持つ文書 (続く 2 段目以降が段の数に収まるもの) に限る
  // 【追加 0.18161】上下 2 段の文書 (段の値 2) の中の区間の段組も使う。上下の 1 段の中を、区間の段の数で左右に分ける
  const secCols = !vert && ps && (ps.columns <= 1 || ps.columns === 3) && fm?.blocks.pageMark === -1 ? fm.blocks.secCols : undefined;
  let segRun = 0, segMax = 0;
  for (const v of fm?.blocks.pageSegs || []) { segRun = v ? segRun + 1 : 0; segMax = Math.max(segMax, segRun); }
  const hSec = !!secCols && segMax > 0 && secCols.every(s => s[1] === 1 || segMax < s[1]);
  let secN = 1;   // 今の区間の段の数
  const segs = hSec || (!vert && ps && ps.columns > 1) ? fm?.blocks.pageSegs : undefined;
  const stack = !vert && ps?.columns === 3 && !segs?.some((v, k) => v && segs[k + 1]);
  const nCols = ps && ps.columns > 1 && !vert && !stack ? ps.columns : 1;
  const colGapPx = ps && nCols > 1 ? ps.colGapMm * MM : 0;
  const secGapPx = () => (ps ? (ps.colGapRawMm || ps.fontPt * 25.4 / 72 * 2) * MM : 0);   // 段の間の記録が無ければ 2 字分
  const secColW = () => (secN > 1 ? (innerW - secGapPx() * (secN - 1)) / secN : innerW);
  let colW = (innerW - colGapPx * (nCols - 1)) / nCols;
  const textWMmOf = () => (!ps ? 0 : vert ? ps.paperMm[1] - ps.marginsMm[0] - ps.marginsMm[1]
    : (ps.paperMm[0] - ps.marginsMm[2] - ps.marginsMm[3] - (nCols > 1 ? ps.colGapMm * (nCols - 1) : 0)) / nCols);   // 1 行の長さ (mm)
  let textWMm = textWMmOf();
  // 【追加 0.11041】横書きの字送り (mm) = 本文の幅 ÷ 1 行の字数。ただし字の大きさより狭くはしない。一太郎は、字数 × 字の大きさが
  // 本文の幅より広い文書 (12 pt・37.5 字・幅 155 mm など) でも字を詰めず、字の大きさの字送りで並べて行を右の余白へはみ出させる
  // (公告の PDF で 1 行が 185.7 mm まで)。0.10962 までは字間を負にして詰めていた (14,274 件のうち 1,322 件)
  // 【変更 0.12111】文書に標準の字間があれば、それで決める (字の幅 × (1 + 字間))。一太郎の字送りは本文の幅 ÷ 字数とは限らない (11 pt・40 字・幅 155 mm で 4.00 mm)
  const hCharMmOf = () => !ps ? 0 : ps.charPitch !== undefined ? ps.fontPt * 25.4 / 72 * (1 + ps.charPitch) : Math.max(textWMm / ps.charsPerLine, ps.fontPt * 25.4 / 72);   // 標準の 1 字の送り (mm)
  let hCharMm = hCharMmOf();
  // 【追加 0.261】段落ごとの行送り (改行幅) と、表・罫線の字の格子。標準の行送り = (用紙の高さ − 上下の余白) ÷ 行数 (mm)、
  // 1 字 = 本文の幅 ÷ 1 行の字数、格子の 1 単位 = 1 字の 1/4。格子で表が本文の幅より 2 字を超えて広いときは縮める (ezpz の layout.rs)
  // 【変更 0.12201】一太郎が保存した行送り (/PageMark の、標準の字の大きさの行) があれば、それを使う。行数からの値と違う文書がある
  // (12 pt・29 行・247 mm で、8.52 ではなく 8.46 mm。50 行の様式で、9.50 ではなく 4.50 mm)
  // 【追加 0.12201】一太郎は行送りを 1/100 mm で切り捨てて数える (/PageMark と比べた約 1,800 件のうち、四捨五入に合ったのは 1 件だけ)
  const down = (mm: number) => (fm?.oldFigs ? mm : Math.floor(mm * 100 + 0.01) / 100);
  // 【変更 0.12211】用紙のスタイルが途中で変わる文書は、今のスタイル (styleNo) の用紙の行だけを見る
  let styleNo = fm?.blocks.pageStyles?.[0] ?? 0;
  const pitchOf = () => {   // 標準の行送り (mm)
    if (!ps) return 0;
    const pt = ps.fontPt;
    const own = fm?.blocks.pitches?.filter(x => (x[2] ?? 0) === styleNo);
    const saved = own?.find(x => Math.abs(x[0] - pt * 35.2778) <= 2)?.[1];
    const gap = own?.[0];   // 標準の大きさの行が無ければ、いちばん多い行の行間 + 標準の字の大きさ
    return saved ? saved / 100 : gap ? (gap[1] - gap[0]) / 100 + ps.fontPt * 25.4 / 72
      : ps.lineStep ? ps.lineStep / 100   // 【追加 0.12251】/PageMark に行送りの無い文書
      : down((vert ? ps.paperMm[0] - ps.marginsMm[2] - ps.marginsMm[3] : (ps.paperMm[1] - ps.marginsMm[0] - ps.marginsMm[1] - (stack ? ps.colGapMm : 0)) / (stack ? 2 : 1)) / ps.linesPerPage);   // 【変更 0.275】縦書きは横に並ぶ
  };
  let pitchMm = pitchOf();
  const lineWOf = () => vert ? textWMm * MM : colW;   // 【追加 0.6902】1 行の長さ (px)。縦書きは本文の高さ
  let lineW = lineWOf();
  const cellPxOf = () => advPx || (ps ? (secN > 1 ? innerW : lineW) / ps.charsPerLine : 0);   // 【変更 0.273】段の幅。【変更 0.12141】標準の字間があれば字送りそのもの
  let cellPx = cellPxOf();
  // 【変更 0.14351】横書きの本文の表は、本文の幅を超えるなら格子 1 つ = 本文の幅 ÷ 幅の欄 (表がちょうど収まる)。0.13891 までは本文の幅 + 2 字を境にしていた。
  // 枠の中の表と縦書きは確かめていないので、前のまま
  const gridUnit = (units: number) => { const c = boxTable ? boxTable.cell : cellPx, w = boxTable ? boxTable.line + c * 2 : vert ? lineW + c * 2 : lineW; return units * c / 4 > w ? w / units : c / 4; };   // 表の格子 1 つの幅 (行からはみ出すなら縮める)
  // 【追加 0.12201】標準と違う大きさ (pt) の字の行の高さの差 (mm)。一太郎の行の高さは、その行のいちばん大きい字 + 行間
  // 【追加 0.12311】行取りの文書 (lineGrid) は、行の高さが標準の行送りの整数倍。字が 1 行ぶんに入れば、大きさが違っても 1 行
  const inlineFrames = new Map<number, [number, number, number]>(((fm && fm.inlineFrames) || []).map(f => [f[0], f]));   // 【追加 0.12421】
  const inlineOf = (n: number | undefined) => {   // 本文の目印 n が、字のように並ぶ枠なら、その枠 (番号・幅・高さ)
    const id = n === undefined || boxPt || vert ? undefined : model.anchors[n]?.frameRef;
    return id === undefined ? undefined : inlineFrames.get(id);
  };
  const gridLines = (pt: number) => pt <= (ps?.fontPt ?? 0) + 0.01 ? 1 : Math.max(1, Math.ceil(pt * 25.4 / 72 / pitchMm / GRID_FILL - 1e-6));
  // 【追加 0.13151】文書は字送りを字数で決め、今の用紙のスタイルはそうでないとき、行送りの 1.02 倍までの大きい字の行は、高さを行送り 1 行ぶんにする
  const oneLine = (pt: number) => !!ps && !vert && !!fm?.docByCount && !ps.byCount && pt > ps.fontPt && pt * 25.4 / 72 <= pitchMm * 1.02;
  const extraMm = (pt: number) => (!ps || !(pt > 0) || fm?.oldFigs || oneLine(pt) ? 0 : ps.lineGrid && !vert ? (gridLines(pt) - 1) * pitchMm : (pt - ps.fontPt) * 25.4 / 72);
  const runsPt = (rs: JtdxPara['runs']) => rs.reduce((m, r) => (ps && (r.text || r.anchor !== undefined) ? Math.max(m, (r.style?.sizePt || ps.fontPt) * (r.style?.scaleY || 100) / 100) : m), 0);   // 並びのいちばん大きい字 (pt。字が無ければ 0)
  const markPt = (p: JtdxPara) => (p.brPt === undefined || !ps ? 0 : p.brPt || p.look?.sizePt || ps.fontPt);   // 字のある段落の、改行の印の大きさ (pt。最後の行でなければ 0)
  const feedMm = (f: JtdxFeed | null | undefined, pt = 0) => {   // 行送りの指定を mm に (無ければ null)。【変更 0.12201】2/3 などの割合は、その行の高さ (字の大きさ pt) に掛ける
    if (!f || !ps) return null;
    const n = pitchMm, x = extraMm(pt);   // 【変更 0.12251】割合は標準の行送りだけに掛け、字の大きさの差はそのまま足す (0.12221 までは、差を足してから掛けた)
    switch (f.kind) {
      case 1: return 0;
      case 2: return down(n / 2 + x);
      case 3: return down(n / 3 + x);
      case 4: return down(n / 4 + x);
      case 5: return down(n * 2 / 3 + x);
      case 6: return down(n * 3 / 4 + x);
      case 8: return f.value > 0 ? f.value / 100 : 0;   // 【変更 0.517】値 0 は標準へ戻さず、種類 1 と同じ送り 0 (一太郎ビューア 2022 の合成対照。自然な例は無い)
      case 9: return f.value > 0 ? down(n * f.value / 1000 + x) : 0;
      default: return null;
    }
  };
  const hasNotes = !!fm?.footnotes?.length;   // 【追加 0.1025】
  const fontNames = (fm && fm.fonts) || new Map();   // 【追加 0.261】書体の番号 → 書体名
  // 【追加 0.7372】文書の既定の書体 (1006)。書体を指していない字に効くよう用紙に付ける。ｼｽﾃﾑ明朝 などの一太郎の仮の名前は、
  //   一太郎も ＭＳ 明朝 などで印刷するので付けない (今までどおり明朝)
  const docFontOf = () => {   // 文書の既定の書体の font-family (無ければ空)
    const docFace: string | undefined = ps?.defaultFont !== undefined ? fontNames.get(ps.defaultFont) : undefined;
    return docFace && !/^ｼｽﾃﾑ/.test(docFace) ? fontStack([docFace]) : '';
  };
  let docFont = docFontOf();
  // 【追加 0.12221】英数字の欧文の書体。英数字は字ごとの幅で字間を足さずに並べ、隣の漢字・かなとの間を 1/4 字あける (westGaps と CSS の .jtd-w)
  const isWest = (n: string | undefined): n is string => !!n && /^[ -~]+$/.test(n) && !/^(@|MS |HG|Meiryo|Yu |BIZ |UD )/i.test(n);
  const westOf = (no: number | undefined) => { const n = no !== undefined && !ps?.vertical ? fontNames.get(no) : undefined; return isWest(n) ? n : ''; };   // 書体の番号が欧文の書体ならその名前 (縦書き・和文の書体は空)
  let docWest = westOf(ps?.westFont), docDigit = westOf(ps?.digitFont);
  const docFaces = () => { const n = ps?.defaultFont !== undefined ? fontNames.get(ps.defaultFont) : undefined; return n && !/^ｼｽﾃﾑ/.test(n) ? [n] : []; };   // 文書の既定の書体の名前 (無いか、一太郎の仮の名前なら空の並び)
  const pen = document.createElement('canvas').getContext?.('2d') ?? null;
  // 【変更 0.12462】1 字の幅は書体ごとに覚える。枠の中の折り返し (wrapFree) が 1 字ずつ尋ね、そのたびに書体を設定して測っていた
  // (10 万回で約 0.1 秒)。2 字以上の並びは字の組で詰まることがあるので、これまでどおりその都度測る
  const westSeen = new Map<string, Map<string, number>>();
  const westEm = (s: string, font: string) => {   // 並びの幅 (字の大きさに対する割合)
    if (!pen) return s.length / 2;
    const one = s.length === 1; let m = one ? westSeen.get(font) : undefined;
    if (one) { if (!m) westSeen.set(font, m = new Map()); const v = m.get(s); if (v !== undefined) return v; }
    pen.font = '100px ' + font; const w = pen.measureText(s).width / 100;
    if (one) m!.set(s, w);
    return w;
  };
  // 【追加 0.12111】字の幅の丸めを字間で戻す (横書きだけ。縦の送りは書体の別の値で決まる)。baseFont・basePt: 今組んでいる所の標準の書体と大きさ
  const adv = ps && !vert ? new JtdAdvance(host) : null;
  const baseFontOf = () => docFont || (ps ? PAGE_FONT : '');   // 標準の書体 (font-family)。【変更 0.18331】指定が無ければ画面の側 (host) の書体でなく頁の表示の書体
  let baseFont = baseFontOf();
  let boxPt = 0;   // 文字枠の中を組んでいる間の、枠の字の大きさ
  let boxTable: { cell: number; line: number; pitch: number } | null = null;   // 【追加 0.12421】文字枠の中の表を組んでいる間の、枠の 1 字の送り・1 行の長さ (px) と行送り (mm)
  const maxHOf = () => ps ? Math.max(200, paperH - padT - padB - 175) : JTD_MAX_H;   // 画像・図の高さの上限 (px)
  let maxH = maxHOf();
  // 【変更 0.5301】文書の上の注意書き (再現の範囲・改行位置・ページ割り・近似など) はやめ、起動画面の「表示について」にまとめた (作者の決定)。
  // シートの案内と、読み取れなかった物の知らせ (model.warnings) だけを出す
  const noteText = [sheetNote, ...model.warnings].filter(Boolean).join(' ');
  if (noteText) host.appendChild(htmlEl('div', 'oc-note jtd-note', noteText));
  // 【追加 0.12881】先頭の印が違う形の字の大きさ (fontAlt) は、この用紙のスタイルの /PageMark の字の大きさと同じ時だけ使う
  const altFont = <T extends JtdxPageSetup | null | undefined>(p: T, no: number): T =>
    p && p.fontAlt && fm?.blocks.pitches?.some(x => (x[2] ?? 0) === no && Math.abs(x[0] - p.fontAlt!) <= 2) ? { ...p, fontPt: p.fontAlt / 35.2778 } as T : p;
  // 【追加 0.12211】用紙のスタイル (/PageLayoutStyle) が途中で変わる文書: これから組む用紙のスタイルを no にして、寸法を決め直す。
  // 段組・縦書きの文書では使わない (readJtd が sheets を付けない)
  const useStyle = (no: number | undefined) => {
    const sheets = fm?.sheets;
    if (!sheets || no === undefined || no === styleNo) return false;
    styleNo = no;
    ps = sheets.get(no) ?? sheets.get(0) ?? ps;
    ps = altFont(ps, no);   // 【追加 0.12881】
    [paperW, paperH] = paperOf(); [padT, padB, padL, padR] = padsOf();
    innerW = paperW - padL - padR; innerH = paperH - padT - padB; colW = secColW();
    advPx = advPxOf(); spare = secN > 1 ? 0 : spareOf(); textWMm = textWMmOf(); hCharMm = hCharMmOf(); pitchMm = pitchOf(); lineW = lineWOf(); cellPx = cellPxOf();
    docFont = docFontOf(); docWest = westOf(ps?.westFont); docDigit = westOf(ps?.digitFont); baseFont = baseFontOf(); maxH = maxHOf(); tabPitch = tabPitchOf(); tabCols = tabColsOf();
    return true;
  };
  // 【変更 0.3411】最初の newPage で入れる。それまでの仮の値 (使われない) を入れ、! (非 null 断言) を外した (コードレビュー 0.2905 の N-1)
  let page: JtdPage = { el: host, body: host, cols: null, ci: 0, h0: 0, n: 0 };
  let pageCols = vert ? vCols : stack ? 2 : nCols;   // 【追加 0.273】これから作る用紙の段数 (【変更 0.1201】縦書きの段組も)
  let pageVert = vert;   // 【追加 0.275】これから作る用紙を縦書きにするか
  // 【追加 0.1024】ページの背景 (/HtmlAdditionalData の色か絵)。用紙いっぱいに、ほかのすべての下に敷く (ezpzfile-jtd 0.5.14 の layout.rs)
  const bg = fm ? fm.background : null;
  let bgUrl: string | null = null;
  // 【変更 0.1771】背景の絵の URL も画像と同じ urls.of に覚え、シートを切り替えて描き直すたびに作り足さない。閉じた後には作らない
  //   (閉じた後に作った URL は片付けられずに残っていた)
  if (bg?.pic && !urls?.closed) {
    const of = urls ? (urls.of || (urls.of = new Map())) : null;
    bgUrl = of?.get(bg.pic) ?? null;
    if (!bgUrl) { bgUrl = URL.createObjectURL(new Blob([bg.pic.data as Uint8Array<ArrayBuffer>], { type: bg.pic.mime })); if (urls) { urls.push(bgUrl); of?.set(bg.pic, bgUrl); } }
  }
  // 【追加 0.13151】組み終えた所より後ろ (切り替えの記録で送る所) に作った用紙。組み終えた後、本文が空白だけのものは取り除く
  const latePages = new Set<HTMLElement>();
  let turning = false;
  const knownTurns = () => Math.max(fm?.blocks.pageMark ?? 0, 0);
  const lateDoc = () => (fm?.blocks.pageMark ?? 0) >= 0 && (fm?.blocks.pageStyles?.length ?? 0) > knownTurns() + 1;
  const inLatePart = () => lateDoc() && (turned > knownTurns() || (turned === knownTurns() && !turning && pages.length > 0));
  // 新しい用紙を 1 枚作って並びに足す (書式付きなら文書の用紙の大きさと余白)
  const newPage = () => {
    const pg = htmlEl('section', ps ? 'ofd-page jtd-page jtd-fmt' : 'ofd-page jtd-page');
    pg.style.width = paperW + 'px';   // 【変更 0.260】書式付きのときは文書の用紙と余白
    pg.style.minHeight = paperH + 'px';
    // 【追加 0.13211】見開きの指定がある文書は、偶数ページで左右の余白を入れ替える
    const mirrored = !!ps?.mirror && pages.length % 2 === 1;
    if (mirrored) pg.dataset.mirror = '1';
    pg.style.padding = padT + 'px ' + (mirrored ? padL : padR) + 'px ' + padB + 'px ' + (mirrored ? padR : padL) + 'px';
    if (ps) {
      pg.style.fontSize = ps.fontPt + 'pt';
      if (docFont) pg.style.fontFamily = docFont;   // 【追加 0.7372】
      adv?.use(pg, baseFont, ps.fontPt, false);
      // 1 行の高さ = (用紙の高さ − 上下の余白) ÷ 行数。枠の y はこの行送りに乗っている (jtdviewer.html と同じ)
      pg.style.setProperty('--jtd-lh', pitchMm.toFixed(2) + 'mm');   // 【変更 0.275】縦書きは (用紙の幅 − 左右の余白) ÷ 行数
      // 字送り = (用紙の幅 − 左右の余白) ÷ 1 行の字数。文字の大きさとの差を字間にして、1 行に入る字数を一太郎に近づける。
      // ぴったりにすると、端数の丸めで 1 行の字数ちょうどの行 (右寄せの日付など) が折り返すので、字送りを 1% 詰める
      const ls = (vCharMm !== null ? vCharMm : hCharMm) * FIT_PITCH - ps.fontPt * 25.4 / 72;   // 【変更 0.273】段組のときは 1 段の幅 (【変更 0.1201】縦書きの段組は vCharMm)
      if (Math.abs(ls) < 3) pg.style.setProperty('--jtd-ls', (ls / (ps.fontPt * 25.4 / 72)).toFixed(4) + 'em');   // 【変更 0.282】文字の大きさに比例 (em)   // 半角の文字はこの半分 (CSS の .jtd-h)
      // 【追加 0.262】タブの間隔。文書にタブ位置の一覧があればその間隔、無ければ標準の文字の大きさの 4 字分
      const tab = fmTabMm > 0 ? fmTabMm : ps.fontPt * 25.4 / 72 * 4;
      pg.style.setProperty('--jtd-tab', tab.toFixed(2) + 'mm');
    }
    if (bg?.color) pg.style.backgroundColor = bg.color;
    if (bgUrl) { const im = htmlEl('img', 'jtd-bg'); im.alt = ''; im.decoding = 'async'; im.src = bgUrl; pg.appendChild(im); }
    const body = htmlEl('div', 'ofd-body');
    pg.appendChild(body);
    if (inLatePart()) latePages.add(pg);   // 【追加 0.13151】
    if (pageVert && pageCols <= 1) { body.classList.add('jtd-vbody'); body.style.height = innerH + 'px'; }   // 【追加 0.275】縦書き
    // 【追加 0.273】段組の用紙は、本文の中に段の幅の箱 (.jtd-col) を段の間をあけて並べ、page.body を今の段にする
    let cols: HTMLElement[] | null = null;
    if (pageVert && pageCols > 1) {
      // 【追加 0.1201】縦書きの段組は、縦書きの箱 (.jtd-vbody.jtd-vcol、高さは 1 段の行の長さ) を段の間をあけて上から下へ積む
      body.classList.add('jtd-vcols');
      cols = [];
      for (let k = 0; k < pageCols; k++) {
        const c = htmlEl('div', 'jtd-vbody jtd-vcol');
        c.style.height = vLineH.toFixed(1) + 'px';
        if (k < pageCols - 1) c.style.marginBottom = (vColH - vLineH + vGapPx).toFixed(1) + 'px';
        body.appendChild(c); cols.push(c);
      }
    } else if (pageCols > 1) {
      body.classList.add('jtd-cols');
      const gap = stack && ps ? ps.colGapMm * MM : colGapPx;
      body.style.gap = gap.toFixed(1) + 'px';
      if (stack) body.classList.add('jtd-stack');
      cols = [];
      for (let k = 0; k < pageCols; k++) { const c = htmlEl('div', 'jtd-col'); c.style.width = colW.toFixed(1) + 'px'; if (stack) c.style.height = ((innerH - gap) / 2).toFixed(1) + 'px'; body.appendChild(c); cols.push(c); }
    }
    host.appendChild(pg);
    page = { el: pg, body: cols ? cols[0] : body, cols, ci: 0, h0: pg.offsetHeight, n: 0, style: styleNo };
    pages.push(page);
    if (secN > 1) openSection();
  };
  // 【追加 0.12851】今の用紙の本文の続きに、段の幅の箱を横に並べる
  const openSection = () => {
    const wrap = htmlEl('div', 'jtd-cols');
    wrap.style.gap = secGapPx().toFixed(1) + 'px';
    const cols: HTMLElement[] = [];
    for (let k = 0; k < secN; k++) { const c = htmlEl('div', 'jtd-col'); c.style.width = secColW().toFixed(1) + 'px'; wrap.appendChild(c); cols.push(c); }
    if (stack && page.cols) page.outer = { cols: page.cols, ci: page.ci };
    page.base = page.body;
    page.body.appendChild(wrap);
    page.cols = cols; page.ci = 0; page.body = cols[0];
  };
  const setSection = (n: number) => {   // 区間の段の数を n にする (1 は本文の幅に戻す)
    if (n === secN) return;
    if (page.base) { page.body = page.base; page.base = undefined; page.cols = page.outer?.cols ?? null; page.ci = page.outer?.ci ?? 0; page.outer = undefined; page.n = page.body.childElementCount; }
    secN = n; keep = [];
    colW = secColW(); lineW = lineWOf(); spare = secN > 1 ? 0 : spareOf();
    if (secN > 1) openSection();
  };
  // 【追加 0.273】次の段へ。最後の段なら次の用紙
  const nextColumn = () => {
    if (page.cols && page.ci + 1 < page.cols.length) { page.ci++; page.body = page.cols[page.ci]; page.n = 0; }
    else if (page.outer && page.outer.ci + 1 < page.outer.cols.length) {   // 【追加 0.18161】区間の段の最後からは、下の段へ移って開き直す
      const o = page.outer; page.cols = o.cols; page.ci = o.ci + 1; page.body = o.cols[page.ci]; page.base = page.outer = undefined; page.n = 0; openSection();
    } else newPage();
  };
  // 段の中の要素の、用紙の左端からの位置 (段組でないときは左の余白)
  const leftOf = (el: Element, pe: Element) => { const bx = el.closest<HTMLElement>('.jtd-tbox'); if (bx) return bx.offsetLeft + bx.clientLeft + parseFloat(getComputedStyle(bx).paddingLeft); const c = el.closest<HTMLElement>('.jtd-col'); if (!c) return el.closest<HTMLElement>('.jtd-page')?.dataset.mirror ? padR : padL; let x = 0; for (let e = c; e && e !== pe; e = e.offsetParent as HTMLElement) x += e.offsetLeft; return x; };
  // 後ろにまとめる枠・図・画像は、段組の文書でも 1 段の用紙に置く
  // 【変更 0.275】縦書きの文書も、後ろにまとめるものは横書きの用紙に置く
  const toSingle = () => { if (pageCols > 1 || pageVert) { const was = page.cols || pageVert; pageCols = 1; pageVert = false; if (was) newPage(); } };
  // 【変更 0.275】縦書きの用紙は、本文が左の余白へはみ出したら次の用紙へ送る
  // 【追加 0.12121】一太郎自身のページ割りが分かる文書 (oldRows) は、改ページをその印に任せ、丸めなどの小さなはみ出し (下の余白の半分まで) では送らない。
  // はみ出した分だけ下の余白を縮め、用紙の高さは変えない
  // 【変更 0.12201】今の一太郎の文書も、ページ割りの記録 (/PageMark) があれば同じにする
  let turned = 0;   // 済んだ用紙 (段組の文書は段) の替わり目の数
  const isKnown = () => { const pm = fm?.blocks.pageMark; return pm !== undefined && (pm < 0 || turned < pm); };   // この用紙 (段) の終わりまで一太郎が割っている
  const eased = () => {   // はみ出しが小さいので次の用紙へ送らずに済ませられるか (済ませるなら下の余白を縮める)
    const by = page.el.offsetHeight - page.h0;
    // 【変更 0.12201】/PageMark のある文書は下の余白いっぱいまで許す (行が 1 つ 2 つ先の用紙へこぼれて、ほとんど空の用紙が増えるのを防ぐ)
    const known = isKnown();
    const lo = known ? 0 : padB / 2;
    if (!(fm?.oldRows || known) || (page.cols && !segs) || by > padB - lo) return false;
    page.el.style.paddingBottom = Math.max(lo, (parseFloat(page.el.style.paddingBottom) || padB) - by) + 'px';
    return page.el.offsetHeight <= page.h0 + 1;
  };
  const over = () => (pageVert && page.body.classList.contains('jtd-vbody') ? page.body.offsetWidth > innerW + 1 : false) || (page.el.offsetHeight > page.h0 + 1 && !eased())
    || (stack && !!page.cols && !isKnown() && page.body.scrollHeight > page.body.clientHeight + 1);   // 【追加 0.12251】上下 2 段の段は高さが決まっている
  // 【追加 0.251】次の要素と離さない見出し (枠の見出しなど)。次の要素がはみ出して次の用紙へ送られるとき、
  // 見出しも一緒に送る。0.250 までは見出しだけが用紙の下端に残った (コードレビュー_0250 の R8)
  let keep: HTMLElement[] = [];
  const carryPage = () => {   // 次の用紙へ、最後に残った見出しを連れて行く
    const carry = keep.filter(x => x.parentNode === page.body);
    // 用紙に見出ししか無いなら送らない (送っても同じ)
    const moved = carry.length && carry.length < page.body.children.length ? carry : [];
    moved.forEach(x => x.remove());
    nextColumn();   // 【変更 0.273】段組なら次の段
    moved.forEach(x => { page.body.appendChild(x); page.n++; });
    keep = [];
  };
  const paraEl = (para: JtdBlock, cls?: string) => {   // 段落の要素を作る (ふりがな・画像なども入れる)
    const el = htmlEl('p', cls ? 'ofd-p ' + cls : 'ofd-p');
    for (const it of para.items || []) {
      if (it.rt !== undefined) {
        const r = htmlEl('ruby');
        r.appendChild(document.createTextNode(it.base || ''));
        r.appendChild(htmlEl('rt', null, it.rt));
        el.appendChild(r);
      } else el.appendChild(document.createTextNode(it.text || ''));
    }
    if (!el.firstChild || !el.textContent) el.textContent = '​';
    return el;
  };
  // はみ出したら次の用紙へ送る (用紙の最初の要素なら送らない)
  // 【追加 0.276】縦書きの用紙に入りきらない段落を、入る所までの前半と残りに分ける ([前半, 残り]。1 字も入らなければ null)。
  // 分ける位置は字の間 (ルビの付いた字は分けない)。前半を今の用紙に入れて試し、入る字数を半分ずつ探す。
  // 0.275 は用紙の最初の段落を送らないので、用紙の幅より長い段落が左の余白の外へはみ出した (コードレビュー_0275 の 4)
  const splitFit = (el: HTMLElement): [HTMLElement, HTMLElement] | null => {
    const pts: [Node, number | null][] = [];   // 分けられる位置: [文字の節, 位置] か [ルビ, null] (ルビの後ろ)
    const walk = (n: Node) => {   // 文字の切れ目になる所を集める (ふりがなは割らない)
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { const tx = c as Text; for (let i = 1; i <= tx.length; i++) if (i === tx.length || !/[\udc00-\udfff]/.test(tx.data[i])) pts.push([c, i]); }
        else if (c.nodeName === 'RUBY') pts.push([c, null]);
        else walk(c);
      }
    };
    walk(el);
    if (pts.length < 2) return null;
    const half = (k: number, head: boolean): HTMLElement => {   // 段落を k で切った前半か後半の写しを作る
      const r = document.createRange();
      const [node, i] = pts[k];
      if (head) { r.setStart(el, 0); if (i === null) r.setEndAfter(node); else r.setEnd(node, i); }
      else { if (i === null) r.setStartAfter(node); else r.setStart(node, i); r.setEnd(el, el.childNodes.length); }
      const x = el.cloneNode(false) as HTMLElement;
      x.appendChild(r.cloneContents());
      return x;
    };
    const fits = (k: number) => { const x = half(k, true); el.replaceWith(x); const ok = !over(); x.replaceWith(el); return ok; };   // k までの前半が用紙に収まるか
    let lo = -1, hi = pts.length - 1;   // pts[lo] までなら入る、pts[hi] までは入らない
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fits(m)) lo = m; else hi = m; }
    if (lo < 0) return null;
    const tail = half(lo, false);
    tail.style.textIndent = '0';   // 続きの行は字下げの 1 行目ではない
    return [half(lo, true), tail];
  };
  // 【追加 0.12201】cut: 横書きでも、折り返しの記録が無い段落は、入る行までをこの用紙に残す (一太郎は段落の途中でも行で用紙を替える)。
  // 0.12171 までは段落ごと次の用紙へ送り、保存のとき途中までしか組んでいない文書などで、続きの用紙が 1〜3 行ずつずれた
  const place = (el: HTMLElement, isHeading?: boolean, cut?: boolean) => {   // 要素を今の用紙に置き、はみ出せば次の用紙へ送る
    page.body.appendChild(el);
    // 【追加 0.1201】縦書きは、はみ出した段落を入る所までこの段 (用紙) に残し、続きを次の段へ送る (一太郎と同じく段落の途中で段が変わる)。
    // 0.1200 までは段落ごと次の用紙へ送ったので、段の終わりに空きが残った
    if (page.n && (pageVert || cut) && over()) {
      const two = splitFit(el);
      if (two && !pageVert && ps?.justify !== 0 && (el.style.textAlign || 'left') === 'left') { two[0].style.textAlign = 'justify'; two[0].style.textAlignLast = 'justify'; }   // 分けた前半の終わりの行も右端にそろえる
      if (two) { el.replaceWith(two[0]); page.n++; keep = []; nextColumn(); el = two[1]; page.body.appendChild(el); }
    }
    if (page.n && over()) { el.remove(); carryPage(); page.body.appendChild(el); }
    // 【追加 0.276】縦書きで入りきらない段落は、入る所で分けて残りを次の用紙へ
    while (pageVert && over()) {
      const two = splitFit(el);
      if (!two) break;
      el.replaceWith(two[0]);
      page.n++;
      nextColumn();
      el = two[1];
      page.body.appendChild(el);
    }
    page.n++;
    keep = isHeading ? keep.concat(el) : [];
  };
  const tableEl = () => htmlEl('table', 'jtd-tbl');   // 表の要素を作る
  const rowEl = (r: JtdBlock[][]) => {   // 表の行を作る
    const tr = htmlEl('tr');
    for (const c of r) {
      const td = htmlEl('td');
      for (const p of c) td.appendChild(paraEl(p));
      tr.appendChild(td);
    }
    return tr;
  };
  // 表は行ごとに置き、はみ出した行から先は次の用紙の新しい表へ送る
  const placeTable = (tb: JtdBlock) => {
    let table = tableEl();
    page.body.appendChild(table);
    let rows = 0;
    for (const r of tb.rows || []) {
      const tr = rowEl(r);
      table.appendChild(tr);
      if (over() && (rows || page.n)) {
        tr.remove();
        if (!rows) table.remove();
        if (rows) keep = [];
        carryPage();   // 【変更 0.251】1 行目なら、手前の見出しも一緒に送る (R8)
        table = tableEl();
        page.body.appendChild(table);
        table.appendChild(tr);
        rows = 0;
      }
      rows++;
    }
    page.n++;
    keep = [];
  };
  // 【追加 0.254】画像の URL (画像ごとに 1 つ。文書を閉じるときに片付ける)
  // 【変更 0.257】覚え場所を文書の urls に置き、シートを描き直しても同じ URL を使う (Codex のコードレビュー_0256 の R2)。
  // 図形 (svg) も同じ口で作る
  const urlOf: Map<object, string> = urls ? (urls.of || (urls.of = new Map())) : new Map();
  const imageUrl = (im: { svg?: string; data?: Uint8Array; mime?: string }) => {
    let u = urlOf.get(im);
    if (u === undefined && urls?.closed) return '';   // 【追加 0.1771】閉じた後には作らない (片付けられずに残る)
    if (u === undefined) {
      u = URL.createObjectURL(im.svg !== undefined ? new Blob([im.svg], { type: 'image/svg+xml' }) : new Blob([im.data as Uint8Array<ArrayBuffer>], { type: im.mime || 'image/jpeg' }));
      if (urls) urls.push(u);
      urlOf.set(im, u);
    }
    return u;
  };
  // 【追加 0.254】本文の参照位置の画像。幅は読み取った寸法 (0.01mm)、縦横比は画像どおり。組の中は枠の x の順に横に並べ、
  // 合計の幅が用紙の幅 (余白の内側 642px) を超えるときは同じ割合で縮める。結び付いていない参照は出さない
  const byAnchor = new Map<number, JtdImage>(model.images.filter(im => im.placement).map(im => [im.placement.anchorByte, im]));
  const anchorRow = (b: JtdBlock) => {   // 文字の間に置いた画像の並びを作る
    const ims = (b.anchors || []).map(t => (t.byteStart === undefined ? undefined : byAnchor.get(t.byteStart))).filter((x): x is JtdImage => !!x).sort((a, c) => a.placement.x - c.placement.x);   // この段落に付いた画像 (左から順に)
    if (!ims.length) return null;
    if (urls?.closed) return null;
    const gap = 12;
    const ws = ims.map(im => Math.max(8, im.placement.width / 100 * 96 / 25.4));
    // 【変更 0.257】いちばん高い画像が JTD_MAX_H を超えるときは、組ごと同じ割合で縮める (Claude のコードレビュー_0256 の C1)
    const kz = Math.min(1, (innerW - gap * (ims.length - 1)) / ws.reduce((a, w) => a + w, 0),
      maxH / Math.max(...ims.map((im, i) => ws[i] * im.height / im.width)));
    const row = htmlEl('div', 'jtd-imgrow');
    ims.forEach((im, i) => {
      const img = htmlEl('img', 'jtd-img');
      img.alt = '文書の中の画像';
      img.decoding = 'async';
      const w = Math.round(ws[i] * kz);
      img.style.width = w + 'px';
      img.style.height = Math.round(w * im.height / im.width) + 'px';
      img.src = imageUrl(im);
      row.appendChild(img);
    });
    return row;
  };
  // 【追加 0.260】書式付きの段落 (jtd_ezpz.js の paraHtml・runHtml・indentCss を DOM にした)。
  // 字下げの単位は半角の桁 (0.5em) か 1/100 mm。1 行目の位置は余白から測る
  // 【追加 0.263】タブの桁。tabPitch = 1 字の字送り (mm。--jtd-ls と同じく 1% 詰め)、tabCols = タブ位置の間隔 (半角の桁)。
  // 文書にタブ位置の一覧 (0x2A) があればその間隔を桁に直し、無ければ 4 字 (8 桁)
  const tabPitchOf = () => ps ? hCharMm * FIT_PITCH : null;   // 【変更 0.11041】字の大きさより狭くしない   // 【変更 0.273】段組のときは 1 段の幅
  let tabPitch = tabPitchOf();
  const tabColsOf = () => tabPitch && fmTabMm > 0 ? Math.max(1, Math.round(fmTabMm / (tabPitch / 2))) : 8;   // タブ位置の間隔 (半角の桁)
  let tabCols = tabColsOf();
  // 【追加 0.351】LineMark の行で改行するか。縦書きの文書では使わない (N_A4TT3_23_28_10.JTD は縦書きの 3 段組で、一太郎の 1 行は
  // 23 字。Qolédé は縦書きの段組を組まないので、23 字で改行すると 1 段に長さの 1/3 しか入らず、3 枚が 7 枚になった)
  const useLineMark = !!(fm?.blocks?.lineMark && !ps?.vertical);   // 表があって横書きで組む縦書きの文書も
  // 【追加 0.1203】約物の連続: 閉じの約物 (、。）」 など) の次に閉じか開きの約物 (（「 など) が続けば、前の字を半角の幅にする
  // (ezpzfile-jtd 0.5.4。一太郎ビューアは「す。（車」を 1 字分短く組む)。CSS の .jtd-yk (字間を 0.5 字減らす)。
  // Chrome の詰め (text-spacing-trim) は書体に詰めの情報 (halt・chws) があるときだけ効き、MS 明朝では効かないので、CSS で切って自前でそろえる
  const trimMarks = (el: HTMLElement) => {
    if (ps?.noYk) return;   // 【追加 0.12921】詰めない指定の文書
    const CLOSE = '、。，．）」』】〕〉》', OPEN = '（「『【〔〈《';
    const chars: { t: Text; i: number; c: string }[] = [];
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode() as Text | null; n; n = tw.nextNode() as Text | null) {
      const par = n.parentElement;
      if (par?.closest('.jtd-sx, .jtd-hw, rt, .jtd-fit, .jtd-sp, .jtd-sf')) { chars.push({ t: n, i: -1, c: '' }); continue; }
      const d = n.data;
      for (let i = 0; i < d.length; i++) chars.push({ t: n, i, c: d[i] });
    }
    const hits: { t: Text; i: number }[] = [];
    for (let k = 0; k + 1 < chars.length; k++) if (chars[k].i >= 0 && CLOSE.includes(chars[k].c) && chars[k + 1].c && (CLOSE + OPEN).includes(chars[k + 1].c)) hits.push(chars[k]);
    // 後ろから包む (前の位置がずれない)
    for (let k = hits.length - 1; k >= 0; k--) {
      const { t, i } = hits[k];
      if (i + 1 < t.data.length) t.splitText(i + 1);
      const one = i > 0 ? t.splitText(i) : t;
      const sp = htmlEl('span', 'jtd-yk');
      one.replaceWith(sp);
      sp.appendChild(one);
    }
  };
  // 【追加 0.12221】欧文の書体の英数字と、隣の漢字・かな・全角の記号との間を 1/4 字あける (約物・空白・行の端との間と、半角の記号の隣はあけない)
  const westGaps = (el: HTMLElement) => {
    let prev = '', last: HTMLElement | null = null;
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n instanceof HTMLElement) { if (n.tagName === 'BR') { prev = ''; last = null; } continue; }
      const t = n.textContent || '', par = n.parentElement;
      if (!t || par?.closest('rt')) continue;
      if (par?.closest('.jtd-fit, .jtd-sx, .jtd-hw, .jtd-tcy')) { prev = ''; last = null; continue; }
      const w = par?.classList.contains('jtd-w') ? par : null;
      if (w && GAPS.test(prev) && /^[0-9A-Za-z]/.test(t)) w.classList.add('jtd-wb');
      if (!w && last && GAPS.test(t[0]) && /[0-9A-Za-z]$/.test(last.textContent || '')) last.classList.add('jtd-wa');
      prev = w ? '' : t.slice(-1); last = w;
    }
  };
  // 【追加 0.12801】2 点を結ぶ線の端の段落・行に印を付ける (段落を分けたり表を分けたりしても、物を写すので印は残る)
  const ends = (o: object | undefined, el: HTMLElement) => { const e = (o as JtdEnds | undefined)?._jtdEnds; if (e) { el.classList.add('jtd-lined'); (el as HTMLElement & JtdEnds)._jtdEnds = e; } };
  (fm?.lines || []).forEach((ln, i) => {
    for (const side of [0, 1]) {
      const b = fm!.blocks[ln[side * 2] as number], ri = ln[side * 2 + 1] as number;
      const o = (ri < 0 ? b : b?.type === 'table' ? b.rows[ri] : undefined) as (object & JtdEnds) | undefined;
      if (o) (o._jtdEnds ||= []).push([i, side]);
    }
  });
  const ours = new WeakSet<JtdxPara>();   // 【追加 0.12421】Qolédé が一太郎の決まりで折り返した段落と行 (ブラウザには折り返させない)
  const cols = (s: string) => { let n = 0; for (const c of s) n += /[ -~｡-ﾟ]/.test(c) ? 1 : 2; return n; };   // 文字の幅を数える (半角 1・全角 2)
  // 【追加 0.13021】行の書式 0x20 が種類 9 の表の行は、行の高さに足すのは大きさを指定した見える字だけ (指定の無い字や印の分は足さない)
  const nine = new WeakSet<JtdxPara>();
  const setPt = (rs: JtdxPara['runs']) => rs.reduce((m, r) => (r.style?.sizePt && (r.text.trim() || r.anchor !== undefined) ? Math.max(m, r.style.sizePt * (r.style.scaleY || 100) / 100) : m), ps?.fontPt || 0);
  // 書式付きの段落 1 つを <p> にする (揃え・字下げ・行の高さ・罫線の印など)
  const fParaEl = (p: JtdxPara, full = false) => {   // full: 幅いっぱいに広げる (次の行へ続くセルの行)
    const el: JtdRuledEl = htmlEl('p', 'ofd-p jtd-fp');
    ends(p, el);
    if (p.align === 'center' || p.align === 'right') el.style.textAlign = p.align;
    else if (p.align === 'distribute') el.classList.add('jtd-dist');   // 【追加 0.1021】均等割付 (行ヘッダの 0x24 = 3)
    else if (wrapLines.has(p) ? ps?.justify !== 0 : full) { el.style.textAlign = 'justify'; el.style.textAlignLast = 'justify'; }   // 【追加 0.6901】折り返した行は両端揃え。【変更 0.12141】表のセルの、次の行へ続く行も
    // 【追加 0.12201】一太郎の行の高さは、その行のいちばん大きい字 + 行間。標準より小さい字だけの段落と、改行だけの行 (改行の字の大きさ) も、
    // 標準との差だけ高さを変える (標準より大きい字のある行は、下の span の行の高さで広げている)。改行幅を決めた段落は決めた幅のまま
    // (倍角の字の行の高さは CSS の .jtd-sy-gap で広げる)
    const linePt = !ps || boxPt || fm?.oldFigs ? 0 : nine.has(p) ? setPt(p.runs) : p.runs.length ? Math.max(runsPt(p.runs), markPt(p)) : p.brPt || p.look?.sizePt || 0;
    const scaled = p.runs.some(r => (r.style?.scaleY || 100) > 100);
    const fd = feedMm(p.feed, linePt);   // 【追加 0.261】段落の改行幅
    const fw = p.feed && p.feed.wrap !== undefined && ps ? (p.feed.wrap ? feedMm(p.feed.wrap, linePt) : null) : fd;   // 【追加 0.524】段落の中の折返しの行送り (前の組)
    let lh = p.feed && p.feed.wrap !== undefined && ps ? (fw !== null ? fw : pitchMm + extraMm(linePt)) : fd;
    const ownPt = ps && linePt && !scaled && (p.runs.length && lh === null && !useLineMark ? linePt < ps.fontPt - 0.01 : Math.abs(linePt - ps.fontPt) > 0.01) ? linePt : 0;
    if (linePt && !scaled) el.classList.add('jtd-ln');   // 行の高さは段落の字の大きさと行の高さだけで決める (中の字の箱では広げない。CSS)
    const indEm = ownPt && ps ? ps.fontPt / ownPt : 1;   // 字下げの 1 字は標準の字のまま
    const ind: JtdxIndent | null | undefined = p.indent;
    if (ind) {
      // 【変更 0.10861】字下げの 1 字は字送り (文字の大きさ + 字間)。一太郎の PDF で、4 字下げの行の頭は余白から 4 × 字送りの所にあった
      // (字送り 3.95 mm・文字の大きさ 3.70 mm の文書で 1 字あたり 0.25 mm、8 字下げで 2 mm 左にずれていた)。0.10860 までは文字の大きさ (em) で測っていた
      const own = ind.emPt && ps ? ind.emPt / ps.fontPt * indEm : indEm;   // 【追加 0.12431】段落スタイルの字下げは、スタイルの字で数える
      const u = (v: number) => ind.mm ? v / 100 + 'mm' : 'calc(' + v / 2 * own + ' * (1em + var(--jtd-ls, 0em)))';
      if (ind.left) el.style.paddingInlineStart = u(ind.left);   // 【変更 0.275】行の始まりの側 (横書きは左、縦書きは上)
      if (ind.right) el.style.paddingInlineEnd = u(ind.right);
      if (ind.firstLeft !== ind.left) el.style.textIndent = u(ind.firstLeft - ind.left);
      // 【追加 0.803】先頭行の右余白 (後ろの行より大きいとき)。段落の頭に、行の終わりの側へ寄せた 1 行分だけの高さの浮かせた箱を置き、
      // 1 行目だけを短くする (CSS には 1 行目だけの右余白が無い)。0.766 までは読んでも使わず、純正の一太郎と折り返しの位置が違った
      // (0.680 のレビューの JTD 先頭行右余白)。後ろの行より小さい (1 行目が長い) ときは今までどおり
      if (ind.firstRight > ind.right) {
        const sp = htmlEl('span', 'jtd-first-right');
        sp.style.cssText = 'float:inline-end;block-size:1px;inline-size:' + u(ind.firstRight - ind.right);
        el.appendChild(sp);
      }
    }
    let basePt = lh !== null && !ownPt ? p.look?.sizePt : undefined;   // 段落の基準の字の大きさ (標準のままだと、行の箱が大きい字の基準線で高くなる)
    if (basePt && ps && basePt < ps.fontPt && (!ind || ind.mm)) { el.style.fontSize = basePt + 'pt'; adv?.use(el, baseFont, basePt, false); } else basePt = undefined;
    // 【追加 0.12111】段落スタイルの字間 (字の幅に対する割合。文書の字送りから出した字間の代わり)。PDF で 15% は字の幅の 1.15 倍、0% は 1.00 倍の送りだった
    if (p.look?.pitch !== undefined) el.style.setProperty('--jtd-ls', p.look.pitch.toFixed(4) + 'em');
    // 【追加 0.12501】行の書式の 1 行の字数 (TLV 02、半角で数える)。字送り = 本文の幅 ÷ 字数 で、行の字の大きさ (TLV 01。無ければ標準) との差を字間にする
    if (p.grid?.[1] && ps && !vert && textWMm > 0) {
      const base = (p.grid[0] || ps.fontPt) * 25.4 / 72, ls = textWMm * 2 / p.grid[1] * FIT_PITCH / base - 1;
      if (ls > -0.05 && ls < 0.5) el.style.setProperty('--jtd-ls', ls.toFixed(4) + 'em');   // 字の大きさより狭くはしない (用紙の字送りと同じ。PDF でも詰まっていない)
    }
    if (lh !== null) { el.style.lineHeight = lh.toFixed(2) + 'mm'; el.style.setProperty('--jtd-plh', lh.toFixed(2) + 'mm'); }   // 【変更 0.393】--jtd-plh: 段落の中の文字の行の高さの上限 (CSS)
    if (ownPt) {
      el.style.fontSize = ownPt + 'pt';
      if (lh === null) { const h = (pitchMm + extraMm(ownPt)).toFixed(2) + 'mm'; el.style.lineHeight = h; el.style.setProperty('--jtd-plh', h); }
      adv?.use(el, baseFont, ownPt, false);
    }
    // 【追加 0.12311】行取りの行の基準線は、行の高さ − 行間 の 0.859 (明朝の字の上の部分)。標準と違う大きさの字は、その基準線にそろえる
    if (ps?.lineGrid && !vert && linePt && !scaled) {
      const em = linePt * 25.4 / 72, dy = 0.859 * (gridLines(linePt) * pitchMm - (pitchMm - ps.fontPt * 25.4 / 72) - em);
      if (Math.abs(dy) > 0.02) el.style.setProperty('--jtd-dy', dy.toFixed(2) + 'mm');
    }
    if (p.sp && ps) { if (p.sp[0]) el.style.paddingBlockStart = p.sp[0] / 100 + 'mm'; if (p.sp[1]) el.style.paddingBlockEnd = p.sp[1] / 100 + 'mm'; }   // 【追加 0.12201】段落の前と後のあき
    // 最後の行から次の段落への送り (後ろの組) は、行の高さとの差を下の余白で足す
    if (p.feed && p.feed.wrap !== undefined && ps && lh !== null) {
      const end = fd !== null ? fd : pitchMm + extraMm(linePt);
      if (Math.abs(end - lh) > 0.005) el.style.marginBottom = (end - lh).toFixed(2) + 'mm';
    }
    // 【追加 0.261】罫線の枠の中の 1 列の行 (段落に戻した行) の罫線
    if (p.rule?.lines) {
      el.classList.add('jtd-ruled');
      if (p.rule.lines.join) el.style.insetBlockStart = 'max(0px, (1.15em - var(--jtd-plh, var(--jtd-lh, 1em))) / 2)';   // 【追加 0.12201】古い一太郎は、表の行と同じく行の高さの中央
      el._jtdRow = p.rule;
      el._jtdUnit = gridUnit(maxOf(p.rule.cells.map(c => c.right), p.rule.width || 0));   // 【変更 0.3541】Math.max(...) をやめた (0.418 のレビューの O7)
      // 【追加 0.12541】箱の左の線より内側から始まるセル (左が 0 でない) は、そのぶん字を右へ寄せる (一太郎の PDF で、左が 2 のセルの字が半角 1 つ右)
      const cl = p.rule.cells[0]?.left || 0;
      if (cl > 0 && !vert && !el.style.paddingInlineStart) el.style.paddingInlineStart = (cl * el._jtdUnit).toFixed(2) + 'px';
    }
    // 【追加 0.263】タブ。一太郎はタブの位置を字の桁で数える (全角 = 2 桁、半角 = 1 桁)。タブは次のタブ位置の桁まで進み、
    // 文字がちょうどタブ位置で終わっていても次の位置へ進む。文書F の担当幹事の一覧 8 行の一太郎の PDF の位置が、すべて
    // 「4 字 (8 桁) ごと」のこの数え方で合った (CSS の tab-size は実際の文字の幅で測るので、タブ位置の手前ぎりぎりで終わる
    // 行で 1 つ手前の位置に止まってしまい、0.262 では列がそろわなかった)。タブは幅を決めた空白 (.jtd-tab) に置き換える
    let col = 0;
    if (ind?.firstLeft) col = ind.mm ? (tabPitch ? Math.round(ind.firstLeft / 100 / (tabPitch / 2)) : 0) : ind.firstLeft;
    // 【追加 0.266】今の横の位置 (mm、本文の左端から)。文字は Qolédé の字送り (半角の桁 = tabPitch / 2) で進み、
    // タブは一太郎のタブ位置の mm (タブ位置の一覧の間隔 ÷ 桁数 × 桁) まで進む。一太郎の 1 字 (文書F は 3.72 mm) と
    // Qolédé の 1 字 (3.57 mm) の違いで、右の列ほどずれていたのを、タブのところで一太郎の位置に戻す
    let xMm = tabPitch ? col * tabPitch / 2 : 0;
    // 【追加 0.14351】本文の行は、行のタブ指定 (0x2A) の位置へ順に送り、使い切った後と指定の無い行は 4 字ごと (一太郎の PDF と比べた。
    // ほかの行の指定は使わない)。表のセルと枠の中は確かめていないので、文書の最初の指定の間隔のまま
    const perLine = !p.inCell && !boxPt && !boxTable;
    const ownTabs = perLine ? (p.tabs || []).map(v => v / 100) : [];
    const stepCols = perLine ? 8 : p.inCell && !(fmTabMm > 0) ? 4 : tabCols;   // 【変更 0.14451】表の欄の中で 0x2A の指定が無いタブは半角 4 字ごと (PDF と照合)
    const stopMm = tabPitch && fmTabMm > 0 && !perLine ? fmTabMm / tabCols : (tabPitch || 0) / 2;
    // 【追加 0.14391】タブ指定のある行は、タブの幅を「指定の位置 − 実際に描く位置」にする。字下げは桁に丸めず mm のまま使い、
    // 中黒 U+00B7 は描く幅の 1 桁に数える (全角の 2 桁に数えると、タブが約 1.6 mm 手前で止まった。一太郎の PDF と比べた)
    if (ownTabs.length && tabPitch && ind?.mm && ind.firstLeft) xMm = ind.firstLeft / 100;
    let varied = false;   // 今の字の書体が、字ごとに幅の違うものか
    let narrow = '';   // 【追加 0.18211】古い一太郎の半角の箱の字を測る書体 (font-family)
    let west = '', westD = '', runMm = 0;   // 【追加 0.12221】今の字の英字・数字の書体 (font-family。漢字と同じなら空) と、字の大きさ (mm)
    const plain = (s: string, into: Node) => {   // 文字 s を into に足す。半角の続きは箱に入れ、桁 (col) と位置 (xMm) を進める
      let extra = 0;   // 欧文の書体の並びの、半角の桁で数えた幅との差 (mm)
      // 半角の文字 (英数字・記号・半角カナ) は字送りが半分なので、字間も半分にする
      // 【変更 0.282】半角の空白は、一太郎の半角の字送り (文字の大きさの半分 + 字間の半分) の幅にする。書体 (游明朝など) の半角の空白は
      // それより細く、空白でそろえた列 (ある工事の「（ア）工事工程表␣␣…３部」) が行ごとに 98.5〜113.4 mm に散らばっていた。
      // 空白の文字は箱の中に残す (写し取り・検索で消えないように)
      s.split(/([ -~｡-ﾟ]+)/).forEach((x, i) => {
        if (!x) return;
        if (!(i % 2)) {
          // 【追加 0.12211】字ごとに幅の違う書体 (ＭＳ Ｐ明朝 など) の全角の空白は字より細いが、一太郎は全角 1 字の幅で送る。幅を決めた箱に入れる (CSS の .jtd-sf)
          if (varied) for (const y of x.split(/(　)/)) { if (y) into.appendChild(y === '　' ? htmlEl('span', 'jtd-sf', y) : document.createTextNode(y)); }
          else into.appendChild(document.createTextNode(x));
          return;
        }
        x.split(/( +)/).forEach((y, j) => {
          if (!y) return;
          // 1 個ずつの箱にする (並び全体を 1 つの箱にすると行末で途中から折り返せず、並びごと次の行へ送られて行が増えた)。
          // 幅は CSS の .jtd-sp (その文字の大きさの半分 + 字間の半分。文字の大きさを変えた段落でも一太郎の半角 1 字と同じ)
          if (j % 2 && tabPitch) { for (const c of y) into.appendChild(htmlEl('span', 'jtd-sp', c)); }
          // 【追加 0.14491】古い一太郎の本文の 1 バイトの字は固定幅 (全角の半分)。字ごとに幅を決めた箱に入れる (比べて確かめる前の試し)
          else if (fm?.oldFigs && tabPitch && !west && !westD) {
            // 【追加 0.18301】比例幅の書体の m や W を半角に縮めると、約 6 割になって線が薄く n のように見える。そういう字のある語は、語の
            // 全部を、半角の形を持つ固定幅の書体 (ＭＳ 明朝・ＭＳ ゴシック) で描く (1 字だけ書体を替えると、語の中で太さが混じって見えた)
            // 【変更 0.18311】ゴシックか明朝かは、並びの初めの書体の名前で決める (後ろの既定の書体や総称まで見ると、明朝の文書でも
            // ゴシックになった)。名前で分からないときだけ、並びの総称を見る
            const head = narrow.split(',')[0]!;
            const mono = /ゴシック|Gothic/i.test(head) || (!/明朝|Mincho|Times|Century/i.test(head) && /sans-serif\s*$/.test(narrow)) ? '"ＭＳ ゴシック", "MS Gothic", monospace' : '"ＭＳ 明朝", "MS Mincho", monospace';
            const font = [...y].some(c => { const w = westEm(c, narrow); return w > 0.75 && westEm(c, mono) < w; }) ? mono : '';
            for (const c of y) {
            const w = westEm(c, font || narrow);
            // 【変更 0.18281】縦書きでなければ、字の形は ::before の箱 (.jtd-sx と同じ寸法) で描き、字そのものは大きさ 0 で置いて検索と写しに使う。
            // 箱 (inline-block) に字を入れて並べると、語が画面内の検索で見つからなかった。字送りだけで並べる形 (0.14681) は、広い字の高さと字の間がずれた
            if (!vert) {
              const b = htmlEl('span', 'jtd-hw');
              b.appendChild(htmlEl('i', undefined, c));
              b.dataset.c = c;
              if (font) b.style.fontFamily = font;
              if (w > 0.52) b.style.setProperty('--jtd-sx', (0.5 / w).toFixed(3));
              into.appendChild(b);
              continue;
            }
            const b = htmlEl('span', 'jtd-sx', c);
            b.style.setProperty('--jtd-cw', '0.5');
            if (font) b.style.fontFamily = font;
            // 【追加 0.18211】字の形が半角の箱より広い字は、箱の幅まで横に縮める (箱の幅は変えない)。隣の字と重なっていた
            if (w > 0.52) { b.style.setProperty('--jtd-sx', (0.5 / w).toFixed(3)); b.style.inlineSize = 'calc(0.5em + var(--jtd-ls, 0em) * 0.5)'; }
            into.appendChild(b);
          } }
          else if (west || westD) {   // 半角カナと半角の括弧は漢字の書体のまま
            for (const z of y.split(west === westD ? /([!-'*-Z\\^-z|~]+)/ : /([!-'*-/:-Z\\^-z|~]+)/)) {
              if (!z) continue;
              const w = /^[｡-ﾟ()[\]{}]/.test(z) ? '' : /^\d/.test(z) ? westD : west, e = htmlEl('span', w ? 'jtd-w' : 'jtd-h', z);
              if (w) { e.style.fontFamily = w; extra += westEm(z, w) * runMm - z.length * (tabPitch || 0) / 2; }
              into.appendChild(e);
            }
            if (j === 0 && i > 1 && (/^\d/.test(y) ? westD : /^[A-Za-z]/.test(y) && west) && GAPS.test(s.split(/([ -~｡-ﾟ]+)/)[i - 1].slice(-1))) extra += runMm / 4;
          }
          else into.appendChild(htmlEl('span', 'jtd-h', y));
        });
      });
      if (ownTabs.length && tabPitch) extra -= (s.split('\u00B7').length - 1) * tabPitch / 2;   // 【追加 0.14391】
      const n = cols(s);
      col += n;
      if (tabPitch) { xMm += n * tabPitch / 2 + extra; col += extra / (tabPitch / 2); }
    };
    const withTabs = (s: string) => {   // タブを、次のタブの位置までの空きにする
      const f = document.createDocumentFragment();
      s.split('\t').forEach((x, i) => {
        if (i && tabPitch) {
          const own = ownTabs.find(v => v > xMm + 0.05);
          // 【追加 0.14451】1 行の字数を指定する文書 (字間の割合が無い) の本文で、行にタブの指定が無ければ、字の大きさ × 4 の倍数 (字間を含まない。PDF と照合)
          const byEm = own === undefined && !ownTabs.length && perLine && !fm?.oldFigs && ps && ps.charPitch === undefined ? ps.fontPt * 25.4 / 72 * 4 : 0;
          const emTo = byEm ? (Math.floor(xMm / byEm + 0.001) + 1) * byEm : undefined;
          const next = own !== undefined ? Math.round(own / (tabPitch / 2)) : emTo !== undefined ? Math.round(emTo / (tabPitch / 2)) : (Math.floor(col / stepCols) + 1) * stepCols;
          // 【変更 0.803】箱の中にタブの文字を残す (選んで写すとタブが入る。見た目は CSS で字の大きさ 0)。0.766 までは空の箱で、
          // 選んだ文字からタブが消え、項目名と値がつながった (0.680 のレビューの JTD タブの文字選択)
          const t = htmlEl('span', 'jtd-tab', '\t');
          const to = own ?? emTo ?? next * stopMm;   // 【変更 0.266】一太郎のタブ位置 (mm)
          t.style.inlineSize = Math.max(0, to - xMm).toFixed(2) + 'mm';   // 【変更 0.275】縦書きでは高さ
          f.appendChild(t);
          col = next;
          xMm = Math.max(to, xMm);
        } else if (i) f.appendChild(document.createTextNode('\t'));
        if (x) plain(x, f);
      });
      return f;
    };
    // 【追加 0.282】段落の末尾の空白 (半角・全角) は描かない。行末の空白を次の行へ送る (break-spaces) と、末尾の空白だけの行が
    // 足されてしまう (ある工事は 696 段落のうち 109 段落が空白で終わり、1 枚増えた)。一太郎は末尾の空白で行を足さない
    // 【追加 0.12851】右寄せの段落の最後の行は、末尾の全角の空白も幅に数える (一太郎の PDF では、空白の数だけ字が右の端から左に出る)。
    // 末尾の並びに半角の空白が混じるものと、空白だけの行は、これまでどおり描かない
    const all = p.runs.map(r => (r.anchor === undefined ? r.text || '' : '')).join('');
    // 【追加 0.13211】表の欄の右寄せ・中央寄せは、末尾の半角の空白も幅に数える (一太郎の PDF では、空白のぶん字が左に出る。半角の空白は幅を決めた箱 .jtd-sp になる)
    const keepTail = !wrapLines.has(p) && ((p.align === 'right' && /[^ 　]　+$/.test(all)) || ((p.align === 'right' || p.align === 'center') && (p.boxed !== undefined || !!p.inCell) && /[^ 　] +$/.test(all)));
    const runs = p.runs.slice();
    let ulTail = false;   // 【追加 0.13561】下線のある末尾の空白は、線を出すために残す (幅を持たない箱に入れて、行は増やさない)
    for (let k = keepTail ? -1 : runs.length - 1; k >= 0; k--) {
      const r = runs[k];
      if (r.anchor !== undefined) continue;
      if (r.ruby || typeof r.text !== 'string') break;
      const t = r.text.replace(/[ 　]+$/, '');
      if (t === r.text) break;
      runs[k] = { ...r, text: t };
      ulTail ||= !!r.style?.underline;
      if (ulTail) runs.splice(k + 1, 0, { ...r, text: r.text.slice(t.length), tail: true });
      if (t) break;
    }
    // 【追加 0.351】LineMark の行で改行するとき (fm.blocks.lineMark) は、段落の中で自分では折り返さず (CSS の .jtd-lm)、
    // 一太郎が折り返した所 (lineBreak) でだけ改行する。2 行目からのタブの桁は、字下げの左端から数え直す
    if (useLineMark && !p.free || ours.has(p)) el.classList.add('jtd-lm');   // 【変更 0.393】LineMark の行が届かない段落は折り返す
    const leftCol = ind?.left ? (ind.mm ? (tabPitch ? Math.round(ind.left / 100 / (tabPitch / 2)) : 0) : ind.left) : 0;
    // 【追加 0.3142】目次の行 (リーダーの印がある段落)。見出し・リーダー・ページ番号の 3 つの箱に分け、リーダーが残りの幅を埋めて
    // ページ番号を行 (表のセルの中ならセル) の右端にそろえる (CSS の .jtd-toc)。点は CSS で描く (字にすると写した文字や検索に入る)
    const li = runs.findIndex((r) => r.leader !== undefined);
    let tocNum: HTMLElement | null = null;
    let dest: HTMLElement = el, tailBox: HTMLElement | null = null;
    if (li >= 0) {
      el.classList.add('jtd-toc');
      const head = htmlEl('span', 'jtd-toc-t'), ldr = htmlEl('span', 'jtd-ldr jtd-ldr-' + runs[li].leader);
      tocNum = htmlEl('span', 'jtd-toc-n');
      el.append(head, ldr, tocNum);
      dest = head;
    }
    for (const r of runs) {
      if (r.leader !== undefined) { if (tocNum) dest = tocNum; continue; }
      if (r.lineBreak) {
        if (useLineMark || r.hard) { dest.appendChild(htmlEl('br')); col = leftCol; xMm = tabPitch ? col * tabPitch / 2 : 0; }
        if (r.hard && r === runs[runs.length - 1]) dest.appendChild(document.createTextNode('\u200b'));   // 【追加 0.12921】改行で終わる段落は空の行が 1 つ増える
        continue; }
      if (r.anchor !== undefined) { const a = htmlEl('span', 'jtd-anchor'); a.dataset.anchor = String(r.anchor); dest.appendChild(a);
        const fr = inlineOf(r.anchor);
        if (fr && ps) {   // 【追加 0.12421】字のように並ぶ枠: 枠の大きさの字と同じに場所を取る (行の高さは枠の高さ + 行間、基準線は下から高さの 0.12)
          const h = fr[2] / 100, row = h <= ps.fontPt * 25.4 / 72 * 1.05 ? h : Math.max(h, pitchMm + extraMm(h * 72 / 25.4));   // 字より小さい枠は行を高くしない
          a.style.cssText = 'display:inline-block;width:' + fr[1] / 100 + 'mm;height:' + row.toFixed(2) + 'mm;vertical-align:' + (-0.12 * h - (row - h) / 2).toFixed(2) + 'mm';
          a.dataset.inl = ((row - h) / 2).toFixed(2);
        }
        continue; }
      const face = r.style?.font !== undefined ? fontNames.get(r.style.font) : undefined;   // 【追加 0.261】書体
      varied = VARIED.test(face || docFont);
      // 【変更 0.18321】書体の指定が無い字は、頁の表示の書体 (30-viewers.css の .jtd-page) で測る。host (画面の側) の書体で測ると、
      // 表示と違う書体の幅になり、固定幅で描く半角がゴシックになった
      narrow = face ? fontStack([face, ...docFaces()]) : docFont || PAGE_FONT;
      const own = isWest(face) && !vert ? face : '';   // 【追加 0.12221】
      const stack = (n: string) => n ? fontStack([n, ...docFaces()]) : '';   // 名前 n の書体を先にした font-family (n が空なら空)
      west = stack(face ? own : docWest); westD = stack(face ? own : docDigit); runMm = (r.style?.sizePt || basePt || boxPt || ps?.fontPt || 10) * 25.4 / 72;
      let node: Node;
      // 【追加 0.3141】縦中横。2 字までの半角は 1 字の場所に横に並べる (CSS の .jtd-tcy、横書きでは何もしない)。全角の字や 3 字以上は今のまま
      if (r.tcy && /^[ -~]{1,2}$/.test(r.text)) { node = htmlEl('span', 'jtd-tcy', r.text); col += 2; if (tabPitch) xMm += tabPitch; }
      else if (r.ruby) { node = htmlEl('ruby'); node.appendChild(document.createTextNode(r.text)); node.appendChild(htmlEl('rt', null, r.ruby)); const n = cols(r.text); col += n; if (tabPitch) xMm += n * tabPitch / 2; }
      else if (r.style && (r.style.scaleX || r.style.scaleY) && !r.text.includes('\t')) {
        // 【追加 0.401】横の倍率。1 字ずつ、幅を倍率どおりにした箱に入れ、字の形を横に縮める (CSS の .jtd-sx)。
        // 箱にするのは、字の形を縮めるだけ (transform) では行の中で占める幅が元のまま残るため。1 字ずつなので箱の間で折り返せる。
        // 【変更 0.481】縦の倍率も。字の形は基準線から上へ伸ばす。縦に伸ばした字は、行送りの指定が無い行 (表の行など) では行を高くし、
        // 行送りの指定がある行では高くしない (指定のとおりで、字が重なってもよい)。一太郎ビューア 2022 で確かめた
        // (analysis_result/computer_use_probe/縦倍率と行送りの対照実験.md)
        const f = document.createDocumentFragment(), k = (r.style.scaleX || 100) / 100, ky = (r.style.scaleY || 100) / 100;
        for (const ch of r.text) {
          const half = /[ -~｡-ﾟ]/.test(ch);
          const b = htmlEl('span', 'jtd-sx', ch);
          b.style.setProperty('--jtd-sx', String(k));
          if (ky !== 1) {
            b.style.setProperty('--jtd-sy', String(ky));
            if (ky > 1 && lh === null) b.classList.add(fm?.oldFigs ? 'jtd-sy-up' : 'jtd-sy-gap');   // 【変更 0.3411】行送りを決めた段落 (lh) では高くしない (0.524 の形で fd が null でも lh はある。コードレビュー 0.2905 の L-3)
          }
          if (half) b.style.setProperty('--jtd-cw', '0.5');
          f.appendChild(b);
          col += half ? 1 : 2;
          if (tabPitch) xMm += (half ? 1 : 2) * tabPitch / 2;
        }
        node = f;
      }
      else node = withTabs(r.text);   // 【変更 0.263】タブと半角の文字
      const st: JtdxPara['runs'][number]['style'] = r.style || {};
      // 【変更 0.12681】字間は単位が 2 通り (1/100 mm と、字の大きさの 1/1024)。どちらも mm にそろえる。上下の位置も同じく 2 通り (字の大きさの % と 1/100 mm。正が下)
      const stMm = (st.sizePt || basePt || boxPt || (ps ? ps.fontPt : 10.5)) * 25.4 / 72;
      const csMm = st.spacing ? st.spacing / 100 : st.spacingRel ? st.spacingRel / 1024 * stMm : 0;
      const shiftMm = st.shiftMm ? st.shiftMm / 100 : st.shiftPct ? st.shiftPct / 100 * stMm : 0;
      if (st.bold || st.italic || st.sizePt || st.color || st.underline || st.strike || st.emphasis || csMm || (shiftMm && !fm?.oldFigs) || face || (fm?.oldFigs && st.baseline) || st.old || st.reverse || st.back || st.shade || ownPt) {
        const sp = htmlEl('span');
        if (face) sp.style.fontFamily = fontStack(isWest(face) ? [face, ...docFaces()] : [face]);
        if (st.bold) sp.style.fontWeight = 'bold';
        if (st.italic) sp.style.fontStyle = 'italic';
        if (adv && ps && (face || st.bold || st.sizePt)) adv.use(sp, face ? fontStack([face]) : baseFont, st.sizePt || basePt || boxPt || ps.fontPt, !!st.bold);
        if (st.sizePt) sp.style.fontSize = st.sizePt + 'pt';
        else if (ownPt && ps) { sp.style.fontSize = ps.fontPt + 'pt'; if (!face && !st.bold) adv?.use(sp, baseFont, ps.fontPt, false); }   // 【追加 0.12201】大きさの指定の無い字は標準の大きさ (段落の字の大きさは、行のいちばん大きい字)
        // 【追加 0.10862】標準より大きな字の行は、行送りに字の大きさの差を足した高さにする (行間を同じに保つ)。一太郎の PDF で、
        // 行送り 5.60 mm・標準 10.5 pt の文書の 20 pt の行は 8.96 mm、15 pt の行は 7.19 mm (= 行送り + 大きさの差) だった。
        // 0.10861 までは字の大きさ (1em) を上限にしていたので、大きな字の行が一太郎より 1 mm ほど低く、後ろの行が上へずれていた。
        // 改行幅を決めた段落 (表の行の改行幅を受けたセルの段落も) は、大きな字があっても決めた幅のまま (年次計画の表で確かめた)
        if (st.sizePt && ps && lh === null && !ownPt && st.sizePt > ps.fontPt + 0.01 && !oneLine(st.sizePt)) sp.style.lineHeight = 'calc(var(--jtd-plh, var(--jtd-lh)) + ' + ((st.sizePt - ps.fontPt) * 25.4 / 72).toFixed(2) + 'mm)';
        if (st.color) sp.style.color = st.color;
        // 【追加 0.18161】反転の字は字の色 (指定が無ければ黒) で後ろを塗り、字を白に。段落の背景の色は後ろに塗る
        if (st.reverse) { sp.style.backgroundColor = st.color || '#000000'; sp.style.color = '#ffffff'; }
        else if (st.shade || st.back) sp.style.backgroundColor = st.shade || st.back!;
        if (csMm < 0 && !r.fit) { sp.classList.add('jtd-cs'); sp.style.setProperty('--jtd-cs', +csMm.toFixed(3) + 'mm'); }   /* 【追加 0.12631】字の字間 */
        if (shiftMm && !fm?.oldFigs) { sp.style.position = 'relative'; sp.style.insetBlockStart = +shiftMm.toFixed(2) + 'mm'; }   // 【追加 0.12681】上下の位置 (行の高さは変えない)
        if (st.underline) { sp.style.textDecoration = 'underline'; sp.classList.add('jtd-ul'); if (st.ulColor) sp.style.textDecorationColor = st.ulColor; if (fm?.oldFigs) { if (st.underline === 2) sp.style.textDecorationThickness = '2px'; oldLine(sp, st.underline); } else lineKind(sp, st.underline & 15); }   // 【変更 0.12751】新しい一太郎は線の種類 (lineKind)   // 【変更 0.414】jtd-ul: 横の倍率の箱 (.jtd-sx) にも下線を引く (CSS)
        // 【追加 0.12121】古い一太郎の 1/4 の字: 半分の大きさにして、上付きは字の上半分へ上げる (行の高さは変えない)
        if (fm?.oldFigs && st.baseline) { const half = (st.sizePt || basePt || boxPt || (ps ? ps.fontPt : 10)) / 2; sp.style.fontSize = half + 'pt'; adv?.use(sp, face ? fontStack([face]) : baseFont, half, !!st.bold); if (st.baseline > 0) { sp.style.position = 'relative'; sp.style.insetBlockStart = '-0.9em'; } }
        if (st.emphasis) { sp.style.textEmphasis = 'filled dot'; sp.style.textEmphasisPosition = st.emphasis + ' right'; }
        // 【追加 0.12751】取り消し線は下線と線の種類が違うことがあるので、内側の箱に引く
        if (st.strike) { const s = htmlEl('span', 'jtd-st'); s.style.textDecoration = 'line-through'; lineKind(s, st.strike); s.appendChild(node); node = s; }
        sp.appendChild(node);
        if (st.old) oldFace(sp, st.old);   // 【追加 0.12151】
        node = sp;
      }
      // 右寄せ・中央寄せでは、空白の幅もそのまま数える。【変更 0.13561】古い一太郎は、どの揃えでも幅を持たない箱に入れて字を動かさない
      if (r.tail && (fm?.oldFigs || (p.align !== 'right' && p.align !== 'center'))) {
        // 【追加 0.14351】続く末尾の空白は 1 つの箱にまとめる。分けると幅を持たない箱が同じ位置から描き始め、下線が空白の分だけ左へ寄る
        // 間に挟まる字の無いランの箱は、そのままにする
        if (tailBox?.parentNode === dest) { tailBox.appendChild(node); continue; }
        tailBox = htmlEl('span', 'jtd-ultail'); tailBox.appendChild(node); node = tailBox;
      }
      // 【追加 0.1021】均等割付の幅。字をその幅に広げて並べる (ezpzfile-jtd 0.5.12。CSS の .jtd-fit)。
      // タブの桁は、広げた幅のぶん進める
      if (r.fit && !r.ruby && r.text.trim()) {
        const fitEl = htmlEl('span', 'jtd-fit'), fitMm = r.fit / 20 * (ps && !boxPt ? hCharMm : (boxPt || 12) * 25.4 / 72);   // 【変更 0.12211】値は 1 字を 20 と数えた字数で、標準の 1 字の送りを掛ける (12 pt の文書だけ 1/120 インチと同じになる)   // 【変更 0.3411】名前を fw から fitEl に (外の fw (折返しの行送り) を隠していた。コードレビュー 0.2905 の N-2)
        fitEl.style[vert ? 'height' : 'width'] = fitMm.toFixed(2) + 'mm';   // 【変更 0.6902】縦書きは高さ (行の向き)
        // 【追加 0.12211】一太郎は、余りを (字数 − 1) で割って字の間に同じだけ足し、両端をそろえる。ブラウザの両端ぞろえは余りの一部を両端にも置くので、字間で広げる。
        // 字ごとに幅の違う書体は余りを計算できないので、ブラウザに任せる
        const n = [...r.text].length, unit = ps && !boxPt ? hCharMm * (r.style?.sizePt || basePt || ps.fontPt) / ps.fontPt : (r.style?.sizePt || boxPt || 12) * 25.4 / 72, over = fitMm - cols(r.text) / 2 * unit;
        if (!varied && n > 1 && over >= 0 && !r.style?.scaleX) { fitEl.classList.add('jtd-fx'); fitEl.style.setProperty('--jtd-fx', (over / (n - 1)).toFixed(3) + 'mm'); }
        fitEl.appendChild(node);
        node = fitEl;
        if (tabPitch) { const d = fitMm - cols(r.text) * tabPitch / 2; xMm += d; col += Math.round(d / (tabPitch / 2)); }
      }
      if (csMm < 0 && !r.fit && tabPitch) { const d = [...r.text].length * csMm; xMm += d; col += Math.round(d / (tabPitch / 2)); }   /* 【追加 0.12631】字間のぶん、後ろのタブの桁を進める (一太郎はタブの位置を動かさない) */
      if (r.sq) { const q = htmlEl('span', r.sq > 0 ? 'jtd-sq' : 'jtd-sq jtd-sqo'); q.style.setProperty('--jtd-sq', Math.abs(r.sq).toFixed(3) + 'em'); q.appendChild(node); node = q; }   // 【追加 0.12421】行に入れるために詰めた約物
      if (r.note && hasNotes) { const fr = htmlEl('span', 'jtd-fnref'); fr.appendChild(node); node = fr; }   // 【追加 0.1025】脚注の番号
      dest.appendChild(node);
    }
    // 【変更 0.13651】下線のための箱 (.jtd-ultail) は流れの外なので、ほかに字が無い行は行の高さと基準線が無くなる。空の行と同じ幅の無い字を先に置く
    if (!el.textContent) el.appendChild(document.createTextNode('\u200b'));
    else if (el.querySelector('.jtd-ultail') && [...el.querySelectorAll('.jtd-ultail')].reduce((n, z) => n - z.textContent!.length, el.textContent.length) === 0) el.prepend('\u200b');
    if (el.textContent !== '\u200b' && ps) { trimMarks(el); if (el.querySelector('.jtd-w')) westGaps(el); }
    return el;
  };
  // 【追加 0.1025】脚注 1 つの段落 (頭に番号)
  const noteEls = (nt: { marker: string; blocks: JtdxBlocks }) => {
    const out: HTMLElement[] = [];
    nt.blocks.forEach((bl, k) => {
      if (bl.type !== 'paragraph') return;
      const q: JtdxPara = k === 0 && nt.marker ? { ...bl, runs: [{ text: nt.marker + ' ', style: {}, ruby: null, inline: true }, ...bl.runs] } : bl;
      const el = fParaEl(q);
      el.classList.remove('jtd-lm');
      out.push(el);
    });
    return out;
  };
  // 【追加 0.260】書式付きの表 (jtd_ezpz.js の tableHtml を DOM にした)。セルの左端の位置 (字の格子) を全部の行で集めて列にし、
  // セルは次のセルの左端まで広げる。【変更 0.261】表の幅と左の位置は字の格子のとおり。罫線は drawRules が SVG で引く
  const fTable = (t: JtdxTable) => {
    const spans = t.rows.map((r) => r.cells.map((c, i) => {
      const l = c.left, rr = i + 1 < r.cells.length ? r.cells[i + 1].left : Math.max(c.right, l + 1);
      return [l, Math.max(rr, l + 1)];
    }));
    // 【追加 0.13151】行の書式 0x02 (1 行の字数 n) のある行は、格子 1 つが本文の幅 ÷ (2 × n)。表が本文の幅を超えても縮めない
    const ownUnit = (r: JtdxRow) => (ps && !vert && !boxPt && r.grid && pageCols <= 1 ? innerW / (2 * r.grid) : 0);
    let right = 0;
    for (const r of t.rows) if (!ownUnit(r)) right = maxOf(r.cells.map(c => c.right), right || t.width || 0);
    const unit = gridUnit(Math.max(right || t.width || 0, 1));   // 【追加 0.261】
    const scale = t.rows.map(r => { const u = ownUnit(r); return u ? u / unit : 1; });
    spans.forEach((row, ri) => { if (scale[ri] !== 1) spans[ri] = row.map(([l, r]) => [Math.round(l * scale[ri] * 100) / 100, Math.round(r * scale[ri] * 100) / 100] as [number, number]); });
    const edges: number[] = [...new Set(spans.flat(2))].sort((a, b) => a - b);
    const col = (x: number) => { let lo = 0, hi = edges.length; while (lo < hi) { const m = (lo + hi) >> 1; if (edges[m] < x) lo = m + 1; else hi = m; } return lo; };   // 位置が何列目の境目か
    const first = edges[0] || 0, total = Math.max(1, (edges[edges.length - 1] || 1) - first), ncols = Math.max(0, edges.length - 1);
    // 【変更 0.3541】Math.max(...) に広げない。セルが約 13 万を超えると呼び出しの上限で例外になった (0.418 のレビューの O7)
    const make = () => {   // 表の枠を作る
      const tb = htmlEl('table', 'jtd-ftbl'), cg = htmlEl('colgroup');
      // 【追加 0.261】格子のとおりの幅と左の位置。【変更 0.6902】縦書きでは高さと上の位置 (行の向きの大きさ)
      tb.style[vert ? 'height' : 'width'] = (total * unit).toFixed(1) + 'px';
      if (vert) tb.style.width = 'auto';   // 【追加 0.6902】CSS の width: 100% (横書きの幅) を使わない
      tb.style[vert ? 'marginTop' : 'marginLeft'] = (first * unit).toFixed(1) + 'px';
      for (let i = 0; i + 1 < edges.length; i++) { const c = htmlEl('col'); c.style[vert ? 'height' : 'width'] = ((edges[i + 1] - edges[i]) / total * 100).toFixed(2) + '%'; cg.appendChild(c); }
      tb.appendChild(cg);
      return tb;
    };
    const gap = (k: number) => { const td = htmlEl('td', 'gap'); td.colSpan = k; return td; };   // k 列分の空のセル
    // 【変更 0.12111】段落スタイルの行送りで詰めた行のある表の、その行送り (mm、無ければ 0)
    let tight = 0;
    for (const r of t.rows) { const f = r.tight ? feedMm(r.feed) : null; if (f && f < pitchMm) { tight = f; break; } }
    const turns = new Map<HTMLElement, number>();   // 【追加 0.12201】次の用紙から始まる行
    // 【追加 0.13591】行取りの文書の表の「行の大きさ」(pt): 見える字の最大、無ければ欄の段落の行末の印の字の最大、それも無ければ上の行
    const shrink = !!ps?.lineGrid && !vert && !boxPt && !boxTable && !fm?.oldFigs;
    let rowSize = 0;
    const sizeOf = (r: JtdxRow) => {
      const ps1 = r.cells.flatMap(c => c.paragraphs);
      if (ps1.some(pp => pp.runs.some(ru => ru.anchor !== undefined))) return rowSize = 0;   // 図のある行は変えない
      const seen = ps1.flatMap(pp => pp.runs).filter(ru => /[^\s\u0000-\u001f\u200b\ufeff]/.test(ru.text)).map(ru => (ru.style?.sizePt || ps!.fontPt) * (ru.style?.scaleY || 100) / 100);
      const marks = seen.length ? seen : ps1.map(pp => pp.brPt || pp.look?.sizePt || 0).filter(v => v > 0);
      return rowSize = marks.length ? Math.max(...marks) : rowSize;
    };
    const rows = t.rows.map((r, ri) => {
      const tr: JtdRuledEl = htmlEl('tr', r.ruled ? 'ruled' : null);
      if (r.page) turns.set(tr, r.page);
      ends(r, tr);
      // 【追加 0.261】行の高さはその行の改行幅 (無ければ標準の行送り) より低くしない。罫線は drawRules で引く
      const rowPt = fm?.oldFigs ? 0 : Math.max(runsPt(r.cells.flatMap(c => c.paragraphs.flatMap(pp => pp.runs))), r.brPt || boxPt || ps?.fontPt || 0, ...r.cells.flatMap(c => c.paragraphs.map(pp => (pp.runs.length ? markPt(pp) : pp.brPt || pp.look?.sizePt || boxPt || ps?.fontPt || 0))));   // 【追加 0.12201】行のいちばん大きい字 (字が無ければ行の終わりの印の大きさ)
      const is9 = r.feed?.kind === 9 && !!ps && !fm?.oldFigs && !boxPt;   // 【追加 0.13021】
      if (is9) for (const c of r.cells) for (const pp of c.paragraphs) nine.add(pp);
      // 【追加 0.13241】種類 9 で 1 行の字数のある行は、見える字の最大の大きさ (指定の無い字は標準) + 行間の全体に割合を掛ける (標準の字より低くもなる)
      const seenPt = is9 && r.grid && r.feed!.value > 0 ? Math.max(0, ...r.cells.flatMap(c => c.paragraphs.flatMap(pp => pp.runs)).filter(ru => ru.anchor === undefined && /[^\s\u0000-\u001f]/.test(ru.text)).map(ru => (ru.style?.sizePt || ps!.fontPt) * (ru.style?.scaleY || 100) / 100)) : 0;
      const rh = seenPt ? down((pitchMm + (seenPt - ps!.fontPt) * 25.4 / 72) * r.feed!.value / 1000) : feedMm(r.feed, is9 ? setPt(r.cells.flatMap(c => c.paragraphs.flatMap(pp => pp.runs))) : rowPt);
      let minMm = rh !== null ? rh : boxTable ? boxTable.pitch + (rowPt - boxPt) * 25.4 / 72 : pitchMm + extraMm(rowPt);
      if (r.tight && minMm < (boxTable ? boxTable.pitch : pitchMm)) tr.classList.add('jtd-tight');
      else if (rh === null && tight && !r.cells.some(c => c.paragraphs.some(pp => pp.runs.some(ru => ru.text)))) { minMm = tight; tr.classList.add('jtd-tight'); }   // 字の無い行 (起案欄の先頭の空の行)
      // 【追加 0.13591】行の大きさが標準の字より小さい行は、行の送り = 文書の行の送り − (標準の字 − 行の大きさ)。行の中のどの段落も同じ送り
      const size = shrink ? sizeOf(r) : 0, small = size > 0 && size < ps!.fontPt - 0.01 && rh === null && !r.cells.some(c => c.paragraphs.some(pp => pp.feed));
      // 【追加 0.14351】行取りでない文書の、改行幅が割合 (種類 2〜6) で行の字の大きさ (行の印 0x01) が標準より小さい行は、割合の行送りから大きさの差を引く。
      // /PageMark のある文書だけ (一太郎の PDF と 1 文書で合わせた)
      const rowPtOwn = Math.max(0, ...r.cells.flatMap(c => c.paragraphs.map(pp => pp.grid?.[0] || 0)));
      const ratio = !shrink && !!ps && !ps.lineGrid && !boxPt && !boxTable && fm?.blocks.pageMark !== undefined && rh !== null && r.feed!.kind >= 2 && r.feed!.kind <= 6
        && rowPtOwn > 0 && rowPtOwn < ps.fontPt - 0.01 && rowPt <= ps.fontPt + 0.01;
      const smallMm = ratio ? rh! - (ps!.fontPt - rowPtOwn) * 25.4 / 72 : small ? pitchMm - (ps!.fontPt - size) * 25.4 / 72 : 0;
      if (smallMm > 0) { minMm = smallMm; tr.classList.add('jtd-tight'); }
      tr.style[vert ? 'width' : 'height'] = minMm.toFixed(2) + 'mm';   // 【変更 0.6902】縦書きは行の幅
      if (r.lines) { tr.classList.add('jtd-ruled'); tr._jtdRow = r; tr._jtdUnit = unit * scale[ri]; }
      let at = 0;
      r.cells.forEach((c, ci) => {
        const a = col(spans[ri][ci][0]), b = col(spans[ri][ci][1]);
        if (a > at) tr.appendChild(gap(a - at));
        const span = Math.max(1, b - a), td: JtdCellEl = htmlEl('td');
        td._jtdCell = c;   // 【追加 0.1026】
        td.colSpan = span;
        // 【変更 0.1021】セルの文字揃えがあれば段落の揃えより先 (ezpzfile-jtd 0.5.12 の own。学校便りの予定表は日付が下、曜日が中央)
        // 【追加 0.12141】次の行へ続く行 (wrap) は、セルの幅いっぱいに広げる。広げるのは、余りが半角 1 字で、次の行の同じセル (間に横線の無いもの) に字のある行だけ
        // (一太郎の PDF では、余りが半角 1 字の行は 116 行中 112 行が広がり、半角 2〜6 字の行は 114 行のどれも広がらなかった)
        const stdPt = ps?.fontPt;
        const wide = (p: JtdxPara) => {   // セルの行 p を、セルの幅いっぱいに広げるか
          if (!p.wrap || !ps || ps.justify !== undefined || p.look?.pitch !== undefined) return false;
          // 字の大きさが標準でない行と、空白で終わる行 (手で空白を打って行を合わせたもの) は広がらない
          if (p.runs.some(r => r.anchor !== undefined || (r.style?.sizePt && r.style.sizePt !== stdPt)) || /\s$/.test(p.runs.map(r => r.text).join(''))) return false;
          const next = t.rows[ri + 1]?.cells.find(d => d.left === c.left && d.right === c.right);
          if (!next?.up || !next.paragraphs[0]?.runs.some(r => r.text.trim())) return false;   // up: 間に横線が無い (同じセルの続き)
          return (c.right - c.left) / 2 - cols(p.runs.map(r => r.text).join('')) === 1;
        };
        // 【追加 0.13061】td は次の欄の左の位置まである。中央寄せの字は欄の左右の位置の中点、右寄せの字は欄の右の位置にそろえる。
        // 折り返しの幅は変えないよう、組んだ後の位置だけをずらす
        const gapPx = c.right > c.left ? Math.max(0, spans[ri][ci][1] - c.right * scale[ri]) * unit : 0;
        for (const p of c.paragraphs) {   // 【変更 0.261】行の改行幅
          const el = fParaEl({ ...p, inCell: true, ...(p.feed ? {} : { feed: r.feed }), ...(c.align ? { align: c.align } : {}) }, wide(p));
          if (smallMm > 0) { el.style.lineHeight = smallMm.toFixed(2) + 'mm'; el.style.setProperty('--jtd-plh', smallMm.toFixed(2) + 'mm'); el.style.removeProperty('--jtd-dy'); }
          const al = c.align || p.align, back = al === 'center' ? gapPx / 2 : al === 'right' ? gapPx : 0;
          if (back > 0) el.style.translate = vert ? `0 ${(-back).toFixed(1)}px` : `${(-back).toFixed(1)}px 0`;
          // 【追加 0.18231】大きい字の行は、字の位置の目盛りが「字の大きさ ÷ 4」に広がる (背表紙の題名の列が重ならない)。
          // 1 字だけの全角 1 字分の欄に限る。罫線は本文の目盛りのまま、字は欄からはみ出してよい
          const big = bigTickShift(p, c, ps && !vert && !boxPt ? ps.fontPt : 0, unit);
          if (big > 0) el.style.translate = `${(big - back).toFixed(1)}px 0`;
          td.appendChild(el);
        }
        // 【追加 0.11961】古い一太郎の罫線のある行は、字を行の高さの中央に置く (行の境の横線が、上下の字のちょうど間を通る)
        // 【変更 0.12121】行送り 1/2 などの、字より低い行では、字の頭を行の頭にそろえる (一太郎は字を行の頭に置き、足りない分は下へはみ出す)
        if (r.lines?.join) for (const e of td.children) (e as HTMLElement).style.insetBlockStart = 'max(0px, (1.15em - var(--jtd-plh, var(--jtd-lh, 1em))) / 2)';
        if (c.shade) td.style.backgroundColor = c.shade;   // 【追加 0.1021】網掛け (文字と罫線の下)
        tr.appendChild(td);
        at = a + span;
      });
      if (at < ncols) tr.appendChild(gap(ncols - at));
      return tr;
    });
    return { make, rows, turns };
  };
  // 【追加 0.260】画像・図形を、本文の目印 (U+0002) のある行を基準に、Frame の座標の位置へ重ねる。
  //   x は本文の領域 (余白の内側) の左端から、y は目印のある行の上端から (0.01mm)。sample の PDF と見比べた推測 (jtdviewer.html と同じ)。
  //   目印と画像の参照 (model.anchors) はどちらも本文の中の順に並ぶので、数が同じときだけ順番で対応させる。
  //   用紙の下にはみ出す枠は、用紙の中に収まるところまで上げる
  const countMarks = (bs: JtdxBlock[]): number => {
    let k = 0;
    for (const b of bs) {
      if (b.type === 'table') { for (const r of b.rows) for (const c of r.cells) k += countMarks(c.paragraphs); }
      else for (const r of b.runs) if (r.anchor !== undefined) k++;
    }
    return k;
  };
  const marks = fm ? countMarks(fm.blocks) : 0;
  const useFrames = !!fm && !vert && marks > 0 && marks === (model.anchors || []).length;   // 【変更 0.275】縦書きでは重ねない
  const framed = new Set<object>();
  // 【追加 0.1020】文字枠を用紙の上に置く (ezpzfile-jtd 0.5.14 の layout.rs の box_items と web/editor/app.js の枠の描き方を DOM にした)。
  //   位置・大きさは /Frame の種類 2 の枠 (x は本文の左端から、y は目印のある行の上端から。用紙に固定した枠は用紙の左上から)。
  //   線は枠の辺の上に線の幅で引き (二重線は外側の太線と内側の細線で約 4 倍の幅)、影は右下へずらした同じ形 (影のある枠は影の分だけ小さく、
  //   中は白)。塗りは単色かグラデーション (角度 0 が左から右)。文字は枠の余白の内側に、枠の文字の大きさ (無ければ本文の大きさ) で、
  //   行送りは文字の大きさ + 枠の行間 (無ければ 1.25 字)、1 行の字数があればその字数の字送りで (文字の大きさを超えない)、行の中央に組む。
  //   縦書きの枠は右から左へ縦に組む。枠からはみ出た文字は出さない。表は組まない (枠の中の表は見本に無かった)
  // 【変更 0.18231】つながった文字枠は、先頭の文章を枠ごとに分けてから置く
  const textBoxes: JtdxTextBox[] = flowTextBoxes((fm && fm.textBoxes) || [], ps ? ps.fontPt : 10.5, pitchMm);
  const fixedFrames = new Set<number>((fm && fm.fixedFrames) || []);
  const textFrames = new Set<number>((fm && fm.textFrames) || []);   // 【追加 0.1204】本文の領域から測る枠 (語 5 = 1)
  // 【追加 0.1022】回り込み (文字が枠をよけて流れる)。/Frame の語 25 に 0x80・0x100・0x200 のどれかがあり 4 が無い枠 (ezpzfile-jtd 0.5.14)。
  //   目印のある段落の、目印の前に枠と同じ大きさの浮き (CSS の float) を入れ、目印の行から下の行を枠の横の広いほうへ流す
  //   (ezpzfile-jtd も行ごとに枠の横の空きのいちばん広い所に組む)。横に 3 字分の空きが無ければ、画像・図形は文字を枠の下へ送る。
  //   文字枠は段の幅の 9 割以上のものだけ文字を下へ送り (4 mm あける)、狭いものはよけない (事業所ＨＰ作成の手引きの「ここが表示される
  //   部分」の縦の枠の横の行は、一太郎の PDF でも一太郎が折り返した行のまま並ぶ。よけると行が枠の下まで送られた)。
  //   本文の領域の 8 割以上を覆う文字枠 (用紙の飾り枠) はよけない。表のセルの中の目印・同じ高さにもう浮きのある枠はよけない。
  //   浮きを入れて用紙からあふれたら入れない
  const wrapFrames = new Set<number>((fm && fm.wrapFrames) || []);
  const rightFrames = new Set<number>((fm && fm.rightFrames) || []);
  // 【追加 0.3145】右寄せの枠 (/Frame の語 9 が 2)。横の位置は段の右端から測り、枠の右端を段の右端から横の位置 (語 11〜12) だけ左に置く。
  //   見本で 2 つだけ (第１～３種電気主任技術者免状 の 7 枚目の割印の絵、一太郎の PDF では本文の右に置かれ、文字は左を流れる。
  //   0.3144 までは左端から測って本文の左に置いていた)。語 9 が 1 の枠 (3 つ) は中央寄せの見込みだが、PDF で確かめられないので今のまま
  // 【追加 0.12421】枠の置き方の残り。overFrames: 語 21 = 1 の枠。横の空きが 45 mm (SIDE_ROOM) に満たなければ文字を動かさない (本文の幅の 96% 以上の枠は、文字を下へ送る)、
  //   centerFrames: 中央そろえ (語 9 = 1)、bodyFrames: 用紙に固定した枠を本文の左上から測る (語 7 = 0)、
  //   fitFrames: 本文の右にはみ出すとき左へ寄せる絵、inlineFrames: 字のように行に並ぶ枠 (語 6 = 0) の番号・幅・高さ (1/100 mm)
  const overFrames = new Set<number>((fm && fm.overFrames) || []);
  const bandFrames = new Set<number>((fm && fm.bandFrames) || []);   // 【追加 0.12571】語 25 に 4 のある回り込みの枠。0.12561 までは文字がよけないと読んでいた。幅が本文の 96% 以上なら字の行を下へ送り、横が広く空いていれば (SIDE_ROOM_BAND) 文字が横に並ぶ
  const centerFrames = new Set<number>((fm && fm.centerFrames) || []);
  const bodyFrames = new Set<number>((fm && fm.bodyFrames) || []);
  const fitFrames = new Set<number>((fm && fm.fitFrames) || []);
  // 【追加 0.12471】枠の重なりの順 (/Frame の語 4。大きい枠が上)。語 5 が 1 の枠は、本文の字の後ろに置く (その中の順も語 4)。
  // 0.12421 までは「図は画像・文字枠の上」と決めていて、写真の上に置いた矢印が、後から足した写真の下に隠れることがあった。
  // 字の後ろの枠は 0 より小さい z-index (用紙の背景の絵 .jtd-bg よりは上)、ほかは CSS の 1・2 より大きい z-index。順の分からない枠は前のまま
  const frameOrder = new Map<number, [number, number]>(((fm && fm.frameOrder) || []).map(([id, z, behind]) => [id, [z, behind || 0]]));
  const STACK = 40000;   // 語 4 (-32768〜32767) をずらす量
  const stackAt = (el: HTMLElement, id: number | undefined) => { const z = id === undefined ? undefined : frameOrder.get(id); if (z) el.style.zIndex = String(z[0] + (z[1] ? -STACK : STACK)); };
  // 文字枠の中の絵・文字枠は、外の文字枠より上 (塗りのある文字枠に隠れないように)
  const liftOver = (outer: HTMLElement, figs: [object, HTMLElement][]) => { const z = Number(outer.style.zIndex); if (outer.style.zIndex) for (const [, e] of figs) if (!e.style.zIndex || Number(e.style.zIndex) <= z) e.style.zIndex = String(z + 1); return figs; };
  const bands: { pg: JtdPage; y1: number; y2: number }[] = [];   // 【追加 0.12421】行の入らない所 (用紙の上端から px)
  const topOf = (el: HTMLElement) => { let y = 0; for (let e: HTMLElement | null = el; e && e !== page.el; e = e.offsetParent as HTMLElement | null) y += e.offsetTop; return y; };
  const bandAt = (y: number, h: number) => bands.find(o => o.pg === page && y < o.y2 - 1 && y + h > o.y1 + 1);
  // 置いた行が絵に掛かるなら、絵の下へ送る。用紙に入らなければ次の用紙へ (目印のある行は、絵と別れるので送らない)
  const belowBand = (el: HTMLElement, own = false) => {
    // 字の無い行は送らない (絵の高さだけ空の行を入れた文書では、一太郎の PDF でも空の行が絵に重なったまま、後ろの字が絵の下から始まる)
    if (!el.textContent || el.textContent === '\u200b') return;
    const o = bandAt(topOf(el), Math.min(el.offsetHeight, pitchMm * MM));
    if (!o) return;
    const before = el.style.marginTop;
    el.style.marginTop = (parseFloat(before) || 0) + o.y2 - topOf(el) + 'px';
    if (!over()) return;
    el.style.marginTop = before;
    if (!own && page.n > 1) { el.remove(); page.n--; newPage(); page.body.appendChild(el); page.n++; }
  };
  const wraps: { pg: JtdPage; y1: number; y2: number; sp?: HTMLElement }[] = [];
  const logos: HTMLImageElement[] = [];   // 【追加 0.18231】重なる字だけをよけさせる小さい絵
  // 回り込む枠: 目印の前に枠の大きさの空の浮き (float) を置き、本文をその横へ回す。置いた浮きを返し、
  // 回り込めない (表・文字枠の中、書式なし、ほかの浮きと重なる、用紙からあふれる) ときは null
  const wrapAround = (a: HTMLElement, lineTop: number, x: number, y: number, w: number, hh: number, box: boolean): HTMLElement | null => {
    const p = a.closest<HTMLElement>('.jtd-fp');
    if (!p || p.closest('td, .jtd-tbox') || !page.body.contains(p) || !ps) return null;
    const textTop = padT, textBottom = padT + innerH, cl = leftOf(a, page.el), cw = page.cols ? colW : innerW;
    if (box && hh >= innerH * 0.8 && w >= innerW * 0.8) return null;
    let y1 = Math.max(y, lineTop);
    const y2 = Math.min(y + hh, textBottom);
    if (y2 - y1 < 1 || y1 < textTop - 1) return null;
    // 【追加 0.12001】古い一太郎の図は、上の図の下端が 1 行に満たないだけ次の図に掛かることがある。折り返しが元と違うと
    //   もう 1 行ずれるので、2 行までなら、次の図を上の図のすぐ下に置いて文字をよけさせる
    const linePx = ps.fontPt * 96 / 72;
    const near = fm?.oldFigs ? wraps.find(o => o.pg === page && o.y1 < y1 && o.y2 > y1 && o.y2 - y1 < linePx * 3.5) : undefined;
    if (near) y1 = near.y2;
    if (y2 - y1 < 1 || wraps.some(o => o.pg === page && o.y1 < y2 && y1 < o.y2)) return null;
    const cs = getComputedStyle(p), padLeft = parseFloat(cs.paddingLeft) || 0, padRight = parseFloat(cs.paddingRight) || 0;
    let pl = padLeft;
    for (let e: HTMLElement | null = p; e && e !== page.el; e = e.offsetParent as HTMLElement | null) pl += e.offsetLeft;
    const pw = p.clientWidth - padLeft - padRight;
    const segL = x - cl, segR = cl + cw - (x + w), room = ps.fontPt * 96 / 72 * 3;
    const full = box ? w >= cw * 0.9 : true;
    if (box && !full) return null;   // 狭い文字枠は文字を動かさない (一太郎ビューアでも、文字は一太郎が折り返した行のまま横に並ぶ)
    // 【追加 0.12421】横に行の入らない絵: 絵に掛かる行を、絵の下の行 (目印のある行から行送りの整数倍の所) へ送る。絵より上に収まる行は動かさない。
    // これまでは浮きだったので、折り返さない行が浮きの右へはみ出し、絵の上に収まる行も下へ送った
    if (!box && !fm?.oldFigs && Math.max(segL, segR) < room) {
      const step = pitchMm * MM, pt = topOf(p), y3 = step > 0 ? pt + Math.ceil((y2 - pt) / step - 0.05) * step : y2;   // 【変更 0.12571】行の並びは、目印の上端でなく段落の上端から数える (目印は行の上端より少し下にあり、下の行が 1 mm ほど下がっていた)
      const band = { pg: page, y1, y2: Math.max(y2, y3) };
      wraps.push(band); bands.push(band);
      return null;
    }
    const sp = htmlEl('span', 'jtd-wrap');
    sp.setAttribute('aria-hidden', 'true');
    if (Math.max(segL, segR) < room) {
      if (!full) return null;
      sp.style.cssText = 'float:left;width:' + pw.toFixed(1) + 'px';
      p.classList.remove('jtd-lm');   // 【追加 0.12421】折り返さない行 (CSS の white-space: pre) は、幅いっぱいの浮きの下へ回らず、浮きの右へはみ出す
      if (box) y1 = Math.max(y1, lineTop);
    } else if (segR >= segL) sp.style.cssText = 'float:left;width:' + w.toFixed(1) + 'px;margin-left:' + (x - pl).toFixed(1) + 'px';
    else sp.style.cssText = 'float:right;width:' + w.toFixed(1) + 'px;margin-right:' + (pl + pw - (x + w)).toFixed(1) + 'px';
    const gap = box && full && Math.max(segL, segR) < room ? 4 * MM : 0;
    sp.style.height = (Math.min(y2 + gap, textBottom) - y1).toFixed(1) + 'px';
    if (near) sp.style.clear = 'both'; else sp.style.marginTop = (y1 - lineTop).toFixed(1) + 'px';
    a.before(sp);
    if (over()) { sp.remove(); return null; }
    wraps.push({ pg: page, y1, y2, sp });
    return sp;
  };
  // 【追加 0.12381】回して貼った写真 (向きは画像の後ろの記録)。w・hh は置く枠の px。90・270 度は、縦横を入れ替えた大きさの絵を枠のまん中で回す。
  // 位置 (left・top) は枠のままにする。JPEG の EXIF の向きは使わない (記録の角度に含まれていて、使うと 2 重に回る。PDF と 38 個で照合)
  const turnImage = (img: HTMLElement, o: { turn?: number }, w: number, hh: number) => {
    const t = o.turn || 0, deg = t & 0xffff;
    if (!deg) return;
    const side = deg !== 180;
    if (side) { img.style.width = hh + 'px'; img.style.height = w + 'px'; }
    img.style.imageOrientation = 'none';
    img.style.transform = (side ? 'translate(' + (w - hh) / 2 + 'px, ' + (hh - w) / 2 + 'px) ' : '') + (t & 0x10000 ? 'scaleY(-1) ' : '') + 'rotate(' + deg + 'deg)';
  };
  // 【追加 0.12581】一太郎の図形 (FDMVector) の絵は、線が切れないように、まわりに 0.5 mm の余白を付けて描いてある (jtd_fig.rs の make)。
  //   0.12561 までは、余白ごと枠の大きさに押し込んでいたので、小さい図形ほど縮んで出た (PDF と比べた 71 個で、高さが 0.91 倍)。
  //   余白のぶん外へ広げて置く。貼った図の控え (EMF・WMF) の絵には余白が無いので、そのまま
  const figPad = (v: { svg?: string }, k: number) => v.svg && /^<svg xmlns="[^"]+" viewBox="[-\d ]+" width="\d+" height="\d+" preserveAspectRatio="none">/.test(v.svg.slice(0, 200)) ? 0.5 * MM * k : 0;
  // 【追加 0.1023】図形を用紙に置く。x0・y0・w・hh は用紙の上の px。用紙より大きいものは縦横比を保って収め、左右・上下も用紙の中に寄せる (frameUp と同じ)
  const putFigure = (v: JtdVector, x0: number, y0: number, w: number, hh: number) => {
    if (![w, hh, x0, y0].every(Number.isFinite)) return null;
    const PW = page.el.offsetWidth, PH = page.el.offsetHeight;
    const k = PW > 0 && PH > 0 ? Math.min(1, PW / w, PH / hh) : 1;
    w = Math.max(1, w * k); hh = Math.max(1, hh * k);
    const pad = figPad(v, k);
    const img = htmlEl('img', 'jtd-frame jtd-fvec');
    img.alt = '図形';
    img.decoding = 'async';
    img.style.width = w + 2 * pad + 'px';
    img.style.height = hh + 2 * pad + 'px';
    img.style.left = (PW > 0 ? Math.max(0, Math.min(x0, PW - w)) : x0) - pad + 'px';
    img.style.top = Math.max(0, PH > 0 ? Math.min(y0, PH - hh) : y0) - pad + 'px';
    turnImage(img, v as { turn?: number }, w + 2 * pad, hh + 2 * pad);
    img.src = imageUrl(v);
    if (v.frameId !== undefined) img.dataset.frame = String(v.frameId);
    stackAt(img, v.frameId);
    page.el.appendChild(img);
    framed.add(v);
    return img;
  };
  // 【追加 0.1023】文字枠の文字に目印のある図形を、その文字枠の上に置く (ezpzfile-jtd 0.5.14 の layout.rs の box_items: 枠の文字を
  //   本文と同じく組み、x は枠の文字の左端 (枠の左 + 左の余白)、y は目印のある行の上端から。表の中の目印など行の分からないものは枠の左上から)。
  //   AVR2 の図 4 の軸・曲線、図 8 の発電機の記号など。用紙に固定した枠は用紙の左上から
  //   文字枠の文字に目印のある文字枠 (図の名札。AVR2 の図 2 の「VT」「サイリスタ」など) も同じ位置の決め方で置く (入れ子は 3 段まで)
  const boxFigures = (tb: JtdxTextBox, d: HTMLElement, depth = 0): [object, HTMLElement][] => {
    const figs = fm ? fm.figures : undefined;
    const out: [object, HTMLElement][] = [];
    if (!tb.anchors || !tb.anchors.length || depth > 2) return out;
    const bx = Number(d.dataset.x), by = Number(d.dataset.y), tl = Number(d.dataset.tl);   // 【変更 0.3411】! (非 null 断言) を外した (コードレビュー 0.2905 の N-1)
    const spans = new Map<number, HTMLElement>();
    if (!tb.vertical) for (const a of d.querySelectorAll<HTMLElement>('.jtd-banchor')) spans.set(Number(a.dataset.anchor), a);
    tb.anchors.forEach((id, k) => {
      const v = figs && figs.get(id) as (JtdVector & { boxFrame?: { x: number; y: number; w: number; h: number; fixed: boolean } }) | undefined;
      const inner = v ? null : textBoxes.find(t => t !== tb && t.frame && t.frame.id === id && !framed.has(t));
      const g = v?.boxFrame ? v.boxFrame : inner ? inner.frame : null;
      if (!g || (v && framed.has(v))) return;
      const a = spans.get(k);
      let ox = bx, oy = by;
      if (g.fixed) ox = oy = 0;
      else if ((g as { corner?: boolean }).corner) { /* 【追加 0.12381】絵は、文字枠の外側の左上の角から */ }
      else if (a) { ox = tl; oy = 0; for (let e: HTMLElement | null = a; e && e !== page.el; e = e.offsetParent as HTMLElement) oy += e.offsetTop; }
      if (v) {
        const img = putFigure(v, ox + g.x / 100 * MM, oy + g.y / 100 * MM, g.w / 100 * MM, g.h / 100 * MM);
        if (img) out.push([v, img]);
      } else if (inner) {
        const el = textBoxEl(inner, ox, oy);
        if (!el) return;
        framed.add(inner); page.el.appendChild(el);
        out.push([inner, el], ...boxFigures(inner, el, depth + 1));
      }
    });
    return out;
  };
  // 文字枠 1 つを <div> にする (位置は ox, oy から、枠線・余白・縦書き)
  const textBoxEl = (tb: JtdxTextBox, ox: number, oy: number) => {
    const f = tb.frame;
    if (!f) return null;
    const bd = tb.border;
    let bw = f.w / 100, bh = f.h / 100;   // mm
    const sx = bd?.shadow ? Math.min(bd.shadow[0], bw / 4) : 0, sy = bd?.shadow ? Math.min(bd.shadow[1], bh / 4) : 0;
    bw -= sx; bh -= sy;
    const x0 = ox + f.x / 100 * MM, y0 = oy + f.y / 100 * MM;
    if (![bw, bh, x0, y0].every(Number.isFinite) || bw <= 0 || bh <= 0) return null;
    const lw = bd?.line ? (bd.double ? 4 : 1) * bd.widthMm : 0;
    const out = bd?.line && !bd.double ? lw / 2 : 0;   // 実線・点線は辺の上に引くので、線の半分だけ外へ出る
    const d = htmlEl('div', 'jtd-tbox');
    d.style.left = (x0 - out * MM).toFixed(2) + 'px';
    d.style.top = (y0 - out * MM).toFixed(2) + 'px';
    d.style.width = (bw + out * 2) + 'mm';
    d.style.height = (bh + out * 2) + 'mm';
    if (bd) {
      if (bd.line) d.style.border = lw.toFixed(2) + 'mm ' + (bd.double ? 'double' : bd.dotted ? 'dotted' : 'solid') + ' ' + bd.color;
      if (bd.radiusMm) d.style.borderRadius = Math.min(bd.radiusMm, bw / 2, bh / 2) + 'mm';
      if (bd.fill.length === 1) d.style.background = bd.fill[0][1];
      else if (bd.square) d.style.background = squareGradient(bd.fill);   // 【追加 0.18161】中心から広がる四角
      else if (bd.fill.length > 1) d.style.background = 'linear-gradient(' + (bd.angle + 90) + 'deg, ' + bd.fill.map(([p, c]) => c + ' ' + (p * 100).toFixed(1) + '%').join(', ') + ')';
      else if (bd.shadow) d.style.background = '#fff';
      if (bd.shadow) d.style.boxShadow = sx + 'mm ' + sy + 'mm 0 0 ' + bd.shadow[2];
    }
    const [pl, pr, pt, pb] = tb.pad.map(v => v / 100);
    const fontPt = Math.max(4, Math.min(100, tb.sizePt || (ps ? ps.fontPt : 10.5)));
    const fontMm = fontPt * 25.4 / 72;
    // 行の長さの向き (縦書きの枠は高さ) で 1 行の字数を当てる
    const lineLen = tb.vertical ? bh - pt - pb : bw - pl - pr;
    let side = 0, ls = 0;
    const c = tb.halfChars ? tb.halfChars / 2 : 0;
    if (c >= 1 && c <= lineLen / fontMm + 0.05) {
      // いちばん多くの文字が使っている大きさ (本文の大きさより小さければ本文の大きさ) の c 字分を行の長さにする
      const sizes = new Map<number, number>();
      for (const bl of tb.blocks) if (bl.type === 'paragraph') for (const r of bl.runs) { const z = r.style.sizePt || fontPt; sizes.set(z, (sizes.get(z) || 0) + r.text.replace(/\s/g, '').length); }
      let big = fontPt, most = -1;
      for (const [z, n] of sizes) if (n > most) { most = n; big = z; }
      const line = Math.min(c * Math.max(big, fontPt) * 25.4 / 72, lineLen);
      side = Math.max(0, (lineLen - line) / 2 - 0.25 * 25.4 / 72);
      ls = Math.min(line / c, fontMm) - fontMm;
    }
    const inset = bd?.line ? lw : 0;   // 線の内側から余白を測る分を引く (余白は枠の辺から)
    // 枠の余白 (mm)。線の内側から測る分 (inset) を引き、辺の外へ出る線の半分 (out) を足す
    const pad = (v: number) => Math.max(0, v - inset + out).toFixed(2) + 'mm';
    d.style.padding = tb.vertical ? pad(pt + side) + ' ' + pad(pr) + ' ' + pad(pb + side) + ' ' + pad(pl)
      : pad(pt) + ' ' + pad(pr + side) + ' ' + pad(pb) + ' ' + pad(pl + side);
    d.style.fontSize = fontPt + 'pt';
    // 【変更 0.1202】6009 (行間) の無い枠は本文の行送りで、字が行送りに収まらなければその整数倍 (字の 0.95 倍が入るまで)。
    // 0.1201 までは字の 1.25 倍で、ＡＶＲ２ の図 2 の枠が一太郎の PDF より 2 割詰まっていた
    const boxPitch = tb.lineGap !== null ? fontMm + tb.lineGap / 100
      : pitchMm > 0 ? pitchMm * Math.max(1, Math.ceil(fontMm * 0.95 / pitchMm - 1e-6)) : fontMm * 1.25;
    // 段落の数だけの行が入らない小さな枠 (図の名札) は 0.1201 までどおり字の 1.25 倍 (行送りにすると字が枠の下へはみ出す)
    // (最後の行は字の高さだけ入ればよい: ＡＶＲ２ の図 2 の枠は 8 行で、内側の高さ 50 mm に行送り 6.42 mm × 7 + 字 3.7 mm)
    // 1 行だけの枠 (図の題) も 0.1201 までどおり (行送りが枠より高いと字が下へずれる)
    const nLines = Math.max(1, tb.blocks.filter(bl => bl.type === 'paragraph').length);
    const boxLh = tb.lineGap !== null || nLines > 1 && boxPitch * (nLines - 1) + fontMm <= (tb.vertical ? bw - pl - pr : bh - pt - pb) + 0.05 ? boxPitch : fontMm * 1.25;
    d.style.setProperty('--jtd-lh', boxLh.toFixed(2) + 'mm');
    d.style.setProperty('--jtd-ls', (ls / fontMm).toFixed(4) + 'em');
    if (tb.textColor) d.style.color = tb.textColor;
    if (!tb.vertical) adv?.use(d, baseFont, fontPt, false);
    boxPt = fontPt;
    if (tb.vertical) d.classList.add('jtd-tbox-v');
    // 【変更 0.1022】枠の中の段落は Qolédé が折り返す。0.1020 は本文が LineMark で改行する文書で枠の中も折り返さず (.jtd-lm)、
    // 枠の幅を超えた行が切れていた (事業所ＨＰ作成の手引きの表紙の次の枠)
    // 【変更 0.1023】枠の中の目印は .jtd-banchor (本文の目印 .jtd-anchor と番号の数え方が違う)。図形の位置の基準を控える (px)
    for (const bl of tb.blocks) if (bl.type === 'paragraph') {
      const pe = fParaEl(bl);
      pe.classList.remove('jtd-lm');
      for (const a of pe.querySelectorAll('.jtd-anchor')) a.className = 'jtd-banchor';
      d.appendChild(pe);
    } else if (!tb.vertical) {   // 【追加 0.12421】枠の中の表。これまでは組まず、文書の後ろに文字だけを並べていた
      boxTable = { cell: (fontMm + ls) * MM, line: (lineLen - side * 2) * MM, pitch: boxPitch };
      const ft = fTable(bl), table = ft.make();
      boxTable = null;
      for (const tr of ft.rows) table.appendChild(tr);
      for (const a of table.querySelectorAll('.jtd-anchor')) a.className = 'jtd-banchor';
      d.appendChild(table);
    }
    boxPt = 0;
    d.dataset.x = String(x0); d.dataset.y = String(y0); d.dataset.tl = String(x0 + pl * MM);
    return d;
  };
  // 段落の中の画像・図形・文字枠の目印 (.jtd-anchor) ごとに、その物を用紙の上に置く
  const frameUp = (el: HTMLElement) => {
    if (!useFrames || (urls?.closed)) return;
    for (const a of el.querySelectorAll<HTMLElement>('.jtd-anchor')) {
      const t = model.anchors[Number(a.dataset.anchor)];
      if (!t) continue;
      const objs: [JtdImage | JtdVector, any, boolean][] = (model.images.filter(im => im.placement && im.placement.anchorByte === t.byteStart).map(im => [im, im.placement, false]) as [JtdImage | JtdVector, any, boolean][])
        .concat((model.vectors || []).filter(v => v.geometry && v.geometry.anchorByte === t.byteStart).map(v => [v, v.geometry, true] as [JtdVector, any, boolean]));
      const tbs = textBoxes.filter(tb => tb.frame && tb.frame.id === t.frameRef && !framed.has(tb));   // 【追加 0.1020】文字枠
      if (!objs.length && !tbs.length) continue;
      // 【変更 0.1204】横書きで本文の領域から測る枠 (/Frame の語 5 = 1) は、目印が段落の途中にあっても段落の 1 行目から測る
      // (ezpzfile-jtd 0.5.7・0.5.13 の layout.rs。目印のある行から測るのは語 5 が 1 でない枠だけ)。表のセルの中の目印は前のまま
      const inl = a.dataset.inl !== undefined;   // 【追加 0.12421】字のように並ぶ枠 (行の中に場所を取ってある)
      const fromPara = !inl && !vert && t.frameRef !== undefined && textFrames.has(t.frameRef) && !fixedFrames.has(t.frameRef) && !a.closest('td');
      const at: HTMLElement = (fromPara && a.closest<HTMLElement>('.ofd-p')) || a;
      let top = 0;
      for (let e = at; e && e !== page.el; e = e.offsetParent as HTMLElement) top += e.offsetTop;
      // 【追加 0.12551】目印の前に同じ行の字があるときは、次の行の上端から測る (一太郎の PDF の画像 15 個すべてで、目印の行からでは 1 行ぶん上にずれていた。
      // 行の頭の目印 442 個は目印の行のまま)。段落の 1 行目から測る枠・字のように並ぶ枠・用紙に固定した枠・表の中・縦書きは変えない
      // 【変更 0.12571】前にあるのが空白だけでも、字として数える (空白だけの 10 個が、1 行ぶん上にずれていた)
      if (!fromPara && !inl && !vert && !a.closest('td') && !(t.frameRef !== undefined && fixedFrames.has(t.frameRef))) {
        const para = a.closest<HTMLElement>('.ofd-p');
        if (para) {
          const rg = document.createRange(); rg.setStart(para, 0); rg.setEndBefore(a);
          const rs = [...rg.getClientRects()].filter(r => r.width > 0.5), last = rs[rs.length - 1], ar = a.getBoundingClientRect();
          if (last && rg.toString().replaceAll('\u200b', '') && Math.abs(last.top - ar.top) < last.height * 0.6) top += parseFloat(getComputedStyle(para).lineHeight) || para.offsetHeight;
        }
      }
      const left = leftOf(a, page.el);   // 【追加 0.273】段組なら目印のある段の左端から
      // 【追加 0.1020】用紙に固定した枠 (/Frame の語 6 = 2) は、目印のある用紙の左上から測る (ezpzfile-jtd 0.5.14。一太郎ビューアで確かめた読み方)
      const fixed = t.frameRef !== undefined && fixedFrames.has(t.frameRef);
      const body = fixed && t.frameRef !== undefined && bodyFrames.has(t.frameRef);   // 【追加 0.12421】本文の左上から
      const oy = body ? padT : fixed ? 0 : top;
      const col = a.closest<HTMLElement>('.jtd-col') || page.body;
      const mid = !inl && t.frameRef !== undefined && centerFrames.has(t.frameRef), right = !inl && t.frameRef !== undefined && rightFrames.has(t.frameRef);
      let inX = 0;
      if (inl) for (let e: HTMLElement | null = a; e && e !== page.el; e = e.offsetParent as HTMLElement | null) inX += e.offsetLeft;
      // 枠の左端 (px)。x は枠の横の位置、w は幅。並ぶ枠は目印の所、中央そろえ・右寄せは段 (固定した枠は用紙) の幅から
      const leftX = (x: number, w: number) => {
        if (inl) return inX;
        const from = fixed ? body ? page.el.dataset.mirror ? padR : padL : 0 : left, wide = body ? innerW : !fixed ? col === page.body ? page.cols ? colW : innerW : col.offsetWidth : page.el.offsetWidth;   // 【変更 0.12561】段組の用紙では、右寄せ・中央そろえの枠を段の幅から測る (page.body が今の段を指すので、0.12551 までは本文全体の幅になっていた)
        if (mid) return from + (wide - w) / 2;
        if (right) return from + wide - x - w;
        const x0 = from + x;
        return t.frameRef !== undefined && fitFrames.has(t.frameRef) && !a.closest('td') && x0 + w > from + wide ? Math.max(from, from + wide - w) : x0;
      };
      const topY = (y: number) => (inl ? top + Number(a.dataset.inl) * MM : oy + y);
      const wrapIt = !inl && t.frameRef !== undefined && wrapFrames.has(t.frameRef);   // 【追加 0.1022】
      const avoids = (w: number, x = NaN) => { const band = t.frameRef !== undefined && bandFrames.has(t.frameRef); if (!wrapIt || t.frameRef === undefined || !(band || overFrames.has(t.frameRef)) || w >= innerW * 0.96) return wrapIt; const cl = leftOf(a, page.el), cw = page.cols ? colW : innerW; return Math.max(x - cl, cl + cw - (x + w)) >= (band ? SIDE_ROOM_BAND : SIDE_ROOM) * MM; };   // 【追加 0.12421】【変更 0.12571】語 25 に 4 のある枠も、横の空きで決める
      for (const tb of tbs) {
        const f = tb.frame;   // 【変更 0.3411】! (非 null 断言) を外した (コードレビュー 0.2905 の N-1)
        const fx = f ? leftX(f.x / 100 * MM, f.w / 100 * MM) : 0, fy = f ? topY(f.y / 100 * MM) : 0;
        const el = f ? textBoxEl(tb, fx - f.x / 100 * MM, fy - f.y / 100 * MM) : null;
        if (!el || !f) continue;
        framed.add(tb); stackAt(el, f.id); page.el.appendChild(el);
        if (avoids(f.w / 100 * MM)) wrapAround(a, top, fx, fy, f.w / 100 * MM, f.h / 100 * MM, true);
        liftOver(el, boxFigures(tb, el));
      }
      // 【変更 0.280】用紙より大きい枠は縦横比を保って用紙に収め、左右も用紙の中に寄せる (コードレビュー_0279 の Codex R4)。
      // 大きさや位置が数として読めない枠は置かず、framed に入れないので、末尾の一覧に残る。
      // 0.279 までは大きさをそのまま使い、置く前に framed に入れていたので、用紙の外へ出た分がどこにも出なかった
      const PW = page.el.offsetWidth, PH = page.el.offsetHeight;
      for (const [o, g, vec] of objs) {
        let w = Math.max(1, g.width / 100 * MM), hh = Math.max(1, g.height / 100 * MM);
        const x0 = leftX(g.x / 100 * MM, w);
        const y0 = topY(g.y / 100 * MM);   // 【変更 0.1020】用紙に固定した枠は用紙の左上から
        if (![w, hh, x0, y0].every(Number.isFinite)) continue;
        const k = PW > 0 && PH > 0 ? Math.min(1, PW / w, PH / hh) : 1;   // 用紙の大きさが分からない (画面の外) ときは 0.279 と同じ
        w *= k; hh *= k;
        const pad = vec ? figPad(o as JtdVector, k) : 0;   // 【追加 0.12581】図形の絵の余白のぶん、絵だけ外へ広げる (回り込みは枠で測る)
        framed.add(o);
        const img = htmlEl('img', vec ? 'jtd-frame jtd-fvec' : 'jtd-frame');
        img.alt = vec ? ((o as JtdVector).texts.join(' ').trim() || '図形') : '文書の中の画像';
        img.decoding = 'async';
        img.style.width = w + 2 * pad + 'px';
        img.style.height = hh + 2 * pad + 'px';
        img.style.left = (PW > 0 ? Math.max(0, Math.min(x0, PW - w)) : x0) - pad + 'px';
        img.style.top = Math.max(0, Math.min(y0, PH - hh)) - pad + 'px';
        if (!vec) turnImage(img, o as JtdImage, w, hh);
        // 【追加 0.12381】切り抜いた写真: 全体を左・上へずらして置き、枠の形で切る (一太郎の PDF と 11 個で照合)
        if (g.crop && k === 1) {
          const [fw, fh, cl, ct] = (g.crop as number[]).map(q => q / 100 * MM);
          img.style.width = fw + 'px'; img.style.height = fh + 'px';
          img.style.transform = 'translate(' + -cl + 'px, ' + -ct + 'px)';   // 位置 (left・top) は枠のまま。回り込みは枠で測る
          img.style.clipPath = 'inset(' + ct + 'px ' + Math.max(0, fw - cl - w) + 'px ' + Math.max(0, fh - ct - hh) + 'px ' + cl + 'px)';
        }
        // 【追加 0.18231】語 21 = 1 の小さい絵 (ロゴ) は、段落を寄せず、組んだ後で重なる字だけを右へ送る
        const logo = !vec && !inl && !fixed && !vert && t.frameRef !== undefined && overFrames.has(t.frameRef) && w <= LOGO_MAX_MM * MM && hh <= LOGO_MAX_MM * MM && !a.closest('td');
        if (logo) logos.push(img as HTMLImageElement);
        // 【追加 0.1205】画像 (図形でないもの) を 1.5 倍より大きく広げるときは、点をぼかさない (ezpzfile-jtd 0.5.11。一太郎ビューアは
        // 小さなカットの GIF などを広げても点のまま見せる)。縮めるとき・図形はなめらかなまま
        if (!vec) img.addEventListener('load', () => { if (img.naturalWidth > 0 && img.naturalWidth * 1.5 <= w) img.classList.add('jtd-px'); }, { once: true });
        img.src = imageUrl(o);
        if (vec && (o as JtdVector).frameId !== undefined) img.dataset.frame = String((o as JtdVector).frameId);   // 【追加 0.1023】図形の枠の番号
        stackAt(img, t.frameRef);
        page.el.appendChild(img);
        const sp = !logo && avoids(w, parseFloat(img.style.left)) ? wrapAround(a, top, parseFloat(img.style.left), parseFloat(img.style.top), w, hh, false) : null;   // 【追加 0.1022】
        if (sp?.style.clear) img.style.top = Math.min(wraps[wraps.length - 1].y1, PH - hh) + 'px';   // 【追加 0.12001】上の図のすぐ下へ
      }
    }
  };
  // 表は行ごとに置き、はみ出した行から先は次の用紙の新しい表へ送る (placeTable と同じ)
  // 【追加 0.1026】縦に続くセル (jtdx の up・rows) を、同じ用紙の表の中にそろっていれば rowspan の 1 つのセルにする。
  //   行の高さと文字の位置は変えない: 断片ごとに元の行の高さの箱に入れて縦に積む (セルは上揃え)。網掛けの違う断片は結合しない。
  //   コピーしたとき・読み上げで 1 つのセルになる。用紙をまたぐセルは、用紙ごとに分けたまま
  const mergeDown = (table: HTMLElement) => {
    const trs = [...table.querySelectorAll<HTMLTableRowElement>(':scope > tr')];
    if (!trs.some(tr => [...tr.children].some(td => (td as JtdCellEl)._jtdCell?.up))) return;
    // 結合できるのは、高さが改行幅のとおり (中身で伸びていない) の行だけ。伸びた行を rowspan に入れると、Chrome がセルの高さを
    // 行に配り直して、後ろの行の位置がずれる (0.1026 の試しで kensa の 5 枚目が 0.5px ずれた)
    // 【変更 0.6902】縦書きの表は、行の大きさが幅 (行が右から左へ並ぶ)
    const side = vert ? 'width' : 'height';
    const th = vert ? table.offsetWidth : table.offsetHeight, z = th > 0 ? table.getBoundingClientRect()[side] / th : 0;
    const fits = trs.map(tr => {
      if (!z) return true;
      const mm = parseFloat(tr.style[side]);
      return /mm$/.test(tr.style[side]) && Math.abs(tr.getBoundingClientRect()[side] / z - mm * 96 / 25.4) < 0.5;
    });
    const open = new Map<JtdxCell, { td: JtdCellEl; n: number; shade: string | null }>();
    const wrap = (td: HTMLElement, tr: HTMLElement) => {   // 縦書きの用紙で、セルの中身を 1 つの箱にまとめる
      const box = htmlEl('div', 'jtd-vpart');
      while (td.firstChild) box.appendChild(td.firstChild);
      box.style[side] = tr.style[side];
      return box;
    };
    trs.forEach((tr, i) => {
      const next = new Map<JtdxCell, { td: JtdCellEl; n: number; shade: string | null }>();
      for (const td of [...tr.children] as JtdCellEl[]) {
        const c = td._jtdCell;
        if (!c) continue;
        const prev = c.up ? [...open.entries()].find(([k]) => k.left === c.left && k.right === c.right) : undefined;
        if (prev && fits[i] && (c.shade || null) === prev[1].shade && td.colSpan === prev[1].td.colSpan) {
          const g = prev[1];
          if (g.n === 1) g.td.appendChild(wrap(g.td, trs[i - 1]));
          g.td.appendChild(wrap(td, trs[i]));
          g.n++;
          g.td.rowSpan = g.n;
          g.td.classList.add('jtd-vmerge');
          td.remove();
          next.set(c, g);
        } else if (fits[i] && ((c.rows && c.rows > 1) || c.up)) next.set(c, { td, n: 1, shade: c.shade || null });   // up: 前の用紙から続くセルは、この用紙の中で結合する
      }
      open.clear();
      for (const [k, v] of next) open.set(k, v);
    });
  };
  // 【追加 0.6904】表は回り込みの浮きをよけない。一太郎は、回り込む枠 (図・画像) の下に続く表の行を枠の下へ送らず、枠と重ねて
  //   そのまま組む (500 件の見本の運転操作要領: 表の空の行の上に別図を重ねる)。0.6903 までは表が浮きの下まで送られ、
  //   その分だけ後ろの用紙の区切りがずれた。表を置く前に、この用紙の浮きを今の本文の下端で止める
  const endWraps = (table: HTMLElement) => {
    const prev = table.previousElementSibling as HTMLElement | null;
    if (!prev) return;
    let y = prev.offsetHeight;
    for (let e: HTMLElement | null = prev; e && e !== page.el; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
    for (const o of wraps) {
      if (o.pg !== page || !o.sp || !o.sp.isConnected || o.y2 <= y) continue;
      o.sp.style.height = Math.max(0, y - o.y1).toFixed(1) + 'px';
      o.y2 = Math.max(o.y1, y);
    }
  };
  // 【追加 0.13101】組み終えた所より後ろの切り替えで作る用紙は、前の用紙に本文が無ければ増やさない (柱だけの白い用紙を出さない)
  let lateFresh = false;
  const lateTurn = () => lateDoc() && turned > knownTurns();
  const blankPage = () => !page.cols && !page.body.textContent?.replace(/[\s\u200b]/g, '') && !page.body.querySelector('img,svg,canvas,table');
  const remakePage = () => { pages.pop()?.el.remove(); newPage(); keep = []; };
  // 【追加 0.12201】一太郎のページ割りの記録 (/PageMark) のとおりに、n 枚目の次の用紙へ送る (用紙の頭なら 1 枚目は送らない)
  const turnPage = (n: number | undefined) => {
    for (let k = 0; k < (n || 0); k++) {
      turned++;
      turning = true;
      const changed = useStyle(fm?.blocks.pageStyles?.[turned]);   // 【追加 0.12211】
      const late = lateTurn();
      lateFresh = late;
      if (late && !k && blankPage()) remakePage();
      else if (segs && page.cols) { if (!segs[turned]) newPage(); else if (page.ci + 1 < page.cols.length || (page.outer && page.outer.ci + 1 < page.outer.cols.length)) nextColumn(); keep = []; }   // 【追加 0.12251】段の替わり目
      else if (k || page.n || page.ci) { newPage(); keep = []; }
      else if (changed) { pages.pop()?.el.remove(); newPage(); }   // 改ページで作ったばかりの空の用紙を、次の用紙のスタイルで作り直す
      turning = false;
    }
  };
  const fPlaceTable = (ft: ReturnType<typeof fTable>) => {   // 表を用紙に置き、はみ出せば分けて次へ送る
    let table = ft.make();
    page.body.appendChild(table);
    if (!pageVert) endWraps(table);
    let rows = 0;
    for (const tr of ft.rows) {
      const pg = ft.turns.get(tr);
      if (pg) {   // 【追加 0.12201】一太郎がこの行から次の用紙にしている   // 【変更 0.12211】用紙の頭の行でも、替わり目は数える
        if (rows) { page.n++; mergeDown(table); } else table.remove();
        turnPage(pg);
        table = ft.make();
        page.body.appendChild(table);
        rows = 0;
      }
      table.appendChild(tr);
      if (over() && (rows || page.n)) {
        tr.remove();
        if (!rows) table.remove();
        if (rows) { keep = []; mergeDown(table); }
        carryPage();
        table = ft.make();
        page.body.appendChild(table);
        table.appendChild(tr);
        rows = 0;
      }
      frameUp(tr);
      rows++;
    }
    mergeDown(table);
    page.n++;
    keep = [];
  };
  // 【追加 0.261】罫線を用紙ごとに 1 枚の SVG で引く (ezpzfile-jtd の layout.rs の layout_table と web/editor/app.js の drawLine を移した)。
  //   x = 本文の左端 + 格子の位置 × 単位、y = 行の上端・中央・下端。線の太さ (pt) と破線の形は一太郎の線種 (1〜16) に合わせる:
  //   2・5・9・11・13 は中太、3・6・15 は太線、16 は極細 (灰色)、4〜6 破線、7 二重線、8 点線、9 長い破線、10・11 一点鎖線、
  //   12・13 波線、14 二重の波線、15 斜線 (細かい破線で近似)
  const LINE_DASH: Record<number, number[]> = { 4: [3, 2], 5: [3, 2], 6: [3, 2], 8: [0.8, 1.6], 9: [6, 2.5], 10: [5, 1.5, 1, 1.5], 11: [5, 1.5, 1, 1.5], 15: [1, 1] };
  // 線種 k の線の太さ (pt)。中太 1.3・太線 2・極細 0.4・ほかは 0.7
  const lineWidth = (k: number) => (k === 2 || k === 5 || k === 9 || k === 11 || k === 13 ? 1.3 : k === 3 || k === 6 || k === 15 ? 2 : k === 16 ? 0.4 : 0.7);
  const PX = 96 / 72, SVGNS = 'http://www.w3.org/2000/svg';
  // 用紙ごとに、罫線の印のある要素 (.jtd-ruled) の罫線を 1 枚の SVG に引く
  const drawRules = () => {
    for (const pg of pages) {
      useStyle(pg.style);
      const els = pg.el.querySelectorAll<JtdRuledEl>('.jtd-ruled');
      const lined = vert ? [] : [...pg.el.querySelectorAll<HTMLElement & JtdEnds>('.jtd-lined')];
      if (!els.length && !lined.length) continue;
      const W = pg.el.offsetWidth, H = pg.el.offsetHeight;
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'jtd-rules');
      svg.setAttribute('width', String(W));
      svg.setAttribute('height', String(H));
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      svg.setAttribute('aria-hidden', 'true');
      const fills = svg.cloneNode() as SVGSVGElement;   // 【追加 0.18161】欄の塗り (字の後ろになるように、用紙の先頭へ入れる)
      fills.setAttribute('class', 'jtd-fills');
      const f2 = (v: number) => v.toFixed(2);   // 小数 2 桁の文字に
      const add = (x1: number, y1: number, x2: number, y2: number, k: number, color?: string | null) => {   // 【変更 0.1021】color: 罫線の色 (無ければ自動)
        if (k === 255) return;   // 【追加 0.12881】線なし
        const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
        const path = (d: string, w: number) => {   // 線の path を足す
          const p = document.createElementNS(SVGNS, 'path');
          p.setAttribute('d', d);
          p.setAttribute('stroke-width', f2(w * PX));
          if (color) p.setAttribute('stroke', color);
          else if (k === 16) p.setAttribute('stroke', '#888');
          if (LINE_DASH[k]) p.setAttribute('stroke-dasharray', LINE_DASH[k].map(v => f2(v * PX)).join(' '));
          svg.appendChild(p);
        };
        const seg = (o: number) => 'M' + f2(x1 + nx * o) + ' ' + f2(y1 + ny * o) + 'L' + f2(x2 + nx * o) + ' ' + f2(y2 + ny * o);   // 線から o だけ離れた平行な線
        const wave = (o: number) => {   // 線に沿った波線
          const step = 2 * PX, amp = 1.1 * PX, n = Math.max(1, Math.round(len / step));
          let d = '';
          for (let i = 0; i <= n; i++) {
            const q = i / n, a = (i % 2 ? amp : -amp) + o;
            d += (i ? 'L' : 'M') + f2(x1 + dx * q + nx * a) + ' ' + f2(y1 + dy * q + ny * a);
          }
          return d;
        };
        if (k === 7) path(seg(-0.9 * PX) + seg(0.9 * PX), 0.5);
        else if (k === 12 || k === 13) path(wave(0), lineWidth(k));
        else if (k === 14) path(wave(-PX) + wave(PX), 0.5);
        else path(seg(0), lineWidth(k));
      };
      const ends: [number, number, number][] = [];   // 【追加 0.14521】引いた行の [左端, 下の端, 横罫を上げた量]
      const curve = (d: string, k: number, color?: string | null, solid = false) => {   // 【追加 0.18171】曲がった線 (かぎ・中かっこ)。二重線・波線は 1 本で引く
        if (k === 255) return;
        const p = document.createElementNS(SVGNS, 'path');
        p.setAttribute('d', d);
        p.setAttribute('stroke-width', f2(lineWidth(k) * PX));
        if (color) p.setAttribute('stroke', color);
        else if (k === 16) p.setAttribute('stroke', '#888');
        if (LINE_DASH[k] && !solid) p.setAttribute('stroke-dasharray', LINE_DASH[k].map(v => f2(v * PX)).join(' '));
        if (solid) p.setAttribute('fill', 'none');
        svg.appendChild(p);
      };
      for (const el of els) {
        const L = el._jtdRow?.lines, u = el._jtdUnit;
        if (!L || !u) continue;
        let top = 0, left = 0;
        for (let e: HTMLElement = el; e && e !== pg.el; e = e.offsetParent as HTMLElement) { top += e.offsetTop; left += e.offsetLeft; }
        if (el.nodeName === 'P' && !vert) top -= parseFloat(getComputedStyle(el).top) || 0;   // 【追加 0.12201】字を行の頭へ寄せた分は、罫線には入れない (CSS)
        // 【追加 0.6902】縦書きの表の行は、行の上 = 右の辺、行の下 = 左の辺、格子の位置 = 本文の上端からの距離。
        // add2 (格子の位置, 行の向きの位置, 格子の位置, 行の向きの位置) を、横書きはそのまま、縦書きは x と y を入れ替えて引く
        const vb = vert ? el.closest<HTMLElement>('.jtd-vbody') : null;
        let top0 = 0, bottom = 0, ox = 0;
        if (vb) {
          top0 = left + el.offsetWidth; bottom = left;
          for (let e: HTMLElement = vb; e && e !== pg.el; e = e.offsetParent as HTMLElement) ox += e.offsetTop;
        } else { top0 = top; bottom = top + el.offsetHeight + (L.join ? 1 : 0); ox = leftOf(el, pg.el); }   // 【変更 0.273】段組なら段の左端から
        const mid = (top0 + bottom) / 2;
        // 【追加 0.14521】横罫は行の下の端から行間の半分だけ上 (PDF と照合。字は行の上に寄せているので、字と字の中ほどになる)。
        // 横書きの新しい一太郎だけ (比べて確かめる前の試し)
        // 【変更 0.14521】縦罫の下の端も横罫と一緒に上げる。上の端は、上の行の横罫を上げた量に合わせる (行ごとに量が違うと、縦罫が横罫の外へ突き出る)
        const lift = !vert && !fm?.oldFigs ? rowLift(el) : 0;
        const upper = vert ? undefined : ends.findLast(e => Math.abs(e[0] - ox) < 1 && Math.abs(e[1] - top0) < 2);
        const liftUp = upper ? upper[2] : lift;
        ends.push([ox, bottom, lift]);
        const x = (g: number) => ox + g * u;   // 格子の位置を用紙の横の位置に
        const add2 = (g1: number, r1: number, g2: number, r2: number, k: number, c?: string | null) => (vb ? add(r1, g1, r2, g2, k, c) : add(g1, r1, g2, r2, k, c));   // 線を引く (縦書きなら縦横を入れ替える)
        // 【追加 0.18161】表の欄の塗りは、欄の要素の箱ではなく、罫線と同じ計算で、囲む縦罫から縦罫まで、行の上端から下端まで塗る (横書きだけ)
        if (!vb && el.nodeName === 'TR') {
          const xs = L.verticals.map(v => x(v[0]));
          const snap = (v: number) => xs.reduce((best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best), v + 1.5 * MM), edge = (v: number) => { const c = snap(v); return Math.abs(c - v) < 1.5 * MM ? c : v; };
          for (const td of el.children as HTMLCollectionOf<JtdCellEl>) {
            const shade = td._jtdCell?.shade;
            if (!shade) continue;
            let tx = 0;
            for (let e: HTMLElement = td; e && e !== pg.el; e = e.offsetParent as HTMLElement) tx += e.offsetLeft;
            const a = edge(tx), b = edge(tx + td.offsetWidth), r = document.createElementNS(SVGNS, 'rect');
            r.setAttribute('x', f2(a)); r.setAttribute('y', f2(top0)); r.setAttribute('width', f2(Math.max(0, b - a)));
            r.setAttribute('height', f2(Math.max(bottom - top0, td.offsetHeight + (L.join ? 1 : 0)))); r.setAttribute('fill', shade);
            fills.appendChild(r);
            td.style.backgroundColor = '';
          }
        }
        for (const [g, up, down, ku, kd, cu, cd] of L.verticals) {
          if (up && down && (ku !== kd || (cu || null) !== (cd || null))) { add2(x(g), top0 - liftUp, x(g), mid, ku, cu); add2(x(g), mid, x(g), bottom - lift, kd, cd); }
          else add2(x(g), up ? top0 - liftUp : mid, x(g), down ? bottom - lift : mid, up ? ku : kd, up ? cu : cd);
        }
        for (const [a, b, k, c] of L.below) add2(x(a), bottom - lift, x(b), bottom - lift, k, c);
        for (const [a, b, k, c] of L.middle) add2(x(a), mid, x(b), mid, k, c);
      }
      // 【追加 0.12801】2 点を結ぶ線 (表の斜線など。横書きだけ)。両端が同じ用紙にあるものを引く
      const found = new Map<number, [number, number, number][]>();   // 線の番号 → 端ごとの [左端, 行の上端, 行の中央]
      for (const el of lined) {
        let top = 0;
        for (let e: HTMLElement = el; e && e !== pg.el; e = e.offsetParent as HTMLElement) top += e.offsetTop;
        if (el.nodeName === 'P') top -= parseFloat(getComputedStyle(el).top) || 0;
        const lh = el.nodeName === 'P' ? Math.min(el.offsetHeight, parseFloat(getComputedStyle(el).lineHeight) || el.offsetHeight) : el.offsetHeight;
        for (const [i, side] of el._jtdEnds || []) {
          const pair = found.get(i) || [];
          if (!pair[side]) pair[side] = [leftOf(el, pg.el), top, top + lh / 2];
          found.set(i, pair);
        }
      }
      const unit = (boxTable ? boxTable.cell : cellPx) / 4;
      for (const [i, pair] of found) {
        const ln = fm?.lines?.[i], a = pair[0], b = pair[1];
        if (!ln || !a || !b) continue;
        const [, , , , h1, h2, c1, c2, dir, k, color, form, at] = ln;
        const x1 = a[0] + Math.min(c1, c2) * unit, x2 = a[0] + Math.max(c1, c2) * unit, y1 = h1 === 2 ? a[1] : a[2], y2 = h2 === 2 ? b[1] : b[2];
        if (form !== undefined && form >= 0) {   // 【追加 0.18171】かぎ・中かっこ。丸みの半径は格子 2 つ分
          // 突き出し位置 (形 2): 横向きは始点からの格子の数、縦向きは始点の行からの字の数とみる (推測)
          const tip = form === 2 && at !== undefined ? (dir === 1 || dir === 3 ? x1 + at * unit : y1 + at * unit * 4) : undefined;
          curve(bracketPath(dir, form, x1, y1, x2, y2, 2 * unit, tip), k, color);
        } else {
          if (dir === 1 || dir === 3) add(x1, y2, x2, y1, k, color); else add(x1, y1, x2, y2, k, color);
          // 【追加 0.18171】矢印。向きは 1 つ目の端がある角 (0 左上・1 右上・2 右下・3 左下)。腕は線の種類 3・6 で 2.5 mm、ほかは 1.75 mm (線は破線でも矢印は実線)
          if (form === -1 && at) {
            const left = dir === 0 || dir === 3, up = dir === 0 || dir === 1;
            const ax = left ? x1 : x2, bx = left ? x2 : x1, ay = up ? Math.min(y1, y2) : Math.max(y1, y2), by = up ? Math.max(y1, y2) : Math.min(y1, y2);
            const len = (k === 3 || k === 6 ? 2.5 : 1.75) * MM;
            if (at & 1) curve(arrowPath(ax, ay, bx, by, len), k, color, true);
            if (at & 2) curve(arrowPath(bx, by, ax, ay, len), k, color, true);
          }
        }
      }
      if (fills.firstChild) pg.el.insertBefore(fills, pg.el.firstChild);
      if (svg.firstChild) pg.el.appendChild(svg);
    }
  };
  let n = 0;
  // 【追加 0.12421】一太郎の折り返しの決まりで、段落を行に分ける (/LineMark の行が届かない段落だけ)。一太郎の PDF と比べて分かったこと:
  //   - 行の頭に来ないのは句読点と閉じの括弧など、行の終わりに来ないのは開きの括弧。小さい仮名・長音・中黒は行の頭に来る
  //   - 右端をそろえる文書では、行に句読点か括弧があれば、入り切らない幅が半角以下の字を、句読点と括弧の空きを同じだけ詰めて入れる。
  //     次の字が句読点・閉じの括弧なら、1 つにつき半角まで詰めて入れる (終わりの字の空きも数える)。詰めても入らなければ、前の字ごと次の行へ送る
  //   - 右端をそろえない文書では詰めず、句読点を右の余白へはみ出させる (ぶら下げ)
  // 幅を計算できない字 (字ごとに幅の違う書体・ルビ・均等割付・縦中横・目次のリーダー) のある段落は null (ブラウザに任せる)
  // 【変更 0.12601】禁則文字は文書の一覧 (1008・1009) を使う。無ければ一太郎の標準 (行頭 27 字・行末 13 字)。0.12571 までは決まった一覧で、
  // 標準に無い ：；゛゜:;% を行頭禁則にし、］｝［｛ が抜けていた
  const NO_HEAD = ps?.noHead ?? '、。，．？！）〕］｝〉》」』】,.?!)]}｡｣､ﾞﾟ', NO_TAIL = ps?.noTail ?? '（〔［｛〈《「『【([{｢', SQ_CLOSE = '、。，．）」』】〕〉》', SQ_OPEN = '（「『【〔〈《';
  // 【変更 0.14351】marked: LineMark の行の段落は行を分け直さず、句読点の追い込みだけをする
  const wrapFree = (b: JtdxPara, marked = false): JtdxPara | null => {
    if (!ps || vert || fm?.oldFigs) return null;
    const ind = b.indent, em0 = ps.fontPt * 25.4 / 72, k = b.look?.pitch !== undefined ? 1 + b.look.pitch : hCharMm / em0, mm = (v: number) => ind?.mm ? v / 100 : v / 2 * (ind?.emPt ? ind.emPt * 25.4 / 72 : em0) * k;
    const docFace = docFontOf(), full = (lineW + spare) / MM;
    type Ch = { r: number; i: number; c: string; w: number; em: number; sq: number; west?: boolean };   // r: 何番目の run か、i: 字の位置、west: 欧文の書体の英数字
    const L: Ch[] = [];
    for (let r = 0; r < b.runs.length; r++) {
      const q = b.runs[r], st = q.style || {};
      if (q.anchor !== undefined) { const fr = inlineOf(q.anchor); if (fr) L.push({ r, i: 0, c: '\uFFFC', em: em0, sq: 0, w: fr[1] / 100 }); continue; }   // 字のように並ぶ枠は 1 字と数える
      if (marked && q.lineBreak) { L.push({ r, i: 0, c: '\n', em: em0, sq: 0, w: 0 }); continue; }
      if (q.lineBreak || q.leader !== undefined || q.ruby || q.fit || q.tcy || q.note) return null;
      const face = st.font !== undefined ? fontNames.get(st.font) : undefined;
      if (VARIED.test(face || docFace)) return null;
      const em = (st.sizePt || b.look?.sizePt || ps.fontPt) * 25.4 / 72, own = isWest(face) ? face : '', wf = own || (face ? '' : docWest), wd = own || (face ? '' : docDigit);
      for (let i = 0; i < q.text.length; i++) {
        const c = q.text[i], half = /[ -~｡-ﾟ]/.test(c), wn = half && !/[ ()[\]{}｡-ﾟ]/.test(c) ? (/\d/.test(c) ? wd : wf) : '';
        L.push({ r, i, c, em, sq: 0, west: !!wn, w: c === '\t' ? -1 : (wn ? westEm(c, fontStack([wn, ...docFaces()])) * em : em * k * (half ? 0.5 : 1)) * (st.scaleX || 100) / 100 + (wn && L.length && GAPS.test(L[L.length - 1].c) && /[0-9A-Za-z]/.test(c) ? em / 4 : 0) });
        const p = L[L.length - 2], z = L[L.length - 1];
        if (!ps.noYk && p && p.w > 0 && SQ_CLOSE.includes(p.c) && (SQ_CLOSE + SQ_OPEN).includes(c)) p.w -= p.em / 2;
        if (p && !half && GAPS.test(c) && /[0-9A-Za-z]/.test(p.c) && p.west) z.w += z.em / 4;
      }
    }
    const pull = !!ps.lineGrid;   // ふつうの字も詰めて入れるか (字数と行数を決めて組む文書だけ)
    const cuts: number[] = [], word = (a: string, c: string) => /[A-Za-z]/.test(a) && /[A-Za-z]/.test(c) || /[0-9.,]/.test(a) && /[0-9]/.test(c);
    const soft = (z: Ch) => (SQ_CLOSE + SQ_OPEN).includes(z.c), stop = fmTabMm > 0 && (b.inCell || boxPt || boxTable) ? fmTabMm : em0 * k * 4, stops = b.inCell || boxPt || boxTable ? [] : (b.tabs || []).map(v => v / 100);
    let from = 0;
    // 【追加 0.14351】一太郎は、行末の「、」「。」の 1 字の升が右端を超える行では、行の中の「、」「。」(すぐ後ろが約物でないもの) を同じだけ、1 つ半字まで詰める
    if (marked) {
      if (ps.justify === 0) return null;
      for (let row = 0; from < L.length; row++) {
        let end = from;
        while (end < L.length && L[end].c !== '\n') end++;
        let x = mm(row ? ind?.left || 0 : ind?.firstLeft || 0), last = end - 1;
        const W = full - mm(row ? ind?.right || 0 : ind?.firstRight || 0);
        while (last >= from && (L[last].c === ' ' || L[last].c === '　')) last--;
        for (let j = from; j <= last; j++) x = L[j].w < 0 ? stops.find(v => v > x + 0.05) ?? (Math.floor(x / stop + 0.001) + 1) * stop : x + L[j].w;
        if (last >= from && '、。'.includes(L[last].c) && x > W + 0.3) {
          const at: Ch[] = [];
          for (let j = from; j <= last; j++) if ('、。'.includes(L[j].c) && (j === last || !(SQ_CLOSE + SQ_OPEN).includes(L[j + 1].c))) at.push(L[j]);
          for (const z of at) z.sq = Math.min((x - W) / at.length, z.em / 2);
        }
        from = end + 1;
      }
      if (!L.some(z => z.sq)) return null;
    }
    while (from < L.length) {
      const x0 = mm(from ? ind?.left || 0 : ind?.firstLeft || 0), W = full - mm(from ? ind?.right || 0 : ind?.firstRight || 0) + 0.3;
      let x = x0, n = from, sq = 0;
      for (; n < L.length; n++) {
        const z = L[n];
        if (z.w < 0) { x = stops.find(v => v > x + 0.05) ?? (Math.floor(x / stop + 0.001) + 1) * stop; if (x > W) break; continue; }
        const over = x + z.w - W;
        if (over > 0) {
          if (z.c === ' ' || z.c === '　') { if (over < z.w) { x += z.w; continue; } break; }
          const nx = NO_HEAD.includes(z.c);
          let m = 0;   // 詰められる約物の数
          for (let j = from; j <= n; j++) if (soft(L[j])) m++;
          if (ps.justify === 0) { if ('、。，．'.includes(z.c) && over <= z.em * k + 0.1) { x += z.w; continue; } break; }
          if (!m || !nx && !pull || over > (nx ? m : 1) * em0 / 2 + 0.1) break;
          sq = over / m;
        }
        x += z.w;
      }
      if (n >= L.length) { if (sq) for (let j = from; j < n; j++) if (soft(L[j])) L[j].sq = sq; break; }
      let e = n;
      while (e > from + 1 && (NO_HEAD.includes(L[e].c) || NO_TAIL.includes(L[e - 1].c) || word(L[e - 1].c, L[e].c))) e--;
      if (e <= from + 1) e = Math.max(n, from + 1);
      // 詰めは、折り返した所までの幅で決め直す
      let w = x0, m = 0;
      for (let j = from; j < e; j++) { w += Math.max(0, L[j].w); if (soft(L[j])) m++; }
      if (sq && m && w > W) for (let j = from; j < e; j++) if (soft(L[j])) L[j].sq = (w - W) / m;
      cuts.push(e); from = e;
    }
    if (!marked && !cuts.length && !L.some(z => z.sq)) return { ...b, free: false };
    const runs: JtdxRun[] = [];
    let at = 0, cut = 0;
    b.runs.forEach((q, r) => {
      if (marked && q.lineBreak) { runs.push(q); at++; return; }
      if (q.anchor !== undefined) {
        if (L[at]?.r === r) { if (cuts[cut] === at) { runs.push({ text: '', style: {}, ruby: null, inline: true, lineBreak: true }); cut++; } at++; }
        runs.push(q); return;
      }
      let s = 0;
      const flush = (to: number) => { if (to > s) runs.push({ ...q, text: q.text.slice(s, to) }); s = to; };
      for (; at < L.length && L[at].r === r; at++) {
        const z = L[at];
        if (cuts[cut] === at) { flush(z.i); runs.push({ text: '', style: {}, ruby: null, inline: true, lineBreak: true }); cut++; }
        if (z.sq > 0.02) { flush(z.i); runs.push({ ...q, text: z.c, sq: z.sq / z.em * (SQ_OPEN.includes(z.c) ? -1 : 1) }); s = z.i + 1; }
      }
      flush(q.text.length);
    });
    return { ...b, runs, free: marked ? b.free : false };
  };
  // 【追加 0.351】LineMark の行で改行する段落 (lineBreak の印がある段落) は、1 行ずつの段落に分けて置く。一太郎と同じく段落の途中で
  // 次の用紙・段へ送れるようにするため (1 つの段落のままだと、用紙に入りきらない長い段落が丸ごと次の用紙へ送られる)。
  // 2 行目からは 1 行目の字下げを使わず、改ページ・罫線は 1 行目にだけ付ける
  const wrapLines = new WeakSet<JtdxPara>();   // 【追加 0.6901】一太郎が折り返した行 (両端揃えにする)
  const lineParts = (b: JtdxPara): JtdxPara[] => {   // 行の区切りの印で段落を分ける
    if (!useLineMark || b.free) { const c = wrapFree(b); if (c) { b = c; ours.add(b); } else if (!useLineMark) return [b]; }   // 【追加 0.12421】
    else if (!b.inCell && !boxPt && !boxTable) b = wrapFree(b, true) || b;   // 【追加 0.14351】行末の句読点の追い込み
    if (!b.runs.some(r => r.lineBreak)) return [b];
    const parts: JtdxPara[] = [], ind = b.indent;
    let cur: JtdxRun[] = [], turn: number | undefined;   // turn: 次の行から始まる用紙の数 (/PageMark)
    // 【変更 0.3411】最後の行でない行は、行送りの前の組 (段落の中の折返しの行送り。標準なら null) で次の行へ進む。0.524〜0.3320 は
    // どの行も元の段落の feed (前の組を行の高さ、後ろの組との差を下の余白) を持ち、段落の中の行も後ろの組で進んでいた
    // (一太郎文書関係のコードレビュー 0.2905 の H-1。a-ae-natural-f1200-e400.jtd の 2 行目が 12 mm ではなく 4 mm 下だった)
    const fd = b.feed, wrapFeed: JtdxFeed | null | undefined = fd && fd.wrap !== undefined ? (fd.wrap ? { kind: fd.wrap.kind, value: fd.wrap.value } : null) : undefined;
    const mk = (runs: JtdxRun[], last: boolean): JtdxPara => {   // 分けた段落の 1 つを作る (改ページなどは初めだけ)
      const first = !parts.length;
      return { ...b, runs, pageBreakBefore: first ? b.pageBreakBefore : false, page: first ? b.page : turn, ...(b.sp ? { sp: [first ? b.sp[0] : 0, last ? b.sp[1] : 0] as [number, number] } : {}), rule: first ? b.rule : null, indent: first || !ind ? ind : { ...ind, firstLeft: ind.left, firstRight: ind.right }, ...(!last && wrapFeed !== undefined ? { feed: wrapFeed } : {}) };
    };
    const hardEnds = new Set<number>();   // 【追加 0.12921】段落の中の改行で終わる行 (両端揃えにしない)
    for (const r of b.runs) { if (r.lineBreak) { if (r.hard) hardEnds.add(parts.length); parts.push(mk(cur, false)); cur = []; turn = r.page; } else cur.push(r); }
    parts.push(mk(cur, true));
    // 【追加 0.6901】最後の行でない行 (一太郎が折り返した行) は両端揃えにする。一太郎ビューアの PDF では、左揃えの段落の折り返した行の
    // 終わりが本文の右端 (右の字下げ) にそろっていた (H23検査結果: 42〜43 字の行が 190.0 mm で終わり、Qolédé は 186.7〜187.8 mm)
    // 【変更 0.14351】古い一太郎の、1 行の 6 割に満たない行は広げない。行の終わりの印で折り返した行は 9 割以上あり、短いのは行の表だけで分けた行 (推測)
    const short = (q: JtdxPara) => !!fm?.oldFigs && !!ps && cols(q.runs.map(r => r.text || '').join('')) < ps.charsPerLine * 2 * 0.6;
    for (let k = 0; k < parts.length - 1; k++) if (!hardEnds.has(k) && !short(parts[k])) wrapLines.add(parts[k]);
    if (ours.has(b)) for (const q of parts) ours.add(q);
    return parts;
  };
  // 【追加 0.393】改ページ (000C)。段組の用紙では次の段へ送る (一太郎の改段と同じ。最後の段なら次の用紙)。続けて 2 つあれば 2 段送る。
  // 今の段が空のときの 1 つ目は送らない (段・用紙の頭での改ページで空の段を作らない)。段組でない用紙は今までどおり次の用紙へ 1 回だけ。
  // 一太郎文書ファイル解析フォルダの analysis_result/z_drive/claude_repro/解析知見.md の 1
  const breakBefore = (b: JtdxBlock) => {
    if (!b.pageBreakBefore) return;
    if (segs && page.cols && isKnown()) return;   // 【追加 0.12251】段の替わり目は /PageMark で送る
    if (!page.cols) {
      if (lateFresh && blankPage()) remakePage();   // 【追加 0.13101】切り替えの直後の改ページで、白い用紙を残さない
      else if (page.n || page.ci) { lateFresh = false; newPage(); keep = []; }
      return;
    }
    for (let k = 0; k < (b.pageBreaks || 1); k++) if (k || page.n) { nextColumn(); keep = []; }
  };
  // 【変更 0.12061】組まないのは、目印のすぐ後ろに改行が無く、次の行の書式かセルの記録が続く段落だけにする (目印は次の行の中にある)。後ろが改行なら、
  //   一太郎も 1 行ぶん空けている (研修アンケート・検査依頼。0.11901 では後ろの行が 1 行ぶん上へずれた)。組まない段落に付いた改ページは、ここで行う (0.12002 までは消えていた)
  // 【変更 0.11043】表の前に限らず、目印だけで物が見つからない段落は組まない (表と表のあいだの段落も、一太郎は 1 つぶんしか空けない。
  //   電話連絡用紙 2012 年の様式で、2 つ目の表が 6.5 mm 下だったのが 0.2 mm 以内に合う)
  // 【追加 0.11043】表の直前の、目印だけの段落 (字が無く、目印の物が見つからない) は組まない。一太郎の PDF で、こうした段落の後ろの表は
  // 前の段落のすぐ下から始まっていた (電話連絡用紙。目印は表自身の位置の印で、段落の行を取らない)。0.11042 までは 1 行ぶん (1.13 行送り) 下から組んでいた
  const emptyAnchorPara = (b: JtdxBlock) => {
    if (b.type === 'table' || !b.runs.length) return false;
    for (const r of b.runs) {
      if (r.anchor === undefined) { if (r.text) return false; continue; }
      const t = model.anchors[r.anchor];
      if (!t || t.byteStart === undefined) return false;
      if (model.images.some(im => im.placement && im.placement.anchorByte === t.byteStart)) return false;
      if ((model.vectors || []).some(v => v.geometry && v.geometry.anchorByte === t.byteStart)) return false;
      if (t.frameRef !== undefined && (textFrames.has(t.frameRef) || fixedFrames.has(t.frameRef) || wrapFrames.has(t.frameRef) || rightFrames.has(t.frameRef) || textBoxes.some(tb => tb.frame && tb.frame.id === t.frameRef))) return false;
    }
    return b.runs.some(r => r.anchor !== undefined);
  };
  const anchorsOnly = (b: JtdxPara) => b.runs.some(r => r.anchor !== undefined) && b.runs.every(r => r.anchor !== undefined || !r.text);
  // 【追加 0.12061】目印だけの段落が、自分の行を持たないか (JtdToken の joined)。本文から読めないときは、表のすぐ前か後ろなら持たないとみなす
  const noOwnLine = (blocks: JtdxBlock[], b: JtdxBlock, bi: number) => {
    if (b.type === 'table' || b.runs.some(r => inlineOf(r.anchor))) return false;
    let last: number | undefined;   // 段落の最後の目印の番号
    for (const r of b.runs) if (r.anchor !== undefined) last = r.anchor;
    const joined = last === undefined ? undefined : model.anchors[last]?.joined;
    return joined ?? (blocks[bi + 1]?.type === 'table' || blocks[bi - 1]?.type === 'table');
  };
  // 【追加 0.12001】段落に貼った図が、用紙の残りに 1 行ぶんより多く入らないか (古い一太郎の図。入らなければ段落ごと次の用紙へ送る。
  //   図は用紙の中へ寄せて置くので、送らないと上の文字に重なる)
  const figureOver = (el: HTMLElement) => page.n > 1 && [...el.querySelectorAll<HTMLElement>('.jtd-anchor')].some(a => {
    const t = model.anchors[Number(a.dataset.anchor)], g = t && ((model.vectors || []).find(v => v.geometry && v.geometry.anchorByte === t.byteStart)?.geometry || (fm?.oldFigs ? undefined : model.images.find(im => im.placement && im.placement.anchorByte === t.byteStart)?.placement));
    if (!g || a.dataset.inl !== undefined || (t.frameRef !== undefined && fixedFrames.has(t.frameRef))) return false;
    let top = 0;
    for (let e = a as HTMLElement | null; e && e !== page.el; e = e.offsetParent as HTMLElement | null) top += e.offsetTop;
    const h = g.height / 100 * MM + (fm?.oldFigs ? 0 : Math.max(0, g.y / 100 * MM));
    return h <= innerH && top + h > padT + innerH + (ps ? ps.fontPt * 96 / 72 * 1.5 : 0);
  });
  // 【追加 0.12211】用紙のスタイルが変わる行で表を分ける (行の幅と高さは組む前に決めるので、その用紙の寸法で作り直す)。turn: 頭で送る用紙の数
  const tableParts = (t: JtdxTable): { table: JtdxTable; turn: number }[] => {
    const nos = fm?.sheets && fm.blocks.pageStyles;
    if (!nos) return [{ table: t, turn: 0 }];
    const out: { table: JtdxTable; turn: number }[] = [];
    let at = turned, rows: JtdxRow[] = [], turn = 0;
    for (const r of t.rows) {
      const n = r.page || 0;
      if (n && nos[at + n] !== nos[at]) {
        if (rows.length) out.push({ table: { ...t, rows }, turn });
        rows = [{ ...r, page: 0 }]; turn = n;
      } else rows.push(r);
      at += n;
    }
    out.push({ table: { ...t, rows }, turn });
    return out;
  };
  const fFlow = async (blocks: JtdxBlock[]) => {   // 組版の情報のある本文を順に流し込む
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (stale && stale()) return false;
      if (hSec) for (const [at, n] of secCols!) if (at === bi) setSection(n);
      if (emptyAnchorPara(b) && noOwnLine(blocks, b, bi)) { breakBefore(b); if (b.type === 'paragraph') turnPage(b.page); continue; }
      if (b.type === 'table') {
        // 【追加 0.280】表の直前の明示改ページ (コードレビュー_0279 の Codex R3。段落と同じ条件)
        breakBefore(b);   // 【変更 0.393】段組なら次の段へ
        for (const part of tableParts(b)) {
          if (part.turn) turnPage(part.turn);
          // 【追加 0.12421】表は絵をよけない (一太郎の PDF では、横に絵のある表も幅が変わらず、絵に重なる)。表の頭に掛かっている浮きは、そこで終える
          const tail = fm?.oldFigs ? null : page.body.lastElementChild as HTMLElement | null;
          if (tail) { const y = topOf(tail) + tail.offsetHeight; for (const w of wraps) if (w.sp && w.pg === page && w.y2 > y + 1 && w.sp.isConnected) { if (y - w.y1 < 1) w.sp.remove(); else w.sp.style.height = (y - w.y1).toFixed(1) + 'px'; w.y2 = Math.max(w.y1, y); } }
          const last = bands.length ? page.body.lastElementChild as HTMLElement | null : null;
          const o = last && bandAt(topOf(last) + last.offsetHeight, pitchMm * MM);
          if (o && last) {   // 【追加 0.12421】表も絵の下から
            const gap = htmlEl('div');
            gap.style.height = o.y2 - topOf(last) - last.offsetHeight + 'px';
            page.body.appendChild(gap);
            if (over()) { gap.remove(); newPage(); }
          }
          fPlaceTable(fTable(part.table));
        }   // 【変更 0.12211】
      }
      else {
        breakBefore(b);   // 【変更 0.273】2 段目以降にいるときも (0.393 段組なら次の段へ)
        for (const part of lineParts(b)) {   // 【変更 0.351】LineMark の行ごと
          turnPage(part.page);
          const el = fParaEl(part);
          // 【追加 0.12141】行に入る字数を一太郎と同じにする (狭くするのは、右端をそろえない行だけ)
          if (spare && (!part.align || part.align === 'left') && (spare >= -1 || el.style.textAlign !== 'justify')) el.style.marginInlineEnd = -spare + 'px';
          // 【追加 0.12201】目印だけの段落で、目印のすぐ後ろに次の行の書式が続くもの (物は見つかる) は、行の高さを取らない。目印は次の表の行の中にあり
          // (LineMark でも 1 行)、物は用紙の上に別に置く。0.12161 までは 1 行ぶん空けたので、図の並ぶ表が用紙に入りきらなかった
          // 【追加 0.12581】図形 (FDMVector) の目印だけの段落は、表のすぐ後ろでも高さを取らない (0.12561 までは、楕円の図形が読めず、段落ごと組まなかった。
          //   楕円が出るようになって 1 行を取り、後ろの表が押されて 4 文書で用紙が 1 枚増えた)
          const figOnly = part.runs.every(r => r.anchor === undefined || (model.vectors || []).some(v => v.format === 'fdm' && v.geometry && v.geometry.anchorByte === model.anchors[r.anchor!]?.byteStart));
          if ((blocks[bi + 1]?.type === 'table' || figOnly || part.runs.some(r => r.anchor !== undefined && model.anchors[r.anchor]?.joined)) && anchorsOnly(part) && noOwnLine(blocks, part, bi)) { el.style.height = el.style.minHeight = '0'; el.style.marginBlock = el.style.paddingBlock = '0'; }
          place(el, false, !fm?.oldRows && !wrapLines.has(part) && !part.runs.some(r => r.anchor !== undefined));
          // 【変更 0.12421】今の一太郎でも、一太郎が用紙を割っていない所では、用紙の残りに入らない絵は段落ごと次の用紙へ送る (すぐ後ろが表なら送らない。絵は表の行の中にあり、表は行ごとに次の用紙へ続く)
          if ((fm?.oldFigs || !isKnown() && !el.closest('.jtd-col') && blocks[bi + 1]?.type !== 'table') && figureOver(el)) { el.remove(); carryPage(); page.body.appendChild(el); page.n++; }   // 【追加 0.12001】
          if (bands.length) belowBand(el);
          const had = bands.length;
          frameUp(el);
          if (bands.length > had) belowBand(el, true);
        }
      }
      if (++n % 40 === 0) await yieldToMain();
    }
    setSection(1);
    return true;
  };
  const flow = async (blocks: JtdBlock[]) => {   // 本文を順に流し込む
    for (const b of blocks) {
      if (stale && stale()) return false;
      if (b.page) { if (page.n) newPage(); keep = []; continue; }
      if (b.anchors) { const row = anchorRow(b); if (row) place(row); continue; }   // 【追加 0.254】
      if (b.rows) placeTable(b);
      else place(paraEl(b));
      if (++n % 40 === 0) await yieldToMain();
    }
    return true;
  };
  newPage();
  // 【変更 0.400】途中で止めたときも、組めた用紙の罫線は引く。縮小画像は 1 枚目だけ組んで止めるので、0.399 までは罫線が無かった
  if (!await (fm ? fFlow(fm.blocks) : flow(model.blocks))) { if (fm && !urls?.closed) drawRules(); return pages; }   // 【変更 0.260】書式付きで読めたときはその組み方
  // 【追加 0.13151】組み終えた所より後ろに残った、本文が空白と空の段落だけの用紙を取り除く (絵・線・表のある用紙は残す)
  const keepAt = fm?.blocks.tailKeep ? pages.length - 1 : -1;   // 【追加 0.13211】最後の切り替えの後ろに段落の記録がある文書は、末尾の 1 枚を残す
  for (let i = pages.length - 1; i >= 0 && latePages.size; i--) {
    const el = pages[i]!.el;
    if (i !== keepAt && pages.length > 1 && latePages.has(el) && !el.querySelector('table,svg,canvas,img:not(.jtd-bg)') && !el.textContent?.replace(/[\s\u200b]/g, '')) { pages.splice(i, 1); el.remove(); }
  }
  if (fm) drawRules();   // 【変更 0.6902】縦書きの罫線も引く (0.275〜0.6901 は引かなかった)   // 【追加 0.261】罫線 (本文を組み終えてから。後ろにまとめる枠・画像は前の用紙を動かさない)
  // 【追加 0.14641】柱の「?/*」の「*」は最後のページの番号 (PDF では「2/5」のように出る)。「?/」と「*」が別の文字の組でも当たる
  const pageTotal = <T extends { text: string }>(runs: T[], last: number): T[] => {
    const all = runs.map(r => r.text).join('');
    if (!all.includes('?/*')) return runs;
    let at = 0;
    return runs.map(r => {
      const from = at;
      at += r.text.length;
      const text = r.text.replace(/\*/g, (c: string, i: number) => (all.startsWith('?/', from + i - 2) ? String(last) : c));
      return text === r.text ? r : { ...r, text };
    });
  };
  // 【追加 0.267】ページ番号。文書にページ番号の指定 (/DocumentViewStyles の 3106) があるときだけ、本文の用紙に 1 から振る。
  // 位置は横の中央、用紙の下端から指定の距離 (sample は 18mm)。後ろにまとめる枠・画像の用紙には振らない (一太郎には無い用紙)
  // 【変更 0.273】1 枚目の番号は文書の開始ページ番号 (/DocumentViewStyles の 1002)。1 に満たない番号は出さない
  // (開始番号 −1 の文書Lは、表紙と目次に番号が無く、3 枚目が「- 1 -」だった)
  // 【変更 0.1019】ページ番号だけでなく柱 (ヘッダー・フッター) を出す。場所 2・3 は上 (用紙の上端から文字の上端まで距離)、ほかは下
  // (用紙の下端から文字の下端まで)。2 と 3 (6 と 7) がそろうと、2 (6) は奇数ページ、3 (7) は偶数ページ。揃えは本文の左右の余白の間で
  // 左・中央・右。中身は /Header の場所 − 1 番のサブで、文字の書式は本文と同じに描き、"?" をページ番号に替える (番号が 1 に満たない用紙には、
  // "?" のある柱を出さない)。ezpzfile-jtd 0.5.11 の読み方で、一太郎の PDF 9 件と距離・揃えが 0.4 mm 以内で合った。縦組みの用紙でも
  // 揃えは左右を入れ替えない (ezpzfile-jtd は入れ替えるが、縦組みの四常任 (建公) の PDF は左寄せの柱が左にあった)
  if (fm && ps) {
    const start = Number.isFinite(ps.pageStart) ? ps.pageStart : 1;
    pages.forEach((pg, i) => {
      useStyle(pg.style);   // 【変更 0.12211】柱も用紙のスタイルごと
      const hs = (ps?.headers || []).filter(hd => hd.blocks && hd.blocks.length);
      const has = (k: number) => (ps?.headers || []).some(hd => hd.place === k);   // 置き場所 k のものがあるか (0.12741: 中身の無い反対のページ用も数える)
      const odd = i % 2 === 0, n = start + i;
      for (const hd of hs) {
        if ((hd.place === 3 && has(2) && odd) || (hd.place === 2 && has(3) && !odd) || (hd.place === 7 && has(6) && odd) || (hd.place === 6 && has(7) && !odd)) continue;
        const paras = (hd.blocks || []).filter((b): b is JtdxPara => b.type === 'paragraph');   // ヘッダーの段落だけを取り出す
        const numbered = paras.some(p => p.runs.some(r => r.text.includes('?')));
        if (numbered && n < 1) continue;
        const top = hd.place === 2 || hd.place === 3;
        const d = htmlEl('div', 'jtd-pageno jtd-header');
        d.style.left = (pg.el.dataset.mirror ? padR : padL) + 'px'; d.style.right = (pg.el.dataset.mirror ? padL : padR) + 'px';   // 【変更 0.13211】見開き
        if (top) d.style.top = hd.distMm + 'mm';
        else if (ps && hd.belowMm != null) d.style.top = (ps.paperMm[1] - ps.marginsMm[1] + hd.belowMm) + 'mm';   // 【追加 0.12741】本文の下端からの距離
        else d.style.bottom = hd.distMm + 'mm';
        // 上の柱は最後の空の段落、下の柱は最初の空の段落を落とす (文字の端を距離に合わせるため)
        let list = paras;
        while (list.length > 1 && !list[top ? list.length - 1 : 0].runs.some(r => r.text.trim())) list = top ? list.slice(0, -1) : list.slice(1);
        // 【確認 0.3411】半角の「?」はどれもページ番号に替える。一太郎文書ファイル解析フォルダの 1,542 文書の /Header で、半角の「?」は
        // どれもページ番号の置き場所 (「- ? -」1,158 か所、「?」だけ 309 か所、「?/*」20 か所など) で、文字としての「?」は無かった (コードレビュー 0.2905 の L-5)
        for (const p of list) {
          const q: JtdxPara = { ...p, align: hd.align === 1 ? 'center' : hd.align === 2 ? 'right' : 'left', indent: null, feed: null, rule: null, runs: pageTotal(p.runs, start + pages.length - 1).map(r => (r.text.includes('?') || r.text.includes('\uFDD0') ? { ...r, text: r.text.split('?').join(String(n)).split('\uFDD0').join(n < 1 ? '' : String(n)) } : r)) } as JtdxPara;   // 【変更 0.12741】U+FDD0 は %P の欄 (番号が無いページは番号だけを出さない)
          const el = fParaEl(q);
          el.style.lineHeight = '1';
          el.style.margin = '0';
          el.style.textAlign = q.align as string;   // 左寄せも書く (.jtd-pageno の中央寄せを受け継がないように)
          d.appendChild(el);
        }
        pg.el.appendChild(d);
      }
    });
  }
  // 【追加 0.1025】脚注 (/Footnote)。本文の番号 (.jtd-fnref) と同じ番号の脚注を、その番号のある用紙の本文の下端 (下の余白の上) に
  // 区切りの線を引いて置く (jtdlib の RFC 0010 の読み方。一太郎は本文の領域の下に脚注を組む)。番号は本文の順に、同じ番号の脚注を
  // 前から 1 つずつ当てる (ページごとに番号を振り直す文書でも順に当たる)。本文の終わりより下に収まらない脚注と、番号の当たらない
  // 脚注は、本文の後ろの「脚注」に並べる
  const notesLeft: { marker: string; blocks: JtdxBlocks }[] = [];
  if (fm?.footnotes?.length) {
    const notes = fm.footnotes.slice(), used = new Set<number>();
    for (const pg of pages) {
      useStyle(pg.style);
      const refs = [...pg.body.querySelectorAll<HTMLElement>('.jtd-fnref')];
      const mine: { marker: string; blocks: JtdxBlocks }[] = [];
      for (const r of refs) {
        const k = notes.findIndex((nt, i) => !used.has(i) && nt.marker === (r.textContent || '').trim());
        if (k >= 0) { used.add(k); mine.push(notes[k]); }
      }
      if (!mine.length) continue;
      const d = htmlEl('div', 'jtd-fnotes');
      d.style.left = (pg.el.dataset.mirror ? padR : padL) + 'px'; d.style.right = (pg.el.dataset.mirror ? padL : padR) + 'px'; d.style.bottom = padB + 'px';
      for (const nt of mine) noteEls(nt).forEach(e => d.appendChild(e));
      pg.el.appendChild(d);
      let bottom = 0;
      for (const c of pg.body.querySelectorAll<HTMLElement>(':scope > *, :scope > .jtd-col > *')) bottom = Math.max(bottom, c.offsetTop + c.offsetHeight);
      if (pg.body.offsetTop + bottom > d.offsetTop) { d.remove(); notesLeft.push(...mine); }
    }
    notes.forEach((nt, i) => { if (!used.has(i)) notesLeft.push(nt); });
  }
  // 【変更 0.14351】文字枠どうしが重なっていても用紙に置く。0.1020 からの「3 組以上重なれば後ろの一覧に戻す」決まりはやめた
  // (図面の札は重なるのがふつうで、PDF のある 65 文書で外しても、変わったのは一覧に戻っていた図面の 1 文書だけだった)
  // 【追加 0.1020】用紙に置いた文字枠と同じ文字の枠は、後ろの一覧に出さない
  const squash = (t: string) => t.replace(/\s/g, '');
  // 【追加 0.18231】流れた文章は、先の枠がすべて置けた時だけ、流す前の全文で比べる
  const placedIds = new Set(textBoxes.filter(tb => framed.has(tb)).map(tb => tb.frame?.id));
  const placedTexts = new Set(textBoxes.filter(tb => framed.has(tb)).map(tb => squash((tb.whole && tb.chain!.every(id => placedIds.has(id)) ? tb.whole : tb.blocks).map(bl => bl.type === 'paragraph' ? bl.runs.map(r => r.text).join('') : tb.vertical ? '' : bl.rows.map(r => r.cells.map(c => c.paragraphs.map(q => q.runs.map(z => z.text).join('')).join('')).join('')).join('')).join(''))));
  const oldText = (bs: JtdBlock[]): string => bs.map(b => b.items ? b.items.map(x => (x.base !== undefined ? x.base : x.text)).join('') : b.rows ? b.rows.map(r => r.map(oldText).join('')).join('') : '').join('');   // ブロックの中の文字をつなぐ (比べるため)
  const restBoxes = placedTexts.size ? model.boxes.filter(bx => !placedTexts.has(squash(oldText(bx.blocks)))) : model.boxes;
  if (restBoxes.length) {
    toSingle();   // 【追加 0.273】
    place(paraEl({ items: [{ text: '枠の中の文字' }] }, 'jtd-sec'), true);   // 【変更 0.5301】注意書きは起動画面にまとめた
    // 【変更 0.251】番号は文字のある枠だけで 1 から付ける。0.250 までは空の枠も数えた通し番号で、
    // 「枠 5」の次が「枠 32」のように飛んでいた (コードレビュー_0250 の R7)
    for (const [k, bx] of restBoxes.entries()) {
      place(paraEl({ items: [{ text: '枠 ' + (k + 1) + (bx.truncated ? ' (データが途中で終わっています)' : '') }] }, 'jtd-box'), true);
      if (!await flow(bx.blocks)) return pages;
    }
  }
  // 【追加 0.1025】用紙の下に置けなかった脚注
  if (notesLeft.length) {
    if (stale && stale()) return pages;
    toSingle();
    place(paraEl({ items: [{ text: '脚注' }] }, 'jtd-sec'), true);
    for (const nt of notesLeft) for (const e of noteEls(nt)) place(e);
  }
  // 【追加 0.268】図 (JSSnapShot32) の中の文字。図の線・形はまだ描けないので、文字だけを図ごとに並べる
  if (model.snapTexts?.length) {
    if (stale && stale()) return pages;
    toSingle();   // 【追加 0.273】
    place(paraEl({ items: [{ text: '図の中の文字' }] }, 'jtd-sec'), true);   // 【変更 0.5301】注意書きは起動画面にまとめた
    for (const [k, st] of model.snapTexts.entries()) {
      place(paraEl({ items: [{ text: '図 ' + (k + 1) }] }, 'jtd-box'), true);
      for (const t of st.texts) {   // 【変更 0.269】行ごとの書体 (端末に無い書体は名前から明朝系・ゴシック系の近い書体)
        const el = paraEl({ items: [{ text: t.s }] });
        if (t.font) el.style.fontFamily = fontStack([t.font]);
        place(el);
      }
    }
  }
  // 【追加 0.252】埋め込みの JPEG。本文の中の位置は分からないので、番号順に本文の後ろへ並べる。
  // 用紙の幅 (余白の内側 642px) を超えるときだけ縮める。大きさを先に決めておくので、読み込みを待たずに用紙へ割り付けられる
  // 【追加 0.255】文字枠・図形。重ね合わせの位置はまだ分からないので、番号順に本文の後ろへ並べる。
  // 幅は枠の寸法 (0.01mm) が読めたときはその寸法、読めないときは図形の大きさ (最大 500px)。縦横比は図形どおり
  const vecs = (model.vectors || []).filter(v => !framed.has(v));   // 【変更 0.260】用紙の上に重ねた図形は除く
  if (vecs.length) {
    if (stale && stale()) return pages;
    toSingle();   // 【追加 0.273】
    place(paraEl({ items: [{ text: '文書の中の文字枠・図形' }] }, 'jtd-sec'), true);   // 【変更 0.5301】注意書きは起動画面にまとめた
    for (const [k, v] of vecs.entries()) {
      if (stale && stale()) return pages;
      if (urls?.closed) return pages;
      const label0 = v.texts.join(' ').trim(), label = clipText(label0, 60);   // 【変更 0.270】図の文字が多いときは見出しを短く
      place(paraEl({ items: [{ text: '図形 ' + (k + 1) + (label ? ': ' + label : '') + (v.unsupportedRecords.length ? ' (未対応の描画命令があります)' : '') + (v.truncated ? ' (大きな図のため一部だけ描いています)' : '') }] }, 'jtd-box'), true);   // 【変更 0.276】truncated
      const url = imageUrl(v);   // 【変更 0.257】文書ごとに 1 つ (R2)
      const img = htmlEl('img', 'jtd-img jtd-vec');
      img.alt = label || '図形 ' + (k + 1);
      img.decoding = 'async';
      const w0 = v.geometry ? v.geometry.width / 100 * 96 / 25.4 : Math.min(500, v.width);
      const w = Math.max(8, Math.round(Math.min(innerW, w0, maxH * v.width / v.height)));   // 【変更 0.257】高さも (C1)
      img.style.width = w + 'px';
      img.style.height = Math.max(1, Math.round(w * v.height / v.width)) + 'px';
      img.src = url;
      const p = htmlEl('p', 'ofd-p jtd-fig');
      p.appendChild(img);
      place(p);
    }
  }
  const rest = model.images.filter(im => fm ? !framed.has(im) : !im.placement);   // 【変更 0.254】本文の位置に入れた画像は除く (0.260 書式付きでは用紙の上に重ねた画像)
  if (rest.length) {
    if (stale && stale()) return pages;
    toSingle();   // 【追加 0.273】
    place(paraEl({ items: [{ text: '文書の中の画像' }] }, 'jtd-sec'), true);   // 【変更 0.5301】注意書きは起動画面にまとめた
    for (const [k, im] of rest.entries()) {
      if (stale && stale()) return pages;
      if (urls?.closed) return pages;
      place(paraEl({ items: [{ text: '画像 ' + (k + 1) + ' (' + im.width + ' × ' + im.height + ' 画素、' + (im.svg !== undefined ? 'EMF' : (im.mime || 'image/jpeg').replace('image/', '').toUpperCase()) + ')' }] }, 'jtd-box'), true);   // 【変更 0.6521】EMF の絵は「EMF」
      const url = imageUrl(im);
      const img = htmlEl('img', 'jtd-img');
      img.alt = '文書の中の画像 ' + (k + 1);
      img.decoding = 'async';
      const kz = Math.min(1, innerW / im.width, maxH / im.height);   // 【変更 0.257】高さも見る (C1)
      img.style.width = Math.round(im.width * kz) + 'px';
      img.style.height = Math.round(im.height * kz) + 'px';
      img.src = url;
      const p = htmlEl('p', 'ofd-p jtd-fig');
      p.appendChild(img);
      place(p);
    }
  }
  for (const img of logos) clearLogo(img, LOGO_GAP_MM * MM);
  return pages;
}
// 【変更 0.253】sheets: [{ name, model }] (2 枚以上のとき)、active: 一太郎で開いたときに表示するシート。
// render は current のシートを描く (切り替えは OfficeView.goJtdSheet)。stats も current のシートの数
export function jtdDoc(model: JtdModel, props: any, destroy: () => void, urls?: JtdUrls, sheets?: { name: string; model: JtdModel }[], active?: number) {   // 【変更 0.252】urls (画像)
  const list = sheets && sheets.length > 1 ? sheets : null;
  return {
    kind: 'word', format: 'jtd', info: props, pages: 0, destroy,
    sheets: list ? list.map(x => ({ name: x.name })) : null,
    active: list ? active ?? 0 : 0,
    current: list ? active ?? 0 : 0,
    get stats() { return list ? list[this.current].model.stats : model.stats; },
    // いま選んでいるシートの文書を host に描く (シートが複数なら、何枚目かの説明を添える)
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {
      const k = this.current;
      const m = list ? list[k].model : model;
      let note = '';
      if (list) {
        note = 'この文書にはシートが ' + list.length + ' 枚あり、いまは ' + (k + 1) + ' 枚目「' + list[k].name + '」を表示しています' +
          (k === active ? ' (一太郎で開いたときに表示されるシート)' : '') + '。ほかのシートは右下の帯で切り替えられます。';
      }
      const pages = await renderJtd(m, host, o?.stale, urls, note);
      if (!(o?.stale && o.stale())) this.pages = pages.length;   // 【変更 0.257】止めた描き込みは書かない (R1)
      return pages;
    }
  };
}
