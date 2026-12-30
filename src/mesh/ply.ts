// 【追加 0.6073】PLY (Polygon File Format、スタンフォード大学の三角形の形式) の面 (face) を 3D の形として読む。
// 全対応形式の OSS との突き合わせ 5 回目で、three.js の PLYLoader (MIT) と比べて足した (コードは写さず、Greg Turk の形式の説明から書いた)。
// 0.6072 までは PLY を点群としてだけ読み (formats/points/point-read)、写真測量・3D スキャナーが書き出す面のある PLY (メッシュ) も点だけで出した。
//   ・ascii・binary_little_endian・binary_big_endian。要素の並びは自由 (vertex の前後に face・edge・camera などがあってよい)。
//   ・頂点: x y z、色 (red green blue。diffuse_red なども。uchar は 0〜255、float は 0〜1)。
//   ・面: vertex_indices か vertex_index のリスト (3 角より多い面は扇に分ける)。面の色 (red green blue) があればそれ、無ければ頂点の色の平均。
//     色は 16 段に丸めて組にし、組ごとに描く (OBJ の頂点の色と同じやり方)。テクスチャー (texcoord) は読まない (色だけ)。
//   ・PLY は単位と上の向きを持たない。点群と同じく Z を上、単位は m とみなす (点群の画面と寸法を揃える)。
import { GeomBuilder, MeshError, latin1, DEFAULT_GREY, type MeshResult, type Progress } from './common';
import { openKernels } from '../common/wasm/kernels';   // 【追加 0.9801】

type PlyProp = { name: string; type: string; list?: [string, string] };   // PLY の項目 1 つ
type PlyElem = { name: string; n: number; props: PlyProp[] };   // PLY の要素 1 つ

const TYPES: Record<string, [number, string]> = {
  char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'],
  short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
  int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'],
  float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64'],
};
const isFloat = (t: string) => t === 'float' || t === 'float32' || t === 'double' || t === 'float64';   // 小数の型か

/* 見出しを読む。PLY でなければ null */
export function plyHeader(bytes: Uint8Array): { format: string; elems: PlyElem[]; bodyAt: number } | null {
  const txt = latin1(bytes, 0, Math.min(bytes.length, 1 << 16));
  if (!/^ply\r?\n/.test(txt)) return null;
  const em = /(^|\n)end_header[ \t]*(\r?\n|$)/.exec(txt);
  if (!em) return null;
  let format = 'ascii';
  const elems: PlyElem[] = [];
  for (const l of txt.slice(0, em.index).split(/\r?\n/)) {
    const t = l.trim().split(/\s+/);
    if (t[0] === 'format') format = t[1] || '';
    else if (t[0] === 'element') elems.push({ name: t[1] || '', n: Number(t[2]), props: [] });
    else if (t[0] === 'property' && elems.length) {
      const el = elems[elems.length - 1]!;
      if (t[1] === 'list') el.props.push({ name: t[4] || '', type: t[3] || '', list: [t[2] || '', t[3] || ''] });
      else el.props.push({ name: t[2] || '', type: t[1] || '' });
    }
  }
  return { format, elems, bodyAt: em.index + em[0].length };
}
export function sniffPly(bytes: Uint8Array): boolean { return plyHeader(bytes) !== null; }   // 中身が PLY か (見出しが読めるか)

// 【削除 0.9801】要素の行を順に読む読み手 (asciiReader・binaryReader) は rust/kernels の ply.rs の Rd に移した

// 【追加 0.9801】部品に渡す型の番号 (1 i8・2 u8・3 i16・4 u16・5 i32・6 u32・7 f32・8 f64、知らない型は 0)
const TYPE_CODE: Record<string, number> = { getInt8: 1, getUint8: 2, getInt16: 3, getUint16: 4, getInt32: 5, getUint32: 6, getFloat32: 7, getFloat64: 8 };
const typeCode = (t: string) => (Object.hasOwn(TYPES, t) ? TYPE_CODE[TYPES[t]![1]] ?? 0 : 0);   // 型の番号 (知らない型は 0)

