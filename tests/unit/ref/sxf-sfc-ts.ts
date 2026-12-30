// 【追加 0.9692】0.9691 の SFC・P21 (フィーチャの形) の図形の読み (src/cad-engine/sxf-sfc.ts) を凍結した写し。引数の数を JS が
// 引数の文字から読む前の道 (SxfFeatureParser.parseInt・parseDouble・parseDoubleList・parseIntList) で、0.9692 で rust/kernels/src/cad/sxf/sfc.rs に
// 移した読みと同じ図面になることを tests/unit/wasm-kernels-9692.test.ts が確かめる。中身は変えない (切り分けは 0.6951 からの sxfCut の mode 2・1)
import { ownEntry, CadEntity, Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDocument, CadEllipse, CadInsert, CadLayer, CadLine, CadPolyline, CadSpline, CadText, EntityProperties, PaperLayout, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../../src/cad-engine/common/post-process';
import { SxfHatchParser } from './sxf-10971/sxf-hatch';
import { SXF_CURVE_MEMBERS } from '../../../src/common/limits';   // 【追加 0.858】
import { SxfConstants } from './sxf-10971/sxf-constants';   // 【変更 0.446】0.445 まではこのファイルの中にあった
import { SxfAnnot, sxfFixedProps } from './sxf-10971/sxf-annot';   // 【追加 0.974】
import { SxfCheck } from './sxf-10972/sxf-check';   // 【追加 0.974】
import type { SxfDimFact } from './sxf-10972/sxf-check';   // 【追加 0.7902】
import { p21DecodeStepString, p21ParamList, p21StripQuotes, p21Unquote } from './cad-11944/p21-text'; import { sxfCut, sxfEndMissing } from '../../../src/cad-engine/sxf/p21-text';   // 【追加 0.475】【変更 0.948】sxfFeatureMatch (0.6951 から sxfCut)【変更 0.1671】p21ParamList・p21StripQuotes・p21Unquote
import type { SxfAttrName, SxfRaster } from '../../../src/cad-engine/common/model';   // 【追加 0.575】
import type { SxfFeature, SxfLookup } from './sxf-10971/sxf-hatch';
/** 【追加 0.9601】SXF が後ろで切れていれば、読めた所までを表示していると知らせる (ParseWarn.truncated。状態の欄に「途中で切れている」) */
export function sxfNoteCut(text: string) {
  if (!sxfEndMissing(text)) return;
  ParseWarn.truncated = true;
  ParseWarn.skip('SXF', 'ファイルの終わりの印 (END-ISO-10303-21;) がありません (途中で切れている。読めた所までを表示)');
}
/** 複合曲線を折れ線にするときの頂点 (【追加 0.317】型) */
type SxfVertex = InstanceType<typeof CadPolyline.Vertex>;
/** 【追加 0.974】形を描けない既定義シンボルの名前の文字の高さ (実装規約 1-10: 任意。できるだけ小さく) */
const SXF_SYMBOL_TEXT_MM = 1;
/**
 * 【追加 0.9691】SFC の第 2 段 (処理全般の WASM 化 5 の SFC の残り)。true なら、数の多い形の図形 (線・折れ線・円・円弧・スプライン・楕円・楕円弧・文字) の
 * 引数の数を部品 (rust/kernels/src/cad/sxf/sfc.rs) が切り分けと一緒に読み、JS は引数の文字を作らずに数から図形を作る。false は 0.9681 までの道
 * (試験で両方の図面を比べる)。last は最後に読んだ道 ('kernel' = 部品の道、'plain' = 前の道)
 */
export const sxfSfcTuning = { kernel: true, last: '' as '' | 'kernel' | 'plain' };
/** 【追加 0.9691】形の並びと引数ごとの読み方 (rust/kernels/src/sxf_sfc.rs の SFC_FAST と同じ順・同じ文字)。I = parseInt、F = parseFloat、L = parseDoubleList、S = 文字、- = 使わない */
const SFC_FAST_SPEC = ['IIIIFFFF', 'IIII-LL', 'IIIIFFF', 'IIIIFFFIFF', 'IIII--LL', 'IIIIFFFFF', 'IIIIFFFFIFFF', 'IIISFFFFFFFII'];
/** 【追加 0.9691】フィーチャの引数の読み方。前の道 (引数の文字から読む SxfStrArgs) と部品の道 (部品が読んだ数 SfcNumArgs) で同じ値を返す */
export interface SxfArgs {
  /** 引数の数 */
  readonly n: number;
  /** SxfFeatureParser.parseInt(引数) */
  I(k: number): number;
  /** SxfFeatureParser.parseDouble(引数) */
  D(k: number): number;
  /** SxfFeatureParser.parseDoubleList(引数) */
  DL(k: number): number[];
  /** 引数の文字 */
  S(k: number): string;
}
/** 【追加 0.9691】引数の文字から読む (0.9681 までと同じ) */
class SxfStrArgs implements SxfArgs {
  private readonly ps: string[];
  constructor(ps: string[]) { this.ps = ps; }
  get n() { return this.ps.length; }
  I(k: number) { return SxfFeatureParser.parseInt(this.ps[k]); }
  D(k: number) { return SxfFeatureParser.parseDouble(this.ps[k]); }
  DL(k: number) { return SxfFeatureParser.parseDoubleList(this.ps[k]); }
  S(k: number) { return this.ps[k]; }
}
/**
 * 【追加 0.9691】部品が数を読んだフィーチャ。params は使われたときに初めて、引数の並びの文字 text[a, b) を p21ParamList で分けて作る
 * (部品の分け方と同じで、前と同じ文字になる)。図形にするのは SfcNumArgs で数を読む (SxfFeatureParser._sfcFeatures)。
 * ほかの所 (複合曲線の構成要素のレイヤなど) は params を読む
 */
export class SfcFastFeature implements SxfFeature {
  readonly id: number;
  readonly name: string;
  readonly kind: number;   // SFC_FAST_SPEC の番号
  readonly np: number;   // 引数の数
  readonly vals: Float64Array;   // 部品が読んだ値 (切り分けの 1 回ごとの写し)
  readonly v: number;   // 値の始め
  private readonly text: string;
  private readonly a: number;
  private readonly b: number;
  private ps: string[] | null = null;
  constructor(id: number, name: string, kind: number, np: number, text: string, a: number, b: number, vals: Float64Array, v: number) {
    this.id = id; this.name = name; this.kind = kind; this.np = np; this.text = text; this.a = a; this.b = b; this.vals = vals; this.v = v;
  }
  get params(): string[] { return this.ps ??= SfcReader.parseParams(this.text.substring(this.a, this.b)); }
}
/** 【追加 0.9691】部品が読んだ数から読む。読み方の合わない引数 (形の並びに無いもの) を問われたときは、前の道 (引数の文字) で読む */
class SfcNumArgs implements SxfArgs {
  private f!: SfcFastFeature;
  private readonly off = new Int32Array(16);
  private readonly cv = new Uint8Array(16);
  bind(f: SfcFastFeature) {
    this.f = f;
    const spec = SFC_FAST_SPEC[f.kind], vals = f.vals;
    let v = f.v;
    const m = Math.min(spec.length, f.np, 16);
    for (let k = 0; k < 16; k++) this.cv[k] = 0;
    for (let k = 0; k < m; k++) {
      const c = spec.charCodeAt(k);
      this.cv[k] = c;
      this.off[k] = v;
      if (c === 73 /* I */ || c === 70 /* F */) v++;
      else if (c === 76 /* L */) v += 1 + vals[v];
    }
    return this;
  }
  get n() { return this.f.np; }
  I(k: number) { return k < 16 && this.cv[k] === 73 ? this.f.vals[this.off[k]] : SxfFeatureParser.parseInt(this.f.params[k]); }
  D(k: number) { return k < 16 && this.cv[k] === 70 ? this.f.vals[this.off[k]] : SxfFeatureParser.parseDouble(this.f.params[k]); }
  DL(k: number) {
    if (!(k < 16 && this.cv[k] === 76)) return SxfFeatureParser.parseDoubleList(this.f.params[k]);
    const vals = this.f.vals, at = this.off[k], c = vals[at];
    const out: number[] = [];
    for (let q = 1; q <= c; q++) out.push(vals[at + q]);
    return out;
  }
  S(k: number) { return this.f.params[k]; }
}
// =================================================================================================
export class SfcReader { // mathacad/reader/sfc/SfcReader.java
  // -------------------------------------------------------------------------------------------------
  static async parse(buffer: ArrayBuffer, _fileName: string | null) {
    const text = SfcReader.decodeText(buffer);
    sxfNoteCut(text);   // 【追加 0.9601】
    // 【変更 0.9691】形の図形の引数の数も部品で読む (第 2 段)。sxfSfcTuning.kernel が false なら 0.9681 までの道
    const features = SfcReader.extractFeatures(text);
    sxfSfcTuning.last = sxfSfcTuning.kernel ? 'kernel' : 'plain';
    // SfcReaderは内部でSxfFeatureParserを呼び出し完結させる
    const doc = SxfFeatureParser.convert(features, undefined, SxfFeatureParser.headerVersion(text));
    const bg = SxfCheck.backgroundNote(text);   // 【追加 0.2544】
    if (bg && doc._sxfCheck) doc._sxfCheck.push(bg);
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  static decodeText(buffer: ArrayBuffer) {
    const u8arr = new Uint8Array(buffer);
    if (u8arr.length >= 3 && u8arr[0] === 0xEF && u8arr[1] === 0xBB && u8arr[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(u8arr.subarray(3));
    }
    // 【変更 0.2321】BOM の無い UTF-8 も、UTF-8 として正しく読めて 0x80 以上のバイトがあれば UTF-8 にする (P21 と同じ順)。
    //   0.2281 までは Shift_JIS を先に試し、「HEADER」が見つかれば必ず Shift_JIS としたので、UTF-8 の SFC の文字が化けた
    //   (「寸法表」が「蟇ｸ豕戊｡ｨ」)。Shift_JIS の日本語を UTF-8 として正しく読めることはまず無い
    if (u8arr.some(b => b >= 0x80)) {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(u8arr); } catch { /* UTF-8 でない = Shift_JIS (読み飛ばしではないので数えない) */ }
    }
    const sjisText = new TextDecoder('shift_jis').decode(buffer);
    if (sjisText.includes('ISO-10303-21') || sjisText.includes('HEADER')) {
      return sjisText;
    }
    return new TextDecoder('utf-8').decode(buffer);
  }
  // -------------------------------------------------------------------------------------------------
  static SXF_COMMENT_SUFFIXES = ['SXF3.1*/', 'SXF3*/', 'SXF*/'];
  static FEATURE_ALIASES: Record<string, string> = {
    composite_curve_feature: 'composite_curve_org_feature',
    symbol_externally_defined_feature: 'externally_defined_symbol_feature',
    fill_area_style_tiles_hatching_feature: 'fill_area_style_tiles_feature'
  };
  // SFC の DATA 節から、/*SXF … SXF*/ の注釈に書かれたフィーチャ (名前と値の並び) を順に取り出す
  static extractFeatures(text: string): SxfFeature[] {
    const features: SxfFeature[] = [];
    const dataStart = text.indexOf('DATA;');
    if (dataStart < 0) return features;
    const dataSection = text.substring(dataStart);
    // 【変更 0.6951】注釈 (/*SXF … SXF*/) を探してフィーチャ (番号・名前・引数の並び) にする所は rust/kernels の sxf_text (p21-text の sxfCut) に
    //   移した (処理全般の WASM 化 5 の第 1 段)。0.6950 までの TypeScript は tests/unit/ref/sxf-cut-ts.ts に凍結し、結果が同じことを確かめる。
    //   【重大な性能バグ修正 0.103】(終わりの印は直近の '*/' の手前を後ろ向きに照合)・【重要修正】(引数が複数行) も同じ読み方で写した
    sxfCut(dataSection, 2, {
      inst: (id, name, params) => {
        // 【追加 0.4171】SFC 編の一覧の表 (1-1) にある別の名前は、本文の名前に直して読む (ezsxf はこの名前で書く。zumen・ezsxf は両方を読む)
        features.push({ id, name: SfcReader.FEATURE_ALIASES[name] || name, params });
      },
      // 【追加 0.109】一致しなかったフィーチャ記述 (手持ちの実データ 12 件・のべ 236,649 コメントでは 0 件。増えれば「読めていない」の信号)
      skip: () => ParseWarn.skip('SfcReader.extractFeatures', '未対応のフィーチャ記述'),
    });
    return features;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1671】P21 と同じ処理 (p21-text の p21ParamList。SXF の \'…\' の囲みを読む) を使う。0.1670 まではここに同じ 60 行の写しがあった
  static parseParams(s: string): string[] { return p21ParamList(s, true); }
}
// =================================================================================================
/**
 * SFC と P21 の読み取りが共に使う SXF のフィーチャの解析。
 * <p>
 * 読み取った SXF のフィーチャのインスタンスを CadEntity にする。
 * SXF Ver.3.1 が決める形の図形の種類を全部扱う。
 */
// 【追加 0.575】実装規約 1-9 (2) の既定義色の青
export function markRasterBlue(props: EntityProperties) { if (!props.rasterColor) props.rasterColor = props.color; props.color = CadColor.of('#0000FF'); }
// SFC のフィーチャを図面にする: 定義 (レイヤ・色・線種・文字の書体) → 図形 → 複合曲線 → 部分図・作図部品の順に組み立てる
export class SxfFeatureParser {
  /** 【追加 0.2545】読む (または宣言だけで読む必要の無い) フィーチャの名前。これ以外は図面確認の「読まなかった記述」に数える */
  static KNOWN_FEATURES = new Set(['angular_dim_feature', 'arc_feature', 'balloon_feature', 'circle_feature', 'clothoid_feature', 'composite_curve_org_feature',
    'curve_dim_feature', 'diameter_dim_feature', 'drawing_attribute_feature', 'drawing_sheet_feature', 'ellipse_arc_feature', 'ellipse_feature',
    'externally_defined_hatch_feature', 'externally_defined_symbol_feature', 'fill_area_style_colour_feature', 'fill_area_style_hatching_feature',
    'fill_area_style_tiles_feature', 'label_feature', 'layer_feature', 'line_feature', 'linear_dim_feature', 'point_marker_feature', 'polyline_feature',
    'radius_dim_feature', 'sfig_locate_feature', 'sfig_org_feature', 'spline_feature', 'text_font_feature', 'text_string_feature',
    'user_defined_colour_feature', 'user_defined_font_feature', 'width_feature',
    'pre_defined_colour_feature', 'pre_defined_font_feature', 'pre_defined_colour']);   // 既定義の色・線種の宣言 (番号で決まっているので読まない) // mathacad/reader/sxf/SxfFeatureParser.java
  static ARC_SEGMENTS = 32;
  // -------------------------------------------------------------------------------------------------
  static fontNames: string[] = [];   // 【追加 0.974】この図面の文字フォント (text_font_feature の定義の順。フォントコードは 1 から)
  // 【追加 0.974】ヘッダーの FILE_NAME の 5 番目 ('SCADEC_API_Ver3.10$$3.1') の $$ の後ろが SXF の版 (SFC 編 1-5 の見本)
  static headerVersion(text: string): string {
    const h = text.slice(0, Math.min(text.length, 8192));
    const m = /FILE_NAME\s*\([\s\S]*?'[^']*?\$\$([0-9]+(?:\.[0-9]+)*)'/i.exec(h);
    return m ? m[1] : '';
  }
  static facts = { vertHoriz: 0, nonJis: 0, dims: [] as SxfDimFact[] };   // 【追加 0.974】文字の確認 (textAt が数える)。【変更 0.7902】dims は長さ寸法の数字と測った長さ
  // SFC の要素の並びを図形にする。定義の表・図形の表・複合曲線・複合図形の順に読んで図形を組み立て、そのあと部品の挿入などを足す
  static convert(features: SxfFeature[], headerVars?: Record<string, any>, version = '') {
    // 【変更 0.1731】0.1714 までは 1 本の 359 行だった。読む順はそのままに、定義の表・図形の表・複合曲線と塗り・複合図形・図形の一覧の関数に分けた
    const D = SxfFeatureParser._sfcDefs(features);
    const F = SxfFeatureParser._sfcFeatures(features, D);
    const compositeCurveMembers = SxfFeatureParser._sfcCurves(features, D, F);
    const blockMembers = SxfFeatureParser._sfcBlocks(D, F);
    const entities = SxfFeatureParser._sfcAssemble(D, F, blockMembers, compositeCurveMembers);
    const { layers, blocks, layerNameList, sxfTitle, sheetWidth, sheetHeight, sheetSeen, userFontNames, usedWidths, sheetType, sheetOrient, userColorNo } = D;
    const { sfigLocates } = F;
    const sxfRasters = SxfFeatureParser.tagRasters(blocks);   // 【追加 0.575】
    // ブロック挿入(sfig_locate_feature)からCadInsertを追加(空ブロック参照はスキップ)
    const locatedBlockNames = new Set<string>();
    for (const loc of sfigLocates) {
      try { if (loc.params.length >= 7) locatedBlockNames.add(SxfFeatureParser.unquote(loc.params[1])); } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
    }
    // 【機能改善】mathacad自身にも同じ制約があることをJavaソースで確認したが、
    // sfig_org_featureで定義されたブロックのうち、どのsfig_locate_featureからも
    // 参照されない「孤立ブロック」は、ブロックメンバーとして除外されたまま
    // 二度と復元されず、内容が完全に失われていた(実データで、主要な図面内容を
    // 含む5本の線分がこのパターンに該当し欠落することを確認済み)。DXF版の
    // 対応データはこれと全く同じ座標のまま直接エンティティとして存在しており、
    // 孤立ブロックは元々「常時表示・変形なしの内容」であったことが分かる。
    // 孤立ブロックの内容をその座標のまま直接エンティティ一覧に追加する。
    // 【安全化 v0.89】孤立ブロックの中身はブロックのローカル座標系で記録されている
    // 可能性があり、無条件に取り込むと図面本体から大きく離れた座標が混ざって
    // effectiveBounds()が暴走し、図面が豆粒になることがある。用紙範囲(既知の場合)
    // から大きく外れる孤立ブロックは取り込まない。
    SxfFeatureParser.appendOrphanBlocks(entities, blocks, locatedBlockNames, sheetWidth, sheetHeight);
    const paperLayouts = [];
    if (sheetWidth > 0 && sheetHeight > 0) {
      const fb = new Bounds2D(0, 0, sheetWidth, sheetHeight);
      paperLayouts.push(new PaperLayout([], fb, fb, [], sheetWidth, sheetHeight, 0));
    }
    DocumentPostProcessor.fillDimensionBlockText(entities, blocks); // ※SFCはブロックを持たないがパイプライン統一のため
    const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities);
    const expanded = [...entities];
    DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
    // 【修正 0.872】寸法の文字の重複除去は呼ばない。SXF の寸法はフィーチャ 1 つに文字 1 つで、二重にならない。0.871 までは図面の直下の同じ文字・近い数を消していた (0.848 のレビュー C3)
    const sxfDoc = new CadDocument(headerVars || {}, layers, blocks, expanded, paperLayouts, SxfConstants.buildLineTypeMap());
    sxfDoc._sxfOrder = true;   // 【追加 0.974】定義の順に描く (実装規約 2-1)
    sxfDoc._fillsUnder = true;   // 【追加 0.14371】本体と同じ (塗りは線と字より先に描く)
    // 【追加 0.974】図面確認 (要件書 表 2) のうち読み取りで分かるもの
    sxfDoc._sxfCheck = SxfCheck.atParse({ sheetSeen, sheetType, orient: sheetOrient, sheetW: sheetWidth, sheetH: sheetHeight, layers: layerNameList,
      userColors: userColorNo - 16, userFonts: userFontNames, userWidths: Object.values(SxfConstants.userWidths), usedWidths,
      vertHoriz: SxfFeatureParser.facts.vertHoriz, nonJis: SxfFeatureParser.facts.nonJis, version });
    // 【追加 0.2545】読まなかったフィーチャ (仕様に無い名前・Qolédé が描かない種類) を数えて図面確認に出す (zumen の診断の一覧と同じ考え)。
    //   0.2544 までは何も言わずに飛ばし、図面の一部が出ないときに理由が分からなかった
    const unread = new Map<string, number>();
    for (const f of features) if (!SxfFeatureParser.KNOWN_FEATURES.has(f.name)) unread.set(f.name, (unread.get(f.name) || 0) + 1);
    const dimNote = SxfCheck.dimNote(SxfFeatureParser.facts.dims);   // 【追加 0.7902】
    if (dimNote) sxfDoc._sxfCheck.push(dimNote);
    if (unread.size) sxfDoc._sxfCheck.push({ level: 'warn', item: '読まなかった記述', text: [...unread].sort((p, q) => q[1] - p[1]).slice(0, 8).map(([k, v]) => k + ' ' + v + ' 個').join('、') + (unread.size > 8 ? ' ほか' : '') + ' (描いていません)' });
    if (sxfRasters.length) sxfDoc._sxfRasters = sxfRasters;
    if (D.geoNames.length) sxfDoc._sxfGeo = { blocks: D.geoNames };   // 【追加 0.7901】
    const tt = sxfTitle.filter(r => r[1]);   // 【追加 0.578】
    if (tt.length) sxfDoc._sxfTitle = tt;
    // 【追加 0.579】添付名に書かれた SAF の名前と、ATRU の属性「ファイル名」
    for (const bn of Object.keys(blocks)) {
      const a = SxfFeatureParser.parseAttrName(bn);
      if (a?.saf && !sxfDoc._sxfSafName) sxfDoc._sxfSafName = a.saf;
      if (a && a.kind === 'ATRU' && a.attr === 'ファイル名' && a.value) (sxfDoc._sxfFiles = sxfDoc._sxfFiles || []).push(a.value);
      if (a && a.kind === 'ATRF') (sxfDoc._sxfAtrf = sxfDoc._sxfAtrf || []).push(a.figId);   // 【追加 0.1099】
    }
    return sxfDoc;
  }
  // 【変更 0.1731】色・線種・線幅・用紙・表題欄・フォント・レイヤの定義を読む (convert の 1 回目の読み。中身はそのまま)
  static _sfcDefs(features: SxfFeature[]) {
    const layers: Record<string, CadLayer> = {
      '0': CadLayer.defaultLayer()
    };
    const blocks: Record<string, CadBlock> = {};
    const layerNames: Record<string, string> = {};
    const layerNameList = [];
    const userColors: Record<string, string> = {};
    const sxfTitle: Array<[string, string]> = [];   // 【追加 0.578】
    let sheetWidth = 0,
      sheetHeight = 0,
      sheetSeen = false;
    SxfConstants.resetUserTables();   // 【追加 0.872】この図面のユーザ定義の線種・線幅
    SxfFeatureParser.fontNames = [];
    SxfFeatureParser.facts = { vertHoriz: 0, nonJis: 0, dims: [] };
    const userFontNames: string[] = [], usedWidths: number[] = [];
    let sheetType = -1, sheetOrient = -1;
    let userColorNo = 16, userFontNo = 16, userWidthNo = 10;
    for (const f of features) {
      try {
        switch (f.name) {
          // 【修正 0.872】ユーザ定義色 (0.848 のレビュー C8)。実際のフィーチャは user_defined_colour_feature('R','G','B') で、色コードは 17 から定義の順。
          // 0.871 までは下の 'pre_defined_colour' (実物に無い名前と並び) しか読まず、色コード 17 以上の図形・塗りがすべて黒になった
          case 'user_defined_colour_feature':
            if (f.params.length >= 3) {
              userColors[++userColorNo] = SxfConstants.rgbToHex(SxfFeatureParser.parseInt(f.params[0]), SxfFeatureParser.parseInt(f.params[1]), SxfFeatureParser.parseInt(f.params[2]));
            }
            break;
          // 【追加 0.872】ユーザ定義線種 user_defined_font_feature('名前','区間の数','(線, 空き, 線, 空き…)')。線種コードは 17 から定義の順 (0.848 のレビュー C7・C14)。
          // 実物: ('dot9','4','(0.124000,0.876000,0.124000,0.876000)')、('破線A','2','(1.500000,1.000000)')。0.871 までは読まず実線だった
          case 'user_defined_font_feature': {
            const code = ++userFontNo;
            const pat = f.params.length >= 3 ? SxfConstants.userFontPattern(SxfFeatureParser.parseDoubleList(f.params[2])) : null;
            userFontNames.push(f.params.length ? SxfFeatureParser.unquote(f.params[0]) : '');
            if (pat) SxfConstants.userFonts[code] = { name: 'SXF_USER_' + code, pattern: pat };
            break;
          }
          // 【修正 0.872】ユーザ定義線幅 (0.848 のレビュー C14)。width_feature('幅') のうち、既定義の 9 つの幅でないものが、コード 11 から定義の順
          // (実物: 既定義 9 個のあとの width_feature('0.084667') を、図形は線幅 11 で使う。既定義は使うものだけを書くファイルもある)
          case 'width_feature':
            if (f.params.length >= 1) {
              const w = SxfFeatureParser.parseDouble(f.params[0]);
              if (w > 0 && Number.isFinite(w)) usedWidths.push(w);
              if (w > 0 && Number.isFinite(w) && !SxfConstants.LINE_WIDTHS.some(v => Math.abs(v - w) < 1e-6)) SxfConstants.userWidths[++userWidthNo] = w;
            }
            break;
          case 'drawing_sheet_feature':
            if (f.params.length >= 5) {
              const sz = SxfFeatureParser.sheetSize(SxfFeatureParser.parseInt(f.params[1]), SxfFeatureParser.parseInt(f.params[2]), SxfFeatureParser.parseDouble(f.params[3]), SxfFeatureParser.parseDouble(f.params[4]));
              sheetWidth = sz[0];
              sheetHeight = sz[1];
              sheetSeen = true;
              sheetType = SxfFeatureParser.parseInt(f.params[1]);
              sheetOrient = SxfFeatureParser.parseInt(f.params[2]);
            }
            break;
          case 'drawing_attribute_feature':   // 【追加 0.578】表題欄の値 (SXF Ver.3.1 フィーチャ仕様編。12 個の並び)
            if (f.params.length >= 12) {
              const q = (i: number) => SxfFeatureParser.stripQuotes(f.params[i]).trim();
              const n = (i: number) => parseInt(q(i), 10) || 0;   // 数も引用符付きで書かれる
              const [num, total] = q(4).split('$$');
              sxfTitle.push(['事業名', q(0)], ['工事名', q(1)], ['契約区分', q(2)], ['図面名', q(3)], ['図面番号', total ? num + ' / ' + total : num],
                ['図面種別', q(5)], ['尺度', q(6)], ['年月日', n(7) ? n(7) + '年' + n(8) + '月' + n(9) + '日' : ''], ['会社名', q(10)], ['事務所名', q(11)]);
            }
            break;
          case 'text_font_feature':   // 【追加 0.974】文字フォント。フォントコードは定義の順に 1 から
            SxfFeatureParser.fontNames.push(f.params.length ? SxfFeatureParser.unquote(f.params[0]) : '');
            break;
          case 'layer_feature':
            if (f.params.length >= 2) {
              const p0 = SxfFeatureParser.stripQuotes(f.params[0]);
              const p1 = SxfFeatureParser.stripQuotes(f.params[1]);
              // 【重大修正 v0.89】JavaScriptの parseInt() は数値でない文字列に対して
              // 例外ではなく NaN を返すため、この try/catch は決して機能していなかった。
              // 実運用のSXFは layer_feature('レイヤ名', 表示状態) という「名前が先」の
              // 形式が主流で、その場合 layerIdx=NaN・name=表示状態("1") となり、
              // レイヤ名が全て "0"/"1" に化け、レイヤの色・表示状態・線種が一切
              // 引けなくなっていた(mathacadはIntegerが例外を投げるため正しく動作)。
              let name, layerIdx;
              let shown = true;
              const parsedIdx = parseInt(p0, 10);
              if (!Number.isNaN(parsedIdx) && String(parsedIdx) === p0.trim()) {
                layerIdx = parsedIdx;
                name = p1;
              } else {
                name = p0;
                // 【修正 0.872】レイヤコードは定義の順に 1 から (色・線種・線幅と同じ)。0.871 までは 0 からで、図形が全部 1 つ後のレイヤの名前になり、
                // 最後のレイヤの図形は名前が番号のままだった (見本の 見本の平面例.sfc で「補助線」の線 15 本が "11"。同じ図面の P21 では「補助線」。0.848 のレビュー C9)
                layerIdx = layerNameList.length + 1;
                // 【修正 0.872】layer_feature('名前','表示') の 2 つ目は 表示 (1)・非表示 (0)。0.871 までは読まず、書いた CAD で隠してあったレイヤ
                // (jw_cad の書く「補助線」など) が出た (0.848 のレビュー C9)。レイヤの一覧で表示に切り替えられる
                shown = p1.trim() !== '0';
              }
              layerNames[layerIdx] = name;
              layerNameList.push(name);
              layers[name] = new CadLayer(name, CadColor.byIndex(7), shown);
            }
            break;
          case 'pre_defined_colour':
            if (f.params.length >= 4) {
              const code = SxfFeatureParser.parseInt(f.params[0]);
              const r = SxfFeatureParser.parseInt(f.params[1]);
              const g = SxfFeatureParser.parseInt(f.params[2]);
              const b = SxfFeatureParser.parseInt(f.params[3]);
              userColors[code] = SxfConstants.rgbToHex(r, g, b);
            }
            break;
        }
      } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
    }
    const geoNames: string[] = [];   // 【追加 0.7901】測地座標系の部分図 (種別 2) の名前 (_sfcBlocks が足す)
    return { layers, blocks, layerNames, layerNameList, userColors, sxfTitle, sheetWidth, sheetHeight, sheetSeen, userFontNames, usedWidths, sheetType, sheetOrient, userColorNo, geoNames };
  }
  // 【変更 0.1731】図形・配置の表を作り、複合図形定義・配置・複合曲線定義を集める (convert の 2 回目の読み)
  static _sfcFeatures(features: SxfFeature[], D: ReturnType<typeof SxfFeatureParser._sfcDefs>) {
    const { layerNames, userColors } = D;
    // 【重大修正】以下、sfig_org(ブロック定義)・sfig_locate(ブロック挿入)・
    // composite_curve_org(複合曲線)・ハッチングの処理を追加。
    // mathacad/reader/sxf/SxfFeatureParser.java の process() に相当し、
    // 以前はこれらが一切実装されておらずSFC/SXFファイルでブロック・ハッチ・
    // 複合曲線が丸ごと欠落していた。
    const entityMap: Record<string, CadEntity> = {};
    const extraEntities: CadEntity[] = [];
    // 【追加 0.872】フィーチャ番号 → 本体と一緒に置く図形 (引出線・バルーンの文字と線、表示する複合曲線の外形)。0.871 までは図面の直下に足していたので、
    // 部分図の中の引出線の文字が、部分図の尺度を受けない位置と大きさで出た (0.848 のレビュー C2)
    const attached = new Map<number, CadEntity[]>();
    const curveOutline = new Map<number, CadEntity>();   // 【追加 0.872】複合曲線の番号 → 表示する外形 (それを使う塗りと一緒に置く)
    const sfigOrgs = [],
      sfigLocates = [],
      compositeCurveOrgs = [];
    const numArgs = new SfcNumArgs();   // 【追加 0.9691】
    const featureIds = features.map(f => f.id ?? -1);   // 【変更 0.381】番号の無いフィーチャは -1 (SFC では必ずある)
    // 【性能改善 0.104】フィーチャID → 出現位置 の索引。
    // 以前は featureIds.indexOf() で 5 万件の配列を毎回走査しており、
    // 部分図・複合曲線・作図部品の数だけ全走査が走っていた。
    const featureIdIndex = new Map();
    featureIds.forEach((id, i) => { if (!featureIdIndex.has(id)) featureIdIndex.set(id, i); });
    // 要素の番号から並びの位置 (無ければ -1)
    const featureIdxOf = (id: number) => { const v = featureIdIndex.get(id); return v === undefined ? -1 : v; };
    for (const f of features) {
      try {
        if (f.name === 'sfig_org_feature') {
          sfigOrgs.push(f);
        } else if (f.name === 'sfig_locate_feature') {
          sfigLocates.push(f);
          // 【修正 0.872】配置も図形の表に入れる (0.848 のレビュー C1・C2)。
          //  ・SFC では、複合図形定義の手前に並ぶフィーチャがその複合図形の中身で、土木の図面は「部分図 (1/1000 など) の中に、作図グループ・作図部品の配置が並ぶ」
          //    形がふつう。0.871 までは配置を全部図面の直下に置いたので、部分図の中の配置が部分図の尺度・回転・位置を受けず、中身が用紙のはるか外に出た
          //  ・回転角は度で書かれている (実物: '212.416666666667')。0.871 までは弧度として度に直していて (× 180/π)、回した部分図が別の向きに出た
          const ps = f.params;
          if (ps.length >= 7 && f.id !== undefined) {
            const layerCode = SxfFeatureParser.resolveLayerCode(SxfFeatureParser.stripQuotes(ps[0]), layerNames);
            const props = SxfConstants.propsForEntity(layerCode, 1, 1, 1, layerNames, userColors);
            entityMap[f.id] = new CadInsert(SxfFeatureParser.unquote(ps[1]), new Point2D(SxfFeatureParser.parseDouble(ps[2]), SxfFeatureParser.parseDouble(ps[3])),
              SxfFeatureParser.parseDouble(ps[5]), SxfFeatureParser.parseDouble(ps[6]), SxfFeatureParser.parseDouble(ps[4]), props);
          }
        } else if (f.name === 'composite_curve_org_feature') {
          compositeCurveOrgs.push(f);
        } else if (f instanceof SfcFastFeature) {
          // 【追加 0.9691】部品が数を読んだ形の図形 (寸法などの表記要素ではないので parseAnnotation は null。引数の文字は作らない)
          const ent = SxfFeatureParser.geometricOf(f.name, numArgs.bind(f), layerNames, userColors);
          if (ent) entityMap[f.id] = ent;
        } else {
          // 【変更 0.974】寸法・引出線・バルーン・点マーカ・既定義シンボル・クロソイドは、線・矢印・文字などの図形の組にする (先頭を本体、残りを一緒に置く図形)
          const list = SxfFeatureParser.parseAnnotation(f.name, f.params, layerNames, userColors);
          const ent = list ? list[0] : SxfFeatureParser.parseGeometricFeature(f.name, f.params, layerNames, userColors);
          if (ent) {
            if (f.id !== undefined) entityMap[f.id] = ent;
            const ex = list ? list.slice(1) : [];
            if (ex.length) { if (f.id !== undefined) attached.set(f.id, ex); else for (const x of ex) extraEntities.push(x); }
          }
        }
      } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
    }
    return { entityMap, extraEntities, attached, curveOutline, sfigOrgs, sfigLocates, compositeCurveOrgs, featureIds, featureIdxOf };
  }
  // 【変更 0.1731】複合曲線の外形と、それを使う塗り・ハッチング (convert の 3・4 回目の読み)。返すのは構成要素 (描かない図形) の番号
  static _sfcCurves(features: SxfFeature[], D: ReturnType<typeof SxfFeatureParser._sfcDefs>, F: ReturnType<typeof SxfFeatureParser._sfcFeatures>) {
    const { layerNames, userColors } = D;
    const { entityMap, attached, curveOutline, compositeCurveOrgs, featureIds, featureIdxOf } = F;
    // 【変更 0.858】複合曲線 (composite_curve_org_feature) と塗り・ハッチングを、実物の SFC の書き方に合わせて読み直した (0.802 のレビューの C1)。
    //  ・複合曲線定義は、部分図 (sfig_org) と同じ「集合体の定義」で、構成する曲線の後ろに書かれる:
    //      #440 = polyline_feature(...)   #450 = composite_curve_org_feature('色','線種','線幅','表示')
    //    0.857 までは 4 番目 (表示 = 1・非表示 = 0) を個数と読み、定義の「次」の 1 要素を取っていた。1 つずれた要素を外形にし、
    //    線分・円弧をつないだ外形は 1 本目だけになり、非表示の外形は捨てていた。また 1 番目 (色) をレイヤとして読んでいた
    //  ・塗り・ハッチングは、外形と中抜きを「複合曲線の番号」(出現順の 1, 2, 3…) で指す。フィーチャ番号 (#450) ではない
    //  ・構成要素は、定義の直前から前へ、端点がつながる曲線を、輪が閉じるまで集める (塗りの外形は閉じている)
    //  ・塗り・ハッチングは図形の表 (entityMap) に入れ、部分図の中にあるものは部分図のブロックに入る。0.857 までは最後に図面の直下へ足したので、
    //    1/100 の部分図の中の塗りが、尺度を掛けない大きさで出るはずだった (実際には下の引用符の件で 1 つも作られていなかった)
    const compositeCurveMembers = new Set<number>();
    const curveLoops = new Map<number, Point2D[]>();   // 複合曲線の番号 → 外形の点
    let curveNo = 0;
    for (const org of compositeCurveOrgs) {
      curveNo++;
      try {
        const ps = org.params;
        if (ps.length < 4) continue;
        const color = SxfFeatureParser.parseInt(ps[0]);
        const lt = SxfFeatureParser.parseInt(ps[1]);
        const lw = SxfFeatureParser.parseInt(ps[2]);
        const shown = SxfFeatureParser.parseInt(ps[3]) !== 0;
        const orgIdx = featureIdxOf(org.id ?? -1);
        if (orgIdx < 0) continue;
        const members: { id: number; pts: Point2D[] }[] = [];
        // 【修正 0.872】構成要素は、前の集合体の定義 (複合曲線定義・複合図形定義・用紙) の後ろから、この定義の手前までに書かれた曲線の全部 (0.848 のレビュー C11)。
        // 0.858 は「端点がつながる曲線を、輪が閉じるまで」集めたが、実物には長さ 0.0002 ほどの短い折線が混ざり (座標が 2 億ほどの図面では同じ点とみなされる)、
        // その 1 本で閉じたと判定して塗りが欠け、残りの構成要素が線として出た
        for (let i = orgIdx - 1; i >= 0 && members.length < SXF_CURVE_MEMBERS; i--) {
          const fn = features[i].name;
          if (fn === 'composite_curve_org_feature' || fn === 'sfig_org_feature' || fn === 'drawing_sheet_feature') break;
          const memberId = featureIds[i];
          const pts = SxfFeatureParser.curvePoints(entityMap[memberId]);
          if (!pts || pts.length < 2) break;   // 曲線でないもの
          members.unshift({ id: memberId, pts });
        }
        if (!members.length) continue;
        const loop = SxfFeatureParser.joinCurves(members.map(m => m.pts));
        if (loop.length < 2) continue;
        curveLoops.set(curveNo, loop);
        for (const m of members) compositeCurveMembers.add(m.id);
        if (shown && org.id !== undefined) {
          // 表示する外形は、複合曲線の色・線種・線幅で 1 本の折線にする (レイヤは構成要素のもの)
          const first = features[featureIdxOf(members[0].id)];
          const layer = SxfFeatureParser.resolveLayerCode(SxfFeatureParser.stripQuotes(first.params[0] || '0'), layerNames);
          const props = SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors);
          curveOutline.set(curveNo, new CadPolyline(loop.map(p => new CadPolyline.Vertex(p)), false, props));
        }
      } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
    }
    for (const id of compositeCurveMembers) delete entityMap[id];   // 構成要素そのものは描かない (部分図にも入れない)
    for (const f of features) {
      try {
        // 【変更 0.974】ユーザ定義ハッチングは線の組ごとに 1 つ (色・線種が組ごとに違う)、パターンは線分の組。先頭を本体、残りを一緒に置く
        const hs = SxfHatchParser.parseHatchEntities(f, curveLoops, layerNames, userColors);
        const hatch = hs?.length ? hs[0] : null;
        if (hatch && f.id !== undefined) {
          entityMap[f.id] = hatch;
          if (hs!.length > 1) attached.set(f.id, hs!.slice(1));
          // 【修正 0.872】表示する外形は、それを使う塗りと同じ所 (同じ部分図) に置く。定義は先頭にまとめて書かれ、塗りは後ろの部分図の中にあることがある (0.848 のレビュー C11)
          const q = (i: number) => SxfFeatureParser.stripQuotes(f.params[i] ?? '');
          const nos = [parseInt(q(f.params.length - 3), 10), ...SxfFeatureParser.parseIntList(q(f.params.length - 1))];
          for (const no of nos) { const o = curveOutline.get(no); if (o) { curveOutline.delete(no); attached.set(f.id, [...(attached.get(f.id) || []), o]); } }
        }
      } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
    }
    // どの塗りからも使われない複合曲線の外形は、0.858 と同じく定義のフィーチャ番号で置く
    { let no = 0; for (const org of compositeCurveOrgs) { no++; const o = curveOutline.get(no); if (o && org.id !== undefined) entityMap[org.id] = o; } }
    return compositeCurveMembers;
  }
  // 【変更 0.1731】複合図形定義 (sfig_org) から複合図形 (CadBlock) を作り、測地座標系の部分図の X・Y を入れ替える。返すのは複合図形に入った図形の番号
  static _sfcBlocks(D: ReturnType<typeof SxfFeatureParser._sfcDefs>, F: ReturnType<typeof SxfFeatureParser._sfcFeatures>) {
    const { blocks } = D;
    const { entityMap, attached, sfigOrgs, featureIds, featureIdxOf } = F;
    // ブロック定義(sfig_org_feature)からCadBlockを構築
    const blockMembers = new Set();
    // 【0.103】直前の org の位置。org はまとまりの終端なので、
    // メンバーは (前の org の次) 〜 (この org の手前) になる。
    // ファイル中の出現順に処理する必要があるため sfigOrgs を並べ替える。
    let prevOrgIdx = -1;
    sfigOrgs.sort((a, b) => featureIdxOf(a.id ?? -1) - featureIdxOf(b.id ?? -1));
    for (const org of sfigOrgs) {
      try {
        const ps = org.params;
        if (ps.length < 2) continue;
        const blockName = SxfFeatureParser.unquote(ps[0]);
        const blockEntities = [];
        if (ps.length >= 6 && ps[5].trim().startsWith('(')) {
          // 形式(a): 明示的な参照リスト
          const bx = SxfFeatureParser.parseDouble(ps[2]);
          const by = SxfFeatureParser.parseDouble(ps[3]);
          for (const ref of SxfFeatureParser.parseIntList(ps[5])) {
            if (entityMap[ref] !== undefined) {
              blockEntities.push(entityMap[ref]);
              for (const x of attached.get(ref) || []) blockEntities.push(x);
              blockMembers.add(ref);
            }
          }
          blocks[blockName] = new CadBlock(blockName, new Point2D(bx, by), blockEntities);
        } else {
          // 【0.103 重大バグ修正】形式(b): sfig_org_feature(名前, 種別)
          //
          // 以前は最後の引数をメンバー数として読んでいた。しかしこの引数は
          // 「種別」(1=部分図 (数学座標系) / 2=部分図 (測地座標系) / 3=作図グループ / 4=作図部品。【訂正 0.1098】0.1097 までの注釈は
          // 1=部分図 / 2=作図グループ / 3=作図部品 と誤っていた。フィーチャ仕様編 2-5・SFC 編) であって個数では
          // ない。種別 1 の部分図では parseInt('1') = 1 となり、メンバーが
          // 常に 1 個しか集まらなかった。
          //
          // 実際の SXF フィーチャモードでは sfig_org_feature は
          // 「そこまでが 1 つのまとまり」を示す終端マーカーで、メンバーは
          // 直前の org(または図形の先頭)から この org の直前までである。
          //
          // この読み違いのため、部分図に属する図形が部分図の外に取り残され、
          // sfig_locate_feature の配置(原点・回転・倍率)が適用されないまま
          // 生の実座標で描画されていた。1/100 の図面なら 100 倍の大きさに
          // なるので、画面には図面の隅の空白(真っ白)か、塗り潰しの内側
          // (真っ黒)だけが映る。実測でも C0CS015Z は 99.5% が白、
          // C0DF019Z は 61.3% が黒だった。
          //
          // 正しく配置すると、実データの A1 図面(841x594)で
          // (20,20)-(821,574) ちょうど 20mm 枠に収まることを確認済み。
          const orgIdx = featureIdxOf(org.id ?? -1);
          if (orgIdx >= 0) {
            const bx = 0, by = 0;   // 部分図の基準点は locate 側が持つ
            for (let i = prevOrgIdx + 1; i < orgIdx; i++) {
              const memberId = featureIds[i];
              if (entityMap[memberId] !== undefined && !blockMembers.has(memberId)) {
                blockEntities.push(entityMap[memberId]);
                for (const x of attached.get(memberId) || []) blockEntities.push(x);
                blockMembers.add(memberId);
              }
            }
            prevOrgIdx = orgIdx;
            blocks[blockName] = new CadBlock(blockName, new Point2D(bx, by), blockEntities);
            // 【追加 0.7901】測地座標系の部分図 (種別 2) は、中の座標が平面直角座標 (mm)。地図に重ねるのに名前を控える
            if (SxfFeatureParser.parseInt(ps[1]) === 2 && blockEntities.length && !D.geoNames.includes(blockName)) D.geoNames.push(blockName);
          }
        }
      } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
    }
    // 【削除 0.4821】0.1098 から測地座標系の部分図 (種別 2) の中の X と Y を入れ替えていたが、誤りだったのでやめた。
    // SXF_LIB330 (国の共通ライブラリ) も ezsxf も座標を入れ替えず、種別は P21 の名前の接頭語 ($$SXF_FM_・$$SXF_FG_) を選ぶだけ。
    // 実物 (A-NOTE の SFC、種別 2 の部分図) も数学座標系と同じ並びで書かれており、入れ替えると図が用紙の外へ出て消えた
    return blockMembers;
  }
  // 【変更 0.1731】図面の直下に置く図形の一覧 (複合図形・複合曲線の構成要素を除く)
  static _sfcAssemble(D: ReturnType<typeof SxfFeatureParser._sfcDefs>, F: ReturnType<typeof SxfFeatureParser._sfcFeatures>, blockMembers: Set<unknown>, compositeCurveMembers: Set<number>) {
    const { blocks } = D;
    const { entityMap, extraEntities, attached } = F;
    // エンティティ一覧を構築(ブロック・複合曲線のメンバーは除外)
    const entities: CadEntity[] = [];
    for (const idStr in entityMap) {
      const id = parseInt(idStr);
      if (!blockMembers.has(id) && !compositeCurveMembers.has(id)) {
        const ent = entityMap[idStr];
        if (ent instanceof CadInsert) {   // 【追加 0.872】中身の無い複合図形の配置は、今までどおり足さない
          const blk = ownEntry(blocks, ent.blockName());
          if (!blk || blk.entities().length === 0) continue;
        }
        entities.push(ent);
        for (const x of attached.get(id) || []) entities.push(x);
      }
    }
    for (const e of extraEntities) entities.push(e);   // 【修正 0.506】push(...配列) は要素が十数万を超えると止まる
    return entities;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.575】ラスタ (画像フィーチャ) を探す。名前が $$ATRU$$ か $$ATRF$$ の作図グループのうち、折線を持つもの。
  // 実装規約 1-9 (2): ラスタを表示できないときは存在範囲の矩形を青い線で描く。
  // ATRF は属性「画像」が SAF にあるので、ここでは印だけ付ける (色を変えるのは SAF を読んだ本体の側: markRasterBlue)
  static tagRasters(blocks: Record<string, CadBlock>): SxfRaster[] {
    const out: SxfRaster[] = [];
    for (const name of Object.keys(blocks)) {
      // 【追加 0.1099】SXF Ver.2.0 の画像の作図グループ '$$RASTER$$ファイル名' (SXF 技術者リファレンスブック 3.5.4「画像」。MIT の SXF 読み取り (zumen) と同じ読み方)
      const v2 = /^\$\$RASTER\$\$(.+)$/.exec(/\\X/.test(name) ? p21DecodeStepString(name) : name);
      const a = v2 ? { kind: 'RASTER', figId: '', name: '', attr: '画像', value: v2[1] } : SxfFeatureParser.parseAttrName(name);
      if (!a || a.kind === 'ATRS' || (a.kind === 'ATRU' && a.attr !== '画像')) continue;
      const frame = blocks[name].entities().find(e => e instanceof CadPolyline && e.vertices().length >= 4);
      if (!frame) continue;
      frame.properties().rasterIdx = out.length;
      const file = a.kind === 'ATRF' ? null : a.value;
      if (file) markRasterBlue(frame.properties());
      out.push({ figId: a.figId, name: a.name, file });
    }
    return out;
  }
  // 属性付加機構の名前を分ける (附属書 属性付加機構編 2-4)。【変更 0.579】欄の数の決まりを見る:
  //   ATRF: 図形識別番号 [$$属性ファイル名]
  //   ATRU: 図形識別番号 [$$図形名称 [$$属性名 [$$属性値 [$$属性タイプ [$$単位]]]]]。後ろからしか省略できない (途中は空にできない)
  //   ATRS: 図形識別番号 $$属性名 [$$属性タイプ [$$単位]]
  // 決まりに合わないものは属性の名前と見ない (null)
  static parseAttrName(raw: string): SxfAttrName | null {
    const s = /\\X/.test(raw) ? p21DecodeStepString(raw) : raw;
    const p = s.split('$$');
    if (p[0] !== '' || !/^ATR[UFS]$/.test(p[1] || '')) return null;
    const f = p.slice(2);
    const max = p[1] === 'ATRU' ? 6 : (p[1] === 'ATRF' ? 2 : 4);
    if (!f.length || f.length > max || f.some(v => v === '') || (p[1] === 'ATRS' && f.length < 2)) return null;
    const base = { kind: p[1] as SxfAttrName['kind'], figId: f[0], name: '', attr: '', value: '', type: '', unit: '', saf: '' };
    if (p[1] === 'ATRF') base.saf = f[1] || '';
    else if (p[1] === 'ATRU') { base.name = f[1] || ''; base.attr = f[2] || ''; base.value = f[3] || ''; base.type = f[4] || ''; base.unit = f[5] || ''; }
    else { base.attr = f[1]; base.type = f[2] || ''; base.unit = f[3] || ''; }
    return base;
  }
  // -------------------------------------------------------------------------------------------------
  // 孤立ブロック(どのsfig_locate_featureからも参照されないsfig_org_feature)の
  // 中身を、用紙範囲から大きく外れない場合に限って直接エンティティへ取り込む。
  static appendOrphanBlocks(entities: CadEntity[], blocks: Record<string, CadBlock>, locatedBlockNames: Set<string>, sheetWidth: number, sheetHeight: number) {
    const hasSheet = sheetWidth > 0 && sheetHeight > 0;
    const marginX = hasSheet ? sheetWidth : 0;
    const marginY = hasSheet ? sheetHeight : 0;
    for (const blockName in blocks) {
      if (locatedBlockNames.has(blockName)) continue;
      const ents = blocks[blockName].entities();
      if (!ents.length) continue;
      if (hasSheet) {
        let b = null;
        for (const e of ents) {
          const eb = e.bounds();
          if (!Number.isFinite(eb.minX) || !Number.isFinite(eb.minY)) continue;
          b = b ? b.expand(eb) : eb;
        }
        if (b && (b.minX < -marginX || b.minY < -marginY ||
            b.maxX > sheetWidth + marginX || b.maxY > sheetHeight + marginY)) {
          continue; // 用紙から大きく外れる → 座標系が違う可能性が高いので取り込まない
        }
      }
      for (const e of ents) entities.push(e);   // 【修正 0.506】
    }
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 形の図形のフィーチャを CadEntity にする。形でないフィーチャなら null を返す。
   */
  // 【追加 0.974】用紙の大きさ (フィーチャ仕様編 drawing_sheet_feature)。種類 0〜4 は A0〜A4 で、縦横 (0 縦・1 横) から幅と高さが決まる。
  // 幅・高さの値が意味を持つのは種類 9 (自由) のときだけ。0.973 までは種類を見ずに幅・高さの値を使い、A 判で値が 0 のファイルは用紙が無いことになった
  static sheetSize(type: number, orient: number, w: number, h: number): [number, number] {
    const JIS: Record<number, [number, number]> = { 0: [841, 1189], 1: [594, 841], 2: [420, 594], 3: [297, 420], 4: [210, 297] };
    const a = JIS[type];
    if (a) return orient === 0 ? [a[0], a[1]] : [a[1], a[0]];
    return [w > 0 && Number.isFinite(w) ? w : 0, h > 0 && Number.isFinite(h) ? h : 0];
  }
  // 【変更 0.974】文字要素 (文字列・X・Y・高さ・幅・間隔・回転角・スラント角・配置基点・書出し方向の 10 個) を i 番目から読む。
  // 文字フィーチャ (text_string_feature の 3 番目から) と、寸法・引出線・バルーンの文字 (後ろの 10 個) で同じものを使う。
  // 0.973 までは寸法の文字が高さと回転角しか読まず、配置基点 (中央・右寄せ)・幅・間隔を捨て、引出線・バルーンの文字は左下に置いていた
  static textAt(ps: string[], i: number, layer: number, color: number, font: number, layerNames: SxfLookup, userColors: SxfLookup): CadText | null {
    return SxfFeatureParser.textOf(new SxfStrArgs(ps), i, layer, color, font, layerNames, userColors);
  }
  // 【変更 0.9691】引数の読み方 A (SxfArgs) で読む。前の道は引数の文字 (SxfStrArgs)、SFC の部品の道は部品が読んだ数 (SfcNumArgs) で、同じ値になる。
  //   0.9681 までは textAt が引数の文字の並び ps を直に読んでいた (中身は同じ)
  static textOf(A: SxfArgs, i: number, layer: number, color: number, font: number, layerNames: SxfLookup, userColors: SxfLookup): CadText | null {
    if (A.n < i + 7) return null;
    {
      const str = SxfFeatureParser.unquote(A.S(i));
      if (!str) return null;
      const x = A.D(i + 1);
      const y = A.D(i + 2);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const angleDeg = A.n > i + 6 ? A.D(i + 6) || 0 : 0;
      // 【修正 0.103】text_string_feature のパラメータは
      //   [0]レイヤ [1]色 [2]フォント [3]文字列 [4]X [5]Y [6]文字高
      //   [7]文字列長 [8]文字間隔 [9]回転角 [10]スラント角
      //   [11]配置基点 [12]文字書出し方向
      // であるのに、[7][11][12] を全く読んでいなかった。とくに配置基点は
      // 常に「左下」として扱われていたため、図面枠の表題欄のように
      // 中央・右寄せで配置された文字(「○○○○」等)が
      // 文字幅のぶん右にずれてセル外へはみ出していた。
      // 配置基点(SXF): 1=左下 2=中下 3=右下 / 4=左中 5=中中 6=右中 / 7=左上 8=中上 9=右上
      // CadText(DXF準拠): ha 0=左 1=中央 2=右 / va 0=ベースライン 1=下 2=中央 3=上
      const bPnt = A.n > i + 8 ? A.I(i + 8) : 1;
      const bIdx = (bPnt >= 1 && bPnt <= 9) ? bPnt : 1;
      const ha = (bIdx - 1) % 3; // 0=左 1=中 2=右
      const va = [1, 2, 3][Math.floor((bIdx - 1) / 3)]; // 1=下 2=中 3=上
      const dPnt = A.n > i + 9 ? A.I(i + 9) : 1;
      // 【修正 0.103】文字書出し方向が縦書き(2)のとき、[6]と[7]の意味が入れ替わり
      // [6]=文字列長(縦方向の全長)・[7]=文字高 になる。実データで確認:
      //   C0PL002Z.SFC #49250 'ゲートボール場'(7文字) → [6]=22.7416 [7]=3.2488
      //   (22.7416 = 7 × 3.2488)
      // 従来は常に[6]を文字高として読んでいたため、地名注記が文字数倍
      // (この例で7倍)の巨大な文字として横書きで描かれていた。
      const p6 = A.D(i + 3);
      const p7 = A.D(i + 4);
      const isVert = (dPnt === 2);
      const h = isVert ? p7 : p6;
      const fitLen = isVert ? p6 : p7;
      const t = new CadText(new Point2D(x, y), h, str, angleDeg, 1.0, '', ha, va, new Point2D(x, y), isVert,
        SxfConstants.propsForEntity(layer, color, 1, 1, layerNames, userColors));
      // 文字列長(図面上で占めるべき長さ[mm])を保持し、描画側で等幅組版に使う。
      if (Number.isFinite(fitLen) && fitLen > 0) t.fitW = fitLen;
      t.literal = true;   // 【追加 0.475】書式の除去をしない (SXF・JWW の文字)
      // 文字間隔([8])。「元設計図」のように字間を空けた表題文字で必要。
      const fitSp = A.n > i + 5 ? A.D(i + 5) : 0;
      if (Number.isFinite(fitSp) && fitSp !== 0) t.fitSp = fitSp;
      // 【追加 0.974】スラント角 (度。0 が垂直で、反時計回りが負 = 右へ傾くのが正)。0.973 までは読まず、斜体の文字がまっすぐ出た
      const slant = A.n > i + 7 ? A.D(i + 7) : 0;
      if (Number.isFinite(slant) && Math.abs(slant) > 1e-9 && Math.abs(slant) < 90) t.oblique = slant;
      // 【追加 0.974】文字フォント (text_font_feature の定義の順に 1 から)。名前を持たせる (描くときは今までどおり MS ゴシック。実装規約 1-3 (1))
      const fn = SxfFeatureParser.fontNames[font - 1];
      if (fn) t.style = fn;
      // 【追加 0.974】図面確認: 縦書きフォント (@ で始まる) の横書き・JIS X 0208 に無い文字
      if (fn && fn.startsWith('@') && !isVert) SxfFeatureParser.facts.vertHoriz++;
      if (SxfCheck.nonJis(str)) SxfFeatureParser.facts.nonJis++;
      return t;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.974】表記要素を、仕様の並びどおりに読んで図形の組にする (SXF Ver.3.1 フィーチャ仕様編)。該当しないフィーチャは null。
  //   linear_dim_feature    レイヤ, 色, 線種, 線幅, 寸法線 (x1, y1, x2, y2), 補助線 1 の有無, (基点 x0, y0, 始点 x1, y1, 終点 x2, y2), 補助線 2 の有無, (同じ 6 個),
  //                         矢印 1 (種類, 内外, x, y, 倍率), 矢印 2 (同じ 5 個), 文字の有無, フォント, 文字要素 10 個
  //   curve_dim_feature・angular_dim_feature  … 寸法線が円弧 (中心 x, y, 半径, 始角, 終角)。ほかは直線寸法と同じ
  //   radius_dim_feature    … 寸法線 (x1, y1, x2, y2), 矢印 1 つ, 文字の有無, フォント, 文字要素
  //   diameter_dim_feature  … 寸法線 (x1, y1, x2, y2), 矢印 2 つ, 文字の有無, フォント, 文字要素
  //   label_feature         レイヤ, 色, 線種, 線幅, 頂点数, (X 座標), (Y 座標), 矢印の種類, 矢印の倍率, 文字の有無, フォント, 文字要素
  //   balloon_feature       … 頂点の後ろに円 (中心 x, y, 半径)。ほかは引出線と同じ
  // 0.973 までは、角度寸法を 1 つずれた位置 (中心 = 5・6 番目) で読み、半径・直径寸法の中心と半径も別の値を読んでいた。補助線は基点から引いていて
  // (仕様: 始点から終点まで)、矢印は描かず (描く側が寸法の向きから推した小さな矢じりだけ)、引出線・バルーンの矢印・文字の配置基点・回転角は読まなかった。
  // 点マーカは種類と大きさを読まず、どれも点だった。弧長寸法 (curve_dim)・クロソイド・既定義シンボルは読まなかった
  static parseAnnotation(name: string, ps: string[], layerNames: SxfLookup, userColors: SxfLookup): CadEntity[] | null {
    const n = name.toLowerCase();
    const I = (k: number) => SxfFeatureParser.parseInt(ps[k]);
    const D = (k: number) => SxfFeatureParser.parseDouble(ps[k]);
    const P = (k: number) => new Point2D(D(k), D(k + 1));
    const ok = (p: Point2D) => Number.isFinite(p.x) && Number.isFinite(p.y);
    const props = () => SxfConstants.propsForEntity(I(0), I(1), I(2), I(3), layerNames, userColors);
    // 文字要素は後ろの 10 個。その前がフォント、さらに前が文字の有無
    // 【変更 0.4171】寸法値の有無 (flg) の位置 kf をフィーチャごとに決めて読む。0.4170 までは後ろから数えていたので、仕様に無い「文字の引数を省いた」記述
    //   (zumen の試験の図面の直径寸法・引出線) で矢印の数を文字と読み、「1」などが出た。文字はその後ろのフォント・文字列・… の 11 個
    const tail = (out: CadEntity[], kf: number) => {
      const i = kf + 2;
      if (ps.length < kf + 12 || I(kf) === 0) return;
      const t = SxfFeatureParser.textAt(ps, i, I(0), I(1), I(kf + 1), layerNames, userColors);
      if (t) out.push(t);
    };
    // 矢印 (種類, 内外, x, y, 倍率) を k 番目から。内外が 0 (または種類が 0) は矢印なし。
    // 【変更 0.2543】向きは、もう一方の矢印 (other = その矢印の種類の位置) があれば、その点から見た外向き (1)・内向き (2) にする。測る範囲は 2 つの矢印の間で、
    //   寸法線はそれより長いことがある (連続寸法・狭い所の寸法で外に延ばした寸法線)。0.2542 までは寸法線の近いほうの端から決め、そのとき逆向きに描いた
    //   (国土交通省の見本 D1GA003Z で 10 個・D6AS002Z で 4 個。同じ図面の P21 の端末記号の向きと比べた)。矢印が 1 つ (半径寸法など) なら今までどおり
    const arrowAt = (k: number) => {
      const code = I(k), io = I(k + 1);
      if (!(code > 0) || !(io === 1 || io === 2)) return null;
      const at = P(k + 2);
      return ok(at) ? { code, io, at } : null;
    };
    const arrowLine = (out: CadEntity[], k: number, a: Point2D, b: Point2D, other = -1) => {
      const w = arrowAt(k);
      if (!w) return;
      const { code, io, at } = w;
      const o = other >= 0 ? arrowAt(other) : null;
      let ux: number, uy: number;
      if (o && Math.hypot(o.at.x - at.x, o.at.y - at.y) > 1e-9) {
        // 寸法線の向きにそろえる (矢印の点が寸法線から少しずれていても線に沿う)
        let dx = b.x - a.x, dy = b.y - a.y;
        if ((o.at.x - at.x) * dx + (o.at.y - at.y) * dy > 0) { dx = -dx; dy = -dy; }   // もう一方の矢印から離れる向き
        [ux, uy] = io === 2 ? [-dx, -dy] : [dx, dy];
      } else {
        const [e, f] = SxfAnnot.nearEnd(at.x, at.y, a, b);
        [ux, uy] = SxfAnnot.dirAtEnd(e.x, e.y, f.x, f.y, io);
      }
      for (const x of SxfAnnot.arrow(code, at.x, at.y, ux, uy, D(k + 4), props())) out.push(x);
    };
    const arrowArc = (out: CadEntity[], k: number, cx: number, cy: number, r: number, a0: number, a1: number, other = -1) => {
      const w = arrowAt(k);
      if (!w) return;
      const { code, io, at } = w;
      const o = other >= 0 ? arrowAt(other) : null;
      let ang: number, isStart: boolean;
      if (o && Math.hypot(o.at.x - at.x, o.at.y - at.y) > 1e-9) {
        // 反時計回りの寸法線 a0 → a1 の上で、もう一方の矢印より手前 (始まりの側) にあるか
        const t = (q: Point2D) => { const v = (((Math.atan2(q.y - cy, q.x - cx) * 180 / Math.PI - a0) % 360) + 360) % 360; return v > 360 - 1e-6 ? 0 : v; };   // 始角の上の矢印が丸めの誤差で 359.99… にならないように
        isStart = t(at) <= t(o.at);
        ang = Math.atan2(at.y - cy, at.x - cx) * 180 / Math.PI;
      } else {
        const p0 = new Point2D(cx + r * Math.cos(a0 * Math.PI / 180), cy + r * Math.sin(a0 * Math.PI / 180));
        const p1 = new Point2D(cx + r * Math.cos(a1 * Math.PI / 180), cy + r * Math.sin(a1 * Math.PI / 180));
        isStart = Math.hypot(at.x - p0.x, at.y - p0.y) <= Math.hypot(at.x - p1.x, at.y - p1.y);
        ang = isStart ? a0 : a1;
      }
      const [ux, uy] = SxfAnnot.arcEndDir(cx, cy, ang, isStart, io);
      for (const x of SxfAnnot.arrow(code, at.x, at.y, ux, uy, D(k + 4), props())) out.push(x);
    };
    // 補助線 (有無が k 番目、基点・始点・終点が k+1 から)。線は始点から終点まで (基点と始点の間は空ける)
    const extLine = (out: CadEntity[], k: number) => {
      if (I(k) === 0) return;
      const s = P(k + 3), e = P(k + 5);
      if (ok(s) && ok(e) && (s.x !== e.x || s.y !== e.y)) out.push(new CadLine(s, e, props()));
    };
    const verts = (kx: number, ky: number) => {
      const vx = SxfFeatureParser.parseDoubleList(ps[kx]), vy = SxfFeatureParser.parseDoubleList(ps[ky]);
      const out: Point2D[] = [];
      for (let i = 0; i < Math.min(vx.length, vy.length); i++) out.push(new Point2D(vx[i], vy[i]));
      return out;
    };
    if (n === 'linear_dim_feature' && ps.length >= 32) {
      const a = P(4), b = P(6);
      if (!ok(a) || !ok(b)) return null;
      const out: CadEntity[] = [new CadLine(a, b, props())];
      extLine(out, 8); extLine(out, 15);
      arrowLine(out, 22, a, b, 27); arrowLine(out, 27, a, b, 22);
      const nt = out.length;
      tail(out, 32);
      // 【追加 0.7902】寸法の数字と図形の長さを比べるために、測る 2 点 (補助線の基点、無ければ 2 つの矢印の点) の寸法線の向きの間隔を控える
      const t = out[nt];
      if (t instanceof CadText) {
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const ext = I(8) !== 0 && I(15) !== 0, arw = I(22) > 0 && I(27) > 0;
        const p1 = ext ? P(9) : arw ? P(24) : null, p2 = ext ? P(16) : arw ? P(29) : null;
        const len = L > 0 && p1 && p2 && ok(p1) && ok(p2) ? Math.abs(((p2.x - p1.x) * (b.x - a.x) + (p2.y - p1.y) * (b.y - a.y)) / L) : L;
        SxfFeatureParser.facts.dims.push({ len, text: t.text() });
      }
      return out;
    }
    if ((n === 'angular_dim_feature' || n === 'curve_dim_feature') && ps.length >= 33) {
      const cx = D(4), cy = D(5), r = D(6), a0 = D(7), a1 = D(8);
      if (![cx, cy, r, a0, a1].every(isFinite) || !(r > 0)) return null;
      const out: CadEntity[] = [SxfAnnot.arc(cx, cy, r, a0, a1, props())];
      extLine(out, 9); extLine(out, 16);
      arrowArc(out, 23, cx, cy, r, a0, a1, 28); arrowArc(out, 28, cx, cy, r, a0, a1, 23);
      tail(out, 33);
      return out;
    }
    if (n === 'radius_dim_feature' && ps.length >= 13) {
      const a = P(4), b = P(6);
      if (!ok(a) || !ok(b)) return null;
      const out: CadEntity[] = [new CadLine(a, b, props())];
      arrowLine(out, 8, a, b);
      tail(out, 13);
      return out;
    }
    if (n === 'diameter_dim_feature' && ps.length >= 18) {
      const a = P(4), b = P(6);
      if (!ok(a) || !ok(b)) return null;
      const out: CadEntity[] = [new CadLine(a, b, props())];
      arrowLine(out, 8, a, b, 13); arrowLine(out, 13, a, b, 8);
      tail(out, 18);
      return out;
    }
    if ((n === 'label_feature' || n === 'balloon_feature') && ps.length >= 9) {
      const v = verts(5, 6);
      const balloon = n === 'balloon_feature';
      const ka = balloon ? 10 : 7;   // 矢印の種類の位置
      const out: CadEntity[] = [];
      if (v.length >= 2) out.push(new CadPolyline(v.map(q => new CadPolyline.Vertex(q)), false, props()));
      if (balloon && ps.length >= 10) {
        const c = P(7), r = D(9);
        if (ok(c) && r > 0) out.push(new CadCircle(c, r, props()));
      }
      // 矢印は始点 (1 つ目の頂点) に、2 つ目の頂点から見て外向き
      const code = I(ka);
      if (v.length >= 2 && code > 0) for (const x of SxfAnnot.arrow(code, v[0].x, v[0].y, v[0].x - v[1].x, v[0].y - v[1].y, D(ka + 1), props())) out.push(x);
      tail(out, balloon ? 12 : 9);
      return out.length ? out : null;
    }
    if (n === 'point_marker_feature' && ps.length >= 4) {
      // レイヤ・色・x・y・記号の番号・回転の角度・倍率
      const pr = SxfConstants.propsForEntity(I(0), I(1), 1, 1, layerNames, userColors);
      const out = SxfAnnot.marker(ps.length > 4 ? I(4) : 3, D(2), D(3), ps.length > 5 ? D(5) : 0, ps.length > 6 ? D(6) : 1, pr);
      return out.length ? out : null;
    }
    if (n === 'clothoid_feature' && ps.length >= 11) {
      const c = SxfAnnot.clothoid(D(4), D(5), D(6), I(7), D(8), D(9), D(10), props());
      return c ? [c] : null;
    }
    if (n === 'externally_defined_symbol_feature' && ps.length >= 8) {
      // layer, color_flag, color, name, x, y, angle, scale。形を持たないので、名前を中央に小さな文字で置く (実装規約 1-10 (1))
      const x = D(4), y = D(5);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const color = I(1) === 1 ? I(2) : 1;
      return [SxfFeatureParser.symbolNameText(SxfFeatureParser.unquote(ps[3]), x, y, SxfConstants.propsForEntity(I(0), color, 1, 1, layerNames, userColors))];
    }
    return null;
  }
  // 【追加 0.4171】つながった 3 次ベジェ曲線 (制御点 3n+1 個) を B スプライン (両端 4 重・つなぎ目 3 重のノット) にする。3n+1 個でないものは制御点を結ぶ。
  //   SFC の spline_feature と P21 の BEZIER_CURVE・B_SPLINE_CURVE (SXF のレベル 1・2 はベジェだけ。AP202 サブセット編 1-3) で使う
  static bezierSpline(ctrlPts: Point2D[], props: EntityProperties) {
    const m = (ctrlPts.length - 1) / 3;
    const knots: number[] = [];
    if (ctrlPts.length >= 4 && Number.isInteger(m)) {
      knots.push(0, 0, 0, 0);
      for (let k = 1; k < m; k++) knots.push(k, k, k);
      knots.push(m, m, m, m);
    }
    return new CadSpline(3, 0, knots, ctrlPts, [], props);
  }
  /** 【追加 0.4171】同じ曲線を折れ線の点に (P21 の複合曲線・塗りの外形のため)。区間ごとに 16 に分ける */
  static bezierPoints(c: Point2D[]): Point2D[] {
    const m = (c.length - 1) / 3;
    if (c.length < 4 || !Number.isInteger(m)) return c.slice();
    const out: Point2D[] = [c[0]];
    for (let k = 0; k < m; k++) {
      const [p0, p1, p2, p3] = c.slice(3 * k, 3 * k + 4);
      for (let i = 1; i <= 16; i++) {
        const t = i / 16, u = 1 - t, a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
        out.push(new Point2D(a * p0.x + b * p1.x + d * p2.x + e * p3.x, a * p0.y + b * p1.y + d * p2.y + e * p3.y));
      }
    }
    return out;
  }
  // 【変更 0.4171】形の分からない既定義シンボル (外部定義) は、名前を中央に小さな文字で置く (実装規約 1-10 (1))。SFC と P21 (EXTERNALLY_DEFINED_SYMBOL) で使う
  static symbolNameText(name: string, x: number, y: number, props: EntityProperties) {
    const t = new CadText(new Point2D(x, y), SXF_SYMBOL_TEXT_MM, name || '?', 0, 1.0, '', 1, 2, new Point2D(x, y), false,
      // 【変更 0.977】用紙の上の大きさ (1 mm) で置く (矢印と同じ fixAt)。0.976 はモデルの 1 で、1/100 の部分図では 0.01 mm になって見えず、
      // 図面確認でファイルにない「小さすぎる文字」として数えた
      sxfFixedProps(props, x, y));
    t.literal = true;
    return t;
  }
  // 線・円・円弧・折線・スプライン・点などの幾何のフィーチャを、図形にする
  static parseGeometricFeature(name: string, ps: string[], layerNames: SxfLookup, userColors: SxfLookup) {
    return SxfFeatureParser.geometricOf(name.toLowerCase(), new SxfStrArgs(ps), layerNames, userColors);
  }
  // 【変更 0.9691】引数の読み方 A で読む (textOf と同じ)。n は小文字にした名前。0.9681 までは parseGeometricFeature が引数の文字を直に読んでいた (中身は同じ)
  static geometricOf(n: string, A: SxfArgs, layerNames: SxfLookup, userColors: SxfLookup) {
    // 【変更 0.1671】線・円などの先頭 4 つ (レイヤ・色・線種・線幅) から属性を作る。0.1670 までは同じ 5 行が 7 つの図形にあった。
    // 作るのは今までと同じく図形を返すときだけ (点の無い折線・スプラインでは作らない)
    const props = () => SxfConstants.propsForEntity(A.I(0), A.I(1),
      A.I(2), A.I(3), layerNames, userColors);
    if (n === 'line_feature' && A.n >= 8) {
      const x0 = A.D(4);
      const y0 = A.D(5);
      const x1 = A.D(6);
      const y1 = A.D(7);
      return new CadLine(new Point2D(x0, y0), new Point2D(x1, y1),
        props());
    }
    if (n === 'polyline_feature' && A.n >= 7) {
      const vx = A.DL(5);
      const vy = A.DL(6);
      const vertices = [];
      for (let i = 0; i < Math.min(vx.length, vy.length); i++) {
        vertices.push(new CadPolyline.Vertex(new Point2D(vx[i], vy[i])));
      }
      if (vertices.length) return new CadPolyline(vertices, false,
        props());
    }
    if (n === 'circle_feature' && A.n >= 7) {
      const cx = A.D(4);
      const cy = A.D(5);
      const r = A.D(6);
      return new CadCircle(new Point2D(cx, cy), r,
        props());
    }
    if (n === 'arc_feature' && A.n >= 10) {
      const cx = A.D(4);
      const cy = A.D(5);
      const r = A.D(6);
      // 【訂正】以前「ps[7]はmathacadが読んでいないので無視すべき」と判断したが、
      // 実データ(SFC/P21)で検証した結果、ps[7]は実在する方向フラグだった:
      // ps[7]='0'は154件全てが自然に180°以下のスイープ、ps[7]='1'は17件中13件が
      // 自然には180°超のスイープになり、それらは全て補角を取るのが正しい(ドア開き等の
      // 小さい弧のペアと一致)。mathacad(Java)側はこの読み取りが欠落しているが、
      // 実際の見た目を優先し、ps[7]==='1'の場合は開始・終了角を入れ替えて掃引方向を反転する。
      // 【修正 v0.89】以前は開始角と終了角を入れ替えて掃引方向を反転させていたが、
      // それでは円弧の始点・終点が逆になり、複合曲線(composite_curve)の連結や
      // 破線位相の連続判定が壊れる。CadArc は isClockwise を持つので、
      // 角度はそのままに方向フラグで表現する(描画結果は同一)。
      const dir = A.I(7);
      const sa = A.D(8);
      const ea = A.D(9);
      return new CadArc(new Point2D(cx, cy), r, sa, ea,
        props(), dir === 1);
    }
    if (n === 'text_string_feature' && A.n >= 10) {
      return SxfFeatureParser.textOf(A, 3, A.I(0), A.I(1), A.I(2), layerNames, userColors);
    }
    // 【欠落補完】mathacadのSxfFeatureParser.javaにあるspline_featureがここに存在せず、
    // SFC/SXFファイルのスプラインが常に無視されていた。knotsは空のまま渡す
    // (SplineEvaluatorのフォールバックにより制御点を直線で結ぶ挙動がmathacadの実際の処理)。【変更 0.816】3n+1 個ならベジェのノットを付ける (下)
    if (n === 'spline_feature' && A.n >= 8) {
      const vx = A.DL(6);
      const vy = A.DL(7);
      const ctrlPts = [];
      for (let i = 0; i < Math.min(vx.length, vy.length); i++) ctrlPts.push(new Point2D(vx[i], vy[i]));
      if (ctrlPts.length) {
        // 【変更 0.816】制御点が 3n+1 個なら、つながった 3 次ベジェ曲線 (SXF Ver.3.1 フィーチャ仕様編の spline_feature) として、
        // 同じ形の B スプラインのノット (両端は 4 重、つなぎ目は 3 重) を付ける。0.766 までは空のノットで、制御点を結ぶ折線になり、
        // 曲線に乗らない制御点を線が通った (0.740 のレビューの SXF ベジェ曲線の折線化)。3n+1 個でないものは今までどおり制御点を結ぶ
        return SxfFeatureParser.bezierSpline(ctrlPts, props());   // 【変更 0.4171】P21 の BEZIER_CURVE と同じ部品
      }
    }
    // 【欠落補完 v0.89】以下 ellipse / ellipse_arc / radius / diameter / angular /
    // leader / label は mathacad(SxfFeatureParser.java)には存在するのに
    // SFC経路のJS実装にだけ無く、SFCファイルでは楕円・半径/直径寸法・角度寸法・
    // 引出線が丸ごと欠落していた(P21経路にはあり、同じデータでも形式で結果が
    // 変わってしまっていた)。mathacadのパラメータ位置に合わせて移植する。
    if (n === 'ellipse_feature' && A.n >= 9) {
      const cx = A.D(4);
      const cy = A.D(5);
      const rx = A.D(6);
      const ry = A.D(7);
      const rot = A.D(8) * Math.PI / 180;
      return new CadEllipse(new Point2D(cx, cy),
        new Point2D(rx * Math.cos(rot), rx * Math.sin(rot)),
        rx > 0 ? ry / rx : 1.0, 0, 2 * Math.PI,
        props());
    }
    if (n === 'ellipse_arc_feature' && A.n >= 12) {
      const cx = A.D(4);
      const cy = A.D(5);
      const rx = A.D(6);
      const ry = A.D(7);
      const rot = A.D(9) * Math.PI / 180;
      let sp = A.D(10) * Math.PI / 180;
      let ep = A.D(11) * Math.PI / 180;
      // 【修正 0.769】8 番目は向き (0 反時計回り・1 時計回り。円弧の ps[7] と同じ)。時計回りの始角→終角は、反時計回りの終角→始角と同じ弧。
      // 0.766 までは向きを読まず、時計回りの弧を反対側 (補区間) の弧として描いた (0.723 のレビューの SXF 楕円弧方向)
      if (A.I(8) === 1) { const t = sp; sp = ep; ep = t; }
      return new CadEllipse(new Point2D(cx, cy),
        new Point2D(rx * Math.cos(rot), rx * Math.sin(rot)),
        rx > 0 ? ry / rx : 1.0, sp, ep,
        props());
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1671】p21-text の p21StripQuotes と同じ中身の写しだった
  static stripQuotes(s: string) { return p21StripQuotes(s); }
  // -------------------------------------------------------------------------------------------------
  static parseInt(s: string) {
    return parseInt(SxfFeatureParser.stripQuotes(s));
  }
  // -------------------------------------------------------------------------------------------------
  static parseDouble(s: string) {
    return parseFloat(SxfFeatureParser.stripQuotes(s));
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 引用符を外し、STEP のエスケープを戻す。
   * 文字の中身に使う (数の引数には使わない)。
   */
  static unquote(s: string) { return p21Unquote(s, false, true); }   // 【変更 0.1671】p21-text の p21Unquote (iso なし)【変更 0.2321】\\ を \ に戻す (bs)
  // -------------------------------------------------------------------------------------------------
  /**
   * STEP (ISO 10303-21) の文字列のエスケープを戻す:
   * - \X2\XXXX\X0\ → UTF-16 の 16 進 (4 桁で 1 単位)
   * - \X\XX → ISO 8859-1 の 1 バイト
   * - '' → ' (STEP の引用符の重ね)
   */
  // 【変更 0.475】中身は P21 と同じもの (03-p21-text の p21DecodeStepString) を使う。0.474 までは別に持っていて、0.185 で
  // P21 側だけ直した不具合 (\X2\ の中が 16 進でないと例外になり、その文字が丸ごと消える) が SFC 側に残っていた
  static decodeStepString(s: string) { return p21DecodeStepString(s); }
  // -------------------------------------------------------------------------------------------------
  static parseDoubleList(s: string) {
    s = SxfFeatureParser.stripQuotes(s.trim());
    if (s.startsWith('(')) s = s.slice(1);
    if (s.endsWith(')')) s = s.slice(0, -1);
    return s.split(',').map(p => parseFloat(p.trim())).filter(v => !Number.isNaN(v));
  }
  // -------------------------------------------------------------------------------------------------
  static parseIntList(s: string) {
    s = SxfFeatureParser.stripQuotes(s.trim());
    if (s.startsWith('(')) s = s.slice(1);
    if (s.endsWith(')')) s = s.slice(0, -1);
    const result = [];
    for (let part of s.split(',')) {
      part = part.trim();
      if (part) {
        if (part.startsWith('#')) part = part.slice(1);
        result.push(parseInt(part));
      }
    }
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  static resolveLayerCode(layerStr: string, layerNames: Record<string, string>) {
    const n = parseInt(layerStr);
    if (!Number.isNaN(n)) return n;
    for (const code in layerNames) {
      if (layerNames[code] === layerStr) return parseInt(code);
    }
    return 0;
  }
  // 【追加 0.858】複合曲線の構成要素 1 つを点の列にする (曲線でなければ null)
  static curvePoints(e: CadEntity | undefined): Point2D[] | null {
    if (!e) return null;
    const vs: SxfVertex[] = [];
    if (e instanceof CadPolyline) return e.vertices().map((v: SxfVertex) => v.point);
    if (e instanceof CadLine) return [e.start(), e.end()];
    if (e instanceof CadArc) SxfFeatureParser.appendArcVertices(vs, e);
    else if (e instanceof CadCircle) SxfFeatureParser.appendCircleVertices(vs, e);
    else if (e instanceof CadEllipse) SxfFeatureParser.appendEllipseVertices(vs, e);
    else if (e instanceof CadSpline) return e.controlPoints().length >= 2 ? e.controlPoints() : null;
    else return null;
    return vs.map(v => v.point);
  }
  // 【追加 0.858】同じ点か (SFC の数は小数 6 桁。大きな座標でも桁落ちで外さないよう、大きさに合わせた幅で見る)
  static samePt(a: Point2D, b: Point2D) {
    const eps = Math.max(1e-6, 1e-9 * Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y)));
    return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
  }
  // 【追加 0.858】曲線の点の列を、端点でつないで 1 本にする。SFC の複合曲線の要素は、向きがそろっているとは限らない
  // (実物: 半円の円弧と、その両端を結ぶ折線が、どちらも同じ端から始まる)。つながる向きに裏返して足す
  static joinCurves(list: Point2D[][]): Point2D[] {
    const out: Point2D[] = [];
    list.forEach((pts, k) => {
      let p = pts;
      if (out.length) {
        const last = out[out.length - 1];
        if (!SxfFeatureParser.samePt(p[0], last) && SxfFeatureParser.samePt(p[p.length - 1], last)) p = p.toReversed();
        else if (k === 1 && !SxfFeatureParser.samePt(p[0], last) && (SxfFeatureParser.samePt(p[0], out[0]) || SxfFeatureParser.samePt(p[p.length - 1], out[0]))) {
          out.reverse();   // 1 本目の向きが逆だった
          if (!SxfFeatureParser.samePt(p[0], out[out.length - 1])) p = p.toReversed();
        }
      }
      for (let i = 0; i < p.length; i++) {
        if (i === 0 && out.length && SxfFeatureParser.samePt(p[0], out[out.length - 1])) continue;
        out.push(p[i]);
      }
    });
    return out;
  }
  // ---- 複合曲線の頂点を足す手伝い ----
  // -------------------------------------------------------------------------------------------------
  static appendVertex(allVertices: SxfVertex[], pt: Point2D) {
    if (allVertices.length === 0) {
      allVertices.push(new CadPolyline.Vertex(pt));
    } else {
      const last = allVertices[allVertices.length - 1].point;
      if (Math.abs(pt.x - last.x) > 0.001 || Math.abs(pt.y - last.y) > 0.001) {
        allVertices.push(new CadPolyline.Vertex(pt));
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  static appendVertices(allVertices: SxfVertex[], newVerts: SxfVertex[]) {
    if (newVerts.length === 0) return;
    if (allVertices.length === 0) {
      for (const v of newVerts) allVertices.push(v);   // 【修正 0.857】push(...配列) は頂点が十数万を超えると RangeError (0.802 のレビューの C11)
    } else {
      const first = newVerts[0].point;
      const last = allVertices[allVertices.length - 1].point;
      const startIdx = (Math.abs(first.x - last.x) < 0.001 && Math.abs(first.y - last.y) < 0.001) ? 1 : 0;
      for (let i = startIdx; i < newVerts.length; i++) allVertices.push(newVerts[i]);   // 【修正 0.857】同上
    }
  }
  // -------------------------------------------------------------------------------------------------
  static appendArcVertices(allVertices: SxfVertex[], arc: CadArc) {
    const sa0 = arc.startAngle() * Math.PI / 180;
    let ea = arc.endAngle() * Math.PI / 180;
    // 【修正 v0.89】時計回り円弧(isCw)を考慮していなかったため、複合曲線に
    // 取り込むと本来と逆側(補角)の弧が展開されていた。
    if (arc.isCw) {
      if (ea >= sa0) ea -= 2 * Math.PI;
    } else {
      if (ea <= sa0) ea += 2 * Math.PI;
    }
    const step = (ea - sa0) / SxfFeatureParser.ARC_SEGMENTS;
    for (let j = 0; j <= SxfFeatureParser.ARC_SEGMENTS; j++) {
      const a = sa0 + step * j;
      SxfFeatureParser.appendVertex(allVertices, new Point2D(
        arc.center().x + arc.radius() * Math.cos(a),
        arc.center().y + arc.radius() * Math.sin(a)
      ));
    }
  }
  // -------------------------------------------------------------------------------------------------
  static appendCircleVertices(allVertices: SxfVertex[], circle: CadCircle) {
    const step = 2 * Math.PI / SxfFeatureParser.ARC_SEGMENTS;
    for (let j = 0; j <= SxfFeatureParser.ARC_SEGMENTS; j++) {
      const a = step * j;
      SxfFeatureParser.appendVertex(allVertices, new Point2D(
        circle.center().x + circle.radius() * Math.cos(a),
        circle.center().y + circle.radius() * Math.sin(a)
      ));
    }
  }
  // -------------------------------------------------------------------------------------------------
  static appendEllipseVertices(allVertices: SxfVertex[], ellipse: CadEllipse) {
    let sa = ellipse.startParam(),
      ea = ellipse.endParam();
    if (ea <= sa) ea += 2 * Math.PI;
    const step = (ea - sa) / SxfFeatureParser.ARC_SEGMENTS;
    const cx = ellipse.center().x,
      cy = ellipse.center().y;
    const me = ellipse.majorAxisEndpoint();
    const rx = Math.sqrt(me.x * me.x + me.y * me.y);
    const ry = rx * ellipse.minorRatio();
    const rot = Math.atan2(me.y, me.x);
    const cosR = Math.cos(rot),
      sinR = Math.sin(rot);
    for (let j = 0; j <= SxfFeatureParser.ARC_SEGMENTS; j++) {
      const a = sa + step * j;
      const ex = rx * Math.cos(a),
        ey = ry * Math.sin(a);
      SxfFeatureParser.appendVertex(allVertices, new Point2D(cx + ex * cosR - ey * sinR, cy + ex * sinR + ey * cosR));
    }
  }
}

/** 【追加 0.9692】0.9691 の P21Reader.parseInstances (sxfCut の mode 1) と、その convert (P21Reader.parse のフィーチャの形の道) */
export function refP21Features(text: string): SxfFeature[] {
  const instances = new Map<number, SxfFeature>();
  const dataStart = text.indexOf('DATA;');
  if (dataStart < 0) throw new Error('DATA なし');
  const fromComment = new Map<number, SxfFeature>(), plain = new Map<number, SxfFeature>();
  sxfCut(text.substring(dataStart + 5), 1, {
    inst: (id, name, params, comment) => {
      if (comment) fromComment.set(id, { id, name, params });
      else if (!plain.has(id)) plain.set(id, { id, name, params });
    },
  });
  for (const [id, v] of plain) instances.set(id, v);
  for (const [id, v] of fromComment) instances.set(id, v);
  return Array.from(instances.values());
}
