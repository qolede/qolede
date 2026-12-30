// 【試験のため 0.10972】0.10971 の src/cad-engine/sxf-p21.ts の写し (AP202 の図形を作る所を部品 rust/kernels/src/sxf_ap202/doc.rs に移す前)。
//   import の先だけ変えた (色・線種・矢印・ハッチングは 0.10815 の写し tests/unit/ref/sxf-10971/、図面確認は同じ版の写し ./sxf-check.ts)
import { FormatError } from '../../../../src/common/errors';   // 【追加 0.567】
import { Bounds2D, CadArc, CadBlock, CadCircle, CadEllipse, CadEntity, CadColor, CadDocument, CadHatch, CadInsert, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadText, EntityProperties, PaperLayout, Point2D } from '../../../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../../../src/cad-engine/common/post-process';
import { SxfFeatureParser, sxfFeatDoc, sxfNoteCut } from '../../../../src/cad-engine/sxf/sfc';   // 【変更 0.9601】sxfNoteCut【変更 0.10971】sxfFeatDoc
import { SxfConstants } from '../sxf-10971/sxf-constants';   // 【変更 0.446】0.445 までは 02-sxf から
import { p21DecodeStepString, p21ParamList, p21RefList, p21StripQuotes, p21Unquote } from '../cad-11944/p21-text'; import { sxfCut } from '../../../../src/cad-engine/sxf/p21-text';   // 【変更 0.1671】p21ParamList
import { SxfAnnot } from '../sxf-10971/sxf-annot';
import { SxfCheck } from './sxf-check';   // 【追加 0.1096】
import { SxfHatchParser } from '../sxf-10971/sxf-hatch';   // 【追加 0.977】既定義ハッチングの角度   // 【追加 0.974】矢印・点マーカの形
/** 【追加 0.5441】/[A-Za-z_]/ と /[A-Za-z0-9_]/ の 1 字 (型の名前の頭と続き) */
const isNameHead = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isNameChar = (c: number) => isNameHead(c) || (c >= 48 && c <= 57);
/** 【追加 0.3771】文字 p の中の #数字 の数を out に足す (/#(\d+)/g と同じ。数字は 0〜9 のみ) */
function hashRefs(p: string, out: number[]) {
  const n = p.length;
  for (let i = p.indexOf('#'); i >= 0 && i < n; i = p.indexOf('#', i)) {
    let j = ++i, v = 0;
    for (let c; j < n && (c = p.charCodeAt(j)) >= 48 && c <= 57; j++) v = v * 10 + (c - 48);
    if (j > i) out.push(j - i > 15 ? Number(p.substring(i, j)) : v);
    i = j;
  }
}
// =================================================================================================
// ====== P21 (STEP) 解析エンジン (SFCとは完全に独立) ======
/**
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
/** STEP (P21) のインスタンス 1 つ (#id = NAME(params);)。【追加 0.316】型 */
export interface P21Instance { id: number; name: string; params: string[]; }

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
      return P21Ap202Parser.parse(text, headerVars);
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
      const bg = SxfCheck.backgroundNote(text);   // 【追加 0.2544】
      if (bg && doc._sxfCheck) doc._sxfCheck.push(bg);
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
// P21 AP202モード専用パーサー
// ---- AP202 の STEP を読む ----
/** 【追加 0.6952】SXF の P21 (AP202) の読み方の切り替え (試験用)。kernel = 部品の道 (第 2 段) を使う、strict = 部品の道の例外を前の道で隠さない、last = 直前の読み方 */
export const sxfAp202Tuning = { kernel: true, strict: false, last: '' as '' | 'kernel' | 'fallback' | 'ts' };
/**
 * 【追加 0.6952】部品の道の rawInstances。JS が回す種類 (keep したもの) だけを並びの順に持ち、ほかの番号は引いたときに部品から作る
 * (作ったものは覚えておき、同じ番号には同じ物を返す。values() には出さない)
 */