// PLY を読んで MeshResult にする。見出しから要素と欄の役目の表を作り、本体の読みは部品 (rust/kernels の ply.rs) に任せる
export async function readPly(bytes: Uint8Array, onProgress?: Progress): Promise<MeshResult> {
  const t0 = Date.now();
  const h = plyHeader(bytes);
  if (!h) throw new MeshError('not-format', 'PLY のファイルではありません');
  const little = h.format === 'binary_little_endian';
  if (h.format !== 'ascii' && !little && h.format !== 'binary_big_endian') throw new MeshError('not-format', 'PLY の形式 ' + h.format + ' には対応していません');
  for (const el of h.elems) if (!Number.isSafeInteger(el.n) || el.n < 0) throw new MeshError('not-format', 'PLY の要素 ' + el.name + ' の数 (' + String(el.n) + ') が正しくありません');
  const gb = new GeomBuilder();
  const info: Record<string, string | number> = { format: 'PLY', variant: h.format };
  // 【変更 0.9801】要素を読み、頂点の位置と色を持ち、面を色の組ごとの三角形に並べる所を計算の部品 (rust/kernels の ply.rs) に移した。
  //   0.9800 までの TypeScript は tests/unit/ref/ply-ts.ts (試験 wasm-kernels-9801 が結果を比べる)。ここは要素と欄の役目の表を作って渡す
  const desc: number[] = [];
  for (const el of h.elems) {
    const isV = el.name === 'vertex', isF = el.name === 'face';
    const pi = (names: string[]) => el.props.findIndex(p => names.includes(p.name));   // その名前の項目が何番目か
    const ix = pi(['x']), iy = pi(['y']), iz = pi(['z']);
    const ir = pi(['red', 'diffuse_red', 'r']), ig = pi(['green', 'diffuse_green', 'g']), ib = pi(['blue', 'diffuse_blue', 'b']);
    const colScale = (q: number) => q < 0 ? 0 : isFloat(el.props[q]!.type) ? 1 : el.props[q]!.type.includes('short') || el.props[q]!.type.includes('16') ? 1 / 65535 : 1 / 255;   // 色の値を 0 〜 1 にする倍率
    desc.push(isV ? 1 : isF ? 2 : 0, el.n, el.props.length, ix, iy, iz, ir, ig, ib, pi(['vertex_indices', 'vertex_index']), colScale(ir), colScale(ig), colScale(ib));
    for (const p of el.props) desc.push(p.list ? 1 : 0, typeCode(p.list ? p.list[0] : p.type), p.list ? typeCode(p.list[1]) : 0);
  }
  const k = openKernels();
  const dp = k.alloc8(bytes.length) >>> 0, sp = k.alloc8(desc.length * 8) >>> 0;
  new Uint8Array(k.memory.buffer, dp, bytes.length).set(bytes);
  new Float64Array(k.memory.buffer, sp, desc.length).set(desc);
  onProgress?.('faces', 0);
  const r = k.ply_read(dp, bytes.length, h.format === 'ascii' ? 1 : 0, little ? 1 : 0, h.bodyAt, sp, h.elems.length) >>> 0;
  const state = (i: number) => k.ply_state(i);   // 部品の状態の i 番目の値
  if (r === 3) throw new MeshError('not-format', 'PLY の頂点に x y z がありません');   // 部品がその要素まで読み進んだ所で
  if (r === 1) throw new MeshError('not-format', 'PLY の ' + h.elems[state(1)]!.name + ' のリストの数が正しくありません');
  if (r === 2) {
    const p = h.elems[state(1)]!.props[state(2)]!, which = state(3);
    throw new MeshError('not-format', 'PLY の型 ' + (which === 0 ? p.type : which === 1 ? p.list![0] : p.list![1]) + ' には対応していません');
  }
  if (state(4) >= 0) gb.warn('PLY の ' + h.elems[state(4)]!.name + ' が途中で切れています (読めた所までを描きます)');
  if (!state(7)) throw new MeshError('not-format', 'PLY に頂点の要素がありません');
  const faces = state(0), bad = state(5), nv = state(6);
  if (bad) gb.warn('頂点の番号が正しくない面・角が 3 つに満たない面 ' + bad.toLocaleString('ja-JP') + ' 個は描いていません');
  const el = gb.element({ name: 'PLY', className: 'PlyMesh', categoryName: 'PLY' });
  for (let g = 0, ng = state(8); g < ng; g++) {
    const color: [number, number, number] = k.ply_group_col(g, 3) ? [k.ply_group_col(g, 0), k.ply_group_col(g, 1), k.ply_group_col(g, 2)] : DEFAULT_GREY;
    const key = k.ply_group_col(g, 3) ? color.join(',') : '';
    const bi = gb.bucket('c' + key, { name: key ? 'PLY の色 ' + key : 'PLY', color, schema: key ? 'PLY の色' : 'PLY' });
    gb.addMesh(el, bi, new Float64Array(k.memory.buffer, k.ply_group_ptr(g) >>> 0, k.ply_group_len(g) >>> 0), null, null, null);
  }
  k.ply_free();
  // 単位: PLY は単位を持たない。点群の画面と同じく m とみなす (測量・写真測量の PLY は m が多い。STL のように大きさで mm に替えると、
  //   点群の画面と 3D の画面で寸法が 1000 倍違って見えるので替えない)
  info.units = 'm';
  info.vertices = nv;
  info.faces = faces;
  if (gb.extents()) gb.warn('PLY は単位を持たないので、点群と同じく m とみなしました');
  const geometry = gb.finish({ postScale: 1 });
  geometry.stats.ms = Date.now() - t0;
  info.triangles = geometry.stats.triangles;
  return { kind: '3d', geometry, info };
}
