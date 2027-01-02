// =================================================================================================
// 【追加 0.11981】花子の図面 (.jhd。花子 9 以降) を開く口。作者の選択 (2026-12-24)「両方作る (花子から)」。
// 読むのは rust/kernels (jhd.rs。並びの説明は docs/formats/hanako-jhd.md)。ここは結果を、頁 1 枚ずつ用紙の形の SVG にするだけ。
// 文書と同じ表示 (section.ofd-page を縦に並べる) に乗せるので、拡大・印刷・縮小画像・本文で探す はほかの文書と同じ。
// ・文字は SVG の text (選べて探せる)。行ごとの始まりと終わりは花子が割り付けた位置が入っているので、textLength でその長さに合わせる。
// ・貼り付けた物 (画像・ほかのソフトの表など) は、一太郎と同じ読み取りで絵にする。絵にできないものは枠だけを出す。
// =================================================================================================
import { takeResult, withKernels } from '../../common/wasm/kernels';
import { JHD_CMDS, JHD_FIGURES, JHD_MESH_SPAN, JHD_PICTURE_PIXELS, JTD_FIGURE_DEPTH, JTD_FIGURE_SIDE, JTD_FIGURE_SVG_CHARS, JTD_TEXTURE_PIXELS, OFFICE_MEDIA_TOTAL_BYTES } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { bytesToBase64 } from '../../common/wasm/base64';
import { htmlEl } from '../../common/text/html';
import { yieldToMain } from '../../common/yield-main';
import { OfficeError, SVG_NS, fontStack, svgEl } from '../common/prelude';
import type { OfficeUrls } from '../common/prelude';
import type { DocProps, readCfb } from '../common/cfb';
import { Jtd } from '../jtd/entry';
import type { JtdVector } from '../jtd/entry';

type Cfb = ReturnType<typeof readCfb>;   // 複合ファイルを読んだ結果
/* 1 行: [始まりの位置, 上からの位置, 長さ (0 は分からない), 字の高さ, [文字, 大きさ, 色 (0 は黒), 書体の番号, 飾り (無ければ省く)][]]。縦組みは、上からの位置・右からの位置 */
type Line = [number, number, number, number, [string, number, string | 0, number, Deco?][], 1?];   // 6 つめが 1 の行は中央そろえで、高さの所は字の中心の位置
/* 字の飾り (並びは jhd.rs の deco)。u 下線、bx 囲み線、uc その色、b 太字、i 斜体の角度、rv 反転、r 字の回転、st 取消線、ms 網掛け、o 中抜き、sx・sy 横と縦の倍率 */
interface Deco { u?: number; bx?: number; uc?: string; b?: number; i?: number; rv?: 1; r?: number; st?: 1; ms?: 1; o?: number; sx?: number; sy?: number; }
/* 文字の枠 (t)。r: 時計回りの回転 (度)、v: 縦組み */
export interface TextBox { t: 1; x: number; y: number; w: number; h: number; r: number; v: number; l: Line[]; }
/* 貼り付けた物の枠 (p: EmbedItems の Embedding の番号) */
interface Pasted { p: number; x: number; y: number; w: number; h: number; }
/* 部品を置く所の始まり (g: SVG の transform) と終わり (e)。間の小片は、その変換の下に置く */
interface Placed { g: string; }
interface Ended { e: 1; }
/* 貼った絵 (b・n: FDMBitmap の中の始まりと長さ) */
interface Bitmap { b: number; n: number; x: number; y: number; w: number; h: number; }
interface RawJhd { w: number; h: number; x: number; y: number; fonts: string[]; pages: (string | TextBox | Pasted | Placed | Ended | Bitmap)[][]; area?: [number, number, number, number]; cut: boolean; hid: number; }   // 部品の返す図面

/* 花子の図面か (図形と頁の流れがあり、一太郎の本文が無い) */
export const isHanako = (cfb: Cfb) => cfb.has('FDMVector') && cfb.has('FDMIndex') && !cfb.has('DocumentText');

