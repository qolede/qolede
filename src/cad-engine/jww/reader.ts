import { ownEntry } from '../common/model';
import type { JwwGlyph } from './special';   // 【追加 0.3401】
import { FormatError, UserError } from '../../common/errors';   // 【追加 0.567】
import { Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDocument, CadEntity, CadEllipse, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadText, EntityProperties, PaperLayout, ParseWarn, Point2D } from '../common/model';
import type { SxfRaster } from '../common/model';
import { DocumentPostProcessor } from '../common/post-process';
import { sxfFeatOut } from '../sxf/sfc';   // 【変更 0.10973】点の矢印・点マーカーの形は部品 (0.10972 までは SxfAnnot)
import { Jww25dBuilder, type Jww25dLabel } from './solid25d';   // 【追加 0.4303】2.5D の立体の線
import { kernelsF64, withKernels, takeF64, takeResult } from '../../common/wasm/kernels';   // 【変更 0.9901】読み取りは部品 (rust/kernels の jww/tape.rs)
/* 【追加 0.1031】版 700 の同梱画像 1 つ (名前は書かれたまま。.gz で終わるものは圧縮した中身) */
export interface JwwImage { name: string; data: Uint8Array }
// =================================================================================================
// 【変更 0.9901】JWW・JWS のバイトの読み (見出し・レイヤの状態・図形の一覧の始まりと件数・MFC のクラスの印・図形の値・部分図・同梱画像・
//   文字列の文字コード (CP932 か UTF-8 を図面ごとに見分ける)・図形の属性 (レイヤの名前・色・線種・線幅)) は rust/kernels/src/cad/jww/tape.rs に移した
//   (作者の依頼「1から6まで、実装してください」の 1 と方針「読み・計算は Rust の 1 か所、TS は物を作るだけ」、2026-12-19)。
//   ここは部品が返す図形の並びから図形 (CadEntity) を作り、文書にまとめる。読み方を直すときは cad/jww/tape.rs だけを直す。
//   0.9851 までの TypeScript (JwwBinaryReader・readHeader・readCDataBase・parseCData*・parseBlockDefinitions など) は
//   tests/unit/ref/jww-9851-ts.ts に凍結し、tests/unit/wasm-kernels-9901.test.ts が同じ図面になるかを比べる。
// =================================================================================================
/* 部品の結果の JSON (cad/jww/tape.rs の jww_read) */
interface JwwHdrJson {
  groupNames: string[]; screen: string[] | null;
  print?: { color: boolean; gray: boolean; noDispOnly: boolean; printColors: string[] };
  order?: { first: number; solidOrder: number; textLast: boolean; byLayer?: number; byColor?: number };
  textBg?: { mode: number; pad: number };
  randomLines?: Array<{ pattern: number; wide: number; pitch: number; ampMm?: number; stepMm?: number }>;
  dashPrint?: number;
  screenDash?: Record<string, number[]>;
  pointScreen?: boolean;   // 【追加 0.13871】画面で実点を指定の半径で描く図面
  pointPrint?: boolean;   // 【追加 0.13871】同じく印刷
  d25mm?: boolean;
  lineTypes: Record<number, number[]>;
}
interface JwwJson {   // 部品の返す形 (err は読めなかったとき)
  err?: [string, string];
  utf8: boolean;
  warns: Array<[string, string, boolean]>;
  hdr?: JwwHdrJson;
  pw?: number; ph?: number; pn?: string;   // 【追加 0.11258】用紙の大きさと名前 (A0〜A4・2A〜5A。無い版は無い)
  jws?: number; version?: number; paper?: number; memo?: string; scales?: number[]; hidden?: string[]; dispOnly?: string[];
  images?: Array<[number, number, number, number]>;
  marks?: Array<[string, number, number, number, number]>;   // 【追加 0.10022】保存時の表示・範囲記憶・マークジャンプの範囲 (jww/image.rs の view_marks)
  keys: string[]; lg: Array<[number, number]>;
  props: JwwPropRow[];
}
/* 属性の表の 1 行 (レイヤの名前の番号・印刷向けの色・線種の名前・線幅・画面の色・線種の番号・線色の番号・ソリッドの任意色の印) */
export type JwwPropRow = [number, string, string, number, string | null, number, number, number?];
const UTF8 = new TextDecoder();
const UTF16 = new TextDecoder('utf-16le', { ignoreBOM: true });   // 文字列の頭の U+FEFF も字として残す
/* 部品に読ませる。JSON・図形の並び・文字列 (位置と長さで切り出す) */
function jwwCall(buffer: ArrayBuffer): { j: JwwJson; ops: Float64Array; str: (p: number, n: number) => string } {
  return withKernels((k, put) => {
    const d = put(new Uint8Array(buffer));
    k.jww_read(d.ptr, d.len);
    const j = JSON.parse(UTF8.decode(takeResult(k))) as JwwJson;
    const ops = kernelsF64(k).slice();
    k.f64_free();
    const n = k.text_len() >>> 0;
    const all = n ? UTF16.decode(new Uint16Array(k.memory.buffer, k.text_ptr() >>> 0, n)) : '';
    k.text_free();
    return { j, ops, str: (p: number, l: number) => all.slice(p, p + l) };
  });
}
/*
 * 【追加 0.9942】DOS 版 Jw_cad (JWC・JWK、jwc_doc.rs) の図形の並びを図形にする。JWW と同じ並び・属性の表で、埋め込み文字・2.5D の文字は無い。
 * 0.9941 の jwwShapeTexts (JWC の文字の形だけを部品で決めた) の代わり
 */
