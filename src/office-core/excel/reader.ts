import { BIFF5_DRAWINGS, SHEET_COLS, SHEET_LINKS } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { OfficeError, OfficePasswordError, XL_INDEXED, mixHex, safeUrl, toHex } from '../common/prelude';
import { NumFmt } from '../common/numfmt';
import { defaultXf } from '../ooxml/xlsx';
import type { Cfb } from '../common/cfb';
import { decryptXlsWorkbook, findFilePass } from './crypt';
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9822】シートのセルの値は rust/kernels の xls_sheet (【追加 0.9827】ブックの全体部は xls_book)
import { biff5Drawing } from './biff5-obj';
import { codepageDecoder } from '../common/ansi-codepage';   // 【追加 0.1083】BIFF5 の文字
import type { XlBorderSide, XlCell, XlFont, XlRow, XlRun, XlSheet, XlWorkbook, XlXf } from '../ooxml/xlsx';
/* FONT レコード (icv は色の番号) */
interface BiffFont { name: string; sz: number; b: boolean; i: boolean; strike: boolean; u: string | null; va: string | null; icv: number; }
/* 共有文字列 (fr は書式の切り替え [文字の位置, 書体の番号] の並び) */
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

// 【削除 0.9827】ブックの全体部のレコードを順に出す biffRecords は rust/kernels/src/xls_book.rs に移した
// 【削除 0.9833】レコード 1 つを切る biffRecordAt・CONTINUE をまたいで読む SegReader・文字の biffString・BIFF5 の文字の biff5Reader は
// rust/kernels/src/office/excel/cells.rs (シート) と office/excel/book.rs (ブックの全体部) に移した
export const UTF16 = new TextDecoder('utf-16le', { ignoreBOM: true });   // 【修正 0.209】先頭の U+FEFF も 1 文字に数える (位置がずれていた)
// 【削除 0.9822】RK の値 (詰めた数) を数にする decodeRk は rust/kernels/src/xls.rs の rk に移した
// 【削除 0.9827】BIFF5 の XF を BIFF8 の並びに写す biff5Xf は rust/kernels/src/xls_book.rs に移した

