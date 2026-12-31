import { p21Duplicates, sfcDuplicates } from './dup';
import { FormatError } from '../../common/errors';   // 【追加 0.567】
import { Bounds2D, CadBlock, CadColor, CadDocument, CadHatch, CadLayer, CadText, PaperLayout, Point2D } from '../common/model';
import type { CadEntity } from '../common/model';
import { DocumentPostProcessor } from '../common/post-process';
import { SxfFeatureParser, sxfFeatDoc, sxfFeatOut, sxfNoteCut } from './sfc';   // 【変更 0.9601】sxfNoteCut【変更 0.10971】sxfFeatDoc【変更 0.10972】sxfFeatOut
import { SxfConstants } from './constants';   // 【変更 0.446】0.445 までは 02-sxf から
import { p21DecodeStepString, p21ParamList, p21StripQuotes, p21Unquote, sxfCut } from './p21-text';   // 【変更 0.1671】p21ParamList
import { takeF64, takeResult } from '../../common/wasm/kernels';   // 【追加 0.10972】
import { SxfCheck } from './check';   // 【追加 0.1096】
import { SXF_TILE_MAX, SXF_TILE_SEGS } from './hatch';   // 【変更 0.10972】タイルの限り (0.10971 までは SxfHatchParser・SxfAnnot も)
// 【削除 0.10972】isNameHead・isNameChar・hashRefs (AP202 の複合インスタンスと並べ直しの読み) は部品 (rust/kernels) に移した
// =================================================================================================
// ====== P21 (STEP) 解析エンジン (SFCとは完全に独立) ======
/* STEP (P21) のインスタンス 1 つ (#id = NAME(params);)。【追加 0.316】型 */
export interface P21Instance { id: number; name: string; params: string[]; }

/*
 * SXF の決まりで書いた P21 (ISO 10303-21 / STEP) のファイルを読む。
 * <p>
 * P21 は、SXF が CAD のデータのやり取りに使う STEP の物理ファイルの形式。
 * 図形は DATA の節の STEP のインスタンスとして書き、SXF のコメントの組で
 * 包む (SFC と同じ) か、STEP のインスタンスのまま置く (AP202 の形)。
 * <p>
 * SXF の決まりは DRAWING_SHEET_FEATURE・LINE_FEATURE などの種類を決めていて、
 * それぞれを CadEntity の種類に当てる。参照 (#NNN) は、全部のインスタンスの
 * 表から引く。
 * <p>
 * 参照: ISO 10303-21 (STEP の物理ファイルの形式)、SXF Ver.3.1 の仕様書
 */
