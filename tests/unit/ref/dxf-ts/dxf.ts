import { GeoDataReader } from './objects';   // 【追加 0.1183】
import { lineTypeOf, type LineTypeText, type LineTypeTexts } from '../../../../src/cad-engine/common/linetype-text';
import { SortEnts } from './objects';   // 【追加 0.1184】
import { XClip } from './objects';   // 【追加 0.1185】
import { buildDimension } from './dim-build';
import { propsWith } from '../../../../src/cad-engine/common/dim-build';   // 【追加 0.3432】
import type { DimGeom, DimStyleVars } from './dim-build';
import { hatchGradient, CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadDocument, CadEllipse, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, CadWipeout, CadXline, decodeCadTextCodes, EntityProperties, PaperLayout, ParseProgress, ParseWarn, Point2D } from '../../../../src/cad-engine/common/model';
import type { HatchPatLine, SxfRaster } from '../../../../src/cad-engine/common/model';   // 【追加 0.706】
import { DocumentPostProcessor } from '../../../../src/cad-engine/common/post-process';
import { CAD_EXPAND_DOC_ENTITIES, DWG_ITEM_COUNT, DXF_LTYPE_DASHES } from '../../../../src/common/limits';   // 【追加 0.760】【変更 0.857】【変更 0.4161】DWG_ITEM_COUNT
import { sjisLooksJapanese } from '../../../../src/common/text/encoding';   // 【追加 0.2501】宣言が Windows-1252 の Shift_JIS (P6)
import { expandWidePolyline } from '../../../../src/cad-engine/common/wide-polyline';
import type { WideVertex } from '../../../../src/cad-engine/common/wide-polyline';
import { takeResult, withKernels } from '../../../../src/common/wasm/kernels';   // 【追加 0.6346】DXF の行分け
import { DwgHelpers } from '../../../../src/cad-engine/dwg/helpers';   // 【変更 0.1088】dwg.ts を通さない (dwg.ts が R12 の読み取りで dxf.ts を読むので、回り込みになる)
import { mpolygonParts } from '../../../../src/cad-engine/dwg/hatch';
import { appendEdge, arcEdgePoints, bulgePathPoints, ellipseEdgePoints, splineEdgePoints } from '../dwg-ts/dwg-hatch';   // 【変更 0.11002】本体からは消したので凍結した DWG の写しから (中身は同じ)
import type { CadEntity } from '../../../../src/cad-engine/common/model';
import { fromFitPointsRef } from '../spline-fit-ts';   // 【変更 0.11111】凍結した通過点の当てはめ
import { annotRawColor, leaderArrow, mtextColumnsOf, buildArcText, buildShapeMark, buildMesh, buildMLeader, buildOleFrame, buildTolerance, buildUnderlay, mtextBackground, obliqueDeg } from '../annot-ts';   // 【追加 0.971】
import type { MLeaderLine } from '../annot-ts';
import { ttfFamily } from '../../../../src/cad-engine/common/text-font';   // 【追加 0.4062】
import { proxyBytesFromDxf, proxyGraphicsEntities } from '../../../../src/cad-engine/common/proxy-graphics';   // 【追加 0.1086】代理図形
import { acisReveal, acisWireframe, parseAcis } from '../../../../src/cad-engine/common/acis';   // 【追加 0.1089】3D のソリッド・リージョンの形 (ACIS)
import { buildMline } from '../mline-ts';   // 【追加 0.4161】多重線スタイル
import type { MlineElement, MlineStyle, MlineVertex } from '../mline-ts';
import type { DwgFileInfo } from '../../../../src/cad-engine/dwg/info';   // 【追加 0.4611】DXF のファイルの情報も同じ形
// 【追加 0.318】型。グループコードと値の組
export interface DxfCode { code: number; value: string; bin?: Uint8Array; }
/**
 * 【追加 0.8311】バイナリ DXF の長さつきのバイト列 (代理図形・ACIS の 310) の組。値の 16 進の文字は読まれたときに作る (value)。
 *   読む所 (parseAcds・proxyBytesFromDxf) は bin のバイトをそのまま使う。0.8310 までは 1 組ごとに 16 進の文字を作り、使う所で
 *   バイトに戻していた。3D Gas station.dxf (14 MB) では 7.8 万組・990 万バイトで、字句の読み 0.2 秒の 4 分の 3 がこの文字づくりだった
 */
