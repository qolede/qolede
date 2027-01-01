import { sfcDuplicates } from './dup';
import { CadEntity, Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDocument, CadEllipse, CadHatch, CadInsert, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, EntityProperties, PaperLayout, ParseWarn, Point2D } from '../common/model';
import { DocumentPostProcessor } from '../common/post-process';
import { ELLIPSE_PARAM_MAX, SXF_CURVE_MEMBERS } from '../../common/limits';   // 【追加 0.858】【変更 0.10971】ELLIPSE_PARAM_MAX (部品に渡す)
import { SxfConstants } from './constants';   // 【変更 0.446】0.445 まではこのファイルの中にあった
import { SXF_TILE_MAX, SXF_TILE_SEGS } from './hatch';   // 【追加 0.10971】部品に渡す
import { SxfCheck } from './check';   // 【追加 0.974】
import type { SxfDimFact } from './check';   // 【追加 0.7902】
import { p21DecodeStepString, p21StripQuotes, p21Unquote, sxfCut, sxfEndMissing } from './p21-text';   // 【追加 0.475】【変更 0.948】sxfFeatureMatch (0.6951 から sxfCut)【変更 0.1671】p21ParamList・p21StripQuotes・p21Unquote
import { takeF64, takeResult, u16String } from '../../common/wasm/kernels';   // 【追加 0.10971】
import type { SxfAttrName, SxfRaster } from '../common/model';   // 【追加 0.575】
/* 【追加 0.9601】SXF が後ろで切れていれば、読めた所までを表示していると知らせる (ParseWarn.truncated。状態の欄に「途中で切れている」) */
export function sxfNoteCut(text: string) {
  if (!sxfEndMissing(text)) return;
  ParseWarn.truncated = true;
  ParseWarn.skip('SXF', 'ファイルの終わりの印 (END-ISO-10303-21;) がありません (途中で切れている。読めた所までを表示)');
}
/* 【追加 0.974】形を描けない既定義シンボルの名前の文字の高さ (実装規約 1-10: 任意。できるだけ小さく) */
const SXF_SYMBOL_TEXT_MM = 1;
// =================================================================================================
export class SfcReader { // mathacad/reader/sfc/SfcReader.java
  // -------------------------------------------------------------------------------------------------
  static async parse(buffer: ArrayBuffer, _fileName: string | null) {
    const text = SfcReader.decodeText(buffer);
    sxfNoteCut(text);   // 【追加 0.9601】
    // 【変更 0.10971】切り分け・引数の数読み (0.9692 から部品) と図面の組み立てを部品 (rust/kernels/src/sxf_feat.rs) で。0.10815 までは
    //   extractFeatures (切り分け) → SxfFeatureParser.convert (JS の組み立て)。SFC 編の別の名前 (composite_curve_feature など) を本文の名前に直すのも部品
    const dataStart = text.indexOf('DATA;');
    const doc = sxfFeatDoc(dataStart < 0 ? '' : text.substring(dataStart), 0, undefined, SxfFeatureParser.headerVersion(text));
    const bg = SxfCheck.background(text);   // 【追加 0.2544】
    if (bg && doc._sxfCheck) { doc._sxfCheck.push(bg.note); doc._sxfBg = bg.color; }
    doc._sxfDup = sfcDuplicates(text);   // 【追加 0.14571】重複図形は仕様の要素 1 つずつで数える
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
  // 【削除 0.10971】SXF_COMMENT_SUFFIXES・FEATURE_ALIASES・extractFeatures は部品 (sxf_text.rs の mode 6・sxf_feat.rs) に移した (tests/unit/ref/sxf-10971/sxf-sfc.ts)
}
// =================================================================================================
// 【追加 0.10971】SFC と P21 のフィーチャの形の図面の組み立ては rust/kernels/src/sxf_feat.rs に移した (4 回目の洗い出しの 1 の第 1 段)。
//   0.10815 までの SxfFeatureParser.convert・_sfcDefs・_sfcFeatures・_sfcCurves・_sfcBlocks・_sfcAssemble・textOf・parseAnnotation・geometricOf・
//   curvePoints・joinCurves・append*Vertices と SxfHatchParser.parseHatchEntities・extractBoundaries は tests/unit/ref/sxf-10971/ に凍結し、
//   tests/unit/wasm-kernels-10971.test.ts で同じ図面になることを確かめる。ここは部品の並びのとおりに点・属性・図形・レイヤ・ブロックを作るだけ
//   (同じ点・属性・輪の配列を前と同じ所で共有する)。部分図の配置・孤立ブロック・寸法の後始末・図面確認の文は今までどおり
/* 用紙に固定する記号の属性 (実線・置き場所つき)。【変更 0.10973】0.10972 までは sxf-annot.ts (矢印・点マーカの形は部品の sxf_feat.rs) */
export function sxfFixedProps(p: EntityProperties, x: number, y: number): EntityProperties {
  const np = EntityProperties.of(p.handle || '', p.layerName, p.color, 'CONTINUOUS', p.lineWeightMm);
  np.sxfColorCode = p.sxfColorCode;
  np.fixAt = new Point2D(x, y);
  return np;
}
/* 部品の結果の並びから物を作る。base を渡すと属性 0 をその物にする (【追加 0.10973】Jw_cad の点の矢印・点マーカー、sxf_mark) */
/*
 * 【追加 0.10972】部品 (rust/kernels の sxf/feat.rs の Ctx::put_ents・finish) が書いた文字・点・輪・属性・図形を物にする (SFC・P21 のフィーチャと AP202 が使う。
 * 0.10971 は sxfFeatDoc の中)。at は図形の後ろの位置
 */
export function sxfFeatOut(o: Float64Array, pool: Uint8Array, base?: EntityProperties) {
  // 文字の表 (並びの頭に終わりの位置) と中身 (UTF-16。対になっていないサロゲートもそのまま)
  const u16 = new Uint16Array(pool.buffer, pool.byteOffset, pool.byteLength >> 1);
  let i = 0;
  const n = () => o[i++];   // 並びの次の数
  const strs: string[] = [];
  for (let c = n(), a = 0; c > 0; c--) { const e = o[i++]; strs.push(u16String(u16.subarray(a, e))); a = e; }
  const pts: Point2D[] = [];
  for (let c = n(); c > 0; c--) { pts.push(new Point2D(o[i], o[i + 1])); i += 2; }
  const loops: Point2D[][] = [];
  for (let c = n(); c > 0; c--) { const m = n(), l: Point2D[] = []; for (let q = 0; q < m; q++) l.push(pts[o[i++]]); loops.push(l); }
  const S = (v: number) => strs[v];   // 番号の文字
  const props: EntityProperties[] = [];
  for (let c = n(); c > 0; c--) {
    if (o[i] === 0) {
      const p = EntityProperties.of(S(o[i + 1]), CadColor.fromHex(S(o[i + 2]), CadColor.RGB), S(o[i + 4]), o[i + 5] ? o[i + 6] : undefined);
      p.sxfColorCode = o[i + 3];
      props.push(p);
      i += 7;
    } else if (o[i] === 1) {
      props.push(sxfFixedProps(props[o[i + 1]], o[i + 2], o[i + 3]));
      i += 4;
    } else if (o[i] === 2) {   // 【追加 0.10972】AP202 の属性
      props.push(EntityProperties.of(S(o[i + 1]), S(o[i + 2]), S(o[i + 3]), o[i + 4]));
      i += 5;
    } else {   // 【追加 0.10972】AP202 のレイヤの割り当て (replaceEntityProps と同じく、色は元の物、置き場所も)
      const old = props[o[i + 1]], np = EntityProperties.of(S(o[i + 2]), old.color, old.lineTypeName, old.lineWeightMm);
      if (old.fixAt) np.fixAt = old.fixAt;
      props.push(np);
      i += 3;
    }
    if (base && props.length === 1) props[0] = base;
  }
  const V = (id: number) => new CadPolyline.Vertex(pts[id]);   // 番号の点の頂点
  const ents: CadEntity[] = [];
  let lastLoops: Point2D[][] = [];
  for (let c = n(); c > 0; c--) {
    const t = o[i], p = props[o[i + 1]];
    i += 2;
    switch (t) {
      case 1: ents.push(new CadLine(pts[o[i]], pts[o[i + 1]], p)); i += 2; break;
      case 2: { const closed = o[i] === 1, m = o[i + 1]; i += 2; const vs = []; for (let q = 0; q < m; q++) vs.push(V(o[i++])); ents.push(new CadPolyline(vs, closed, p)); break; }
      case 3: { const closed = o[i] === 1, l = loops[o[i + 1]]; i += 2; ents.push(new CadPolyline(l.map(q => new CadPolyline.Vertex(q)), closed, p)); break; }
      case 4: ents.push(new CadCircle(pts[o[i]], o[i + 1], p)); i += 2; break;
      case 5: ents.push(new CadArc(pts[o[i]], o[i + 1], o[i + 2], o[i + 3], p, o[i + 4] === 1)); i += 5; break;
      case 6: ents.push(new CadEllipse(pts[o[i]], pts[o[i + 1]], o[i + 2], o[i + 3], o[i + 4], p)); i += 5; break;
      case 7: {
        const pos = pts[o[i]], al = pts[o[i + 6]], fl = o[i + 8];
        const tx = new CadText(pos, o[i + 1], S(o[i + 2]), o[i + 3], 1.0, '', o[i + 4], o[i + 5], al, o[i + 7] === 1, p);
        if (fl & 1) tx.fitW = o[i + 9];
        tx.literal = true;   // 【追加 0.475】書式の除去をしない (SXF・JWW の文字)
        if (fl & 2) tx.fitSp = o[i + 10];
        if (fl & 4) tx.oblique = o[i + 11];
        if (fl & 8) tx.style = S(o[i + 12]);
        ents.push(tx);
        i += 13;
        break;
      }
      case 8: {
        const nk = o[i++], knots = Array.from(o.subarray(i, i + nk));
        i += nk;
        const nc = o[i++], cp: Point2D[] = [];
        for (let q = 0; q < nc; q++) cp.push(pts[o[i++]]);
        ents.push(new CadSpline(3, 0, knots, cp, [], p));
        break;
      }
      case 14: {   // 【追加 0.10972】制御点の並びが輪と同じ物のスプライン
        const nk = o[i++], knots = Array.from(o.subarray(i, i + nk));
        i += nk;
        ents.push(new CadSpline(3, 0, knots, loops[o[i++]], [], p));
        break;
      }
      case 9: ents.push(new CadInsert(S(o[i]), pts[o[i + 1]], o[i + 2], o[i + 3], o[i + 4], p)); i += 5; break;
      case 10: {
        const ty = o[i], nl = o[i + 1];
        i += 2;
        let ls: Point2D[][] = [];
        if (nl < 0) ls = lastLoops;   // ユーザ定義ハッチングの線の組ごとのハッチングは、同じ輪の配列を持つ
        else for (let q = 0; q < nl; q++) ls.push(loops[o[i++]]);
        lastLoops = ls;
        const h = new CadHatch(ls, ty === 0 ? CadHatch.HatchType.SOLID : ty === 1 ? CadHatch.HatchType.LINE_PATTERN : CadHatch.HatchType.PREDEFINED, S(o[i]), o[i + 1], o[i + 2], p);
        i += 3;
        if (ty === 0) h.opaque = true;   // 【追加 0.14371】塗りは指定の色で濃く塗り、外形線は引かない (0.14361 までは 30% の薄さで、非表示の外形も引いた)
        if (ty === 1) {
          const a = o[i], x = o[i + 1], y = o[i + 2], dx = o[i + 3], dy = o[i + 4], nd = o[i + 5];
          i += 6;
          h.patLines = [{ a, x, y, dx, dy, dash: Array.from(o.subarray(i, i + nd)) }];
          i += nd;
          h.patPaper = true;
        }
        ents.push(h);
        break;
      }
      case 11: { const m = o[i++], b: Point2D[] = []; for (let q = 0; q < m; q++) b.push(pts[o[i++]]); ents.push(new CadWipeout(b, true, p)); break; }
      case 12: ents.push(new CadSolid(pts[o[i]], pts[o[i + 1]], pts[o[i + 2]], pts[o[i + 3]], p)); i += 4; break;
      default: ents.push(new CadPoint(pts[o[i]], p)); i += 1; break;
    }
  }
  return { S, ents, at: i };
}
/* 部品で切り分けて組み立てる。kind 0 = SFC (text は 'DATA;' から)、1 = P21 のフィーチャの形 (text は 'DATA;' の後ろ) */
export function sxfFeatDoc(text: string, kind: 0 | 1, headerVars: Record<string, any> | undefined, version: string) {
  const { k } = sxfCut(text, kind === 0 ? 6 : 7, {
    inst: () => { /* mode 6・7 は部品に蓄える */ },
    // 【追加 0.109】一致しなかったフィーチャ記述 (手持ちの実データ 12 件・のべ 236,649 コメントでは 0 件。増えれば「読めていない」の信号)
    skip: () => ParseWarn.skip('SfcReader.extractFeatures', '未対応のフィーチャ記述'),
  });
  let o: Float64Array, pool: Uint8Array;
  try {
    k.sxf_feat_convert(kind, SXF_CURVE_MEMBERS, ELLIPSE_PARAM_MAX, SXF_TILE_MAX, SXF_TILE_SEGS);
    o = takeF64(k);
    pool = takeResult(k);
  } finally {
    k.sxf_feat_free();
    k.sxf_cut_free();
  }
  const R = sxfFeatOut(o, pool), S = R.S, ents = R.ents;
  let i = R.at;
  const n = () => o[i++];
  // ---- 図面の表 ----
  const layers: Record<string, CadLayer> = { '0': CadLayer.defaultLayer() };
  for (let c = n(); c > 0; c--) { const nm = S(o[i]); layers[nm] = new CadLayer(nm, CadColor.byIndex(7), o[i + 1] === 1); i += 2; }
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
  const located = new Set<string>();
  for (let c = n(); c > 0; c--) located.add(S(o[i++]));
  const sheetWidth = o[i], sheetHeight = o[i + 1], sheetSeen = o[i + 2] === 1, sheetType = o[i + 3], sheetOrient = o[i + 4];
  i += 5;
  const sxfTitle: Array<[string, string]> = [];
  for (let c = n(); c > 0; c--) { sxfTitle.push([S(o[i]), S(o[i + 1])]); i += 2; }
  const layerNameList: string[] = [];
  for (let c = n(); c > 0; c--) layerNameList.push(S(o[i++]));
  const userColors = n();
  const userFontNames: string[] = [];
  for (let c = n(); c > 0; c--) userFontNames.push(S(o[i++]));
  const usedWidths: number[] = [];
  for (let c = n(); c > 0; c--) usedWidths.push(o[i++]);
  SxfConstants.resetUserTables();   // 【追加 0.872】この図面のユーザ定義の線種・線幅
  for (let c = n(); c > 0; c--) {
    const code = o[i], m = o[i + 1];
    i += 2;
    SxfConstants.userFonts[code] = { name: 'SXF_USER_' + code, pattern: Array.from(o.subarray(i, i + m)) };
    i += m;
  }
  for (let c = n(); c > 0; c--) { SxfConstants.userWidths[o[i]] = o[i + 1]; i += 2; }
  const vertHoriz = o[i], nonJis = o[i + 1];
  i += 2;
  const dims: SxfDimFact[] = [];
  for (let c = n(); c > 0; c--) { dims.push({ len: o[i], text: S(o[i + 1]) }); i += 2; }
  const unread = new Map<string, number>();
  for (let c = n(); c > 0; c--) { unread.set(S(o[i]), o[i + 1]); i += 2; }
  const geoNames: string[] = [];
  for (let c = n(); c > 0; c--) geoNames.push(S(o[i++]));
  for (let c = n(); c > 0; c--) ParseWarn.skip('SxfFeatureParser.convert', new TypeError(S(o[i++])));
  if (o[i] !== -1) throw new Error('SXF の部品の並びが合いません');
  // ---- 後始末 (0.10815 の convert と同じ) ----
  const sxfRasters = SxfFeatureParser.tagRasters(blocks);   // 【追加 0.575】
  // 孤立ブロック (どの sfig_locate_feature からも参照されない部分図) の中身をその座標のまま足す (【機能改善】【安全化 v0.89】用紙から大きく外れるものは足さない)
  SxfFeatureParser.appendOrphanBlocks(entities, blocks, located, sheetWidth, sheetHeight);
  const paperLayouts = [];
  if (sheetWidth > 0 && sheetHeight > 0) {
    const fb = new Bounds2D(0, 0, sheetWidth, sheetHeight);
    paperLayouts.push(new PaperLayout([], fb, fb, [], sheetWidth, sheetHeight, 0));
  }
  DocumentPostProcessor.fillDimensionBlockText(entities, blocks); // ※SFCはブロックを持たないがパイプライン統一のため
  const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities);
  const expanded = [...entities];
  DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
  const sxfDoc = new CadDocument(headerVars || {}, layers, blocks, expanded, paperLayouts, SxfConstants.buildLineTypeMap());
  sxfDoc._sxfOrder = true;   // 【追加 0.974】定義の順に描く (実装規約 2-1)
  sxfDoc._fillsUnder = true;   // 【追加 0.14371】塗りだけは線と字より先に描く (濃い塗りが下の図形を消さないように)
  // 【追加 0.974】図面確認 (要件書 表 2) のうち読み取りで分かるもの
  sxfDoc._sxfCheck = SxfCheck.atParse({ sheetSeen, sheetType, orient: sheetOrient, sheetW: sheetWidth, sheetH: sheetHeight, layers: layerNameList,
    userColors, userFonts: userFontNames, userWidths: Object.values(SxfConstants.userWidths), usedWidths, vertHoriz, nonJis, version });
  // 【追加 0.2545】読まなかったフィーチャを数えて図面確認に出す
  const dimNote = SxfCheck.dimNote(dims);   // 【追加 0.7902】
  if (dimNote) sxfDoc._sxfCheck.push(dimNote);
  if (unread.size) sxfDoc._sxfCheck.push({ level: 'warn', item: '読まなかった記述', text: [...unread].sort((p, q) => q[1] - p[1]).slice(0, 8).map(([k, v]) => k + ' ' + v + ' 個').join('、') + (unread.size > 8 ? ' ほか' : '') + ' (描いていません)' });
  if (sxfRasters.length) sxfDoc._sxfRasters = sxfRasters;
  if (geoNames.length) sxfDoc._sxfGeo = { blocks: geoNames };   // 【追加 0.7901】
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
// =================================================================================================
/*
 * SFC と P21 の読み取りが共に使う SXF のフィーチャの解析。
 * <p>
 * 読み取った SXF のフィーチャのインスタンスを CadEntity にする。
 * 図形の組み立ては部品 (rust/kernels) に移し、ここに残るのは SFC と P21 で共に使う小道具。
 */
// 【追加 0.575】実装規約 1-9 (2) の既定義色の青
export function markRasterBlue(props: EntityProperties) { if (!props.rasterColor) props.rasterColor = props.color; props.color = CadColor.of('#0000FF'); }
export class SxfFeatureParser {   // SFC と P21 の読みで共通に使う所 (図形の読みは部品)
  // 【削除 0.10971】KNOWN_FEATURES・ARC_SEGMENTS・ANNOTATIONS・fontNames・facts・convert・_sfcDefs・_sfcFeatures・_sfcCurves・_sfcBlocks・_sfcAssemble・
  //   sheetSize・textOf・parseAnnotation・geometricOf・resolveLayerCode・curvePoints・samePt・joinCurves・append*Vertices は部品 (rust/kernels/src/cad/sxf/feat.rs) に
  //   移した (0.10815 の写しは tests/unit/ref/sxf-10971/sxf-sfc.ts)。残るのは P21 の AP202 の形 (sxf-p21.ts) も使うもの
  // 【追加 0.974】ヘッダーの FILE_NAME の 5 番目 ('SCADEC_API_Ver3.10$$3.1') の $$ の後ろが SXF の版 (SFC 編 1-5 の見本)
  static headerVersion(text: string): string {
    const h = text.slice(0, Math.min(text.length, 8192));
    const m = /FILE_NAME\s*\([\s\S]*?'[^']*?\$\$([0-9]+(?:\.[0-9]+)*)'/i.exec(h);
    return m ? m[1] : '';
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
    // 【変更 0.13941】属性値 "$$$" (文字の中身を値にする。附属書 属性付加機構編 2-4) は区切りの "$$" と続くので、先に置き換えて分ける
    const p = s.replace(/\$\$\$\$\$(?=\$\$|$)/g, '$$$$\u0001').split('$$').map(v => v === '\u0001' ? '$$$' : v);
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
  /* 【追加 0.4171】同じ曲線を折れ線の点に (P21 の複合曲線・塗りの外形のため)。区間ごとに 16 に分ける */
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
  // 【変更 0.1671】p21-text の p21StripQuotes と同じ中身の写しだった
  static stripQuotes(s: string) { return p21StripQuotes(s); }
  // -------------------------------------------------------------------------------------------------
  // 【削除 0.9692】parseInt・parseDouble (引数の文字の数読み) は部品 (rust/kernels/src/sxf_sfc.rs) に移した (SxfArgs の I・D)
  // -------------------------------------------------------------------------------------------------
  /*
   * 引用符を外し、STEP のエスケープを戻す。
   * 文字の中身に使う (数の引数には使わない)。
   */
  static unquote(s: string) { return p21Unquote(s, false, true); }   // 【変更 0.1671】p21-text の p21Unquote (iso なし)【変更 0.2321】\\ を \ に戻す (bs)
  // -------------------------------------------------------------------------------------------------
  /*
   * STEP (ISO 10303-21) の文字列のエスケープを戻す:
   * - \X2\XXXX\X0\ → UTF-16 の 16 進 (4 桁で 1 単位)
   * - \X\XX → ISO 8859-1 の 1 バイト
   * - '' → ' (STEP の引用符の重ね)
   */
  // 【変更 0.475】中身は P21 と同じもの (03-p21-text の p21DecodeStepString) を使う。0.474 までは別に持っていて、0.185 で
  // P21 側だけ直した不具合 (\X2\ の中が 16 進でないと例外になり、その文字が丸ごと消える) が SFC 側に残っていた
  static decodeStepString(s: string) { return p21DecodeStepString(s); }
  // -------------------------------------------------------------------------------------------------
  // 【削除 0.9692】parseDoubleList は部品に移した (SxfArgs の DL)
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.9692】番号の並びは SxfArgs の IL で読む。これは引用符を外した後の文字を読む前の形で、ハッチングの読みを部品に移した 0.10973 からは試験が比べるのに使うだけ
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
}
