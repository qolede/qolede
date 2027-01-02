// 【凍結】55e928e の src/cad-engine/dwg-base.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { GeoDataReader } from './geodata';   // 【追加 0.1183】
import { SortEnts } from '../../../../src/cad-engine/common/sortents';   // 【追加 0.1184】
import { XClip } from '../../../../src/cad-engine/common/xclip';
import { xclipPolygon } from '../xclip-poly-ts';   // 【変更 0.11004】本体から消したので凍結した写し
import type { SortTable } from '../../../../src/cad-engine/common/sortents';
import type { CadActiveView, CadGeoData } from '../../../../src/cad-engine/common/model';
import { FormatError } from '../../../../src/common/errors';   // 【追加 0.995】
import { expandWidePolyline, hasWidth } from '../../../../src/cad-engine/common/wide-polyline';
import type { WideVertex } from '../../../../src/cad-engine/common/wide-polyline';
import { CAD_ACIS_BYTES, CAD_EXPAND_DOC_ENTITIES, CAD_PROXY_GFX_BYTES, DWG_ITEM_COUNT, DWG_LAYER_ENTRIES, DWG_POLY_POINTS } from '../../../../src/common/limits';   // 【変更 0.516】上限は台帳から
import { CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadEllipse, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, EntityProperties, ParseProgress, ParseWarn, Point2D } from '../../../../src/cad-engine/common/model';
import type { CadEntity, SxfRaster } from '../../../../src/cad-engine/common/model';
import { DwgBitReader } from './dwg-bits';
import { mpolygonParts, readDwgHatch, readDwgMPolygon } from './dwg-hatch';
import type { MPolygonTail } from './dwg-hatch';
import { DwgHelpers } from './dwg-helpers';
import type { DwgHeaderVars } from './dwg-helpers';   // 【追加 0.1212】
import { readDwgAppInfo, readDwgSummaryInfo } from './dwg-info';   // 【追加 0.1215】
import type { DwgFileInfo } from './dwg-info';
import { fromFitPointsRef } from '../spline-fit-ts';   // 【変更 0.11111】凍結した通過点の当てはめ
import { ttfFamily } from '../../../../src/cad-engine/common/text-font';   // 【追加 0.4062】
import { readDwgCmc, readDwgDimStyleSizes, readDwgEmbeddedMtext, readDwgMLeader, skipDwgEmbeddedMtextTail } from './dwg-annot';   // 【追加 0.973】
import type { DwgMLeader } from './dwg-annot';
import { CadWipeout, CadXline } from '../../../../src/cad-engine/common/model';   // 【追加 0.973】
import { buildArcText, buildShapeMark, buildMesh, dstyleOverrides, leaderArrow, buildMLeader, buildOleFrame, buildTolerance, buildUnderlay, mtextBackground, mtextColumnsOf, obliqueDeg } from '../annot-ts';   // 【追加 0.973】DXF (0.971) と共通の組み立て
import { buildMline, mlineFlagsFromDwg } from '../mline-ts';   // 【追加 0.4161】多重線スタイル
import type { MlineElement, MlineStyle, MlineVertex } from '../mline-ts';
import { propsWith } from '../../../../src/cad-engine/common/dim-build';
import { proxyGraphicsEntities } from './proxy-graphics';   // 【追加 0.1086】代理図形
import { acisWireframe, parseAcis, parseSab } from '../../../../src/cad-engine/common/acis';   // 【追加 0.1089】3D のソリッドの形 (ACIS)
// 【追加 0.319】型。ハンドルの参照 (readHandle の結果)
export interface DwgHandleRef { code: number; offset: bigint; }
/** オブジェクトを読むリーダーと、型・大きさ (getObjectReaderAndType の結果) */
/** 【追加 0.1561】createObjCtx (R2007・R2010) が返すもの。R2010 は handleReader・selfH を持ち、start・ds を持たない */
export interface DwgObjCtx {
  reader: DwgBitReader; stringReader: DwgBitReader | null; handleReader?: DwgBitReader; type: number;
  start?: number; ds?: number; selfH?: bigint;
  eed?: { code: number; value: string }[] | null;   // 【追加 0.8205】R2010 からの読み手が控えた拡張データ (MTEXT だけ)
}
export interface DwgObjInfo {
  reader: DwgBitReader; type: number; dsAlreadyConsumed: boolean; selfHandleAndEedConsumed: boolean;
  stringReader: DwgBitReader | null; handleReader: DwgBitReader | null; start: number; ds: number; selfH?: bigint;
  eed?: { code: number; value: string }[] | null;   // 【追加 0.8205】
}
/** 【追加 0.580】図形の共通の見出しを読んだ結果 (版の違いは _openEntity の中で吸収する) */
export interface DwgEntityHead {
  info: DwgObjInfo; r: DwgBitReader; sr: DwgBitReader | null; type: number; selfH: bigint;
  mode: number; reac: number; xDicMissing: boolean; col: number; rgb: number | null; hasBook: boolean;
  ltF: number; plF: number; matF: number; shF: number; vis: number; lw: number; noLinks: boolean; byLayerLt: boolean;
  invis?: number;   // 【追加 0.953】
  ltScale?: number;   // 【追加 0.970】図形の線種の尺度 (DXF の 48)
  tr?: number | null;   // 【追加 0.1182】透明度 (色の BL)
  owner?: bigint;     // 【追加 0.973】所有者 (種類 0 のとき。ブロックの中の図形)
  gfx?: Uint8Array | null;   // 【追加 0.1086】代理図形 (proxy graphics) のバイト列。描けない独自の図形はこれで描く
}
/** 【追加 0.580】図形の本体を読むときに、ハンドル部で要るものを控える */
interface DwgPending {
  kind: 'insert' | 'minsert' | 'poly2d' | 'poly3d' | 'pface' | 'mesh' | 'image' | 'wide' | 'tolerance' | 'mleader' | 'mpolygon' | 'viewport' | 'leader' | 'mtextbg' | 'underlay' | 'mline';
  fill?: CadColor | null;   // 【追加 0.1171】MPOLYGON の塗りの色 (null なら図形の色)
  frozenCount?: number; vpStatus?: number;   // 【追加 0.1179】VIEWPORT: このビューポートで凍結した画層の数・状態のフラグ
  clip?: number[][];   // 【追加 0.1180】IMAGE: 切り抜きの輪 (図面の座標)
  clipPx?: number[][]; show?: boolean; inverted?: boolean;   // 【追加 0.4162】IMAGE: 切り抜きの輪 (画素の座標)・画像を見せる印
  leader?: { pts: Point2D[]; spline: boolean; arrow: boolean; asz: number; hook?: Point2D | null };   // 【変更 0.8204】hook: 引っかけ線の向き (単位の X の向きの ±、無ければ null)   // 【追加 0.1211】LEADER (矢印の大きさは寸法スタイルから。R13・R14 は図形が持つ)
  mline?: { verts: MlineVertex[]; n: number; flags: number };   // 【追加 0.4161】MLINE (スタイルはハンドル部)
  ul?: { type: string; ins: number[]; sx: number; sy: number; rot: number; clip: number[][]; off?: boolean };   // 【追加 0.1225】下敷き
  bg?: { flags: number; scale: number; fill: CadColor | null };   // 【追加 0.1222】MTEXT の背景
  tol?: { text: string; ins: number[]; xdir: number[]; height: number; gap: number };   // 【追加 0.973】TOLERANCE
  ml?: DwgMLeader;   // 【追加 0.973】MULTILEADER
  table?: boolean;   // 【追加 0.973】ACAD_TABLE (挿入は平行移動だけ)
  wide?: WideVertex[];   // 【追加 0.616】幅のある LWPOLYLINE の頂点
  hasAttribs?: boolean; owned?: number; closed?: boolean; m?: number; n?: number; flags?: number;
  cols?: number; rows?: number; dx?: number; dy?: number;
  dsw?: number; dew?: number;   // 【追加 0.953】2D ポリラインの既定の幅
  segDash?: boolean;   // 【追加 0.2841】2D ポリラインに線種の生成 (PLINEGEN) が無い
  ex?: number[]; ez?: number; uPx?: number[]; vPx?: number[]; size?: number[]; ins?: number[];
}
/** 【追加 0.580】クラス番号 (500 以降) の図形のうち、読むものの内部の番号 */
// 【追加 0.973】ARC_DIMENSION 1003・MULTILEADER 1004・ACAD_TABLE 1005 (固定の番号の無いクラスの図形)
// 【追加 0.1171】MPOLYGON 1006 (AutoCAD Map などの多角形。0.1170 までは描かなかった)
// 【追加 0.1214】MESH 1011・HELIX 1012
// 【追加 0.1225】PDFUNDERLAY 1007・DWFUNDERLAY 1008・DGNUNDERLAY 1009 (下敷き)
const CLASS_TYPE: Record<string, number> = { LWPOLYLINE: 77, LWPLINE: 77, HATCH: 78, LAYOUT: 82, IMAGE: 1001, WIPEOUT: 1002, ARC_DIMENSION: 1003, MULTILEADER: 1004, ACAD_TABLE: 1005, MPOLYGON: 1006, PDFUNDERLAY: 1007, DWFUNDERLAY: 1008, DGNUNDERLAY: 1009, MESH: 1011, HELIX: 1012, LARGE_RADIAL_DIMENSION: 1013, ARCALIGNEDTEXT: 1014, POSITIONMARKER: 1015 };   // 【追加 0.4146】1015 地理位置の印   // 【追加 0.4143】1014 円弧に沿う文字   // 【追加 0.4142】1013 折り曲げ半径寸法
/** LAYOUT から読んだシートの名前・タブ順・用紙 */
export interface DwgLayoutInfo { name: string; tab: number; paperW: number; paperH: number; plotRot: number; units: number; margins: number[]; }
// =================================================================================================
// ====== DWG の版に共通の処理 ======
// =================================================================================================
/** 【追加 0.1634】図形の本体の読み手 (BaseDwgParser._ent…) の戻り値。_pend を置いたときは属性 (EntityProperties) */
type DwgEntityBody = CadEntity | CadViewport | CadEntity[] | EntityProperties | null;
/** 【追加 0.1634】仮の属性 (層・色・線種・太さは後で _entityTail が付け直す)。0.1633 までは parseEntityBody の中の P0 */
const entityP0 = () => EntityProperties.of("0", "#000", "CONTINUOUS", 0.25);
/** 【追加 0.3771】図形の中の SAT (版 1) の隠し方を戻す表 (0x21〜0x7E は 0x9F から引く、タブは空白、ほかはそのまま) */
const SAT_UNHIDE = Uint8Array.from({ length: 256 }, (_, c) => c > 0x20 && c < 0x7f ? 0x9f - c : c === 9 ? 32 : c);