export function jwcEntities(keys: string[], props: JwwPropRow[], ops: Float64Array, str: (p: number, n: number) => string): { entities: CadEntity[]; rasters: SxfRaster[] } {
  const ctx: JwwCtx = { j: { keys, props } as JwwJson, ops, str, jwc: true, images: [], rasters: [] };
  const out: CadEntity[] = [];
  JwwReader.buildList(ctx, 0, out, null);
  return { entities: out, rasters: ctx.rasters! };   // 【変更 0.10021】画像を置く文字の枠も (部品の jww/image.rs が決めた)
}
/* 図形の並びの種類 (cad/jww/tape.rs の OP_*) */
const OP = { LINE: 1, TEXT: 2, CIRCLE: 3, INSERT: 4, POINT: 5, SOLID: 6, BLOCK: 7, BLOCK_END: 8, MAIN_END: 9, ARC: 10, ELLIPSE: 11, MARK: 12, HATCH: 13, D25: 14, IMAGE: 15 } as const;
/* 【追加 0.9941】文字の代入の欄 (jww/text.rs の SET_*) ごとの値の数 */
const TEXT_SET_LEN: Record<number, number> = { 1: 2, 2: 2, 3: 1, 4: 1, 5: 1, 6: 0, 7: 0, 8: 1, 9: 1, 10: 1, 11: 2, 12: 1, 13: 1, 14: 0, 15: 0, 16: 1 };
/* 図形を作るときに使う、部品の結果と見出しの色 */
interface JwwCtx { j: JwwJson; ops: Float64Array; str: (p: number, n: number) => string; jwc?: boolean; images?: JwwImage[]; rasters?: SxfRaster[] }   // jwc: DOS 版。【追加 0.10021】images: 同梱画像、rasters: 画像の枠 (OP.IMAGE が番号の所に入れる)
/*
 * JWW (Jw_cad) の 2 進のファイルの読み手。
 * <p>
 * JWW は MFC の CArchive の書き方で、図形の並びは種類の混ざった CObArray。
 * 図形の種類は MFC のクラスの印で見分け、すでに出たクラスの参照は
 * 共通の表の番号 (順に数える数ではない) で指す。
 * <p>
 * 読む図形: CDataSen (線)、CDataEnko (円弧・円・楕円)、
 * CDataTen (点)、CDataMoji (文字)、CDataSolid (塗り)、
 * CDataBlock (ブロックの参照)、CDataSunpou (寸法 → 線と文字)。
 * <p>
 * 参考: <a href="https://www.jwcad.net/jwdatafmt.txt">JWW のデータの形</a>
 */
