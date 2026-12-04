import { CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadDocument, CadEllipse, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, EntityProperties, PaperLayout, ParseWarn, Point2D } from './00-model';
import type { HatchPatLine } from './00-model';   // 【追加 0.706】
import { DocumentPostProcessor } from './01-post-process';
import { CAD_EXPAND_DOC_ENTITIES, DXF_LTYPE_DASHES } from '../common/limits';   // 【追加 0.760】【変更 0.857】
import { expandWidePolyline } from './13-wide-polyline';
import type { WideVertex } from './13-wide-polyline';
import { DwgHelpers } from './06-dwg';
import { appendEdge, arcEdgePoints, bulgePathPoints, ellipseEdgePoints, splineEdgePoints } from './06-dwg-hatch';
import type { CadEntity } from './00-model';
import { SplineEvaluator } from './09-transform';   // 【追加 0.968】通過点だけのスプライン (C-1)
// 【追加 0.318】型。グループコードと値の組
export interface DxfCode { code: number; value: string; }
/** VERTEX を種別つきで取り出したもの (メッシュの判定用) */
interface DxfVertexRec { x: number; y: number; b: number; flags: number; idx: number[]; sw?: number; ew?: number; }
/** OBJECTS の LAYOUT から拾った用紙の大きさ */
interface DxfPaperSize { tab: number; w: number; h: number; rot: number; name: string; units: number; margins: number[]; bName: string | null; }
// =================================================================================================
/**
 * Reads DXF ASCII files and produces a CadDocument.
 * Supports Japanese encodings (Shift_JIS, EUC-JP) via $DWGCODEPAGE detection.
 */