export class P21Reader { // mathacad/reader/p21/P21Reader.java
  // -------------------------------------------------------------------------------------------------
  static async parse(buffer: ArrayBuffer, _fileName: string | null) {
    const text = this.decodeText(buffer);
    sxfNoteCut(text);   // 【追加 0.9601】
    // HEADER の値を取り出す
    const headerVars = this.extractHeaderMetadata(text);
    // Java版 P21Reader.java に準拠したモード判定
    // AP202 の形か、フィーチャの形かを見分ける
    if (text.includes("AP202_mode")) {
      const doc = await P21Ap202Parser.parse(text, headerVars);
      doc._sxfDup = p21Duplicates(text);   // 【追加 0.14571】重複図形は仕様の要素 1 つずつで数える
      return doc;
    } else {
      // 【統一 v0.89】mathacad は SFC も P21(フィーチャーモード)も同一の
      // SxfFeatureParser に委譲している。JS版は SxfFeatureParser と
      // P21FeatureParser の2実装に分裂しており、対応フィーチャーや
      // レイヤ名解決の挙動が形式ごとに食い違っていた。実装を1本化する。
      // 【変更 0.10971】切り分け (注釈のフィーチャと素のインスタンス。素は先の番号を残し、注釈は後のもので上書き) と図面の組み立ては
      //   部品 (rust/kernels/src/cad/sxf/feat.rs、SFC と同じ)。0.10815 までは parseInstances → SxfFeatureParser.convert (tests/unit/ref/sxf-10971/sxf-sfc.ts)
      const dataStart = text.indexOf("DATA;");
      if (dataStart < 0) throw new FormatError("P21 ファイルに DATA の部 (DATA;) がありません");   // 【変更 0.1301】0.1282 までは英語
      const doc = sxfFeatDoc(text.substring(dataStart + 5), 1, headerVars, SxfFeatureParser.headerVersion(text));   // 【変更 0.974】SXF の版 (図面確認)
      const bg = SxfCheck.background(text);   // 【追加 0.2544】
      if (bg && doc._sxfCheck) { doc._sxfCheck.push(bg.note); doc._sxfBg = bg.color; }
      if (text.includes('/*SXF')) doc._sxfDup = sfcDuplicates(text);   // 【追加 0.14571】素のインスタンスだけのものは描く形で数える
      return doc;
    }
  }
  // -------------------------------------------------------------------------------------------------
  static decodeText(buffer: ArrayBuffer) {
    const u8arr = new Uint8Array(buffer);
    if (u8arr.length >= 3 && u8arr[0] === 0xEF && u8arr[1] === 0xBB && u8arr[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(u8arr.subarray(3));
    }
    try {
      const utf8Text = new TextDecoder('utf-8', {
        fatal: true
      }).decode(buffer);
      if (utf8Text.includes('ISO-10303-21') || utf8Text.includes('HEADER')) {
        return utf8Text;
      }
    } catch { /* 【変更 0.2321】UTF-8 でない = Shift_JIS。0.2281 までは読み飛ばしと数え、Shift_JIS の P21 はいつも「読み飛ばし 1」と出ていた */ }
    return new TextDecoder('shift_jis').decode(buffer);
  }
  // -------------------------------------------------------------------------------------------------
  static extractHeaderMetadata(text: string) {
    const vars: Record<string, string> = {};
    const headerStart = text.indexOf("HEADER;");
    const headerEnd = text.indexOf("ENDSEC;", Math.max(0, headerStart));
    if (headerStart < 0 || headerEnd < 0) return vars;
    const header = text.substring(headerStart + 7, headerEnd);
    const fdIdx = header.indexOf("FILE_DESCRIPTION");
    if (fdIdx >= 0) {
      const pStart = header.indexOf('(', fdIdx);
      const pEnd = this.findMatchingParen(header, pStart);
      if (pStart >= 0 && pEnd >= 0) {
        let inner = header.substring(pStart + 1, pEnd).trim();
        const listEnd = inner.indexOf(')');
        if (listEnd >= 0) {
          let desc = inner.substring(0, listEnd + 1).trim();
          if (desc.startsWith("(")) desc = desc.substring(1);
          if (desc.endsWith(")")) desc = desc.substring(0, desc.length - 1);
          vars["$FILE_DESCRIPTION"] = this.unquote(desc);
        }
      }
    }
    const fnIdx = header.indexOf("FILE_NAME");
    if (fnIdx >= 0) {
      const pStart = header.indexOf('(', fnIdx);
      const pEnd = this.findMatchingParen(header, pStart);
      if (pStart >= 0 && pEnd >= 0) {
        const inner = header.substring(pStart + 1, pEnd).trim();
        const params = this.parseParamList(inner);
        if (params.length > 0) vars["$FILE_NAME"] = this.stripQuotes(params[0]);
        if (params.length > 1) vars["$FILE_DATE"] = this.stripQuotes(params[1]);
        if (params.length > 4) vars["$PREPROCESSOR"] = this.stripQuotes(params[4]);
        if (params.length > 5) vars["$ORIGINATING_SYSTEM"] = this.stripQuotes(params[5]);
      }
    }
    const fsIdx = header.indexOf("FILE_SCHEMA");
    if (fsIdx >= 0) {
      const pStart = header.indexOf('(', fsIdx);
      const pEnd = this.findMatchingParen(header, pStart);
      if (pStart >= 0 && pEnd >= 0) {
        let inner = header.substring(pStart + 1, pEnd).trim();
        if (inner.startsWith("(")) inner = inner.substring(1);
        if (inner.endsWith(")")) inner = inner.substring(0, inner.length - 1);
        vars["$FILE_SCHEMA"] = this.stripQuotes(inner);
      }
    }
    return vars;
  }
  // -------------------------------------------------------------------------------------------------
  // 【削除 0.10971】parseInstances (フィーチャの形の切り分け) は部品 (sxf_text.rs の mode 7・sxf_feat.rs) に移した (tests/unit/ref/sxf-10971/sxf-sfc.ts の refP21Instances)
  // -------------------------------------------------------------------------------------------------
  static findMatchingParen(text: string, openPos: number) {
    let depth = 0,
      inString = false;
    for (let i = openPos; i < text.length; i++) {
      const c = text[i];
      if (!inString && c === '/' && i + 1 < text.length && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        if (end >= 0) {
          i = end + 1;
          continue;
        }
      }
      if (c === "'" && i + 1 < text.length && text[i + 1] === "'") {
        i++;
        continue;
      }
      if (c === "'" && !inString) inString = true;
      else if (c === "'" && inString) inString = false;
      else if (!inString) {
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) return i;
        }
      }
    }
    return -1;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1671】中身は p21-text の p21ParamList へ移した (SFC の SfcReader.parseParams と同じ処理が 2 つあった)
  static parseParamList(s: string, sxfQuoting = false): string[] { return p21ParamList(s, sxfQuoting); }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.446】stripQuotes・unquote・decodeStepString の中身は p21-text.ts へ移した (渡す口)
  static stripQuotes(s: string) { return p21StripQuotes(s); }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.1152】P21 の文字は ISO 10303-21 の符号をすべて戻す (\\ → \ など。p21-text の iso)
  static unquote(s: string) { return p21Unquote(s, true); }
  // -------------------------------------------------------------------------------------------------
  static decodeStepString(s: string) { return p21DecodeStepString(s, true); }
}
// =================================================================================================
/*
 * SXF の P21 の AP202 の形 (STEP のインスタンスのまま置いた図形) を読む。
 * 【変更 0.10972】切り分け (rust/kernels の sxf_text の mode 3)・並べ直し・表 (sxf/ap202.rs) に続けて、色・線種・記号・文字の値、表記要素 (STYLED_ITEM) から
 *   図形を作る所 (resolveAp202Geometry・compositePoints)、レイヤの割り当て、部分図の写像 (MAPPED_ITEM)、表題、図面確認の材料も部品
 *   (rust/kernels/src/cad/sxf/ap202/doc.rs) で作る (処理全般の WASM 化の 4 回目の洗い出しの 1 の第 2 段)。ここは部品の結果を物にして、図面の後始末をするだけ。
 *   0.10971 までの TypeScript (表の値・_ap202Entities・_ap202Mapped・readTitle・_ap202Check と、部品が読みきれないときの道 parseAp202Instances・
 *   referencedFirst・_ap202Basics・_ap202StylesAndCurves・_ap202Placed・tileOf など) は tests/unit/ref/sxf-10972/sxf-p21.ts に写し、
 *   結果が同じことを wasm-kernels-10972 で確かめる。部品が 13 桁を超える 16 進の番号も JS の parseInt と同じに読むので、前の道は要らなくなった
 */