const FILL_MIX: Record<number, number> = { 2: 0.5, 3: 0.75, 4: 0.25, 17: 0.125, 18: 0.0625 };   // 網掛けの模様の番号 → 前景の濃さ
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
  // 【変更 0.9827】全体部のレコード (版・日付の方式・選ばれたシート・コードページ・書体・表示形式・書式・色・シートの一覧・共有文字列) を
  // 読むのは rust/kernels/src/office/excel/book.rs の xls_book。ここは返った数と文字から物を組むだけ (0.9826 までの TypeScript は tests/unit/ref/xls-ts.ts)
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
  const decOf = (cp: number) => decs.get(cp) || decs.set(cp, codepageDecoder(cp)).get(cp)!;   // コードページの読み方 (覚えておく)
  let i = 11;
  const str = () => { const kind = v[i], o = v[i + 1], n = v[i + 2], cp = v[i + 3]; i += 4; const b = blob.subarray(o, o + n); return kind === 0 ? UTF16.decode(b) : decOf(cp).decode(b); };   // 並びの次の文字
  const num = () => v[i++];   // 並びの次の数
  const U_NAME = [null, 'single', 'double'] as const, VA_NAME = [null, 'superscript', 'subscript'] as const;
  const fonts: BiffFont[] = [];
  for (let n = v[4]; n > 0; n--) fonts.push({ name: str(), sz: num(), b: num() === 1, i: num() === 1, strike: num() === 1, u: U_NAME[num()], va: VA_NAME[num()], icv: num() });
  const fmts = new Map<number, string>();
  for (let n = v[5]; n > 0; n--) { const id = num(); fmts.set(id, str()); }
  const xfNums: number[][] = [];
  for (let n = v[6]; n > 0; n--) { xfNums.push(Array.from(v.subarray(i, i + 22))); i += 22; }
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
  const extColors: number[][] = [];
  for (let n = v[10]; n > 0; n--) { extColors.push(Array.from(v.subarray(i, i + 3))); i += 3; }
  const dec5 = b5 ? decOf(v[3]) : null;   // 【変更 0.9833】BIFF5 のシートの文字のコードページ
  // color は色の番号をパレットの色に (64 以上・0x7FFF は自動で null)。fontAt は書体の番号から書体 (番号 4 は欠番なので 1 つ詰める)
  const color = (icv: number) => (icv >= 64 || icv === 0x7FFF) ? null : (palette[icv] || null);
  const fontAt = (i: number) => fonts[i >= 4 ? i - 1 : i] || fonts[0] || null;   // 番号の書体 (BIFF は 4 番が欠番)
  const fontObjs = fonts.map(f => ({ name: f.name, sz: f.sz, b: f.b, i: f.i, strike: f.strike, u: f.u, va: f.va, color: color(f.icv) }));
  const fontObjAt = (i: number): XlFont => fontObjs[i >= 4 ? i - 1 : i] || fontObjs[0] || null;   // 番号の書体の表示用の物 (BIFF は 4 番が欠番)
  const xfs = xfNums.map(([font, ifmt, h, vv, wrap, indent, rot, shrink, ls, lc, rs, rc, ts, tc, bs, bc, fls, foreI, backI, diag, ds, dc]): XlXf => {
    const side = (dg: number, icv: number): XlBorderSide | null => (dg && BIFF_BORDER[dg]) ? { style: BIFF_BORDER[dg], color: color(icv) || '#000000' } : null;   // 罫線の線種と色 (無ければ null)
    const fore = color(foreI), back = color(backI);
    let fill = null;
    if (fls === 1) fill = fore || null;
    // 【変更 0.953】網掛けの濃さを模様の番号から決める (2 = 50 %、3 = 75 %、4 = 25 %、17 = 12.5 %、18 = 6.25 %。xlsx と同じ)。
    // 0.952 まではどれも 50 % で、薄い網掛けが濃い灰色になって字が読みにくかった (0.952 のレビュー F-5)
    else if (fls > 1) fill = mixHex(back || '#FFFFFF', fore || '#000000', FILL_MIX[fls] || 0.5);
    return {
      font: fontObjAt(font),
      fill,
      border: { l: side(ls, lc), r: side(rs, rc), t: side(ts, tc), b: side(bs, bc), ...(diag! & 1 && side(ds!, dc!) ? { down: side(ds!, dc!) } : {}), ...(diag! & 2 && side(ds!, dc!) ? { up: side(ds!, dc!) } : {}) },
      align: { h: BIFF_H[h], v: BIFF_V[vv], wrap: wrap === 1, indent, rot, shrink: shrink === 1 },
      fmt: NumFmt.codeFor(ifmt, fmts)
    };
  });
  if (!xfs.length) xfs.push(defaultXf());
  // 【追加 0.12951】本当の色 (XFExt)。色の番号だけの近い色を置き換える。場所 4 塗りの前景、5 背景、7〜10 上・下・左・右の罫線、13 文字
  const real = new Map<number, Map<number, string | null>>();
  for (const e of extColors) {
    const [ixfe, place, c] = e;
    let m = real.get(ixfe!);
    if (!m) real.set(ixfe!, m = new Map());
    m.set(place!, c! < 0 ? color(-c! - 1) : '#' + c!.toString(16).padStart(6, '0').toUpperCase());
  }
  for (const [ixfe, m] of real) {
    const x = xfs[ixfe], raw = xfNums[ixfe];
    if (!x || !raw) continue;
    const fls = raw[16]!;
    if (fls > 0 && (m.has(4) || m.has(5))) {
      const fore = m.has(4) ? m.get(4)! : color(raw[17]!), back = m.has(5) ? m.get(5)! : color(raw[18]!);
      x.fill = fls === 1 ? fore : mixHex(back || '#FFFFFF', fore || '#000000', FILL_MIX[fls] || 0.5);
    }
    for (const [place, side] of [[7, 't'], [8, 'b'], [9, 'l'], [10, 'r']] as const) {
      const c = m.get(place), s = x.border?.[side];
      if (c && s) x.border![side] = { style: s.style, color: c };
    }
    const dg = m.get(11);
    for (const side of ['up', 'down'] as const) { const s = x.border?.[side]; if (dg && s) x.border![side] = { style: s.style, color: dg }; }
    const c = m.get(13);
    if (c && x.font) x.font = { ...x.font, color: c };
  }
  const df = fontAt(0);
  const sheets = bounds.map(b => ({
    name: b.name, state: b.state, kind: b.kind,
    load: b.kind === 'sheet' ? async () => readXlsSheet(wb, b.pos, sst, fontObjAt, dec5, color) : null
  }));
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
  return { format: 'xls', decrypted, biff5: b5, date1904, sheets, active, xfs, defaultFont: df ? { name: df.name, sz: df.sz } : { name: 'ＭＳ Ｐゴシック', sz: 11 } };
}

