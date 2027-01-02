import type { JwwGlyph } from '../jww/special';   // 【追加 0.3401】
import type { Jww25d } from '../jww/solid25d';   // 【追加 0.4303】
/* 【追加 0.3402】JWW・JWC の表示のみレイヤ (layers) と、その描き方の設定。screenGray = 画面のグレー、printGray = プリンタ出力のグレー、
 *  gray = 印刷でグレーにする、noPrint = 印刷に出さない (Jw_cad の見出しの印刷の設定) */
export interface JwwDispOnly { layers: string[]; screenGray: string; printGray: string; gray: boolean; noPrint: boolean }
// 【追加 0.3431】MTEXT の書式の読み取り
import { parseMtext, mtextParasToPlain, type MtPara, type MtStyle } from './mtext';
import { estimateMeasure, layoutMtext } from './mtext-layout';   // 【追加 0.3434】
import { ELLIPSE_PARAM_MAX } from '../../common/limits';   // 【追加 0.4461】
import { KernelsSlot, u16String } from '../../common/wasm/kernels';   // 【追加 0.11114】

// =================================================================================================
// 【新設 0.109】読み飛ばしの記録
//
// CAD のパーサは「1 要素が壊れていても残りは読める」ように、要素単位で
// try/catch し、失敗したものを黙って捨てている。これ自体は正しい方針だが、
// 0.108 までは catch (e) {} と書かれているだけで、何個捨てたのかも
// 何が起きたのかも外から分からなかった。
// 過去に起きた不具合 (DXF の polyface を座標として読んで放射状になった、
// P21 が真っ白、PDF サムネイルが罫線だけ) は、いずれも
// 「黙って落ちていたことに気付けない」ことが発見を遅らせている。
//
// ここでは件数と最初の数件だけを覚える。描画は今までどおり続行する。
// 数はステータスバーに出すので、「線が足りない気がする」と感じたときに
// 読み飛ばしが起きているかどうかを利用者自身が確かめられる。
export const ParseWarn = {
  count: 0,
  samples: [] as string[],
  MAX_SAMPLES: 5,
  solids: 0,   // 【追加 0.647】描けなかった 3D のソリッド・サーフェス・メッシュの数
  proxies: 0,   // 【追加 0.1086】代理図形 (proxy graphics) で描いた独自の図形 (Civil 3D の AECC_* など) の数
  xrefs: [] as string[],   // 【追加 0.1087】外部参照 (別のファイルの図面を重ねるブロック) の「名前 (ファイル)」。中身は図面に無いので描けない
  shapes: 0,   // 【追加 0.4144】形 (SHAPE) の数。形のファイル (.shx) が図面の外なので、位置に四角の印だけを描いた
  truncated: false,   // 【追加 0.3433】ファイルが途中で切れていた (読めた所までを図面にした)
  kinds: {} as Record<string, number>,   // 【追加 0.4163】描き方を知らず、代理図形も無かった図形の種類と数 (DXF)
  reset() { ParseWarn.count = 0; ParseWarn.samples = []; ParseWarn.solids = 0; ParseWarn.proxies = 0; ParseWarn.shapes = 0; ParseWarn.xrefs = []; ParseWarn.truncated = false; ParseWarn.kinds = {}; },   // 数えた知らせをすべて消す (ファイルを読み始めるとき)
  /* 外部参照のブロックを控える (同じものは 1 つ、20 個まで) */
  xref(name: string, file: string) {
    const base = (file || '').split(/[\\/]/).pop() || '';   // 作った PC のフォルダーは役に立たないので、ファイル名だけ
    const s = (name || '?') + (base && base !== name ? ' (' + base + ')' : '');
    if (ParseWarn.xrefs.length < 20 && !ParseWarn.xrefs.includes(s)) ParseWarn.xrefs.push(s);
  },
  /* 【追加 0.4163】描かなかった図形の種類を数える (種類は 40 まで) */
  kind(type: string) {
    if (Object.hasOwn(ParseWarn.kinds, type)) ParseWarn.kinds[type]++;
    else if (Object.keys(ParseWarn.kinds).length < 40) ParseWarn.kinds[type] = 1;
  },
  // 読み飛ばした要素を数え、最初の MAX_SAMPLES 件だけ「どこで・なぜ」を控える
  skip(where: string, err: unknown) {
    ParseWarn.count++;
    if (ParseWarn.samples.length < ParseWarn.MAX_SAMPLES) {
      // 【変更 0.9601】範囲の外を読んだ (DataView・型付き配列の RangeError) ときは英語の文でなく、切れている・壊れていると出す
      //   (0.9591 までは切れた JWW で「Offset is outside the bounds of the DataView」が状態の欄に出た)
      const msg = err instanceof RangeError && /outside the bounds|out of bounds|out of range/i.test(err.message)
        ? 'ファイルの範囲の外を読もうとしました (途中で切れているか、壊れています)' : (err && (err as Error).message) || err || '不明';
      ParseWarn.samples.push(where + ': ' + msg);
    }
  },
  /* 【追加 0.9631】ファイルが途中で切れていて、読めた所までを図面にしたと知らせる (状態の欄に「途中で切れている」。0.9621 までは DCZ・DGN・SHP・DWF で知らせの文だけだった) */
  cut(where: string, err: unknown) { ParseWarn.truncated = true; ParseWarn.skip(where, err); },
  snapshot() { return { count: ParseWarn.count, samples: ParseWarn.samples.slice(), solids: ParseWarn.solids, proxies: ParseWarn.proxies, shapes: ParseWarn.shapes, xrefs: ParseWarn.xrefs.slice(), truncated: ParseWarn.truncated, kinds: { ...ParseWarn.kinds } }; }   // 今の知らせの写しを返す
};
// 【追加 0.1772】読み取りの進み具合 (0〜1)。Worker が sink に本体へ送る口を入れる (cad-engine/worker)。読み取り部は区切りのよい所で
//   report を呼ぶ (今は DynaCAD の本体を戻す所と図形にする所)。呼ばない形式は「進み具合は分からない」(待ちの帯は行き来する) のまま。
//   送りすぎないよう 0.1 秒に 1 回まで
export const ParseProgress = {
  sink: null as ((f: number) => void) | null,
  last: 0,
  report(f: number) {   // 読み込みの進み f (0〜1) を知らせる (0.1 秒に 1 回まで)
    if (!ParseProgress.sink) return;
    const now = Date.now();
    if (now - ParseProgress.last < 100 && f < 1) return;
    ParseProgress.last = now;
    ParseProgress.sink(Math.max(0, Math.min(1, f)));
  },
};
// =================================================================================================
// 平面の点 (図面の座標)。値は変えず、動かすと新しい点を返す
export class Point2D { // mathacad/model/Point2D.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare x: number;
  declare y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
  translate(dx: number, dy: number) {   // (dx, dy) だけ動かした点を返す
    return new Point2D(this.x + dx, this.y + dy);
  }
  distanceTo(other: Point2D) {   // other までの距離
    return Math.sqrt((other.x - this.x) ** 2 + (other.y - this.y) ** 2);
  }
}
// =================================================================================================
// 軸に沿った四角の範囲 (最小・最大の x・y)。図形の範囲・用紙の範囲に使う
export class Bounds2D { // mathacad/model/Bounds2D.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare minX: number;
  declare minY: number;
  declare maxX: number;
  declare maxY: number;
  constructor(minX: number, minY: number, maxX: number, maxY: number) {
    this.minX = minX;
    this.minY = minY;
    this.maxX = maxX;
    this.maxY = maxY;
  }
  width() {   // 幅
    return this.maxX - this.minX;
  }
  height() {   // 高さ
    return this.maxY - this.minY;
  }
  // 2 つの範囲を両方含む範囲を返す (自分は変えない)
  expand(b: Bounds2D) {
    return new Bounds2D(
      Math.min(this.minX, b.minX),
      Math.min(this.minY, b.minY),
      Math.max(this.maxX, b.maxX),
      Math.max(this.maxY, b.maxY)
    );
  }
  /* 【追加 0.1693】点の並びを囲む範囲 (点が無ければ minX = Infinity・maxX = -Infinity の範囲)。0.1692 までは折れ線・スプライン・寸法・
   *  ハッチングの bounds() と SXF のタイルの塗りに同じ 8 行の写しがあった (5 回目のリファクタリング) */
  static ofPoints(points: Iterable<Point2D>) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    return new Bounds2D(minX, minY, maxX, maxY);
  }
  // 2 つの角の点から範囲を作る (どちらが小さくてもよい)
  static of (x1: number, y1: number, x2: number, y2: number) {
    return new Bounds2D(
      Math.min(x1, x2),
      Math.min(y1, y2),
      Math.max(x1, x2),
      Math.max(y1, y2)
    );
  }
}
// =================================================================================================
/*
 * AutoCAD Color Index (ACI) 標準 256 色パレット。
 * mathacad/model/property/AciColorTable.java 相当。
 * 0 = BYBLOCK / 256 = BYLAYER。
 * 【v0.90】以前は DwgHelpers.dwgColor() の中にローカル配列として置かれており、
 * 呼び出しのたびに 256 要素の配列を作り直していた(数万エンティティで無視できない)。
 * mathacad と同じく独立したテーブルに切り出す。
 */
