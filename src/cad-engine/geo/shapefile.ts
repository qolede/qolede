// =================================================================================================
// 【追加 0.947】ESRI Shapefile の図形 (.shp) を読む (ShpReader)。
//   規格: ESRI Shapefile Technical Description (1998)。ヘッダー 100 バイト (ファイルコード 9994 は大きい方の端から、
//   版 1000・図形の種類・範囲は小さい方の端から)。記録は「番号・長さ (16 ビット語)」の見出し 8 バイト (大きい方の端から) と中身。
//   図形の種類: 0 なし、1 点、3 線、5 面、8 複数点、11・13・15・18 は Z 付き、21・23・25・28 は M 付き、31 マルチパッチ。
//   Z と M は平面の図には使わない (Z の範囲だけ数える)。マルチパッチは面 (三角形の帯・扇・輪) の外形を線で描く。
//   属性 (.dbf)・座標系 (.prj)・文字コード (.cpg) は本体の側 (src/app/formats/geo/shapefile-view.ts) が同じフォルダから読む。
//   図形の handle は記録の順番 (0 から)。.dbf の行の順番と同じなので、本体は handle で属性の行を引く。
// 【変更 0.969】規格書と突き合わせた直し: 記録が 1 件も無いファイル (長さ 50 語) は後ろのごみを読まない・その旨を出す。
//   ヘッダーと違う種類の記録・番号の飛び (1 から続き番号のはず)・閉じていない輪を数える (描くのは今までどおり)。
//   M 付き・Z 付きはヘッダーの M の範囲も持つ (-10^38 より小さい値は「値なし」)。
// 【変更 0.972】索引 (.shx) があれば、記録の位置を索引から取る (仕様: 索引の I 番目は本体の I 番目の記録の位置と長さ)。
//   索引が本体と合わない (位置が外れる・長さが違う) ときは使わず、頭から順に読む。記録の位置と番号を持ち、
//   地物を押したときに、その記録の Z・M を読み直せるようにした (recordZM)。3D の表示のために Z を読む read3d も足した。
// 【変更 0.9431】読み方・上限・壊れの見分け・知らせと例外の文は、すべて rust/kernels (shp.rs) に移した (作者の方針 2026-12-18: 直すのが
//   Rust の 1 か所で済むように)。ここは部品の返す並びから図形 (CadPoint・CadPolyline) と ShpMeta を作り、知らせ (ParseWarn) と例外を
//   文のまま出すだけ。0.9430 までの TypeScript の版は tests/unit/ref/shp-ts.ts に凍結し、tests/unit/wasm-kernels-9431-shp.test.ts が
//   乱数の見本と実物で前と同じかを比べる (記録の外を読んだときの知らせだけ、英語の RangeError の文から日本語の文に変えた)。
// =================================================================================================
import { FormatError, UserError } from '../../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../common/limits';
import { CadColor, CadDocument, CadHeader, CadLayer, CadPoint, CadPolyline, EntityProperties, ParseWarn, Point2D } from '../common/model';
import type { CadEntity } from '../common/model';
import { kernelsF64, kernelsText, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9431】

/* 【追加 0.9431】DataView の見ている範囲をバイトの並びにする */
const u8Of = (dv: DataView) => new Uint8Array(dv.buffer as ArrayBuffer, dv.byteOffset, dv.byteLength);
/* 【追加 0.9431】shp_parse の結果の並びの始まり (その前は見出しの欄。shp.rs の HEAD と同じ) */
const HEAD = 29;

export interface ShpMeta {   // Shapefile の情報
  shapeType: number;      // ヘッダーの図形の種類
  typeName: string;       // 日本語の名前
  records: number;        // 記録の数 (なしの図形も数える)
  nulls: number;          // なしの図形の数
  parts: number;          // 描いた部分 (線・輪) の数
  points: number;         // 頂点の数
  bbox: number[];         // ヘッダーの範囲 [xmin, ymin, xmax, ymax]
  zRange: number[] | null;   // Z 付きのとき [zmin, zmax] (ヘッダーから)
  mRange: (number | null)[] | null;   // 【追加 0.969】M を持つ種類のとき [mmin, mmax] (ヘッダーから。null は「値なし」)
  typeMismatch: number;   // 【追加 0.969】ヘッダーの種類と違う種類の記録 (なしを除く) の数。規格では同じ種類だけ
  numberGaps: number;     // 【追加 0.969】記録の番号が順番 (1 から) と合わない記録の数
  openRings: number;      // 【追加 0.969】始点と終点が違う (閉じていない) 輪の数。規格では閉じていなければならない
  index: 'shx' | 'shx-bad' | '';   // 【追加 0.972】索引 .shx で位置を取った ('shx')、索引が本体と合わず使わなかった ('shx-bad')、索引なし ('')
  indexNote: string;      // 【追加 0.972】索引を使わなかった理由
  offsets: number[];      // 【追加 0.972】記録の見出しの位置 (バイト)。地物を押したとき、その記録を読み直す
  recNos: number[] | null;   // 【追加 0.972】記録の番号 (番号が順番と合わない記録があるときだけ)
  layer: string;          // 図形を置いたレイヤーの名前
}

/* Z・M を除いた基本の種類 (1 点・3 線・5 面・8 複数点・31 マルチパッチ・0 なし、ほかは -1)。【変更 0.9431】shp.rs の base_type */
export function shpBaseType(t: number): number {
  return withKernels(k => k.shp_base_type(t | 0));
}
/* 【追加 0.977】本体の大きさから見た索引 (.shx) の大きさの上限 (記録は少なくとも 12 バイト)。呼ぶ側はこれより 8 バイト多くまでしか読まない。
 *  【変更 0.9431】shp.rs の shx_max */
export function shxMaxBytes(shpBytes: number): number {
  return withKernels(k => k.shp_shx_max(shpBytes));
}
/* 【追加 0.972】索引 (.shx) から記録の位置 (バイト) を読む。本体と合わなければ理由を返す。【変更 0.9431】shp.rs の shp_shx */
export function shxOffsets(shp: DataView, shx: ArrayBuffer): { offs: number[] } | { bad: string } {
  return withKernels((k, put) => {
    const a = put(u8Of(shp)), b = put(new Uint8Array(shx));
    if (k.shp_shx(a.ptr, a.len, b.ptr, b.len) === 0) return { offs: Array.from(kernelsF64(k)) };
    return { bad: kernelsText(k)(0, k.text_len()) };
  });
}

export const ShpReader = {
  // Shapefile (.shp) を読み、形 (点・線・多角形と、その Z・M 付き) を図形にする。.shx があれば索引から記録の位置を引く
  // 【変更 0.9431】記録をなめるのは rust/kernels の shp_parse。ここは返った並びから図形を作る
  parse(buffer: ArrayBuffer, fileName: string, shx?: ArrayBuffer | null): CadDocument {
    const layerName = (String(fileName || 'shape').split(/[\\/]/).pop() || 'shape').replace(/\.shp$/i, '') || 'shape';
    // 記録 i の図形の属性 (レイヤはファイル名、色・線の太さはレイヤどおり)
    const props = (i: number) => EntityProperties.of(String(i), layerName, CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
    const ents: CadEntity[] = [];
    const warns: [string, string][] = [];
    const r = withKernels((k, put) => {
      const d = put(new Uint8Array(buffer));
      const x = shx ? put(new Uint8Array(shx)) : { ptr: 0, len: 0 };
      k.shp_parse(d.ptr, d.len, x.ptr, x.len, shx ? 1 : 0, CAD_EXPAND_DOC_ENTITIES);
      const v = kernelsF64(k), text = kernelsText(k);
      const err = v[0] ? { kind: v[0], text: text(v[1], v[2]) } : null;
      if (v.length < HEAD) return { err, meta: null };
      const meta: ShpMeta = { shapeType: v[3], typeName: text(v[4], v[5]), records: v[21], nulls: v[22], parts: v[23], points: v[24],
        bbox: [v[6], v[7], v[8], v[9]], zRange: v[10] ? [v[11], v[12]] : null,
        mRange: v[13] ? [v[14] ? v[15] : null, v[16] ? v[17] : null] : null,
        typeMismatch: v[25], numberGaps: v[26], openRings: v[27], layer: layerName,
        index: v[18] === 1 ? 'shx' : v[18] === 2 ? 'shx-bad' : '', indexNote: v[18] === 2 ? text(v[19], v[20]) : '', offsets: [], recNos: null };
      const recNos: number[] = [];
      let i = -1;
      for (let j = HEAD; j < v.length;) {
        const op = v[j];
        if (op === 0) { i++; meta.offsets.push(v[j + 1]); recNos.push(v[j + 2]); j += 3; }
        else if (op === 1) { ents.push(new CadPoint(new Point2D(v[j + 1], v[j + 2]), props(i))); j += 3; }
        else if (op === 2) {
          const n = v[j + 2], vs: InstanceType<typeof CadPolyline.Vertex>[] = [];   // new Array(n) は穴あきの並びになり遅い
          for (let q = 0, a = j + 3; q < n; q++, a += 2) vs.push(new CadPolyline.Vertex(new Point2D(v[a], v[a + 1])));
          ents.push(new CadPolyline(vs, v[j + 1] === 1, props(i)));
          j += 3 + 2 * n;
        } else { warns.push([text(v[j + 1], v[j + 2]), text(v[j + 3], v[j + 4])]); j += 5; }
      }
      if (meta.numberGaps) meta.recNos = recNos;
      k.f64_free();
      k.text_free();
      return { err, meta };
    });
    // 【変更 0.9631】ファイルの終わりで切れた記録は「途中で切れている」として状態の欄にも出す (ParseWarn.cut)
    for (const [where, why] of warns) {
      if (why === 'ファイルの終わりで切れている') ParseWarn.cut(where, new Error(why));
      else ParseWarn.skip(where, new Error(why));
    }
    if (r.err) throw r.err.kind === 2 ? new UserError(r.err.text) : new FormatError(r.err.text);
    const meta = r.meta!;
    const layers: Record<string, CadLayer> = {};
    Object.defineProperty(layers, layerName, { value: new CadLayer(layerName, CadColor.byIndex(7), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
    const doc = new CadDocument(new CadHeader({}), layers, {}, ents, [], {});
    doc._shp = meta;
    return doc;
  },
  /* 【追加 0.972】記録 1 件 (見出しの位置 off) の Z・M の範囲と頂点の数。Z・M の無い種類・省いた M は null。
   *  M の「値なし」(-10^38 より小さい) は数えない (すべて値なしなら mNoData)。【変更 0.9431】shp.rs の shp_record_zm */
  recordZM(dv: DataView, off: number): { n: number; z: number[] | null; m: number[] | null; mNoData: boolean } | null {
    return withKernels((k, put) => {
      const d = put(u8Of(dv));
      if (k.shp_record_zm(d.ptr, d.len, off) === 0) return null;
      const v = kernelsF64(k);
      return { n: v[0], z: v[1] ? [v[2], v[3]] : null, m: v[4] ? [v[5], v[6]] : null, mNoData: v[7] === 1 };
    });
  },
  /* 【追加 0.972】3D の表示のために、Z 付き・マルチパッチの図形を (X, Y, Z) で読む。Z の無い種類は null。
   *  線・面の輪は lines、マルチパッチの三角形の帯・扇は tris (3 点ずつ)、点は pts。頂点の数は max までで打ち切る。
   *  【変更 0.977】索引 (.shx) で読んだ記録の位置 offsets があればそれに従う。【変更 0.9431】shp.rs の shp_read3d */
  read3d(buffer: ArrayBuffer, max = CAD_EXPAND_DOC_ENTITIES, offsets?: number[] | null): { lines: number[][][]; tris: number[][]; pts: number[][]; cut: boolean } | null {
    const r = withKernels((k, put) => {
      const d = put(new Uint8Array(buffer));
      const useOffs = offsets?.length ? offsets : null;
      const o = useOffs ? put(new Uint8Array(Float64Array.from(useOffs).buffer)) : { ptr: 0, len: 0 };
      const st = k.shp_read3d(d.ptr, d.len, o.ptr, useOffs ? useOffs.length : 0, useOffs ? 1 : 0, max);
      if (st === 4) return null;
      if (st !== 0) { const t = kernelsText(k)(0, k.text_len()); return st === 1 ? new FormatError(t) : new Error(t); }
      const v = kernelsF64(k);
      const out = { lines: [] as number[][][], tris: [] as number[][], pts: [] as number[][], cut: v[v.length - 1] === 1 };
      for (let j = 0, e = v.length - 1; j < e;) {
        const op = v[j];
        if (op === 1) { out.pts.push([v[j + 1], v[j + 2], v[j + 3]]); j += 4; }
        else if (op === 3) { out.tris.push([v[j + 1], v[j + 2], v[j + 3]]); j += 4; }
        else {
          const n = v[j + 1], vs: number[][] = [];
          for (let q = 0; q < n; q++) vs.push([v[j + 2 + 3 * q], v[j + 3 + 3 * q], v[j + 4 + 3 * q]]);
          out.lines.push(vs);
          j += 2 + 3 * n;
        }
      }
      k.f64_free();
      return out;
    });
    if (r instanceof Error) throw r;
    return r;
  }
};