export class P21Ap202Parser { // mathacad/reader/p21/P21Reader.java
  static parse(text: string, headerVars: Record<string, any>) {   // P21 を読んで図面にする
    const dataStart = text.indexOf("DATA;");
    if (dataStart < 0) throw new FormatError("P21 ファイルに DATA の部 (DATA;) がありません");   // 【変更 0.1301】0.1282 までは英語
    const { k } = sxfCut(text.substring(dataStart + 5), 3, { inst: () => {}, complexRead: () => {}, complex: () => {} });
    let o: Float64Array, pool: Uint8Array;
    try {
      SxfConstants.resetUserTables();   // 【追加 0.872】この図面のユーザ定義線種
      // 表を作れない (引数の無い様式など) のは、前の TypeScript でも例外になった所
      if (k.sxf_ap202_finish() !== 0) throw new TypeError("Cannot read properties of undefined (reading 'trim')");
      if (k.sxf_ap202_doc(SXF_TILE_MAX, SXF_TILE_SEGS) !== 0) throw new TypeError(new TextDecoder().decode(takeResult(k)));
      o = takeF64(k);
      pool = takeResult(k);
    } finally {
      k.sxf_cut_free();
      k.sxf_store_clear();
    }
    const R = sxfFeatOut(o, pool), S = R.S, ents = R.ents;
    let i = R.at;
    const n = () => o[i++];   // 並びの次の数
    const layers: Record<string, CadLayer> = { "0": CadLayer.defaultLayer() };
    // 【修正 0.872】INVISIBILITY に並ぶレイヤは非表示で作る
    for (let c = n(); c > 0; c--) { const nm = S(o[i]); layers[nm] = new CadLayer(nm, CadColor.byIndex(7), o[i + 1] === 1, true); i += 2; }
    const blocks: Record<string, CadBlock> = {};
    for (let c = n(); c > 0; c--) {
      const nm = S(o[i]), bx = o[i + 1], by = o[i + 2], m = o[i + 3];
      i += 4;
      const list: CadEntity[] = [];
      for (let q = 0; q < m; q++) list.push(ents[o[i++]]);
      blocks[nm] = new CadBlock(nm, new Point2D(bx, by), list);
    }
    const entities: CadEntity[] = [];
    for (let c = n(); c > 0; c--) entities.push(ents[o[i++]]);
    // 【追加 0.1098】部分図・作図グループの名前 ('$$SXF_G_' などを除いたもの) → ブロック (属性付加機構のラスタと SAF の名前を探す)
    const namedBlocks: Record<string, CadBlock> = {};
    for (let c = n(); c > 0; c--) { const sub = S(o[i]), bn = S(o[i + 1]); i += 2; if (!namedBlocks[sub]) namedBlocks[sub] = blocks[bn]; }
    const geoBlocks: string[] = [];   // 【追加 0.7901】測地座標系の部分図 ($$SXF_FG_) のブロック
    for (let c = n(); c > 0; c--) { const bn = S(o[i++]); if (!geoBlocks.includes(bn)) geoBlocks.push(bn); }
    const sheetWidth = o[i], sheetHeight = o[i + 1];
    i += 2;
    const title: Array<[string, string]> = [];   // 【追加 0.578】
    for (let c = n(); c > 0; c--) { title.push([S(o[i]), S(o[i + 1])]); i += 2; }
    const userColors = n(), userFonts: string[] = [], usedWidths: number[] = [];
    for (let c = n(); c > 0; c--) userFonts.push(S(o[i++]));
    for (let c = n(); c > 0; c--) usedWidths.push(o[i++]);
    const nonJis = n();
    for (let c = n(); c > 0; c--) {
      const code = o[i], m = o[i + 1];
      i += 2;
      SxfConstants.userFonts[code] = { name: 'SXF_USER_' + code, pattern: m < 0 ? null! : Array.from(o.subarray(i, i + m)) };
      if (m > 0) i += m;
    }
    if (o[i] !== -1) throw new Error('SXF の部品の並びが合いません');
    DocumentPostProcessor.fillDimensionBlockText(entities, blocks);
    const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities);
    const expanded = [...entities];
    DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
    // 【修正 0.872】寸法の文字の重複除去は呼ばない (SFC と同じ。0.848 のレビュー C3)
    const paperLayouts = [];
    if (sheetWidth > 0 && sheetHeight > 0) {
      const fb = new Bounds2D(0, 0, sheetWidth, sheetHeight);
      paperLayouts.push(new PaperLayout([], fb, fb, [], sheetWidth, sheetHeight, 0));
    }
    const p21Doc = new CadDocument(headerVars, layers, blocks, expanded, paperLayouts, SxfConstants.buildLineTypeMap());
    // 【追加 0.14371】塗りは濃く塗るので、塗りのある図面は塗りを線と字より先に描く (定義の順の並びから塗りを前に出す)
    const solid = (es: CadEntity[]) => es.some(e => e instanceof CadHatch && e.hType === CadHatch.HatchType.SOLID);
    if (solid(expanded) || Object.values(blocks).some(b => solid(b.entities()))) p21Doc._drawOrder = p21Doc._fillsUnder = true;
    // 【追加 0.1098】ラスタ・SAF の名前・属性「ファイル名」 (SFC と同じ)
    const p21Rasters = SxfFeatureParser.tagRasters(namedBlocks);
    if (p21Rasters.length) p21Doc._sxfRasters = p21Rasters;
    if (geoBlocks.length) p21Doc._sxfGeo = { blocks: geoBlocks.filter(nm => blocks[nm]) };   // 【追加 0.7901】
    for (const bn of Object.keys(namedBlocks)) {
      const a = SxfFeatureParser.parseAttrName(bn);
      if (a) (p21Doc._sxfGroupNames = p21Doc._sxfGroupNames || {})[namedBlocks[bn].name()] = bn;   // 【追加 0.1100】
      if (a?.saf && !p21Doc._sxfSafName) p21Doc._sxfSafName = a.saf;
      if (a && a.kind === 'ATRU' && a.attr === 'ファイル名' && a.value) (p21Doc._sxfFiles = p21Doc._sxfFiles || []).push(a.value);
      if (a && a.kind === 'ATRF') (p21Doc._sxfAtrf = p21Doc._sxfAtrf || []).push(a.figId);   // 【追加 0.1099】
    }
    const tt = title.filter(r => r[1]);
    if (tt.length) p21Doc._sxfTitle = tt;
    // 【追加 0.1096】図面確認 (要件書 表 2)。ユーザ定義色は名前が $$SXF_ で始まらない COLOUR_RGB、ユーザ定義線種は CURVE_STYLE_FONT
    // 【追加 0.14381】縦書きフォント (@) で横書きの文字の数 (SFC と同じ確認)
    const vertHoriz = [expanded, ...Object.values(blocks).map(b => b.entities())].reduce((n, es) => n + es.filter(e => e instanceof CadText && e.style.startsWith('@') && !e.isVert).length, 0);
    p21Doc._sxfCheck = SxfCheck.atParse({ sheetSeen: sheetWidth > 0 && sheetHeight > 0, sheetType: -1, orient: -1, sheetW: sheetWidth, sheetH: sheetHeight,
      layers: Object.keys(layers).filter(nm => nm !== '0'), userColors, userFonts, userWidths: [], usedWidths, vertHoriz, nonJis, version: SxfFeatureParser.headerVersion(text) });
    const bg = SxfCheck.background(text);   // 【追加 0.2544】
    if (bg) { p21Doc._sxfCheck.push(bg.note); p21Doc._sxfBg = bg.color; }
    return p21Doc;
  }
}
