import { FormatError } from '../common/errors';   // 【追加 0.1301】途中で切れた記録の知らせ
import { SHEET_COLS, SHEET_LINKS } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { OfficeError, OfficePasswordError, XL_INDEXED, mixHex, safeUrl, toHex } from './prelude';
import { NumFmt } from './numfmt';
import { defaultXf } from './xlsx';
import type { Cfb } from './cfb';
import { decryptXlsWorkbook, findFilePass } from './xls-crypt';
import { takeResult, withKernels } from '../common/kernels';   // 【追加 0.9083】シートのセルの値は rust/kernels の xls_sheet (【追加 0.9088】ブックの全体部は xls_book)
import { codepageDecoder } from './ansi-codepage';   // 【追加 0.1083】BIFF5 の文字
import type { XlBorderSide, XlCell, XlFont, XlRow, XlRun, XlSheet, XlWorkbook, XlXf } from './xlsx';
// 【追加 0.322】型。BIFF のレコード (conts は続きの CONTINUE レコードの中身)
interface BiffRecord { type: number; data: Uint8Array; conts: Uint8Array[]; }
/** FONT レコード (icv は色の番号) */
interface BiffFont { name: string; sz: number; b: boolean; i: boolean; strike: boolean; u: string | null; va: string | null; icv: number; }
/** 共有文字列 (fr は書式の切り替え [文字の位置, 書体の番号] の並び) */
interface BiffSst { text: string; fr: number[][] | null; }
// -------------------------------------------------------------------------------------------------
// Excel 97-2003 ブック (.xls / BIFF8) を読む
//
// OLE 複合文書の中の "Workbook" という流れに、レコード (種類 2 バイト + 長さ
// 2 バイト + 中身) が並んでいる。8,224 バイトを超える中身は CONTINUE レコードに
// 分かれて続くので、共有文字列 (SST) などは分かれ目をまたいで読む。
// 結果は xlsx と同じ形の模型にする。
// -------------------------------------------------------------------------------------------------
const BIFF_BORDER = [null, 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed',
  'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'];
