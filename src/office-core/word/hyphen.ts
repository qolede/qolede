// 【追加】.doc の区切らないハイフン (本文の 0x1E)。表示用ライブラリの .doc の読みはこの字を落とすので ("A-1" が "A1" になる)、
// 本文の区切り (Clx の Pcdt) をたどって 0x1E を置き換えた写しを渡す。同じ長さの置き換えだけをする。
import { readCfb } from '../common/cfb';

/** 流れのバイトの位置を、ファイルの位置にする表。通常の区画に入っている流れだけ (小さな流れは null) */
export function sectorsOf(u8: Uint8Array, name: string, size: number): number[] | null {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const shift = dv.getUint16(30, true), sec = 1 << shift;
  if (shift < 9 || shift > 16 || size < 4096) return null;
  const at = (s: number) => (s + 1) * sec, per = sec >> 2, max = Math.ceil(u8.length / sec);
  const fatSecs: number[] = [];
  for (let i = 0; i < 109; i++) { const s = dv.getUint32(76 + i * 4, true); if (s >= 0xFFFFFFFA) break; fatSecs.push(s); }
  const next = (s: number) => {
    const f = fatSecs[Math.floor(s / per)];
    return f !== undefined && at(f) + sec <= u8.length ? dv.getUint32(at(f) + (s % per) * 4, true) : 0xFFFFFFFE;
  };
  const chain = (start: number, n: number) => {
    const out: number[] = [];
    for (let s = start; s < 0xFFFFFFFA && out.length < n && at(s) + sec <= u8.length; s = next(s)) out.push(at(s));
    return out;
  };
  for (const d of chain(dv.getUint32(48, true), max)) {
    for (let o = d; o < d + sec; o += 128) {
      const len = dv.getUint16(o + 64, true);
      if (u8[o + 66] !== 2 || len !== name.length * 2 + 2 || dv.getUint32(o + 120, true) !== size) continue;
      if (new TextDecoder('utf-16le').decode(u8.subarray(o, o + len - 2)) !== name) continue;
      const list = chain(dv.getUint32(o + 116, true), Math.ceil(size / sec));
      return list.length === Math.ceil(size / sec) ? list : null;
    }
  }
  return null;
}

/** 0x1E があれば置き換えた写しを返す。無ければ (読めなければ) 元のまま */
export function withDocHyphen(buf: ArrayBuffer): ArrayBuffer {
  try {
    const cfb = readCfb(buf);
    const wd = cfb.stream('WordDocument');
    if (!wd || wd.length < 0x01AA) return buf;
    const w = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    const flags = w.getUint16(10, true);
    if (w.getUint16(0, true) !== 0xA5EC || w.getUint16(2, true) < 0x00C0 || flags & 0x0100) return buf;   // Word 97 以降で、暗号化していないもの
    const table = cfb.stream(flags & 0x0200 ? '1Table' : '0Table');
    if (!table) return buf;
    const t = new DataView(table.buffer, table.byteOffset, table.byteLength);
    let p = w.getUint32(0x01A2, true);
    const end = Math.min(table.length, p + w.getUint32(0x01A6, true));
    while (p + 3 <= end && table[p] === 1) p += 3 + t.getUint16(p + 1, true);   // Prc を飛ばす
    if (p + 5 > end || table[p] !== 2) return buf;
    const n = Math.floor((t.getUint32(p + 1, true) - 4) / 12), cps = p + 5, pcds = cps + (n + 1) * 4;
    if (n <= 0 || pcds + n * 8 > end) return buf;
    const hits: [number, number][] = [];   // [流れの位置, 置き換えるバイト]
    let room = wd.length;   // 同じ場所を指す区切りが多い壊れたファイルで、何度もたどらない
    for (let i = 0; i < n; i++) {
      const chars = t.getUint32(cps + (i + 1) * 4, true) - t.getUint32(cps + i * 4, true);
      const fc = t.getUint32(pcds + i * 8 + 2, true), one = !!(fc & 0x40000000);
      const at = one ? (fc & 0x3FFFFFFF) >>> 1 : fc & 0x3FFFFFFF, len = chars * (one ? 1 : 2);
      if (chars <= 0 || at + len > wd.length || (room -= len) < 0) continue;
      for (let o = at; o < at + len; o += one ? 1 : 2) {
        if (wd[o] !== 0x1E || (!one && wd[o + 1] !== 0)) continue;
        if (one) hits.push([o, 0x2D]);
        else hits.push([o, 0x11], [o + 1, 0x20]);   // U+2011
      }
    }
    if (!hits.length) return buf;
    const out = new Uint8Array(buf.slice(0)), list = sectorsOf(out, 'WordDocument', wd.length);
    if (!list) return buf;
    const sec = 1 << new DataView(out.buffer).getUint16(30, true);
    for (const [o, b] of hits) out[list[Math.floor(o / sec)]! + (o % sec)] = b;
    return out.buffer;
  } catch { return buf; }
}
