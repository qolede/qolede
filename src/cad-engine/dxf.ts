import { ownEntry } from './common/model';
import { SortEnts } from './common/sortents';   // 【追加 0.1184】
import { lineTypeOf } from './common/linetype-text';
import type { LineTypeTexts } from './common/linetype-text';
import type { SortTable } from './common/sortents';
import { XClip } from './common/xclip';   // 【追加 0.1185】
import { buildDimension, propsWith } from './common/dim-build';   // 【追加 0.3432】
import type { DimGeom, DimStyleVars } from './common/dim-build';
import { hatchGradient, CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadDocument, CadEllipse, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, CadWipeout, CadXline, decodeCadTextCodes, EntityProperties, PaperLayout, ParseProgress, ParseWarn, Point2D } from './common/model';
import type { CadGeoData, HatchPatLine, SxfRaster } from './common/model';   // 【追加 0.706】
import { DocumentPostProcessor } from './common/post-process';
import { CAD_EXPAND_DOC_ENTITIES, DXF_LTYPE_DASHES } from '../common/limits';   // 【追加 0.760】【変更 0.857】【変更 0.10851】DWG_ITEM_COUNT は dxf/doc.rs の ITEM_COUNT
import { sjisLooksJapanese } from '../common/text/encoding';   // 【追加 0.2501】宣言が Windows-1252 の Shift_JIS (P6)
import { expandWidePolyline } from './common/wide-polyline';
import type { WideVertex } from './common/wide-polyline';
import { kernelsF64, kernelsText, openKernels, takeF64, takeResult, withKernels } from '../common/wasm/kernels';   // 【追加 0.6346】DXF の行分け
import type { KernelsExports } from '../common/wasm/kernels';
import { DwgHelpers } from './dwg/helpers';   // 【変更 0.1088】dwg.ts を通さない (dwg.ts が R12 の読み取りで dxf.ts を読むので、回り込みになる)
import { mpolygonParts } from './dwg/hatch';   // 【変更 0.11002】辺を点にする所 (arcEdgePoints など) は部品 (common/geom.rs)
import type { CadEntity } from './common/model';
import { SplineEvaluator } from './common/transform';   // 【追加 0.968】通過点だけのスプライン (C-1)
import { mtextColsFrom, annotRawColor, leaderArrow, applyMtextColumns, buildArcText, buildShapeMark, buildMesh, buildMLeader, buildOleFrame, buildTolerance, buildUnderlay, mtextBackground } from './common/annot';   // 【追加 0.971】
import type { MLeaderLine } from './common/annot';
import { ttfFamily } from './common/text-font';   // 【追加 0.4062】
import { proxyBytesFromDxf, proxyGraphicsEntities } from './common/proxy-graphics';   // 【追加 0.1086】代理図形
import { acisReveal, acisWireframe, parseAcis } from './common/acis';   // 【追加 0.1089】3D のソリッド・リージョンの形 (ACIS)
import { buildMline } from './common/mline';   // 【追加 0.4161】多重線スタイル
import type { MlineElement, MlineStyle, MlineVertex } from './common/mline';
import type { DwgFileInfo } from './dwg/info';   // 【追加 0.4611】DXF のファイルの情報も同じ形
import { minsertPoints } from './common/geom';   // 【追加 0.11521】列・行に並べる挿入の挿入点
// 【追加 0.318】型。グループコードと値の組
export interface DxfCode { code: number; value: string; bin?: Uint8Array; }
/*
 * 【追加 0.8311】バイナリ DXF の長さつきのバイト列 (代理図形・ACIS の 310) の組。値の 16 進の文字は読まれたときに作る (value)。
 *   読む所 (parseAcds・proxyBytesFromDxf) は bin のバイトをそのまま使う。0.8310 までは 1 組ごとに 16 進の文字を作り、使う所で
 *   バイトに戻していた。3D Gas station.dxf (14 MB) では 7.8 万組・990 万バイトで、字句の読み 0.2 秒の 4 分の 3 がこの文字づくりだった
 */