type Part = Uint8Array | null;   // 流れの中身 (無ければ null)
/* 流れ (図形の索引・図形・文字・用紙・頁ごとの画層・窓の画層) から図面を読む (試験も使う) */
export function readHanako(index: Uint8Array, vector: Uint8Array, text: Part, style: Part, page: Part = null, pane: Part = null): RawJhd {
  const parts = [index, vector, ...[text, style, page, pane].map(p => p ?? new Uint8Array(0))];
  const nums = new Uint32Array([...parts.map(p => p.length), JHD_FIGURES, JHD_CMDS, JTD_FIGURE_DEPTH, JTD_FIGURE_SIDE, JTD_FIGURE_SVG_CHARS, JTD_TEXTURE_PIXELS]);
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { data.set(p, at); at += p.length; }
  const r = withKernels((k, put) => { const n = put(new Uint8Array(nums.buffer)), d = put(data); k.jhd_doc(n.ptr, d.ptr, d.len); return takeResult(k); });
  return JSON.parse(new TextDecoder().decode(r)) as RawJhd;
}

/* 縦組みの字の始まりの並び。slots は字ごとの送り */
function starts(at: number, slots: number[]): string {
  return slots.map(n => { const s = at.toFixed(1); at += n; return s; }).join(' ');
}
/* 書体の名前から CSS の font-family */
const familyOf = (name: string) => fontStack([name], /明朝|Times/.test(name));
/* 飾りの線。u: 0 なら横組みの水平の線、1 なら縦組みの垂直の線。from〜to は字の進む向き、at はそれに直角の位置 */
function stroke(u: number, from: number, to: number, at: number, kind: number, color: string): SVGElement {
  const p = (a: number, c: number) => (u ? c.toFixed(1) + ' ' + a.toFixed(1) : a.toFixed(1) + ' ' + c.toFixed(1));
  const straight = (d: number) => 'M' + p(from, at + d) + (u ? 'V' : 'H') + to.toFixed(1);
  let d = kind === 7 ? straight(0) + straight(12) : straight(0);
  // 波線。【追加 0.14751】0x0C は浅く細かい波 1 本、0x0E はその 2 本
  const wave = (off: number, step: number, amp: number) => {
    let w = 'M' + p(from, at + off);
    for (let a = from, side = 1; a < to; a += step, side = -side) w += 'Q' + p(a + step / 2, at + off + amp * side) + ' ' + p(Math.min(a + step, to), at + off);
    return w;
  };
  if ((kind === 12 || kind === 13 || kind === 14) && to - from <= JHD_MESH_SPAN) {   // 【変更 0.14411】壊れた大きさの長い線は波にしないで直線にする
    d = kind === 13 ? wave(0, 16, 8) : kind === 12 ? wave(0, 12, 5) : wave(0, 12, 5) + wave(12, 12, 5);
  }
  return svgEl('path', {
    d, fill: 'none', stroke: color, 'stroke-width': kind === 2 || kind === 3 ? 12 : kind === 5 || kind === 6 ? 8 : 5,
    'stroke-dasharray': kind === 4 ? '20 12' : kind === 5 || kind === 6 ? '40 16' : kind === 8 ? '5 8' : kind === 9 ? '48 12 8 12' : null,
  });
}
/* 囲み線。1 細い枠、2 太い枠、7 二重の枠、8 一点鎖線の枠。【追加 0.14751】3 非常に太い枠、12 波線の枠、14 二重の波線の枠 */
function frame(x: number, y: number, w: number, h: number, kind: number, color: string): SVGElement[] {
  if (kind === 12 || kind === 14) {
    return [stroke(0, x, x + w, y, 12, color), stroke(0, x, x + w, y + h, 12, color), stroke(1, y, y + h, x, 12, color), stroke(1, y, y + h, x + w, 12, color),
      ...(kind === 14 ? frame(x + 12, y + 12, Math.max(w - 24, 0), Math.max(h - 24, 0), 12, color) : [])];
  }
  return (kind === 7 ? [0, 10] : [0]).map(d => svgEl('rect', {
    x: (x + d).toFixed(1), y: (y + d).toFixed(1), width: Math.max(w - d * 2, 0).toFixed(1), height: Math.max(h - d * 2, 0).toFixed(1),
    fill: 'none', stroke: color, 'stroke-width': kind === 3 ? 24 : kind === 2 ? 12 : 4, 'stroke-dasharray': kind === 8 ? '48 12 8 12' : null,
  }));
}
/* 網掛け: 字の後ろの斜めの細かい点の地 */
function mesh(x: number, y: number, w: number, h: number): SVGElement {
  let d = '';
  for (let c = 20; c < Math.min(w + h, JHD_MESH_SPAN); c += 20) d += 'M' + (x + Math.max(0, c - h)).toFixed(1) + ' ' + (y + Math.min(c, h)).toFixed(1) + 'L' + (x + Math.min(c, w)).toFixed(1) + ' ' + (y + Math.max(0, c - w)).toFixed(1);
  return svgEl('path', { d, fill: 'none', stroke: '#000000', 'stroke-width': 4, 'stroke-dasharray': '4 10' });
}
/* 字の色と太さ。反転は白い字、中抜きは白い字に字の色の縁 */
function paint(el: SVGElement, size: number, color: string | 0, k: Deco): void {
  const fill = k.rv || k.o ? '#ffffff' : color || null;
  if (fill) el.setAttribute('fill', fill);
  if (k.o) {
    el.setAttribute('stroke', color || '#000000');
    el.setAttribute('stroke-width', (size * (k.o === 2 ? 0.08 : 0.04)).toFixed(1));
    el.setAttribute('paint-order', 'stroke');
  }
  if (k.b) el.setAttribute('font-weight', k.b === 2 ? '900' : 'bold');
}
/* 文字の枠を SVG の text にする (試験も使う) */
export function textEl(b: TextBox, fonts: string[]): SVGElement {
  const g = svgEl('g', { transform: b.r ? 'rotate(' + b.r + ' ' + (b.x + b.w / 2) + ' ' + (b.y + b.h / 2) + ')' : null });
  for (const [x, y, w, h, runs, center] of b.l) {
    // 字ごとの、詰めも空けもしないときの進み (半角は半分)。倍率 sx (+6) は行の進む向き、sy (+7) は直角の向き (縦組みでは sx が字の高さ)
    const chars = runs.flatMap(([s, size, , , k]) => [...s].map(c => size * (/[ -~｡-ﾟ]/.test(c) ? 0.5 : 1) * (k?.sx ?? 1)));
    const natural = chars.reduce((n, c) => n + c, 0), fit = w > 0 && chars.length > 1;
    const flat = fit && w < natural * (b.v ? 0.97 : 1) ? w / natural : 1;   // 詰める割合
    // 先頭の字は行の始まりに、終わりの字の端は行の終わり (始まり + w) に合わせ、間は等しく空ける
    const gap = fit && flat === 1 ? (w - natural) / (chars.length - 1) : 0;
    const exts = chars.map(c => c * flat), slots = exts.map((c, i) => c + (i < chars.length - 1 ? gap : 0));
    const a0 = b.v ? b.y + x : b.x + x, pos: number[] = [];
    slots.reduce((at, c) => { pos.push(at); return at + c; }, a0);
    const bottom = b.y + y + h, col = b.x + b.w - y - h / 2;   // 横組みの行の下の端と、縦組みの列の真ん中
    // 字の下端の位置。下端そろえの行は行の下の端、中央そろえの行は中心の位置 + 字の高さ ÷ 2
    const low = (tall: number) => bottom + (center ? tall / 2 : 0);
    // 横組みの並びの線は字ごとに「字の下端 − 字の大きさ × 0.14」
    const base = (size: number, sy = 1) => (low(size * sy) - size * 0.14).toFixed(1);
    const shaped = runs.some(([, , , , k]) => k && (k.sx || k.sy || k.i || k.r));   // 字の形を変える行は、続きごと (回すときは字ごと) に text を分ける
    const t = shaped ? null : b.v
      // 縦組み: 右の列から左へ、列の真ん中が並びの線。字の始まりを 1 つずつ書く (縦組みの textLength は、ブラウザーでは決めた長さに合わない)
      ? svgEl('text', {
        x: col.toFixed(1), y: flat < 1 ? starts(0, chars) : starts(a0, slots), 'xml:space': 'preserve',
        style: 'writing-mode:vertical-rl', transform: flat < 1 ? 'translate(0 ' + a0 + ') scale(1 ' + flat.toFixed(3) + ')' : null,
      })
      : svgEl('text', {
        x: b.x + x, y: base(runs[0]?.[1] ?? h, runs[0]?.[4]?.sy), 'xml:space': 'preserve',
        // 花子が割り付けた幅に合わせる。字の間を空けた行は間だけを広げ、そうでなければ字の幅も合わせる (書体が違うと英字の幅が変わるため)
        textLength: fit ? w : null, lengthAdjust: fit && w < natural * 1.03 ? 'spacingAndGlyphs' : null,
      });
    const back: SVGElement[] = [], front: SVGElement[] = [], texts: SVGElement[] = t ? [t] : [];
    let done = 0, at = Number(base(runs[0]?.[1] ?? h, runs[0]?.[4]?.sy));   // ここまでに置いた字の数と、横組みの今の並びの線
    for (const [s, size, color, face, k = {}] of runs) {
      const letters = [...s], n = letters.length, from = done;
      done += n;
      if (!n) continue;
      const family = familyOf(fonts[face] || ''), along = k.sx ?? 1, across = k.sy ?? 1, lean = k.i ? ' skewX(' + -k.i + ')' : '';
      // 飾り。字の並びの始まり a と終わり z、直角の向きの大きさ wide
      const a = pos[from]!, z = pos[done - 1]! + exts[done - 1]!, wide = size * across;
      const mid = col - (across < 1 ? size * (1 - across) / 2 : 0);   // 縦組みで幅が縮む字は、列の左にそろえる
      const box: [number, number, number, number] = b.v ? [mid - wide / 2, a, wide, z - a] : [a, low(wide) - wide, z - a, wide];
      if (k.rv) back.push(svgEl('rect', { x: box[0].toFixed(1), y: box[1].toFixed(1), width: box[2].toFixed(1), height: box[3].toFixed(1), fill: color || '#000000' }));
      if (k.ms) back.push(mesh(...box));
      // 下線は、横組みでは字の下、縦組みでは字の右
      if (k.u) {
        const under = b.v ? b.x + b.w - y + 6 : low(wide) - size * 0.03, ink = k.uc || '#000000';
        // 【追加 0.14751】0x33 は字の上と下の太い実線 (縦組みでは左と右)
        if (k.u === 0x33) front.push(stroke(b.v, a, z, under, 2, ink), stroke(b.v, a, z, b.v ? mid - wide / 2 - 6 : low(wide) - wide - 6, 2, ink));
        else front.push(stroke(b.v, a, z, under, k.u, ink));
      }
      if (k.bx) front.push(...frame(...box, k.bx, k.uc || '#000000'));
      if (k.st) front.push(stroke(b.v, a, z, b.v ? mid : low(wide) - wide / 2, 1, color || '#000000'));
      if (t) {
        // 【変更 0.12171】書体は続きごと (0.12151 までは枠に 1 つ)
        const ts = svgEl('tspan', { 'font-family': family, 'font-size': size });
        paint(ts, size, color, k);
        ts.textContent = s;
        t.appendChild(ts);
        if (!b.v) {
          // 大きさの違う続きは dy で下の端にそろえる (y を書くと textLength の割り付けが切れる)
          const next = Number(base(size, k.sy));
          if (next !== at) { ts.setAttribute('dy', (next - at).toFixed(1)); at = next; }
        }
        continue;
      }
      const each = !!k.r || (!!b.v && !!k.i);   // 1 字ずつ置く (回す字と、縦組みの斜体)
      for (let i = from; i < done; i = each ? i + 1 : done) {
        const end = each ? i + 1 : done, len = pos[end - 1]! + exts[end - 1]! - pos[i]!;
        const turn = k.r ? ' rotate(' + k.r + ' ' + (b.v ? '0 ' + (exts[i]! / 2).toFixed(1) : (exts[i]! / 2).toFixed(1) + ' ' + (-size * across * 0.36).toFixed(1)) + ')' : '';
        const move = 'translate(' + (b.v ? mid : pos[i]!).toFixed(1) + ' ' + (b.v ? pos[i]!.toFixed(1) : base(size, across)) + ')';
        const run = along * flat, scale = ' scale(' + +(b.v ? across : run).toFixed(3) + ' ' + +(b.v ? run : across).toFixed(3) + ')';
        const el = svgEl('text', {
          x: 0, y: b.v ? pos.slice(i, end).map(p => ((p - pos[i]!) / run).toFixed(1)).join(' ') : 0, 'xml:space': 'preserve', 'font-family': family, 'font-size': size,
          style: b.v ? 'writing-mode:vertical-rl' : null, transform: move + turn + lean + scale,
          textLength: !b.v && end - i > 1 ? (len / run).toFixed(1) : null, lengthAdjust: fit && w < natural * 1.03 ? 'spacingAndGlyphs' : null,
        });
        paint(el, size, color, k);
        el.textContent = each ? letters[i - from]! : s;
        texts.push(el);
      }
    }
    for (const el of [...back, ...texts, ...front]) g.appendChild(el);
  }
  return g;
}

