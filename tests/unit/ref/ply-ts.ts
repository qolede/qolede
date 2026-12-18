// 【追加 0.9801】凍結: PLY の要素の読みを rust/kernels (ply.rs) に移す前の src/mesh/ply.ts (0.8521 のまま)。
// 試験 wasm-kernels-9801 が今の readPly と結果を比べる。直さない (import の位置だけ変えた)。
// =================================================================================================
// 【追加 0.6073】PLY (Polygon File Format、スタンフォード大学の三角形の形式) の面 (face) を 3D の形として読む。
// 全対応形式の OSS との突き合わせ 5 回目で、three.js の PLYLoader (MIT) と比べて足した (コードは写さず、Greg Turk の形式の説明から書いた)。
// 0.6072 までは PLY を点群としてだけ読み (formats/points/point-read)、写真測量・3D スキャナーが書き出す面のある PLY (メッシュ) も点だけで出した。
//   ・ascii・binary_little_endian・binary_big_endian。要素の並びは自由 (vertex の前後に face・edge・camera などがあってよい)。
//   ・頂点: x y z、色 (red green blue。diffuse_red なども。uchar は 0〜255、float は 0〜1)。
//   ・面: vertex_indices か vertex_index のリスト (3 角より多い面は扇に分ける)。面の色 (red green blue) があればそれ、無ければ頂点の色の平均。
//     色は 16 段に丸めて組にし、組ごとに描く (OBJ の頂点の色と同じやり方)。テクスチャー (texcoord) は読まない (色だけ)。
//   ・PLY は単位と上の向きを持たない。点群と同じく Z を上、単位は m とみなす (点群の画面と寸法を揃える)。
import { GeomBuilder, GrowF64, MeshError, latin1, DEFAULT_GREY, type MeshResult, type Progress } from './mesh-common-ts';

type PlyProp = { name: string; type: string; list?: [string, string] };
type PlyElem = { name: string; n: number; props: PlyProp[] };

const TYPES: Record<string, [number, string]> = {
  char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'],
  short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
  int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'],
  float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64'],
};
const isFloat = (t: string) => t === 'float' || t === 'float32' || t === 'double' || t === 'float64';

/** 見出しを読む。PLY でなければ null */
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
export function sniffPly(bytes: Uint8Array): boolean { return plyHeader(bytes) !== null; }

/** 要素の行を順に読む読み手 (文字は語ごと、2 進はバイトの位置) */
interface RowReader { num(type: string): number; done(): boolean }
function asciiReader(text: string, from: number): RowReader {
  const re = /\S+/g;
  re.lastIndex = from;
  let left = true;
  return {
    num() { const m = re.exec(text); if (!m) { left = false; return NaN; } return Number(m[0]); },
    done() { return !left; },
  };
}
function binaryReader(bytes: Uint8Array, from: number, little: boolean): RowReader {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = from, over = false;
  return {
    num(type) {
      const t = TYPES[type];
      if (!t) throw new MeshError('not-format', 'PLY の型 ' + type + ' には対応していません');
      if (p + t[0] > bytes.length) { over = true; p += t[0]; return NaN; }
      const v = (dv as unknown as Record<string, (o: number, le: boolean) => number>)[t[1]]!.call(dv, p, little);
      p += t[0];
      return v;
    },
    done() { return over; },
  };
}