// 【注記 0.887】値は AutoCAD の DXF の既定色の表 (ezdxf の DXF_DEFAULT_COLORS が載せる表) と 230/256 色が一致する。違う 26 色は、AutoCAD 2020 が
//   暗い背景に合わせて明るくした暗い青系の色。gohtx.com・TU Graz の表 (8 = 65,65,65 など) とは別の系統で、どちらも出回っている (0.875 のレビューの継続事項)
export class AciColorTable { // mathacad/model/property/AciColorTable.java
  static TABLE = [
    "#000000", // 0: BYBLOCK (仮の黒)
    "#ff0000", // 1 赤
    "#ffff00", // 2 黄
    "#00ff00", // 3 緑
    "#00ffff", // 4 水色
    "#0000ff", // 5 青
    "#ff00ff", // 6 赤紫
    "#ffffff", // 7 白 (背景が白なら黒)
    "#808080", // 8 濃い灰
    "#c0c0c0", // 9 薄い灰
    "#ff0000", "#ff7f7f", "#a50000", "#a55252", "#7f0000", "#7f3f3f",
    "#4c0000", "#4c2626", "#260000", "#261313", "#ff3f00", "#ff9f7f", "#a52900", "#a56752",
    "#7f1f00", "#7f4f3f", "#4c1300", "#4c2f26", "#260900", "#261713", "#ff7f00", "#ffbf7f",
    "#a55200", "#a57c52", "#7f3f00", "#7f5f3f", "#4c2600", "#4c3926", "#261300", "#261c13",
    "#ffbf00", "#ffdf7f", "#a57c00", "#a59152", "#7f5f00", "#7f6f3f", "#4c3900", "#4c4226",
    "#261c00", "#262113", "#ffff00", "#ffff7f", "#a5a500", "#a5a552", "#7f7f00", "#7f7f3f",
    "#4c4c00", "#4c4c26", "#262600", "#262613", "#bfff00", "#dfff7f", "#7ca500", "#91a552",
    "#5f7f00", "#6f7f3f", "#394c00", "#424c26", "#1c2600", "#212613", "#7fff00", "#bfff7f",
    "#52a500", "#7ca552", "#3f7f00", "#5f7f3f", "#264c00", "#394c26", "#132600", "#1c2613",
    "#3fff00", "#9fff7f", "#29a500", "#67a552", "#1f7f00", "#4f7f3f", "#134c00", "#2f4c26",
    "#092600", "#172613", "#00ff00", "#7fff7f", "#00a500", "#52a552", "#007f00", "#3f7f3f",
    "#004c00", "#264c26", "#002600", "#132613", "#00ff3f", "#7fff9f", "#00a529", "#52a567",
    "#007f1f", "#3f7f4f", "#004c13", "#264c2f", "#002609", "#132617", "#00ff7f", "#7fffbf",
    "#00a552", "#52a57c", "#007f3f", "#3f7f5f", "#004c26", "#264c39", "#002613", "#13261c",
    "#00ffbf", "#7fffdf", "#00a57c", "#52a591", "#007f5f", "#3f7f6f", "#004c39", "#264c42",
    "#00261c", "#132621", "#00ffff", "#7fffff", "#00a5a5", "#52a5a5", "#007f7f", "#3f7f7f",
    "#004c4c", "#264c4c", "#002626", "#132626", "#00bfff", "#7fdfff", "#007ca5", "#5291a5",
    "#005f7f", "#3f6f7f", "#00394c", "#26424c", "#001c26", "#132126", "#007fff", "#7fbfff",
    "#0052a5", "#527ca5", "#003f7f", "#3f5f7f", "#00264c", "#26394c", "#001326", "#131c26",
    "#003fff", "#7f9fff", "#0029a5", "#5267a5", "#001f7f", "#3f4f7f", "#00134c", "#262f4c",
    "#000926", "#131726", "#0000ff", "#7f7fff", "#0000a5", "#5252a5", "#00007f", "#3f3f7f",
    "#00004c", "#26264c", "#000026", "#131326", "#3f00ff", "#9f7fff", "#2900a5", "#6752a5",
    "#1f007f", "#4f3f7f", "#13004c", "#2f264c", "#090026", "#171326", "#7f00ff", "#bf7fff",
    "#5200a5", "#7c52a5", "#3f007f", "#5f3f7f", "#26004c", "#39264c", "#130026", "#1c1326",
    "#bf00ff", "#df7fff", "#7c00a5", "#9152a5", "#5f007f", "#6f3f7f", "#39004c", "#42264c",
    "#1c0026", "#211326", "#ff00ff", "#ff7fff", "#a500a5", "#a552a5", "#7f007f", "#7f3f7f",
    "#4c004c", "#4c264c", "#260026", "#261326", "#ff00bf", "#ff7fdf", "#a5007c", "#a55291",
    "#7f005f", "#7f3f6f", "#4c0039", "#4c2642", "#26001c", "#261321", "#ff007f", "#ff7fbf",
    "#a50052", "#a5527c", "#7f003f", "#7f3f5f", "#4c0026", "#4c2639", "#260013", "#26131c",
    "#ff003f", "#ff7f9f", "#a50029", "#a55267", "#7f001f", "#7f3f4f", "#4c0013", "#4c262f",
    "#260009", "#261317",
    // 250〜255: 灰色
    "#333333", "#5b5b5b", "#848484", "#adadad", "#d6d6d6", "#ffffff"
  ];
  // 色番号 (ACI) を #rrggbb にする。256 (ByLayer) は白の仮の色、表に無い番号は黒
  static hex(index: number) {
    if (index === 256) return "#ffffff";       // BYLAYER のプレースホルダ
    return AciColorTable.TABLE[index] || "#000000";
  }
  // 色番号 (ACI) を [赤, 緑, 青] (0〜255) にする
  static rgb(index: number) {
    const h = AciColorTable.hex(index);
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
}
// =================================================================================================
/* 【追加 0.2161】0〜255 の 2 桁の 16 進 (CadColor.toHex) */
const HEX2: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const HEX_RGB = new Map<string, number>();   // 【追加 0.9521】CadColor.fromHex の読んだ文字の覚え
/*
 * mathacad/model/property/CadColor.java 相当。
 *
 * 【v0.90 の重要な変更】0.89 までは色を単なる hex 文字列で保持しており、
 * 「ByLayer(レイヤー色に従う)」という情報がモデルに存在しなかった。そのため
 * レンダラは「色が #FFFFFF なら ByLayer とみなす」というヒューリスティックで
 * 代替しており、明示的に白(ACI 7)を指定したエンティティまでレイヤー色に化けていた。
 * mathacad と同じく ACI 番号を保持し、isByLayer()/isByBlock() で判定する。
 *
 * aciIndex: 0=ByBlock, 1..255=標準色, 256=ByLayer, -1=ACI に対応しない実 RGB 指定
 *           (SXF のユーザー定義色や JWW のペン色など)
 */
export class CadColor { // mathacad/model/property/CadColor.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare aciIndex: number;
  declare r: number;
  declare g: number;
  declare b: number;
  declare asIs?: boolean;   // 【追加 0.13051】白い地でも明るい色を暗くせず、この色のまま描く (DynaCAD。版 7 は今までどおり)
  static BY_LAYER = 256;
  static BY_BLOCK = 0;
  static RGB = -1;
  constructor(aciIndex: number, r: number, g: number, b: number) {
    this.aciIndex = aciIndex;
    this.r = r;
    this.g = g;
    this.b = b;
  }
  // 色番号 (ACI) の色を作る。0〜256 の外の番号は 7 (白/黒) にする
  static byIndex(aci: number) {
    if (!(aci >= 0 && aci <= 256)) aci = 7;
    const c = AciColorTable.rgb(aci);
    return new CadColor(aci, c[0], c[1], c[2]);
  }
  static byLayer() { return CadColor.byIndex(CadColor.BY_LAYER); }   // レイヤの色に従う印 (ByLayer) の色
  static byBlock() { return CadColor.byIndex(CadColor.BY_BLOCK); }
  // #rgb・#rrggbb の文字から色を作る。読めなければ黒。aciIndex は既定で -1 (色番号に対応しない RGB の色)
  // 【変更 0.9521】読んだ文字ごとの 0xRRGGBB (読めなければ -1) を覚えて、同じ色の文字を図形ごとに読み直さない
  //   (JWW・JWC・SXF は図形ごとにここを通る。色は毎回新しく作る: 呼んだ側が書き換えても他の図形に移らない)
  static fromHex(hex: string, aciIndex = CadColor.RGB) {
    const key = typeof hex === 'string' ? hex : String(hex || '');
    let v = HEX_RGB.get(key);
    if (v === undefined) {
      let h = key.trim();
      if (h.length === 4 && h[0] === '#') h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
      const m = /^#([0-9a-fA-F]{6})$/.exec(h);
      v = m ? parseInt(m[1], 16) : -1;
      if (HEX_RGB.size >= 4096) HEX_RGB.clear();
      HEX_RGB.set(key, v);
    }
    if (v < 0) return new CadColor(aciIndex, 0, 0, 0);
    return new CadColor(aciIndex, v >>> 16, (v >>> 8) & 255, v & 255);
  }
  /* 数値(ACI) / hex 文字列 / CadColor / 構造化複製後のプレーンオブジェクト を受け付ける */
  static of(v: CadColor | number | string | { r: number; g: number; b: number; aciIndex?: number } | null | undefined) {   // 最後の形は Worker から戻った (プロトタイプの無い) 色
    if (v instanceof CadColor) return v;
    if (v === undefined || v === null) return CadColor.byLayer();
    if (typeof v === 'number') return CadColor.byIndex(v);
    if (typeof v === 'string') return CadColor.fromHex(v);
    if (typeof v === 'object' && typeof v.r === 'number') {
      const c = new CadColor(v.aciIndex === undefined ? CadColor.RGB : v.aciIndex, v.r, v.g, v.b);
      if ((v as { asIs?: boolean }).asIs) c.asIs = true;   // 【追加 0.13051】
      return c;
    }
    return CadColor.byLayer();
  }
  isByLayer() { return this.aciIndex === CadColor.BY_LAYER; }   // レイヤの色に従うか
  isByBlock() { return this.aciIndex === CadColor.BY_BLOCK; }   // ブロックの色に従うか
  toHex() {   // #rrggbb の字にする
    const h = (v: number) => HEX2[Math.max(0, Math.min(255, v | 0))];   // 【変更 0.2161】表を引く (描き直しのたびに図形ごとに呼ばれる)
    return '#' + h(this.r) + h(this.g) + h(this.b);
  }
}
// =================================================================================================
// 画層 (レイヤー): 名前・色・表示するか・印刷するか・線種・線の太さ (mm、-1 は既定)
export class CadLayer { // mathacad/model/CadLayer.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare name: string;
  declare color: CadColor;
  declare visible: boolean;
  declare plottable: boolean;
  declare lineTypeName: string;
  declare lineWeightMm: number;
  declare frozen?: boolean;   // DXF・DWG の凍結した画層。そこに置いたブロックは、中身 (別の画層の図形) も出さない (非表示の画層は中身を出す)
  declare alpha?: number;   // 【追加 0.1182】画層の不透明度 (0〜1。DXF の画層の拡張データ AcCmTransparency の 1071)。無ければ不透明
  constructor(name: string, color: CadColor, visible = true, plottable = true, lineTypeName = "", lineWeightMm = -1.0) {
    this.name = name;
    this.color = CadColor.of(color);   // 【v0.90】hex 文字列 / ACI 番号 / CadColor のいずれも受ける
    this.visible = visible;
    this.plottable = plottable;
    this.lineTypeName = lineTypeName;
    this.lineWeightMm = lineWeightMm;
  }
  // 名前 "0"・色 7 の既定の画層
  static defaultLayer() {
    return new CadLayer("0", CadColor.byIndex(7), true, true, "", -1.0);
  }
}
// =================================================================================================
// ブロック (名前・基点・中の図形)。挿入 (CadInsert) が基点を挿入点に合わせて描く
export class CadBlock { // mathacad/model/CadBlock.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare _name: string;
  declare basePt: Point2D;
  declare entitiesArr: CadEntity[];
  constructor(name: string, basePoint: Point2D, entities: CadEntity[]) {
    this._name = name;
    this.basePt = basePoint;
    this.entitiesArr = entities || [];
  }
  name() {   // ブロックの名前
    return this._name;
  }
  basePoint() {   // 基点
    return this.basePt;
  }
  entities() {   // 中の図形
    return this.entitiesArr;
  }
}
// =================================================================================================
// =================================================================================================
// 【追加 0.106】DXF/DWG のテキスト制御コードを実際の文字に直す。
//
// TEXT / ATTRIB / 寸法値では %%d(度) %%c(直径) %%p(公差±) が広く使われ、
// 日本の図面でも「φ600」「90°」のように必ず出てくる。これまで置換して
// いなかったため、画面には "%%c600" "90%%d" と生のまま出ていた。
// MTEXT の積み上げ文字 \S分子^分母; も未処理で、"70\S0.01^ 0.02;" が
// そのまま表示されていた。
//   %%d → °   %%c → ⌀   %%p → ±   %%% → %
//   %%o %%u %%k → 上線・下線・取り消し線の切り替え。ここでは取り除く (【0.2843 から】飾りは markCadDeco が先に印にして描く)
//   %%nnn     → 文字コード指定
//   \S a^b;   → a/b   (^ の他に / と # も区切りに使われる)
// =================================================================================================
// 【追加 0.1152】MTEXT の \\ (\ の字)・\{・\} (括弧の字) を、書式を外す間だけ文字に出てこない印 (U+FDD0〜U+FDD2。Unicode の非文字) に替える。
//   書式の外し方 (\P・\H…; など) と decodeCadTextCodes (\S・\U+ など) が、字としての \ の後ろを書式と読み違えないように
const MT_BS = '\uFDD0', MT_LB = '\uFDD1', MT_RB = '\uFDD2';
export function mtextEscapes(s: string) {   // 字としての \\・\{・\} を印に替える
  return !s.includes('\\') ? s : s.replace(/\\([\\{}])/g, (_m: string, c: string) => (c === '\\' ? MT_BS : c === '{' ? MT_LB : MT_RB));
}
export function mtextUnescape(s: string) {   // 印を \・{・} の字に戻す
  return /[\uFDD0-\uFDD2]/.test(s) ? s.replace(/[\uFDD0-\uFDD2]/g, (c: string) => (c === MT_BS ? '\\' : c === MT_LB ? '{' : '}')) : s;
}
// 【追加 0.2843】文字の飾り (下線・上線・取り消し線)。TEXT の %%u・%%o・%%k (切り替え) と MTEXT の \L \l・\O \o・\K \k (入・切。{ } の中は
//   閉じ括弧で元に戻る) を、書式を外す前に「この後の状態」の印 (U+FDD8 + ビット。1 = 下線、2 = 上線、4 = 取り消し線。Unicode の非文字) に替える。
//   書式の外し方は印を残したまま同じに通し、最後に cadDecoLines が印を外して行ごとの範囲にする。0.2842 までは飾りを取り除くだけだった
//   (日本の図面の「%%u平面図」のような図の名前の下線が出なかった。acadrust の ed333b9 が描くようにしたのを見て取り入れた。コードは写していない)
const DECO0 = 0xFDD8;
const DECO_RE = /[\uFDD8-\uFDDF]/g;
/* 飾りの符号を含むか (含まなければ印を作らない) */
export function hasCadDeco(s: string) { return !!s && /%%[uUoOkK]|\\[LlOoKk]/.test(s); }
// %%u・%%o・%%k (切り替え) と \L・\O・\K (入・切) を「この後の飾りの状態」の印に替える。{ } の中で変えた飾りは閉じ括弧で元に戻す
export function markCadDeco(s: string): string {
  let out = '', st = 0;
  const stack: number[] = [], mark = () => String.fromCharCode(DECO0 + st);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '%' && s[i + 1] === '%') {
      if (s[i + 2] === '%') { out += '%%%'; i += 2; continue; }
      const k = 'uUoOkK'.indexOf(s[i + 2] || '');
      if (k >= 0) { st ^= 1 << (k >> 1); out += mark(); i += 2; continue; }
    }
    if (c === '\\' && i + 1 < s.length) {
      const k = 'LlOoKk'.indexOf(s[i + 1]);
      if (k >= 0) { const bit = 1 << (k >> 1); st = k % 2 === 0 ? st | bit : st & ~bit; out += mark(); i++; continue; }
      out += c + s[i + 1]; i++; continue;
    }
    if (c === '{') stack.push(st);
    else if (c === '}' && stack.length) { const p = stack.pop()!; if (p !== st) { st = p; out += c + mark(); continue; } }
    out += c;
  }
  return out;
}
/* 飾りの範囲 (行の中の文字の位置 s から e の前まで。bits は 1 = 下線、2 = 上線、4 = 取り消し線) */
export interface CadDecoRange { bits: number; s: number; e: number }
/* 印の付いた文字を行に分け、行ごとの飾りの範囲にする。印を外した文字が plain と違えば (書式の外し方で前後の空白が変わったなど) 飾らない */
export function cadDecoLines(marked: string, plain: string): CadDecoRange[][] | null {
  if (!marked || marked.replace(DECO_RE, '') !== plain) return null;
  let st = 0, any = false;
  const out: CadDecoRange[][] = [];
  for (const ln of marked.split('\n')) {
    const ranges: CadDecoRange[] = [];
    let n = 0, start = 0;
    for (let i = 0; i < ln.length; i++) {
      const code = ln.charCodeAt(i);
      if (code >= DECO0 && code <= DECO0 + 7) {
        const ns = code - DECO0;
        if (ns !== st) { if (st && n > start) ranges.push({ bits: st, s: start, e: n }); st = ns; start = n; }
        continue;
      }
      n++;
    }
    if (st && n > start) ranges.push({ bits: st, s: start, e: n });
    if (ranges.length) any = true;
    out.push(ranges);
  }
  return any ? out : null;
}
// 図面の文字の書き方の印 (積み上げ \S、\U+ ・\M+ の文字の番号、%%c・%%d などの特別な字) を表示する字に直す
// 【変更 0.11114】置き換えは rust/kernels の common/mtext.rs (cad_text_decode)。\ も %% も無ければ置き換える所が無いので部品を呼ばない
//   (0.11113 までの正規表現は凍結した tests/unit/ref/cad-text-ts.ts)
const textK = new KernelsSlot();
export function decodeCadTextCodes(s: string) {   // CAD の文字の書式の印 (%%d・\U+ など) を字に直す (計算は部品)
  if (!s || (!s.includes('\\') && !s.includes('%%'))) return s;
  const kk = textK.take(), n = s.length, nb = Math.max(8, n * 2), p = kk.alloc8(nb) >>> 0;
  let out = '';
  try {
    const T = new Uint16Array(kk.memory.buffer, p, n);
    for (let i = 0; i < n; i++) T[i] = s.charCodeAt(i);
    kk.cad_text_decode(p, n);
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0;
    out = u16String(new Uint16Array(kk.memory.buffer.slice(rp, rp + (rn & ~1))));
    kk.result_clear();
  } finally { kk.free8(p, nb); }
  textK.give(kk);
  return out;
}
// 【追加 0.11121】parseMtext に渡されたとき、同じ置き換えを部品の中で掛ける印 (mtext.ts から model.ts を読むと回り込みになるので印で見分ける)
decodeCadTextCodes.inKernel = true;
// 図面の頭の変数 (DXF の HEADER・DWG のヘッダー。$INSUNITS など) を名前で引く表
export class CadHeader { // mathacad/model/CadHeader.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare variables: Record<string, any>;
  constructor(variables: Record<string, any>) {
    this.variables = variables || {};
  }
  variable(name: string) {   // HEADER の変数 (無ければ undefined)
    return this.variables[name];
  }
  static empty() {   // 変数の無いヘッダー
    return new CadHeader({});
  }
}
// =================================================================================================
/* 【追加 0.706】ハッチの模様の線の組 1 つ: 角度 (度)・基準点・次の線へのずれ・破線の並び (正は線、負は空き、0 は点。図形の単位) */
export interface HatchPatLine { a: number; x: number; y: number; dx: number; dy: number; dash: number[] }
/*
 * 用紙空間の VIEWPORT (ビューポート) の図形。
 * 用紙の決まった位置・倍率で、モデル空間をのぞく「窓」を決める。
 *
 * @param id           ビューポートの番号 (DXF の 69)
 * @param paperCenter  用紙空間での中心 (DXF の 10・20)
 * @param paperWidth   用紙空間での幅 (DXF の 41)
 * @param paperHeight  用紙空間での高さ (DXF の 40)
 * @param modelCenter  モデル空間でのビューの中心 (DXF の 12・22)
 * @param modelHeight  モデル空間でのビューの高さ (DXF の 45)
 */