/* FDMBitmap の絵 1 枚を BMP にする。8 ビット (色の表つき) と 24 ビット (赤・緑・青)、点の並びのままか長さで詰めた形。読めなければ null (試験も使う) */
export function hanakoBitmap(p: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (p.length < 60) return null;
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
  const packed = v.getUint16(2), w = v.getUint16(16), h = v.getUint16(18), stride = v.getUint16(20), bpp = v.getUint16(22);
  const k = bpp / 8;
  if (packed > 1 || (bpp !== 8 && bpp !== 24) || !w || !h || w * h > JHD_PICTURE_PIXELS) return null;
  const table = bpp === 8 ? (packed ? 104 : v.getUint32(24)) : 0;
  if (bpp === 8 && table + 768 > p.length) return null;
  let dots: Uint8Array, line: number;   // 上の行からの点の並びと、1 行のバイト数
  if (packed) {
    dots = new Uint8Array(w * h * k);
    line = w * k;
    let at = bpp === 8 ? 872 : 104, x = 0, y = 0;
    const put = (from: number) => { if (x < w && y < h) dots.set(p.subarray(from, from + k), y * line + x * k); x++; };
    while (y < h && at + 2 <= p.length) {
      const n = p[at++]!;
      if (n) { if (at + k > p.length) break; for (let i = 0; i < n; i++) put(at); at += k; continue; }
      const m = p[at++]!;
      if (!m) { x = 0; y++; at += k === 1 ? 0 : 2; continue; }   // 行の終わり (24 ビットは 4 バイトの 0)
      for (let i = 0; i < m && at + k <= p.length; i++, at += k) put(at);
    }
  } else {
    const at = v.getUint32(28);
    line = stride;
    if (stride < w * k || at + stride * h > p.length) return null;
    dots = p.subarray(at, at + stride * h);
  }
  const row = (w * 3 + 3) & ~3, out = new Uint8Array(54 + row * h), o = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  o.setUint32(2, out.length, true); o.setUint32(10, 54, true); o.setUint32(14, 40, true);
  o.setInt32(18, w, true); o.setInt32(22, h, true); o.setUint16(26, 1, true); o.setUint16(28, 24, true); o.setUint32(34, row * h, true);
  for (let y = 0; y < h; y++) {
    const d = 54 + (h - 1 - y) * row;   // BMP は下の行から
    for (let x = 0; x < w; x++) {
      const q = y * line + x * k, c = bpp === 8 ? table + dots[q]! * 3 : q, from = bpp === 8 ? p : dots;
      out[d + x * 3] = from[c + 2]!; out[d + x * 3 + 1] = from[c + 1]!; out[d + x * 3 + 2] = from[c]!;
    }
  }
  return out;
}
/* 外の画像ファイルとつないだ絵は、絵の前にあるはずの表 (24 バイトずつ) が絵の後ろにある。表の数を 0 にした写しを返す (絵は同じ所から読める) */
function tailTable(b: Uint8Array): Uint8Array {
  const c = b.slice();
  if (c.length > 42) c.fill(0, 19 + c[16], 23 + c[16]);
  return c;
}
/* 数式の絵の字は、位置が字の左上 (グラフの絵と、古い控え (0.12171) の数式は字の真ん中)。真ん中として書いた SVG を直す */
const leftTop = (svg: string) => svg.replace(/ y="([-\d.]+)" font-size="([\d.]+)"([^>]*?) text-anchor="\w+"/g, (_, y, size, rest) => ' y="' + (+y + size / 2) + '" font-size="' + size + '"' + rest + ' text-anchor="start"');
/* 貼り付けた物 (at: その中の流れを取る関数) を絵 [種類, 中身] にする。絵にできなければ null */
function pictureOf(at: (name: string) => Part): [string, Uint8Array<ArrayBuffer>] | null {
  try {
    const c = at('Contents'), press = at('\u0003EmbeddedPress');
    const im = (c && (Jtd.embeddedImage(c) || Jtd.embeddedImage(tailTable(c)))) || (press && Jtd.embeddedDib(press));
    if (im) return im.svg !== undefined ? ['image/svg+xml', new TextEncoder().encode(im.svg)] : [im.mime || 'image/jpeg', im.data as Uint8Array<ArrayBuffer>];
    if (press) {
      const v = Jtd.parseEmbeddedPress(press) || Jtd.wmfSvg(press) || (Jtd.snapshot32(press) && Jtd.gciSvg(press));
      if (v) return ['image/svg+xml', new TextEncoder().encode(v.format !== 'snapshot' && (at('JSEQ3Contents') || at('JSNative000')) ? leftTop(v.svg) : v.svg)];
    }
  } catch (e) { ignored('絵にできない物は枠だけを出す', e); }
  return null;
}
/* 貼り付けた物を絵の URL にする。絵にできなければ null */
function pictureUrl(cfb: Cfb, n: number, urls: OfficeUrls): string | null {
  const im = urls.closed ? null : pictureOf(name => cfb.at('EmbedItems', 'Embedding ' + n, name));
  if (!im) return null;
  const u = URL.createObjectURL(new Blob([im[1]], { type: im[0] }));
  urls.push(u);
  return u;
}
let serial = 0;   // 模様の名前が、同時に開いているほかの図面と重ならないように
/* 貼った絵の URL を返す関数 (同じ絵は 1 度だけ作る)。url: BMP を URL にする */
function bitmaps(data: Part, url: (bmp: Uint8Array<ArrayBuffer>) => string | null) {
  const made = new Map<string, string | null>();
  return (at: number, len: number) => {
    const key = at + ':' + len;
    if (!made.has(key)) {
      const bmp = data && at + len <= data.length ? hanakoBitmap(data.subarray(at, at + len)) : null;
      made.set(key, bmp && url(bmp));
    }
    return made.get(key) ?? null;
  };
}
/* 図形の小片の並びを、1 つずつ <g> に入れて to の後ろに足す。全部を 1 度で読み、読めない小片があれば 1 つずつ読んで、読めたものだけを足す */
function appendPieces(to: SVGElement, pieces: string[]) {
  if (!pieces.length) return;
  const parse = (xml: string) => new DOMParser().parseFromString('<g xmlns="' + SVG_NS + '">' + xml + '</g>', 'image/svg+xml');
  if (pieces.length > 1) {
    const d = parse('<g>' + pieces.join('</g><g>') + '</g>'), all = d.documentElement;
    if (all.localName === 'g' && all.childNodes.length === pieces.length && !d.getElementsByTagName('parsererror').length) {
      while (all.firstChild) to.appendChild(document.adoptNode(all.firstChild));
      return;
    }
  }
  for (const s of pieces) {
    const g = parse(s).documentElement;
    if (g.localName === 'g') to.appendChild(document.importNode(g, true));
  }
}
/* 頁 1 枚の部品を SVG に足す。picture: 貼り付けた物の番号から絵の URL、bitmap: 貼った絵 (FDMBitmap) の位置と長さから URL (どちらも絵にできなければ null) */
function drawItems(svg: SVGElement, items: RawJhd['pages'][number], fonts: string[], picture: (n: number) => string | null, bitmap: (at: number, len: number) => string | null) {
  const key = 'jhd' + ++serial + '-';
  const open: SVGElement[] = [svg];   // いま足している先 (部品を置く所は入れ子になる)
  let pieces: string[] = [];   // 続く図形の小片。まとめて 1 度で読む (1 つずつ読むと、図形の多い図面で時間がかかる)
  const flush = () => { appendPieces(open[open.length - 1]!, pieces); pieces = []; };
  for (const it of items) {
    if (typeof it === 'string') {   // 図形の小片 (rust が作った、数と決まった名前だけの SVG)
      pieces.push(it.replaceAll(' id="', ' id="' + key).replaceAll('url(#', 'url(#' + key));
      continue;
    }
    flush();
    const to = open[open.length - 1]!;
    if ('g' in it) {
      const g = svgEl('g', { transform: it.g });
      to.appendChild(g);
      open.push(g);
    } else if ('e' in it) {
      if (open.length > 1) open.pop();
    } else if ('t' in it) to.appendChild(textEl(it, fonts));
    else {
      const url = 'b' in it ? bitmap(it.b, it.n) : picture(it.p), box = { x: it.x, y: it.y, width: Math.max(1, it.w), height: Math.max(1, it.h) };
      to.appendChild(url ? svgEl('image', { href: url, ...box, preserveAspectRatio: 'none' }) : svgEl('rect', { ...box, fill: 'none', stroke: '#B0B0B0', 'stroke-width': 8, 'stroke-dasharray': '40 30' }));
    }
  }
  flush();
}
/* 【追加 0.12002】一太郎の文書に貼った花子の図 (base: 埋め込みの格納庫の道) を、中に残っている元データから SVG の図にする。花子の図でなければ null。
 *  図形のある最初の頁を、図形全体の外形で切り出す (一太郎の枠も、図形の外形に合わせてある)。絵は SVG の中に埋め込む (img で見せる SVG は、外の URL を読めないため) */
