// 【追加 0.10651】0.10650 までの TypeScript の src/office-core/jtd-figure.ts を凍結したもの (wasm-kernels-10651.test.ts が rust/kernels (jtd_fig.rs) に移した新しい版と比べる)。import の置き場だけ直した
// 【追加 0.1023】一太郎の図形 (/Frame の種類 4 の枠) を SVG にする。ezpzfile-jtd 0.5.14 (MIT) の figure.rs の figures_with・figure_rec・
// outline・figure_box・texture_png と、frames.rs の read_pictures_with・match_figures を移した (一太郎ビューアで確かめた読み方)。
//   図形は /FigureData/main_data/FDMVector と /FigureData/layout_data n/FDMVector に入る。一番外側のレコード 1 つが図形 1 つ。
//   レコードは u8 印、u8、u16 種類 (LE)、u16 長さ (BE、レコードの頭から)、u16 数 (BE、最上位ビットは「線なし」):
//   - 600b 組: 12 バイト、外形 (i32 × 4 BE: x1 y1 x2 y2)、16 バイト、子の位置 (組の頭から) u16 × 数
//   - 600a 形: u32、u32 塗りの模様 (0 = 単色、5 = 斜めの縞、256 = 上から下へのグラデーション、ほかは点)、u16 線の太さ、2 バイト、
//     外形、塗りの色、線の色 (00 BB GG RR)、輪郭の位置 (形の頭から) u16。輪郭は印 2 バイトの後に u16 種類 (LE)、u16 長さ (BE)
//   - 輪郭: 6004 楕円 (中心 i32 × 2 は +14、半径 u16 × 2 は +22)、6006 多角形・6009 曲線 (点の数 u32 は +12、点は +16 から。
//     曲線は続けて区間ごとに両端からの制御の向き 2 つと、区間ごとの印 1 バイト: 0x30 曲線、0x02 塗るが線を引かない辺)
//   - 6001・6005 線 (6001 は 2 点、6005 は点の数 u32 が +14)、600f テクスチャ (/FDMBitmap の絵を敷き詰める)
//   - 63xx は 60xx と同じ形
//   単位は 1/40 mm。図形の外形 × 2.5 が枠の大きさ (1/100 mm) になるので、それで枠と図形を結ぶ
import { JTD_FIGURES, JTD_FIGURE_CMDS, JTD_FIGURE_DEPTH, JTD_FIGURE_SIDE, JTD_FIGURE_SVG_CHARS, JTD_TEXTURE_PIXELS } from '../../../src/common/limits';
import type { JtdxFrame } from '../../../src/office-core/jtd/jtdx';
import { jtdB64 } from '../../../src/office-core/jtd/kernels';   // 【追加 0.9371】

/** 図形 1 つ。w・h: 大きさ (1/100 mm)。alt: 手前の形の外形で描いたもの (その形の中にある線のとき) */
interface JtdFigure { w: number; h: number; svg: string; alt: [number, number, string] | null; }
/** 枠に結んだ図形。layout: 文字枠の図形なら その文字枠の番号 (layout_data n の n) */
interface JtdFramedFigure { frame: JtdxFrame; svg: string; layout: number | null; }

const HAIR = 6;   // 一番細い線 (1/40 mm)

const be16 = (b: Uint8Array, o: number): number | null => (o >= 0 && o + 2 <= b.length ? (b[o] << 8) | b[o + 1] : null);
const le16 = (b: Uint8Array, o: number): number | null => (o >= 0 && o + 2 <= b.length ? b[o] | (b[o + 1] << 8) : null);
const bei = (b: Uint8Array, o: number): number | null => (o >= 0 && o + 4 <= b.length ? (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3] : null);
const lei = (b: Uint8Array, o: number): number | null => (o >= 0 && o + 4 <= b.length ? b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24) : null);
const hex2 = (v: number) => v.toString(16).padStart(2, '0');
const bgr = (b: Uint8Array, o: number) => (o + 4 <= b.length ? '#' + hex2(b[o + 3]) + hex2(b[o + 2]) + hex2(b[o + 1]) : '#000000');
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Out { s: string; cmds: number; ids: number; bm: Uint8Array; }
const full = (out: Out) => out.cmds > JTD_FIGURE_CMDS || out.s.length > JTD_FIGURE_SVG_CHARS;

