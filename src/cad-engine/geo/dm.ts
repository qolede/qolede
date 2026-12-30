// =================================================================================================
// 【追加 0.957】数値地形図データ (DM・拡張 DM) を読む (DmReader)。
// 【変更 0.9741】読み取り (レコードの分け・種類の見分け・図郭の見出し・要素・座標・注記・分類コードの名前・系・図郭の枠) は
//   rust/kernels/src/geo/dm.rs に移した (作者の依頼「DM・SIMA の読みを Rust/WebAssembly に移す」と方針「直すときに TS と Rust の両方を
//   触らずに済むように」、2026-12-18)。規格・見本で分かったことの説明も dm.rs にある。
//   ここは部品が返す図形の並びのとおりに図形 (CadEntity) を作り、知らせ (ParseWarn) を出すだけ。読み方を直すときは dm.rs だけを直す。
//   0.9731 までの TypeScript は tests/unit/ref/dm-ts.ts に凍結し、tests/unit/wasm-kernels-9741.test.ts が同じ結果かを比べる。
// =================================================================================================
import { FormatError, UserError } from '../../common/errors';
import { CAD_EXPAND_DOC_ENTITIES } from '../../common/limits';
import { withKernels, takeResult } from '../../common/wasm/kernels';
import { CadArc, CadCircle, CadColor, CadDocument, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, Point2D } from '../common/model';
import type { CadEntity } from '../common/model';

export const DM_TYPE_NAMES: Record<string, string> = { E1: '面', E2: '線', E3: '円', E4: '円弧', E5: '点', E6: '方向', E7: '注記', E8: '属性', E9: '(E9)' };


interface DmHistory { made: string; survey: string; device: string; approval: string; geodetic: number; frameCode: number; method: number; org: string }   // 図郭の作成・修正の履歴 1 つ
interface DmSheet {   // 図郭 1 つ
  id: string; name: string; level: number; title: string; mods: number;
  unit: number;                 // 座標値の単位 (1・10・999)
  ll: [number, number];         // 左下 [X 北, Y 東] (m、端数込み)
  ur: [number, number];         // 右上
  elements: number; records: number;   // 図郭 (b) に書かれた要素数・レコード数
  history: DmHistory[];
  neighbors: string[];
}
interface DmIndex { zone: number; planner: string; sheets: number; year: number; rule: string; version: number; codes: { use: number; std: number; note: string }[] }   // インデックスレコードの中身
/* 要素 1 つの属性 (図形を押したときに出す) */
export interface DmElem {
  t: string;        // E1〜E8
  c: number;        // 分類コード
  id: number;       // 要素識別番号
  fig: number;      // 図形区分
  data: number;     // 実データ区分
  acc: string;      // 精度区分 (2 桁)
  n: number;        // データ数
  av: number | null;  // 属性数値 (標高など。mm)
  ak: number;       // 属性区分
  got: string;      // 取得年月
  text: string;     // 注記の文字列・属性レコードの中身
  sheet: number;    // 図郭の番号 (sheets の添字)
  line: number;     // 要素レコードの行 (1 から)
  rx: number; ry: number;   // 代表点 (図の座標: x 東, y 北。無ければ NaN)
}
export interface DmMeta {   // DM の図面の情報
  index: DmIndex | null;
  sheets: DmSheet[];
  zone: number | null;          // 平面直角座標系の系 (分からなければ null)
  zoneWhy: string;              // 系の決め方の説明
  geodetic: number;             // 測地成果識別コード (0 日本測地系・1 世界測地系・2 変換。分からなければ -1)
  elems: DmElem[];
  counts: Record<string, number>;     // 要素の種類 (E1 など) ごとの数
  layers: { code: number; name: string; n: number }[];   // 分類コードごとの要素の数 (コードの順)
  grids: number; tins: number; attrs: number;
  bbox: number[] | null;        // 図郭の範囲 [Xmin, Ymin, Xmax, Ymax] (測量の向き)
  lines: number;
  encoding: string;
}


const UTF8 = new TextDecoder();
/* 部品の結果: JSON と図形の並び */
function dmCall(u8: Uint8Array, mode: number): { j: DmJson; ops: Float64Array } {
  return withKernels((k, put) => {
    const d = put(u8);
    k.dm_read(d.ptr, d.len, mode, CAD_EXPAND_DOC_ENTITIES);
    const j = JSON.parse(UTF8.decode(takeResult(k))) as DmJson;
    const ops = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    return { j, ops };
  });
}
interface DmJson { meta: DmMeta; layerOf: [number, string][]; layers?: [string, number][]; lnames: string[]; strs: string[]; warns: [string, string][]; err?: [string, string] }   // 部品の返す形

