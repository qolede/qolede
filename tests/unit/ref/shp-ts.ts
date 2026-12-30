// 【追加 0.9431】0.9430 までの Shapefile の読み取り (src/cad-engine/shapefile.ts) を凍結したもの。rust/kernels の shp.rs と結果を比べる (wasm-kernels-9431-shp.test.ts)。直さない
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
// =================================================================================================
import { FormatError, UserError } from '../../../src/common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../../src/common/limits';
import { CadColor, CadDocument, CadHeader, CadLayer, CadPoint, CadPolyline, EntityProperties, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../src/cad-engine/common/model';

export interface ShpMeta {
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

const SHP_TYPE_NAMES: Record<number, string> = {
  0: 'なし', 1: '点', 3: '線', 5: '面', 8: '複数点',
  11: '点 (Z 付き)', 13: '線 (Z 付き)', 15: '面 (Z 付き)', 18: '複数点 (Z 付き)',
  21: '点 (M 付き)', 23: '線 (M 付き)', 25: '面 (M 付き)', 28: '複数点 (M 付き)',
  31: 'マルチパッチ'
};
// Z・M を除いた基本の種類 (1 点・3 線・5 面・8 複数点・31 マルチパッチ・0 なし)
export function shpBaseType(t: number) {
  if (t === 0 || t === 31) return t;
  const b = t % 10;
  return [1, 3, 5, 8].includes(b) ? b : -1;
}
/** 【追加 0.969】M (計測値) を持つ種類か。M 付き (21〜28)・Z 付き (11〜18、M は省けるが範囲の欄はある)・マルチパッチ */
function shpHasM(t: number) { return (t >= 11 && t <= 18) || (t >= 21 && t <= 28) || t === 31; }
/** 【追加 0.969】規格の「値なし」: -10^38 より小さい浮動小数点数 (いまは M だけに使う) */
const SHP_NO_DATA = -1e38;

/** 【追加 0.972】索引 (.shx) から記録の位置 (バイト) を読む。本体と合わなければ理由を返す */
export function shxOffsets(shp: DataView, shx: ArrayBuffer): { offs: number[] } | { bad: string } {
  const x = new DataView(shx);
  if (x.byteLength < 100 || x.getInt32(0, false) !== 9994) return { bad: '索引 (.shx) のファイルコードがありません' };
  if (x.getInt32(32, true) !== shp.getInt32(32, true)) return { bad: '索引 (.shx) と本体 (.shp) の図形の種類が違います' };
  // 【追加 0.977】本体から見て多すぎる索引は使わない (小さい .shp と大きい .shx で同じ記録を何百万回も読ませない)
  if (x.byteLength > shxMaxBytes(shp.byteLength)) return { bad: '索引 (.shx) が本体 (.shp) に比べて大きすぎます' };
  const words = x.getInt32(24, false);
  const end = Math.min(x.byteLength, words >= 50 ? words * 2 : x.byteLength);
  const n = Math.floor((end - 100) / 8), offs: number[] = [];
  if (n <= 0) return { bad: '索引 (.shx) に記録がありません' };
  let next = 100;   // 【追加 0.977】記録は前から順に、重ならずに並ぶ
  for (let i = 0; i < n; i++) {
    const o = x.getInt32(100 + i * 8, false) * 2, len = x.getInt32(104 + i * 8, false) * 2;
    if (o < 100 || o + 8 + len > shp.byteLength || len < 4) return { bad: '索引 (.shx) の ' + (i + 1) + ' 番目の位置が本体 (.shp) の外を指しています' };
    if (o < next) return { bad: '索引 (.shx) の ' + (i + 1) + ' 番目の位置が前の記録と重なっています' };
    if (shp.getInt32(o + 4, false) * 2 !== len) return { bad: '索引 (.shx) の ' + (i + 1) + ' 番目の長さが本体 (.shp) と違います' };
    offs.push(o);
    next = o + 8 + len;
  }
  // 【追加 0.977】索引の後ろにまだ記録が続くなら、索引は足りない (本体を頭から読む)
  const shpWords = shp.getInt32(24, false);
  const shpEnd = Math.min(shp.byteLength, shpWords >= 50 ? shpWords * 2 : shp.byteLength);
  if (next + 12 <= shpEnd) {
    const no = shp.getInt32(next, false), len = shp.getInt32(next + 4, false) * 2;
    if (no === n + 1 && len >= 4 && next + 8 + len <= shp.byteLength) return { bad: '索引 (.shx) の記録が本体 (.shp) より少なくなっています' };
  }
  return { offs };
}
/** 【追加 0.977】本体の大きさから見た索引 (.shx) の大きさの上限 (記録は少なくとも 12 バイト)。呼ぶ側はこれより 8 バイト多くまでしか読まない */
export function shxMaxBytes(shpBytes: number) { return 100 + 8 * Math.max(0, Math.floor((shpBytes - 100) / 12)); }

export const ShpReader = {
  /** ヘッダーを確かめる。違えば FormatError */
  header(dv: DataView) {
    if (dv.byteLength < 100) throw new FormatError('Shapefile のヘッダー (100 バイト) がありません');
    if (dv.getInt32(0, false) !== 9994) throw new FormatError('Shapefile のファイルコード (9994) がありません');
    const version = dv.getInt32(28, true);
    const shapeType = dv.getInt32(32, true);
    if (!(shapeType in SHP_TYPE_NAMES)) throw new FormatError('知らない図形の種類です (' + shapeType + ')');
    // リトルエンディアンの実数 (8 バイト)
    const f = (o: number) => dv.getFloat64(o, true);
    return { version, shapeType, fileWords: dv.getInt32(24, false), bbox: [f(36), f(44), f(52), f(60)], z: [f(68), f(76)], m: [f(84), f(92)] };
  },
  // Shapefile (.shp) を読み、形 (点・線・多角形と、その Z・M 付き) を図形にする。.shx があれば索引から記録の位置を引く
  parse(buffer: ArrayBuffer, fileName: string, shx?: ArrayBuffer | null): CadDocument {
    const dv = new DataView(buffer);
    const h = ShpReader.header(dv);
    // 【追加 0.972】索引 (.shx)
    const ix = shx ? shxOffsets(dv, shx) : null;
    const offs = ix && 'offs' in ix ? ix.offs : null;
    const layerName = (String(fileName || 'shape').split(/[\\/]/).pop() || 'shape').replace(/\.shp$/i, '') || 'shape';
    // 記録 i の図形の属性 (レイヤはファイル名、色・線の太さはレイヤどおり)
    const props = (i: number) => EntityProperties.of(String(i), layerName, CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
    const ents: CadEntity[] = [];
    const meta: ShpMeta = { shapeType: h.shapeType, typeName: SHP_TYPE_NAMES[h.shapeType], records: 0, nulls: 0, parts: 0, points: 0,
      bbox: h.bbox, zRange: (h.shapeType >= 11 && h.shapeType <= 18) || h.shapeType === 31 ? h.z : null,
      mRange: shpHasM(h.shapeType) ? h.m.map(v => Number.isFinite(v) && v >= SHP_NO_DATA ? v : null) : null,
      typeMismatch: 0, numberGaps: 0, openRings: 0, layer: layerName,
      index: offs ? 'shx' : ix ? 'shx-bad' : '', indexNote: ix && 'bad' in ix ? ix.bad : '', offsets: [], recNos: null };
    const recNos: number[] = [];
    // ファイルの長さはヘッダーの値より実際の大きさを信じる (途中で切れたファイルでも、読める所までは描く)
    // 【変更 0.969】長さ 50 語 (ヘッダーだけ = 記録なし) なら後ろは読まない (0.968 は 50 語ちょうどのとき、後ろのごみまで読んだ)
    const end = Math.min(buffer.byteLength, h.fileWords >= 50 ? h.fileWords * 2 : buffer.byteLength);
    let off = 100, idx = 0;
    // pt は位置 o の点 (x, y)。ok は描ける点か (数でない値・1e300 以上の「値なし」を除く)
    const pt = (o: number) => new Point2D(dv.getFloat64(o, true), dv.getFloat64(o + 8, true));
    const ok = (p: Point2D) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 1e300 && Math.abs(p.y) < 1e300;
    // 【0.952】頂点の数の合計の上限。部分の始まりが前へ戻る記録で、同じ点を何度も数えて膨らむのを止める
    let budget = CAD_EXPAND_DOC_ENTITIES, over = false;
    while (!over) {
      if (offs) { if (idx >= offs.length) break; off = offs[idx]; }   // 【追加 0.972】索引の位置 (shxOffsets で確かめ済み)
      else if (off + 8 > end) break;
      const len = dv.getInt32(off + 4, false) * 2;   // 中身の長さ (バイト)
      const c = off + 8;
      if (len < 4 || c + len > buffer.byteLength) {
        // 【変更 0.9631】本体と同じ (切れた記録は ParseWarn.cut)
        if (len < 4) ParseWarn.skip('記録 ' + (idx + 1), new Error('長さが不正'));
        else ParseWarn.cut('記録 ' + (idx + 1), new Error('ファイルの終わりで切れている'));
        break;
      }
      const i = idx++;
      meta.records++;
      meta.offsets.push(off);
      recNos.push(dv.getInt32(off, false));
      if (dv.getInt32(off, false) !== i + 1) meta.numberGaps++;   // 【追加 0.969】記録の番号は 1 から (大きい方の端から)
      try {
        const t = dv.getInt32(c, true);
        const base = shpBaseType(t);
        if (t !== 0 && t !== h.shapeType && base >= 0) meta.typeMismatch++;   // 【追加 0.969】描くが、数えて知らせる
        if (t === 0) { meta.nulls++; }
        else if (base === 1) {
          if (len < 20) throw new Error('点の長さが足りない');
          const p = pt(c + 4);
          if (ok(p)) { ents.push(new CadPoint(p, props(i))); meta.points++; }
        } else if (base === 8) {
          const n = dv.getInt32(c + 36, true);
          if (n < 0 || 40 + n * 16 > len) throw new Error('点の数が不正');
          if (n > budget) { over = true; break; }
          budget -= n;
          for (let k = 0; k < n; k++) {
            const p = pt(c + 40 + k * 16);
            if (ok(p)) { ents.push(new CadPoint(p, props(i))); meta.points++; }
          }
        } else if (base === 3 || base === 5 || base === 31) {
          const np = dv.getInt32(c + 36, true), n = dv.getInt32(c + 40, true);
          const types = base === 31 ? 4 * np : 0;   // マルチパッチは部分の種類の表がある
          const ptsAt = c + 44 + 4 * np + types;
          if (np < 0 || n < 0 || ptsAt - c + n * 16 > len) throw new Error('部分・点の数が不正');
          const starts: number[] = [];
          for (let k = 0; k < np; k++) starts.push(dv.getInt32(c + 44 + 4 * k, true));
          let prevEnd = 0;   // 【0.952】部分の始まりは前の部分の終わりより前へ戻さない (規格では増えていく並び)
          for (let k = 0; k < np && !over; k++) {
            const a = Math.max(prevEnd, Math.min(n, starts[k])), b = k + 1 < np ? Math.max(a, Math.min(n, starts[k + 1])) : n;
            prevEnd = b;
            if (b - a > budget) { over = true; break; }
            budget -= b - a;
            const ptype = base === 31 ? dv.getInt32(c + 44 + 4 * np + 4 * k, true) : -1;
            const vs: InstanceType<typeof CadPolyline.Vertex>[] = [];
            for (let q = a; q < b; q++) {
              const p = pt(ptsAt + q * 16);
              if (ok(p)) vs.push(new CadPolyline.Vertex(p));
            }
            if (vs.length === 0) continue;
            meta.points += vs.length;
            if (vs.length === 1) { ents.push(new CadPoint(vs[0].point, props(i))); continue; }
            if (base === 31 && (ptype === 0 || ptype === 1)) {
              // 三角形の帯 (0)・扇 (1): 三角形ごとに閉じた線で描く
              for (let q = 2; q < vs.length; q++) {
                const tri = ptype === 0 ? [vs[q - 2], vs[q - 1], vs[q]] : [vs[0], vs[q - 1], vs[q]];
                ents.push(new CadPolyline(tri.map(v => new CadPolyline.Vertex(v.point)), true, props(i)));
              }
              meta.parts++;
              continue;
            }
            // 面の輪は始点と終点が同じ点。閉じた線にして最後の点を落とす
            const closed = base !== 3;
            if (closed && vs.length > 2) {
              const f = vs[0].point, l = vs[vs.length - 1].point;
              if (f.x === l.x && f.y === l.y) vs.pop();
              else meta.openRings++;   // 【追加 0.969】規格違反。閉じた線として描く
            }
            ents.push(new CadPolyline(vs, closed, props(i)));
            meta.parts++;
          }
        } else {
          throw new Error('知らない図形の種類 (' + t + ')');
        }
      } catch (e) {
        ParseWarn.skip('記録 ' + (i + 1), e);
      }
      off = c + len;
    }
    if (meta.numberGaps) meta.recNos = recNos;
    if (over) ParseWarn.skip('記録 ' + idx + ' から後ろ', new Error('頂点の数が上限 (' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ') を超えたので読むのをやめた'));
    if (meta.records === 0 && h.fileWords * 2 > 100) throw new FormatError('図形の記録を読めませんでした');
    // 【追加 0.969】記録が 1 件も無い Shapefile (規格では範囲の値も決まっていない)
    if (meta.records === 0) throw new UserError('図形の記録が 1 件もない (空の) Shapefile です。');
    if (ents.length === 0 && meta.records > 0 && meta.nulls === meta.records) throw new UserError('図形がすべて「なし」(Null) です。');
    const layers: Record<string, CadLayer> = {};
    Object.defineProperty(layers, layerName, { value: new CadLayer(layerName, CadColor.byIndex(7), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
    const doc = new CadDocument(new CadHeader({}), layers, {}, ents, [], {});
    doc._shp = meta;
    return doc;
  },
  /** 【追加 0.972】記録 1 件 (見出しの位置 off) の Z・M の範囲と頂点の数。Z・M の無い種類・省いた M は null。
   *  M の「値なし」(-10^38 より小さい) は数えない (すべて値なしなら mNoData)。 */
  recordZM(dv: DataView, off: number): { n: number; z: number[] | null; m: number[] | null; mNoData: boolean } | null {
    if (off + 12 > dv.byteLength) return null;
    const len = dv.getInt32(off + 4, false) * 2, c = off + 8;
    if (len < 4 || c + len > dv.byteLength) return null;
    const t = dv.getInt32(c, true), base = shpBaseType(t);
    const hasZ = (t >= 11 && t <= 18) || t === 31, hasM = shpHasM(t);
    if (t === 0 || base < 0) return null;
    const f = (o: number) => dv.getFloat64(o, true);
    const rangeOf = (at: number, n: number, noData: boolean) => {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < n; k++) { const v = f(at + 8 * k); if (!Number.isFinite(v) || (noData && v < SHP_NO_DATA)) continue; lo = Math.min(lo, v); hi = Math.max(hi, v); }
      return lo <= hi ? [lo, hi] : null;
    };
    if (base === 1) {
      const z = hasZ && len >= 28 ? [f(c + 20), f(c + 20)] : null;
      const mAt = hasZ ? 28 : 20;
      const m = hasM && len >= mAt + 8 ? rangeOf(c + mAt, 1, true) : null;
      return { n: 1, z, m, mNoData: hasM && len >= mAt + 8 && !m };
    }
    let n: number, after: number;
    if (len < (base === 8 ? 40 : 44)) return null;   // 【追加 0.977】数の欄まで無い記録
    if (base === 8) { n = dv.getInt32(c + 36, true); after = 40 + 16 * n; }
    else {
      const np = dv.getInt32(c + 36, true); n = dv.getInt32(c + 40, true);
      if (np < 0) return null;   // 【追加 0.977】部分の数が負 (0.976 は負の位置を読んで例外になった)
      after = 44 + 4 * np + (base === 31 ? 4 * np : 0) + 16 * n;
    }
    if (n < 0 || after > len) return null;
    let z: number[] | null = null;
    if (hasZ && after + 16 + 8 * n <= len) { z = rangeOf(c + after + 16, n, false); after += 16 + 8 * n; }
    const mOk = hasM && after + 16 + 8 * n <= len;   // M は省ける (仕様の「optional」)
    const m = mOk ? rangeOf(c + after + 16, n, true) : null;
    return { n, z, m, mNoData: mOk && !m };
  },
  /** 【追加 0.972】3D の表示のために、Z 付き・マルチパッチの図形を (X, Y, Z) で読む。Z の無い種類は null。
   *  線・面の輪は lines、マルチパッチの三角形の帯・扇は tris (3 点ずつ)、点は pts。頂点の数は max までで打ち切る */
  read3d(buffer: ArrayBuffer, max = CAD_EXPAND_DOC_ENTITIES, offsets?: number[] | null): { lines: number[][][]; tris: number[][]; pts: number[][]; cut: boolean } | null {
    const dv = new DataView(buffer);
    const h = ShpReader.header(dv);
    if (!((h.shapeType >= 11 && h.shapeType <= 18) || h.shapeType === 31)) return null;
    const out = { lines: [] as number[][][], tris: [] as number[][], pts: [] as number[][], cut: false };
    const end = Math.min(buffer.byteLength, h.fileWords >= 50 ? h.fileWords * 2 : buffer.byteLength);
    // f はリトルエンディアンの実数。fin はどれも描ける数か (1e300 以上の「値なし」を除く)
    const f = (o: number) => dv.getFloat64(o, true);
    const fin = (...v: number[]) => v.every(x => Number.isFinite(x) && Math.abs(x) < 1e300);
    let off = 100, budget = max, k0 = 0;
    // 【変更 0.977】索引 (.shx) で読んだ記録の位置があればそれに従う (記録の間に空きのある本体で、2D と同じ記録を描く)
    const useOffs = offsets?.length ? offsets : null;
    while (useOffs ? k0 < useOffs.length : off + 8 <= end) {
      if (useOffs) off = useOffs[k0++];
      const len = dv.getInt32(off + 4, false) * 2, c = off + 8;
      if (len < 4 || c + len > buffer.byteLength) break;
      off = c + len;
      const t = dv.getInt32(c, true), base = shpBaseType(t);
      if (!((t >= 11 && t <= 18) || t === 31)) continue;
      if (base === 1) { if (len >= 28 && fin(f(c + 4), f(c + 12), f(c + 20))) { out.pts.push([f(c + 4), f(c + 12), f(c + 20)]); budget--; } }
      else if (base === 8) {
        const n = dv.getInt32(c + 36, true), zAt = c + 40 + 16 * n + 16;
        if (n < 0 || zAt - c + 8 * n > len) continue;
        for (let k = 0; k < n; k++) { const p = [f(c + 40 + 16 * k), f(c + 48 + 16 * k), f(zAt + 8 * k)]; if (fin(...p)) out.pts.push(p); }
        budget -= n;
      } else {
        const np = dv.getInt32(c + 36, true), n = dv.getInt32(c + 40, true);
        const ptsAt = c + 44 + 4 * np + (base === 31 ? 4 * np : 0), zAt = ptsAt + 16 * n + 16;
        if (np < 0 || n < 0 || zAt - c + 8 * n > len) continue;
        const P = (q: number) => [f(ptsAt + 16 * q), f(ptsAt + 16 * q + 8), f(zAt + 8 * q)];
        let prev = 0;
        for (let k = 0; k < np; k++) {
          const a = Math.max(prev, Math.min(n, dv.getInt32(c + 44 + 4 * k, true)));
          const b = k + 1 < np ? Math.max(a, Math.min(n, dv.getInt32(c + 48 + 4 * k, true))) : n;
          prev = b;
          const vs: number[][] = [];
          for (let q = a; q < b; q++) { const p = P(q); if (fin(...p)) vs.push(p); }
          const ptype = base === 31 ? dv.getInt32(c + 44 + 4 * np + 4 * k, true) : -1;
          if (ptype === 0 || ptype === 1) {
            for (let q = 2; q < vs.length; q++) out.tris.push(...(ptype === 0 ? [vs[q - 2], vs[q - 1], vs[q]] : [vs[0], vs[q - 1], vs[q]]));
          } else if (vs.length >= 2) out.lines.push(base === 3 || vs.length < 3 ? vs : (vs[0][0] === vs[vs.length - 1][0] && vs[0][1] === vs[vs.length - 1][1] ? vs : vs.concat([vs[0]])));
          budget -= vs.length;
        }
      }
      if (budget <= 0) { out.cut = true; break; }
    }
    return out;
  }
};