// 【変更 0.9371】base64 にするのは rust/kernels (jtd.rs の b64)。0.8970 までは String.fromCharCode でつないで btoa (結果の文字は同じ)
const base64 = (b: Uint8Array) => jtdB64(b);
// テクスチャの絵 (24 ビット、RGB の順) を BMP にする。figure.rs は PNG にするが、Qolédé には PNG を書く部品が無いので BMP で埋め込む
function textureBmp(p: Uint8Array): [number, number, Uint8Array] | null {
  const w = be16(p, 16), h = be16(p, 18), st = be16(p, 20), bpp = be16(p, 22), at = bei(p, 28);
  if (!w || !h || st === null || at === null || at < 0 || w > 4096 || h > 4096 || w * h > JTD_TEXTURE_PIXELS || bpp !== 24 || st < w * 3) return null;
  if (at + st * h > p.length) return null;
  const row = (w * 3 + 3) & ~3, size = 54 + row * h, out = new Uint8Array(size), v = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d; v.setUint32(2, size, true); v.setUint32(10, 54, true);
  v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, row * h, true);
  for (let r = 0; r < h; r++) {
    const d = 54 + (h - 1 - r) * row;
    for (let x = 0; x < w; x++) {
      const q = at + r * st + x * 3;
      out[d + x * 3] = p[q + 2]; out[d + x * 3 + 1] = p[q + 1]; out[d + x * 3 + 2] = p[q];
    }
  }
  return [w, h, out];
}

/** q (輪郭の種類の語) からの輪郭を SVG の path にする。[塗る形, 線を引く形 (引かない辺があるとき)] */
function outline(b: Uint8Array, q: number, end: number, out: Out): [string, string | null] | null {
  const t0 = le16(b, q), l = be16(b, q + 2);
  if (t0 === null || l === null) return null;
  const t = t0 & 0xfcff, lim = Math.min(q + l, end, b.length);
  if (t === 0x6004) {
    const cx = bei(b, q + 14), cy = bei(b, q + 18), rx = be16(b, q + 22), ry = be16(b, q + 24);
    if (cx === null || cy === null || rx === null || ry === null) return null;
    out.cmds += 4;
    return ['M' + (cx - rx) + ' ' + cy + 'a' + rx + ' ' + ry + ' 0 1 0 ' + 2 * rx + ' 0a' + rx + ' ' + ry + ' 0 1 0 ' + -2 * rx + ' 0Z', null];
  }
  if (t !== 0x6006 && t !== 0x6009) return null;
  const n = bei(b, q + 12);
  if (n === null || n < 2 || q + 16 + 8 * n > lim) return null;
  out.cmds += n;
  if (full(out)) return null;
  const pt = (i: number): [number, number] => [bei(b, q + 16 + 8 * i) ?? 0, bei(b, q + 20 + 8 * i) ?? 0];
  const p0 = pt(0);
  let d = 'M' + p0[0] + ' ' + p0[1];
  const lines = () => { for (let i = 1; i < n; i++) { const p = pt(i); d += 'L' + p[0] + ' ' + p[1]; } return [d, null] as [string, null]; };
  if (t === 0x6006) return lines();
  const v0 = q + 16 + 8 * n, nv = 2 * (n - 1);
  if (v0 + 8 * nv > lim) return lines();
  const v = (i: number): [number, number] => [bei(b, v0 + 8 * i) ?? 0, bei(b, v0 + 4 + 8 * i) ?? 0];
  const fb = v0 + 8 * nv, hasFlags = fb + (n - 1) <= lim;
  let e = d, gaps = false;
  for (let i = 0; i < n - 1; i++) {
    const p = pt(i), r = pt(i + 1), a = v(2 * i), c = v(2 * i + 1);
    const f = hasFlags ? b[fb + i] : 0x31;
    const seg = (a[0] || a[1] || c[0] || c[1])   /* 【変更 0.12841】印に 0x30 が無くても向きの値があれば曲線 (rust/kernels の jtd_fig.rs と同じ) */
      ? 'C' + (p[0] + a[0]) + ' ' + (p[1] + a[1]) + ' ' + (r[0] + c[0]) + ' ' + (r[1] + c[1]) + ' ' + r[0] + ' ' + r[1]
      : 'L' + r[0] + ' ' + r[1];
    d += seg;
    if (f & 0x02) { e += 'M' + r[0] + ' ' + r[1]; gaps = true; } else e += seg;
  }
  return [d, gaps ? e : null];
}

