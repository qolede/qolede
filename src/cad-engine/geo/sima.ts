// =================================================================================================
// 【追加 0.956】SIMA (測量データ共通フォーマット) を読む (SimaReader)。
//   文字のファイル (多くは Shift_JIS、改行 CRLF)。1 行が 1 つの記録で、先頭の 3 文字 (記録の種類) とカンマ区切りの欄。
//   見本 (作者の手元のファイル) で確かめた記録:
//     G00,版(01 座標・02 縦横断),現場名,       ファイルの属性
//     Z00,…                                   注釈 (読み飛ばす)
//     A00, / A01,点番号,点名,X,Y,H, / A99,     座標 (X は北、Y は東。測量の向き。H は空欄のことがある)
//     D00,構成点の数,画地名,区分, / B01,点番号,点名, / D99,   画地 (B01 は A01 の点を指す。D00 の 2 つ目の欄に画地番号を書く書き方もある。0.1281)
//     H00, / H01,測点名,追加距離,地盤高,(空),区分(1 主要点・2 中間点), / H99,   縦断
//     I00, / I01,測点名,(空),中心の地盤高,(空), / I02,左|右,中心からの距離,標高, / I99,   横断
//   見本の無い記録: F00〜F99 (路線) は中の B01 の点を順に結んだ線にする (曲線の C01〜C03 は使わない)。
//   E00〜E99 (三斜) などは数えるだけ。
//   図 (CadDocument) の座標は x = Y (東)、y = X (北)。縦断・横断は平面の図の右に並べる。
//   図形の handle: 点 'P' + 番号、画地 'D' + 番号、路線 'F' + 番号、縦断 'H'、横断 'I' + 番号 (本体が押した図形を引く)。
//   【変更 0.9741】読み (文字コードの見分け・looksLikeSima・記録を読む・面積・縦断の倍率・図の並べ方) は rust/kernels/src/sima.rs に移した
//   (作者の方針: 読み・計算は Rust の 1 か所)。ここは部品の結果から図形と画層を作るだけ。0.9731 の TS は tests/unit/ref/sima-ts.ts。
// =================================================================================================
import { FormatError, UserError } from '../../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../common/limits';
import { CadColor, CadDocument, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, Point2D } from '../common/model';
import type { CadEntity } from '../common/model';
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9741】

export interface SimaPoint { no: string; name: string; x: number; y: number; h: number | null; line: number }   // 座標点 1 つ
export interface SimaParcel { name: string; kind: string; refs: number[]; missing: string[]; area: number; perim: number; line: number; declared: number }   // 画地 1 つ (refs は点の番号、missing は見つからない点の名前)
/* 【追加 0.1281】D00 の 2 つ目の欄 (構成点の数) と B01 の数が違う画地の数。数が合う画地が 1 つも無いファイルは、2 つ目の欄を
 *  画地番号として書いたもの (国土交通省 近畿地方整備局の用地の地図データの説明の例 D00,103,135-1,1) と見て 0 を返す */
export function simaCountMismatch(parcels: SimaParcel[]): number {
  const declared = parcels.filter(p => p.declared >= 0);
  const same = declared.filter(p => p.declared === p.refs.length + p.missing.length).length;
  return same ? declared.length - same : 0;
}
interface SimaRoute { name: string; refs: number[]; missing: string[]; line: number; curves: number }   // 路線 1 つ
interface SimaProfilePt { name: string; dist: number; h: number | null; kind: string }   // 縦断の点 1 つ
interface SimaSection { name: string; dist: number | null; h: number | null; pts: { side: string; d: number; h: number }[] }   // 横断 1 つ
export interface SimaMeta {   // SIMA の情報
  version: string;        // G00 の 2 つ目の欄 (01・02 など)
  title: string;          // 現場名 (G00 の 3 つ目の欄)
  encoding: string;       // 'utf-8' か 'shift_jis'
  points: SimaPoint[];
  parcels: SimaParcel[];
  routes: SimaRoute[];
  profile: SimaProfilePt[];
  profileK: number;       // 縦断の高さの倍率 (図の縦を何倍にしたか)
  sections: SimaSection[];
  others: Record<string, number>;   // 読まなかった記録の種類と数
  bbox: number[] | null;  // 点の範囲 [Xmin, Ymin, Xmax, Ymax] (測量の向き)
  lines: number;          // 行の数
}

const UTF8 = new TextDecoder();
const ENC = new TextEncoder();
interface SimaJson { meta: SimaMeta; pchars: string; layers?: [string, number][]; tchars?: string; warns: [string, string][]; err?: [string, string] }   // 部品の返す形
/* 部品で読む (mode 0 = バイトから read、1 = parse、2 = 文字 (UTF-8) から read) */
function simaCall(u8: Uint8Array, mode: number): { j: SimaJson; ops: Float64Array } {
  return withKernels((k, put) => {
    const d = put(u8);
    k.sima_read(d.ptr, d.len, mode, CAD_EXPAND_DOC_ENTITIES);
    const j = JSON.parse(UTF8.decode(takeResult(k))) as SimaJson;
    const ops = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    return { j, ops };
  });
}
/* 知らせを流し、メタを戻す。点は tape の頭から作る (sima.rs の説明)。有限でない面積・周長は文字で来る。戻り値の at は図形の始まり */
function finish(j: SimaJson, tape: Float64Array): { m: SimaMeta; at: number } {
  for (const [a, b] of j.warns) ParseWarn.skip(a, new Error(b));
  const m = j.meta, n = tape[0], pc = j.pchars, pts: SimaPoint[] = new Array(n);
  let o = 1, c = 0;
  for (let k = 0; k < n; k++, o += 6) {
    const no = pc.slice(c, c += tape[o + 4]), name = pc.slice(c, c += tape[o + 5]), h = tape[o + 2];
    pts[k] = { no, name, x: tape[o], y: tape[o + 1], h: Number.isNaN(h) ? null : h, line: tape[o + 3] };
  }
  m.points = pts;
  for (const p of m.parcels) { p.area = Number(p.area); p.perim = Number(p.perim); }
  return { m, at: o };
}