export class CadViewport { // mathacad/model/CadViewport.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare id: number;
  declare paperCenterPt: Point2D;
  declare paperW: number;
  declare paperH: number;
  declare modelCenterPt: Point2D;
  declare modelH: number;
  declare off?: boolean;   // DWG: 表示を切ったビューポート (中身は描かないが、枠線は描く)
  declare twist?: number;   // 【追加 0.706】ビューの傾き (DXF の VIEWPORT の 51、度。反時計回り)
  declare target?: Point2D;   // 【追加 0.706】ビューの目標点 (17・27。傾けるときの中心)
  declare tilt?: { rot: number; k: number; dy: number };   // 見る向きが真上でないビュー (tiltOf)。目標点のまわりに rot 度回し、y を k 倍して dy ずらす
  /* 見る向き (DXF の VIEWPORT の 16・26・36) が真上でないとき、高さ 0 の図形を画面の座標 (DCS) へ写す形を返す。
   *  DCS の横軸は Z 軸 × 向き (任意の軸の決め方)。真上から 1° ほどまで、真横に近い向き (高さを持たない読みでは線につぶれる)、
   *  下からの向きはそのまま (真上から) 描く */
  static tiltOf(x: number, y: number, z: number, tz: number): { rot: number; k: number; dy: number } | undefined {
    const len = Math.hypot(x, y, z);
    if (!(len > 0) || !Number.isFinite(len)) return undefined;
    const nx = x / len, ny = y / len, nz = z / len;
    if ((Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) || !(nz >= 0.1)) return undefined;
    return { rot: -Math.atan2(nx, -ny) * 180 / Math.PI, k: nz, dy: -Math.hypot(nx, ny) * (Number.isFinite(tz) ? tz : 0) };
  }
  declare frozen?: string[];   // 【追加 0.971】このビューポートだけで凍結した画層の名前 (DXF の VIEWPORT の 331・R12 の 1003)
  declare clipHandle?: string;   // 【追加 0.1179】多角形のビューポートの切り抜きの境界にした用紙空間の図形のハンドル (大文字の 16 進。DXF の 340・90 の 0x10000)
  declare clip?: Point2D[];   // 【追加 0.1179】その境界の多角形 (用紙の座標)。無ければ四角 (paperBounds) で切る
  constructor(id: number, paperCenter: Point2D, paperWidth: number, paperHeight: number, modelCenter: Point2D, modelHeight: number) {
    this.id = id;
    this.paperCenterPt = paperCenter;
    this.paperW = paperWidth;
    this.paperH = paperHeight;
    this.modelCenterPt = modelCenter;
    this.modelH = modelHeight;
  }
  paperCenter() {   // 用紙の上での窓の中心
    return this.paperCenterPt;
  }
  paperWidth() {   // 用紙の上での窓の幅
    return this.paperW;
  }
  paperHeight() {   // 用紙の上での窓の高さ
    return this.paperH;
  }
  modelCenter() {   // 窓に写すモデルの中心
    return this.modelCenterPt;
  }
  modelHeight() {   // 窓に写すモデルの高さ
    return this.modelH;
  }
  modelWidth() {   // 窓に写すモデルの幅 (窓の縦横の比から)
    return this.paperH === 0 ? 0 : this.modelH * (this.paperW / this.paperH);
  }
  paperBounds() {   // 用紙の上での窓の範囲
    return new Bounds2D(this.paperCenterPt.x - this.paperW / 2,
      this.paperCenterPt.y - this.paperH / 2,
      this.paperCenterPt.x + this.paperW / 2,
      this.paperCenterPt.y + this.paperH / 2);
  }
  modelBounds() {   // 窓に写すモデルの範囲
    const mw = this.modelWidth();
    return new Bounds2D(this.modelCenterPt.x - mw / 2,
      this.modelCenterPt.y - this.modelH / 2,
      this.modelCenterPt.x + mw / 2,
      this.modelCenterPt.y + this.modelH / 2);
  }
}
// =================================================================================================
/*
 * 図枠の図形とビューポートの定義を持つ、用紙空間のレイアウト 1 つ。
 * モデル空間の中身を、図枠や注記とともに用紙に置いたビューポートからのぞいて描く
 * (組み合わせて描く) ときに使う。
 *
 * @param entities       ビューポート以外の用紙空間の図形 (図枠・文字・線)
 * @param frameBounds    用紙全体の範囲 (図形から計算)
 * @param drawingArea    図を描く範囲が 1 つだけのとき、その範囲 (図枠だけで見分けていた頃の名残)
 * @param viewports      モデル空間を用紙の範囲に写すビューポートの定義
 * @param paperWidthMm   用紙の本当の幅 (mm、分からなければ 0)
 * @param paperHeightMm  用紙の本当の高さ (mm、分からなければ 0)
 * @param plotRotation   AcDbPlotSettings の印刷の回転 (0 = なし、1 = 90°、2 = 180°、3 = 270°)
 * @param plotInfo       AcDbPlotSettings の {units, margins: [左, 下, 右, 上]} (0.135)
 */