// 一太郎の図の記録 1 つ (線・四角・円・折れ線・組など) を SVG の部品にして out に足す。組は子の記録を深さの上限まで読む
function figureRec(b: Uint8Array, o: number, depth: number, out: Out) {
  if (depth > JTD_FIGURE_DEPTH || full(out)) return;
  // 【追加 0.3411】読んだ記録も描画の数に数える。組 (0x600b) の子は同じ記録を何度も指せ、何も描かない子は数が増えないので、
  // 子を 4 つずつ次の組に向けた組を 16 段重ねると 4^16 回呼ばれて固まった (一太郎文書関係のコードレビュー 0.2905 の M-1)
  out.cmds++;
  const ty = le16(b, o + 2), ln = be16(b, o + 4), n0 = be16(b, o + 6);
  if (ty === null || ln === null || n0 === null || ln < 8 || o + ln > b.length) return;
  // 数の語の最上位ビット: 線を引かない (線なし)。文字枠の外形 (枠の大きさの黒い四角) に立っている
  const noLine = !!(n0 & 0x8000), n = n0 & 0x7fff, end = o + ln, body = o + 8;
  if (ty === 0x600f) {
    // 枠いっぱいの絵 (テクスチャ): +6 に外形、+26・+30 に /FDMBitmap の中の位置と長さ (学校便りの木目の題字の板)
    const x1 = bei(b, o + 6), y1 = bei(b, o + 10), x2 = bei(b, o + 14), y2 = bei(b, o + 18), at = bei(b, o + 26), len = bei(b, o + 30);
    if (x1 === null || y1 === null || x2 === null || y2 === null || at === null || len === null || at < 0 || len < 0 || at + len > out.bm.length) return;
    const pic = textureBmp(out.bm.subarray(at, at + len));
    if (!pic) return;
    const id = ++out.ids;
    const tw = (pic[0] * 10.583).toFixed(1), th = (pic[1] * 10.583).toFixed(1);   // 96 dpi で敷き詰める (1 画素 = 25.4 / 96 mm)
    out.s += '<defs><pattern id="t' + id + '" patternUnits="userSpaceOnUse" x="' + x1 + '" y="' + y1 + '" width="' + tw + '" height="' + th + '"><image width="' + tw + '" height="' + th +
      '" preserveAspectRatio="none" href="data:image/bmp;base64,' + base64(pic[2]) + '"/></pattern></defs><rect x="' + x1 + '" y="' + y1 + '" width="' + Math.max(1, x2 - x1) + '" height="' + Math.max(1, y2 - y1) + '" fill="url(#t' + id + ')"/>';
    out.cmds++;
    return;
  }
  if (ty === 0x600b) {
    for (let k = 0; k < n; k++) {
      const c = be16(b, body + 44 + 2 * k);
      if (c === null) break;
      if (c > 0 && o + c + 8 <= end) figureRec(b, o + c, depth + 1, out);
    }
    return;
  }
  if (ty === 0x600a) {
    const pat = lei(b, body + 4) ?? 0, lw0 = clamp(le16(b, body + 8) ?? 8, HAIR, 400);
    const fill0 = bgr(b, body + 28), line0 = bgr(b, body + 32);
    const first = be16(b, body + 36);
    if (first === null) return;
    const offs = [first];
    for (let r = body + 38; r < o + first && offs.length < 64; r += 2) { const x = be16(b, r); if (x === null) break; offs.push(x); }
    let fill = fill0;
    if (pat === 5) {
      const id = ++out.ids;
      out.s += '<defs><pattern id="p' + id + '" width="48" height="48" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="48" height="48" fill="' + fill0 + '"/><rect width="24" height="48" fill="' + line0 + '"/></pattern></defs>';
      fill = 'url(#p' + id + ')';
    } else if (pat === 256) {
      const id = ++out.ids;
      out.s += '<defs><linearGradient id="g' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + fill0 + '"/><stop offset="1" stop-color="' + line0 + '"/></linearGradient></defs>';
      fill = 'url(#g' + id + ')';
    } else if (pat !== 0) {
      const id = ++out.ids;
      out.s += '<defs><pattern id="p' + id + '" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="4.5" fill="' + fill0 + '"/><circle cx="18" cy="18" r="4.5" fill="' + fill0 + '"/></pattern></defs>';
      fill = 'url(#p' + id + ')';
    }
    for (const off of offs) {
      if (off + 10 > ln) break;
      const r0 = o + off, f = be16(b, r0 + 6);
      const line = noLine ? 'none' : f !== null && !(f & 0x8000) && pat !== 256 ? bgr(b, r0 + 10) : 'none';
      const w1 = be16(b, r0 + 8);
      const lw = Math.max(HAIR, w1 !== null && w1 > 0 && w1 <= 400 ? w1 : lw0);
      const ol = outline(b, r0 + 2, end, out);
      if (!ol) continue;
      if (ol[1] === null) out.s += '<path d="' + ol[0] + '" fill="' + fill + '" stroke="' + line + '" stroke-width="' + lw + '" stroke-linejoin="round" fill-rule="evenodd"/>';
      else out.s += '<path d="' + ol[0] + '" fill="' + fill + '" fill-rule="evenodd"/><path d="' + ol[1] + '" fill="none" stroke="' + line + '" stroke-width="' + lw + '" stroke-linejoin="round"/>';
    }
    return;
  }
  const t = ty & 0xfcff;
  if (t === 0x6004 || t === 0x6006 || t === 0x6009) {
    if (noLine) return;
    const ol = outline(b, o + 2, end, out);
    if (ol) out.s += '<path d="' + (ol[1] ?? ol[0]) + '" fill="none" stroke="' + bgr(b, o + 10) + '" stroke-width="' + clamp(be16(b, o + 8) ?? 8, HAIR, 400) + '" stroke-linejoin="round"/>';
    return;
  }
  if (t === 0x6001 || t === 0x6005) {
    if (noLine) return;
    const k = t === 0x6001 ? 2 : clamp(bei(b, o + 14) ?? 0, 0, 100000), at = t === 0x6001 ? o + 16 : o + 18;
    if (k < 2 || at + 8 * k > end) return;
    out.cmds += k;
    let d = '';
    for (let i = 0; i < k; i++) d += (i ? 'L' : 'M') + (bei(b, at + 8 * i) ?? 0) + ' ' + (bei(b, at + 4 + 8 * i) ?? 0);
    out.s += '<path d="' + d + '" fill="none" stroke="' + bgr(b, o + 10) + '" stroke-width="' + clamp(be16(b, o + 8) ?? 8, HAIR, 400) + '" stroke-linecap="round" stroke-linejoin="round"/>';
  }
}