/* バイトを文字にする (UTF-8 として正しければ UTF-8、ほかは Shift_JIS) */
export function simaDecode(u8: Uint8Array): { text: string; encoding: string } {
  return withKernels((k, put) => {
    const d = put(u8);
    const utf8 = k.sima_decode(d.ptr, d.len) === 1;
    return { text: UTF8.decode(takeResult(k)), encoding: utf8 ? 'utf-8' : 'shift_jis' };
  });
}
/* 先頭の数行が SIMA らしいか (G00・A00・A01・D00・H00・I00・F00 のどれかで始まる行が、空でない最初の 5 行にある) */
export function looksLikeSima(text: string): boolean {
  return withKernels((k, put) => { const d = put(ENC.encode(text)); return k.sima_looks(d.ptr, d.len) === 1; });
}
/* 【追加 0.9741】座標の記録 (A01) があるか (地図に重ねる候補を選ぶ。ファイルの頭だけを渡す) */
export function simaHasPoints(u8: Uint8Array): boolean {
  return withKernels((k, put) => { const d = put(u8); return k.sima_has_points(d.ptr, d.len) === 1; });
}

export const SimaReader = {
  /* 文字を記録に分けて読む (図にはしない。試験で使う) */
  read(text: string, encoding = 'utf-8'): SimaMeta {
    const { j, ops } = simaCall(ENC.encode(text), 2);
    const { m } = finish(j, ops);
    m.encoding = encoding;
    return m;
  },
  /* 【追加 0.9741】バイトから読む (地図への重ね) */
  readBytes(u8: Uint8Array): SimaMeta {
    const { j, ops } = simaCall(u8, 0);
    return finish(j, ops).m;
  },

  // SIMA の文字を読み、座標の点 (A01)・区画の線 (D00〜)・路線などを図形と画層にする
  parse(buffer: ArrayBuffer, _fileName?: string): CadDocument {
    const { j, ops } = simaCall(new Uint8Array(buffer), 1);
    if (j.err?.[0] === 'format') throw new FormatError(j.err[1]);
    const { m: meta, at } = finish(j, ops);
    if (j.err) throw new UserError(j.err[1]);
    const layers: Record<string, CadLayer> = {};
    for (const [name, aci] of j.layers!) Object.defineProperty(layers, name, { value: new CadLayer(name, CadColor.byIndex(aci), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
    const lnames = j.layers!.map(x => x[0]), tc = j.tchars!;
    // 部品が並べた図形 (sima.rs の説明) を作る。属性は図形ごと (色・線の太さはレイヤどおり)
    const ents: CadEntity[] = [];
    let i = at, tcAt = 0;
    while (i < ops.length) {
      const op = ops[i], hn = ops[i + 2];
      const pr = EntityProperties.of(String.fromCharCode(ops[i + 1]) + (hn >= 0 ? String(hn) : ''), lnames[ops[i + 3]], CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER);
      i += 4;
      switch (op) {
        case 0: {
          const closed = ops[i] === 1, n = ops[i + 1];
          i += 2;
          const vs: InstanceType<typeof CadPolyline.Vertex>[] = new Array(n);
          for (let q = 0; q < n; q++, i += 2) vs[q] = new CadPolyline.Vertex(new Point2D(ops[i], ops[i + 1]));
          ents.push(new CadPolyline(vs, closed, pr));
          break;
        }
        case 1: ents.push(new CadPoint(new Point2D(ops[i], ops[i + 1]), pr)); i += 2; break;
        case 2: ents.push(new CadLine(new Point2D(ops[i], ops[i + 1]), new Point2D(ops[i + 2], ops[i + 3]), pr)); i += 4; break;
        case 8: {
          // ha 1・va 2 = 中央そろえ、ha 0・va 0 = 左下 (CadText の DXF と同じ決まり)
          const x = ops[i], y = ops[i + 1], c = ops[i + 4] === 1;
          ents.push(Object.assign(new CadText(new Point2D(x, y), ops[i + 2], tc.slice(tcAt, tcAt += ops[i + 5]), ops[i + 3], 1.0, '', c ? 1 : 0, c ? 2 : 0, new Point2D(x, y), pr), { literal: true }));
          i += 6;
          break;
        }
        default: throw new Error('SIMA の部品の結果が読めない (' + op + ')');
      }
    }
    const doc = new CadDocument(new CadHeader({}), layers, {}, ents, [], {});
    doc._sima = meta;
    return doc;
  }
};