export class DxfReader { // mathacad/rwader/dxf/DxfReader.java
  declare static _imageDefs: Map<string, string>;   // 【追加 0.580】IMAGEDEF のハンドル → ファイル名
  declare static _producedTotal: number;      // 【追加 0.857】この図面で作った図形の合計 (parse() ごとに 0 に戻す)
  declare static _producedWarned: boolean;
  // -------------------------------------------------------------------------------------------------
  // 【修正】引数を buffer に変更し、最初の2行を書き換え
  static async parse(buffer: ArrayBuffer, providedFileName: string | null = null) {
    const u8 = new Uint8Array(buffer);
    const sentinel = "AutoCAD Binary DXF\r\n\x1A\x00";
    let isBinary = true;
    if (u8.length < 22) isBinary = false;
    else {
      for (let i = 0; i < 22; i++) {
        if (u8[i] !== sentinel.charCodeAt(i)) {
          isBinary = false;
          break;
        }
      }
    }
    let codes: DxfCode[] = [];
    if (isBinary) {
      let encoding = 'windows-1252';
      try {
        // 【変更 0.598】文字コードは HEADER にある。全体を読むと、大きなファイルで 2 回分の時間とメモリがかかっていた
        const testCodes = this.tokenizeBinary(buffer, encoding, true);
        // 【変更 0.968】$ACADVER が AC1021 (R2007) 以降なら、文字はいつも UTF-8 ($DWGCODEPAGE は元の図面のコードページの記録)。
        // 0.967 までは $DWGCODEPAGE で読み、R2007 以降のバイナリ DXF の日本語が化けた (0.967 のレビューの C-2。テキストの DXF は
        // 中身が UTF-8 として正しいかで決めているので起きない)
        let cp: string | null = null, ver = '';
        for (let i = 0; i < testCodes.length - 1; i++) {
          const nm = testCodes[i].code === 9 ? testCodes[i].value.trim() : '';
          if (nm === "$DWGCODEPAGE") cp = testCodes[i + 1].value;
          else if (nm === "$ACADVER") ver = testCodes[i + 1].value.trim().toUpperCase();
          if (testCodes[i].code === 0 && testCodes[i].value.trim() === "ENDSEC") break;
        }
        if (/^AC\d{4}$/.test(ver) && Number(ver.slice(2)) >= 1021) encoding = 'utf-8';
        else if (cp !== null) encoding = DwgHelpers.dxfCharset(cp);   // 【修正 0.209】
      } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
      codes = this.tokenizeBinary(buffer, encoding);
    } else {
      let text = new TextDecoder('utf-8').decode(buffer);
      // 【追加 0.106】バイト列として正しい UTF-8 かどうかを先に確かめる。
      // 多バイト文字を含む列がたまたま正しい UTF-8 になることはまず無いので、
      // 成功したら UTF-8 とみなしてよい。
      // 【変更 0.598】正しくないバイトは必ず置換文字 U+FFFD になるので、それが無ければ確かめ直さない
      let isValidUtf8 = !text.includes('�');
      if (!isValidUtf8) try {
        new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        isValidUtf8 = true;
      } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
      let encoding = null;
      // 【変更 0.598】行に分けずに探す。14 MB で 170 万行の配列を、これだけのために作っていた
      const cpLine = this.findCodePage(text);
      if (cpLine !== null) {
        const cp = cpLine.trim().toUpperCase().replace('ANSI_', '');
        // 【修正 0.106】getCharset() は DWG の数値コードページ用で、
        // DXF が書く 'ASCII' 'UTF8' のような名前は表に無く、既定の
        // windows-1252 に落ちていた。実データ entities.dxf は
        // $DWGCODEPAGE=ASCII だが中身は UTF-8 で、直径記号 ⌀ が
        // "âŒ€" に化けていた。名前で分かるものは名前で判定し、
        // ASCII 宣言でも中身が UTF-8 として正しければ UTF-8 を使う。
        if (cp === 'UTF8' || cp === 'UTF-8') encoding = 'utf-8';
        else if (cp === 'ASCII' || cp === 'X3.4-1968' || cp === 'US-ASCII') encoding = isValidUtf8 ? 'utf-8' : 'windows-1252';
        // 【修正 0.209】DXF の数字は Windows のコードページ (ANSI_932 = Shift_JIS)。0.208 は DWG の番号の表
        // (22 = Shift_JIS など) で引いていたので、ANSI_932 の日本語がすべて windows-1252 として化けていた。
        // 【修正 0.944】数字でない名前も dxfCharset で引く (Q42-02)。0.943 までは最後に getCharset (DWG の番号の表) へ名前を渡していて、
        // DOS932・GBK・BIG5 などは必ず windows-1252 になった。届かない '932' の比べも外した
        else encoding = DwgHelpers.dxfCharset(cp);
      }
      // コードページの指定が windows-1252 相当でも、中身が UTF-8 として
      // 妥当で非 ASCII を含むなら UTF-8 を優先する。
      // 【変更 0.580】宣言が何であっても同じ。ANSI_932 や ANSI_1250 と宣言した UTF-8 の DXF がある (R2007 以降の書き出し)。
      // Shift_JIS の日本語が UTF-8 として正しい並びになることは、まず無い
      // 途中が欠けて少しだけ正しくない UTF-8 も同じに扱う。本当の Shift_JIS を UTF-8 として読むと、大半が置換文字になる
      let nonAscii = 0, bad = 0;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c >= 0x80) { nonAscii++; if (c === 0xFFFD) bad++; }
      }
      if (nonAscii > 0 && (isValidUtf8 || bad * 100 < nonAscii)) encoding = 'utf-8';
      if (!encoding) {
        try {
          const sjisText = new TextDecoder('shift-jis', {
            fatal: false
          }).decode(buffer);
          if (/[\ufffd]/.test(text) && !/[\ufffd]/.test(sjisText)) encoding = 'shift-jis';
        } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
      }
      if (encoding && encoding !== 'utf-8') text = new TextDecoder(encoding).decode(buffer);   // 【変更 0.598】UTF-8 は読み直さない
      // 【変更 0.598】行の配列を作らず、1 行ずつ切り出す。改行の扱いは split(/\r?\n/) と同じ
      let at = 0;
      const nextLine = () => {
        let end = text.indexOf('\n', at);
        if (end < 0) end = text.length;
        const line = text.slice(at, end > at && text.charCodeAt(end - 1) === 13 ? end - 1 : end);
        at = end + 1;
        return line;
      };
      while (at <= text.length) {
        const codeStr = nextLine().trim();
        const rawValue = at <= text.length ? nextLine() : undefined;
        if (!codeStr) continue;
        const code = parseInt(codeStr);
        // 【変更 0.698】文字の値 (1・3) は前後の空白を残す。MTEXT は 3 と 1 をつないで 1 つの文にするので、0.680 までは区切りの位置の空白が消えて語がくっついた (0.653 のレビューの X51)
        const value = rawValue === undefined ? '' : (code === 1 || code === 3) ? rawValue : rawValue.trim();
        codes.push({
          code,
          value
        });
        if (code === 0 && value.toUpperCase() === "EOF") break;
      }
    }
    const sections = this.splitSections(codes);
    codes = [];   // 【追加 0.598】節に切り出したので手放す
    this._imageDefs = this.parseImageDefs(sections['OBJECTS'] || []);
    const header = this.parseHeader(sections['HEADER'] || []);
    const tables = sections['TABLES'] || [];
    const layers = this.parseLayers(tables);
    const lineTypes = this.parseLineTypes(tables);
    // 【追加 0.952】全体の線種の尺度 ($LTSCALE)。0.951 までは読まず、1/500 の mm の図面の一点鎖線が 500 分の 1 の細かさで実線のように見えた
    const ltScale = parseFloat(header.variable('$LTSCALE') || '');
    if (Number.isFinite(ltScale) && ltScale > 0 && ltScale !== 1) for (const k of Object.keys(lineTypes)) lineTypes[k] = lineTypes[k].map(d => d * ltScale);
    // 【変更 0.857】作る図形の合計は、図面 1 つ (全ブロックと ENTITIES) で数える。0.802 までは parseEntitiesSplit を呼ぶたびに 0 から数えたので、
    // ブロックごとに別の 200 万個ぶんがあり、配列挿入 2 個のブロックを 12 個並べた 2.5 KB の DXF で 2,500 万個・3 GB になった (0.802 のレビューの C3)
    this._producedTotal = 0; this._producedWarned = false;
    const blocks = this.parseBlocks(sections['BLOCKS'] || []);
    const entResult = this.parseEntitiesSplit(sections['ENTITIES'] || []);
    const modelEntities = entResult.modelEntities;
    const blockViewports = this.parsePaperSpaceViewports(sections['BLOCKS'] || []);
    DocumentPostProcessor.fillDimensionBlockText(modelEntities, blocks);
    const referenced = DocumentPostProcessor.collectReferencedBlockNames(modelEntities, blocks);
    const expanded = [...modelEntities];
    DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
    DocumentPostProcessor.deduplicateDimensionTexts(expanded, modelEntities.length);   // 【修正 0.872】展開して足した文字だけが対象 (0.848 のレビュー C3)
    const blockRecordHandles = this.parseBlockRecordHandles(tables);
    const layoutPaperSizes = this.parseLayoutPaperSizes(sections['OBJECTS'] || [], blockRecordHandles);
    let paperLayouts = this.buildPaperSpaceLayouts(blocks, blockViewports, entResult.paperEntities, entResult.paperViewports, layoutPaperSizes);
    if (paperLayouts.length === 0) {
      const fallback = DocumentPostProcessor.detectPaperLayout(blocks, referenced, new Set());
      if (fallback) paperLayouts.push(fallback);
    }
    return new CadDocument(header, layers, blocks, expanded, paperLayouts, lineTypes);
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.598】$DWGCODEPAGE の値の行。無ければ null */
  static findCodePage(text: string) {
    const m = /(?:^|\n)[^\S\n]*9[^\S\n]*\n[^\S\n]*\$DWGCODEPAGE[^\S\n]*\n[^\S\n]*3[^\S\n]*\n([^\n]*)/i.exec(text);
    return m ? m[1] : null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.598】headerOnly: 最初の節の終わりで止める (文字コードを探すとき)
  static tokenizeBinary(buffer: ArrayBuffer, encoding: string, headerOnly = false) {
    const view = new DataView(buffer);
    const decoder = new TextDecoder(encoding);
    const codes: DxfCode[] = [];
    let offset = 22; // skip sentinel
    while (offset < view.byteLength) {
      if (offset + 2 > view.byteLength) break;
      const code = view.getUint16(offset, true);
      offset += 2;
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
        offset += 1 + view.getUint8(offset);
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
      if (code === 0 && valStr.trim().toUpperCase() === "EOF") break;
      if (headerOnly && code === 0 && valStr.trim() === "ENDSEC") break;
    }
    return codes;
  }
  // -------------------------------------------------------------------------------------------------
  static splitSections(codes: DxfCode[]) {
    const sections: Record<string, DxfCode[]> = {};
    let currentSection: string | null = null,
      expectingName = false,
      start = 0;
    // 【変更 0.598】1 組ずつ写さず、範囲でまとめて切り出す
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0 && gc.value.trim() === "SECTION") {
        expectingName = true;
        currentSection = null;
      } else if (gc.code === 2 && expectingName) {
        currentSection = gc.value.trim();
        expectingName = false;
        start = i + 1;
      } else if (gc.code === 0 && gc.value.trim() === "ENDSEC") {
        if (currentSection) sections[currentSection] = codes.slice(start, i);
        currentSection = null;
        expectingName = false;
      }
    }
    return sections;
  }
  // -------------------------------------------------------------------------------------------------
  static parseHeader(codes: DxfCode[]) {
    const vars: Record<string, string> = {};
    let currentVar: string | null = null;
    for (const gc of codes) {
      if (gc.code === 9) currentVar = gc.value.trim();
      else if (currentVar) vars[currentVar] = gc.value.trim();
    }
    return new CadHeader(vars);
  }
  // -------------------------------------------------------------------------------------------------
  static parseLayers(codes: DxfCode[]) {
    const layers: Record<string, CadLayer> = {
      "0": CadLayer.defaultLayer()
    };
    // 【修正 v0.89】TABLE直後の「2 LAYER」(テーブル名)をレイヤ名として拾ってしまい、
    // どの図面にも "LAYER" という実在しないレイヤが1件必ず生成されていた。
    // LTYPEテーブル側と同じ inEntry 方式にして、最初の「0 LAYER」以降のみを
    // レイヤ定義として扱う。
    let inTable = false,
      inEntry = false,
      name: string | null = null,
      color = 7,
      visible = true,
      plot = true,
      lt = "",
      lw = -1,
      frozen = false,   // 【追加 0.209】凍結した画層 (70 の 1 ビット目) は描かない (DWG と同じ)
      tc = -1;   // 【追加 0.698】画層の実 RGB (420)。0.680 までは読まず、62 の色番号の色で描いていた (0.653 のレビューの X52)
    // 【修正 0.209】370 は 1/100 mm (DWG の番号ではない)。0.208 は DWG の表で引いていたので 0.13 mm が 0.6 mm になっていた
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0 && gc.value.trim() === "TABLE") {
        if (i + 1 < codes.length && codes[i + 1].value.trim() === "LAYER") inTable = true;
      } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
        if (inTable && inEntry && name) layers[name] = new CadLayer(name, tc >= 0 ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : CadColor.byIndex(Math.abs(color)), visible && !frozen, plot && name.toUpperCase() !== "DEFPOINTS", lt, lw >= 0 ? lw / 100 : DwgHelpers.dwgLineWeightToMm(lw));
        inTable = false;
        inEntry = false;
        name = null;
      } else if (inTable) {
        if (gc.code === 0 && gc.value.trim() === "LAYER") {
          if (inEntry && name) layers[name] = new CadLayer(name, tc >= 0 ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : CadColor.byIndex(Math.abs(color)), visible && !frozen, plot && name.toUpperCase() !== "DEFPOINTS", lt, lw >= 0 ? lw / 100 : DwgHelpers.dwgLineWeightToMm(lw));
          inEntry = true;
          name = null;
          color = 7;
          visible = true;
          plot = true;
          lt = "";
          lw = -1;
          frozen = false;
          tc = -1;
        } else if (inEntry) {
          if (gc.code === 2) name = gc.value.trim();
          else if (gc.code === 70) frozen = (parseInt(gc.value) & 1) === 1;
          else if (gc.code === 6) lt = gc.value.trim();
          else if (gc.code === 62) {
            color = parseInt(gc.value);
            visible = color >= 0;
          } else if (gc.code === 420) tc = parseInt(gc.value);   // 【追加 0.698】X52
          else if (gc.code === 290) plot = parseInt(gc.value) !== 0;
          else if (gc.code === 370) lw = parseInt(gc.value);
        }
      }
    }
    return layers;
  }
  // -------------------------------------------------------------------------------------------------
  static parseLineTypes(codes: DxfCode[]) {
    const ltypes: Record<string, number[]> = {};
    let inTable = false,
      inEntry = false,
      name: string | null = null,
      dashes: number[] = [];
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0 && gc.value.trim() === "TABLE") {
        if (i + 1 < codes.length && codes[i + 1].value.trim() === "LTYPE") inTable = true;
      } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
        if (inTable && inEntry && name && dashes.length > 0) ltypes[name] = dashes;
        inTable = false;
        inEntry = false;
      } else if (inTable) {
        if (gc.code === 0 && gc.value.trim() === "LTYPE") {
          if (inEntry && name && dashes.length > 0) ltypes[name] = dashes;
          inEntry = true;
          name = null;
          dashes = [];
        } else if (inEntry) {
          if (gc.code === 2) name = gc.value.trim();
          else if (gc.code === 49 && dashes.length < DXF_LTYPE_DASHES) dashes.push(parseFloat(gc.value));   // 【変更 0.857】個数を切る (DXF の線種の要素は 12 個まで)
        }
      }
    }
    return ltypes;
  }
  // -------------------------------------------------------------------------------------------------
  static parseBlocks(codes: DxfCode[]) {
    const blocks: Record<string, CadBlock> = {};
    let inHdr = false,
      inEnts = false,
      bName: string | null = null,
      bx = 0,
      by = 0,
      ents: CadEntity[] = [],
      body: DxfCode[] = [];
    // 【バグ修正 0.580】ブロックの中身も ENTITIES と同じ読み方にする。0.579 までブロックの中の POLYLINE は
    // VERTEX ごと捨てられていた (POLYLINE の図枠や部品が消えていた)
    const finish = () => {
      const r = this.parseEntitiesSplit(body);
      ents = r.modelEntities.concat(r.paperEntities);
      if (bName) blocks[bName] = new CadBlock(bName, new Point2D(bx, by), ents);
    };
    for (const gc of codes) {
      if (!inHdr && !inEnts) {
        if (gc.code === 0 && gc.value.trim() === "BLOCK") {
          inHdr = true;
          bName = null;
          bx = 0;
          by = 0;
          ents = [];
          body = [];
        }
      } else if (inHdr) {
        if (gc.code === 0) {
          if (gc.value.trim() === "ENDBLK") {
            if (bName) blocks[bName] = new CadBlock(bName, new Point2D(bx, by), ents);
            inHdr = false;
          } else {
            inHdr = false;
            inEnts = true;
            body.push(gc);
          }
        } else {
          if (gc.code === 2) bName = gc.value.trim();
          else if (gc.code === 10) bx = parseFloat(gc.value);
          else if (gc.code === 20) by = parseFloat(gc.value);
        }
      } else if (inEnts) {
        if (gc.code === 0 && gc.value.trim() === "ENDBLK") {
          finish();
          inEnts = false;
        } else body.push(gc);
      }
    }
    return blocks;
  }
  // -------------------------------------------------------------------------------------------------
  static parseEntitiesSplit(codes: DxfCode[]) {
    const modelEntities: CadEntity[] = [],
      paperEntities: CadEntity[] = [],
      paperViewports: CadViewport[] = [];
    let currentType: string | null = null,
      currentCodes: DxfCode[] = [],
      paperSpace = false;
    let inPoly = false,
      polyHdrs: DxfCode[] = [],
      verts: InstanceType<typeof CadPolyline.Vertex>[] = [],
      vrecs: DxfVertexRec[] = [],
      polyFlags = 0,
      polyM = 0,
      polyN = 0,
      polyClosed = false,
      polyPS = false;
    let seenVp = false;
    // 【追加 0.760】作る図形の合計の上限 (部分図の展開と同じ 200 万)。MINSERT・INSERT の配列 (1024 × 1024 で 105 万個) を並べた数 MB の細工した図面で、
    // 数億個の図形を作ってメモリー切れになった。超えたら以降は読まず、警告で知らせる
    // 【変更 0.857】数は parse() 1 回で通して持つ (上の parse() の注)
    const flush = () => {
      if (!currentType) return;
      if ((this._producedTotal || 0) > CAD_EXPAND_DOC_ENTITIES) {
        if (!this._producedWarned) { this._producedWarned = true; ParseWarn.skip("DxfReader 図形の総数", new Error('図形が ' + CAD_EXPAND_DOC_ENTITIES.toLocaleString() + ' 個を超えたので、残りは読みませんでした')); }
        return;
      }
      if (paperSpace && currentType === "VIEWPORT") {
        const vp = this.parseViewportCodes(currentCodes, seenVp);
        if (vp) paperViewports.push(vp);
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
    for (const gc of codes) {
      if (gc.code === 0) {
        const nt = gc.value.trim();
        if (inPoly) {
          if (nt === "VERTEX") {
            if (currentType === "VERTEX") {
              verts.push(this.extractVertex(currentCodes));
              vrecs.push(this.extractVertexRecord(currentCodes));
            }
            currentType = "VERTEX";
            currentCodes = [];
          } else if (nt === "SEQEND") {
            if (currentType === "VERTEX") {
              verts.push(this.extractVertex(currentCodes));
              vrecs.push(this.extractVertexRecord(currentCodes));
            }
            // 【追加 0.953】60 が 1 (表示しない) の POLYLINE は描かない。ほかの図形は 0.698 から見ているが、POLYLINE は別の道を通るので
            // 抜けていた (0.952 のレビュー G-3)
            if (polyHdrs.some(c => c.code === 60 && parseInt(c.value) === 1)) { inPoly = false; currentType = null; currentCodes = []; continue; }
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
            const meshOut = DwgHelpers.buildMeshEntities(vrecs, polyFlags, polyM, polyN, this.extractProps(polyHdrs));
            if (meshOut) {
              for (const e of meshOut) {
                if (polyPS) paperEntities.push(e);
                else modelEntities.push(e);
              }
            } else if (verts.length) {
              // 【追加 0.580】曲線にしたポリラインの制御点 (頂点のフラグ 16) は描かない
              const shown = verts.filter((_, i) => (vrecs[i].flags & 16) === 0);
              // 【追加 0.616】幅のある 2D ポリライン。見出しの 40・41 が既定の幅、頂点の 40・41 がそれを上書きする
              const dsw = this.getNum(polyHdrs, 40, 0) || 0, dew = this.getNum(polyHdrs, 41, 0) || 0;
              const recs = vrecs.filter(r => (r.flags & 16) === 0);
              if ((dsw > 0 || dew > 0 || recs.some(r => (r.sw || 0) > 0 || (r.ew || 0) > 0)) && (polyFlags & 8) === 0 && (polyFlags & 64) === 0) {
                const wv: WideVertex[] = recs.map(r => { const own = (r.sw || 0) > 0 || (r.ew || 0) > 0; return { x: r.x, y: r.y, bulge: r.b, sw: own ? r.sw || 0 : dsw, ew: own ? r.ew || 0 : dew }; });
                const wide = expandWidePolyline(wv, polyClosed, this.extractProps(polyHdrs));
                if (wide) {
                  for (const e of wide) { this.flipByCodes(e, polyHdrs); if (polyPS) paperEntities.push(e); else modelEntities.push(e); }
                  inPoly = false; currentType = null; currentCodes = [];
                  continue;
                }
              }
              const poly = new CadPolyline(shown.length ? shown : verts, polyClosed, this.extractProps(polyHdrs));
              // 【変更 0.706】3D ポリライン (70 の 8) の頂点は WCS なので、押し出し方向で裏返さない。0.701 までは負の押し出しで左右反転した
              // (0.701 のレビューの DXF の 3D ポリライン)
              if ((polyFlags & 8) === 0) this.flipByCodes(poly, polyHdrs);
              if (polyPS) paperEntities.push(poly);
              else modelEntities.push(poly);
            }
            inPoly = false;
            currentType = null;
            currentCodes = [];
          } else {
            currentType = nt;
            currentCodes = [];
          }
          continue;
        }
        if (currentType !== null && currentType !== "POLYLINE") flush();
        if (nt === "POLYLINE") {
          inPoly = true;
          polyHdrs = [];
          verts = [];
          vrecs = [];
          polyFlags = 0;
          polyM = 0;
          polyN = 0;
          polyClosed = false;
          polyPS = false;
          currentType = "POLYLINE";
          currentCodes = [];
          paperSpace = false;
        } else {
          currentType = nt;
          currentCodes = [];
          paperSpace = false;
        }
      } else {
        currentCodes.push(gc);
        if (gc.code === 67 && parseInt(gc.value) === 1) paperSpace = true;
        if (inPoly && currentType === "POLYLINE") {
          polyHdrs.push(gc);
          if (gc.code === 70) {
            polyFlags = parseInt(gc.value) || 0;
            polyClosed = (polyFlags & 1) !== 0;
          }
          if (gc.code === 71) polyM = parseInt(gc.value) || 0;
          if (gc.code === 72) polyN = parseInt(gc.value) || 0;
          if (gc.code === 67 && parseInt(gc.value) === 1) polyPS = true;
        }
      }
    }
    if (currentType !== null && !inPoly) flush();
    return {
      modelEntities,
      paperEntities,
      paperViewports
    };
  }
  // -------------------------------------------------------------------------------------------------
  static extractVertex(codes: DxfCode[]) {
    let x = 0,
      y = 0,
      b = 0;
    for (const gc of codes) {
      if (gc.code === 10) x = parseFloat(gc.value);
      else if (gc.code === 20) y = parseFloat(gc.value);
      else if (gc.code === 42) b = parseFloat(gc.value);
    }
    return new CadPolyline.Vertex(new Point2D(x, y), b);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.106】VERTEX を「種別つき」で取り出す。
  // メッシュの判定に 70(種別) と 71〜74(面を構成する頂点番号)が要る。
  static extractVertexRecord(codes: DxfCode[]): DxfVertexRec {
    let x = 0,
      y = 0,
      b = 0,
      sw = 0,
      ew = 0,
      flags = 0;
    const idx = [];
    for (const gc of codes) {
      if (gc.code === 10) x = parseFloat(gc.value);
      else if (gc.code === 20) y = parseFloat(gc.value);
      else if (gc.code === 42) b = parseFloat(gc.value);
      else if (gc.code === 70) flags = parseInt(gc.value) || 0;
      else if (gc.code === 40) sw = parseFloat(gc.value) || 0;   // 【追加 0.616】幅
      else if (gc.code === 41) ew = parseFloat(gc.value) || 0;
      else if (gc.code >= 71 && gc.code <= 74) idx.push(parseInt(gc.value) || 0);
    }
    return { x: x, y: y, b: b, flags: flags, idx: idx, sw: sw, ew: ew };
  }
  // -------------------------------------------------------------------------------------------------
  static extractProps(codes: DxfCode[]) {
    let h = "0",
      l = "0",
      c = 256,
      tc = -1,   // 【追加 0.580】実 RGB (420)
      lt = "",
      lw = -1,
      lts = 1;   // 【追加 0.952】図形の線種の尺度 (48)
    for (const gc of codes) {
      if (gc.code === 5) h = gc.value.trim();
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
    return p;
  }
  // -------------------------------------------------------------------------------------------------
  static getNum(codes: DxfCode[], code: number, def: number): number {
    for (const gc of codes)
      if (gc.code === code) return parseFloat(gc.value);
    return def;
  }
  // -------------------------------------------------------------------------------------------------
  static getStr(codes: DxfCode[], code: number, def: string): string {
    for (const gc of codes)
      if (gc.code === code) return gc.value.trim();
    return def;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】押し出し 210・220・230 が (0,0,-1) の図形を図面の座標へ直す
  static flipByCodes(e: CadEntity, codes: DxfCode[]) {
    const z = this.getNum(codes, 230, 1);
    if (z < 0) DwgHelpers.flipOcs(e, [this.getNum(codes, 210, 0), this.getNum(codes, 220, 0), z]);
    return e;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】OBJECTS の IMAGEDEF のファイル名
  static parseImageDefs(codes: DxfCode[]) {
    const m = new Map<string, string>();
    let inDef = false, h = "", name = "";
    const flush = () => { if (inDef && h && name) m.set(h.toUpperCase(), name); };
    for (const gc of codes) {
      if (gc.code === 0) { flush(); inDef = gc.value.trim() === "IMAGEDEF"; h = ""; name = ""; }
      else if (inDef && gc.code === 5) h = gc.value.trim();
      else if (inDef && gc.code === 1) name = gc.value.trim();
    }
    flush();
    return m;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】HATCH の境界を順に読む。91 (境界の数) の後に、92 (種類)・折れ線または辺の列が続く。
  // 0.579 は 10・20 の組を全部頂点として拾っていたので、円弧の辺の中心やスプラインの制御点まで線でつないでいた
  static readHatchPaths(codes: DxfCode[]) {
    const i91 = codes.findIndex(gc => gc.code === 91);
    if (i91 < 0) return null;
    const loops: Point2D[][] = [];
    let i = i91 + 1;
    const n = parseInt(codes[i91].value) || 0;
    const num = () => parseFloat(codes[i++].value);
    const is = (c: number) => i < codes.length && codes[i].code === c;
    const pt = (cx: number) => {
      let x = 0, y = 0;
      if (is(cx)) x = num();
      if (is(cx + 10)) y = num();
      return new Point2D(x, y);
    };
    for (let k = 0; k < n; k++) {
      while (i < codes.length && codes[i].code !== 92) { if (codes[i].code === 75 || codes[i].code === 98) return loops; i++; }
      if (i >= codes.length) break;
      const flag = parseInt(codes[i++].value) || 0;
      const loop: Point2D[] = [];
      if (flag & 2) {
        let hasB = false, closed = false, cnt = 0;
        while (i < codes.length && codes[i].code !== 10) {
          const c = codes[i].code;
          if (c === 72) hasB = parseInt(codes[i].value) !== 0;
          else if (c === 73) closed = parseInt(codes[i].value) !== 0;
          else if (c === 93) cnt = parseInt(codes[i].value) || 0;
          else if (c === 97 || c === 92) break;
          i++;
        }
        const pts: Point2D[] = [], bs: number[] = [];
        for (let j = 0; j < cnt && is(10); j++) {
          pts.push(pt(10));
          bs.push(is(42) ? num() : 0);
        }
        appendEdge(loop, hasB ? bulgePathPoints(pts, bs, closed) : pts);
      } else {
        const ne = is(93) ? parseInt(codes[i++].value) || 0 : 0;
        for (let j = 0; j < ne; j++) {
          while (i < codes.length && codes[i].code !== 72 && codes[i].code !== 97) i++;
          if (!is(72)) break;
          const ty = parseInt(codes[i++].value) || 0;
          if (ty === 1) {
            const p = pt(10), q = pt(11);
            appendEdge(loop, [p, q]);
          } else if (ty === 2) {
            const c = pt(10), r = is(40) ? num() : 0, sa = is(50) ? num() : 0, ea = is(51) ? num() : 360, ccw = is(73) ? num() !== 0 : true;
            appendEdge(loop, arcEdgePoints(c.x, c.y, r, sa * Math.PI / 180, ea * Math.PI / 180, ccw));
          } else if (ty === 3) {
            const c = pt(10), m = pt(11), ra = is(40) ? num() : 1, sa = is(50) ? num() : 0, ea = is(51) ? num() : 360, ccw = is(73) ? num() !== 0 : true;
            appendEdge(loop, ellipseEdgePoints(c.x, c.y, m.x, m.y, ra, sa * Math.PI / 180, ea * Math.PI / 180, ccw));
          } else if (ty === 4) {
            const deg = is(94) ? num() : 3;
            while (i < codes.length && ![40, 10].includes(codes[i].code) && codes[i].code !== 97) i++;
            const knots: number[] = [], ctrl: Point2D[] = [], ws: number[] = [], fit: Point2D[] = [];
            while (is(40)) knots.push(num());
            while (is(10)) { ctrl.push(pt(10)); if (is(42)) ws.push(num()); }
            if (is(97)) { const c97 = i; const nf = parseInt(codes[i].value) || 0; if (i + 1 < codes.length && codes[i + 1].code === 11) { i++; for (let q = 0; q < nf && is(11); q++) fit.push(pt(11)); }
              // 【変更 0.953】通過点 0 個の 97 (AutoCAD 2010 以降はいつも書く) は、この辺のものとして読み進める。0.952 までは境界の元の図形の数
              // (境界の終わりの 97) とみなして戻り、後ろの辺が全部落ちて、塗りの境界がまっすぐな弦で閉じた (0.952 のレビュー G-1)。
              // 最後の辺では、すぐ後ろにもう 1 つ 97 があるときだけ、この辺のものとする
              else if (j < ne - 1 || (i + 1 < codes.length && codes[i + 1].code === 97)) i++;
              else i = c97; }
            if (is(12)) pt(12);
            if (is(13)) pt(13);
            appendEdge(loop, splineEdgePoints(deg, knots, ctrl, ws.length === ctrl.length ? ws : null) || (fit.length >= 2 ? fit : ctrl));
          } else break;
        }
      }
      if (loop.length) loops.push(loop);
    }
    return loops;
  }
  // -------------------------------------------------------------------------------------------------
  static handleEntity(type: string, codes: DxfCode[]): CadEntity | CadEntity[] | null {
    // 【追加 0.698】60 が 1 の図形は「表示しない」(DXF の共通の群コード)。0.680 までは見ずに描いていた (0.653 のレビューの X53)
    for (const gc of codes) if (gc.code === 60 && parseInt(gc.value) === 1) return null;
    const e = this.handleEntity0(type, codes);
    if (e && !Array.isArray(e)) this.flipByCodes(e, codes);
    return e;
  }
  // -------------------------------------------------------------------------------------------------
  static handleEntity0(type: string, codes: DxfCode[]): CadEntity | CadEntity[] | null {
    const p = this.extractProps(codes);
    // 【追加 0.580】SOLID・TRACE・3DFACE・ATTRIB・MINSERT・LEADER・MLINE・IMAGE (DWG と揃えた)
    const P = (c: number) => new Point2D(this.getNum(codes, c, 0), this.getNum(codes, c + 10, 0));
    if (type === "SOLID" || type === "TRACE") return new CadSolid(P(10), P(11), P(12), P(13), p);
    if (type === "3DFACE") return DwgHelpers.faceEdges([10, 11, 12, 13].map(c => { const q = P(c); return [q.x, q.y, 0]; }), this.getNum(codes, 70, 0), p);
    if (type === "ATTRIB" && (this.getNum(codes, 70, 0) & 1)) return null;
    if (type === "INSERT" && this.getNum(codes, 70, 1) * this.getNum(codes, 71, 1) > 1) {
      const n0 = this.getNum(codes, 70, 1), m0 = this.getNum(codes, 71, 1);
      const n = Math.min(n0, 1024), m = Math.min(m0, 1024);
      // 【追加 0.706】1,024 を超える列・行は描かないので、描かなかった数を読み飛ばしとして知らせる。0.701 までは黙って途中まで描いた
      // (0.680 のレビューの DXF 配列挿入の上限)
      if (n0 * m0 > n * m && Number.isFinite(n0 * m0)) {
        ParseWarn.skip("DxfReader 配列挿入", new Error('列 ' + n0 + '・行 ' + m0 + ' の配列を 1,024 × 1,024 までにしました'));
        ParseWarn.count += n0 * m0 - n * m - 1;
      }
      const dx = this.getNum(codes, 44, 0), dy = this.getNum(codes, 45, 0), a = this.getNum(codes, 50, 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = P(10);
      const out: CadEntity[] = [];
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
        const u = i * dx, v = j * dy;
        out.push(this.flipByCodes(new CadInsert(this.getStr(codes, 2, ""), new Point2D(o.x + u * c - v * s, o.y + u * s + v * c), this.getNum(codes, 41, 1), this.getNum(codes, 42, 1), this.getNum(codes, 50, 0), p), codes));
      }
      return out;
    }
    if (type === "LEADER") {
      const verts = [];
      let x = 0;
      for (const gc of codes) {
        if (gc.code === 10) x = parseFloat(gc.value);
        else if (gc.code === 20) verts.push(new CadPolyline.Vertex(new Point2D(x, parseFloat(gc.value)), 0));
      }
      return verts.length >= 2 ? new CadPolyline(verts, false, p) : null;
    }
    if (type === "MLINE") {
      // 【修正 0.760】要素数 (73) は 0〜64 に切る (DWG 側と同じ)。20 億と書いた MLINE で空の配列を 20 億個作ろうとした
      const nl = Math.max(0, Math.min(64, Math.floor(this.getNum(codes, 73, 0) || 0))), closed = (this.getNum(codes, 71, 0) & 2) !== 0;
      const lines: InstanceType<typeof CadPolyline.Vertex>[][] = [];
      for (let j = 0; j < nl; j++) lines.push([]);
      let vx = 0, vy = 0, mx = 0, my = 0, li = -1, first = true, x = 0;
      for (const gc of codes) {
        if (gc.code === 11) x = parseFloat(gc.value);
        else if (gc.code === 21) { vx = x; vy = parseFloat(gc.value); li = -1; }
        else if (gc.code === 13) x = parseFloat(gc.value);
        else if (gc.code === 23) { mx = x; my = parseFloat(gc.value); }
        else if (gc.code === 74) { li++; first = true; }
        else if (gc.code === 41 && first && li >= 0 && li < nl) {
          const d = parseFloat(gc.value);
          lines[li].push(new CadPolyline.Vertex(new Point2D(vx + mx * d, vy + my * d), 0));
          first = false;
        }
      }
      return lines.filter(l => l.length >= 2).map(l => new CadPolyline(l, closed, p));
    }
    if (type === "IMAGE") {
      const ins = P(10), u = P(11), v = P(12), size = P(13);
      const name = (this._imageDefs && this._imageDefs.get(this.getStr(codes, 340, "").toUpperCase())) || "";
      return DwgHelpers.imageOutline([ins.x, ins.y], [u.x, u.y], [v.x, v.y], [size.x, size.y], name, p);
    }
    if (type === "LINE") return new CadLine(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, 0), this.getNum(codes, 21, 0)), p);
    if (type === "CIRCLE") return new CadCircle(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 1), p);
    if (type === "ARC") return new CadArc(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 1), this.getNum(codes, 50, 0), this.getNum(codes, 51, 360), p);
    if (type === "POINT") return new CadPoint(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), p);
    if (type === "TEXT" || type === "ATTRIB") {
      const px = this.getNum(codes, 10, 0),
        py = this.getNum(codes, 20, 0);
      const ax = this.getNum(codes, 11, px),
        ay = this.getNum(codes, 21, py);
      const t = new CadText(new Point2D(px, py), this.getNum(codes, 40, 2.5), this.getStr(codes, 1, ""), this.getNum(codes, 50, 0), this.getNum(codes, 41, 1), this.getStr(codes, 7, ""), this.getNum(codes, 72, 0), this.getNum(codes, type === "ATTRIB" ? 74 : 73, 0), new Point2D(ax, ay), false, p);
      // 【追加 0.706】71 の 2 = 左右の鏡像、4 = 上下の鏡像。0.701 までは読まず、反転した注記も普通の向きで出た (0.680 のレビューの DXF 文字の鏡像)
      const mir = this.getNum(codes, 71, 0) & 6;
      if (mir) t.mirror = mir;
      return t;
    }
    if (type === "MTEXT") {
      let txt = "";
      for (const gc of codes) {
        if (gc.code === 3) txt += gc.value;
      }
      for (const gc of codes) {
        if (gc.code === 1) txt += gc.value;
      }
      txt = txt.replace(/\\P/g, '\n');
      // 【修正 0.209】向きは 50 (角度) か、11・21 (文字の進む向き) のどちらかで書かれる。0.208 は 50 だけを見ていた
      let mrot = this.getNum(codes, 50, NaN);
      if (!isFinite(mrot)) {
        const dx = this.getNum(codes, 11, NaN), dy = this.getNum(codes, 21, NaN);
        mrot = (isFinite(dx) && isFinite(dy) && (dx !== 0 || dy !== 0)) ? Math.atan2(dy, dx) * 180 / Math.PI : 0;
      }
      const mt = new CadMtext(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 2.5), txt, mrot, this.getNum(codes, 41, 0), this.getNum(codes, 71, 1), this.getStr(codes, 7, ""), p);
      const ls = this.getNum(codes, 44, 1);   // 【追加 0.706】行送りの倍率 (0.25〜4)
      if (ls !== 1 && ls >= 0.25 && ls <= 4) mt.spacing = ls;
      return mt;
    }
    if (type === "LWPOLYLINE") {
      const verts: InstanceType<typeof CadPolyline.Vertex>[] = [];
      const wv: WideVertex[] = [];   // 【追加 0.616】幅 (40・41、全体の 43)
      let x = 0,
        y = 0,
        b = 0,
        sw = 0,
        ew = 0,
        hasP = false;
      const cw = this.getNum(codes, 43, 0) || 0;
      const pushV = () => {
        verts.push(new CadPolyline.Vertex(new Point2D(x, y), b));
        const own = sw > 0 || ew > 0;
        wv.push({ x, y, bulge: b, sw: own ? sw : cw, ew: own ? ew : cw });
      };
      for (const gc of codes) {
        if (gc.code === 10) {
          if (hasP) pushV();
          x = parseFloat(gc.value);
          b = 0;
          sw = 0;
          ew = 0;
          hasP = true;
        }
        if (gc.code === 20) y = parseFloat(gc.value);
        if (gc.code === 40) sw = Math.max(0, parseFloat(gc.value) || 0);
        if (gc.code === 41) ew = Math.max(0, parseFloat(gc.value) || 0);
        if (gc.code === 42) b = parseFloat(gc.value);
      }
      if (hasP) pushV();
      const closedL = (this.getNum(codes, 70, 0) & 1) !== 0;
      const wide = expandWidePolyline(wv, closedL, p);
      if (wide) {
        for (const e of wide) this.flipByCodes(e, codes);
        return wide;
      }
      return new CadPolyline(verts, closedL, p);
    }
    if (type === "ELLIPSE") {
      // 【変更 0.953】法線が下向きのだ円弧は、パラメーターの向きを返す (0.952 のレビュー G-9)
      const nz = Math.abs(this.getNum(codes, 210, 0)) < 1e-6 && Math.abs(this.getNum(codes, 220, 0)) < 1e-6 ? this.getNum(codes, 230, 1) : 1;
      const [esp, eep] = DwgHelpers.ellipseParams(this.getNum(codes, 41, 0), this.getNum(codes, 42, Math.PI * 2), nz);
      return new CadEllipse(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, 0), this.getNum(codes, 21, 0)), this.getNum(codes, 40, 1), esp, eep, p);
    }
    if (type === "INSERT") return new CadInsert(this.getStr(codes, 2, ""), new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 41, 1), this.getNum(codes, 42, 1), this.getNum(codes, 50, 0), p);
    if (type === "DIMENSION") {
      const fp1X = this.getNum(codes, 13, NaN),
        fp1Y = this.getNum(codes, 23, NaN),
        fp2X = this.getNum(codes, 14, NaN),
        fp2Y = this.getNum(codes, 24, NaN),
        rot = this.getNum(codes, 50, NaN);
      return new CadDimension(this.getStr(codes, 2, ""), new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, this.getNum(codes, 10, 0)), this.getNum(codes, 21, this.getNum(codes, 20, 0))), isNaN(fp1X) ? null : new Point2D(fp1X, fp1Y), isNaN(fp2X) ? null : new Point2D(fp2X, fp2Y), this.getNum(codes, 70, 0), this.getStr(codes, 1, ""), this.getNum(codes, 42, NaN), isNaN(rot) ? NaN : rot * Math.PI / 180, p);
    }
    if (type === "SPLINE") {
      const deg = this.getNum(codes, 71, 3),
        flags = this.getNum(codes, 70, 0),
        cpts = [],
        knts = [],
        fpts = [],
        wts: number[] = [];
      let x = 0,
        y = 0;
      for (const gc of codes) {
        if (gc.code === 10) x = parseFloat(gc.value);
        if (gc.code === 20) {
          y = parseFloat(gc.value);
          cpts.push(new Point2D(x, y));
        }
        if (gc.code === 11) x = parseFloat(gc.value);
        if (gc.code === 21) {
          y = parseFloat(gc.value);
          fpts.push(new Point2D(x, y));
        }
        if (gc.code === 40) knts.push(parseFloat(gc.value));
        if (gc.code === 41) wts.push(parseFloat(gc.value));
      }
      // 【追加 0.968】制御点が無く通過点だけのスプラインは、通過点を通る 3 次の曲線の制御点を作る (12・22 と 13・23 は両端の接線)。
      // 0.967 までは通過点を直線でつないだ (0.967 のレビューの C-1)
      if (cpts.length === 0 && fpts.length >= 2) {
        const tan = (c: number) => { const x = this.getNum(codes, c, NaN), y = this.getNum(codes, c + 10, NaN); return Number.isFinite(x) && Number.isFinite(y) ? new Point2D(x, y) : null; };
        const fit = SplineEvaluator.fromFitPoints(fpts, tan(12), tan(13), (flags & 1) !== 0);
        if (fit) return new CadSpline(3, flags & ~4, fit.knots, fit.ctrl, fpts, p);
      }
      const sp = new CadSpline(deg, flags, knts, cpts, fpts, p);
      // 【追加 0.706】有理スプライン (70 の 4) の重み (41)。0.701 までは捨てて、重みの違う曲線もすべて重み 1 の形で描いた
      // (0.680 のレビューの DXF の有理スプライン)。制御点と同じ数で、どれかが 1 でなければ持つ
      if (wts.length === cpts.length && wts.every(w => w > 0 && Number.isFinite(w)) && wts.some(w => w !== 1)) sp.weights = wts;
      return sp;
    }
    if (type === "HATCH") {
      // 【バグ修正 0.131】境界の頂点として 10/20 を無条件に拾っていた。
      // DXF の HATCH では 10/20 は境界の頂点以外にも使われる:
      //   ・基準点 (elevation point) … 100:AcDbHatch の直後、91 より前
      //   ・シードポイント            … 98 (個数) の後ろ
      // 実データ (ODA File Converter が書いた pumping_station) で、
      // 1 つの HATCH に 10/20 が 50 組あり、その内訳が
      // 基準点 1 + 境界頂点 42 (7 パス) + シードポイント 7 であることを
      // グループコード列で直接確認した。
      //
      // 実害は 2 つあった。
      //  ・基準点は必ず (0,0) なので、1 点だけのループとして紛れ込む。
      //    描画自体はされない (3 点未満のループは描画側で除外される) が、
      //    CadHatch.bounds() は数えるため、ハッチの外接矩形が必ず原点まで
      //    広がる。実測では A1 用紙の枠が [5,5,821,549] であるべきところ
      //    [0,-662,821,549] に膨らみ、図面が用紙の上半分へ押し上げられて
      //    いた。モデル空間側でも 1 つのハッチが y=-239,799 まで伸びていた。
      //  ・シードポイントは 98 の後ろに続くため、区切り (93) が来ないまま
      //    最後のループへ足されてしまう。こちらは実在するループに混ざるので
      //    実際に描画され、図面を斜めに横切る 1 本の線として見えていた。
      //
      // 境界データは 91 (境界パスの数) から始まり、75 (ハッチスタイル) /
      // 76 / 47 / 98 のいずれかで終わる。その区間の 10/20 だけを拾う。
      // 91 を持たない書き出しでは区間を判断できないので、その場合だけ
      // 従来どおり全部拾う (取りこぼすより従来の挙動のままの方が安全)。
      const gated = codes.some(gc => gc.code === 91);
      const loops = [];
      let cL = [];
      let x = 0,
        y = 0,
        inB = !gated;
      for (const gc of codes) {
        if (gated) {
          if (gc.code === 91) { inB = true; continue; }
          if (inB && (gc.code === 75 || gc.code === 76 || gc.code === 47 || gc.code === 98)) {
            inB = false;
            if (cL.length) {
              loops.push(cL);
              cL = [];
            }
            continue;
          }
          if (!inB) continue;
        }
        if (gc.code === 93) {
          if (cL.length) loops.push(cL);
          cL = [];
        }
        if (gc.code === 10) x = parseFloat(gc.value);
        if (gc.code === 20) {
          y = parseFloat(gc.value);
          cL.push(new Point2D(x, y));
        }
      }
      if (cL.length) loops.push(cL);
      // 【変更 0.580】辺の種類どおりに読めれば、そちらを使う (読めなければ上の拾い方のまま)
      let paths: Point2D[][] | null = null;
      try { paths = this.readHatchPaths(codes); } catch (e) { ParseWarn.skip("DxfReader.readHatchPaths", e); }
      if (paths && paths.length) { loops.length = 0; for (const l of paths) loops.push(l); }
      // 【修正 0.209】塗りつぶし (70 の 1 ビット目、または模様の名前が SOLID) は塗りとして描く。0.208 は全部を線のハッチにしていた。
      // 線の向きと間隔は 1 本目の模様の線 (53 = 角度、45・46 = 次の線へのずれ) から取る。0.208 は 53 (角度) を間隔にしていた。
      const hPat = this.getStr(codes, 2, "SOLID");
      const hSolid = (this.getNum(codes, 70, 0) & 1) === 1 || hPat.trim().toUpperCase() === 'SOLID';
      let hAng = this.getNum(codes, 52, 0), hSp = NaN;
      const pa = this.getNum(codes, 53, NaN), pdx = this.getNum(codes, 45, NaN), pdy = this.getNum(codes, 46, NaN);
      if (isFinite(pa) && isFinite(pdx) && isFinite(pdy)) {
        const ar = pa * Math.PI / 180;
        const d = Math.abs(-Math.sin(ar) * pdx + Math.cos(ar) * pdy);
        if (d > 0) { hSp = d; hAng = pa; }
      }
      if (!(hSp > 0)) hSp = 3.175 * (this.getNum(codes, 41, 1) || 1);
      const hatch = new CadHatch(loops, hSolid ? CadHatch.HatchType.SOLID : CadHatch.HatchType.PREDEFINED, hPat, hAng, hSp, p);
      // 【追加 0.706】ハッチングの方式 (75) と、模様の線の組すべて (78 の後)。0.701 までは方式を読まずにいつも 1 つおきに塗り
      // (内側も塗る指定で穴が開いた)、模様は 1 本目の線の組だけを描いた (0.680 のレビューの DXF ハッチング方式・複数線ハッチング)
      const hs = this.getNum(codes, 75, 0);
      if (hs === 1 || hs === 2) hatch.style = hs;
      if (!hSolid) { const pl = DxfReader.hatchPatLines(codes); if (pl.length) hatch.patLines = pl; }
      return hatch;
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  static parsePaperSpaceViewports(codes: DxfCode[]) {
    const res: Record<string, CadViewport[]> = {};
    let cBlk: string | null = null,
      isPS = false,
      inHdr = false,
      cType: string | null = null,
      eCodes: DxfCode[] = [],
      seenVp = false;
    for (const gc of codes) {
      if (gc.code === 0 && gc.value.trim() === "BLOCK") {
        if (isPS && cType === "VIEWPORT" && eCodes.length) {
          const vp = this.parseViewportCodes(eCodes, seenVp);
          if (vp) {
            res[cBlk!] = res[cBlk!] || [];
            res[cBlk!].push(vp);
          }
        }
        cBlk = null;
        isPS = false;
        inHdr = true;
        cType = null;
        eCodes = [];
        seenVp = false;
      } else if (inHdr && gc.code === 2) {
        cBlk = gc.value.trim();
        isPS = cBlk.startsWith("*Paper_Space");
      } else if (inHdr && gc.code === 0) {
        inHdr = false;
        if (isPS) {
          if (gc.value.trim() === "ENDBLK") {
            cBlk = null;
            isPS = false;
          } else {
            cType = gc.value.trim();
            eCodes = [];
          }
        }
      } else if (!inHdr && isPS) {
        if (gc.code === 0) {
          if (cType === "VIEWPORT") {
            const vp = this.parseViewportCodes(eCodes, seenVp);
            if (vp) {
              res[cBlk!] = res[cBlk!] || [];
              res[cBlk!].push(vp);
              seenVp = true;
            }
          }
          if (gc.value.trim() === "ENDBLK") {
            cBlk = null;
            isPS = false;
            cType = null;
            seenVp = false;
          } else {
            cType = gc.value.trim();
            eCodes = [];
          }
        } else eCodes.push(gc);
      } else if (gc.code === 0 && gc.value.trim() === "ENDBLK") {
        inHdr = false;
        cBlk = null;
        isPS = false;
        seenVp = false;
      }
    }
    if (isPS && cType === "VIEWPORT" && eCodes.length) {
      const vp = this.parseViewportCodes(eCodes, seenVp);
      if (vp) {
        res[cBlk!] = res[cBlk!] || [];
        res[cBlk!].push(vp);
      }
    }
    return res;
  }
  // -------------------------------------------------------------------------------------------------
  static parseViewportCodes(codes: DxfCode[], isSub: boolean) {
    let id = 0,
      cx = 0,
      cy = 0,
      w = 0,
      h = 0,
      dcx = 0,
      dcy = 0,
      tx = 0,
      ty = 0,
      mh = 0,
      tw = 0;
    for (const gc of codes) {
      if (gc.code === 69) id = parseInt(gc.value);
      else if (gc.code === 10) cx = parseFloat(gc.value);
      else if (gc.code === 20) cy = parseFloat(gc.value);
      else if (gc.code === 40) w = parseFloat(gc.value);
      else if (gc.code === 41) h = parseFloat(gc.value);
      else if (gc.code === 12) dcx = parseFloat(gc.value);
      else if (gc.code === 22) dcy = parseFloat(gc.value);
      else if (gc.code === 17) tx = parseFloat(gc.value);
      else if (gc.code === 27) ty = parseFloat(gc.value);
      else if (gc.code === 45) mh = parseFloat(gc.value);
      else if (gc.code === 51) tw = parseFloat(gc.value);   // 【追加 0.706】ビューの傾き (度)
    }
    if (id === 1 || (id === 0 && !isSub) || mh <= 0 || h <= 0 || w <= 0) return null;
    const vp = new CadViewport(id, new Point2D(cx, cy), w, h, new Point2D(dcx + tx, dcy + ty), mh);
    // 【追加 0.706】ビューの傾き。0.701 までは読まず、傾けたビューポートも傾けずに描いた (0.701 のレビューの DXF ビューの傾斜角)
    if (Number.isFinite(tw) && Math.abs(tw % 360) > 1e-9) { vp.twist = tw; vp.target = new Point2D(tx, ty); }
    return vp;
  }
  // 【追加 0.706】HATCH の模様の線の組 (78 = 組の数、各組は 53 角度・43/44 基準点・45/46 ずれ・79 破線の数・49 破線の長さ)。値は尺度と角度を掛けた後のもの
  static hatchPatLines(codes: DxfCode[]): HatchPatLine[] {
    const out: HatchPatLine[] = [];
    const i78 = codes.findIndex(gc => gc.code === 78);
    if (i78 < 0) return out;
    const want = parseInt(codes[i78].value) || 0;
    let cur: HatchPatLine | null = null;
    for (let i = i78 + 1; i < codes.length && out.length <= want; i++) {
      const gc = codes[i], v = parseFloat(gc.value);
      if (gc.code === 53) { if (cur) out.push(cur); cur = { a: v, x: 0, y: 0, dx: 0, dy: 0, dash: [] }; }
      else if (!cur) { if (gc.code === 98 || gc.code === 47) break; }
      else if (gc.code === 43) cur.x = v; else if (gc.code === 44) cur.y = v;
      else if (gc.code === 45) cur.dx = v; else if (gc.code === 46) cur.dy = v;
      else if (gc.code === 49) cur.dash.push(v);
      else if (gc.code === 98 || gc.code === 47 || gc.code === 1001) break;
    }
    if (cur) out.push(cur);
    return out.slice(0, Math.max(0, want)).filter(l => [l.a, l.x, l.y, l.dx, l.dy].every(Number.isFinite) && l.dash.every(Number.isFinite));
  }
  // -------------------------------------------------------------------------------------------------
  static parseBlockRecordHandles(codes: DxfCode[]) {
    const m: Record<string, string> = {};
    let inT = false,
      inE = false,
      h: string | null = null,
      n: string | null = null;
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0 && gc.value.trim() === "TABLE") {
        if (i + 1 < codes.length && codes[i + 1].value.trim() === "BLOCK_RECORD") inT = true;
      } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
        if (inT) {
          if (inE && h && n) m[h] = n;
          inT = false;
          inE = false;
        }
      } else if (inT) {
        if (gc.code === 0 && gc.value.trim() === "BLOCK_RECORD") {
          if (inE && h && n) m[h] = n;
          inE = true;
          h = null;
          n = null;
        } else if (inE) {
          if (gc.code === 5) h = gc.value.trim().toUpperCase();
          else if (gc.code === 2) n = gc.value.trim();
        }
      }
    }
    return m;
  }
  // -------------------------------------------------------------------------------------------------
  static parseLayoutPaperSizes(codes: DxfCode[], brMap: Record<string, string>) {
    const sz: DxfPaperSize[] = [];
    let inL = false,
      inPS = false,
      inLS = false,
      w = 0,
      h = 0,
      rot = 0,
      tab = -1,
      isM = false,
      brH: string | null = null,
      lname = "",
      units = 1,
      marg = [0, 0, 0, 0];
    for (const gc of codes) {
      if (gc.code === 0) {
        if (inL && !isM && w > 0 && h > 0 && tab >= 0) sz.push({
          tab,
          w,
          h,
          rot,
          name: lname,
          units,
          margins: marg,
          bName: brH ? brMap[brH.toUpperCase()] : null
        });
        inL = gc.value.trim() === "LAYOUT";
        inPS = false;
        inLS = false;
        w = 0;
        h = 0;
        rot = 0;
        tab = -1;
        isM = false;
        brH = null;
        lname = "";
        units = 1;
        marg = [0, 0, 0, 0];
      } else if (inL) {
        if (gc.code === 100) {
          const sc = gc.value.trim();
          inPS = (sc === "AcDbPlotSettings");
          if (sc === "AcDbLayout") {
            inLS = true;
            inPS = false;
          }
        } else if (inPS) {
          // 【追加 0.135】余白 (40..43) と用紙単位 (72) も拾う。
          // 用紙の外形を用紙空間の座標へ持ち込むのに要る (PaperLayout.mediaBounds)。
          if (gc.code === 40) marg[0] = parseFloat(gc.value);
          else if (gc.code === 41) marg[1] = parseFloat(gc.value);
          else if (gc.code === 42) marg[2] = parseFloat(gc.value);
          else if (gc.code === 43) marg[3] = parseFloat(gc.value);
          else if (gc.code === 44) w = parseFloat(gc.value);
          else if (gc.code === 45) h = parseFloat(gc.value);
          else if (gc.code === 72) units = parseInt(gc.value);
          else if (gc.code === 73) rot = parseInt(gc.value);
        } else if (inLS) {
          if (gc.code === 1) {
            lname = gc.value.trim();
            isM = lname.toUpperCase() === "MODEL";
          } else if (gc.code === 71) tab = parseInt(gc.value);
          else if (gc.code === 330) brH = gc.value.trim();
        }
      }
    }
    if (inL && !isM && w > 0 && h > 0 && tab >= 0) sz.push({
      tab,
      w,
      h,
      rot,
      name: lname,
      units,
      margins: marg,
      bName: brH ? brMap[brH.toUpperCase()] : null
    });
    return sz.sort((a, b) => a.tab - b.tab);
  }
  // -------------------------------------------------------------------------------------------------
  static buildPaperSpaceLayouts(blocks: Record<string, CadBlock>, vpMap: Record<string, CadViewport[]>, pEnts: CadEntity[], pVps: CadViewport[], sizes: DxfPaperSize[]) {
    const sMap: Record<string, DxfPaperSize> = {};
    for (const s of sizes)
      if (s.bName) sMap[s.bName] = s;
    const res: { tab: number; lay: PaperLayout }[] = [];
    const build = (ents: CadEntity[], vps: CadViewport[], sz: DxfPaperSize | undefined) => {
      const validVps = vps.filter(v => v.modelHeight() > 0);
      if (validVps.length === 0 && ents.length === 0) return null;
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
      const sz = sMap["*Paper_Space"];
      const lay = build(pEnts, pVps, sz);
      if (lay) res.push({
        tab: sz ? sz.tab : 0,
        lay
      });
    }
    for (const [bName, blk] of Object.entries(blocks)) {
      if (!bName.startsWith("*Paper_Space") || bName === "*Paper_Space") continue;
      const sz = sMap[bName],
        lay = build(blk.entities(), vpMap[bName] || [], sz);
      if (lay) res.push({
        tab: sz ? sz.tab : 999999,
        lay
      });
    }
    return res.sort((a, b) => a.tab - b.tab).map(x => x.lay);
  }
}