type Box = [number, number, number, number];
// 図の記録の外枠 (左・上・右・下) を、記録の種類ごとの位置から読む。読めなければ null
function figureBox(b: Uint8Array, o: number): Box | null {
  const ty = le16(b, o + 2);
  if (ty === null) return null;
  const four = (p: number): Box | null => { const a = bei(b, p), c = bei(b, p + 4), d = bei(b, p + 8), e = bei(b, p + 12); return a === null || c === null || d === null || e === null ? null : [a, c, d, e]; };
  if (ty === 0x600a || ty === 0x600b) return four(o + 20);
  if (ty === 0x600f) return four(o + 6);
  const t = ty & 0xfcff;
  if (t === 0x6001 && (ty === 0x6001 || ty === 0x6301)) {
    const q = four(o + 16);
    return q && [Math.min(q[0], q[2]), Math.min(q[1], q[3]), Math.max(q[0], q[2]), Math.max(q[1], q[3])];
  }
  if (![0x6005, 0x6305, 0x6006, 0x6009, 0x6306, 0x6309].includes(ty)) return null;
  const q = o + 2, n0 = bei(b, q + 12);
  if (n0 === null) return null;
  const n = clamp(n0, 0, 100000);
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = bei(b, q + 16 + 8 * i), y = bei(b, q + 20 + 8 * i);
    if (x === null || y === null) return null;
    x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y);
  }
  if ((ty & 0xff) === 0x09 && n >= 2) {
    // 曲線は制御点で膨らむ分も外形に入れる (16 分割で測る)
    const v0 = q + 16 + 8 * n, fb = v0 + 16 * (n - 1), ln = be16(b, o + 4), end = ln === null ? 0 : o + ln;
    if (fb <= end) {
      const pt = (i: number) => [bei(b, q + 16 + 8 * i) ?? 0, bei(b, q + 20 + 8 * i) ?? 0];
      const v = (i: number) => [bei(b, v0 + 8 * i) ?? 0, bei(b, v0 + 4 + 8 * i) ?? 0];
      for (let i = 0; i < n - 1; i++) {
        const f = fb + n - 1 <= end ? b[fb + i] : 0x31;
        const p0 = pt(i), p3 = pt(i + 1), a = v(2 * i), c = v(2 * i + 1);
        const p1 = [p0[0] + a[0], p0[1] + a[1]], p2 = [p3[0] + c[0], p3[1] + c[1]];
        for (let k = 1; k < 16; k++) {
          const s = k / 16, u = 1 - s;
          const bx = Math.trunc(u * u * u * p0[0] + 3 * u * u * s * p1[0] + 3 * u * s * s * p2[0] + s * s * s * p3[0]);
          const by = Math.trunc(u * u * u * p0[1] + 3 * u * u * s * p1[1] + 3 * u * s * s * p2[1] + s * s * s * p3[1]);
          x1 = Math.min(x1, bx); y1 = Math.min(y1, by); x2 = Math.max(x2, bx); y2 = Math.max(y2, by);
        }
      }
    }
  }
  return n > 0 ? [x1, y1, x2, y2] : null;
}