/* 部品が返した図形の並び (dm.rs の説明) を図形にする。属性の組が同じ図形は 1 つの EntityProperties を分け合う */
function buildEntities(ops: Float64Array, lnames: string[], strs: string[]): CadEntity[] {
  const ents: CadEntity[] = [];
  const prs = new Map<number, EntityProperties>();
  let i = 0;
  while (i < ops.length) {
    const op = ops[i], pg = ops[i + 1], h = ops[i + 2], layer = lnames[ops[i + 3]];
    let pr = prs.get(pg);
    if (!pr) { pr = EntityProperties.of(String(h), layer, CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER); prs.set(pg, pr); }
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
      case 7: { const c = new Point2D(ops[i], ops[i + 1]); ents.push(new CadPoint(c, pr)); ents.push(new CadLine(c, new Point2D(ops[i + 2], ops[i + 3]), pr)); i += 4; break; }   // 方向 (E6)
      case 2: ents.push(new CadLine(new Point2D(ops[i], ops[i + 1]), new Point2D(ops[i + 2], ops[i + 3]), pr)); i += 4; break;
      case 3: ents.push(new CadCircle(new Point2D(ops[i], ops[i + 1]), ops[i + 2], pr)); i += 3; break;
      case 4: ents.push(new CadArc(new Point2D(ops[i], ops[i + 1]), ops[i + 2], ops[i + 3], ops[i + 4], pr)); i += 5; break;
      case 5: {
        // 注記 (縦書きは角度 + 90 度・下中央そろえ、横書きは中央そろえ。字隔と幅は部品が決めた値)
        const pos = new Point2D(ops[i], ops[i + 1]), hm = ops[i + 2], ang = ops[i + 3], vert = ops[i + 4] === 1, s = strs[ops[i + 7]];
        const tx = vert ? new CadText(pos, hm, s, ang + 90, 1.0, '', 0, 3, pos, true, pr) : new CadText(pos, hm, s, ang, 1.0, '', 0, 1, pos, false, pr);
        tx.literal = true;
        tx.fitSp = ops[i + 5];
        if (!vert) tx.halfSp = true;
        tx.fitW = ops[i + 6];
        ents.push(tx);
        i += 8;
        break;
      }
      case 6: {
        const pos = new Point2D(ops[i], ops[i + 1]);
        ents.push(Object.assign(new CadText(pos, ops[i + 2], strs[ops[i + 3]], 0, 1.0, '', 0, 0, new Point2D(ops[i], ops[i + 1]), pr), { literal: true }));
        i += 4;
        break;
      }
      default: throw new Error('DM の図形の並びが読めない (' + op + ')');
    }
  }
  return ents;
}
/* 部品の JSON の meta を整える (有限でない代表点は JSON では null) */
function fixMeta(m: DmMeta): DmMeta {
  for (const e of m.elems) { if (e.rx === null) e.rx = NaN; if (e.ry === null) e.ry = NaN; }
  return m;
}

/* 先頭が DM らしいか (最初の空でないレコードが I か M で、M なら次のレコードが図郭座標) */
export function looksLikeDm(u8: Uint8Array): boolean {
  return withKernels((k, put) => { const d = put(u8.subarray(0, Math.min(u8.length, 84 * 8 + 16))); return k.dm_looks(d.ptr, d.len) === 1; });
}
/* 【追加 0.1425】インデックスファイル (.dmi) の最初のインデックスレコード (I) の座標系 (1〜19)。無ければ null */
export function dmiZone(u8: Uint8Array): number | null {
  const z = withKernels((k, put) => { const d = put(u8.subarray(0, Math.min(u8.length, 84 * 4 + 8))); return k.dmi_zone(d.ptr, d.len); });
  return z ? z : null;
}
/* 分類コードの名前 (表に無ければ空文字。表は dm_codes.rs) */
export function dmCodeName(code: number): string {
  return withKernels(k => { k.dm_code_name(code); return UTF8.decode(takeResult(k)); });
}

export const DmReader = {
  /* レコードを読む。図 (entities) と要素の属性 (meta) を返す (図郭の枠は付けない。試験・地図) */
  read(u8: Uint8Array): { meta: DmMeta; ents: CadEntity[]; layerOf: Map<number, string> } {
    const { j, ops } = dmCall(u8, 0);
    for (const [a, b] of j.warns) ParseWarn.skip(a, new Error(b));
    return { meta: fixMeta(j.meta), ents: buildEntities(ops, j.lnames, j.strs), layerOf: new Map(j.layerOf) };
  },

  // DM のバイト列を読み、図形と画層 (分類ごと) と図郭の枠・図郭名をまとめた図面にする
  parse(buffer: ArrayBuffer, _fileName?: string): CadDocument {
    const { j, ops } = dmCall(new Uint8Array(buffer), 1);
    if (j.err?.[0] === 'format') throw new FormatError(j.err[1]);
    for (const [a, b] of j.warns) ParseWarn.skip(a, new Error(b));
    if (j.err) throw new UserError(j.err[1]);
    const layers: Record<string, CadLayer> = {};
    for (const [name, aci] of j.layers || []) {
      Object.defineProperty(layers, name, { value: new CadLayer(name, CadColor.byIndex(aci), true, true, '', -1.0), enumerable: true, writable: true, configurable: true });
    }
    const doc = new CadDocument(new CadHeader({}), layers, {}, buildEntities(ops, j.lnames, j.strs), [], {});
    doc._dm = fixMeta(j.meta);
    return doc;
  }
};