class SxfLazyRaw extends Map<any, any> {
  private readonly extra = new Map<number, P21Instance | null>();
  private readonly fetch: (id: number) => P21Instance | null;
  constructor(fetch: (id: number) => P21Instance | null) { super(); this.fetch = fetch; }
  keep(inst: P21Instance) { super.set(inst.id, inst); }
  override get(id: any): any {
    const v = super.get(id);
    if (v !== undefined || typeof id !== 'number') return v;
    let e = this.extra.get(id);
    if (e === undefined) { e = this.fetch(id); this.extra.set(id, e); }
    return e ?? undefined;
  }
  override has(id: any): boolean { return this.get(id) !== undefined; }
}
export class P21Ap202Parser { // mathacad/reader/p21/P21Reader.java
  // 【追加 0.974】記号の名前 → SXF の矢印・マーカの番号 (共通既定義要素編 図 6・図 19)
  static TERMINATORS: Record<string, number> = { 'blanked arrow': 1, 'blanked box': 2, 'blanked dot': 3, 'dimension origin': 4, 'filled box': 5, 'filled arrow': 6, 'filled dot': 7, 'integral symbol': 8, 'open arrow': 9, 'slash': 10, 'unfilled arrow': 11 };
  static MARKERS: Record<string, number> = { asterisk: 1, circle: 2, dot: 3, plus: 4, square: 5, triangle: 6, x: 7 };
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1261】インスタンスを、指される側が先に来る順に並べ直す (0.1261 のレビューの R5、0.802 の C14 の保留)。下の読み取りは
   * 前から 1 回だけ読み、点・向き・置き方・曲線などを先に表に入れてから図形が引くので、後ろの番号を先に指す P21 (ISO 10303-21 では
   * 許される) では円・文字などを落とした。指す先を先に出す深さ優先の帰りがけ順にする。今の SXF の P21 のように指す先が先に
   * 書いてあれば並びは変わらない。輪になった参照は、先に出会った所で切る。文字の値 ('…') の中の # は参照と見ない
   */
  static referencedFirst(map: Map<number, P21Instance>) {
    const refsOf = (inst: P21Instance): number[] => {
      const out: number[] = [];
      for (const p of inst.params) {
        // 【変更 0.3771】# の無い引数は飛ばし、引用符の無い引数は 1 字ずつ数字を拾う (正規表現は引用符のあるときだけ。同じ結果)
        if (!p.includes('#')) continue;
        if (!p.includes("'")) { hashRefs(p, out); continue; }
        const t = p.replace(/'(?:[^']|'')*'/g, '');
        for (const m of t.matchAll(/#(\d+)/g)) out.push(Number(m[1]));
      }
      return out;
    };
    // 【追加 0.5321】先に、どの参照も前に書いてある (または自分を指す) かを見る。そうなら深さ優先で並べても順は変わらないので並べ直さない。
    //   今の SXF の P21 はこの形で、20 万図形 (80 万インスタンス) の P21 で並べ直しに 0.6 秒かかっていた (スタックの枠と状態の表を作る分)
    // 【変更 0.5481】番号が書いた順に増えている (今の SXF の P21 はそう) なら、前に書いてあるのは「自分より小さい番号」と同じなので、
    //   見た番号の表 (Set、80 万個) を作らずに比べる。増えていなければ今までどおり表で見る
    let up = true, last = -Infinity;
    for (const id of map.keys()) { if (!(id > last)) { up = false; break; } last = id; }
    let forward = false;
    if (up) {
      for (const inst of map.values()) {
        for (const r of refsOf(inst)) if (r > inst.id && map.has(r)) { forward = true; break; }
        if (forward) break;
      }
    } else {
      const seen = new Set<number>();
      for (const inst of map.values()) {
        for (const r of refsOf(inst)) if (r !== inst.id && !seen.has(r) && map.has(r)) { forward = true; break; }
        if (forward) break;
        seen.add(inst.id);
      }
    }
    if (!forward) return;
    const order: P21Instance[] = [];
    const state = new Map<number, number>();   // 1 = 調べている、2 = 出した
    for (const root of map.values()) {
      if (state.has(root.id)) continue;
      const stack: { inst: P21Instance; refs: number[]; i: number }[] = [{ inst: root, refs: refsOf(root), i: 0 }];
      state.set(root.id, 1);
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.i < top.refs.length) {
          const id = top.refs[top.i++];
          const next = map.get(id);
          if (next && !state.has(id)) { state.set(id, 1); stack.push({ inst: next, refs: refsOf(next), i: 0 }); }
        } else {
          stack.pop();
          state.set(top.inst.id, 2);
          order.push(top.inst);
        }
      }
    }
    map.clear();
    for (const inst of order) map.set(inst.id, inst);
  }
  // -------------------------------------------------------------------------------------------------
  static parse(text: string, headerVars: Record<string, any>) {
    let rawInstances: Map<any, any> = new Map();
    const complexMeta = new Map();
    const dataStart = text.indexOf("DATA;");
    if (dataStart < 0) throw new FormatError("P21 ファイルに DATA の部 (DATA;) がありません");   // 【変更 0.1301】0.1282 までは英語
    const layers: Record<string, CadLayer> = {
      "0": CadLayer.defaultLayer()
    };
    const blocks: Record<string, CadBlock> = {};
    // 【変更 0.1694】表を作る 3 回の読み (_ap202Basics・_ap202StylesAndCurves・_ap202Placed)・図形を作る所 (_ap202Entities)・
    //   部分図の写像 (_ap202Mapped)・図面確認 (_ap202Check) を、下の関数に分けた (5 回目のリファクタリング。0.1693 までは 704 行の
    //   1 つの関数。中身はそのまま)。表 (番号 → 点・様式・形など) は _ap202Tables がまとめて作り、T で渡す
    // 【変更 0.6952】切り分け・並べ直し・表を作る 3 回の読みは rust/kernels (sxf_ap202) で行い、表だけを受け取る (処理全般の WASM 化 5 の第 2 段)。
    //   部品が読みきれない形 (16 進の長い番号など) のときと、部品の道が例外になったときは、0.6951 の道 (下の else) で読み直す
    const data = text.substring(dataStart + 5);
    let fast: ReturnType<typeof P21Ap202Parser._ap202FromKernels> = null;
    if (sxfAp202Tuning.kernel) {
      SxfConstants.resetUserTables();
      try { fast = this._ap202FromKernels(data, complexMeta); } catch (e) { if (sxfAp202Tuning.strict) throw e; fast = null; }
    }
    let T: Ap202Tables, sheetWidth: number, sheetHeight: number;
    if (fast) {
      ({ raw: rawInstances, T, sheetWidth, sheetHeight } = fast);
      sxfAp202Tuning.last = 'kernel';
    } else {
      sxfAp202Tuning.last = sxfAp202Tuning.kernel ? 'fallback' : 'ts';
      complexMeta.clear();
      this.parseAp202Instances(data, rawInstances, complexMeta);
      P21Ap202Parser.referencedFirst(rawInstances);   // 【追加 0.1261】後ろの番号を先に指す P21 も読む (0.1261 のレビューの R5)
      SxfConstants.resetUserTables();   // 【追加 0.872】この図面のユーザ定義線種
      T = this._ap202Tables();
      ({ sheetWidth, sheetHeight } = this._ap202Basics(rawInstances, T));
      this._ap202StylesAndCurves(rawInstances, T);
      this._ap202Placed(rawInstances, T);
    }
    const { entities, entityToInstanceId, curveStyled, curveUser } = this._ap202Entities(rawInstances, complexMeta, layers, T);
    const { namedBlocks, geoBlocks } = this._ap202Mapped(rawInstances, complexMeta, blocks, entities, entityToInstanceId, curveStyled, curveUser, T);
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
    const solidFill = (es: CadEntity[]) => es.some(e => e instanceof CadHatch && e.hType === 0);   // 【追加 0.14371】塗りのある図面は定義の順に描く
    if (solidFill(expanded) || Object.values(blocks).some(b => solidFill(b.entities()))) p21Doc._drawOrder = p21Doc._fillsUnder = true;
    // 【追加 0.1098】ラスタ (属性付加機構の作図グループ $$ATRF$$・$$ATRU$$…$$画像$$ の存在範囲の折線)、SAF の名前、属性「ファイル名」。SFC (0.575・0.579) と同じ。
    //   0.1097 までは AP202 の P21 では探さず、ラスタも SAF の画像も出なかった (見本 20 図面の P21 で 3 図面)
    const p21Rasters = SxfFeatureParser.tagRasters(namedBlocks);
    if (p21Rasters.length) p21Doc._sxfRasters = p21Rasters;
    if (geoBlocks.length) p21Doc._sxfGeo = { blocks: geoBlocks.filter(n => blocks[n]) };   // 【追加 0.7901】
    for (const bn of Object.keys(namedBlocks)) {
      const a = SxfFeatureParser.parseAttrName(bn);
      if (a) (p21Doc._sxfGroupNames = p21Doc._sxfGroupNames || {})[namedBlocks[bn].name()] = bn;   // 【追加 0.1100】
      if (a?.saf && !p21Doc._sxfSafName) p21Doc._sxfSafName = a.saf;
      if (a && a.kind === 'ATRU' && a.attr === 'ファイル名' && a.value) (p21Doc._sxfFiles = p21Doc._sxfFiles || []).push(a.value);
      if (a && a.kind === 'ATRF') (p21Doc._sxfAtrf = p21Doc._sxfAtrf || []).push(a.figId);   // 【追加 0.1099】
    }
    const tt = this.readTitle(rawInstances);   // 【追加 0.578】
    if (tt.length) p21Doc._sxfTitle = tt;
    p21Doc._sxfCheck = this._ap202Check(text, rawInstances, layers, sheetWidth, sheetHeight, T,
      // 【追加 0.14381】縦書きフォント (@) で横書きの文字の数
      [expanded, ...Object.values(blocks).map(b => b.entities())].reduce((n, es) => n + es.filter(e => e instanceof CadText && e.style.startsWith('@') && !e.isVert).length, 0));
    const bg = SxfCheck.backgroundNote(text);   // 【追加 0.2544】
    if (bg) p21Doc._sxfCheck.push(bg);
    return p21Doc;
  }
  /**
   * 【追加 0.6952】部品 (rust/kernels の sxf_ap202) でインスタンスを蓄え、並べ直して表を作る (処理全般の WASM 化 5 の第 2 段)。0.6951 までの
   * parseAp202Instances・referencedFirst・_ap202Basics・_ap202StylesAndCurves・_ap202Placed と同じ表を作る。文字の値 (色・線種・記号・文字) は
   * 部品がインスタンスの番号で渡し、ここで前と同じ式 (_colourOf・_symbolName・_textGeom など) で作る。点は同じ番号なら同じ物にする。
   * rawInstances は、JS が回す種類 (STYLED_ITEM・レイヤ・表題など) だけを持ち、ほかは番号で引いたときに部品から作る (SxfLazyRaw)。
   * 部品が読みきれない形のときは null (前の道で読む)
   */
  static _ap202FromKernels(data: string, complexMeta: Map<number, any>) {
    const { k, names } = sxfCut(data, 3, {
      inst: () => {},
      complexRead: (id, c) => { if (c.types.length > 0) complexMeta.set(id, { termOf: c.termOf, types: new Set(c.types), calloutRefs: c.calloutRefs, mappedItem: c.mappedItem, textStyle: c.textStyle, textSpacing: c.textSpacing, textSlant: c.textSlant }); },
      complex: () => {},
    });
    if (k.sxf_store_failed() || k.sxf_ap202_finish() !== 0) return null;
    const tab = new Float64Array(k.memory.buffer, k.sxf_tab_ptr() >>> 0, k.sxf_tab_len() >>> 0).slice();
    const ownLen = k.sxf_own_len() >>> 0;
    const own = ownLen ? new TextDecoder().decode(new Uint8Array(k.memory.buffer, k.sxf_own_ptr() >>> 0, ownLen)) : '';
    // 番号は小さな整数なら整数のまま (Map の鍵を速く。-0 はそのまま)
    const smi = (v: number) => (v | 0) === v && (v !== 0 || 1 / v > 0) ? v | 0 : v;
    const w = new Uint32Array(2), f = new Float64Array(w.buffer);
    const readInst = (o: Uint32Array, i: number): [P21Instance, number] => {
      w[0] = o[i]; w[1] = o[i + 1];
      const id = smi(f[0]), name = names[o[i + 2]], np = o[i + 3];
      const params: string[] = [];
      let j = i + 4;
      for (let q = 0; q < np; q++, j += 2) { const a = o[j]; params.push(a & 0x80000000 ? own.substring(a & 0x7fffffff, o[j + 1]) : data.substring(a, o[j + 1])); }
      return [{ id, name, params }, j];
    };
    const raw = new SxfLazyRaw((id) => {
      const n = k.sxf_inst_get(id) >>> 0;
      return n ? readInst(new Uint32Array(k.memory.buffer, k.sxf_rec_ptr() >>> 0, n), 0)[0] : null;
    });
    {
      const n = k.sxf_kept() >>> 0, o = new Uint32Array(k.memory.buffer, k.sxf_rec_ptr() >>> 0, n);
      for (let i = 0; i < n;) { const [inst, j] = readInst(o, i); raw.keep(inst); i = j; }
    }
    const T = this._ap202Tables();
    let j = 0;
    const num = () => tab[j++];
    const id = () => smi(tab[j++]);
    const sheetWidth = num(), sheetHeight = num();
    // 点 (使うときに Point2D を作る。同じ点は同じ物)
    const np = num(), ptBase = j;
    j += np * 3;
    const ptObjs: Point2D[] = new Array(np);
    const pt = (i: number) => ptObjs[i] ??= new Point2D(tab[ptBase + 3 * i + 1], tab[ptBase + 3 * i + 2]);
    // 色・線種の値 (番号のインスタンスから前と同じ式で作る)
    const colCache = new Map<number, string>();
    const col = (h: number) => { let c = colCache.get(h); if (c === undefined) { c = this._colourOf(raw.get(h)); colCache.set(h, c); } return c; };
    const userFontName = new Map<number, string>();
    for (let n = num(); n > 0; n--) {
      const fid = id(), code = num(), pitches: number[] = [];
      for (let q = num(); q > 0; q--) pitches.push(num());
      SxfConstants.userFonts[code] = { name: 'SXF_USER_' + code, pattern: SxfConstants.userFontPattern(pitches)! };
      userFontName.set(fid, 'SXF_USER_' + code);
    }
    const fontName = (h: number) => userFontName.get(h) ?? P21Reader.unquote(raw.get(h).params[0]);
    const css: Array<{ color: string; lineType: string; widthMm: number }> = [];
    for (let n = num(); n > 0; n--) {
      const c = num(), fo = num(), wd = num();
      css.push({ color: Number.isNaN(c) ? "#000000" : col(smi(c)), lineType: Number.isNaN(fo) ? "CONTINUOUS" : fontName(smi(fo)), widthMm: wd });
    }
    for (let n = num(); n > 0; n--) { const i = id(); T.curveStyles.set(i, css[num()]); }
    const hls: Array<{ color: string; lineType: string; widthMm: number; x: number; y: number; gap: number; ang: number }> = [];
    for (let n = num(); n > 0; n--) {
      const c = num(), x = num(), y = num(), gap = num(), ang = num(), cs = c >= 0 ? css[c] : undefined;
      hls.push({ color: cs ? cs.color : "#000000", lineType: cs ? cs.lineType : "CONTINUOUS", widthMm: cs ? cs.widthMm : 0.25, x, y, gap, ang });
    }
    const fhs: Array<typeof hls> = [];
    for (let n = num(); n > 0; n--) { const a: typeof hls = []; for (let q = num(); q > 0; q--) a.push(hls[num()]); fhs.push(a); }
    const tiles: P21Tile[] = [];
    for (let n = num(); n > 0; n--) {
      const nm = id(), ox = num(), oy = num(), v1 = num(), a1 = num(), v2 = num(), a2 = num(), sx = num(), sy = num(), ang = num(), c = num(), occ = id();
      tiles.push({ name: this._symbolName(raw.get(nm)), ox, oy, v1, a1, v2, a2, sx, sy, ang, color: Number.isNaN(c) ? '' : col(smi(c)), occ });
    }
    const fos: Array<{ predef: string; tile?: P21Tile }> = [];
    for (let n = num(); n > 0; n--) {
      const kd = num(), v = num();
      fos.push(kd === 0 ? { predef: p21StripQuotes(String(raw.get(smi(v)).params[0])).trim() } : { predef: '', tile: v >= 0 ? tiles[v] : undefined });
    }
    for (let n = num(); n > 0; n--) T.tileOccs.add(id());
    for (let n = num(); n > 0; n--) {
      const i = id(), kd = num(), v = num();
      T.styleAssignments.set(i, kd === 0 ? css[v]
        : kd === 1 ? { color: col(smi(v)), lineType: "continuous", widthMm: 0.25 }
        : kd === 2 ? { color: "#000000", lineType: "continuous", widthMm: 0.25, hatch: fhs[v] }
        : kd === 3 ? { color: "#000000", lineType: "continuous", widthMm: 0.25, other: fos[v] }
        : { color: col(smi(v)), lineType: "continuous", widthMm: 0.25, symbol: true });
    }
    for (let n = num(); n > 0; n--) { const i = id(), c = num(), r = num(), a = num(); T.circleGeoms.set(i, { center: pt(c), radius: r, angleDeg: a }); }
    for (let n = num(); n > 0; n--) { const i = id(), a: Point2D[] = []; for (let q = num(); q > 0; q--) a.push(pt(num())); T.polylineGeoms.set(i, a); }
    const ells: any[] = [];
    for (let n = num(); n > 0; n--) {
      const c = num(), deg = num(), a = num(), b = num(), rev = num() !== 0, cx = num(), cy = num(), mx = num(), my = num(), ratio = num(), sp = num(), ep = num();
      ells.push({ ell: true as const, cx, cy, c: pt(c), deg, a, b, rev, mx, my, ratio, sp, ep });
    }
    const ptRef = () => { const kd = num(), a = num(), b = num(); return kd === 0 ? pt(a) : new Point2D(a, b); };
    for (let n = num(); n > 0; n--) {
      const i = id(), kd = num();
      if (kd === 0) { const a = ptRef(), b = ptRef(); T.trimmedCurves.set(i, [a, b]); }
      else if (kd === 1) T.trimmedCurves.set(i, ells[num()]);
      else if (kd === 2) { const a: Point2D[] = []; for (let q = num(); q > 0; q--) a.push(pt(num())); T.trimmedCurves.set(i, { spl: a }); }
      else if (kd === 3) { const c = [num(), num(), num(), num(), num(), num(), num()]; T.trimmedCurves.set(i, { clo: c }); }
      else { const c = [num(), num(), num(), num(), num()]; T.trimmedCurves.set(i, Object.assign(c, { rev: num() !== 0 })); }
    }
    for (let n = num(); n > 0; n--) { const i = id(), r = id(), same = num() !== 0; T.compositeSegments.set(i, { ref: r, same }); }
    const ids = () => { const a: number[] = []; for (let q = num(); q > 0; q--) a.push(id()); return a; };
    for (let n = num(); n > 0; n--) { const i = id(); T.compositeCurves.set(i, ids()); }
    for (let n = num(); n > 0; n--) { const i = id(); T.symbolTargets.set(i, [id()]); }
    for (let n = num(); n > 0; n--) { const i = id(), a = num(), b = num(); T.symbolTargetScales.set(i, [a, b]); }
    for (let n = num(); n > 0; n--) { const i = id(), a = id(), b = id(); T.symbolRepMaps.set(i, { originRef: a, repRef: b }); }
    for (let n = num(); n > 0; n--) { const i = id(); T.subfigReps.set(i, ids()); }
    for (let n = num(); n > 0; n--) { const i = id(), a = num(), b = num(); T.planarExtents.set(i, { w: a, h: b }); }
    for (let n = num(); n > 0; n--) { const i = id(); T.textStyleColors.set(i, col(id())); }
    for (let n = num(); n > 0; n--) { const i = id(); T.fillAreaBoundaries.set(i, ids()); }
    for (let n = num(); n > 0; n--) T.invisible.add(id());
    const KINDS = ["terminator", "external", "marker", "marker"];
    for (let n = num(); n > 0; n--) {
      const i = id(), tip = num(), dx = num(), dy = num(), sx = num(), sy = num(), kd = num(), nm = num();
      T.arrowGeoms.set(i, { tip: pt(tip), direction: new Point2D(dx, dy), scaleX: sx, scaleY: sy, kind: KINDS[kd], symName: kd === 3 ? "" : this._symbolName(raw.get(smi(nm))) });
    }
    for (let n = num(); n > 0; n--) {
      const i = id(), at = num(), rot = num(), inst = raw.get(i);
      T.textGeoms.set(i, this._textGeom(inst, raw, P21Reader.unquote(inst.params[1]), pt(at), rot));
    }
    if (j !== tab.length) throw new Error('SXF の表の長さが合いません (' + j + ' / ' + tab.length + ')');
    // 部分図の写像 (_ap202Mapped) が番号で引く点・置き方
    const lazy = { points: { get: (r: number) => { const i = k.sxf_point_of(r); return i >= 0 ? pt(i) : undefined; } } as Ap202Tables['points'],
      axisDetails: { get: (r: number) => { const i = k.sxf_axis_of(r); return i >= 0 ? { center: pt(i), angleDeg: k.sxf_axis_angle() } : undefined; } } as Ap202Tables['axisDetails'] };
    return { raw, T: { ...T, ...lazy }, sheetWidth, sheetHeight };
  }
  /** 【追加 0.1694】P21 (AP202) の番号 → 点・様式・形などの表 (parse から分けた。中身は 0.1693 の parse の頭のまま) */
  static _ap202Tables() {
    const points = new Map();
    const axes = new Map(),
      axisDetails = new Map();
    const colors = new Map(),
      curveFonts = new Map(),
      widths = new Map();
    const curveStyles = new Map(),
      styleAssignments = new Map();
    const lineGeoms = new Map(),
      circleGeoms = new Map(),
      ellipseGeoms = new Map(),   // 【追加 0.705】楕円 (ellipseArc の形)
      polylineGeoms = new Map();
    const trimmedCurves = new Map(),
      compositeSegments = new Map(),
      compositeCurves = new Map();
    const arrowGeoms = new Map(),
      symbolTargets = new Map(),
      symbolTargetScales = new Map(),
      symbolTypeNames = new Map();
    const textGeoms = new Map(),
      planarExtents = new Map(),
      textStyleColors = new Map();
    const fillAreaBoundaries = new Map();
    const fontPatterns = new Map<number, number[]>();   // 【追加 0.872】CURVE_STYLE_FONT_PATTERN: 番号 → [線の長さ, 空きの長さ]
    const fillColours = new Map<number, string>();      // 【追加 0.872】FILL_AREA_STYLE_COLOUR・FILL_AREA_STYLE: 番号 → 色
    const fillHatches = new Map<number, Array<{ color: string; lineType: string; widthMm: number; x: number; y: number; gap: number; ang: number }>>();   // 【追加 0.974】ハッチングの線の組 (空 = Area_control で描かない)
    // 【追加 0.977】既定義ハッチング (Area_control 以外の名前) とタイルの塗りの様式。塗りつぶしにはしない (名前 = 既定義の線、空 = 外形だけ)
    const fillOther = new Map<number, { predef: string; tile?: P21Tile }>();
    const invisible = new Set<number>();                // 【追加 0.872】INVISIBILITY に並ぶ番号 (レイヤの割り当て)
    // 【追加 0.112】部分図の写像 (MAPPED_ITEM) を組み立てるための入れ物
    const symbolRepMaps = new Map();     // SYMBOL_REPRESENTATION_MAP: id -> {originRef, repRef}
    const subfigReps = new Map();        // DRAUGHTING_SUBFIGURE_REPRESENTATION: id -> [item refs]
    // 【追加 0.4171】クロソイド (CLOTHOID: 配置・パラメータ・向き) と、パターンのハッチングの模様に使う記号の置き場 (単独では描かない)
    const clothoidGeoms = new Map<number, { axis: number; A: number; dir: number }>();
    const tileOccs = new Set<number>();
    return { clothoidGeoms, tileOccs, points, axes, axisDetails, colors, curveFonts, widths, curveStyles, styleAssignments, lineGeoms, circleGeoms, ellipseGeoms, polylineGeoms, trimmedCurves, compositeSegments, compositeCurves, arrowGeoms, symbolTargets, symbolTargetScales, symbolTypeNames, textGeoms, planarExtents, textStyleColors, fillAreaBoundaries, fontPatterns, fillColours, fillHatches, fillOther, invisible, symbolRepMaps, subfigReps };
  }
  /** 【追加 0.6952】色のインスタンス (DRAUGHTING_PRE_DEFINED_COLOUR・COLOUR_RGB) の色 (_ap202Basics から分けた。中身は 0.6951 のまま) */
  static _colourOf(inst: P21Instance): string {
    if (inst.name === "DRAUGHTING_PRE_DEFINED_COLOUR") {
      const cname = P21Reader.unquote(inst.params[0]).toLowerCase();
      const cmap: Record<string, string> = {
        "red": "#ff0000",
        "green": "#00ff00",
        "blue": "#0000ff",
        "yellow": "#ffff00",
        "cyan": "#00ffff",
        "magenta": "#ff00ff",
        "white": "#ffffff",
        "black": "#000000"
      };
      return cmap[cname] || "#00ffff";
    }
    const r = Math.round(parseFloat(inst.params[1]) * 255);
    const g = Math.round(parseFloat(inst.params[2]) * 255);
    const b = Math.round(parseFloat(inst.params[3]) * 255);
    return SxfConstants.rgbToHex(r, g, b);   // 【修正 0.209】rgb() の形は色として読めず黒になっていた
  }
  /** 【追加 0.6952】記号の名前 (端末記号・既定義シンボル・点マーカ。_ap202StylesAndCurves から分けた。中身は 0.6951 のまま) */
  static _symbolName(inst: P21Instance): string {
    if (inst.name === "EXTERNALLY_DEFINED_SYMBOL") {
      const q = /'((?:[^']|'')*)'/.exec(String(inst.params[0]));
      return q ? P21Reader.unquote("'" + q[1] + "'").trim() : '';
    }
    return P21Reader.unquote(inst.params[0]);
  }
  /** 【追加 0.6952】文字 (TEXT_LITERAL_WITH_EXTENT) の表の値 (_ap202Placed から分けた。中身は 0.6951 のまま) */
  static _textGeom(inst: P21Instance, rawInstances: Map<any, any>, txt: string, pt: Point2D, rotationDeg: number) {
    // 【追加 0.117】書出し方向 (STEP の text_path)。
    //   .RIGHT. / .LEFT. = 横書き、 .DOWN. / .UP. = 縦書き。
    // 縦書きだと PLANAR_EXTENT の幅と高さの意味が入れ替わるので、
    // ここで拾っておく必要がある (下の extent の扱いを参照)。
    const pathEnum = inst.params.length >= 5 ? String(inst.params[4]).trim().toUpperCase() : '';
    // 【追加 0.1096】名前 '$$SXF_<行> <列>' に SFC の配置基点 (行 baseline/middleline/topline・列 left/centre/right) がある
    const place = /^\$\$SXF_(baseline|middleline|topline)\s+(left|centre|center|right)/i.exec(P21Reader.unquote(inst.params[0]) || '');
    // 【追加 0.2545】文字のフォント (6 つ目: EXTERNALLY_DEFINED_TEXT_FONT(IDENTIFIER('ＭＳ ゴシック'), …) など)。0.2544 までは読まず、P21 の文字にだけ
    //   フォントの名前が無かった (SFC の text_font_feature と同じく名前を持たせる。描くのは今までどおり MS ゴシック。zumen も読む)
    let font = '';
    const fi = inst.params.length >= 6 ? rawInstances.get(this.parseRef(inst.params[5])) : undefined;
    if (fi && /TEXT_FONT$/.test(fi.name) && fi.params.length) {
      const q = /'((?:[^']|'')*)'/.exec(String(fi.params[0]));
      if (q) font = P21Reader.unquote("'" + q[1] + "'").trim();
    }
    return {
      font,
      text: txt,
      position: pt,
      place: place ? { row: place[1].toLowerCase(), col: place[2].toLowerCase() } : null,
      extentRef: inst.params.length >= 7 ? this.parseRef(inst.params[6]) : -1,
      rotationDeg,
      vertical: pathEnum === '.DOWN.' || pathEnum === '.UP.'
    };
  }
  /** 【追加 0.1694】1 回目の読み: 点・置き方・色・線種・線幅・見えない番号・用紙の大きさと、ユーザ定義線種 */
  static _ap202Basics(rawInstances: Map<any, any>, T: Ap202Tables) {
    const { points, axes, axisDetails, colors, curveFonts, widths, fontPatterns, invisible } = T;
    let sheetWidth = 0,
      sheetHeight = 0;
    for (const inst of rawInstances.values()) {
      if (inst.name === "CARTESIAN_POINT") {
        const pt = this.resolveCartesianPoint(inst.params);
        if (pt) points.set(inst.id, pt);
      } else if (inst.name === "AXIS2_PLACEMENT_2D") {
        const ps = inst.params;
        if (ps.length >= 2) {
          const pt = points.get(this.parseRef(ps[1]));
          if (pt) {
            axes.set(inst.id, pt);
            let angle = 0;
            if (ps.length >= 3) {
              const dirInst = rawInstances.get(this.parseRef(ps[2]));
              if (dirInst && dirInst.name === "DIRECTION") {
                const dp = this.resolveDirectionXY(dirInst.params);
                if (dp) angle = Math.atan2(dp.y, dp.x) * 180 / Math.PI;
              }
            }
            axisDetails.set(inst.id, {
              center: pt,
              angleDeg: angle
            });
          }
        }
      } else if (inst.name === "DRAUGHTING_PRE_DEFINED_COLOUR") {
        if (inst.params.length > 0) colors.set(inst.id, this._colourOf(inst));   // 【変更 0.6952】色の値は _colourOf に分けた (部品の道と同じ式)
      } else if (inst.name === "COLOUR_RGB") {
        if (inst.params.length >= 4) colors.set(inst.id, this._colourOf(inst));
      } else if (inst.name === "DRAUGHTING_PRE_DEFINED_CURVE_FONT") {
        if (inst.params.length > 0) curveFonts.set(inst.id, P21Reader.unquote(inst.params[0]));
      } else if (inst.name === "CURVE_STYLE_FONT_PATTERN" && inst.params.length >= 2) {
        fontPatterns.set(inst.id, [parseFloat(inst.params[0]), parseFloat(inst.params[1])]);
      } else if (inst.name === "INVISIBILITY" && inst.params.length >= 1) {
        for (const ref of this.parseRefList(inst.params[0])) invisible.add(ref);
      } else if (inst.name === "LENGTH_MEASURE_WITH_UNIT") {
        if (inst.params.length > 0) {
          const val = inst.params[0].trim();
          const pStart = val.indexOf('('),
            pEnd = val.lastIndexOf(')');
          if (pStart >= 0 && pEnd > pStart) widths.set(inst.id, parseFloat(val.substring(pStart + 1, pEnd)));
        }
      } else if (inst.name === "PLANAR_BOX") {
        if (inst.params.length >= 3) {
          const w = parseFloat(inst.params[1]),
            h = parseFloat(inst.params[2]);
          if (w > sheetWidth) {
            sheetWidth = w;
            sheetHeight = h;
          }
        }
      }
    }
    // 【追加 0.872】ユーザ定義線種 CURVE_STYLE_FONT('名前',(CURVE_STYLE_FONT_PATTERN(線, 空き) の並び))。SFC の user_defined_font_feature と同じもので、
    // 名前も SFC と同じ SXF_USER_17 からにする (実物: CURVE_STYLE_FONT('dot9',(#330,#340)))。0.871 までは読まず実線だった (0.848 のレビュー C14)
    {
      let userFontNo = 16;
      for (const inst of rawInstances.values()) {
        if (inst.name !== "CURVE_STYLE_FONT" || inst.params.length < 2) continue;
        const code = ++userFontNo;
        const pitches: number[] = [];
        for (const ref of this.parseRefList(inst.params[1])) { const fp = fontPatterns.get(ref); if (fp) pitches.push(fp[0], fp[1]); else pitches.push(NaN); }
        const pat = SxfConstants.userFontPattern(pitches);
        if (pat) { SxfConstants.userFonts[code] = { name: 'SXF_USER_' + code, pattern: pat }; curveFonts.set(inst.id, 'SXF_USER_' + code); }
      }
    }
    return { sheetWidth, sheetHeight };
  }
  /** 【追加 0.1694】2 回目の読み: 線と塗りの様式、線・円・楕円・折れ線・複合曲線・記号・文字の様式・塗りの境界 */
  static _ap202StylesAndCurves(rawInstances: Map<any, any>, T: Ap202Tables) {
    const { points, axes, axisDetails, colors, curveFonts, widths, curveStyles, styleAssignments, lineGeoms, circleGeoms, ellipseGeoms, polylineGeoms, trimmedCurves, compositeSegments, compositeCurves, symbolTargets, symbolTargetScales, symbolTypeNames, planarExtents, textStyleColors, fillAreaBoundaries, fillColours, fillHatches, fillOther, symbolRepMaps, subfigReps, clothoidGeoms, tileOccs } = T;
    // 【追加 0.2542】記号の色 (SYMBOL_COLOUR(色) と SYMBOL_STYLE(名前, 記号の色))。寸法・引出線の端末記号と点マーカの色
    const symbolColours = new Map<number, string>();
    for (const inst of rawInstances.values()) {
      if (inst.name === "SYMBOL_COLOUR" && inst.params.length >= 1) {
        const c = colors.get(this.parseRef(inst.params[0]));
        if (c) symbolColours.set(inst.id, c);
        continue;
      }
      if (inst.name === "SYMBOL_STYLE" && inst.params.length >= 2) {
        const r = this.parseRef(inst.params[1]);
        const c = symbolColours.get(r) || colors.get(r);
        if (c) symbolColours.set(inst.id, c);
        continue;
      }
      if (inst.name === "CURVE_STYLE" && inst.params.length >= 4) {
        curveStyles.set(inst.id, {
          color: colors.get(this.parseRef(inst.params[3])) || "#000000",
          lineType: curveFonts.get(this.parseRef(inst.params[1])) || "CONTINUOUS",
          widthMm: widths.get(this.parseRef(inst.params[2])) || 0.25
        });
      } else if (inst.name === "FILL_AREA_STYLE_COLOUR" && inst.params.length >= 2) {
        const c = colors.get(this.parseRef(inst.params[1]));
        if (c) fillColours.set(inst.id, c);
      } else if (inst.name === "FILL_AREA_STYLE_HATCHING" && inst.params.length >= 6) {
        // 【追加 0.974】ユーザ定義ハッチング (AP202 サブセット): 線の様式, 次の線へのずれ (ONE_DIRECTION_REPEAT_FACTOR → VECTOR), 通る点, 模様の始まり, 角度 (弧度)
        const cs = curveStyles.get(this.parseRef(inst.params[1]));
        const rf = rawInstances.get(this.parseRef(inst.params[2]));
        const vec = rf && rf.params.length >= 2 ? rawInstances.get(this.parseRef(rf.params[1])) : undefined;
        const gap = vec && vec.name === "VECTOR" && vec.params.length >= 3 ? Math.abs(parseFloat(vec.params[2])) : NaN;
        const at = points.get(this.parseRef(inst.params[3]));
        const ang = parseFloat(inst.params[5]) * 180 / Math.PI;
        if (gap > 0 && at && Number.isFinite(ang)) fillHatches.set(inst.id, [{ color: cs ? cs.color : "#000000", lineType: cs ? cs.lineType : "CONTINUOUS", widthMm: cs ? cs.widthMm : 0.25, x: at.x, y: at.y, gap, ang }]);
      } else if (inst.name === "EXTERNALLY_DEFINED_HATCH_STYLE" && inst.params.length >= 1) {
        // 【追加 0.974】既定義ハッチングは Area_control (形の無い空白の領域。共通既定義要素編 1-6) だけ。描かない
        if (/area_control/i.test(String(inst.params[0]))) fillHatches.set(inst.id, []);
        // 【追加 0.977】ほかの名前 (旧版の sxf_hatch_style_1 など) は SFC と同じく既定義の線で示す。0.974〜0.976 は黒の塗りつぶしになった
        else fillOther.set(inst.id, { predef: p21StripQuotes(String(inst.params[0])).trim() });
      } else if (inst.name === "FILL_AREA_STYLE_TILES") {
        // 【追加 0.977】タイル (パターン) の塗り。0.974〜0.976 は黒の塗りつぶしになった
        // 【変更 0.4171】模様 (既定義シンボルの名前・置き場・繰り返しのベクトル・尺度・向き・色) を読み、SFC の fill_area_style_tiles_feature と同じく描く
        //   (AP202 サブセット編 2-1-33)。0.4170 までは形を読まず外形だけで、知らないシンボルは今もそう
        const tile = this.tileOf(inst, rawInstances, T);
        if (tile?.occ !== undefined) tileOccs.add(tile.occ);
        fillOther.set(inst.id, { predef: '', tile: tile || undefined });
      } else if (inst.name === "FILL_AREA_STYLE" && inst.params.length >= 2) {
        for (const ref of this.parseRefList(inst.params[1])) if (fillColours.has(ref)) { fillColours.set(inst.id, fillColours.get(ref)!); break; }
        // 【追加 0.974】ハッチング線の組 (1〜4 本)。0.973 までは色の無い塗りの様式を黒の塗りつぶしにしていて、ハッチングと Area_control の領域が真っ黒になった
        const hs = this.parseRefList(inst.params[1]).filter(r => fillHatches.has(r));
        if (hs.length && !fillColours.has(inst.id)) fillHatches.set(inst.id, hs.flatMap(r => fillHatches.get(r)!));
        else if (!fillColours.has(inst.id)) { const o = this.parseRefList(inst.params[1]).find(r => fillOther.has(r)); if (o !== undefined) fillOther.set(inst.id, fillOther.get(o)!); }
      } else if (inst.name === "PRESENTATION_STYLE_ASSIGNMENT" && inst.params.length > 0) {
        for (const ref of this.parseRefList(inst.params[0])) {
          if (curveStyles.has(ref)) {
            styleAssignments.set(inst.id, curveStyles.get(ref));
            break;
          }
          // 【修正 0.872】塗りの様式 (FILL_AREA_STYLE → FILL_AREA_STYLE_COLOUR → 色)。0.871 までは線の様式 (CURVE_STYLE) しか見ず、
          // 塗りがどれも初期値の黒になった (薄い灰色の壁の塗りが真っ黒。0.848 のレビュー C5)
          if (fillColours.has(ref)) {
            styleAssignments.set(inst.id, { color: fillColours.get(ref), lineType: "continuous", widthMm: 0.25 });
            break;
          }
          if (fillHatches.has(ref)) {   // 【追加 0.974】
            styleAssignments.set(inst.id, { color: "#000000", lineType: "continuous", widthMm: 0.25, hatch: fillHatches.get(ref) });
            break;
          }
          if (fillOther.has(ref)) {   // 【追加 0.977】
            styleAssignments.set(inst.id, { color: "#000000", lineType: "continuous", widthMm: 0.25, other: fillOther.get(ref) });
            break;
          }
          // 【追加 0.2542】記号の様式 (SYMBOL_STYLE → SYMBOL_COLOUR → 色)。0.2541 までは読まず、端末記号・点マーカがいつも黒になった
          //   (見本 D1GA003Z の赤い点マーカ)。線の太さは記号の様式に無いので、端末記号は寸法線・引出線の太さを使う (_ap202Entities)
          if (symbolColours.has(ref)) {
            styleAssignments.set(inst.id, { color: symbolColours.get(ref), lineType: "continuous", widthMm: 0.25, symbol: true });
            break;
          }
        }
      } else if (inst.name === "LINE" && inst.params.length >= 3) {
        const start = points.get(this.parseRef(inst.params[1]));
        const vecInst = rawInstances.get(this.parseRef(inst.params[2]));
        if (start && vecInst && vecInst.name === "VECTOR" && vecInst.params.length >= 3) {
          const dirInst = rawInstances.get(this.parseRef(vecInst.params[1]));
          const mag = parseFloat(vecInst.params[2]);
          if (dirInst && dirInst.name === "DIRECTION") {
            const dp = this.resolveDirectionXY(dirInst.params);
            if (dp) {
              const len = Math.sqrt(dp.x * dp.x + dp.y * dp.y);
              if (len > 0) lineGeoms.set(inst.id, {
                start: start,
                direction: new Point2D(dp.x / len, dp.y / len),
                length: mag
              });
            }
          }
        }
      } else if (inst.name === "CIRCLE" && inst.params.length >= 3) {
        const axisRef = this.parseRef(inst.params[1]);
        const center = axes.get(axisRef);
        // 【追加 0.680】置き方の向き (ref_direction) の角度。円周上の位置 (媒介変数) の 0 はこの向き。0.653 までは中心だけを取り、
        // 向きが (1, 0) でない円の TRIMMED_CURVE (円弧) が、回った位置に描かれた
        if (center) circleGeoms.set(inst.id, {
          center: center,
          radius: parseFloat(inst.params[2]),
          angleDeg: axisDetails.get(axisRef)?.angleDeg || 0
        });
      } else if (inst.name === "ELLIPSE" && inst.params.length >= 4) {
        // 【追加 0.705】楕円 (ELLIPSE: 置き方・semi_axis_1・semi_axis_2)。0.701 までは読まず、楕円と楕円の TRIMMED_CURVE (楕円弧) が
        // 図面から消えた (0.680 のレビューの P21 の楕円と楕円弧)。全周は図形の番号のまま trimmedCurves に入れる (下の ellipseArc)
        const axisRef = this.parseRef(inst.params[1]);
        const center = axes.get(axisRef);
        const e = center ? P21Ap202Parser.ellipseArc(center, axisDetails.get(axisRef)?.angleDeg || 0, parseFloat(inst.params[2]), parseFloat(inst.params[3]), 0, 2 * Math.PI, false) : null;
        if (e) { ellipseGeoms.set(inst.id, e); trimmedCurves.set(inst.id, e); }
      } else if (inst.name === "POLYLINE" && inst.params.length >= 2) {
        const pts = this.parseRefList(inst.params[1]).map(ref => points.get(ref)).filter(p => p);
        if (pts.length >= 2) polylineGeoms.set(inst.id, pts);
      } else if ((inst.name === "BEZIER_CURVE" || inst.name === "B_SPLINE_CURVE") && inst.params.length >= 3) {
        // 【追加 0.4171】スプライン (AP202 サブセット編 2-1-18: BEZIER_CURVE(' ',3,(制御点…),…))。SXF のレベル 1・2 の B スプラインはベジェだけなので同じに読む。
        //   0.4170 までは読まず、SFC の spline_feature にあたる曲線が P21 では消えていた (bdf の shapes.p21・zumen の features.p21)
        const pts = this.parseRefList(inst.params[2]).map(ref => points.get(ref)).filter(p => p);
        if (pts.length >= 2) trimmedCurves.set(inst.id, { spl: pts });
      } else if (inst.name === "CLOTHOID" && inst.params.length >= 3) {
        // 【追加 0.4171】クロソイド (2-1-19: CLOTHOID(名前,配置,パラメータ) を TRIMMED_CURVE で切る)。向き (0 反時計廻り・1 時計廻り) は名前に書く出力が多い (bdf・zumen)
        const nm = P21Reader.unquote(inst.params[0]).trim();
        clothoidGeoms.set(inst.id, { axis: this.parseRef(inst.params[1]), A: parseFloat(inst.params[2]), dir: nm === '1' ? 1 : nm === '0' ? 0 : -1 });
      } else if (inst.name === "COMPOSITE_CURVE_SEGMENT" && inst.params.length >= 3) {
        // 【変更 0.475】向き (same_sense) も持つ。.F. の区間は、元の曲線を逆にたどる
        compositeSegments.set(inst.id, { ref: this.parseRef(inst.params[2]), same: String(inst.params[1]).trim().toUpperCase() !== '.F.' });
      } else if (inst.name === "COMPOSITE_CURVE" && inst.params.length >= 2) {
        compositeCurves.set(inst.id, this.parseRefList(inst.params[1]));
      } else if (inst.name === "SYMBOL_TARGET" && inst.params.length >= 4) {
        symbolTargets.set(inst.id, [this.parseRef(inst.params[1])]);
        symbolTargetScales.set(inst.id, [parseFloat(inst.params[2]), parseFloat(inst.params[3])]);
      } else if (inst.name === "SYMBOL_REPRESENTATION_MAP" && inst.params.length >= 2) {
        // 【追加 0.112】部分図の写像元 (原点の配置と、図形一式を持つ表現)
        symbolRepMaps.set(inst.id, {
          originRef: this.parseRef(inst.params[0]),
          repRef: this.parseRef(inst.params[1])
        });
      } else if (inst.name === "DRAUGHTING_SUBFIGURE_REPRESENTATION" && inst.params.length >= 2) {
        // 【追加 0.112】部分図に属する図形要素の一覧
        subfigReps.set(inst.id, this.parseRefList(inst.params[1]));
      } else if (inst.name === "PRE_DEFINED_TERMINATOR_SYMBOL" && inst.params.length > 0) {
        // 寸法線の端末記号 (矢印・斜線など)
        symbolTypeNames.set(inst.id, {
          kind: "terminator",
          name: this._symbolName(inst)
        });
      } else if (inst.name === "EXTERNALLY_DEFINED_SYMBOL" && inst.params.length > 0) {
        // 【追加 0.4171】既定義シンボル (2-1-22: DEFINED_SYMBOL の定義が EXTERNALLY_DEFINED_SYMBOL(IDENTIFIER('名前'),…))。SFC と同じく名前を小さな文字で置く。
        //   0.4170 までは知らない記号として点マーカの印にした
        symbolTypeNames.set(inst.id, { kind: "external", name: this._symbolName(inst) });
      } else if (inst.name === "PRE_DEFINED_POINT_MARKER_SYMBOL" && inst.params.length > 0) {
        // 【追加 0.113】点マーカー ('dot' など)。
        // 端末記号とは別物で、矢印として描いてはいけない。
        symbolTypeNames.set(inst.id, {
          kind: "marker",
          name: this._symbolName(inst)
        });
      } else if (inst.name === "PLANAR_EXTENT" && inst.params.length >= 3) {
        planarExtents.set(inst.id, {
          w: parseFloat(inst.params[1]),
          h: parseFloat(inst.params[2])
        });
      } else if (inst.name === "TEXT_STYLE_FOR_DEFINED_FONT" && inst.params.length > 0) {
        const c = colors.get(this.parseRef(inst.params[0]));
        if (c) textStyleColors.set(inst.id, c);
      } else if (inst.name === "ANNOTATION_FILL_AREA" && inst.params.length >= 1) {
        const refs = this.parseRefList(inst.params[inst.params.length > 1 ? 1 : 0]);
        if (refs.length > 0) fillAreaBoundaries.set(inst.id, refs);
      }
    }
  }
  /** 【追加 0.1694】3 回目の読み: 切った曲線 (円弧・楕円弧・線分)・記号の置き場所・文字 */
  static _ap202Placed(rawInstances: Map<any, any>, T: Ap202Tables) {
    const { points, axes, axisDetails, lineGeoms, circleGeoms, ellipseGeoms, trimmedCurves, arrowGeoms, symbolTargets, symbolTargetScales, symbolTypeNames, textGeoms, clothoidGeoms } = T;
    for (const inst of rawInstances.values()) {
      if (inst.name === "TRIMMED_CURVE" && inst.params.length >= 6) {
        const basisRef = this.parseRef(inst.params[1]);
        const masterRep = inst.params[5].trim();
        if (lineGeoms.has(basisRef)) {
          const lg = lineGeoms.get(basisRef);
          if (masterRep.includes("CARTESIAN")) {
            const s = points.get(this.extractRefFromTrim(inst.params[2])) || lg.start;
            const e = points.get(this.extractRefFromTrim(inst.params[3])) || new Point2D(lg.start.x + lg.direction.x * lg.length, lg.start.y + lg.direction.y * lg.length);
            trimmedCurves.set(inst.id, [s, e]);
          } else {
            let p1 = this.extractParamValue(inst.params[2]),
              p2 = this.extractParamValue(inst.params[3]);
            if (Number.isNaN(p1)) p1 = 0;
            if (Number.isNaN(p2)) p2 = lg.length;
            trimmedCurves.set(inst.id, [new Point2D(lg.start.x + lg.direction.x * p1, lg.start.y + lg.direction.y * p1), new Point2D(lg.start.x + lg.direction.x * p2, lg.start.y + lg.direction.y * p2)]);
          }
        } else if (ellipseGeoms.has(basisRef)) {
          // 【追加 0.705】楕円弧。端は媒介変数 (ラジアン) か、楕円上の点 (媒介変数に直す)。.F. は円弧と同じく始まりと終わりを入れ替える
          const eg = ellipseGeoms.get(basisRef);
          const at = (k: number) => {
            const v = this.extractParamValue(inst.params[k]);
            if (!Number.isNaN(v)) return v;
            const pt = points.get(this.extractRefFromTrim(inst.params[k]));
            return pt ? P21Ap202Parser.ellipseParamOf(eg, pt) : NaN;
          };
          const sa = at(2), ea = at(3), rev = (inst.params.length > 4 ? inst.params[4].trim() : '.T.') === '.F.';
          if (!Number.isNaN(sa) && !Number.isNaN(ea)) {
            const arc = P21Ap202Parser.ellipseArc(eg.c, eg.deg, eg.a, eg.b, rev ? ea : sa, rev ? sa : ea, rev);
            if (arc) trimmedCurves.set(inst.id, arc);
          }
        } else if (clothoidGeoms.has(basisRef)) {
          // 【追加 0.4171】クロソイド。切る所は曲線長 (名前 '始め,終わり' か PARAMETER_VALUE)。向きは名前 (無ければ sense_agreement: .T. 反時計廻り)
          const cl = clothoidGeoms.get(basisRef)!, at = axes.get(cl.axis) || points.get(cl.axis);
          const nm = /^\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*$/.exec(P21Reader.unquote(inst.params[0]));
          const l0 = nm ? parseFloat(nm[1]) : this.extractParamValue(inst.params[2]), l1 = nm ? parseFloat(nm[2]) : this.extractParamValue(inst.params[3]);
          const dir = cl.dir >= 0 ? cl.dir : (inst.params.length > 4 && inst.params[4].trim() === '.F.' ? 1 : 0);
          if (at && Number.isFinite(l0) && Number.isFinite(l1)) trimmedCurves.set(inst.id, { clo: [at.x, at.y, cl.A, dir, axisDetails.get(cl.axis)?.angleDeg || 0, l0, l1] });
        } else if (circleGeoms.has(basisRef)) {
          const cg = circleGeoms.get(basisRef);
          const sa = this.extractParamValue(inst.params[2]),
            ea = this.extractParamValue(inst.params[3]);
          // 【重大バグ修正】STEP標準のsense_agreementフラグ(.T./.F.)を全く読んでおらず、
          // .F.(逆方向)の円ベースTRIMMED_CURVEが常に本来と逆の掃引方向(補角側)で
          // 描画されていた。実データで.F.のケースを確認し、開始・終了角をスワップする。
          const senseAgreement = inst.params.length > 4 ? inst.params[4].trim() : '.T.';
          if (!Number.isNaN(sa) && !Number.isNaN(ea)) {
            // 【変更 0.680】円の置き方の向きの角度を足す
            const rot = Number.isFinite(cg.angleDeg) ? cg.angleDeg : 0;
            let saDeg = sa * 180 / Math.PI + rot,
              eaDeg = ea * 180 / Math.PI + rot;
            if (senseAgreement === '.F.') {
              const tmp = saDeg;
              saDeg = eaDeg;
              eaDeg = tmp;
            }
            // 【変更 0.475】.F. で入れ替えたものは、反時計回りに描く向きと曲線の向きが逆 (複合曲線の点列にするとき使う)
            trimmedCurves.set(inst.id, Object.assign([cg.center.x, cg.center.y, cg.radius, saDeg, eaDeg], { rev: senseAgreement === '.F.' }));
          }
        }
      } else if (inst.name === "DEFINED_SYMBOL" && inst.params.length >= 3) {
        const symbolRef = this.parseRef(inst.params[1]),
          targetRef = this.parseRef(inst.params[2]);
        const targetAxisRefs = symbolTargets.get(targetRef),
          targetScales = symbolTargetScales.get(targetRef);
        if (targetAxisRefs && targetScales) {
          const axisRef = targetAxisRefs[0],
            tip = axes.get(axisRef) || points.get(axisRef),
            ap = axisDetails.get(axisRef);
          if (tip) {
            const angle = ap ? ap.angleDeg * Math.PI / 180 : 0;
            // 【追加 0.113】記号の種類を持たせる。
            // 0.112 まで種類を見ておらず、全ての DEFINED_SYMBOL を
            // 矢印として描いていた。
            const sym = symbolTypeNames.get(symbolRef);
            arrowGeoms.set(inst.id, {
              tip: tip,
              direction: new Point2D(Math.cos(angle), Math.sin(angle)),
              scaleX: targetScales[0],
              scaleY: targetScales[1],
              kind: sym ? sym.kind : "marker",
              symName: sym ? sym.name : ""
            });
          }
        }
      } else if (inst.name === "TEXT_LITERAL_WITH_EXTENT" && inst.params.length >= 3) {
        const txt = P21Reader.unquote(inst.params[1]),
          ptRef = this.parseRef(inst.params[2]);
        const pt = points.get(ptRef) || axes.get(ptRef),
          ap = axisDetails.get(ptRef);
        const tg = this._textGeom(inst, rawInstances, txt, pt, ap ? ap.angleDeg : 0);   // 【変更 0.6952】値は _textGeom に分けた (部品の道と同じ式)
        if (pt && txt) textGeoms.set(inst.id, tg);
      }
    }
  }
  /** 【追加 0.1694】表記要素 (STYLED_ITEM) から図形を作り、レイヤを割り当てる */
  static _ap202Entities(rawInstances: Map<any, any>, complexMeta: Map<any, any>, layers: Record<string, CadLayer>, T: Ap202Tables) {
    const { styleAssignments, circleGeoms, polylineGeoms, trimmedCurves, compositeSegments, compositeCurves, arrowGeoms, textGeoms, planarExtents, textStyleColors, fillAreaBoundaries, invisible, tileOccs } = T;
    const entities = [],
      entityToInstanceId = new Map(),
      instanceIdToLayer = new Map();
    // 【追加 0.872】塗りの外形の複合曲線を、それを使う塗りと同じ所に置くための表 (下の 2 か所で使う。0.848 のレビュー C13)
    const curveStyled = new Map<number, number>();   // 複合曲線の番号 → それを描く STYLED_ITEM の番号
    const curveUser = new Map<number, number>();     // 複合曲線の番号 → それを外形・中抜きに使う塗りの STYLED_ITEM の番号
    for (const inst of rawInstances.values()) {
      if (inst.name.includes("STYLED_ITEM") && inst.params.length >= 2) {
        // 【追加 0.974】INVISIBILITY に並ぶ表記要素 (SFC の composite_curve_org_feature の表示 = 0 にあたる、塗り・ハッチングの外形) は描かない。
        // 0.973 まではレイヤの割り当てにだけ使い、隠した外形の線が出た (見本 20 図面で 120 本)
        if (invisible.has(inst.id)) continue;
        if (tileOccs.has(inst.id)) continue;   // 【追加 0.4171】パターンのハッチングの模様の記号 (ハッチングの中で描く)
        const geomRef = this.parseRef(inst.params[inst.params.length - 1]),
          styleRefs = this.parseRefList(inst.params[inst.params.length - 2]);
        let color = "#000000",
          lineTypeName = "CONTINUOUS",
          lineWidth = 0.25,
          hatchLines: Array<{ color: string; lineType: string; widthMm: number; x: number; y: number; gap: number; ang: number }> | undefined;
        let fillOtherStyle: { predef: string; tile?: P21Tile } | undefined;
        for (const ref of styleRefs) {
          if (styleAssignments.has(ref)) {
            const sa = styleAssignments.get(ref);
            color = sa.color;
            lineTypeName = this.mapCurveFontToLineType(sa.lineType);
            lineWidth = sa.widthMm;
            hatchLines = sa.hatch;
            fillOtherStyle = sa.other;
            break;
          }
        }
        // 【追加 0.2542】端末記号 (矢印など) の線は、付いている寸法線・引出線の太さで描く (SFC の寸法・引出線と同じ。記号の様式には太さが無い)。
        //   0.2541 までは黒・0.25 mm だった。色は記号の様式 (SYMBOL_COLOUR) に無ければ寸法線の色
        const termOf = complexMeta.get(inst.id)?.termOf;
        if (termOf !== undefined && termOf >= 0) {
          const cur = rawInstances.get(termOf);
          if (cur && cur.name.includes("STYLED_ITEM") && cur.params.length >= 2) {
            const csa = this.parseRefList(cur.params[cur.params.length - 2]).map(r => styleAssignments.get(r)).find(x => x && !x.symbol);
            if (csa) {
              lineWidth = csa.widthMm;
              if (!styleRefs.some(r => styleAssignments.get(r)?.symbol)) color = csa.color;
            }
          }
        }
        const props = EntityProperties.of("0", color, lineTypeName, lineWidth);
        // 【修正 0.1096】引出線の端末記号 (LEADER_TERMINATOR) の置き方の向きは、矢の先から引出線の側を向く (寸法の端末記号と逆)。0.1095 までは寸法と同じに読み、
        //   引出線の矢印が逆向きに出た (見本 20 図面の P21 で 700 個あまり。SFC の label_feature・balloon_feature と比べた)
        const ag = arrowGeoms.get(geomRef);
        const aGeoms = ag && complexMeta.get(inst.id)?.types?.has("LEADER_TERMINATOR")
          ? new Map([[geomRef, { ...ag, direction: new Point2D(-ag.direction.x, -ag.direction.y) }]]) : arrowGeoms;
        // 【修正 0.2542】角度寸法・弧長寸法の寸法線 (DIMENSION_CURVE の円の TRIMMED_CURVE) は、仕様書 (AP202 サブセット編) で sense_agreement が
        //   .T. (反時計回り) に決まっている。国土交通省の見本 (SCADEC の出力) は .F. と書くので、それに従うと残りの側 (270° など) を描いた
        //   (見本 D1SW002Z で 6 本、D2VP001Z で 5 本。SFC では短い側)。寸法線は .F. でも反時計回りに描く (bdf と同じ)
        let tcs = trimmedCurves;
        const tc = trimmedCurves.get(geomRef);
        if (tc && tc.rev && tc.length === 5 && complexMeta.get(inst.id)?.types?.has("DIMENSION_CURVE")) {
          tcs = new Map([[geomRef, Object.assign([tc[0], tc[1], tc[2], tc[4], tc[3]], { rev: false })]]);   // 円弧はこの 1 つだけを引く
        }
        let got = this.resolveAp202Geometry(geomRef, props, tcs, polylineGeoms, compositeCurves, compositeSegments, circleGeoms, aGeoms, fillAreaBoundaries);
        // 【追加 0.974】ハッチングの塗りの様式なら、塗りつぶしではなく線の組ごとのハッチングにする (SFC の fill_area_style_hatching_feature と同じ形)。Area_control は描かない
        if (hatchLines && got instanceof CadHatch) {
          const b = got.boundariesArr;
          got = hatchLines.map(l => {
            const lt = this.mapCurveFontToLineType(l.lineType), r = l.ang * Math.PI / 180;
            const h = new CadHatch(b, CadHatch.HatchType.LINE_PATTERN, "", l.ang, l.gap, EntityProperties.of("0", l.color, lt, l.widthMm));
            h.patLines = [{ a: l.ang, x: l.x, y: l.y, dx: -Math.sin(r) * l.gap, dy: Math.cos(r) * l.gap, dash: (SxfConstants.buildLineTypeMap()[lt] || []).slice() }];
            h.patPaper = true;
            return h;
          });
          if (!got.length) got = null;
        } else if (fillOtherStyle && got instanceof CadHatch) {
          // 【追加 0.977】既定義ハッチングは SFC と同じく既定義の線、タイルは外形だけ
          const b = got.boundariesArr, nm = fillOtherStyle.predef, tl = fillOtherStyle.tile;
          const tp = tl?.color ? EntityProperties.of(props.layerName, tl.color, 'CONTINUOUS', props.lineWeightMm) : props;
          const segs = tl ? SxfHatchParser.tileSegments(tl.name, tl.ox, tl.oy, tl.v1, tl.a1, tl.v2, tl.a2, tl.sx, tl.sy, tl.ang, b) : null;
          got = nm ? new CadHatch(b, CadHatch.HatchType.PREDEFINED, nm, SxfHatchParser.resolvePredefHatchAngle(nm), 5.0, props)
            : segs ? segs.map(([p, q]) => new CadLine(p, q, tp))   // 【追加 0.4171】パターンの模様
            : b.map(l => new CadPolyline(l.map(q => new CadPolyline.Vertex(q)), true, props));
          if (Array.isArray(got) && !got.length) got = null;
        }
        const entity = Array.isArray(got) ? got[0] : got;
        if (entity) {
          for (const e of Array.isArray(got) ? got : [entity]) { entities.push(e); entityToInstanceId.set(e, inst.id); }   // 【変更 0.974】点マーカは線が何本か
          if (compositeCurves.has(geomRef)) curveStyled.set(geomRef, inst.id);
          if (fillAreaBoundaries.has(geomRef)) for (const b of fillAreaBoundaries.get(geomRef)) if (!curveUser.has(b)) curveUser.set(b, inst.id);
        }
        if (textGeoms.has(geomRef)) {
          const textGeom = textGeoms.get(geomRef);
          let textColor = "#000000";
          for (const ref of styleRefs) {
            // 【修正 0.872】文字の様式は PRESENTATION_STYLE_ASSIGNMENT((#A)) → #A = ( TEXT_STYLE(' ',#B) … ) → #B = TEXT_STYLE_FOR_DEFINED_FONT(色) とたどる。
            // 0.871 までは様式の割り当ての番号をそのまま色の表で引いていて当たらず、文字がどれも黒になった (0.848 のレビュー C6)
            const viaStyle = this.textColourOf(ref, rawInstances, complexMeta, textStyleColors);
            if (viaStyle) {
              textColor = viaStyle;
              break;
            }
            if (textStyleColors.has(ref)) {
              textColor = textStyleColors.get(ref);
              break;
            }
            if (styleAssignments.has(ref)) {
              textColor = styleAssignments.get(ref).color;
              break;
            }
          }
          // =====================================================================================
          // 【重大修正 0.117】縦書きのとき PLANAR_EXTENT の幅と高さは
          // 意味が入れ替わる。
          //
          // PLANAR_EXTENT(名前, 幅, 高さ) は「文字が占める外接矩形」であって
          // 文字高そのものではない。横書きなら 幅=文字列長 / 高さ=文字高、
          // 縦書きなら 幅=文字高 / 高さ=文字列長 になる。
          // 0.116 まで常に高さを文字高として読んでいたため、縦書きの
          // 文字列が「文字数ぶん巨大な横書き」として描かれていた。
          // 実データ (texttest.p21):
          //   PLANAR_EXTENT(' ',1200,8700) の縦書き 3 件が
          //   文字高 87mm / 49.5mm と解釈されていた (正しくは 12mm)。
          //   同じ図面の SFC 版は 25 文字すべて 12mm。
          // これは 0.103 で SFC 側に入れた修正 (text_string_feature の
          // [6]/[7] が縦書きで入れ替わる) と全く同じ話で、
          // AP202 側だけ手当てが漏れていた。
          // =====================================================================================
          const extent = planarExtents.get(textGeom.extentRef);
          const isVert = !!textGeom.vertical;
          let th = 3.5, fitLen = 0;
          if (extent) {
            th = isVert ? extent.w : extent.h;
            fitLen = isVert ? extent.h : extent.w;
          }
          // 【修正 0.872】横書きの文字の置き方の点は、文字の枠の左の辺の中点 (SXF の AP202 は 'baseline left' と書くが、SFC の配置基点 1 = 左下から、
          // 文字の上の向きへ高さの半分の所。同じ図面の SFC・JWW・DXF と比べて、見本の 99 個が全部そうだった)。0.871 まではこの点をベースラインの左端として描き、
          // 文字が高さの半分だけ上にずれた (0.848 のレビュー C4)。SFC と同じ「左・下」の点に直して持つ (描画は SFC と同じ道を通る)。縦書きは見本が無いので今までどおり
          // 【修正 0.1096】0.872 は名前を見ずにいつも「左・下」に戻していたので、名前が middleline・topline の文字 (表題欄の中央寄せなど) が
          //   SFC 版より文字の高さだけ下にずれた (見本 20 図面で 2,700 個余り)。名前 '$$SXF_<行> <列>' から SFC の配置基点を読み、
          //   書き手のずらし (文字の上の向きへ 行 baseline +1/2・middleline −1/2・topline −1 × 高さ) を戻す。見本 20 図面で SFC 版と同じ所になる
          let tx = textGeom.position.x, ty = textGeom.position.y, tha = 0, tva = 0;
          if (!isVert && Number.isFinite(th) && th > 0) {
            const tr = (textGeom.rotationDeg || 0) * Math.PI / 180;
            const pl = textGeom.place;
            const row = pl ? pl.row : 'baseline';
            const off = row === 'topline' ? -1 : row === 'middleline' ? -0.5 : 0.5;
            tx += Math.sin(tr) * th * off;
            ty -= Math.cos(tr) * th * off;
            tva = row === 'topline' ? 3 : row === 'middleline' ? 2 : 1;
            tha = !pl || pl.col === 'left' ? 0 : pl.col === 'right' ? 2 : 1;
          }
          const textEntity = new CadText(new Point2D(tx, ty), th, textGeom.text, textGeom.rotationDeg, 1.0, textGeom.font || "", tha, tva, new Point2D(tx, ty), isVert, EntityProperties.of("0", textColor, "CONTINUOUS", 0.25));
          // 文字列長を渡しておくと、描画側が SFC と同じ等幅組版を行う。
          if (Number.isFinite(fitLen) && fitLen > 0) textEntity.fitW = fitLen;
          // 【追加 0.1099】字間と斜体 (SFC の text_string_feature の [8] 文字間隔・[10] スラント角と同じもの)。0.1098 までは読まず、
          //   字間を空けた表題・斜体の文字が P21 では詰まって・まっすぐに出た
          const ts = this.textSpacingSlant(styleRefs, rawInstances, complexMeta);
          if (Number.isFinite(ts.spacing) && ts.spacing !== 0) textEntity.fitSp = ts.spacing;
          if (Number.isFinite(ts.slantDeg) && Math.abs(ts.slantDeg) > 1e-9 && Math.abs(ts.slantDeg) < 90) textEntity.oblique = ts.slantDeg;
          textEntity.literal = true;   // 【追加 0.475】書式の除去をしない (SXF・JWW の文字)
          entities.push(textEntity);
          entityToInstanceId.set(textEntity, inst.id);
        }
      } else if (inst.name === "PRESENTATION_LAYER_ASSIGNMENT" && inst.params.length >= 3) {
        const layerName = P21Reader.unquote(inst.params[0]);
        if (!layerName.startsWith("$$SXF_dummy")) {
          // 【修正 0.872】INVISIBILITY に並ぶレイヤは非表示で作る。0.871 までは読まず、隠してあったレイヤ (jw_cad の「補助線」など) が出た (0.848 のレビュー C9)
          layers[layerName] = new CadLayer(layerName, CadColor.byIndex(7), !invisible.has(inst.id), true);
          for (const ref of this.parseRefList(inst.params[2])) instanceIdToLayer.set(ref, layerName);
        }
      }
    }
    // 【追加 0.2542】寸法・引出線 (DRAUGHTING_CALLOUT) の部品のうちレイヤの割り当てに載らないもの (補助線 PROJECTION_CURVE・端末記号・引出線の線など) は、
    //   同じ寸法の部品 (寸法線・文字) か寸法そのもののレイヤに置く (SFC の寸法・引出線は全体で 1 つのレイヤ)。0.2541 まではレイヤ「0」に置き、
    //   寸法のレイヤを隠しても補助線と矢印が残った (見本 D0LS004Z で矢印 2,741 個・線 2,580 本)。入れ子の寸法もたどる
    for (let pass = 0; pass < 4; pass++) {
      let added = 0;
      for (const [cid, meta] of complexMeta) {
        if (!meta || !meta.calloutRefs || !meta.calloutRefs.length) continue;
        let ln = instanceIdToLayer.get(cid);
        if (ln === undefined) for (const r of meta.calloutRefs) if (instanceIdToLayer.has(r)) { ln = instanceIdToLayer.get(r); break; }
        if (ln === undefined) continue;
        if (!instanceIdToLayer.has(cid)) { instanceIdToLayer.set(cid, ln); added++; }
        for (const r of meta.calloutRefs) if (!instanceIdToLayer.has(r)) { instanceIdToLayer.set(r, ln); added++; }
      }
      if (!added) break;
    }
    // 【修正 0.872】塗りの外形の複合曲線は、どの部分図の一覧にもレイヤにも載っていない (SFC の複合曲線定義と同じ「定義」)。それを使う塗りと同じレイヤ・同じ部分図に置く。
    // 0.871 までは図面の直下に、部分図の尺度を受けない座標のまま残っていた (見本で 79 本。用紙のはるか外)
    for (const [curve, styled] of curveStyled) {
      const user = curveUser.get(curve);
      if (user !== undefined && !instanceIdToLayer.has(styled) && instanceIdToLayer.has(user)) instanceIdToLayer.set(styled, instanceIdToLayer.get(user));
    }
    // 【変更 0.112】差し替えの最中に entityToInstanceId を書き換えるので、
    // 反復対象は先に配列へ写してから回す。
    // 【性能改善 0.120】replaceEntityProps() 内の entities.indexOf(old) は
    // 配列の線形探索で、この差し替えはレイヤを持つほぼ全要素に対して行われる
    // ため、要素数の多い AP202 モードの STEP では実質 O(要素数²) になっていた。
    // entity→index の対応表を一度だけ作っておき、差し替えのたびに O(1) で
    // 引けるようにする(replaceEntityProps 側で差し替え後の対応も更新する)。
    const entityIndexMap = new Map();
    entities.forEach((e, i) => entityIndexMap.set(e, i));
    for (const [entity, instId] of [...entityToInstanceId.entries()]) {
      if (instanceIdToLayer.has(instId)) {
        const layerName = instanceIdToLayer.get(instId),
          oldProps = entity.properties();
        const np = EntityProperties.of(layerName, oldProps.color, oldProps.lineTypeName, oldProps.lineWeightMm);
        if (oldProps.fixAt) np.fixAt = oldProps.fixAt;   // 【追加 0.974】用紙に固定する記号
        this.replaceEntityProps(entities, entity, np, entityToInstanceId, entityIndexMap);
      }
    }
    return { entities, entityToInstanceId, curveStyled, curveUser };
  }
  /** 【追加 0.1694】部分図の写像 (MAPPED_ITEM) を当てる。写像の図形をブロックに入れ、entities には CadInsert を置く */
  static _ap202Mapped(rawInstances: Map<any, any>, complexMeta: Map<any, any>, blocks: Record<string, CadBlock>, entities: CadEntity[], entityToInstanceId: Map<any, any>, curveStyled: Map<number, number>, curveUser: Map<number, number>, T: Ap202Tables) {
    const { points, axisDetails, symbolTargets, symbolTargetScales, symbolRepMaps, subfigReps } = T;
    // 【変更 0.974】寸法 (LINEAR_DIMENSION の DIMENSION_CALLOUT_RELATIONSHIP) から CadDimension を作るのをやめた。寸法線・補助線・矢印・文字は、
    // それぞれの表記要素 (DIMENSION_CURVE・PROJECTION_CURVE・端末記号・ANNOTATION_TEXT_OCCURRENCE) として上で描いてある。0.973 までは
    // 寸法線をもう 1 本と小さな矢じりを、黒・0.25 mm・レイヤ 0 で重ねて描き、レイヤを隠した寸法の上にも残った (見本 20 図面の P21 で 1,478 個。SFC の直線寸法の数と同じ)
    // =============================================================================================
    // 【重大修正 0.112】部分図の写像 (MAPPED_ITEM) を適用する
    //
    // SXF の AP202 モードでは、図形は「モデル座標」で書かれ、用紙のどこに
    // どの縮尺で載せるかを MAPPED_ITEM が持っている:
    //   #157540 = ( … MAPPED_ITEM(#157490, #157530) … )
    //   #157490 = SYMBOL_REPRESENTATION_MAP(#157470, #157480)      写像元
    //   #157480 = DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FM_-GLay-0-', (図形…))
    //   #157530 = SYMBOL_TARGET(' ', #157520, 0.005, 0.005)        配置先と倍率
    // 0.005 は縮尺 1/200 のこと。
    //
    // 0.111 まではこの写像を全く見ていなかったため、図形はモデル座標
    // (実データで 0〜90,141mm) のまま、用紙は A3 (420×297mm) として扱われ、
    // 図面全体が用紙のはるか外に置かれていた。解析自体は成功するので
    // ステータスバーには「図形 1,708 / レイヤ 10」と出るのに、
    // サムネイルも主表示も真っ白、という症状になっていた。
    // AP202 モードの P21 は全滅で、フィーチャモードの P21 だけが
    // 正しく出ていたため、これまでの回帰試験では見つからなかった
    // (手持ちの試験ファイルがフィーチャモードばかりだった)。
    //
    // 直し方は、同じ図面の SFC (フィーチャモード) 版と同じ形にすること。
    // 写像に属する図形をブロックへ入れ、倍率付きの CadInsert で用紙に貼る。
    // 描画時の座標変換は既存の実績あるコードがそのまま効く。
    // =============================================================================================
    // 【追加 0.1098】部分図・作図グループの名前 ('$$SXF_G_' などを除いたもの) → ブロック。属性付加機構 ($$ATRF$$・$$ATRU$$) のラスタと SAF の名前を探すのに使う
    const namedBlocks: Record<string, CadBlock> = {};
    const geoBlocks: string[] = [];   // 【追加 0.7901】測地座標系の部分図 ($$SXF_FG_) のブロック。中の座標は平面直角座標 (mm)
    {
      // 【性能改善 0.120】以前は MAPPED_ITEM 1 件ごとに entities 全体を
      // 走査して inBlock/rest へ振り分け、そのたびに entities を作り直して
      // いたため、写像の数だけ配列全体を舐める O(要素数×写像数) になって
      // いた。写像→対象インスタンス id の対応を先に 1 回で集約してから、
      // entities は 1 回だけ走査する形に変える。
      // (同じインスタンス id が複数の写像の itemRefs に載っている場合、
      //  従来コードは「先に処理した写像が先取りする」動きだったので、
      //  対応表への登録も先勝ちにして挙動を合わせる。)
      let mapSeq = 0;
      const mapInfos = [];
      const refToMapInfo = new Map();
      // 【追加 0.1096】写像 (MAPPED_ITEM) を表記する STYLED_ITEM の番号。部分図の一覧には写像そのものでなくこちらが載る
      const styledOf = new Map<number, number>();
      for (const inst of rawInstances.values()) {
        if (!inst.name.includes("STYLED_ITEM") || inst.params.length < 2) continue;
        styledOf.set(this.parseRef(inst.params[inst.params.length - 1]), inst.id);
      }
      const infoBySrm = new Map<number, any>();
      for (const [cid, meta] of complexMeta) {
        if (!meta || !meta.mappedItem) continue;
        const srm = symbolRepMaps.get(meta.mappedItem[0]);
        const tgtRef = meta.mappedItem[1];
        if (!srm) continue;
        const itemRefs = subfigReps.get(srm.repRef);
        if (!itemRefs || itemRefs.length === 0) continue;
        const tScale = symbolTargetScales.get(tgtRef);
        if (!tScale) continue;
        const sx = tScale[0],
          sy = tScale[1];
        if (!isFinite(sx) || !isFinite(sy) || sx === 0 || sy === 0) continue;
        const tAxisRef = symbolTargets.has(tgtRef) ? symbolTargets.get(tgtRef)[0] : -1;
        const tAxis = axisDetails.get(tAxisRef);
        const mAxis = axisDetails.get(srm.originRef);
        const tPt = tAxis ? tAxis.center : (points.get(tAxisRef) || new Point2D(0, 0));
        const mPt = mAxis ? mAxis.center : (points.get(srm.originRef) || new Point2D(0, 0));
        const rotDeg = (tAxis ? tAxis.angleDeg : 0) - (mAxis ? mAxis.angleDeg : 0);
        // 【修正 0.1096】同じ写像元 (作図部品・作図グループ) を何か所にも置くときは、同じブロックを使う。0.1095 までは 2 か所目からブロックが空で、何も出なかった
        const first = infoBySrm.get(meta.mappedItem[0]);
        const owners = [cid];
        if (styledOf.has(cid)) owners.push(styledOf.get(cid));
        const repInst = rawInstances.get(srm.repRef);
        const rawName = repInst && repInst.params.length ? (P21Reader.unquote(repInst.params[0]) || '') : '';
        const subName = rawName.replace(/^\$\$SXF_[A-Z]+_/, '');
        const geo = /^\$\$SXF_FG_/.test(rawName);   // 【追加 0.7901】測地座標系の部分図
        const info = first
          ? { blockName: first.blockName, mPt: first.mPt, tPt, sx, sy, rotDeg, inBlock: first.inBlock as CadEntity[], owners, subName, geo }
          : { blockName: '*SXF_MAP' + (++mapSeq), mPt, tPt, sx, sy, rotDeg, inBlock: [] as CadEntity[], owners, subName, geo };
        mapInfos.push(info);
        if (first) continue;
        infoBySrm.set(meta.mappedItem[0], info);
        for (const ref of itemRefs) if (!refToMapInfo.has(ref)) refToMapInfo.set(ref, info);
      }
      for (const [curve, styled] of curveStyled) {
        const user = curveUser.get(curve);
        if (user !== undefined && !refToMapInfo.has(styled) && refToMapInfo.has(user)) refToMapInfo.set(styled, refToMapInfo.get(user));
      }
      // 【修正 0.1096】引出線・寸法 (DRAUGHTING_CALLOUT) の部品 (文字・線・矢印) は、部分図の一覧には部品ではなく引出線そのものの番号で載る。
      // 0.1095 までは部品を部分図に入れず、部分図の中の引出線の文字 (旗上げ・寸法値) が実寸の座標のまま用紙のはるか外に出て、画面に出なかった
      // (国土交通省の見本 20 図面の P21 で 19 図面、計 1,900 個あまり。SFC では出ていた)。入れ子の引出線もたどる
      for (let pass = 0; pass < 4; pass++) {
        let added = 0;
        for (const [cid, meta] of complexMeta) {
          if (!meta || !meta.calloutRefs || !meta.calloutRefs.length) continue;
          const info = refToMapInfo.get(cid);
          if (!info) continue;
          for (const r of meta.calloutRefs) if (!refToMapInfo.has(r)) { refToMapInfo.set(r, info); added++; }
        }
        if (!added) break;
      }
      if (mapInfos.length) {
        const rest = [];
        // 【追加 0.14371】定義の順 (部品 rust/kernels の ap202/doc.rs と同じ)
        const at = new Map<CadEntity, number>();
        for (const e of entities) {
          const iid = entityToInstanceId.get(e);
          const info = iid !== undefined ? refToMapInfo.get(iid) : undefined;
          if (info) { info.inBlock.push(e); at.set(e, iid!); }
          else { rest.push(e); at.set(e, iid!); }
        }
        entities.length = 0;
        for (const x of rest) entities.push(x);   // 【修正 0.185】引数に広げない (大きな図面で失敗した)
        // 【修正 0.1096】部分図の中に置いた作図グループ・作図部品 (写像の中の写像) は、外側の写像のブロックに入れる。0.1095 までは用紙に直に置き、
        //   実寸の座標のまま用紙のはるか外に出た (見本 20 図面の P21 で 168 本。SFC では外側の部分図に入って出ていた)
        const top: Array<[CadEntity, number]> = [];
        for (const info of mapInfos) {
          const ins = new CadInsert(info.blockName, new Point2D(info.tPt.x, info.tPt.y), info.sx, info.sy, info.rotDeg,
            EntityProperties.of("0", "#ffffff", "CONTINUOUS", 0.25));
          let parent: any;
          for (const o of info.owners) { const p = refToMapInfo.get(o); if (p && p.inBlock !== info.inBlock) { parent = p; break; } }
          if (parent) { parent.inBlock.push(ins); at.set(ins, info.owners[0]); }
          else top.push([ins, info.owners[0]]);
        }
        for (const info of mapInfos) info.inBlock.sort((a: CadEntity, b: CadEntity) => at.get(a)! - at.get(b)!);
        for (const info of mapInfos) {
          if (info.inBlock.length === 0 || blocks[info.blockName]) continue;
          // 写像元の原点をブロックの基準点にすると、CadInsert 側の座標変換
          // (基準点を引いて倍率と回転をかけ、配置点へ足す) が
          // STEP の写像の定義とそのまま一致する。
          blocks[info.blockName] = new CadBlock(info.blockName, new Point2D(info.mPt.x, info.mPt.y), info.inBlock);
          if (info.subName && !namedBlocks[info.subName]) namedBlocks[info.subName] = blocks[info.blockName];
          if (info.geo && !geoBlocks.includes(info.blockName)) geoBlocks.push(info.blockName);   // 【追加 0.7901】
        }
        // 【削除 0.4821】測地座標系の部分図の X と Y の入れ替えをやめた (sxf-sfc.ts の _sfcBlocks の終わりを参照)
        for (const [e, i] of top) if (blocks[(e as CadInsert).blockName()]) { entities.push(e); at.set(e, i); }
        entities.sort((a, b) => at.get(a)! - at.get(b)!);
      }
    }
    return { namedBlocks, geoBlocks };
  }
  /** 【追加 0.1694】図面確認 (要件書 表 2) の材料 */
  static _ap202Check(text: string, rawInstances: Map<any, any>, layers: Record<string, CadLayer>, sheetWidth: number, sheetHeight: number, T: Ap202Tables, vertHoriz: number) {
    const { curveStyles, textGeoms } = T;
    // 【追加 0.1096】図面確認 (要件書 表 2) を AP202 の P21 でも出す。0.1095 までは SFC とフィーチャの P21 だけで、CAD 製図基準 R7.12 が対象とする
    // SXF(P21)・P2Z の図面に「図面確認」の欄が無かった。ユーザ定義色は名前が $$SXF_ で始まらない COLOUR_RGB、ユーザ定義線種は CURVE_STYLE_FONT
    let userColors = 0, nonJis = 0;
    const userFonts: string[] = [], usedWidths: number[] = [];
    for (const inst of rawInstances.values()) {
      if (inst.name === 'COLOUR_RGB' && !/^\$\$SXF_/.test(P21Reader.unquote(inst.params[0] || ''))) userColors++;
      else if (inst.name === 'CURVE_STYLE_FONT') userFonts.push(P21Reader.unquote(inst.params[0] || ''));
    }
    for (const cs of curveStyles.values()) if (cs.widthMm > 0 && isFinite(cs.widthMm)) usedWidths.push(cs.widthMm);
    for (const tg of textGeoms.values()) if (SxfCheck.nonJis(tg.text)) nonJis++;
    return SxfCheck.atParse({ sheetSeen: sheetWidth > 0 && sheetHeight > 0, sheetType: -1, orient: -1, sheetW: sheetWidth, sheetH: sheetHeight,
      layers: Object.keys(layers).filter(n => n !== '0'), userColors, userFonts, userWidths: [], usedWidths,
      vertHoriz, nonJis, version: SxfFeatureParser.headerVersion(text) });
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.578】表題欄の値。AP202 では DRAUGHTING_TITLE (図面名)・DRAUGHTING_DRAWING_REVISION (尺度)・CONTRACT (工事名・事業名)・
  // CONTRACT_TYPE・CALENDAR_DATE (年・日・月の順)・ORGANIZATION (名前は 2 つ目) に分かれて入っている (SXF Ver.3.1 STEP AP202 サブセット編)。
  // 組織の役割は ORGANIZATION_ROLE の名前 (creator 受注者・owner 発注者) で、DRAUGHTING_ORGANIZATION_ASSIGNMENT が結ぶ。
  static readTitle(raw: Map<number, P21Instance>): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    const str = (inst: P21Instance | undefined, i: number) => inst && inst.params[i] !== undefined && inst.params[i] !== '$' ? P21Reader.unquote(inst.params[i]).trim()   /* 【変更 0.1152】unquote が戻すので 2 度戻さない (\\\\ が 1 字になった後に \\X2\\ と読み違える) */ : '';
    const all = Array.from(raw.values());
    const first = (name: string) => all.find(i => i.name === name);
    // 表題の DRAUGHTING_TITLE は図面の版を指す (AP202 編 2-1-1)
    const rev = (t: P21Instance) => (t.params[0]?.match(/#\d+/g) || []).map(r => raw.get(this.parseRef(r))).find(r => r?.name === 'DRAUGHTING_DRAWING_REVISION');
    const titled = all.find(i => i.name === 'DRAUGHTING_TITLE' && rev(i));
    out.push(['図面名', str(titled || first('DRAUGHTING_TITLE'), 2)]);
    const revision = titled ? rev(titled) : first('DRAUGHTING_DRAWING_REVISION');
    const def = titled && revision?.params[1] ? raw.get(this.parseRef(revision.params[1])) : undefined;
    if (def?.name === 'DRAWING_DEFINITION') {
      const [no, total] = str(def, 0).split('$$');
      out.push(['図面番号', total ? no + ' / ' + total : no || ''], ['図面種別', str(def, 1)]);
    }
    const contract = first('CONTRACT');
    out.push(['工事名', str(contract, 0)], ['事業名', str(contract, 1)]);
    out.push(['契約区分', str(first('CONTRACT_TYPE'), 0)]);
    out.push(['尺度', str(revision, 2)]);
    const d = first('CALENDAR_DATE');
    if (d && d.params.length >= 3) {
      const y = parseInt(d.params[0], 10), dd = parseInt(d.params[1], 10), m = parseInt(d.params[2], 10);
      if (y) out.push(['年月日', y + '年' + m + '月' + dd + '日']);
    }
    for (const a of all) {
      if (a.name !== 'DRAUGHTING_ORGANIZATION_ASSIGNMENT' || a.params.length < 2) continue;
      const role = str(raw.get(this.parseRef(a.params[1])), 0);
      const org = str(raw.get(this.parseRef(a.params[0])), 1);
      if (role === 'creator') out.push(['会社名', org]); else if (role === 'owner') out.push(['事務所名', org]);
    }
    return out.filter(r => r[1]);
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * AP202 のインスタンスを読む。複数の種類を 1 つにまとめたインスタンス (複合) も扱う。
   * 複合の形: #id=(\nTYPE1()\nTYPE2()\n...\nSTYLED_ITEM(params)\n);
   * 複合のインスタンスについては、種類の印と DRAUGHTING_CALLOUT の参照を complexMeta に入れる。
   */
  // 【変更 0.6951】切り分け (空白・注釈を飛ばし、#番号 = 型(引数); を番号・型の名前・引数の並びにする) は rust/kernels の sxf_text
  //   (p21-text の sxfCut) に移した (処理全般の WASM 化 5 の第 1 段)。0.6950 までの TypeScript は tests/unit/ref/sxf-cut-ts.ts に凍結し、
  //   結果が同じことを wasm-kernels-6951 で確かめる。複合インスタンス #n=(A(…)B(…)) の中身 (数が少ない) はここ (_ap202Complex) で読む
  static parseAp202Instances(dataSection: string, instances: Map<number, any>, complexMeta: Map<number, any>) {
    sxfCut(dataSection, 0, {
      inst: (id, name, params) => { instances.set(id, { id, name, params }); },
      // 複合インスタンスの中身も部品で読む (型の名前・吹き出しの参照・写像・文字の様式・字間・斜体・端末記号・繰り返し・STYLED_ITEM の引数)。
      //   16 進や 16 桁以上の参照など、部品が読みきれない形のときだけ下の _ap202Complex (0.6950 のまま) が読む
      complexRead: (id, c) => {
        if (c.types.length > 0) complexMeta.set(id, { termOf: c.termOf, types: new Set(c.types), calloutRefs: c.calloutRefs, mappedItem: c.mappedItem, textStyle: c.textStyle, textSpacing: c.textSpacing, textSlant: c.textSlant });
        if (c.repeat) instances.set(id, { id, name: "TWO_DIRECTION_REPEAT_FACTOR", params: ["' '", c.repeat[0], c.repeat[1]] });
        if (c.styled) instances.set(id, { id, name: "STYLED_ITEM", params: c.styled });
      },
      complex: (id, afterEq, closeParen) => this._ap202Complex(dataSection, id, afterEq, closeParen, instances, complexMeta),
    });
  }
  /** 【追加 0.6951】複合インスタンス #id=(…) の中身 (afterEq は ( の位置、closeParen は対の ) の位置)。中身は 0.6950 の parseAp202Instances のまま */
  static _ap202Complex(dataSection: string, id: number, afterEq: number, closeParen: number, instances: Map<number, any>, complexMeta: Map<number, any>) {
    const body = dataSection.substring(afterEq + 1, closeParen).trim();
    const types = new Set(),
      calloutRefs = [];
    let scanPos = 0;
    while (scanPos < body.length) {
      let nameStart = scanPos;
      // 【変更 0.5441】1 字ごとに正規表現を試さず符号で見る (同じ文字の組)
      while (nameStart < body.length && !isNameHead(body.charCodeAt(nameStart))) nameStart++;
      if (nameStart >= body.length) break;
      let nameEnd = nameStart;
      while (nameEnd < body.length && isNameChar(body.charCodeAt(nameEnd))) nameEnd++;
      const typeName = body.substring(nameStart, nameEnd);
      let parenStart = nameEnd;
      while (parenStart < body.length && /\s/.test(body[parenStart])) parenStart++;
      if (parenStart < body.length && body[parenStart] === '(') {
        types.add(typeName);
        if (typeName === "DRAUGHTING_CALLOUT") {
          const pe = P21Reader.findMatchingParen(body, parenStart);
          if (pe >= 0) for (const cr of this.parseRefList(body.substring(parenStart + 1, pe))) calloutRefs.push(cr);   // 【修正 0.760】push(...) は約 10 万個で RangeError
        }
        const pe = P21Reader.findMatchingParen(body, parenStart);
        scanPos = pe >= 0 ? pe + 1 : body.length;
      } else {
        scanPos = nameEnd;
      }
    }
    // 【追加 0.112】MAPPED_ITEM(写像, 配置先) の引数を拾っておく。
    // SXF の AP202 モードでは、図面全体がこの複合インスタンスで
    // 包まれており、ここに縮尺と配置位置が入っている。
    // 0.111 まで、複合インスタンスは STYLED_ITEM を含むものしか
    // instances に登録しておらず、MAPPED_ITEM だけのものは
    // types に名前が残るだけで引数が捨てられていた。
    let mappedItem = null;
    const mapIdx = body.indexOf("MAPPED_ITEM");
    if (mapIdx >= 0) {
      const mpS = body.indexOf('(', mapIdx),
        mpE = P21Reader.findMatchingParen(body, mpS);
      if (mpS >= 0 && mpE >= 0) {
        const mp = P21Reader.parseParamList(body.substring(mpS + 1, mpE));
        if (mp.length >= 2) mappedItem = [this.parseRef(mp[0]), this.parseRef(mp[1])];
      }
    }
    // 【追加 0.872】文字の様式 TEXT_STYLE(' ',#文字の体裁) の 2 つ目 (色をたどるのに使う)
    let textStyle = -1;
    const tsm = /(?:^|[^A-Za-z0-9_])TEXT_STYLE\s*\(/.exec(body);
    if (tsm) {
      const tsS = body.indexOf('(', tsm.index), tsE = P21Reader.findMatchingParen(body, tsS);
      if (tsS >= 0 && tsE >= 0) {
        const tp = P21Reader.parseParamList(body.substring(tsS + 1, tsE));
        if (tp.length >= 2) textStyle = this.parseRef(tp[1]);
      }
    }
    // 【追加 0.1099】文字の字間 TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(字間)) と斜体 BOX_SLANT_ANGLE(弧度)
    const spm = /TEXT_STYLE_WITH_SPACING\s*\(\s*LENGTH_MEASURE\s*\(\s*([-+0-9.eE]+)/.exec(body);
    const slm = /BOX_SLANT_ANGLE\s*\(\s*([-+0-9.eE]+)/.exec(body);
    // 【追加 0.2542】端末記号が付く曲線 TERMINATOR_SYMBOL(#寸法線・引出線)。端末記号の線の太さに使う
    const tsy = /(?:^|[^A-Za-z0-9_])TERMINATOR_SYMBOL\s*\(\s*#(\d+)/.exec(body);
    if (types.size > 0) complexMeta.set(id, {
      termOf: tsy ? parseInt(tsy[1], 10) : -1,
      types,
      calloutRefs,
      mappedItem,
      textStyle,
      textSpacing: spm ? parseFloat(spm[1]) : NaN,
      textSlant: slm ? parseFloat(slm[1]) : NaN
    });
    // 【追加 0.4171】繰り返しのベクトル (ONE_DIRECTION_REPEAT_FACTOR(#1つ目) TWO_DIRECTION_REPEAT_FACTOR(#2つ目) の複合) を 1 つの形で持つ
    const r1 = /ONE_DIRECTION_REPEAT_FACTOR\s*\(\s*(#\d+)/.exec(body), r2 = /TWO_DIRECTION_REPEAT_FACTOR\s*\(\s*(#\d+)/.exec(body);
    if (r1 && r2) instances.set(id, { id, name: "TWO_DIRECTION_REPEAT_FACTOR", params: ["' '", r1[1], r2[1]] });
    const styledIdx = body.indexOf("STYLED_ITEM");
    if (styledIdx >= 0) {
      const pStart = body.indexOf('(', styledIdx),
        pEnd = P21Reader.findMatchingParen(body, pStart);
      if (pStart >= 0 && pEnd >= 0) instances.set(id, {
        id,
        name: "STYLED_ITEM",
        params: P21Reader.parseParamList(body.substring(pStart + 1, pEnd))
      });
    }
  }
  // -------------------------------------------------------------------------------------------------
  static parseRef(s: string) {
    s = s.trim();
    if (s === "$" || s === "*") return -1;
    if (s.startsWith("#")) return parseInt(s.substring(1));
    if (s.startsWith("(")) {
      const r = this.parseRefList(s);
      return r.length > 0 ? r[0] : -1;
    }
    return parseInt(s) || -1;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.446】中身は p21-text.ts へ移した (渡す口)
  static parseRefList(s: string): number[] { return p21RefList(s); }
  // -------------------------------------------------------------------------------------------------
  static resolveCartesianPoint(ps: string[]) {
    if (ps.length < 2) return null;
    // 【変更 0.5481】ふつうの形 ((x,y) か (x,y,z)。括弧は両端の 1 組だけ) は、括弧を消した写しと split の配列を作らずに読む (20 万図形の P21 で 40 万回)。
    //   値は下の書き方と同じ (split の欄を parseFloat するのと、カンマの間を parseFloat するのは同じ)
    const s = ps[1], e = s.length - 1;
    if (s.charCodeAt(0) === 40 && s.charCodeAt(e) === 41 && !s.includes('(', 1) && s.indexOf(')') === e) {
      const c1 = s.indexOf(',');
      if (c1 < 0) return null;
      const c2 = s.indexOf(',', c1 + 1);
      return new Point2D(parseFloat(s.slice(1, c1)), parseFloat(s.slice(c1 + 1, c2 < 0 ? e : c2)));
    }
    const pts = s.replace(/[()]/g, '').split(',');
    return pts.length >= 2 ? new Point2D(parseFloat(pts[0]), parseFloat(pts[1])) : null;
  }
  // -------------------------------------------------------------------------------------------------
  static resolveDirectionXY(ps: string[]) {
    return this.resolveCartesianPoint(ps);
  }
  // -------------------------------------------------------------------------------------------------
  static extractRefFromTrim(s: string) {
    const r = s.replace(/[()]/g, '').trim();
    return r.startsWith('#') ? parseInt(r.substring(1)) : -1;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4171】FILL_AREA_STYLE_TILES(' ', 繰り返し, (FILL_AREA_STYLE_TILE_SYMBOL_WITH_STYLE), 尺度) の模様を読む (AP202 サブセット編 2-1-33)。
   *   繰り返し = TWO_DIRECTION_REPEAT_FACTOR(' ', VECTOR(向き, 大きさ), VECTOR) → ベクトル 1・2 の大きさと角度
   *   記号 = 既定義シンボルと同じ形 (STYLED_ITEM → DEFINED_SYMBOL(' ', EXTERNALLY_DEFINED_SYMBOL(名前), SYMBOL_TARGET(置き場, X 尺度, Y 尺度)))。
   *   置き場の位置が配置位置、向きがパターンの向き。色は SYMBOL_STYLE → SYMBOL_COLOUR
   */
  static tileOf(inst: P21Instance, raw: Map<number, P21Instance>, T: Ap202Tables): P21Tile | null {
    const get = (ref: number, name: string) => { const i = raw.get(ref); return i && i.name === name ? i : undefined; };
    const dirDeg = (ref: number) => {
      const d = get(ref, 'DIRECTION');
      const v = d && d.params.length >= 2 ? String(d.params[1]).replace(/[()]/g, '').split(',').map(Number) : [];
      return v.length >= 2 && v.every(isFinite) ? Math.atan2(v[1], v[0]) * 180 / Math.PI : 0;
    };
    const vec = (ref: number) => { const v = get(ref, 'VECTOR'); return v && v.params.length >= 3 ? { mag: parseFloat(v.params[2]), ang: dirDeg(this.parseRef(v.params[1])) } : null; };
    if (inst.params.length < 3) return null;
    const rep = get(this.parseRef(inst.params[1]), 'TWO_DIRECTION_REPEAT_FACTOR');
    const v1 = rep && rep.params.length >= 3 ? vec(this.parseRef(rep.params[1])) : null, v2 = rep && rep.params.length >= 3 ? vec(this.parseRef(rep.params[2])) : null;
    const sw = this.parseRefList(inst.params[2]).map(r => get(r, 'FILL_AREA_STYLE_TILE_SYMBOL_WITH_STYLE')).find(x => x);
    const occ = sw && sw.params.length >= 2 ? this.parseRef(sw.params[1]) : -1;
    const si = raw.get(occ);
    if (!v1 || !v2 || !si || !si.name.includes('STYLED_ITEM') || si.params.length < 2) return null;
    const ds = get(this.parseRef(si.params[si.params.length - 1]), 'DEFINED_SYMBOL');
    const ext = ds && ds.params.length >= 3 ? get(this.parseRef(ds.params[1]), 'EXTERNALLY_DEFINED_SYMBOL') : undefined;
    const tg = ds && ds.params.length >= 3 ? get(this.parseRef(ds.params[2]), 'SYMBOL_TARGET') : undefined;
    if (!ext || !tg || tg.params.length < 4) return null;
    const axisRef = this.parseRef(tg.params[1]), at = T.axes.get(axisRef) || T.points.get(axisRef);
    if (!at) return null;
    let color = '';
    for (const pr of this.parseRefList(si.params[si.params.length - 2])) {
      const psa = get(pr, 'PRESENTATION_STYLE_ASSIGNMENT');
      for (const sr of psa ? this.parseRefList(psa.params[0]) : []) {
        const ss = get(sr, 'SYMBOL_STYLE'), sc = ss && ss.params.length >= 2 ? get(this.parseRef(ss.params[1]), 'SYMBOL_COLOUR') : undefined;
        const c = sc ? T.colors.get(this.parseRef(sc.params[0])) : undefined;
        if (c) color = c;
      }
    }
    return { name: this._symbolName(ext), ox: at.x, oy: at.y, v1: v1.mag, a1: v1.ang, v2: v2.mag, a2: v2.ang,
      sx: parseFloat(tg.params[2]), sy: parseFloat(tg.params[3]), ang: T.axisDetails.get(axisRef)?.angleDeg || 0, color, occ };
  }
  static extractParamValue(s: string) {
    const m = s.match(/PARAMETER_VALUE\s*\(([^)]+)\)/i);
    return m ? parseFloat(m[1]) : NaN;
  }
  // -------------------------------------------------------------------------------------------------
  // 【修正 0.872】SXF の名前 → 線の形の表 (SxfConstants.SXF_FONTS。SFC と同じもの) で引く。0.871 までは chain・chain double dash・dashed・dotted の 4 つしか引かず、
  // dashed dotted など残りの 11 種類が実線になった (0.848 のレビュー C14)。SXF_USER_ で始まるものは、上で読んだユーザ定義線種
  static mapCurveFontToLineType(f: string) {
    if ((f || "").startsWith("SXF_USER_")) return f;
    return SxfConstants.lineTypeBySxfName(f);
  }
  // 【追加 0.872】様式の割り当て (PRESENTATION_STYLE_ASSIGNMENT) の番号から、文字の色を引く (無ければ null)
  // 【追加 0.1099】文字の様式の割り当て → 複合の文字の様式 (TEXT_STYLE … TEXT_STYLE_WITH_BOX_CHARACTERISTICS … TEXT_STYLE_WITH_SPACING) の字間と斜体 (度)
  static textSpacingSlant(styleRefs: number[], raw: Map<number, P21Instance>, complexMeta: Map<number, any>): { spacing: number; slantDeg: number } {
    for (const psaRef of styleRefs) {
      const psa = raw.get(psaRef);
      if (!psa || psa.name !== "PRESENTATION_STYLE_ASSIGNMENT" || !psa.params.length) continue;
      for (const r of this.parseRefList(psa.params[0])) {
        const meta = complexMeta.get(r);
        if (meta && (isFinite(meta.textSpacing) || isFinite(meta.textSlant))) return { spacing: meta.textSpacing, slantDeg: meta.textSlant * 180 / Math.PI };
      }
    }
    return { spacing: NaN, slantDeg: NaN };
  }
  // 文字の表示の指定 (PRESENTATION_STYLE_ASSIGNMENT) から、文字のスタイルの色を引く。無ければ null
  static textColourOf(psaRef: number, raw: Map<number, P21Instance>, complexMeta: Map<number, any>, textStyleColors: Map<number, string>): string | null {
    const psa = raw.get(psaRef);
    if (!psa || psa.name !== "PRESENTATION_STYLE_ASSIGNMENT" || !psa.params.length) return null;
    for (const r of this.parseRefList(psa.params[0])) {
      const meta = complexMeta.get(r), plain = raw.get(r);
      const fontRef = meta && meta.textStyle >= 0 ? meta.textStyle : (plain && plain.name === "TEXT_STYLE" && plain.params.length >= 2 ? this.parseRef(plain.params[1]) : -1);
      const c = textStyleColors.get(fontRef);
      if (c) return c;
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.112】idMap を受け取れるようにした。
  // この関数は要素を「作り直して差し替える」ので、呼んだあとは
  // 元のオブジェクトを鍵にした対応表が全部引けなくなる。
  // 0.111 まではそれで実害が無かったが、0.112 で入れた
  // 「どの要素がどの部分図に属するか」の照合が、レイヤ割り当ての
  // あとに走るため、差し替え後のオブジェクトで引けず 1 件も
  // 一致しなかった (実測 inBlock 0 / 1740)。
  // 差し替えたら対応表も付け替える。
  static replaceEntityProps(entities: CadEntity[], old: CadEntity, newProps: EntityProperties, idMap?: Map<CadEntity, number>, entityIndex?: Map<CadEntity, number>) {
    // 【性能改善 0.120】entityIndex (entity→index の Map) を渡された場合は
    // それで引く。渡されなければ従来どおり indexOf にフォールバックする。
    const idx = entityIndex ? entityIndex.get(old) : entities.indexOf(old);
    if (idx === undefined || idx < 0) return;
    if (old instanceof CadLine) entities[idx] = new CadLine(old.startPt, old.endPt, newProps);
    else if (old instanceof CadArc) entities[idx] = new CadArc(old.centerPt, old.r, old.sa, old.ea, newProps, old.isCw);
    else if (old instanceof CadCircle) entities[idx] = new CadCircle(old.centerPt, old.r, newProps);
    else if (old instanceof CadPolyline) entities[idx] = new CadPolyline(old.verticesArr, old.closedFlag, newProps);
    // 【修正 0.117】縦書きフラグと文字列長を引き継ぐ。
    // ここは要素を作り直す関数なので、渡し忘れた属性は黙って消える。
    // 0.117 で AP202 の縦書きを読めるようにしたが、レイヤ割り当てで
    // この関数を通った時点で isVert が落ち、文字高だけ正しいのに
    // 縦書きが横へ流れる状態になっていた (実測 縦書き 3 件 → 0 件)。
    else if (old instanceof CadText) {
      const nt = new CadText(old.pos, old.h, old.txt, old.rot, old.wf, old.style, old.ha, old.va, old.alignPt, !!old.isVert, newProps);
      if (Number.isFinite(old.fitW) && old.fitW > 0) nt.fitW = old.fitW;
      if (Number.isFinite(old.fitSp) && old.fitSp !== 0) nt.fitSp = old.fitSp;
      if (old.literal) nt.literal = true;   // 【追加 0.475】
      if (old.oblique) nt.oblique = old.oblique;   // 【追加 0.974】
      entities[idx] = nt;
    }
    else if (old instanceof CadSolid) entities[idx] = new CadSolid(old.p1, old.p2, old.p3, old.p4, newProps);   // 【追加 0.974】塗った矢印
    // 【追加 0.185】塗りつぶし (CadHatch) にもレイヤーを付ける。0.184 は作り直す種類に無く、
    // 塗りつぶしだけがいつもレイヤー "0" のままで、レイヤーを隠しても消えなかった。
    // 【変更 0.953】だ円・だ円弧 (0.705 で足した) にも同じ手当てをする。0.952 まではレイヤー "0" のままで、レイヤーを隠しても、
    // 非表示 (INVISIBILITY) のレイヤーでも消えなかった (0.952 のレビュー G-6)
    // 【変更 0.977】点 (点マーカの「dot」など、0.974 から CadPoint) も。0.976 まではレイヤー "0" のままで、レイヤーを隠しても消えなかった
    else if (old instanceof CadHatch || old instanceof CadEllipse || old instanceof CadPoint) {
      const nh = Object.assign(Object.create(Object.getPrototypeOf(old)), old);
      nh._props = newProps;
      entities[idx] = nh;
    }
    if (entities[idx] !== old && entityIndex) {
      entityIndex.delete(old);
      entityIndex.set(entities[idx], idx);
    }
    const oldId = idMap ? idMap.get(old) : undefined;
    if (idMap && entities[idx] !== old && oldId !== undefined) {
      idMap.set(entities[idx], oldId);
      idMap.delete(old);
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.475】複合曲線 (COMPOSITE_CURVE) を 1 本の点列にする (線の図形と、塗りの境界の両方で使う)。
  // 0.474 までは折れ線と線分の区間しか見ず、円弧の区間 (円の TRIMMED_CURVE) を飛ばし、逆向き (same_sense = .F.) の区間も
  // 元の向きのまま足していた。見本の mensekihyo.p21 では、半円 2 つの複合曲線 (円) と、半円と折れ線の複合曲線が、線も塗りも
  // 消えていた。円弧は 5 度ごとの点にする (SFC の appendArcVertices と同じ考え方)。前の区間の終わりと次の区間の始まりが
  // 同じ点なら 1 つにまとめる。
  // 【追加 0.705】楕円・楕円弧の形 (CadEllipse に渡す形)。STEP の楕円の点は 中心 + a cos t・x + b sin t・y (x は置き方の向き、y はその左)。
  // CadEllipse は長軸と短軸の比 (1 以下) で持つので、b > a のときは y を長軸にして媒介変数を π/2 ずらす (t' = t - π/2)
  static ellipseArc(c: Point2D, deg: number, a: number, b: number, sa: number, ea: number, rev: boolean) {
    if (!(a > 0 && b > 0) || !Number.isFinite(sa) || !Number.isFinite(ea)) return null;
    const r = deg * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r);
    const swap = b > a, shift = swap ? -Math.PI / 2 : 0;
    const major = swap ? b : a;
    return { ell: true as const, cx: c.x, cy: c.y, c, deg, a, b, rev,
      mx: swap ? -uy * major : ux * major, my: swap ? ux * major : uy * major,
      ratio: swap ? a / b : b / a, sp: sa + shift, ep: ea + shift };
  }
  // 楕円上の点から媒介変数 (ラジアン) を求める
  static ellipseParamOf(eg: { c: Point2D; deg: number; a: number; b: number }, p: Point2D) {
    const r = eg.deg * Math.PI / 180, dx = p.x - eg.c.x, dy = p.y - eg.c.y;
    return Math.atan2((-Math.sin(r) * dx + Math.cos(r) * dy) / eg.b, (Math.cos(r) * dx + Math.sin(r) * dy) / eg.a);
  }
  // 楕円弧を点列にする (反時計回りに 5 度ごと。.F. は曲線の向きに並べ直す)
  static ellipsePoints(tc: { cx: number; cy: number; mx: number; my: number; ratio: number; sp: number; ep: number; rev: boolean }): Point2D[] {
    let sweep = tc.ep - tc.sp;
    sweep %= 2 * Math.PI;
    if (sweep <= 1e-12) sweep += 2 * Math.PI;
    const n = Math.max(4, Math.ceil(sweep / (5 * Math.PI / 180)));
    const pts: Point2D[] = [];
    for (let i = 0; i <= n; i++) {
      const t = tc.sp + sweep * i / n, ct = Math.cos(t), st = Math.sin(t) * tc.ratio;
      pts.push(new Point2D(tc.cx + tc.mx * ct - tc.my * st, tc.cy + tc.my * ct + tc.mx * st));
    }
    if (tc.rev) pts.reverse();
    return pts;
  }
  // 複合曲線の区間 (折線・切り取った曲線) の点を順につなぎ、1 本の点の並びにする
  static compositePoints(segRefs: number[], compositeSegments: Map<number, any>, polylineGeoms: Map<number, Point2D[]>, trimmedCurves: Map<number, any>): Point2D[] {
    const out: Point2D[] = [];
    for (const segRef of segRefs) {
      const seg = compositeSegments.get(segRef);
      if (!seg) continue;
      let pts: Point2D[] | null = null;
      const pl = polylineGeoms.get(seg.ref);
      const tc = trimmedCurves.get(seg.ref);
      if (pl) pts = pl.slice();
      else if (tc && tc.ell) pts = P21Ap202Parser.ellipsePoints(tc);   // 【追加 0.705】
      else if (tc && tc.spl) pts = SxfFeatureParser.bezierPoints(tc.spl);   // 【追加 0.4171】
      else if (tc && tc.clo) pts = SxfAnnot.clothoid(...(tc.clo as [number, number, number, number, number, number, number]), EntityProperties.defaults())?.vertices().map(v => v.point) || null;
      else if (tc && tc.length === 2) pts = [tc[0], tc[1]];
      else if (tc && tc.length === 5) {
        const [cx, cy, r, sa, ea] = tc as number[];
        let sweep = ea - sa;
        if (!Number.isFinite(sweep) || !(r > 0)) continue;
        sweep %= 360;
        if (sweep <= 0) sweep += 360;
        const n = Math.max(4, Math.ceil(sweep / 5));
        pts = [];
        for (let i = 0; i <= n; i++) {
          const a = (sa + sweep * i / n) * Math.PI / 180;
          pts.push(new Point2D(cx + r * Math.cos(a), cy + r * Math.sin(a)));
        }
        if (tc.rev) pts.reverse();   // 反時計回りに並べた点を、曲線の向きに直す
      }
      if (!pts || !pts.length) continue;
      if (seg.same === false) pts.reverse();
      if (out.length) {
        const a = out[out.length - 1], b = pts[0];
        const eps = 1e-6 * Math.max(1, Math.abs(a.x), Math.abs(a.y));
        if (Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps) pts.shift();
      }
      for (const p of pts) out.push(p);
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  // 図形の番号から図形を作る。表はどれも P21 の番号 → 読み取った形 (parse の中で作る)
  static resolveAp202Geometry(geomRef: number, props: EntityProperties, trimmedCurves: Map<number, any>, polylineGeoms: Map<number, Point2D[]>, compositeCurves: Map<number, any>,
    compositeSegments: Map<number, any>, circleGeoms: Map<number, any>, arrowGeoms: Map<number, any>, fillAreaBoundaries: Map<number, any>) {
    const tc = trimmedCurves.get(geomRef);
    if (tc) {
      // 【追加 0.705】楕円・楕円弧
      if (tc.ell) return new CadEllipse(new Point2D(tc.cx, tc.cy), new Point2D(tc.mx, tc.my), tc.ratio, tc.sp, tc.ep, props);
      if (tc.length === 2) return new CadLine(tc[0], tc[1], props);
      if (tc.length === 5) return new CadArc(new Point2D(tc[0], tc[1]), tc[2], tc[3], tc[4], props);
      if (tc.spl) return SxfFeatureParser.bezierSpline(tc.spl, props);   // 【追加 0.4171】
      if (tc.clo) return SxfAnnot.clothoid(...(tc.clo as [number, number, number, number, number, number, number]), props);   // 【追加 0.4171】
    }
    if (circleGeoms.has(geomRef)) return new CadCircle(circleGeoms.get(geomRef).center, circleGeoms.get(geomRef).radius, props);
    const pg = polylineGeoms.get(geomRef);
    if (pg) return new CadPolyline(pg.map(p => new CadPolyline.Vertex(p)), false, props);
    if (compositeCurves.has(geomRef)) {
      const allPts = P21Ap202Parser.compositePoints(compositeCurves.get(geomRef), compositeSegments, polylineGeoms, trimmedCurves);   // 【変更 0.475】
      if (allPts.length >= 2) return new CadPolyline(allPts.map(p => new CadPolyline.Vertex(p)), false, props);
    }
    if (arrowGeoms.has(geomRef)) {
      const arrow = arrowGeoms.get(geomRef);
      // =========================================================================================
      // 【重大修正 0.113】記号の種類で描き分ける。
      //
      // 0.112 まで、DEFINED_SYMBOL は種類を見ずに全部「矢印」として
      // 描いていた。ところが手元のサンプル 19 個の AP202 P21 を調べると、
      // DEFINED_SYMBOL は 209 個すべてが
      // PRE_DEFINED_POINT_MARKER_SYMBOL('dot') = 点マーカーであり、
      // 本物の端末記号 (PRE_DEFINED_TERMINATOR_SYMBOL) は 1 つも無かった。
      // つまり、これまで描かれていた矢印はすべて誤りだった。
      // 0.112 で P21 が表示されるようになった結果、それが
      // 「寸法線に付いた大きな矢羽根」として見えるようになった。
      // 同じ図面の SFC 版にはこの記号が一切描かれない。
      // =========================================================================================
      // 【変更 0.974】記号の名前 (SXF Ver.3.1 の AP202 サブセット: PRE_DEFINED_TERMINATOR_SYMBOL・PRE_DEFINED_POINT_MARKER_SYMBOL) から、
      // SFC と同じ形と大きさで描く (共通既定義要素編 図 6・図 19。大きさは SYMBOL_TARGET の倍率 × 7.5 などで、用紙に固定)。
      // 0.973 までは、端末記号を長さ = 倍率 (0.27 mm ほど) の 15° の山形に、点マーカを半径 = 倍率の半分の八角形にしていた。
      // 見本 20 図面の端末記号は 'open arrow' で、SFC の linear_dim_feature の矢印 (種類 9・倍率 0.27) と同じもの
      if (arrow.kind === "external") return SxfFeatureParser.symbolNameText(arrow.symName, arrow.tip.x, arrow.tip.y, props);   // 【追加 0.4171】
      const nm = String(arrow.symName || '').trim().toLowerCase();
      const out = arrow.kind === "terminator"
        ? SxfAnnot.arrow(P21Ap202Parser.TERMINATORS[nm] || 9, arrow.tip.x, arrow.tip.y, arrow.direction.x, arrow.direction.y, Math.abs(arrow.scaleX), props)
        : SxfAnnot.marker(P21Ap202Parser.MARKERS[nm] || 3, arrow.tip.x, arrow.tip.y, Math.atan2(arrow.direction.y, arrow.direction.x) * 180 / Math.PI, Math.abs(arrow.scaleX), props);
      return out.length === 1 ? out[0] : out.length ? out : null;
    }
    if (fillAreaBoundaries.has(geomRef)) {
      const bounds = [];
      for (const bRef of fillAreaBoundaries.get(geomRef)) {
        if (polylineGeoms.has(bRef)) bounds.push([...polylineGeoms.get(bRef)!]);
        else if (circleGeoms.has(bRef)) {
          const cg = circleGeoms.get(bRef),
            pts = [];
          for (let i = 0; i <= 36; i++) pts.push(new Point2D(cg.center.x + cg.radius * Math.cos(2 * Math.PI * i / 36), cg.center.y + cg.radius * Math.sin(2 * Math.PI * i / 36)));
          bounds.push(pts);
        } else if (trimmedCurves.get(bRef)?.ell) {
          bounds.push(P21Ap202Parser.ellipsePoints(trimmedCurves.get(bRef)));   // 【追加 0.705】楕円の境界
        } else if (compositeCurves.has(bRef)) {
          const allPts2 = P21Ap202Parser.compositePoints(compositeCurves.get(bRef), compositeSegments, polylineGeoms, trimmedCurves);   // 【変更 0.475】
          if (allPts2.length >= 3) bounds.push(allPts2);
        }
      }
      if (bounds.length > 0) return Object.assign(new CadHatch(bounds, 0, "", 0, 1.0, props), { opaque: true });   // 【追加 0.14371】塗りは濃く塗る
    }
    return null;
  }
}
/** 【追加 0.4171】パターンのハッチングの模様 (SFC の fill_area_style_tiles_feature の並び) */
type P21Tile = { name: string; ox: number; oy: number; v1: number; a1: number; v2: number; a2: number; sx: number; sy: number; ang: number; color: string; occ?: number };
/** 【追加 0.1694】P21Ap202Parser._ap202Tables の表 */
type Ap202Tables = ReturnType<typeof P21Ap202Parser._ap202Tables>;
