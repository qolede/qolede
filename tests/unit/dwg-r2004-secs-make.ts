// 【追加 0.11441】ページを区画に置く試験の道具。0.11411 までの DwgHelpers.assemblePages (ページを始まりの位置に置く) は rust/kernels の
//   dwg_r2004.rs に移したので、ページを圧縮なしで並べたファイルと区画の表を作り、DwgHelpers.readR2004DataSections で組み立てる
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';

/** pages を (32 バイトの見出し + 中身) で並べたファイルと、大きさ size の区画 1 つの表を作って組み立てる (始まりは 0 以上の整数) */
export function assembleVia(pages: { data: Uint8Array; start: number }[], size: number): Uint8Array {
  const name = 'AcDb:Header';
  let flen = 0;
  const addrs = pages.map(p => { const a = flen; flen += 32 + p.data.length; return a; });
  const file = new Uint8Array(flen);
  pages.forEach((p, i) => file.set(p.data, addrs[i] + 32));
  const map = new Uint8Array(20 + 96 + pages.length * 16), dv = new DataView(map.buffer);
  dv.setInt32(0, 1, true);
  dv.setBigUint64(20, BigInt(size), true); dv.setInt32(28, pages.length, true); dv.setInt32(32, 0x7400, true); dv.setInt32(40, 1, true);
  for (let i = 0; i < name.length; i++) map[52 + i] = name.charCodeAt(i);
  pages.forEach((p, i) => { const q = 116 + i * 16; dv.setInt32(q, i + 1, true); dv.setInt32(q + 4, p.data.length, true); dv.setBigUint64(q + 8, BigInt(p.start), true); });
  return DwgHelpers.readR2004DataSections(file, map, pages.map((_, i) => ({ id: i + 1, addr: addrs[i] })), [name]).get(name)!;
}
