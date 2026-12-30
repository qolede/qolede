// 【凍結 0.9826】0.9825 までの src/office-core/doc.ts の readDoc の中の、本文の並び (ピース表)・本文の文字・書式の表 (FKP) を読む所。
// 0.9826 から rust/kernels/src/office/word/text.rs。tests/unit/wasm-kernels-9826.test.ts が同じ結果になるかを比べるために、ここに関数として残す
// (中身は 0.9825 の readDoc の行をそのまま写した。外から要るもの (FIB の値・文字の読み方) は引数で受ける)。
import { OfficeError } from '../../../src/office-core/common/prelude';
import { UTF16 } from '../../../src/office-core/excel/reader';
import { byteText } from '../../../src/office-core/word/reader';

export interface DocPiece { cs: number; ce: number; fc: number; comp: boolean; }
export interface DocFkpRun { f0: number; f1: number; s: number; e: number; istd: number; }
export interface LayoutIn {
  wd: Uint8Array; tbl: Uint8Array; w6: boolean; ext6: boolean; flags: number;
  pair: (i: number) => { fc: number; lcb: number };
  extText: (u8: Uint8Array) => string;
}
export function docLayout(o: LayoutIn): { pieces: DocPiece[]; allText: string; chpx: DocFkpRun[]; papx: DocFkpRun[] } {
  const { wd, tbl, w6, ext6, flags, pair, extText } = o;
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const tdv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
  // ---- ピース表 ----
  const clx = pair(33);
  const pieces: DocPiece[] = [];
  let p = clx.fc;
  const clxEnd = clx.fc + clx.lcb;
  // 【追加 0.1084】Word 6.0 / 95 で「複雑な保存」でないものは、本文が fcMin〜fcMac に 1 バイトずつ並ぶ (ピース表は使わない)
  if (w6 && !(flags & 0x0004)) {
    const fcMin = dv.getUint32(0x18, true), fcMac = dv.getUint32(0x1C, true);
    if (fcMac > fcMin && fcMac <= wd.length) pieces.push({ cs: 0, ce: ext6 ? (fcMac - fcMin) >> 1 : fcMac - fcMin, fc: fcMin, comp: !ext6 });
    p = clxEnd;
  }
  while (p < clxEnd) {
    const t = tbl[p];
    if (t === 1) { p += 3 + tdv.getUint16(p + 1, true); continue; }
    if (t !== 2) break;
    const lcb = tdv.getUint32(p + 1, true);
    p += 5;
    const n = Math.floor((lcb - 4) / 12);
    for (let i = 0; i < n; i++) {
      const cs = tdv.getUint32(p + i * 4, true), ce = tdv.getUint32(p + (i + 1) * 4, true);
      const raw = tdv.getUint32(p + (n + 1) * 4 + i * 8 + 2, true);
      const comp = w6 ? !ext6 : !!(raw & 0x40000000);   // 【変更 0.1084】Word 6.0 / 95 は 1 バイトの文字 (位置はそのまま)
      pieces.push({ cs, ce, fc: w6 ? raw : comp ? (raw & 0x3FFFFFFF) / 2 : raw, comp });
    }
    break;
  }
  if (!pieces.length) throw new OfficeError('Word 文書の本文の位置を読めませんでした。');
  const dec1252 = new TextDecoder('windows-1252');
  const textParts = [];
  // 【修正 0.185】文字数の合計を本文の大きさで抑える。0.184 はピースの数と長さを
  // そのまま信じたので、細工した文書では何百 GB 分の文字列を作ろうとして落ちた。
  let textTotal = 0;
  for (const pc of pieces) {
    const n = Math.max(0, Math.min(pc.ce - pc.cs, wd.length - textTotal));
    textTotal += n;
    // 【変更 0.1084】Word 6.0 / 95 は、ここではバイトをそのまま文字にしておき (制御文字の位置を変えないため)、段落にしてからコードページで読む
    textParts.push(ext6 ? extText(wd.subarray(pc.fc, pc.fc + n * 2)) : w6 ? byteText(wd.subarray(pc.fc, pc.fc + n)) : pc.comp ? dec1252.decode(wd.subarray(pc.fc, pc.fc + n)) : UTF16.decode(wd.subarray(pc.fc, pc.fc + n * 2)));
  }
  const allText = textParts.join('');
  const pieceAt = (cp: number) => {
    let lo = 0, hi = pieces.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pieces[m].cs <= cp) lo = m; else hi = m - 1; }
    return pieces[lo];
  };
  // 文字位置 (CP) からファイルの位置 (FC) を出す。圧縮した断片は 1 字 1 バイト、そうでなければ 2 バイト
  const fcOf = (cp: number) => { const pc = pieceAt(cp); return pc.fc + (cp - pc.cs) * (pc.comp ? 1 : 2); };

  // ---- FKP (書式の表) ----
  const readBte = (pr: { fc: number; lcb: number }, isPap: boolean) => {
    const runs: DocFkpRun[] = [];
    if (!pr.lcb) return runs;
    // 【変更 0.1084】Word 6.0 / 95 はページの番号が 2 バイト、段落の FKP の BX が 7 バイト
    const n = Math.floor((pr.lcb - 4) / (w6 ? 6 : 8));
    for (let i = 0; i < n; i++) {
      const pn = w6 ? tdv.getUint16(pr.fc + (n + 1) * 4 + i * 2, true) : tdv.getUint32(pr.fc + (n + 1) * 4 + i * 4, true) & 0x3FFFFF;
      const base = pn * 512;
      if (base + 512 > wd.length) continue;
      const crun = wd[base + 511];
      for (let k = 0; k < crun; k++) {
        const f0 = dv.getUint32(base + k * 4, true), f1 = dv.getUint32(base + (k + 1) * 4, true);
        let b, s = 0, e = 0, istd = 0;
        if (isPap) {
          b = wd[base + (crun + 1) * 4 + k * (w6 ? 7 : 13)] * 2;
          if (b && w6) {
            // 【修正 0.3522】Word 6.0 / 95 の段落のスタイルの番号も 2 バイト (1 バイトなのは Word 2.0。LibreOffice の WW8Fkp と同じ)。
            // 0.3521 までは 1 バイトと読み、上のバイト (0) を書式の指定の番号と取り違えてそこで読むのをやめ、段落の書式
            // (揃え・字下げ・表の行の印・表の行の書式など) をすべて落としていた
            const cb = wd[base + b] * 2;
            const q = base + b + 1;
            istd = dv.getUint16(q, true);
            s = q + 2; e = Math.min(base + 511, q + cb);
          } else if (b) {
            let cb = wd[base + b];
            let q = base + b + 1;
            if (cb === 0) { cb = wd[q] * 2; q += 1; } else cb = cb * 2 - 1;
            istd = dv.getUint16(q, true);
            s = q + 2; e = q + cb;
          }
        } else {
          b = wd[base + (crun + 1) * 4 + k] * 2;
          if (b) { const cb = wd[base + b]; s = base + b + 1; e = s + cb; }
        }
        runs.push({ f0, f1, s, e, istd });
      }
    }
    runs.sort((a, b) => a.f0 - b.f0);
    return runs;
  };
  const chpx = readBte(pair(12), false), papx = readBte(pair(13), true);
  return { pieces, allText, chpx, papx };
}