export class DxfBinCode implements DxfCode {
  declare code: number;
  declare bin: Uint8Array;
  constructor(code: number, bin: Uint8Array) { this.code = code; this.bin = bin; }
  get value(): string {
    const h: string[] = new Array(this.bin.length);
    for (let i = 0; i < h.length; i++) h[i] = HEX2[this.bin[i]];
    return h.join('');
  }
}
/** 【凍結 0.10051】DwgHelpers.dxfCharset (0.10041 まで。今は rust/kernels の dxf_enc.rs) */
export function dxfCharset(v: string | number | null | undefined) {
  let cp = String(v || '').trim().toUpperCase().replace('ANSI_', '');
  if (cp === 'UTF8' || cp === 'UTF-8') return 'utf-8';
  // 【追加 0.944】DOS932 のような書き方と、名前で書かれたもの (Q42-02)
  const dos = /^DOS(932|936|949|950)$/.exec(cp);
  if (dos) cp = dos[1];
  const named: Record<string, string> = { SJIS: 'shift_jis', SHIFT_JIS: 'shift_jis', 'SHIFT-JIS': 'shift_jis', 'EUC-JP': 'euc-jp', EUCJP: 'euc-jp',
    GBK: 'gbk', GB2312: 'gbk', BIG5: 'big5', 'EUC-KR': 'euc-kr', KSC5601: 'euc-kr', JOHAB: 'euc-kr' };
  if (named[cp]) return named[cp];
  // 【追加 0.971】$DWGCODEPAGE の名前 (DWG のコードページの並びと同じもの): ISO8859-1〜9・MAC-ROMAN・DOS866・ANSI_1361。
  // 0.970 までは windows-1252 として読み、ISO 8859-5 (キリル文字) などが化けた
  const iso = /^ISO[-_]?8859[-_]?([1-9])$/.exec(cp);
  if (iso) return iso[1] === '1' ? 'windows-1252' : 'iso-8859-' + iso[1];
  if (cp === 'MAC-ROMAN' || cp === 'MACINTOSH' || cp === 'MACROMAN') return 'macintosh';
  if (cp === 'DOS866') return 'ibm866';
  if (cp === '1361') return 'euc-kr';
  const win: Record<number, string> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251',
    1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258' };
  if (/^\d+$/.test(cp)) return win[parseInt(cp, 10)] || 'windows-1252';
  return 'windows-1252';
}
/** 【追加 0.1089】バイトの 16 進 2 桁 (大文字) */
/** 【追加 0.6991】バイナリ DXF を部品 (dxf_binary) で 1 度に読む組の数 (結果は 1 組 32 バイト) */
const DXF_BINARY_PAIRS = 1 << 18;
/** 【追加 0.6991】部品を使うか (試験で切り替える)。last は最後のバイナリ DXF の読みで部品を使ったか ('kernel'・'ts') */
export const dxfKernelTuning = { kernel: true, last: '' };
const HEX2 = Array.from({ length: 256 }, (_, i) => (i | 0x100).toString(16).slice(1).toUpperCase());
/** 【追加 0.3771】文字の符号 (0〜127) → 16 進の数字の値。数字でなければ -1 */
const HEXVAL = Int8Array.from({ length: 128 }, (_, c) => c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
/** 【追加 0.3432】寸法スタイルの群コード → 変数 (DIMSTYLE の表と拡張データ ACAD の DSTYLE の上書きで同じ番号) */
const DIM_VAR_CODES: Array<[keyof DimStyleVars, string, number]> = [
  ['exo', 'DIMEXO', 42], ['exe', 'DIMEXE', 44], ['dle', 'DIMDLE', 46], ['tsz', 'DIMTSZ', 142], ['lfac', 'DIMLFAC', 144], ['rnd', 'DIMRND', 45],
  ['dec', 'DIMDEC', 271], ['adec', 'DIMADEC', 179], ['zin', 'DIMZIN', 78], ['azin', 'DIMAZIN', 79], ['dsep', 'DIMDSEP', 278], ['post', 'DIMPOST', 3],
  ['sah', 'DIMSAH', 173], ['blk', 'DIMBLK', 342], ['blk1', 'DIMBLK1', 343], ['blk2', 'DIMBLK2', 344],
  ['clrd', 'DIMCLRD', 176], ['clre', 'DIMCLRE', 177], ['clrt', 'DIMCLRT', 178], ['se1', 'DIMSE1', 75], ['se2', 'DIMSE2', 76],
  ['sd1', 'DIMSD1', 281], ['sd2', 'DIMSD2', 282], ['tad', 'DIMTAD', 77],
];
/** 【追加 0.3432】寸法のブロックが無いときに組み立てる材料 (読んだ DIMENSION → 点と寸法スタイル)。buildMissingDimBlocks が使って消す */
const dimBuild = new WeakMap<CadDimension, { geom: DimGeom; vars: DimStyleVars }>();
const DIM_CODE_KEY = new Map<number, keyof DimStyleVars>([...DIM_VAR_CODES.map(([k, , c]) => [c, k] as [number, keyof DimStyleVars]), [5, 'blk'], [6, 'blk1'], [7, 'blk2']]);
/** 【追加 0.5651】数として読めた値 (有限) ならそのまま、NaN・無限大なら既定の値 */
const finiteOr = (v: number, d: number) => Number.isFinite(v) ? v : d;
/** VERTEX を種別つきで取り出したもの (メッシュの判定用) */
interface DxfVertexRec { x: number; y: number; b: number; flags: number; idx: number[]; sw?: number; ew?: number; }
/** 【追加 0.971】寸法スタイルの値 (DIMTXT 140・DIMSCALE 40・DIMGAP 147・DIMASZ 41・DIMLDRBLK 341 の矢印のブロックの名前) */
// 【変更 0.3432】寸法のブロックの無い寸法を組み立てるために、延長線・矢印・色・値の書き方の変数も読む (cad-engine/dim-build の DimStyleVars)
type DxfDimVars = DimStyleVars;
/** OBJECTS の LAYOUT から拾った用紙の大きさ */
interface DxfPaperSize { tab: number; w: number; h: number; rot: number; name: string; units: number; margins: number[]; bName: string | null; }
// =================================================================================================
/**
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
  declare static _verticalStyles: Set<string>;   // 【追加 0.971】縦書きの文字スタイルの名前 (大文字)
  declare static _layerHandles: Map<string, string>;   // 【追加 0.971】LAYER のハンドル (大文字) → 名前 (ビューポートの凍結した画層 331 を名前にする)   // 【追加 0.971】縦書きの文字スタイル (STYLE の 70 の 4) の名前 (大文字)
  declare static _blockRecHandles: Record<string, string>;   // 【追加 0.971】BLOCK_RECORD のハンドル (大文字) → ブロックの名前 (MULTILEADER の 341・344・342)
  declare static _dimStyles: Map<string, DxfDimVars>;   // 【追加 0.971】寸法スタイルの名前 (大文字) → 文字の高さ・尺度・すき間・矢印
  declare static _dimDefault: DxfDimVars;   // 【追加 0.971】ヘッダーの $DIMTXT などの値 (寸法スタイルが無いとき)
  declare static _proxyDecoder: TextDecoder | null;   // 【追加 0.1086】代理図形の文字 (型 10・11) のコードページ ($DWGCODEPAGE)
  declare static _proxyVer: number;   // 【追加 0.1086】代理図形の LWPOLYLINE (型 33) の並びの版 ($ACADVER の下 2 桁)
  declare static _acds: Map<string, Uint8Array> | null;   // 【追加 0.1089】R2013 以降の ACDSDATA の ACIS (SAB)。図形のハンドル (大文字) → バイト列
  declare static _inBlock: boolean;   // 【追加 0.971】ブロックの定義を読んでいる最中 (ATTDEF の扱いが変わる)
  declare static _wipeoutFrame: boolean;   // 【追加 0.971】WIPEOUTVARIABLES の 70 (枠を出す)
  declare static _underlayFiles: Map<string, string>;   // 【追加 0.971】下敷き (PDF など) の定義のハンドル → ファイル名
  declare static _mlineStyles: Map<string, MlineStyle>;   // 【追加 0.4161】多重線スタイル ('#' + ハンドル・名前 → スタイル)
  declare static _rasters: SxfRaster[] | null;   // 【追加 0.4162】画像 (IMAGE) の本体を探す一覧 (doc._sxfRasters)
  /** 【追加 0.971】点を WCS で持つ図形 (仕様書の OCS の表: line・point・3dface・3D の折れ線とメッシュ。各図形の表: LEADER・MLINE・SPLINE・ELLIPSE・MTEXT・TOLERANCE)。
   * 3D の折れ線とメッシュは POLYLINE の読み方の中で分けている */
  static WCS_TYPES = new Set(['LINE', 'POINT', '3DFACE', 'LEADER', 'MLINE', 'SPLINE', 'ELLIPSE', 'MTEXT', 'TOLERANCE']);
  // -------------------------------------------------------------------------------------------------
  // 【修正】引数を buffer に変更し、最初の2行を書き換え
  static async parse(buffer: ArrayBuffer, _providedFileName: string | null = null) {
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
        else if (cp !== null) encoding = dxfCharset(cp);   // 【修正 0.209】
      } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
      codes = this.tokenizeBinary(buffer, encoding);
    } else {
      let text = new TextDecoder('utf-8').decode(buffer);
      // 【追加 0.106】バイト列として正しい UTF-8 かどうかを先に確かめる。
      // 多バイト文字を含む列がたまたま正しい UTF-8 になることはまず無いので、
      // 成功したら UTF-8 とみなしてよい。
      // 【変更 0.598】正しくないバイトは必ず置換文字 U+FFFD になるので、それが無ければ確かめ直さない
      // 【変更 0.1181】正しくない UTF-8 は Shift_JIS などのふつうの DXF なので、読み込みの記録には出さない。0.1180 までは
      // Shift_JIS の DXF・コードページの無い R12 の DXF を開くたびに「The encoded data was not valid for encoding utf-8」を問題として 1 件出した
      let isValidUtf8 = !text.includes('�');
      if (!isValidUtf8) try {
        new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        isValidUtf8 = true;   // 中身に U+FFFD そのものを書いた UTF-8
      } catch { /* UTF-8 ではない */ }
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
        else encoding = dxfCharset(cp);
      }
      // コードページの指定が windows-1252 相当でも、中身が UTF-8 として
      // 妥当で非 ASCII を含むなら UTF-8 を優先する。
      // 【変更 0.580】宣言が何であっても同じ。ANSI_932 や ANSI_1250 と宣言した UTF-8 の DXF がある (R2007 以降の書き出し)。
      // Shift_JIS の日本語が UTF-8 として正しい並びになることは、まず無い
      // 途中が欠けて少しだけ正しくない UTF-8 も同じに扱う。本当の Shift_JIS を UTF-8 として読むと、大半が置換文字になる
      // 【変更 0.8311】正しい UTF-8 なら置換文字は無い (bad = 0) ので、ASCII でない字が 1 つでもあるかだけを正規表現で見る (数は使わない)。
      //   0.8310 までは正しい UTF-8 でも全部の字を 1 字ずつ数え、14 MB の DXF で約 35 ms かかった。正しくない UTF-8 は今までどおり数える
      let nonAscii = 0, bad = 0;
      if (isValidUtf8) nonAscii = /[^\0-\x7f]/.test(text) ? 1 : 0;
      else for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c >= 0x80) { nonAscii++; if (c === 0xFFFD) bad++; }
      }
      if (nonAscii > 0 && (isValidUtf8 || bad * 100 < nonAscii)) encoding = 'utf-8';
      // 【追加 0.2501】宣言が Windows-1252 (ANSI_1252・ASCII) でも、中身が UTF-8 でなく Shift_JIS として日本語らしく読めるなら Shift_JIS。
      // 日本のソフトが既定の ANSI_1252 のまま Shift_JIS で書き出したもの (.dbf の言語ドライバ ID の 0.972 と同じ考え)。0.2500 までは
      // 「道路平面図」が「“¹˜H•½–Ê}」になった (文字コード判別の OSS との突き合わせの P6・E5)
      if (encoding === 'windows-1252' && nonAscii > 0 && sjisLooksJapanese(new Uint8Array(buffer))) encoding = 'shift_jis';
      // 【変更 0.8381】置換文字が無い (正しい UTF-8 の) ときは Shift_JIS で読み直さない (読み直しても下の条件は成り立たない)。
      //   0.8371 までは、コードページの無い ASCII だけの DXF (R12・3DFACE だけの 10 MB など) を毎回 Shift_JIS でも丸ごと読み、捨てていた
      if (!encoding && text.includes('\ufffd')) {
        try {
          const sjisText = new TextDecoder('shift-jis', {
            fatal: false
          }).decode(buffer);
          if (!sjisText.includes('\ufffd')) encoding = 'shift-jis';
        } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
      }
      if (encoding && encoding !== 'utf-8') text = new TextDecoder(encoding).decode(buffer);   // 【変更 0.598】UTF-8 は読み直さない
      this.tokenizeText(text, codes);   // 【変更 0.10052 の控え】部品の dxf_lines は消したので TypeScript の版だけ (結果は同じ)
    }
    ParseProgress.report(0.7);
    return this.parseCodes(codes);
  }
  /** 【変更 0.6346】テキストの DXF を群コードと値の組に分ける TypeScript の版 (0.6345 までは parse の中。WebAssembly の版 tokenizeTextKernels が
   *  使えない文字コードのときに使う。中身は字下げ以外そのまま) */
  static tokenizeText(text: string, codes: DxfCode[]) {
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
      let value = rawValue === undefined ? '' : (code === 1 || code === 3) ? rawValue : rawValue.trim();
      // 【追加 0.971】999 は注釈 (仕様書「999 Comment」)。図形の値ではないので捨てる。0.970 までは図形の群コードに混ざり、境界の列などの途中にあると読み違えた
      if (code === 999) continue;
      // 【追加 0.971】テキストの DXF は文字の中の制御文字を「^ と英字」で書き、^ そのものは「^ と空白」で書く (仕様書「ASCII Control Characters
      // in DXF Files」)。0.970 までは戻さず、「^ 」(MTEXT の積み上げ 1^ 2 など) や ^J がそのまま出た
      if ((code === 1 || code === 3) && value.includes('^')) value = this.decodeCaret(value);
      codes.push({
        code,
        value
      });
      if (code === 0 && value.toUpperCase() === "EOF") break;
      if ((codes.length & 0xffff) === 0) ParseProgress.report(0.7 * at / text.length);   // 【追加 0.3961】行を切り出す所を 7 割とみる (大きな DXF の待ちの表示に割合を出す)
    }
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1088】群コードの列から図面を作る (parse の後半を分けた)。R12 の DWG (dwg-r12.ts) も、読んだ記録を DXF の群コードにしてここへ渡す */
  static parseCodes(codes: DxfCode[]) {
    const sections = this.splitSections(codes);
    codes = [];   // 【追加 0.598】節に切り出したので手放す
    this._imageDefs = this.parseImageDefs(sections['OBJECTS'] || []);
    const header = this.parseHeader(sections['HEADER'] || []);
    const tables = sections['TABLES'] || [];
    const layers = this.parseLayers(tables);
    // 【追加 0.952】全体の線種の尺度 ($LTSCALE)。0.951 までは読まず、1/500 の mm の図面の一点鎖線が 500 分の 1 の細かさで実線のように見えた
    const ltScale = parseFloat(header.variable('$LTSCALE') || '');
    const lineTypes: Record<string, number[]> = {}, lineTypeTexts: Record<string, LineTypeTexts> = {};
    for (const [n, d, x] of this.parseLineTypes(tables)) {
      const r = lineTypeOf(d, x, ltScale);
      if (r.dashes.length) lineTypes[n] = r.dashes; else delete lineTypes[n];
      if (r.texts) lineTypeTexts[n] = r.texts; else delete lineTypeTexts[n];
    }
    // 【変更 0.857】作る図形の合計は、図面 1 つ (全ブロックと ENTITIES) で数える。0.802 までは parseEntitiesSplit を呼ぶたびに 0 から数えたので、
    // ブロックごとに別の 200 万個ぶんがあり、配列挿入 2 個のブロックを 12 個並べた 2.5 KB の DXF で 2,500 万個・3 GB になった (0.802 のレビューの C3)
    this._producedTotal = 0; this._producedWarned = false;
    // 【追加 0.971】$ATTMODE と縦書きの文字スタイル。図形を読む前に決める
    // 【追加 0.1086】代理図形の文字のコードページと、LWPOLYLINE のビットの並びの版
    try { this._proxyDecoder = new TextDecoder(dxfCharset(header.variable('$DWGCODEPAGE') || '')); } catch { this._proxyDecoder = null; }
    { const av = /^AC10(\d\d)$/i.exec(String(header.variable('$ACADVER') || '').trim()); this._proxyVer = av ? Number(av[1]) : 15; }
    const am = parseInt(header.variable('$ATTMODE') || '');
    this._attMode = am === 0 || am === 2 ? am : 1;
    this._verticalStyles = this.parseVerticalStyles(tables);
    this._textStyles = this.parseTextStyles(tables);   // 【追加 0.3434】
    this._mtextLinks = new Map();
    this._layerHandles = this.parseTableHandles(tables, 'LAYER');
    this._blockRecHandles = this.parseBlockRecordHandles(tables);
    this._acds = this.parseAcds(sections['ACDSDATA'] || []);   // 【追加 0.1089】
    const hv = (n: string, d: number) => { const v = parseFloat(header.variable(n) || ''); return Number.isFinite(v) ? v : d; };
    this._dimDefault = { txt: hv('$DIMTXT', 2.5), scale: hv('$DIMSCALE', 1), gap: hv('$DIMGAP', 0.625), asz: hv('$DIMASZ', 2.5), ldrBlk: null };
    // 【追加 0.3432】寸法のブロックの無い寸法の組み立てに使うヘッダーの寸法の変数 (寸法スタイルに無い値の既定)
    for (const [k, n] of DIM_VAR_CODES) {
      const raw = header.variable('$' + n);
      if (raw === undefined || raw === null || raw === '') continue;
      DxfReader.setDimVar(this._dimDefault, k, String(raw));
    }
    this._dimStyles = this.parseDimStyles(tables);
    const objs = sections['OBJECTS'] || [];
    this._wipeoutFrame = this.parseWipeoutFrame(objs);
    this._underlayFiles = this.parseUnderlayDefs(objs);
    this._mlineStyles = this.parseMlineStyles(objs);   // 【追加 0.4161】
    this._rasters = [];   // 【追加 0.4162】
    this._inBlock = false;
    const blocks = this.parseBlocks(sections['BLOCKS'] || []);
    const entResult = this.parseEntitiesSplit(sections['ENTITIES'] || []);
    const modelEntities = entResult.modelEntities;
    // 【追加 0.1184】描く順 (SORTENTSTABLE) で、空間・ブロックの図形を並べ替える
    let drawOrder = false;
    try {
      for (const t of SortEnts.fromDxf(objs)) {
        const name = (this._blockRecHandles || {})[t.owner] || '';
        const list = /^\*model_space$/i.test(name) ? modelEntities : /^\*paper_space$/i.test(name) ? entResult.paperEntities
          : name ? (blocks[name] || blocks[Object.keys(blocks).find(k => k.toUpperCase() === name.toUpperCase()) || ''])?.entities() : null;
        if (list && SortEnts.apply(list, t)) drawOrder = true;
      }
    } catch (e) { ParseWarn.skip('DxfReader.sortEnts', e); }
    // 【追加 0.1185】ブロックの切り抜き (XCLIP)
    try { XClip.attach([modelEntities, entResult.paperEntities, ...Object.values(blocks).map(b => b.entities())], XClip.fromDxf(objs)); } catch (e) { ParseWarn.skip('DxfReader.xclip', e); }
    // 【追加 0.971】点の表示の形と大きさ ($PDMODE・$PDSIZE、仕様書のヘッダー変数)。0.970 までは見ずに、いつも小さな丸で描いた
    this.applyPointDisplay(header, modelEntities, entResult.paperEntities, blocks);
    const blockViewports = this.parsePaperSpaceViewports(sections['BLOCKS'] || []);
    // 【追加 0.3432】寸法のブロック (*D…) の無い寸法は、寸法スタイルどおりに組み立てたブロックを作って指させる
    try { this.buildMissingDimBlocks([modelEntities, entResult.paperEntities, ...Object.values(blocks).map(b => b.entities())], blocks); } catch (e) { ParseWarn.skip('DxfReader.dimBlocks', e); }
    DocumentPostProcessor.fillDimensionBlockText(modelEntities, blocks);
    const referenced = DocumentPostProcessor.collectReferencedBlockNames(modelEntities);
    for (const e of entResult.paperEntities) if (e instanceof CadDimension) referenced.add(e.blockName());   // 用紙の寸法の *D をモデルに出さない
    const expanded = [...modelEntities];
    DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
    DocumentPostProcessor.deduplicateDimensionTexts(expanded, modelEntities.length);   // 【修正 0.872】展開して足した文字だけが対象 (0.848 のレビュー C3)
    const blockRecordHandles = this.parseBlockRecordHandles(tables);
    const layoutPaperSizes = this.parseLayoutPaperSizes(sections['OBJECTS'] || [], blockRecordHandles);
    let paperLayouts = this.buildPaperSpaceLayouts(blocks, blockViewports, entResult.paperEntities, entResult.paperViewports, layoutPaperSizes, this._vpBorders);
    if (paperLayouts.length === 0) {
      const fallback = DocumentPostProcessor.detectPaperLayout(blocks, referenced, new Set());
      if (fallback) paperLayouts.push(fallback);
    }
    const doc = new CadDocument(header, layers, blocks, expanded, paperLayouts, lineTypes);
    if (Object.keys(lineTypeTexts).length) doc._lineTexts = lineTypeTexts;
    if (this._rasters?.length) doc._sxfRasters = this._rasters;   // 【追加 0.4162】画像の本体を SXF・JWW のラスタと同じ経路で描く
    this._rasters = null;
    if (drawOrder) doc._drawOrder = true;   // 【追加 0.1184】
    try { const tf = this.parseTextFonts(tables); if (Object.keys(tf).length) doc._textFonts = tf; } catch (e) { ParseWarn.skip('DxfReader.textFonts', e); }   // 【追加 0.4062】
    // 【追加 0.1183】地理的位置 (GEODATA)。地図に重ねるときに使う
    try { const g = GeoDataReader.fromDxf(objs); if (g) doc._geo = g; } catch (e) { ParseWarn.skip('DxfReader.geoData', e); }
    // 【追加 0.4611】図面のプロパティ (DWGPROPS) とヘッダーの最終保存者・編集時間を、DWG と同じ形 (doc._dwgInfo) にする (作者の依頼)
    try { const info = this.parseFileInfo(objs, header); if (info) doc._dwgInfo = info; } catch (e) { ParseWarn.skip('DxfReader.fileInfo', e); }
    return doc;
  }
  /**
   * 【追加 0.4611】DXF のファイルの情報 (属性の欄の「表題」「最終保存者」「編集時間」など。DWG の 0.1215 と同じ欄)。
   *   ・図面のプロパティ: OBJECTS の XRECORD で、最初の 1 が "DWGPROPS COOKIE" のもの (AutoCAD の DWGPROPS が書く)。
   *     2 表題・3 件名・4 作成者・6 コメント・7 キーワード・8 最終保存者・9 改訂番号・300〜309 カスタム (「名前=値」)・
   *     40 編集時間 (日)・41 作成日時・42 更新日時 (ユリウス日、その PC の時刻。ありえない日は DwgInfo の julianText が出さない)
   *   ・無ければヘッダーの $LASTSAVEDBY・$TDINDWG・$HYPERLINKBASE (作成・更新日時はヘッダーの $TDUCREATE などを DwgInfo が読む)
   *   文字は \U+XXXX・\M+ を戻す。何も無ければ null
   */
  static parseFileInfo(objs: DxfCode[], header: CadHeader): DwgFileInfo | null {
    const info: DwgFileInfo = {};
    const txt = (v: string) => decodeCadTextCodes(v).trim();
    for (let i = 0; i < objs.length; i++) {
      if (objs[i].code !== 0 || objs[i].value.trim() !== 'XRECORD') continue;
      let j = i + 1;
      while (j < objs.length && objs[j].code !== 0 && objs[j].code !== 1) j++;
      if (j >= objs.length || objs[j].code !== 1 || objs[j].value.trim() !== 'DWGPROPS COOKIE') continue;
      const keys: Record<number, keyof DwgFileInfo> = { 2: 'title', 3: 'subject', 4: 'author', 6: 'comments', 7: 'keywords', 8: 'lastSavedBy', 9: 'revision' };
      for (j++; j < objs.length && objs[j].code !== 0; j++) {
        const { code, value } = objs[j];
        const k = keys[code];
        if (k) { const v = txt(value); if (v) (info as Record<string, unknown>)[k] = v; }
        else if (code >= 300 && code <= 309) {
          const v = txt(value), eq = v.indexOf('=');
          if (eq > 0 && v.slice(eq + 1).trim()) (info.custom ||= []).push([v.slice(0, eq).trim(), v.slice(eq + 1).trim()]);
        } else if (code === 40 || code === 41 || code === 42) {
          const n = parseFloat(value);
          if (!Number.isFinite(n)) continue;
          if (code === 40) { if (n > 0) info.editDays = n; }
          else if (n > 0) { if (code === 41) info.created = n; else info.updated = n; }
        }
      }
      break;
    }
    const hv = (k: string) => { const v = header.variable(k); return typeof v === 'string' ? txt(v) : ''; };
    if (!info.lastSavedBy && hv('$LASTSAVEDBY')) info.lastSavedBy = hv('$LASTSAVEDBY');
    if (info.editDays === undefined) { const n = parseFloat(hv('$TDINDWG')); if (n > 0) info.editDays = n; }
    if (!info.hyperlinkBase && hv('$HYPERLINKBASE')) info.hyperlinkBase = hv('$HYPERLINKBASE');
    return Object.keys(info).length ? info : null;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.971】「^ と文字」を元の文字に戻す。^ + 空白 → ^、^@〜^_ → 制御文字 (0〜31)。字下げの ^I はタブ、^J は改行にし、
   * ほかの制御文字は画面に出ないので落とす。^ の後が英大文字・@[\]^_ 以外なら書き換えない (AutoCAD でない道具の書いた「x^2」など) */
  static decodeCaret(s: string) {
    return s.replace(/\^([ @-_])/g, (_m: string, c: string) => {
      if (c === ' ') return '^';
      const n = c.charCodeAt(0) - 64;
      return n === 9 ? '\t' : n === 10 ? '\n' : '';
    });
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.598】$DWGCODEPAGE の値の行。無ければ null */
  // 【変更 0.8381】名前 ($DWGCODEPAGE) を先に探し、見つかった所ごとに前後の形 (前の行が 9、後ろの行が 3 と値) を確かめる。
  //   0.8371 までは形ごとの正規表現 (/(?:^|\n)[^\S\n]*9…\$DWGCODEPAGE…/i) で文書の頭から探し、名前の無い DXF (HEADER の無い R12 など) では
  //   10 MB を 14 ms ほどかけて読み通した。見つかるものは前と同じ (いちばん前の形の合う所)
  static findCodePage(text: string) {
    const name = /\$DWGCODEPAGE/ig, ws = /[^\S\n]/, tail = /[^\S\n]*\n[^\S\n]*3[^\S\n]*\n([^\n]*)/y;
    for (let m = name.exec(text); m; m = name.exec(text)) {
      // 前: 空白* \n 空白* 9 空白* (\n か文書の頭)
      let i = m.index - 1;
      while (i >= 0 && ws.test(text[i])) i--;
      if (i < 0 || text[i] !== '\n') continue;
      i--;
      while (i >= 0 && ws.test(text[i])) i--;
      if (i < 0 || text[i] !== '9') continue;
      i--;
      while (i >= 0 && ws.test(text[i])) i--;
      if (i >= 0 && text[i] !== '\n') continue;
      tail.lastIndex = m.index + m[0].length;
      const t = tail.exec(text);
      if (t) return t[1];
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  /**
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
  /** 【追加 0.6991】tokenizeBinary の部品の版。ファイルは部品に 1 度だけ置き、DXF_BINARY_PAIRS 組ずつ読む (大きなファイルで部品が膨らめば withKernels が捨てる) */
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
  /** 【変更 0.6991】TypeScript の版 (0.6990 までの tokenizeBinary。中身はそのまま) */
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
  static splitSections(codes: DxfCode[]) {
    const sections: Record<string, DxfCode[]> = {};
    let currentSection: string | null = null,
      expectingName = false,
      start = 0;
    // 【変更 0.598】1 組ずつ写さず、範囲でまとめて切り出す
    // 【追加 0.3433】ENDSEC の無いまま次の SECTION が来たとき・ファイルが節の途中で終わったときは、読めた所までをその節にする。
    //   最後の図形は途中で切れているので入れない (最後の「0」の手前まで)。0.3432 までは節を丸ごと捨て、ENTITIES の途中で切れた図面は
    //   「図形が 1 つもありません」になった (DXF の OSS との突き合わせ dxf-oss-1212 の E8。ezdxf の recover も読めた所まで出す)
    const cut = (end: number, partial: boolean) => {
      if (!currentSection || sections[currentSection]) return;
      let e = end;
      if (partial) {
        while (e > start && codes[e - 1] && codes[e - 1].code !== 0) e--;
        if (e > start) e--;   // 切れた図形の「0」も外す
      }
      sections[currentSection] = codes.slice(start, Math.max(start, e));
      ParseWarn.truncated = true;
      ParseWarn.skip('DxfReader', new Error('節 ' + currentSection + ' が途中で切れています (読めた所までを表示)'));
    };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      // 【変更 0.4163】節の中の「0 SECTION」の次が「2」でなければ、断面の図形 (SECTION、AcDbSection) で節の始まりではない。
      // 0.4162 までは節の始まりとみなし、断面の図形より後ろの図形を読まず「途中で切れています」と知らせた
      if (gc.code === 0 && gc.value.trim() === "SECTION" && !(currentSection && codes[i + 1] && codes[i + 1].code !== 2)) {
        cut(i, false);
        expectingName = true;
        currentSection = null;
      } else if (gc.code === 0 && gc.value.trim() === "EOF" && currentSection) {
        cut(i, false);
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
    cut(codes.length, true);
    // 【追加 0.8481】知らない名前の節 (壊れて ENT{TIES になった ENTITIES など) は読まないので、そう知らせる。0.8471 までは黙って捨て、
    // 節の名前の 1 字が壊れただけの図面が「図形が 1 つもありません (空の図面か…)」と出て、どこが悪いか分からなかった
    for (const n of Object.keys(sections)) if (!DxfReader.SECTION_NAMES.has(n)) ParseWarn.skip('DxfReader', new Error('知らない名前の節 ' + JSON.stringify(n.slice(0, 40)) + ' (' + sections[n].length + ' 組) は読んでいません'));
    return sections;
  }
  /** 【追加 0.8481】DXF の節の名前 (R12〜2018 の DXF Reference。ACDSDATA は 2013 から) */
  static SECTION_NAMES = new Set(['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS', 'THUMBNAILIMAGE', 'ACDSDATA']);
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
      tc = -1,   // 【追加 0.698】画層の実 RGB (420)。0.680 までは読まず、62 の色番号の色で描いていた (0.653 のレビューの X52)
      xApp = '', ltr: number | null = null;   // 【追加 0.1182】画層の透明度 (拡張データ 1001 AcCmTransparency の 1071)
    const mk = (n: string) => {
      const ly = new CadLayer(n, tc >= 0 ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : CadColor.byIndex(Math.abs(color)), visible && !frozen, plot && n.toUpperCase() !== "DEFPOINTS", lt, lw >= 0 ? lw / 100 : DwgHelpers.dwgLineWeightToMm(lw));
      if (frozen) ly.frozen = true;
      const a = EntityProperties.alphaOf(ltr);
      if (a !== undefined && a >= 0 && a < 1) ly.alpha = a;
      layers[n] = ly;
    };
    // 【修正 0.209】370 は 1/100 mm (DWG の番号ではない)。0.208 は DWG の表で引いていたので 0.13 mm が 0.6 mm になっていた
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0 && gc.value.trim() === "TABLE") {
        if (i + 1 < codes.length && codes[i + 1].value.trim() === "LAYER") inTable = true;
      } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
        if (inTable && inEntry && name) mk(name);
        inTable = false;
        inEntry = false;
        name = null;
      } else if (inTable) {
        if (gc.code === 0 && gc.value.trim() === "LAYER") {
          if (inEntry && name) mk(name);
          inEntry = true;
          name = null;
          color = 7;
          visible = true;
          plot = true;
          lt = "";
          lw = -1;
          frozen = false;
          tc = -1;
          xApp = '';
          ltr = null;
        } else if (inEntry) {
          if (gc.code === 1001) xApp = gc.value.trim().toUpperCase();
          else if (gc.code === 1071 && xApp === 'ACCMTRANSPARENCY') ltr = parseInt(gc.value);
          else if (gc.code >= 1000) { /* ほかの拡張データ */ }
          else if (gc.code === 2) name = gc.value.trim();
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
    type El = { at: number; flags: number; style: string | null; scale: number; rot: number; x: number; y: number; text: string | null };
    const out: [string, number[], LineTypeText[]][] = [];
    let inTable = false,
      inEntry = false,
      name: string | null = null,
      dashes: number[] = [],
      els: El[] = [];
    const styleOf = (h: string | null): [string, number] => {
      if (h === null) return ['', 0];
      let inStyle = false, hit = false, n = '', height = 0;
      for (const gc of codes) {
        if (gc.code === 0) { if (hit) break; inStyle = gc.value.trim() === 'STYLE'; n = ''; height = 0; }
        else if (inStyle) {
          if (gc.code === 2) n = gc.value.trim();
          else if (gc.code === 40) height = parseFloat(gc.value);
          else if (gc.code === 5 && gc.value.trim().toUpperCase() === h.toUpperCase()) hit = true;
        }
      }
      return hit ? [n, height] : ['', 0];
    };
    const put = () => {
      if (!name || !dashes.length) return;
      out.push([name, dashes, els.filter(t => (t.flags & 2 && t.text !== null) || t.flags & 4).map(t => {
        const [style, h] = styleOf(t.style);
        return { at: dashes.slice(0, t.at + 1).reduce((a, v) => a + Math.abs(v), 0), height: t.scale * (h > 0 ? h : 1), rot: t.rot, mode: t.flags & 1 ? 1 : t.flags & 8 ? 2 : 0, x: t.x, y: t.y, style, text: t.flags & 2 ? t.text! : '', shape: !!(t.flags & 4) };
      })]);
    };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0 && gc.value.trim() === "TABLE") {
        if (i + 1 < codes.length && codes[i + 1].value.trim() === "LTYPE") inTable = true;
      } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
        if (inTable && inEntry) put();
        inTable = false;
        inEntry = false;
      } else if (inTable) {
        if (gc.code === 0 && gc.value.trim() === "LTYPE") {
          if (inEntry) put();
          inEntry = true;
          name = null;
          dashes = [];
          els = [];
        } else if (inEntry) {
          if (gc.code === 2) name = gc.value.trim();
          else if (gc.code === 49 && dashes.length < DXF_LTYPE_DASHES) dashes.push(parseFloat(gc.value));   // 【変更 0.857】個数を切る (DXF の線種の要素は 12 個まで)
          else if (gc.code === 74 && dashes.length) {
            const f = parseInt(gc.value);
            if (Number.isFinite(f) && f !== 0) els.push({ at: dashes.length - 1, flags: f | 0, style: null, scale: 1, rot: 0, x: 0, y: 0, text: null });
          } else {
            const t = els[els.length - 1];
            if (t && t.at + 1 === dashes.length) {
              if (gc.code === 340) t.style = gc.value.trim();
              else if (gc.code === 46) t.scale = parseFloat(gc.value);
              else if (gc.code === 50) t.rot = parseFloat(gc.value);
              else if (gc.code === 44) t.x = parseFloat(gc.value);
              else if (gc.code === 45) t.y = parseFloat(gc.value);
              else if (gc.code === 9) t.text = gc.value.trim();
            }
          }
        }
      }
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.971】DIMSTYLE の表。名前 (大文字) → 値。無い値はヘッダーの値 */
  static parseDimStyles(codes: DxfCode[]) {
    const m = new Map<string, DxfDimVars>();
    const d0 = this._dimDefault;
    let inTable = false, cur: DxfDimVars | null = null, name = '';
    const done = () => { if (cur && name) m.set(name.toUpperCase(), cur); cur = null; };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0) {
        const v = gc.value.trim();
        done();
        if (v === 'TABLE') inTable = i + 1 < codes.length && codes[i + 1].code === 2 && codes[i + 1].value.trim() === 'DIMSTYLE';
        else if (v === 'ENDTAB') inTable = false;
        else if (inTable && v === 'DIMSTYLE') { cur = { ...d0 }; name = ''; }
      } else if (cur) {
        const f = parseFloat(gc.value);
        if (gc.code === 2) name = gc.value.trim();
        else if (gc.code === 140 && Number.isFinite(f)) cur.txt = f;
        else if (gc.code === 40 && Number.isFinite(f)) cur.scale = f;
        else if (gc.code === 147 && Number.isFinite(f)) cur.gap = f;
        else if (gc.code === 41 && Number.isFinite(f)) cur.asz = f;
        else if (gc.code === 341) cur.ldrBlk = (this._blockRecHandles || {})[gc.value.trim().toUpperCase()] || null;
        else { const k = DIM_CODE_KEY.get(gc.code); if (k) this.setDimVar(cur, k, gc.value); }   // 【追加 0.3432】
      }
    }
    done();
    return m;
  }
  /** 【追加 0.3432】寸法の変数 1 つを入れる。矢印のブロック (DIMBLK・DIMBLK1・DIMBLK2) はハンドル (R2000 以降の 342〜344) か名前 (R12 の 5〜7) */
  static setDimVar(v: DxfDimVars, k: keyof DxfDimVars, raw: string) {
    const t = raw.trim();
    const o = v as unknown as Record<string, unknown>;
    if (k === 'post') { o[k] = t; return; }
    if (k === 'blk' || k === 'blk1' || k === 'blk2') {
      const byHandle = (this._blockRecHandles || {})[t.toUpperCase()];
      o[k] = byHandle || (/^[0-9A-F]+$/i.test(t) && t.length > 4 ? null : t) || null;
      return;
    }
    const f = parseFloat(t);
    if (Number.isFinite(f)) o[k] = f;
  }
  /** 【追加 0.971】図形の寸法スタイル (群コード dsCode の名前) と、拡張データの ACAD の DSTYLE の上書き (1070 の番号の後の値) */
  static dimVarsOf(codes: DxfCode[], dsCode: number): DxfDimVars {
    const base = (this._dimStyles?.get(this.getStr(codes, dsCode, 'STANDARD').toUpperCase())) || this._dimDefault || { txt: 2.5, scale: 1, gap: 0.625, asz: 2.5, ldrBlk: null };
    const v = { ...base };
    const i = codes.findIndex(gc => gc.code === 1000 && gc.value.trim().toUpperCase() === 'DSTYLE');
    if (i >= 0) for (let k = i + 1; k + 1 < codes.length && codes[k].code !== 1001; k++) {
      if (codes[k].code !== 1070) continue;
      const n = parseInt(codes[k].value), val = codes[k + 1];
      const f = parseFloat(val.value);
      if (n === 140 && Number.isFinite(f)) v.txt = f;
      else if (n === 40 && Number.isFinite(f)) v.scale = f;
      else if (n === 147 && Number.isFinite(f)) v.gap = f;
      else if (n === 41 && Number.isFinite(f)) v.asz = f;
      else if (n === 341 && val.code === 1005) v.ldrBlk = (this._blockRecHandles || {})[val.value.trim().toUpperCase()] || null;
      else { const key = DIM_CODE_KEY.get(n); if (key) this.setDimVar(v, key, val.value); }   // 【追加 0.3432】
      k++;
    }
    if (!(v.scale > 0)) v.scale = 1;   // DIMSCALE 0 は「用紙に合わせる」。1 として扱う
    return v;
  }
  /** 【追加 0.3432】寸法のブロックの無い寸法 (名前が無いか、その名前のブロックが無い) に、組み立てた図形のブロック「*QD_DIM番号」を作って
   * 指させる。名前を *D で始めないのは、どこからも指されない *D のブロックを図面に足す expandOrphanedDimensionBlocks に拾わせないため */
  static buildMissingDimBlocks(lists: CadEntity[][], blocks: Record<string, CadBlock>) {
    const has = (n: string) => !!n && Object.hasOwn(blocks, n);
    const hasCi = (n: string) => has(n) || Object.keys(blocks).some(k => k.toUpperCase() === n.toUpperCase());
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
  /** 【追加 0.971】WIPEOUTVARIABLES の枠の表示 (70)。無ければ枠を出す (AutoCAD の既定) */
  static parseWipeoutFrame(codes: DxfCode[]) {
    let inW = false;
    for (const gc of codes) {
      if (gc.code === 0) inW = gc.value.trim() === 'WIPEOUTVARIABLES';
      else if (inW && gc.code === 70) return parseInt(gc.value) !== 0;
    }
    return true;
  }
  /** 【追加 0.971】下敷きの定義 (PDFDEFINITION・DWFDEFINITION・DGNDEFINITION) のハンドル → ファイル名 (1) */
  static parseUnderlayDefs(codes: DxfCode[]) {
    const m = new Map<string, string>();
    let inD = false, h = '', f = '';
    const done = () => { if (inD && h && f) m.set(h.toUpperCase(), f); };
    for (const gc of codes) {
      if (gc.code === 0) { done(); inD = /^(PDF|DWF|DGN)DEFINITION$/.test(gc.value.trim()); h = ''; f = ''; }
      else if (inD && gc.code === 5) h = gc.value.trim();
      else if (inD && gc.code === 1) f = gc.value.trim();
    }
    done();
    return m;
  }
  /** 【追加 0.971】表 (LAYER など) の項目のハンドル (大文字) → 名前 */
  static parseTableHandles(codes: DxfCode[], table: string) {
    const m = new Map<string, string>();
    let inTable = false, inEntry = false, h = '', name = '';
    const done = () => { if (inEntry && h && name) m.set(h.toUpperCase(), name); };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0) {
        const v = gc.value.trim();
        done();
        inEntry = false;
        if (v === 'TABLE') inTable = i + 1 < codes.length && codes[i + 1].code === 2 && codes[i + 1].value.trim() === table;
        else if (v === 'ENDTAB') inTable = false;
        else if (inTable && v === table) { inEntry = true; h = ''; name = ''; }
      } else if (inEntry) {
        if (gc.code === 2) name = gc.value.trim();
        else if (gc.code === 5 || gc.code === 105) h = gc.value.trim();
      }
    }
    done();
    return m;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.971】STYLE の表から、縦書き (70 の 4「Vertical text」) の文字スタイルの名前 (大文字) を集める */
  /** 【追加 0.3434】文字スタイル (STYLE) の幅係数 (41) と斜体の角度 (50、度)。名前 (大文字) → 値 */
  static parseTextStyles(codes: DxfCode[]) {
    const out = new Map<string, { wf: number; obl: number }>();
    let inTable = false, inEntry = false, name = '', wf = 1, obl = 0;
    const done = () => { if (inEntry && name) out.set(name.toUpperCase(), { wf, obl }); };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0) {
        const v = gc.value.trim();
        done();
        inEntry = false;
        if (v === 'TABLE') inTable = i + 1 < codes.length && codes[i + 1].code === 2 && codes[i + 1].value.trim() === 'STYLE';
        else if (v === 'ENDTAB') inTable = false;
        else if (inTable && v === 'STYLE') { inEntry = true; name = ''; wf = 1; obl = 0; }
      } else if (inEntry) {
        const f = parseFloat(gc.value);
        if (gc.code === 2) name = gc.value.trim();
        else if (gc.code === 41 && f > 0 && f < 100) wf = f;
        else if (gc.code === 50 && Number.isFinite(f) && Math.abs(f) < 85) obl = f;
      }
    }
    done();
    return out;
  }
  /** 【追加 0.4062】文字スタイル (STYLE) の TrueType の書体名。名前 (大文字) → 書体名 (text-font の ttfFamily)。書体名は拡張データ ACAD の
   * 1000 (TrueType の書体名、R2000 以降) を先に、無ければ書体のファイル名 (3)。SHX・日本語の書体のスタイルは入れない */
  static parseTextFonts(codes: DxfCode[]) {
    const out: Record<string, string> = {};
    let inTable = false, inEntry = false, name = '', file = '', family = '', app = '';
    const done = () => { if (inEntry && name) { const f = family ? ttfFamily(family, true) : ttfFamily(file); if (f) out[name.toUpperCase()] = f; } };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0) {
        const v = gc.value.trim();
        done();
        inEntry = false;
        if (v === 'TABLE') inTable = i + 1 < codes.length && codes[i + 1].code === 2 && codes[i + 1].value.trim() === 'STYLE';
        else if (v === 'ENDTAB') inTable = false;
        else if (inTable && v === 'STYLE') { inEntry = true; name = ''; file = ''; family = ''; app = ''; }
      } else if (inEntry) {
        if (gc.code === 2) name = gc.value.trim();
        else if (gc.code === 3) file = gc.value.trim();
        else if (gc.code === 1001) app = gc.value.trim().toUpperCase();
        else if (gc.code === 1000 && app === 'ACAD' && !family) family = gc.value.trim();
      }
    }
    done();
    return out;
  }
  /** 【追加 0.3434】MTEXT の段組み。R2007 以降は 75 (種類 0 無し・1 固定・2 動的)・76 (数)・78 (逆向き)・79 (高さを自動)・48 (段の幅)・
   * 49 (段の間)・50 (段の高さ) の並び (101 の後は埋め込みの物なので読まない)。R2000 は拡張データ ACAD の
   * ACAD_MTEXT_COLUMN_INFO_BEGIN の後の「1070 番号・値」の組。図形の高さ (46) も R2000 は ACAD_MTEXT_DEFINED_HEIGHT_BEGIN の後 */
  static mtextColumnsOf(codes: DxfCode[], mt: CadMtext) {
    mtextColumnsOf(codes, mt, this._mtextLinks);   // 【変更 0.8205】annot.ts に移した (DWG の R2013 までの拡張データの段組みでも使う)
  }
  // 文字スタイルの表から縦書きの印 (70 の 4) の立ったスタイルの名前を集める (形のファイルのスタイル 70 の 1 は除く)
  static parseVerticalStyles(codes: DxfCode[]) {
    const out = new Set<string>();
    let inTable = false, inEntry = false, name = '', flags = 0;
    const done = () => { if (inEntry && name && (flags & 4) && !(flags & 1)) out.add(name.toUpperCase()); };
    for (let i = 0; i < codes.length; i++) {
      const gc = codes[i];
      if (gc.code === 0) {
        const v = gc.value.trim();
        done();
        inEntry = false;
        if (v === 'TABLE') inTable = i + 1 < codes.length && codes[i + 1].code === 2 && codes[i + 1].value.trim() === 'STYLE';
        else if (v === 'ENDTAB') inTable = false;
        else if (inTable && v === 'STYLE') { inEntry = true; name = ''; flags = 0; }
      } else if (inEntry) {
        if (gc.code === 2) name = gc.value.trim();
        else if (gc.code === 70) flags = parseInt(gc.value) || 0;
      }
    }
    done();
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  static parseBlocks(codes: DxfCode[]) {
    const blocks: Record<string, CadBlock> = {};
    let inHdr = false,
      inEnts = false,
      bName: string | null = null,
      bx = 0,
      by = 0,
      bFlag = 0,       // 【追加 0.1087】70 のフラグ (4 = 外部参照、8 = 上書きの外部参照)
      bXref = '',      // 1 = 外部参照のファイル
      ents: CadEntity[] = [],
      body: DxfCode[] = [];
    // 【バグ修正 0.580】ブロックの中身も ENTITIES と同じ読み方にする。0.579 までブロックの中の POLYLINE は
    // VERTEX ごと捨てられていた (POLYLINE の図枠や部品が消えていた)
    const finish = () => {
      this._inBlock = true;
      let r;
      try { r = this.parseEntitiesSplit(body); } finally { this._inBlock = false; }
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
          bFlag = 0;
          bXref = '';
          ents = [];
          body = [];
        }
      } else if (inHdr) {
        if (gc.code === 0) {
          if (bName && bFlag & 12) ParseWarn.xref(bName, bXref);   // 【追加 0.1087】外部参照は中身が無い。読み込みの記録に出す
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
          else if (gc.code === 70) bFlag = parseInt(gc.value, 10) || 0;
          else if (gc.code === 1) bXref = gc.value.trim();
          // 【変更 0.5651】読めない基点 (空・nan など) は 0 にする。0.5641 までは NaN のままにし、そのブロックを挿入した図形がすべて消えた
          else if (gc.code === 10) bx = finiteOr(parseFloat(gc.value), 0);
          else if (gc.code === 20) by = finiteOr(parseFloat(gc.value), 0);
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
        if (!this._producedWarned) { this._producedWarned = true; ParseWarn.skip("DxfReader 図形の総数", new Error('図形が ' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ' 個を超えたので、残りは読みませんでした')); }
        return;
      }
      if (paperSpace && currentType === "VIEWPORT") {
        const vp = this.parseViewportCodes(currentCodes, seenVp);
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
    let in102 = false;
    // 【変更 0.8401】添え字でたどる。この関数は大きく最適化されないので、for…of の繰り返しの結果 ({ value, done }) を組ごとに作り、10 MB の DXF で約 30 MB のごみになっていた
    for (let gi = 0; gi < codes.length; gi++) {
      const gc = codes[gi];
      if (gc.code === 0) {
        in102 = false;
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
                  for (const w of wide) { const e = this.flipByCodes(w, polyHdrs); if (polyPS) paperEntities.push(e); else modelEntities.push(e); }
                  inPoly = false; currentType = null; currentCodes = [];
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
        // 【追加 0.971】102 の「{名前」から「}」までは、アプリケーションが決めた群 (仕様書「Common Group Codes for Entities」の 102)。
        // 中の群コードは図形の値ではないので取り込まない。0.970 までは中の 10・40・70 などを図形の値として拾うことがあった
        if (gc.code === 102) { in102 = gc.value.trim().startsWith('{'); continue; }
        if (in102) continue;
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
  /** 【追加 0.977】寸法の文字 (1)。空白 1 つ (値を出さない) は前後を詰めずに残す (getStr は詰めるので、0.971 の「空白 1 つ」がはたらかなかった) */
  static dimTextOf(codes: DxfCode[]): string {
    const gc = codes.find(c => c.code === 1);
    if (!gc) return "";
    return gc.value.replace(/[\r\n]+$/, '') === " " ? " " : gc.value.trim();
  }
  static getStr(codes: DxfCode[], code: number, def: string): string {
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
    const nx0 = this.getNum(codes, 210, 0), ny0 = this.getNum(codes, 220, 0), nz0 = this.getNum(codes, 230, 1);
    const len = Math.hypot(nx0, ny0, nz0);
    if (!(len > 0)) return e;
    const nx = nx0 / len, ny = ny0 / len, nz = nz0 / len;
    if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9) {
      if (nz < 0) DwgHelpers.flipOcs(e, [0, 0, -1]);
      return e;
    }
    const m = DxfReader.ocsMatrix(nx, ny, nz);
    const elev = this.getNum(codes, 38, this.getNum(codes, 30, 0)) || 0;
    return DxfReader.ocsApply(e, m.a, m.b, m.c, m.d, elev * nx, elev * ny);
  }
  // 【追加 0.971】任意軸のアルゴリズム。N が Z 軸に近い (|Nx| と |Ny| が 1/64 未満) ときは Ax = Wy × N、それ以外は Ax = Wz × N。Ay = N × Ax。
  // 返すのは OCS の (x, y) を WCS の XY へ写す線形の部分 (a b; c d) = (Ax.x Ay.x; Ax.y Ay.y)
  static ocsMatrix(nx: number, ny: number, nz: number) { return DwgHelpers.ocsMatrix(nx, ny, nz); }   // 【変更 0.8202】DwgHelpers に移した (DWG の傾いた押し出しでも使う)
  static ocsApply(e: CadEntity, a: number, b: number, c: number, d: number, tx: number, ty: number): CadEntity { return DwgHelpers.ocsApply(e, a, b, c, d, tx, ty); }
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
  static readHatchPaths(codes: DxfCode[], flags?: number[]) {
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
            // 【変更 0.13911】辺の角度は媒介変数ではないので直してから使う (部品の dxf_doc.rs の hatch_ellipse_params と同じ直し)
            const d = (ea - sa) * Math.PI / 180 % (2 * Math.PI), whole = Math.abs(d) <= 1e-9 || Math.abs(Math.abs(d) - 2 * Math.PI) <= 1e-9;
            const param = (a: number) => !whole && ra > 0 && Number.isFinite(ra) ? Math.atan2(Math.sin(a) / ra, Math.cos(a)) : a;
            appendEdge(loop, ellipseEdgePoints(c.x, c.y, m.x, m.y, ra, param(sa * Math.PI / 180), param(ea * Math.PI / 180), ccw));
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
      if (loop.length) { loops.push(loop); flags?.push(flag); }
    }
    return loops;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.971】$PDMODE の下 3 ビット: 0 = 点、1 = 何も出さない、2 = +、3 = ×、4 = 上へ短い線。32 = 円を足す、64 = 四角を足す。
   * $PDSIZE: 正 = 図面の単位の大きさ、0 = 図面の高さの 5%、負 = 図面の高さに対する割合 (%)。図面の高さは点以外の図形の範囲から出す。
   * 寸法のブロック (*D…) の点 (寸法の定義点) と DEFPOINTS の画層の点はそのまま */
  static applyPointDisplay(header: CadHeader, model: CadEntity[], paper: CadEntity[], blocks: Record<string, CadBlock>) {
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
    const shape = (pt: CadPoint): CadEntity[] => {
      const p = pt.properties(), c = pt.pos, r = size / 2, V = CadPolyline.Vertex;
      if (String(p.layerName || '').toUpperCase() === 'DEFPOINTS') return [pt];
      const out: CadEntity[] = [];
      const L = (x0: number, y0: number, x1: number, y1: number) => out.push(new CadLine(new Point2D(c.x + x0, c.y + y0), new Point2D(c.x + x1, c.y + y1), p));
      const m = mode & 7;
      if (m === 0) out.push(pt);
      else if (m === 2) { L(-r, 0, r, 0); L(0, -r, 0, r); }
      else if (m === 3) { L(-r, -r, r, r); L(-r, r, r, -r); }
      else if (m === 4) L(0, 0, 0, r);
      if (mode & 32) out.push(new CadCircle(c, r, p));
      if (mode & 64) out.push(new CadPolyline([new V(new Point2D(c.x - r, c.y - r), 0), new V(new Point2D(c.x + r, c.y - r), 0), new V(new Point2D(c.x + r, c.y + r), 0), new V(new Point2D(c.x - r, c.y + r), 0)], true, p));
      return out;
    };
    const conv = (list: CadEntity[]) => {
      if (!list.some(e => e instanceof CadPoint)) return list;
      const out: CadEntity[] = [];
      for (const e of list) { if (e instanceof CadPoint) { for (const x of shape(e)) out.push(x); } else out.push(e); }
      return out;
    };
    const rep = (list: CadEntity[]) => { const n = conv(list); if (n !== list) { list.length = 0; for (const x of n) list.push(x); } };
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
  /** 【追加 0.971】IMAGE・WIPEOUT の切り抜きの輪 (14・24、画素の座標。左上が 0,0 で下向き) を WCS の点にする (仕様書の IMAGE・WIPEOUT の 14)。
   * 2 点なら向かい合う角の長方形。無ければ画像の全体 */
  static imageClipPath(codes: DxfCode[]) {
    const P = (c: number) => new Point2D(this.getNum(codes, c, 0), this.getNum(codes, c + 10, 0));
    const ins = P(10), u = P(11), v = P(12), size = P(13);
    let pts: Point2D[] = [];
    let x = NaN;
    for (const gc of codes) {
      if (gc.code === 14) x = parseFloat(gc.value);
      else if (gc.code === 24 && Number.isFinite(x)) pts.push(new Point2D(x, parseFloat(gc.value)));
    }
    if (pts.length === 2) { const [a, b] = pts; pts = [a, new Point2D(b.x, a.y), b, new Point2D(a.x, b.y)]; }
    if (pts.length < 3) pts = [new Point2D(-0.5, -0.5), new Point2D(size.x - 0.5, -0.5), new Point2D(size.x - 0.5, size.y - 0.5), new Point2D(-0.5, size.y - 0.5)];
    // 画素の (0,0) の中心は挿入点から u/2・v/2 の所。y は下向きなので画像の高さから引く (ezdxf の boundary_path_wcs と同じ式)
    const ox = ins.x + u.x * 0.5 - v.x * 0.5, oy = ins.y + u.y * 0.5 - v.y * 0.5, hgt = size.y;
    return pts.map(q => new Point2D(ox + u.x * q.x + v.x * (hgt - q.y), oy + u.y * q.x + v.y * (hgt - q.y)));
  }
  /** 【追加 0.971】WIPEOUT。切り抜きの輪で背景の色の面を作る。枠は WIPEOUTVARIABLES の 70 に従う */
  static wipeoutOf(codes: DxfCode[], p: EntityProperties) {
    const pts = this.imageClipPath(codes);
    if (pts.length < 3 || !pts.every(q => Number.isFinite(q.x) && Number.isFinite(q.y))) return null;
    return new CadWipeout(pts, this._wipeoutFrame !== false, p);
  }
  /** 【追加 0.971】MULTILEADER (仕様書の MLEADER の 4 つの表)。CONTEXT_DATA{ の中の文字 (290・304・12・41・13・43・171)、ブロック (296・341・15・16・46)、
   * LEADER{ の着地点 (10)・折れの向き (11)・長さ (40)、LEADER_LINE{ の頂点 (10)。CONTEXT_DATA の外の 170 (線の種類)・342 (矢印のブロック)・42 (矢印の大きさ)・
   * 290/291 (着地・折れを使う)・91・92 (線・文字の色) */
  static mleaderOf(codes: DxfCode[], p: EntityProperties) {
    const leaders: MLeaderLine[] = [];
    let depth = 0, inCtx = false;
    let text: { ins: Point2D; height: number; content: string; width: number; attachment: number; rotation: number; color?: CadColor | null } | null = null;
    let hasText = false, hasBlock = false, ctxArrow = NaN, ctxScale = 1;
    let tIns: Point2D | null = null, tDir: Point2D | null = null, tH = NaN, tW = 0, tAtt = 1, tStr = '', tRot = NaN;
    let bName = '', bIns: Point2D | null = null, bSx = 1, bSy = 1, bRot = 0;
    let lineType = 1, arrowBlk: string | null = null, arrowSz = NaN, enableDogleg = true, lineColor: CadColor | null = null, textColor: CadColor | null = null;
    interface MlNode { last: Point2D | null; dog: Point2D | null; dogLen: number; lines: Point2D[][] }
    let cur: MlNode | null = null;
    let line: Point2D[] | null = null;
    const nodes: MlNode[] = [];
    let x = NaN;
    // 群コードの値を数に
    const num = (gc: DxfCode) => parseFloat(gc.value);
    for (const gc of codes) {
      const c = gc.code, v = gc.value.trim();
      if (c === 300 && v === 'CONTEXT_DATA{') { inCtx = true; depth = 0; continue; }
      if (c === 301) { inCtx = false; continue; }
      if (inCtx && c === 302 && v === 'LEADER{') { cur = { last: null, dog: null, dogLen: 0, lines: [] }; nodes.push(cur); depth = 1; continue; }
      if (inCtx && c === 303) { cur = null; depth = 0; continue; }
      if (inCtx && c === 304 && v === 'LEADER_LINE{') { line = []; if (cur) cur.lines.push(line); depth = 2; continue; }
      if (inCtx && c === 305) { line = null; depth = 1; continue; }
      if (inCtx) {
        if (depth === 2 && line) {
          if (c === 10) x = num(gc); else if (c === 20) line.push(new Point2D(x, num(gc)));
        } else if (depth === 1 && cur) {
          if (c === 10) x = num(gc); else if (c === 20) cur.last = new Point2D(x, num(gc));
          else if (c === 11) x = num(gc); else if (c === 21) cur.dog = new Point2D(x, num(gc));
          else if (c === 40) cur.dogLen = num(gc);
        } else if (depth === 0) {
          if (c === 40) ctxScale = num(gc);
          else if (c === 140) ctxArrow = num(gc);
          else if (c === 41) tH = num(gc);
          else if (c === 290) hasText = parseInt(v) !== 0;
          else if (c === 304) tStr = gc.value;
          else if (c === 12) x = num(gc); else if (c === 22) tIns = new Point2D(x, num(gc));
          else if (c === 13) x = num(gc); else if (c === 23) tDir = new Point2D(x, num(gc));
          else if (c === 42) tRot = num(gc);
          else if (c === 43) tW = num(gc);
          else if (c === 171) tAtt = parseInt(v) || 1;
          else if (c === 90) textColor = annotRawColor(parseInt(v));
          else if (c === 296) hasBlock = parseInt(v) !== 0;
          else if (c === 341) bName = (this._blockRecHandles || {})[v.toUpperCase()] || '';
          else if (c === 15) x = num(gc); else if (c === 25) bIns = new Point2D(x, num(gc));
          else if (c === 16) { bSx = num(gc); bSy = bSx; }
          else if (c === 46) bRot = num(gc);
        }
        continue;
      }
      // CONTEXT_DATA の外 (共通の群コード)
      if (c === 170) lineType = parseInt(v);
      else if (c === 91) lineColor = annotRawColor(parseInt(v));
      else if (c === 291) enableDogleg = parseInt(v) !== 0;
      else if (c === 342) arrowBlk = (this._blockRecHandles || {})[v.toUpperCase()] || null;
      else if (c === 42) arrowSz = num(gc);
    }
    if (lineType !== 0) for (const n of nodes) {
      // 各線: 頂点の後に着地点、折れがあれば着地点から折れの向きに長さの分
      for (const l of n.lines) {
        const pts = l.slice();
        if (n.last) pts.push(n.last);
        if (pts.length >= 2) leaders.push({ pts, arrow: true });
      }
      if (n.last && enableDogleg && n.dog && n.dogLen > 0) {
        const d = Math.hypot(n.dog.x, n.dog.y);
        if (d > 0) leaders.push({ pts: [n.last, new Point2D(n.last.x + n.dog.x / d * n.dogLen, n.last.y + n.dog.y / d * n.dogLen)], arrow: false });
      }
    }
    if (hasText && tStr && tIns) {
      let rot = Number.isFinite(tRot) ? tRot * 180 / Math.PI : 0;
      if (tDir && (tDir.x !== 0 || tDir.y !== 0)) rot = Math.atan2(tDir.y, tDir.x) * 180 / Math.PI;
      text = { ins: tIns, height: tH > 0 ? tH : 2.5, content: tStr, width: tW, attachment: tAtt, rotation: rot, color: textColor };
    }
    const size = ctxArrow > 0 ? ctxArrow : (arrowSz > 0 ? arrowSz * (ctxScale > 0 ? ctxScale : 1) : 0);
    return buildMLeader({ leaders, arrowSize: size, arrowBlock: arrowBlk, spline: lineType === 2, lineColor, text,
      block: hasBlock && bName && bIns ? { name: bName, ins: bIns, sx: bSx, sy: bSy, rot: bRot * 180 / Math.PI } : null }, p);
  }
  /** 【追加 0.971】MESH (仕様書の MESH: 92 頂点の数・10 頂点、93 面の並びの長さ・90 面の並び、94 辺の数・90 辺の両端の番号)。辺を線で描く。
   * 辺が無ければ面の輪郭を描く */
  static meshOf(codes: DxfCode[], p: EntityProperties) {
    const pts: Point2D[] = [];
    // 【バグ修正 0.1214】92 は AcDbEntity の代理図形の長さにも使う。0.1213 までは最初の 92 を頂点の数とみなし、代理図形のある MESH
    // (LibreDWG の見本 2004/Surface) で頂点を読み違え、辺の代わりに面の輪郭を描いた。100 AcDbSubDMesh の後ろから探す
    const sub = codes.findIndex(gc => gc.code === 100 && gc.value.trim() === 'AcDbSubDMesh');
    let i = codes.findIndex((gc, j) => j > sub && gc.code === 92);
    if (i < 0) return null;
    const nv = Math.min(parseInt(codes[i].value) || 0, 2000000);
    i++;
    let x = NaN;
    for (; i < codes.length && pts.length < nv; i++) {
      if (codes[i].code === 10) x = parseFloat(codes[i].value);
      else if (codes[i].code === 20) pts.push(new Point2D(x, parseFloat(codes[i].value)));
      else if (codes[i].code !== 30) break;
    }
    // 【変更 0.977】94 は辺の数で、辺ごとに 90 が 2 つ (両端) 続く (93 は並びの長さそのもの)。0.976 は 94 の数だけ読み、辺が半分になった
    const ints = (code: number, per = 1) => {
      const k = codes.findIndex((gc, j) => j >= i && gc.code === code);
      if (k < 0) return { at: i, list: [] as number[] };
      const n = Math.min((parseInt(codes[k].value) || 0) * per, 4000000), list: number[] = [];
      let j = k + 1;
      for (; j < codes.length && list.length < n && codes[j].code === 90; j++) list.push(parseInt(codes[j].value));
      return { at: j, list };
    };
    const faces = ints(93);
    i = faces.at;
    const edges = ints(94, 2);
    return buildMesh(pts, faces.list, edges.list, p);   // 【変更 0.1214】DWG と共通
  }
  /** 【追加 0.4144】形 (SHAPE): 10・20 = 挿入点、40 = 大きさ、50 = 向き (度)。形のファイル (.shx) は図面の外なので四角の印だけ。
   * 【変更 0.4163】印に形の名前 (2) を添える (DXF のみ) */
  static shapeOf(codes: DxfCode[], P: (c: number) => Point2D, p: EntityProperties): CadEntity[] | null {
    const out = buildShapeMark(P(10), this.getNum(codes, 40, 1), this.getNum(codes, 50, 0), p);
    if (out) {
      ParseWarn.shapes++;
      // 【追加 0.4163】印に形の名前 (2) を添える。高さは大きさ (40) の半分、幅の倍率は 41
      const nm = this.getStr(codes, 2, ""), h = this.getNum(codes, 40, 1);
      if (nm && h > 0) out.push(new CadText(P(10), h * 0.5, nm, this.getNum(codes, 50, 0), this.getNum(codes, 41, 1) || 1, "", 0, 0, P(10), p));
    }
    return out;
  }
  /** 【追加 0.4163】位置の印 (AcDbGeoPositionMarker): 10 位置・40 半径・1 メモ。印は半径の円、文字は埋め込みの MTEXT (101 の後) を描く */
  static geoMarkerOf(codes: DxfCode[], P: (c: number) => Point2D, p: EntityProperties): CadEntity[] | null {
    const out: CadEntity[] = [];
    const r = this.getNum(codes, 40, 0);
    if (r > 0) out.push(new CadCircle(P(10), r, p));
    const mt = this.embeddedMtextOf(codes);
    if (mt) out.push(...(Array.isArray(mt) ? mt : [mt]));
    return out.length ? out : null;
  }
  /** 【追加 0.4163】断面の図形 (SECTION、AcDbSection)。92 の数の 11 (断面の線の頂点) を線で、93 の数の 12 (奥の線) があればそれと両端を
   *  つないだ線で描く (DXF Reference の SECTION。点は WCS) */
  static sectionOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    const a: Point2D[] = [], b: Point2D[] = [];
    let x = NaN;
    for (const gc of codes) {
      if (gc.code === 11 || gc.code === 12) x = parseFloat(gc.value);
      else if (gc.code === 21 && a.length < DWG_ITEM_COUNT) a.push(new Point2D(x, parseFloat(gc.value)));
      else if (gc.code === 22 && b.length < DWG_ITEM_COUNT) b.push(new Point2D(x, parseFloat(gc.value)));
    }
    const ok = (l: Point2D[]) => l.filter(q => Number.isFinite(q.x) && Number.isFinite(q.y));
    const A = ok(a), B = ok(b), V = CadPolyline.Vertex, out: CadEntity[] = [];
    if (A.length >= 2) out.push(new CadPolyline(A.map(q => new V(q, 0)), false, p));
    if (A.length >= 2 && B.length >= 2) {
      out.push(new CadPolyline(B.map(q => new V(q, 0)), false, p));
      out.push(new CadLine(A[0], B[0], p), new CadLine(A[A.length - 1], B[B.length - 1], p));
    }
    return out.length ? out : null;
  }
  /** 【追加 0.971】下敷き (PDF・DWF・DGN)。中身は別のファイルなので、切り抜きの輪 (11・21、OCS。2 点なら長方形) を
   * 挿入点 (10)・尺度 (41・42)・角度 (50) で置いて枠にし、ファイル名を添える。輪が無ければファイル名だけ */
  static underlayOf(type: string, codes: DxfCode[], p: EntityProperties) {
    const pts: Point2D[] = [];
    let x = NaN;
    for (const gc of codes) {
      if (gc.code === 11) x = parseFloat(gc.value);
      else if (gc.code === 21 && Number.isFinite(x)) pts.push(new Point2D(x, parseFloat(gc.value)));
    }
    const file = (this._underlayFiles?.get(this.getStr(codes, 340, "").toUpperCase())) || '';
    // 【変更 0.1225】DWG と分け合う buildUnderlay に移した
    return buildUnderlay(type, new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 41, 1), this.getNum(codes, 42, 1), this.getNum(codes, 50, 0), pts, file, p);
  }
  // -------------------------------------------------------------------------------------------------
  static handleEntity(type: string, codes: DxfCode[]): CadEntity | CadEntity[] | null {
    // 【追加 0.698】60 が 1 の図形は「表示しない」(DXF の共通の群コード)。0.680 までは見ずに描いていた (0.653 のレビューの X53)
    for (const gc of codes) if (gc.code === 60 && parseInt(gc.value) === 1) return null;
    let e = this.handleEntity0(type, codes);
    // 【追加 0.1086】描き方を知らない図形 (ACAD_PROXY_ENTITY・Civil 3D の AECC_* など) は、代理図形 (92 の大きさと 310 の行) があればそれで描く。
    // 代理図形は WCS (図面の座標) なので押し出しで裏返さない
    if (!e) {
      const g = proxyBytesFromDxf(codes);
      if (g) {
        const out = proxyGraphicsEntities(g, this.extractProps(codes), { decoder: this._proxyDecoder, ver: this._proxyVer || 15 });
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
  /** 【追加 0.4163】描き方を知っている (または描かないのが正しい) 図形の種類。ほかは描かなかった種類として知らせる。
   *  LIGHT (照明) は AutoCAD でも印刷しない印、VIEWPORT はモデル空間では描かない、SEQEND・VERTEX・ENDBLK は区切り */
  static KNOWN_TYPES = new Set(['SOLID', 'TRACE', '3DFACE', 'ATTRIB', 'ATTDEF', 'ACAD_TABLE', 'INSERT', 'LEADER', 'MLINE', 'IMAGE', 'XLINE', 'RAY',
    'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'HELIX', 'WIPEOUT', 'TOLERANCE', 'MULTILEADER', 'MLEADER', 'MESH', 'OLE2FRAME', 'PDFUNDERLAY',
    'DWFUNDERLAY', 'DGNUNDERLAY', 'ARCALIGNEDTEXT', 'LINE', 'CIRCLE', 'ARC', 'POINT', 'TEXT', 'MTEXT', 'LWPOLYLINE', 'ELLIPSE', 'DIMENSION',
    'SPLINE', 'HATCH', 'MPOLYGON', 'SHAPE', 'SECTION', 'GEOPOSITIONMARKER', 'POLYLINE', 'VERTEX', 'SEQEND', 'ENDBLK', 'BLOCK', 'VIEWPORT', 'LIGHT']);
  /** 【追加 0.1089】形 (ACIS) を持つ図形の名前 */
  static MODELER_TYPES = /^(3DSOLID|REGION|BODY|SURFACE|[A-Z]+SURFACE)$/;
  /** 【追加 0.1089】3D のソリッドなどの形を読み、辺を描く。形は 1・3 の SAT (R2010 まで) か、ACDSDATA の SAB (R2013 から、ハンドルで引く)。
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
  /** 【追加 0.1089】ACDSDATA (R2013 以降) の ASM_Data を、図形のハンドルで引けるようにする。記録は 320 (ハンドル)・2 ASM_Data・94 (大きさ)・310 (16 進) */
  static parseAcds(codes: DxfCode[]): Map<string, Uint8Array> | null {
    if (!codes.length) return null;
    const map = new Map<string, Uint8Array>();
    let handle = '', inAsm = false, size = 0, hex: string[] = [];
    let bins: Uint8Array[] = [];   // 【追加 0.8311】バイナリ DXF の 310 (DxfBinCode) のバイト
    const flush = () => {
      if (handle && bins.length && !hex.length) {
        // 【追加 0.8311】バイナリ DXF はバイトをつなぐだけ (16 進の文字を経ない)
        let total = 0;
        for (const b of bins) total += b.length;
        const n = Math.min(size || total, total), u = new Uint8Array(n);
        for (let o = 0, k = 0; k < bins.length && o < n; k++) { const b = bins[k].subarray(0, n - o); u.set(b, o); o += b.length; }
        map.set(handle, u);
      } else if (handle && (hex.length || bins.length)) {
        for (const b of bins) hex.push(new DxfBinCode(310, b).value);   // 混ざったとき (ふつうは無い) は文字にして今までどおり
        bins = [];
        const h = hex.join(''), n = Math.min(size || h.length / 2, h.length >> 1);
        const u = new Uint8Array(n);
        // 【変更 0.3771】2 字とも 16 進の数字なら表で引く (0.3761 までは 1 バイトごとに substr と parseInt。3D Gas station.dxf で読みの 4 割)。
        //   ほかの字が混じるときだけ parseInt で今までと同じ値にする
        for (let i = 0; i < n; i++) {
          const c0 = h.charCodeAt(2 * i), c1 = h.charCodeAt(2 * i + 1);
          const a = c0 < 128 ? HEXVAL[c0] : -1, b = c1 < 128 ? HEXVAL[c1] : -1;
          u[i] = a >= 0 && b >= 0 ? a << 4 | b : parseInt(h.slice(2 * i, 2 * i + 2), 16);
        }
        map.set(handle, u);
      }
      inAsm = false; hex = []; bins = []; size = 0;
    };
    for (const gc of codes) {
      if (gc.code === 0) { flush(); handle = ''; continue; }
      if (gc.code === 320) handle = gc.value.trim().toUpperCase();
      else if (gc.code === 2) { if (inAsm) flush(); inAsm = gc.value.trim() === 'ASM_Data'; }
      else if (inAsm && gc.code === 94) size = parseInt(gc.value, 10) || 0;
      else if (inAsm && gc.code === 310) { if (gc.bin) bins.push(gc.bin); else hex.push(gc.value.trim()); }
    }
    flush();
    return map.size ? map : null;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1221】複数行の属性 (ATTRIB・ATTDEF、R2018 から) の埋め込みの MTEXT を描く。無ければ null。
   * 仕様書 (DXF Reference 2018 の ATTRIB・ATTDEF): 100 AcDbAttribute の後、101「Embedded Object」に続けて MTEXT の群コードが並ぶ。
   * 1 (AcDbText の値) は 1 行目だけなので、0.1220 までは 1 行目しか出なかった。DWG は 0.973 から埋め込みの MTEXT を読んでいる。
   * 埋め込みの群は次の 100 (属性の続き) の手前まで。画層・色などは図形の共通の群 (最初の 100 の手前) を使う。文字の型が無ければ属性の 7 */
  static embeddedMtextOf(codes: DxfCode[]): CadEntity | CadEntity[] | null {
    const k = codes.findIndex(gc => gc.code === 101 && gc.value.trim() === 'Embedded Object');
    if (k < 0) return null;
    let e = k + 1;
    while (e < codes.length && codes[e].code !== 100) e++;
    const emb = codes.slice(k + 1, e);
    if (!emb.some(gc => gc.code === 1 || gc.code === 3)) return null;
    const f = codes.findIndex(gc => gc.code === 100 && /^AcDb(Text|Attribute)/.test(gc.value.trim()));
    const common = codes.slice(0, f < 0 ? 0 : f).filter(gc => gc.code !== 0 && gc.code !== 100);
    const st = emb.some(gc => gc.code === 7) ? [] : codes.filter(gc => gc.code === 7).slice(0, 1);
    return this.handleEntity0("MTEXT", common.concat(st, emb));
  }
  // 【変更 0.1672】長い図形 (配列挿入・引出線・多重線・画像・属性の定義・文字・複数行の文字・軽量ポリライン・スプライン・ハッチング) は
  //   それぞれの読み手 (insertArrayOf・leaderOf … hatchOf) に分けた。ここは振り分けと短い図形だけ (0.1671 までは 395 行)
  static handleEntity0(type: string, codes: DxfCode[]): CadEntity | CadEntity[] | null {
    const p = this.extractProps(codes);
    // 【追加 0.580】SOLID・TRACE・3DFACE・ATTRIB・MINSERT・LEADER・MLINE・IMAGE (DWG と揃えた)
    const P = (c: number) => new Point2D(this.getNum(codes, c, 0), this.getNum(codes, c + 10, 0));
    // 【変更 0.971】4 つ目の角 (13) が無ければ 3 つ目と同じ (仕様書の SOLID・TRACE・3DFACE「If only three corners are entered ... the same as the third」)。
    // 0.970 までは (0,0) にして、AutoCAD でない道具の書いた三角形が原点まで伸びた
    const P4 = () => codes.some(gc => gc.code === 13) ? P(13) : P(12);
    if (type === "SOLID" || type === "TRACE") return new CadSolid(P(10), P(11), P(12), P4(), p);
    if (type === "3DFACE") return DwgHelpers.faceEdges([P(10), P(11), P(12), P4()].map(q => [q.x, q.y, 0]), this.getNum(codes, 70, 0), p);
    // 【変更 0.971】属性の表示は $ATTMODE にも従う (仕様書のヘッダー変数 ATTMODE: 0 = None・1 = Normal・2 = All)。0.970 までは 70 の 1 (隠す) だけを見た
    if (type === "ATTRIB") {
      const am = this._attMode ?? 1;
      const i101 = codes.findIndex(c => c.code === 101);   // 【変更 0.13911】70 も 101 より前から (部品の text_vals と同じ)
      if (am === 0 || (am !== 2 && (this.getNum(i101 < 0 ? codes : codes.slice(0, i101), 70, 0) & 1))) return null;
      // 【追加 0.1221】複数行の属性 (R2018 から) は、101 の後の埋め込みの MTEXT で描く。1 の値は 1 行目しか持たない
      const mt = this.embeddedMtextOf(codes);
      if (mt) return mt;
    }
    // 【追加 0.971】表 (ACAD_TABLE) は無名のブロック (*T…) を挿入点に置いたもの (仕様書の TABLE: AcDbBlockReference の 2 と 10)。0.970 までは描かなかった
    if (type === "ACAD_TABLE") {
      const bn = this.getStr(codes, 2, "");
      return bn ? new CadInsert(bn, P(10), 1, 1, 0, p) : null;
    }
    if (type === "INSERT" && Math.max(1, this.getNum(codes, 70, 1)) * Math.max(1, this.getNum(codes, 71, 1)) > 1) return this.insertArrayOf(codes, p);
    if (type === "LEADER") return this.leaderOf(codes, p);
    if (type === "MLINE") return this.mlineOf(codes, p);
    if (type === "IMAGE") return this.imageOf(codes, p);
    // ---- 【追加 0.971】0.970 まで描かなかった図形 (仕様書の各図形の群コードどおりに読む) ----
    if (type === "XLINE" || type === "RAY") {
      // 10 = 点 (WCS)、11 = 向きの単位ベクトル (WCS)
      const d = P(11);
      return Math.hypot(d.x, d.y) > 0 ? new CadXline(P(10), d, type === "RAY", p) : null;
    }
    if (type === "ATTDEF") return this.attdefOf(codes);
    if (type === "ARC_DIMENSION" || type === "LARGE_RADIAL_DIMENSION") return this.handleEntity0("DIMENSION", codes);   // 寸法の絵はブロック (2) にある
    if (type === "HELIX") {
      // 前半は SPLINE と同じ群コード (AcDbSpline)、100 AcDbHelix から後ろは軸などの値
      const k = codes.findIndex(gc => gc.code === 100 && gc.value.trim() === 'AcDbHelix');
      return this.handleEntity0("SPLINE", k >= 0 ? codes.slice(0, k) : codes);
    }
    if (type === "WIPEOUT") return this.wipeoutOf(codes, p);
    if (type === "TOLERANCE") {
      const dv = this.dimVarsOf(codes, 3);
      const xd = P(11);
      return buildTolerance(this.getStr(codes, 1, ""), P(10), Math.hypot(xd.x, xd.y) > 0 ? xd : new Point2D(1, 0), dv.txt * dv.scale, dv.gap * dv.scale, p);
    }
    if (type === "MULTILEADER" || type === "MLEADER") return this.mleaderOf(codes, p);
    if (type === "MESH") return this.meshOf(codes, p);
    if (type === "OLE2FRAME") return buildOleFrame(P(10), P(11), this.getStr(codes, 3, ""), p);   // 10 = 左上、11 = 右下 (WCS)。【変更 0.1214】DWG と共通
    if (type === "PDFUNDERLAY" || type === "DWFUNDERLAY" || type === "DGNUNDERLAY") return codes.some(gc => gc.code === 280 && (parseInt(gc.value) & 2) === 0) ? [] : this.underlayOf(type, codes, p);
    if (type === "ARCALIGNEDTEXT") {
      // 【追加 0.1224】円弧に沿う文字 (Express Tools の ARCTEXT)。0.1223 までは何も出なかった。
      // 10・20 = 円の中心、40 = 半径、50・51 = 始めと終わりの角度 (度)、42 = 文字の高さ、41 = 幅の倍率、43 = 字間、44 = 円弧からの離れ、
      // 45・46 = 右・左の空き、70 = 逆に並べる、71 = 文字の向き、72 = 揃え、73 = 円弧の外か内か
      const t = buildArcText({
        text: this.getStr(codes, 1, ""), center: P(10), radius: this.getNum(codes, 40, 0),
        startDeg: this.getNum(codes, 50, 0), endDeg: this.getNum(codes, 51, 0),
        height: this.getNum(codes, 42, 2.5), wf: this.getNum(codes, 41, 1), charSp: this.getNum(codes, 43, 0),
        offArc: this.getNum(codes, 44, 0), offRight: this.getNum(codes, 45, 0), offLeft: this.getNum(codes, 46, 0),
        reverse: this.getNum(codes, 70, 0) !== 0, direction: this.getNum(codes, 71, 0), align: this.getNum(codes, 72, 0),
        position: this.getNum(codes, 73, 0), style: this.getStr(codes, 7, ""),
      }, p);
      return t.length ? t : null;
    }
    // ---- 【追加 0.4163】0.4162 まで描かなかった図形 ----
    if (type === "SHAPE") return this.shapeOf(codes, P, p);   // 【追加 0.4144】形の印 (【変更 0.4163】名前を添える)
    if (type === "SECTION") return this.sectionOf(codes, p);
    if (type === "GEOPOSITIONMARKER") return this.geoMarkerOf(codes, P, p);
    if (type === "LINE") return new CadLine(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, 0), this.getNum(codes, 21, 0)), p);
    if (type === "CIRCLE") return new CadCircle(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 1), p);
    if (type === "ARC") return new CadArc(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 1), this.getNum(codes, 50, 0), this.getNum(codes, 51, 360), p);
    if (type === "POINT") { const pt = new CadPoint(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), p); const a = this.getNum(codes, 50, 0); if (a) pt.ang = a; return pt; }   // 【変更 0.13911】
    if (type === "TEXT" || type === "ATTRIB") return this.textOf(type, codes, p);
    if (type === "MTEXT") return this.mtextOf(codes, p);
    if (type === "LWPOLYLINE") return this.lwpolylineOf(codes, p);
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
      const dim = new CadDimension(this.getStr(codes, 2, ""), new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, this.getNum(codes, 10, 0)), this.getNum(codes, 21, this.getNum(codes, 20, 0))), Number.isNaN(fp1X) ? null : new Point2D(fp1X, fp1Y), Number.isNaN(fp2X) ? null : new Point2D(fp2X, fp2Y), this.getNum(codes, 70, 0), this.dimTextOf(codes), this.getNum(codes, 42, NaN), Number.isNaN(rot) ? NaN : rot * Math.PI / 180, p);
      // 【追加 0.3432】寸法のブロックが無いときに組み立てる材料 (buildMissingDimBlocks が使い、消す)
      const pt = (c: number) => { const x = this.getNum(codes, c, NaN), y = this.getNum(codes, c + 10, NaN); return Number.isFinite(x) && Number.isFinite(y) ? new Point2D(x, y) : null; };
      const raw1 = codes.find(c => c.code === 1);
      const geom: DimGeom = {
        type: this.getNum(codes, 70, 0), p10: new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), p11: pt(11), p13: pt(13), p14: pt(14), p15: pt(15), p16: pt(16),
        rot50: this.getNum(codes, 50, 0), rot53: this.getNum(codes, 53, 0), meas: this.getNum(codes, 42, NaN),
        text: raw1 ? (raw1.value.replace(/[\r\n]+$/, '') === ' ' ? ' ' : raw1.value.trim()) : '',
      };
      dimBuild.set(dim, { geom, vars: this.dimVarsOf(codes, 3) });
      return dim;
    }
    if (type === "SPLINE") return this.splineOf(codes, p);
    // 【追加 0.1171】MPOLYGON (AutoCAD Map などの多角形) も HATCH と同じ群コードで境界と模様を持つ。違いは 70 が版で塗りの印が 71、
    // 塗りの色が 76 の後の 63・421 (グラデーションの中のものは除く)。塗りを塗りの色で、境界の輪郭線を図形の色で描く。0.1170 までは描かなかった
    if (type === "HATCH" || type === "MPOLYGON") return this.hatchOf(type, codes, p);
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【変更 0.1672】列・行に並べる挿入 (INSERT の 70・71 が 2 つ以上)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static insertArrayOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    const P = (c: number) => new Point2D(this.getNum(codes, c, 0), this.getNum(codes, c + 10, 0));
    // 【変更 0.8201】列・行の数 0 は 1 とみなす (DWG と同じ。0.8200 までは 0 を書いた配列は何も描かなかった)
    const n0 = Math.max(1, this.getNum(codes, 70, 1)), m0 = Math.max(1, this.getNum(codes, 71, 1));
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
  /** 【変更 0.1672】引出線 (LEADER)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static leaderOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    p = propsWith(p, this.dimVarsOf(codes, 3).clrd);   // 【追加 0.13901】
    const verts = [];
    let x = 0;
    for (const gc of codes) {
      if (gc.code === 10) x = parseFloat(gc.value);
      else if (gc.code === 20) verts.push(new CadPolyline.Vertex(new Point2D(x, parseFloat(gc.value)), 0));
    }
    if (verts.length < 2) return null;
    // 【追加 0.971】72 = 1 は頂点を通るスプラインの引出線 (仕様書の LEADER「Leader path type: 0 = Straight line segments; 1 = Spline」)。0.970 までは折れ線で描いた
    let line: CadEntity | null = null;
    if (this.getNum(codes, 72, 0) === 1 && verts.length >= 3) {
      const pts = verts.map(v => v.point);
      const fit = fromFitPointsRef(pts, null, null, false);
      if (fit) line = new CadSpline(3, 0, fit.knots, fit.ctrl, pts, p);
    }
    if (!line) line = new CadPolyline(verts, false, p);
    // 【追加 0.971】71 = 1 は矢印あり (仕様書の LEADER「Arrowhead flag」)。大きさは寸法スタイル (3) の DIMASZ × DIMSCALE、形は DIMLDRBLK
    // (無ければ塗りつぶした閉じた矢印)。拡張データの DSTYLE の上書きも見る。0.970 までは矢印を描かなかった
    if (this.getNum(codes, 71, 1) === 1) {
      const dv = this.dimVarsOf(codes, 3);
      const arrow = leaderArrow(verts.map(v => v.point), dv.asz * dv.scale, dv.ldrBlk, p);   // 【変更 0.4061】短い線には描かない
      if (arrow.length) return [line, ...arrow];
    }
    return line;
  }
  /** 【変更 0.1672】多重線 (MLINE)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static mlineOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【修正 0.760】要素数 (73) は 0〜64 に切る (DWG 側と同じ)。20 億と書いた MLINE で空の配列を 20 億個作ろうとした
    // 【変更 0.4161】頂点ごとに 11 位置・12 線の向き・13 留め継ぎの向き、要素ごとに 74 の数の 41・75 の数の 42 を読み、
    // 多重線スタイル (340 のハンドル、無ければ 2 の名前) どおりに組み立てる (mline.ts)。0.4160 までは 41 の 1 つ目だけを読み、図形の色の実線にした
    const nl = Math.max(0, Math.min(64, Math.floor(this.getNum(codes, 73, 0) || 0)));
    const verts: MlineVertex[] = [];
    let cur: MlineVertex | null = null, x = 0, el = -1, left = 0, mode = 0;
    for (const gc of codes) {
      const c = gc.code;
      if (c === 11 || c === 12 || c === 13) x = parseFloat(gc.value);
      else if (c === 21) { cur = { pos: new Point2D(x, parseFloat(gc.value)), dir: new Point2D(1, 0), miter: new Point2D(0, 1), params: [] }; verts.push(cur); el = -1; left = 0; mode = 0; if (verts.length > DWG_ITEM_COUNT) break; }
      else if (c === 22 && cur) cur.dir = new Point2D(x, parseFloat(gc.value));
      else if (c === 23 && cur) cur.miter = new Point2D(x, parseFloat(gc.value));
      else if (c === 74 && cur) { el++; left = Math.max(0, Math.min(1024, parseInt(gc.value) || 0)); mode = 41; if (el < nl) cur.params[el] = []; }
      else if (c === 41 && cur && mode === 41 && left > 0) { left--; if (el >= 0 && el < nl) cur.params[el].push(parseFloat(gc.value)); }
      else if (c === 75) mode = 0;
    }
    const sh = this.getStr(codes, 340, '').toUpperCase(), sn = this.getStr(codes, 2, '').toUpperCase();
    const st = (sh && this._mlineStyles?.get('#' + sh)) || (sn && this._mlineStyles?.get(sn)) || null;
    const out = buildMline(verts, nl, this.getNum(codes, 71, 0), st, p);
    return out.length ? out : null;
  }
  /** 【追加 0.4161】多重線スタイル (MLINESTYLE) を読む。ハンドルは '#' を付けて、名前は大文字で引く */
  static parseMlineStyles(codes: DxfCode[]) {
    const m = new Map<string, MlineStyle>();
    let cur: MlineStyle | null = null, h = '', fillC = 256, fillRgb = -1, el: MlineElement | null = null, elC = 256, elRgb = -1;
    const color = (aci: number, rgb: number) => rgb >= 0 ? new CadColor(CadColor.RGB, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255) : aci > 0 && aci < 256 ? CadColor.byIndex(aci) : null;
    const endEl = () => { if (el) { el.color = color(elC, elRgb); el.byBlock = elC === 0 && elRgb < 0; } el = null; };
    const done = () => {
      endEl();
      if (!cur) return;
      cur.fill = color(fillC, fillRgb); cur.fillByBlock = fillC === 0 && fillRgb < 0;
      if (h) m.set('#' + h.toUpperCase(), cur);
      if (cur.name && !m.has(cur.name.toUpperCase())) m.set(cur.name.toUpperCase(), cur);
      cur = null;
    };
    for (const gc of codes) {
      const c = gc.code, v = gc.value.trim();
      if (c === 0) { done(); if (v === 'MLINESTYLE') { cur = { name: '', flags: 0, fill: null, fillByBlock: false, elements: [] }; h = ''; fillC = 256; fillRgb = -1; } continue; }
      if (!cur) continue;
      if (c === 5) h = v;
      else if (c === 2) cur.name = v;
      else if (c === 70) cur.flags = parseInt(v) || 0;
      else if (c === 49) { endEl(); if (cur.elements.length < 64) { el = { offset: parseFloat(v) || 0, color: null, byBlock: false, ltype: '' }; cur.elements.push(el); elC = 256; elRgb = -1; } }
      else if (c === 62) { if (el) elC = parseInt(v); else fillC = parseInt(v); }
      else if (c === 420) { if (el) elRgb = parseInt(v); else fillRgb = parseInt(v); }
      else if (c === 6 && el) el.ltype = v;
    }
    done();
    return m;
  }
  // 画像 (IMAGE) を、四隅の座標と画像の定義のファイル名・切り抜きの輪を持つラスタの枠にする
  static imageOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    const P = (c: number) => new Point2D(this.getNum(codes, c, 0), this.getNum(codes, c + 10, 0));
    const ins = P(10), u = P(11), v = P(12), size = P(13);
    const name = (this._imageDefs?.get(this.getStr(codes, 340, "").toUpperCase())) || "";
    const fl = this.getNum(codes, 70, 1);
    // 【追加 0.971】切り抜いた画像 (70 の 4 と 280 = 1) の切り抜きの輪 (仕様書の IMAGE の 14・71・91)
    const clipped = (fl & 4) && this.getNum(codes, 280, 0) === 1 && codes.some(gc => gc.code === 14);
    let clipPx: number[][] | null = null;
    if (clipped) {
      clipPx = [];
      let x = NaN;
      for (const gc of codes) {
        if (gc.code === 14) x = parseFloat(gc.value);
        else if (gc.code === 24 && Number.isFinite(x)) clipPx.push([x, parseFloat(gc.value)]);
      }
    }
    const inverted = !!clipped && this.getNum(codes, 290, 0) === 1;
    // 【変更 0.4162】画像の本体を図面と同じフォルダー・ZIP から探して描く (DwgHelpers.imageEntities)。70 の 1 が無ければ画像を隠す (枠だけ)
    const out = DwgHelpers.imageEntities([ins.x, ins.y], [u.x, u.y], [v.x, v.y], [size.x, size.y], name, clipPx, (fl & 1) !== 0, p, this._rasters || null, inverted);
    // 四角でない切り抜きは、今までどおり枠を切り抜きの輪にする (0.970 までは画像の全体の枠だった)
    if (clipped && !inverted && out[0] instanceof CadPolyline && out[0].properties().rasterIdx === undefined) {
      const clip = this.imageClipPath(codes);
      if (clip.length >= 3) out[0] = new CadPolyline(clip.map(q => new CadPolyline.Vertex(q, 0)), true, p);
    }
    return out;
  }

  /** 【変更 0.1672】属性の定義 (ATTDEF)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static attdefOf(codes: DxfCode[]): CadEntity | CadEntity[] | null {
    // ブロックの定義の中では、定数の属性 (70 の 2) だけが挿入した所に出る (値は 1 の既定値)。ブロックの外 (図面に直に置いた属性の定義) は名札 (2) を出す
    const fl = this.getNum(codes, 70, 0), am = this._attMode ?? 1;
    if (am === 0 || (am !== 2 && (fl & 1))) return null;
    // 【追加 0.1221】ブロックの中の定数の複数行の属性は、埋め込みの MTEXT (既定値) で描く
    if (this._inBlock && (fl & 2)) { const mt = this.embeddedMtextOf(codes); if (mt) return mt; }
    const str = this._inBlock ? ((fl & 2) ? this.getStr(codes, 1, "") : "") : this.getStr(codes, 2, "");
    if (!str) return null;
    // 【変更 0.1221】埋め込みの MTEXT (101 の後) は名札・1 行の値には使わない
    const k101 = codes.findIndex(gc => gc.code === 101);
    const head = k101 < 0 ? codes : codes.slice(0, k101);
    const t0 = this.handleEntity0("ATTRIB", head.filter(gc => gc.code !== 1 && gc.code !== 2).concat([{ code: 1, value: str }]));
    return t0;
  }
  /** 【変更 0.1672】1 行の文字 (TEXT・ATTRIB)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static textOf(type: string, codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.13911】値は 101 より前から読む (部品の dxf_doc.rs と同じ直し)
    const i101 = codes.findIndex(c => c.code === 101), head = i101 < 0 ? codes : codes.slice(0, i101);
    const px = this.getNum(head, 10, 0),
      py = this.getNum(head, 20, 0);
    const ax = this.getNum(head, 11, px),
      ay = this.getNum(head, 21, py);
    const t = new CadText(new Point2D(px, py), this.getNum(head, 40, 2.5), this.getStr(codes, 1, ""), this.getNum(head, 50, 0), this.getNum(head, 41, 1), this.getStr(codes, 7, ""), this.getNum(head, 72, 0), this.getNum(head, type === "ATTRIB" ? 74 : 73, 0), new Point2D(ax, ay), false, p);
    // 【追加 0.706】71 の 2 = 左右の鏡像、4 = 上下の鏡像。0.701 までは読まず、反転した注記も普通の向きで出た (0.680 のレビューの DXF 文字の鏡像)
    const mir = this.getNum(head, 71, 0) & 6;
    if (mir) t.mirror = mir;
    // 【追加 0.971】斜体の角度 (51、度)。0.970 までは読まず、傾けた文字もまっすぐに描いた (仕様書の TEXT・ATTRIB の 51 Oblique angle)
    const obl = obliqueDeg(this.getNum(head, 51, 0));   // 【変更 0.977】345° は左へ 15° (-180〜180 に直す)
    if (Number.isFinite(obl) && Math.abs(obl) > 1e-6 && Math.abs(obl) < 85) t.oblique = obl;
    // 【追加 0.971】縦書きの文字スタイル (STYLE の 70 の 4「Vertical text」) の文字は縦に並べる。0.970 までは STYLE の表を読まなかった
    if (this._verticalStyles?.has((t.style || 'STANDARD').toUpperCase())) t.isVert = true;
    return t;
  }
  /** 【変更 0.1672】複数行の文字 (MTEXT)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static mtextOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    // 【変更 0.13911】値は 101 より前から読む (部品の dxf_doc.rs と同じ直し)
    const i101 = codes.findIndex(c => c.code === 101), head = i101 < 0 ? codes : codes.slice(0, i101);
    let txt = "";
    for (const gc of codes) {
      if (gc.code === 3) txt += gc.value;
    }
    for (const gc of codes) {
      if (gc.code === 1) txt += gc.value;
    }
    txt = txt.replace(/\\\\|\\P/g, m => (m === '\\P' ? '\n' : m));   // 【変更 0.1152】\\ (\ の字) の後ろの P は改行にしない (C:\\Plan)
    // 【修正 0.209】向きは 50 (角度) か、11・21 (文字の進む向き) のどちらかで書かれる。0.208 は 50 だけを見ていた
    // 【変更 0.971】両方あれば後に書かれた方 (仕様書の MTEXT の 11「if both a code 50 and codes 11, 21, 31 are passed, the last one wins」)。
    // 段組みの群 (75 から始まり 76・78・79・48・49・50 と続く) の 50 は段の高さ、101 の後は埋め込みの別の物なので見ない (48 は図形の線種の尺度にも使う)。
    // 0.970 までは 101 の後の 11・21 (埋め込みの物の値) を向きとして読み、R2018 の書き出しの MTEXT が 70 度あまり傾いた。0.970 までは 50 をいつも先にした。
    // 仕様書は 50 を「radians」と書くが、AutoCAD の書き出しは度 (度として読む。照合一覧の △)
    let mrot = 0, mx = NaN;
    for (const gc of codes) {
      const c = gc.code;
      if (c === 101 || c === 75) break;
      if (c === 50) { const v = parseFloat(gc.value); if (Number.isFinite(v)) mrot = v; }
      else if (c === 11) mx = parseFloat(gc.value);
      else if (c === 21) { const dy = parseFloat(gc.value); if (Number.isFinite(mx) && Number.isFinite(dy) && (mx !== 0 || dy !== 0)) mrot = Math.atan2(dy, mx) * 180 / Math.PI; }
    }
    const mt = new CadMtext(new Point2D(this.getNum(head, 10, 0), this.getNum(head, 20, 0)), this.getNum(head, 40, 2.5), txt, mrot, this.getNum(head, 41, 0), this.getNum(head, 71, 1), this.getStr(codes, 7, ""), p);
    const ls = this.getNum(head, 44, 1);   // 【追加 0.706】行送りの倍率 (0.25〜4)
    if (ls !== 1 && ls >= 0.25 && ls <= 4) mt.spacing = ls;
    // 【追加 0.13901】行間の型 (73) が 2 = 正確に。101 より後ろ (埋め込みの物) の 73 は見ない
    { const end = codes.findIndex(c => c.code === 101); if (codes.slice(0, end < 0 ? codes.length : end).some(c => c.code === 73 && parseInt(c.value) === 2)) mt.spacingExact = true; }
    this.mtextColumnsOf(codes, mt);   // 【追加 0.3434】
    // 【追加 0.3434】押し出しが下向きの MTEXT は裏から見た文字 (位置・向きは WCS のまま)。0.3433 までは表向きに描き、ezdxf の見本で
    //   上下に返した写しが元の文字に重なった
    if (Math.abs(this.getNum(head, 210, 0)) < 1e-6 && Math.abs(this.getNum(head, 220, 0)) < 1e-6 && this.getNum(head, 230, 1) < 0) mt.back = true;
    // 【追加 0.3434】文字スタイルの幅係数・斜体 (MTEXT は自分の欄を持たないので、スタイルの値で描く。ezdxf 1.4.4 の #1351 と同じ)
    const ts = this._textStyles?.get((this.getStr(codes, 7, '') || 'STANDARD').toUpperCase());
    if (ts) { if (ts.wf > 0 && ts.wf !== 1) mt.styleWf = ts.wf; if (ts.obl) mt.styleObl = ts.obl; }
    // 【追加 0.971】背景の塗り (90 の 1 = 63・421 の色、2 = 図面の背景の色。45 = 文字の範囲に対する枠の倍率、既定 1.5)。0.970 までは塗らなかった。
    // 【変更 0.1222】DWG と分け合う mtextBackground に移した。3 (色と図面の背景の色) は背景の色で隠し、16 (文字の枠) は枠を引く
    const bf = this.getNum(head, 90, 0);
    if (bf & 19) {
      const tc = this.getNum(head, 421, NaN), ci = this.getNum(head, 63, NaN);
      const fill = Number.isFinite(tc) ? new CadColor(CadColor.RGB, (tc >> 16) & 255, (tc >> 8) & 255, tc & 255) : (Number.isFinite(ci) && ci > 0 && ci < 257 ? CadColor.byIndex(ci) : null);
      const bg = mtextBackground(mt, bf, this.getNum(head, 45, 1.5), fill, p);
      if (bg) return bg;
    }
    return mt;
  }
  /** 【変更 0.1672】軽量ポリライン (LWPOLYLINE)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static lwpolylineOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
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
      return wide.map(w => this.flipByCodes(w, codes));
    }
    const lw = new CadPolyline(verts, closedL, p);
    if (!(this.getNum(codes, 70, 0) & 128)) lw.segDash = true;   // 【追加 0.2841】線種の生成 (128) が無ければ頂点ごとに模様を始め直す
    return lw;
  }
  /** 【変更 0.1672】スプライン (SPLINE)。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static splineOf(codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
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
      const fit = fromFitPointsRef(fpts, tan(12), tan(13), (flags & 1) !== 0);
      if (fit) return new CadSpline(3, flags & ~4, fit.knots, fit.ctrl, fpts, p);
    }
    const sp = new CadSpline(deg, flags, knts, cpts, fpts, p);
    // 【追加 0.706】有理スプライン (70 の 4) の重み (41)。0.701 までは捨てて、重みの違う曲線もすべて重み 1 の形で描いた
    // (0.680 のレビューの DXF の有理スプライン)。制御点と同じ数で、どれかが 1 でなければ持つ
    if (wts.length === cpts.length && wts.every(w => w > 0 && Number.isFinite(w)) && wts.some(w => w !== 1)) sp.weights = wts;
    return sp;
  }
  /** 【変更 0.1672】ハッチング (HATCH) と MPOLYGON。0.1671 までは handleEntity0 の中にあった (中身は同じ) */
  static hatchOf(type: string, codes: DxfCode[], p: EntityProperties): CadEntity | CadEntity[] | null {
    const isMP = type === "MPOLYGON";
    const lineProps = isMP ? this.extractProps(codes) : null;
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
    const pFlags: number[] = [];
    try { paths = this.readHatchPaths(codes, pFlags); } catch (e) { ParseWarn.skip("DxfReader.readHatchPaths", e); }
    if (paths?.length) { loops.length = 0; for (const l of paths) loops.push(l); }
    // 【追加 0.3435】文字の枠の境界 (92 の 8) は、どこにあっても塗らない (中の文字を見せる)。不透明に塗るようにしたので、穴の中の文字の枠が
    //   1 つおきの規則で塗られて文字が隠れた (ezdxf の hatch_text_box_in_hole.dxf)
    let tb = paths?.length === pFlags.length ? pFlags.flatMap((f, k) => (f & 8 ? [k] : [])) : [];
    // 【追加 0.8203】方式 (75) が外側だけ (1)・無視 (2) のときは、文字の枠の境界を捨てて塗り通す (枠だけのハッチングは描かない)。
    //   AutoCAD の印刷と同じ (omd-test-drawings の textbox-cells: 通常 (0) では普通の境界、外側・無視では無いものとする)。
    //   0.8202 までは方式によらず枠の所を抜き、枠だけのものは塗った
    if (tb.length && !isMP && [1, 2].includes(this.getNum(codes, 75, 0))) {
      const drop = new Set(tb), rest = loops.filter((_, k) => !drop.has(k));
      if (!rest.length) return null;
      loops.length = 0; for (const l of rest) loops.push(l);
      tb = [];
    }
    // 【追加 0.3437】MPOLYGON のずらし (模様の種類 76 の後の 11・21。OCS の 2D のずれ) だけ境界と模様をずらす (ezdxf 開発版 2026-12 の
    //   描き方と同じ。AutoCAD の DXF Reference の HATCH に「For MPolygon, offset vector」。libdxfrw も境界の 11 と区別して読む)。0.3436 までは読まず、ずらした MPOLYGON がずれる前の所に出た (dxf-oss-1212 の E10)
    let mpOff: Point2D | null = null;
    if (isMP) {
      const i76 = codes.findIndex(gc => gc.code === 76);
      const k11 = i76 < 0 ? -1 : codes.findIndex((gc, k) => k > i76 && gc.code === 11);
      if (k11 >= 0) {
        const ox = parseFloat(codes[k11].value), oy = k11 + 1 < codes.length && codes[k11 + 1].code === 21 ? parseFloat(codes[k11 + 1].value) : 0;
        if (Number.isFinite(ox) && Number.isFinite(oy) && (ox !== 0 || oy !== 0)) {
          mpOff = new Point2D(ox, oy);
          for (let k = 0; k < loops.length; k++) loops[k] = loops[k].map(q => new Point2D(q.x + ox, q.y + oy));
        }
      }
    }
    // 【修正 0.209】塗りつぶし (70 の 1 ビット目、または模様の名前が SOLID) は塗りとして描く。0.208 は全部を線のハッチにしていた。
    // 線の向きと間隔は 1 本目の模様の線 (53 = 角度、45・46 = 次の線へのずれ) から取る。0.208 は 53 (角度) を間隔にしていた。
    const hPat = this.getStr(codes, 2, "SOLID");
    const hSolid = (this.getNum(codes, isMP ? 71 : 70, 0) & 1) === 1 || hPat.trim().toUpperCase() === 'SOLID';
    if (isMP) {
      const i76 = codes.findIndex(gc => gc.code === 76), i450 = codes.findIndex(gc => gc.code === 450);
      for (let k = Math.max(i76, 0); k < codes.length && (i450 < 0 || k < i450); k++) {
        const c = codes[k].code;
        if (c === 421) { const v = parseInt(codes[k].value); if (Number.isFinite(v)) { p.color = new CadColor(CadColor.RGB, (v >> 16) & 255, (v >> 8) & 255, v & 255); break; } }
        if (c === 63) { const v = parseInt(codes[k].value); if (v > 0 && v < 256) p.color = CadColor.byIndex(v); }
      }
    }
    let hAng = this.getNum(codes, 52, 0), hSp = NaN;
    const pa = this.getNum(codes, 53, NaN), pdx = this.getNum(codes, 45, NaN), pdy = this.getNum(codes, 46, NaN);
    if (Number.isFinite(pa) && Number.isFinite(pdx) && Number.isFinite(pdy)) {
      const ar = pa * Math.PI / 180;
      const d = Math.abs(-Math.sin(ar) * pdx + Math.cos(ar) * pdy);
      if (d > 0) { hSp = d; hAng = pa; }
    }
    if (!(hSp > 0)) hSp = 3.175 * (this.getNum(codes, 41, 1) || 1);
    // 【追加 0.971】グラデーション (450 = 1) は 1 つ目の色で塗る (【変更 0.4164】グラデーションが描けないとき・白黒の印刷の色) (仕様書の HATCH 450〜470。色は 453 の後の 63・421)。0.970 までは図形の色で塗った
    if (this.getNum(codes, 450, 0) === 1) {
      const i453 = codes.findIndex(gc => gc.code === 453);
      for (let k = i453 + 1; i453 >= 0 && k < codes.length; k++) {
        const c = codes[k].code;
        if (c === 421) { const v = parseInt(codes[k].value); p.color = new CadColor(CadColor.RGB, (v >> 16) & 255, (v >> 8) & 255, v & 255); break; }
        if (c === 63) { const v = parseInt(codes[k].value); if (v > 0 && v < 256) p.color = CadColor.byIndex(v); }
        if (c === 470) break;
      }
    }
    const hatch = new CadHatch(loops, hSolid ? CadHatch.HatchType.SOLID : CadHatch.HatchType.PREDEFINED, hPat, hAng, hSp, p);
    // 【追加 0.4164】グラデーション (450 = 1): 452 1 色・453 色の数 (の後に 463・63・421)・460 向き (rad)・461 ずれ・462 色合い・470 名前。
    //   0.4163 までは 1 つ目の色だけで塗った
    if (this.getNum(codes, 450, 0) === 1) {
      const i450 = codes.findIndex(gc => gc.code === 450), cols: CadColor[] = [];
      let cur: CadColor | null = null, ang = 0, shift = 0, tint = 0.5, one = false, name = '';
      for (let k = i450 + 1; k < codes.length; k++) {
        const c = codes[k].code, v = codes[k].value;
        if (c === 452) one = parseInt(v) === 1;
        else if (c === 463) { if (cur) cols.push(cur); cur = null; }
        else if (c === 63) { const n = parseInt(v); cur = n > 0 && n < 256 ? CadColor.byIndex(n) : cur; }
        else if (c === 421) { const n = parseInt(v); cur = new CadColor(CadColor.RGB, (n >> 16) & 255, (n >> 8) & 255, n & 255); }
        else if (c === 460) ang = parseFloat(v);
        else if (c === 461) shift = parseFloat(v);
        else if (c === 462) tint = parseFloat(v);
        else if (c === 470) { name = v; break; }
      }
      if (cur) cols.push(cur);
      const g = hatchGradient(name, ang, shift, one, tint, cols);
      if (g) hatch.grad = g;
    }
    // 【追加 0.706】ハッチングの方式 (75) と、模様の線の組すべて (78 の後)。0.701 までは方式を読まずにいつも 1 つおきに塗り
    // (内側も塗る指定で穴が開いた)、模様は 1 本目の線の組だけを描いた (0.680 のレビューの DXF ハッチング方式・複数線ハッチング)
    const hs = this.getNum(codes, 75, 0);
    if (hs === 1 || hs === 2) hatch.style = hs;
    // 【追加 0.3435】塗りつぶしは図面どおり不透明に塗り、境界の線は引かない (AutoCAD・ezdxf・dxf-viewer と同じ。透明度 440 は色に入る)。
    //   0.3434 までは 30% の薄さで塗って境界を引き、凡例の色や黒い塗りが薄く、境界の図形を消した図面で無い線が出た (dxf-oss-1212 の I7)
    if (hSolid) hatch.opaque = true;
    if (tb.length && tb.length < loops.length) hatch.textBoxes = tb;
    if (!hSolid) { const pl = DxfReader.hatchPatLines(codes); if (pl.length) hatch.patLines = mpOff ? pl.map(l => ({ ...l, x: l.x + mpOff.x, y: l.y + mpOff.y })) : pl; }
    if (isMP && lineProps) return mpolygonParts(hatch, loops, lineProps).map(e => this.flipByCodes(e, codes));
    return hatch;
  }
  // -------------------------------------------------------------------------------------------------
  declare static _vpBorders: Record<string, CadEntity[]>;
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
  static parsePaperSpaceViewports(codes: DxfCode[]) {
    const res: Record<string, CadViewport[]> = {};
    const borders: Record<string, CadEntity[]> = this._vpBorders = {};
    const addBorder = (name: string, c: DxfCode[], sub: boolean) => { const b = this.viewportBorder(c, sub); if (b) (borders[name] ||= []).push(b); };
    let cBlk: string | null = null,
      isPS = false,
      inHdr = false,
      cType: string | null = null,
      eCodes: DxfCode[] = [],
      seenVp = false;
    for (const gc of codes) {
      if (gc.code === 0 && gc.value.trim() === "BLOCK") {
        if (isPS && cType === "VIEWPORT" && eCodes.length) {
          addBorder(cBlk!, eCodes, seenVp);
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
        isPS = cBlk.toUpperCase().startsWith("*PAPER_SPACE");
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
            addBorder(cBlk!, eCodes, seenVp);
            const vp = this.parseViewportCodes(eCodes, seenVp);
            if (vp) {
              res[cBlk!] = res[cBlk!] || [];
              res[cBlk!].push(vp);
            }
            // 【変更 0.8201】最初の VIEWPORT (用紙全体、捨てる) を読んだら、その後は描かなかったときも 2 つ目以降とする。
            // 0.8200 までは捨てたときに印を立てず、まだ開いたことの無いレイアウトの 69 = 0 のビューポートをみな「用紙全体」として捨てた
            seenVp = true;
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
      addBorder(cBlk!, eCodes, seenVp);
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
      tw = 0,
      st = 1,
      sf = 0;
    // 【追加 0.971】R12 のビューポートは、ビューの値を拡張データ (1001 ACAD・1000 MVIEW) に持つ (R12 の仕様書 Table 23〜25:
    // 1010/1020/1030 ビューの目標点、1010/1020/1030 ビューの向き、1040 ねじれ角・ビューの高さ・中心 X・中心 Y …)。
    // 0.970 までは 2000 以降の 12・17・45・51 だけを見て、R12 の DXF の用紙のビューポートはすべて捨てていた
    let vx = 0, vy = 0, vz = 1, tz = 0;
    let xMview = false, xApp = '', x1010 = 0, x1020 = 0;
    const x1040: number[] = [], frozen: string[] = [];
    let clipH = '';
    for (const gc of codes) {
      if (gc.code === 1001) { xApp = gc.value.trim().toUpperCase(); xMview = false; continue; }
      if (xApp === 'ACAD') {
        if (gc.code === 1000 && gc.value.trim().toUpperCase() === 'MVIEW') { xMview = true; continue; }
        if (xMview) {
          if (gc.code === 1010 && x1040.length === 0 && x1010 === 0 && x1020 === 0) x1010 = parseFloat(gc.value) || 0;
          else if (gc.code === 1020 && x1040.length === 0 && x1020 === 0) x1020 = parseFloat(gc.value) || 0;
          else if (gc.code === 1040 && x1040.length < 4) x1040.push(parseFloat(gc.value));
          else if (gc.code === 1003) frozen.push(gc.value.trim());   // 【追加 0.971】このビューポートで凍結した画層 (R12 の Table 25)
          continue;
        }
      }
      if (gc.code >= 1000) continue;
      if (gc.code === 340) clipH = gc.value.trim().toUpperCase();   // 【追加 0.1179】切り抜きの境界の図形
      else if (gc.code === 331) { const n = this._layerHandles?.get(gc.value.trim().toUpperCase()); if (n) frozen.push(n); }   // 【追加 0.971】凍結した画層
      else if (gc.code === 68) st = parseInt(gc.value);   // 【追加 0.971】0 = 消してある
      else if (gc.code === 90) sf = parseInt(gc.value) || 0;   // 【追加 0.971】0x20000 = 消してある
      else if (gc.code === 69) id = parseInt(gc.value);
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
      else if (gc.code === 16) vx = parseFloat(gc.value) || 0;   // 見る向き (本体の直しに合わせた)
      else if (gc.code === 26) vy = parseFloat(gc.value) || 0;
      else if (gc.code === 36) vz = parseFloat(gc.value) || 0;
      else if (gc.code === 37) tz = parseFloat(gc.value) || 0;
    }
    // 【追加 0.971】R12 の拡張データから (2000 以降の値が無いときだけ)。中心は 12・22 と同じく DCS (目標点からのずれ)
    if (mh <= 0 && xMview && x1040.length >= 4 && x1040.every(Number.isFinite)) {
      tw = x1040[0]; mh = x1040[1]; dcx = x1040[2]; dcy = x1040[3]; tx = x1010; ty = x1020;
    }
    // 【追加 0.971】消してあるビューポート (68 = 0、または 90 の 0x20000「Turns the viewport off」) は描かない (仕様書の VIEWPORT)。
    // 0.970 までは見ずに、消したビューポートの中身も用紙に出した
    // 【変更 0.8201】一度も開いていないレイアウトのビューポートは 69 (番号) も 68 も 0 のまま書かれるが、AutoCAD は描く (omd-test-drawings の
    // tc-sheets・l2-vp-order の印刷)。番号が 0 のときは 68 を見ず、90 の 0x20000 だけで消してあるかを決める。0.8200 までは描かなかった
    if ((st === 0 && id !== 0) || (sf & 0x20000)) return null;
    if (id === 1 || (id === 0 && !isSub) || mh <= 0 || h <= 0 || w <= 0) return null;
    const vp = new CadViewport(id, new Point2D(cx, cy), w, h, new Point2D(dcx + tx, dcy + ty), mh);
    // 【追加 0.706】ビューの傾き。0.701 までは読まず、傾けたビューポートも傾けずに描いた (0.701 のレビューの DXF ビューの傾斜角)
    if (Number.isFinite(tw) && Math.abs(tw % 360) > 1e-9) { vp.twist = tw; vp.target = new Point2D(tx, ty); }
    const tilt = CadViewport.tiltOf(vx, vy, vz, tz);
    if (tilt) { vp.tilt = tilt; vp.target = new Point2D(tx, ty); }
    // 【追加 0.971】このビューポートだけで凍結した画層 (2000 以降は 331 の LAYER のハンドル、R12 は拡張データの 1003 の名前)。0.970 までは読まず、
    // ビューポートごとに隠した画層もすべての窓に出た
    if (frozen.length) vp.frozen = frozen;
    // 【追加 0.1179】多角形のビューポート (90 の 0x10000 が切り抜きの入)。境界の図形は用紙空間を読み終えてから引く (DocumentPostProcessor.viewportClips)
    if ((sf & 0x10000) && clipH && clipH !== '0') vp.clipHandle = clipH;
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
  static buildPaperSpaceLayouts(blocks: Record<string, CadBlock>, vpMap: Record<string, CadViewport[]>, pEnts: CadEntity[], pVps: CadViewport[], sizes: DxfPaperSize[], borders: Record<string, CadEntity[]> = {}) {
    const sMap: Record<string, DxfPaperSize> = {};
    for (const s of sizes)
      if (s.bName) sMap[s.bName.toUpperCase()] = s;
    const res: { tab: number; lay: PaperLayout }[] = [];
    const build = (ents: CadEntity[], vps: CadViewport[], sz: DxfPaperSize | undefined) => {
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