export function hanakoFigure(cfb: Cfb, base: string[]): JtdVector | null {
  const at = (...path: string[]) => cfb.at(...base, ...path);   // 貼った図のフォルダーの中のストリーム
  const index = at('FDMIndex'), vector = at('FDMVector');
  if (!index || !vector) return null;
  const r = readHanako(index, vector, at('FDMText'), at('DocumentInfo', 'PrintStyle'), at('DocumentInfo', 'Page'), at('FigureWindow', 'Pane'));
  const items = r.pages.find(p => p.length);
  if (!items) return null;
  const [l, t, right, bottom] = r.area ?? [r.x, r.y, r.x + r.w * 40, r.y + r.h * 40], edge = 8;   // edge: 端の線の太さの分 (0.2 mm)
  const w = right - l + 2 * edge, h = bottom - t + 2 * edge, px = 96 / 25.4 / 40;
  if (!(w > 2 * edge || h > 2 * edge) || w > JTD_FIGURE_SIDE || h > JTD_FIGURE_SIDE) return null;
  const svg = svgEl('svg', { xmlns: SVG_NS, width: w / 40 + 'mm', height: h / 40 + 'mm', viewBox: [l - edge, t - edge, w, h].join(' '), preserveAspectRatio: 'none' });
  svg.appendChild(svgEl('rect', { x: l - edge, y: t - edge, width: w, height: h, fill: '#FFFFFF' }));   // 控えの図と同じ、白い地
  const pictures = new Map<number, string | null>();
  let used = 0;
  drawItems(svg, items, r.fonts, n => {
    if (!pictures.has(n)) {
      const im = used > OFFICE_MEDIA_TOTAL_BYTES ? null : pictureOf(name => at('EmbedItems', 'Embedding ' + n, name));
      used += im ? im[1].length : 0;
      pictures.set(n, im && 'data:' + im[0] + ';base64,' + bytesToBase64(im[1]));
    }
    return pictures.get(n) ?? null;
  }, bitmaps(at('FDMBitmap'), bmp => { used += bmp.length; return used > OFFICE_MEDIA_TOTAL_BYTES ? null : 'data:image/bmp;base64,' + bytesToBase64(bmp); }));
  const texts = items.flatMap(it => (typeof it !== 'string' && 't' in it ? it.l.map(x => x[4].map(q => q[0]).join('')) : []));
  return { format: 'hanako', width: w * px, height: h * px, svg: new XMLSerializer().serializeToString(svg), texts, unsupportedRecords: [], approximate: false };
}