// DWG の版ごとの読み取りが共有する元: オブジェクトの位置の表から図形・画層・ブロック・スタイルなどのオブジェクトを読み、図形のモデル (model) にする
export class BaseDwgParser {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare objectMap: any;
  declare isR2013: any;
  declare objectsData: any;
  declare layerCtrl: any;
  declare insertHasAttribs: any;
  declare insertOwnedObjectCount: any;
  declare _layerNameCache: any;
  declare _lineTypeNameCache: any;
  declare _blockHeaderNameCache: any;
  declare _textFonts: Record<string, string> | undefined;   // 【追加 0.4062】文字スタイルの名前 (大文字) → TrueType の書体名
  declare _mtextLinks: Map<string, { width: number; defH: number }> | undefined;   // 【追加 0.8205】続きの段の MTEXT のハンドル → 段の幅・高さ
  declare _textStyleCache: Map<bigint, { name: string; vertical: boolean; wf?: number; obl?: number }> | undefined;   // 【変更 0.8205】幅係数・斜体の角度 (度) も
  declare ver: number;   // 【追加 0.580】版の番号の下 2 桁 (AC1012 = 12、AC1014 = 14、AC1015 = 15、AC1018 = 18、AC1021 = 21、AC1024 = 24、AC1027 = 27、AC1032 = 32)
  declare classMap: Map<number, number> | undefined;
  declare xclipHandles: bigint[];   // 【追加 0.1185】ブロックの切り抜き (SPATIAL_FILTER) のハンドル
  declare sortHandles: bigint[];   // 【追加 0.1184】描く順の表 (SORTENTSTABLE) のハンドル
  declare wipeoutVarsHandle: bigint | undefined;   // 【追加 0.1341】WIPEOUT の枠の表示 (WIPEOUTVARIABLES) のハンドル
  declare geoHandle: bigint | undefined;   // 【追加 0.1183】地理的位置 (GEODATA) のハンドル
  declare classNames: Map<number, string> | undefined;   // 【追加 0.647】クラス番号 → DXF 名   // 【追加 0.580】クラス番号 → 内部の番号
  _attribDepth = 0;   // 【追加 0.760】属性 (ATTRIB) を読んでいる最中の入れ子の深さ
  declare _next: bigint;   // 【追加 0.580】R13〜2000 で、直前に読んだ図形の次の図形
  _prev = 0n;   // 【追加 0.5661】R13〜2000 で、直前に読んだ図形の前の図形 (鎖が切れたとき後ろからたどる)
  declare _pend: DwgPending | null;
  declare _rasters: SxfRaster[] | undefined;   // 【追加 0.4162】画像 (IMAGE) の本体を探す一覧
  declare _dimStyleCache: Map<bigint, { scale: number; txt: number; gap: number; asz: number; ldrBlk: string | null } | null> | undefined;   // 【追加 0.973】
  declare ltypeHandles: bigint[];    // 【追加 0.580】scanObjectTypes が集める
  declare layoutHandles: bigint[];   // 【追加 0.580】
  declare xrecordHandles: bigint[];   // 【追加 0.4612】XRECORD (型 79)。図面のプロパティ (DWGPROPS COOKIE) を探す
  declare vportHandles: bigint[];   // 【追加 0.4402】ビューポートの表 (VPORT、型 65) の項目
  declare blockCtrl: bigint;
  /** 【追加 0.1512】読み飛ばしの記録に出す名前 (Dwg2004Parser など)。R2004・R2007・R2010 で共通にした parseBlocks・parseModelSpaceEntities が使う */
  declare parserName: string;
  // 【削除 0.1633】psBlockHandles (用紙空間ブロックのハンドル)。控えるだけで読む所が無かった (finishDocument の使わない引数だった)。用紙空間は psBlockKeyByHandle で見る
  declare psBlockKeyByHandle: Map<bigint, string>;   // 用紙空間ブロックの「ハンドル → blocks{} のキー」
  acdsSolids: Map<bigint, Uint8Array> | null = null;   // 【追加 0.1090】R2013 以降の立体の形 (ハンドル → SAB)
  declare infoSections?: { summary?: Uint8Array; app?: Uint8Array };   // 【追加 0.1215】区画 AcDb:SummaryInfo・AcDb:AppInfo (R2004 から)
  declare headerVars?: DwgHeaderVars | null;   // 【追加 0.970】ヘッダーの変数 (【変更 0.1212】点の形・属性の表示・寸法・単位まで)
  declare maintRelease: number;      // 【追加 0.580】ファイルの先頭の保守版の番号 (AcDb:Classes の並びに影響する)
  declare textDecoder: TextDecoder | null;   // 【追加 0.580】文字コードの解読器 (オブジェクトごとに作らない)
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1561】版ごとの読み手が持つもの。0.1560 までは宣言が無く、(this as any) で呼んでいた
  /** ファイルの頭と区画を読み、objectMap などを埋める (Dwg2000Parser・Dwg2004Parser・Dwg2007Parser・Dwg2010Parser) */
  readFileHeader(): void { throw new Error((this.parserName || 'BaseDwgParser') + ' は readFileHeader を持っていません'); }
  /** 位置 offset のオブジェクトを読むリーダー (種類・大きさはまだ読んでいない)。R13〜R2000・R2004 */
  createObjReader?(offset: number): DwgBitReader;
  /** 位置 offset のオブジェクトの種類・大きさ (R2010 は自己ハンドル・EED まで) を読んだ所。R2007・R2010 */
  createObjCtx?(offset: number): DwgObjCtx;
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1561】図面を読む流れ。0.1560 までは R13〜R2000・R2004・R2007・R2010 の 4 つの読み手が同じ parse() をそれぞれ持ち、
  // 描く順 (0.1184)・ブロックの切り抜き (0.1185)・WIPEOUT の枠 (0.1341) を足すたびに 4 か所を直していた。
  // 版で違うのは readFileHeader・parseBlocks・parseModelSpaceEntities の中身だけ。図面のプロパティ (withFileInfo) は
  // R2004 からの区画なので、R2000 までは infoSections が無く何もしない (0.1560 までの R2000 は呼んでいなかった。結果は同じ)
  parse() {
    this.readFileHeader();
    ParseProgress.report(0.1);   // 【追加 0.3961】大きな DWG の待ちの表示に、おおまかな段階の割合を出す (区画を戻す・部分図・図形)
    const blocks = this.parseBlocks();
    ParseProgress.report(0.4);
    let entities = this.parseModelSpaceEntities();
    if (!entities.length) entities = this._salvageModelSpace();   // 【追加 0.8481】モデル空間の一覧が壊れていれば、オブジェクトの表から拾う
    ParseProgress.report(0.9);
    const drawOrder = this.applySortents(entities, blocks);   // 【追加 0.1184】描く順
    this.applyXclips(entities, blocks);   // 【追加 0.1185】ブロックの切り抜き
    this.applyWipeoutFrame(entities, blocks);   // 【追加 0.1341】WIPEOUT の枠 (WIPEOUTVARIABLES)
    // 【変更 0.134】第 3 引数はこれまで常に空の Map だった。LAYOUT から読んだシート名・タブ順をここで渡す。
    return this.withFileInfo(this.attachGeoData(DwgHelpers.finishDocument(entities, blocks,
      this.parseLayoutInfos(this.psBlockKeyByHandle),
      this.parseLayers(), DwgHelpers.applyLtScale(this.parseLineTypes(), this.headerVars?.ltScale), this.headerVars), drawOrder));   // 【変更 0.1215】図面のプロパティを付ける   // 【変更 0.1212】ヘッダーの変数も渡す   // 【変更 0.970】全体の線種の尺度
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】バージョンごとに異なるオブジェクト読み取り手段を統一する
  // 共通ヘルパー。Dwg2004Parserのthis.createObjReader(offset)はDwgBitReaderを
  // 返すのみでtype/ds(dataSizeBits)とも未読。Dwg2007/2010Parserの
  // this.createObjCtx(offset)は内部で既にtype+dsの両方を読み進めてしまう
  // (エンティティ解析フローの都合上)。この違いをdsAlreadyConsumedで
  // 呼び出し側に伝え、二重読み取りによるビット位置ずれを防ぐ。
  getObjectReaderAndType(offset: number): DwgObjInfo {
    if (this.createObjReader) {
      const r = this.createObjReader(offset);   // 【変更 0.294】派生クラス (Dwg2000Parser・Dwg2004Parser) が持つ   // 【変更 0.1561】型を宣言した (0.1560 までは any で呼んでいた)
      // 【v0.91】ハンドルセクションへジャンプできるよう、type を読む前の
      // ビット位置(objectDataStart 相当)を控えておく。
      const start0 = r.position();
      return {
        reader: r,
        type: this._canonType(r.readBS()),
        dsAlreadyConsumed: false,
        selfHandleAndEedConsumed: false,
        stringReader: null,
        handleReader: null,
        start: start0,
        ds: 0
      };
    }
    const ctx = this.createObjCtx!(offset);   // 【変更 0.294】派生クラス (Dwg2007/2010Parser) が持つ (createObjReader が無ければ必ずある)
    // 【重大バグ修正】Dwg2010ParserのcreateObjCtxは、type+dsだけでなく
    // selfHandle(自己ハンドル)とEED(拡張エンティティデータ)のスキップまで
    // 内部で既に消費している(2007版はtype+dsのみ)。この違いを区別しないと、
    // 呼び出し側がselfHandle/EEDを二重に読んでビット位置がずれ、EOF例外に
    // なる(実データ: visualization_-_conference_room.dwg等のR2010ファイルで
    // 全てのブロック名が解決できなかった原因)。
    // 【変更 0.1512】0.1511 まではクラスの名前 (constructor.name === 'Dwg2010Parser') で見分けていた。名前は縮めると変わるので、
    // R2010 の createObjCtx だけが返す自己ハンドル (selfH) の有無で見分ける
    const isR2010 = 'selfH' in ctx;
    return {
      reader: ctx.reader,
      type: this._canonType(ctx.type),
      dsAlreadyConsumed: true,
      selfHandleAndEedConsumed: isR2010,
      stringReader: ctx.stringReader,
      // 【v0.91】R2010 はハンドルセクションが本体とは別のリーダー
      // (handleReader)になっている。R2007 は本体リーダーを start+ds へ
      // 移動して読む。両者の違いをここで吸収する。
      handleReader: ctx.handleReader || null,
      start: ctx.start as number,   // R2010 の createObjCtx は返さない (undefined のまま。0.1560 までと同じ)
      ds: ctx.ds as number,
      selfH: ctx.selfH,
      eed: ctx.eed
    };
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】クラス番号の図形を、固定の番号と同じ読み方に寄せる。R2000 までの LWPOLYLINE・HATCH はクラス番号で書かれる
  _canonType(t: number) {
    if (t < 500 || !this.classMap) return t;
    const c = this.classMap.get(t);
    return c === undefined ? t : c;
  }
  // 【追加 0.580】表のオブジェクトの共通の見出し (0.579 までは同じ処理が 6 か所にあった)。
  // R13・R14 は自己ハンドルの後に大きさ (RL) があり、R2004 より前は外部辞書の有無のビットが無い (いつも持つ)
  _objHead(info: DwgObjInfo) {
    const r = info.reader;
    if (!info.dsAlreadyConsumed && this.ver >= 15) info.ds = r.readRL();
    if (!info.selfHandleAndEedConsumed) {
      r.readHandle();
      let eed = r.readBS();
      while (eed > 0) {
        r.readHandle();
        r.skip(eed * 8);
        eed = r.readBS();
      }
    }
    if (this.ver <= 14) info.ds = r.readRL();
    const numReactors = r.readBL();
    const xDicMissing = this.ver >= 18 ? r.readBit() : false;
    if (this.ver >= 27) r.readBit();   // has_ds_data
    return { numReactors, xDicMissing };
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1223】色見本の色 (DBCOLOR、LibreDWG の dwg.spec の DBCOLOR = CMC 1 つ) の RGB。CMC は R2004 から BS 索引・BL RGB の順。
   * RGB の印 (上の 8 ビットが 0xC2) が無い・読めないときは null。同じハンドルは 1 度だけ読む */
  declare _dbColors: Map<bigint, number | null> | undefined;
  _dbColorRgb(h: bigint): number | null {
    const m = (this._dbColors ||= new Map());
    if (m.has(h)) return m.get(h)!;
    let rgb: number | null = null;
    try {
      if (h && this.objectMap.has(h) && this.ver >= 18) {
        const info = this.getObjectReaderAndType(this.objectMap.get(h));
        if ((this.classNames?.get(info.type)) === 'DBCOLOR') {
          this._objHead(info);
          info.reader.readBS();
          const v = info.reader.readBL() >>> 0;
          if ((v >>> 24) === 0xC2) rgb = v & 0xFFFFFF;
        }
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.dbColor", e); }
    m.set(h, rgb);
    return rgb;
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】名前文字列を読む共通ヘルパー。R2004以前はT型(本体リーダーから
  // readText())、R2007以降はTU型(本体リーダーとは別の文字列ストリームから
  // readTU())という違いを吸収する。以前はr.readText()に固定していたため、
  // R2007/2010では本体リーダーの境界を超えてEOF例外になり、ブロック名等が
  // 常に解決できなかった(実データ: blocks_and_tables系ファイルで確認)。
  readNameString(r: DwgBitReader, stringReader: DwgBitReader | null): string {
    return stringReader ? stringReader.readTU() : r.readText();
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】ハンドルからレイヤー名を解決する(mathacad Dwg2004/2007/2010Parser の
  // resolveLayerName() 相当)。以前はこのロジックが無く、全エンティティのレイヤー名が
  // 強制的に"0"になっていた。呼び出し元(各バージョンパーサー)はthis.objectMapを持つ前提。
  resolveLayerName(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return "0";
    // 【性能バグ修正】以前はキャッシュが無く、同じハンドルに対して呼ばれる
    // 度にゼロからビット単位の解析をやり直していた。大量のエンティティが
    // 同じレイヤーを共有する実ファイル(landscape_plan.dwg等)では、本来
    // O(一意なレイヤー数)で済むはずの処理がO(エンティティ数)回の重い
    // 再解析になっており、大きなファイルで極端に遅くなる(ハングのように
    // 見える)原因になっていた。mathacad Java版のparsedObjectsキャッシュに
    // 相当するものを追加する。
    this._layerNameCache = this._layerNameCache || new Map();
    if (this._layerNameCache.has(handle)) return this._layerNameCache.get(handle);
    let result = "0";
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(handle));
      const { reader: r, type, stringReader } = info;
      if (type === 51) { // LAYERオブジェクトである場合のみ
        this._objHead(info);
        const name = this.readNameString(r, stringReader);
        result = name || "0";
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.resolveLayerName", e); }
    this._layerNameCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.91 重大バグ修正】DWG の LAYER オブジェクトから「名前」しか読み取って
  // いなかった。色・表示/非表示・凍結・印刷可否・線種・線幅は一切取り込まれず、
  // CadDocument には常に {"0": defaultLayer()} だけが登録されていた。
  // DWG のエンティティは既定で色も線幅も ByLayer なので、この結果
  //   ・レイヤーで色分けされた図面が全部同じ色(ACI 7)で描かれる
  //   ・レイヤーごとの線幅・線種が一切効かない
  //   ・非表示/凍結レイヤーがそのまま描画されてしまう
  //   ・v0.90 で追加したレイヤー表示/非表示 UI に実際のレイヤー色が出ない
  // という症状になっていた。mathacad の Dwg2004/2007/2010Parser にある
  // parseLayers() / parseLayerObject() を、バージョン差を吸収しつつ
  // BaseDwgParser 側へ 1 つにまとめて移植する。
  parseLayers() {
    const layers: Record<string, CadLayer> = {};
    const ctrl = this.layerCtrl;
    if (ctrl && this.objectMap.has(ctrl)) {
      try {
        const info = this.getObjectReaderAndType(this.objectMap.get(ctrl));
        const r = info.reader;
        const { numReactors, xDicMissing } = this._objHead(info);
        const numEntries = r.readBL();
        const hr = this.handleSectionReader(info);
        hr.readHandle(); // parent
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        // 【安全策】壊れたファイルでは numEntries が巨大値になりうるので上限を設ける
        const n = Math.max(0, Math.min(numEntries, DWG_LAYER_ENTRIES));
        for (let i = 0; i < n; i++) {
          const h = DwgHelpers.resolveHandle(hr.readHandle(), ctrl);
          const lay = this.parseLayerObject(h);
          if (lay) layers[lay.name] = lay;
        }
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLayers", e); }
    }
    if (!layers["0"]) layers["0"] = CadLayer.defaultLayer();
    return layers;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.134】LAYOUT オブジェクト (型 0x52 = 82) からシートの名前と
  // 並び順 (タブ順) を読む。返すのは 用紙空間ブロックのキー → {name, tab}。
  //
  // 0.133 でシートを取りこぼさなくなったが、並び順は blocks{} に入った順
  // (= BLOCK_CONTROL のハンドル列の順) のままで、同じ図面を DXF で開いた
  // ときと逆になっていた (pumping_station は DWG が [断面図, 平面図]、
  // DXF が [平面図, 断面図])。並び順は LAYOUT の「タブ順 (グループ 71)」が
  // 持っているので、そこから取る。シート名 (グループ 1) も同じ場所にあり、
  // 0.132 で入れた切替 UI がそのまま名前を出せるようになる。
  //
  // LAYOUT のデータ部の並び (ODA 仕様。R2004 以降):
  //   AcDbPlotSettings … ページ設定名(1) / プリンタ構成(2) / フラグ(70) /
  //     余白 4 つ(40..43) / 用紙幅(44) / 用紙高さ(45) / 用紙サイズ名(4) /
  //     プロット原点(46,47) / 用紙単位(72) / 回転(73) / 種別(74) /
  //     ウィンドウ最小(48,49) / 最大(140,141) / 実寸(142) / 図面単位(143) /
  //     スタイルシート(7) / 尺度種別(75) / 尺度(147) /
  //     用紙イメージ原点(148,149) / シェード出力 3 つ(76,77,78)
  //   AcDbLayout … シート名(1) / タブ順(71) / …
  // R2007 以降は文字列だけが別ストリームにあるので、本体側は文字列を
  // 読まずに進み、最後に文字列ストリームから 5 個目 (= シート名) を取る。
  //
  // 用紙幅・高さ・回転もこの並びの途中で取れるが、今は使っていない
  // (現状は外接矩形からの推測値 inferPaperSize を使っており、実測値へ
  //  差し替えると描画結果が変わるため、別の版で扱う)。
  parseLayoutInfos(psBlockKeyByHandle: Map<bigint, string>) {
    const res = new Map<string, DwgLayoutInfo>();
    if (!psBlockKeyByHandle || psBlockKeyByHandle.size === 0) return res;
    if (!this.objectMap || !this.objectsData) return res;
    // 【変更 0.580】LAYOUT の一覧は scanObjectTypes が作ってある (全オブジェクトをもう 1 度開かない)
    for (const h of this.layoutHandles || []) {
      const off = this.objectMap.get(h);
      let info;
      try {
        info = this.getObjectReaderAndType(off);
      } catch { continue; }
      if (!info || info.type !== 82) continue; // LAYOUT 以外は見ない
      try {
        const r = info.reader,
          S = info.stringReader;
        const { numReactors, xDicMissing } = this._objHead(info);
        // R2007 以降は文字列が別ストリームなので本体側では読まない
        const T = () => {
          if (!S) r.readText();
        };
        // --- AcDbPlotSettings (印刷の設定) ---
        T(); // ページ設定名 (1)
        T(); // プリンタ / 構成ファイル (2)
        r.readBS(); // プロット設定フラグ (70)
        const mLeft = r.readBD(),
          mBottom = r.readBD(),
          mRight = r.readBD(),
          mTop = r.readBD(); // 余白 (40,41,42,43)
        const pW = r.readBD(),
          pH = r.readBD(); // 用紙幅 (44) / 用紙高さ (45)
        T(); // 用紙サイズ名 (4)
        r.readBD();
        r.readBD(); // プロット原点 (46,47)
        const pUnits = r.readBS(); // 用紙単位 (72) 0=inch / 1=mm / 2=pixel
        const pRot = r.readBS(); // プロット回転 (73)
        r.readBS(); // プロット種別 (74)
        r.readBD();
        r.readBD(); // ウィンドウ最小 (48,49)
        r.readBD();
        r.readBD(); // ウィンドウ最大 (140,141)
        // 【修正 0.634】R13〜R2000 は窓の後ろに、出力するビューの名前 (6) を文字で持つ (R2004 からはハンドルで持つ)。
        // 0.633 までは読まず、以降の値が 1 つずつずれてファイルの終わりに達していた (data file sample の R14・R2000 の 16 件)
        if (this.ver < 18) T();
        r.readBD();
        r.readBD(); // 実寸 (142) / 図面単位 (143)
        T(); // 現在のスタイルシート (7)
        r.readBS(); // 尺度種別 (75)
        r.readBD(); // 尺度 (147)
        r.readBD();
        r.readBD(); // 用紙イメージ原点 (148,149)
        if (this.ver >= 18) {   // 【変更 0.580】シェード出力は R2004 から
          r.readBS();
          r.readBS();
          r.readBS(); // シェード出力 (76,77,78)
        }
        // --- AcDbLayout (レイアウト) ---
        let name;
        if (S) {
          // 文字列ストリームの 5 個目がシート名
          let s = "";
          for (let i = 0; i < 5; i++) s = S.readTU();
          name = s;
        } else {
          name = r.readText();
        }
        const tab = r.readBL(); // タブ順 (71)
        // --- ハンドル部から、このレイアウトが使う用紙空間ブロックを引く ---
        const hr = this.handleSectionReader(info);
        hr.readHandle(); // 所有者 (ACAD_LAYOUT 辞書)
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        // 用紙空間ブロックの手前に入るハンドルの数は版によって違う
        // (実測: R2004 は 1 つ、R2007 以降は 2 つ)。数を決め打ちせず、
        // 解析済みの用紙空間ブロックのハンドルと一致するものを前から探す。
        // 版が増えても壊れないうえ、取り違えも起きない。
        // モデル空間の LAYOUT (「Model」タブ) は用紙空間ブロックを持たず、
        // ハンドル列も短いので、途中で終端に当たる。これは異常ではないので
        // 読み飛ばし件数には数えず、静かに打ち切る。
        let key: string | null = null;
        for (let i = 0; i < 6 && key === null; i++) {
          let bh;
          try { bh = DwgHelpers.resolveHandle(hr.readHandle(), h); } catch { break; }
          const k = bh ? psBlockKeyByHandle.get(bh) : undefined;
          if (k !== undefined) key = k;
        }
        if (key === null) continue;
        // 同じブロックを指すレイアウトが 2 つあることは無いはずだが、
        // あった場合は先に見つけたほうを残す (後勝ちで上書きしない)。
        if (!res.has(key)) res.set(key, {
          name: name || "",
          tab: tab,
          // 【追加 0.135】用紙の実寸 (mm) と余白 (mm)、プロット回転。
          // 用紙単位 (72) が inch でも 44/45 は mm で入っている
          // (実測: ANSI A = 8.5×11 inch のシートが 215.9×279.4)。
          paperW: pW,
          paperH: pH,
          plotRot: pRot,
          units: pUnits,
          margins: [mLeft, mBottom, mRight, mTop]
        });
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLayoutInfos", e); }
    }
    return res;
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.91】ハンドルセクションを読むリーダーを返す。R2010 は独立した
  // handleReader、R2004/R2007 は本体リーダーを start+ds へ移動したもの。
  handleSectionReader(info: DwgObjInfo) {
    if (info.handleReader) return info.handleReader;
    // 【追加 0.1223】R13〜R2007 (R2004 も) はハンドルがデータのすぐ後に続く。データの長さ (ds) がオブジェクトの終わりまで届いてハンドルの入る
    // 余地が無いときは、ds が誤っているので今の位置 (データを読み終えた所) から読む。LibreCAD (libdxfrw 2.0) の書き出す R2000・R2004・R2007 の
    // 表の制御オブジェクト (BLOCK_CONTROL・LAYER_CONTROL など) がこの形で、0.1222 まではモデル空間の見出しを引けず図形が 1 つも
    // 出なかった (LibreDWG は読める)。呼ぶのはデータを読み終えた所から
    // R2007 は文字列の流れの印 (1 ビット) がデータの終わりにあるので、それを読み飛ばしてから (文字列を持つオブジェクトは ds が正しい)
    if (info.ds > 0 && info.start + info.ds + 8 > info.reader.endBit && (this.ver <= 18 || (this.ver === 21 && !info.stringReader))) {
      if (this.ver === 21) info.reader.readBit();
      return info.reader;
    }
    info.reader.positionSet(info.start + info.ds);
    return info.reader;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1512】R2004・R2007・R2010 以降のブロックの表 (BLOCK_CONTROL) とブロックの見出し (BLOCK_HEADER) の読み。
  // 0.1511 までは Dwg2004Parser・Dwg2007Parser・Dwg2010Parser がそれぞれ parseBlocks・parseModelSpaceEntities を持ち、ほぼ同じ 6 つの
  // 処理だった (同じ直しを 3 か所に入れてきた)。版の違いは getObjectReaderAndType・_objHead・handleSectionReader で吸収する。
  // 読む順と、壊れたときに止まる所は 0.1511 と同じ (見本 661 個の DWG で読み取りの結果が同じことを確かめた)。R2000 までは Dwg2000Parser が持つ
  // (【変更 0.1671】_openBlockControl は R2000 の readControlEntries も使う)
  /** BLOCK_CONTROL を開き、ハンドル部の親・反応・外部辞書を読み終えた所のリーダーと、ブロックの数を返す */
  _openBlockControl() {
    const info = this.getObjectReaderAndType(this.objectMap.get(this.blockCtrl));
    const { numReactors, xDicMissing } = this._objHead(info);
    const nEnt = info.reader.readBL();
    // 【変更 0.1223】ds の誤った制御オブジェクトは読み終えた所から (handleSectionReader)
    const hr = this.handleSectionReader(info);
    hr.readHandle();
    for (let i = 0; i < numReactors; i++) hr.readHandle();
    if (!xDicMissing) hr.readHandle();
    return { hr, nEnt };
  }
  /** ブロックの見出しを読み、名前・基点・持っている図形のハンドルを返す。ブロックの見出しでない・*Model_Space は null。
   *  model は *MODEL_SPACE を読むとき (種類と名前を確かめない。外部参照でも図形の数を読む。0.1511 までと同じ) */
  _readBlockHeader(h: bigint, model: boolean): { rawBName: string; basePt: number[]; oHdrs: bigint[] } | null {
    const info = this.getObjectReaderAndType(this.objectMap.get(h));
    if (!model && info.type !== 49) return null;
    const r = info.reader, sr = info.stringReader, r2004 = this.ver <= 18;
    const { numReactors, xDicMissing } = this._objHead(info);
    // 名前は R2004 まで本体の T、R2007 からは文字列の流れの TU (R2007 以降のモデル空間は名前を読まない)
    const rawBName = r2004 ? r.readText() : model ? '' : sr ? sr.readTU() : '';
    if (!model && rawBName.startsWith('*Model_Space')) return null;
    // 【修正 0.1087】所有の数 (BL) は、外部参照でも上書きの外部参照でもないブロックだけが持つ (ezdwg 0.22 の CHANGELOG の失敗の型)。
    // 0.1086 までは外部参照のブロックでも読み、そこから後ろ (基点など) がずれていた。R2007 からは外部参照の番号 (BS) が無い
    r.readBit();   // 64 の旗
    if (r2004) r.readBS();   // 外部参照の番号 + 1 (R2004 まで)
    const f = [r.readBit(), r.readBit(), r.readBit(), r.readBit(), r.readBit(), r.readBit()];   // 依存・無名・属性・外部参照・上書き・読み込み済み
    const xref = !model && !!(f[3] || f[4]);
    const oCnt = xref ? 0 : r.readBL();
    const basePt = r.read3BD();
    if (r2004) {
      const xrefPath = r.readText();
      if (xref) ParseWarn.xref(rawBName, xrefPath);   // 【追加 0.1087】外部参照は中身が無い。読み込みの記録に出す
      let c = 0, b;
      do { b = r.readUnsignedByte(); c++; } while (c < 100 && b !== 0);
    } else if (xref) {   // 【追加 0.1087】ファイル名は文字列の流れで名前の次
      let xrefPath = '';
      try { xrefPath = sr ? sr.readTU() : ''; } catch { xrefPath = ''; }
      ParseWarn.xref(rawBName, xrefPath);
    }
    // ハンドル部: R2010 からは別の流れ、R2007 までは本体のデータの終わり (start + ds)
    let hr = info.handleReader;
    if (!hr) { r.positionSet(info.start + info.ds); hr = r; }
    hr.readHandle();
    for (let i = 0; i < numReactors; i++) hr.readHandle();
    if (!xDicMissing) hr.readHandle();
    hr.readHandle();
    hr.readHandle();
    const oHdrs: bigint[] = [];
    for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(hr.readHandle(), h));
    return { rawBName, basePt, oHdrs };
  }
  /** 図形のハンドルを読んで ents に足す。同じハンドルは 2 度読まず、図形の数が上限 (room 個まで) を超えたら止める。
   *  【追加 0.760】同じハンドルを何度も並べた細工 (所有ハンドル列) で、同じ図形を読み直して図形が際限なく増えた (0.802 のレビューの C4) */
  _collectOwned(ents: CadEntity[], oHdrs: bigint[], room: number) {
    const seenEh = new Set<bigint>();
    for (const eh of oHdrs) {
      if (seenEh.has(eh) || ents.length > room) continue;
      seenEh.add(eh);
      BaseDwgParser.collectEntity(ents, this.parseEntity(eh));
    }
  }
  /** R2004 から: ブロックの定義を読む。用紙空間のブロックは psBlockKeyByHandle に控える */
  parseBlocks() {
    const blocks: Record<string, CadBlock> = {};
    if (!this.blockCtrl) return blocks;
    try {
      const { hr, nEnt } = this._openBlockControl();
      const hdrs: bigint[] = [];
      for (let i = 0; i < nEnt; i++) hdrs.push(DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl));
      // 【追加 0.133】末尾は *MODEL_SPACE, *PAPER_SPACE の順
      hr.readHandle();   // *MODEL_SPACE (読み進めるだけ。図形は下のブロックの並びから読む)
      const psH = DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl);
      DwgHelpers.appendPaperSpaceHandle(hdrs, psH);   // 末尾の *PAPER_SPACE も読む
      // 【修正 0.858】ブロック見出し 1 つずつを try で囲む (1 つ壊れても後ろのブロックを読む。0.802 のレビューの C13)。
      // 【修正 0.948】同じブロック見出しを何度も並べた細工を除き、図形の数の上限はブロックごとではなく全部のブロックの合計で見る
      // (0802 のレビューの C4 の残り。0.946 までは *Paper_Space を 4,095 回並べると、同じ図形の写しが 4,096 組できた)
      const seenHdr = new Set<bigint>();
      let blockEnts = 0;
      for (const h of hdrs) try {
        if (seenHdr.has(h)) continue;
        seenHdr.add(h);
        if (!this.objectMap.has(h)) continue;   // 無効/存在しないハンドルはスキップ
        const b = this._readBlockHeader(h, false);
        if (!b) continue;
        // 【重大バグ修正】readBlockHeaderName と同じ一意化をしないと、CadInsert.blockName() (一意化済み) と blocks{} のキーが食い違い、
        // ブロック参照が見つからなくなる (DwgHelpers.uniquifyAnonymousBlockName の注釈)
        const bName = DwgHelpers.uniquifyAnonymousBlockName(b.rawBName, h);
        const ents: CadEntity[] = [];
        this._collectOwned(ents, b.oHdrs, CAD_EXPAND_DOC_ENTITIES - blockEnts);
        // 【変更 0.133】同名の *Paper_Space が複数あるので、入れる直前にキーを一意化する (ふつうのブロックは後勝ちの上書き)
        const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
        blocks[bKey] = new CadBlock(bKey, new Point2D(b.basePt[0], b.basePt[1]), ents);
        blockEnts += ents.length;
        // 【追加 0.134】用紙空間だけ「ハンドル → blocks{} のキー」を控える (LAYOUT のシート名・タブ順と結び付ける)
        if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
      } catch (e) { ParseWarn.skip(this.parserName + ".parseBlocks (ブロック 1 つ)", e); }
    } catch (e) { ParseWarn.skip(this.parserName + ".parseBlocks", e); }
    return blocks;
  }
  /**
   * 【追加 0.8481】モデル空間の図形が 1 つも読めなかったとき (モデル空間のブロックの記録・図形の鎖が壊れている)、オブジェクトの表のすべてを見て、
   * 描ける種類で「モデル空間の図形」の印 (共通の頭の entmode = 2) の付いたものを拾う。0.8471 までは、壊れたページ 1 つ・壊れた記録 1 つで
   * モデル空間への道が切れると、図形が残っていても「表示できる図形がありません」だった (DWG の 20〜40 バイトを壊して確かめた)。
   * 本当に空の図面では何も拾わないので結果は同じ。並びは表の順 (元の描く順と違うことがある) なので、そう知らせる
   */
  _salvageModelSpace(): CadEntity[] {
    const ents: CadEntity[] = [];
    if (!this.objectsData || !this.objectMap) return ents;
    for (const [h, off] of this.objectMap.entries()) {
      if (ents.length >= CAD_EXPAND_DOC_ENTITIES) break;
      if (!(off >= 0 && off < this.objectsData.length)) continue;
      try {
        if (!BaseDwgParser.DRAWN.has(this.getObjectReaderAndType(off).type)) continue;
        if (this._openEntity(off).mode !== 2) continue;
      } catch { continue; }
      try { BaseDwgParser.collectEntity(ents, this.parseEntity(h)); } catch (e) { ParseWarn.skip((this.parserName || 'BaseDwgParser') + '._salvageModelSpace', e); }
    }
    if (ents.length) ParseWarn.skip((this.parserName || 'BaseDwgParser') + '.parseModelSpaceEntities', new FormatError('モデル空間の図形の一覧が壊れているため、オブジェクトの表から図形を ' + ents.length + ' 個拾って描きました (描く順は元と違うことがあります)'));
    return ents;
  }
  /** R2004 から: モデル空間の図形を読む */
  parseModelSpaceEntities() {
    const ents: CadEntity[] = [];
    if (!this.blockCtrl) return ents;
    try {
      const { hr, nEnt } = this._openBlockControl();
      for (let i = 0; i < nEnt; i++) hr.readHandle();
      const msH = DwgHelpers.resolveHandle(hr.readHandle(), this.blockCtrl);
      const b = this._readBlockHeader(msH, true)!;
      this._collectOwned(ents, b.oHdrs, CAD_EXPAND_DOC_ENTITIES);
    } catch (e) { ParseWarn.skip(this.parserName + ".parseModelSpaceEntities", e); }
    return ents;
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.91】LAYER(オブジェクト型 51)を 1 件解析して CadLayer を返す。
  // ビットフィールド flag0 の並び(ODA 仕様):
  //   bit0 = 凍結 / bit1 = 非表示 / bit2 = 新しいビューポートで凍結 / bit3 = ロック
  //   bit4=plotflag / bit5-9=線幅インデックス
  parseLayerObject(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return null;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(handle));
      if (info.type !== 51) return null; // LAYER 以外は無視する
      const r = info.reader;
      const { numReactors, xDicMissing } = this._objHead(info);
      const entryName = this.readNameString(r, info.stringReader);
      if (!entryName) return null;
      r.readBit(); // 64bit フラグ
      // R2004 以前のみ xrefindex_plus1(BS)が存在する。R2007 以降は無い。
      if (!info.dsAlreadyConsumed) r.readBS();
      r.readBit(); // xDep (外部参照から来た)
      // 【追加 0.580】R13・R14 は 4 つのビットで持ち、線幅と印刷の有無が無い
      let frozen, on, plotflag = true, linewt = 29;
      if (this.ver <= 14) {
        frozen = r.readBit();
        on = !r.readBit();   // 立っていると OFF (R14 の見本の DXF と比べて確かめた)
        r.readBit();
        r.readBit();
      } else {
        const flag0 = r.readBS();
        frozen = (flag0 & 1) !== 0;
        on = (flag0 & 2) === 0; // bit1 が立っていると OFF
        plotflag = (flag0 & 16) !== 0;
        linewt = (flag0 >> 5) & 0x1F;
      }
      // 色。【変更 0.580】R2004 以降の CMC は、番号 BS (いつも 0)・値 BL (上の 1 バイトが種類)・RC。
      // 0.579 は BS を 2 つ読んで値の下 2 バイトを番号として使っていたので、実 RGB の画層の色が別の色になった。
      // R2000 までは番号の BS だけで、負の番号は非表示の印
      let layerColor: CadColor | null = null;
      let colorIndex;
      if (this.ver >= 18) {
        r.readBS();
        const cv = r.readBL();
        colorIndex = cv & 0xFF;
        if (((cv >>> 24) & 0xFF) === 0xC2) layerColor = new CadColor(CadColor.RGB, (cv >> 16) & 255, (cv >> 8) & 255, cv & 255);
      } else {
        const raw = r.readCMC();
        if (raw < 0) on = false;
        colorIndex = Math.abs(raw);
      }
      if (colorIndex === 0) colorIndex = 7;
      const upper = entryName.toUpperCase();
      // DEFPOINTS は AutoCAD の慣例で「表示はするが印刷しない」レイヤー
      const plottable = plotflag && upper !== "DEFPOINTS" &&
        upper !== "_LAYERNAMEFORDYNAMICCONSTRAINT";
      const lwMm = DwgHelpers.dwgLineWeightToMm(linewt);
      // 線種はハンドルセクション側にある。外部参照/プロットスタイル/
      // マテリアル(R2007+)などが先に並ぶため、LTYPE(型 52)に解決できる
      // 最初のハンドルを採用する(mathacad と同じく最大 5 個試す)。
      let layerLineType = "";
      try {
        const hr = this.handleSectionReader(info);
        hr.readHandle(); // parent
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        for (let i = 0; i < 5; i++) {
          const resolved = DwgHelpers.resolveHandle(hr.readHandle(), handle);
          const ltName = this.resolveLineTypeName(resolved);
          if (ltName) {
            layerLineType = ltName;
            break;
          }
        }
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLayerObject", e); }
      const layer = new CadLayer(entryName, layerColor || CadColor.byIndex(colorIndex),
        on && !frozen, plottable, layerLineType, lwMm);
      if (frozen) layer.frozen = true;
      return layer;
    } catch {
      return null;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】ハンドルから線種名を解決する(mathacad resolveLineTypeName() 相当)。
  // 以前はこのロジックが無く、全エンティティの線種が強制的に"CONTINUOUS"になっていた。
  resolveLineTypeName(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return "";
    // 【性能バグ修正】上記resolveLayerNameと同じ理由でキャッシュを追加
    this._lineTypeNameCache = this._lineTypeNameCache || new Map();
    if (this._lineTypeNameCache.has(handle)) return this._lineTypeNameCache.get(handle);
    let result = "";
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(handle));
      const { reader: r, type, stringReader } = info;
      if (type === 57) { // LTYPEオブジェクトである場合のみ。【バグ修正 0.580】LTYPE は 57 (52 は STYLE_CONTROL)。0.579 は線種の名前が 1 つも引けていなかった
        this._objHead(info);
        result = this.readNameString(r, stringReader);
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.resolveLineTypeName", e); }
    this._lineTypeNameCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1215】図面のプロパティ (AcDb:SummaryInfo) と保存したアプリ (AcDb:AppInfo) を読み、図面に付ける (属性の欄に出す)。
  // 読めなくても図面はそのまま
  // 【変更 0.4612】R2000 までは区画が無いので、DXF (0.4611) と同じく XRECORD「DWGPROPS COOKIE」とヘッダー (編集時間・ハイパーリンクの基準) から出す。
  // R2004 からも区画に無い値だけ足す
  withFileInfo<T extends object>(doc: T): T {
    const s = this.infoSections;
    try {
      const info: DwgFileInfo = {};
      if (s?.summary) readDwgSummaryInfo(s.summary, this.ver, this.textDecoder || null, info);
      if (s?.app) readDwgAppInfo(s.app, this.ver, this.textDecoder || null, info);
      try { this._readDwgProps(info); } catch (e) { ParseWarn.skip("BaseDwgParser.dwgProps", e); }
      const hv = this.headerVars;
      if (info.editDays === undefined && hv?.tdInDwg) info.editDays = hv.tdInDwg;
      if (!info.hyperlinkBase && hv?.hyperlinkBase) info.hyperlinkBase = hv.hyperlinkBase;
      if (Object.keys(info).length) (doc as { _dwgInfo?: DwgFileInfo })._dwgInfo = info;
    } catch (e) { ParseWarn.skip("BaseDwgParser.fileInfo", e); }
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4612】XRECORD「DWGPROPS COOKIE」(R14〜R2000 の図面のプロパティ。DXF と同じ 2〜9・300〜309・40〜42) を読み、info に無い値だけ足す。
   * 並びは LibreDWG (GPLv3 以降、Copyright (C) Free Software Foundation, Inc.) の dwg.spec の XRECORD と dwg_decode_xdata:
   * 共通の見出しの後に 中身のバイト数 BL、そのあと 番号 RS と値の繰り返し。文字は R2004 まで 長さ RS・文字コード RC・バイト列、
   * R2007 から 長さ RS・UTF-16LE。知らない番号に出会ったらそこでやめる
   */
  _readDwgProps(info: DwgFileInfo) {
    const hs = this.xrecordHandles;
    if (!hs || !hs.length || !this.objectsData) return;
    const uni = this.ver >= 21;
    const dec = this.textDecoder || new TextDecoder('windows-1252');
    for (const h of hs) {
      const off = this.objectMap.get(h);
      if (off === undefined || off < 0 || off >= this.objectsData.length) continue;
      const got: [number, string | number][] = [];
      try {
        const oi = this.getObjectReaderAndType(off);
        if (oi.type !== 79 && !(oi.type >= 500 && this.classNames?.get(oi.type) === 'XRECORD')) continue;
        this._objHead(oi);
        const r = oi.reader;
        const n = r.readBL();
        if (!(n > 0)) continue;
        const end = r.position() + n * 8;
        for (let k = 0; r.position() + 16 <= end; k++) {
          if (k === 1 && !(got.length === 1 && got[0][0] === 1 && String(got[0][1]).trim() === 'DWGPROPS COOKIE')) break;   // ほかの XRECORD は 1 つ目で見切る
          const code = r.readRS();
          if ((code >= 0 && code <= 9) || (code >= 300 && code <= 309) || code === 999 || (code >= 1000 && code <= 1009)) {
            const len = r.readUnsignedRS();
            let v: string;
            if (uni) v = new TextDecoder('utf-16le').decode(r.readByteRun(len * 2));
            else { r.readUnsignedByte(); v = dec.decode(r.readByteRun(len)); }
            got.push([code, v.replace(/\0+$/, '')]);
          } else if (code >= 10 && code <= 18) { r.readRD(); r.readRD(); r.readRD(); }
          else if (code >= 40 && code <= 59) got.push([code, r.readRD()]);
          else if ((code >= 60 && code <= 79) || (code >= 170 && code <= 179)) r.readRS();
          else if (code >= 90 && code <= 99) r.readRL();
          else if (code >= 280 && code <= 299) r.readUnsignedByte();
          else break;
        }
      } catch {
        if (!got.length) continue;   // 途中で読めなくなっても、読めた所までは使う
      }
      if (!got.length || got[0][0] !== 1 || String(got[0][1]).trim() !== 'DWGPROPS COOKIE') continue;
      BaseDwgParser.applyDwgProps(got.slice(1), info);
      return;
    }
  }
  /** 【追加 0.4612】DWGPROPS COOKIE の番号と値を info に入れる (info に有る値はそのまま) */
  static applyDwgProps(items: [number, string | number][], info: DwgFileInfo) {
    const keys: Record<number, keyof DwgFileInfo> = { 2: 'title', 3: 'subject', 4: 'author', 6: 'comments', 7: 'keywords', 8: 'lastSavedBy', 9: 'revision' };
    const rec = info as Record<string, unknown>;
    let custom: [string, string][] | undefined;
    for (const [code, value] of items) {
      const k = keys[code];
      if (k && typeof value === 'string') { const v = value.trim(); if (v && rec[k] === undefined) rec[k] = v; }
      else if (code >= 300 && code <= 309 && typeof value === 'string') {
        const eq = value.indexOf('=');
        if (eq > 0 && value.slice(eq + 1).trim()) (custom ||= []).push([value.slice(0, eq).trim(), value.slice(eq + 1).trim()]);
      } else if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        if (code === 40 && info.editDays === undefined) info.editDays = value;
        else if (code === 41 && info.created === undefined) info.created = value;
        else if (code === 42 && info.updated === undefined) info.updated = value;
      }
    }
    if (custom && !info.custom) info.custom = custom;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1213】文字スタイル (STYLE、型 53) の名前と縦書きの印。DXF は 0.971 から 70 の 4 で縦書きにしている。
  // 並びは LibreDWG の dwg.spec (GPLv3+、Copyright (C) Free Software Foundation, Inc.) の STYLE と COMMON_TABLE_FLAGS:
  // 名前、R2004 までは 64 の印 B・外部参照の番号 BS・外部参照に依る B (R2007 からは BS だけ)、そのあと 形 B・縦書き B
  resolveTextStyle(handle: bigint) {
    const none: { name: string; vertical: boolean; wf?: number; obl?: number } = { name: "", vertical: false };
    if (!handle || !this.objectMap.has(handle)) return none;
    this._textStyleCache = this._textStyleCache || new Map();
    const hit = this._textStyleCache.get(handle);
    if (hit) return hit;
    let result = none;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(handle));
      if (info.type === 53) {
        const r = info.reader;
        this._objHead(info);
        const name = this.readNameString(r, info.stringReader);
        if (this.ver <= 18) { r.readBit(); r.readBS(); r.readBit(); } else r.readBS();
        r.readBit();   // 形 (シェイプ) の印
        const vertical = !!r.readBit();
        result = { name: name || "", vertical };
        // 【追加 0.4062】書体のファイル名 (高さ・幅係数・斜体の角度 BD・文字の向き RC・前の高さ BD の後の T)。TrueType の書体なら覚え、図面に付ける
        // 【追加 0.8205】幅係数と斜体の角度 (ラジアン) も覚え、MTEXT に使う (DXF の 0.3434 と同じ)
        try {
          r.readBD();
          const wf = r.readBD(), obl = r.readBD() * 180 / Math.PI;
          if (wf > 0 && wf < 100) result.wf = wf;
          if (Number.isFinite(obl) && Math.abs(obl) < 85) result.obl = obl;
          r.readUnsignedByte(); r.readBD();
          const fam = ttfFamily(this.readNameString(r, info.stringReader));
          if (fam && name) (this._textFonts ||= {})[name.toUpperCase()] = fam;
        } catch (e) { ParseWarn.skip("BaseDwgParser.textFont", e); }
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.resolveTextStyle", e); }
    this._textStyleCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】ハンドルからブロックヘッダー(BLOCK_HEADER)の名前を解決する
  // (mathacad readBlockHeaderName() 相当)。CadInsert/CadDimensionのブロック名解決に必須。
  // 以前はこのロジックが無く、CadInsertのブロック名が常に空文字列だったため、
  // ブロック定義と一切マッチせず、ブロック参照による図形が全く描画されなかった。
  readBlockHeaderName(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return null;
    // 【性能バグ修正】上記resolveLayerNameと同じ理由でキャッシュを追加。
    // 同じブロックが多数回参照される実ファイル(blocks_and_tables系で
    // 同一の"Column"ブロックが100件以上参照される等)で特に効果が大きい。
    this._blockHeaderNameCache = this._blockHeaderNameCache || new Map();
    if (this._blockHeaderNameCache.has(handle)) return this._blockHeaderNameCache.get(handle);
    let result = null;
    try {
      // 【重大バグ修正】上記resolveLayerNameと同じ理由(dsAlreadyConsumed +
      // selfHandleAndEedConsumed)で修正。実データ(blocks_and_tables系・
      // visualization_-_conference_room.dwg等)で、この問題により
      // CadInsertのブロック名が空文字列・文字化け・途中切れ・EOF例外の
      // いずれかになっていたことを確認した。
      const info = this.getObjectReaderAndType(this.objectMap.get(handle));
      const { reader: r, type, stringReader } = info;
      if (type === 49) { // BLOCK_HEADERオブジェクトである場合のみ
        this._objHead(info);
        result = this.readNameString(r, stringReader);
        // 【重大バグ修正】DWG形式の既知の仕様として、無名ブロック("*U"等の
        // アスタリスク始まりの名前)は複数の異なるブロック間で生の名前が
        // 重複しうる(Java版のコメント「*D uniquification」が示唆する既知の
        // 問題)。実データ(3D_Gas_station.dwg)で、多数の異なる無名ブロックが
        // 全て"*U"という同一名に衝突し、blocks{}辞書内で後勝ちの上書きが
        // 発生していた。結果、本来別々のはずの多数のCadInsertが全て同じ
        // (誤った)ブロック定義を参照し、局所ジオメトリが挿入位置ごとに
        // 異なる変換をかけられて「1点から放射状に広がる」視覚的破損を
        // 引き起こしていた。parseBlocks()側も同じヘルパーを使うことで
        // blocks{}辞書とCadInsert.blockName()の両方に一貫して反映させる。
        result = DwgHelpers.uniquifyAnonymousBlockName(result, handle);
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.readBlockHeaderName", e); }
    this._blockHeaderNameCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】図形の共通の見出しを読む。0.579 までは Dwg2004/2007/2010Parser がそれぞれ持っていた処理を 1 つにし、
  // R13・R14・R2000 の並びも足した。版ごとの違い (ODA 仕様書 20.4.1。R13 は ezdwg の CHANGELOG の注意書きでも確かめた):
  //   大きさ RL … R2000 以降は型の直後、R13・R14 は代理図形の後。  外部辞書の有無 … R2004 から
  //   画層が ByLayer の線種か (B) … R13・R14 だけ。  前後のリンクの省略 (B) … R2000 まで
  //   色 … R2004 から ENC、その前は BS。  線種・印刷スタイルのフラグ … R2000 から。  線幅 … R2000 から
  _openEntity(off: number): DwgEntityHead {
    const info = this.getObjectReaderAndType(off);
    const r = info.reader, v = this.ver;
    if (!info.dsAlreadyConsumed && v >= 15) info.ds = r.readRL();
    let selfH: bigint;
    if (info.selfHandleAndEedConsumed) selfH = info.selfH as bigint;
    else {
      selfH = DwgHelpers.resolveHandle(r.readHandle(), 0n);
      info.eed = DwgHelpers.readEed(r, v, info.type === 44 || info.type === 45);   // 【変更 0.8205】MTEXT の拡張データ (段組み) は控える
    }
    // 【バグ修正 0.580】R2010 以降の代理図形の大きさは BLL (0.579 は RL で読み、代理図形を持つ図形が落ちていた)
    // 【変更 0.1086】代理図形を読み捨てずに控える (上限より大きいもの・ファイルに残りが足りないものは今までどおり飛ばす)
    let gfx: Uint8Array | null = null;
    if (r.readBit()) {
      const gSize = v >= 24 ? r.readBLL() : r.readRL();
      if (gSize >= 8 && gSize <= CAD_PROXY_GFX_BYTES && r.position() + gSize * 8 <= r.endBit) {
        gfx = new Uint8Array(gSize);
        for (let i = 0; i < gSize; i++) gfx[i] = r.readUnsignedByte();
      } else r.skip(gSize * 8);
    }
    if (v <= 14) info.ds = r.readRL();
    const mode = r.readBB(), reac = r.readBL();
    const xDicMissing = v >= 18 ? r.readBit() : false;
    if (v >= 27) r.readBit();   // has_ds_data
    const byLayerLt = v <= 14 ? r.readBit() : false;
    const noLinks = v <= 15 ? r.readBit() : true;
    const col = v >= 18 ? r.readENC() : r.readBS() & 0x1FF;
    const rgb = v >= 18 ? r.lastRgb : null, hasBook = v >= 18 ? r.lastHasBook : false;
    const tr = v >= 18 ? r.lastTransp : null;   // 【追加 0.1182】透明度
    // 【変更 0.970】図形の線種の尺度 (仕様書 20.4.1 の Ltype scale、DXF の 48)。0.969 までは読み捨て、DXF (0.952 から) と違って
    // 尺度を変えた破線が既定の細かさで出た
    const ltScale = r.readBD();
    const ltF = v >= 15 ? r.readBB() : 0, plF = v >= 15 ? r.readBB() : 0;
    const matF = v >= 21 ? r.readBB() : 0, shF = v >= 21 ? r.readUnsignedByte() : 0;
    let vis = 0;
    if (v >= 24) vis = (r.readBit() ? 1 : 0) + (r.readBit() ? 1 : 0) + (r.readBit() ? 1 : 0);
    const invis = r.readBS();   // 非表示 (1 のビットが立てば表示しない)
    const lw = v >= 15 ? r.readUnsignedByte() : 29;
    return { info, r, sr: info.stringReader, type: info.type, selfH, mode, reac, xDicMissing, col, rgb, hasBook, ltF, plF, matF, shF, vis, lw, noLinks, byLayerLt, invis, ltScale, gfx, tr };
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】共通のハンドルを読み、画層の名前と線種の名前を返す。hr は続きを読むリーダー。
  // R13〜R2000 は同じブロックの図形が前後のリンクでつながっているので、次の図形を this._next に控える
  _commonHandles(o: DwgEntityHead) {
    const hr = this.handleSectionReader(o.info), v = this.ver;
    if (o.mode === 0) o.owner = DwgHelpers.resolveHandle(hr.readHandle(), o.selfH);   // 所有者 (【変更 0.973】属性の定義の描き方に使う)
    for (let i = 0; i < o.reac; i++) hr.readHandle();
    if (!o.xDicMissing) hr.readHandle();
    let layerRef = null, ltRef = null;
    if (v <= 14) {
      layerRef = hr.readHandle();
      if (!o.byLayerLt) ltRef = hr.readHandle();
    }
    if (v <= 15) {
      this._next = o.selfH + 1n;   // リンクが省略されているときは、次のハンドルが次の図形
      this._prev = o.selfH - 1n;
      if (!o.noLinks) {
        this._prev = DwgHelpers.resolveHandle(hr.readHandle(), o.selfH);   // 前
        this._next = DwgHelpers.resolveHandle(hr.readHandle(), o.selfH);
      }
    }
    if (o.hasBook) {   // 【追加 0.580】色見本
      // 【追加 0.1223】色見本の色 (DBCOLOR) の RGB で描く。0.1222 までは読み捨て、0x4000 の図形は索引の色 (多くは ByLayer) で出た
      const bh = DwgHelpers.resolveHandle(hr.readHandle(), o.selfH);
      if (o.rgb === null) { const rgb = this._dbColorRgb(bh); if (rgb !== null) o.rgb = rgb; }
    }
    if (v >= 15) {
      layerRef = hr.readHandle();
      if (o.ltF === 3) ltRef = hr.readHandle();
      if (o.matF === 3) hr.readHandle();
      // 【変更 0.970】影の参照は材質の次・印刷スタイルの前 (仕様書 20.4.2 は影の参照を書いていない。実物の読み取りで知られた並び)。
      // 0.969 までは印刷スタイルの後ろに読んでいて、両方を持つ図形では後ろのハンドル (ブロック・寸法のスタイルなど) を取り違えた
      if (v >= 21 && o.shF === 3) hr.readHandle();
      if (o.plF === 3) hr.readHandle();
      for (let i = 0; i < o.vis; i++) hr.readHandle();
    }
    const layerName = this.resolveLayerName(DwgHelpers.resolveHandle(layerRef!, o.selfH));
    // 【変更 0.580】線種のフラグ: 0 = ByLayer、1 = ByBlock、2 = Continuous、3 = 線種を参照。
    // 0.579 は 1・2 も ByLayer と同じに扱っていて、実線を指定した図形が破線の画層で破線になった
    let lineTypeName = "";
    if (ltRef) lineTypeName = this.resolveLineTypeName(DwgHelpers.resolveHandle(ltRef, o.selfH));
    else if (o.ltF === 1) lineTypeName = "BYBLOCK";
    else if (o.ltF === 2) lineTypeName = "CONTINUOUS";
    return { hr, layerName, lineTypeName };
  }
  // -------------------------------------------------------------------------------------------------
  // 図形 1 つを読む。【変更 0.580】0.579 までは 3 つのパーサがそれぞれ持っていた。ポリラインのメッシュや属性付きのブロックのように
  // 1 つのオブジェクトから複数の図形が出るので、配列を返すことがある。呼ぶ側は collectEntity で受ける
  // 【追加 0.1150】図形・頂点のオブジェクトの位置は、1 つのハンドルだけのもの。ふつうの図面ではハンドルごとに位置が違う。
  // 0.1149 までは、違うハンドルが同じ位置を指す細工 (ハンドルの区画の差分を 0 にするだけで作れる) で、点の多い同じ図形を
  // ハンドルの数だけ読み直し、図形の合計の上限 (200 万) に届くまで「ハンドルの数 × 点の数」の手間とメモリーを使った。
  // 2 つ目からのハンドルは読まずに数え、読み込みの記録に 1 度だけ出す。同じハンドルを読み直すのは今までどおり (鎖と頂点など)
  _offOwner: Map<number, bigint> | null = null;
  _sameOffSkipped = 0;
  // オブジェクトの位置を最初に読んだハンドルを控え、別のハンドルが同じ位置を指していたら読まない (false。上の注釈)
  _claimOffset(h: bigint): boolean {
    const off = this.objectMap.get(h);
    if (!this._offOwner) this._offOwner = new Map();
    const owner = this._offOwner.get(off);
    if (owner === undefined) { this._offOwner.set(off, h); return true; }
    if (owner === h) return true;
    if (this._sameOffSkipped++ === 0) ParseWarn.skip('BaseDwgParser.parseEntity', new Error('違うハンドルが同じオブジェクトの位置を指している。2 つ目からは読まない'));
    return false;
  }
  // ハンドル h の図形を読む。描けない図形は代理の図形か件数だけ数え、読めなければ null
  parseEntity(h: bigint): CadEntity | CadEntity[] | null {
    this._next = 0n;
    if (!this.objectMap.has(h)) return null;
    if (!this._claimOffset(h)) return null;   // 【追加 0.1150】
    let o: DwgEntityHead | null = null;
    try {
      o = this._openEntity(this.objectMap.get(h));
      // 【追加 0.1086】描き方を知らない図形 (Civil 3D の AECC_*・Architecture の AEC_*・ACAD_PROXY_ENTITY など) は、代理図形があればそれで描く
      if (!BaseDwgParser.DRAWN.has(o.type) && o.gfx) {
        // 代理図形が空の立体・面 (PLANESURFACE など) は、下で形 (ACIS) の辺を描く (DXF と同じ)
        const solidClass = o.type >= 500 && BaseDwgParser.SOLID_CLASS.test((this.classNames?.get(o.type)) || '');
        const prox = this._proxyEntity(o);
        if (prox || !solidClass) return prox;
        o = this._openEntity(this.objectMap.get(h));   // 代理図形の読みで位置が進むので開き直す
      }
      if (!BaseDwgParser.DRAWN.has(o.type)) {
        // 【追加 0.647】3D のソリッド・サーフェス・メッシュは描かないので、件数だけ控えて「図形がありません」の理由に使う
        if (o.type === 37 || o.type === 38 || o.type === 39 || (o.type >= 500 && BaseDwgParser.SOLID_CLASS.test((this.classNames?.get(o.type)) || ''))) {
          // 【追加 0.1089】形の中身 (ACIS) があれば、辺を上から見た線で描く。描けなければ今までどおり数えるだけ
          const solid = this._modelerEntity(o);
          if (solid) return solid;
          ParseWarn.solids++;
        }
        if (this.ver >= 18) return null;
      }
      const dataPos = o.r.position();
      const { hr, layerName, lineTypeName } = this._commonHandles(o);
      const hPos = hr.position();
      // 【追加 0.953】「表示しない」の印 (DXF の 60 = 1) の付いた図形は描かない (DXF は 0.698 から)。動的ブロックの表示の切り替えでは、
      // 隠した状態の図形がこの印で残るので、0.952 までは全部の状態が重なって出た (0.952 のレビュー G-3)。
      // 次の図形への参照 (_next) は _commonHandles が控えているので、鎖はそのままたどれる。ビューポート (34) は別の意味で使うので除く
      if (((o.invis || 0) & 1) && o.type !== 34) return null;
      o.r.positionSet(dataPos);
      this._pend = null;
      const ent = this.parseEntityBody(o);
      if (!ent) return null;
      const pend = this._pend as DwgPending | null;
      const next = this._next;
      hr.positionSet(hPos);
      const out = this._entityTail(o, ent as CadEntity | CadViewport | EntityProperties, pend, hr, layerName, lineTypeName);
      this._next = next;
      return out;
    } catch {
      // 【追加 0.1086】描き方を知っている図形でも、読めなかったときは代理図形があればそれで描く (MULTILEADER・表などは AutoCAD が代理図形も書く)
      if (o?.gfx) { try { return this._proxyEntity(o); } catch (e2) { ParseWarn.skip('BaseDwgParser.proxy', e2); } }
      return null;
    }
  }
  // 【追加 0.1561】図形の共通の欄 (画層・色・線種・太さ・線種の尺度・透明度) から作った属性。0.1560 までは 9 か所で
  // 「空のポリラインを作って属性を付け、属性だけを取り出す」を書いていた (中身は同じ)。base は空のポリラインに最初に持たせる属性
  _propsOf(o: DwgEntityHead, layerName: string, lineTypeName: string, base: EntityProperties | null = null): EntityProperties {
    const blank = new CadPolyline([], false, base as EntityProperties);   // 属性はすぐ setEntityProps が付け直す
    return DwgHelpers.setEntityProps(blank, o.selfH, layerName, o.col, lineTypeName, o.lw, o.rgb, o.ltScale, o.tr).properties();
  }
  // 【追加 0.1086】代理図形で描く。画層・色・線種・太さは図形の共通の欄から (代理図形の中で色・太さを変えることがある)
  _proxyEntity(o: DwgEntityHead): CadEntity[] | null {
    const { layerName, lineTypeName } = this._commonHandles(o);
    if ((o.invis || 0) & 1) return null;
    const base = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
    const out = proxyGraphicsEntities(o.gfx!, base, { decoder: this.textDecoder, ver: this.ver });
    if (out) ParseWarn.proxies++;
    return out;
  }
  // 【追加 0.1089】REGION・3DSOLID・BODY・サーフェスの形の中身 (ACIS) を読んで辺を描く。null なら描けなかった。
  // 【変更 0.1090】R2013 以降は形の中身がデータの保管庫 (AcDs) にあり、図形には無い。保管庫に図形のハンドルがあればそれを使う
  _modelerEntity(o: DwgEntityHead): CadEntity[] | null {
    const r = o.r, dataPos = r.position();
    const stored = this.ver >= 27 && this.acdsSolids ? this.acdsSolids.get(o.selfH) : undefined;
    let out: CadEntity[] | null = null;
    try {
      const { layerName, lineTypeName } = this._commonHandles(o);
      if ((o.invis || 0) & 1) return [];
      r.positionSet(dataPos);
      const doc = stored ? parseSab(stored) : this._inlineAcis(o);
      if (!doc) return null;
      const base = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
      out = acisWireframe(doc, base);
    } catch (e) {
      ParseWarn.skip('BaseDwgParser.acis', e);
      return null;
    }
    return out?.length ? out : null;
  }
  // 【追加 0.1089】図形の中の形。仕様書 5.4.1 の 20.4.40 (3DSOLID): 空の印 B、(印 B)、版 BS。
  // 版 1 は「長さ BL + 隠した SAT の文字」を長さ 0 まで繰り返す。版 2 は SAB がそのまま続く (長さ無し)
  _inlineAcis(o: DwgEntityHead) {
    const r = o.r;
    if (r.readBit()) return null;   // 空
    r.readBit();
    const ver = r.readBS();
    if (ver === 1) {
      const parts: string[] = [];
      let total = 0;
      for (;;) {
        const len = r.readBL();
        if (len <= 0) break;
        total += len;
        if (total > CAD_ACIS_BYTES) throw new RangeError('ACIS が大きすぎる');
        // 【変更 0.3771】まとめて読み、表で戻してから 4096 字ずつ文字にする (0.3761 までは 1 字ずつ読んで s += で足した)
        const u = r.readByteRun(len);
        for (let i = 0; i < len; i++) u[i] = SAT_UNHIDE[u[i]];
        for (let i = 0; i < len; i += 4096) parts.push(String.fromCharCode.apply(null, u.subarray(i, i + 4096) as unknown as number[]));
      }
      return parseAcis(parts.join(''));
    }
    if (ver === 2) {
      // 長さが無いので、データの終わり (ハンドルの始まり。R2007 は文字の区分を含む) まで取り、SAB の終わりの印で止める
      const end = o.info.ds > 0 ? o.info.start + o.info.ds : Infinity;
      // 【変更 0.3771】読める数を先に数えてまとめて読む (0.3761 までは 1 バイトずつ配列に足し、読み手の終わりで例外を作って止めていた)
      const p = r.position();
      if (p < 0) return parseSab(new Uint8Array(0));
      const n = Math.max(0, Math.min(Math.floor((Math.min(end, r.endBit) - p) / 8), CAD_ACIS_BYTES));
      return parseSab(r.readByteRun(n));
    }
    return null;
  }
  static SOLID_CLASS = /SURFACE$|^MESH$|^3DSOLID$|^REGION$|^BODY$/;
  // 【変更 0.973】3 ATTDEF・40 RAY・41 XLINE・46 TOLERANCE・1003 ARC_DIMENSION・1004 MULTILEADER・1005 ACAD_TABLE を足した
  static DRAWN = new Set([1, 2, 3, 7, 8, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 34, 35, 36, 40, 41, 44, 45, 46, 47, 77, 78, 1001, 1002, 1003, 1004, 1005, 1006, 74, 1011, 1012, 1007, 1008, 1009, 1013, 1014, 33, 43, 1015]);   // 【変更 0.4144】33 SHAPE (印だけ)。【変更 0.4145】43 OLEFRAME (R13・R14 の OLE、枠だけ)   // 【変更 0.1214】74 OLE2FRAME・1011 MESH・1012 HELIX。【変更 0.1225】1007〜1009 下敷き
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】図形の配列も 1 つも、列へ足す
  static collectEntity(ents: CadEntity[], e: CadEntity | CadEntity[] | null) {
    if (!e) return;
    if (Array.isArray(e)) { for (const x of e) ents.push(x); } else ents.push(e);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】R2004 以降はブロック・ポリライン・属性の中身がハンドルの列で並ぶ。R13〜R2000 は最初と最後だけが書かれ、
  // 途中は図形ごとの「次」でたどる (ezdwg の CHANGELOG の注意書き: 最初・最後と次の参照でたどる)
  // 【修正 0.5661】鎖が最後の図形に届く前に切れたら (壊れた図形が「次」を読めなかった・ありえない所を指した)、最後の図形から「前」の参照で
  // 逆にたどり、まだ読んでいない図形を前から順に読む。0.5651 までは切れた所で止まり、1 バイト壊れただけで後ろの図形がすべて黙って消えた
  // (見本の R2000 の 3 万 6 千図形の図面で、1 バイトの書き換えで 2 万 7 千、8 バイトで 1 万 5 千に減った)。読み込みの記録に 1 行出す
  walkChain(first: bigint, last: bigint, visit: (h: bigint) => void) {
    const seen = new Set<bigint>();
    let cur = first;
    while (cur && !seen.has(cur) && this.objectMap.has(cur)) {
      seen.add(cur);
      visit(cur);
      if (cur === last) return;
      cur = this._next;
    }
    if (!last || seen.has(last) || !this.objectMap.has(last)) {
      if (first && last) ParseWarn.skip('BaseDwgParser.walkChain', new Error('図形の鎖が途中で切れた。後ろの図形は読めない'));
      return;
    }
    const tail: bigint[] = [];
    for (let h = last; h && !seen.has(h) && this.objectMap.has(h) && tail.length < CAD_EXPAND_DOC_ENTITIES; h = this._prevOf(h)) {
      seen.add(h);
      tail.push(h);
    }
    ParseWarn.skip('BaseDwgParser.walkChain', new Error('図形の鎖が途中で切れた。後ろから ' + tail.length + ' 個たどって読んだ'));
    for (let i = tail.length - 1; i >= 0; i--) visit(tail[i]);
  }
  /** 【追加 0.5661】図形の「前」の参照だけを読む (図形は作らない)。読めなければ 0 */
  _prevOf(h: bigint): bigint {
    try {
      this._prev = 0n;
      this._commonHandles(this._openEntity(this.objectMap.get(h)));
      return this._prev;
    } catch { return 0n; }
  }
  // -------------------------------------------------------------------------------------------------
  _ownedHandles(hr: DwgBitReader, selfH: bigint, owned: number): bigint[] | null {
    if (this.ver >= 18) {
      const list: bigint[] = [];
      const room = (hr.endBit - hr.position()) / 8;   // ハンドルは 1 つ 1 バイト以上。壊れた数で回り続けない
      if (!(owned >= 0 && owned <= room)) return list;
      for (let i = 0; i < owned; i++) list.push(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
      return list;
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】ハンドル部の続きを読んで図形を仕上げる
  _entityTail(o: DwgEntityHead, ent0: CadEntity | CadViewport | EntityProperties, pend: DwgPending | null, hr: DwgBitReader, layerName: string, lineTypeName: string): CadEntity | CadEntity[] | null {
    const selfH = o.selfH;
    const ent = ent0 as CadEntity | CadViewport;   // 【追加 0.1561】図形として使う所 (属性だけが来るのは _pend を置いたときで、下で別に扱う)
    const finish = (e: CadEntity | CadViewport) => DwgHelpers.setEntityProps(e, selfH, layerName, o.col, lineTypeName, o.lw, o.rgb, o.ltScale, o.tr);
    if ((o.type >= 20 && o.type <= 26) || o.type === 1003 || o.type === 1013) {   // 【変更 0.4142】折り曲げ半径寸法 (1013) も。【変更 0.973】弧の長さの寸法 (1003) も同じ並び (DIMSTYLE・ブロック)
      const d = ent0 as CadDimension;
      hr.readHandle();   // DIMSTYLE
      const blockName = this.readBlockHeaderName(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
      if (blockName) d.blkName = blockName;
      return finish(d);
    }
    if (pend && pend.kind === 'viewport') {   // 【追加 0.1179】凍結した画層 (LAYER のハンドル) と切り抜きの境界の図形のハンドル
      const vp = ent0 as CadViewport;
      // 消してあるビューポート (状態の 0x20000) は中身を描かない (DXF の 90 と同じ)。枠線は描くので印を付けて残す
      if ((pend.vpStatus || 0) & 0x20000) vp.off = true;
      const n = pend.frozenCount || 0;
      if (n > 4096) return finish(vp);   // 壊れた数。後ろのハンドルは当てにしない
      const frozen: string[] = [];
      for (let i = 0; i < n; i++) {
        const lh = DwgHelpers.resolveHandle(hr.readHandle(), selfH);
        if (!lh || !this.objectMap.has(lh)) continue;   // 消した画層など (resolveLayerName は見つからないと "0" を返すので先に除く)
        const name = this.resolveLayerName(lh);
        if (name && !frozen.includes(name)) frozen.push(name);
      }
      if (frozen.length) vp.frozen = frozen;
      const clipH = DwgHelpers.resolveHandle(hr.readHandle(), selfH);
      if (((pend.vpStatus || 0) & 0x10000) && clipH) vp.clipHandle = clipH.toString(16).toUpperCase();
      return finish(vp);
    }
    if ((o.type === 1 || o.type === 2 || o.type === 3) && ent0 instanceof CadText) {
      // 【追加 0.1213】文字・属性の文字スタイル (ハンドルの先頭)。縦書きのスタイルなら縦に組む (DXF は 0.971 から)
      try {
        const st = this.resolveTextStyle(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
        if (st.name) ent0.style = st.name;
        if (st.vertical) ent0.isVert = true;
      } catch (e) { ParseWarn.skip("BaseDwgParser.textStyle", e); }
      return finish(ent);
    }
    if (pend && (pend.kind === 'insert' || pend.kind === 'minsert')) {
      const ins = ent0 as CadInsert;
      const blockName = this.readBlockHeaderName(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
      if (blockName) ins._blockName = blockName;
      const out: CadEntity[] = [];
      // 【変更 0.8201】列・行の数 0 は 1 とみなす (AutoCAD は行 0 の MINSERT を DXF では 71 を書かずに 1 として出し、1 列に描く)。
      // 0.8200 までは列が 2 つ以上で行が 0 のとき何も描かなかった
      const cols = Math.max(1, pend.cols || 0), rows = Math.max(1, pend.rows || 0);
      if (pend.kind === 'minsert' && (cols > 1 || rows > 1)) {
        const n = Math.min(cols, 1024), m = Math.min(rows, 1024), a = ins.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        for (let j = 0; j < m; j++) {
          for (let i = 0; i < n; i++) {
            const dx = i * pend.dx!, dy = j * pend.dy!;
            const one = new CadInsert(ins._blockName, new Point2D(ins.pos.x + dx * c - dy * s, ins.pos.y + dx * s + dy * c), ins.sx, ins.sy, ins.rot, ins.properties());
            out.push(finish(pend.ex ? DwgHelpers.applyOcs(one, pend.ex, pend.ez || 0) : one));
          }
        }
      } else out.push(finish(ins));
      if (pend.hasAttribs) this._readAttribs(hr, selfH, pend.owned || 0, out);
      return out.length === 1 ? out[0] : out;
    }
    if (pend && (pend.kind === 'poly2d' || pend.kind === 'poly3d' || pend.kind === 'pface' || pend.kind === 'mesh')) {
      const recs = this._readVertices(hr, selfH, pend.owned || 0);
      const props = this._propsOf(o, layerName, lineTypeName, ent0 as EntityProperties);   // 【変更 0.1561】_pend を置いたとき ent0 は属性
      if (pend.kind === 'pface' || pend.kind === 'mesh') {
        // 【変更 0.977】メッシュは旗の閉じる指定 (1・32) も渡す (0.976 までは 16 だけで、DXF と違い閉じる辺を引かなかった)
        const flags = pend.kind === 'pface' ? 64 : 16 | ((pend.flags || 0) & 33);
        return DwgHelpers.buildMeshEntities(recs, flags, pend.m || 0, pend.n || 0, props);
      }
      // 【追加 0.953】幅のある古い形の 2D ポリライン (PLINE の矢印・太い枠)。DXF の POLYLINE (0.616) と同じく、頂点の幅が無ければ既定の幅を
      // 使い、帯の形にする。0.952 までは DWG では幅を読み捨て、細い線になった (0.952 のレビュー G-10)
      if (pend.kind === 'poly2d') {
        const fin = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
        const dsw = fin(pend.dsw), dew = fin(pend.dew), shown2 = recs.filter(v => (v.flags & 16) === 0);
        if (dsw > 0 || dew > 0 || shown2.some(v => fin(v.sw) > 0 || fin(v.ew) > 0)) {
          const wv: WideVertex[] = shown2.map(v => { const own = fin(v.sw) > 0 || fin(v.ew) > 0; return { x: v.x, y: v.y, bulge: v.b, sw: own ? fin(v.sw) : dsw, ew: own ? fin(v.ew) : dew }; });
          const wide = expandWidePolyline(wv, !!pend.closed, props);
          if (wide) return pend.ex ? wide.map(e => DwgHelpers.applyOcs(e, pend.ex, pend.ez || 0)) : wide;   // 【変更 0.8202】傾いた押し出しも
        }
      }
      // 曲線にした 2D・3D ポリラインの制御点 (頂点のフラグ 16) は描かない
      const verts = recs.filter(v => (v.flags & 16) === 0).map(v => new CadPolyline.Vertex(new Point2D(v.x, v.y), v.b));
      if (verts.length < 1) return null;
      const pl = new CadPolyline(verts, !!pend.closed, props);
      if (pend.segDash) pl.segDash = true;   // 【追加 0.2841】
      return pend.ex ? DwgHelpers.applyOcs(pl, pend.ex, pend.ez || 0) : pl;   // 【変更 0.8202】傾いた押し出しも
    }
    if (pend && pend.kind === 'wide') {
      const props = this._propsOf(o, layerName, lineTypeName, ent0 as EntityProperties);   // 【変更 0.1561】_pend を置いたとき ent0 は属性
      const out = expandWidePolyline(pend.wide || [], !!pend.closed, props);
      if (!out) return null;
      return pend.ex ? out.map(e => DwgHelpers.applyOcs(e, pend.ex, pend.ez || 0)) : out;   // 【変更 0.8202】傾いた押し出しも
    }
    if (pend && pend.kind === 'tolerance' && pend.tol) {   // 【追加 0.973】TOLERANCE。文字の高さ・隙間は寸法スタイルから
      const t = pend.tol;
      let height = t.height, gap = t.gap;
      try {
        const ds = this._dimStyleSizes(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
        if (ds && !(height > 0)) { const sc = ds.scale > 0 ? ds.scale : 1; height = ds.txt * sc; gap = ds.gap * sc; }
      } catch (e) { ParseWarn.skip("BaseDwgParser.tolerance", e); }
      const hv = this.headerVars;   // 【追加 0.1212】寸法スタイルが読めなければヘッダーの $DIMTXT・$DIMGAP × $DIMSCALE
      if (!(height > 0) && hv && hv.dimTxt && hv.dimTxt > 0) { const sc = hv.dimScale && hv.dimScale > 0 ? hv.dimScale : 1; height = hv.dimTxt * sc; if (!(gap >= 0) && hv.dimGap !== undefined && hv.dimGap >= 0) gap = hv.dimGap * sc; }
      if (!(height > 0)) height = 2.5;
      if (!(gap >= 0)) gap = height / 4;
      const props = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
      const out = buildTolerance(t.text, new Point2D(t.ins[0], t.ins[1]), new Point2D(t.xdir[0], t.xdir[1]), height, gap, props);
      return out?.length ? out : null;
    }
    if (pend && pend.kind === 'mleader' && pend.ml) {   // 【追加 0.973】MULTILEADER。ハンドルは線ごとの線種・矢印、文字のスタイルかブロック
      const m = pend.ml;
      let blockName: string | null = null;
      try {
        for (let i = 0; i < m.lineHandles; i++) hr.readHandle();
        const h = m.block || m.text ? DwgHelpers.resolveHandle(hr.readHandle(), selfH) : 0n;
        if (m.block) blockName = this.readBlockHeaderName(h);
        hr.readHandle(); hr.readHandle();   // 【追加 0.13901】340・341
        const a = DwgHelpers.resolveHandle(hr.readHandle(), selfH);
        if (a) m.arrowBlock = this.readBlockHeaderName(a);
      } catch (e) { ParseWarn.skip("BaseDwgParser.mleader", e); }
      const props = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
      return buildMLeader(DwgHelpers.mleaderSpec(m, blockName), props);
    }
    if (pend && pend.kind === 'leader' && pend.leader) {   // 【追加 0.1211】LEADER。ハンドルは注記・寸法スタイル (DXF の 0.971 と同じ組み立て)
      const L = pend.leader;
      const props = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
      let ds: { scale: number; asz: number; clrd?: number; ldrBlk: string | null } | null = null;
      if (L.arrow || L.hook) {
        try {
          hr.readHandle();   // 注記
          ds = this._dimStyleSizes(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
        } catch (e) { ParseWarn.skip("BaseDwgParser.leader", e); }
      }
      // 寸法スタイルが読めなければ、ヘッダーの $DIMASZ・$DIMSCALE (【追加 0.1212】。それも無ければ 2.5・1)
      const hv = this.headerVars;
      // 引っかけ線の長さは寸法スタイルの値 (上書きの前)。AutoCAD の書いた DXF の頂点がこの長さだった
      const hookLen = (L.asz > 0 ? L.asz : ds && ds.asz > 0 ? ds.asz : hv?.dimAsz && hv.dimAsz > 0 ? hv.dimAsz : 2.5)
        * (ds && ds.scale > 0 ? ds.scale : hv?.dimScale && hv.dimScale > 0 ? hv.dimScale : 1);
      // 図形の上書き (拡張データ ACAD の DSTYLE: 40 DIMSCALE・41 DIMASZ・176 DIMCLRD・341 DIMLDRBLK) を寸法スタイルより先に使う (DXF と同じ)
      const ov = dstyleOverrides(o.info?.eed);
      if (ov.size) {
        const d: { scale: number; asz: number; clrd?: number; ldrBlk: string | null } = { scale: 0, asz: 0, ldrBlk: null, ...ds };
        if (ov.has(40)) d.scale = Number(ov.get(40)) > 0 ? Number(ov.get(40)) : 1;
        if (ov.has(41)) d.asz = Number(ov.get(41));
        if (ov.has(176)) { const c = Number(ov.get(176)); d.clrd = c > 0 && c < 256 ? c : undefined; }
        if (ov.has(341)) { const h = BigInt('0x' + (ov.get(341) || '0')); d.ldrBlk = h ? this.readBlockHeaderName(h) || null : null; }
        ds = d;
      }
      const scale = ds && ds.scale > 0 ? ds.scale : hv?.dimScale && hv.dimScale > 0 ? hv.dimScale : 1;
      const asz = L.asz > 0 ? L.asz : ds && ds.asz > 0 ? ds.asz : hv?.dimAsz && hv.dimAsz > 0 ? hv.dimAsz : 2.5;
      // 【追加 0.8204】引っかけ線: 最後の頂点の手前に、引っかけ線の向きへ矢印の大きさ (DIMASZ × DIMSCALE) だけ戻った頂点を足す
      //   (AutoCAD の DXF と同じ頂点の並び。omd-test-drawings の ldrhook・ldrdim で確かめた)
      let lineEnt = ent as CadEntity;
      if (L.hook && hookLen > 0) {
        const b = L.pts[L.pts.length - 1], d = hookLen;
        L.pts = [...L.pts.slice(0, -1), new Point2D(b.x - L.hook.x * d, b.y - L.hook.y * d), b];
        lineEnt = new CadPolyline(L.pts.map(q => new CadPolyline.Vertex(q, 0)), false, (ent as CadPolyline).properties());
      }
      let line: CadEntity | null = null;
      if (L.spline && L.pts.length >= 3) {
        const fit = fromFitPointsRef(L.pts, null, null, false);
        if (fit) line = new CadSpline(3, 0, fit.knots, fit.ctrl, L.pts, propsWith(props, ds?.clrd));
      }
      if (!line) { line = finish(lineEnt); if (ds?.clrd) line._props = propsWith(line.properties(), ds.clrd); }
      if (!L.arrow) return line;
      const arrow = leaderArrow(L.pts, asz * scale, ds ? ds.ldrBlk : null, propsWith(props, ds?.clrd));   // 【変更 0.4061】短い線には描かない
      return arrow.length ? [line, ...arrow] : line;
    }
    if (pend && pend.kind === 'mline' && pend.mline) {   // 【追加 0.4161】多重線スタイル (ハンドル部の共通の後)
      let st: MlineStyle | null = null;
      try { st = this._mlineStyle(DwgHelpers.resolveHandle(hr.readHandle(), selfH)); } catch (e) { ParseWarn.skip("BaseDwgParser.mline", e); }
      const props = this._propsOf(o, layerName, lineTypeName, ent0 as EntityProperties);
      const out = buildMline(pend.mline.verts, pend.mline.n, pend.mline.flags, st, props);
      return out.length ? out : null;
    }
    if (pend && pend.kind === 'underlay' && pend.ul) {   // 【追加 0.1225】下敷きの枠と名前 (DXF と同じ組み立て)
      let name = '';
      try { name = this._underlayDefName(DwgHelpers.resolveHandle(hr.readHandle(), selfH)); } catch (e) { ParseWarn.skip("BaseDwgParser.underlay", e); }
      const props = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
      const u = pend.ul;
      if (u.off) return [];   // 【追加 0.13901】
      return buildUnderlay(u.type, new Point2D(u.ins[0], u.ins[1]), u.sx, u.sy, u.rot * 180 / Math.PI, u.clip.map(q => new Point2D(q[0], q[1])), name, props);
    }
    if (pend && (pend.kind === 'image')) {
      let name = '';
      try { name = this._imageDefName(DwgHelpers.resolveHandle(hr.readHandle(), selfH)); } catch (e) { ParseWarn.skip("BaseDwgParser.image", e); }
      const props = this._propsOf(o, layerName, lineTypeName);   // 【変更 0.1561】
      // 【変更 0.4162】画像の本体を図面と同じフォルダー・ZIP から探して描く (DXF と同じ DwgHelpers.imageEntities)
      const out = DwgHelpers.imageEntities(pend.ins!, pend.uPx!, pend.vPx!, pend.size!, name, pend.clipPx || null, pend.show !== false, props, (this._rasters ||= []), pend.inverted);
      if (pend.clip && out[0] instanceof CadPolyline && out[0].properties().rasterIdx === undefined) out[0] = new CadPolyline(pend.clip.map(q => new CadPolyline.Vertex(new Point2D(q[0], q[1]), 0)), true, props);   // 【追加 0.1180】
      return out;
    }
    if (Array.isArray(ent0)) {
      for (const e of ent0) finish(e as CadEntity);
      // 【追加 0.1171】MPOLYGON の塗り (先頭) は塗りの色で
      if (pend && pend.kind === 'mpolygon' && pend.fill && ent0.length) (ent0[0] as CadEntity).properties().color = pend.fill;
      return ent0 as CadEntity[];
    }
    if (o.type === 44 && ent0 instanceof CadMtext) {
      // 【追加 0.4062】複数行の文字の文字スタイル (ハンドルの先頭、LibreDWG の MTEXT の style)。TrueType の書体を描き分けるのに使う。0.4061 までは読まなかった
      try {
        const st = this.resolveTextStyle(DwgHelpers.resolveHandle(hr.readHandle(), selfH));
        if (st.name) ent0.style = st.name;
        // 【追加 0.8205】文字スタイルの幅係数・斜体 (DXF の 0.3434 と同じ。0.8204 までは DWG の MTEXT は幅 1・斜体 0 で描いた)
        if (st.wf && st.wf !== 1) ent0.styleWf = st.wf;
        if (st.obl) ent0.styleObl = st.obl;
      } catch (e) { ParseWarn.skip("BaseDwgParser.mtextStyle", e); }
    }
    if (pend && pend.kind === 'mtextbg' && pend.bg && ent0 instanceof CadMtext) {   // 【追加 0.1222】MTEXT の背景 (DXF と同じ組み立て)
      const mt = finish(ent) as CadMtext;
      return mtextBackground(mt, pend.bg.flags, pend.bg.scale, pend.bg.fill, mt.properties()) || mt;
    }
    return finish(ent);
  }
  // -------------------------------------------------------------------------------------------------
  _readAttribs(hr: DwgBitReader, selfH: bigint, owned: number, out: CadEntity[]) {
    // 【修正 0.760】属性が属性を持つことはない。INSERT の所有ハンドルに自分や互いを指す INSERT を並べた細工で、読み取りが 2 のべきで増え
    // (呼び出し 300 万回・14 秒)、Worker が 30 秒で打ち切られた。属性を読んでいる最中の INSERT は、自分の属性を読まない
    if (this._attribDepth >= 1) return;
    this._attribDepth++;
    try {
      const list = this._ownedHandles(hr, selfH, owned);
      if (list) {
        for (const h of list) BaseDwgParser.collectEntity(out, this.parseEntity(h));
      } else {
        const first = DwgHelpers.resolveHandle(hr.readHandle(), selfH), last = DwgHelpers.resolveHandle(hr.readHandle(), selfH);
        this.walkChain(first, last, h => BaseDwgParser.collectEntity(out, this.parseEntity(h)));
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.attrib", e); }
    finally { this._attribDepth--; }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】ポリラインの頂点を読む。R2004 以降は Owned Object Count の数のハンドル、R13〜R2000 は最初・最後と次の参照
  _readVertices(hr: DwgBitReader, selfH: bigint, owned: number) {
    const recs: { x: number; y: number; b: number; flags: number; idx: number[]; sw: number; ew: number }[] = [];
    const list = this._ownedHandles(hr, selfH, owned);
    const one = (h: bigint) => {
      const v = this._readVertex(h);
      if (v) recs.push(v);
    };
    if (list) { for (const h of list) one(h); }
    else {
      const first = DwgHelpers.resolveHandle(hr.readHandle(), selfH), last = DwgHelpers.resolveHandle(hr.readHandle(), selfH);
      this.walkChain(first, last, one);
    }
    return recs;
  }
  // -------------------------------------------------------------------------------------------------
  _readVertex(h: bigint) {
    this._next = 0n;
    if (!this.objectMap.has(h)) return null;
    if (!this._claimOffset(h)) return null;   // 【追加 0.1150】
    try {
      const o = this._openEntity(this.objectMap.get(h));
      if (this.ver <= 15) {
        const pos = o.r.position();
        this._commonHandles(o);
        o.r.positionSet(pos);
      }
      const r = o.r;
      if (o.type === 14) {
        const idx = [r.readBS(), r.readBS(), r.readBS(), r.readBS()].filter(i => i !== 0);
        return { x: 0, y: 0, b: 0, flags: 128, idx, sw: 0, ew: 0 };
      }
      if (o.type < 10 || o.type > 13) return null;
      const flags = r.readUnsignedByte(), p = r.read3BD();
      let b = 0, vsw = 0, vew = 0;
      if (o.type === 10) {
        const sw = r.readBD();
        // 負の開始幅は、終了幅と同じ。【変更 0.953】幅を控える (G-10)
        if (sw >= 0) { vsw = sw; vew = r.readBD(); } else { vsw = vew = -sw; }
        b = r.readBD();
        // R2010 以降は接線の前に頂点の番号がある。接線は読まないので、ここでは読み進めない
      }
      return { x: p[0], y: p[1], b, flags: o.type === 13 ? (flags | 64 | 128) : flags, idx: [] as number[], sw: vsw, ew: vew };
    } catch {
      return null;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】IMAGEDEF (画像の定義) からファイル名を読む
  // 【追加 0.973】図形が配置の空間 (モデル・レイアウト) にあるか。種類 1・2 はレイアウト・モデル、0 は所有者のブロック (*Paper_Space はレイアウト)
  _isLayoutOwned(o: DwgEntityHead) {
    if (o.mode !== 0) return true;
    if (!o.owner) return false;
    const name = this.readBlockHeaderName(o.owner);
    return !!name && /^\*(model|paper)_space/i.test(name);
  }
  // 【追加 0.973】寸法スタイル (DIMSTYLE、型 69) の文字の高さ・尺度・隙間 (TOLERANCE に使う)。読めなければ null
  _dimStyleSizes(h: bigint) {
    if (!h || !this.objectMap.has(h)) return null;
    this._dimStyleCache ||= new Map();
    if (this._dimStyleCache.has(h)) return this._dimStyleCache.get(h) || null;
    let out: { scale: number; txt: number; gap: number; asz: number; ldrBlk: string | null } | null = null;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(h));
      if (info.type === 69) {
        const { numReactors, xDicMissing } = this._objHead(info);
        const r = info.reader, sr = info.stringReader;
        this.readNameString(r, sr);
        r.readBit();
        if (!info.dsAlreadyConsumed) r.readBS();
        r.readBit();
        const T = () => (sr ? sr.readTU() : r.readText());
        const d = readDwgDimStyleSizes(r, T, this.ver);
        if (Number.isFinite(d.txt) && d.txt > 0 && Number.isFinite(d.scale) && Number.isFinite(d.gap)) {
          if (this.ver >= 15) try { r.readBD(); r.readBit(); r.readBS(); for (let i = 0; i < 4; i++) r.readBit(); const c = readDwgCmc(r, T, this.ver).index; if (c > 0 && c < 256) (d as { clrd?: number }).clrd = c; } catch { /* 色が読めなければ使わない */ }   // 【追加 0.13901】DIMCLRD
          out = { ...d, ldrBlk: null };
          // 【追加 0.1211】引出線の矢印のブロック (DIMLDRBLK、R2000 から)。ハンドル部: 親・リアクタ・拡張辞書・外部参照・DIMTXSTY・DIMLDRBLK
          // (LibreDWG の dwg.spec の DIMSTYLE と同じ並び)。無ければ既定の塗りつぶした矢印
          if (this.ver >= 15) {
            try {
              const hr = this.handleSectionReader(info);
              hr.readHandle();
              for (let i = 0; i < numReactors; i++) hr.readHandle();
              if (!xDicMissing) hr.readHandle();
              hr.readHandle(); hr.readHandle();
              const bh = DwgHelpers.resolveHandle(hr.readHandle(), h);
              if (bh) out.ldrBlk = this.readBlockHeaderName(bh) || null;
            } catch (e) { ParseWarn.skip("BaseDwgParser.dimStyle", e); }
          }
        }
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.dimStyle", e); }
    this._dimStyleCache.set(h, out);
    return out;
  }
  // 【追加 0.1225】下敷きの定義 (PDFDEFINITION など) のファイル名。並びは名前の後に ファイル名 T・シート名 T
  /** 【追加 0.4161】多重線スタイル (MLINESTYLE、型 73)。ODA の仕様書・LibreDWG の dwg.spec の並び: 名前 T・説明 T・印 BS・塗りの色 CMC・
   *  始め・終わりの角度 BD・線の数 RC、線ごとに 離れ BD・色 CMC・線種 (R2018 からハンドル部、それより前は線種の番号 BS)。
   *  印は DWG の並び (mlineFlagsFromDwg で DXF の並びに)。同じハンドルは 1 度だけ読む */
  declare _mlineStyles: Map<bigint, MlineStyle | null> | undefined;
  _mlineStyle(h: bigint): MlineStyle | null {
    if (!h || !this.objectMap.has(h)) return null;
    const cache = (this._mlineStyles ||= new Map());
    if (cache.has(h)) return cache.get(h)!;
    let st: MlineStyle | null = null;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(h));
      if (info.type === 73) {
        const { numReactors, xDicMissing } = this._objHead(info);
        const r = info.reader, sr = info.stringReader, v = this.ver;
        const T = () => (sr ? sr.readTU() : r.readText());
        const name = this.readNameString(r, sr);
        T();   // 説明
        const flags = mlineFlagsFromDwg(r.readBS());
        const cmc = () => { const c = readDwgCmc(r, T, v), raw = c.raw ?? 0, kind = raw >>> 24;
          const byBlock = v >= 18 ? kind === 0xC1 : c.index === 0, byLayer = v >= 18 ? kind === 0xC0 : c.index === 256;
          const color = c.rgb !== null ? new CadColor(CadColor.RGB, (c.rgb >> 16) & 255, (c.rgb >> 8) & 255, c.rgb & 255) : !byBlock && !byLayer && c.index > 0 && c.index < 256 ? CadColor.byIndex(c.index) : null;
          return { color, byBlock };
        };
        const fill = cmc();
        r.readBD(); r.readBD();
        const nl = r.readUnsignedByte();
        const elements: MlineElement[] = [], ltIdx: number[] = [];
        for (let i = 0; i < nl; i++) {
          const offset = r.readBD(), c = cmc();
          elements.push({ offset, color: c.color, byBlock: c.byBlock, ltype: 'BYLAYER' });
          if (v < 32) ltIdx.push(r.readBS());
        }
        if (v >= 32) {
          // ハンドル部: 親・リアクタ・拡張辞書の後に線ごとの線種
          const hr = this.handleSectionReader(info);
          hr.readHandle();
          for (let i = 0; i < numReactors; i++) hr.readHandle();
          if (!xDicMissing) hr.readHandle();
          for (const el of elements) {
            const lh = DwgHelpers.resolveHandle(hr.readHandle(), h);
            el.ltype = this.resolveLineTypeName(lh) || 'BYLAYER';
          }
        } else {
          // 番号: 32767 = ByLayer、32766 = ByBlock、ほかは線種の表の並び (0 は CONTINUOUS)
          const list = this.ltypeHandles || [];
          elements.forEach((el, i) => {
            const k = ltIdx[i];
            el.ltype = k === 32766 ? 'BYBLOCK' : k === 32767 || k < 0 ? 'BYLAYER' : (list[k] !== undefined ? this.resolveLineTypeName(list[k]) : '') || 'CONTINUOUS';
          });
        }
        st = { name, flags, fill: fill.color, fillByBlock: fill.byBlock, elements };
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.mlineStyle", e); }
    cache.set(h, st);
    return st;
  }
  _underlayDefName(h: bigint) {
    if (!h || !this.objectMap.has(h)) return '';
    const info = this.getObjectReaderAndType(this.objectMap.get(h));
    this._objHead(info);
    return this.readNameString(info.reader, info.stringReader);
  }
  // 画像の定義 (IMAGEDEF) のファイル名を読む
  _imageDefName(h: bigint) {
    if (!h || !this.objectMap.has(h)) return '';
    const info = this.getObjectReaderAndType(this.objectMap.get(h));
    this._objHead(info);
    const r = info.reader;
    r.readBL();    // クラスの版
    r.readRD(); r.readRD();   // 画像の大きさ
    return this.readNameString(r, info.stringReader);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】線種の表を読む。0.579 まで DWG の lineTypes は空で、破線の図形がすべて実線で描かれていた。
  // 型 57 の LTYPE を集める。名前 → 破線の長さの列 (DXF の 49 と同じ)
  parseLineTypes() {
    const out: Record<string, number[]> = {};
    if (!this.objectMap || !this.objectsData) return out;
    const list: bigint[] = this.ltypeHandles || [];
    for (const h of list) {
      try {
        const info = this.getObjectReaderAndType(this.objectMap.get(h));
        if (info.type !== 57) continue;
        this._objHead(info);
        const r = info.reader, S = info.stringReader;
        const name = this.readNameString(r, S);
        r.readBit();
        if (this.ver <= 18) r.readBS();
        r.readBit();
        const textInline = !S;
        if (textInline) r.readText();   // 説明
        else S!.readTU();
        r.readBD();   // 全長
        r.readUnsignedByte();   // 揃え
        const n = r.readUnsignedByte();
        const dashes: number[] = [];
        for (let i = 0; i < n; i++) {
          dashes.push(r.readBD());
          r.readBS(); r.readRD(); r.readRD(); r.readBD(); r.readBD(); r.readBS();
        }
        if (name && dashes.length) out[name] = dashes;
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLineTypes", e); }
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】オブジェクトの型を 1 回だけ見て、後で要るハンドルを控える。
  // 0.579 は制御オブジェクトを探す走査と LAYOUT を探す走査で、オブジェクトの全件を 2 回開いていた
  /** 【追加 0.1185】オブジェクトの持ち主 (ハンドル部の先頭)。読めなければ 0 */
  _ownerOf(h: bigint): bigint {
    try {
      if (!h || !this.objectMap.has(h)) return 0n;
      const info = this.getObjectReaderAndType(this.objectMap.get(h));
      this._objHead(info);
      return DwgHelpers.resolveHandle(this.handleSectionReader(info).readHandle(), h);
    } catch { return 0n; }
  }
  /** 【追加 0.1185】ブロックの切り抜き (SPATIAL_FILTER) を読み、挿入に境界を付ける (acad-ts の _readSpatialFilter と同じ並び) */
  applyXclips(modelEnts: CadEntity[], blocks: Record<string, { entities(): CadEntity[] }>): number {
    const clips = new Map<string, Point2D[]>();
    for (const h of this.xclipHandles || []) {
      try {
        const info = this.getObjectReaderAndType(this.objectMap.get(h));
        this._objHead(info);
        const r = info.reader;
        const n = r.readBS();
        if (!(n >= 2) || n > DWG_POLY_POINTS) continue;
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < n; i++) { const p = r.read2RD(); pts.push([p[0], p[1]]); }
        r.read3BD(); r.read3BD();   // 向き・原点
        r.readBS();   // 枠を出すか
        if (r.readBS()) r.readBD();   // 前の面
        if (r.readBS()) r.readBD();   // 後ろの面
        const inv: number[] = [];
        for (let i = 0; i < 12; i++) inv.push(r.readBD());
        const d1 = DwgHelpers.resolveHandle(this.handleSectionReader(info).readHandle(), h);
        const ins = this._ownerOf(this._ownerOf(d1));
        const poly = ins ? xclipPolygon(pts, inv) : null;
        if (poly) clips.set(ins.toString(16).toUpperCase(), poly);
      } catch (e) { ParseWarn.skip('BaseDwgParser.xclip', e); }
    }
    return XClip.attach([modelEnts, ...Object.values(blocks).map(b => b.entities())], clips);
  }
  /** 【追加 0.1341】WIPEOUT の枠の表示を、図面の WIPEOUTVARIABLES (BS 70、仕様書 20.4.81。DXF の 70 と同じ) に揃える。
   *  0.1340 までは図形の表示の旗 (2) で決めていたが、AutoCAD は図形にいつも 7 を書くので、WIPEOUTFRAME を 0 にした図面でも DWG だけ
   *  枠が出た (DXF は 0.971 から WIPEOUTVARIABLES を読む。0.976 の DWG-3 の見直し。19 回目のレビュー)。無い・読めなければ今までどおり */
  applyWipeoutFrame(modelEnts: CadEntity[], blocks: Record<string, { entities(): CadEntity[] }>): void {
    const h = this.wipeoutVarsHandle;
    if (!h || !this.objectMap.has(h)) return;
    let frame: boolean;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(h));
      this._objHead(info);
      frame = info.reader.readBS() !== 0;
    } catch (e) { ParseWarn.skip('BaseDwgParser.wipeoutVars', e); return; }
    for (const list of [modelEnts, ...Object.values(blocks).map(b => b.entities())]) for (const e of list) if (e instanceof CadWipeout) e.frame = frame;
  }
  /** 【追加 0.1184】描く順の表 (SORTENTSTABLE) を読み、モデル空間・用紙空間・ブロックの図形を並べ替える。並べ替えたら true */
  applySortents(modelEnts: CadEntity[], blocks: Record<string, { entities(): CadEntity[] }>): boolean {
    let changed = false;
    for (const h of this.sortHandles || []) {
      try {
        const info = this.getObjectReaderAndType(this.objectMap.get(h));
        const { numReactors, xDicMissing } = this._objHead(info);
        const r = info.reader;
        const n = r.readBL();
        if (!(n > 0) || n > DWG_ITEM_COUNT) continue;
        const sorts: bigint[] = [];
        for (let i = 0; i < n; i++) sorts.push(r.readHandle().offset);   // 並べ替えのハンドル (本体にある)
        const hr = this.handleSectionReader(info);
        hr.readHandle();   // 持ち主 (辞書)
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        const owner = DwgHelpers.resolveHandle(hr.readHandle(), h);
        const t: SortTable = { owner: owner.toString(16).toUpperCase(), sort: new Map() };
        for (let i = 0; i < n; i++) t.sort.set(DwgHelpers.resolveHandle(hr.readHandle(), h).toString(16).toUpperCase(), sorts[i]);
        const name = this.readBlockHeaderName(owner) || '';
        const list = /^\*model_space$/i.test(name) ? modelEnts
          : (/^\*paper_space/i.test(name) ? blocks[this.psBlockKeyByHandle?.get(owner) || '']   /* 【変更 0.1561】宣言済み (0.1512) なので any を外した */ : blocks[name])?.entities();
        if (list && SortEnts.apply(list, t)) changed = true;
      } catch (e) { ParseWarn.skip('BaseDwgParser.sortents', e); }
    }
    return changed;
  }
  /** 【追加 0.4402】保存したときのモデルの画面 (ビューポートの表の *ACTIVE の中心と高さ・幅)。縮小画像 (保存したアプリが描いた絵) は
   *  この範囲を描いたもの。見比べる道具 (thumb-compare) が使う。並び: 名前・64 のビット・[R2004 まで xref の BS]・依存のビット、
   *  高さ BD・幅 BD・中心 2RD・目標点 3BD・視点の向き 3BD (ODA の仕様書 5.4.1 の VPORT、LibreDWG の dwg.spec)。無い・読めなければ null */
  activeView(): CadActiveView | null {
    for (const h of this.vportHandles || []) {
      try {
        const info = this.getObjectReaderAndType(this.objectMap.get(h));
        if (info.type !== 65) continue;
        const r = info.reader;
        this._objHead(info);
        if (!/^\*active$/i.test(this.readNameString(r, info.stringReader) || '')) continue;
        r.readBit();
        if (!info.dsAlreadyConsumed) r.readBS();
        r.readBit();
        const height = r.readBD(), width = r.readBD(), cx = r.readRD(), cy = r.readRD();
        r.read3BD();   // 目標点
        const dir = r.read3BD() as [number, number, number];   // 視点の向き
        if ([height, width, cx, cy].every(Number.isFinite) && height > 0 && width > 0) return { cx, cy, width, height, dir };
      } catch (e) { ParseWarn.skip('BaseDwgParser.activeView', e); }
    }
    return null;
  }
  /** 【追加 0.1183】地理的位置 (GEODATA) を読んで図面に付ける。無い・読めなければ付けない */
  attachGeoData<T extends { _geo?: CadGeoData; _drawOrder?: boolean }>(doc: T, drawOrder = false): T {
    if (drawOrder) doc._drawOrder = true;   // 【追加 0.1184】
    if (this._rasters?.length) (doc as { _sxfRasters?: SxfRaster[] })._sxfRasters = this._rasters;   // 【追加 0.4162】画像の本体 (SXF・JWW のラスタと同じ経路)
    if (this._textFonts && Object.keys(this._textFonts).length) (doc as { _textFonts?: Record<string, string> })._textFonts = this._textFonts;   // 【追加 0.4062】
    const view = this.activeView();   // 【追加 0.4402】
    if (view) (doc as { _activeView?: CadActiveView })._activeView = view;
    const h = this.geoHandle;
    if (!h || !this.objectMap.has(h)) return doc;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(h));
      this._objHead(info);
      const r = info.reader, sr = info.stringReader;
      const g = GeoDataReader.fromDwg(r, () => this.readNameString(r, sr));
      if (g) doc._geo = g;
    } catch (e) { ParseWarn.skip('BaseDwgParser.geoData', e); }
    return doc;
  }
  // オブジェクトの区画の中身を 1 つずつ見て、表の管理 (ブロック・画層) と、種類ごとのハンドル (線種・レイアウト・ビューポート・XRECORD など) を集める
  scanObjectTypes() {
    // 【追加 0.995】オブジェクトの区画 (AcDb:AcDbObjects) が区画の表に無い壊れたファイルでは、TypeError (null の length) になり
    // 「ビューワの不具合かもしれません」と出た (0.995 のレビュー R1)
    if (!this.objectsData) throw new FormatError('DWG のオブジェクトの区画 (AcDb:AcDbObjects) が見つかりません');
    this.ltypeHandles = [];
    this.layoutHandles = [];
    this.vportHandles = [];
    this.xrecordHandles = [];
    this.sortHandles = [];
    this.xclipHandles = [];
    this.wipeoutVarsHandle = undefined;
    for (const [h, off] of this.objectMap.entries()) {
      if (off < 0 || off >= this.objectsData.length) continue;
      let t;
      try { t = this.getObjectReaderAndType(off).type; } catch { continue; }
      if (t === 48) this.blockCtrl = h;
      else if (t === 50) this.layerCtrl = h;
      else if (t === 57) this.ltypeHandles.push(h);
      else if (t === 82) this.layoutHandles.push(h);
      else if (t === 65) this.vportHandles.push(h);   // 【追加 0.4402】
      else if (t === 79 || (t >= 500 && this.classNames && this.classNames.get(t) === 'XRECORD')) this.xrecordHandles.push(h);   // 【追加 0.4612】R13・R14 はクラス番号のこともある
      else if (t >= 500 && !this.geoHandle && this.classNames && this.classNames.get(t) === 'GEODATA') this.geoHandle = h;   // 【追加 0.1183】
      else if (t >= 500 && this.classNames && this.classNames.get(t) === 'SORTENTSTABLE') this.sortHandles.push(h);   // 【追加 0.1184】
      else if (t >= 500 && this.classNames && this.classNames.get(t) === 'SPATIAL_FILTER') this.xclipHandles.push(h);   // 【追加 0.1185】
      else if (t >= 500 && !this.wipeoutVarsHandle && this.classNames && this.classNames.get(t) === 'WIPEOUTVARIABLES') this.wipeoutVarsHandle = h;   // 【追加 0.1341】
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】AcDb:Classes を読む。クラス番号 (500 以降) の図形を見分けるのに要る。
  // R2004 まで: 目印 16 バイト・大きさ RL・[R2004 だけ 最大番号 BS・RC・RC・B]・項目の列。
  // R2007 以降は文字が文字列のストリームにある (オブジェクトと同じく末尾から位置を出す)。読めなくても図面は読めるので、失敗は黙って飛ばす
  readClasses(data: Uint8Array | null) {
    this.classMap = new Map();
    if (!data || data.length < 24) return;
    try {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const size = view.getUint32(16, true);
      let pos = 20;
      const v = this.ver;
      // 【変更 0.973】R2018 は保守版によらず RL がもう 1 つある (仕様書 9 章のヘッダーと同じ「R2018+」。クラスの所の 5.8 は R2010 からの
      // 保守版 4 以上とだけ書く)。0.972 までは保守版 0 の R2018 の見本でクラスの表が空になり、クラス番号の図形がすべて落ちた
      if ((v >= 24 && this.maintRelease > 3) || v >= 32) pos += 4;
      let bitSize = 0;
      if (v >= 21) { bitSize = view.getUint32(pos, true); pos += 4; }
      const start = pos * 8;
      if (v < 21) {
        this._readClassItems(data, start, Math.min(20 + size, data.length) * 8, null);
        return;
      }
      // 【変更 0.647】R2007 以降は、ビット数の値から出した終わりの位置が数ビットずれていることがあり (見本の AC1024・AC1027・AC1032 で
      // 0.646 まではずれたまま文字列の流れが見つからず、クラスの表が空だった)、終わりの位置を前後に動かして、
      // 番号が 500 から順に並び名前が英数字だけになる読み方を採る
      const order = [0];
      for (let d = 1; d <= 64; d++) order.push(d, -d);
      for (const d of order) {
        const end = start + bitSize + d;
        const sb = DwgHelpers.stringStreamRange(data, start, end);
        if (!sb) continue;
        const m = new Map<number, number>();
        if (this._readClassItems(data, start, sb[0], new DwgBitReader(data, sb[0], sb[1]), m)) {
          for (const [k, c] of m) this.classMap.set(k, c);
          return;
        }
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.readClasses", e); }
  }
  // 【追加 0.647】クラスの項目の列を読む。番号が 500 から順で名前が妥当なら true。classMap にはクラス番号 → 内部の番号を入れる
  _readClassItems(data: Uint8Array, start: number, end: number, sr: DwgBitReader | null, out?: Map<number, number>): boolean {
    const v = this.ver;
    const r = new DwgBitReader(data, start, end);
    if (this.textDecoder) r.setDecoder(this.textDecoder);
    const map = out || this.classMap!;
    try {
      if (v >= 18) { r.readBS(); r.readUnsignedByte(); r.readUnsignedByte(); r.readBit(); }
      let expect = 500, n = 0;
      while (r.position() < r.endBit - 16) {
        const num = r.readBS();
        r.readBS();
        let dxf: string;
        if (sr) { sr.readTU(); sr.readTU(); dxf = sr.readTU(); }
        else { r.readText(); r.readText(); dxf = r.readText(); }
        r.readBit();
        r.readBS();
        if (v >= 18) { r.readBL(); r.readBL(); r.readBL(); r.readBL(); r.readBL(); }
        if (num !== expect || !/^[A-Za-z0-9_$ ]*$/.test(dxf || '')) return false;
        expect++; n++;
        const c = CLASS_TYPE[(dxf || '').toUpperCase()];
        if (c !== undefined) map.set(num, c);
        (this.classNames ||= new Map()).set(num, (dxf || '').toUpperCase());
      }
      return !sr || n > 0;
    } catch (e) {
      if (!sr) ParseWarn.skip("BaseDwgParser.readClasses", e);
      return false;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 図形の本体を読む。【変更 0.580】版の違いは this.ver で見る
  parseEntityBody(o: DwgEntityHead): DwgEntityBody {   // 【変更 0.1561】_pend を置いたときは属性 (EntityProperties) を返す (0.1560 までは any にして返していた)
    const type = o.type;
    o.r.preR2000 = this.ver <= 14;
    if (type === 19) return this._entLine(o);   // CadLine
    if (type === 18) return this._entCircle(o);   // CadCircle
    if (type === 17) return this._entArc(o);   // CadArc
    if (type === 77) return this._entLwPolyline(o);   // CadPolyline
    if (type === 44) return this._entMtext(o);   // CadMtext
    if (type === 1 || type === 2 || type === 3) return this._entText(o);   // CadText と ATTRIB (【追加 0.580】ATTRIB は文字の値を持つ)・【追加 0.973】ATTDEF
    if (type === 7 || type === 8 || type === 1005) return this._entInsert(o);   // CadInsert・MINSERT・【追加 0.973】ACAD_TABLE (仕様書 20.4.96: 先頭は INSERT と同じ並び)
    if (type === 34) return this._entViewport(o);   // CadViewport
    if (type === 27) return this._entPoint(o);   // CadPoint (20.4.28 POINT)
    if (type === 31 || type === 32) return this._entSolid(o);   // CadSolid (20.4.30 SOLID)・TRACE (【追加 0.580】同じ並び)
    if (type === 35) return this._entEllipse(o);   // CadEllipse (20.4.36 ELLIPSE)
    if (type === 36 || type === 1012) return this._entSpline(o);   // CadSpline (20.4.37 SPLINE)。【追加 0.1214】つる巻き (HELIX) も前半は SPLINE と同じ並び (LibreDWG の dwg2.spec)。軸などの後半は使わない (DXF も同じ)
    if ((type >= 20 && type <= 26) || type === 1003 || type === 1013) return this._entDimension(o);   // CadDimension各種(ORDINATE/LINEAR/ALIGNED/ANG3PT/ANG2LN/RADIUS/DIAMETER)・【追加 0.973】ARC_DIMENSION
    if (type === 15 || type === 16) return this._entPolyline(o);   // 【追加 0.580】POLYLINE_2D・3D
    if (type === 29) return this._entPolyFaceMesh(o);   // 【追加 0.580】POLYLINE_PFACE
    if (type === 30) return this._entPolygonMesh(o);   // 【追加 0.580】POLYLINE_MESH
    if (type === 28) return this._entFace3d(o);   // 【追加 0.580】3DFACE。見える辺を線で描く
    if (type === 45) return this._entLeader(o);   // 【追加 0.580】LEADER。【変更 0.1211】矢印とスプラインの引出線も描く
    if (type === 47) return this._entMline(o);   // 【追加 0.580】MLINE。線ごとの折れ線にする
    if (type === 78) return this._entHatch(o);   // 【追加 0.580】HATCH
    if (type === 1006) return this._entMPolygon(o);   // 【追加 0.1171】MPOLYGON。HATCH に似た並び (dwg-hatch.ts の readDwgMPolygon)。
    if (type === 40 || type === 41) return this._entXline(o);   // 【追加 0.973】RAY・XLINE (仕様書 20.4.42・43: 点 3BD・向き 3BD)。画面の端まで伸ばして描く
    if (type === 46) return this._entTolerance(o);   // 【追加 0.973】TOLERANCE (仕様書 20.4.49)。R13・R14 は高さと隙間を持つ。R2000 からは寸法スタイルから
    if (type === 1004) return this._entMultiLeader(o);   // 【追加 0.973】MULTILEADER (仕様書 20.4.48・20.4.86)
    if (type >= 1007 && type <= 1009) return this._entUnderlay(o);   // 【追加 0.1225】PDF・DWF・DGN の下敷き。0.1224 までは代理図形 (たいてい空) だけで何も出なかった
    if (type === 1001 || type === 1002) return this._entImageFrame(o);   // 【追加 0.580】IMAGE・WIPEOUT。画像の本体は DWG の中に無いので枠だけを描く
    if (type === 1011) return this._entMesh(o);
    if (type === 74) return this._entOleFrame(o);
    if (type === 43) return this._entOleFrameR13(o);   // 【追加 0.4145】R13・R14 の OLE (OLEFRAME)
    if (type === 1015) return this._entPositionMarker(o);   // 【追加 0.4146】地理位置の印 (GEOPOSITIONMARKER、クラスの名前は POSITIONMARKER)
    if (type === 1014) return this._entArcText(o);   // 【追加 0.4143】円弧に沿う文字 (ARCALIGNEDTEXT)
    if (type === 33) return this._entShape(o);   // 【追加 0.4144】形 (SHAPE) の印
    return null;
  }
  /** 【追加 0.1634】文字列を読む: R2007 以降は文字列のストリーム (0.1633 までは parseEntityBody の中の T) */
  _entT(o: DwgEntityHead): string { return this.ver >= 21 ? (o.sr ? o.sr.readTU() : "") : o.r.readText(); }
  // 【変更 0.1634】parseEntityBody (0.1633 まで 626 行の if の並び) を図形の種類ごとの読み手 _ent… に分けた。中身は 0.1633 のまま (字下げだけ 2 つ浅く)。
  // r・v (版)・pre (R14 まで)・stringReader (R2007 からの文字列のストリーム) は o と this から取る。T は文字列を読む、P0 は仮の属性
  _entLine(o: DwgEntityHead): DwgEntityBody {   // CadLine
    const r = o.r, pre = this.ver <= 14, P0 = entityP0;
    let ent = null;
    if (pre) {
      const a = r.read3BD(), b = r.read3BD();
      ent = new CadLine(new Point2D(a[0], a[1]), new Point2D(b[0], b[1]), P0());
    } else {
      const z = r.readBit(),
        sx = r.readRD(),
        ex = r.readDD(sx),
        sy = r.readRD(),
        ey = r.readDD(sy);
      if (!z) {
        r.readRD();
        r.readDD(0);
      }
      r.readBT();
      r.readBE();
      ent = new CadLine(new Point2D(sx, sy), new Point2D(ex, ey), P0());
    }
    return ent;
  }
  _entCircle(o: DwgEntityHead): DwgEntityBody {   // CadCircle
    const r = o.r, P0 = entityP0;
    let ent = null;
    const cx = r.readBD(),
      cy = r.readBD();
    const cz = r.readBD();
    const rad = r.readBD();
    r.readBT();
    const ex = r.readBE();
    ent = new CadCircle(new Point2D(cx, cy), rad, P0());
    return DwgHelpers.applyOcs(ent, ex, cz);   // 【変更 0.8202】傾いた押し出しも (楕円になる)
  }
  _entArc(o: DwgEntityHead): DwgEntityBody {   // CadArc
    const r = o.r, P0 = entityP0;
    let ent = null;
    const cx = r.readBD(),
      cy = r.readBD();
    const cz = r.readBD();
    const rad = r.readBD();
    r.readBT();
    const ex = r.readBE();
    ent = new CadArc(new Point2D(cx, cy), rad, r.readBD() * 180 / Math.PI, r.readBD() * 180 / Math.PI, P0());
    return DwgHelpers.applyOcs(ent, ex, cz);   // 【変更 0.8202】傾いた押し出しも (楕円の弧になる)
  }
  _entLwPolyline(o: DwgEntityHead): DwgEntityBody {   // CadPolyline
    const r = o.r, v = this.ver, pre = this.ver <= 14, P0 = entityP0;
    let ent = null;
    const f = r.readBS(),
      hasB = (f & 0x10),
      hasW = (f & 0x20),
      hasV = v >= 24 && (f & 0x400); // 2010用。【修正 0.970】頂点の番号は R2010 から (仕様書 20.4.85)。R2007 までは 0x400 が立っていても読まない
    const cwDwg = (f & 0x04) ? r.readBD() : 0;   // 【追加 0.616】全体の幅
    const elev = (f & 0x08) ? r.readBD() : 0;
    if (f & 0x02) r.readBD();   // 【修正 0.580】厚みは BD
    const ex = (f & 0x01) ? r.read3BD() : null;   // 【バグ修正 0.580】フラグ 1 は押し出しを持つ印 (閉じた印は 0x200)
    const numP = r.readBL(),
      numB = hasB ? r.readBL() : 0,
      numV = hasV ? r.readBL() : 0, // 2010用
      numW = hasW ? r.readBL() : 0;
    // 【追加 0.857】件数の上限。0.802 までは BL をそのまま回した。点 1 つは 4 ビットで書けるので、展開後 256 MB まで許す中身から数億個の点を作れた (0.802 のレビューの C9)
    if (!(numP <= DWG_POLY_POINTS && numB <= DWG_POLY_POINTS && numV <= DWG_POLY_POINTS && numW <= DWG_POLY_POINTS)) throw new RangeError('LWPOLYLINE の件数が大きすぎます');
    const pts: number[][] = [];
    for (let i = 0; i < numP; i++) {
      if (i === 0 || pre) pts.push([r.readRD(), r.readRD()]);
      else pts.push(r.read2DD(pts[i - 1][0], pts[i - 1][1]));
    }
    const bulges: number[] = [];
    for (let i = 0; i < numB; i++) bulges.push(r.readBD());
    for (let i = 0; i < numV; i++) r.readBL();
    const widths: number[][] = [];
    for (let i = 0; i < numW; i++) {
      widths.push([r.readBD(), r.readBD()]);
    }
    const verts = pts.map((p, i) => new CadPolyline.Vertex(new Point2D(p[0], p[1]), bulges[i] || 0));
    // 【追加 0.616】幅 (頂点ごと、なければ全体の幅) があれば、ハンドル部のあとで塗りの帯にする
    const wvs: WideVertex[] = pts.map((p, i) => {
      const w = widths[i];
      const own = !!w && (w[0] > 0 || w[1] > 0);
      return { x: p[0], y: p[1], bulge: bulges[i] || 0, sw: own ? w[0] : cwDwg, ew: own ? w[1] : cwDwg };
    });
    if (hasWidth(wvs)) {
      this._pend = { kind: 'wide', wide: wvs, closed: !!(f & 0x200), ex: ex || undefined };
      return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
    }
    ent = new CadPolyline(verts, !!(f & 0x200), P0());
    if (!(f & 0x100)) (ent as CadPolyline).segDash = true;   // 【追加 0.2841】線種の生成 (DWG の 256 = DXF の 70 の 128) が無ければ頂点ごとに始め直す
    return ex ? DwgHelpers.applyOcs(ent, ex, elev) : ent;   // 【変更 0.8202】傾いた押し出しも
  }
  _entMtext(o: DwgEntityHead): DwgEntityBody {   // CadMtext
    const r = o.r, v = this.ver, T = () => this._entT(o), P0 = entityP0;
    let ent = null;
    // 【最重要バグ修正】以前はtype===1(TEXT)と同一の(誤った)フィールド
    // レイアウトで処理されており、MTEXT専用の読み取り実装が一度も
    // 存在しなかった。mathacad Dwg2004Parser.readMText()(20.4.46 MTEXT (44))の実装を移植する。
    const insertPt = r.read3BD();
    const mtEx = r.read3BD(); // extrusion (【追加 0.3434】下向きなら裏から見た文字)
    const xDir = r.read3BD();
    const rectWidth = r.readBD();
    // rect_heightはR2007以降のみ存在する追加フィールド
    const rectH = v >= 21 ? r.readBD() : 0; // rect_height (R2007+のみ)。【変更 0.8205】DXF の 46 (決めた高さ) として使う
    const textHeight = r.readBD();
    const attachment = r.readBS();
    r.readBS(); // drawingDir (書く向き)
    r.readBD(); // 枠の高さ (extents height)
    r.readBD(); // 枠の幅 (extents width)
    const textVal = T();
    let rotation = 0;
    if (xDir[0] !== 0 || xDir[1] !== 0) rotation = Math.atan2(xDir[1], xDir[0]) * 180 / Math.PI;
    ent = new CadMtext(new Point2D(insertPt[0], insertPt[1]), textHeight, textVal, rotation, rectWidth, attachment, "", P0());
    if (Math.abs(mtEx[0]) < 1e-6 && Math.abs(mtEx[1]) < 1e-6 && mtEx[2] < 0) (ent as CadMtext).back = true;
    if (rectH > 0 && Number.isFinite(rectH)) (ent as CadMtext).defH = rectH;
    // 【追加 0.953】行送りの倍率 (R2000 以降。文字の後ろに 行送りの方式 BS・倍率 BD の順。DXF の 44 は 0.706 から)。0.952 までは DWG では
    // 読まず、行送り 2 倍の複数行の文字が 1 倍で詰まって出た (0.952 のレビュー G-7)。ここが読めなくても文字は出す
    if (v >= 15) {
      try { const style = r.readBS(); const ls = r.readBD(); if (ls !== 1 && ls >= 0.25 && ls <= 4) (ent as CadMtext).spacing = ls; if (style === 2) (ent as CadMtext).spacingExact = true; }   // 【追加 0.13901】行間の型
      catch (e) { ParseWarn.skip("BaseDwgParser.mtextSpacing", e); }
      // 【追加 0.1222】背景 (R2004 以降。仕様書 20.4.46: 行送りの後に 1 ビット、背景の印 BL、印の 1 (R2018 からは 16 も) があれば
      // 枠の倍率 BD・色 CMC・透過 BL)。0.1221 までは読まず、DXF (0.971) では塗る背景のマスクが DWG では出なかった。
      // 並びは libdxfrw (GPL-2.0 以降) の DRW_MText::parseDwg とも同じ。読めなければ背景なしで文字だけ出す
      if (v >= 18) {
        try {
          r.readBit();
          const bf = r.readBL();
          let sc = 1.5, fill: CadColor | null = null;
          if ((bf & 1) || (v >= 32 && (bf & 16))) {
            sc = r.readBD();
            const cm = readDwgCmc(r, T, v);
            r.readBL();   // 透過 (描かない)
            if (cm.rgb !== null) fill = new CadColor(CadColor.RGB, (cm.rgb >> 16) & 255, (cm.rgb >> 8) & 255, cm.rgb & 255);
            else if (cm.index > 0 && cm.index < 256) fill = CadColor.byIndex(cm.index);
          }
          if (bf & 19) this._pend = { kind: 'mtextbg', bg: { flags: bf, scale: sc, fill } };
          if (v >= 32) this._mtextColumns(r, ent as CadMtext);
        } catch (e) { ParseWarn.skip("BaseDwgParser.mtextBackground", e); }
      }
    }
    // 【追加 0.8205】R2013 までの段組みと決めた高さは拡張データ ACAD の ACAD_MTEXT_COLUMN_INFO・DEFINED_HEIGHT (DXF の R2000〜R2013 と同じ
    //   並び。読み方は DXF と共通の mtextColumnsOf)。続きの段を別の MTEXT に分けた固定の段組みは、続きのハンドルへ段の幅を渡す。
    //   0.8204 までは拡張データを読み捨て、R2013 までの DWG の段組みの MTEXT は 1 段の長い文字になった
    const eed = o.info?.eed;
    if (v < 32 && eed && eed.length) {
      try { mtextColumnsOf(eed, ent as CadMtext, this._mtextLinks ||= new Map(), o.selfH.toString(16).toUpperCase(), (ent as CadMtext).defH ?? NaN); }
      catch (e) { ParseWarn.skip("BaseDwgParser.mtextColumns", e); }
    }
    return ent;
  }
  // 【追加 0.8205】R2018 の MTEXT の段組み (背景の後: 注釈尺度でない印 B、その印があれば 版 BS・既定の印 B・(アプリのハンドルはハンドル部)・
  //   揃え BL・X の向き 3BD・挿入点 3BD・幅 BD・高さ BD・枠の幅 BD・枠の高さ BD・段の種類 BS、種類が 0 でなければ 段の数 BL・段の幅 BD・
  //   間 BD・高さ自動 B・逆向き B、動的 (2) で高さ自動でなければ段ごとの高さ BD × 段の数。acadrust (MPL-2.0) の read_mtext・LibreDWG の
  //   dwg.spec の情報)。DXF の 0.3434 (101 の埋め込みの物) と同じ値にする。0.8204 までは読まず、DWG の段組みの MTEXT は 1 段で出た
  _mtextColumns(r: DwgBitReader, mt: CadMtext) {
    try {
      if (!r.readBit()) return;   // 注釈尺度の MTEXT はここに無い
      r.readBS(); r.readBit(); r.readBL(); r.read3BD(); r.read3BD(); r.readBD();
      const defH = r.readBD();
      r.readBD(); r.readBD();
      const type = r.readBS();
      if (type > 0 && type <= 2) {
        const count = r.readBL(), width = r.readBD(), gutter = r.readBD(), auto = r.readBit(), reversed = r.readBit();
        if (!(count >= 0 && count <= 1000)) return;
        const heights: number[] = [];
        // 段の高さが負 (文字の範囲の高さを引いた値) のものは、AutoCAD の DXF と同じく 0 とする
        if (!auto && type === 2) for (let i = 0; i < count; i++) { const h = r.readBD(); heights.push(h > 0 ? h : 0); }
        if (width > 0 && Number.isFinite(width) && Number.isFinite(gutter)) {
          const c = { type, count: type === 2 && !(count > 0) ? Math.max(1, heights.length) : count, width, gutter, heights, auto: type === 1 ? true : auto, reversed };
          mt.cols = c;
        }
      }
      if (defH > 0 && Number.isFinite(defH)) mt.defH = defH;
    } catch (e) { ParseWarn.skip("BaseDwgParser.mtextColumns", e); }
  }
  _entText(o: DwgEntityHead): DwgEntityBody {   // CadText と ATTRIB (【追加 0.580】ATTRIB は文字の値を持つ)・【追加 0.973】ATTDEF
    const r = o.r, type = o.type, v = this.ver, pre = this.ver <= 14, T = () => this._entT(o), P0 = entityP0;
    let ent = null;
    // 【最重要バグ修正】以前はip=read3BD()で挿入点のみ読み、height・rotation等はスタブ値だった。
    // mathacad Dwg2004Parser.readText()(20.4.3 TEXT (1))の完全な実装を移植する。
    // dataFlagsビットフラグは「1の場合はデフォルト値を使い読み飛ばす、0の場合は値がストリームに存在する」という向きに注意。
    let insertPt, alignPt = null, rotationAngle = 0, oblique = 0, height, widthFactor = 1.0, hAlign = 0, vAlign = 0, gen = 0, textVal, ex: number[] | null = null, elev = 0;   // 【変更 0.8202】elev: 高さ (傾いた押し出しで使う)
    if (pre) {   // 【追加 0.580】R13・R14 は省略の無い並び
      elev = r.readBD();
      insertPt = r.read2RD();
      alignPt = r.read2RD();
      ex = r.read3BD();
      r.readBD(); oblique = r.readBD();   // 厚み・斜体の角度 (【変更 0.971】0.970 までは読み捨てた)
      rotationAngle = r.readBD();
      height = r.readBD();
      widthFactor = r.readBD();
      textVal = T();
      gen = r.readBS();   // 【変更 0.952】文字の向きの印 (2 左右の鏡像・4 上下の鏡像)。0.951 までは読み捨てていた
      hAlign = r.readBS();
      vAlign = r.readBS();
    } else {
      const dataFlags = r.readUnsignedByte();
      if ((dataFlags & 0x01) === 0) elev = r.readRD();
      insertPt = r.read2RD();
      if ((dataFlags & 0x02) === 0) alignPt = r.read2DD(insertPt[0], insertPt[1]);
      ex = r.readBE(); // 押し出しの向き (extrusion)
      r.readBT(); // 厚さ (thickness)
      if ((dataFlags & 0x04) === 0) oblique = r.readRD();   // 斜体の角度 (【変更 0.971】0.970 までは読み捨てた)
      if ((dataFlags & 0x08) === 0) rotationAngle = r.readRD();
      height = r.readRD();
      if ((dataFlags & 0x10) === 0) widthFactor = r.readRD();
      textVal = T();
      if ((dataFlags & 0x20) === 0) gen = r.readBS();
      if ((dataFlags & 0x40) === 0) hAlign = r.readBS();
      if ((dataFlags & 0x80) === 0) vAlign = r.readBS();
    }
    if (type === 2 || type === 3) {
      // 属性: R2010 以降は版 (R2018 は加えて種類)。隠す印 (フラグ 1) が立っていれば描かない
      if (v >= 24) r.readUnsignedByte();
      const mtType = v >= 32 ? r.readUnsignedByte() : 1;
      if (mtType > 1) {
        // 【追加 0.973】R2018 の複数行の属性 (種類 2 = ATTRIB・4 = ATTDEF)。仕様書 20.4.4: 埋め込みの MTEXT の欄が続く。
        // 【変更 0.2842】埋め込みの後ろ (注釈の欄) を読み飛ばしてタグ・印まで読み、1 行の属性と同じく隠す印 (1)・$ATTMODE・定数 (2) に従う。
        //   0.2841 までは並びが決まっていなかったので後ろを読まず、隠した属性も $ATTMODE = 0 の図面でも出し、ブロックの中の定数の属性は
        //   出さなかった。並びは LibreDWG 8a704bc (ODA に合わせた)。読めない・タグが妥当でないときは今までどおり (出す) にする
        let em = null, tag: string | null = null, af = 0;
        try { em = readDwgEmbeddedMtext(r, T); } catch (e) { ParseWarn.skip("BaseDwgParser.attribMtext", e); }
        if (em) {
          try {
            skipDwgEmbeddedMtextTail(r, T, v);
            const tg = T(); r.readBS(); const f = r.readUnsignedByte();
            if (/^[^\s\x00-\x1f]{1,255}$/.test(tg)) { tag = tg; af = f; }
          } catch (e) { ParseWarn.skip("BaseDwgParser.attribMtextTail", e); }
        }
        const layoutOwned = type === 3 && this._isLayoutOwned(o);
        if (tag !== null) {
          const am = this.headerVars && this.headerVars.attMode;
          if (am === 0 || (am !== 2 && (af & 1))) return null;
          if (type === 3 && !layoutOwned && !(af & 2)) return null;   // ブロックの中の定義は挿入の属性に置き換わる (定数は除く)
        } else if (type === 3 && !layoutOwned) return null;
        let txt = em?.text ? em.text : textVal;
        if (layoutOwned && tag !== null) txt = tag;   // 配置の空間の属性の定義はタグを出す (1 行と同じ)
        const at = em && Number.isFinite(em.ins[0]) ? em.ins : [insertPt[0], insertPt[1], 0];
        const rot = em && (em.xdir[0] !== 0 || em.xdir[1] !== 0) ? Math.atan2(em.xdir[1], em.xdir[0]) * 180 / Math.PI : rotationAngle * 180 / Math.PI;
        const mt = new CadMtext(new Point2D(at[0], at[1]), em && em.height > 0 ? em.height : height, txt, rot, em ? em.width : 0, em && em.attachment >= 1 && em.attachment <= 9 ? em.attachment : 1, "", P0());
        DwgHelpers.flipOcs(mt, ex);
        return mt;
      }
      const tag = T();   // タグ
      r.readBS();
      const af = r.readUnsignedByte();
      // 【変更 0.1212】図面の $ATTMODE (0 = 属性を出さない、1 = ふつう、2 = 隠す属性も出す) にも従う (DXF は 0.971 から)
      const am = this.headerVars && this.headerVars.attMode;
      if (am === 0 || (am !== 2 && (af & 1))) return null;
      // 【追加 0.973】属性の定義 (ATTDEF)。配置の空間 (モデル・レイアウト) ではタグを出す。ブロックの中では、挿入で属性 (ATTRIB) に
      // 置き換わるので出さない。ただし定数の属性 (フラグ 2) は ATTRIB を作らず定義の既定値がそのまま出る (DXF の 0.971 と同じ)
      if (type === 3) {
        if (this._isLayoutOwned(o)) textVal = tag;
        else if (!(af & 2)) return null;
      }
    }
    const pos = new Point2D(insertPt[0], insertPt[1]);
    const align = alignPt ? new Point2D(alignPt[0], alignPt[1]) : pos;
    ent = new CadText(pos, height, textVal, rotationAngle * 180 / Math.PI, widthFactor > 0 ? widthFactor : 1.0, "", hAlign, vAlign, align, P0());
    if (gen & 6) (ent as CadText).mirror = gen & 6;   // 【追加 0.952】DXF の 71 と同じ
    // 【追加 0.971】斜体の角度 (ラジアン)。DXF の 51 と同じに度で持つ
    // 【変更 0.977】左へ傾けた文字は 360° から引いた角度 (例 -15° は 345°) で書かれる。-180〜180 に直してから見る (0.976 は左へ傾けた文字をまっすぐに描いた)
    const obDeg = obliqueDeg(oblique * 180 / Math.PI);
    if (Number.isFinite(obDeg) && Math.abs(obDeg) > 1e-6 && Math.abs(obDeg) < 85) (ent as CadText).oblique = obDeg;
    return DwgHelpers.applyOcs(ent, ex, elev);   // 【変更 0.8202】傾いた押し出しも (高さ・幅係数・向きを合わせる)
  }
  _entInsert(o: DwgEntityHead): DwgEntityBody {   // CadInsert・MINSERT・【追加 0.973】ACAD_TABLE (仕様書 20.4.96: 先頭は INSERT と同じ並び)
    const r = o.r, type = o.type, v = this.ver, pre = this.ver <= 14, P0 = entityP0;
    let ent = null;
    const ip = r.read3BD();
    let sx = 1,
      sy = 1;
    if (pre) {
      sx = r.readBD(); sy = r.readBD(); r.readBD();
    } else {
      const d = r.readBB();
      if (d === 0) {
        sx = r.readRD();
        sy = r.readDD(sx);
        r.readDD(sx);
      } else if (d === 1) {
        sy = r.readDD(1);
        r.readDD(1);
      } else if (d === 2) {
        sx = r.readRD();
        sy = sx;
      }
    }
    const rot = r.readBD();
    const ex = r.read3BD();   // 【バグ修正 0.580】INSERT の押し出しは 3BD (BE ではない)。0.579 までの読み方では「属性あり」が必ず偽になっていた
    const hasAttribs = r.readBit();
    // 【変更 0.580】R2004 以降の属性の数は、属性があるときだけ入る
    const owned = (v >= 18 && hasAttribs) ? r.readBL() : 0;
    const p: DwgPending = { kind: type === 8 ? 'minsert' : 'insert', hasAttribs, owned };
    if (type === 8) { p.cols = r.readBS(); p.rows = r.readBS(); p.dx = r.readBD(); p.dy = r.readBD(); }
    this._pend = p;
    // 【追加 0.973】表は、表の形を描いた無名ブロック (*T) を挿入点へ平行移動して置く (ブロックの中身は回転・尺度を含んだ形。DXF の 0.971 と同じ)
    if (type === 1005) { ent = new CadInsert("", new Point2D(ip[0], ip[1]), 1, 1, 0, P0()); p.table = true; return ent; }
    ent = new CadInsert("", new Point2D(ip[0], ip[1]), sx, sy, rot * 180 / Math.PI, P0());
    // 【変更 0.953】並べる挿入 (MINSERT) は、並べ終えてから 1 つずつ裏返す (_entityTail)。0.952 までは先に裏返してから並べたので、
    // 押し出しが下向きの MINSERT の列が逆の向きへ並んだ (0.952 のレビュー G-8)
    if (type === 8 && (p.cols! > 1 || p.rows! > 1)) { p.ex = ex; p.ez = ip[2]; }
    else ent = DwgHelpers.applyOcs(ent, ex, ip[2]) as CadInsert;   // 【変更 0.8202】傾いた押し出しも
    return ent;
  }
  _entViewport(o: DwgEntityHead): DwgEntityBody {   // CadViewport
    const r = o.r, v = this.ver, pre = this.ver <= 14;
    let ent = null;
    const cx = r.readBD(),
      cy = r.readBD();
    r.readBD();
    const w = r.readBD(),
      h = r.readBD();
    if (pre) return null;   // R13・R14 のビューポートは見る範囲を拡張データに持つ (読まない)
    const viewTarget = r.read3BD();
    const viewDir = r.read3BD(); // 視線の向き (view direction)
    const twistRad = r.readBD(); // twist (ラジアン)
    const viewHeight = r.readBD();
    r.readBD(); r.readBD(); r.readBD(); r.readBD(); // レンズの長さ・前と後ろのクリップ・スナップの角度
    const viewCenter = r.read2RD();
    const modelCenterX = viewCenter[0] + viewTarget[0];
    const modelCenterY = viewCenter[1] + viewTarget[1];
    ent = new CadViewport(0, new Point2D(cx, cy), w, h, new Point2D(modelCenterX, modelCenterY), viewHeight);
    // 【追加 0.1179】このビューポートだけで凍結した画層の数と状態のフラグ (仕様書 20.4.40。後ろのハンドルの区画で画層と切り抜きの境界を引く)。
    // 0.1178 までは見る範囲の後ろを読み捨て、用紙空間でビューポートごとに隠した画層も全部出し、多角形のビューポートも四角で切った (DXF は 0.971 から)
    // 本体がここで切れている壊れた図面でも、見る範囲までで今までどおり描く (凍結・切り抜きは無し)
    try {
      r.read2RD(); r.read2RD(); r.read2RD();   // スナップの基点・スナップの間隔・グリッドの間隔
      r.readBS();   // 円のズーム (circle zoom)
      if (v >= 21) r.readBS();   // グリッドの主線 (grid major)
      const frozenCount = r.readBL();
      const vpStatus = r.readBL();
      this._pend = { kind: 'viewport', frozenCount, vpStatus };
    } catch (e) { ParseWarn.skip('BaseDwgParser.viewport', e); }
    // 【追加 0.953】ビューの傾き (DXF は 0.706 から)。0.952 までは DWG では読み捨て、傾けたビューポート (道路・河川の平面図を用紙に
    // 沿わせたもの) も傾けずに描いた (0.952 のレビュー G-4)
    if (Number.isFinite(twistRad) && Math.abs(twistRad) > 1e-9) {
      const twDeg = twistRad * 180 / Math.PI;
      if (Math.abs(twDeg % 360) > 1e-9) { (ent as CadViewport).twist = twDeg; (ent as CadViewport).target = new Point2D(viewTarget[0], viewTarget[1]); }
    }
    const tilt = CadViewport.tiltOf(viewDir[0], viewDir[1], viewDir[2], viewTarget[2]);   // 本体の直しに合わせた
    if (tilt) { (ent as CadViewport).tilt = tilt; (ent as CadViewport).target = new Point2D(viewTarget[0], viewTarget[1]); }
    return ent;
  }
  _entPoint(o: DwgEntityHead): DwgEntityBody {   // CadPoint (20.4.28 POINT)
    const r = o.r, P0 = entityP0;
    let ent = null;
    const px = r.readBD(),
      py = r.readBD();
    ent = new CadPoint(new Point2D(px, py), P0());
    try { r.readBD(); r.readBT(); r.readBE(); const a = r.readBD(); if (a && Number.isFinite(a)) (ent as CadPoint).ang = a * 180 / Math.PI; } catch { /* 角度が読めなければ 0 */ }   // 【追加 0.13911】
    return ent;
  }
  _entSolid(o: DwgEntityHead): DwgEntityBody {   // CadSolid (20.4.30 SOLID)・TRACE (【追加 0.580】同じ並び)
    const r = o.r, P0 = entityP0;
    let ent = null;
    r.readBT(); // 厚さ (thickness)
    const elev = r.readBD(); // 高さ (elevation)
    const c1 = r.read2RD(),
      c2 = r.read2RD(),
      c3 = r.read2RD(),
      c4 = r.read2RD();
    const ex = r.readBE(); // 押し出しの向き (extrusion)
    ent = new CadSolid(new Point2D(c1[0], c1[1]), new Point2D(c2[0], c2[1]), new Point2D(c3[0], c3[1]), new Point2D(c4[0], c4[1]), P0());
    return DwgHelpers.applyOcs(ent, ex, elev);   // 【変更 0.8202】傾いた押し出しも
  }
  _entEllipse(o: DwgEntityHead): DwgEntityBody {   // CadEllipse (20.4.36 ELLIPSE)
    const r = o.r, P0 = entityP0;
    let ent = null;
    const ecx = r.readBD(),
      ecy = r.readBD();
    r.readBD(); // cz
    const smX = r.readBD(),
      smY = r.readBD();
    r.readBD(); // 短軸の Z (smAxisZ)
    const eEx = r.read3BD(); // 押し出しの向き (extrusion)
    const axisRatio = r.readBD(),
      eSa0 = r.readBD(),
      eEa0 = r.readBD();
    const [eSa, eEa] = DwgHelpers.ellipseParams(eSa0, eEa0, Math.abs(eEx[0]) < 1e-6 && Math.abs(eEx[1]) < 1e-6 ? eEx[2] : 1);   // 【変更 0.953】G-9
    ent = new CadEllipse(new Point2D(ecx, ecy), new Point2D(smX, smY), axisRatio, eSa, eEa, P0());
    return ent;
  }
  _entSpline(o: DwgEntityHead): DwgEntityBody {   // CadSpline (20.4.37 SPLINE)。【追加 0.1214】つる巻き (HELIX) も前半は SPLINE と同じ並び (LibreDWG の dwg2.spec)。軸などの後半は使わない (DXF も同じ)
    const r = o.r, v = this.ver, P0 = entityP0;
    let ent = null;
    let scenario = r.readBL();
    let fitClosed = false;   // 【追加 0.970】
    // 【バグ修正 0.580】R2013 以降はフラグとパラメータ化の BL が 2 つ増え、種類もこの 2 つで決まる
    let kp = 0;   // 【追加 0.8206】媒介変数の取り方 (0 弦の長さ・1 平方根・2 等間隔・15 自分で決めた)
    if (v >= 27) {
      const fl = r.readBL();
      kp = r.readBL();
      if (fl & 1) scenario = 2;
      if (kp === 15) scenario = 1;
      fitClosed = (fl & 4) !== 0;   // 【追加 0.970】閉じた曲線 (仕様書 20.4.40 の Spline flags 1 の 4)。通過点だけの閉じた曲線を閉じて作る
    }
    const degree = r.readBL();
    const knots = [],
      controlPoints = [],
      fitPoints = [];
    const weights: number[] = [];   // 【追加 0.857】
    let flags = 0;
    let tan0: Point2D | null = null, tan1: Point2D | null = null, tz = [0, 0];
    const fitZ: number[] = [];
    if (scenario === 2) {
      r.readBD(); // フィットの許容差
      const bt = r.read3BD(), et = r.read3BD();   // 【変更 0.968】両端の接線 (通過点を通る曲線を作るのに使う。C-1)
      tan0 = new Point2D(bt[0], bt[1]); tan1 = new Point2D(et[0], et[1]);
      tz = [bt[2], et[2]];
      const numFitPts = r.readBL();
      if (!(numFitPts <= DWG_POLY_POINTS)) throw new RangeError('SPLINE の件数が大きすぎます');   // 【追加 0.857】上の LWPOLYLINE と同じ
      for (let i = 0; i < numFitPts; i++) {
        const fx = r.readBD(),
          fy = r.readBD();
        fitZ.push(r.readBD());   // 【変更 0.8206】高さも弦の長さに使う
        fitPoints.push(new Point2D(fx, fy));
      }
    } else { // 場合 1 (scenario 1)
      const rational = r.readBit(),
        closed = r.readBit(),
        periodic = r.readBit();
      r.readBD(); // ノットの許容差
      r.readBD(); // 制御点の許容差
      const numKnots = r.readBL(),
        numCtrlPts = r.readBL(),
        weightPresent = r.readBit();
      if (!(numKnots <= DWG_POLY_POINTS && numCtrlPts <= DWG_POLY_POINTS)) throw new RangeError('SPLINE の件数が大きすぎます');   // 【追加 0.857】
      if (closed) flags |= 1;
      if (periodic) flags |= 2;
      if (rational) flags |= 4;
      for (let i = 0; i < numKnots; i++) knots.push(r.readBD());
      for (let i = 0; i < numCtrlPts; i++) {
        const px = r.readBD(),
          py = r.readBD();
        r.readBD(); // pz
        controlPoints.push(new Point2D(px, py));
        // 【バグ修正 0.580】重みは制御点ごとに続けて入る (0.579 は全部の制御点の後ろとして読み、有理スプラインの点が壊れた)
        if (weightPresent) weights.push(r.readBD());
      }
    }
    // 【追加 0.968】通過点だけのスプライン (AutoCAD の「通過点」で描いたもの) は、通過点を通る 3 次の曲線の制御点を作る。
    // 0.967 までは通過点を直線でつないだ (0.967 のレビューの C-1)
    // 【追加 0.13901】周期のスプライン (制御点 n 個・ノット n+1 個) を開いた形にする
    const n = controlPoints.length;
    if (degree >= 1 && n > degree && knots.length === n + 1) {
      const T = knots[n] - knots[0], at = (j: number) => knots[((j % n) + n) % n] + Math.floor(j / n) * T;
      const full = Array.from({ length: n + 2 * degree + 1 }, (_, i) => at(i - degree));
      knots.length = 0; knots.push(...full);
      controlPoints.unshift(...controlPoints.slice(n - degree));
      if (weights.length === n) weights.unshift(...weights.slice(n - degree));
    }
    const fit = scenario === 2 && controlPoints.length === 0 && fitPoints.length >= 2 ? fromFitPointsRef(fitPoints, tan0, tan1, fitClosed, { z: fitZ, t0z: tz[0], t1z: tz[1], param: kp }) : null;
    const sp = fit ? new CadSpline(3, flags, fit.knots, fit.ctrl, fitPoints, P0()) : new CadSpline(degree, flags, knots, controlPoints, fitPoints, P0());
    ent = sp;
    // 【追加 0.857】有理スプラインの重みを持つ (DXF の 0.706 と同じ条件)。0.802 までは読み捨てたので、同じ図面でも DWG では
    // 重みが 1 でない区間 (円弧・楕円を表す曲線など) の形が DXF と違った (0.802 のレビューの C7)
    if (weights.length === controlPoints.length && weights.every(w => w > 0 && Number.isFinite(w)) && weights.some(w => w !== 1)) sp.weights = weights;
    return ent;
  }
  _entDimension(o: DwgEntityHead): DwgEntityBody {   // CadDimension各種(ORDINATE/LINEAR/ALIGNED/ANG3PT/ANG2LN/RADIUS/DIAMETER)・【追加 0.973】ARC_DIMENSION
    const r = o.r, type = o.type, v = this.ver, T = () => this._entT(o), P0 = entityP0;
    let ent = null;
    // LibreDWG dwg.spec COMMON_ENTITY_DIMENSION に基づく。
    // 【バグ修正 0.131】R2010 以降は先頭に class_version (RC) が 1 バイト増える。
    // R2007 以前には無いフィールドなので、付けると逆に壊れる (実測: house_plan.dwg / AC1021)。
    if (v >= 24) r.readUnsignedByte(); // class_version (280)。R2010 から
    r.read3BD(); // 押し出しの向き (210)
    const textMid = r.read2RD(); // 文字の中点 (11 の x,y)
    r.readBD(); // 高さ (31)
    r.readUnsignedByte(); // flag1 (RC)
    const userText = T(); // user text (1)。【バグ修正 0.580】R2007 以降は文字列のストリームにある。0.579 はデータのビットから読み、値が壊れていた
    r.readBD(); // 文字の回転 (53)
    r.readBD(); // 水平の向き (51)
    r.readBD(); r.readBD(); r.readBD(); // 挿入の倍率 (ins_scale)
    r.readBD(); // 挿入の回転 (ins_rotation)
    let actual = NaN;
    if (v >= 15) {
      r.readBS(); r.readBS(); r.readBD();
      actual = r.readBD();
    }
    if (v >= 21) { r.readBit(); r.readBit(); r.readBit(); }
    r.read2RD(); // 12
    const dimTypeMap: Record<number, number> = {
      20: 6,
      21: 0,
      22: 1,
      23: 5,
      24: 2,
      25: 4,
      26: 3,
      1013: 4   // 【追加 0.4142】折り曲げ半径寸法は半径として扱う (絵は寸法のブロック)
    };
    const dimType = dimTypeMap[type] !== undefined ? dimTypeMap[type] : 0;
    // 【追加 0.580】種類ごとの尾部。寸法のブロックが無い図面でも、定義点から寸法線を引ける
    let def = textMid, fp1 = null, fp2 = null, rot = NaN;
    // P3 は 3 次元の点を読む。toP はその x, y を図面の点にする
    const P3 = () => r.read3BD();
    const toP = (a: number[]) => new Point2D(a[0], a[1]);
    try {
      if (type === 1013) {               // 【追加 0.4142】折り曲げ半径寸法 (LARGE_RADIAL_DIMENSION): 定義点・弦の点・折り曲げの角度・仮の中心・折り曲げの点 (LibreDWG の dwg.spec)
        const a = P3();
        P3(); r.readBD(); P3(); P3();
        def = a;
      } else if (type === 1003) {               // 【追加 0.973】弧の長さ (仕様書 20.4.19): 寸法線の弧の点・延長線 1・2・中心・部分か・始め・終わりの角度・引出線
        const c = P3(), a = P3(), b = P3();
        P3();
        r.readBit(); r.readBD(); r.readBD(); r.readBit(); P3(); P3();
        def = c; fp1 = a; fp2 = b;
      } else if (type === 21 || type === 22) {   // LINEAR・ALIGNED
        const a = P3(), b = P3(), c = P3();
        r.readBD();   // 延長線の角度
        if (type === 21) rot = r.readBD();
        def = c; fp1 = a; fp2 = b;
      } else if (type === 20) {           // ORDINATE
        const c = P3(), a = P3(), b = P3();
        r.readUnsignedByte();
        def = c; fp1 = a; fp2 = b;
      } else if (type === 23) {           // ANG3PT
        const c = P3(), a = P3(), b = P3();
        P3();
        def = c; fp1 = a; fp2 = b;
      } else if (type === 24) {           // ANG2LN
        r.read2RD();
        const a = P3(), b = P3();
        P3();
        const c = P3();
        def = c; fp1 = a; fp2 = b;
      } else {                            // RADIUS は 10・15、DIAMETER は 15・10 の順 (見本の DXF と比べて確かめた)
        const a = P3(), b = P3();
        r.readBD();
        def = type === 25 ? a : b;
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.dimension", e); }
    ent = new CadDimension("", toP(def), new Point2D(textMid[0], textMid[1]), fp1 ? toP(fp1) : null, fp2 ? toP(fp2) : null, dimType, userText, actual, rot, P0());
    return ent;
  }
  _entPolyline(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】POLYLINE_2D・3D
    const r = o.r, type = o.type, v = this.ver, P0 = entityP0;
    let closed = false, ex: number[] | undefined, dsw = 0, dew = 0, segDash = false, ez = 0;
    if (type === 15) {
      const f = r.readBS();
      r.readBS();
      dsw = r.readBD(); dew = r.readBD();   // 【変更 0.953】既定の幅 (G-10)
      r.readBT();
      ez = r.readBD();   // 【変更 0.8202】高さ (傾いた押し出しで使う)
      ex = r.readBE();
      closed = (f & 1) !== 0;
      segDash = (f & (8 | 16 | 64 | 128)) === 0;   // 【追加 0.2841】線種の生成 (128) が無い 2D ポリライン
    } else {
      r.readUnsignedByte();
      closed = (r.readUnsignedByte() & 1) !== 0;
    }
    // Owned Object Count は R2004 から (R2000 で読むと大半の 2D ポリラインが落ちる。ezdwg の CHANGELOG の失敗の型)
    const owned = v >= 18 ? r.readBL() : 0;
    this._pend = { kind: type === 15 ? 'poly2d' : 'poly3d', owned, closed, ex, ez, dsw, dew, segDash };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entPolyFaceMesh(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】POLYLINE_PFACE
    const r = o.r, v = this.ver, P0 = entityP0;
    const nv = r.readBS(), nf = r.readBS();
    this._pend = { kind: 'pface', m: nv, n: nf, owned: v >= 18 ? r.readBL() : 0 };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entPolygonMesh(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】POLYLINE_MESH
    const r = o.r, v = this.ver, P0 = entityP0;
    const mFlags = r.readBS(); r.readBS();   // 【変更 0.977】旗 (DXF の 70。1 = M の向きに閉じる・32 = N の向きに閉じる) を残す
    const m = r.readBS(), n = r.readBS();
    r.readBS(); r.readBS();
    this._pend = { kind: 'mesh', m, n, owned: v >= 18 ? r.readBL() : 0, flags: mFlags };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entFace3d(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】3DFACE。見える辺を線で描く
    const r = o.r, pre = this.ver <= 14, P0 = entityP0;
    let p1, p2, p3, p4, inv = 0;
    if (pre) {
      p1 = r.read3BD(); p2 = r.read3BD(); p3 = r.read3BD(); p4 = r.read3BD();
      inv = r.readBS();
    } else {
      const noFlags = r.readBit(), zZero = r.readBit();
      const x = r.readRD(), y = r.readRD(), z = zZero ? 0 : r.readRD();
      p1 = [x, y, z];
      const dd = (q: number[]) => [r.readDD(q[0]), r.readDD(q[1]), r.readDD(q[2])];
      p2 = dd(p1); p3 = dd(p2); p4 = dd(p3);
      if (!noFlags) inv = r.readBS();
    }
    return DwgHelpers.faceEdges([p1, p2, p3, p4], inv, P0());
  }
  _entLeader(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】LEADER。【変更 0.1211】矢印とスプラインの引出線も描く
    const r = o.r, v = this.ver, P0 = entityP0;
    let ent = null;
    // 並び (LibreDWG の dwg.spec の LEADER と照らした): 不明 B・注記の種類 BS・線の種類 BS (0 直線・1 スプライン)・点の数 BL・点 3BD…・
    // 原点・押し出し・X の向き・挿入点のずれ 3BD×4・(R13c3 以降) 端の投影 3BD・(R13・R14) DIMGAP BD・(R2007 まで) 枠の高さ・幅 BD×2・
    // 引っかけ線の向き B・矢印あり B・矢印の種類 BS・(R13・R14) DIMASZ BD。0.1210 までは点だけ読んで折れ線にし、矢印を描かなかった (DXF は 0.971 から描く)
    r.readBit();
    const annType = r.readBS();   // 【変更 0.8204】注記の種類 (DXF の 73: 0 文字・1 公差・2 ブロック・3 無し) も使う
    const pathType = r.readBS();
    const n = r.readBL();
    if (!(n >= 0 && n <= DWG_ITEM_COUNT)) return null;
    const verts = [];
    for (let i = 0; i < n; i++) { const q = r.read3BD(); verts.push(new CadPolyline.Vertex(new Point2D(q[0], q[1]), 0)); }
    if (verts.length < 2) return null;
    ent = new CadPolyline(verts, false, P0());
    try {
      r.read3BD(); r.read3BD();
      const xd = r.read3BD();
      r.read3BD();
      if (v >= 14) r.read3BD();      // 端の投影 (R13c3 から。AC1012 には無い)
      if (v <= 14) r.readBD();       // DIMGAP
      if (v <= 21) { r.readBD(); r.readBD(); }   // 枠の高さ・幅 (R2010 からは無い)
      const same = r.readBit();
      const arrow = r.readBit();
      const arrowType = r.readBS();
      const asz = v <= 14 ? r.readBD() : 0;
      const pts = verts.map(x => x.point);
      // 【追加 0.8204】引っかけ線 (文字へ水平に折れる短い線)。DWG は頂点に持たず、AutoCAD は描くときに足す (DXF には足した頂点を書く)。
      //   R2000 からは印が無く、文字・公差の直線の引出線で最後の区間と X の向きの角度が 15° を超えるときに付く (acadrust の
      //   derived_hookline_enabled、MPL-2.0 の情報)。R13・R14 は矢印の種類の 8。足す頂点は最後の頂点から X の逆向き (引っかけ線の向きの印が 1 なら X の向き) に矢印の大きさだけ離れた所。
      //   0.8203 までは足さず、omd-test-drawings の ldrhook などで文字の前の短い水平の線が無かった
      let hook: Point2D | null = null;
      if (pathType !== 1 && pts.length >= 2 && (annType === 0 || annType === 1)) {
        const a = pts[pts.length - 2], b = pts[pts.length - 1], sx = b.x - a.x, sy = b.y - a.y;
        const xl = Math.hypot(xd[0], xd[1]), sl = Math.hypot(sx, sy);
        if (xl > 1e-12 && sl > 1e-12) {
          const ux = xd[0] / xl, uy = xd[1] / xl;
          let ang = Math.acos(Math.max(-1, Math.min(1, (sx * ux + sy * uy) / sl))) * 180 / Math.PI;
          if (ang > 90) ang = 180 - ang;
          const on = v <= 14 ? (arrowType & 8) !== 0 : ang > 15 + 1e-8;
          if (on) hook = same ? new Point2D(-ux, -uy) : new Point2D(ux, uy);
        }
      }
      this._pend = { kind: 'leader', leader: { pts, spline: pathType === 1, arrow, asz, hook } };
    } catch (e) { ParseWarn.skip("BaseDwgParser.leader", e); }
    return ent;
  }
  _entMline(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】MLINE。【変更 0.4161】多重線スタイルどおりに組み立てる (mline.ts)
    const r = o.r, P0 = entityP0;
    r.readBD();   // 尺度
    r.readUnsignedByte();   // 揃え
    r.read3BD(); r.read3BD();   // 基点・押し出し
    const oc = r.readBS(), ls = r.readUnsignedByte(), nv = r.readBS();
    if (!(ls <= 64 && nv <= DWG_ITEM_COUNT)) return null;
    const verts: MlineVertex[] = [];
    for (let i = 0; i < nv; i++) {
      const q = r.read3BD(), dv = r.read3BD(), mi = r.read3BD();
      const params: number[][] = [];
      for (let j = 0; j < ls; j++) {
        const ns = r.readBS();
        if (ns > 1024) return null;
        const list: number[] = [];
        for (let k = 0; k < ns; k++) list.push(r.readBD());
        params.push(list);
        const na = r.readBS();
        if (na > 1024) return null;
        for (let k = 0; k < na; k++) r.readBD();
      }
      verts.push({ pos: new Point2D(q[0], q[1]), dir: new Point2D(dv[0], dv[1]), miter: new Point2D(mi[0], mi[1]), params });
    }
    // DWG の 71 の印: 1 頂点あり・2 閉じる (DXF と同じ)。0.4160 までは 3 のときだけ閉じた
    this._pend = { kind: 'mline', mline: { verts, n: ls, flags: oc } };
    return P0();
  }

  _entHatch(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】HATCH
    const r = o.r, stringReader = o.sr, v = this.ver, P0 = entityP0;
    let ent = null;
    // 【変更 0.970】R14 (クラス番号の HATCH) も読む。R2004 より前の並びはグラデーションが無いだけ (仕様書 20.4.75 の Common の部分)。
    // 0.969 までは R13・R14 の塗りつぶしを描かなかった
    ent = readDwgHatch(r, stringReader, v, P0());
    return ent;
  }
  _entMPolygon(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.1171】MPOLYGON。HATCH に似た並び (dwg-hatch.ts の readDwgMPolygon)。
    const r = o.r, stringReader = o.sr, v = this.ver, P0 = entityP0;
    // 塗り (または模様) を塗りの色で、境界の輪郭線を図形の色で描く
    const mp: MPolygonTail = {};
    const h = readDwgMPolygon(r, stringReader, v, P0(), mp);
    this._pend = { kind: 'mpolygon', fill: mp.fill || null };
    return mpolygonParts(h, mp.loops || [], P0(), mp.extrusion, mp.closed);
  }
  _entXline(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.973】RAY・XLINE (仕様書 20.4.42・43: 点 3BD・向き 3BD)。画面の端まで伸ばして描く
    const r = o.r, type = o.type, P0 = entityP0;
    let ent = null;
    const p = r.read3BD(), d = r.read3BD();
    if (!(d[0] !== 0 || d[1] !== 0)) return null;
    ent = new CadXline(new Point2D(p[0], p[1]), new Point2D(d[0], d[1]), type === 40, P0());
    return ent;
  }
  _entTolerance(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.973】TOLERANCE (仕様書 20.4.49)。R13・R14 は高さと隙間を持つ。R2000 からは寸法スタイルから
    const r = o.r, pre = this.ver <= 14, T = () => this._entT(o), P0 = entityP0;
    let height = 0, gap = -1;
    if (pre) { r.readBS(); height = r.readBD(); gap = r.readBD(); }
    const ins = r.read3BD(), xdir = r.read3BD();
    r.read3BD();   // 押し出し
    const text = T();
    if (!text) return null;
    this._pend = { kind: 'tolerance', tol: { text, ins, xdir: (xdir[0] !== 0 || xdir[1] !== 0) ? xdir : [1, 0, 0], height, gap } };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entMultiLeader(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.973】MULTILEADER (仕様書 20.4.48・20.4.86)
    const r = o.r, v = this.ver, T = () => this._entT(o), P0 = entityP0;
    const ml = readDwgMLeader(r, T, v);
    this._pend = { kind: 'mleader', ml };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entUnderlay(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.1225】PDF・DWF・DGN の下敷き。0.1224 までは代理図形 (たいてい空) だけで何も出なかった
    const r = o.r, type = o.type, P0 = entityP0;
    // 並び (libdxfrw の DRW_Underlay::parseDwg): 押し出し 3BD、挿入点 3BD、回転 BD (ラジアン)、尺度 3BD、印 RC、明るさ RC、薄め RC、
    // 切り抜きの点の数 BL と 2RD の列。R2010 から印の 0x10 (内側を抜く) があれば BS と 2RD の列が続く。ハンドル部に定義 (ファイル名)
    r.read3BD();
    const ins = r.read3BD(), rot = r.readBD(), sx = r.readBD(), sy = r.readBD();
    r.readBD();
    const uflags = r.readUnsignedByte(); r.readUnsignedByte(); r.readUnsignedByte();
    const n = r.readBL();
    if (!(n >= 0 && n <= DWG_POLY_POINTS)) return null;
    const clip: number[][] = [];
    for (let i = 0; i < n; i++) clip.push(r.read2RD());
    if (![...ins, rot, sx, sy].every(Number.isFinite) || !clip.every(q => Number.isFinite(q[0]) && Number.isFinite(q[1]))) return null;
    this._pend = { kind: 'underlay', ul: { type: ['PDFUNDERLAY', 'DWFUNDERLAY', 'DGNUNDERLAY'][type - 1007], ins, sx, sy, rot, clip, off: (uflags & 2) === 0 } };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entImageFrame(o: DwgEntityHead): DwgEntityBody {   // 【追加 0.580】IMAGE・WIPEOUT。画像の本体は DWG の中に無いので枠だけを描く
    const r = o.r, type = o.type, v = this.ver, P0 = entityP0;
    r.readBL();
    const ins = r.read3BD(), u = r.read3BD(), vv = r.read3BD();
    const size = r.read2RD();
    if (type === 1002) {
      // 【変更 0.973】WIPEOUT は下を隠す多角形 (仕様書 20.4.80 の切り抜きの境界)。点は画素の座標 (-0.5〜0.5) で、
      // 世界の座標は 挿入点 + u×(x + 0.5) + v×(高さ − 0.5 − y) (見本の DXF と比べて確かめた)。0.972 までは描かなかった
      const dp = r.readBS();
      r.readBit(); r.readUnsignedByte(); r.readUnsignedByte(); r.readUnsignedByte();
      if (v >= 24) r.readBit();
      const ct = r.readBS();
      const raw: number[][] = [];
      if (ct === 1) { const a = r.read2RD(), b = r.read2RD(); raw.push(a, [b[0], a[1]], b, [a[0], b[1]]); }
      else { const n = r.readBL(); if (!(n >= 3 && n <= DWG_POLY_POINTS)) return null; for (let i = 0; i < n; i++) raw.push(r.read2RD()); }
      const sy = size[1] > 0 ? size[1] : 1;
      const pts = raw.map(q => new Point2D(ins[0] + u[0] * (q[0] + 0.5) + vv[0] * (sy - 0.5 - q[1]), ins[1] + u[1] * (q[0] + 0.5) + vv[1] * (sy - 0.5 - q[1])));
      if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop();
      if (pts.length < 3) return null;
      return new CadWipeout(pts, (dp & 2) !== 0, P0());
    }
    // 【追加 0.1180】切り抜いた画像は、枠を切り抜きの輪にする (WIPEOUT と同じ並び。DXF は 0.971 から)。読めなければ今までどおり全体の枠
    let clip: number[][] | undefined, clipPx: number[][] | undefined, show = true, inverted = false;
    try {
      const dp = r.readBS();
      show = (dp & 1) !== 0;   // 【追加 0.4162】画像を見せる印 (DXF の 70 の 1)
      const clipping = r.readBit();
      r.readUnsignedByte(); r.readUnsignedByte(); r.readUnsignedByte();   // 明るさ・コントラスト・淡色
      const inv = v >= 24 ? r.readBit() : 0;   // 切り抜きの内外 (1 = 反転)
      const ct = r.readBS();
      const raw: number[][] = [];
      if (ct === 1) { const a = r.read2RD(), b = r.read2RD(); raw.push(a, [b[0], a[1]], b, [a[0], b[1]]); }
      else { const n = r.readBL(); if (n >= 3 && n <= DWG_POLY_POINTS) for (let i = 0; i < n; i++) raw.push(r.read2RD()); }
      if ((dp & 4) && clipping && raw.length >= 3) {
        inverted = !!inv;
        clipPx = raw.map(q => [q[0], q[1]]);   // 【追加 0.4162】画素の座標のまま (四角なら画像のその部分を描く)
        const sy = size[1] > 0 ? size[1] : 1;
        clip = raw.map(q => [ins[0] + u[0] * (q[0] + 0.5) + vv[0] * (sy - 0.5 - q[1]), ins[1] + u[1] * (q[0] + 0.5) + vv[1] * (sy - 0.5 - q[1])]);
        const f = clip[0], l = clip[clip.length - 1];
        if (clip.length > 3 && f[0] === l[0] && f[1] === l[1]) clip.pop();
        if (!clip.every(q => Number.isFinite(q[0]) && Number.isFinite(q[1]))) clip = undefined;
      }
    } catch (e) { ParseWarn.skip('BaseDwgParser.image', e); }
    this._pend = { kind: 'image', ins, uPx: u, vPx: vv, size, clip, clipPx, show, inverted };
    return P0();   // 後で _entityTail が _pend から組み立てる (属性だけを返す)
  }
  _entMesh(o: DwgEntityHead): DwgEntityBody {
    const r = o.r, P0 = entityP0;
    // 【追加 0.1214】MESH (細分割メッシュ)。LibreDWG (GPLv3+、Copyright (C) Free Software Foundation, Inc.) の dwg2.spec の並び:
    // 版 BS・水密 B・細分割の頂点数 BL、頂点数 BL と頂点 3BD、面の並びの長さ BL と並び BL、辺の数 BL と両端 BL×2。DXF (0.971) と同じく線で描く
    r.readBS(); r.readBit(); r.readBL();
    const nv = r.readBL();
    if (!(nv >= 1 && nv <= DWG_POLY_POINTS)) return null;
    const pts: Point2D[] = [];
    for (let i = 0; i < nv; i++) { const q = r.read3BD(); pts.push(new Point2D(q[0], q[1])); }
    const nf = r.readBL();
    if (!(nf >= 0 && nf <= DWG_POLY_POINTS)) return null;
    const faces: number[] = [];
    for (let i = 0; i < nf; i++) faces.push(r.readBL());
    const ne = r.readBL();
    if (!(ne >= 0 && ne <= DWG_POLY_POINTS)) return null;
    const edges: number[] = [];
    for (let i = 0; i < ne; i++) { edges.push(r.readBL()); edges.push(r.readBL()); }
    return buildMesh(pts, faces, edges, P0());
  }
  /**
   * 【追加 0.4143】円弧に沿う文字 (ARCALIGNEDTEXT、Express Tools の ARCTEXT)。0.4142 までは代理図形が頼りで、代理図形の無い図面では
   * 何も出なかった (DXF は 0.1224 から描く)。並びは LibreDWG (GPL-3.0) の dwg2.spec: 高さ・幅の倍率・字間 (数を文字で)・スタイル・書体・
   * 大きな書体・文字・円弧からの離れ・右と左の空き (数を文字で)・中心 3BD・半径 BD・始めと終わりの角度 BD (弧度)・押し出し 3BD・円弧の色 BL・
   * 文字の集合・ピッチ・SHX・太字・斜体・下線・揃え・逆・ウィザード・位置・向き (BS)。描くのは DXF と同じ buildArcText
   */
  _entArcText(o: DwgEntityHead): DwgEntityBody {
    const r = o.r, T = () => this._entT(o);
    const num = (s: string) => { const x = parseFloat(s); return Number.isFinite(x) ? x : NaN; };
    const height = num(T()), wf = num(T()), charSp = num(T());
    const style = T(); T(); T();
    const text = T();
    const offArc = num(T()), offRight = num(T()), offLeft = num(T());
    const c = r.read3BD(), radius = r.readBD(), sa = r.readBD(), ea = r.readBD();
    r.read3BD(); r.readBL();
    for (let i = 0; i < 6; i++) r.readBS();   // 文字の集合・ピッチ・SHX・太字・斜体・下線
    const align = r.readBS(), reverse = r.readBS();
    r.readBS();
    const position = r.readBS(), direction = r.readBS();
    const D = 180 / Math.PI;
    const t = buildArcText({
      text, center: new Point2D(c[0], c[1]), radius, startDeg: sa * D, endDeg: ea * D,
      height: height > 0 ? height : 2.5, wf: wf > 0 ? wf : 1, charSp: Number.isFinite(charSp) ? charSp : 0,
      offArc: offArc || 0, offRight: offRight || 0, offLeft: offLeft || 0,
      reverse: reverse !== 0, direction, align, position, style,
    }, entityP0());
    return t.length ? t : null;
  }
  /** 【追加 0.4144】形 (SHAPE、仕様書 20.4.32): 挿入点 3BD・大きさ BD・向き BD (弧度)・幅 BD・斜め BD・厚さ BD・形の番号 BS・押し出し 3BD。
   * 形の絵は図面の外の .shx にあるので、四角の印だけを描き、数を読み取りの記録に出す。0.4143 までは何も出さず、数も出さなかった */
  _entShape(o: DwgEntityHead): DwgEntityBody {
    const r = o.r;
    const p = r.read3BD(), size = r.readBD(), rot = r.readBD();
    const out = buildShapeMark(new Point2D(p[0], p[1]), size, rot * 180 / Math.PI, entityP0());
    if (out) ParseWarn.shapes++;
    return out;
  }
  /**
   * 【追加 0.4146】地理位置の印 (GEOPOSITIONMARKER、R2014 から。クラスの DXF 名は POSITIONMARKER)。0.4145 までは何も出さなかった。
   * 並びは LibreDWG (GPL-3.0) の dwg2.spec: 版 BL・位置 3BD・半径 BD・メモ T・引出しの隙間 BD・文字を見せる B・揃え RC・枠の文字 B
   * (立てば埋め込みの MTEXT。R2018 の複数行の属性と同じ欄)。LibreDWG でも見本で確かめていない (debugging の扱い) ので、値が壊れていれば
   * 描かない。描くのは 位置の円 (半径)・文字 (埋め込みの MTEXT か、無ければメモ)・位置から文字への線
   */
  _entPositionMarker(o: DwgEntityHead): DwgEntityBody {
    const r = o.r, T = () => this._entT(o);
    r.readBL();
    const p = r.read3BD(), rad = r.readBD();
    const notes = T();
    r.readBD();
    const visible = r.readBit();
    r.readUnsignedByte();
    const framed = r.readBit();
    let em: ReturnType<typeof readDwgEmbeddedMtext> | null = null;
    if (framed) { try { em = readDwgEmbeddedMtext(r, T); } catch (e) { ParseWarn.skip('BaseDwgParser.positionMarker', e); } }
    if (!p.every(x => Number.isFinite(x) && Math.abs(x) < 1e12) || !(rad >= 0 && rad < 1e12)) return null;
    const P0 = entityP0, at = new Point2D(p[0], p[1]);
    const out: CadEntity[] = [new CadPoint(at, P0())];
    if (rad > 0) out.push(new CadCircle(at, rad, P0()));
    const text = (em && em.text) || notes;
    if (visible && text) {
      const ok = em && em.ins.every(x => Number.isFinite(x));
      const tp = ok ? new Point2D(em!.ins[0], em!.ins[1]) : new Point2D(p[0] + (rad || 1), p[1] + (rad || 1));
      const h = em && em.height > 0 ? em.height : (rad > 0 ? rad : 2.5);
      if (tp.x !== at.x || tp.y !== at.y) out.push(new CadLine(at, tp, P0()));
      out.push(new CadMtext(tp, h, text, 0, em ? em.width : 0, em && em.attachment >= 1 && em.attachment <= 9 ? em.attachment : 7, "", P0()));
    }
    return out;
  }
  /**
   * 【追加 0.4145】R13・R14 の OLE (OLEFRAME, 型 43)。並びは 印 BS・(R2000 から 空間 BS)・データの長さ BL・データ (LibreDWG の dwg.spec)。
   * データの中は仕様書に書かれていないので、OLE2FRAME と同じ頭 (RS・左上・右上・右下・左下の 3RD) とみなし、4 つの角が軸に沿った
   * 長方形をなすときだけ枠を描く (違う形のデータなら何も出さない)。0.4144 までは何も出さなかった。見本が無く、実物では確かめていない
   */
  _entOleFrameR13(o: DwgEntityHead): DwgEntityBody {
    const r = o.r;
    r.readBS();
    if (this.ver >= 15) r.readBS();
    const size = r.readBL();
    if (!(size >= 128)) return null;
    r.readRS();
    const c: number[][] = [];
    for (let i = 0; i < 4; i++) c.push([r.readRD(), r.readRD(), r.readRD()]);
    const [ul, ur, lr, ll] = c;
    const ok = c.every(q => q.every(x => Number.isFinite(x) && Math.abs(x) < 1e12));
    const tol = 1e-9 * Math.max(1, ...c.flat().map(Math.abs));
    const eq = (a: number, b: number) => Math.abs(a - b) <= tol;
    if (!ok || !eq(ul[1], ur[1]) || !eq(ll[1], lr[1]) || !eq(ul[0], ll[0]) || !eq(ur[0], lr[0])) return null;
    return buildOleFrame(new Point2D(ul[0], ul[1]), new Point2D(lr[0], lr[1]), "OLE", entityP0());
  }
  _entOleFrame(o: DwgEntityHead): DwgEntityBody {
    const r = o.r, v = this.ver, P0 = entityP0;
    // 【追加 0.1214】OLE2FRAME。中身 (OLE) は描けないので、DXF (0.971) と同じく枠と名前。LibreDWG の dwg.spec の並び:
    // 種類 BS・(R2000 から) 空間 BS・データの長さ BL、データの頭 128 バイト = RS・左上 3RD・右上 3RD・右下 3RD・左下 3RD…
    r.readBS();
    if (v >= 15) r.readBS();
    const size = r.readBL();
    if (!(size >= 128)) return null;
    r.readRS();
    const a = [r.readRD(), r.readRD(), r.readRD()];
    r.readRD(); r.readRD(); r.readRD();
    const b = [r.readRD(), r.readRD(), r.readRD()];
    return buildOleFrame(new Point2D(a[0], a[1]), new Point2D(b[0], b[1]), "OLE", P0());
  }
}