export class JwwReader { // mathacad/reader/jww/JwwReader.java
  // -------------------------------------------------------------------------------------------------
  // 【修正】引数を buffer に変更し、最初の2行を書き換え
  // 【変更 0.9901】読みは部品 (jww/tape.rs の jww_read)。CP932 で読み、文字列がどれも UTF-8 らしければ UTF-8 で読み直すのも部品 (0.1032 から)。
  //   先頭が JwsData. なら Jw_cad の図形登録のファイル (JWS、0.1035 から)
  static async parse(buffer: ArrayBuffer, _providedFileName: string | null = null) {
    const { j, ops, str } = jwwCall(buffer);
    for (const [where, msg, cut] of j.warns) (cut ? ParseWarn.cut : ParseWarn.skip)(where, new Error(msg));
    if (j.err) {
      const [cls, msg] = j.err;
      throw cls === 'UserError' ? new UserError(msg) : cls === 'RangeError' ? new RangeError(msg) : new FormatError(msg);
    }
    const ctx: JwwCtx = { j, ops, str };
    const doc = j.jws !== undefined ? JwwReader.buildJws(ctx) : JwwReader.buildJww(buffer, ctx);
    if (j.utf8) doc.header().variables["$JWWTEXTENC"] = 'UTF-8';
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.1035】Jw_cad の図形登録のファイル (JWS、先頭 JwsData.)。ezjww の JWS_FORMAT.md と jws/parser.rs のとおり、
   * 452 バイトの決まった見出し (200 から版、204 から挿入の基準点、220 から 16 グループの縮尺、420 から範囲) のあとに、
   * JWW と同じ図形の一覧と部分図の一覧が続く (読むのは cad/jww/tape.rs)。座標は用紙の mm のまま (基準点を引かない。ezjww と同じ)。
   * 用紙・レイヤ名・色の表は持たないので、既定の色と線種で、用紙に並べずに描く
   */
  static buildJws(ctx: JwwCtx) {
    const { j, ops } = ctx;
    const hv = j.jws!;
    const ox = ops[1], oy = ops[2], scales = Array.from(ops.subarray(3, 19));
    const layerGroupOf = new Map(j.lg.map(([k, g]) => [j.keys[k], g]));
    const { entities, blocks, rasters, layers } = JwwReader.buildBody(ctx, 19, new Set(), []);
    const header = new CadHeader({ "$JWSVERSION": String(hv), "$JWWVERSION": String(hv) });
    const doc = new CadDocument(header, layers, blocks, entities, [], JwwReader.jwwLineTypes());
    if (rasters.length) doc._sxfRasters = rasters;
    const used = new Set<number>();
    for (const e of entities) { const g = layerGroupOf.get(e._props.layerName); if (g !== undefined) used.add(g); }
    doc._jww = {
      paper: '',
      groups: [...used].sort((a, b) => a - b).map(g => ({ g, name: '', scale: scales[g] > 0 && Number.isFinite(scales[g]) ? scales[g] : 1 })),
      symbol: { x: ox, y: oy },
      dashStretch: true
    };
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  /* 【変更 0.9901】JWW の図面を作る (0.9851 までの parseAs の読んだ後の所) */
  static buildJww(buffer: ArrayBuffer, ctx: JwwCtx) {
    const { j, str } = ctx;
    const hdr = j.hdr!;
    const version = j.version!, paperSizeCode = j.paper!, memo = j.memo!, groupScales = j.scales!;
    const hidden = new Set(j.hidden!), dispOnly = j.dispOnly!;
    const layerGroupOf = new Map(j.lg.map(([k, g]) => [j.keys[k], g]));
    // 【変更 0.10022】並びの頭は文字の高さの直しの倍率 (buildBody が使う)。保存時の表示などは部品が範囲にした (j.marks)
    const at = 1;
    // 版 700 の同梱画像 (名前と中身。図面の全体を Worker から渡さないよう写す)
    const images: JwwImage[] = (j.images || []).map(([p, l, off, n]) => ({ name: str(p, l), data: new Uint8Array(buffer, off, n).slice() }));
    const body = JwwReader.buildBody(ctx, at, hidden, images);
    let entities = body.entities;
    const { blocks, rasters, layers } = body;
    const overlaps = JwwReader.overlappingTexts(JwwReader.directFirst(entities), hidden);   // 【追加 0.4302】用紙に並べる前に数える (【変更 0.10022】数えるのは部品)
    // 【追加 0.4303】2.5D の高さ・奥行の文字から立体の線を作る (用紙に並べる前の位置で)
    let d25 = null;
    try { d25 = Jww25dBuilder.build(JwwReader.directFirst(entities), body.d25, layerGroupOf, groupScales, hdr.d25mm ? 1 : 1000); } catch (e) { ParseWarn.skip('Jww25dBuilder.build', e); }
    const paper = j.pn ? { w: j.pw!, h: j.ph!, name: j.pn } : null;   // 【変更 0.11258】用紙の表は部品 (jww/image.rs の paper_size・paper_name)
    const paperW = paper ? paper.w : 0,
      paperH = paper ? paper.h : 0;
    let paperLayouts: PaperLayout[] = [];
    if (paperW > 0 && paperH > 0 && entities.length > 0) {
      paperLayouts = JwwReader.createPageLayouts(entities, paperW, paperH, hidden);   // 【変更 0.12481】用紙の分け方は見えるレイヤの図形で決める
      // 【修正 0.475】用紙が 1 枚もできなかったときは、図形をモデル空間に残す。0.474 までは用紙 0 枚・図形 0 件になり、
      // 何も描かれなかった (中身が用紙の 1.1 倍を超え、仕切り線が無く、どの升目も用紙の 1 割に届かないとき)
      if (paperLayouts.length) entities = []; // 図形はすべて用紙に振り分けた
    }
    const header = new CadHeader({
      "$JWWVERSION": String(version),
      "$MEMO": memo,
      "$PAPERSIZE": String(paperSizeCode)
    });
    const doc = new CadDocument(header, layers, blocks, entities, paperLayouts, JwwReader.jwwLineTypes(hdr.lineTypes));
    // 【追加 0.1033】属性の欄に出す、用紙とレイヤグループ (名前・縮尺。図形のあるグループだけ)
    const used = new Set<number>();
    const mark = (list: CadEntity[]) => { for (const e of list) { const g = layerGroupOf.get(e._props.layerName); if (g !== undefined) used.add(g); } };   // 図形のあるレイヤグループに印を付ける
    mark(doc.entities());
    for (const pl of paperLayouts) mark(pl.entitiesArr);
    // 【追加 0.3405】埋め込み文字の %SS に使う、文字のあるレイヤグループの縮尺
    const embedScale = (list: CadEntity[]) => {
      for (const e of list) if (e instanceof CadText && e.jwwEmbed !== undefined) {
        const g = layerGroupOf.get(e._props.layerName);
        e.jwwEmbed = g !== undefined && groupScales[g] > 0 ? groupScales[g] : 1;
      }
    };
    embedScale(doc.entities());
    for (const pl of paperLayouts) embedScale(pl.entitiesArr);
    for (const k of Object.keys(blocks)) embedScale(blocks[k].entities());
    doc._jww = {
      paper: paper ? paper.name : '',
      groups: [...used].sort((a, b) => a - b).map(g => ({ g, name: (hdr.groupNames[g] || '').trim(), scale: groupScales[g] })),
      dashStretch: true   // 【追加 0.12991】点線・鎖線の直線は、整数個の模様が入るように伸び縮みさせる (仕様書 5.1)
    };
    if (hdr.order) doc._jww.order = hdr.order;   // 【変更 0.14351】値 0 の図面も持つ (並びの順に描く)
    if (hdr.textBg) doc._jww.textBg = hdr.textBg;
    if (hdr.randomLines) doc._jww.randomLines = hdr.randomLines;   // 【追加 0.1233】
    if (hdr.dashPrint) doc._jww.dashPrint = hdr.dashPrint;   // 【追加 0.12991】印刷の点線の長さの倍率
    if (hdr.screenDash) doc._jww.screenDash = hdr.screenDash;   // 【追加 0.12991】画面の点線の模様 (画素)
    if (hdr.pointScreen) doc._jww.pointScreen = true;   // 【追加 0.13871】
    if (hdr.pointPrint) doc._jww.pointPrint = true;
    // 【追加 0.3402】表示のみレイヤと印刷の設定 (描く側の cad-renderer の jwwVisibility が使う)
    const screenGray = hdr.screen?.[9] || JwwReader.JWW_SCREEN_COLORS[9];
    if (dispOnly.length) doc._jww.dispOnly = { layers: dispOnly, screenGray, printGray: (hdr.print?.printColors[9]) || '#c0c0c0', gray: !!hdr.print?.gray, noPrint: !!hdr.print?.noDispOnly };
    // 【追加 0.1233】保存時の表示・範囲記憶・マークジャンプのうち、既定 (倍率 1・中心 0,0 = 用紙の全体) でないもの。用紙 1 枚の図面だけ
    if (j.marks && paperLayouts.length <= 1 && j.marks.length) doc._jww.marks = j.marks.map(([label, x0, y0, x1, y1]) => ({ label, box: [x0, y0, x1, y1] as [number, number, number, number] }));   // 【変更 0.10022】範囲は部品 (view_marks)
    if (overlaps.count) doc._jww.overlaps = overlaps;
    if (d25) doc._jww.d25 = d25;   // 【追加 0.4303】
    if (rasters.length) doc._sxfRasters = rasters;   // 【追加 0.1031】SXF のラスタと同じ経路で描く (app の formats/cad/sxf-raster)
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.10021】画像を置く文字「^@BM<ファイル>,<幅>,<高さ>[,…]」を画像の枠にする所 (0.1031〜0.9943 の imageKey・placeImages・parseImageText と
  //   cad-engine/jww/image.ts の jwwImageTrim) は部品 (rust/kernels の cad/jww/image.rs) に移した。buildList が OP.IMAGE から枠とラスタを作る。
  //   前の TypeScript は tests/unit/ref/jww-9851-ts.ts (jwwImageTrim は tests/unit/ref/jww-image-ts.ts)
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.11258】線種の表 (jw_cad の線種の番号 → 名前・形。0.604 のコードレビュー_0602 の R1、0.1034 の見出しの設定の置き換え) は
  //   rust/kernels/src/cad/jww/tape.rs の jww_line_types。用紙の mm (正 = 線、負 = 空き)。ランダム線 (波線) は描けないので実線、SXF の拡張線種は
  //   見出しに形があるものだけ。0.11257 までの TypeScript は tests/unit/ref/jww-9851-ts.ts
  static jwwLineTypes(hdrTypes: Record<number, number[]> = {}): Record<string, number[]> {
    const ks = Object.keys(hdrTypes);
    const v: number[] = [ks.length];
    for (const k of ks) v.push(Number(k), hdrTypes[Number(k)].length, ...hdrTypes[Number(k)]);
    return withKernels((k, put) => { const q = put(new Uint8Array(Float64Array.from(v).buffer)); k.jww_line_types(q.ptr, v.length); return JSON.parse(UTF8.decode(takeResult(k))) as Record<string, number[]>; });
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.758】線色 0〜9 の既定の描き方 (印刷向け。白い地で読みやすい) と、jw_cad の画面表示色の既定値 (見出しが読めない図面に使う。
  // 見本の .jww は版 2.30〜7.00 のすべてがこの値)。0 は背景色
  static JWW_PRINT_COLORS = ["#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#808080", "#c0c0c0"];
  static JWW_SCREEN_COLORS = ["#ffffff", "#00c0c0", "#000000", "#00c000", "#c0c000", "#c000c0", "#0000ff", "#008080", "#ff0080", "#c0c0c0"];
  /* 線色 0〜9 の既定の線の太さ (mm)。見出しに線色ごとの線幅が無いときに使う。【変更 0.1481】readCDataBase の中の表を外に出し、JWC (jwc.ts) も使う */
  static JWW_PEN_MM = [0.13, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 0.40, 0.13];
  // -------------------------------------------------------------------------------------------------
  /*
   * 【変更 0.9901】図形の一覧・部分図の一覧・同梱画像と、部分図の展開・レイヤ (0.1035〜0.9851 の readBody の読んだ後の所)。JWS と共通。
   * at は図形の並びの始まり
   */
  static buildBody(ctx: JwwCtx, at: number, hidden: Set<string>, images: JwwImage[]) {
    const { ops, str } = ctx;
    ctx.images = images;   // 【追加 0.10021】OP.IMAGE が同梱画像の番号で引く
    ctx.rasters = [];
    let entities: CadEntity[] = [];
    const blocks: Record<string, CadBlock> = {};
    // 【追加 0.4303】2.5D の文字は図形の一覧の分だけ (部分図の中の文字は部分図の中の位置なので使わない)
    const d25: Jww25dLabel[] = [];
    let i = JwwReader.buildList(ctx, at, entities, d25);
    // jw_cad が y=-1000 に置く設定の文字 (「Printer_Orientation = 0」など。画面にも出ない) は部品が図形の一覧から除いた (【変更 0.9902】)
    // 部分図 (名前が無ければ BLOCK_番号。名前でも "BLOCK_番号" でも引けるように、同じ図形の並びを 2 つの名前で登録する)
    while (i < ops.length && ops[i] === OP.BLOCK) {
      const bName = str(ops[i + 1], ops[i + 2]), bNum = ops[i + 3];
      const bEnts: CadEntity[] = [];
      i = JwwReader.buildList(ctx, i + 4, bEnts, null);
      if (ops[i] !== OP.BLOCK_END) break;
      i++;
      const name = bName || "BLOCK_" + bNum;
      blocks[name] = new CadBlock(name, new Point2D(0, 0), bEnts);
      if (name !== "BLOCK_" + bNum) blocks["BLOCK_" + bNum] = new CadBlock("BLOCK_" + bNum, new Point2D(0, 0), bEnts);
    }
    // 【追加 0.1031】画像。版 700 からは部分図の後ろに同梱の画像ファイルが続く。画像を置く「^@BM」の文字は枠に替え、本体は表示のときに描く
    // 【変更 0.10021】画像を置く「^@BM」の文字は部品が枠 (OP.IMAGE) に替えた。並べた枠の画像は ctx.rasters (部品が決めた番号の所)
    const rasters = ctx.rasters!;
    JwwReader.scaleTexts(entities, ops[0]);   // 【変更 0.10022】倍率は部品 (text_scale) が並びの頭に置いた
    // 【追加 0.14351】描く順が 1・2 の図面は、ブロックの中身も画像・ソリッドを先に並べる (JWW の仕様書 4B)
    const jo = ctx.j.hdr?.order;
    if (jo && (jo.first === 1 || jo.first === 2)) for (const k in blocks) { const s = JwwReader.stages(blocks[k].entitiesArr, jo); blocks[k].entitiesArr = s.head.concat(s.rest); }
    const placed: CadEntity[] = [];   // 【変更 0.14351】ブロックは置いた所で展開する (0.14091 までは図形の一覧の後ろにまとめた)
    const expand = DocumentPostProcessor.expandBudget();   // 【変更 0.439】図面全体で数える
    // すべての CadInsert (寸法ブロック・一般ブロック含む) を1回のループで展開する
    // 【追加 0.1234】Jw_cad は裏返して置いた部分図の文字を裏返さない (向きだけ裏返す)。展開のあいだだけその扱いにする
    DocumentPostProcessor._textUnmirrored = true;
    try {
      for (const e of entities) {
        if (e instanceof CadInsert) {
          const b = ownEntry(blocks, e.blockName());
          if (b) {
            for (const x of expand(e, b, blocks)) { x._props.jwwInBlock = true; placed.push(x); }   // 【修正 0.185】
            continue;
          }
        }
        placed.push(e);
      }
    } finally {
      DocumentPostProcessor._textUnmirrored = false;
    }
    entities = placed;
    // 【修正 0.872】寸法の文字の重複除去は呼ばない。JWW に寸法ブロックは無く (寸法データは文字を 1 つだけ持つ)、0.871 までは面積表の同じ値の行などを消していた
    // (見本の mensekihyo.jww で 48 個のうち 4 個。0.848 のレビュー C3)
    const layers: Record<string, CadLayer> = {
      "0": CadLayer.defaultLayer()
    };
    for (const e of JwwReader.directFirst(entities)) {
      const ln = e._props.layerName;
      if (!layers[ln]) layers[ln] = new CadLayer(ln, CadColor.byIndex(7), !hidden.has(ln), true);
    }
    return { entities, blocks, rasters, layers, d25 };
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.14351】描く順が 1・2 の図面の 3 段の分け方 (JWW の仕様書 4B)。head は先に描く画像とソリッド (1 は画像 → ソリッド、2 はソリッド → 画像)、
   * rest はその他 (並びの順)。点マーク (jwwMark) はその他。画像どうしはレイヤの小さい順、ソリッドどうしはソリッドの順 (0 レイヤ順、
   * 1・2 同じレイヤを線色の昇順・降順、3〜5 レイヤの大きい順で同様、6 印刷の順の指定 (レイヤ、次に線色。どちらも無ければ並びの順)、ほかはレイヤ順)。skip が真の図形は分けない (ブロックから展開した図形)
   */
  static stages(list: CadEntity[], jo: { first: number; solidOrder: number; byLayer?: number; byColor?: number }, skip?: (e: CadEntity) => boolean) {
    const imgs: CadEntity[] = [], solids: CadEntity[] = [], rest: CadEntity[] = [];
    for (const e of list) {
      const p = e.properties();
      if ((jo.first !== 1 && jo.first !== 2) || skip?.(e) || p.jwwMark) rest.push(e);
      else if (p.rasterIdx !== undefined) imgs.push(e);
      else if (e instanceof CadSolid || e instanceof CadHatch) solids.push(e);
      else rest.push(e);
    }
    const layerNo = (e: CadEntity) => { const m = /^([0-9A-F])-([0-9A-F])(?:\s|$)/.exec(String(e.properties().layerName || '')); return m ? parseInt(m[1], 16) * 16 + parseInt(m[2], 16) : 256; };   // レイヤ名の頭の「グループ-レイヤ」から番号を作る (無ければ 256)
    const o = jo.solidOrder, rev = o >= 3 && o <= 5, col = o >= 0 && o <= 5 ? o % 3 : 0;
    const key = solids.map((e, i) => ({ e, i, l: layerNo(e), c: e.properties().penNumber || 0 }));
    const byL = o === 6 ? jo.byLayer || 0 : rev ? -1 : 1, byC = o === 6 ? jo.byColor || 0 : col === 1 ? 1 : col === 2 ? -1 : 0;
    key.sort((a, b) => byL * (a.l - b.l) || byC * (a.c - b.c) || a.i - b.i);
    const im = imgs.map((e, i) => ({ e, i, l: layerNo(e) })).sort((a, b) => a.l - b.l || a.i - b.i).map(k => k.e), so = key.map(k => k.e);
    return { head: jo.first === 2 ? so.concat(im) : im.concat(so), rest };
  }
  /* 【追加 0.14351】じかに置いた図形、次にブロックから展開した図形の順。レイヤの一覧・2.5D・重なった文字の数え方は、この順のまま変えない */
  static directFirst(list: CadEntity[]) { return list.filter(e => !e._props.jwwInBlock).concat(list.filter(e => e._props.jwwInBlock)); }
  /* 【追加 0.9901】図形の並びの属性 (部品の属性の表の番号) から EntityProperties を作る (図形ごとに新しく) */
  static props(ctx: JwwCtx, n: number) {
    const q = ctx.j.props[n];
    const p = EntityProperties.of(ctx.j.keys[q[0]], CadColor.fromHex(q[1], CadColor.RGB), q[2], q[3]);
    if (q[4] && !q[7]) p.jwwScreenColor = CadColor.fromHex(q[4], CadColor.RGB);
    p.penAttr = q[5];
    p.penNumber = q[6];   // 【変更 0.758】ファイルの線色番号のまま (ソリッドの任意色 10 の判定に使う。拡張線色 110 を 10 と取り違えない)
    if (q[7]) p.jwwScreenColor = CadColor.fromHex(q[4]!, CadColor.RGB);   // ソリッドの任意色 (前と同じ欄の順)
    return p;
  }
  /*
   * 【追加 0.9901】部品の図形の並び (jww.rs の OP_*) を、一覧か部分図の終わりまで図形にする。次の位置を返す。
   * d25 は 2.5D の文字を集める所 (図形の一覧だけ)
   */
  static buildList(ctx: JwwCtx, i: number, out: CadEntity[], d25: Jww25dLabel[] | null) {
    const o = ctx.ops;
    const P = (k: number) => new Point2D(o[k], o[k + 1]);   // 並びの k からの点
    while (i < o.length) {
      const op = o[i];
      if (op === OP.LINE) {
        out.push(new CadLine(P(i + 2), P(i + 4), JwwReader.props(ctx, o[i + 1])));
        i += 6;
      } else if (op === OP.TEXT) {
        const t = JwwReader.buildText(ctx, o, i + 1, d25);
        if (!o[i + 11] || t.text()) out.push(t);   // 寸法の文字は空なら足さない
        i = JwwReader.textEnd(o, i);
      } else if (op === OP.CIRCLE) {
        out.push(new CadCircle(P(i + 2), o[i + 4], JwwReader.props(ctx, o[i + 1])));
        i += 5;
      } else if (op === OP.ARC) {
        out.push(new CadArc(P(i + 2), o[i + 4], o[i + 5], o[i + 6], JwwReader.props(ctx, o[i + 1])));
        i += 7;
      } else if (op === OP.ELLIPSE) {
        out.push(new CadEllipse(P(i + 2), P(i + 4), o[i + 6], o[i + 7], o[i + 8], JwwReader.props(ctx, o[i + 1])));
        i += 9;
      } else if (op === OP.INSERT) {
        const p = JwwReader.props(ctx, o[i + 1]);
        p.lineTypeName = '';   // 【追加 0.604】部品の線種は部品の中の図形が持つ
        if (!(p.penAttr & 0x40)) p.jwwRefLayer = true;   // 【追加 0.12871】
        const ins = new CadInsert("BLOCK_" + o[i + 7], P(i + 2), o[i + 4], o[i + 5], o[i + 6], p);
        if (o[i + 8]) ins.jwwTextMirror = true;   // 【追加】［文字も倍率］
        out.push(ins);
        i += 9;
      } else if (op === OP.POINT) {
        // 実点 (仮点は部品が除いた)。【追加 0.1232】実点を指定半径で描く図面は、線色ごとの実点の半径 (mm) を持たせる
        const p = JwwReader.props(ctx, o[i + 1]);
        if (o[i + 4] > 0) p.pointMm = o[i + 4];
        out.push(new CadPoint(P(i + 2), p));
        i += 5;
      } else if (op === OP.MARK) {
        const p = JwwReader.props(ctx, o[i + 1]);
        if (o[i + 9] > 0) p.pointMm = o[i + 9];
        out.push(...JwwReader.tenMarker(o[i + 4], o[i + 2], o[i + 3], o[i + 5], o[i + 6], o[i + 7], o[i + 8], p));
        i += 10;
      } else if (op === OP.SOLID) {
        out.push(new CadSolid(P(i + 2), P(i + 4), P(i + 6), P(i + 8), JwwReader.props(ctx, o[i + 1])));
        i += 10;
      } else if (op === OP.HATCH) {
        // 円のソリッドの塗り (輪の点は部品が計算した)
        const p = JwwReader.props(ctx, o[i + 1]);
        const loops: Point2D[][] = [];
        let k = i + 3;
        for (let n = o[i + 2]; n > 0; n--) {
          const m = o[k++], pts: Point2D[] = [];
          for (let j = 0; j < m; j++, k += 2) pts.push(P(k));
          loops.push(pts);
        }
        out.push(Object.assign(new CadHatch(loops, CadHatch.HatchType.SOLID, 'SOLID', 0, 1, p), { opaque: true }));
        i = k;
      } else if (op === OP.IMAGE) {
        // 【追加 0.10021】画像を置く文字 (jww/image.rs): 画像の範囲の枠 (左下・左上・右上・右下。描く側は第 2 点を画像の左上、第 3 点を右上、第 1 点を左下とする)。
        //   枠は SXF のラスタと同じに青くし、画像を描けたら枠の代わりに画像を描く
        const p = JwwReader.props(ctx, o[i + 1]);
        if ((o[i + 2] & 1) && d25) d25.push({ layer: p.layerName, x: o[i + 3], y: o[i + 4], text: ctx.str(o[i + 5], o[i + 6]) });
        const r = o[i + 15];
        p.lineTypeName = '';
        p.rasterIdx = r;
        p.rasterColor = p.color;   // SXF のラスタと同じ青 (sxf-sfc の markRasterBlue)
        p.color = CadColor.of('#0000FF');
        delete p.jwwScreenColor;
        const V = (k: number) => new CadPolyline.Vertex(P(k));   // 並びの k からの頂点
        const frame = new CadPolyline([V(i + 7), V(i + 9), V(i + 11), V(i + 13)], true, p);
        if (!ctx.jwc) frame.jwwImage = true;
        out.push(frame);
        const r0: SxfRaster = { figId: '', name: ctx.str(o[i + 16], o[i + 17]), file: o[i + 18] < 0 ? null : ctx.str(o[i + 18], o[i + 19]) };
        if (!Number.isNaN(o[i + 23])) r0.crop = { left: o[i + 23], bottom: o[i + 24], width: o[i + 25], aspect: o[i + 26] };   // 【追加 0.3404】トリミング
        else r0.fitAspect = true;   // 【追加 0.12991】
        if (o[i + 20]) {
          r0.embedded = true;
          const im = o[i + 21] >= 0 ? ctx.images?.[o[i + 21]] : undefined;
          if (im) { r0.data = im.data; r0.packed = !!o[i + 22]; }
        }
        ctx.rasters![r] = r0;
        i += 27;
      } else if (op === OP.D25) {
        // 図形にしない文字 (y=-1000 の設定の文字) の 2.5D の印
        if (d25) d25.push({ layer: JwwReader.props(ctx, o[i + 1]).layerName, x: o[i + 2], y: o[i + 3], text: ctx.str(o[i + 4], o[i + 5]) });
        i += 6;
      } else break;   // 一覧・部分図の終わり (OP.MAIN_END・OP.BLOCK_END)
    }
    if (i < o.length && o[i] === OP.MAIN_END) i++;
    return i;
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.4302】同じ位置に置かれた違う文字 (消し忘れの文字の上に新しい文字を書いた所。soul の jww-reader の罠 6)。
   * Jw_cad の画面では後から書いた文字が上に重なり、人には見分けにくい。どちらが正しいかは決められないので、属性の欄で知らせるだけにする。
   * 同じレイヤで、位置 (始点、用紙の mm) と角度が同じで、中身 (前後の空白を除く) が違う文字の組を数える。隠すレイヤの文字・空の文字は数えない。
   * 中身まで同じ二重書き (他の CAD から写した図面に多い) は見た目が変わらないので数えない。
   * 違うレイヤの同じ位置は数えない (レイヤを切り替えて見せる図面がある。ezjww の見本 Test5.jww はレイヤごとに違う文字を同じ位置に置く)
   */
  static overlappingTexts(entities: CadEntity[], hidden: Set<string>): { count: number; samples: string[][] } {
    // 【変更 0.10022】組を数えるのは部品 (jww/image.rs の jww_overlaps)。ここは隠さないレイヤの文字のレイヤ名・文字・位置・角度を渡すだけ
    const parts: string[] = [];
    const prm: number[] = [];
    let at = 0;
    const add = (t: string) => { parts.push(t); prm.push(at, t.length); at += t.length; };   // 文字を足し、位置と長さを控える
    for (const e of entities) {
      if (!(e instanceof CadText) || hidden.has(e._props.layerName)) continue;
      add(e._props.layerName);
      add(e.text());
      const p = e.position();
      prm.push(p.x, p.y, e.rotation() || 0);
    }
    if (!prm.length) return { count: 0, samples: [] };
    const all = parts.join('');
    const r = withKernels((k, put) => {
      const u = new Uint16Array(all.length);
      for (let i = 0; i < all.length; i++) u[i] = all.charCodeAt(i);
      const t = put(new Uint8Array(u.buffer));
      const v = put(new Uint8Array(new Float64Array(prm).buffer));
      k.jww_overlaps(t.ptr, all.length, v.ptr, prm.length / 7);
      return JSON.parse(UTF8.decode(takeResult(k))) as { count: number; samples: Array<Array<[number, number]>> };
    });
    return { count: r.count, samples: r.samples.map(g => g.map(([p, l]) => all.slice(p, p + l))) };
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /*
   * 【変更 0.9901】文字 (CDataMoji) を作る。v は部品の並び (属性, フラグ, sx, sy, ex, ey, 文字種, 幅, 高さ, 字間, 角度, 書体, 文字, 寸法の文字)。
   * 0.9851 までの parseCDataMoji の読んだ後の所
   */
  static buildText(ctx: JwwCtx, o: Float64Array, k: number, d25: Jww25dLabel[] | null) {
    // 【変更 0.9941】形は部品 (jww/tape.rs の moji・jww/text.rs) が決め、CadText に代入する欄を前の TypeScript と同じ順で並べて返す
    //   (裏返し・斜体・太字・均等割付・特殊文字の字の並び・字の幅と字間・縦字の積み方)
    const p = JwwReader.props(ctx, o[k]);
    const sx = o[k + 1], sy = o[k + 2];
    const text = ctx.str(o[k + 8], o[k + 9]);
    const t = Object.assign(new CadText(new Point2D(sx, sy), o[k + 3], text, o[k + 4], 1.0, ctx.str(o[k + 6], o[k + 7]), 0, 0, new Point2D(sx, sy), p), { literal: true });   // 【追加 0.475】書式の除去をしない (SXF・JWW の文字)
    t.jwwCell = true;   // 【追加 0.3403】始点は字の枠の下の端
    if (o[k + 5] & 2) t.jwwEmbed = 1;   // 【追加 0.3405】埋め込み文字 (縮尺は読み終えてからレイヤグループの縮尺にする)。【変更 0.10021】見分けは部品 (jww/image.rs の has_embed)
    if ((o[k + 5] & 1) && d25) d25.push({ layer: p.layerName, x: sx, y: sy, text });   // 【追加 0.4303】2.5D の高さ・奥行の文字
    if (o[k + 5] & 4) t.jwwKeepSize = true;   // 【追加】部分図の中で大きさを変えない文字
    JwwReader.applySets(t, o, k + 11, ctx.str);
    return t;
  }
  /* 【追加 0.9941】OP.TEXT の終わりの位置 (代入の欄の数だけ進む) */
  static textEnd(o: Float64Array, i: number) { return JwwReader.setsEnd(o, i + 12); }
  /* 【追加 0.9941】代入の欄の並び (k は数の位置) の次の位置 */
  static setsEnd(o: Float64Array, k: number) {
    let i = k + 1;
    for (let n = o[k]; n > 0; n--) i += 1 + (TEXT_SET_LEN[o[i]] ?? 0);
    return i;
  }
  /* 【追加 0.9941】部品が返した代入の欄 (jww/text.rs の SET_*) を順に CadText に入れる。k は数の位置 */
  static applySets(t: CadText, o: Float64Array, k: number, str: (p: number, n: number) => string) {
    let i = k + 1;
    for (let n = o[k]; n > 0; n--) {
      const c = o[i], a = o[i + 1];
      switch (c) {
        case 1: t.txt = str(a, o[i + 2]); break;
        case 2: t.jwwGlyphs = JSON.parse(str(a, o[i + 2])) as JwwGlyph[]; break;
        case 3: t.wf = a; break;
        case 4: t.fitW = a; break;
        case 5: t.fitSp = a; break;
        case 6: t.halfSp = true; break;
        case 7: t.isVert = true; break;
        case 8: t.rot = a; break;
        case 9: t.ha = a; break;
        case 10: t.va = a; break;
        case 11: t.alignPt = new Point2D(a, o[i + 2]); break;
        case 12: t.mirror = a; break;
        case 13: t.oblique = a; break;
        case 14: t.bold = true; break;
        case 15: t.halfUpright = true; break;   // 【追加 0.12871】
        case 16: t.jwwEnd = a; break;   // 【追加 0.12991】
      }
      i += 1 + (TEXT_SET_LEN[c] ?? 0);
    }
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.4101】点コードの付いた点 (矢印・点マーカー)。コードは SXF の矢印 (1〜11) と点マーカー (−1〜−7 = SXF の 1〜7) と同じ
   * (外部変形の書き出しの pt の cod の表。AFsoft の解説による) ので、SXF と同じ形 (SxfAnnot) で描く。表示角は矢印の先の向き・
   * マーカーの回転、表示倍率は大きさの倍率 (0 は 1)。0.4062 までは、どれも点として描いていた (SXF 形式の寸法の矢印も)。
   * 知らないコード・0 は今までどおり点
   */
  static tenMarker(code: number, x: number, y: number, cos: number, sin: number, deg: number, scale: number, p: EntityProperties): CadEntity[] {
    // 【変更 0.9902】向き (矢印の cos・sin、点マーカーの角度) は部品が計算する
    // 【変更 0.10973】形 (SXF の矢印・点マーカー) は部品の sxf_mark (rust/kernels/src/sxf_feat.rs)。0.10972 までは TS の SxfAnnot.arrow・marker
    const out = !((code >= 1 && code <= 11) || (code <= -1 && code >= -7)) ? [] : withKernels(k => {
      if (k.sxf_mark(code, x, y, cos, sin, deg, scale) === 0) { k.f64_free(); k.result_clear(); return []; }
      return sxfFeatOut(takeF64(k), takeResult(k), p).ents;
    });
    if (!out.length) return [new CadPoint(new Point2D(x, y), p)];
    // 形の属性は SXF の記号の属性 (実線・置き場所つき) なので、JWW の線色の番号と画面の色を写す (設定の「Jw_cad の画面の色」で描くため)
    for (const e of out) {
      const q = e.properties();
      if (q === p) continue;
      q.penNumber = p.penNumber;
      q.jwwMark = true;   // 【追加 0.14351】
      if (e instanceof CadHatch) e.opaque = true;   // 【追加 0.14351】塗りの丸は点の線色で濃く塗る (薄い塗りにしない)
      if (p.jwwScreenColor) q.jwwScreenColor = p.jwwScreenColor;
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.10022】保存時の表示・範囲記憶・マークジャンプの範囲 (0.1233〜0.10021 の viewMarks) は部品 (jww_image.rs の view_marks) に移した
  // -------------------------------------------------------------------------------------------------
  /*
   * 文字をブロックの定義の縮尺 (用紙の mm の高さの半分など) で持つ JWW の、文字の高さを直す。
   * JWW には、すべての図形 (じかに置いた文字も) を縮めた縮尺で持ち、CadInsert をそろった倍率で置いてブロックの中身を用紙の大きさに
   * 戻すものがある。じかに置いた文字はこの INSERT で広がらないので、同じ倍率をじかに掛ける (ブロックの中の文字には掛けない。
   * 描くときに INSERT の yScale が掛かる)。
   * 【変更 0.10022】見分け (寸法でない INSERT がどれも同じ 1 より大きい倍率か、0.10021 までの applyTextHeightCorrection・isDimensionLikeBlock) は
   * 部品 (cad/jww/image.rs の text_scale) が決め、倍率 k (直さないなら 0) を並びの頭に返す。ここは図形の一覧の文字を作り直すだけ
   */
  static scaleTexts(entities: CadEntity[], k: number) {
    if (k === 0) return;
    for (let i = 0; i < entities.length; i++) {
      if (entities[i] instanceof CadText) {
        const t = entities[i] as CadText;
        // 【修正 0.131】縦書きの印・文字列長 (fitW)・字間 (fitSp) も写す。fitW/fitSp は文字高と同じ「用紙上の長さ」なので同じ倍率で拡大する
        const nt = new CadText(t.pos, t.h * k, t.txt, t.rot, t.wf, t.style,
          t.ha, t.va, t.alignPt, !!t.isVert, t._props);
        if (Number.isFinite(t.fitW) && t.fitW > 0) nt.fitW = t.fitW * k;
        if (Number.isFinite(t.fitSp) && t.fitSp !== 0) nt.fitSp = t.fitSp * k;
        if (t.literal) nt.literal = true;   // 【追加 0.475】
        if (t.jwwCell) nt.jwwCell = true;   // 【追加 0.13271】字の枠と %%c の扱いを写しにも残す
        if (t.halfSp) nt.halfSp = true;   // 【追加 0.616】
        if (t.halfUpright) nt.halfUpright = true;   // 【追加 0.12871】
        if (t.mirror) nt.mirror = t.mirror;   // 【追加 0.1030】裏返した文字
        if (t.jwwEnd) nt.jwwEnd = t.jwwEnd * k;   // 【追加 0.12991】
        if (t.jwwGlyphs) nt.jwwGlyphs = t.jwwGlyphs;   // 【修正 0.14371】特殊文字・埋め込み文字・太字・斜体も写しに残す (字の並びは文字の高さに対する比なので、そのまま使える)
        if (t.jwwEmbed !== undefined) nt.jwwEmbed = t.jwwEmbed;
        if (t.bold) nt.bold = true;
        if (t.oblique) nt.oblique = t.oblique;
        entities[i] = nt;
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  // ---- 用紙のレイアウトを作る ----
  /*
   * 【追加 0.12481】見える図形が原点を中心にした用紙に収まる (8 割以上が入り、外に別の枠が無いときも) なら、Jw_cad と同じ位置の 1 枚。
   * そうでなければ、縦の仕切り線を見つけて用紙の境目を決め、用紙のレイアウトを作る。
   * 仕切り線が無ければ決まった升目に分ける。
   */
  static createPageLayouts(entities: CadEntity[], paperW: number, paperH: number, hidden?: Set<string>) {
    // 【変更 0.9943】並べ方 (1 枚に収まるか・縦横の仕切り線・決まった升目・はみ出した図形の振り分け) は部品 (jww/pages.rs) が決める。
    //   図形の範囲 (bounds) と線の端だけを渡し、用紙の枠と図形の番号を受け取る。0.9942 までの TypeScript は tests/unit/ref/jww-9851-ts.ts
    const bb = JwwReader.boxes(entities);
    const n = entities.length;
    const v = new Float64Array(n * 9);
    for (let i = 0; i < n; i++) {
      v.set(bb.subarray(i * 4, i * 4 + 4), i * 9);
      const e = entities[i];
      if (e instanceof CadLine) { v[i * 9 + 4] = 1; v[i * 9 + 5] = e.startPt.x; v[i * 9 + 6] = e.startPt.y; v[i * 9 + 7] = e.endPt.x; v[i * 9 + 8] = e.endPt.y; }
      if (hidden?.has(e._props.layerName)) v[i * 9 + 4] += 2;   // 【追加 0.12481】隠したレイヤの図形
    }
    const o = withKernels((k, put) => {
      const d = put(new Uint8Array(v.buffer));
      k.jww_pages(d.ptr, n, paperW, paperH);
      const o = kernelsF64(k).slice();
      k.f64_free();
      return o;
    });
    const lays: PaperLayout[] = [];
    let at = 1;
    for (let p = 0; p < o[0]; p++) {
      const fb = new Bounds2D(o[at], o[at + 1], o[at + 2], o[at + 3]);
      const two = o[at + 4] !== 0, m = o[at + 5];
      at += 6;
      const ents: CadEntity[] = [];
      for (let q = 0; q < m; q++) ents.push(entities[o[at + q]]);
      at += m;
      lays.push(new PaperLayout(ents, fb, two ? new Bounds2D(o[at - m - 6], o[at - m - 5], o[at - m - 4], o[at - m - 3]) : fb, [], paperW, paperH, 0));
    }
    return lays;
  }
  /* 【追加 0.9521】図形ごとの範囲 [minX, minY, maxX, maxY] を並べたもの (図形の順) */
  static boxes(entities: CadEntity[]) {
    const bb = new Float64Array(entities.length * 4);
    for (let i = 0; i < entities.length; i++) {
      const b = entities[i].bounds();
      bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
    }
    return bb;
  }
}