/* 花子の図面を、文書と同じ表示の物にする */
export function openHanako(cfb: Cfb, props: DocProps, urls: OfficeUrls, destroy: () => void) {
  const index = cfb.stream('FDMIndex'), vector = cfb.stream('FDMVector');
  if (!index || !vector) throw new OfficeError('花子の図面として読めませんでした (図形の流れがありません)。');
  const r = readHanako(index, vector, cfb.has('FDMText') ? cfb.stream('FDMText') : null, cfb.at('DocumentInfo', 'PrintStyle'), cfb.at('DocumentInfo', 'Page'), cfb.at('FigureWindow', 'Pane'));
  const notes: string[] = [];
  if (r.cut) notes.push('図形が多いか、ファイルが途中で終わっているため、一部しか表示していません。');
  const lost = cfb.short?.() || [];
  if (lost.length) notes.push('ファイルが途中で切れているため、一部しか表示していません。');
  const pictures = new Map<number, string | null>();
  let used = 0;   // 絵にした物の大きさの合計
  return pagesDoc(r, 'jhd', props, notes, destroy, n => {
    if (!pictures.has(n)) {
      used += (cfb.at('EmbedItems', 'Embedding ' + n, 'Contents')?.length || 0) + (cfb.at('EmbedItems', 'Embedding ' + n, '\u0003EmbeddedPress')?.length || 0);
      pictures.set(n, used > OFFICE_MEDIA_TOTAL_BYTES ? null : pictureUrl(cfb, n, urls));
    }
    return pictures.get(n) ?? null;
  }, bitmaps(cfb.has('FDMBitmap') ? cfb.stream('FDMBitmap') : null, bmp => {
    used += bmp.length;
    if (urls.closed || used > OFFICE_MEDIA_TOTAL_BYTES) return null;
    const u = URL.createObjectURL(new Blob([bmp], { type: 'image/bmp' }));
    urls.push(u);
    return u;
  }));
}

