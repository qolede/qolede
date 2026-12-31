// =================================================================================================
// 【追加 0.1481】DOS 版 Jw_cad の図面 (JWC、先頭 "jw_cad(c)data") の読み取り。
//   0.190〜0.1480 は同梱の ezjww (MIT、Rust → WASM) で DXF の文字列に直し、それを DxfReader で読んでいた。
//   0.1481 から、ezjww 0.7.14 の JWC の部分 (crates/ezjww-core/src/jwc/ の header・layout・reader・parser・normalize、
//   docs/JWC_FORMAT.md) をこの TypeScript に移し、DXF を通さずに JWW と同じ図形 (線の色・線種・太さ・レイヤ名) に直す。
//   ezjww は試験の答え合わせに使う (tests/unit/jwc-1481.test.ts。図形の数・座標・文字を比べる)。
/*! JWC の読み取りの移植元: ezjww 0.7.14。Copyright (c) k-tanaka and contributors、MIT License (https://github.com/monozukuri-ai/ezjww)。 */
//
// 作り (JWC_FORMAT.md):
//   ・先頭 40 バイトの署名。22 バイト目が 'f' なら見出し 2,421 バイト (グループの縮尺が f32 × 16)、'.' なら 2,389 バイト (u16 × 16)。
//   ・見出しの 200・400・600 バイト目から 199 バイトずつの CSV (図形の数・用紙・書込みレイヤ、設定、文字列の置き場の番地)。
//     800 から仮点の X (f32 × 101)、1204 から Y、1608 からレイヤ (1 バイト × 101)。1709 から文字の大きさの表 (色・幅・高さ・間隔 × 11)。
//     1797 からグループの縮尺、続いて編集の状態 272 バイト・表示の状態 272 バイト・書込みレイヤ 16 バイト。
//   ・見出しのあとに 線 22 バイト × n、円・円弧 32 バイト × n、文字 24 バイト × n、文字列の置き場、点 12 バイト × n、名前 2,304 バイト
//     (レイヤ名 8 バイト × 256、グループ名 16 バイト × 16)。ここでちょうどファイルが終わる。
//   ・座標は用紙の幅を 518 (CSV の 30 番目。678 のことも) とする単位。用紙の mm で、用紙の真ん中を原点にする (ezjww の paper_millimeters)。
//
// ezjww と変えた所 (JWW と同じ描き方にするため):
//   ・線色は JWW と同じ (印刷向けの色と、⚙ で切り替える Jw_cad の画面の色)。ezjww は DXF の色番号 132・18・92… に置き換えていた。
//   ・線種 4〜9 は JWW の既定の形 (ezjww も仮の形)。2・3 は ezjww が Jw_cad の DXF 出力で確かめた形 (1.25 mm・2.5 mm の破線)。
//   ・仮点は描かない (Jw_cad は印刷しない。JWW の仮点と同じ)。ezjww は DXF の点にしていた。
//   ・書込みレイヤは非表示でも描く (JWW と同じ。Jw_cad は書込みレイヤを隠せない)。
//   ・改行 (CR LF) を含む文字は行ごとに分けて描く。ezjww は DXF の TEXT に \P と書き、DxfReader は改行しなかった。
//     行の間隔は記録に無いので、字の高さの 1.5 倍にした (見本に改行のある文字が無く、確かめていない)。
//
// 【変更 0.1600】見出しと記録の読み取り (作りの確かめ・断る理由) は rust/kernels (WebAssembly) の jwc_read で行う (作者の方針「速さが
//   同程度なら WebAssembly」)。0.1599 までの TypeScript をそのまま写し、結果・断る理由とその順は同じ (試験 tests/unit/wasm-kernels-1600.test.ts が
//   tests/unit/ref/jwc-ts.ts と比べる)。文字 (CP932) の読み・用紙の mm に直す所・図面にする所はこれまでどおり TypeScript。
// 【変更 0.9942】記録を図形にする所 (用紙の mm に直す・円弧の形・線種の番号・色と線幅・文字の行分けと形) も rust/kernels の jwc_doc.rs に
//   移した (DOS 版の図形のファイル JWK の読みも)。部品は JWW と同じ図形の並び (cad/jww/tape.rs の OP_*) を返し、ここは JwwReader.buildList で
//   図形を作り、画像の枠・レイヤ・用紙にまとめるだけ。0.9941 の TypeScript は tests/unit/ref/jwc-9902-ts.ts・jwk-9911-ts.ts。
// =================================================================================================
import { FormatError, UserError } from '../../common/errors';
import { JWC_RECORDS, JWC_TEXT_BYTES, JWC_TEXT_POOL_BYTES } from '../../common/limits';
import { kernelsF64, takeResult, withKernels } from '../../common/wasm/kernels';
import { Bounds2D, CadColor, CadDocument, CadHeader, CadLayer, PaperLayout, ParseWarn } from '../common/model';
import { JwwReader, jwcEntities, type JwwPropRow } from './reader';

const FAMILY = 'jw_cad(c)data';
/* 部品の結果の JSON (jwc_doc.rs の jwc_doc) */
interface JwcJson {
  err?: [string, string];
  warns: Array<[string, string]>;
  profile: string; paper: number; sheet: [number, number] | null; paperName: string;
  groups: Array<[number, string, number]>;
  keys: string[]; props: JwwPropRow[];
  lay: Array<[number, number]>;   // keys ごとの [見せる, 表示のみ]
  jwk?: [string, string, number, number, number];   // JWK の 名前・添え書き・縮尺・余り・縮尺の欄が無いか
}
const UTF8 = new TextDecoder();
const UTF16 = new TextDecoder('utf-16le', { ignoreBOM: true });
// 線種 2・3 は ezjww が Jw_cad の DXF 出力で確かめた形 (用紙の mm)。4〜9 は JWW の既定の形
const LINE_TYPES: Record<number, number[]> = { 2: [1.25, -1.25], 3: [2.5, -2.5] };
// 【追加 0.12861】目盛 (線種 0、部品の番号 1000)。点と空きが交互で、長さは仮の値。使う図面にだけ足す
const SCALE_STYLE = 1000, SCALE_DASH = [0.5, -0.5];