export class PaperLayout { // mathacad/model/PaperLayout.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare entitiesArr: CadEntity[];
  declare frameBds: Bounds2D | null;
  declare drawingAreaBds: Bounds2D | null;
  declare viewportsArr: CadViewport[];
  declare paperW: number;
  declare paperH: number;
  declare plotRot: number;
  declare layoutName: string;
  declare paperUnits: number;
  declare paperMargins: number[] | null;
  constructor(entities: CadEntity[], frameBounds: Bounds2D | null, drawingArea: Bounds2D | null, viewports: CadViewport[] = [], paperWidthMm = 0, paperHeightMm = 0, plotRotation = 0, layoutName = '', plotInfo: { units?: number; margins?: number[] } | null = null) {
    this.entitiesArr = entities || [];
    this.frameBds = frameBounds;
    this.drawingAreaBds = drawingArea;
    this.viewportsArr = viewports;
    this.paperW = paperWidthMm;
    this.paperH = paperHeightMm;
    this.plotRot = plotRotation;
    // 【追加 0.132】シート名。DXF は LAYOUT オブジェクト(グループ 1)から
    // 拾える。分からない形式では空文字のままで、UI 側が「番号 / 総数」
    // だけを出す。
    this.layoutName = layoutName || '';
    // 【追加 0.135】用紙の実寸を用紙空間の座標系へ持ち込むのに要る 2 つ。
    //   paperUnits … 用紙空間 1 単位が何か (0=inch / 1=mm / 2=pixel)。
    //     用紙幅・高さ (44/45) は用紙単位に関わらず必ず mm で入っているので、
    //     用紙空間の座標と比べるにはこの換算が要る。
    //     (実測: elevations.dwg の 36×24inch シートは 914.4×609.6 と入り、
    //      用紙空間の図形は 34.7×23.3 = inch。pumping_station は
    //      841×594 に対し図形が 816×544 = mm。)
    //   paperMargins … 印字可能領域の余白 (mm)。用紙空間の原点は
    //     印字可能領域の左下なので、用紙の左下は (-左余白, -下余白) になる。
    this.paperUnits = plotInfo && typeof plotInfo.units === 'number' ? plotInfo.units : 1;
    this.paperMargins = (plotInfo?.margins) ? plotInfo.margins : null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.135】用紙そのものの外形を、用紙空間の座標で返す。
  // 用紙寸法が分からなければ null。
  mediaBounds() {
    if (!this.hasPaperSize()) return null;
    const w = this.effectiveWidthMm(),
      h = this.effectiveHeightMm();
    if (!(w > 0 && h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
    // 用紙幅・高さ (mm) を用紙空間の単位へ直す係数。
    // 【修正 0.139】0=inch とそれ以外、の 2 分岐にしていたため、
    // 2=pixel が mm の側に紛れ込んでいた。pixel は 1 単位が何 mm かが
    // 図面から決まらないので、用紙外形を出さない (図形の外接矩形を使う
    // 0.134 までの見え方に戻る)。実データでは 2 を宣言する図面が
    // 見つかっていないため、これで絵が変わる図面は無い。
    let u;
    if (this.paperUnits === 0) u = 1 / 25.4;
    else if (this.paperUnits === 1) u = 1;
    else return null;
    const m = this.paperMargins || [0, 0, 0, 0];
    // 回転が 90/270 のときは余白の向きも入れ替わるが、余白は用紙寸法に対して
    // 小さく (実データでは 0.8〜17.8mm)、外形の大きさは変わらないので、
    // ここでは向きを入れ替えずに左下の起点としてだけ使う。
    const x0 = -(m[0] || 0) * u,
      y0 = -(m[1] || 0) * u;
    return new Bounds2D(x0, y0, x0 + w * u, y0 + h * u);
  }
  entities() {   // レイアウトの図形
    return this.entitiesArr;
  }
  name() {   // レイアウトの名前
    return this.layoutName;
  }
  frameBounds() {   // 図面枠の範囲
    return this.frameBds;
  }
  drawingArea() {   // 作図の範囲
    return this.drawingAreaBds;
  }
  viewports() {   // ビューポートの並び
    return this.viewportsArr;
  }
  hasViewports() {   // ビューポートがあるか
    return this.viewportsArr.length > 0;
  }
  hasPaperSize() {   // 用紙の大きさが分かっているか
    return this.paperW > 0 && this.paperH > 0;
  }
  effectiveWidthMm() {   // 回して刷る向きを入れた用紙の幅 mm
    return (this.plotRot === 1 || this.plotRot === 3) ? this.paperH : this.paperW;
  }
  effectiveHeightMm() {   // 回して刷る向きを入れた用紙の高さ mm
    return (this.plotRot === 1 || this.plotRot === 3) ? this.paperW : this.paperH;
  }
}
// =================================================================================================
// 図形の共通の属性: ハンドル・画層・色・線種・線の太さ (mm。負の値は下の LW_*)、形式ごとの追加の印
export class EntityProperties { // mathacad/model/entity/EntityProperties.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare penNumber: number;
  declare penAttr: number;
  declare jwwMark?: boolean;   // 【追加 0.14351】JWW の点マークの形 (ブロックに置いても回転だけを受け、裏返さない。描く順では「その他」)
  declare jwwInBlock?: boolean;   // 【追加 0.14351】JWW のブロックから展開した図形 (用紙のソリッド・画像を先に描く対象にしない)
  declare jwwRefLayer?: boolean;   // 【追加 0.12871】JWW のブロックの参照で「元データのレイヤを優先する」が無い (中身は参照のレイヤで表示を決める)
  declare sxfColorCode: number;
  declare handle: string;
  declare layerName: string;
  declare color: CadColor;
  declare lineTypeName: string;
  declare lineWeightMm: number;
  declare pointMm?: number;   // 【追加 0.1232】JWW の実点の半径 (用紙の mm。実点を指定半径で描く図面だけ。画面と印刷のどちらに使うかは _jww.pointScreen・pointPrint)
  declare jwwScreenColor?: CadColor;   // 【追加 0.758】JWW の jw_cad の画面の色 (設定で選んだときだけ使う。color は印刷向けの色)
  declare rasterColor?: CadColor;   // 【追加 0.576】青くする前の色。モノクロのラスタはこの色で描く
  declare ltScale?: number;   // 【追加 0.952】図形の線種の尺度 (DXF の 48。無ければ 1)
  declare alpha?: number;   // 【追加 0.1182】不透明度 (0〜1。DXF の 440・DWG の色の透明度)。無ければ画層の値 (ByLayer)、-1 は挿入したブロックの値 (ByBlock)
  declare fixAt?: Point2D;   // 【追加 0.974】SXF の矢印・点マーカ: 用紙の上の大きさが決まっている記号の置き場所。部分図・作図部品に置いても、回転と移動だけを受け、倍率を受けない (実装規約 1-4・1-6)
  declare rasterIdx?: number;   // 【追加 0.575】SXF のラスタの存在範囲を示す折線のとき、CadDocument._sxfRasters の番号
  // 線の太さの値「レイヤの太さを使う」
  static LW_BY_LAYER = -1.0;
  // 線の太さの値「ブロックの太さを使う」
  static LW_BY_BLOCK = -2.0;
  // 線の太さの値「既定の太さを使う」
  static LW_DEFAULT = -3.0;
  constructor(handle: string, layerName: string, color: CadColor, lineTypeName: string, lineWeightMm: number) {
    this.handle = handle;
    this.layerName = layerName;
    // 【v0.90】色は CadColor で保持する(ByLayer/ByBlock をモデルとして持つため)。
    // hex 文字列・ACI 番号を渡している既存の呼び出し側はそのまま動く。
    this.color = CadColor.of(color);
    this.lineTypeName = lineTypeName;
    this.lineWeightMm = lineWeightMm;
  }
  /* 【追加 0.1182】透明度の値 (DXF の 440・1071、DWG の色の BL。上の 8 ビットが種類: 0 = ByLayer、1 = ByBlock、2 = 下の 8 ビットが不透明度 0〜255)
   * を alpha (0〜1、ByBlock は -1、ByLayer は undefined) にする */
  static alphaOf(raw: number | null | undefined): number | undefined {
    if (raw === null || raw === undefined || !Number.isFinite(raw)) return undefined;
    const t = (raw >>> 24) & 0xff;
    if (t === 2) return (raw & 0xff) / 255;
    if (t === 1) return -1;
    return undefined;
  }
  static defaults() {   // 既定の属性 (レイヤ 0、色と線の太さは ByLayer)
    return new EntityProperties("0", "0", CadColor.byLayer(), "", EntityProperties.LW_BY_LAYER);
  }
  isColorByLayer() { return this.color.isByLayer(); }   // 色がレイヤに従うか
  isColorByBlock() { return this.color.isByBlock(); }   // 色がブロックに従うか
  static of (...args: any[]) {   // (handle, layer, color, lineType, lineWeight) か (layer, color, lineType, lineWeight)
    if (args.length === 5) {
      // (ハンドル, レイヤ名, 色, 線種名, 線の太さ mm)
      return new EntityProperties(args[0], args[1], args[2], args[3], args[4]);
    } else {
      // (レイヤ名, 色, 線種名, 線の太さ mm)。ハンドルは空
      return new EntityProperties("", args[0], args[1], args[2], args[3]);
    }
  }
}
// =================================================================================================
// 図形の元。bounds は図形の範囲 (この元は 0,0 の点)
export class CadEntity { // mathacad/model/entity/CadEntity.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare _props: EntityProperties;
  constructor(props: EntityProperties) {
    this._props = props;
  }
  properties() {   // 属性 (レイヤ・色・線種・太さ)
    return this._props;
  }
  bounds() {   // 図形の範囲 (形を持つ図形が上書きする)
    return new Bounds2D(0, 0, 0, 0);
  }
}
// =================================================================================================
// 線分 (始点・終点)
export class CadLine extends CadEntity { // mathacad/model/entity/CadLine.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare startPt: Point2D;
  declare endPt: Point2D;
  constructor(start: Point2D, end: Point2D, props: EntityProperties) {
    super(props);
    this.startPt = start;
    this.endPt = end;
  }
  start() {   // 始点
    return this.startPt;
  }
  end() {   // 終点
    return this.endPt;
  }
  override bounds() {   // 範囲 (両端を囲む箱)
    return new Bounds2D(
      Math.min(this.startPt.x, this.endPt.x),
      Math.min(this.startPt.y, this.endPt.y),
      Math.max(this.startPt.x, this.endPt.x),
      Math.max(this.startPt.y, this.endPt.y)
    );
  }
}
// =================================================================================================
// 円 (中心・半径)
export class CadCircle extends CadEntity { // mathacad/model/entity/CadCircle.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare centerPt: Point2D;
  declare r: number;
  constructor(center: Point2D, radius: number, props: EntityProperties) {
    super(props);
    this.centerPt = center;
    this.r = radius;
  }
  center() {   // 中心
    return this.centerPt;
  }
  radius() {   // 半径
    return this.r;
  }
  override bounds() {   // 範囲 (円を囲む箱)
    return new Bounds2D(
      this.centerPt.x - this.r,
      this.centerPt.y - this.r,
      this.centerPt.x + this.r,
      this.centerPt.y + this.r
    );
  }
}
// =================================================================================================
// 円弧 (中心・半径・始めと終わりの角。角は度で、0° は +X。isClockwise なら時計回りに始め → 終わり)
export class CadArc extends CadEntity { // mathacad/model/entity/CadArc.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare centerPt: Point2D;
  declare r: number;
  declare sa: number;
  declare ea: number;
  declare isCw: boolean;
  constructor(center: Point2D, radius: number, startAngle: number, endAngle: number, props: EntityProperties, isClockwise = false) {
    super(props);
    this.centerPt = center;
    this.r = radius;
    this.sa = startAngle;
    this.ea = endAngle;
    this.isCw = isClockwise;
  }
  center() {   // 中心
    return this.centerPt;
  }
  radius() {   // 半径
    return this.r;
  }
  startAngle() {   // 始まりの角度 (度)
    return this.sa;
  }
  endAngle() {   // 終わりの角度 (度)
    return this.ea;
  }
  startPoint() {   // 始点
    return new Point2D(
      this.centerPt.x + this.r * Math.cos(this.sa * Math.PI / 180),
      this.centerPt.y + this.r * Math.sin(this.sa * Math.PI / 180)
    );
  }
  endPoint() {   // 終点
    return new Point2D(
      this.centerPt.x + this.r * Math.cos(this.ea * Math.PI / 180),
      this.centerPt.y + this.r * Math.sin(this.ea * Math.PI / 180)
    );
  }
  /* 【変更 0.1362】円弧の通る範囲だけ (両端と、途中で通る 0°・90°・180°・270° の点)。
   *  0.1361 までは円全体 (中心 ± 半径) で、半径 8,400 の短い円弧 1 本で全体表示が 10 倍以上に広がった (DynaCAD の施工要領図)。
   *  開きの角度が 0 か 360° 以上なら円全体 */
  override bounds() {
    const cx = this.centerPt.x, cy = this.centerPt.y, r = this.r;
    const a0 = this.isCw ? this.ea : this.sa, a1 = this.isCw ? this.sa : this.ea;   // 反時計回りに a0 → a1
    let sw = ((a1 - a0) % 360 + 360) % 360;
    if (!Number.isFinite(sw) || sw < 1e-9 || Math.abs(a1 - a0) >= 360) return new Bounds2D(cx - r, cy - r, cx + r, cy + r);
    const pt = (deg: number) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180)];   // 円の角度 deg の点
    const p0 = pt(a0), p1 = pt(a0 + sw);
    let minX = Math.min(p0[0], p1[0]), maxX = Math.max(p0[0], p1[0]), minY = Math.min(p0[1], p1[1]), maxY = Math.max(p0[1], p1[1]);
    const s0 = ((a0 % 360) + 360) % 360;
    for (let q = Math.ceil(s0 / 90) * 90; q < s0 + sw; q += 90) {
      const k = ((q / 90) % 4 + 4) % 4;
      if (k === 0) maxX = cx + r; else if (k === 1) maxY = cy + r; else if (k === 2) minX = cx - r; else minY = cy - r;
    }
    return new Bounds2D(minX, minY, maxX, maxY);
  }
}
// =================================================================================================
// 折れ線 (頂点の並び。頂点ごとのふくらみ bulge は次の頂点までの円弧: tan(中心角 / 4)、正は反時計回り)
export class CadPolyline extends CadEntity { // mathacad/model/entity/CadPolyline.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare verticesArr: InstanceType<typeof CadPolyline.Vertex>[];
  declare closedFlag: boolean;
  // 【追加 0.2841】線種の模様を頂点ごとに始め直す (DXF・DWG の 2D ポリラインで「線種の生成」PLINEGEN が無いとき。AutoCAD と同じ)。
  //   無い (undefined) ときは今までどおり全体を通して続ける (ほかの形式・3D ポリライン)。ふだんは持ち物を作らない (受け渡しの形を変えない)
  declare segDash?: boolean;
  declare vpBorder?: boolean;   // ビューポートの枠線。枠線だけの用紙は中身の無い用紙と扱う
  declare jwwImage?: boolean;   // 【追加】JWW の画像の枠 (左下・左上・右上・右下)。部分図の中では裏返さず、縦横に同じ倍率を掛ける (仕様書 8A.1)
  static Vertex = class {
    // 【追加 0.294】TypeScript のための値の宣言
    declare point: Point2D;
    declare bulge: number;
    constructor(point: Point2D, bulge = 0) {
      this.point = point;
      this.bulge = bulge;
    }
    hasBulge() {   // ふくらみ (円弧) のある頂点か
      return Math.abs(this.bulge) > 1e-10;
    }
  };
  constructor(vertices: InstanceType<typeof CadPolyline.Vertex>[], closed: boolean, props: EntityProperties) {
    super(props);
    this.verticesArr = vertices;
    this.closedFlag = closed;
  }
  vertices() {   // 頂点の並び
    return this.verticesArr;
  }
  closed() {   // 閉じているか
    return this.closedFlag;
  }
  override bounds() {   // 範囲 (頂点を囲む箱)
    return Bounds2D.ofPoints(this.verticesArr.map(v => v.point || (v as unknown as Point2D)));   // 頂点ではなく点そのものが入っていることもある 【変更 0.1693】ofPoints
  }
}
// =================================================================================================
/*
 * DXF の SOLID: 塗った 2 次元の三角形か四角形。
 * p1〜p4 が角 (三角形は p4 が p3 と同じ)。
 * DXF の SOLID の角の順は p1, p2, p4, p3 (並びのとおりではない) に注意。
 */
// 塗りつぶした 3・4 角形 (DXF の SOLID・TRACE と同じ並び: 4 点目が無ければ 3 点目と同じ)
export class CadSolid extends CadEntity { // mathacad/model/entity/CadSolid.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare p1: Point2D;
  declare p2: Point2D;
  declare p3: Point2D;
  declare p4: Point2D;
  constructor(p1: Point2D, p2: Point2D, p3: Point2D, p4: Point2D | null, props: EntityProperties) {
    super(props);
    this.p1 = p1;
    this.p2 = p2;
    this.p3 = p3;
    this.p4 = p4 || p3;
  }
  override bounds() {   // 範囲 (4 点を囲む箱)
    let minX = Math.min(this.p1.x, this.p2.x, this.p3.x, this.p4.x);
    let minY = Math.min(this.p1.y, this.p2.y, this.p3.y, this.p4.y);
    let maxX = Math.max(this.p1.x, this.p2.x, this.p3.x, this.p4.x);
    let maxY = Math.max(this.p1.y, this.p2.y, this.p3.y, this.p4.y);
    return new Bounds2D(minX, minY, maxX, maxY);
  }
}
// =================================================================================================
// 点
export class CadPoint extends CadEntity { // mathacad/model/entity/CadPoint.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare pos: Point2D;
  declare ang?: number;   // 【追加 0.13911】点の印 ($PDMODE) の X 軸の角度 (度。DXF の 50)。無ければ 0
  constructor(pos: Point2D, props: EntityProperties) {
    super(props);
    this.pos = pos;
  }
  position() {   // 位置
    return this.pos;
  }
  override bounds() {   // 範囲 (その点だけ)
    return new Bounds2D(this.pos.x, this.pos.y, this.pos.x, this.pos.y);
  }
}
// =================================================================================================
/* 【追加 0.971】限りの無い線 (DXF・DWG の XLINE) と半直線 (RAY)。base を通り dir の向き (長さは問わない)。
 * ray が true なら base から dir の向きだけ。描くときに画面の端まで伸ばす。bounds() は base の 1 点 (全体表示を広げない) */
// 無限の構築線 (ray なら基点から片側だけの放射線)。描くときに画面の端まで伸ばす
export class CadXline extends CadEntity {
  declare base: Point2D;
  declare dir: Point2D;
  declare ray: boolean;
  declare noExtent?: boolean;   // 図形の範囲に基点も入れない (DGN から作った線。DWG・DXF の XLINE は基点を入れる)
  constructor(base: Point2D, dir: Point2D, ray: boolean, props: EntityProperties) {
    super(props);
    this.base = base;
    this.dir = dir;
    this.ray = ray;
  }
  override bounds() {   // 範囲 (基点だけ)
    return new Bounds2D(this.base.x, this.base.y, this.base.x, this.base.y);
  }
}
// =================================================================================================
/* 【追加 0.971】背景で隠す図形 (DXF・DWG の WIPEOUT、MTEXT の背景のマスク)。boundary は閉じた多角形の点 (WCS)。
 * 描くときは背景の色で塗り、frame が true なら図形の色で枠を引く */
export class CadWipeout extends CadEntity {
  declare boundary: Point2D[];
  declare frame: boolean;
  constructor(boundary: Point2D[], frame: boolean, props: EntityProperties) {
    super(props);
    this.boundary = boundary;
    this.frame = frame;
  }
  override bounds() {   // 範囲 (境界の点を囲む箱)
    if (!this.boundary.length) return new Bounds2D(0, 0, 0, 0);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of this.boundary) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return new Bounds2D(x0, y0, x1, y1);
  }
}
// =================================================================================================
// ブロックの挿入 (ブロック名・挿入点・X と Y の倍率・回転の角 (度))
export class CadInsert extends CadEntity { // mathacad/model/entity/CadInsert.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare _blockName: string;
  declare pos: Point2D;
  declare sx: number;
  declare sy: number;
  declare rot: number;
  declare jwwTextMirror?: boolean;   // 【追加】JWW の［文字も倍率］。中の文字を倍率の符号ごと移す (倍率が負なら鏡文字。仕様書 8A.1)
  declare clip?: Point2D[];   // 【追加 0.1185】ブロックの切り抜き (XCLIP) の境界 (ブロックの座標。common/xclip.ts)
  declare clipInv?: boolean;   // 【追加 0.3436】反転した切り抜き (境界の内を消し、外を残す)
  declare clipFrame?: boolean;   // 【追加 0.13901】$XCLIPFRAME が 1 の図面は切り抜きの境界も線で描く
  constructor(blockName: string, position: Point2D, scaleX: number, scaleY: number, rotation: number, props: EntityProperties) {
    super(props);
    // blockName()というアクセサメソッドと同名にできないため、内部フィールドは
    // _blockNameとする(CadEntity._propsなど本ファイル内の既存の命名規則に合わせる)。
    this._blockName = blockName;
    this.pos = position;
    // 【変更 0.5651】倍率・角度が数でない (NaN・無限大。壊れた DXF の空の値・DWG の壊れた倍精度) ときは、倍率 1・角度 0 にする。
    //   0.5641 までは そのまま持ち、ブロックの中の図形がすべて数でない座標になって挿入ごと消えた (誤り・安定のレビュー 14 巡目 1 回目)
    this.sx = Number.isFinite(scaleX) ? scaleX : 1;
    this.sy = Number.isFinite(scaleY) ? scaleY : 1;
    this.rot = Number.isFinite(rotation) ? rotation : 0;
  }
  blockName() {   // 挿入するブロックの名前
    return this._blockName;
  }
  position() {   // 挿入点
    return this.pos;
  }
  // mathacad/model/entity/CadInsert.java: insertionPoint() のエイリアス。
  // position()はJS版の既存呼び出し箇所で使われているため残し、
  // mathacad本来の名前insertionPoint()も新たに使えるようにする。
  insertionPoint() {
    return this.pos;
  }
  xScale() {   // X の尺度
    return this.sx;
  }
  yScale() {   // Y の尺度
    return this.sy;
  }
  rotation() {   // 回転 (度)
    return this.rot;
  }
  override bounds() {
    // mathacad/model/entity/CadInsert.java: ブロックを展開せずには境界を決められないため、
    // 挿入点のみの0サイズ境界を返す。実際のINSERT境界は
    // CadDocument.effectiveBounds() がブロックを解決して計算する。
    return new Bounds2D(this.pos.x, this.pos.y, this.pos.x, this.pos.y);
  }
}
// =================================================================================================
// 楕円・楕円弧 (中心・長軸の端の点 (中心からの向き)・短軸の比・媒介変数の始めと終わり (ラジアン、0 と 2π なら全周))
export class CadEllipse extends CadEntity { // mathacad/model/entity/CadEllipse.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare centerPt: Point2D;
  declare majorEnd: Point2D;
  declare ratioVal: number;
  declare sp: number;
  declare ep: number;
  constructor(center: Point2D, majorAxisEnd: Point2D, ratio: number, startParam: number, endParam: number, props: EntityProperties) {
    super(props);
    this.centerPt = center;
    this.majorEnd = majorAxisEnd;
    this.ratioVal = ratio;
    // 【追加 0.4461】壊れた媒介変数を直す (69 回目のコード全体レビュー R1)。JWW の楕円弧は「始めの角 + 円弧角」で、壊れたファイルの
    //   円弧角が 1e12 などだと、点の列にする所 (立体の線・地図に重ねる) が 1e13 個の点を作ろうとして止まった。また始めの値が
    //   1e18 を超えると、四分点を数える q++ が値を変えず終わらなかった。普通の値 (|値| ≤ 1e6、幅 ≤ 4π) はそのまま
    const TAU = Math.PI * 2;
    if (!Number.isFinite(startParam) || !Number.isFinite(endParam)) { startParam = 0; endParam = TAU; }
    else if (Math.abs(startParam) > ELLIPSE_PARAM_MAX || Math.abs(endParam) > ELLIPSE_PARAM_MAX || Math.abs(endParam - startParam) > 2 * TAU) {
      const span = endParam - startParam;
      startParam %= TAU;
      endParam = startParam + (Math.abs(span) > TAU ? TAU : span);   // 1 周を超える幅は 1 周 (全体の楕円)
    }
    this.sp = startParam;
    this.ep = endParam;
  }
  center() {   // 中心
    return this.centerPt;
  }
  majorAxisEndpoint() {   // 長軸の端 (中心からの差)
    return this.majorEnd;
  }
  minorRatio() {   // 短軸と長軸の比
    return this.ratioVal;
  }
  startParam() {   // 始まりの媒介変数 (ラジアン)
    return this.sp;
  }
  endParam() {   // 終わりの媒介変数 (ラジアン)
    return this.ep;
  }
  override bounds() {
    // 【修正 v0.89】majorEnd は「中心からの相対ベクトル」であり中心座標ではない。
    // 以前は centerPt を減算していたため、原点から遠い位置にある楕円ほど
    // 半径が原点～中心の距離ぶん過大に評価され、effectiveBounds() が異常に
    // 膨らみ、fitToScreen() で図面全体が極端に小さく表示される原因になっていた。
    // (mathacad/model/entity/CadEllipse.java majorAxisLength() と同じ計算に合わせる)
    const majorLen = Math.sqrt(this.majorEnd.x * this.majorEnd.x + this.majorEnd.y * this.majorEnd.y);
    const minorLen = majorLen * this.ratioVal;
    const r = Math.max(Math.abs(majorLen), Math.abs(minorLen));
    return new Bounds2D(
      this.centerPt.x - r,
      this.centerPt.y - r,
      this.centerPt.x + r,
      this.centerPt.y + r
    );
  }
}
// =================================================================================================
// スプライン (次数・旗・ノット・制御点・通過点)。描く点の列は描く側 (SplineEvaluator) が求める
export class CadSpline extends CadEntity { // mathacad/model/entity/CadSpline.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare deg: number;
  declare flagsVal: number;
  declare knotsArr: number[];
  declare cpts: Point2D[];
  declare fitPts: Point2D[];
  declare weights?: number[];   // 【追加 0.706】有理スプラインの重み (DXF の 41。制御点ごと)
  // mathacad本家の引数順序 (degree, flags, knots, controlPoints, fitPoints, properties) に合わせる。
  // 以前は独自に weights を持つ構造 (degree, controlPoints, knots, weights, props) になっており、
  // フィットポイントで定義されたスプラインのデータが失われる/制御点0件でクラッシュしうる問題があった。
  constructor(degree: number, flags: number, knots: number[], controlPoints: Point2D[], fitPoints: Point2D[], props: EntityProperties) {
    super(props);
    this.deg = degree;
    this.flagsVal = flags || 0;
    this.knotsArr = knots;
    this.cpts = controlPoints || [];
    this.fitPts = fitPoints || [];
  }
  degree() {   // 次数
    return this.deg;
  }
  flags() {   // 印 (1 閉じ・2 周期)
    return this.flagsVal;
  }
  controlPoints() {   // 制御点
    return this.cpts;
  }
  knots() {   // ノットの並び
    return this.knotsArr;
  }
  fitPoints() {   // 通過点
    return this.fitPts;
  }
  isClosed() {   // 閉じているか
    return (this.flagsVal & 1) !== 0;
  }
  isPeriodic() {   // 周期のスプラインか
    return (this.flagsVal & 2) !== 0;
  }
  override bounds() {
    // mathacad/model/entity/CadSpline.java: 制御点があれば制御点、無ければフィットポイントを使う
    const points = this.cpts.length ? this.cpts : this.fitPts;
    if (!points.length) return new Bounds2D(0, 0, 0, 0);
    return Bounds2D.ofPoints(points);   // 【変更 0.1693】
  }
}
// =================================================================================================
/*
 * DXF の DIMENSION (寸法)。
 * 寸法は名前の無いブロック (群コード 2、ふつうは *D##) を参照し、
 * そのブロックが見た目 (線・矢印・文字) を持つ。
 * 描き手は参照したブロックを展開し、ブロックが無ければ
 * 定義点から形を計算する。
 *
 * @param blockName   名前の無いブロックの名前 ("*D1" など)。解けなければ空
 * @param definitionPoint  寸法線の上の定義点 (DXF の 10・20)
 * @param textMidpoint     寸法の文字の中点 (DXF の 11・21)
 * @param featurePoint1    1 本目の補助線の点 (DXF の 13・23)。無ければ null
 * @param featurePoint2    2 本目の補助線の点 (DXF の 14・24)。無ければ null
 * @param dimensionType    寸法の種類の旗 (DXF の 70)
 * @param dimensionText    使う人が書いた寸法の文字 (DXF の 1)
 * @param actualMeasurement 測った値 (DXF の 42)。分からなければ NaN
 * @param dimRotation      寸法線の回転 (ラジアン)。指定が無ければ NaN
 */
