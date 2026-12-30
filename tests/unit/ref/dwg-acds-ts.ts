// 【凍結 0.11401】0.11851 の src/cad-engine/dwg-acds.ts の写し (import の位置だけ直した)。本体からは使わず、直さない。読みは rust/kernels の dwg_acds.rs
// 【追加 0.1090】R2013 以降の DWG の区画 AcDb:AcDsPrototype_1b (データの保管庫) から、立体の形 (ACIS の SAB) を図形のハンドルごとに取り出す。
// R2013 からは 3DSOLID・REGION・BODY・サーフェスの形が図形の中ではなくこの区画にあり、図形は「保管庫にある」の印だけを持つ。
// 区画の並び (すべて小さい端から):
//   頭 (56 バイト): 24 バイト・段の表の位置 u32・u32・段の数 u32・型の表の段 u32・データの表の段 u32・12 バイト
//   段の頭 (48 バイト): 印 2・名前 6・段の番号 u32・u32・段の大きさ u32・12 バイト・型の揃え u32・データの揃え u32 (16 バイト単位)・8 バイト
//   段の表: 段の頭の後に (位置 u64・大きさ u32) が段の数だけ
//   データの表: 段の頭・数 u32・u32・(段 u32・段の中の位置 u32・型 u32) が数だけ
//   データの段: 段の頭の後ろ「位置」に (u32・u32・ハンドル u64・データの中の位置 u32)。データは段の始まり + データの揃え × 16 + 位置に
//     (大きさ u32・中身)。大きさが 0xBB106BB1 なら大きな塊で、(全体の大きさ u64・ページの数 u32・20 バイト・(段 u32・u32) × ページの数)、
//     各ページの段は段の頭・u64・u64・u32・u32・ページの大きさ u64・中身
// 型の表 (ASM_Data・AcDbDs::ID などの列の名前) は読まず、中身が SAB で始まるものだけを形とみなす。
// 並びは acad-ts 3.10 (MIT) の DwgPrototype1bReader と、LibreDWG 0.15 (GPL-3.0) の acds の説明で確かめた。コードは写していない。
import { CAD_ACIS_BYTES } from '../../../src/common/limits';
import { isSab } from '../../../src/cad-engine/common/acis';

/** 区画の中身から、ハンドル → SAB のバイト列の表を作る。読めない所は飛ばし、何も無ければ空の表 */
export function readAcDsSolidsTs(u: Uint8Array): Map<bigint, Uint8Array> {
  const out = new Map<bigint, Uint8Array>();
  if (u.length < 56) return out;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const chk = (p: number, n: number) => { if (!(p >= 0 && n >= 0 && p + n <= u.length)) throw new RangeError('AcDs の範囲の外'); };
  const u32 = (p: number) => { chk(p, 4); return dv.getUint32(p, true); };
  const u64 = (p: number) => { chk(p, 8); const v = dv.getBigUint64(p, true); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('AcDs の値が大きすぎる'); return Number(v); };
  const HEAD = 48;
  /** 段の頭: 段の大きさ・データの揃え */
  const seg = (p: number) => ({ size: u32(p + 16), objAlign: u32(p + 36) });
  const segIdxOff = u32(24), segCount = u32(32), dataIdxSeg = u32(40);
  chk(segIdxOff + HEAD, segCount * 12);
  const segOff: number[] = [];
  for (let i = 0; i < segCount; i++) segOff.push(u64(segIdxOff + HEAD + i * 12));
  const at = (i: number) => { const o = segOff[i]; if (o === undefined) throw new RangeError('AcDs の段が無い (' + i + ')'); return o; };
  // データの表
  const di = at(dataIdxSeg) + HEAD;
  const n = u32(di);
  chk(di + 8, n * 12);
  const bySeg = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const s = u32(di + 8 + i * 12), local = u32(di + 12 + i * 12);
    if (s === 0) continue;
    const list = bySeg.get(s) || [];
    list.push(local);
    bySeg.set(s, list);
  }
  const byPos = new Map<number, Uint8Array | null>();
  let total = 0, pageWork = 0;   // 【追加 0.1148】pageWork = 読んだ大きな塊のページの数
  for (const [s, locals] of bySeg) {
    try {
      const start = at(s), sh = seg(start);
      if (!sh.size) continue;
      const heads = locals.map(l => ({ handle: dv.getBigUint64((chk(start + HEAD + l + 8, 8), start + HEAD + l + 8), true), off: u32(start + HEAD + l + 16) }));
      const dataStart = start + sh.objAlign * 16;
      for (const h of heads) {
        try {
          const p = dataStart + h.off;
          // 【追加 0.1148】同じデータを指す記録 (ハンドルの重複など) は 1 度だけ読み、結果を使い回す
          if (byPos.has(p)) { const d = byPos.get(p); if (d) out.set(h.handle, d); continue; }
          byPos.set(p, null);
          const size = u32(p);
          let data: Uint8Array | null = null;
          if (size === 0xbb106bb1) {
            // 【修正 0.1148】ページを先に確かめてから確保する。0.1147 までは記録の大きさ (64 MB まで) をまず確保してからページを読み、
            // ページの足りない記録を並べた細工で、記録ごとに 64 MB を確保しては捨てた (LibreDWG 0.15 の CVE-2026-63474・GHSA-2m5x =
            // 展開の器の大きさと記録の大きさが食い違ったのと同じ型)。ページは段 1 つずつで、図面の中で 2 度使われないので、
            // 読むページの数は全部で段の数まで (同じページの並びを指す記録を並べても、記録の数 × ページの数にならない)。空のページは壊れている
            const whole = u64(p + 4), pages = u32(p + 12);
            if (whole > CAD_ACIS_BYTES) continue;
            chk(p + 36, pages * 8);
            const parts: [number, number][] = [];
            let len = 0;
            for (let k = 0; k < pages; k++) {
              if (++pageWork > segCount) return out;
              const ps = at(u32(p + 36 + k * 8));
              const psz = u64(ps + HEAD + 24);
              if (!(psz > 0 && psz <= whole - len)) throw new RangeError('AcDs の塊のページの大きさが正しくない');
              chk(ps + HEAD + 32, psz);
              parts.push([ps + HEAD + 32, psz]);
              len += psz;
            }
            if (len !== whole || total + whole > CAD_ACIS_BYTES * 4) continue;
            data = new Uint8Array(whole);
            len = 0;
            for (const [q, n] of parts) { data.set(u.subarray(q, q + n), len); len += n; }
          } else {
            if (size > CAD_ACIS_BYTES) continue;
            chk(p + 4, size);
            data = u.subarray(p + 4, p + 4 + size);
          }
          if (!isSab(data)) continue;
          total += data.length;
          if (total > CAD_ACIS_BYTES * 4) return out;
          byPos.set(p, data);
          out.set(h.handle, data);
        } catch { /* この記録は飛ばす */ }
      }
    } catch { /* この段は飛ばす */ }
  }
  return out;
}