/*
 * 【追加 0.9942】JWC (kind 0) か JWK (kind 1) を部品 (jwc_doc.rs) で図面にする。読めなければ UserError・FormatError。
 * JWK のときは見出しの $JWKNAME などを足す (jwk.ts)
 */
export function jwcDocument(buffer: ArrayBuffer, kind: 0 | 1): { doc: CadDocument; j: JwcJson } {
  const { j, ops, str } = withKernels((k, put) => {
    const d = put(new Uint8Array(buffer));
    k.jwc_doc(d.ptr, d.len, kind, JWC_TEXT_POOL_BYTES, JWC_RECORDS, JWC_TEXT_BYTES);
    const j = JSON.parse(UTF8.decode(takeResult(k))) as JwcJson;
    const ops = kernelsF64(k).slice();
    k.f64_free();
    const n = k.text_len() >>> 0;
    const all = n ? UTF16.decode(new Uint16Array(k.memory.buffer, k.text_ptr() >>> 0, n)) : '';
    k.text_free();
    return { j, ops, str: (p: number, l: number) => all.slice(p, p + l) };
  });
  for (const [where, msg] of j.warns) ParseWarn.skip(where, new Error(msg));
  if (j.err) throw j.err[0] === 'UserError' ? new UserError(j.err[1]) : new FormatError(j.err[1]);
  // 【追加 0.3402】画像を置く文字「^@BM…」は、JWW と同じく画像の範囲の枠に替える (JWC は画像の中身を持たないので枠だけ)。【変更 0.10021】替えるのは部品 (jww/image.rs)
  const { entities, rasters } = jwcEntities(j.keys, j.props, ops, str);
  // レイヤ: 見せるか・表示のみ (表示するが編集しない) かは部品が決めた
  const lay = new Map(j.keys.map((key, i) => [key, j.lay[i]]));
  const layers: Record<string, CadLayer> = { "0": CadLayer.defaultLayer() };
  const dispOnly: string[] = [];
  for (const e of entities) {
    const ln = e._props.layerName;
    if (layers[ln]) continue;
    const [shown, disp] = lay.get(ln) || [1, 0];
    layers[ln] = new CadLayer(ln, CadColor.byIndex(7), !!shown, true);
    if (disp) dispOnly.push(ln);
  }
  // 用紙: 座標は用紙の真ん中が原点なので、用紙 1 枚の枠がそのまま決まる。10m・50m・100m は用紙に並べない (JWW と同じ)
  let model = entities, paperLayouts: PaperLayout[] = [];
  if (j.sheet && entities.length) {
    const [w, h] = j.sheet;
    const fb = new Bounds2D(-w / 2, -h / 2, w / 2, h / 2);
    paperLayouts = [new PaperLayout(entities, fb, fb, [], w, h, 0)];
    model = [];
  }
  const header = new CadHeader({ "$JWCPROFILE": j.profile, "$PAPERSIZE": String(j.paper) });
  const doc = new CadDocument(header, layers, {}, model, paperLayouts, JwwReader.jwwLineTypes(entities.some(e => e._props.penAttr === SCALE_STYLE) ? { ...LINE_TYPES, [SCALE_STYLE]: SCALE_DASH } : LINE_TYPES));
  doc._jww = { paper: j.paperName, groups: j.groups.map(([g, name, scale]) => ({ g, name, scale })) };
  // 【追加 0.3402】表示のみレイヤは Jw_cad の画面の色でグレーに描く (JWC の見出しに印刷のグレー出力の設定は無いので、印刷向けの色ではそのまま)
  if (dispOnly.length) doc._jww.dispOnly = { layers: dispOnly, screenGray: JwwReader.JWW_SCREEN_COLORS[9], printGray: '#c0c0c0', gray: false, noPrint: false };
  if (rasters.length) doc._sxfRasters = rasters;
  return { doc, j };
}

export const JwcReader = {
  /* 先頭が "jw_cad(c)data" か (読める作りかどうかは問わない) */
  isJwc(u8: Uint8Array) {
    if (u8.length < FAMILY.length) return false;
    for (let i = 0; i < FAMILY.length; i++) if (u8[i] !== FAMILY.charCodeAt(i)) return false;
    return true;
  },
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.4301】拡張子が jww・jws のファイルを図面にする。中身が DOS 版の JWC (先頭 jw_cad(c)data) なら JWC として読み、
   * それ以外は JwwReader (JWW・JWS) に渡す。拡張子が .jww で中身が JWC のファイルがある (soul の jww-reader の実装メモ 6)
   */
  async parseJww(buffer: ArrayBuffer, fileName: string | null = null): Promise<CadDocument> {
    const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, FAMILY.length));
    return JwcReader.isJwc(head) ? JwcReader.parse(buffer, fileName) : JwwReader.parse(buffer, fileName);
  },
  // -------------------------------------------------------------------------------------------------
  /* JWC を図面にする。中身が JWW (先頭 JwwData.) なら JWW として読む (拡張子が jwc の JWW) */
  async parse(buffer: ArrayBuffer, fileName: string | null = null): Promise<CadDocument> {
    const u8 = new Uint8Array(buffer);
    if (u8.length >= 8 && String.fromCharCode(...u8.subarray(0, 8)) === 'JwwData.') return JwwReader.parse(buffer, fileName);
    return jwcDocument(buffer, 0).doc;
  }
};