/* 【追加 0.14691】割り付けの幅より自然な幅が広い横書きの行は、字の間だけを詰めると字が重なる (太字の欧文の数字で「50」が「8」に見えた) ので、
   字の幅も合わせて縮める。自然な幅は置いた後でないと分からないので、ここで測る */
export function squeezeGlyphs(svg: SVGElement) {
  const lines = [...svg.querySelectorAll<SVGTextElement>('text[textLength]:not([lengthAdjust])')]
    .filter(t => typeof t.getComputedTextLength === 'function' && /[!-~]/.test(t.textContent || ''))
    .map(t => ({ t, len: t.getAttribute('textLength')! }));
  // 外すのと戻すのをまとめて行い、配置の作り直しを 1 回にする (1 行ずつ交互に行うと行の数の 2 乗で遅くなる)
  for (const l of lines) l.t.removeAttribute('textLength');
  const natural = lines.map(l => l.t.getComputedTextLength());
  lines.forEach(({ t, len }, i) => {
    t.setAttribute('textLength', len);
    if (natural[i]! > Number(len) * 1.02) t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  });
}

/* 読んだ図面を、頁を縦に並べる文書の表示にする。picture: 貼り付けた物の番号から絵の URL */
function pagesDoc(r: RawJhd, format: string, props: DocProps, notes: string[], destroy: () => void, picture: (n: number) => string | null, bitmap: (at: number, len: number) => string | null = () => null) {
  return {
    kind: 'word' as const, format, info: { ...props, application: props.application || '花子' }, pages: r.pages.length, note: notes.join(' ') || undefined, hidden: r.hid, destroy,
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {   // 頁を描く
      const out: { el: HTMLElement }[] = [];
      const mm = 96 / 25.4, w = Math.round(r.w * mm), h = Math.round(r.h * mm);
      for (const [i, items] of r.pages.entries()) {
        if (o?.stale?.()) break;
        const pg = htmlEl('section', 'ofd-page');
        pg.style.cssText = 'position:relative;overflow:hidden;padding:0;box-sizing:border-box;background:#FFFFFF;width:' + w + 'px;height:' + h + 'px;min-height:' + h + 'px';
        pg.setAttribute('aria-label', 'ページ ' + (i + 1));
        const svg = svgEl('svg', { width: w, height: h, viewBox: [r.x, r.y, r.w * 40, r.h * 40].join(' ') });
        svg.style.cssText = 'position:absolute;left:0;top:0;overflow:hidden';
        drawItems(svg, items, r.fonts, picture, bitmap);
        pg.appendChild(svg);
        host.appendChild(pg);
        squeezeGlyphs(svg);
        out.push({ el: pg });
        await yieldToMain();
      }
      this.pages = out.length;
      return out;
    }
  };
}

