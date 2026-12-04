// =================================================================================================
// 【追加 0.947】ESRI Shapefile の図形 (.shp) を読む (ShpReader)。
//   規格: ESRI Shapefile Technical Description (1998)。ヘッダー 100 バイト (ファイルコード 9994 は大きい方の端から、
//   版 1000・図形の種類・範囲は小さい方の端から)。記録は「番号・長さ (16 ビット語)」の見出し 8 バイト (大きい方の端から) と中身。
//   図形の種類: 0 なし、1 点、3 線、5 面、8 複数点、11・13・15・18 は Z 付き、21・23・25・28 は M 付き、31 マルチパッチ。
//   Z と M は平面の図には使わない (Z の範囲だけ数える)。マルチパッチは面 (三角形の帯・扇・輪) の外形を線で描く。
//   属性 (.dbf)・座標系 (.prj)・文字コード (.cpg) は本体の側 (src/app/50-shapefile.ts) が同じフォルダから読む。
//   図形の handle は記録の順番 (0 から)。.dbf の行の順番と同じなので、本体は handle で属性の行を引く。
// 【変更 0.969】規格書と突き合わせた直し: 記録が 1 件も無いファイル (長さ 50 語) は後ろのごみを読まない・その旨を出す。
//   ヘッダーと違う種類の記録・番号の飛び (1 から続き番号のはず)・閉じていない輪を数える (描くのは今までどおり)。
//   M 付き・Z 付きはヘッダーの M の範囲も持つ (-10^38 より小さい値は「値なし」)。
// =================================================================================================
import { FormatError, UserError } from '../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../common/limits';
import { CadColor, CadDocument, CadHeader, CadLayer, CadPoint, CadPolyline, EntityProperties, ParseWarn, Point2D } from './00-model';
import type { CadEntity } from './00-model';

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
  layer: string;          // 図形を置いたレイヤーの名前
}

export const SHP_TYPE_NAMES: Record<number, string> = {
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
export function shpHasM(t: number) { return (t >= 11 && t <= 18) || (t >= 21 && t <= 28) || t === 31; }
/** 【追加 0.969】規格の「値なし」: -10^38 より小さい浮動小数点数 (いまは M だけに使う) */
export const SHP_NO_DATA = -1e38;

export const ShpReader = {
  /** ヘッダーを確かめる。違えば FormatError */
  header(dv: DataView) {
    if (dv.byteLength < 100) throw new FormatError('Shapefile のヘッダー (100 バイト) がありません');
    if (dv.getInt32(0, false) !== 9994) throw new FormatError('Shapefile のファイルコード (9994) がありません');
    const version = dv.getInt32(28, true);
    const shapeType = dv.getInt32(32, true);
    if (!(shapeType in SHP_TYPE_NAMES)) throw new FormatError('知らない図形の種類です (' + shapeType + ')');
    const f = (o: number) => dv.getFloat64(o, true);
    return { version, shapeType, fileWords: dv.getInt32(24, false), bbox: [f(36), f(44), f(52), f(60)], z: [f(68), f(76)], m: [f(84), f(92)] };
  },
  parse(buffer: ArrayBuffer, fileName: string): CadDocument {
    const dv = new DataView(buffer);
    const h = ShpReader.header(dv);
    const layerName = (String(fileName || 'shape').split(/[\\/]/).pop() || 'shape').replace(/\.shp$/i, '') || 'shape';
    const props = (i: number) => EntityProperties.of(String(i), layerName, CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
    const ents: CadEntity[] = [];
    const meta: ShpMeta = { shapeType: h.shapeType, typeName: SHP_TYPE_NAMES[h.shapeType], records: 0, nulls: 0, parts: 0, points: 0,
      bbox: h.bbox, zRange: (h.shapeType >= 11 && h.shapeType <= 18) || h.shapeType === 31 ? h.z : null,
      mRange: shpHasM(h.shapeType) ? h.m.map(v => Number.isFinite(v) && v >= SHP_NO_DATA ? v : null) : null,
      typeMismatch: 0, numberGaps: 0, openRings: 0, layer: layerName };
    // ファイルの長さはヘッダーの値より実際の大きさを信じる (途中で切れたファイルでも、読める所までは描く)
    // 【変更 0.969】長さ 50 語 (ヘッダーだけ = 記録なし) なら後ろは読まない (0.968 は 50 語ちょうどのとき、後ろのごみまで読んだ)
    const end = Math.min(buffer.byteLength, h.fileWords >= 50 ? h.fileWords * 2 : buffer.byteLength);
    let off = 100, idx = 0;
    const pt = (o: number) => new Point2D(dv.getFloat64(o, true), dv.getFloat64(o + 8, true));
    const ok = (p: Point2D) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 1e300 && Math.abs(p.y) < 1e300;
    // 【0.952】頂点の数の合計の上限。部分の始まりが前へ戻る記録で、同じ点を何度も数えて膨らむのを止める
    let budget = CAD_EXPAND_DOC_ENTITIES, over = false;
    while (off + 8 <= end && !over) {
      const len = dv.getInt32(off + 4, false) * 2;   // 中身の長さ (バイト)
      const c = off + 8;
      if (len < 4 || c + len > buffer.byteLength) {
        ParseWarn.skip('記録 ' + (idx + 1), new Error(len < 4 ? '長さが不正' : 'ファイルの終わりで切れている'));
        break;
      }
      const i = idx++;
      meta.records++;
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
    if (over) ParseWarn.skip('記録 ' + idx + ' から後ろ', new Error('頂点の数が上限 (' + CAD_EXPAND_DOC_ENTITIES.toLocaleString() + ') を超えたので読むのをやめた'));
    if (meta.records === 0 && h.fileWords * 2 > 100) throw new FormatError('図形の記録を読めませんでした');
    // 【追加 0.969】記録が 1 件も無い Shapefile (規格では範囲の値も決まっていない)
    if (meta.records === 0) throw new UserError('図形の記録が 1 件もない (空の) Shapefile です。');
    if (ents.length === 0 && meta.records > 0 && meta.nulls === meta.records) throw new UserError('図形がすべて「なし」(Null) です。');
    const layers: Record<string, CadLayer> = {};
    Object.defineProperty(layers, layerName, { value: new CadLayer(layerName, CadColor.byIndex(7), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
    const doc = new CadDocument(new CadHeader({}), layers, {}, ents, [], {});
    doc._shp = meta;
    return doc;
  }
};