export class CadDimension extends CadEntity { // mathacad/model/entity/CadDimension.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare blkName: string;
  declare defPt: Point2D | null;
  declare txtPos: Point2D | null;
  declare fp1: Point2D | null;
  declare fp2: Point2D | null;
  declare dimType: number;
  declare txt: string;
  declare meas: number;
  declare ang: number;
  declare txtH: number;
  declare txtRot: number;
  constructor(blockName: string, defPoints: Point2D | null, textPos: Point2D | null, fp1: Point2D | null, fp2: Point2D | null, dimType: number, text: string, measurement: number, angle: number, props: EntityProperties, textHeight?: number, textRotDeg?: number) {
    super(props);
    this.blkName = blockName;
    this.defPt = defPoints;
    this.txtPos = textPos;
    this.fp1 = fp1;
    this.fp2 = fp2;
    this.dimType = dimType;
    this.txt = text;
    this.meas = measurement;
    this.ang = angle;
    // 【修正 0.103】SXFの寸法拘束(*_dim_feature)は末尾10パラメータに
    // 「文字列・X・Y・文字高・文字列長・文字間隔・回転角・スラント・配置基点・書出し方向」
    // を持つ。以前はこの文字高を読まず、描画側で「寸法線中点と文字位置の距離×0.7」
    // という推定値を使っていたため、寸法線から離れた位置に文字を置く図面
    // (C0DF016Z.SFC の「遠心ボックス-D600 L=19.5m」等)で文字が10倍規模に
    // 巨大化していた。実測値を保持して描画側で使う。
    this.txtH = (typeof textHeight === 'number' && Number.isFinite(textHeight) && textHeight > 0) ? textHeight : NaN;
    this.txtRot = (typeof textRotDeg === 'number' && Number.isFinite(textRotDeg)) ? textRotDeg : NaN;
  }
  textHeight() {   // 文字の高さ
    return this.txtH;
  }
  textRotation() {   // 文字の回転 (度)
    return this.txtRot;
  }
  blockName() {   // 寸法の形を入れたブロックの名前
    return this.blkName;
  }
  definitionPoint() {   // 定義点
    return this.defPt;
  }
  textMidpoint() {   // 文字の中央の位置
    return this.txtPos;
  }
  featurePoint1() {   // 測る 1 つ目の点
    return this.fp1;
  }
  featurePoint2() {   // 測る 2 つ目の点
    return this.fp2;
  }
  dimensionType() {   // 寸法の種類
    return this.dimType;
  }
  dimensionText() {   // 書き換えた寸法の文字 (無ければ空)
    return this.txt;
  }
  actualMeasurement() {   // 測った値
    return this.meas;
  }
  dimRotation() {   // 寸法線の角度 (度)
    return this.ang;
  }
  override bounds() {   // 範囲 (定義点・文字・測る点を囲む箱)
    return Bounds2D.ofPoints([this.defPt, this.txtPos, this.fp1, this.fp2].filter((p): p is Point2D => !!p));   // 【変更 0.1693】
  }
}
// =================================================================================================
/* 【追加 0.4164】ハッチングのグラデーション。name は DXF の 470 (LINEAR・CYLINDER・SPHERICAL・HEMISPHERICAL・CURVED と INV…)、
 *  ang は向き (度)、shift は DXF の 461 (0 = 中央、0 でなければ左上へずらす。AutoCAD の GFSHIFT)、c1・c2 は 2 色 (#rrggbb。1 色のときの 2 色目は
 *  白か黒を混ぜた色)。Worker を通るので素の値だけ */