/** FDMVector の図形を並びの順に SVG にする。bm: 同じ格納庫の FDMBitmap (テクスチャ) */
function figures(b: Uint8Array, bm?: Uint8Array | null): JtdFigure[] {
  const v: JtdFigure[] = [];
  const make = (bx: Box, body: string): [number, number, string] | null => {
    const w = Math.max(1, bx[2] - bx[0]), h = Math.max(1, bx[3] - bx[1]);
    if (w >= JTD_FIGURE_SIDE || h >= JTD_FIGURE_SIDE) return null;
    const pad = 20;
    return [Math.trunc(w * 2.5), Math.trunc(h * 2.5), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (bx[0] - pad) + ' ' + (bx[1] - pad) + ' ' + (w + 2 * pad) + ' ' + (h + 2 * pad) +
      '" width="' + Math.max(1, Math.trunc(w / 4)) + '" height="' + Math.max(1, Math.trunc(h / 4)) + '" preserveAspectRatio="none">' + body + '</svg>'];
  };
  let o = 0, prev: Box | null = null;
  while (o + 8 <= b.length && v.length < JTD_FIGURES) {
    const ln = be16(b, o + 4);
    if (ln === null || ln < 8 || o + ln > b.length) break;
    const bx = figureBox(b, o);
    if (bx) {
      const ty = (le16(b, o + 2) ?? 0) & 0xfcff;
      const out: Out = { s: '', cmds: 0, ids: 0, bm: bm || new Uint8Array(0) };
      figureRec(b, o, 0, out);
      const m = make(bx, out.s);
      if (m) {
        const p = prev;
        const inside = p && bx[0] >= p[0] - 8 && bx[1] >= p[1] - 8 && bx[2] <= p[2] + 8 && bx[3] <= p[3] + 8 && p.some((x, i) => x !== bx[i]);
        v.push({ w: m[0], h: m[1], svg: m[2], alt: p && inside && [0x6001, 0x6005, 0x6006, 0x6009].includes(ty) ? make(p, out.s) : null });
      }
      if (ty === 0x600a || ty === 0x600b) prev = bx;
    }
    o += ln;
  }
  return v;
}

/** 各枠が見せる図形 (図形の番号, 手前の形の外形で描いたものを使うか)。図形は枠のほぼ順に並ぶが、文字枠の図形が後ろに来るなどで
 *  ずれるので、枠は前の枠が取った図形の次から数えて同じ大きさの図形を取る。同じ大きさの図形が無い枠 (枠より小さく描いた組) は、
 *  前後の枠が取った図形の間のものを取る */
