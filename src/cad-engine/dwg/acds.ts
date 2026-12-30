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
// 【変更 0.11401】読み (頭・段の表・データの表・記録・大きな塊のページ・SAB の見分け・上限) は rust/kernels の dwg_acds.rs (dwg_acds) に移した。
//   ここは返った位置で中身を切り出して表に入れるだけ。0.11393 までの写しは tests/unit/ref/dwg-acds-ts.ts
import { CAD_ACIS_BYTES } from '../../common/limits';
import { kernelsF64, takeResult, withKernels } from '../../common/wasm/kernels';

const ERRORS = ['', 'AcDs の範囲の外', 'AcDs の値が大きすぎる'];

/* 区画の中身から、ハンドル → SAB のバイト列の表を作る。読めない所は飛ばし、何も無ければ空の表 */
export function readAcDsSolids(u: Uint8Array): Map<bigint, Uint8Array> {
  const { st, F, R } = withKernels((k, put) => {
    const d = put(u);
    const st = k.dwg_acds(d.ptr, d.len, CAD_ACIS_BYTES);
    const F = kernelsF64(k).slice();
    k.f64_free();
    return { st, F, R: takeResult(k) };
  });
  if (st === 3) throw new RangeError('AcDs の段が無い (' + F[0] + ')');
  if (st) throw new RangeError(ERRORS[st]);
  const out = new Map<bigint, Uint8Array>();
  const datas: Uint8Array[] = [];
  for (let i = 0; i + 4 < F.length; i += 5) {
    const handle = (BigInt(F[i + 1]) << 32n) | BigInt(F[i]), kind = F[i + 2], a = F[i + 3], b = F[i + 4];
    let d: Uint8Array;
    if (kind === 2) d = datas[a];
    else { d = kind === 0 ? u.subarray(a, a + b) : R.slice(a, a + b); datas.push(d); }
    out.set(handle, d);
  }
  return out;
}
