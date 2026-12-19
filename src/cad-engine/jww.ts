import { jwwSpecialLayout } from './jww-special';   // 【追加 0.3401】
import { jwwHasEmbed } from './jww-embed';   // 【追加 0.3405】埋め込み文字
import { jwwImageTrim } from './jww-image';   // 【追加 0.3404】画像のトリミング
import { FormatError, UserError } from '../common/errors';   // 【追加 0.567】
import { Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDocument, CadEntity, CadEllipse, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadPoint, CadPolyline, CadSolid, CadText, EntityProperties, PaperLayout, ParseWarn, Point2D } from './model';
import type { SxfRaster } from './model';
import { DocumentPostProcessor } from './post-process';
import { SxfAnnot } from './sxf-annot';   // 【追加 0.4101】点の矢印・点マーカー
import { colorrefHex } from '../common/color';   // 【追加 0.1951】
import { Jww25dBuilder, type Jww25dLabel } from './jww-25d';   // 【追加 0.4303】2.5D の立体の線
import { kernelsF64, withKernels, takeResult } from '../common/kernels';   // 【変更 0.9941】読み取りは部品 (rust/kernels の jww.rs)
/** 【追加 0.1031】版 700 の同梱画像 1 つ (名前は書かれたまま。.gz で終わるものは圧縮した中身) */
export interface JwwImage { name: string; data: Uint8Array }
// =================================================================================================
// 【変更 0.9941】JWW・JWS のバイトの読み (見出し・レイヤの状態・図形の一覧の始まりと件数・MFC のクラスの印・図形の値・部分図・同梱画像・
//   文字列の文字コード (CP932 か UTF-8 を図面ごとに見分ける)・図形の属性 (レイヤの名前・色・線種・線幅)) は rust/kernels/src/jww.rs に移した
//   (作者の依頼「1から6まで、実装してください」の 1 と方針「読み・計算は Rust の 1 か所、TS は物を作るだけ」、2026-12-19)。
//   ここは部品が返す図形の並びから図形 (CadEntity) を作り、文書にまとめる。読み方を直すときは jww.rs だけを直す。
//   0.9851 までの TypeScript (JwwBinaryReader・readHeader・readCDataBase・parseCData*・parseBlockDefinitions など) は
//   tests/unit/ref/jww-9851-ts.ts に凍結し、tests/unit/wasm-kernels-9941.test.ts が同じ図面になるかを比べる。
// =================================================================================================
/** 部品の結果の JSON (jww.rs の jww_read) */
interface JwwHdrJson {
  groupNames: string[]; screen: string[] | null;
  print?: { color: boolean; gray: boolean; noDispOnly: boolean; printColors: string[] };
  order?: { first: number; solidOrder: number; textLast: boolean };
  textBg?: { mode: number; pad: number };
  randomLines?: Array<{ pattern: number; wide: number; pitch: number }>;
  d25mm?: boolean;
  lineTypes: Record<number, number[]>;
}
interface JwwJson {
  err?: [string, string];
  utf8: boolean;
  warns: Array<[string, string, boolean]>;
  hdr?: JwwHdrJson;
  jws?: number; version?: number; paper?: number; memo?: string; scales?: number[]; hidden?: string[]; dispOnly?: string[];
  images?: Array<[number, number, number, number]>;
  keys: string[]; lg: Array<[number, number]>;
  props: Array<[number, string, string, number, string | null, number, number]>;
}
const UTF8 = new TextDecoder();
const UTF16 = new TextDecoder('utf-16le', { ignoreBOM: true });   // 文字列の頭の U+FEFF も字として残す
/** 部品に読ませる。JSON・図形の並び・文字列 (位置と長さで切り出す) */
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
/** 図形の並びの種類 (jww.rs の OP_*) */
const OP = { LINE: 1, TEXT: 2, ENKO: 3, INSERT: 4, TEN: 5, SOLID: 6, BLOCK: 7, BLOCK_END: 8, MAIN_END: 9 } as const;
/** 図形を作るときに使う、部品の結果と見出しの色 */
interface JwwCtx { j: JwwJson; ops: Float64Array; str: (p: number, n: number) => string; pal: { print: string[]; screen: string[] } }
/**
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
  // 【変更 0.9941】読みは部品 (jww.rs の jww_read)。CP932 で読み、文字列がどれも UTF-8 らしければ UTF-8 で読み直すのも部品 (0.1032 から)。
  //   先頭が JwsData. なら Jw_cad の図形登録のファイル (JWS、0.1035 から)
  static async parse(buffer: ArrayBuffer, _providedFileName: string | null = null) {
    const { j, ops, str } = jwwCall(buffer);
    for (const [where, msg, cut] of j.warns) (cut ? ParseWarn.cut : ParseWarn.skip)(where, new Error(msg));
    if (j.err) {
      const [cls, msg] = j.err;
      throw cls === 'UserError' ? new UserError(msg) : cls === 'RangeError' ? new RangeError(msg) : new FormatError(msg);
    }
    const ctx: JwwCtx = { j, ops, str, pal: JwwReader.penPalette(j.hdr) };
    const doc = j.jws !== undefined ? JwwReader.buildJws(ctx) : JwwReader.buildJww(buffer, ctx);
    if (j.utf8) doc.header().variables["$JWWTEXTENC"] = 'UTF-8';
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1035】Jw_cad の図形登録のファイル (JWS、先頭 JwsData.)。ezjww の JWS_FORMAT.md と jws/parser.rs のとおり、
   * 452 バイトの決まった見出し (200 から版、204 から挿入の基準点、220 から 16 グループの縮尺、420 から範囲) のあとに、
   * JWW と同じ図形の一覧と部分図の一覧が続く (読むのは jww.rs)。座標は用紙の mm のまま (基準点を引かない。ezjww と同じ)。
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
      symbol: { x: ox, y: oy }
    };
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【変更 0.9941】JWW の図面を作る (0.9851 までの parseAs の読んだ後の所) */
  static buildJww(buffer: ArrayBuffer, ctx: JwwCtx) {
    const { j, ops, str } = ctx;
    const hdr = j.hdr!;
    const version = j.version!, paperSizeCode = j.paper!, memo = j.memo!, groupScales = j.scales!;
    const hidden = new Set(j.hidden!), dispOnly = j.dispOnly!;
    const layerGroupOf = new Map(j.lg.map(([k, g]) => [j.keys[k], g]));
    // 保存時の表示・範囲記憶・マークジャンプ (見出しが読めたとき。版 3.00 からはレイヤグループも)
    let at = 1;
    let views: Array<{ scale: number; x: number; y: number; g?: number }> | undefined;
    if (ops[0] >= 0) {
      views = [];
      for (let n = 0; n < ops[0]; n++, at += 4) views.push(Number.isNaN(ops[at + 3]) ? { scale: ops[at], x: ops[at + 1], y: ops[at + 2] } : { scale: ops[at], x: ops[at + 1], y: ops[at + 2], g: ops[at + 3] });
    }
    // 版 700 の同梱画像 (名前と中身。図面の全体を Worker から渡さないよう写す)
    const images: JwwImage[] = (j.images || []).map(([p, l, off, n]) => ({ name: str(p, l), data: new Uint8Array(buffer, off, n).slice() }));
    const body = JwwReader.buildBody(ctx, at, hidden, images);
    let entities = body.entities;
    const { blocks, rasters, layers } = body;
    const overlaps = JwwReader.overlappingTexts(entities, hidden);   // 【追加 0.4302】用紙に並べる前に数える
    // 【追加 0.4303】2.5D の高さ・奥行の文字から立体の線を作る (用紙に並べる前の位置で)
    let d25 = null;
    try { d25 = Jww25dBuilder.build(entities, body.d25, layerGroupOf, groupScales, hdr.d25mm ? 1 : 1000); } catch (e) { ParseWarn.skip('Jww25dBuilder.build', e); }
    const paper = JwwReader.paperSize(paperSizeCode);
    const paperW = paper ? paper.w : 0,
      paperH = paper ? paper.h : 0;
    let paperLayouts: PaperLayout[] = [];
    if (paperW > 0 && paperH > 0 && entities.length > 0) {
      paperLayouts = JwwReader.createPageLayouts(entities, paperW, paperH);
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
    const mark = (list: CadEntity[]) => { for (const e of list) { const g = layerGroupOf.get(e._props.layerName); if (g !== undefined) used.add(g); } };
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
      groups: [...used].sort((a, b) => a - b).map(g => ({ g, name: (hdr.groupNames[g] || '').trim(), scale: groupScales[g] }))
    };
    if (hdr.order && (hdr.order.first === 1 || hdr.order.first === 2 || hdr.order.textLast)) doc._jww.order = hdr.order;
    if (hdr.textBg) doc._jww.textBg = hdr.textBg;
    if (hdr.randomLines) doc._jww.randomLines = hdr.randomLines;   // 【追加 0.1233】
    // 【追加 0.3402】表示のみレイヤと印刷の設定 (描く側の cad-renderer の jwwVisibility が使う)
    const screenGray = hdr.screen?.[9] || JwwReader.JWW_SCREEN_COLORS[9];
    if (dispOnly.length) doc._jww.dispOnly = { layers: dispOnly, screenGray, printGray: (hdr.print?.printColors[9]) || '#c0c0c0', gray: !!hdr.print?.gray, noPrint: !!hdr.print?.noDispOnly };
    // 【追加 0.1233】保存時の表示・範囲記憶・マークジャンプのうち、既定 (倍率 1・中心 0,0 = 用紙の全体) でないもの。用紙 1 枚の図面だけ
    if (views && paper && paperLayouts.length <= 1) {
      const marks = JwwReader.viewMarks(views, paper.w, paper.h);
      if (marks.length) doc._jww.marks = marks;
    }   // 【追加 0.1232】文字の背景   // 【追加 0.1231】描く順 (描く側の cad-renderer が使う。変えるときだけ)
    if (overlaps.count) doc._jww.overlaps = overlaps;
    if (d25) doc._jww.d25 = d25;   // 【追加 0.4303】
    if (rasters.length) doc._sxfRasters = rasters;   // 【追加 0.1031】SXF のラスタと同じ経路で描く (app の formats/cad/sxf-raster)
    return doc;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1031】同梱画像の名前を、画像を置く文字の名前と比べる形にする (フォルダ・.gz を除き、大文字小文字を問わない) */
  static imageKey(name: string) {
    const base = name.split(/[\\/]/).pop() || name;
    return base.replace(/\.gz$/i, '').toLowerCase();
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1031】画像を置く文字「^@BM<ファイル>,<幅>,<高さ>[,切り抜き・透過などの値]」を、画像の範囲の枠 (閉じた折線) に替える。
   * 幅と高さは用紙の mm、文字の始点が画像の左下で、文字の角度で回す (Jw_cad の画像編集。4〜6 番目はトリミング (0.3404 から使う)、その後ろの値は使わない)。
   * ファイルが「%temp%」で始まるものは図面に同梱した画像 (同じ名前か .gz を付けた名前)、ほかは図面と同じフォルダから探す。
   * 枠は SXF のラスタと同じに青くし、画像を描けたら枠の代わりに画像を描く。ほかの「^@」で始まる文字は Jw_cad の指示なので描かない。
   * 0.1030 までは、どれも文字のまま描いていた
   */
  static placeImages(entities: CadEntity[], blocks: Record<string, CadBlock>, images: JwwImage[]): SxfRaster[] {
    const rasters: SxfRaster[] = [];
    const byName = new Map<string, JwwImage>();
    for (const im of images) if (!byName.has(JwwReader.imageKey(im.name))) byName.set(JwwReader.imageKey(im.name), im);
    const done = new Set<CadEntity[]>();
    // 図形の並びの中の画像の文字 (^@ で始まる) を、置き場所の画像にする (同じ並びは 1 度だけ)
    const fix = (list: CadEntity[]) => {
      if (done.has(list)) return;   // 同じ部分図を 2 つの名前で登録しているので、1 回だけ直す
      done.add(list);
      let drop = 0;
      for (let i = 0; i < list.length; i++) {   // 図面の順に番号を付ける
        const e = list[i];
        if (!(e instanceof CadText) || !e.text().startsWith('^@')) continue;
        const ref = JwwReader.parseImageText(e.text());
        if (!ref) { drop++; continue; }
        const p0 = e.position(), r = e.rotation() * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        const at = (u: number, v: number) => new CadPolyline.Vertex(new Point2D(p0.x + u * c - v * s, p0.y + u * s + v * c));
        // 左下・左上・右上・右下 (描く側は第 2 点を画像の左上、第 3 点を右上、第 1 点を左下とする)
        const props = e.properties();   // 文字ごとに作った属性なので、そのまま枠に使う
        props.lineTypeName = '';
        props.rasterIdx = rasters.length;
        props.rasterColor = props.color;   // SXF のラスタと同じ青 (sxf-sfc の markRasterBlue。描けた画像は枠の代わりに描く)
        props.color = CadColor.of('#0000FF');
        delete props.jwwScreenColor;
        list[i] = new CadPolyline([at(0, 0), at(0, ref.height), at(ref.width, ref.height), at(ref.width, 0)], true, props);
        const embedded = /^%temp%/i.test(ref.path);
        const file = (embedded ? ref.path.slice(6) : ref.path).split(/[\\/]/).pop() || null;
        const r0: SxfRaster = { figId: '', name: ref.path, file };
        // 【追加 0.3404】トリミング (4〜6 番目の値 = 左・下・幅、どれも画像の幅に対する割合)。描くときに画像のその部分だけを範囲に描く
        const trim = jwwImageTrim(ref);
        if (trim) r0.crop = trim;
        if (embedded) {
          r0.embedded = true;
          const im = file ? byName.get(JwwReader.imageKey(file)) : undefined;
          if (im) { r0.data = im.data; r0.packed = /\.gz$/i.test(im.name); }
        }
        rasters.push(r0);
      }
      if (drop) {   // 描かない「^@」の文字を除く (同じ配列のまま。部分図は 2 つの名前で同じ配列を持つ)
        let k = 0;
        for (const e of list) if (!(e instanceof CadText && e.text().startsWith('^@'))) list[k++] = e;
        list.length = k;
      }
    };
    fix(entities);
    for (const k of Object.keys(blocks)) fix(blocks[k].entities());
    return rasters;
  }
  // -------------------------------------------------------------------------------------------------
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1031】「^@BM<ファイル>,<幅>,<高さ>[,...]」を読む。画像でない「^@」の文字・幅か高さが数でないもの・0 のものは null */
  static parseImageText(text: string): { path: string; width: number; height: number; extra: string[] } | null {
    if (!text.startsWith('^@BM')) return null;
    const parts = text.slice(4).split(',');
    if (parts.length < 3) return null;
    const path = parts[0], width = Number(parts[1].trim()), height = Number(parts[2].trim());
    if (!path || parts[1].trim() === '' || parts[2].trim() === '' || !Number.isFinite(width) || !Number.isFinite(height) || width === 0 || height === 0) return null;   // 大きさ 0 は描けない
    return { path, width, height, extra: parts.slice(3).map(x => x.trim()) };
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.604】jw_cad の線種の番号 → 線種の名前 (コードレビュー_0602 の R1)。
  //   1 実線、2〜4 点線 1〜3、5・6 一点鎖 1・2、7・8 二点鎖 1・2、9 補助線種、11〜15 ランダム線 1〜5、16〜19 倍長線種 6〜9、30 以上 SXF の拡張線種。
  //   0.603 までは線種を線色 (WORD) の上位バイトから読んでいて、番号はいつも 0 (実線) だった。表も 0 始まりの別の並びだった。
  //   形は jw_cad の既定の形に近い長さ (用紙の mm) にした。図面の見出しにある形 (m_alLType) はまだ読まない。
  //   ランダム線 (波線) は描けないので実線、SXF の拡張線種は形の定義を読まないので実線のまま。
  static JWW_LT_NAMES: Record<number, string> = {
    2: "JWW_DOT1", 3: "JWW_DOT2", 4: "JWW_DOT3", 5: "JWW_CHAIN1", 6: "JWW_CHAIN2", 7: "JWW_CHAIN3", 8: "JWW_CHAIN4", 9: "JWW_AUX",
    16: "JWW_W6", 17: "JWW_W7", 18: "JWW_W8", 19: "JWW_W9"
  };
  /** 【追加 0.1034】線種の番号から名前 (図形の lineTypeName と、線種の表のキー)。SXF 対応線種 30〜62 は見出しに形があるものだけ */
  static lineTypeName(n: number, hdrTypes?: Record<number, number[]>) {
    if (Object.hasOwn(JwwReader.JWW_LT_NAMES, n)) return JwwReader.JWW_LT_NAMES[n];
    if (n >= 30 && n <= 62 && hdrTypes && hdrTypes[n]) return 'JWW_SXF' + (n - 30);
    return '';
  }
  /** 線種の形 (用紙の mm。正 = 線、負 = 空き)。【変更 0.1034】見出しに線種の設定があれば、それで置き換える */
  static jwwLineTypes(hdrTypes: Record<number, number[]> = {}) {
    const t: Record<string, number[]> = {
      "JWW_DOT1": [1.0, -0.7],                       // 点線1 (細かい)
      "JWW_DOT2": [2.0, -1.0],                       // 点線2
      "JWW_DOT3": [4.0, -1.5],                       // 点線3 (粗い)
      "JWW_CHAIN1": [6.0, -1.0, 0.5, -1.0],          // 一点鎖1
      "JWW_CHAIN2": [10.0, -1.5, 1.0, -1.5],         // 一点鎖2
      "JWW_CHAIN3": [6.0, -1.0, 0.5, -1.0, 0.5, -1.0],   // 二点鎖1
      "JWW_CHAIN4": [10.0, -1.5, 1.0, -1.5, 1.0, -1.5],  // 二点鎖2
      "JWW_AUX": [0.5, -1.0]                         // 補助線種
    };
    // 倍長線種 6〜9 は一点鎖2・二点鎖1・二点鎖2・補助線種の 2 倍の長さ
    t["JWW_W6"] = t["JWW_CHAIN2"].map(v => v * 2);
    t["JWW_W7"] = t["JWW_CHAIN3"].map(v => v * 2);
    t["JWW_W8"] = t["JWW_CHAIN4"].map(v => v * 2);
    t["JWW_W9"] = t["JWW_AUX"].map(v => v * 2);
    for (const k of Object.keys(hdrTypes)) {
      const n = Number(k), name = JwwReader.lineTypeName(n, hdrTypes);
      if (name && hdrTypes[n].length >= 2) t[name] = hdrTypes[n];
    }
    return t;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.758】線色 0〜9 の既定の描き方 (印刷向け。白い地で読みやすい) と、jw_cad の画面表示色の既定値 (見出しが読めない図面に使う。
  // 見本の .jww は版 2.30〜7.00 のすべてがこの値)。0 は背景色
  static JWW_PRINT_COLORS = ["#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#808080", "#c0c0c0"];
  static JWW_SCREEN_COLORS = ["#ffffff", "#00c0c0", "#000000", "#00c000", "#c0c000", "#c000c0", "#0000ff", "#008080", "#ff0080", "#c0c0c0"];
  /** 線色 0〜9 の既定の線の太さ (mm)。見出しに線色ごとの線幅が無いときに使う。【変更 0.1481】readCDataBase の中の表を外に出し、JWC (jwc.ts) も使う */
  static JWW_PEN_MM = [0.13, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 0.40, 0.13];
  // -------------------------------------------------------------------------------------------------
  /**
   * 【変更 0.9941】図形の一覧・部分図の一覧・同梱画像と、部分図の展開・レイヤ (0.1035〜0.9851 の readBody の読んだ後の所)。JWS と共通。
   * at は図形の並びの始まり
   */
  static buildBody(ctx: JwwCtx, at: number, hidden: Set<string>, images: JwwImage[]) {
    const { ops, str } = ctx;
    let entities: CadEntity[] = [];
    const blocks: Record<string, CadBlock> = {};
    // 【追加 0.4303】2.5D の文字は図形の一覧の分だけ (部分図の中の文字は部分図の中の位置なので使わない)
    const d25: Jww25dLabel[] = [];
    let i = JwwReader.buildList(ctx, at, entities, d25);
    // 【重大バグ修正】jw_cadは印刷設定等のアプリケーション内部設定を、
    // CDataMoji(テキスト)エンティティとしてy=-1000という固定の特殊座標に
    // 埋め込んで保存することがある(実データで確認: 「Printer_Orientation = 0」
    // 「View_Direct2d = 0」等)。これは可視の図面内容ではなく、jw_cad自身も
    // 画面上には表示しない。以前はこれをそのまま図面エンティティとして扱って
    // いたため、図面全体のバウンディングボックス計算がy=-1000まで異常に拡大され、
    // 本来1ページに収まるはずの図面が「複数ページへの分割が必要」と誤判定され、
    // かつ分割後の各ページが最小カバレッジ閾値を満たせず全ページが棄却される
    // (=画面が真っ白になる)という致命的なバグを引き起こしていた。
    entities = entities.filter(e => !(e instanceof CadText && e.position().y === -1000 && /^[A-Za-z][A-Za-z0-9_]*\s*=\s*-?[\d.]+$/.test(e.text())));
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
    const rasters = JwwReader.placeImages(entities, blocks, images);
    JwwReader.applyTextHeightCorrection(entities, blocks);
    const expanded = [];
    const toRemove = new Set();
    const expand = DocumentPostProcessor.expandBudget();   // 【変更 0.439】図面全体で数える
    // すべての CadInsert (寸法ブロック・一般ブロック含む) を1回のループで展開する
    // 【追加 0.1234】Jw_cad は裏返して置いた部分図の文字を裏返さない (向きだけ裏返す)。展開のあいだだけその扱いにする
    DocumentPostProcessor._textUnmirrored = true;
    try {
      for (const e of entities) {
        if (e instanceof CadInsert) {
          const b = blocks[e.blockName()];
          if (b) {
            for (const x of expand(e, b, blocks)) expanded.push(x);   // 【修正 0.185】
            toRemove.add(e);
          }
        }
      }
    } finally {
      DocumentPostProcessor._textUnmirrored = false;
    }
    entities = entities.filter(e => !toRemove.has(e)).concat(expanded);
    // 【修正 0.872】寸法の文字の重複除去は呼ばない。JWW に寸法ブロックは無く (寸法データは文字を 1 つだけ持つ)、0.871 までは面積表の同じ値の行などを消していた
    // (見本の mensekihyo.jww で 48 個のうち 4 個。0.848 のレビュー C3)
    const layers: Record<string, CadLayer> = {
      "0": CadLayer.defaultLayer()
    };
    for (const e of entities) {
      const ln = e._props.layerName;
      if (!layers[ln]) layers[ln] = new CadLayer(ln, CadColor.byIndex(7), !hidden.has(ln), true);
    }
    return { entities, blocks, rasters, layers, d25 };
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.9941】図形の並びの属性 (部品の属性の表の番号) から EntityProperties を作る (図形ごとに新しく) */
  static props(ctx: JwwCtx, n: number) {
    const q = ctx.j.props[n];
    const p = EntityProperties.of(ctx.j.keys[q[0]], CadColor.fromHex(q[1], CadColor.RGB), q[2], q[3]);
    if (q[4]) p.jwwScreenColor = CadColor.fromHex(q[4], CadColor.RGB);
    p.penAttr = q[5];
    p.penNumber = q[6];   // 【変更 0.758】ファイルの線色番号のまま (ソリッドの任意色 10 の判定に使う。拡張線色 110 を 10 と取り違えない)
    return p;
  }
  /**
   * 【追加 0.9941】部品の図形の並び (jww.rs の OP_*) を、一覧か部分図の終わりまで図形にする。次の位置を返す。
   * d25 は 2.5D の文字を集める所 (図形の一覧だけ)
   */
  static buildList(ctx: JwwCtx, i: number, out: CadEntity[], d25: Jww25dLabel[] | null) {
    const o = ctx.ops;
    while (i < o.length) {
      const op = o[i];
      if (op === OP.LINE) {
        out.push(new CadLine(new Point2D(o[i + 2], o[i + 3]), new Point2D(o[i + 4], o[i + 5]), JwwReader.props(ctx, o[i + 1])));
        i += 6;
      } else if (op === OP.TEXT) {
        const t = JwwReader.buildText(ctx, o.subarray(i + 1, i + 17), d25);
        if (!o[i + 16] || t.text()) out.push(t);   // 寸法の文字は空なら足さない
        i += 17;
      } else if (op === OP.ENKO) {
        out.push(JwwReader.enkoOutline(o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6], o[i + 7], o[i + 8], o[i + 9] !== 0, JwwReader.props(ctx, o[i + 1])));
        i += 10;
      } else if (op === OP.INSERT) {
        // 【重大修正】mathacad の実構造は rx,ry,sx,sy,rotation(5×double)+blockIndex(dword) (jww.rs が読む)
        const p = JwwReader.props(ctx, o[i + 1]);
        p.lineTypeName = '';   // 【追加 0.604】部品の線種は部品の中の図形が持つ
        out.push(new CadInsert("BLOCK_" + o[i + 7], new Point2D(o[i + 2], o[i + 3]), o[i + 4], o[i + 5], o[i + 6] * 180 / Math.PI, p));
        i += 8;
      } else if (op === OP.TEN) {
        // 実点と印つきの点 (仮点は部品が除いた)。【追加 0.1232】実点を指定半径で描く図面は、線色ごとの実点の半径 (mm) を持たせる
        const p = JwwReader.props(ctx, o[i + 1]);
        if (o[i + 8] > 0) p.pointMm = o[i + 8];
        if (o[i + 4]) {
          const e = JwwReader.tenMarker(o[i + 5], o[i + 2], o[i + 3], o[i + 6], o[i + 7], p);
          if (Array.isArray(e)) out.push(...e); else out.push(e);
        } else out.push(new CadPoint(new Point2D(o[i + 2], o[i + 3]), p));
        i += 9;
      } else if (op === OP.SOLID) {
        out.push(JwwReader.buildSolid(o.subarray(i + 2, i + 11), JwwReader.props(ctx, o[i + 1])));
        i += 11;
      } else break;   // 一覧・部分図の終わり (OP.MAIN_END・OP.BLOCK_END)
    }
    if (i < o.length && o[i] === OP.MAIN_END) i++;
    return i;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4302】同じ位置に置かれた違う文字 (消し忘れの文字の上に新しい文字を書いた所。soul の jww-reader の罠 6)。
   * Jw_cad の画面では後から書いた文字が上に重なり、人には見分けにくい。どちらが正しいかは決められないので、属性の欄で知らせるだけにする。
   * 同じレイヤで、位置 (始点、用紙の mm) と角度が同じで、中身 (前後の空白を除く) が違う文字の組を数える。隠すレイヤの文字・空の文字は数えない。
   * 中身まで同じ二重書き (他の CAD から写した図面に多い) は見た目が変わらないので数えない。
   * 違うレイヤの同じ位置は数えない (レイヤを切り替えて見せる図面がある。ezjww の見本 Test5.jww はレイヤごとに違う文字を同じ位置に置く)
   */
  static overlappingTexts(entities: CadEntity[], hidden: Set<string>): { count: number; samples: string[][] } {
    const at = new Map<string, Set<string>>();
    for (const e of entities) {
      if (!(e instanceof CadText) || hidden.has(e._props.layerName)) continue;
      const t = e.text().trim();
      if (!t) continue;
      const p = e.position();
      const key = e._props.layerName + '|' + Math.round(p.x * 1000) + ',' + Math.round(p.y * 1000) + ',' + Math.round((e.rotation() || 0) * 1000);
      let set = at.get(key);
      if (!set) at.set(key, set = new Set());
      set.add(t);
    }
    const samples: string[][] = [];
    let count = 0;
    for (const set of at.values()) {
      if (set.size < 2) continue;
      count++;
      if (samples.length < 5) samples.push([...set].slice(0, 3));
    }
    return { count, samples };
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1033】用紙の大きさのコード。0〜4 は A0〜A4、8〜11 は 2A〜5A (どれも横長。zumen の jww.md と同じ)。
   * 5〜7 と 12 以上 (10m・50m・100m など) は用紙の大きさが無いものとして、今までどおり用紙に並べない。0.1032 までは 0〜4 だけ
   */
  static paperSize(code: number): { w: number; h: number; name: string } | null {
    const t: Record<number, [number, number, string]> = {
      0: [1189, 841, 'A0'], 1: [841, 594, 'A1'], 2: [594, 420, 'A2'], 3: [420, 297, 'A3'], 4: [297, 210, 'A4'],
      8: [1682, 1189, '2A'], 9: [2378, 1682, '3A'], 10: [3364, 2378, '4A'], 11: [4756, 3364, '5A']
    };
    const v = t[code];
    return v ? { w: v[0], h: v[1], name: v[2] } : null;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1033】レイヤの名前 (図形の layerName と、レイヤの一覧に出る名前)。Jw_cad の画面と同じ 16 進の「グループ-レイヤ」に、
   * 見出しのレイヤ名とグループ名を付ける (例「0-1 外形線 (平面)」)。名前の無いものは番号だけ。0.1032 までは「G0-L1」で名前を出さなかった
   */
  static layerKeys(layerNames: string[], groupNames: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let g = 0; g < 16; g++) for (let l = 0; l < 16; l++) {
      const ln = (layerNames[g * 16 + l] || '').trim(), gn = (groupNames[g] || '').trim();
      let k = g.toString(16).toUpperCase() + '-' + l.toString(16).toUpperCase() + (ln ? ' ' + ln : '') + (gn ? ' (' + gn + ')' : '');
      if (seen.has(k)) k += ' #' + (g * 16 + l);   // 起こらないはず (番号が先頭にあるので)
      seen.add(k);
      out.push(k);
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【変更 0.9941】文字 (CDataMoji) を作る。v は部品の並び (属性, フラグ, sx, sy, ex, ey, 文字種, 幅, 高さ, 字間, 角度, 書体, 文字, 寸法の文字)。
   * 0.9851 までの parseCDataMoji の読んだ後の所
   */
  static buildText(ctx: JwwCtx, v: Float64Array, d25: Jww25dLabel[] | null) {
    const p = JwwReader.props(ctx, v[0]);
    const flag = v[1];
    const sx = v[2], sy = v[3], ex = v[4], ey = v[5];
    const kind = v[6];   // 文字種 (1〜10。斜体・太字は 10000・20000 を足す)
    const sizeX = v[7], sizeY = v[8];
    const spacing = v[9];   // 文字間隔
    const rot = v[10]; // 度 (CDataEnko・CDataBlock はラジアン)
    let fontName = ctx.str(v[11], v[12]);   // 【変更 0.1032】書体名は Jw_cad の表から写す文字列 (Wine でも CP932)
    const text = ctx.str(v[13], v[14]);
    // 【追加 0.1263】縦字 (属性のフラグの 0x20。書体名の頭の「@」も縦字として扱う)。0.1262 までは縦字も横書きで描いていた
    const vert = (flag & 0x20) !== 0 || fontName.startsWith('@');
    if (fontName.startsWith('@')) fontName = fontName.slice(1);
    // JWW の CDataMoji は文字の大きさを (sizeX, sizeY) = (幅, 高さ) で持つ。
    // 高さは sizeY をそのまま使う (LibreCAD と同じ)。
    // 【変更 0.1030】Jw_cad 10.03 から、文字の大きさにマイナスを入れられる (横がマイナスなら左右、縦がマイナスなら上下に裏返した文字)。
    //   大きさは絶対値で組み、裏返しは DXF の文字と同じ印 (mirror: 2 左右・4 上下。始点を軸に裏返す) で描く。
    //   0.1029 までは、縦がマイナスだと横の絶対値を高さにし、横がマイナスだと幅の比を 1 にして、裏返さずに描いていた。
    const mirror = (sizeX < 0 ? 2 : 0) | (sizeY < 0 ? 4 : 0);
    const ax = Math.abs(sizeX);
    let h = Math.abs(sizeY);
    if (!(h > 0)) h = ax;
    if (!(h > 0)) h = 2.5;
    const t = Object.assign(new CadText(new Point2D(sx, sy), h, text, rot, 1.0, fontName, 0, 0, new Point2D(sx, sy), p), { literal: true });   // 【追加 0.475】書式の除去をしない (SXF・JWW の文字)
    t.jwwCell = true;   // 【追加 0.3403】始点は字の枠の下の端
    if (jwwHasEmbed(text)) t.jwwEmbed = 1;   // 【追加 0.3405】埋め込み文字 (縮尺は読み終えてからレイヤグループの縮尺にする)
    if (mirror) t.mirror = mirror;
    if ((flag & 0x8000) && d25) d25.push({ layer: p.layerName, x: sx, y: sy, text });   // 【追加 0.4303】2.5D の高さ・奥行の文字
    // 【追加 0.1232】斜体・太字 (jwdatafmt.txt の CDataMoji::Serialize の例のとおり、斜体 +10000・太字 +20000。説明の文は逆に書いてあるが、
    //   例のコードの方に合わせた。0.1231 までは描き分けなかった)。斜体は 15° 傾ける
    const style = Math.floor((kind >>> 0) / 10000);
    if (style >= 1 && style <= 3) {
      if (style & 1) t.oblique = 15;
      if (style & 2) t.bold = true;
    }
    // 【追加 0.1234】末尾を「・」で埋めた文字 (均等割付) は、「・」を除いた字を始点から終点までに割り付ける (DXF のフィット と同じ描き方)。
    //   jww-tools (MIT) が Jw_cad 自身の DXF 出力と同じにしている扱い。残りが空白だけ・始点と終点が同じなら今までどおり
    const fit = vert ? null : JwwReader.evenSpread(text);
    if (fit !== null && (ex !== sx || ey !== sy)) {
      t.txt = fit;
      t.ha = 5;
      t.alignPt = new Point2D(ex, ey);
      t.wf = ax > 0 && ax / h > 0.1 && ax / h < 10 ? ax / h : 1;
      return t;
    }
    if (!vert) JwwReader.applySpecial(t, ctx.pal);   // 【追加 0.3401】特殊文字 (^u など)。【変更 0.3404】^$n の色は図面の線色
    JwwReader.applyTextPitch(t, ax, h, spacing, Math.hypot(ex - sx, ey - sy));
    if (vert) JwwReader.toVertical(t, ax, h);
    return t;
  }
  // 【追加 0.1263】Jw_cad の縦字を、描画の縦書き (isVert。字を上から下へ積む) に直す。Jw_cad の縦字は、文字の角度の向きへ字を送り、
  //   全角の字は角度 + 90° を上にして立てる (角度 -90° = 垂直で、ふつうの縦書き)。字の枠は横書きと同じで、始点から角度の向きに
  //   文字列の長さ、角度 + 90° の向きに字の幅。描画の縦書きは角度 0° で下へ積むので、角度に 90° を足し、始点を枠の上の左にして積む。
  //   半角の字は寝かせて (右へ 90° 回して) 半分の送りで描く (halfSp。Jw_cad の画面と同じ)
  static toVertical(t: CadText, sizeX: number, h: number) {
    const unit = sizeX > 0 ? sizeX : h;
    t.isVert = true;
    t.rot = t.rot + 90;
    t.ha = 0;
    t.va = 3;
    // 縦書きは字を下へ積むので、横の伸び (wf) は字送りに掛けず、文字列の長さ・字間を図面の長さに戻す (字は高さ h の正方の枠で描く)
    if (Number.isFinite(t.fitW) && t.fitW > 0) t.fitW *= t.wf;
    if (Number.isFinite(t.fitSp) && t.fitSp > 0) t.fitSp *= t.wf;
    t.wf = 1;
    t.halfSp = true;
    if (!(Number.isFinite(t.fitW) && t.fitW > 0)) {
      const full = (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x100 && !/[\uFF61-\uFF9F]/.test(ch);
      t.fitW = Array.from(t.text()).reduce((a, ch) => a + (full(ch) ? 1 : 0.5) * unit, 0);
    }
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.3401】Jw_cad の特殊文字 (^u 上付き・^d 下付き・^o 重ね文字・末尾の ^1〜^9 など、jww-special.ts) を描く字の並びに直す。
   *  文字は印を除いたもの (探す・調べるもこの文字) にし、字の並びを jwwGlyphs に持たせる。横書きの文字だけ (縦字では Jw_cad も効かせない) */
  static applySpecial(t: CadText, pal?: { print: string[]; screen: string[] }) {
    if (t.txt.startsWith('^@')) return;   // 画像などの Jw_cad への指示 (placeImages)
    const lay = jwwSpecialLayout(t.txt);
    if (!lay) return;
    t.txt = lay.plain;
    t.jwwGlyphs = lay.glyphs;
    // 【追加 0.3404】^$1〜^$9 の文字色を、線色の印刷向けの色・Jw_cad の画面の色にする (図形の線色と同じ決め方。readCDataBase)
    const print = pal?.print || JwwReader.JWW_PRINT_COLORS, screen = pal?.screen || JwwReader.JWW_SCREEN_COLORS;
    for (const g of lay.glyphs) if (g.st?.pen) { g.st.c = print[g.st.pen] || '#000000'; g.st.cs = screen[g.st.pen] || g.st.c; }
  }
  /** 【追加 0.3404】線色 0〜9 の印刷向けの色 (カラー印刷ならプリンタ出力色) と画面の色 (見出しの画面の色)。【変更 0.9941】見出しは部品の JSON */
  static penPalette(hdr?: JwwHdrJson): { print: string[]; screen: string[] } {
    const print = JwwReader.JWW_PRINT_COLORS.slice();
    const pc = hdr?.print;
    if (pc && pc.color) for (let n = 1; n <= 8; n++) if (pc.printColors[n]) print[n] = pc.printColors[n];
    return { print, screen: hdr?.screen || JwwReader.JWW_SCREEN_COLORS };
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1234】均等割付の文字 (末尾が「・」の並び) なら「・」を除いた文字列、そうでなければ null (残りが空白だけのときも null) */
  static evenSpread(text: string): string | null {
    const m = /^(.*?)・+$/s.exec(text);
    if (!m || !m[1] || /^[ 　]*$/.test(m[1])) return null;
    return m[1];
  }
  /**
   * 【追加 0.616】文字の幅と字間。jw_cad は全角を横のサイズ、半角をその半分で送り、字間も半角のあとは半分にする。
   * 見本の文字 1,646 個のうち 1,595 個は、この送りの合計が始点から終点までの長さにちょうど合う。
   * 描画の等幅組み (SXF と同じ fitW・fitSp) に渡す。等幅組みは全角の幅を文字の高さとして組むので、
   * 横と縦の比を幅の係数 wf にし、長さと字間は wf で割っておく (描画で wf 倍に縮めるため)。
   * 長さは終点までの距離を使う (送りの合計と少し違う文字 ― Shift_JIS で 2 バイトの「×」や特殊文字 ― も終点に揃う)。
   */
  static applyTextPitch(t: CadText, sizeX: number, h: number, spacing: number, endDist: number) {
    const wf = sizeX > 0 && sizeX / h > 0.1 && sizeX / h < 10 ? sizeX / h : 1;
    t.wf = wf;
    const s = Array.from(t.text());
    if (s.length < 2 && !(spacing > 0)) return;   // 1 文字で字間も無いなら、組む必要がない
    let len = endDist;
    if (!(len > 0)) {
      // 終点が始点と同じとき (古い版など) は、送りの合計から決める
      const full = (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x100 && !/[\uFF61-\uFF9F]/.test(ch);
      len = s.reduce((a, ch, i) => a + (full(ch) ? 1 : 0.5) * (sizeX + (i < s.length - 1 ? spacing : 0)), 0);
    }
    if (!(len > 0)) return;
    t.fitW = len / wf;
    if (spacing > 0) t.fitSp = spacing / wf;
    t.halfSp = true;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.605】円・円弧・楕円の外形。円弧データと、外形だけで描く円のソリッドで使う (角度は弧度)
  static enkoOutline(cx: number, cy: number, r: number, sa: number, arc: number, rot: number, ecc: number, isFull: boolean, p: EntityProperties) {
    // 円か楕円の全周
    if (isFull) {
      if (Math.abs(ecc - 1.0) < 1e-6) {
        return new CadCircle(new Point2D(cx, cy), r, p);
      } else {
        // 楕円: 長軸は傾きの向き
        return new CadEllipse(new Point2D(cx, cy), new Point2D(r * Math.cos(rot), r * Math.sin(rot)), ecc, 0, 2 * Math.PI, p);
      }
    } else {
      // 円弧か楕円の弧
      if (Math.abs(ecc - 1.0) < 1e-6) {
        // mathacad同様、負の角度になり得るケースに備えて剰余を二重に取る
        const norm = (deg: number) => (((deg % 360) + 360) % 360);
        let startDeg = norm((sa + rot) * 180 / Math.PI);
        let endDeg = norm((sa + arc + rot) * 180 / Math.PI);
        // 【重大バグ修正】arc(掃引角)は負値(時計回り)を取り得るが、start/endを
        // 独立に[0,360)へ正規化するとこの符号(方向)情報が失われ、負のarcを持つ
        // 円弧が常に補角側(本来と逆側、270°等)で描画されていた。SFC(arc_featureの
        // ps[7])・P21(TRIMMED_CURVEのsense_agreement)で見つかったのと同じ
        // 「方向情報の欠落」パターン。arcが負の場合は開始・終了をスワップすることで
        // 正しい掃引方向にする(実データ171件全てで180°超スイープが解消することを確認済み)。
        if (arc < 0) {
          const tmp = startDeg;
          startDeg = endDeg;
          endDeg = tmp;
        }
        return new CadArc(new Point2D(cx, cy), r, startDeg, endDeg, p);
      } else {
        // 【修正 0.209】負の開き角は始まりと終わりを入れ替える (円弧と同じ。逆側を描いていた)
        return new CadEllipse(new Point2D(cx, cy), new Point2D(r * Math.cos(rot), r * Math.sin(rot)), ecc, arc < 0 ? sa + arc : sa, arc < 0 ? sa : sa + arc, p);
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.4101】点コードの付いた点 (矢印・点マーカー)。コードは SXF の矢印 (1〜11) と点マーカー (−1〜−7 = SXF の 1〜7) と同じ
   * (外部変形の書き出しの pt の cod の表。AFsoft の解説による) ので、SXF と同じ形 (SxfAnnot) で描く。表示角は矢印の先の向き・
   * マーカーの回転、表示倍率は大きさの倍率 (0 は 1)。0.4062 までは、どれも点として描いていた (SXF 形式の寸法の矢印も)。
   * 知らないコード・0 は今までどおり点
   */
  static tenMarker(code: number, x: number, y: number, rad: number, scale: number, p: EntityProperties): CadEntity | CadEntity[] {
    const a = Number.isFinite(rad) ? rad : 0;
    let out: CadEntity[] = [];
    if (code >= 1 && code <= 11) out = SxfAnnot.arrow(code, x, y, Math.cos(a), Math.sin(a), scale, p);
    else if (code <= -1 && code >= -7) out = SxfAnnot.marker(-code, x, y, a * 180 / Math.PI, scale, p);
    if (!out.length) return new CadPoint(new Point2D(x, y), p);
    // 形の属性は SXF の記号の属性 (実線・置き場所つき) なので、JWW の線色の番号と画面の色を写す (設定の「Jw_cad の画面の色」で描くため)
    for (const e of out) {
      const q = e.properties();
      if (q === p) continue;
      q.penNumber = p.penNumber;
      if (p.jwwScreenColor) q.jwwScreenColor = p.jwwScreenColor;
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【変更 0.9941】ソリッド (CDataSolid) を作る。v は部品の並び (角 p1, p2, p4, p3 の x, y と任意色 (-1 は無し))。0.9851 までの parseCDataSolid の読んだ後の所。
   * 【重大バグ修正】ファイルは四角形の頂点を順番 (隣接順) に格納しており、p1,p2,p4,p3 とラベル付けすることで
   * 共通描画ロジック (p1→p2→p4→p3) がそのまま正しい非交差の四角形を描く
   */
  static buildSolid(a: Float64Array, p: EntityProperties) {
    const p1x = a[0], p1y = a[1], p2x = a[2], p2y = a[3], p4x = a[4], p4y = a[5], p3x = a[6], p3y = a[7];
    // 【変更 0.758】線色 10 (任意色) の RGB (COLORREF)。既定の描き方では使わず、jw_cad の画面の色にしたときに使う
    if (a[8] >= 0) p.jwwScreenColor = CadColor.fromHex(colorrefHex(a[8]), CadColor.RGB);
    // 【追加 0.605】線種 (m_nPenStyle、ここでは penAttr) が 101 以上は円のソリッド (jwdatafmt.txt「円のソリッド」)。
    // 四角形として読んでいたので、中心・半径などを角の座標とみなした形の崩れた四角形を描いていた。
    if (p.penAttr >= 101) return JwwReader.circleSolid(p1x, p1y, p2x, p2y, p4x, p4y, p3x, p3y, p);
    // 【変更 0.3402】角はファイルの順に結ぶ (辺が交わる蝶ネクタイ形は 2 つの三角形に塗れる)。Jw_cad 10.02.1 がそう塗ることを cad2d-ir (MIT) が
    //   確かめている。0.1232〜0.3401 は ezjww の DXF への変換をまねて中心のまわりの角度の順に並べ直していたが、矢じりのような凹んだ形が
    //   別の (数倍の面積の) 形になる誤りだった
    const q = [new Point2D(p1x, p1y), new Point2D(p2x, p2y), new Point2D(p4x, p4y), new Point2D(p3x, p3y)];
    // 【追加 0.1234】角が 2 点に重なった (面積の無い) ソリッドは、その色の線で描く (jww-tools (MIT) が Jw_cad の描き方として扱う)。0.1233 までは何も描かなかった
    const v: Point2D[] = [];
    for (const c of q) if (!v.length || c.x !== v[v.length - 1].x || c.y !== v[v.length - 1].y) v.push(c);
    if (v.length > 1 && v[0].x === v[v.length - 1].x && v[0].y === v[v.length - 1].y) v.pop();
    if (v.length === 2) return new CadLine(v[0], v[1], p);
    return new CadSolid(q[0], q[1], q[3], q[2], p);
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1233】見出しの保存時の表示 (0)・範囲記憶 (1)・マークジャンプ (2〜) を、寄せる範囲 (図面の座標 = 用紙の mm、中心が原点) にする。
   * Jw_cad の画面倍率 1 は用紙の全体が画面に入る大きさなので、範囲は用紙の大きさ ÷ 倍率で、中心は記録した原点。
   * 既定 (倍率 1・原点 0,0) と、でたらめな値は外す
   */
  static viewMarks(views: Array<{ scale: number; x: number; y: number }>, paperW: number, paperH: number) {
    const out: Array<{ label: string; box: [number, number, number, number] }> = [];
    views.forEach((v, i) => {
      if (!(v.scale > 0.001 && v.scale < 1e6) || !Number.isFinite(v.x) || !Number.isFinite(v.y) || Math.abs(v.x) > 1e7 || Math.abs(v.y) > 1e7) return;
      if (Math.abs(v.scale - 1) < 1e-9 && v.x === 0 && v.y === 0) return;
      const hw = paperW / v.scale / 2, hh = paperH / v.scale / 2;
      out.push({ label: i === 0 ? '保存時の表示' : i === 1 ? '範囲記憶' : 'マーク ' + (i - 1), box: [v.x - hw, v.y - hh, v.x + hw, v.y + hh] });
    });
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.605】円のソリッド。値は読んだ順に 中心 X・Y、半径、扁平率、傾き角、開始角、円弧角、種類 (角度は弧度)。
   * 塗りつぶし (CadHatch) の多角形にする。角度は円弧データと同じく傾き角 + 開始角から、円弧角の向き (負は時計回り) に取る。
   *   線種 101: 種類 100 は全円、0 は扇形、5 は弓形、-1 は外側円弧 (円弧と両端の接線で囲む所。円弧角は 90° 以下)
   *   線種 105・106: 円環。種類の欄が内側の円の半径。106 の楕円は外と内の差を長軸と短軸で同じにする。全円かは円弧角で決まる
   *   線種 111 (円周) と仕様に無い線種: 塗り方が分からないので、外形の線だけ描く
   */
  static circleSolid(cx: number, cy: number, r: number, ecc: number, rot: number, sa: number, arc: number, kind: number, p: EntityProperties): CadEntity {
    const style = p.penAttr;
    const full = (style === 101 && kind === 100) || Math.abs(arc) >= 2 * Math.PI - 1e-9;
    if (!(r > 0) || !(ecc > 0) || (style !== 101 && style !== 105 && style !== 106)) {
      return JwwReader.enkoOutline(cx, cy, r, sa, arc, rot, ecc, style === 111 ? kind === 100 : full, p);
    }
    const cos = Math.cos(rot), sin = Math.sin(rot);
    // 楕円の上の点 (k 倍した位置まで出せる。外側円弧の角に使う)
    const at = (rx: number, ry: number, t: number, k = 1) => {
      const x = rx * k * Math.cos(t), y = ry * k * Math.sin(t);
      return new Point2D(cx + x * cos - y * sin, cy + x * sin + y * cos);
    };
    const sweep = full ? 2 * Math.PI : arc;
    const n = Math.max(8, Math.ceil(Math.abs(sweep) / (2 * Math.PI) * 128));
    const curve = (rx: number, ry: number) => {
      const pts: Point2D[] = [];
      for (let i = 0; i <= n; i++) if (!(full && i === n)) pts.push(at(rx, ry, sa + sweep * i / n));
      return pts;
    };
    const outer = curve(r, r * ecc);
    let loops: Point2D[][];
    if (style === 105 || style === 106) {
      const ri = kind, riy = style === 106 ? r * ecc - (r - ri) : ri * ecc;
      const inner = ri > 0 && riy > 0 ? curve(ri, riy) : [];
      if (full) loops = inner.length ? [outer, inner] : [outer];
      else loops = [outer.concat(inner.length ? inner.reverse() : [new Point2D(cx, cy)])];
    } else if (full || kind === 5) {
      loops = [outer];
    } else if (kind === -1 && Math.cos(sweep / 2) > 1e-6) {
      loops = [outer.concat([at(r, r * ecc, sa + sweep / 2, 1 / Math.cos(sweep / 2))])];
    } else {
      loops = [[new Point2D(cx, cy)].concat(outer)];   // 扇形 (仕様に無い種類もここ)
    }
    return Object.assign(new CadHatch(loops, CadHatch.HatchType.SOLID, 'SOLID', 0, 1, p), { opaque: true });
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 文字をブロックの定義の縮尺 (用紙の mm の高さの半分など) で持つ JWW の、
   * 文字の高さを見分けて直す。
   * <p>
   * JWW には、すべての図形 (じかに置いた文字も) を縮めた縮尺で持ち、
   * CadInsert をそろった倍率で置いてブロックの中身を用紙の大きさに
   * 戻すものがある。じかに置いた文字はこの INSERT で広がらないので、
   * 同じ倍率をじかに掛ける。
   * <p>
   * 見分け方: 図形の並びの寸法でない CadInsert がすべて同じ yScale (>1) なら、
   * その倍率を図形の並びの CadText の高さに掛ける。
   * (下のとおり、ブロックの中の文字には掛けない)
   */
  static applyTextHeightCorrection(entities: CadEntity[], blocks: Record<string, CadBlock>) {
    // 寸法でない INSERT の yScale を集める
    let unanScale = 0,
      unan = true,
      count = 0,
      hasText = false;
    for (const e of entities) {
      if (e instanceof CadInsert) {
        const b = blocks[e.blockName()];
        if (b && !JwwReader.isDimensionLikeBlock(b)) {
          const ys = Math.abs(e.sy);
          count++;
          if (unanScale === 0) unanScale = ys;
          else if (Math.abs(unanScale - ys) > 0.001) {
            unan = false;
            break;
          }
          // 倍率のある INSERT が、文字を含むブロックを参照しているか
          if (Math.abs(ys - 1.0) > 0.001 && !hasText)
            if (b.entities().some((be: CadEntity) => be instanceof CadText)) hasText = true;
        }
      }
    }
    // 寸法でない INSERT がいくつか (2 つ以上) あり、
    // そろって 1 より大きい倍率のときだけ直す
    if (!unan || count < 2 || unanScale <= 1.001) return;
    // じかに置いた文字の高さをその倍率だけ大きくする (縮めた縮尺で持っているので)。
    // ブロックの中の文字はここでは掛けない。描くときに INSERT の
    // yScale が掛かり、自然に用紙の mm の大きさになる。
    for (let i = 0; i < entities.length; i++) {
      if (entities[i] instanceof CadText) {
        const t = entities[i] as CadText;
        // 【修正 0.131】以前は引数 10 個で呼んでおり、縦書きフラグ(isVert)が
        // 常に false へ戻り、文字列長(fitW)・字間(fitSp)も落ちていた。
        // 0.117 で replaceEntityProps() に入れたのと同じ手当てを揃える。
        // fitW/fitSp は文字高と同じ「用紙上の長さ」なので、文字高に掛けるのと
        // 同じ倍率で拡大する(掛けないと等幅組版だけ縮小前の寸法で行われる)。
        // 現状の JWW 経路はこの 3 つを一度も設定しないため、この変更で
        // 挙動が変わるファイルは無い(引数 10 個でも props は正しく渡っており、
        // 属性が消えていたわけではない)。
        const nt = new CadText(t.pos, t.h * unanScale, t.txt, t.rot, t.wf, t.style,
          t.ha, t.va, t.alignPt, !!t.isVert, t._props);
        if (Number.isFinite(t.fitW) && t.fitW > 0) nt.fitW = t.fitW * unanScale;
        if (Number.isFinite(t.fitSp) && t.fitSp !== 0) nt.fitSp = t.fitSp * unanScale;
        if (t.literal) nt.literal = true;   // 【追加 0.475】
        if (t.halfSp) nt.halfSp = true;   // 【追加 0.616】
        if (t.mirror) nt.mirror = t.mirror;   // 【追加 0.1030】裏返した文字
        entities[i] = nt;
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  static isDimensionLikeBlock(block: CadBlock) {
    if (block.entities().length > 15) return false;
    let hT = false,
      hL = false,
      hC = false;
    for (const e of block.entities()) {
      if (e instanceof CadText) hT = true;
      if (e instanceof CadLine) hL = true;
      if (e instanceof CadCircle || e instanceof CadArc) hC = true;
    }
    return hT && hL && !hC;
  }
  // -------------------------------------------------------------------------------------------------
  // ---- 用紙のレイアウトを作る ----
  /**
   * 縦の仕切り線を見つけて用紙の境目を決め、用紙のレイアウトを作る。
   * 仕切り線が無ければ決まった升目に分ける。
   */
  static createPageLayouts(entities: CadEntity[], paperW: number, paperH: number) {
    // 【変更 0.9521】図形の範囲は 1 度だけ求めて並びに持ち、用紙ごとの振り分けで使い回す。0.9511 までは升目・仕切りごとに
    //   図形の bounds() を作り直し、決まった升目 (最大 400) では 図形の数 × 升目の数 だけ範囲を作っていた
    const bb = JwwReader.boxes(entities);
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (let k = 0; k < bb.length; k += 4) {
      if (bb[k] < minX) minX = bb[k];
      if (bb[k + 2] > maxX) maxX = bb[k + 2];
      if (bb[k + 1] < minY) minY = bb[k + 1];
      if (bb[k + 3] > maxY) maxY = bb[k + 3];
    }
    // 中身が 1 枚の用紙に収まれば、中央に置いた 1 枚のレイアウトを返す
    if (maxX - minX <= paperW * 1.1 && maxY - minY <= paperH * 1.1) {
      const cx = (minX + maxX) / 2,
        cy = (minY + maxY) / 2;
      const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
      return [new PaperLayout(entities, fb, fb, [], paperW, paperH, 0)];
    }
    const sep = JwwReader.detectPageSeparators(entities, paperW);
    const lays = sep ? JwwReader.createPagesFromSeparators(entities, paperW, paperH, sep, bb)
      : JwwReader.createPagesWithFixedGrid(entities, paperW, paperH, minX, maxX, minY, maxY, bb);
    return JwwReader.assignLeftovers(entities, lays, bb);
  }
  /** 【追加 0.9521】図形ごとの範囲 [minX, minY, maxX, maxY] を並べたもの (図形の順) */
  static boxes(entities: CadEntity[]) {
    const bb = new Float64Array(entities.length * 4);
    for (let i = 0; i < entities.length; i++) {
      const b = entities[i].bounds();
      bb[i * 4] = b.minX; bb[i * 4 + 1] = b.minY; bb[i * 4 + 2] = b.maxX; bb[i * 4 + 3] = b.maxY;
    }
    return bb;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】どの用紙にも入らなかった図形を、いちばん近い用紙に足す (図形を消さない)。
   * 0.7430 までは用紙を作ると残りの図形を捨てていた (仕切りの外・升目の 1 割に届かない所の図形が描かれなかった。
   * OSS の見本で 9 万 4 千個のうち 8 万個、Jw_cad 付属の見本でも 2 個)。用紙ごとの並びは元の順 (描く順) のまま
   */
  static assignLeftovers(entities: CadEntity[], lays: PaperLayout[], bb = JwwReader.boxes(entities)) {
    if (!lays.length) return lays;
    const used = new Set<CadEntity>();
    for (const l of lays) for (const e of l.entitiesArr) used.add(e);
    if (used.size === entities.length) return lays;
    const extra: CadEntity[][] = lays.map(() => []);
    for (let n = 0; n < entities.length; n++) {
      const e = entities[n];
      if (used.has(e)) continue;
      const cx = (bb[n * 4] + bb[n * 4 + 2]) / 2,
        cy = (bb[n * 4 + 1] + bb[n * 4 + 3]) / 2;
      let best = 0,
        bestD = Infinity;
      for (let i = 0; i < lays.length; i++) {
        const f = lays[i].frameBds!;
        const dx = Math.max(f.minX - cx, 0, cx - f.maxX),
          dy = Math.max(f.minY - cy, 0, cy - f.maxY),
          dd = dx * dx + dy * dy;
        if (dd < bestD) { bestD = dd; best = i; }   // NaN の座標は最初の用紙へ
      }
      extra[best].push(e);
    }
    const order = new Map<CadEntity, number>();
    entities.forEach((e, i) => order.set(e, i));
    lays.forEach((l, i) => {
      if (!extra[i].length) return;
      const all = l.entitiesArr.concat(extra[i]);
      all.sort((a, b) => order.get(a)! - order.get(b)!);
      l.entitiesArr = all;
    });
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 用紙の境目を決める縦の仕切り線を探す。
   * 分ける位置 (外の端と、内側の仕切り線の中点) と、枠線の Y の範囲を返す。
   * 仕切り線が足りなければ null
   */
  static detectPageSeparators(entities: CadEntity[], paperW: number) {
    let maxVSpan = 0;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dx < 1.0 && dy > maxVSpan) maxVSpan = dy;
      }
    }
    if (maxVSpan < 100) return null;
    const minYSpan = maxVSpan * 0.9;
    let xPos = [],
      fMinY = Infinity,
      fMaxY = -Infinity;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dx < 1.0 && dy >= minYSpan) {
          xPos.push((e.startPt.x + e.endPt.x) / 2);
          const yMin = Math.min(e.startPt.y, e.endPt.y),
            yMax = Math.max(e.startPt.y, e.endPt.y);
          if (yMin < fMinY) fMinY = yMin;
          if (yMax > fMaxY) fMaxY = yMax;
        }
      }
    }
    if (xPos.length < 3) return null;
    xPos.sort((a, b) => a - b);
    let clusters = [
      [xPos[0]]
    ];
    for (let i = 1; i < xPos.length; i++) {
      const x = xPos[i],
        cur = clusters[clusters.length - 1];
      if (x - cur[cur.length - 1] <= 15.0) cur.push(x);
      else clusters.push([x]);
    }
    const merged = [
      [...clusters[0]]
    ];
    for (let i = 1; i < clusters.length; i++) {
      const cur = clusters[i],
        prev = merged[merged.length - 1];
      if (cur[0] - prev[prev.length - 1] < paperW * 0.25) { for (const x of cur) prev.push(x); }   // 【修正 0.5361】push(...cur) は縦線が 12 万本を超えるまとまりで RangeError (図面ごと開けなかった)
      else merged.push([...cur]);
    }
    if (merged.length < 3) return null;
    const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    return {
      splits,
      fMinY,
      fMaxY
    };
  }
  // -------------------------------------------------------------------------------------------------
  static createPagesFromSeparators(entities: CadEntity[], paperW: number, paperH: number, sep: NonNullable<ReturnType<typeof JwwReader.detectPageSeparators>>, bb = JwwReader.boxes(entities)) {
    // 【追加 0.7431】用紙が縦にも並ぶ (横の枠線が用紙の高さおきにある) ときは、行ごとに分ける。
    // 0.7430 までは真ん中の 1 行だけを用紙にし、ほかの行の図形を捨てていた
    const rows = JwwReader.detectRowSeparators(entities, paperW, paperH);
    if (rows) return JwwReader.createPagesFromGrid(entities, paperW, paperH, sep.splits, rows, bb);
    const cy = (sep.fMinY + sep.fMaxY) / 2,
      yMin = cy - paperH / 2,
      yMax = cy + paperH / 2;
    const lays = [];
    for (let i = 0; i < sep.splits.length - 1; i++) {
      const sC = (sep.splits[i] + sep.splits[i + 1]) / 2;
      const xMin = sC - paperW / 2,
        xMax = sC + paperW / 2;
      const pEnts = entities.filter((_e, n) => {
        const ecx = (bb[n * 4] + bb[n * 4 + 2]) / 2;
        return ecx >= sep.splits[i] && ecx <= sep.splits[i + 1] && bb[n * 4 + 3] >= yMin && bb[n * 4 + 1] <= yMax;
      });
      if (pEnts.length) lays.push(new PaperLayout(pEnts, new Bounds2D(xMin, yMin, xMax, yMax), new Bounds2D(xMin, yMin, xMax, yMax), [], paperW, paperH, 0));
    }
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】用紙の行の境目を決める横の枠線を探す (縦の仕切りと同じ決まり)。
   * 長い横線の Y を寄せ、間が用紙の高さの 0.6〜1.4 倍で 2 行以上あれば、分ける Y (下から) を返す。無ければ null
   */
  static detectRowSeparators(entities: CadEntity[], paperW: number, paperH: number) {
    let maxHSpan = 0;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dy < 1.0 && dx > maxHSpan) maxHSpan = dx;
      }
    }
    if (maxHSpan < paperW * 0.5) return null;
    const minXSpan = maxHSpan * 0.9;
    const yPos: number[] = [];
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dy < 1.0 && dx >= minXSpan) yPos.push((e.startPt.y + e.endPt.y) / 2);
      }
    }
    if (yPos.length < 3) return null;
    yPos.sort((a, b) => a - b);
    const merged: number[][] = [[yPos[0]]];
    for (let i = 1; i < yPos.length; i++) {
      const y = yPos[i],
        cur = merged[merged.length - 1];
      if (y - cur[cur.length - 1] < paperH * 0.25) cur.push(y);
      else merged.push([y]);
    }
    if (merged.length < 3) return null;
    const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    for (let j = 0; j < splits.length - 1; j++) {
      const h = splits[j + 1] - splits[j];
      if (!(h >= paperH * 0.6 && h <= paperH * 1.4)) return null;
    }
    return splits;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】縦と横の仕切りで分けた升目ごとに用紙を作る (上の行から、左から)。図形は中心の入る升目へ
   */
  static createPagesFromGrid(entities: CadEntity[], paperW: number, paperH: number, xs: number[], ys: number[], bb = JwwReader.boxes(entities)) {
    const nx = xs.length - 1,
      ny = ys.length - 1;
    const cells: CadEntity[][] = Array.from({ length: nx * ny }, () => []);
    const at: number[][] = Array.from({ length: nx * ny }, () => []);   // 【追加 0.9521】升目の図形の番号 (範囲の並びを引く)
    const find = (v: number, s: number[]) => {
      if (!(v >= s[0] && v <= s[s.length - 1])) return -1;
      let k = 0;
      while (k < s.length - 2 && v > s[k + 1]) k++;
      return k;
    };
    for (let n = 0; n < entities.length; n++) {
      const i = find((bb[n * 4] + bb[n * 4 + 2]) / 2, xs),
        j = find((bb[n * 4 + 1] + bb[n * 4 + 3]) / 2, ys);
      if (i >= 0 && j >= 0) { cells[j * nx + i].push(entities[n]); at[j * nx + i].push(n); }
    }
    // 用紙は升目の中の図形の範囲 (升目で切った所) の中央に置く。範囲が用紙の 1 割に届かない升目は用紙にしない
    // (はみ出した線の端だけの升目。その図形は後で近い用紙に足す)
    const lays = [];
    for (let j = ny - 1; j >= 0; j--) {
      for (let i = 0; i < nx; i++) {
        const pEnts = cells[j * nx + i];
        if (!pEnts.length) continue;
        let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
        for (const n of at[j * nx + i]) {
          x1 = Math.min(x1, Math.max(bb[n * 4], xs[i])); x2 = Math.max(x2, Math.min(bb[n * 4 + 2], xs[i + 1]));
          y1 = Math.min(y1, Math.max(bb[n * 4 + 1], ys[j])); y2 = Math.max(y2, Math.min(bb[n * 4 + 3], ys[j + 1]));
        }
        if (!((x2 - x1) * (y2 - y1) >= paperW * paperH * 0.10)) continue;
        const cx = (x1 + x2) / 2,
          cy = (y1 + y2) / 2;
        const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
        lays.push(new PaperLayout(pEnts, fb, fb, [], paperW, paperH, 0));
      }
    }
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 予備: 決まった升目に用紙を並べ、中身が十分に入った升目だけ使う
   */
  static createPagesWithFixedGrid(entities: CadEntity[], paperW: number, paperH: number, minX: number, maxX: number, minY: number, maxY: number, bb = JwwReader.boxes(entities)) {
    const iMin = Math.floor((minX + paperW / 2) / paperW),
      iMax = Math.floor((maxX + paperW / 2 - 0.001) / paperW);
    const jMin = Math.floor((minY + paperH / 2) / paperH),
      jMax = Math.floor((maxY + paperH / 2 - 0.001) / paperH);
    const lays = [];
    // 【追加 0.475】升目が多すぎるとき (遠く離れた図形が 1 つあるなど) は割り付けない (呼び出し側がモデル空間に残す)。
    // 0.474 までは升目の数 (離れた距離の 2 乗) × 図形の数だけ調べ、(1e6, 1e6) の線 1 本で 1 分を超えた
    if (!((iMax - iMin + 1) * (jMax - jMin + 1) <= 400)) return [];
    // 【追加 0.6961】升目の番号が 2^53 を超える遠い図形 (座標が 1e18 mm を超える壊れた値) では i++ で番号が変わらず止まっていた。番号は安全な整数 (2^53 未満) だけ
    if (![iMin, iMax, jMin, jMax].every(Number.isSafeInteger)) return [];
    for (let j = jMax; j >= jMin; j--) {
      for (let i = iMin; i <= iMax; i++) {
        const pMinX = i * paperW - paperW / 2,
          pMinY = j * paperH - paperH / 2,
          pMaxX = pMinX + paperW,
          pMaxY = pMinY + paperH;
        const pEnts: CadEntity[] = [], pAt: number[] = [];
        for (let n = 0; n < entities.length; n++) {
          if (bb[n * 4 + 2] >= pMinX && bb[n * 4] <= pMaxX && bb[n * 4 + 3] >= pMinY && bb[n * 4 + 1] <= pMaxY) { pEnts.push(entities[n]); pAt.push(n); }
        }
        if (pEnts.length) {
          let emx = Infinity,
            eMx = -Infinity,
            emy = Infinity,
            eMy = -Infinity;
          for (const n of pAt) {
            const cx1 = Math.max(bb[n * 4], pMinX),
              cy1 = Math.max(bb[n * 4 + 1], pMinY),
              cx2 = Math.min(bb[n * 4 + 2], pMaxX),
              cy2 = Math.min(bb[n * 4 + 3], pMaxY);
            if (cx1 <= cx2 && cy1 <= cy2) {
              if (cx1 < emx) emx = cx1;
              if (cx2 > eMx) eMx = cx2;
              if (cy1 < emy) emy = cy1;
              if (cy2 > eMy) eMy = cy2;
            }
          }
          if (((eMx - emx) * (eMy - emy)) / (paperW * paperH) >= 0.10) {
            lays.push(new PaperLayout(pEnts, new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), [], paperW, paperH, 0));
          }
        }
      }
    }
    return lays;
  }
}
