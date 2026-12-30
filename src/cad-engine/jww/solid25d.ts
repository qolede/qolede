// =================================================================================================
// 【追加 0.4303】Jw_cad の 2.5D (高さ・奥行の文字) から立体の線 (ワイヤーフレーム) を作る。
//
// Jw_cad の 2.5D は、平面図の線の端に「高さ」の文字 (属性のフラグ 0x8000) を書いて、線を立ち上げる仕組み。
// 決まりは、PC の見本 Ａマンション25d.jww (Jw_cad が描いた 2.5D のアイソメ図のレイヤを持つ) と突き合わせて確かめた:
// この決まりで作った線を平行投影すると、Jw_cad のアイソメ図の線の端の 92% が 0.01 mm 以内で重なる (残りは屋根の瓦の線など、
// Jw_cad の図の側で足した線)。
//   ・平面のレイヤ: 線の端と同じ位置 (同じレイヤ) にある文字「a , b」が、その端の 2 つの高さ (1 つだけなら a = b)。
//     線は高さ a と高さ b の 2 本になり、端と端は縦の線で結ぶ。文字の無い端は、同じ線のもう一方の端の高さ。両方無ければ高さ 0。
//     円・円弧は中心の文字 (Qiita の記事「Jw_cad のバイナリを 99.91% リバエン」の 2.5D の説明と同じ)。
//   ・立面のレイヤ: 線色 5 の線 (平面での立面の位置) と線色 6 の点 (立面図の原点) があるレイヤ。線色 5 の点があればそこが平面の原点
//     (無ければ線の始点)。立面図の横は線の向き (原点が線の終点なら終点から始点へ)、縦は高さ。文字「a , b」は奥行 (線の向きの右が正)。
//   ・高さ・奥行の単位は見出しの「2.5D の計算単位」(0 は m、それ以外は mm)。図形の位置は用紙の mm × レイヤグループの縮尺。
// 文字に英字の付いた書き方 (管の d・D・t・T、球の g)、3 つ以上の数 (円の傾き・螺旋など)、1000 m 以上の数は形が分からないので描かず数える。
// 線色 5 の線があっても線色 6 の点の無いレイヤは平面として扱う (Jw_cad がどこを立面図の原点にするか分からない)。
// 【変更 0.10991】文字の読みと線の計算は計算の部品 (rust/kernels の jww_25d.rs) に移した。TS は図形と文字を数の並びに詰め、返った並びから
//   レイヤの線を作るだけ。0.10990 までの TS (jww25dValues・curvePoints・build の計算) は tests/unit/ref/jww25d-10991/jww-25d.ts
// =================================================================================================
import { CadArc, CadCircle, CadEllipse, CadEntity, CadLine, CadPoint } from '../common/model';
import { JWW_25D_MAX_MM } from '../../common/limits';
import { takeF64, utf16Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.10991】

/* 2.5D の文字 1 つ (読むときに集める。位置は文字の始点、用紙の mm) */
export interface Jww25dLabel { layer: string; x: number; y: number; text: string }
/* レイヤ 1 つの立体の線。segs は 1 本ごとに始点・終点の x・y・z (m、origin を引いた値)、cols は 1 本ごとの RGB */
export interface Jww25dLayer { name: string; on: boolean; segs: Float32Array; cols: Uint8Array; elevation: boolean; labels: number }
/* CadDocument._jww.d25 */
export interface Jww25d { origin: [number, number]; unit: 'm' | 'mm'; layers: Jww25dLayer[]; labels: number; skipped: number; skippedSamples: string[] }

const W = 13;   // 図形 1 つの数 (cad/jww/solid25d.rs の W)

/* 「a , b」・「a」を [a, b] (mm) にする。描けない書き方は null */
export function jww25dValues(text: string, unitMm: number): [number, number] | null {
  const r = withKernels((k, put) => { k.jww_25d_values(put(utf16Bytes(text)).ptr, text.length, unitMm, JWW_25D_MAX_MM); return takeF64(k); });
  return r.length === 2 ? [r[0], r[1]] : null;
}

export const Jww25dBuilder = {
  /*
   * entities: 図面の図形 (用紙に並べる前)。labels: 読むときに集めた 2.5D の文字。groupOf: レイヤの名前 → レイヤグループ。
   * scales: レイヤグループの縮尺の分母。unitMm: 2.5D の数の単位 (m なら 1000)。文字が 1 つも無ければ null
   */
  build(entities: CadEntity[], labels: Jww25dLabel[], groupOf: Map<string, number>, scales: number[], unitMm: number): Jww25d | null {
    if (!labels.length) return null;
    // 図形を詰める: 種類 (0 線・1 円・2 円弧・3 楕円・4 点), レイヤ, 線色, R, G, B, 形の値 7 個
    const layerIdx = new Map<string, number>(), names: string[] = [];
    const ents: number[] = [];
    for (const e of entities) {
      const kind = e instanceof CadLine ? 0 : e instanceof CadEllipse ? 3 : e instanceof CadArc ? 2 : e instanceof CadCircle ? 1 : e instanceof CadPoint ? 4 : -1;
      if (kind < 0) continue;
      const k = e._props.layerName;
      let li = layerIdx.get(k);
      if (li === undefined) { layerIdx.set(k, li = names.length); names.push(k); }
      const c = e._props.color, rgb = c && c.r !== undefined ? [c.r, c.g, c.b] : [0, 0, 0];
      const pen = e._props.penNumber;
      ents.push(kind, li, typeof pen === 'number' ? pen : NaN, rgb[0], rgb[1], rgb[2]);
      if (e instanceof CadLine) { const s = e.start(), t = e.end(); ents.push(s.x, s.y, t.x, t.y, 0, 0, 0); }
      else if (e instanceof CadEllipse) { const o = e.center(), m = e.majorAxisEndpoint(); ents.push(o.x, o.y, m.x, m.y, e.minorRatio(), e.startParam(), e.endParam()); }
      else if (e instanceof CadArc) { const o = e.center(); ents.push(o.x, o.y, e.radius(), e.startAngle(), e.endAngle(), 0, 0); }
      else if (e instanceof CadCircle) { const o = e.center(); ents.push(o.x, o.y, e.radius(), 0, 0, 0, 0); }
      else { const p = (e as CadPoint).position(); ents.push(p.x, p.y, 0, 0, 0, 0, 0); }
    }
    const labs = new Float64Array(labels.length * 4);
    let text = '';
    labels.forEach((l, i) => {
      labs[i * 4] = layerIdx.get(l.layer) ?? -1; labs[i * 4 + 1] = l.x; labs[i * 4 + 2] = l.y; labs[i * 4 + 3] = l.text.length;
      text += l.text;
    });
    const sc = names.map(n => { const g = groupOf.get(n); return g !== undefined && scales[g] > 0 ? scales[g] : 1; });
    const r = withKernels((k, put) => {
      const pe = put(new Uint8Array(new Float64Array(ents).buffer)), pl = put(new Uint8Array(labs.buffer));
      const pt = put(utf16Bytes(text)), ps = put(new Uint8Array(new Float64Array(sc).buffer));
      k.jww_25d(pe.ptr, ents.length / W, pl.ptr, labels.length, pt.ptr, text.length, ps.ptr, sc.length, unitMm, JWW_25D_MAX_MM);
      return takeF64(k);
    });
    if (!r.length) return null;
    const [nLayers, ox, oy, used, skipped, nSamples] = r;
    let o = 6;
    const skippedSamples: string[] = [];
    for (let i = 0; i < nSamples; i++) skippedSamples.push(labels[r[o++]].text.trim());
    const layers: Jww25dLayer[] = [];
    for (let i = 0; i < nLayers; i++) {
      const name = names[r[o]], elevation = r[o + 1] === 1, n = r[o + 2], ns = r[o + 3];
      o += 4;
      const segs = new Float32Array(ns * 6), cols = new Uint8Array(ns * 3);
      for (let j = 0; j < ns; j++, o += 9) {
        segs.set(r.subarray(o, o + 6), j * 6);
        cols.set(r.subarray(o + 6, o + 9), j * 3);
      }
      // 最初に出すのは 2.5D の文字のある・立面のレイヤ (ほかは高さ 0 の平面の線。Jw_cad が描いた 2.5D の図などが重なるので隠しておく)
      layers.push({ name, on: elevation || n > 0, segs, cols, elevation, labels: n });
    }
    return { origin: [ox, oy], unit: unitMm === 1 ? 'mm' : 'm', layers, labels: used, skipped, skippedSamples };
  }
};