export async function readPly(bytes: Uint8Array, onProgress?: Progress): Promise<MeshResult> {
  const t0 = Date.now();
  const h = plyHeader(bytes);
  if (!h) throw new MeshError('not-format', 'PLY のファイルではありません');
  const little = h.format === 'binary_little_endian';
  if (h.format !== 'ascii' && !little && h.format !== 'binary_big_endian') throw new MeshError('not-format', 'PLY の形式 ' + h.format + ' には対応していません');
  for (const el of h.elems) if (!Number.isSafeInteger(el.n) || el.n < 0) throw new MeshError('not-format', 'PLY の要素 ' + el.name + ' の数 (' + String(el.n) + ') が正しくありません');
  const rd = h.format === 'ascii' ? asciiReader(latin1(bytes, 0, bytes.length), h.bodyAt) : binaryReader(bytes, h.bodyAt, little);
  const gb = new GeomBuilder();
  const info: Record<string, string | number> = { format: 'PLY', variant: h.format };
  let V: Float64Array | null = null, VC: Float32Array | null = null;
  // 面の色の組: 鍵 → 三角形の頂点の位置 (平らに並べる)
  const groups = new Map<string, { color: [number, number, number]; pos: GrowF64 }>();
  let faces = 0, bad = 0, nv = 0;
  const vName = (p: PlyProp, names: string[]) => names.includes(p.name);
  for (const el of h.elems) {
    const isV = el.name === 'vertex', isF = el.name === 'face';
    const pi = (names: string[]) => el.props.findIndex(p => vName(p, names));
    const ix = pi(['x']), iy = pi(['y']), iz = pi(['z']);
    const ir = pi(['red', 'diffuse_red', 'r']), ig = pi(['green', 'diffuse_green', 'g']), ib = pi(['blue', 'diffuse_blue', 'b']);
    const iIdx = pi(['vertex_indices', 'vertex_index']);
    const hasCol = ir >= 0 && ig >= 0 && ib >= 0;
    const colScale = (q: number) => isFloat(el.props[q]!.type) ? 1 : el.props[q]!.type.includes('short') || el.props[q]!.type.includes('16') ? 1 / 65535 : 1 / 255;
    if (isV) {
      if (ix < 0 || iy < 0 || iz < 0) throw new MeshError('not-format', 'PLY の頂点に x y z がありません');
      nv = el.n;
      V = new Float64Array(el.n * 3);
      if (hasCol) VC = new Float32Array(el.n * 3);
    }
    const row: number[] = new Array(el.props.length).fill(0);
    let idx: number[] = [];
    for (let r = 0; r < el.n; r++) {
      for (let q = 0; q < el.props.length; q++) {
        const p = el.props[q]!;
        if (p.list) {
          const cnt = rd.num(p.list[0]);
          if (!(cnt >= 0 && cnt < 1 << 20)) throw new MeshError('not-format', 'PLY の ' + el.name + ' のリストの数が正しくありません');
          if (q === iIdx) { idx = []; for (let k = 0; k < cnt; k++) idx.push(rd.num(p.list[1])); }
          else for (let k = 0; k < cnt; k++) rd.num(p.list[1]);
        } else row[q] = rd.num(p.type);
      }
      if (rd.done()) { gb.warn('PLY の ' + el.name + ' が途中で切れています (読めた所までを描きます)'); break; }
      if (isV && V) {
        V[r * 3] = row[ix]!; V[r * 3 + 1] = row[iy]!; V[r * 3 + 2] = row[iz]!;
        if (VC) { VC[r * 3] = row[ir]! * colScale(ir); VC[r * 3 + 1] = row[ig]! * colScale(ig); VC[r * 3 + 2] = row[ib]! * colScale(ib); }
      } else if (isF && V && iIdx >= 0) {
        if (idx.length < 3 || idx.some(i => !(i >= 0 && i < nv && Number.isInteger(i)))) { bad++; continue; }
        faces++;
        let col: [number, number, number] | null = null;
        if (hasCol) col = [row[ir]! * colScale(ir), row[ig]! * colScale(ig), row[ib]! * colScale(ib)];
        else if (VC) { col = [0, 0, 0]; for (const i of idx) { col[0] += VC[i * 3]!; col[1] += VC[i * 3 + 1]!; col[2] += VC[i * 3 + 2]!; } col = [col[0] / idx.length, col[1] / idx.length, col[2] / idx.length]; }
        const qz = (x: number) => Math.round(Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0.72)) * 15) / 15;
        const c: [number, number, number] = col ? [qz(col[0]), qz(col[1]), qz(col[2])] : DEFAULT_GREY;
        const key = col ? c.join(',') : '';
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { color: c, pos: new GrowF64() }));
        for (let k = 1; k + 1 < idx.length; k++) for (const vi of [idx[0]!, idx[k]!, idx[k + 1]!]) g.pos.push3(V[vi * 3]!, V[vi * 3 + 1]!, V[vi * 3 + 2]!);
        if (onProgress && (faces & 0x3ffff) === 0) onProgress('faces', r / el.n);
      }
    }
    if (rd.done()) break;
  }
  if (!V) throw new MeshError('not-format', 'PLY に頂点の要素がありません');
  if (bad) gb.warn('頂点の番号が正しくない面・角が 3 つに満たない面 ' + bad.toLocaleString('ja-JP') + ' 個は描いていません');
  const el = gb.element({ name: 'PLY', className: 'PlyMesh', categoryName: 'PLY' });
  for (const [key, g] of groups) {
    const bi = gb.bucket('c' + key, { name: key ? 'PLY の色 ' + key : 'PLY', color: g.color, schema: key ? 'PLY の色' : 'PLY' });
    gb.addMesh(el, bi, g.pos.view(), null, null, null);
  }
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