function matchFigures(fr: JtdxFrame[], idx: number[], figs: (JtdFigure | null)[]): ([number, boolean] | null)[] {
  const near = (a: number, c: number) => Math.abs(a - c) <= Math.max(20, Math.trunc(a / 50));
  const n = idx.length, used = new Array<boolean>(n).fill(false), out: ([number, boolean] | null)[] = fr.map(() => null), pos: (number | null)[] = fr.map(() => null);
  const fits = (j: number, f: JtdxFrame): boolean | null => {
    const g = figs[idx[j]];
    if (!g) return null;
    if (near(g.w, f.w) && near(g.h, f.h)) return false;
    if (g.alt && near(g.alt[0], f.w) && near(g.alt[1], f.h)) return true;
    return null;
  };
  let cursor = 0;
  fr.forEach((f, k) => {
    for (let d = 0; d < n; d++) {
      const j = (cursor + d) % n;
      if (used[j]) continue;
      const a = fits(j, f);
      if (a === null) continue;
      used[j] = true; out[k] = [idx[j], a]; pos[k] = j; cursor = j + 1;
      break;
    }
  });
  for (let k = 0; k < fr.length; k++) {
    if (pos[k] !== null) continue;
    let lo = 0, hi = n;
    for (let i = k - 1; i >= 0; i--) { const q = pos[i]; if (q !== null) { lo = q + 1; break; } }   // 【変更 0.3411】! (非 null 断言) を外した (コードレビュー 0.2905 の N-1)
    for (let i = k + 1; i < fr.length; i++) { const q = pos[i]; if (q !== null) { hi = q; break; } }
    for (let j = lo; j < hi; j++) if (!used[j]) { used[j] = true; out[k] = [idx[j], false]; pos[k] = j; break; }
  }
  return out;
}

/** 種類 4 の枠に図形を結ぶ。stores: FDMVector ごとに [layout_data の番号 (main_data は null), FDMVector, FDMBitmap]。
 *  boxAnchors: 文字枠ごとに [文字枠の番号, その文字の中に目印のある枠の番号]。文字枠の中の枠はその文字枠の layout_data の図形を、
 *  ほかの枠は main_data の図形を、それぞれ枠の (item, id) の順に見る。自分の layout_data に無い文字枠の中の枠は main_data も見る */
function frameFigures(frames: JtdxFrame[], stores: [number | null, Uint8Array, Uint8Array | null][], boxAnchors: [number, number[]][]): JtdFramedFigure[] {
  const k4 = frames.filter(f => f.kind === 4).sort((a, c) => a.item - c.item || a.id - c.id);
  if (!k4.length) return [];
  const sorted = stores.toSorted((a, c) => (a[0] === null ? -1 : a[0]) - (c[0] === null ? -1 : c[0]));
  const figs: (JtdFigure | null)[] = [], layoutOf: (number | null)[] = [];
  for (const [layout, vec, bm] of sorted) for (const g of figures(vec, bm)) { figs.push(g); layoutOf.push(layout); }
  const anchored = new Set(boxAnchors.flatMap(([, ids]) => ids));
  const scopes: [number | null, JtdxFrame[]][] = boxAnchors.map(([layout, ids]) => [layout, k4.filter(f => ids.includes(f.id))]);
  scopes.push([null, k4.filter(f => !anchored.has(f.id))]);
  const out: JtdFramedFigure[] = [];
  let stray: JtdxFrame[] = [];
  for (const [want, fr0] of scopes) {
    const idx = figs.map((g, i) => (g && layoutOf[i] === want ? i : -1)).filter(i => i >= 0);
    const fr = want === null ? fr0.concat(stray.splice(0)) : fr0;
    if (!idx.length) { stray.push(...fr); continue; }
    const picked = matchFigures(fr, idx, figs);
    fr.forEach((f, k) => {
      const p = picked[k];
      if (!p) { if (want !== null) stray.push(f); return; }
      const g = figs[p[0]];   // 【変更 0.3411】! (非 null 断言) を外した (コードレビュー 0.2905 の N-1)
      if (!g) { if (want !== null) stray.push(f); return; }
      figs[p[0]] = null;
      out.push({ frame: f, svg: p[1] && g.alt ? g.alt[2] : g.svg, layout: layoutOf[p[0]] });
    });
  }
  return out;
}

// 【変更 0.9861】文字枠の文字の中の枠の目印の番号 (anchorIds) は rust/kernels (jtdx.rs の text_boxes) に移した
export const JtdFig = { figures, frameFigures };