export class DxfBinCode implements DxfCode {
  declare code: number;
  declare bin: Uint8Array;
  constructor(code: number, bin: Uint8Array) { this.code = code; this.bin = bin; }
  get value(): string {   // 2 進の値の 16 進の字
    const h: string[] = new Array(this.bin.length);
    for (let i = 0; i < h.length; i++) h[i] = HEX2[this.bin[i]];
    return h.join('');
  }
}
/* 【追加 0.10621】部品が JSON に書いた数 (null は NaN) */
const num = (v: number | null) => v === null ? NaN : v;
/* 【追加 0.10052】部品から組の位置を 1 度に受け取る数 (26 万組 = 8 MB) */
const DXF_DOC_CHUNK = 1 << 18;
/* 【追加 0.10052】文字列を UTF-8 にしたときのバイト数 (TextEncoder と同じ。対でない代理は U+FFFD の 3 バイト) */
function utf8Length(t: string): number {
  let n = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 0x80) n++;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < t.length && (t.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
/* 【追加 0.6991】バイナリ DXF を部品 (dxf_binary) で 1 度に読む組の数 (結果は 1 組 32 バイト) */
const DXF_BINARY_PAIRS = 1 << 18;
/* 【追加 0.6991】部品を使うか (試験で切り替える)。last は最後のバイナリ DXF の読みで部品を使ったか ('kernel'・'ts') */
export const dxfKernelTuning = { kernel: true, last: '' };
/* 【追加 0.1089】バイトの 16 進 2 桁 (大文字) */
const HEX2 = Array.from({ length: 256 }, (_, i) => (i | 0x100).toString(16).slice(1).toUpperCase());
// 【変更 0.10852】寸法スタイルの群コード → 変数の表 (DIM_VAR_CODES・DIM_CODE_KEY) は rust/kernels の dxf_tables.rs に移した
/* 【追加 0.3432】寸法のブロックが無いときに組み立てる材料 (読んだ DIMENSION → 点と寸法スタイル)。buildMissingDimBlocks が使って消す */
const dimBuild = new WeakMap<CadDimension, { geom: DimGeom; vars: DimStyleVars }>();
/* 【追加 0.10631】図形の組の並び → 部品 (dxf/doc.rs の put_props) が読んだ共通の値 (計画の中の 14 個) */
const DXF_PROPS_N = 14;
const propsRec = new WeakMap<DxfCode[], Float64Array>();
/* 【追加 0.10682】図形の組の並び → 部品 (dxf/doc.rs の put_geom) が読んだ簡単な図形の値 */
const geomRec = new WeakMap<DxfCode[], Float64Array>();
/* 【追加 0.5651】数として読めた値 (有限) ならそのまま、NaN・無限大なら既定の値 */
const finiteOr = (v: number, d: number) => Number.isFinite(v) ? v : d;
/* VERTEX を種別つきで取り出したもの (メッシュの判定用) */
interface DxfVertexRec { x: number; y: number; b: number; flags: number; idx: number[]; sw?: number; ew?: number; }
/* 【追加 0.971】寸法スタイルの値 (DIMTXT 140・DIMSCALE 40・DIMGAP 147・DIMASZ 41・DIMLDRBLK 341 の矢印のブロックの名前) */
// 【変更 0.3432】寸法のブロックの無い寸法を組み立てるために、延長線・矢印・色・値の書き方の変数も読む (cad-engine/dim-build の DimStyleVars)
type DxfDimVars = DimStyleVars;
/* 【追加 0.10051】dxf_enc (rust/kernels/src/cad/dxf/enc.rs) の結果。ask: 1 = Shift_JIS として日本語らしければ、2 = Shift_JIS として置換文字が出なければ shift_jis */
interface DxfEnc { bin: number; enc: string | null; valid: number; ask: number; }
/* 【追加 0.10052】部品 (dxf/doc.rs) が作った記録の切り分けの計画 (v) と、その節の始めの組の番号 (base) */
interface DxfPlan { base: number; v: Float64Array }
/* 【追加 0.10052】節 (名前 → 組) と、ENTITIES・BLOCKS の計画 */
interface DxfSections { sections: Record<string, DxfCode[]>; plans: { ents: DxfPlan | null; blocks: DxfPlan | null }; tables: DxfTablesJson; paper: DxfPaperRead; objects: DxfObjectsRead }
/* 【追加 0.10860】OBJECTS の残りと ACDSDATA の読み (dxf/objects.rs の dxf_doc_objects・dxf_doc_acds)。数の null は NaN */
interface DxfObjectsRead {
  sort: [string, [string, string][]][];   // 描く順の表: 持ち主, [図形, 並べ替え] (大文字の 16 進)
  xclip: [string, (number | null)[], number][];   // 切り抜き: 挿入, ブロックの座標の境界の x, y…, 反転なら 1 (【変更 0.11004】多角形まで部品で)
  geo: [number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, string, string] | null;
  info: [number, string | number][];   // 図面のプロパティ: [群コード, 生の文字 (2〜9・300〜309) か正の数 (40〜42)]
  acds: Map<string, Uint8Array> | null;
}
/* 【追加 0.10859】用紙空間の組み立ての読み (dxf/doc.rs の dxf_doc_paper)。ビューポートは値と、組の中の番号の文字を引く関数 */
interface DxfPaperRead { vps: { name: string; sub: boolean; g: Float64Array; str: (k: number) => string; codes: () => DxfCode[] }[]; sizes: { g: Float64Array; name: string; br: string | null }[] }
/* 【追加 0.10621】部品 (dxf/tables.rs の dxf_doc_tables) が読んだ HEADER と表。数の null は NaN (parseInt・parseFloat の NaN) */
interface DxfTablesJson {
  header: [string, string][];
  layers: [string, number | null, number | null, number, string, number | null, number, number | null | 'none'][];   // 名前, 62, 420, 290, 6, 370, 凍結, 1071
  ltypes: [string, (number | null)[], [number | null, number | null, number | null, number | null, number | null, number | null, string, string][]?][];   // 名前, 49, 線の中の字 (位置, 74, 高さ, 50, 44, 45, 文字様式, 9)
  layerHandles: [string, string][];
  styles: [string, number | null, number | null, number, string, string][];   // 名前, 幅係数, 斜体, 縦書き, 書体のファイル, 書体名
  blockRecords: [string, string][];
  // 【追加 0.10622】寸法スタイル・OBJECTS の小さな表
  dimDefault: DxfDimVars;
  dimStyles: [string, DxfDimVars][];
  wipeoutFrame: number;
  rasterFrame?: number;
  msLtScale?: number;
  imageDefs: [string, string][];
  underlays: [string, string][];
  dimVars?: DxfDimVars[];   // 【追加 0.10852】図形の寸法の変数 (計画の記録が番号で指す)
  mlineStyles: [string[], string, number | null, number | null, number | null, [number | null, number | null, number | null, string][]][];   // 引く名前, 名前, 70, 塗りの 62・420, 要素 (49・62・420・6)
}
/* OBJECTS の LAYOUT から拾った用紙の大きさ */
interface DxfPaperSize { tab: number; w: number; h: number; rot: number; name: string; units: number; margins: number[]; bName: string | null; }
// =================================================================================================
/*
 * DXF (テキストとバイナリ) を読んで CadDocument を作る。
 * 文字コードは $DWGCODEPAGE などで決める (Shift_JIS・EUC-JP など。R2007 以降は UTF-8)。
 */
export class DxfReader { // mathacad/rwader/dxf/DxfReader.java
  declare static _imageDefs: Map<string, string>;   // 【追加 0.580】IMAGEDEF のハンドル → ファイル名
  declare static _producedTotal: number;      // 【追加 0.857】この図面で作った図形の合計 (parse() ごとに 0 に戻す)
  declare static _producedWarned: boolean;
  declare static _attMode: number;            // 【追加 0.971】$ATTMODE (0 = 属性を出さない、1 = ふつう、2 = 隠す属性も出す)
  declare static _textStyles: Map<string, { wf: number; obl: number }>;   // 【追加 0.3434】文字スタイルの幅係数・斜体 (MTEXT に使う)
  declare static _mtextLinks: Map<string, { width: number; defH: number }>;   // 【追加 0.3434】R2000 の段組みで続きの段を持つ MTEXT の handle → 段の幅・高さ
  declare static _verticalStyles: Set<string>;   // 【追加 0.971】縦書きの文字スタイル (STYLE の 70 の 4) の名前 (大文字)
  declare static _layerHandles: Map<string, string>;   // 【追加 0.971】LAYER のハンドル (大文字) → 名前 (ビューポートの凍結した画層 331 を名前にする)
  declare static _blockRecHandles: Record<string, string>;   // 【追加 0.971】BLOCK_RECORD のハンドル (大文字) → ブロックの名前 (MULTILEADER の 341・344・342)
  declare static _dimStyles: Map<string, DxfDimVars>;   // 【追加 0.971】寸法スタイルの名前 (大文字) → 文字の高さ・尺度・すき間・矢印
  declare static _dimDefault: DxfDimVars;   // 【追加 0.971】ヘッダーの $DIMTXT などの値 (寸法スタイルが無いとき)
  declare static _dimVarList: DxfDimVars[];   // 【追加 0.10852】図形の寸法の変数 (部品の dim_vars_index の表)
  declare static _proxyDecoder: TextDecoder | null;   // 【追加 0.1086】代理図形の文字 (型 10・11) のコードページ ($DWGCODEPAGE)
  declare static _proxyLayers: string[];   // 【追加 0.14321】代理図形の型 16 (画層の番号) で引く、画層の表の並び
  declare static _proxyVer: number;   // 【追加 0.1086】代理図形の LWPOLYLINE (型 33) の並びの版 ($ACADVER の下 2 桁)
  declare static _acds: Map<string, Uint8Array> | null;   // 【追加 0.1089】R2013 以降の ACDSDATA の ACIS (SAB)。図形のハンドル (大文字) → バイト列
  declare static _inBlock: boolean;   // 【追加 0.971】ブロックの定義を読んでいる最中 (ATTDEF の扱いが変わる)
  declare static _splFrame: boolean;   // 【追加 0.13901】$SPLFRAME が 1: 3D 面の隠した辺とスプラインの制御の枠を出す
  declare static _wipeoutFrame: boolean;   // 【追加 0.971】WIPEOUTVARIABLES の 70 (枠を出す)
  declare static _underlayFiles: Map<string, string>;   // 【追加 0.971】下敷き (PDF など) の定義のハンドル → ファイル名
  declare static _mlineStyles: Map<string, MlineStyle>;   // 【追加 0.4161】多重線スタイル ('#' + ハンドル・名前 → スタイル)
  declare static _rasters: SxfRaster[] | null;   // 【追加 0.4162】画像 (IMAGE) の本体を探す一覧 (doc._sxfRasters)
  /* 【追加 0.971】点を WCS で持つ図形 (仕様書の OCS の表: line・point・3dface・3D の折れ線とメッシュ。各図形の表: LEADER・MLINE・SPLINE・ELLIPSE・MTEXT・TOLERANCE)。
   * 3D の折れ線とメッシュは POLYLINE の読み方の中で分けている */
  static WCS_TYPES = new Set(['LINE', 'POINT', '3DFACE', 'LEADER', 'MLINE', 'SPLINE', 'ELLIPSE', 'MTEXT', 'TOLERANCE']);
  // -------------------------------------------------------------------------------------------------
  // 【修正】引数を buffer に変更し、最初の2行を書き換え
  static async parse(buffer: ArrayBuffer, _providedFileName: string | null = null) {
    // 【変更 0.10051】バイナリかどうかと文字コードは rust/kernels (dxf_enc.rs) が決める。0.10041 まではここで TypeScript が決めていた
    //   (頭の 22 バイト・HEADER の $ACADVER と $DWGCODEPAGE・UTF-8 としての正しさ・$DWGCODEPAGE の行・ASCII でない字と置換文字の数)。
    //   字を読む所 (TextDecoder) と、部品が頼む確かめ (Shift_JIS として日本語らしいか・置換文字が出ないか) はここ
    const u8 = new Uint8Array(buffer);
    const enc = withKernels((k, put) => { const d = put(u8); k.dxf_enc(d.ptr, d.len); return JSON.parse(new TextDecoder().decode(takeResult(k))) as DxfEnc; });
    if (enc.bin) { const codes = this.tokenizeBinary(buffer, enc.enc as string); ParseProgress.report(0.7); return this.parseCodes(codes); }
    // 【変更 0.14101】字を読むのは文字コードが決まってから 1 回。0.14001 までは先に UTF-8 で読み、Shift_JIS を確かめた字も捨てて読み直した
    //   (Chrome は 60 MB の Shift_JIS を読むのに約 0.5 秒かかる)
    let encoding = enc.enc, sjis: string | null = null;
    if (enc.ask === 1 && sjisLooksJapanese(u8)) encoding = 'shift_jis';
    else if (enc.ask === 2) {
      const s = new TextDecoder('shift-jis').decode(buffer);
      if (!s.includes('\ufffd')) { encoding = 'shift_jis'; sjis = s; }
    }
    const text = sjis ?? new TextDecoder(encoding || 'utf-8').decode(buffer);
    // 【変更 0.10052】行に分けて群コードと値の組にする所 (tokenizeText・dxf_lines) と節に分ける所 (splitSections) は rust/kernels の dxf/doc.rs。
    //   部品には読んだ文字を UTF-8 で置き (正しい UTF-8 のファイルはそのバイト)、値は文字列の位置で受け取って切り出す
    ParseProgress.report(0.1);   // 【変更 0.10052】字句は部品が 1 度に行うので、割合は字を読んだ所 (0.1) と節に分けた所 (0.7) だけ (0.10051 までは行ごと)
    const utf8 = (!encoding || encoding === 'utf-8') && enc.valid;
    const sections = (() => {   // 部品 (図面ごとに起こす) は節に分けたら手放す (並びのメモリーを図形を作る間に持たない)
      const k = openKernels();
      const cut = this.textDoc(k, text, utf8 ? (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf ? u8.subarray(3) : u8) : null);   // TextDecoder は頭の BOM を落とす
      return this.splitDoc(k, cut);
    })();
    ParseProgress.report(0.7);
    return this.parseSections(sections);
  }
  /* 【追加 0.10052】読んだ文字 text を部品 k (dxf_doc.rs) に UTF-8 で置いて字句に分け (0.10051 までの tokenizeText と同じ決まり)、組 [s, e) を
   *  DxfCode の並びにする関数を返す。bytes は text と同じ UTF-8 のバイトがあるとき (写す手間を省く) */
  static textDoc(k: KernelsExports, text: string, bytes: Uint8Array | null): (s: number, e: number) => DxfCode[] {
    const n8 = bytes ? bytes.length : utf8Length(text);
    const p = k.dxf_doc_buf(n8) >>> 0;
    if (bytes) new Uint8Array(k.memory.buffer, p, n8).set(bytes);
    else new TextEncoder().encodeInto(text, new Uint8Array(k.memory.buffer, p, n8));
    const n = k.dxf_doc_text() >>> 0;
    k.dxf_doc_extra();
    const extra = kernelsText(k)(0, Infinity);   // 「^ と文字」を戻した値の置き場
    return (s, e) => {
      e = Math.min(e, n);
      if (e <= s) return [];
      const out: DxfCode[] = [];   // new Array(大きな数) は疎な配列になって遅いので push で積む
      for (let c = s; c < e; c += DXF_DOC_CHUNK) {   // 位置の置き場が大きくならないよう区切って受け取る
        k.dxf_doc_toks(c, Math.min(e, c + DXF_DOC_CHUNK));
        const v = kernelsF64(k);
        for (let j = 0; j < v.length; j += 4) out.push({ code: v[j], value: (v[j + 1] ? extra : text).slice(v[j + 2], v[j + 2] + v[j + 3]) });
      }
      return out;
    };
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.1088】群コードの列から図面を作る (parse の後半を分けた)。R12 の DWG (dwg-r12.ts) も、読んだ記録を DXF の群コードにしてここへ渡す */
  static parseCodes(codes: DxfCode[]) { return this.parseSections(this.splitCodes(codes)); }
  /* 【追加 0.10052】群コードの列を節に分ける。分ける所は rust/kernels の dxf/doc.rs (値を UTF-8 でつないで置き、群コードと値の長さで区切る)。
   *  節は元の組を切り出す (0.10051 までの splitSections と同じ結果) */
  static splitCodes(codes: DxfCode[]) {
    const k = openKernels(), n = codes.length;
    const vals = new TextEncoder().encode(codes.map(c => c.value).join(''));
    const vp = k.dxf_doc_buf(vals.length) >>> 0;   // 先に置き場を作る (メモリーが広がると前の buffer は使えない)
    new Uint8Array(k.memory.buffer, vp, vals.length).set(vals);
    const mp = k.alloc8(n * 16) >>> 0, meta = new Float64Array(k.memory.buffer, mp, n * 2);
    for (let i = 0; i < n; i++) { meta[i * 2] = codes[i].code; meta[i * 2 + 1] = codes[i].value.length; }
    k.dxf_doc_codes(mp, n);
    return this.splitDoc(k, (s, e) => codes.slice(s, e));
  }
  /* 【変更 0.10621】HEADER の変数 (読みは dxf_tables.rs。0.10053 までは parseHeader) */
  static headerOf(t: DxfTablesJson) {
    const vars: Record<string, string> = {};
    for (const [n, v] of t.header) vars[n] = v;
    return new CadHeader(vars);
  }
  /* 【変更 0.10621】画層 (LAYER の表の読みは dxf_tables.rs。0.10053 までは parseLayers)。【修正 0.209】370 は 1/100 mm。
   *  【追加 0.209】凍結した画層は描かない。【追加 0.698】420 の実 RGB。【追加 0.1182】拡張データ AcCmTransparency の 1071 の透明度 */
  static layersOf(t: DxfTablesJson) {
    const layers: Record<string, CadLayer> = { "0": CadLayer.defaultLayer() };
    for (const [n, c, tcRaw, plot, lt, lwRaw, frozen, ltrRaw] of t.layers) {
      const color = num(c), tc = num(tcRaw), lw = num(lwRaw), ltr = ltrRaw === 'none' ? null : num(ltrRaw);
      const ly = new CadLayer(n, tc >= 0 ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : CadColor.byIndex(Math.abs(color)), color >= 0 && !frozen, !!plot && n.toUpperCase() !== "DEFPOINTS", lt, lw >= 0 ? lw / 100 : DwgHelpers.dwgLineWeightToMm(lw));
      if (frozen) ly.frozen = true;
      const a = EntityProperties.alphaOf(ltr);
      if (a !== undefined && a >= 0 && a < 1) ly.alpha = a;
      layers[n] = ly;
    }
    return layers;
  }
  /* 【変更 0.10621】線種の要素 (LTYPE の表の読みは dxf_tables.rs。0.10053 までは parseLineTypes) */
  // 破線の長さと、線の中の字。ltScale ($LTSCALE) を掛けて返す
  static lineTypesOf(t: DxfTablesJson, ltScale = 1) {
    const ltypes: Record<string, number[]> = {}, texts: Record<string, LineTypeTexts> = {};
    for (const [n, d, x] of t.ltypes) {
      const r = lineTypeOf(d.map(num), (x || []).map(([at, flags, h, rot, ox, oy, style, text]) => ({
        at: num(at), height: num(h), rot: num(rot), mode: num(flags) & 1 ? 1 : num(flags) & 8 ? 2 : 0, x: num(ox), y: num(oy), style, text, shape: !!(num(flags) & 4) })), ltScale);
      // 同じ名前は後の項目が勝つ
      if (r.dashes.length) ltypes[n] = r.dashes; else delete ltypes[n];
      if (r.texts) texts[n] = r.texts; else delete texts[n];
    }
    return { ltypes, texts };
  }
  /* 【変更 0.10621】BLOCK_RECORD のハンドル (大文字) → ブロックの名前 (読みは dxf_tables.rs。0.10053 までは parseBlockRecordHandles) */
  static blockRecordsOf(t: DxfTablesJson) {
    const m: Record<string, string> = {};
    for (const [h, n] of t.blockRecords) m[h] = n;
    return m;
  }
  /* 【変更 0.10621】文字スタイルの TrueType の書体名。名前 (大文字) → 書体名 (text-font の ttfFamily)。書体名は拡張データ ACAD の 1000 を先に、
   *  無ければ書体のファイル名 (3)。SHX・日本語の書体のスタイルは入れない (STYLE の表の読みは cad/dxf/tables.rs。0.10053 までは parseTextFonts) */
  static textFontsOf(t: DxfTablesJson) {
    const out: Record<string, string> = {};
    for (const [n, , , , file, family] of t.styles) { const f = family ? ttfFamily(family, true) : ttfFamily(file); if (f) out[n.toUpperCase()] = f; }
    return out;
  }
  /* 【追加 0.10052】部品 (dxf_doc.rs) が分けた節を、名前 → 組の並び にする (0.10051 までの splitSections と同じ順・同じ知らせ)。切り出しは cut */
  static splitDoc(k: KernelsExports, cut: (s: number, e: number) => DxfCode[]): DxfSections {
    k.dxf_doc_split();
    const r = JSON.parse(new TextDecoder().decode(takeResult(k))) as { sec: number[][]; warn: string[]; trunc: number };
    const sections: Record<string, DxfCode[]> = {}, at = new Map<string, number[]>();
    for (const [ni, s, e] of r.sec) { const nm = cut(ni, ni + 1)[0].value.trim(); sections[nm] = cut(s, e); at.set(nm, [s, e]); }
    if (r.trunc) ParseWarn.truncated = true;
    for (const w of r.warn) ParseWarn.skip('DxfReader', new Error(w));
    // 図形とブロックの記録の切り分けの計画 (組の番号は並び全体の番号、base は節の始め)
    const plan = (nm: string, f: (s: number, e: number) => void): DxfPlan | null => { const x = at.get(nm); if (!x) return null; f(x[0], x[1]); return { base: x[0], v: takeF64(k) }; };
    // 【追加 0.10621】HEADER の変数と表 (LAYER・LTYPE・STYLE・BLOCK_RECORD) も部品が読む (dxf/tables.rs)。
    // 【変更 0.10852】図形の寸法の変数を計画に入れるので、表を先に読む
    const h = at.get('HEADER') || [0, 0], t = at.get('TABLES') || [0, 0];
    const o = at.get('OBJECTS') || [0, 0];   // 【追加 0.10622】
    k.dxf_doc_tables(h[0], h[1], t[0], t[1], o[0], o[1], DXF_LTYPE_DASHES);
    const tables = JSON.parse(new TextDecoder().decode(takeResult(k))) as DxfTablesJson;
    const plans = { ents: plan('ENTITIES', (s, e) => k.dxf_doc_ents(s, e)), blocks: plan('BLOCKS', (s, e) => k.dxf_doc_blocks(s, e)) };
    k.dxf_doc_dimvars();   // 【追加 0.10852】計画の記録が指す寸法の変数の表
    tables.dimVars = JSON.parse(new TextDecoder().decode(takeResult(k))) as DxfDimVars[];
    // 【追加 0.10859】*Paper_Space… のブロックの中のビューポートと LAYOUT の用紙 (組の番号は並び全体の番号)
    const b = at.get('BLOCKS') || [0, 0];
    k.dxf_doc_paper(b[0], b[1], o[0], o[1]);
    const pv = takeF64(k), at1 = (n: number) => cut(n, n + 1)[0].value;
    const paper: DxfPaperRead = { vps: [], sizes: [] };
    let q = 0;
    for (let n = pv[q++]; n > 0; n--) {
      const nm = pv[q], sub = pv[q + 1] === 1, s0 = pv[q + 2], len = 19 + 2 * pv[q + 3 + 14];
      paper.vps.push({ name: nm >= 0 ? at1(nm).trim() : 'null', sub, g: pv.subarray(q + 3, q + 3 + len), str: (j: number) => at1(s0 + j),
        codes: () => { let e = s0; while (e < s0 + 10000 && e < b[1] && cut(e, e + 1)[0].code !== 0) e++; return cut(s0, e); } });
      q += 3 + len;
    }
    for (let n = pv[q++]; n > 0; n--, q += 11) {
      const g = pv.subarray(q, q + 11);
      paper.sizes.push({ g, name: g[4] >= 0 ? at1(g[4]).trim() : '', br: g[10] >= 0 ? at1(g[10]).trim() : null });
    }
    // 【追加 0.10860】OBJECTS の描く順・切り抜き・地理的位置・図面のプロパティと ACDSDATA の ASM_Data
    k.dxf_doc_objects(o[0], o[1]);
    const objects = JSON.parse(new TextDecoder().decode(takeResult(k))) as DxfObjectsRead;
    objects.acds = null;
    const ac = at.get('ACDSDATA');
    if (ac) {
      const bad = k.dxf_doc_acds(ac[0], ac[1]) < 0;
      const bytes = takeResult(k), v = takeF64(k);
      if (bad) new Uint8Array(v[0]);   // 長さが負: 0.10859 までと同じ RangeError
      const map = new Map<string, Uint8Array>(), td = new TextDecoder();
      for (let n = 0, q = 1, p = 0; n < v[0]; n++, q += 2) { const h = td.decode(bytes.subarray(p, p + v[q])); p += v[q]; map.set(h, bytes.slice(p, p + v[q + 1])); p += v[q + 1]; }
      if (map.size) objects.acds = map;
    }
    return { sections, plans, tables, paper, objects };
  }
  /* 【変更 0.10052】節から図面を作る (0.10051 までの parseCodes の後半) */
  static parseSections({ sections, plans, tables: tj, paper, objects }: DxfSections) {
    this._imageDefs = new Map(tj.imageDefs);   // 【変更 0.10622】IMAGEDEF の読みは dxf_tables.rs (0.10621 までは parseImageDefs)
    const header = this.headerOf(tj);
    const layers = this.layersOf(tj);
    this._proxyLayers = tj.layers.map(l => l[0]);
    // 【追加 0.952】全体の線種の尺度 ($LTSCALE)。0.951 までは読まず、1/500 の mm の図面の一点鎖線が 500 分の 1 の細かさで実線のように見えた
    const ltScale = parseFloat(header.variable('$LTSCALE') || '');
    const { ltypes: lineTypes, texts: lineTypeTexts } = this.lineTypesOf(tj, ltScale);
    // 【変更 0.857】作る図形の合計は、図面 1 つ (全ブロックと ENTITIES) で数える。0.802 までは parseEntitiesSplit を呼ぶたびに 0 から数えたので、
    // ブロックごとに別の 200 万個ぶんがあり、配列挿入 2 個のブロックを 12 個並べた 2.5 KB の DXF で 2,500 万個・3 GB になった (0.802 のレビューの C3)
    this._producedTotal = 0; this._producedWarned = false;
    // 【追加 0.971】$ATTMODE と縦書きの文字スタイル。図形を読む前に決める
    // 【追加 0.1086】代理図形の文字のコードページと、LWPOLYLINE のビットの並びの版
    try { this._proxyDecoder = new TextDecoder(DwgHelpers.dxfCharset(header.variable('$DWGCODEPAGE') || '')); } catch { this._proxyDecoder = null; }
    { const av = /^AC10(\d\d)$/i.exec(String(header.variable('$ACADVER') || '').trim()); this._proxyVer = av ? Number(av[1]) : 15; }
    const am = parseInt(header.variable('$ATTMODE') || '');
    this._attMode = am === 0 || am === 2 ? am : 1;
    this._verticalStyles = new Set(tj.styles.filter(x => x[3]).map(x => x[0].toUpperCase()));
    this._textStyles = new Map(tj.styles.map(x => [x[0].toUpperCase(), { wf: num(x[1]), obl: num(x[2]) }]));   // 【追加 0.3434】
    this._mtextLinks = new Map();
    this._layerHandles = new Map(tj.layerHandles);
    this._blockRecHandles = this.blockRecordsOf(tj);
    this._acds = objects.acds;   // 【追加 0.1089】【変更 0.10860】読みは dxf_objects.rs の dxf_doc_acds (0.10859 までは parseAcds)
    // 【変更 0.10622】ヘッダーの寸法の変数の既定 ($DIMTXT など、【追加 0.3432】寸法のブロックの無い寸法の組み立てに使う変数も) と DIMSTYLE の表・
    // WIPEOUTVARIABLES の枠・下敷きの定義・多重線スタイルの読みは cad/dxf/tables.rs (0.10621 までは parseDimStyles・parseWipeoutFrame・
    // parseUnderlayDefs・parseMlineStyles)
    this._dimDefault = tj.dimDefault;
    this._dimStyles = new Map(tj.dimStyles);
    this._dimVarList = tj.dimVars || [];   // 【追加 0.10852】
    this._wipeoutFrame = !!tj.wipeoutFrame;
    this._splFrame = String(header.variable('$SPLFRAME') ?? '').trim() === '1';   // 【追加 0.13901】
    this._underlayFiles = new Map(tj.underlays);
    this._mlineStyles = this.mlineStylesOf(tj);   // 【追加 0.4161】
    this._rasters = [];   // 【追加 0.4162】
    this._inBlock = false;
    const blocks = this.parseBlocks(sections['BLOCKS'] || [], plans.blocks);
    const entResult = this.parseEntitiesSplit(sections['ENTITIES'] || [], plans.ents);
    const modelEntities = entResult.modelEntities;
    // 【追加 0.1184】描く順 (SORTENTSTABLE) で、空間・ブロックの図形を並べ替える
    let drawOrder = false;
    try {
      for (const t of this.sortTablesOf(objects)) {
        const name = (this._blockRecHandles || {})[t.owner] || '';
        const list = /^\*model_space$/i.test(name) ? modelEntities : /^\*paper_space$/i.test(name) ? entResult.paperEntities
          : name ? (ownEntry(blocks, name) || blocks[Object.keys(blocks).find(k => k.toUpperCase() === name.toUpperCase()) || ''])?.entities() : null;
        if (list && SortEnts.apply(list, t)) drawOrder = true;
      }
    } catch (e) { ParseWarn.skip('DxfReader.sortEnts', e); }
    // 【追加 0.1185】ブロックの切り抜き (XCLIP)
    try { XClip.attach([modelEntities, entResult.paperEntities, ...Object.values(blocks).map(b => b.entities())], this.xclipOf(objects)); } catch (e) { ParseWarn.skip('DxfReader.xclip', e); }
    // 【追加 0.971】点の表示の形と大きさ ($PDMODE・$PDSIZE、仕様書のヘッダー変数)。0.970 までは見ずに、いつも小さな丸で描いた
    this.applyPointDisplay(header, modelEntities, entResult.paperEntities, blocks);
    if (tj.rasterFrame) DwgHelpers.addImageFrames([modelEntities, entResult.paperEntities, ...Object.values(blocks).map(b => b.entities())]);   // 【追加 0.13901】画像の枠
    const blockViewports = this.paperViewportsOf(paper);
    // 【追加 0.3432】寸法のブロック (*D…) の無い寸法は、寸法スタイルどおりに組み立てたブロックを作って指させる
    try { this.buildMissingDimBlocks([modelEntities, entResult.paperEntities, ...Object.values(blocks).map(b => b.entities())], blocks); } catch (e) { ParseWarn.skip('DxfReader.dimBlocks', e); }
    DocumentPostProcessor.fillDimensionBlockText(modelEntities, blocks);
    const referenced = DocumentPostProcessor.collectReferencedBlockNames(modelEntities);
    for (const e of entResult.paperEntities) if (e instanceof CadDimension) referenced.add(e.blockName());   // 用紙の寸法の *D をモデルに出さない
    const expanded = [...modelEntities];
    DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
    DocumentPostProcessor.deduplicateDimensionTexts(expanded, modelEntities.length);   // 【修正 0.872】展開して足した文字だけが対象 (0.848 のレビュー C3)
    const blockRecordHandles = this.blockRecordsOf(tj);
    const layoutPaperSizes = this.layoutPaperSizesOf(paper, blockRecordHandles);
    let paperLayouts = this.buildPaperSpaceLayouts(blocks, blockViewports, entResult.paperEntities, entResult.paperViewports, layoutPaperSizes, this.viewportBordersOf(paper));
    if (paperLayouts.length === 0) {
      const fallback = DocumentPostProcessor.detectPaperLayout(blocks, referenced, new Set());
      if (fallback) paperLayouts.push(fallback);
    }
    const doc = new CadDocument(header, layers, blocks, expanded, paperLayouts, lineTypes);
    if (Object.keys(lineTypeTexts).length) doc._lineTexts = lineTypeTexts;
    if (tj.msLtScale) doc._msLtScale = tj.msLtScale;
    if (this._rasters?.length) doc._sxfRasters = this._rasters;   // 【追加 0.4162】画像の本体を SXF・JWW のラスタと同じ経路で描く
    this._rasters = null;
    if (drawOrder) doc._drawOrder = true;   // 【追加 0.1184】
    try { const tf = this.textFontsOf(tj); if (Object.keys(tf).length) doc._textFonts = tf; } catch (e) { ParseWarn.skip('DxfReader.textFonts', e); }   // 【追加 0.4062】
    // 【追加 0.1183】地理的位置 (GEODATA)。地図に重ねるときに使う
    try { const g = this.geoDataOf(objects); if (g) doc._geo = g; } catch (e) { ParseWarn.skip('DxfReader.geoData', e); }
    // 【追加 0.4611】図面のプロパティ (DWGPROPS) とヘッダーの最終保存者・編集時間を、DWG と同じ形 (doc._dwgInfo) にする (作者の依頼)
    try { const info = this.fileInfoOf(objects, header); if (info) doc._dwgInfo = info; } catch (e) { ParseWarn.skip('DxfReader.fileInfo', e); }
    return doc;
  }
  /*
   * 【追加 0.4611】DXF のファイルの情報 (属性の欄の「表題」「最終保存者」「編集時間」など。DWG の 0.1215 と同じ欄)。
   *   ・図面のプロパティ: OBJECTS の XRECORD で、最初の 1 が "DWGPROPS COOKIE" のもの (AutoCAD の DWGPROPS が書く)。
   *     2 表題・3 件名・4 作成者・6 コメント・7 キーワード・8 最終保存者・9 改訂番号・300〜309 カスタム (「名前=値」)・
   *     40 編集時間 (日)・41 作成日時・42 更新日時 (ユリウス日、その PC の時刻。ありえない日は DwgInfo の julianText が出さない)
   *   ・無ければヘッダーの $LASTSAVEDBY・$TDINDWG・$HYPERLINKBASE (作成・更新日時はヘッダーの $TDUCREATE などを DwgInfo が読む)
   *   文字は \U+XXXX・\M+ を戻す。何も無ければ null
   */
  static fileInfoOf(objects: DxfObjectsRead, header: CadHeader): DwgFileInfo | null {   // 【変更 0.10860】XRECORD を探して組を拾うのは dxf_objects.rs (0.10859 までは parseFileInfo)
    const info: DwgFileInfo = {};
    const txt = (v: string) => decodeCadTextCodes(v).trim();   // 記号の書き方 (%%c・\U+ など) を戻した文字
    const keys: Record<number, keyof DwgFileInfo> = { 2: 'title', 3: 'subject', 4: 'author', 6: 'comments', 7: 'keywords', 8: 'lastSavedBy', 9: 'revision' };
    for (const [code, value] of objects.info) {
      const k = keys[code];
      if (typeof value === 'number') { if (code === 40) info.editDays = value; else if (code === 41) info.created = value; else info.updated = value; }
      else if (k) { const v = txt(value); if (v) (info as Record<string, unknown>)[k] = v; }
      else {
        const v = txt(value), eq = v.indexOf('=');
        if (eq > 0 && v.slice(eq + 1).trim()) (info.custom ||= []).push([v.slice(0, eq).trim(), v.slice(eq + 1).trim()]);
      }
    }
    const hv = (k: string) => { const v = header.variable(k); return typeof v === 'string' ? txt(v) : ''; };   // ヘッダーの文字の変数 (無ければ空)
    if (!info.lastSavedBy && hv('$LASTSAVEDBY')) info.lastSavedBy = hv('$LASTSAVEDBY');
    if (info.editDays === undefined) { const n = parseFloat(hv('$TDINDWG')); if (n > 0) info.editDays = n; }
    if (!info.hyperlinkBase && hv('$HYPERLINKBASE')) info.hyperlinkBase = hv('$HYPERLINKBASE');
    return Object.keys(info).length ? info : null;
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /*
   * 【変更 0.6991】バイナリ DXF を群コードと値の組に分ける。バイトを読む所 (群コードの幅・値の型・長さつきのバイト列・途中で切れた所) は
   * rust/kernels (WebAssembly) の dxf_binary で、値の文字列 (TextDecoder・String・16 進) を作るのはここ。結果は TypeScript の版
   * (tokenizeBinaryTs、0.6990 まで) と同じ。部品が使えなければ TypeScript の版で読む
   */
  static tokenizeBinary(buffer: ArrayBuffer, encoding: string, headerOnly = false): DxfCode[] {
    if (dxfKernelTuning.kernel) {
      try {
        const codes = this.tokenizeBinaryKernels(buffer, encoding, headerOnly);
        dxfKernelTuning.last = 'kernel';
        return codes;
      } catch (e) {
        ParseWarn.skip('DxfReader.tokenizeBinaryKernels', e);
      }
    }
    dxfKernelTuning.last = 'ts';
    return this.tokenizeBinaryTs(buffer, encoding, headerOnly);
  }
  /* 【追加 0.6991】tokenizeBinary の部品の版。ファイルは部品に 1 度だけ置き、DXF_BINARY_PAIRS 組ずつ読む (大きなファイルで部品が膨らめば withKernels が捨てる) */
  static tokenizeBinaryKernels(buffer: ArrayBuffer, encoding: string, headerOnly: boolean, pairs = DXF_BINARY_PAIRS): DxfCode[] {   // pairs は試験のため
    const view = new DataView(buffer), u8 = new Uint8Array(buffer);
    const decoder = new TextDecoder(encoding);
    const codes: DxfCode[] = [];
    const oneByte = view.byteLength > 23 && view.getUint8(22) === 0 && view.getUint8(23) !== 0;
    return withKernels((k, put) => {
      const ptr = put(u8).ptr;
      let offset = 22, prev = -1, gfx = 0;
      try {
        for (;;) {
          const done = k.dxf_binary(ptr, u8.length, offset, oneByte ? 1 : 0, pairs, prev, gfx);
          const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0);   // 写さずに読む (この後は部品を呼ばないのでメモリーは動かない)
          const m = v.length - 2;
          prev = v[m]; gfx = v[m + 1];
          offset = k.consumed() >>> 0;
          for (let j = 0; j < m; j += 4) {
            const code = v[j], kind = v[j + 1], a = v[j + 2], b = v[j + 3];
            let valStr = '';
            if (kind === 0) valStr = decoder.decode(u8.subarray(a, a + b));
            else if (kind === 1) valStr = String(a);
            else if (kind === 2) valStr = String(view.getBigInt64(a, true));
            else if (kind === 4) { codes.push(new DxfBinCode(code, u8.subarray(a, a + b))); continue; }   // 【変更 0.8311】16 進の文字は作らない (DxfBinCode)
            codes.push({ code, value: valStr });
            if (code === 0 && valStr.trim().toUpperCase() === "EOF") return codes;
            if (headerOnly && code === 0 && valStr.trim() === "ENDSEC") return codes;
          }
          if (done) return codes;
        }
      } finally { k.f64_free(); }
    });
  }
  // 【変更 0.598】headerOnly: 最初の節の終わりで止める (文字コードを探すとき)
  /* 【変更 0.6991】TypeScript の版 (0.6990 までの tokenizeBinary。中身はそのまま) */
  static tokenizeBinaryTs(buffer: ArrayBuffer, encoding: string, headerOnly = false) {
    const view = new DataView(buffer);
    const decoder = new TextDecoder(encoding);
    const codes: DxfCode[] = [];
    let offset = 22; // 頭の印 (22 バイト) を読み飛ばす
    // 【追加 0.971】R14 より前 (R10〜R13) のバイナリ DXF は群コードが 1 バイト。拡張データ (1000 以上) は 255 の後に 2 バイトの本当の群コードが続く
    // (R12 の仕様書「Binary DXF Files」、2012 の仕様書「1 byte in DXF files prior to AutoCAD Release 14」)。0.970 までは
    // いつも 2 バイトとして読み、R12 のバイナリ DXF は 1 つも図形が出なかった。最初の組は 0 SECTION なので、2 バイト目が 0 かどうかで見分ける
    const oneByte = view.byteLength > 23 && view.getUint8(22) === 0 && view.getUint8(23) !== 0;
    // 【追加 0.1086】92 の直後から続く 310 (代理図形) だけは 16 進の文字にして残す。ほかの 310 (ACIS・縮小画像) は今までどおり飛ばす
    let prevCode = -1, gfxRun = false;
    while (offset < view.byteLength) {
      let code: number;
      if (oneByte) {
        code = view.getUint8(offset);
        offset += 1;
        if (code === 255) {
          if (offset + 2 > view.byteLength) break;
          code = view.getUint16(offset, true);
          offset += 2;
        }
      } else {
        if (offset + 2 > view.byteLength) break;
        code = view.getUint16(offset, true);
        offset += 2;
      }
      let valStr = "";
      if ((code >= 10 && code <= 59) || (code >= 110 && code <= 149) || (code >= 210 && code <= 239) || (code >= 460 && code <= 469) || (code >= 1010 && code <= 1059)) {
        if (offset + 8 > view.byteLength) break;
        valStr = String(view.getFloat64(offset, true));
        offset += 8;
      } else if ((code >= 60 && code <= 79) || (code >= 170 && code <= 179) || (code >= 270 && code <= 289) || (code >= 370 && code <= 389) || (code >= 400 && code <= 409) || (code >= 1060 && code <= 1070)) {
        if (offset + 2 > view.byteLength) break;
        valStr = String(view.getInt16(offset, true));
        offset += 2;
      } else if ((code >= 80 && code <= 99) || (code >= 420 && code <= 429) || (code >= 440 && code <= 459) || code === 1071) {
        if (offset + 4 > view.byteLength) break;
        valStr = String(view.getInt32(offset, true));
        offset += 4;
      } else if (code >= 160 && code <= 169) {
        if (offset + 8 > view.byteLength) break;
        valStr = String(view.getBigInt64(offset, true));
        offset += 8;
      } else if (code >= 290 && code <= 299) {
        if (offset + 1 > view.byteLength) break;
        valStr = String(view.getInt8(offset));
        offset += 1;
      } else if ((code >= 310 && code <= 319) || code === 1004) {
        // 【変更 0.598】長さつきのバイト列は値を作らずに飛ばす。どこからも使わないのに 1 バイトずつ文字をつないでいて、
        // 7 MB の ACIS で 700 MB を使っていた (3D Gas station.dxf)
        // 【バグ修正 0.598】1004 も長さつき。0.597 までは文字列として NUL まで読み、続きをごみの組として読んでいた
        if (offset + 1 > view.byteLength) break;
        const n = view.getUint8(offset);
        // 【変更 0.1089】94 の後の 310 (R2013 以降の ACDSDATA の ACIS) も残す
        if (code === 310 && (gfxRun || prevCode === 92 || prevCode === 94) && offset + 1 + n <= view.byteLength) {
          // 【変更 0.8311】16 進の文字は作らずにバイトを持つ (DxfBinCode。部品の版と同じ形)
          codes.push(new DxfBinCode(code, new Uint8Array(buffer, offset + 1, n)));
          gfxRun = true;
          prevCode = code;
          offset += 1 + n;
          continue;
        }
        offset += 1 + n;
      } else {
        let end = offset;
        while (end < view.byteLength && view.getUint8(end) !== 0) end++;
        valStr = decoder.decode(new Uint8Array(buffer, offset, end - offset));
        offset = end + 1;
      }
      codes.push({
        code,
        value: valStr
      });
      if (code !== 310) gfxRun = false;
      prevCode = code;
      if (code === 0 && valStr.trim().toUpperCase() === "EOF") break;
      if (headerOnly && code === 0 && valStr.trim() === "ENDSEC") break;
    }
    return codes;
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /* 【変更 0.10852】図形の寸法の変数 (寸法スタイルと拡張データ ACAD の DSTYLE の上書き)。作るのは部品 (dxf/tables.rs の dim_vars_index) で、
   *  ここは表の番号から写しを返すだけ (0.10851 までは dimVarsOf・setDimVar) */
  static dimVarsAt(i: number): DxfDimVars {
    const v = this._dimVarList?.[i];
    return v ? { ...v } : { txt: 2.5, scale: 1, gap: 0.625, asz: 2.5, ldrBlk: null };
  }
  /* 【追加 0.3432】寸法のブロックの無い寸法 (名前が無いか、その名前のブロックが無い) に、組み立てた図形のブロック「*QD_DIM番号」を作って
   * 指させる。名前を *D で始めないのは、どこからも指されない *D のブロックを図面に足す expandOrphanedDimensionBlocks に拾わせないため */
  static buildMissingDimBlocks(lists: CadEntity[][], blocks: Record<string, CadBlock>) {
    const has = (n: string) => !!n && Object.hasOwn(blocks, n);   // その名前のブロックがあるか
    let upper: Set<string> | null = null;   // 大文字にした元のブロックの名前 (矢じりのブロックが無い図面で、寸法ごとに全部の名前と比べない)。足す *QD_DIM は矢じりにならない
    const hasCi = (n: string) => has(n) || (upper ??= new Set(Object.keys(blocks).map(k => k.toUpperCase()))).has(n.toUpperCase());
    let n = 0;
    for (const list of lists) for (const e of list) {
      if (!(e instanceof CadDimension)) continue;
      const b = dimBuild.get(e);
      dimBuild.delete(e);
      if (!b || has(e.blockName())) continue;
      const ents = buildDimension(b.geom, b.vars, e._props, hasCi);
      if (!ents.length) continue;
      let name = '*QD_DIM' + (++n);
      while (has(name)) name = '*QD_DIM' + (++n);
      blocks[name] = new CadBlock(name, new Point2D(0, 0), ents);
      e.blkName = name;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /* 【変更 0.10052】BLOCKS の節のブロックを作る。見出しと中身の区切り・名前・基点・フラグの読みは rust/kernels の dxf/doc.rs の計画 (dxf_doc_blocks)。
   *  0.10051 までは組を 1 つずつたどってここで決めていた */
  static parseBlocks(codes: DxfCode[], plan: DxfPlan | null) {
    const blocks: Record<string, CadBlock> = {};
    const v = plan ? plan.v : new Float64Array(0);
    let bName: string | null = null,
      bx = 0,
      by = 0;
    for (let i = 0; i < v.length;) {
      if (v[i] === 3) {
        // 見出しの終わり: [3, 名前の組, 10 の X, 20 の Y, 70, 1 の組]。読めない基点 (空・nan など) は 0 (【変更 0.5651】)
        bName = v[i + 1] >= 0 ? codes[v[i + 1] - plan!.base].value.trim() : null;
        bx = v[i + 2]; by = v[i + 3];
        const bFlag = v[i + 4];   // 【追加 0.1087】70 のフラグ (4 = 外部参照、8 = 上書きの外部参照)
        if (bName && bFlag & 12) ParseWarn.xref(bName, v[i + 5] >= 0 ? codes[v[i + 5] - plan!.base].value.trim() : '');   // 外部参照は中身が無い。読み込みの記録に出す
        i += 6;
      } else if (v[i] === 4) {
        // 中身の無いブロック
        if (bName) blocks[bName] = new CadBlock(bName, new Point2D(bx, by), []);
        i++;
      } else if (v[i] === 5) {
        // 【バグ修正 0.580】ブロックの中身も ENTITIES と同じ読み方にする (POLYLINE の図枠や部品が消えていた)
        this._inBlock = true;
        let r;
        try { r = this.parseEntitiesSplit(codes, plan, i + 1); } finally { this._inBlock = false; }
        i = r.next + 1;   // 終わりの 6
        if (bName) blocks[bName] = new CadBlock(bName, new Point2D(bx, by), r.modelEntities.concat(r.paperEntities));
      } else break;
    }
    return blocks;
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【変更 0.10052】ENTITIES の節 (やブロックの中身) の図形を作る。どの組がどの図形か (0 の組で区切る・102 の群を外す・67 で用紙空間・POLYLINE と
   * VERTEX・SEQEND のまとめ) は rust/kernels の cad/dxf/doc.rs が決めた計画 plan (dxf_doc_ents) で受け取り、ここは組を切り出して図形を作るだけ。
   * 0.10051 までは組を 1 つずつたどってここで決めていた。plan の i から 1 (図形)・2 (POLYLINE) の記録を読み、ほか (ブロックの終わりの 6) で止まる
   */
  static parseEntitiesSplit(codes: DxfCode[], plan: DxfPlan | null, i = 0) {
    const modelEntities: CadEntity[] = [],
      paperEntities: CadEntity[] = [],
      paperViewports: CadViewport[] = [];
    let seenVp = false;
    const v = plan ? plan.v : new Float64Array(0);
    // 【追加 0.760】作る図形の合計の上限 (部分図の展開と同じ 200 万)。MINSERT・INSERT の配列 (1024 × 1024 で 105 万個) を並べた数 MB の細工した図面で、
    // 数億個の図形を作ってメモリー切れになった。超えたら以降は読まず、警告で知らせる
    // 【変更 0.857】数は parse() 1 回で通して持つ (上の parse() の注)
    const flush = (currentType: string, currentCodes: DxfCode[], paperSpace: boolean) => {
      if ((this._producedTotal || 0) > CAD_EXPAND_DOC_ENTITIES) {
        if (!this._producedWarned) { this._producedWarned = true; ParseWarn.skip("DxfReader 図形の総数", new Error('図形が ' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ' 個を超えたので、残りは読みませんでした')); }
        return;
      }
      if (paperSpace && currentType === "VIEWPORT") {
        const vp = this.viewportOf(geomRec.get(currentCodes)!, k => currentCodes[k].value, seenVp);   // 【変更 0.10859】値は部品 (dxf/doc.rs の viewport)
        if (vp) paperViewports.push(vp);
        const border = this.viewportBorder(currentCodes, seenVp);
        if (border) paperEntities.push(border);
        seenVp = true;
      } else {
        const e = this.handleEntity(currentType, currentCodes);
        if (e) {
          // 【変更 0.580】1 つの図形から複数の図形が出ることがある (3DFACE・MLINE・MINSERT・IMAGE)
          const list = Array.isArray(e) ? e : [e];
          this._producedTotal = (this._producedTotal || 0) + list.length;
          for (const x of list) {
            if (paperSpace) paperEntities.push(x);
            else modelEntities.push(x);
          }
        }
      }
    };
    while (i < v.length) {
      if (v[i] === 1) {
        // [1, 種類の組, 用紙空間, 共通の値 (DXF_PROPS_N 個、【追加 0.10681】), 簡単な図形の値の数と値 (【追加 0.10682】), 範囲…]
        const currentType = codes[v[i + 1] - plan!.base].value.trim(), paperSpace = v[i + 2] === 1;
        const gi = i + 3 + DXF_PROPS_N, gn = v[gi];
        const [currentCodes, ni] = this.planCodes(codes, plan!, gi + 1 + gn);
        propsRec.set(currentCodes, v.subarray(i + 3, gi));
        if (gn) geomRec.set(currentCodes, v.subarray(gi + 1, gi + 1 + gn));
        i = ni;
        if (currentType) flush(currentType, currentCodes, paperSpace);   // 種類が空の図形は作らない (前と同じ)
        continue;
      }
      if (v[i] !== 2) break;
      // [2, 用紙空間, 70, 71, 72, 隠す, 見出しの共通の値 (【追加 0.10681】), 見出しの範囲…, 頂点の数, (頂点の範囲…)…]
      const polyPS = v[i + 1] === 1, polyFlags = v[i + 2], polyM = v[i + 3], polyN = v[i + 4], hidden = v[i + 5] === 1;
      const polyClosed = (polyFlags & 1) !== 0;
      const [polyHdrs, ni] = this.planCodes(codes, plan!, i + 6 + DXF_PROPS_N);
      propsRec.set(polyHdrs, v.subarray(i + 6, i + 6 + DXF_PROPS_N));
      i = ni;
      const verts: InstanceType<typeof CadPolyline.Vertex>[] = [], vrecs: DxfVertexRec[] = [];
      // 【変更 0.10683】見出しの 40・41 と頂点の値は部品 (dxf/doc.rs の put_vertex) が読む: [40, 41, 頂点の数, (x, y, ふくらみ, 70, 40, 41, 番号の数, 番号…)…]
      const dsw = v[i], dew = v[i + 1];
      i += 2;
      for (let nv = v[i++]; nv > 0; nv--) {
        const [x, y, b, flags, sw, ew, ni2] = v.subarray(i, i + 7);
        const idx = Array.from(v.subarray(i + 7, i + 7 + ni2));
        i += 7 + ni2;
        verts.push(new CadPolyline.Vertex(new Point2D(x, y), b));
        vrecs.push({ x, y, b, flags, idx, sw, ew });
      }
      // 【追加 0.953】60 が 1 (表示しない) の POLYLINE は描かない。ほかの図形は 0.698 から見ているが、POLYLINE は別の道を通るので
      // 抜けていた (0.952 のレビュー G-3)
      if (hidden) continue;
      // 【重大バグ修正 0.106】3Dメッシュ(ポリフェイスメッシュ /
      // 多角形メッシュ)を、ただの折れ線として読んでいた。
      //
      // ポリフェイスメッシュ(POLYLINE の 70 に 64 のビット)では、
      // 続く VERTEX が 2 種類ある。
      //   70 = 192 … 実際の頂点。10/20/30 に座標が入る
      //   70 = 128 … 面の定義。71〜74 に頂点番号が入るだけで、
      //               10/20/30 は 0 のまま
      // 以前は後者も座標付きの頂点として扱っていたため、原点(0,0)へ
      // 向かう線が面の数だけ引かれ、図面の一点から放射状に線が
      // 伸びる状態になっていた(実データ shade.DXF / AutoCAD.DXF /
      // DRACAD.DXF は 46,124 頂点に対し面定義が 41,811 個ある)。
      // 面ごとに閉じた輪郭を作るように改めた。
      const meshOut = DwgHelpers.buildMeshEntities(this._splFrame ? vrecs.map(r => ({ ...r, idx: r.idx.map(Math.abs) })) : vrecs, polyFlags, polyM, polyN, this.extractProps(polyHdrs));
      if (meshOut) {
        for (const e of meshOut) {
          if (polyPS) paperEntities.push(e);
          else modelEntities.push(e);
        }
      } else if (verts.length) {
        // 【追加 0.580】曲線にしたポリラインの制御点 (頂点のフラグ 16) は描かない
        const shown = verts.filter((_, i) => (vrecs[i].flags & 16) === 0);
        const ctrl = this._splFrame ? vrecs.filter(r => (r.flags & 16) !== 0).map(r => new Point2D(r.x, r.y)) : [];   // 【追加 0.13901】当てはめの枠
        if (ctrl.length > 1) {
          let f: CadEntity = DwgHelpers.frameLine(ctrl, polyClosed, this.extractProps(polyHdrs));
          if ((polyFlags & 8) === 0) f = this.flipByCodes(f, polyHdrs);
          (polyPS ? paperEntities : modelEntities).push(f);
        }
        // 【追加 0.616】幅のある 2D ポリライン。見出しの 40・41 が既定の幅、頂点の 40・41 がそれを上書きする
        const recs = vrecs.filter(r => (r.flags & 16) === 0);
        if ((dsw > 0 || dew > 0 || recs.some(r => (r.sw || 0) > 0 || (r.ew || 0) > 0)) && (polyFlags & 8) === 0 && (polyFlags & 64) === 0) {
          const wv: WideVertex[] = recs.map(r => { const own = (r.sw || 0) > 0 || (r.ew || 0) > 0; return { x: r.x, y: r.y, bulge: r.b, sw: own ? r.sw || 0 : dsw, ew: own ? r.ew || 0 : dew }; });
          const wide = expandWidePolyline(wv, polyClosed, this.extractProps(polyHdrs));
          if (wide) {
            for (const w of wide) { const e = this.flipByCodes(w, polyHdrs); if (polyPS) paperEntities.push(e); else modelEntities.push(e); }
            continue;
          }
        }
        let poly: CadEntity = new CadPolyline(shown.length ? shown : verts, polyClosed, this.extractProps(polyHdrs));
        // 【追加 0.2841】2D ポリライン (8・16・64 でない) で線種の生成 (128) が無ければ、頂点ごとに線種の模様を始め直す
        if ((polyFlags & (8 | 16 | 64 | 128)) === 0) (poly as CadPolyline).segDash = true;
        // 【変更 0.706】3D ポリライン (70 の 8) の頂点は WCS なので、押し出し方向で裏返さない。0.701 までは負の押し出しで左右反転した
        // (0.701 のレビューの DXF の 3D ポリライン)
        if ((polyFlags & 8) === 0) poly = this.flipByCodes(poly, polyHdrs);
        if (polyPS) paperEntities.push(poly);
        else modelEntities.push(poly);
      }
    }
    return {
      modelEntities,
      paperEntities,
      paperViewports,
      next: i
    };
  }
  /* 【追加 0.10052】計画の「範囲の数, (始め, 終わり)…」(組の番号は部品の並びの番号) を読んで、節の組を切り出してつなぐ。戻り値は組と次の位置 */
  static planCodes(codes: DxfCode[], plan: DxfPlan, i: number): [DxfCode[], number] {
    const v = plan.v, b = plan.base, n = v[i++];
    if (n === 1) return [codes.slice(v[i] - b, v[i + 1] - b), i + 2];
    const out: DxfCode[] = [];
    for (let k = 0; k < n; k++, i += 2) for (let j = v[i] - b; j < v[i + 1] - b; j++) out.push(codes[j]);
    return [out, i];
  }
  // -------------------------------------------------------------------------------------------------
  static extractProps(codes: DxfCode[]) {
    const pr = propsRec.get(codes);
    if (pr) return this.propsOf(pr, codes);   // 【追加 0.10681】
    // 部品の計画から来ない組 (中に埋め込んだ MTEXT・属性・HELIX の前半) は、ここで読む
    let h = "0",
      l = "0",
      c = 256,
      tc = -1,   // 【追加 0.580】実 RGB (420)
      lt = "",
      lw = -1,
      lts = 1,   // 【追加 0.952】図形の線種の尺度 (48)
      tr: number | null = null;   // 【追加 0.1182】透明度 (440)
    for (const gc of codes) {
      if (gc.code === 5) h = gc.value.trim();
      else if (gc.code === 440 && tr === null) tr = parseInt(gc.value);
      else if (gc.code === 48) lts = parseFloat(gc.value);
      else if (gc.code === 8) l = gc.value.trim();
      else if (gc.code === 6) lt = gc.value.trim();
      else if (gc.code === 62) c = parseInt(gc.value);
      else if (gc.code === 420) tc = parseInt(gc.value);
      else if (gc.code === 370) lw = parseInt(gc.value);
    }
    let lwMm = -3.0;
    if (lw === -1) lwMm = -1.0;
    else if (lw === -2) lwMm = -2.0;
    else if (lw >= 0) lwMm = lw / 100.0;
    // 【v0.90】以前は ByLayer(256) を "#FFFFFF" に潰していたため、
    // 明示的な白(ACI 7)と区別できず、レンダラ側でヒューリスティック判定を
    // 強いていた。ACI 番号のまま CadColor に持たせる。
    // 負値は「レイヤー非表示」を意味するので絶対値を採る。
    const color = tc >= 0 ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : CadColor.byIndex(c < 0 ? -c : c);
    const p = EntityProperties.of(h, l, color, lt, lwMm);
    if (Number.isFinite(lts) && lts > 0 && lts !== 1) p.ltScale = lts;
    // 【追加 0.1182】透明度 (440)。0.1181 までは読まず、半透明の塗りも不透明に描いて下の線を隠した
    const a = EntityProperties.alphaOf(tr);
    if (a !== undefined && a !== 1) p.alpha = a;
    return p;
  }
  /* 【追加 0.10681】部品 (dxf/doc.rs の put_props) が読んだ共通の値から属性を作る。文字は図形の組の位置で引く */
  static propsOf(pr: Float64Array, codes: DxfCode[]) {
    const str = (k: number, d: string) => k >= 0 ? codes[k].value.trim() : d;   // k 番目の組の文字 (k が負なら既定の値 d)
    const c = pr[3], tc = pr[4];
    const color = tc >= 0 ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : CadColor.byIndex(c < 0 ? -c : c);
    const p = EntityProperties.of(str(pr[1], "0"), str(pr[2], "0"), color, str(pr[5], ""), pr[6]);
    if (pr[7] !== 1) p.ltScale = pr[7];
    const a = EntityProperties.alphaOf(pr[8] ? pr[9] : null);
    if (a !== undefined && a !== 1) p.alpha = a;
    return p;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.5651】数として読めない値 (空・nan・inf・1e999 など) は、その群コードが無いときと同じ既定の値にする。0.5641 までは NaN・無限大を
  //   そのまま返したので、たとえば挿入 (INSERT) の角度 (50) が空なら、ブロックの中の図形がすべて数でない座標になって消え、
  //   円弧の角度 (50・51) が nan なら円弧が描かれなかった (壊した DXF で見つけた。誤り・安定のレビュー 14 巡目 1 回目)
  static getNum(codes: DxfCode[], code: number, def: number): number {
    for (const gc of codes)
      if (gc.code === code) return finiteOr(parseFloat(gc.value), def);
    return def;
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.977】寸法の文字 (1)。空白 1 つ (値を出さない) は前後を詰めずに残す (getStr は詰めるので、0.971 の「空白 1 つ」がはたらかなかった) */
  static dimTextOf(codes: DxfCode[]): string {
    const gc = codes.find(c => c.code === 1);
    if (!gc) return "";
    return gc.value.replace(/[\r\n]+$/, '') === " " ? " " : gc.value.trim();
  }
  static getStr(codes: DxfCode[], code: number, def: string): string {   // 群コード code の最初の値 (無ければ def)
    for (const gc of codes)
      if (gc.code === code) return gc.value.trim();
    return def;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】押し出し 210・220・230 が (0,0,-1) の図形を図面の座標へ直す
  // 【変更 0.971】(0,0,-1) 以外の押し出し方向も、仕様書「Arbitrary Axis Algorithm」で OCS の X・Y 軸を求めて図面の座標 (の XY 面への投影) へ直す。
  // 0.970 までは Z が負で X・Y が 0 のときだけ裏返し、傾いた押し出しの図形 (斜めの面に描いた円など) は OCS の座標のまま描いていた。
  // 円・円弧は投影すると楕円になるので、新しい図形を返すことがある (呼ぶ側は戻り値を使う)
  static flipByCodes(e: CadEntity, codes: DxfCode[]): CadEntity {
    const pr = propsRec.get(codes);   // 【追加 0.10681】部品が読んだ押し出しと高さ
    const nx0 = pr ? pr[10] : this.getNum(codes, 210, 0), ny0 = pr ? pr[11] : this.getNum(codes, 220, 0), nz0 = pr ? pr[12] : this.getNum(codes, 230, 1);
    const elev = pr ? pr[13] : this.getNum(codes, 38, this.getNum(codes, 30, 0)) || 0;
    // 【変更 0.11531】向きの正規化・裏返し・任意軸のアルゴリズムで写すのは rust/kernels の common/geom.rs (cad_ocs の 3、DWG と共通)。
    //   0.11521 までの写しは tests/unit/ref/flip-codes-ts.ts
    // 【追加 0.12132】ほとんどの図形は上向き (0, 0, 1) で、写しても変わらない。部品を呼ばずに返す (呼ぶと図形ごとに値を並べて渡していた)
    if (nx0 === 0 && ny0 === 0 && nz0 > 0) return e;
    return DwgHelpers.ocsRun(e, 3, [nx0, ny0, nz0, elev, 0, 0]);
  }
  // 【追加 0.971】任意軸のアルゴリズム。N が Z 軸に近い (|Nx| と |Ny| が 1/64 未満) ときは Ax = Wy × N、それ以外は Ax = Wz × N。Ay = N × Ax。
  // 返すのは OCS の (x, y) を WCS の XY へ写す線形の部分 (a b; c d) = (Ax.x Ay.x; Ax.y Ay.y)
  static ocsMatrix(nx: number, ny: number, nz: number) { return DwgHelpers.ocsMatrix(nx, ny, nz); }   // 【変更 0.8202】DwgHelpers に移した (DWG の傾いた押し出しでも使う)
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.11002】HATCH の境界の道。辺を点の列にするのも部品 (dxf/doc.rs の dxf_paths_points、点にするのは DWG と共通の common/geom.rs)。
  //   g の o から [止まったか, 輪の数, (92 の印, 点の数, (x, y)…)…] を読み、[輪, …] と読み終えた位置を返す。止まった (0.11001 までは
  //   スプラインの辺の次数が制御点の数以上で TypeError) ときは null (前の読みを使う)
  static hatchPathsOf(g: Float64Array, o: number, flags: number[]): { loops: Point2D[][] | null; o: number } {
    const stopped = g[o++] === 1;
    const loops: Point2D[][] = [];
    for (let nl = g[o++]; nl > 0; nl--) {
      const flag = g[o++], loop: Point2D[] = [];
      for (let n = g[o++]; n > 0; n--, o += 2) loop.push(new Point2D(g[o], g[o + 1]));
      loops.push(loop); flags.push(flag);
    }
    return { loops: stopped ? null : loops, o };
  }

  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.971】$PDMODE の下 3 ビット: 0 = 点、1 = 何も出さない、2 = +、3 = ×、4 = 上へ短い線。32 = 円を足す、64 = 四角を足す。
   * $PDSIZE: 正 = 図面の単位の大きさ、0 = 図面の高さの 5%、負 = 図面の高さに対する割合 (%)。図面の高さは点以外の図形の範囲から出す。
   * 寸法のブロック (*D…) の点 (寸法の定義点) と DEFPOINTS の画層の点はそのまま */
  static applyPointDisplay(header: CadHeader, model: CadEntity[], paper: CadEntity[], blocks: Record<string, CadBlock>) {
    this.applyFillMode(header, model, paper, blocks);   // 【追加 0.13901】
    // 【追加 0.13901】DXF Reference の $XCLIPFRAME が 1 (表示する) なら切り抜きの境界を描く。AutoCAD の 2 (画面には出すが印刷しない) は前と同じく描かない
    if (String(header.variable('$XCLIPFRAME') ?? '').trim() === '1') {
      for (const list of [model, paper, ...Object.values(blocks).map(b => b.entities())]) for (const e of list) if (e instanceof CadInsert && e.clip) e.clipFrame = true;
    }
    const mode = parseInt(header.variable('$PDMODE') || '0') || 0;
    if (mode === 0) return;
    let size = parseFloat(header.variable('$PDSIZE') || '0') || 0;
    if (!(size > 0)) {
      let y0 = Infinity, y1 = -Infinity;
      for (const e of model) {
        if (e instanceof CadPoint || e instanceof CadXline) continue;
        try { const b = e.bounds(); if (Number.isFinite(b.minY) && Number.isFinite(b.maxY)) { y0 = Math.min(y0, b.minY); y1 = Math.max(y1, b.maxY); } } catch (err) { ParseWarn.skip("DxfReader.applyPointDisplay", err); }
      }
      const hgt = y1 > y0 ? y1 - y0 : 1;
      size = size < 0 ? hgt * Math.min(100, -size) / 100 : hgt * 0.05;
    }
    const shape = (pt: CadPoint): CadEntity[] => {   // 点を、PDMODE の形の図形に置き換える (DEFPOINTS の点はそのまま)
      const p = pt.properties(), c = pt.pos, r = size / 2, V = CadPolyline.Vertex;
      if (String(p.layerName || '').toUpperCase() === 'DEFPOINTS') return [pt];
      const out: CadEntity[] = [];
      // 【追加 0.13911】印は点の 50 (描いた時の UCS の X 軸の角度) だけ回す (DXF Reference の POINT の 50。向きは右回り)
      const t = -(pt.ang || 0) * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
      const at = (x: number, y: number) => new Point2D(c.x + x * cs - y * sn, c.y + x * sn + y * cs);
      const L = (x0: number, y0: number, x1: number, y1: number) => out.push(new CadLine(at(x0, y0), at(x1, y1), p));   // 点の中心からの線を足す
      const m = mode & 7;
      if (m === 0) out.push(pt);
      else if (m === 2) { L(-r, 0, r, 0); L(0, -r, 0, r); }
      else if (m === 3) { L(-r, -r, r, r); L(-r, r, r, -r); }
      else if (m === 4) L(0, 0, 0, r);
      if (mode & 32) out.push(new CadCircle(c, r, p));
      if (mode & 64) out.push(new CadPolyline([new V(at(-r, -r), 0), new V(at(r, -r), 0), new V(at(r, r), 0), new V(at(-r, r), 0)], true, p));
      return out;
    };
    this.replaceEntities(CadPoint, shape, model, paper, blocks);
  }
  /* 【追加 0.13901】$FILLMODE が 0 の図面は塗らない (DXF Reference の $FILLMODE。AutoCAD の FILL と同じ): ハッチングは出さず、
   *  SOLID・TRACE・幅のある折れ線の帯 (どれも CadSolid) は輪郭だけにする */
  static applyFillMode(header: CadHeader, model: CadEntity[], paper: CadEntity[], blocks: Record<string, CadBlock>) {
    if (String(header.variable('$FILLMODE') ?? '').trim() !== '0') return;
    this.replaceEntities(CadHatch, () => [], model, paper, blocks);
    this.replaceEntities(CadSolid, (s: CadSolid) => [new CadPolyline([s.p1, s.p2, s.p4, s.p3].map(q => new CadPolyline.Vertex(q, 0)), true, s.properties())], model, paper, blocks);
  }
  /* 並び (モデル・用紙・寸法でないブロック) の中の type の図形を、shape が返す図形に置き換える */
  static replaceEntities<T extends CadEntity>(type: new (...a: any[]) => T, shape: (e: T) => CadEntity[], model: CadEntity[], paper: CadEntity[], blocks: Record<string, CadBlock>) {
    const conv = (list: CadEntity[]) => {   // 置き換えた並びを返す (対象が無ければ同じ並び)
      if (!list.some(e => e instanceof type)) return list;
      const out: CadEntity[] = [];
      for (const e of list) { if (e instanceof type) { for (const x of shape(e)) out.push(x); } else out.push(e); }
      return out;
    };
    const rep = (list: CadEntity[]) => { const n = conv(list); if (n !== list) { list.length = 0; for (const x of n) list.push(x); } };   // 並びの中身をその場で置き換える
    rep(model);
    rep(paper);
    for (const [name, b] of Object.entries(blocks)) {
      if (/^\*D/i.test(name)) continue;
      const ents = b.entities();
      const n = conv(ents);
      if (n !== ents) blocks[name] = new CadBlock(name, b.basePoint(), n);
    }
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.971】IMAGE・WIPEOUT の切り抜きの輪 (14・24、画素の座標。左上が 0,0 で下向き) を WCS の点にする (仕様書の IMAGE・WIPEOUT の 14)。
   * 2 点なら向かい合う角の長方形。無ければ画像の全体 */
  /* 【変更 0.10851】WIPEOUT。切り抜きの輪 (図面の座標にするのは部品の clip_path: [点の数 (使えなければ 0), (x, y)…]) で背景の色の面を作る。
   *  枠は WIPEOUTVARIABLES の 70 に従う */
  static wipeoutOf(g: Float64Array, p: EntityProperties) {
    if (!g[0]) return null;
    const pts: Point2D[] = [];
    for (let k = 0, o = 1; k < g[0]; k++, o += 2) pts.push(new Point2D(g[o], g[o + 1]));
    return new CadWipeout(pts, this._wipeoutFrame !== false, p);
  }
  /* 【追加 0.971】MULTILEADER (仕様書の MLEADER の 4 つの表)。CONTEXT_DATA{ の中の文字 (290・304・12・41・13・43・171)、ブロック (296・341・15・16・46)、
   * LEADER{ の着地点 (10)・折れの向き (11)・長さ (40)、LEADER_LINE{ の頂点 (10)。CONTEXT_DATA の外の 170 (線の種類)・342 (矢印のブロック)・42 (矢印の大きさ)・
   * 290/291 (着地・折れを使う)・91・92 (線・文字の色) */
  /* 【変更 0.10854】読みと線の組み立ては部品 (dxf/doc.rs の mleader)。ここはブロックの名前 (BLOCK_RECORD のハンドル) を引き、物を作るだけ */
  static mleaderOf(codes: DxfCode[], p: EntityProperties) {
    const g = geomRec.get(codes)!;
    const leaders: MLeaderLine[] = [];
    let o = 1;
    for (let n = g[0]; n > 0; n--) {
      const last = g[o] ? new Point2D(g[o + 1], g[o + 2]) : null;   // 着地点は線どうしで同じ物 (前の JS と同じ)
      let m = g[o + 3];
      o += 4;
      for (; m > 0; m--) {
        const kind = g[o], pts: Point2D[] = kind === 0 ? [last!] : [];
        for (let k = g[o + 1], q = o + 2; k > 0; k--, q += 2) pts.push(new Point2D(g[q], g[q + 1]));
        if (kind === 1) pts.push(last!);
        o += 2 + 2 * g[o + 1];
        leaders.push({ pts, arrow: kind !== 0 });
      }
    }
    const blk = (k: number) => k >= 0 ? (this._blockRecHandles || {})[codes[k].value.trim().toUpperCase()] || '' : '';   // k 番目の組のハンドルから、ブロックの名前を引く
    const size = g[o], arrowBlk = blk(g[o + 1]) || null, spline = g[o + 2] === 1, lineColor = g[o + 3] ? annotRawColor(g[o + 4]) : null;
    o += 5;
    const text = g[o] ? { ins: new Point2D(g[o + 1], g[o + 2]), height: g[o + 3], content: codes[g[o + 4]].value, width: g[o + 5], attachment: g[o + 6], rotation: g[o + 7],
      color: g[o + 8] ? annotRawColor(g[o + 9]) : null } : null;
    o += 10;
    const bName = g[o] ? blk(g[o + 1]) : '';
    return buildMLeader({ leaders, arrowSize: size, arrowBlock: arrowBlk, spline, lineColor, text,
      block: bName ? { name: bName, ins: new Point2D(g[o + 2], g[o + 3]), sx: g[o + 4], sy: g[o + 5], rot: g[o + 6] } : null }, p);
  }
  /* 【追加 0.971】MESH (仕様書の MESH: 92 頂点の数・10 頂点、93 面の並びの長さ・90 面の並び、94 辺の数・90 辺の両端の番号)。辺を線で描く。
   * 辺が無ければ面の輪郭を描く */
  /* 【変更 0.10856】読みは部品 (dxf/doc.rs の mesh): [読めたか, 頂点の数, (x, y)…, 面の数, 値…, 辺の値の数, 値…] */
  static meshOf(codes: DxfCode[], p: EntityProperties) {
    const g = geomRec.get(codes)!;
    if (!g[0]) return null;
    let o = 1;
    const pts: Point2D[] = [];
    for (let n = g[o++]; n > 0; n--, o += 2) pts.push(new Point2D(g[o], g[o + 1]));
    const list = () => { const n = g[o++], a = Array.from(g.subarray(o, o + n)); o += n; return a; };   // 数の並びを取り出す (頭に数)
    const faces = list(), edges = list();
    return buildMesh(pts, faces, edges, p);   // 【変更 0.1214】DWG と共通
  }

  /* 【追加 0.4144】形 (SHAPE): 10・20 = 挿入点、40 = 大きさ、50 = 向き (度)。形のファイル (.shx) は図面の外なので四角の印だけ。
   * 【変更 0.4163】印に形の名前 (2) を添える (DXF のみ) */
  /* 【変更 0.10851】値は部品 (dxf/doc.rs): [10, 20, 40, 50, 2 の位置, 41 (0 は 1)] */
  static shapeOf(g: Float64Array, nm: string, p: EntityProperties): CadEntity[] | null {
    const at = () => new Point2D(g[0], g[1]), h = g[2];   // 点は使う所ごとに別の物 (裏返しで動かす)
    const out = buildShapeMark(at(), h, g[3], p);
    if (out) {
      ParseWarn.shapes++;
      // 【追加 0.4163】印に形の名前 (2) を添える。高さは大きさ (40) の半分、幅の倍率は 41
      if (nm && h > 0) out.push(new CadText(at(), h * 0.5, nm, g[3], g[5], "", 0, 0, at(), p));
    }
    return out;
  }
  /* 【追加 0.4163】位置の印 (AcDbGeoPositionMarker): 10 位置・40 半径・1 メモ。印は半径の円、文字は埋め込みの MTEXT (101 の後) を描く */
  static geoMarkerOf(codes: DxfCode[], g: Float64Array, p: EntityProperties): CadEntity[] | null {
    const out: CadEntity[] = [];
    if (g[2] > 0) out.push(new CadCircle(new Point2D(g[0], g[1]), g[2], p));   // 【変更 0.10851】10・20・40 は部品
    const mt = this.embeddedMtextOf(codes, g, 3);   // 【変更 0.10853】
    if (mt) out.push(...(Array.isArray(mt) ? mt : [mt]));
    return out.length ? out : null;
  }
  /* 【追加 0.4163】断面の図形 (SECTION、AcDbSection)。92 の数の 11 (断面の線の頂点) を線で、93 の数の 12 (奥の線) があればそれと両端を
   *  つないだ線で描く (DXF Reference の SECTION。点は WCS) */
  static sectionOf(g: Float64Array, p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10851】点の読み (数でない点を除く) は部品 (dxf/doc.rs の section): [A の数, (x, y)…, B の数, (x, y)…]
    let o = 0;
    const pts = () => { const n = g[o++], a: Point2D[] = []; for (let k = 0; k < n; k++, o += 2) a.push(new Point2D(g[o], g[o + 1])); return a; };   // 点の並びを取り出す (頭に点の数)
    const A = pts(), B = pts(), V = CadPolyline.Vertex, out: CadEntity[] = [];
    if (A.length >= 2) out.push(new CadPolyline(A.map(q => new V(q, 0)), false, p));
    if (A.length >= 2 && B.length >= 2) {
      out.push(new CadPolyline(B.map(q => new V(q, 0)), false, p));
      out.push(new CadLine(A[0], B[0], p), new CadLine(A[A.length - 1], B[B.length - 1], p));
    }
    return out.length ? out : null;
  }
  /* 【追加 0.971】下敷き (PDF・DWF・DGN)。中身は別のファイルなので、切り抜きの輪 (11・21、OCS。2 点なら長方形) を
   * 挿入点 (10)・尺度 (41・42)・角度 (50) で置いて枠にし、ファイル名を添える。輪が無ければファイル名だけ */
  static underlayOf(type: string, g: Float64Array, h340: string, p: EntityProperties) {
    // 【変更 0.10851】値は部品 (dxf/doc.rs): [10, 20, 41, 42, 50, 340 の位置, 輪の点の数, (x, y)…]
    const pts: Point2D[] = [];
    for (let k = 0, o = 7; k < g[6]; k++, o += 2) pts.push(new Point2D(g[o], g[o + 1]));
    const file = (this._underlayFiles?.get(h340.toUpperCase())) || '';
    // 【変更 0.1225】DWG と分け合う buildUnderlay に移した
    return buildUnderlay(type, new Point2D(g[0], g[1]), g[2], g[3], g[4], pts, file, p);
  }
  // -------------------------------------------------------------------------------------------------
  static handleEntity(type: string, codes: DxfCode[]): CadEntity | CadEntity[] | null {
    // 【追加 0.698】60 が 1 の図形は「表示しない」(DXF の共通の群コード)。0.680 までは見ずに描いていた (0.653 のレビューの X53)
    // 【変更 0.10681】部品 (dxf/doc.rs の put_props) が読んだ値があればそれを使う
    const pr = propsRec.get(codes);
    if (pr ? pr[0] === 1 : codes.some(gc => gc.code === 60 && parseInt(gc.value) === 1)) return null;
    let e = this.handleEntity0(type, codes);
    // 【追加 0.1086】描き方を知らない図形 (ACAD_PROXY_ENTITY・Civil 3D の AECC_* など) は、代理図形 (92 の大きさと 310 の行) があればそれで描く。
    // 代理図形は WCS (図面の座標) なので押し出しで裏返さない
    if (!e) {
      const g = proxyBytesFromDxf(codes);
      if (g) {
        const out = proxyGraphicsEntities(g, this.extractProps(codes), { decoder: this._proxyDecoder, ver: this._proxyVer || 15, layers: this._proxyLayers });
        if (out) { ParseWarn.proxies++; return out; }
      }
    }
    // 【追加 0.1089】3D のソリッド・リージョン・ボディ・サーフェスは、形 (ACIS) の辺を上から見た線で描く (WCS なので裏返さない)
    if (!e && DxfReader.MODELER_TYPES.test(type)) return this.modelerEntities(codes);
    // 【追加 0.4163】描き方を知らず、代理図形も無かった図形は、種類と数を読み取りの一覧に知らせる (0.4162 までは黙って消えた)
    if (!e && !DxfReader.KNOWN_TYPES.has(type)) ParseWarn.kind(type);
    // 【変更 0.971】点が WCS (図面の座標) で書かれる図形は、押し出し方向で裏返さない (仕様書「Object Coordinate Systems (OCS)」の表と
    // 各図形の群コードの「in WCS」)。0.970 までは LEADER も裏返し、押し出しが (0,0,-1) の引出線が左右反対の位置に出た
    if (e && !Array.isArray(e) && !DxfReader.WCS_TYPES.has(type)) e = this.flipByCodes(e, codes);
    return e;
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.4163】描き方を知っている (または描かないのが正しい) 図形の種類。ほかは描かなかった種類として知らせる。
   *  LIGHT (照明) は AutoCAD でも印刷しない印、VIEWPORT はモデル空間では描かない、SEQEND・VERTEX・ENDBLK は区切り */
  static KNOWN_TYPES = new Set(['SOLID', 'TRACE', '3DFACE', 'ATTRIB', 'ATTDEF', 'ACAD_TABLE', 'INSERT', 'LEADER', 'MLINE', 'IMAGE', 'XLINE', 'RAY',
    'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'HELIX', 'WIPEOUT', 'TOLERANCE', 'MULTILEADER', 'MLEADER', 'MESH', 'OLE2FRAME', 'PDFUNDERLAY',
    'DWFUNDERLAY', 'DGNUNDERLAY', 'ARCALIGNEDTEXT', 'LINE', 'CIRCLE', 'ARC', 'POINT', 'TEXT', 'MTEXT', 'LWPOLYLINE', 'ELLIPSE', 'DIMENSION',
    'SPLINE', 'HATCH', 'MPOLYGON', 'SHAPE', 'SECTION', 'GEOPOSITIONMARKER', 'POLYLINE', 'VERTEX', 'SEQEND', 'ENDBLK', 'BLOCK', 'VIEWPORT', 'LIGHT']);
  /* 【追加 0.1089】形 (ACIS) を持つ図形の名前 */
  static MODELER_TYPES = /^(3DSOLID|REGION|BODY|SURFACE|[A-Z]+SURFACE)$/;
  /* 【追加 0.1089】3D のソリッドなどの形を読み、辺を描く。形は 1・3 の SAT (R2010 まで) か、ACDSDATA の SAB (R2013 から、ハンドルで引く)。
   * 読めない・辺が無い (球など) ときは「描けない 3D」に数える */
  static modelerEntities(codes: DxfCode[]): CadEntity[] | null {
    let src: Uint8Array | string | null = null;
    let sat = '';
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      // 1 は新しい行、3 は前の行の続き (255 文字を超える行)
      if (gc.code === 1) sat += (sat ? '\n' : '') + acisReveal(gc.value);
      else if (gc.code === 3 && sat) sat += acisReveal(gc.value);
    }
    if (sat.trim()) src = sat;
    else if (this._acds) src = this._acds.get(this.getStr(codes, 5, '').trim().toUpperCase()) || null;
    let out: CadEntity[] = [];
    try {
      const doc = src ? parseAcis(src) : null;
      if (doc) out = acisWireframe(doc, this.extractProps(codes));
    } catch (e) { ParseWarn.skip('DxfReader.modelerEntities', e); }
    if (!out.length) { ParseWarn.solids++; return null; }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.10860】描く順の表 (読みは dxf_objects.rs。0.10859 までは sortents.ts の SortEnts.fromDxf) */
  static sortTablesOf(objects: DxfObjectsRead): SortTable[] {
    return objects.sort.map(([owner, pairs]) => ({ owner, sort: new Map(pairs.map(([e, s]) => [e, BigInt('0x' + s)])) }));
  }
  /* 【追加 0.10860】ブロックの切り抜き (読みは dxf_objects.rs。0.10859 までは xclip.ts の XClip.fromDxf)。境界の多角形にするのは DWG と同じ xclip.ts */
  static xclipOf(objects: DxfObjectsRead) {
    return XClip.fromRead(objects.xclip.map(([h, p, inv]) => [h, p.map(num), inv]));
  }
  /* 【追加 0.10860】地理的位置 (読みは dxf_objects.rs。0.10859 までは geodata.ts の GeoDataReader.fromDxf)。
   *  【変更 0.11004】値を整える所 (0.11003 までの geodata.ts の GeoDataReader.norm) も DWG と同じ cad_geom.rs で。使えなければ部品が null */
  static geoDataOf(objects: DxfObjectsRead): CadGeoData | null {
    const g = objects.geo;
    if (!g) return null;
    return { ver: num(g[0]), type: num(g[1]), design: [num(g[2]), num(g[3])], ref: [num(g[4]), num(g[5])], hScale: num(g[6]), hUnits: num(g[7]), north: [num(g[8]), num(g[9])], cs: String(g[10] || ''), rss: String(g[11] || '') };
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.1221】複数行の属性 (ATTRIB・ATTDEF、R2018 から) の埋め込みの MTEXT を描く。無ければ null。
   * 仕様書 (DXF Reference 2018 の ATTRIB・ATTDEF): 100 AcDbAttribute の後、101「Embedded Object」に続けて MTEXT の群コードが並ぶ。
   * 1 (AcDbText の値) は 1 行目だけなので、0.1220 までは 1 行目しか出なかった。DWG は 0.973 から埋め込みの MTEXT を読んでいる。
   * 埋め込みの群は次の 100 (属性の続き) の手前まで。画層・色などは図形の共通の群 (最初の 100 の手前) を使う。文字の型が無ければ属性の 7 */
  /* 【変更 0.10853】組の並べ方と値の読みは部品 (dxf/doc.rs の emb_mtext)。g の at から [値の数, MTEXT の値…] (0 = 無し)。
   *   ここは部品と同じ並びの組を作って (画層・色などは前の JS で読む) MTEXT を作るだけ */
  static embeddedMtextOf(codes: DxfCode[], g: Float64Array, at: number): CadEntity | CadEntity[] | null {
    if (!(g[at] > 0)) return null;
    const k = codes.findIndex(gc => gc.code === 101 && gc.value.trim() === 'Embedded Object');
    let e = k + 1;
    while (e < codes.length && codes[e].code !== 100) e++;
    const emb = codes.slice(k + 1, e);
    const f = codes.findIndex(gc => gc.code === 100 && /^AcDb(Text|Attribute)/.test(gc.value.trim()));
    const common = codes.slice(0, f < 0 ? 0 : f).filter(gc => gc.code !== 0 && gc.code !== 100);
    const st = emb.some(gc => gc.code === 7) ? [] : codes.filter(gc => gc.code === 7).slice(0, 1);
    const synth = common.concat(st, emb);
    geomRec.set(synth, g.subarray(at + 1, at + 1 + g[at]));
    return this.handleEntity0("MTEXT", synth);
  }
  // 【変更 0.1672】長い図形 (配列挿入・引出線・多重線・画像・属性の定義・文字・複数行の文字・軽量ポリライン・スプライン・ハッチング) は
  //   それぞれの読み手 (insertArrayOf・leaderOf … hatchOf) に分けた。ここは振り分けと短い図形だけ (0.1671 までは 395 行)
  static handleEntity0(type: string, codes: DxfCode[]): CadEntity | CadEntity[] | null {
    const p = this.extractProps(codes);
    // 【追加 0.580】SOLID・TRACE・3DFACE・ATTRIB・MINSERT・LEADER・MLINE・IMAGE (DWG と揃えた)
    // 【変更 0.971】4 つ目の角 (13) が無ければ 3 つ目と同じ (仕様書の SOLID・TRACE・3DFACE「If only three corners are entered ... the same as the third」)。
    // 0.970 までは (0,0) にして、AutoCAD でない道具の書いた三角形が原点まで伸びた
    // 【変更 0.10682】LINE・CIRCLE・ARC・POINT・SOLID・TRACE・3DFACE・XLINE・RAY・ELLIPSE・INSERT の値は部品 (dxf/doc.rs の put_geom) が読む
    const g = geomRec.get(codes) || new Float64Array(16);
    const G = (k: number) => new Point2D(g[k], g[k + 1]);   // 並びの k からの点
    const S = (k: number) => k >= 0 ? codes[k].value.trim() : "";   // 【追加 0.10851】部品が返した組の位置の文字 (getStr と同じく前後を詰める)
    if (type === "SOLID" || type === "TRACE") return new CadSolid(G(0), G(2), G(4), G(6), p);
    if (type === "3DFACE") return DwgHelpers.faceEdges([G(0), G(2), G(4), G(6)].map(q => [q.x, q.y, 0]), this._splFrame ? 0 : g[8], p);
    // 【変更 0.971】属性の表示は $ATTMODE にも従う (仕様書のヘッダー変数 ATTMODE: 0 = None・1 = Normal・2 = All)。0.970 までは 70 の 1 (隠す) だけを見た
    if (type === "ATTRIB") {
      const am = this._attMode ?? 1;
      if (am === 0 || (am !== 2 && ((geomRec.get(codes)![11]) & 1))) return null;   // 【変更 0.10684】70 は部品が読む
      // 【追加 0.1221】複数行の属性 (R2018 から) は、101 の後の埋め込みの MTEXT で描く。1 の値は 1 行目しか持たない
      const mt = this.embeddedMtextOf(codes, geomRec.get(codes)!, 14);   // 【変更 0.10853】部品の値は text_vals の 14 個の後
      if (mt) return mt;
    }
    // 【追加 0.971】表 (ACAD_TABLE) は無名のブロック (*T…) を挿入点に置いたもの (仕様書の TABLE: AcDbBlockReference の 2 と 10)。0.970 までは描かなかった
    if (type === "ACAD_TABLE") {
      const bn = S(g[2]);   // 【変更 0.10851】値は部品
      return bn ? new CadInsert(bn, G(0), 1, 1, 0, p) : null;
    }
    if (type === "INSERT" && g[0] === 1) return this.insertArrayOf(codes, p);
    if (type === "LEADER") return this.leaderOf(codes, p);
    if (type === "MLINE") return this.mlineOf(codes, p);
    if (type === "IMAGE") return this.imageOf(codes, p);
    // ---- 【追加 0.971】0.970 まで描かなかった図形 (仕様書の各図形の群コードどおりに読む) ----
    if (type === "XLINE" || type === "RAY") {
      // 10 = 点 (WCS)、11 = 向きの単位ベクトル (WCS)
      const d = G(2);
      return Math.hypot(d.x, d.y) > 0 ? new CadXline(G(0), d, type === "RAY", p) : null;
    }
    if (type === "ATTDEF") return this.attdefOf(codes);
    if (type === "ARC_DIMENSION" || type === "LARGE_RADIAL_DIMENSION") return this.handleEntity0("DIMENSION", codes);   // 寸法の絵はブロック (2) にある
    if (type === "HELIX") {
      // 前半は SPLINE と同じ群コード (AcDbSpline)、100 AcDbHelix から後ろは軸などの値
      // 【変更 0.10683】前半の値は部品 (dxf/doc.rs) が SPLINE と同じに読む。属性は前半の組で読む (前と同じ)
      const k = codes.findIndex(gc => gc.code === 100 && gc.value.trim() === 'AcDbHelix');
      const head = k >= 0 ? codes.slice(0, k) : codes;
      geomRec.set(head, geomRec.get(codes)!);
      const sp = this.handleEntity0("SPLINE", head);
      if (this._splFrame && sp instanceof CadSpline && sp.cpts.length > 1) return [sp, DwgHelpers.frameLine(sp.cpts, false, sp.properties())];   // 【追加 0.13901】
      return sp;
    }
    if (type === "WIPEOUT") return this.wipeoutOf(g, p);
    if (type === "TOLERANCE") {
      // 【変更 0.10852】値は部品: [10, 20, 11, 21, 1 の位置, 寸法の変数]
      const dv = this.dimVarsAt(g[5]);
      const xd = G(2);
      return buildTolerance(S(g[4]), G(0), Math.hypot(xd.x, xd.y) > 0 ? xd : new Point2D(1, 0), dv.txt * dv.scale, dv.gap * dv.scale, p);
    }
    if (type === "MULTILEADER" || type === "MLEADER") return this.mleaderOf(codes, p);
    if (type === "MESH") return this.meshOf(codes, p);
    if (type === "OLE2FRAME") return buildOleFrame(G(0), G(2), S(g[4]), p);   // 10 = 左上、11 = 右下 (WCS)。【変更 0.1214】DWG と共通
    // 【追加 0.13901】280 (下敷きの印) に 2 (表示する) が無ければ出さない
    if (type === "PDFUNDERLAY" || type === "DWFUNDERLAY" || type === "DGNUNDERLAY") return codes.some(gc => gc.code === 280 && (parseInt(gc.value) & 2) === 0) ? [] : this.underlayOf(type, g, S(g[5]), p);
    if (type === "ARCALIGNEDTEXT") {
      // 【追加 0.1224】円弧に沿う文字 (Express Tools の ARCTEXT)。0.1223 までは何も出なかった。
      // 10・20 = 円の中心、40 = 半径、50・51 = 始めと終わりの角度 (度)、42 = 文字の高さ、41 = 幅の倍率、43 = 字間、44 = 円弧からの離れ、
      // 45・46 = 右・左の空き、70 = 逆に並べる、71 = 文字の向き、72 = 揃え、73 = 円弧の外か内か
      // 【変更 0.10858】値は部品 (dxf/doc.rs): [10, 20, 40, 50, 51, 42, 41, 43, 44, 45, 46, 70, 71, 72, 73, 1 の位置, 7 の位置]
      const t = buildArcText({
        text: S(g[15]), center: G(0), radius: g[2], startDeg: g[3], endDeg: g[4], height: g[5], wf: g[6], charSp: g[7],
        offArc: g[8], offRight: g[9], offLeft: g[10], reverse: g[11] !== 0, direction: g[12], align: g[13], position: g[14], style: S(g[16]),
      }, p);
      return t.length ? t : null;
    }
    // ---- 【追加 0.4163】0.4162 まで描かなかった図形 ----
    if (type === "SHAPE") return this.shapeOf(g, S(g[4]), p);   // 【追加 0.4144】形の印 (【変更 0.4163】名前を添える)
    if (type === "SECTION") return this.sectionOf(g, p);
    if (type === "GEOPOSITIONMARKER") return this.geoMarkerOf(codes, g, p);
    if (type === "LINE") return new CadLine(G(0), G(2), p);
    if (type === "CIRCLE") return new CadCircle(G(0), g[2], p);
    if (type === "ARC") return new CadArc(G(0), g[2], g[3], g[4], p);
    if (type === "POINT") { const pt = new CadPoint(G(0), p); if (g[2]) pt.ang = g[2]; return pt; }   // 【変更 0.13911】50 (点の印の角度)
    if (type === "TEXT" || type === "ATTRIB") return this.textOf(codes, p);   // 【変更 0.10684】73 か 74 かは部品が種類で決める
    if (type === "MTEXT") return this.mtextOf(codes, p);
    if (type === "LWPOLYLINE") return this.lwpolylineOf(codes, p);
    if (type === "ELLIPSE") {
      // 【変更 0.953】法線が下向きのだ円弧は、パラメーターの向きを返す (0.952 のレビュー G-9。法線の Z は g[7])
      const [esp, eep] = DwgHelpers.ellipseParams(g[5], g[6], g[7]);
      return new CadEllipse(G(0), G(2), g[4], esp, eep, p);
    }
    if (type === "INSERT") return new CadInsert(g[6] >= 0 ? codes[g[6]].value.trim() : "", G(1), g[3], g[4], g[5], p);
    if (type === "DIMENSION") {
      // 【変更 0.10852】値は部品 (dxf/doc.rs): [10, 20, 11, 21, 13, 23, 14, 24, 50 (NaN), 70, 42, 50, 53, 11・13・14・15・16 の点 (使えなければ NaN), 2 の位置, 1 の位置, 寸法の変数]
      const fp1X = g[4], fp1Y = g[5], fp2X = g[6], fp2Y = g[7], rot = g[8];
      // 【追加 0.977】寸法の文字 (1)。空白 1 つ (値を出さない) は前後を詰めずに残す
      const raw1 = g[24] >= 0 ? codes[g[24]] : null;
      const text = raw1 ? (raw1.value.replace(/[\r\n]+$/, '') === ' ' ? ' ' : raw1.value.trim()) : '';
      const dim = new CadDimension(S(g[23]), G(0), G(2), Number.isNaN(fp1X) ? null : new Point2D(fp1X, fp1Y), Number.isNaN(fp2X) ? null : new Point2D(fp2X, fp2Y), g[9], text, g[10], Number.isNaN(rot) ? NaN : rot * Math.PI / 180, p);
      // 【追加 0.3432】寸法のブロックが無いときに組み立てる材料 (buildMissingDimBlocks が使い、消す)
      const pt = (k: number) => Number.isNaN(g[k]) ? null : new Point2D(g[k], g[k + 1]);
      const geom: DimGeom = {
        type: g[9], p10: G(0), p11: pt(13), p13: pt(15), p14: pt(17), p15: pt(19), p16: pt(21),
        rot50: g[11], rot53: g[12], meas: g[10], text,
      };
      dimBuild.set(dim, { geom, vars: this.dimVarsAt(g[25]) });
      return dim;
    }
    if (type === "SPLINE") return this.splineOf(codes, p);
    // 【追加 0.1171】MPOLYGON (AutoCAD Map などの多角形) も HATCH と同じ群コードで境界と模様を持つ。違いは 70 が版で塗りの印が 71、
    // 塗りの色が 76 の後の 63・421 (グラデーションの中のものは除く)。塗りを塗りの色で、境界の輪郭線を図形の色で描く。0.1170 までは描かなかった
    if (type === "HATCH" || type === "MPOLYGON") return this.hatchOf(type, codes, p);
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  /* 【変更 0.1672】列・行に並べる挿入 (INSERT の 70・71 が 2 つ以上)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static insertArrayOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10684】値は部品 (dxf/doc.rs の INSERT): [配列か, 10, 20, 41, 42, 50, 2 の位置, 列の数, 行の数, 44, 45]
    const g = geomRec.get(codes)!;
    // 【変更 0.8201】列・行の数 0 は 1 とみなす (DWG と同じ。0.8200 までは 0 を書いた配列は何も描かなかった)
    const n0 = g[7], m0 = g[8];
    const n = Math.min(n0, 1024), m = Math.min(m0, 1024);
    // 【追加 0.706】1,024 を超える列・行は描かないので、描かなかった数を読み飛ばしとして知らせる。0.701 までは黙って途中まで描いた
    // (0.680 のレビューの DXF 配列挿入の上限)
    if (n0 * m0 > n * m && Number.isFinite(n0 * m0)) {
      ParseWarn.skip("DxfReader 配列挿入", new Error('列 ' + n0 + '・行 ' + m0 + ' の配列を 1,024 × 1,024 までにしました'));
      ParseWarn.count += n0 * m0 - n * m - 1;
    }
    // 【変更 0.11521】挿入点の計算は rust/kernels の cad_geom.rs (cad_minsert、DWG の MINSERT と共通)。0.11511 までの写しは tests/unit/ref/minsert-ts.ts
    const F = minsertPoints(g[1], g[2], g[5], g[9], g[10], n0, m0);
    const name = g[6] >= 0 ? codes[g[6]].value.trim() : "";
    const out: CadEntity[] = [];
    for (let i = 0; i < F.length; i += 2) out.push(this.flipByCodes(new CadInsert(name, new Point2D(F[i], F[i + 1]), g[3], g[4], g[5], p), codes));
    return out;
  }
  /* 【変更 0.1672】引出線 (LEADER)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static leaderOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10852】値は部品 (dxf/doc.rs): [72, 71, 寸法の変数, 頂点の数, (x, y)…]
    const g = geomRec.get(codes)!;
    p = propsWith(p, this.dimVarsAt(g[2]).clrd);   // 【追加 0.13901】寸法の変数 DIMCLRD (1〜255) があれば、引出線と矢印の色 (DXF Reference の DIMSTYLE の 176)
    // 【追加 0.14321】DIMCLRD が BYBLOCK (0) のときは 77 の色 (DXF Reference の LEADER「Color to use if leader's DIMCLRD = BYBLOCK」)
    if (!this.dimVarsAt(g[2]).clrd) p = propsWith(p, this.getNum(codes, 77, 0));
    const verts = [];
    for (let k = 0, o = 4; k < g[3]; k++, o += 2) verts.push(new CadPolyline.Vertex(new Point2D(g[o], g[o + 1]), 0));
    if (verts.length < 2) return null;
    // 【追加 0.971】72 = 1 は頂点を通るスプラインの引出線 (仕様書の LEADER「Leader path type: 0 = Straight line segments; 1 = Spline」)。0.970 までは折れ線で描いた
    let line: CadEntity | null = null;
    if (g[0] === 1 && verts.length >= 3) {
      const pts = verts.map(v => v.point);
      const fit = SplineEvaluator.fromFitPoints(pts, null, null, false);
      if (fit) line = new CadSpline(3, 0, fit.knots, fit.ctrl, pts, p);
    }
    if (!line) line = new CadPolyline(verts, false, p);
    // 【追加 0.971】71 = 1 は矢印あり (仕様書の LEADER「Arrowhead flag」)。大きさは寸法スタイル (3) の DIMASZ × DIMSCALE、形は DIMLDRBLK
    // (無ければ塗りつぶした閉じた矢印)。拡張データの DSTYLE の上書きも見る。0.970 までは矢印を描かなかった
    if (g[1] === 1) {
      const dv = this.dimVarsAt(g[2]);
      const arrow = leaderArrow(verts.map(v => v.point), dv.asz * dv.scale, dv.ldrBlk, p);   // 【変更 0.4061】短い線には描かない
      if (arrow.length) return [line, ...arrow];
    }
    return line;
  }
  /* 【変更 0.1672】多重線 (MLINE)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static mlineOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【修正 0.760】要素数 (73) は 0〜64 に切る (DWG 側と同じ)。【変更 0.4161】頂点ごとに 11 位置・12 線の向き・13 留め継ぎの向き、要素ごとに
    // 74 の数の 41・75 の数の 42 を読み、多重線スタイル (340 のハンドル、無ければ 2 の名前) どおりに組み立てる (mline.ts)。
    // 【変更 0.10851】読みは部品 (dxf/doc.rs の mline): [要素の数, 71, 340 の位置, 2 の位置, 頂点の数, (x, y, 向き, 留め継ぎ, 要素の数, (値の数, 値…)…)…]
    const g = geomRec.get(codes)!;
    const S = (k: number) => k >= 0 ? codes[k].value.trim() : "";   // k 番目の組の文字 (無ければ空)
    const verts: MlineVertex[] = [];
    let o = 5;
    for (let n = g[4]; n > 0; n--) {
      const v: MlineVertex = { pos: new Point2D(g[o], g[o + 1]), dir: new Point2D(g[o + 2], g[o + 3]), miter: new Point2D(g[o + 4], g[o + 5]), params: [] };
      o += 6;
      for (let e = g[o++], k = 0; k < e; k++) { const m = g[o++]; v.params.push(Array.from(g.subarray(o, o + m))); o += m; }
      verts.push(v);
    }
    const sh = S(g[2]).toUpperCase(), sn = S(g[3]).toUpperCase();
    const st = (sh && this._mlineStyles?.get('#' + sh)) || (sn && this._mlineStyles?.get(sn)) || null;
    const out = buildMline(verts, g[0], g[1], st, p);
    return out.length ? out : null;
  }
  /* 【追加 0.4161】多重線スタイル (MLINESTYLE)。ハンドルは '#' を付けて、名前は大文字で引く。
   *  【変更 0.10622】読みと引く名前の決めは dxf_tables.rs (0.10621 までは parseMlineStyles)。ここは色を作るだけ */
  static mlineStylesOf(t: DxfTablesJson) {
    const m = new Map<string, MlineStyle>();
    const color = (aci: number, rgb: number) => rgb >= 0 ? new CadColor(CadColor.RGB, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255) : aci > 0 && aci < 256 ? CadColor.byIndex(aci) : null;   // RGB か番号から色を作る (どちらも無ければ null)
    for (const [keys, name, flags, fc, frgb, els] of t.mlineStyles) {
      const fillC = num(fc), fillRgb = num(frgb);
      const elements: MlineElement[] = els.map(([o, c, r, ltype]) => { const elC = num(c), elRgb = num(r); return { offset: num(o), color: color(elC, elRgb), byBlock: elC === 0 && elRgb < 0, ltype }; });
      const cur: MlineStyle = { name, flags: num(flags), fill: color(fillC, fillRgb), fillByBlock: fillC === 0 && fillRgb < 0, elements };
      for (const k of keys) m.set(k, cur);
    }
    return m;
  }
  // 画像 (IMAGE) を、四隅の座標と画像の定義のファイル名・切り抜きの輪を持つラスタの枠にする
  static imageOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10851】値は部品 (dxf/doc.rs): [10, 20, 11, 21, 12, 22, 13, 23, 340 の位置, 70, 切り抜く, (14・24 の数, 点…, 図面の座標の輪の数, 点…)]
    const g = geomRec.get(codes)!;
    const name = (this._imageDefs?.get((g[8] >= 0 ? codes[g[8]].value.trim() : "").toUpperCase())) || "";
    const fl = g[9];
    // 【追加 0.971】切り抜いた画像 (70 の 4 と 280 = 1) の切り抜きの輪 (仕様書の IMAGE の 14・71・91)
    const clipped = g[10] === 1;
    let clipPx: number[][] | null = null, clip: Point2D[] = [], inverted = false;
    if (clipped) {
      let o = 11;
      clipPx = [];
      for (let n = g[o++]; n > 0; n--, o += 2) clipPx.push([g[o], g[o + 1]]);
      for (let n = g[o++]; n > 0; n--, o += 2) clip.push(new Point2D(g[o], g[o + 1]));
      inverted = g[o] === 1;
    }
    // 【変更 0.4162】画像の本体を図面と同じフォルダー・ZIP から探して描く (DwgHelpers.imageEntities)。70 の 1 が無ければ画像を隠す (枠だけ)
    const out = DwgHelpers.imageEntities([g[0], g[1]], [g[2], g[3]], [g[4], g[5]], [g[6], g[7]], name, clipPx, (fl & 1) !== 0, p, this._rasters || null, inverted);
    // 四角でない切り抜きは、今までどおり枠を切り抜きの輪にする (0.970 までは画像の全体の枠だった)
    if (clipped && !inverted && out[0] instanceof CadPolyline && out[0].properties().rasterIdx === undefined) {
      if (clip.length >= 3) out[0] = new CadPolyline(clip.map(q => new CadPolyline.Vertex(q, 0)), true, p);
    }
    return out;
  }

  /* 【変更 0.1672】属性の定義 (ATTDEF)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static attdefOf(codes: DxfCode[]): CadEntity | CadEntity[] | null {
    // ブロックの定義の中では、定数の属性 (70 の 2) だけが挿入した所に出る (値は 1 の既定値)。ブロックの外 (図面に直に置いた属性の定義) は名札 (2) を出す
    // 【変更 0.10684】値は部品 (dxf/doc.rs): [70, 1 の位置, 2 の位置, 101 より前の 1・2 を除いた組の文字の値…]
    const g = geomRec.get(codes)!;
    const fl = g[0], am = this._attMode ?? 1;
    if (am === 0 || (am !== 2 && (fl & 1))) return null;
    // 【追加 0.1221】ブロックの中の定数の複数行の属性は、埋め込みの MTEXT (既定値) で描く
    if (this._inBlock && (fl & 2)) { const mt = this.embeddedMtextOf(codes, g, 17); if (mt) return mt; }   // 【変更 0.10853】値は 3 + 14 個の後
    const at = (k: number) => k >= 0 ? codes[k].value.trim() : "";   // k 番目の組の文字 (無ければ空)
    const str = this._inBlock ? ((fl & 2) ? at(g[1]) : "") : at(g[2]);
    if (!str) return null;
    // 【変更 0.1221】埋め込みの MTEXT (101 の後) は名札・1 行の値には使わない
    const k101 = codes.findIndex(gc => gc.code === 101);
    const head = k101 < 0 ? codes : codes.slice(0, k101);
    const synth = head.filter(gc => gc.code !== 1 && gc.code !== 2).concat([{ code: 1, value: str }]);
    const tg = g.slice(3);
    tg[12] = synth.length - 1;   // 1 の値は足した組
    tg[14] = 0;   // 【追加 0.10853】足した組に埋め込みの MTEXT は無い (101 より前だけ)
    geomRec.set(synth, tg);
    const t0 = this.handleEntity0("ATTRIB", synth);
    return t0;
  }
  /* 【変更 0.1672】1 行の文字 (TEXT・ATTRIB)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static textOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10684】値の読みは部品 (dxf/doc.rs の text_vals): [10, 20, 40, 50, 41, 72, 73 か 74, 11, 21, 鏡像, 斜体, 70, 1 の位置, 7 の位置]
    const g = geomRec.get(codes)!;
    const str = (k: number) => k >= 0 ? codes[k].value.trim() : "";   // k 番目の組の文字 (無ければ空)
    const t = new CadText(new Point2D(g[0], g[1]), g[2], str(g[12]), g[3], g[4], str(g[13]), g[5], g[6], new Point2D(g[7], g[8]), false, p);
    // 【追加 0.706】71 の 2 = 左右の鏡像、4 = 上下の鏡像。0.701 までは読まず、反転した注記も普通の向きで出た (0.680 のレビューの DXF 文字の鏡像)
    if (g[9]) t.mirror = g[9];
    // 【追加 0.971】斜体の角度 (51、度)。0.970 までは読まず、傾けた文字もまっすぐに描いた (仕様書の TEXT・ATTRIB の 51 Oblique angle)。
    // 【変更 0.977】345° は左へ 15° (-180〜180 に直す)。直して 0 に近いか 85 度以上なら NaN (部品が決める)
    if (!Number.isNaN(g[10])) t.oblique = g[10];
    // 【追加 0.971】縦書きの文字スタイル (STYLE の 70 の 4「Vertical text」) の文字は縦に並べる。0.970 までは STYLE の表を読まなかった
    if (this._verticalStyles?.has((t.style || 'STANDARD').toUpperCase())) t.isVert = true;
    return t;
  }
  /* 【変更 0.1672】複数行の文字 (MTEXT)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static mtextOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10853】値の読みは部品 (dxf/doc.rs の mtext_vals): [10, 20, 40, 向き, 41, 71, 7 の位置, 44, 裏から見るか, 90, 421, 63, 45, 3 の数, 3 の位置…, 1 の数, 1 の位置…]。
    //   向きは 101・75 より前の 50 (度として読む) と 11・21 の後に書かれた方 (仕様書の MTEXT の 11「the last one wins」。段組みの 50 は段の高さ、101 の後は埋め込みの物)
    const g = geomRec.get(codes)!;
    let txt = "", o = 13;
    for (let r = 0; r < 2; r++) for (let n = g[o++]; n > 0; n--) txt += codes[g[o++]].value;   // 3 を全部、続けて 1 を全部
    // 【変更 0.10855】段組み (R2007 以降の 75〜79・48〜50、R2018 の埋め込みの物、R2000 の拡張データ) の読みは部品 (common/annot.rs の mtext_cols):
    //   [段組みがあるか, 種類, 数, 幅, 間, 逆向きを書いたか, 逆向きか, 高さ自動か, 図形の高さ, 高さの数, 高さ…, 1005 の数, 1005 の位置…]
    const colRead = mtextColsFrom(g, o, k => codes[k].value);   // 【変更 0.11142】読んだ形にするのは DWG と共通 (annot.ts)
    txt = txt.replace(/\\\\|\\P/g, m => (m === '\\P' ? '\n' : m));   // 【変更 0.1152】\\ (\ の字) の後ろの P は改行にしない (C:\\Plan)
    const style = g[6] >= 0 ? codes[g[6]].value.trim() : "";
    const mt = new CadMtext(new Point2D(g[0], g[1]), g[2], txt, g[3], g[4], g[5], style, p);
    const ls = g[7];   // 【追加 0.706】行送りの倍率 (0.25〜4)
    if (ls !== 1 && ls >= 0.25 && ls <= 4) mt.spacing = ls;
    // 【追加 0.13901】行間の型 (73) が 2 = 正確に。101 より後ろ (埋め込みの物) の 73 は見ない
    { const end = codes.findIndex(c => c.code === 101); if (codes.slice(0, end < 0 ? codes.length : end).some(c => c.code === 73 && parseInt(c.value) === 2)) mt.spacingExact = true; }
    applyMtextColumns(colRead, mt, this._mtextLinks);   // 【追加 0.3434】
    // 【追加 0.3434】押し出しが下向きの MTEXT は裏から見た文字 (位置・向きは WCS のまま)。0.3433 までは表向きに描き、ezdxf の見本で
    //   上下に返した写しが元の文字に重なった
    if (g[8]) mt.back = true;
    // 【追加 0.3434】文字スタイルの幅係数・斜体 (MTEXT は自分の欄を持たないので、スタイルの値で描く。ezdxf 1.4.4 の #1351 と同じ)
    const ts = this._textStyles?.get((style || 'STANDARD').toUpperCase());
    if (ts) { if (ts.wf > 0 && ts.wf !== 1) mt.styleWf = ts.wf; if (ts.obl) mt.styleObl = ts.obl; }
    // 【追加 0.971】背景の塗り (90 の 1 = 63・421 の色、2 = 図面の背景の色。45 = 文字の範囲に対する枠の倍率、既定 1.5)。0.970 までは塗らなかった。
    // 【変更 0.1222】DWG と分け合う mtextBackground に移した。3 (色と図面の背景の色) は背景の色で隠し、16 (文字の枠) は枠を引く
    const bf = g[9];
    if (bf & 19) {
      const tc = g[10], ci = g[11];
      const fill = Number.isFinite(tc) ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : (Number.isFinite(ci) && ci > 0 && ci < 257 ? CadColor.byIndex(ci) : null);
      const bg = mtextBackground(mt, bf, g[12], fill, p);
      if (bg) return bg;
    }
    return mt;
  }
  /* 【変更 0.1672】軽量ポリライン (LWPOLYLINE)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static lwpolylineOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10683】頂点・ふくらみ・幅 (40・41、全体の 43) と 70 の読みは部品 (dxf/doc.rs の lwpolyline): [閉じる, 模様を始め直す, 頂点の数, (x, y, ふくらみ, 幅, 幅)…]
    const g = geomRec.get(codes)!;
    const verts: InstanceType<typeof CadPolyline.Vertex>[] = [];
    const wv: WideVertex[] = [];   // 【追加 0.616】幅
    for (let k = 0, o = 3; k < g[2]; k++, o += 5) {
      verts.push(new CadPolyline.Vertex(new Point2D(g[o], g[o + 1]), g[o + 2]));
      wv.push({ x: g[o], y: g[o + 1], bulge: g[o + 2], sw: g[o + 3], ew: g[o + 4] });
    }
    const closedL = g[0] === 1;
    const wide = expandWidePolyline(wv, closedL, p);
    if (wide) {
      return wide.map(w => this.flipByCodes(w, codes));
    }
    const lw = new CadPolyline(verts, closedL, p);
    if (g[1] === 1) lw.segDash = true;   // 【追加 0.2841】線種の生成 (128) が無ければ頂点ごとに模様を始め直す
    return lw;
  }
  /* 【変更 0.1672】スプライン (SPLINE)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static splineOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.10683】値の読みは部品 (dxf/doc.rs の spline): [71, 70, 制御点, 通過点, 節点, 重みを使う, 重み, 12 の接線, 13 の接線]
    const g = geomRec.get(codes)!;
    let o = 2;
    const pts = () => { const n = g[o++], a: Point2D[] = []; for (let k = 0; k < n; k++, o += 2) a.push(new Point2D(g[o], g[o + 1])); return a; };   // 点の並びを取り出す (頭に点の数)
    const list = () => { const n = g[o++], a = Array.from(g.subarray(o, o + n)); o += n; return a; };   // 数の並びを取り出す (頭に数)
    const deg = g[0], flags = g[1], cpts = pts(), fpts = pts(), knts = list(), useW = g[o++] === 1, wts = list();
    const tan = (k: number) => Number.isFinite(g[k]) && Number.isFinite(g[k + 1]) ? new Point2D(g[k], g[k + 1]) : null;
    // 【追加 0.968】制御点が無く通過点だけのスプラインは、通過点を通る 3 次の曲線の制御点を作る (12・22 と 13・23 は両端の接線)。
    // 0.967 までは通過点を直線でつないだ (0.967 のレビューの C-1)
    if (cpts.length === 0 && fpts.length >= 2) {
      const fit = SplineEvaluator.fromFitPoints(fpts, tan(o), tan(o + 2), (flags & 1) !== 0);
      if (fit) return new CadSpline(3, flags & ~4, fit.knots, fit.ctrl, fpts, p);
    }
    const sp = new CadSpline(deg, flags, knts, cpts, fpts, p);
    // 【追加 0.706】有理スプライン (70 の 4) の重み (41)。制御点と同じ数で、どれかが 1 でなければ持つ (決めるのは部品)
    if (useW) sp.weights = wts;
    return sp;
  }
  /* 【変更 0.1672】ハッチング (HATCH) と MPOLYGON。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  /* 【変更 0.10857】値の読みは部品 (dxf/doc.rs の hatch。並びは hatch の注)。ここは物を作るだけ (【変更 0.11002】境界を点にするのも部品。DWG と共通の common/geom.rs)。
   *  境界は 91 の後の道で読む (0.580)。道が無ければ前の読み (91 の後の 10・20 を 93 で区切る。0.131: 基準点・シードポイントを拾わない) */
  static hatchOf(type: string, codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    const isMP = type === "MPOLYGON";
    const lineProps = isMP ? this.extractProps(codes) : null;
    const g = geomRec.get(codes)!;
    let o = 0;
    const loops: Point2D[][] = [];
    for (let nl = g[o++]; nl > 0; nl--) { const l: Point2D[] = []; for (let n = g[o++]; n > 0; n--, o += 2) l.push(new Point2D(g[o], g[o + 1])); loops.push(l); }
    let paths: Point2D[][] | null = null;
    const pFlags: number[] = [];
    if (g[o++] === 1) {
      const r = this.hatchPathsOf(g, o, pFlags);
      o = r.o;
      paths = r.loops;
      // 【変更 0.11002】止まったことは 0.11001 までと同じ文で知らせる (辺を点にする所が投げた TypeError)
      if (!paths) ParseWarn.skip("DxfReader.readHatchPaths", new TypeError("Cannot read properties of undefined (reading 'x')"));
    }
    if (paths?.length) { loops.length = 0; for (const l of paths) loops.push(l); }
    // 【追加 0.4163】文字の枠の島 (92 の 8) は、外側だけ (75 = 1・2) なら除く。全部が枠なら描かない
    let tb = paths?.length === pFlags.length ? pFlags.flatMap((f, k) => (f & 8 ? [k] : [])) : [];
    const pat = g[o] >= 0 ? codes[g[o]].value.trim() : "SOLID", fl = g[o + 1], hs = g[o + 2];
    let hAng = g[o + 3], hSp = g[o + 4];
    const s41 = g[o + 5], has450 = g[o + 6] === 1;
    o += 7;
    if (tb.length && !isMP && (hs === 1 || hs === 2)) {
      const drop = new Set(tb), rest = loops.filter((_, k) => !drop.has(k));
      if (!rest.length) return null;
      loops.length = 0; for (const l of rest) loops.push(l);
      tb = [];
    }
    // 【追加 0.4163】MPOLYGON のずらし (76 の後の 11・21) を輪と模様に足す
    let mpOff: Point2D | null = null;
    if (g[o]) {
      const ox = g[o + 1], oy = g[o + 2];
      mpOff = new Point2D(ox, oy);
      for (let k = 0; k < loops.length; k++) loops[k] = loops[k].map(q => new Point2D(q.x + ox, q.y + oy));
    }
    o += 3;
    const hSolid = (fl & 1) === 1 || pat.toUpperCase() === 'SOLID';
    const rawColor = (kind: number, v: number) => kind === 1 ? new CadColor(CadColor.RGB, (v >> 16) & 255, (v >> 8) & 255, v & 255) : CadColor.byIndex(v);   // 種類 1 は RGB、ほかは番号の色
    if (g[o]) p.color = rawColor(g[o], g[o + 1]);   // MPOLYGON の塗りの色
    o += 2;
    if (!(hSp > 0)) hSp = 3.175 * (s41 || 1);
    if (has450 && g[o]) p.color = rawColor(g[o], g[o + 1]);   // 【追加 0.706】段階の塗りの最初の色
    o += 2;
    const hatch = new CadHatch(loops, hSolid ? CadHatch.HatchType.SOLID : CadHatch.HatchType.PREDEFINED, pat, hAng, hSp, p);
    const cols: CadColor[] = [];
    for (let n = g[o++]; n > 0; n--, o += 2) cols.push(rawColor(g[o], g[o + 1]));
    if (has450) {
      const name = g[o + 4] >= 0 ? codes[g[o + 4]].value : '';
      const gr = hatchGradient(name, g[o], g[o + 1], g[o + 3] === 1, g[o + 2], cols);
      if (gr) hatch.grad = gr;
    }
    o += 5;
    if (hs === 1 || hs === 2) hatch.style = hs;
    if (hSolid) hatch.opaque = true;
    if (tb.length && tb.length < loops.length) hatch.textBoxes = tb;
    if (!hSolid) {
      // 【追加 0.706】模様の線 (78 の組: 53 角度・43/44 基準点・45/46 ずれ・49 破線)。値は尺度と角度を掛けた後のもの
      const pl: HatchPatLine[] = [];
      for (let n = g[o++]; n > 0; n--) { const l: HatchPatLine = { a: g[o], x: g[o + 1], y: g[o + 2], dx: g[o + 3], dy: g[o + 4], dash: [] }; o += 5; for (let m = g[o++]; m > 0; m--) l.dash.push(g[o++]); pl.push(l); }
      if (pl.length) hatch.patLines = mpOff ? pl.map(l => ({ ...l, x: l.x + mpOff.x, y: l.y + mpOff.y })) : pl;
    }
    if (isMP && lineProps) return mpolygonParts(hatch, loops, lineProps).map(e => this.flipByCodes(e, codes));
    return hatch;
  }
  // 【削除 0.11002】skipHatchPaths。境界の道は部品が止まっても読み終えた形で返す

  // -------------------------------------------------------------------------------------------------
  /* ビューポートの枠線。AutoCAD は枠をビューポートの画層・色・線種で描いて印刷する (印刷しない画層なら出ない。表示を切った窓の枠も出る。
   *  公開の見本の AutoCAD の印刷と見比べた)。用紙そのものの窓と、切り抜いた窓 (境界の図形が別に描かれる) と、表示しない図形 (60) は作らない */
  static viewportBorder(codes: DxfCode[], isSub: boolean): CadPolyline | null {
    const n = (c: number) => { const gc = codes.find(x => x.code === c); return gc ? parseFloat(gc.value) : NaN; };
    const id = n(69), x = n(10), y = n(20), w = n(40), h = n(41);
    if (id === 1 || (!(id > 0) && !isSub) || !(w > 0) || !(h > 0) || !Number.isFinite(x) || !Number.isFinite(y) || n(60) === 1) return null;
    const clip = codes.find(c => c.code === 340)?.value.trim();
    if ((n(90) & 0x10000) && clip && clip !== '0') return null;
    const v = (px: number, py: number) => new CadPolyline.Vertex(new Point2D(px, py), 0);
    const border = new CadPolyline([v(x - w / 2, y - h / 2), v(x + w / 2, y - h / 2), v(x + w / 2, y + h / 2), v(x - w / 2, y + h / 2)], true, this.extractProps(codes));
    border.vpBorder = true;
    return border;
  }
  /* *Paper_Space… のブロックの中のビューポートの枠線。ブロックの名前 → 枠 */
  static viewportBordersOf(paper: DxfPaperRead) {
    const res: Record<string, CadEntity[]> = Object.create(null);   // 名前はファイルの中身 (constructor などで止まらないように、元の持ち物の無い表)
    for (const v of paper.vps) {
      const border = this.viewportBorder(v.codes(), v.sub);
      if (border) (res[v.name] ||= []).push(border);
    }
    return res;
  }
  static paperViewportsOf(paper: DxfPaperRead) {
    // 【変更 0.10859】*Paper_Space… のブロックの中のビューポートの読み (前の JS の状態の移り方) は部品 (dxf/doc.rs の dxf_doc_paper)
    const res: Record<string, CadViewport[]> = Object.create(null);
    for (const v of paper.vps) {
      const vp = this.viewportOf(v.g, v.str, v.sub);
      if (vp) (res[v.name] ||= []).push(vp);
    }
    return res;
  }
  /* 【変更 0.10859】ビューポートを作る。値の読み (R12 の拡張データ MVIEW も) は部品 (dxf/doc.rs の viewport):
   *  [69, 10, 20, 40, 41, 見る中心 x, y, 17, 27, 45, 51, 68, 90, 340 の位置, 凍結した画層の数, 16, 26, 36, 37, (種類, 位置)…]。str(位置) は組の値。
   *  isSub: 同じ空間の 2 つ目以降 (1 つ目 (番号 1 か 0) は用紙そのものの窓なので作らない) */
  static viewportOf(g: Float64Array, str: (k: number) => string, isSub: boolean) {
    const [id, cx, cy, w, h, vx, vy, tx, ty, mh, tw, st, sf] = g;
    // 【追加 0.971】消してある (68 = 0) か表示しない (90 の 0x20000) ビューポートは作らない
    if ((st === 0 && id !== 0) || (sf & 0x20000)) return null;
    if (id === 1 || (id === 0 && !isSub) || mh <= 0 || h <= 0 || w <= 0) return null;
    const vp = new CadViewport(id, new Point2D(cx, cy), w, h, new Point2D(vx, vy), mh);
    // 【追加 0.706】ビューの傾き。0.701 までは読まず、傾けたビューポートも傾けずに描いた (0.701 のレビューの DXF ビューの傾斜角)
    if (Number.isFinite(tw) && Math.abs(tw % 360) > 1e-9) { vp.twist = tw; vp.target = new Point2D(tx, ty); }
    const tilt = CadViewport.tiltOf(g[15], g[16], g[17], g[18]);   // 見る向きの傾き (16・26・36)
    if (tilt) { vp.tilt = tilt; vp.target = new Point2D(tx, ty); }
    // 【追加 0.971】このビューポートだけで凍結した画層 (2000 以降は 331 の LAYER のハンドル、R12 は拡張データの 1003 の名前)
    const frozen: string[] = [];
    for (let k = 0, o = 19; k < g[14]; k++, o += 2) {
      const v = str(g[o + 1]).trim();
      if (g[o] === 0) frozen.push(v);
      else { const n = this._layerHandles?.get(v.toUpperCase()); if (n) frozen.push(n); }
    }
    if (frozen.length) vp.frozen = frozen;
    // 【追加 0.1179】多角形のビューポート (90 の 0x10000 が切り抜きの入)。境界の図形は用紙空間を読み終えてから引く (DocumentPostProcessor.viewportClips)
    const clipH = g[13] >= 0 ? str(g[13]).trim().toUpperCase() : '';
    if ((sf & 0x10000) && clipH && clipH !== '0') vp.clipHandle = clipH;
    return vp;
  }
  /* 【変更 0.10859】LAYOUT の用紙 (AcDbPlotSettings の 40〜43 余白・44・45 大きさ・72 単位・73 向き、AcDbLayout の 1 名前・71 タブの順・330 ブロック) の読みは
   *  部品 (cad/dxf/doc.rs の dxf_doc_paper)。ここは MODEL を除き、ブロックの名前を引いてタブの順に並べるだけ */
  static layoutPaperSizesOf(paper: DxfPaperRead, brMap: Record<string, string>) {
    const sz: DxfPaperSize[] = [];
    for (const { g, name, br } of paper.sizes) {
      if (name.toUpperCase() === "MODEL") continue;
      sz.push({ tab: g[0], w: g[1], h: g[2], rot: g[3], name, units: g[5], margins: [g[6], g[7], g[8], g[9]], bName: br ? brMap[br.toUpperCase()] : null });
    }
    return sz.sort((a, b) => a.tab - b.tab);
  }

  // -------------------------------------------------------------------------------------------------
  static buildPaperSpaceLayouts(blocks: Record<string, CadBlock>, vpMap: Record<string, CadViewport[]>, pEnts: CadEntity[], pVps: CadViewport[], sizes: DxfPaperSize[], borders: Record<string, CadEntity[]> = {}) {
    const sMap: Record<string, DxfPaperSize> = {};
    for (const s of sizes)
      if (s.bName) sMap[s.bName.toUpperCase()] = s;
    const res: { tab: number; lay: PaperLayout }[] = [];
    const build = (ents: CadEntity[], vps: CadViewport[], sz: DxfPaperSize | undefined) => {   // 用紙の図形とビューポートから、レイアウトを 1 つ作る
      const validVps = vps.filter(v => v.modelHeight() > 0);
      if (validVps.length === 0 && ents.every(e => (e as CadPolyline).vpBorder)) return null;   // 枠線だけの用紙は作らない (モデルを出す)
      DocumentPostProcessor.viewportClips(validVps, ents);   // 【追加 0.1179】多角形のビューポート
      let fb = null;
      for (const e of ents) {
        const b = e.bounds();
        fb = fb ? fb.expand(b) : b;
      }
      for (const v of validVps) {
        const b = v.paperBounds();
        fb = fb ? fb.expand(b) : b;
      }
      if (!fb) return null;
      return new PaperLayout(ents, fb, fb, validVps, sz ? sz.w : 0, sz ? sz.h : 0, sz ? sz.rot : 0,
        sz ? (sz.name || "") : "",
        sz ? { units: sz.units, margins: sz.margins } : null);
    };
    if (pEnts.length || pVps.length) {
      const sz = sMap["*PAPER_SPACE"];
      const lay = build(pEnts, pVps, sz);
      if (lay) res.push({
        tab: sz ? sz.tab : 0,
        lay
      });
    }
    for (const [bName, blk] of Object.entries(blocks)) {
      const up = bName.toUpperCase();
      if (!up.startsWith("*PAPER_SPACE") || up === "*PAPER_SPACE") continue;
      const sz = sMap[up],
        lay = build(borders[bName] ? blk.entities().concat(borders[bName]) : blk.entities(), vpMap[bName] || [], sz);
      if (lay) res.push({
        tab: sz ? sz.tab : 999999,
        lay
      });
    }
    return res.sort((a, b) => a.tab - b.tab).map(x => x.lay);
  }
}