export interface CadHatchGradient { name: string; ang: number; shift: number; c1: string; c2: string }
/* 【追加 0.4164】DXF・DWG の読んだ値からグラデーションを作る。1 色 (one) は 2 色目を色合い (tint、0 = 黒・0.5 = そのまま・1 = 白) で作る */
export function hatchGradient(name: string, angRad: number, shift: number, one: boolean, tint: number, colors: CadColor[]): CadHatchGradient | null {
  if (!colors.length) return null;
  const c1 = colors[0];
  let c2 = colors[1];
  if (one || !c2) {
    const t = Number.isFinite(tint) ? Math.min(1, Math.max(0, tint)) : 0.5;
    const to = t >= 0.5 ? 255 : 0, k = Math.abs(t - 0.5) * 2;
    c2 = new CadColor(CadColor.RGB, Math.round(c1.r + (to - c1.r) * k), Math.round(c1.g + (to - c1.g) * k), Math.round(c1.b + (to - c1.b) * k));
  }
  return { name: (name || 'LINEAR').trim().toUpperCase(), ang: Number.isFinite(angRad) ? angRad * 180 / Math.PI : 0, shift: Number.isFinite(shift) ? shift : 0, c1: c1.toHex(), c2: c2.toHex() };
}
// ハッチング (境界の閉じた輪の並び・塗りの種類・模様の名前・角度・尺度)
/*
 * 1 つ以上の境界の輪で囲んだ、ハッチング・塗りの範囲。
 * <p>
 * 扱えるもの:
 * <ul>
 * <li>塗りつぶし: 境界の中を 1 色で塗る</li>
 * <li>線の模様のハッチング: 決まった角度と間隔の平行線</li>
 * <li>決まった模様のハッチング: SXF・DXF の標準の模様</li>
 * </ul>
 */
export class CadHatch extends CadEntity { // mathacad/model/entity/CadHatch.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare boundariesArr: Point2D[][];
  declare hType: number;
  declare pattern: string;
  declare ang: number;
  declare scl: number;
  declare opaque?: boolean;   // 【追加 0.605】JWW の円のソリッド。四角のソリッド (CadSolid) と同じく、濃く塗って輪郭線を引かない
  declare printColor?: string;   // 【追加 0.13221】DynaCAD の用紙の色と混ぜた塗りの、混ぜる前の色 (印刷で使う)
  declare printTint?: number;   // 【追加 0.13051】DynaCAD の面と大きな塗り。印刷では透ける薄い塗りにする (値は塗りの段の濃さ)
  declare style?: number;   // 【追加 0.706】DXF の HATCH の 75 (0 = 1 つおき、1 = いちばん外側だけ、2 = 内側も全部)
  declare patLines?: HatchPatLine[];   // 【追加 0.706】模様の線の組 (DXF の 78 の後の 53・43・44・45・46・79・49)
  declare grad?: CadHatchGradient;   // 【追加 0.4164】グラデーションの塗り (無ければ単色)
  declare textBoxes?: number[];   // 【追加 0.3435】文字の枠の境界の番号 (boundariesArr の何番目か。塗らない)
  declare patPaper?: boolean;   // 【追加 0.974】patLines の破線の長さが用紙の上の mm (SXF のハッチング線の線種)。部分図の倍率を掛けない
  // mathacad/model/entity/CadHatch.java の HatchType enum と値を一致させる
  // (SOLID=0, LINE_PATTERN=1, PREDEFINED=2)。
  static HatchType = {
    SOLID: 0,
    LINE_PATTERN: 1,
    PREDEFINED: 2
  };
  constructor(boundaryLoops: Point2D[][], hatchType: number, patternName: string, angle: number, scale: number, props: EntityProperties) {
    super(props);
    this.boundariesArr = boundaryLoops;
    this.hType = hatchType;
    this.pattern = patternName;
    this.ang = angle;
    this.scl = scale;
  }
  boundaries() {   // 境界の並び
    return this.boundariesArr;
  }
  hatchType() {   // ハッチングの種類
    return this.hType;
  }
  patternName() {   // 模様の名前
    return this.pattern;
  }
  angle() {   // 模様の角度 (度)
    return this.ang;
  }
  spacing() {   // 模様の尺度
    return this.scl;
  }
  override bounds() {   // 範囲 (境界の点を囲む箱)
    return Bounds2D.ofPoints(this.boundariesArr.flat());   // 【変更 0.1693】
  }
}
// =================================================================================================
// 【追加 0.3431】MTEXT の書式を外した字 (CadMtext・CadText の plainText)。改行しない空白 (\~) は空白に
// MTEXT の書式を外した字 (下の CadMtext・CadText の plainText が使う)
function mtextPlain(txt: string, h: number) {
  return mtextParasToPlain(parseMtext(txt, decodeCadTextCodes, undefined, h)).replaceAll('\u00a0', ' ').trim();
}
const mtextParaCache = new WeakMap<object, { key: string; paras: MtPara[] }>();
const mtextPlainCache = new WeakMap<object, { txt: string; h: number; plain?: string; marked?: string }>();
const mtextLineCache = new WeakMap<object, { key: string; n: number }>();   // 【追加 0.3434】範囲に使う折り返しの行の数
// 複数行の文字 (MTEXT)。txt は書式の符号を含んだまま持ち、書式を外した字・折り返しの行は覚えておいて使い回す
/*
 * DXF の MTEXT: 複数行の文字。
 * 群コード: 10・20 = 挿入点、40 = 高さ、1・3 = 文字の中身、
 * 50 = 回転、71 = 揃えの位置、44 = 行の間隔の係数。
 */