const BIFF_H = [null, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
const BIFF_V = ['top', 'center', 'bottom', 'justify', 'distributed'];
const BIFF_ERR: Record<number, string> = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A', 43: '#GETTING_DATA' };

// 【削除 0.9088】ブックの全体部のレコードを順に出す biffRecords は rust/kernels/src/xls_book.rs に移した
// 【追加 0.9083】p から始まるレコード 1 つ (続きの CONTINUE も)。next は次のレコードの位置 (rust/kernels の xls_sheet が返した位置を読むのにも使う)
function biffRecordAt(u8: Uint8Array, p: number): BiffRecord & { next: number } {
  const type = u8[p] | (u8[p + 1] << 8);
  const len = u8[p + 2] | (u8[p + 3] << 8);
  const data = u8.subarray(p + 4, Math.min(u8.length, p + 4 + len));
  let q = p + 4 + len;
  const conts: Uint8Array[] = [];
  while (q + 4 <= u8.length && (u8[q] | (u8[q + 1] << 8)) === 0x003C) {
    const l2 = u8[q + 2] | (u8[q + 3] << 8);
    conts.push(u8.subarray(q + 4, Math.min(u8.length, q + 4 + l2)));
    q += 4 + l2;
  }
  return { type, data, conts, next: q };
}

// CONTINUE をまたいで読むための読み手。文字の途中で分かれ目に来ると、
// 次の塊の先頭に「1 文字 1 バイトか 2 バイトか」の印が改めて入る。
class SegReader {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare segs: Uint8Array[];
  declare si: number;
  declare p: number;
  constructor(segs: Uint8Array[]) { this.segs = segs; this.si = 0; this.p = 0; }
  _next() {
    while (this.si < this.segs.length && this.p >= this.segs[this.si].length) { this.si++; this.p = 0; }
    return this.segs[this.si];
  }
  u8() { const s = this._next(); if (!s) throw new FormatError('Excel の記録がファイルの終わりを越えています (途中で切れています)'); return s[this.p++]; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
  skip(n: number) {
    while (n > 0) {
      const s = this._next();
      if (!s) return;
      const k = Math.min(n, s.length - this.p);
      this.p += k;
      n -= k;
    }
  }
  // 文字を cch 文字読む (high が 1 なら 1 文字 2 バイト)。CONTINUE のレコードにまたがるときは、次の塊の頭の印で 1 バイトか 2 バイトかを読み直す
  chars(cch: number, high: number) {
    const parts: string[] = [];
    while (cch > 0) {
      let s = this.segs[this.si];
      if (s && this.p >= s.length) {
        this.si++;
        this.p = 0;
        s = this.segs[this.si];
        if (!s) break;
        high = s[this.p++] & 1;
      }
      if (!s) break;
      const avail = high ? (s.length - this.p) >> 1 : s.length - this.p;
      const n = Math.min(cch, avail);
      if (n <= 0) { this.p = s.length; continue; }
      parts.push(decodeBiffChars(s, this.p, n, high));
      this.p += high ? n * 2 : n;
      cch -= n;
    }
    return parts.join('');
  }
}
export const UTF16 = new TextDecoder('utf-16le', { ignoreBOM: true });   // 【修正 0.209】先頭の U+FEFF も 1 文字に数える (位置がずれていた)
function decodeBiffChars(u8: Uint8Array, p: number, n: number, high: number) {
  if (high) return UTF16.decode(u8.subarray(p, p + n * 2));
  let s = '';
  for (let i = 0; i < n; i += 4096) s += String.fromCharCode.apply(null, u8.subarray(p + i, p + Math.min(n, i + 4096)) as unknown as number[]);
  return s;
}
// XLUnicodeString (長さ 2 バイト) / ShortXLUnicodeString (長さ 1 バイト)
function biffString(data: Uint8Array, off: number, shortLen: boolean, conts?: Uint8Array[]) {
  const r = new SegReader([data.subarray(off)].concat(conts || []));
  const cch = shortLen ? r.u8() : r.u16();
  const flags = r.u8();
  let nRun = 0, ext = 0;
  if (flags & 8) nRun = r.u16();
  if (flags & 4) ext = r.u32();
  const s = r.chars(cch, flags & 1);
  return { s, nRun, ext, r };
}
// 【削除 0.9083】RK の値 (詰めた数) を数にする decodeRk は rust/kernels/src/xls.rs の rk に移した

// 【追加 0.1083】Excel 5.0 / 95 (BIFF5) の文字列。長さ (1 か 2 バイト) の後にコードページの文字が並ぶ (Unicode の印は無い)
type Biff5Str = (d: Uint8Array, off: number, shortLen: boolean) => string;
function biff5Reader(dec: TextDecoder): Biff5Str {
  return (d, off, shortLen) => {
    const n = shortLen ? d[off] : (d[off] | (d[off + 1] << 8));
    const p = off + (shortLen ? 1 : 2);
    return dec.decode(d.subarray(p, Math.min(d.length, p + n)));
  };
}
// 【削除 0.9088】BIFF5 の XF を BIFF8 の並びに写す biff5Xf は rust/kernels/src/xls_book.rs に移した

// Excel 97〜2003 (BIFF8) と 5.0/95 (BIFF5) のブック (xls) を読む。書体・書式・共有文字列・シートの位置を集め、
// シートごとに readXlsSheet で読む
export function readXls(cfb: Cfb, password?: string): XlWorkbook {   // 【変更 0.8512】password: 利用者が入れたパスワード
  // 【変更 0.1083】Excel 5.0 / 95 (BIFF5) のブックも読む。流れの名前は "Book" (BIFF8 でも "Book" のものがある)。0.1082 までは断っていた
  let wbBytes = cfb.stream('Workbook') || cfb.stream('Book');
  if (!wbBytes) throw new OfficeError('Excel のブックとして読めませんでした (Workbook が見つかりません)。');
  const ver = wbBytes.length >= 6 && (wbBytes[0] | (wbBytes[1] << 8)) === 0x0809 ? (wbBytes[4] | (wbBytes[5] << 8)) : 0;
  const b5 = ver >= 0x0500 && ver < 0x0600;
  if (!b5 && ver !== 0x0600) {
    const t = wbBytes.length >= 2 ? (wbBytes[0] | (wbBytes[1] << 8)) : 0;
    if (t === 0x0409 || t === 0x0209 || t === 0x0009) throw new OfficeError('Excel 4.0 以前の形式 (BIFF2〜4) のブックには対応していません。');
  }
  // 【追加 0.1081】暗号化されたブック (FILEPASS がある) は、既定のパスワード (VelvetSweatshop) で解いてみる。Excel はブックの構成の
  // 保護などで、利用者がパスワードを決めていなくてもこの値で暗号化して保存する。合わなければ (本当にパスワードがあるとき) これまでどおり断る
  // 【変更 0.3521】Excel 5.0 / 95 (BIFF5) の XOR 難読化も同じように解く (0.3520 までは BIFF5 の暗号化は試さずに断っていた)
  let decrypted = false;
  if (findFilePass(wbBytes)) {
    // 【変更 0.8512】既定のパスワードで解けなければ、利用者が入れたパスワードで解く。無ければ・合わなければ OfficePasswordError
    // (画面の側が合言葉を聞いて開き直す)。0.8511 までは断っていた
    const byDefault = decryptXlsWorkbook(wbBytes);
    const plain = byDefault || (password ? decryptXlsWorkbook(wbBytes, password) : null);
    if (!plain) throw new OfficePasswordError(!!password);
    wbBytes = plain;
    decrypted = !!byDefault;   // 既定のパスワードで解いたときだけ知らせる (利用者が入れたパスワードで解いたものは知らせない)
  }
  const wb = wbBytes;
  // 【変更 0.9088】全体部のレコード (版・日付の方式・選ばれたシート・コードページ・書体・表示形式・書式・色・シートの一覧・共有文字列) を
  // 読むのは rust/kernels/src/xls_book.rs の xls_book。ここは返った数と文字から物を組むだけ (0.9087 までの TypeScript は tests/unit/ref/xls-ts.ts)
  const book = withKernels((k, put) => {
    const w = put(wb);
    k.xls_book(w.ptr, w.len, b5 ? 1 : 0);
    const blob = takeResult(k);
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    return { v, blob };
  });
  const { v, blob } = book;
  if (v[0] === 1) throw new OfficeError('Excel のブックとして読めませんでした。');
  if (v[0] === 2) throw new OfficeError('Excel のブックとして読めませんでした (版 0x' + v[1].toString(16) + ')。');
  if (v[0] === 3) throw new OfficeError('パスワードで保護 (暗号化) されているため表示できません。');   // 解いた写しでは FILEPASS は種類 0 になっている
  const date1904 = v[1] === 1;
  let active = v[2];
  // 文字 (種類 0 = UTF-16、1 = BIFF5 のコードページのバイト)
  const decs = new Map<number, TextDecoder>();
  const decOf = (cp: number) => decs.get(cp) || decs.set(cp, codepageDecoder(cp)).get(cp)!;
  let i = 10;
  const str = () => { const kind = v[i], o = v[i + 1], n = v[i + 2], cp = v[i + 3]; i += 4; const b = blob.subarray(o, o + n); return kind === 0 ? UTF16.decode(b) : decOf(cp).decode(b); };
  const num = () => v[i++];
  const U_NAME = [null, 'single', 'double'] as const, VA_NAME = [null, 'superscript', 'subscript'] as const;
  const fonts: BiffFont[] = [];
  for (let n = v[4]; n > 0; n--) fonts.push({ name: str(), sz: num(), b: num() === 1, i: num() === 1, strike: num() === 1, u: U_NAME[num()], va: VA_NAME[num()], icv: num() });
  const fmts = new Map<number, string>();
  for (let n = v[5]; n > 0; n--) { const id = num(); fmts.set(id, str()); }
  const xfNums: number[][] = [];
  for (let n = v[6]; n > 0; n--) { xfNums.push(Array.from(v.subarray(i, i + 19))); i += 19; }
  const palette = XL_INDEXED.slice();
  for (let n = v[7]; n > 0; n--) { const at = num(); palette[at] = toHex(num(), num(), num()); }
  const bounds: { pos: number; name: string; state: string; kind: string }[] = [];
  for (let n = v[8]; n > 0; n--) { const pos = num(), name = str(), st = num(), dt = num(); bounds.push({ pos, name, state: ['visible', 'hidden', 'veryHidden'][st], kind: dt === 0 ? 'sheet' : (dt === 2 ? 'chart' : 'other') }); }
  const sst: BiffSst[] = [];
  for (let n = v[9]; n > 0; n--) {
    const text = str(), nRun = num();
    let fr: [number, number][] | null = null;
    if (nRun) { fr = []; for (let k = 0; k < nRun; k++) fr.push([num(), num()]); }
    sst.push({ text, fr });
  }
  const str5: Biff5Str | null = b5 ? biff5Reader(decOf(v[3])) : null;
  // color は色の番号をパレットの色に (64 以上・0x7FFF は自動で null)。fontAt は書体の番号から書体 (番号 4 は欠番なので 1 つ詰める)
  const color = (icv: number) => (icv >= 64 || icv === 0x7FFF) ? null : (palette[icv] || null);
  const fontAt = (i: number) => fonts[i >= 4 ? i - 1 : i] || fonts[0] || null;
  const fontObjs = fonts.map(f => ({ name: f.name, sz: f.sz, b: f.b, i: f.i, strike: f.strike, u: f.u, va: f.va, color: color(f.icv) }));
  const fontObjAt = (i: number): XlFont => fontObjs[i >= 4 ? i - 1 : i] || fontObjs[0] || null;
  const xfs = xfNums.map(([font, ifmt, h, vv, wrap, indent, rot, shrink, ls, lc, rs, rc, ts, tc, bs, bc, fls, foreI, backI]): XlXf => {
    const side = (dg: number, icv: number): XlBorderSide | null => (dg && BIFF_BORDER[dg]) ? { style: BIFF_BORDER[dg], color: color(icv) || '#000000' } : null;
    const fore = color(foreI), back = color(backI);
    let fill = null;
    if (fls === 1) fill = fore || null;
    // 【変更 0.953】網掛けの濃さを模様の番号から決める (2 = 50 %、3 = 75 %、4 = 25 %、17 = 12.5 %、18 = 6.25 %。xlsx と同じ)。
    // 0.952 まではどれも 50 % で、薄い網掛けが濃い灰色になって字が読みにくかった (0.952 のレビュー F-5)
    else if (fls > 1) fill = mixHex(back || '#FFFFFF', fore || '#000000', ({ 2: 0.5, 3: 0.75, 4: 0.25, 17: 0.125, 18: 0.0625 } as Record<number, number>)[fls] || 0.5);
    return {
      font: fontObjAt(font),
      fill,
      border: { l: side(ls, lc), r: side(rs, rc), t: side(ts, tc), b: side(bs, bc) },
      align: { h: BIFF_H[h], v: BIFF_V[vv], wrap: wrap === 1, indent, rot, shrink: shrink === 1 },
      fmt: NumFmt.codeFor(ifmt, fmts)
    };
  });
  if (!xfs.length) xfs.push(defaultXf());
  const df = fontAt(0);
  const s5 = str5;
  const sheets = bounds.map(b => ({
    name: b.name, state: b.state, kind: b.kind,
    load: b.kind === 'sheet' ? async () => readXlsSheet(wb, b.pos, sst, fontObjAt, s5) : null
  }));
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
  return { format: 'xls', decrypted, biff5: b5, date1904, sheets, active, xfs, defaultFont: df ? { name: df.name, sz: df.sz } : { name: 'ＭＳ Ｐゴシック', sz: 11 } };
}

// シート 1 枚のレコード (セル・行・列の幅・結合・リンク・固定・図) を読む
function readXlsSheet(u8: Uint8Array, pos: number, sst: BiffSst[], fontObjAt: (i: number) => XlFont, str5: Biff5Str | null = null): XlSheet {
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  const rowOf = (r: number): XlRow => {
    let x = sh.rows.get(r);
    if (!x) { x = { ht: null, hidden: false, s: null, cells: new Map() }; sh.rows.set(r, x); }
    return x;
  };
  const put = (r: number, c: number, v: XlCell['v'], t: string, s: number, rich?: XlRun[] | null) => {
    if (c > SHEET_COLS) return;
    rowOf(r + 1).cells.set(c + 1, { v, t, s, rich: rich || null });
  };
  let noteObj = -1, lastNote: { author: string; text: string } | null = null;   // 【追加 0.3534】
  const noteText = new Map<number, string>();
  const richOf = (e: BiffSst | undefined) => {
    if (!e || !e.fr || !e.fr.length) return null;
    const runs: XlRun[] = [];
    const fr = e.fr;
    if (fr[0][0] > 0) runs.push({ text: e.text.slice(0, fr[0][0]), font: null });
    for (let k = 0; k < fr.length; k++) {
      const a = fr[k][0], b = k + 1 < fr.length ? fr[k + 1][0] : e.text.length;
      if (b > a) runs.push({ text: e.text.slice(a, b), font: fontObjAt(fr[k][1]) });
    }
    return runs;
  };
  let pendingStr: { r: number; c: number; s: number } | null = null;   // 文字列を返す数式は、直後の STRING レコードに値がある
  let frozen = false, pane: { cols: number; rows: number } | null = null;
  // 【変更 0.9083】セルの値 (数・空・共有文字列・真偽・エラー・数式の値) は rust/kernels の xls_sheet がレコードをなめて並べ、JS はそれを置くだけ。
  // 文字を作るレコードと行・列・結合などは、xls_sheet が返した位置のレコードをここで読む (0.9082 までの TypeScript は tests/unit/ref/xls-ts.ts)
  withKernels((k, place) => {
    const src = u8.subarray(pos), w = place(src);
    const n = k.xls_sheet(w.ptr, w.len, 0) >>> 0;
    const ev = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, n);   // 写さずに読む (この後は部品を呼ばない)
    try {
      for (let i = 0; i < n; i += 5) {
        const kind = ev[i], r = ev[i + 1], c = ev[i + 2], s = ev[i + 3];
        switch (kind) {
          case 0: put(r, c, ev[i + 4], 'n', s); break;
          case 1: put(r, c, null, 'n', s); break;
          case 2: { const e = sst[ev[i + 4]]; put(r, c, e ? e.text : '', 's', s, richOf(e)); break; }
          case 3: put(r, c, ev[i + 4] !== 0, 'b', s); break;
          case 4: put(r, c, BIFF_ERR[ev[i + 4]] || '#N/A', 'e', s); break;
          case 5: pendingStr = { r, c, s }; put(r, c, '', 's', s); break;
          case 6: put(r, c, '', 's', s); break;
          default: record(biffRecordAt(src, c));
        }
      }
    } finally { k.f64_free(); }
  });
  function record(rec: BiffRecord) {
    const d = rec.data;
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    try {
      switch (rec.type) {
        case 0x0208: {                                              // ROW
          const r = dv.getUint16(0, true) + 1;
          const flags = dv.getUint32(12, true);
          const x = rowOf(r);
          x.ht = (dv.getUint16(6, true) & 0x7FFF) / 20;
          x.hidden = !!(flags & 0x20);
          if (flags & 0x80) x.s = (flags >>> 16) & 0xFFF;
          break;
        }
        case 0x007D:                                                // COLINFO
          sh.cols.push({ min: dv.getUint16(0, true) + 1, max: Math.min(SHEET_COLS, dv.getUint16(2, true) + 1),
            width: dv.getUint16(4, true) / 256, hidden: !!(dv.getUint16(8, true) & 1), s: dv.getUint16(6, true) });
          break;
        case 0x0055: sh.baseColW = dv.getUint16(0, true); break;                  // DEFCOLWIDTH
        case 0x0099: sh.defColW = dv.getUint16(0, true) / 256; break;             // STANDARDWIDTH
        case 0x0225: sh.defRowHt = dv.getUint16(2, true) / 20; break;             // DEFAULTROWHEIGHT
        case 0x00E5: {                                              // MERGEDCELLS
          const n = dv.getUint16(0, true);
          for (let i = 0; i < n && 2 + i * 8 + 8 <= d.length; i++) {
            const o = 2 + i * 8;
            sh.merges.push({ r1: dv.getUint16(o, true) + 1, r2: dv.getUint16(o + 2, true) + 1,
              c1: dv.getUint16(o + 4, true) + 1, c2: dv.getUint16(o + 6, true) + 1 });
          }
          break;
        }
        case 0x023E: {                                              // WINDOW2
          const g = dv.getUint16(0, true);
          sh.showGrid = !!(g & 2);
          sh.showZeros = !!(g & 16);
          frozen = !!(g & 8);
          break;
        }
        case 0x0041: pane = { cols: dv.getUint16(0, true), rows: dv.getUint16(2, true) }; break;   // PANE
        case 0x0204: case 0x00D6:                                   // LABEL / RSTRING
          put(dv.getUint16(0, true), dv.getUint16(2, true), str5 ? str5(d, 6, false) : biffString(d, 6, false, rec.conts).s, 's', dv.getUint16(4, true));
          break;
        case 0x0207:                                                // STRING
          if (pendingStr) {
            put(pendingStr.r, pendingStr.c, str5 ? str5(d, 0, false) : biffString(d, 0, false, rec.conts).s, 's', pendingStr.s);
            pendingStr = null;
          }
          break;
        case 0x01B8: readBiffLink(d, sh); break;                   // HLINK
        // 【追加 0.3534】I7: セルのメモ。BIFF8 は OBJ (ftCmo の種類 0x19) の後の TXO の続き (CONTINUE) に本文、NOTE がセルと作者と
        // OBJ の番号を持つ。BIFF5 は NOTE が本文を持つ (2048 字ごとに行 0xFFFF の NOTE に続く)。0.3533 までは読まず、メモが出なかった
        case 0x005D:                                                // OBJ
          if (!str5 && d.length >= 8 && dv.getUint16(0, true) === 0x15 && dv.getUint16(4, true) === 0x19) noteObj = dv.getUint16(6, true);
          else noteObj = -1;
          break;
        case 0x01B6:                                                // TXO
          if (!str5 && noteObj >= 0 && d.length >= 12) noteText.set(noteObj, txoText(dv.getUint16(10, true), rec.conts));
          noteObj = -1;
          break;
        case 0x001C: {                                              // NOTE
          const r = dv.getUint16(0, true), c = dv.getUint16(2, true);
          if (str5) {
            const t = str5(d, 4, false);
            if (r === 0xFFFF) { if (lastNote) lastNote.text += t; }
            else (sh.notes ??= new Map()).set((r + 1) + ',' + (c + 1), lastNote = { author: '', text: t });
          } else if (d.length >= 8) {
            const id = dv.getUint16(6, true);
            const author = d.length > 10 ? biffString(d, 8, false).s : '';
            (sh.notes ??= new Map()).set((r + 1) + ',' + (c + 1), { author, text: noteText.get(id) ?? '' });
          }
          break;
        }
      }
    } catch { /* 壊れたレコードは読み飛ばす */ }
  }
  if (frozen && pane) sh.freeze = pane;
  return sh;
}
// 【追加 0.3534】TXO の本文: 続き (CONTINUE) ごとに頭の 1 バイトが文字の幅 (0 は 1 バイト、1 は UTF-16)。最後の続きは書式の並び
function txoText(cch: number, conts: Uint8Array[]): string {
  let out = '';
  for (const seg of conts) {
    if (out.length >= cch || !seg.length) break;
    const wide = seg[0] & 1;
    const n = Math.min(cch - out.length, Math.floor((seg.length - 1) / (wide ? 2 : 1)));
    const b = seg.subarray(1, 1 + n * (wide ? 2 : 1));
    out += wide ? UTF16.decode(b) : Array.from(b, x => String.fromCharCode(x)).join('');   // 1 バイトは UTF-16 の上位を省いたもの
  }
  return out.replace(/\r\n?/g, '\n');
}
// HLINK: URL の付いたリンクだけを拾う
function readBiffLink(d: Uint8Array, sh: XlSheet) {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const r1 = dv.getUint16(0, true) + 1, r2 = dv.getUint16(2, true) + 1, c1 = dv.getUint16(4, true) + 1, c2 = dv.getUint16(6, true) + 1;
  let p = 8 + 16 + 4;
  const flags = dv.getUint32(p, true);
  p += 4;
  const skipStr = () => { const n = dv.getUint32(p, true); p += 4 + n * 2; };
  if (flags & 0x10) skipStr();          // 表示名
  if (flags & 0x80) skipStr();          // フレーム名
  if (!(flags & 1)) return;
  let url = null;
  if (flags & 0x100) {
    const n = dv.getUint32(p, true);
    url = UTF16.decode(d.subarray(p + 4, p + 4 + n * 2));
  } else {
    // URL モニカ (E0C9EA79-F9BA-CE11-8C82-00AA004BA90B)
    if (d[p] === 0xE0 && d[p + 1] === 0xC9 && d[p + 2] === 0xEA && d[p + 3] === 0x79) {
      const n = dv.getUint32(p + 16, true);
      url = UTF16.decode(d.subarray(p + 20, p + 20 + n));
    }
  }
  // 【変更 0.953】最初の NUL で切る。URL モニカの長さは、URL の後ろの 24 バイトの付け足し (Excel 2007 以降が書く) も含むので、
  // 0.952 までは後ろの付け足しが化けた字としてリンク先に付いた (0.952 のレビュー F-4)
  url = safeUrl(url ? url.split('\0')[0] : null);
  if (!url || sh.links.size > SHEET_LINKS) return;
  for (let r = r1; r <= Math.min(r2, r1 + 1000); r++) for (let c = c1; c <= Math.min(c2, c1 + 100); c++) sh.links.set(r + ',' + c, url);
}