// シート 1 枚のレコード (セル・行・列の幅・結合・リンク・固定・図) を読む
// 【変更 0.9833】レコードはすべて rust/kernels/src/office/excel/cells.rs の xls_sheet が読み、種類と値の並びと文字を返す。ここは物を組むだけ
// (共有文字列・書体を引く・BIFF5 の文字をコードページで読む・リンク先を確かめる・上限で切る)。0.9821 までの TypeScript は tests/unit/ref/xls-ts.ts
function readXlsSheet(u8: Uint8Array, pos: number, sst: BiffSst[], fontObjAt: (i: number) => XlFont, dec5: TextDecoder | null = null, color: (icv: number) => string | null = () => null): XlSheet {
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  const rowOf = (r: number): XlRow => {   // 行を引く (無ければ作る)
    let x = sh.rows.get(r);
    if (!x) { x = { ht: null, hidden: false, s: null, cells: new Map() }; sh.rows.set(r, x); }
    return x;
  };
  const put = (r: number, c: number, v: XlCell['v'], t: string, s: number, rich?: XlRun[] | null) => {   // セルを入れる
    if (c > SHEET_COLS) return;
    rowOf(r + 1).cells.set(c + 1, { v, t, s, rich: rich || null });
  };
  const richOf = (e: BiffSst | undefined) => {   // 文字の途中で変わる書式の並び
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
  let frozen = false, pane: { cols: number; rows: number } | null = null;
  let lastNote: { author: string; text: string } | null = null;
  withKernels((k, place) => {
    const w = place(u8.subarray(pos));
    const n = k.xls_sheet(w.ptr, w.len, 0, dec5 ? 1 : 0) >>> 0;
    const blob = takeResult(k);
    const ev = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, n).slice();
    k.f64_free();
    const bdv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    // 文字 (4 バイトの長さ + 中身。BIFF8 は UTF-16、BIFF5 はコードページのバイト)
    const str = (off: number) => { const b = blob.subarray(off + 4, off + 4 + bdv.getUint32(off, true)); return dec5 ? dec5.decode(b) : UTF16.decode(b); };
    for (let i = 0; i < n; i += 6) {
      const a = ev[i + 1], b = ev[i + 2], c = ev[i + 3], d = ev[i + 4], e = ev[i + 5];
      switch (ev[i]) {
        case 0: put(a, b, d, 'n', c); break;
        case 1: put(a, b, null, 'n', c); break;
        case 2: { const x = sst[d]; put(a, b, x ? x.text : '', 's', c, richOf(x)); break; }
        case 3: put(a, b, d !== 0, 'b', c); break;
        case 4: put(a, b, BIFF_ERR[d] || '#N/A', 'e', c); break;
        case 5: case 6: put(a, b, '', 's', c); break;   // 5 の値は後の 7 (STRING)
        case 7: put(a, b, str(d), 's', c); break;
        case 10: { const x = rowOf(a); x.ht = b; x.hidden = !!c; if (d >= 0) x.s = d; break; }   // ROW
        case 11: sh.cols.push({ min: a, max: Math.min(SHEET_COLS, b), width: c, hidden: !!d, s: e }); break;   // COLINFO
        case 12: sh.baseColW = a; break;   // DEFCOLWIDTH
        case 13: sh.defColW = a; break;    // STANDARDWIDTH
        case 14: sh.defRowHt = a; sh.zeroHeight = !!b; break;   // DEFAULTROWHEIGHT
        case 15: sh.merges.push({ r1: a, r2: b, c1: c, c2: d }); break;   // MERGEDCELLS
        case 16: sh.showGrid = !!a; sh.showZeros = !!b; frozen = !!c; break;   // WINDOW2
        case 17: pane = { cols: a, rows: b }; break;   // PANE
        case 18: {   // HLINK: URL の付いたリンク。【変更 0.953】最初の NUL で切る (URL モニカの長さは後ろの付け足しも含む。0.952 のレビュー F-4)
          const raw = str(e), url = safeUrl(raw ? raw.split('\0')[0] : null);
          if (!url || sh.links.size > SHEET_LINKS) break;
          for (let r = a; r <= Math.min(b, a + 1000); r++) for (let cc = c; cc <= Math.min(d, c + 100); cc++) sh.links.set(r + ',' + cc, url);
          break;
        }
        // 【追加 0.3534】I7: セルのメモ (BIFF8 は OBJ・TXO・NOTE、BIFF5 は NOTE の本文と続き。組み合わせるのは Rust)
        case 19: (sh.notes ??= new Map()).set(a + ',' + b, lastNote = { author: c < 0 ? '' : UTF16.decode(blob.subarray(c + 4, c + 4 + bdv.getUint32(c, true))), text: str(d) }); break;
        case 20: if (lastNote) lastNote.text += str(a); break;
        case 21: {   // 【追加】BIFF5 の図形 (OBJ)
          const g = sh.drawings.length < BIFF5_DRAWINGS ? biff5Drawing(blob.subarray(a + 4, a + 4 + bdv.getUint32(a, true)), color, dec5!) : null;
          if (g) sh.drawings.push(g);
          break;
        }
      }
    }
  });
  if (frozen && pane) sh.freeze = pane;
  // 【追加】BIFF5 の図形だけのシートも「何も入っていません」にならないように、表を図形の右下のセルまで広げる
  if (dec5) for (const d of sh.drawings) {
    const r = Math.min(d.to!.r, BIFF5_DRAWINGS), c = Math.min(d.to!.c, SHEET_COLS - 1);
    if (!sh.rows.get(r + 1)?.cells.has(c + 1)) put(r, c, null, 'n', 0);
  }
  return sh;
}