/* 花子 8 までの図面か (「DOC\0」で始まり、+0x80 が HANA.JEX) */
export const isOldHanako = (b: Uint8Array) => b.length > 0x100 && b[0] === 0x44 && b[1] === 0x4F && b[2] === 0x43 && b[3] === 0 && String.fromCharCode(...b.subarray(0x80, 0x88)) === 'HANA.JEX';
/* 花子 8 までの図面を読む。版 1 (.jsh)・版 2 (.jah)・版 3 (.jbh) として読めなければ null (試験も使う) */
export function readOldHanako(bytes: Uint8Array): RawJhd | null {
  const lim = new Uint32Array([JHD_FIGURES, JHD_CMDS, JTD_FIGURE_DEPTH, JTD_FIGURE_SIDE, JTD_FIGURE_SVG_CHARS, JTD_TEXTURE_PIXELS]);
  const r = withKernels((k, put) => { const n = put(new Uint8Array(lim.buffer)), d = put(bytes); return k.hanako_old(n.ptr, d.ptr, d.len) === 0 ? takeResult(k) : null; });
  return r && JSON.parse(new TextDecoder().decode(r)) as RawJhd;
}
/* 花子 8 までの図面を、文書と同じ表示の物にする */
export function openOldHanako(bytes: Uint8Array, destroy: () => void) {
  const r = readOldHanako(bytes);
  if (!r) throw new OfficeError('古い花子の図面です。この版は表示できません。');
  return pagesDoc(r, 'hanako-old', {}, r.cut ? ['図形が多いか、ファイルが途中で終わっているため、一部しか表示していません。'] : [], destroy, () => null);
}