export class CadMtext extends CadEntity { // mathacad/model/entity/CadMtext.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare pos: Point2D;
  declare h: number;
  declare txt: string;
  declare rot: number;
  declare refW: number;
  declare ap: number;
  declare style: string;
  declare spacing?: number;   // 【追加 0.706】DXF の MTEXT の 44 (行送りの倍率 0.25〜4。無ければ 1)
  // 【追加 0.3434】段組み (DXF の 75〜79・48・49・50。長さは図面の単位)・図形の高さ (46)・文字スタイルの幅係数 (STYLE の 41) と斜体 (50、度)
  declare cols?: { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean };
  declare defH?: number;
  declare styleWf?: number;
  declare styleObl?: number;
  // 【追加 0.3434】押し出し (210〜230) が (0,0,-1) の文字 (裏から見た文字)。字は文字の向きの線で上下に返り、行は上へ進む (ezdxf と同じ)
  declare back?: boolean;
  // 【追加 0.3434】固定の段組みを別々の MTEXT に分けて書いたときの段の高さ (背景の枠の高さ。ACAD_MTEXT_COLUMNS)
  declare colH?: number;
  constructor(insertionPoint: Point2D, height: number, text: string, rotation: number, referenceWidth: number, attachmentPoint: number, styleName: string, props: EntityProperties) {
    super(props);
    this.pos = insertionPoint;
    this.h = height;
    this.txt = text;
    this.rot = rotation;
    this.refW = referenceWidth;
    this.ap = attachmentPoint;
    this.style = styleName;
  }
  position() {   // 位置
    return this.pos;
  }
  // mathacad/model/entity/CadMtext.java: insertionPoint() のエイリアス。
  // position()はJS版の既存呼び出し箇所で使われているため残し、
  // mathacad本来の名前insertionPoint()も新たに使えるようにする。
  insertionPoint() {
    return this.pos;
  }
  height() {   // 文字の高さ
    return this.h;
  }
  text() {   // 文字の中身 (書式の印を含む)
    return this.txt;
  }
  rotation() {   // 回転 (度)
    return this.rot;
  }
  referenceWidth() {   // 折り返す幅
    return this.refW;
  }
  attachmentPoint() {   // 文字の置き方 (1〜9)
    return this.ap;
  }
  styleName() {   // 文字スタイルの名前
    return this.style;
  }
  declare spacingExact?: boolean;   // 【追加 0.13901】行間の型が 2 (正確に)。大きい字があっても行送りを広げない (DXF の MTEXT の 73)
  lineSpacing() {
    // 【変更 0.706】DXF の 44 (行送りの倍率) を掛ける。0.701 までは 1・2・4 倍のどれも同じ 1.2 だった (0.720 のレビューの DXF MTEXT の行送り)
    const f = this.spacing;
    return 1.2 * (typeof f === 'number' && f >= 0.25 && f <= 4 ? f : 1);
  }
  override bounds() {
    // 【変更 0.3432】付け位置 (71) と向き (50) を入れる。0.3431 までは付け位置をいつも左上として数え、真ん中・下揃えの文字
    //   (寸法の文字など) が全体表示の範囲から外れた。幅は枠の幅 (41)、無ければ一番長い行の字数のおおよそ
    const lines = this.plainText().split('\n');
    // 【追加 0.3434】幅 (41) があれば折り返しを入れた行の数 (字の幅は見積もり)
    let n = lines.length;
    if (this.refW > 0) {
      const key = this.txt + '\u0000' + this.h + '\u0000' + this.refW;
      const c = mtextLineCache.get(this);
      if (c && c.key === key) n = c.n;
      else { n = Math.max(1, layoutMtext(this.paragraphs(), { h: this.h, width: this.refW, spacing: 1, hAlign: 1, measure: estimateMeasure }).lines); mtextLineCache.set(this, { key, n }); }
    }
    const w = this.refW > 0 ? this.refW : this.h * lines.reduce((m, l) => Math.max(m, l.length), 1) * 0.6;
    const hh = this.h * (n > 1 ? 1 + (n - 1) * this.lineSpacing() : 1);
    const ap = this.ap >= 1 && this.ap <= 9 ? this.ap : 1;
    const x0 = -w * (((ap - 1) % 3) / 2), y1 = hh * (Math.floor((ap - 1) / 3) / 2);
    const a = (this.rot || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    const pts = [[x0, y1], [x0 + w, y1], [x0, y1 - hh], [x0 + w, y1 - hh]]
      .map(([x, y0]) => { const y = this.back ? -y0 : y0; return new Point2D(this.pos.x + x * c - y * sn, this.pos.y + x * sn + y * c); });
    return Bounds2D.ofPoints(pts);
  }
  /*
   * MTEXT の書式の印を外して、ただの文字にする。
   * AutoCAD の MTEXT の書式の印:
   * \P = 段落の区切り、\f...; = TrueType の書体、\F...; = SHX の書体、
   * \p...; = 段落の設定、\H...; = 高さ、\W...; = 幅の係数、
   * \A...; = 揃え、\C...; = 色、\T...; = 字の間隔、
   * \Q...; = 斜体の角度、\L・\l = 下線、\O・\o = 上線、
   * \K・\k = 取り消し線、\N = 段の区切り、\~ = 改行しない空白、
   *   {...} = 中だけ書式を変える組 ({\fArial;text} など)
   */
  plainText(marked = false) {
    if (!this.txt) return "";
    // 【変更 0.1152】\\ (\ 1 字)・\{・\} (括弧の字) を先に印に替えてから書式を外し、最後に戻す (mtextEscapes)。0.1151 までは \\ を
    //   最後に戻したので、「C:\\Plan」の \P が改行に、「\\H…;」が書式として消え、\{ \} の括弧が消えて \ が残った
    // 【変更 0.3431】書式の読み取りを cad-engine/mtext の parseMtext 1 つにした (描く側も同じものを使う)。0.2281 までの正規表現は
    //   { } の中の積み上げ (\S) を消し、\N の後ろを ; まで消し、\X をそのまま出した (dxf-oss-1212 の E3〜E5)
    // 【変更 0.2843】marked のときは飾り (\L・\O・\K・%%u など) を印にして残す (decoLines が使う)
    // 【変更】描くたびに部品で読み直さないように覚える (文字と高さが変わらない限り同じ)
    let c = mtextPlainCache.get(this);
    if (!c || c.txt !== this.txt || c.h !== this.h) mtextPlainCache.set(this, c = { txt: this.txt, h: this.h });
    return marked ? (c.marked ??= mtextPlain(markCadDeco(this.txt), this.h)) : (c.plain ??= mtextPlain(this.txt, this.h));
  }
  /* 【追加 0.3431】書式を段落と字の並びに分けたもの (描く側が使う。文字が変わらない限り作り直さない) */
  paragraphs(base?: Partial<MtStyle>): MtPara[] {
    const key = this.txt + '\u0000' + this.h + '\u0000' + (base ? JSON.stringify(base) : '');
    const c = mtextParaCache.get(this);
    if (c && c.key === key) return c.paras;
    const paras = parseMtext(this.txt, decodeCadTextCodes, base, this.h);
    mtextParaCache.set(this, { key, paras });
    return paras;
  }
  /* 【追加 0.2843】行ごとの飾り (下線・上線・取り消し線) の範囲。飾りが無ければ null */
  decoLines(): CadDecoRange[][] | null {
    return hasCadDeco(this.txt) ? cadDecoLines(this.plainText(true), this.plainText()) : null;
  }
}
// =================================================================================================
// 1 行の文字 (DXF の TEXT・ATTRIB、SXF・JWW などの文字)。ha・va は横・縦の揃え (DXF の 72・73)、alignPt は揃えの点
export class CadText extends CadEntity {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare fitW: number;
  declare fitSp: number;
  declare pos: Point2D;
  declare h: number;
  declare txt: string;
  declare rot: number;
  declare wf: number;
  declare style: string;
  declare ha: number;
  declare va: number;
  declare alignPt: Point2D | null;
  declare isVert: boolean;
  // 【追加 0.475】SXF・JWW の文字 (DXF の MTEXT の書式を持たない)。plainText で書式の除去をしない
  declare literal?: boolean;
  // 【追加 0.616】JWW の文字。等幅組み (fitW・fitSp) で、半角の文字のあとの字間を半分にする (jw_cad は半角を幅も字間も半分で送る)
  declare halfSp?: boolean;
  declare halfUpright?: boolean;   // 【追加 0.12871】縦字の半角の字を倒さず立てる (Jw_cad の属性の旗の縦字)
  declare jwwEmbed?: number;   // 【追加 0.3405】Jw_cad の埋め込み文字 (jww/embed.ts) を含む文字。値は文字のあるレイヤグループの縮尺の分母 (%SS に使う)
  declare jwwKeepSize?: boolean;   // 【追加】部分図の中で位置だけを移し、大きさを変えない JWW の文字 (仕様書 8A.1)
  declare jwwEnd?: number;   // 【追加 0.12991】JWW の文字のファイルの始点と終点の距離 (字は大きさと間隔どおりに描く。裏返した部分図だけ終点の位置を使う)
  declare jwwCell?: boolean;   // 【追加 0.3403】JWW・JWC の文字。始点は字の枠 (MS ゴシックの em) の下の端 (描く側がベースラインを上げる)
  declare jwwGlyphs?: JwwGlyph[];   // 【追加 0.3401】JWW の特殊文字の字の並び (jww/special.ts。描くときは字ごとの大きさ・位置をこれで決める)
  declare bold?: boolean;   // 【追加 0.1232】太字 (JWW の文字種 +20000)
  declare mirror?: number;   // 【追加 0.706】DXF の TEXT の 71 (2 = 左右の鏡像、4 = 上下の鏡像)
  declare oblique?: number;   // 【追加 0.971】斜体の角度 (度、右へ傾くのが正)。DXF の TEXT の 51・DWG の TEXT の Oblique ang
  constructor(position: Point2D, height: number, text: string, rotation: number, widthFactor: number, style: string, hAlign: number, vAlign: number, alignPoint: Point2D | null, arg10: any, arg11?: any) {   // arg10 は 縦書きの印か props (下の注釈)
    // 下位互換性対応：引数が10個の場合は arg10 に props が入る
    let isVert = false;
    let props = null;
    if (typeof arg10 === 'boolean') {
      isVert = arg10;
      props = arg11;
    } else {
      props = arg10;
    }
    super(props);
    this.pos = position;
    this.h = height;
    this.txt = text;
    this.rot = rotation;
    this.wf = widthFactor;
    this.style = style;
    this.ha = hAlign;
    this.va = vAlign;
    this.alignPt = alignPoint;
    this.isVert = isVert;
  }
  effectivePosition() {   // 字を置く位置 (揃えがあれば揃えの点)
    return (this.ha !== 0 || this.va !== 0) && this.alignPt ? this.alignPt : this.pos;
  }
  position() {   // 挿入点
    return this.pos;
  }
  alignmentPoint() {   // 揃えの点 (無ければ null)
    return this.alignPt;
  }
  height() {   // 文字の高さ
    return this.h;
  }
  text() {   // 文字の中身
    return this.txt;
  }
  rotation() {   // 回転 (度)
    return this.rot;
  }
  widthFactor() {   // 字の幅の係数
    return this.wf;
  }
  hAlign() {   // 横の揃え
    return this.ha;
  }
  vAlign() {   // 縦の揃え
    return this.va;
  }
  styleName() {   // 文字スタイルの名前
    return this.style;
  }
  verticalStyle() {   // 縦書きのスタイルか
    return this.isVert;
  }
  /*
   * 【機能追加】実データ(Airport.dwg)で、本来プレーンテキストのはずの
   * CadTextに"{\fArial|b1|i0|c0|p34;...}"のようなMTEXT形式の書式コードが
   * 埋め込まれているケースを確認した。CadMtext.plainText()と同じロジックで
   * 除去する(通常のCadTextにはこれらのパターンは出現しないため、
   * 混入していない場合は実質的に無害)。
   */
  plainText(marked = false) {
    if (!this.txt) return "";
    // 【修正 0.475】SXF・JWW の文字 (literal) には書式の除去をかけない。0.474 までは「{1}のように{番号}」(見本の
    // 天空率表.p21) の { } が消え、「C:\Plan」の \P が改行になった。%%d などの置き換えは今までどおり
    // 【変更 0.680】先頭・末尾の空白は残す (trim しない)。SXF・JWW の文字は空白で桁を揃えるもの (面積表の「　小  計 =」)
    // や全角空白の字下げ (「　敷地線を…」) が多く、0.653 までは先頭の空白が消えて桁がずれた。文字列長 (fitW) は空白も数えている
    // 【変更 0.13271】Jw_cad の文字 (jwwCell) は %%c を記号にせず、書いたまま出す (Jw_cad の画面で確かめた)
    if (this.literal) { const t = this.txt.replace(/[\r\n]+$/, ''); return this.jwwCell ? t.split(/(%%[cC])/).map((p, i) => i % 2 ? p : decodeCadTextCodes(p)).join('') : decodeCadTextCodes(t); }
    return mtextPlain(marked ? markCadDeco(this.txt) : this.txt, this.h);   // 【変更 0.3431】CadMtext と同じ parseMtext で (0.2843 の marked も)
  }
  /* 【追加 0.2843】行ごとの飾り (下線・上線・取り消し線) の範囲。飾りが無い・SXF や JWW の文字 (literal) は null */
  decoLines(): CadDecoRange[][] | null {
    return !this.literal && hasCadDeco(this.txt) ? cadDecoLines(this.plainText(true), this.plainText()) : null;
  }
  override bounds() {
    // おおよそ: 位置と、見込みの文字の幅から
    // 元の Java の CadText と同じ見込み: 文字数 × 高さ × 幅の係数 × 0.6
    const estimatedWidth = this.txt.length * this.h * this.wf * 0.6;
    return new Bounds2D(this.pos.x, this.pos.y, this.pos.x + estimatedWidth, this.pos.y + this.h);
  }
}
// =================================================================================================
// 【追加 0.575】SXF のラスタ 1 枚。SXF Ver.3.1 に専用のフィーチャは無く、共通属性セット編 3-4 の「画像フィーチャ」として
// 存在範囲の折線 (5 点) を作図グループに入れ、そのグループに属性「画像」(値はファイル名) を付ける。
// 付け方は 2 つ: グループ名に書く $$ATRU$$図形識別番号$$図形名称$$画像$$ファイル名$$STR と、
// 属性ファイル (SAF) に書く $$ATRF$$図形識別番号。後者の file は SAF を読むまで null。
export interface SxfRaster {
  figId: string; name: string; file: string | null;
  paper?: boolean;   // 【追加 0.13051】2 値の画像の白を透かさず、紙の白のまま描く (DynaCAD)
  dir?: string;   // 【追加 0.4162】DXF・DWG の画像の相対の道の下のフォルダー (「img/」。図面のフォルダーから探す)
  // 【追加 0.1031】JWW の画像 (^@BM)。embedded = 図面に同梱 (%temp%)、data = 同梱の中身 (無ければ同梱の一覧に無い)、packed = 圧縮してある (.gz)
  embedded?: boolean; data?: Uint8Array; packed?: boolean;
  // 【追加 0.3404】JWW の画像のトリミング (^@BM の 4〜6 番目の値)。left・bottom・width は画像の幅に対する割合、aspect は置く範囲の高さ ÷ 幅
  crop?: { left: number; bottom: number; width: number; aspect: number };
  // DXF・DWG の反転した切り抜き: 抜く輪 (画像の大きさに対する割合、左上が原点)
  hole?: number[][];
  // 【追加 0.12991】JWW のトリミングしない画像: 高さは画像の縦横比で決め直す (左下はそのまま)
  fitAspect?: boolean;
  // DynaCAD のアイコンで貼った物: 画面では倍率に関係なくこの大きさ (幅・高さ、画面の画素) で枠の中央に描く。印刷は枠のまま
  px?: [number, number];
}
/* 【追加 0.578】SXF の図面表題 (表題欄の値)。[項目名, 値] の並び。空の値は入れない */
export type SxfTitle = Array<[string, string]>;
// 【追加 0.579】属性付加機構の添付名を分けたもの。無い欄は空文字
export interface SxfAttrName { kind: 'ATRF' | 'ATRU' | 'ATRS'; figId: string; name: string; attr: string; value: string; type: string; unit: string; saf: string; }
/* 【追加 0.857】名前で引く表 (レイヤー・ブロック) から、その表が自分で持つ項目だけを返す。
 * 表は素のオブジェクトなので、constructor・toString・__proto__ のような名前を引くと Object.prototype の値が返り、
 * 「ブロックがある」と見なして block.entities() で TypeError になっていた (0.802 のレビューの A5) */
export function ownEntry<T>(table: Record<string, T> | null | undefined, name: string): T | undefined {
  return table && Object.hasOwn(table, name) ? table[name] : undefined;
}
/* 【追加 0.4402】保存したときのモデルの画面 (中心・幅・高さ、図面の座標) */
export interface CadActiveView { cx: number; cy: number; width: number; height: number; /* 視点の向き (真上から見ると 0,0,1) */ dir?: [number, number, number] }
/* 【追加 0.1183】図面の地理的位置 (GEODATA)。DXF の OBJECTS・DWG のオブジェクトから読んだ値をそのまま持つ (座標系の解釈は本体の geo-overlay)。
 *  type: 0 不明・1 現場の格子・2 投影の格子 (平面直角など)・3 経緯度。design は図面の座標、ref は座標系での位置 (経緯度なら x = 経度・y = 緯度)。
 *  hScale は図面の 1 単位の m、north は図面の上での北の向き (単位ベクトル)。cs は座標系の定義 (CS-MAP の XML か名前)、rss は GeoRSS の地点 */
export interface CadGeoData { ver: number; type: number; design: [number, number]; ref: [number, number]; hScale: number; hUnits: number; north: [number, number]; cs: string; rss: string }
/* 【追加 0.4321】CadDocument.effectiveBounds の覚え (図面ごと) */
const EFF_BOUNDS = new WeakMap<object, { key: string; blocks: unknown; ents: unknown; b: Bounds2D }>();
// 読み取った図面 1 つ: 図形・画層・ブロック・用紙空間のレイアウト・線種と、形式ごとの追加の情報 (_ で始まる値)
export class CadDocument { // mathacad/model/CadDocument.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare _sxfRasters?: SxfRaster[];
  declare _jww?: { paper: string; groups: Array<{ g: number; name: string; scale: number }>; symbol?: { x: number; y: number }; order?: { first: number; solidOrder: number; textLast: boolean; byLayer?: number; byColor?: number }; textBg?: { mode: number; pad: number }; marks?: Array<{ label: string; box: [number, number, number, number] }>; randomLines?: Array<{ pattern: number; wide: number; pitch: number; ampMm?: number; stepMm?: number }>; dashStretch?: boolean; dashPrint?: number; screenDash?: Record<string, number[]>; pointScreen?: boolean; pointPrint?: boolean; dispOnly?: JwwDispOnly; overlaps?: { count: number; samples: string[][] }; d25?: Jww25d };   // 【追加 0.4303】d25 = 2.5D の立体の線   // 【追加 0.4302】overlaps = 同じ位置に重なった違う文字   // 【追加 0.1233】marks = 保存時の表示・マークジャンプ   // 【追加 0.1232】textBg = 文字の背景   // 【追加 0.1231】order = 描く順の設定   // 【変更 0.1035】symbol = JWS (図形登録) の挿入の基準点   // 【追加 0.1033】JWW の用紙と、図形のあるレイヤグループ (名前・縮尺の分母)
  declare _sxfTitle?: SxfTitle;   // 【追加 0.578】
  declare _dwgInfo?: import('../dwg/info').DwgFileInfo;   // 【追加 0.1215】DWG の図面のプロパティ・保存したアプリ
  declare _sxfSafName?: string;    // 【追加 0.579】$$ATRF$$ に書かれた属性ファイルの名前
  declare _sxfBg?: string;          // SXF の属性付加機構の背景色 (#rrggbb)。画面の地にする
  declare _sxfFiles?: string[];    // 【追加 0.579】ATRU の属性「ファイル名」の値
  declare _sxfGroupNames?: Record<string, string>;   // 【追加 0.1100】P21: ブロック名 ('*SXF_MAP n') → 属性付加機構の作図グループの名前
  declare _sxfAtrf?: string[];     // 【追加 0.1099】属性付加機構 $$ATRF$$ の図形識別番号 (SAF の Figure と照らす)
  declare _sxfOrder?: boolean;     // 【追加 0.974】SXF (SFC): 定義の順に描く (実装規約 2-1)。配置のレイヤを隠すと中身も隠す
  declare _sxfDup?: number;   // 【追加 0.14571】SXF: 重複図形の数 (仕様の要素で比べたもの。無ければ描く形で数える)
  declare _sxfCheck?: import('../sxf/check').SxfCheckNote[];   // 【追加 0.974】SXF: 読み取りで分かった、仕様に合わない所・確かめる所
  declare _shp?: import('../geo/shapefile').ShpMeta;   // 【追加 0.947】Shapefile の図形の数・範囲 (ShpReader)
  declare _sima?: import('../geo/sima').SimaMeta;   // 【追加 0.956】SIMA の点・画地・縦断・横断 (SimaReader)
  declare _dm?: import('../geo/dm').DmMeta;   // 【追加 0.957】数値地形図データ (DM) の図郭・要素の属性 (DmReader)
  declare _dcz?: import('../dcz/reader').DczMeta;   // 【追加 0.1342】DynaCAD の図面 (.dcz) の版・題名・描いた図形の数 (DczReader)
  declare _geo?: CadGeoData;   // 【追加 0.1183】地理的位置 (GEODATA)
  declare _sxfGeo?: { blocks: string[] };   // 【追加 0.7901】SXF の測地座標系の部分図 (SFC の種別 2・P21 の $$SXF_FG_) のブロックの名前。中の座標は平面直角座標 (mm、X が東・Y が北)
  declare _activeView?: CadActiveView;   // 【追加 0.4402】保存したときのモデルの画面 (DWG のビューポートの表の *ACTIVE。縮小画像との見比べに使う)
  declare _textFonts?: Record<string, string>;   // 【追加 0.4062】DXF・DWG の文字スタイルの名前 (大文字) → TrueType の書体名 (SHX・日本語の書体は無し)
  declare _fillsUnder?: boolean;   // 【追加 0.14371】SXF: 塗りを線と字より先に描く
  declare _msLtScale?: number;   // モデルの線種に掛ける注釈の尺度 (MSLTSCALE・CANNOSCALE。無ければ 1)
  declare _lineTexts?: Record<string, import('./linetype-text').LineTypeTexts>;   // 線種の名前 → 線の中の字
  declare _drawOrder?: boolean;   // 【追加 0.1184】描く順 (SORTENTSTABLE) で並べ替えた。画層ごとでなく図形の列の順に描く
  declare _header: CadHeader | Record<string, any>;   // 読み取り部は素のオブジェクト (変数の表) を渡す。本体が Worker から受け取るときに CadHeader にする
  declare _layers: Record<string, CadLayer>;
  /* 【追加 0.1362】全体の範囲に表示しないレイヤの図形を入れない (DynaCAD。表示しないレイヤの線が用紙の外まで伸びていて、全体表示が片寄った) */
  declare _boundsSkipHidden?: boolean;
  declare _blocks: Record<string, CadBlock>;
  declare _entities: CadEntity[];
  declare _paperLayouts: PaperLayout[];
  declare _lineTypes: any;
  // -------------------------------------------------------------------------------------------------
  constructor(header: CadHeader | Record<string, any>, layers: Record<string, CadLayer>, blocks: Record<string, CadBlock>, entities: CadEntity[], paperLayouts: PaperLayout[], lineTypes: any) {
    this._header = header;
    this._layers = layers;
    this._blocks = blocks;
    this._entities = entities;
    // mathacad/model/CadDocument.java の委譲コンストラクタ(paperLayouts/lineTypes省略時は
    // List.of()/Map.of())に合わせて安全側のデフォルトを設定する
    this._paperLayouts = paperLayouts || [];
    this._lineTypes = lineTypes || {};
  }
  // -------------------------------------------------------------------------------------------------
  header() {
    return this._header;
  }
  // -------------------------------------------------------------------------------------------------
  layers() {
    return this._layers;
  }
  // -------------------------------------------------------------------------------------------------
  layer(name: string) {
    // 【変更 0.857】自分の持ち物だけを引く。constructor・toString のような名前のレイヤーで、素のオブジェクトが継いだ関数を
    // レイヤーとして返していた (visible が undefined になり、その層の図形が描かれなかった。0.802 のレビューの A5)
    return ownEntry(this._layers, name) || CadLayer.defaultLayer();
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【v0.90】レイヤーの表示/非表示 UI のために追加。
   * layer() は未登録のレイヤー名に対して毎回 defaultLayer() を新規生成して返すため、
   * その戻り値に visible=false を書いても次の描画では元に戻ってしまう。
   * 実体を _layers に登録して、状態を持てるようにする。
   */
  ensureLayer(name: string) {
    const have = ownEntry(this._layers, name);   // 【変更 0.857】上の layer() と同じ
    if (have) return have;
    const made = new CadLayer(name, CadColor.byIndex(7), true, true, "", -1.0);
    Object.defineProperty(this._layers, name, { value: made, enumerable: true, writable: true, configurable: true });   // __proto__ という名前でも表の 1 件として置く
    return made;
  }
  // -------------------------------------------------------------------------------------------------
  blocks() {
    return this._blocks;
  }
  // -------------------------------------------------------------------------------------------------
  entities() {
    return this._entities;
  }
  // -------------------------------------------------------------------------------------------------
  paperLayouts() {
    return this._paperLayouts;
  }
  // -------------------------------------------------------------------------------------------------
  // 最初に開くレイアウト(シート)の番号。無ければ -1。
  //
  // 【重大バグ修正】以前は常に先頭(0番目)のレイアウトを選んでいた。
  // jw_cadは1ファイル内に複数の「シート」を持てるが、空のシート(未使用の
  // プレースホルダ)が先頭に来るケースがあり(実データで確認済み:
  // 10シート中、先頭はエンティティ3件のみでほぼ空、3番目のシートに
  // 実際のコンテンツ661件が入っていた)、常に先頭を選ぶと実質的に
  // 空白の画面が表示されてしまっていた。最もエンティティ数が多い
  // (=実質的な内容を持つ可能性が高い)レイアウトを選ぶことで回避する。
  // 【変更 0.132】0.131 まではシート切替の UI が無く、ここで選んだ 1 枚しか
  // 見られなかった。切替を入れたので、これは「最初に開く 1 枚」の意味になる。
  defaultPaperLayoutIndex() {
    if (this._paperLayouts.length === 0) return -1;
    let best = 0;
    let bestCount = this._paperLayouts[0].entities().length;
    for (let i = 1; i < this._paperLayouts.length; i++) {
      const count = this._paperLayouts[i].entities().length;
      if (count > bestCount) {
        best = i;
        bestCount = count;
      }
    }
    return best;
  }
  // -------------------------------------------------------------------------------------------------
  paperLayout() {
    const i = this.defaultPaperLayoutIndex();
    return i < 0 ? null : this._paperLayouts[i];
  }
  // -------------------------------------------------------------------------------------------------
  lineTypes() {
    return this._lineTypes;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.439】範囲の 4 つの値がすべて有限か。Math.min・max は NaN を広げるので、座標に NaN (DXF の nan・
  // DWG の読み位置のずれなど) が 1 つあるだけで図面全体の範囲が NaN になり、何も描かれなかった。
  static finiteBounds(b: Bounds2D | null | undefined): b is Bounds2D {
    return !!b && Number.isFinite(b.minX) && Number.isFinite(b.minY) && Number.isFinite(b.maxX) && Number.isFinite(b.maxY);
  }
  // 図面のすべての図形の範囲 (数でない範囲の図形は除く。_boundsSkipHidden なら表示しない画層の図形も除く)。何も無ければ 0,0 の点
  bounds() {
    let result = null;
    const skip = this._boundsSkipHidden;
    for (const e of this._entities) {
      if (skip && this._layers[e._props.layerName]?.visible === false) continue;   // 【追加 0.1362】
      if ((e as CadXline).noExtent) continue;
      const b = e.bounds();
      if (!CadDocument.finiteBounds(b)) continue;   // 【修正 0.439】
      result = result ? result.expand(b) : b;
    }
    return result || new Bounds2D(0, 0, 0, 0);
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * INSERT のブロックの中身を解いて広げた範囲を返す。極端な倍率の INSERT で範囲が 10 倍を超えて広がり、
   * 図面が豆粒のように小さく見えるときは、その INSERT を範囲に入れない
   */
  effectiveBounds() {
    // 【追加 0.4321】同じ図面で何度も呼ばれる (開くときに合わせる・図枠を探す・はみ出しの確かめ・大きさが変わるたびの合わせ直しで 3〜5 回)。
    //   図形の数・ブロックの表・(表示しないレイヤを除く図面は) レイヤの表示が同じなら前の答えの写しを返す。0.4171 までは毎回すべての図形と
    //   頂点を見直し、DM の 48 万頂点の図面で 1 回 15〜20 ms かかった
    const key = this._entities.length + '|' + (this._boundsSkipHidden ? Object.keys(this._layers).filter(n => this._layers[n]?.visible === false).join('\u0000') : '');
    //   覚えは図面の外の表に置く (Worker から送る図面の中身を変えない)
    const c = EFF_BOUNDS.get(this);
    if (c && c.key === key && c.blocks === this._blocks && c.ents === this._entities) return new Bounds2D(c.b.minX, c.b.minY, c.b.maxX, c.b.maxY);
    const b = this._effectiveBoundsNow();
    EFF_BOUNDS.set(this, { key, blocks: this._blocks, ents: this._entities, b });
    return new Bounds2D(b.minX, b.minY, b.maxX, b.maxY);
  }
  // effectiveBounds の本体: 図形の範囲に、寸法のブロックと挿入したブロックの中身の範囲を足す (広がりすぎるものは除く)
  _effectiveBoundsNow() {
    let result = this.bounds();
    let baseArea = result.width() * result.height();
    // 【追加 0.3432】寸法のブロック (図面の座標で描いてある) の線・文字も範囲に入れる。0.3431 までは寸法の定義点だけで、寸法の文字や
    //   外に向けた矢印が全体表示の外に切れた (寸法だけの図面)。範囲が 10 倍の面積を超えて広がるものは入れない (下の挿入と同じ)
    for (const entity of this._entities) {
      if (!(entity instanceof CadDimension)) continue;
      const block = ownEntry(this._blocks, entity.blockName());
      if (!block) continue;
      let db: Bounds2D | null = null;
      for (const be of block.entities()) {
        const b = be.bounds();
        if (CadDocument.finiteBounds(b)) db = db ? db.expand(b) : b;
      }
      if (!db) continue;
      const cand = result.expand(db);
      if (baseArea > 0 && cand.width() * cand.height() > baseArea * 10) continue;
      result = cand;
    }
    baseArea = result.width() * result.height();
    const blockBounds = new Map<CadBlock, Bounds2D[]>();   // ブロックの図形の範囲は 1 度だけ求める (同じブロックを何度も置く図面)
    for (const entity of this._entities) {
      if (entity instanceof CadInsert) {
        const block = ownEntry(this._blocks, entity.blockName());   // 【変更 0.857】
        if (block) {
          const rotRad = entity.rotation() * Math.PI / 180;
          const cos = Math.cos(rotRad),
            sin = Math.sin(rotRad);
          let insertBounds = null;
          let parts = blockBounds.get(block);
          if (!parts) blockBounds.set(block, parts = block.entities().map(be => be.bounds()));
          for (const part of parts) {
            const b = CadDocument.transformInsertBounds(part, entity, block, cos, sin);
            if (!CadDocument.finiteBounds(b)) continue;   // 【修正 0.439】
            insertBounds = insertBounds ? insertBounds.expand(b) : b;
          }
          if (insertBounds) {
            const candidate = result.expand(insertBounds);
            const candidateArea = candidate.width() * candidate.height();
            // 異常なスケール値で図面全体が豆粒になるのを防ぐガード処理
            if (baseArea > 0 && candidateArea > baseArea * 10) continue;
            result = candidate;
          }
        }
      }
    }
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  static transformInsertBounds(b: Bounds2D, insert: CadInsert, block: CadBlock, cos: number, sin: number) {
    const sx = insert.sx,
      sy = insert.sy;
    const bx = block.basePoint().x,
      by = block.basePoint().y;
    const ix = insert.pos.x,
      iy = insert.pos.y;
    const xs = [b.minX, b.maxX],
      ys = [b.minY, b.maxY];
    let rMinX = Infinity,
      rMinY = Infinity,
      rMaxX = -Infinity,
      rMaxY = -Infinity;
    for (const x of xs) {
      for (const y of ys) {
        const tx = (x - bx) * sx,
          ty = (y - by) * sy;
        const rx = tx * cos - ty * sin + ix,
          ry = tx * sin + ty * cos + iy;
        rMinX = Math.min(rMinX, rx);
        rMinY = Math.min(rMinY, ry);
        rMaxX = Math.max(rMaxX, rx);
        rMaxY = Math.max(rMaxY, ry);
      }
    }
    return new Bounds2D(rMinX, rMinY, rMaxX, rMaxY);
  }
  // -------------------------------------------------------------------------------------------------
  static transformPt(pt: Point2D, bx: number, by: number, sx: number, sy: number, cos: number, sin: number, ix: number, iy: number) {
    const dx = (pt.x - bx) * sx,
      dy = (pt.y - by) * sy;
    return new Point2D(dx * cos - dy * sin + ix, dx * sin + dy * cos + iy);
  }
}
