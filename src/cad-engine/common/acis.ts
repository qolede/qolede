// 【追加 0.1089】ACIS (3D のソリッド・リージョン・ボディ・サーフェスの形の中身) を読み、上から見た辺 (ワイヤーフレーム) を描く。
// 0.1088 までは「描けない 3D のソリッド」と数えるだけで、何も描かなかった。
// 形の中身は 2 通り:
//   ・SAT (文字): R2000〜R2010 の DWG (版 1) と DXF の 1・3。文字は 0x21〜0x7E を 0x9F から引いて隠してある (タブは空白)
//   ・SAB (バイナリ): R2007〜R2010 の DWG (版 2) と、R2013 以降の DXF の ACDSDATA (ASM_Data)。頭は "ACIS BinaryFile" か "ASM BinaryFile"
// どちらも「記録」(型の名前・値の並び・終わり) の列で、記録どうしは番号 ($n) で指し合う。ここでは辺 (edge) を拾い、
// 両端の頂点 (vertex → point) と曲線 (straight・ellipse・intcurve の B スプライン) から線・円弧・折れ線を作る。
// 立体の変換 (body → transform) を当て、上から見た (X・Y) 図形にする。面の網掛けや隠れ線は描かない (AutoCAD の 2D ワイヤーフレームの表示)。
// 【変更 0.9481】記録の読み (SAT・SAB)・番号のたどり・曲線の点・球とトーラスの輪郭は rust/kernels (acis.rs) に移した。ここは部品を呼び、
// 返った数の並びから図形を作るだけ。0.9480 までの TypeScript は tests/unit/ref/acis-ts.ts に凍結し、wasm-kernels-9481.test.ts が同じ図形になるかを比べる。
// 並びは acadrust 0.6.9 (MPL-2.0) の src/entities/acis (sab.rs の札の表・parser.rs の頭の行) と acad-ts 3.10 (MIT) の
// DwgObjectReader._readModelerGeometry、ODA の DWG 仕様書 5.4.1 の 3DSOLID で確かめた。コードは写していない。
import { CAD_ACIS_BYTES, CAD_ACIS_EDGES, CAD_ACIS_RECORDS, CAD_ACIS_SPLINE_CTRL, CAD_ACIS_SPLINE_KNOTS } from '../../common/limits';
import { withKernels } from '../../common/wasm/kernels';
import { CadArc, CadCircle, CadEntity, CadLine, CadPolyline, EntityProperties, Point2D } from './model';

/*
 * 【変更 0.9481】読んだ ACIS。記録そのものは部品の中で使い終わり、上から見た辺の数の並び (prims) だけを持つ。
 * version は頭の版、count は記録の数、binary は SAB か。wireErr は辺を作る途中で 0.9480 までの TypeScript が例外で止まった所 (acisWireframe が投げる)
 */
export interface AcisDoc { version: number; count: number; binary: boolean; prims: Float64Array; wireErr?: Error }

/* SAT の隠した文字を戻す (DXF の 1・3、DWG の版 1 の塊) */
export function acisReveal(s: string) {
  let o = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    o += c > 0x20 && c < 0x7f ? String.fromCharCode(0x9f - c) : c === 9 ? ' ' : s[i];
  }
  return o;
}

const ascii = (u: Uint8Array, a: number, n: number) => { let s = ''; for (let i = 0; i < n && a + i < u.length; i++) s += String.fromCharCode(u[a + i]); return s; };   // 位置 a から n バイトを字にする

/* バイト列が SAB (バイナリ) か */
export function isSab(u: Uint8Array) {
  const h = ascii(u, 0, 15);
  return h === 'ACIS BinaryFile' || h.startsWith('ASM BinaryFile');
}

/* SAT・SAB を読む。読めなければ null */
export function parseAcis(u: Uint8Array | string): AcisDoc | null {
  if (typeof u !== 'string') {
    if (u.length > CAD_ACIS_BYTES) throw new RangeError('ACIS が大きすぎる (' + u.length + ' バイト)');
    return isSab(u) ? parseSab(u) : run(u, 1);   // 1 バイトを 1 字として SAT を読む (0.9480 までは文字列にしてから読んだ)
  }
  if (u.length > CAD_ACIS_BYTES) throw new RangeError('ACIS が大きすぎる (' + u.length + ' 文字)');
  return parseSat(u);
}

/* SAT (文字) を読む。文字は UTF-16 のまま部品に置く (DXF の文字は日本語を含むことがあり、@ の長さも UTF-16 の字の数) */
export function parseSat(text: string): AcisDoc | null {
  const w = new Uint16Array(text.length);
  for (let i = 0; i < text.length; i++) w[i] = text.charCodeAt(i);
  return run(new Uint8Array(w.buffer), 0, text.length);
}

/* SAB (バイナリ) を読む */
export function parseSab(u: Uint8Array): AcisDoc | null { return run(u, 2); }

/* 部品で読む。mode: 0 = UTF-16 の SAT (n は字の数)、1 = バイトの SAT、2 = SAB */
function run(bytes: Uint8Array, mode: number, n = bytes.length): AcisDoc | null {
  return withKernels((k, put) => {
    const d = put(bytes);
    const st = k.acis_wire(d.ptr, n, mode, CAD_ACIS_RECORDS, CAD_ACIS_EDGES, CAD_ACIS_SPLINE_KNOTS, CAD_ACIS_SPLINE_CTRL);
    if (st === 1) return null;
    if (st === 2) throw new RangeError('SAB の終わりを越えた');
    if (st === 3) throw new RangeError('SAB の知らない札 (0x' + k.acis_err_tag().toString(16) + ')');
    if (st === 4) throw new RangeError('ACIS の記録が多すぎる');
    if (st === 5) {
      // 0.9480 までは、向きが無限大の球・トーラスで null の向きを読み、辺を作る所 (acisWireframe) が TypeError で止まった。同じ所で同じ例外にする
      return { version: NaN, count: 0, binary: mode === 2, prims: new Float64Array(0), wireErr: new TypeError("Cannot read properties of null (reading '2')") };
    }
    const f = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    return { version: f[0], count: f[1], binary: mode === 2, prims: f.subarray(2) };
  });
}

/* ACIS の辺を上から見た図形にする。props は元の図形 (色・画層) のもの。辺の無い立体 (球など) は空の配列 */
export function acisWireframe(doc: AcisDoc, props: EntityProperties): CadEntity[] {
  if (doc.wireErr) throw doc.wireErr;
  const f = doc.prims, out: CadEntity[] = [];
  for (let i = 0; i < f.length;) {
    switch (f[i]) {
      case 1: out.push(new CadLine(new Point2D(f[i + 1], f[i + 2]), new Point2D(f[i + 3], f[i + 4]), props)); i += 5; break;
      case 2: out.push(new CadCircle(new Point2D(f[i + 1], f[i + 2]), f[i + 3], props)); i += 4; break;
      case 3: out.push(new CadArc(new Point2D(f[i + 1], f[i + 2]), f[i + 3], f[i + 4], f[i + 5], props)); i += 6; break;
      case 4: {
        const n = f[i + 1], v: InstanceType<typeof CadPolyline.Vertex>[] = [];
        for (let j = 0; j < n; j++) v.push(new CadPolyline.Vertex(new Point2D(f[i + 2 + 2 * j], f[i + 3 + 2 * j]), 0));
        out.push(new CadPolyline(v, false, props));
        i += 2 + 2 * n;
        break;
      }
      default: throw new RangeError('ACIS の部品の結果が読めない (' + f[i] + ')');
    }
  }
  return out;
}
