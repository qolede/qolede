import { ownEntry } from '../../../cad-engine/common/model';
import type { CadLayer, HatchPatLine } from '../../../cad-engine/common/model';   // 【追加 0.706】
import { Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadDocument, CadEllipse, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, CadWipeout, CadXline, CoordinateTransform, DocumentPostProcessor, EntityProperties, PaperLayout, Point2D, SplineEvaluator } from '../../../cad-engine/index';   // 【追加 0.299】0.298 までは window から名前で使っていた
import { lineTexts, lineTextBudget } from '../../../cad-engine/common/linetype-text';
import { CadStyleFilter } from './cad-style-filter';   // 【追加 0.3343】
import { diffColor, diffEntities } from './cad-diff';   // 【追加 0.3345】
import type { DiffResult } from './cad-diff';
import type { StyleInfo, StyleKind } from './cad-style-filter';
import { SxfRasterView } from './sxf-raster';   // 【追加 0.576】
import { jwwEmbedText } from '../../../cad-engine/jww/embed';   // 【追加 0.3405】
import { JwwReader } from '../../../cad-engine/jww/reader';   // 【追加 0.14351】
import { CadGrid } from './cad-grid';   // 【追加 0.1169】
import { findFrames } from './cad-frames';   // 【追加 0.1170】
import type { FrameBox } from './cad-frames';
import { layoutMtext } from '../../../cad-engine/common/mtext-layout';   // 【追加 0.3434】MTEXT の組み版
import type { MtLayout } from '../../../cad-engine/common/mtext-layout';
import type { MtStyle } from '../../../cad-engine/common/mtext';
import { ttfFamily } from '../../../cad-engine/common/text-font';   // 【追加 0.4062】
import { CAD_EXPAND_DEPTH, CAD_FIRST_SLICE_ENTS, CAD_FIRST_SLICE_MS, CAD_VERTEX_WEIGHT, CAD_FRAME_ENTS, CAD_SNAP_POINTS, CAD_GRID_GAP_SCAN, CAD_GRID_MIN_ENTS, CAD_PROGRESSIVE_MS, CAD_SLICE_CHECK, CAD_SLICE_MS } from '../../../common/limits';   // 【追加 0.1169】
import type { RasterImg } from './sxf-raster';
import { FitInsets, JwwColor, JwwEmbed, ViewTheme, WheelZoomDir } from '../../base/view-prefs';   // 【変更 0.978】FitInsets
import { ViewMode } from '../../base/view-mode';   // 【追加 0.514】   // 【変更 0.444】0.443 までは 00-prelude から
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3756】K9
import { LoopPath } from '../../../common/loop-path';   // 【追加 0.4441】
import { canDraw as canDrawByKernel, drawGen as drawByKernel, SXF_TRUE_TEXT_PX } from './cad-draw-wasm';   // 【追加 0.10741】
import { glDraw } from './cad-gl';   // 【追加 0.10742】
/* 【追加 0.4541】実線のポリラインで、前に引いた点から縦横ともこれ未満 (canvas の画素) しか動かない頂点は引かない (_paintPolyline) */
const POLY_SKIP_PX = 0.4;
/* 【追加 0.4541】レイヤの一覧を名前で並べる比べ方。localeCompare に言語と numeric を渡すと、呼ぶたびに照合の表を作り直して 15 倍ほど遅い */
const LAYER_ORDER = new Intl.Collator('ja', { numeric: true });
// 【追加 0.342】型。レイヤ名 → そのレイヤの図形 (描く前に仕分けたもの)
export type LayerCache = Record<string, CadEntity[]>;
// =================================================================================================
/* 【追加 0.5501】色の物 (CadColor・構造化複製の後の素の物) ごとの覚え。値 (aciIndex・r・g・b) が変わっていれば使わない */
const COLOR_FACTS = new WeakMap<object, { a: unknown; r: unknown; g: unknown; b: unknown; byLayer: boolean; hex: string; asIs: boolean }>();
/* 【追加 0.5501】CadColor.of(v) の isByLayer()・toHex() と asIs (用紙の色が分かる図面の色。濃くしない印)。物の色は覚えて使う */
export function colorFacts(v: unknown): { byLayer: boolean; hex: string; asIs: boolean } {
  const obj = v !== null && typeof v === 'object' ? v as { aciIndex?: unknown; r?: unknown; g?: unknown; b?: unknown } : null;
  if (obj) {
    const m = COLOR_FACTS.get(obj);
    if (m && m.a === obj.aciIndex && m.r === obj.r && m.g === obj.g && m.b === obj.b) return m;
  }
  const c = CadColor.of(v as CadColor);
  const f = { byLayer: c.isByLayer(), hex: c.toHex(), asIs: !!c.asIs };
  if (obj) COLOR_FACTS.set(obj, { a: obj.aciIndex, r: obj.r, g: obj.g, b: obj.b, ...f });
  return f;
}
/* 【追加 0.12243】ブロックを展開した図形が、どのブロックのものか。展開 1 回ごとに「名前と、できた図形の並び」を控え、聞かれたとき
 *  (図形を押して調べるとき) に並びを順に探す。0.12242 までは図形 1 つごとに WeakMap に入れていて、ブロックを 5 万個置いた図面
 *  (展開して 500 万個) では、開くときの止まりの約 4 割がその登録だった。先に展開した方を返すのは前と同じ */
export class BlockRuns {
  private runs: { name: string; ents: CadEntity[] }[] = [];
  add(name: string, ents: CadEntity[]) { if (ents.length) this.runs.push({ name, ents }); }   // 展開 1 回分を控える
  get(e: CadEntity): string | undefined {   // 図形 e のブロックの名前 (ブロックのものでなければ undefined)
    for (const r of this.runs) if (r.ents.includes(e)) return r.name;
    return undefined;
  }
}
// 図面 (CadDocument) を canvas に描き、拡大縮小・移動・回転・シートの切り替えを受け持つ
export class CadRenderer {
  // 【追加 0.924】拡大縮小できる範囲 (全体に合わせた倍率に対する割合)。zoomAt・前の図面の倍率の引き継ぎ・1:1 で同じものを使う
  static ZOOM_MIN_REL = 0.02;
  static ZOOM_MAX_REL = 4000;
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare canvas: any;
  declare fileData: any;   // 【追加 0.304】表示中のファイル (本体の shell/history-nav などが付ける)
  declare ctx: any;
  declare isThumbnail: boolean;
  declare _lastIns: { top: number; bottom: number } | null | undefined;   // 【追加 0.978】最後に合わせたときに除いた上下の高さ
  declare superSample: number;
  declare doc: any;
  declare margin: number;
  declare maxSize: number;
  declare view: { scale: number; tx: number; ty: number; };
  declare isDragging: boolean;
  declare lastX: number;
  declare lastY: number;
  declare _theme: string;
  static printing = false;   // 【追加 0.13051】用紙への印刷の間 (図面の用紙の色と表のままの色を使わない)
  declare paperChoice: string | null;   // SXF の背景色のある図面で、利用者が選んだ地の色 (無ければ図面どおり)
  /* 背景色のボタン・キー (白・黒・システム) を押したとき。背景色の指定がある SXF の図面も、押した色にする */
  userBackground(theme: string) {
    if (!(this.doc as { _sxfBg?: string } | null | undefined)?._sxfBg) return;
    this.paperChoice = CadRenderer.themeBg(theme);
    const sel = document.getElementById('tb-paper') as HTMLSelectElement | null;
    if (sel) sel.value = theme === 'white' ? '#ffffff' : '#000000';
    this._queueDraw();
  }
  /* 【追加 0.13051】図面に用紙の色があるとき (DynaCAD、SXF の背景色) はその色。印刷は白い紙なので使わない */
  _paper(): string | null { const d = this.doc as { _dcz?: { background?: string }; _sxfBg?: string } | null | undefined; const bg = d?._dcz?.background || (d?._sxfBg && (this.paperChoice || d._sxfBg)); return bg && !(this as unknown as { _printing?: boolean })._printing ? bg : null; }
  /* 図面の地の明るさに合う背景の名前。用紙の色の無い図面は利用者の選んだ背景 */
  get theme(): string {
    const p = this._paper();
    if (!p) return this._theme;
    const n = parseInt(p.slice(1), 16);
    return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.4 ? 'white' : 'black';
  }
  set theme(v: string) { this._theme = v; }
  bgColor() { return this._paper() || CadRenderer.themeBg(this.theme); }   // 地の色
  declare _drawQueued: boolean;   // 【追加 0.904】描き直しを予約済みか (_queueDraw)
  declare scaleLineWeight: boolean;
  declare fitScale: number;
  declare _sizeWatch: ResizeObserver | null;   // 【追加 0.902】キャンバスの大きさの見張り
  declare _events: AbortController | null;   // 【追加 0.3754】_attachEvents で付けたイベントをまとめて外す (K3)
  declare rot: number;
  declare initialFit: string;   // 【追加 0.921】
  declare fitMode: string;      // 【追加 0.921】
  declare initialRel: number;   // 【追加 0.921】最初に描いたあと、全体に合わせた大きさに掛ける倍率 (前の図面の倍率を引き継ぐとき)
  declare overlay: ((ctx: CanvasRenderingContext2D, r: CadRenderer) => void) | null | undefined;   // 【追加 0.947】図の上に重ねて描く関数
  declare toolOverlay: ((ctx: CanvasRenderingContext2D, r: CadRenderer) => void) | null | undefined;   // 【追加 0.1064】測る・文字を探すの印 (formats/cad/cad-tools)。overlay の後に描く
  declare _expScale: WeakMap<CadEntity, number> | null;   // 【追加 0.1064】SXF: 部分図を展開した図形 → 部分図の倍率 (実寸で測るため)
  declare _inDimBlock: boolean | undefined;   // 【追加 0.857】寸法のブロックの中身を描いている間だけ true
  declare _lastLineWidth: any;
  declare _lastColor: any;
  declare _lastDashKey: any;
  declare _dashMemo: WeakMap<number[], { scale: number; lts: number; arr: number[]; key: string }>;   // 【追加 0.2161】
  declare _scratchPt1: number[];
  declare _scratchPt2: number[];
  declare _byLayerCache: any;
  declare _sxfSeq: CadEntity[] | null;   // 【追加 0.974】SXF: 用紙の図形を定義の順に (実装規約 2-1。_byLayerCache と同じ図形)
  declare _seqOf: WeakMap<LayerCache, CadEntity[]> | null;   // 【追加 0.977】定義の順に描くときの、仕分け先ごとの並び (SXF と、WIPEOUT のある DXF・DWG)
  declare _fromBlock: BlockRuns | null;   // 【追加 0.1352】【変更 0.12243】展開した図形 → 挿入したブロックの名前 (いちばん外側。図面で「調べる」が出す)。0.12242 までは WeakMap
  declare _insertPts: { x: number; y: number }[];   // 【追加 0.1354】展開したブロックの挿入点 (図面で測るときの吸い付く点。用紙・モデルに直に置いたものだけ)
  declare _ltMul: number;   // 線種の模様に掛ける倍率 (モデルの表示の注釈の尺度)
  declare _sxfOwners: WeakMap<CadEntity, string[]> | null;   // 【追加 0.974】SXF: 部分図・作図部品の配置のレイヤ (隠すと中身も隠す)
  declare _ownerCount: Map<string, number> | null;   // 【追加 0.977】SXF: 配置のレイヤごとの、展開した中身の数 (レイヤの一覧に出す)
  declare _viewportClips: any[] | null;
  declare _gapBefore?: WeakSet<CadEntity>;   // 【追加 0.4641】ビューポートの窓で省いた図形の後の図形 (破線の続きをここで切る)
  declare _culledWeight?: number;   // 【追加 0.4661】ビューポートの窓の外で写さなかった図形の重さ (_heavyFirst)
  declare _inClip: boolean;   // 【追加 0.1185】切り抜きの中で描いている
  declare _layerAlpha: number | undefined;   // 【追加 0.1182】いま描いている画層の不透明度
  declare _viewBounds: any;
  declare _sheetRect: any;
  declare _lastVsize: { w: any; h: any; } | { w: any; h: any; };
  declare _sheetIndex: any;
  declare _modelExtra?: boolean;   // 【追加 0.953】選んだ用紙に何も映らずモデル空間を出したとき、シートの帯の最後に「モデル」を足す
  declare _paperMmPerUnit: number;   // 【追加 0.601】今のシートの用紙座標 1 単位の mm
  declare _docBB: any;
  declare _cullRect: { minX: number; minY: number; maxX: number; maxY: number; } | null;
  declare styleFilter: CadStyleFilter | null;   // 【追加 0.3343】色・線種で絞る (formats/cad/cad-style-filter)。図面ごとに作り直す
  declare diffRef: { caches: LayerCache[]; name: string } | null;   // 【追加 0.3345】重ねて比べる元の図形 (formats/cad/cad-diff-view が付ける)
  declare _diff: (DiffResult & { of: unknown }) | null;   // 【追加 0.3345】今のシートの図形と元を比べた結果
  declare onDiff: ((d: DiffResult) => void) | null;   // 【追加 0.3345】比べ直したときに知らせる (数を欄に出す)
  declare _lwPol: { show: boolean; mmPerUnit: number; pxPerMm?: number; pxBaseMm?: number; } | undefined;
  declare _compositionScale: any;
  declare expandCut: boolean;   // 【追加 0.952】部分図の展開を上限で省いた (ステータスバーに出す)
  declare measuring: boolean;   // 【追加 0.1047】測っているあいだ (図形を押しても選ばない)。【変更 0.1064】formats/cad/cad-tools が欄を開いている間 true
  declare _dashLastPoint: Point2D | null;
  declare _dashLastLineType: any;
  declare _dashPhaseOffset: any;
  declare _grids: WeakMap<object, { ents: CadEntity[]; lns: string[]; total: number; keys: number; grid: CadGrid }> | null;   // 【追加 0.1169】
  declare _sliceN: number;          // 【追加 0.1169】区切って描くときの数え
  declare _sliceDeadline: number;   // 【追加 0.1169】この時刻 (performance.now()) を過ぎたら止まる。Infinity なら止まらない
  declare _frames: FrameBox[] | null;   // 【追加 0.1170】図枠 (frames())
  declare _framesFor: unknown;
  declare _contentVer: number;      // 【追加 0.1169】中身が変わった数え (_queueDraw のたび)
  declare _hold: boolean;           // 【追加 0.12182】開いた直後、覆う部品 (操作盤・ページの帯) がそろうまで描くのを待っている (drawAfter)
  declare _lastFullMs: number;      // 【追加 0.1169】最後に 1 回で描いたときにかかった時間 (ms)
  declare _snap: HTMLCanvasElement | null;   // 【追加 0.1169】最後に描き終えた絵 (動かす間にずらして見せる)
  declare _snapKey: string | null;
  declare _snapPts: number[][] | null;
  declare _work: HTMLCanvasElement | null;   // 【追加 0.1169】区切って描く裏の画面
  declare thumbSliced: boolean;     // 【追加 0.2121】縮小画像を時間で区切って描く (draw は手順を作るだけで、finishThumb が描く)
  declare _thumbGen: Generator<void, void, void> | null;
  declare _job: { key: string; gen: Generator<void, void, void>; ctx: CanvasRenderingContext2D; pts: number[][]; saved: any[] | null; first?: boolean } | null;   // 【追加 0.1169】区切って描いている途中の絵 (手順・裏の画面・元の設定)
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.105】サムネイルを表示画素の何倍で描くか(スーパーサンプリング)。
  // 1 なら従来どおり等倍。2 にすると 2 倍の画素数で描いてブラウザに
  // 縮小させるので、細線のジャギーが取れる。変換行列を同じ倍率にするため
  // 線の太さ・文字の大きさ(いずれも論理座標指定)は見た目が変わらない。
  constructor(canvas: HTMLCanvasElement, isThumbnail = false, superSample = 1) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.isThumbnail = isThumbnail;
    this.initialFit = 'both';   // 【追加 0.921】描いたときの合わせ方 (右の表示は ⚙ の「最初の倍率」)
    this.fitMode = 'both';      // 【追加 0.921】最後に合わせた方
    this.superSample = (superSample > 0) ? superSample : 1;
    this.styleFilter = null;   // 【追加 0.3343】
    this.diffRef = null; this._diff = null; this.onDiff = null;   // 【追加 0.3345】
    this.doc = null;
    this.margin = 10;
    this.maxSize = 1200;
    this.view = {
      scale: 1,
      tx: 0,
      ty: 0
    };
    this.isDragging = false;
    this._drawQueued = false;   // 【追加 0.904】
    this.lastX = 0;
    this.lastY = 0;
    // 【追加 v0.89 / 変更 0.116】背景テーマ('white'|'black')と、
    // 「線幅をズームに追随させるか」フラグ。
    this.theme = (typeof ViewTheme !== 'undefined') ? ViewTheme.current : 'black';
    this.scaleLineWeight = false; // false = 画面上の線の太さをズームで変えない(CAD標準の挙動)
    this.fitScale = 1;            // フィット時のスケール(線幅計算の基準)
    // 【追加 0.213】表示の回転 (0・90・180・270 度、時計回り)。画面に出すときだけ回す。
    // view (tx・ty・scale) と _screenToWorld() は「回す前の画面」(仮の画面) の座標で持つ。
    // 仮の画面の幅・高さは、90・270 度のとき実際の画面と入れ替わる (_vsize())。
    this.rot = 0;
    // 【性能改善 0.120】renderEntity() が毎回 ctx.strokeStyle/fillStyle/
    // lineWidth/setLineDash を無条件に設定していた。同じレイヤーの図形は
    // 色・線幅・線種が連続して同じであることが多く、canvas の状態変更は
    // 相応にコストがかかる(setLineDash は内部で配列を確保する)。直前に
    // 適用した値を控えておき、同じ値ならその ctx.* 呼び出し自体を省く。
    // renderEntitiesByLayer() の先頭で毎回 undefined に戻すので、
    // 背景・枠線など他の描画がその間に ctx の状態を変えていても、
    // 図形を描き始める最初の 1 個は必ず明示的に設定し直される(現状と同じ)。
    this._lastLineWidth = undefined;
    this._lastColor = undefined;
    this._lastDashKey = undefined;
    this._dashMemo = new WeakMap();
    // 【性能改善 0.129】toScreen() を頂点ごとに呼ぶループ
    // (ポリライン・スプライン・ハッチ境界・ハッチ内部線)向けの
    // 使い回し配列。同時に生きている点が最大2個(線分の両端)なので
    // 2本用意しておけば足りる。ループの外で1回だけ確保し、
    // toScreen(x, y, out) の out として渡して使い回す。
    this._scratchPt1 = [0, 0];
    this._scratchPt2 = [0, 0];
    this._sliceN = 0;               // 【追加 0.1169】
    this._sliceDeadline = Infinity;
    this._lastFullMs = 0;
    this._hold = false;
    this._snap = null; this._snapKey = null; this._snapPts = null; this._work = null; this._job = null;
    if (!this.isThumbnail) {
      this._onMouseDown = this._onMouseDown.bind(this);
      this._onMouseMove = this._onMouseMove.bind(this);
      this._onMouseUp = this._onMouseUp.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._onResize = this._onResize.bind(this);
      this._attachEvents();
    }
  }
  // -------------------------------------------------------------------------------------------------
  _attachEvents() {
    // 【変更 0.3754】付けるイベントは 1 つの AbortController の signal で付け、destroy で abort() 1 回で外す (新しい書き方の 2 回目の K3。
    // 0.3753 までは destroy に、付けたときと同じ関数・passive を並べた removeEventListener を 5 つ書いていた)
    this._events = new AbortController();
    const signal = this._events.signal;
    this.canvas.addEventListener('mousedown', this._onMouseDown, { signal });
    window.addEventListener('mousemove', this._onMouseMove, { signal });
    window.addEventListener('mouseup', this._onMouseUp, { signal });
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false, signal });
    window.addEventListener('resize', this._onResize, { signal });
    // 【追加 0.902】ウインドウの resize の後で枠の大きさだけが変わることがある (スマホの向きを変えた後にツールバーの段数が落ち着く、など)。
    // そのときも合わせ直せるよう、キャンバスの大きさそのものも見張る (0.877 のレビューの U2)。最後に描いた大きさと同じなら何もしない
    if (typeof ResizeObserver !== 'undefined') {
      this._sizeWatch = new ResizeObserver(() => {
        if (!this.canvas || !this.canvas.clientWidth || !this.canvas.clientHeight) return;
        const c = this._vsize(), l = this._lastVsize;
        if (l && l.w === c.w && l.h === c.h) return;
        this._onResize();
      });
      this._sizeWatch.observe(this.canvas);
    }
  }
  // -------------------------------------------------------------------------------------------------
  destroy() {
    // 【修正 0.111】2 回目以降は何もしない (冪等にする)。
    //
    // 0.110 まで、この関数は末尾で this.canvas = null しておきながら、
    // 冒頭で this.canvas.removeEventListener を呼んでいた。つまり
    // 2 回呼ぶと必ず TypeError になる。
    // 0.110 で入れた「図面切替レースの後始末」がまさにその形で、
    //   showPreview 側が古い Renderer を destroy → その後、解析から
    //   戻ってきた古い処理が自分でもう一度 destroy
    // という順路になり、切替のたびに例外が 1 個投げられていた。
    // strategy の catch に飲まれるので画面にもコンソールにも出ず、
    // destroy() を計測用に包んで初めて分かった:
    //   0.110  レース 1 回につき 二重呼び出し 1・TypeError 1
    //   0.111  0 件
    // 「後片付けは何回呼んでも安全」であるべきなので、呼ぶ側ではなく
    // ここで保証する。
    if (!this.canvas) return;
    SxfRasterView.free((this as any).rasterImgs);   // 【追加 0.576】
    if (!this.isThumbnail) {
      this._events?.abort();   // 【変更 0.3754】_attachEvents で付けた 5 つを外す
      this._events = null;
      if (this._sizeWatch) { this._sizeWatch.disconnect(); this._sizeWatch = null; }   // 【追加 0.902】
    }
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    // 追加: Canvasのピクセルバッファを明示的に解放
    this.canvas.width = 1;
    this.canvas.height = 1;
    // 参照を完全にクリアしてガベージコレクションを促す
    this._byLayerCache = null;
    this._viewportClips = null;
    this._viewBounds = null;
    this._sheetRect = null;
    this.doc = null;
    this.ctx = null;
    this.canvas = null;
  } // -----------------------------------------------------------------------------------------------
  // 左ボタン(0)と中ボタン(1)でパン開始。右ボタンは拾わない
  // (ブラウザの右クリックメニューを潰さないため)。
  _onMouseDown(e: MouseEvent) {
    if (e.button === 0 || e.button === 1) {
      this.isDragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    }
  }
  // -------------------------------------------------------------------------------------------------
  _onMouseMove(e: MouseEvent) {
    if (!this.isDragging) return;
    this.panBy(e.clientX - this.lastX, e.clientY - this.lastY);
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  }
  // -------------------------------------------------------------------------------------------------
  _onMouseUp() {
    this.isDragging = false;
  }
  // -------------------------------------------------------------------------------------------------
  _onWheel(e: WheelEvent) {
    // 右ペインで図面が表示されているときのホイールは常に拡大縮小
    e.preventDefault();
    e.stopPropagation();
    const rect = this.canvas.getBoundingClientRect();
    // 【追加 0.514】文書モードでは、ホイールで上下 (Shift で左右) に動かす。Ctrl + ホイールはどちらのモードでも拡大縮小
    if (!e.ctrlKey && ViewMode.of('cad') === 'doc') {
      const d = ViewMode.pixels(e, rect.height);
      this.panBy(-d.dx, -d.dy);
      return;
    }
    // 【追加 0.952】横だけの動き (トラックパッドの横の払い・チルトホイール・Windows の Shift + ホイール) では拡大縮小しない (いつも縮んだ)
    if (!e.deltaY) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    // トラックパッドの細かいスクロールでも急激に変化しないよう deltaY に比例させる
    const step = Math.min(4, Math.max(1, Math.abs(e.deltaY) / 100));
    // 【変更 0.123】向きは WheelZoomDir (ツールバーで反転可能) に従う。
    const factor = WheelZoomDir.isZoomIn(e.deltaY) ? 1.16 ** step : (1 / 1.16) ** step;
    this.zoomAt(mx, my, factor);
  }
  // -------------------------------------------------------------------------------------------------
  _onResize() {
    // 【改善 v0.89】以前はキャンバスのピクセルサイズだけ更新して再描画していたため、
    // ウインドウ幅を変えると図面が左上へずれていった。リサイズ前後で
    // 画面中心のワールド座標が動かないように平行移動量を補正する。
    // 【修正 0.216】前の大きさは、最後に描いたときに覚えた仮の画面の大きさ (_lastVsize) を使う。
    // 0.215 までは、resize が届いた時点で clientWidth がもう新しい幅になっていて、前と後が同じに見え、
    // 中心を保てていなかった (仮の画面の左上に付いたまま)。0.213 から回しているときは、90・180 度で
    // ツリーを出し入れすると図面が右へ跳んだ (コードレビュー_0213 の N2)。仮の画面の中心は、回転に
    // かかわらず実際の画面の中心に写るので、大きさの差の半分だけずらせば 4 つの向きとも中心が保たれる。
    const prev = this._lastVsize;
    // 【修正 0.902】「全体」に合わせて見ていたときは、新しい枠でも全体に合わせ直す (写真・PDF と同じ動き)。0.901 までは元の倍率のまま
    // 中心だけ保ったので、枠を狭めると端が切れ、それでも操作盤は「全体」と出た (0.877 のレビューの U2)。
    // 自分で拡大・移動していたときは今までどおり中心を保ち、「全体の N%」の基準 (fitScale) だけ新しい枠に直す
    const wasFit = !!prev && this._isFitted(prev);
    this._resizeCanvas();
    const cur = this._vsize();
    if (prev && prev.w > 0 && prev.h > 0) {
      this.view.tx += (cur.w - prev.w) / 2;
      this.view.ty += (cur.h - prev.h) / 2;
    }
    this._lastVsize = cur;
    if (wasFit && cur.w > 0 && cur.h > 0) { this.fitToScreen(this.fitMode); return; }   // 【変更 0.921】合わせていた方 (幅・高さ) で合わせ直す
    const f = this._fitFor(cur);
    if (f && Number.isFinite(f.both) && f.both > 0) this.fitScale = f.both;
    this._queueDraw();
  }
  // 【追加 0.902】枠の大きさ size (仮の画面) に全体を合わせるときの倍率と中心。図面が無ければ null
  _fitFor(size: { w: number; h: number }) {
    if (!this.doc) return null;
    // 用紙レイアウトを合成描画している場合は用紙全体(frameBounds)を基準にフィットする
    const bounds = this._viewBounds || this.doc.effectiveBounds();
    const bw = Math.max(1e-6, bounds.width());
    const bh = Math.max(1e-6, bounds.height());
    const margin = this.isThumbnail ? 0.94 : 0.96;
    const sx = (size.w * margin) / bw;
    const sy = (size.h * margin) / bh;
    return { sx, sy, both: Math.min(sx, sy), cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2 };
  }
  // 【追加 0.978】合わせるときに除く上下の高さ (FitInsets)。サムネイルと、90・270 度に回しているときは除かない
  _fitInsets() {
    if (this.isThumbnail || this.rot % 180 || !this.canvas) return { top: 0, bottom: 0 };
    return FitInsets.of(this.canvas.parentElement || this.canvas);
  }
  // 【追加 0.978】覆う部品の高さが変わったとき (操作盤の中身が変わった・動かした) に呼ぶ。前の高さで「全体」に合っていたら合わせ直す
  refitInsets() {
    const prev = this._lastIns;
    if (!prev || !this.doc) return;
    const now = this._fitInsets();
    if (Math.abs(now.top - prev.top) < 1 && Math.abs(now.bottom - prev.bottom) < 1) return;
    // 【変更 0.2121】合わせ直しの絵は、重い図面では区切って描く (_drawSmart。前の絵をずらして見せ、裏で描く)。0.2120 までは draw() で
    //   止めずに描いたので、シートが 2 枚以上の図面を開いた直後にページの帯が出て覆う高さが変わると、図面をもう一度全部、1 つの長い
    //   タスクで描いていた (PC の Edge で 3D の DWG が 1.0〜1.4 秒、home_floor_plan.dwg が 0.26〜0.33 秒。最初の絵を区切って描いている
    //   途中なら、その絵も捨てていた。43 回目のレビュー)。軽い図面は _drawSmart が今までどおり draw() で描く
    if (this._isFitted(this._vsize(), prev)) this.fitToScreen(this.fitMode, true);
    else this._lastIns = now;
  }
  // 【追加 0.902】枠の大きさ size のときに「全体」(縦横とも収まる倍率で、中央) で見ているか
  _isFitted(size: { w: number; h: number }, insIn?: { top: number; bottom: number }) {
    const ins = insIn || this._lastIns || this._fitInsets();   // 【追加 0.978】最後に合わせたときの高さで比べる
    const f = this._fitFor({ w: size.w, h: size.h - ins.top - ins.bottom });
    if (!f || !(size.w > 0) || !(size.h > 0) || !Number.isFinite(f.both) || f.both <= 0) return false;
    // 【変更 0.921】最後に合わせた方 (fitMode) の倍率と比べる。回しているときは幅と高さが入れ替わる (fitToScreen と同じ)
    let m = this.fitMode;
    if (this.rot % 180) m = (m === 'width') ? 'height' : (m === 'height') ? 'width' : m;
    const want = m === 'width' ? f.sx : m === 'height' ? f.sy : f.both;
    if (!Number.isFinite(want) || want <= 0 || Math.abs(this.view.scale / want - 1) >= 0.01) return false;
    return Math.abs(this.view.tx - (size.w / 2 - f.cx * this.view.scale)) <= 1.5 && Math.abs(this.view.ty - (ins.top + (size.h - ins.top - ins.bottom) / 2 + f.cy * this.view.scale)) <= 1.5;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.213】表示の回転 ----------------------------------------------------------------------
  // 実際の画面 (CSS 画素) の幅・高さ
  _csize() {
    const k = (window.devicePixelRatio || 1) * this.superSample;
    return this.isThumbnail ? { w: this.canvas.width / k, h: this.canvas.height / k }
      : { w: this.canvas.clientWidth || 1000, h: this.canvas.clientHeight || 700 };
  }
  // 回す前の仮の画面の幅・高さ (90・270 度では縦横が入れ替わる)
  _vsize() {
    const c = this._csize();
    return (this.rot % 180) ? { w: c.h, h: c.w } : c;
  }
  // 実際の画面の点 → 仮の画面の点
  _toVirtual(sx: number, sy: number) {
    const { w, h } = this._csize();
    switch (this.rot) {
      case 90: return [sy, w - sx];
      case 180: return [w - sx, h - sy];
      case 270: return [h - sy, sx];
      default: return [sx, sy];
    }
  }
  // 仮の画面を実際の画面へ写す変換 (k は CSS 画素あたりの実画素)。ctx.setTransform にそのまま渡す
  _rotMatrix(k: number, w: number, h: number) {
    switch (this.rot) {
      case 90: return [0, k, -k, 0, k * w, 0];
      case 180: return [-k, 0, 0, -k, k * w, k * h];
      case 270: return [0, -k, k, 0, 0, k * h];
      default: return [k, 0, 0, k, 0, 0];
    }
  }
  // 実際の画面での移動量 (dx, dy) だけ図面を動かす (マウスのドラッグと指の操作)
  panBy(dx: number, dy: number) {
    let vx = dx, vy = dy;
    if (this.rot === 90) { vx = dy; vy = -dx; }
    else if (this.rot === 180) { vx = -dx; vy = -dy; }
    else if (this.rot === 270) { vx = -dy; vy = dx; }
    this.view.tx += vx;
    this.view.ty += vy;
    this._queueDraw();
  }
  // 90 度ずつ回す (d = 90 で右へ、-90 で左へ)。回したら全体に合わせ直す
  rotateBy(d: number) {
    if (!this.doc || this.isThumbnail) return;
    this.rot = (((this.rot + d) % 360) + 360) % 360;
    this.fitToScreen('both');
  }
  // 図面の幅・高さ (図面の単位) のうち、実際の画面で横になるほう
  screenSpan(b: Bounds2D) {
    return (this.rot % 180) ? { w: b.height(), h: b.width() } : { w: b.width(), h: b.height() };
  }
  // ----------------------------------------------------------------------------------------------
  _screenToWorld(sx: number, sy: number) {
    const rx = (sx - this.view.tx) / this.view.scale;
    const ry = -(sy - this.view.ty) / this.view.scale;
    return [rx, ry];
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.132】第2引数でシート(用紙レイアウト)の番号を指定できるようにした。
  // 省略時は doc.defaultPaperLayoutIndex() が選ぶ「最初に開く 1 枚」。
  // シートを切り替えるときは setSheet() から同じ経路で描き直す。
  render(doc: CadDocument, sheetIndex?: number): void {
    this.doc = doc;
    if (!this.styleFilter || this.styleFilter.doc !== doc) this.styleFilter = new CadStyleFilter(doc);   // 【追加 0.3343】図面を替えたら全部表示に戻す
    // 番号を指定されなかった = こちらが勝手に選んだ、という区別。
    // 【追加 0.133】勝手に選んだ用紙が「中身が何も映らない」ときだけ
    // モデル空間へ逃がすため (末尾の判定を参照)。利用者が選んだ
    // シートは、たとえ空でもそのまま出す (選んだものと違うものが
    // 出るほうが分かりにくいので)。
    const autoPick = (typeof sheetIndex !== 'number');
    if (autoPick) this._modelExtra = false;
    this._sheetIndex = autoPick ? doc.defaultPaperLayoutIndex() : sheetIndex;
    this._byLayerCache = Object.create(null);   // 【修正 0.185】"constructor" などの名前のレイヤーでも壊れないように
    this._viewportClips = [];
    this._gapBefore = undefined;
    this._culledWeight = 0;
    this._viewBounds = null;
    this._sheetRect = null; // 【追加 0.135】用紙の外形 (分かる場合)
    // 【追加 0.104】カリング用に控えた図面全体の外接矩形を捨てる
    this._docBB = undefined;
    this._cullRect = null;
    // 【バグ修正】_lwPolicy() の結果も図面ごとの値なので、他の控えと
    // 同様にここで捨てる。現状は 1 図面につき CadRenderer を作り直すので
    // 実害は出ていないが、ここだけ捨て忘れると、インスタンスを使い回した
    // ときに前の図面の線幅表示方針を引きずる。
    this._lwPol = undefined;
    // 【重大バグ修正】モデル空間を用紙にフィットさせる合成(下記xf.scale)を行うと、
    // エンティティのジオメトリ自体はこのスケールで縮小されるが、線種パターン(DOT等)は
    // 名前参照であり実体を持たないため、描画時にdoc.lineTypes()から元の(未縮小の)
    // ワールド単位のまま読み込まれてしまう。この合成スケールを記録し、線種の
    // 長さ計算にも反映することで、エンティティ本体と線種パターンのスケールを一致させる。
    this._compositionScale = 1.0;
    // 【追加 0.974】SXF (SFC) は、画像・塗りとほかの図形が重なるとき、ファイルの定義の順に描く (実装規約 2-1)。レイヤごとにまとめず、並びを控える。
    // 部分図・作図部品の配置のレイヤを隠したときは、中身 (別のレイヤの図形) も隠すので、展開した図形ごとに配置のレイヤを控える
    // 【変更 0.977】WIPEOUT (背景の色で塗って下を隠す) のある図面も定義の順に描く。レイヤごとにまとめると、後ろにある別のレイヤの文字を
    // 隠し、前にある後回しのレイヤの図形を隠さなかった。ビューポートの中 (仕分け先が別) もその仕分け先の中の順に描く
    const frozenLayer = doc._sxfOrder ? null : CadRenderer.frozenLayerFilter(doc);
    this._seqOf = doc._sxfOrder || doc._drawOrder || doc._jww?.order || frozenLayer || CadRenderer.hasWipeout(doc) ? new WeakMap() : null;   // 【変更 0.1184】描く順 (SORTENTSTABLE) のある図面も列の順に
    this._sxfSeq = this._seqOf ? [] : null;
    if (this._sxfSeq) this._seqOf!.set(this._byLayerCache, this._sxfSeq);
    // DXF・DWG: 凍結した画層に置いたブロックは中身ごと出さない (AutoCAD の印刷で確かめた)。SXF の配置のレイヤと同じ仕組みで控える
    this._sxfOwners = doc._sxfOrder || frozenLayer ? new WeakMap() : null;
    this._ownerCount = doc._sxfOrder || frozenLayer ? new Map() : null;
    const compose = (ents: CadEntity[], xf: CoordinateTransform) => {   // モデルの図形を用紙へ写す (凍結した画層の配置を控えながら)
      if (frozenLayer) { DocumentPostProcessor.owners = this._sxfOwners; DocumentPostProcessor.ownerFilter = frozenLayer; }
      try { return CadRenderer.composeModelEntities(ents, xf, doc.blocks()); } finally { DocumentPostProcessor.owners = null; DocumentPostProcessor.ownerFilter = null; }
    };
    this._expScale = doc._sxfOrder ? new WeakMap() : null;   // 【追加 0.1064】
    this._fromBlock = new BlockRuns();   // 【追加 0.1352】【変更 0.12243】
    this._insertPts = [];   // 【追加 0.1354】
    // 線の中に字のある線種は、線に沿って字を置く。textScale = 用紙に置くときの倍率 (線の模様と同じに縮める)
    let textScale = 1;
    this._ltMul = 1;   // 注釈の尺度はモデルの表示にだけ掛ける
    const textBudget = lineTextBudget();
    const pushEntity = (cache: LayerCache, ent: CadEntity) => {   // 図形をレイヤごとの並びに入れる
      pushOne(cache, ent);
      const lts = doc._lineTexts;
      if (!lts) return;
      const p = ent.properties();
      let name = p.lineTypeName || '';
      if (name === '' || name.toLowerCase() === 'bylayer') name = doc.layer(p.layerName)?.lineTypeName || '';
      if (Object.hasOwn(lts, name)) for (const t of lineTexts(ent, lts[name], (p.ltScale || 1) * textScale * this._ltMul, textBudget)) pushOne(cache, t);
    };
    const pushOne = (cache: LayerCache, ent: CadEntity) => {
      const ln = ent.properties().layerName;
      if (!cache[ln]) cache[ln] = [];
      cache[ln].push(ent);
      if (this._seqOf) { let sq = this._seqOf.get(cache); if (!sq) this._seqOf.set(cache, sq = []); sq.push(ent); }
    };
    this.expandCut = false;
    const expand = DocumentPostProcessor.expandBudget(() => { this.expandCut = true; });   // 【変更 0.439】展開する図形の数は図面全体で数える
    const expandAndPush = (cache: LayerCache, ent: CadEntity) => {   // ブロックの挿入なら展開した図形を、ほかはそのまま入れる
      if (ent instanceof CadInsert) {
        const block = ownEntry(doc.blocks(), ent.blockName());
        if (block) {
          const own = this._sxfOwners;
          DocumentPostProcessor.owners = own;
          DocumentPostProcessor.ownerFilter = frozenLayer;
          let transformed: CadEntity[];
          try { transformed = expand(ent, block, doc.blocks()); } finally { DocumentPostProcessor.owners = null; DocumentPostProcessor.ownerFilter = null; }
          const ol = ent.properties().layerName;
          const owned = !!own && (!frozenLayer || frozenLayer(ol));
          if (owned && this._ownerCount) this._ownerCount.set(ol, (this._ownerCount.get(ol) || 0) + transformed.length);
          const xs = Math.abs(ent.sx || 1);   // 【追加 0.1064】部分図の倍率 (用紙の mm ÷ 実寸の mm)
          if (cache === this._byLayerCache && this._insertPts.length < CAD_SNAP_POINTS) this._insertPts.push({ x: ent.pos.x, y: ent.pos.y });   // 【追加 0.1354】
          if (this._fromBlock) this._fromBlock.add(ent.blockName(), transformed);   // 【追加 0.1352】【変更 0.12243】図形ごとでなく、展開 1 回ごとに控える
          for (const t of transformed) {
            if (owned) { const a = own!.get(t); if (a) a.push(ol); else own!.set(t, [ol]); }
            if (this._expScale && xs !== 1 && !this._expScale.has(t)) this._expScale.set(t, xs);
            pushEntity(cache, t);
          }
          return;
        }
      }
      pushEntity(cache, ent);
    };
    // mathacad/renderer/svg/SvgRenderer.java の render() における
    // レイアウト種別の判定・振り分けに相当。以前はdoc.paperLayout()を一切参照せず
    // 常にモデル空間をフラットに描画していたため、タイトル枠やビューポート付きの
    // 成果品が正しく合成されなかった。
    // 【変更 0.132】番号でシートを選ぶ。範囲外(-1 を含む)なら
    // 用紙レイアウトを使わず、従来どおりモデル空間をそのまま描く。
    const layouts = doc.paperLayouts();
    const layout = (this._sheetIndex >= 0 && this._sheetIndex < layouts.length)
      ? layouts[this._sheetIndex] : null;
    this._paperMmPerUnit = CadRenderer.paperMmPerUnit(layout);
    const NEUTRAL_BOUNDS = new Bounds2D(0, 0, 1, 1); // margin/用紙原点シフト無効化用の中立値
    if (layout?.hasViewports()) {
      // renderPaperSpaceWithViewports() 相当
      for (const e of layout.entities()) expandAndPush(this._byLayerCache, e);
      // 【追加 0.8361】図形・ブロックの範囲の覚えは、この用紙のビューポートで分け合う (ブロックの中の図形を見分けるので、ビューポートごとに求め直さない)
      const ranges = CadRenderer.viewportRanges(doc.blocks(), ln => doc.layer(ln)?.lineTypeName || '');
      const layersOf = CadRenderer.layerWalker(doc.blocks()), weigh = CadRenderer.drawWeigher(doc.blocks());
      const hv = (doc._header as { variable?: (k: string) => unknown } & Record<string, unknown>);
      const psPaperDash = String((typeof hv?.variable === 'function' ? hv.variable('$PSLTSCALE') : hv?.['$PSLTSCALE']) ?? '').trim() === '1';   // 【追加 0.13901】
      for (const vp of layout.viewports()) {
        const xf = CoordinateTransform.forViewport(vp, NEUTRAL_BOUNDS, 0);
        const vpCache = Object.create(null);
        // 【追加 0.706】ビューの傾き (DXF の VIEWPORT の 51): モデルを目標点のまわりに反時計回りに回してから用紙へ置く
        // (ezdxf の Viewport.get_transformation_matrix と同じ順)。0.701 までは傾きを読まず、傾けたビューも傾けずに描いた
        const twisted = vp.twist || vp.tilt ? CadRenderer.viewEntities(doc, vp) : doc.entities();
        // 【追加 0.971】このビューポートで凍結した画層の図形は出さない (VIEWPORT の 331)。名前は大文字小文字を区別しない
        const frz = vp.frozen?.length ? new Set(vp.frozen.map(n => n.toUpperCase())) : null;
        // 【追加 0.977】凍結した画層に挿入したブロックは、中身 (別の画層の図形) ごと出さない。展開した後の図形の画層だけを見ていた
        const onFrozen = (e: CadEntity) => !!frz && frz.has(String(e.properties()?.layerName || '').toUpperCase());
        // 【追加 0.4641】ビューポートの窓 (モデルの座標) に掛からない図形は写さない (R1)。0.4612 までは、ビューポートごとにモデルの全部の図形を
        //   用紙の座標へ写して持った。ビューポートが 3 つある 3D Gas station.dxf は 22 万図形・370 万頂点を作り、メモリーの片付け (GC) に 0.56 秒かかった。
        //   窓の外の図形は切り抜きで描かれないので、絵は変わらない (図形の数・レイヤの一覧・比べる・測る・探すは、用紙に見えている図形だけになる)
        //   多角形のビューポートは多角形で切る (clipViewport。枠の矩形の外へ出ることがある) ので、窓は多角形の囲み
        const pbw = vp.clip && vp.clip.length >= 3 ? Bounds2D.ofPoints(vp.clip) : vp.paperBounds();
        const win = CadRenderer.viewportWindow(pbw, xf);
        const inWin = win ? ranges.keepIn(win) : () => true;
        const all = frz ? twisted.filter(e => !(e instanceof CadInsert && onFrozen(e))) : twisted;
        //   省いた図形のぶん、省かないときと同じになるよう 2 つを控える:
        //   ・レイヤは仕分け先に最初に出た順に描くので、省いた図形のレイヤも同じ順に先に並べる (違うレイヤの重なった線の上下)
        //   ・省いた図形の後の、同じレイヤの次の図形で破線の続きを切る (画面の外で描かなかった図形と同じ。_gapBefore)。そのために
        //     省いた所に印の点 (gapProps の持ち物) を置いて一緒に写し、写した後に取り除く
        const flags = all.map(inWin);
        const kept: CadEntity[] = [], order: string[] = [], gapProps = new Map<object, string[]>();
        if (flags.includes(false)) {
          const seenLn = new Set<string>();
          for (let i = 0; i < all.length; i++) if (!flags[i]) this._culledWeight = (this._culledWeight || 0) + weigh(all[i]);
          let pend: string[] | null = null;
          all.forEach((e, i) => {
            const ls = layersOf(e);
            for (const ln of ls) if (!seenLn.has(ln)) { seenLn.add(ln); order.push(ln); }
            if (!flags[i]) { if (ls.length) (pend ||= []).push(...ls); return; }
            if (pend) {
              const gp = EntityProperties.of('0', '\u0000qd-gap', '#000000', 'CONTINUOUS', 0.25);
              gapProps.set(gp, pend);
              kept.push(new CadPoint(new Point2D(0, 0), gp));
              pend = null;
            }
            kept.push(e);
          });
        } else for (const e of all) kept.push(e);
        // 【修正 0.4901】push(...all) に広げない。モデルの図形が約 12 万を超えると呼び出しの上限 (RangeError: Maximum call stack size exceeded) で
        //   用紙の図面も縮小画像も出なかった (0.4641 から。85 回目のコード全体レビュー、誤り・安定 1/2)
        // 【追加 0.8361】ブロックの中の図形も、置いた先 (用紙の座標) が窓の外なら写さない。窓は viewportWindow と同じく枠の 2 % 外まで
        let transformed: CadEntity[];
        const pw = win && pbw ? new Bounds2D(pbw.minX - Math.abs(pbw.maxX - pbw.minX) * 0.02, pbw.minY - Math.abs(pbw.maxY - pbw.minY) * 0.02, pbw.maxX + Math.abs(pbw.maxX - pbw.minX) * 0.02, pbw.maxY + Math.abs(pbw.maxY - pbw.minY) * 0.02) : null;
        if (pw) {
          if (!flags.includes(false)) { const seenLn = new Set<string>(); for (const e of all) for (const ln of layersOf(e)) if (!seenLn.has(ln)) { seenLn.add(ln); order.push(ln); } }
          DocumentPostProcessor.placedCull = CadRenderer.viewportPlacedCull(pw, ranges, gapProps, layersOf, e => { this._culledWeight = (this._culledWeight || 0) + weigh(e); });
          try { transformed = compose(kept, xf); } finally { DocumentPostProcessor.placedCull = null; }
        } else transformed = compose(kept, xf);
        textScale = xf.scale;
        for (const ln of order) if (!frz || !frz.has(ln.toUpperCase())) vpCache[ln] = [];
        // 【追加 0.13901】$PSLTSCALE が 1 (既定) の図面は、ビューポートの中の線種も用紙の上の長さで描く (模様はビューポートの尺度で縮まない)。
        //   0.13891 まではいつも尺度で縮め、AutoCAD の印刷より細かい破線になった (omd-test-drawings の G1・G2・psltwo)
        if (psPaperDash) CadRenderer.paperDashScale(transformed, xf.scale, gapProps, new Set(kept));
        const cutNext = new Set<string>();
        for (const t of transformed) {
          const g = gapProps.size ? gapProps.get(t.properties() as object) : undefined;
          if (g) { for (const ln of g) cutNext.add(ln); continue; }
          const ln = String(t.properties()?.layerName ?? '');
          if (frz && frz.has(ln.toUpperCase())) continue;
          if (cutNext.has(ln)) { cutNext.delete(ln); (this._gapBefore ||= new WeakSet()).add(t); }
          pushEntity(vpCache, t);
        }
        for (const ln in vpCache) if (!vpCache[ln].length) delete vpCache[ln];
        this._viewportClips.push({
          rect: vp.paperBounds(),
          poly: vp.clip && vp.clip.length >= 3 ? vp.clip : null,   // 【追加 0.1179】多角形のビューポートは境界の多角形で切る
          layerCache: vpCache,
          compositionScale: xf.scale
        });
      }
      this._sheetRect = CadRenderer.sheetRect(layout);
      this._viewBounds = CadRenderer.sheetViewBounds(layout, this._sheetRect);
    } else if (layout && (layout.hasPaperSize() || doc.entities().length === 0 || layout.entities().length > doc.entities().length * 5)) {
      // renderComposed() 相当
      for (const e of layout.entities()) expandAndPush(this._byLayerCache, e);
      // 【修正 v0.89】SXF(SFC/P21)では図形の座標そのものが用紙(mm)座標であり、
      // 用紙レイアウトは「用紙サイズの宣言」に過ぎない(レイアウト側にエンティティは無く、
      // drawingArea が frameBounds と一致する)。この場合に mathacad と同じく
      // モデル→drawingArea のフィットを掛けると、図面が用紙いっぱいに引き伸ばされ、
      // 実際の記入位置(表題欄との位置関係など)が崩れる。恒等変換で扱う。
      const fb = layout.frameBounds(), da = layout.drawingArea();
      const isDeclarativeSheet = layout.entities().length === 0 && fb && da &&
        Math.abs(fb.minX - da.minX) < 1e-6 && Math.abs(fb.minY - da.minY) < 1e-6 &&
        Math.abs(fb.maxX - da.maxX) < 1e-6 && Math.abs(fb.maxY - da.maxY) < 1e-6;
      if (isDeclarativeSheet) {
        for (const e of doc.entities()) expandAndPush(this._byLayerCache, e);
      } else if (doc.entities().length > 0 && layout.drawingArea()) {
        const modelBounds = doc.effectiveBounds();
        if (modelBounds.width() > 0.001 && modelBounds.height() > 0.001) {
          const xf = CoordinateTransform.forModelInPaper(modelBounds, layout.drawingArea() || modelBounds, NEUTRAL_BOUNDS, 0);
          const transformed = compose(doc.entities(), xf);
          textScale = xf.scale;
          for (const t of transformed) pushEntity(this._byLayerCache, t);
          this._compositionScale = xf.scale;
        }
      }
      this._sheetRect = CadRenderer.sheetRect(layout);
      this._viewBounds = CadRenderer.sheetViewBounds(layout, this._sheetRect);
    } else {
      // renderModelSpace() 相当(従来の挙動)
      this._ltMul = doc._msLtScale || 1;   // MSLTSCALE: モデルの線種に注釈の尺度を掛ける (AutoCAD の表示と見比べた)
      for (const e of doc.entities()) expandAndPush(this._byLayerCache, e);
    }
    // レイヤーパネルから表示/非表示を切り替えられるよう、
    // 実際に使われているレイヤー名を doc に登録しておく
    const registerLayers = (cache: LayerCache) => {
      for (const ln in cache) doc.ensureLayer(ln);
    };
    // 【追加 0.133】勝手に選んだ用紙に何も映らないなら、モデル空間で描き直す。
    //
    // 0.133 で本物の用紙空間を読めるようになった副作用として、
    // 「用紙は存在するが中身が既定のまま」という図面が出てきた
    // (実データ: architectural_example-imperial.dwg /
    //  mechanical_example-imperial.dwg。用紙側に図形が 0 個、
    //  ビューポートはテンプレート既定のまま原点付近の 12×9 だけを
    //  映しており、図面本体 (0..775 × 0..812) が窓の外にある)。
    // このまま描くと真っ白な用紙が出るだけで、図面が一切見えない。
    // 用紙にも窓の中にも何も入らないと分かった時点で、用紙を使わず
    // モデル空間をそのまま描く経路へ切り替える。
    // 番号は -1 (用紙を使わない) にするので、この再帰は 1 回で止まる。
    if (autoPick && layout && doc.entities().length > 0 && !this._hasVisibleContent()) {
      // 【追加 0.953】シートが 2 枚以上あるときは、シートの帯の最後に「モデル」を足し、今そこを見ていることが分かるようにする。
      // 0.952 までは帯が「シート 1 / N」のままモデル空間を出し、次へ進むと空の 1 枚目が出て、モデル空間へは戻れなかった (0.952 のレビュー V-3)
      this._modelExtra = (doc.paperLayouts() || []).length >= 2;
      return this.render(doc, -1);
    }
    // 【追加 0.1231】JWW は見出しの描く順の設定 (画像・ソリッドを先に、文字を最後に) に合わせて並べ直す。0.1230 まではレイヤごとに
    //   ファイルの順に描いたので、後のレイヤのソリッドが前のレイヤの線を隠していた (Jw_cad の既定は「ソリッドを最初に描画」)
    const jo = doc._jww?.order;
    if (jo && this._seqOf && this._sxfSeq && (jo.first === 1 || jo.first === 2 || jo.textLast)) {
      this._seqOf.set(this._byLayerCache, CadRenderer.jwwSequence({ '': this._sxfSeq }, jo));
    }
    // 【追加 0.14371】SXF の濃い塗りは、同じ並びの線と字より先に描く (定義が後の塗りが、下の線や字を消さないように)
    if (doc._fillsUnder && this._seqOf) for (const cache of [this._byLayerCache, ...this._viewportClips.map(v => v.layerCache)]) {
      const sq = this._seqOf.get(cache);
      if (sq) this._seqOf.set(cache, CadRenderer.fillsUnder(sq));
    }
    registerLayers(this._byLayerCache);
    for (const vpc of this._viewportClips) registerLayers(vpc.layerCache);
    this._resizeCanvas();
    this.fitToScreen(this.initialFit);   // 【変更 0.921】右の表示は ⚙ の「最初の倍率」(shell/preview-strategies が入れる)。サムネイルは全体
    // 【追加 0.921】前の図面の倍率を引き継ぐときは、全体から同じ割合だけ拡大縮小する (中心は図面の中央)。1 回だけ (シートを替えたら全体)
    // 【修正 0.924】割合は zoomAt と同じ範囲 (ZOOM_MIN_REL〜ZOOM_MAX_REL) に収めてから掛ける。0.923 までは 0.01〜10000 に収めたので、
    // 全体の 4000 倍を超える倍率 (大きな座標の図面の 100% など) を引き継ぐと zoomAt に断られ、全体のままだった (921-04)
    if (this.initialRel && this.initialRel !== 1 && Number.isFinite(this.initialRel)) { const k = this._clampRel(this.initialRel); this.initialRel = 1; this.zoomBy(k); }
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.14371】塗りを先に、ほかを後に並べる (どちらも元の順のまま)。画像との上下は変えないので、画像の所で区切って並べ替える */
  static fillsUnder(seq: CadEntity[]): CadEntity[] {
    const out: CadEntity[] = [];
    let fills: CadEntity[] = [], rest: CadEntity[] = [];
    const flush = () => { for (const e of fills) out.push(e); for (const e of rest) out.push(e); fills = []; rest = []; };
    for (const e of seq) {
      if (e.properties().rasterIdx !== undefined) { flush(); out.push(e); }
      else (e instanceof CadHatch && e.hType === CadHatch.HatchType.SOLID ? fills : rest).push(e);
    }
    flush();
    return out;
  }
  /* 【追加 0.1182】色 (#rrggbb・#rgb) に不透明度を付ける。1 以上・読めない色はそのまま */
  static withAlpha(c: string, a: number) {
    if (!(a >= 0 && a < 1)) return c;
    let h = /^#([0-9a-f]{6})$/i.exec(c)?.[1];
    if (!h) { const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c); if (m) h = m[1] + m[1] + m[2] + m[2] + m[3] + m[3]; }
    if (!h) return c;
    const n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + (Math.round(a * 1000) / 1000) + ')';
  }
  /* 【追加 0.1179】ビューポートの窓で切る (多角形のビューポートは境界の多角形、ほかは四角)。画面と印刷で同じものを使う */
  static clipViewport(ctx: { beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; closePath(): void; rect(x: number, y: number, w: number, h: number): void; clip(): void }, r: { toScreen(x: number, y: number): number[] }, vpc: { rect: { minX: number; minY: number; maxX: number; maxY: number }; poly?: Point2D[] | null }) {
    ctx.beginPath();
    if (vpc.poly && vpc.poly.length >= 3) {
      vpc.poly.forEach((q, i) => { const p = r.toScreen(q.x, q.y); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.closePath();
    } else {
      const rc = vpc.rect, c1 = r.toScreen(rc.minX, rc.minY), c2 = r.toScreen(rc.maxX, rc.maxY);
      ctx.rect(Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]), Math.abs(c2[0] - c1[0]), Math.abs(c2[1] - c1[1]));
    }
    ctx.clip();
  }
  // 描く図形が 1 つでもあるか (レイヤの図形・ビューポートの中身)
  // 【追加 0.133】いま組み上げたキャッシュに、実際に見える図形があるか。
  // 用紙空間の図形は 1 つでもあれば見える。ビューポートの中身は
  // クリップ矩形の外に落ちるものが多いので、矩形と重なるものを探す。
  // 1 つ見つかった時点で打ち切るので、まともな図面ではほぼ即座に返る。
  //
  // 外接矩形が 1 点に潰れている図形は数えない。実データ
  // (architectural_example-imperial.dwg) では、窓の中に入るのが
  // 「幅も高さも 0 の CadDimension」14 個だけで、画面には何も出ないのに
  // 「重なるものがある」と数えてしまい、この逃がしが働かなかった。
  _hasVisibleContent() {
    // ビューポートの枠線は数えない。枠線だけが残る用紙 (特に印刷しないレイヤの枠は描かれない) は、モデル空間を出す
    for (const ln in this._byLayerCache)
      if (this._byLayerCache[ln].some((e: CadEntity) => !(e instanceof CadPolyline && e.vpBorder))) return true;
    for (const vpc of this._viewportClips || []) {
      const r = vpc.rect;
      if (!r) continue;
      for (const ln in vpc.layerCache) {
        for (const e of vpc.layerCache[ln]) {
          const b = e.bounds();
          if (!b) continue;
          if (!(b.maxX > b.minX || b.maxY > b.minY)) continue; // 1 点に潰れている
          if (b.maxX >= r.minX && b.minX <= r.maxX &&
            b.maxY >= r.minY && b.minY <= r.maxY) return true;
        }
      }
    }
    return false;
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.977】図面 (モデル・ブロック・用紙) に WIPEOUT があるか */
  static hasWipeout(doc: CadDocument) {
    // 図形の並びに WIPEOUT が 1 つでもあるか
    const has = (list: CadEntity[] | undefined | null) => !!list && list.some(e => e instanceof CadWipeout);
    if (has(doc.entities())) return true;
    const blocks = doc.blocks() || {};
    for (const k in blocks) if (has(blocks[k].entities())) return true;
    for (const l of doc.paperLayouts() || []) if (has(l.entities())) return true;
    return false;
  }
  // -------------------------------------------------------------------------------------------------
  /* レイヤーパネル用: 実際に図形を持つレイヤーの一覧と件数 */
  layerInfo() {
    if (!this.doc) return [];
    const map = new Map();
    const add = (cache: LayerCache) => {   // レイヤごとの図形の並びを、1 つの表に足し合わせる
      for (const ln in cache) {
        const l = this.doc.layer(ln);
        let e = map.get(ln);
        if (!e) {
          // 【変更 0.953】「印刷しない」レイヤ (DEFPOINTS など) は画面にも描かないので、レイヤの一覧でも「表示していない」とする。
          // 0.952 までは一覧では表示中 (チェックあり) と出るのに何も描かず、チェックを切り替えても変わらなかった (0.952 のレビュー V-2)。
          // 一覧でそのレイヤにチェックを入れたときだけ描く (setLayerVisible)。「全て表示」「反転」では変えない
          e = { name: ln, count: 0, color: l.color, visible: l.visible !== false && l.plottable !== false, plottable: l.plottable !== false };
          map.set(ln, e);
        }
        e.count += cache[ln].length;
      }
    };
    add(this._byLayerCache || {});
    for (const vpc of (this._viewportClips || [])) add(vpc.layerCache);
    // 【追加 0.977】SXF の部分図・作図部品を置いたレイヤ (中身は別のレイヤ)。隠した配置のレイヤは中身も隠すので、一覧に出して表示を戻せるようにする。
    // 0.974〜0.976 は一覧に無く、非表示のレイヤに置いた部分図を出す手立てが無かった。件数は置いた中身の数
    if (this._ownerCount) for (const [ln, n] of this._ownerCount) {
      if (map.has(ln)) continue;
      const l = this.doc.layer(ln);
      map.set(ln, { name: ln, count: n, color: l.color, visible: l.visible !== false && l.plottable !== false, plottable: l.plottable !== false, owner: true });
    }
    return Array.from(map.values()).sort((a, b) => LAYER_ORDER.compare(a.name, b.name));   // 【変更 0.4541】localeCompare をやめた (同じ並び)
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.131】実際に描く対象として仕分けられた図形の数。
  // doc.entities() は部分図・ブロックを展開する前の数で、SXF では「2」の
  // ような実感と合わない値になるため、レイヤ別キャッシュ側を数える。
  // これが 0 なら、解析は成功していても画面には何も出ない。
  drawableCount() {
    let n = 0;
    for (const info of this.layerInfo()) if (info.plottable && !info.owner) n += info.count;   // 【変更 0.953】描かないレイヤ (印刷しないレイヤ) は数えない (V-2)。【変更 0.977】配置のレイヤは中身と重なるので数えない
    return n;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.132】シート(用紙レイアウト)の切り替え。
  // 1 つのファイルに複数のシートが入っていることがあり、0.131 までは
  // その中の 1 枚しか見ることができなかった。
  _layoutCount() {
    return (this.doc && this.doc.paperLayouts()) ? this.doc.paperLayouts().length : 0;
  }
  sheetCount() {   // 見られる紙の数 (レイアウトと「モデル」)
    return this._layoutCount() + (this._modelExtra ? 1 : 0);   // 【変更 0.953】最後に「モデル」(V-3)
  }
  sheetIndex() {   // 今の紙の番号
    if (this._modelExtra && this._sheetIndex === -1) return this._layoutCount();
    return (typeof this._sheetIndex === 'number') ? this._sheetIndex : 0;
  }
  // 選択肢に出す文字。「番号 / 総数」は従来の表示と同じ形にしておき、
  // 名前が分かるとき(DXF は LAYOUT に名前が付いている)だけ後ろに添える。
  sheetLabel(i: number) {
    const base = (i + 1) + ' / ' + this.sheetCount();
    if (this._modelExtra && i === this._layoutCount()) return base + '  モデル';
    let nm = '';
    try {
      const L = this.doc.paperLayouts()[i];
      if (L && typeof L.name === 'function') nm = L.name() || '';
    } catch {}
    return nm ? (base + '  ' + nm) : base;
  }
  setSheet(i: number) {   // i 番目の紙に替える
    if (!this.doc) return;
    if (!(i >= 0 && i < this.sheetCount()) || i === this.sheetIndex()) return;
    if (this._modelExtra && i === this._layoutCount()) { this.render(this.doc, -1); return; }
    // シートごとに用紙の大きさも図形の広がりも違うので、切り替えたら
    // 全体が見える倍率へ合わせ直す (render() の末尾が fitToScreen する)。
    // TIFF のページ送りが拡大率を維持するのとは意図的に違えている。
    // あちらは同じ図面の別ページを見比べる用途だが、シートは別の図面なので。
    this.render(this.doc, i);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.3343】色・線種の一覧と絞り (レイヤの欄の「色」「線種」)。描く対象の図形 (レイヤ別の仕分け) を数える
  styleInfo(kind: StyleKind): StyleInfo[] {
    if (!this.doc || !this.styleFilter) return [];
    const caches = [this._byLayerCache || {}, ...(this._viewportClips || []).map((v: { layerCache: LayerCache }) => v.layerCache)];
    return this.styleFilter.infos(kind, caches);
  }
  setStyleVisible(kind: StyleKind, key: string, on: boolean) {   // 色・線種・太さなどの 1 つを出す・隠す
    if (!this.styleFilter) return;
    this.styleFilter.setVisible(kind, key, on);
    this._queueDraw();
  }
  setAllStyles(kind: StyleKind, on: boolean, onlyKey?: string) {   // すべてを出す・隠す (onlyKey があればそれだけを出す)
    if (!this.styleFilter) return;
    this.styleFilter.setAll(kind, this.styleInfo(kind), on, onlyKey);
    this._queueDraw();
  }
  invertStyles(kind: StyleKind) {   // 出す・隠すを逆にする
    if (!this.styleFilter) return;
    this.styleFilter.invert(kind, this.styleInfo(kind));
    this._queueDraw();
  }
  // -------------------------------------------------------------------------------------------------
  setLayerVisible(name: string, visible: boolean) {
    if (!this.doc) return;
    const l = this.doc.ensureLayer(name);
    l.visible = !!visible;
    if (visible) l.plottable = true;   // 【追加 0.953】印刷しないレイヤも、選んで入れたときは描く (V-2)
    this._queueDraw();
  }
  // -------------------------------------------------------------------------------------------------
  setAllLayersVisible(visible: boolean, exceptName?: string) {
    if (!this.doc) return;
    for (const info of this.layerInfo()) {
      if (info.name === exceptName) { this.setLayerVisible(info.name, true); continue; }
      if (!info.plottable) continue;   // 【追加 0.953】印刷しないレイヤは、まとめての操作では変えない (V-2)
      this.doc.ensureLayer(info.name).visible = !!visible;
    }
    this._queueDraw();
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 v0.89】縦横フィット / 横フィット / 縦フィット / 任意倍率 を
  // ツールパレットから呼べるようにした。mode: 'both'|'width'|'height'
  fitToScreen(mode = 'both', smart = false) {   // 【変更 0.2121】smart = 重い図面は区切って描く (refitInsets から)
    if (!this.doc) return;
    // サムネイルの論理サイズは 実画素 ÷ (dpr × スーパーサンプル倍率)
    // 【変更 0.213】回しているときは、回す前の仮の画面に合わせる (_vsize)。
    // 「幅」「高さ」は実際の画面の向きで言うので、90・270 度では入れ替える。
    const { w, h } = this._vsize();
    this.fitMode = (mode === 'width' || mode === 'height') ? mode : 'both';   // 【追加 0.921】枠の大きさが変わったときに同じ方で合わせ直す
    if (this.rot % 180) mode = (mode === 'width') ? 'height' : (mode === 'height') ? 'width' : mode;
    // 【変更 0.902】倍率と中心の計算は _fitFor に切り出した (枠の大きさが変わったときにも使う)
    // 【変更 0.978】上下に浮かぶ部品 (操作盤など) に覆われた高さを除いた範囲に合わせる (表題欄が操作盤の裏に隠れないように)
    const ins = this._fitInsets();
    this._lastIns = ins;
    const fit = this._fitFor({ w, h: h - ins.top - ins.bottom });
    if (!fit) return;
    const { sx, sy, cx, cy } = fit;
    let sc;
    if (mode === 'width') sc = sx;
    else if (mode === 'height') sc = sy;
    else sc = Math.min(sx, sy);
    if (!Number.isFinite(sc) || sc <= 0) sc = 1;
    this.view.scale = sc;
    // 縦横フィット時のスケールを線幅の基準として覚えておく
    this.fitScale = Math.min(sx, sy);
    this.view.tx = w / 2 - cx * this.view.scale;
    this.view.ty = ins.top + (h - ins.top - ins.bottom) / 2 + cy * this.view.scale;
    if (smart && this._lastFullMs > 0) this._drawSmart(); else this.draw();
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1170】図面に並べて描かれた図枠 (formats/cad/cad-frames)。今のシートの図形から 1 度だけ探す。2 つ未満なら空
  frames(): FrameBox[] {
    const cache = this._byLayerCache;
    if (!cache || !this.doc) return [];
    if (this._framesFor === cache && this._frames) return this._frames;
    this._framesFor = cache;
    this._frames = [];
    try {
      let n = 0;
      for (const ln in cache) n += cache[ln].length;
      const b = this._viewBounds || this.doc.effectiveBounds();
      if (n <= CAD_FRAME_ENTS && b && isFinite(b.minX) && isFinite(b.maxX)) {
        const all = { *[Symbol.iterator]() { for (const ln in cache) yield* cache[ln] as CadEntity[]; } };
        this._frames = findFrames(all, [b.minX, b.minY, b.maxX, b.maxY]);
      }
    } catch (e) { console.debug('図枠を探せない', e); }
    return this._frames;
  }
  // 【追加 0.1170】図面の矩形 b (図面の座標) が画面に収まるように合わせる (fitToScreen と同じ余白・覆う部品の高さを除く)
  fitRect(b: FrameBox) {
    if (!this.doc) return;
    const { w, h } = this._vsize();
    const ins = this._fitInsets();
    const bw = Math.max(1e-9, b[2] - b[0]), bh = Math.max(1e-9, b[3] - b[1]);
    const sc = Math.min(w * 0.96 / bw, (h - ins.top - ins.bottom) * 0.96 / bh);
    if (!Number.isFinite(sc) || sc <= 0) return;
    this.view.scale = sc;
    this.view.tx = w / 2 - (b[0] + b[2]) / 2 * sc;
    this.view.ty = ins.top + (h - ins.top - ins.bottom) / 2 + (b[1] + b[3]) / 2 * sc;
    this._queueFrame();
  }
  // -------------------------------------------------------------------------------------------------
  // 画面中心を保ったまま倍率を変える(ツールパレットの ＋/− 用)
  zoomBy(factor: number) {
    if (!this.doc) return;
    const { w, h } = this._csize();
    this.zoomAt(w / 2, h / 2, factor);
  }
  // -------------------------------------------------------------------------------------------------
  // sx, sy は実際の画面の点。【変更 0.213】回しているときは仮の画面の点に直す
  zoomAt(sx: number, sy: number, factor: number) {
    [sx, sy] = this._toVirtual(sx, sy);
    const next = this.view.scale * factor;
    // 極端な倍率で NaN / 描画不能にならないよう制限する
    // 【変更 0.924】範囲を CadRenderer.ZOOM_MIN_REL・ZOOM_MAX_REL にまとめた (引き継ぎ・100% と同じ範囲にするため)。わずかな誤差は許す
    if (next < this.fitScale * CadRenderer.ZOOM_MIN_REL * (1 - 1e-9) || next > this.fitScale * CadRenderer.ZOOM_MAX_REL * (1 + 1e-9)) return;
    const [wx, wy] = this._screenToWorld(sx, sy);
    this.view.scale = next;
    this.view.tx = sx - wx * this.view.scale;
    this.view.ty = sy + wy * this.view.scale;
    this._queueDraw();
  }
  // -------------------------------------------------------------------------------------------------
  // 1:1 (図面 1mm = 画面 1px 相当) に戻す
  // 【追加 0.924】全体に対する割合 rel を、拡大縮小できる範囲に収める
  _clampRel(rel: number) {
    return Math.max(CadRenderer.ZOOM_MIN_REL, Math.min(CadRenderer.ZOOM_MAX_REL, rel));
  }
  zoomActualSize() {   // 実際の大きさで表示する (画面の真ん中は動かさない)
    if (!this.doc) return;
    const { w, h } = this._vsize();
    const [wx, wy] = this._screenToWorld(w / 2, h / 2);
    // 【修正 0.924】1:1 が拡大縮小できる範囲 (全体の 0.02〜4000 倍) の外なら、範囲の端にする。0.923 までは範囲の外にも出られ、
    // その倍率を次の図面へ引き継ぐと断られた (921-04)。全体の倍率が分からないときは今までどおり 1
    this.view.scale = this.fitScale > 0 && Number.isFinite(this.fitScale) ? this.fitScale * this._clampRel(1 / this.fitScale) : 1;
    this.view.tx = w / 2 - wx;
    this.view.ty = h / 2 + wy;
    this._queueDraw();
  }
  // -------------------------------------------------------------------------------------------------
  setTheme(theme: string) {
    this.theme = theme;
    this._queueDraw();
  }
  // 【追加 0.904】描き直しの予約を 1 コマに 1 つにまとめる (0.877 のレビューの P4)。0.902 までは移動・拡大縮小・レイヤーの切り替えの
  // たびに requestAnimationFrame を新しく積んだので、1 コマの間に入力が 5 回届くと、全部の図形を 5 回描いた (30 万図形で 1 回 0.65 秒以上)。
  // 予約が済んでいれば積まない。描くのは次のコマで、そのときの位置・倍率で 1 回だけ
  _queueDraw() {
    this._contentVer = (this._contentVer || 0) + 1;   // 【追加 0.1169】中身 (レイヤの表示など) が変わったかもしれない
    this._queueFrame();
  }
  // 【追加 0.1169】重ねて描く印 (選んだ地物・測る印) だけが変わったとき。重い図面では、描き終えた絵の上に印だけを描き直す
  _queueOverlay() { this._queueFrame(); }
  _queueFrame() {   // 次のコマで 1 度だけ描く
    if (this._drawQueued || this._hold) return;
    this._drawQueued = true;
    requestAnimationFrame(() => {
      this._drawQueued = false;
      if (this.canvas) this._drawSmart();
    });
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1169】重い図面の描き方。考え方は ezpzfile-cad (MIT) の src/cad/draw2d.ts (動かす間は描いた絵をずらして見せ、
  // 時間で区切って描く) に従い、コードは自前で書いた。
  //   ・描くのに CAD_PROGRESSIVE_MS より長くかかった図面だけ。軽い図面・縮小画像・印刷は今までどおり 1 回で描く。
  //   ・動かす・拡大縮小する間は、最後に描き終えた絵 (_snap) を新しい位置・倍率にずらして見せ、裏の画面 (_work) に
  //     1 コマ CAD_SLICE_MS ずつ描く。描き終えたら写す。途中でまた動かしたら、描きかけを捨てて描き直す。
  //   ・描き終えた絵は、1 回で描いたものと画素まで同じ (同じ手順を裏の画面に描いて、そのまま写す)。
  _viewKey() {
    const v = this.view;
    return v.scale + ',' + v.tx + ',' + v.ty + ',' + this.rot + ',' + this.canvas.width + ',' + this.canvas.height + ',' + (window.devicePixelRatio || 1) + ',' + this.theme + ',' + this.bgColor() + ',' + this._sheetIndex + ',' + (this._contentVer || 0);
  }
  _devMatrix(k: number) {
    // 世界の点 (0,0)・(1,0)・(0,1) の装置の画素の位置
    const c = this._csize(), m = this._rotMatrix(k, c.w, c.h);
    // 世界の点 (x, y) を装置の画素の位置にする (表示の倍率・ずらし、そのあと回転の行列)
    const f = (x: number, y: number) => { const u = x * this.view.scale + this.view.tx, v = -y * this.view.scale + this.view.ty; return [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]]; };
    return [f(0, 0), f(1, 0), f(0, 1)];
  }
  /* 【追加 0.2081】描く図形の数 (レイヤごとの並びとビューポートの中の並びの合計) */
  _entityCount() {
    let n = 0;
    const add = (cache: LayerCache | null | undefined) => { if (cache) for (const ln in cache) n += cache[ln].length; };   // 図形の数を足す
    add(this._byLayerCache);
    for (const vpc of this._viewportClips || []) add(vpc.layerCache);
    return n;
  }
  /* 【追加 0.4321】最初の絵を区切って描くほど重いか。図形の数 + 折れ線の頂点の数 ÷ CAD_VERTEX_WEIGHT が CAD_FIRST_SLICE_ENTS 以上なら重い。
   *  0.4171 までは図形の数 (10 万) だけで決め、頂点の多い折れ線の図面 (DM の 1 万図形・48 万頂点) や数万図形の図面は最初の 1 回を
   *  止めずに描き、0.1〜0.5 秒画面が止まった。重いと分かったらそこで数えるのをやめる */
  _heavyFirst() {
    // 【変更 0.4661】ビューポートの窓の外で写さなかった図形 (0.4641 の R1) も数える (R2)。省くと数が減って区切らずに描くようになり、
    //   building.dwg (4.3 万 → 1.6 万図形、文字とハッチングが多い) は区切って描いていた最初の絵 (止まりの最長 0.12〜0.16 秒) を 1 回で
    //   描き、0.28〜0.36 秒止まった。数えるのは 0.4612 までと同じ形 (写していた数) にそろえる
    const n = this._entityCount() + Math.round(this._culledWeight || 0);
    if (n >= CAD_FIRST_SLICE_ENTS) return true;
    let w = n * CAD_VERTEX_WEIGHT;
    const lim = CAD_FIRST_SLICE_ENTS * CAD_VERTEX_WEIGHT;
    const add = (cache: LayerCache | null | undefined) => {   // 頂点の数を足す (上限に届いたら真)
      if (cache) for (const ln in cache) for (const e of cache[ln]) {
        const v = (e as CadPolyline).verticesArr;
        if (v) { w += v.length; if (w >= lim) return true; }
      }
      return false;
    };
    if (add(this._byLayerCache)) return true;
    for (const vpc of this._viewportClips || []) if (add(vpc.layerCache)) return true;
    return false;
  }
  _drawSmart(first = false) {   // 【変更 0.2081】first = 開いて最初の絵 (描いた所までを見せる・1 コマを長めに)
    if (this.isThumbnail || (this as any)._printing || !(this._lastFullMs >= CAD_PROGRESSIVE_MS) || typeof document === 'undefined') { this.draw(); return; }
    const key = this._viewKey();
    if (this._job && this._job.key === key) return;   // 同じ絵を描いている途中
    const vis = this.ctx;
    if (this._snap && this._snapKey === key && !this._job) { this._blit(this._snap); this._overlays(); return; }   // 印だけ描き直す
    // 前の絵をずらして見せる
    const dpr = window.devicePixelRatio || 1;
    vis.setTransform(1, 0, 0, 1, 0, 0);
    vis.fillStyle = this.bgColor();
    vis.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (this._snap && this._snapPts) {
      const [P0, P1, P2] = this._snapPts, [Q0, Q1, Q2] = this._devMatrix(dpr);
      const a = P1[0] - P0[0], b = P1[1] - P0[1], c = P2[0] - P0[0], d = P2[1] - P0[1], det = a * d - b * c;
      if (det) {
        const A = Q1[0] - Q0[0], B = Q1[1] - Q0[1], C = Q2[0] - Q0[0], D = Q2[1] - Q0[1];
        // 新 = L2 · L1⁻¹ · (旧 - P0) + Q0
        const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
        const m0 = A * ia + C * ib, m1 = B * ia + D * ib, m2 = A * ic + C * id, m3 = B * ic + D * id;
        vis.setTransform(m0, m1, m2, m3, Q0[0] - (m0 * P0[0] + m2 * P0[1]), Q0[1] - (m1 * P0[0] + m3 * P0[1]));
        vis.drawImage(this._snap, 0, 0);
        vis.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
    this._overlays();
    // 裏の画面に描き始める
    if (!this._work) this._work = document.createElement('canvas');
    const work = this._work;
    if (work.width !== this.canvas.width) work.width = this.canvas.width;
    if (work.height !== this.canvas.height) work.height = this.canvas.height;
    const wctx = work.getContext('2d') as CanvasRenderingContext2D;
    // 【修正 0.2121】ctx の状態を初めに戻す (save の段・clip も消す)。描きかけの絵を捨てると、ビューポートの輪 (_frameGen) の
    //   save と clip の後で止まったまま残り、次の絵がその clip の外 (塗り直し・用紙の枠・図形の大部分) を描けず、前の位置の絵が
    //   残った (PC の Edge で 3D の DWG を開くと、ページの帯が出た後の合わせ直しで 23 px ずれたまま。0.1169 から、ビューポートの
    //   ある重い図面を描いている途中で動かしても起き得た)。setTransform では clip は消えない
    if (typeof wctx.reset === 'function') wctx.reset(); else { work.width = 0; work.width = this.canvas.width; }
    wctx.setTransform(1, 0, 0, 1, 0, 0);
    wctx.setLineDash([]);
    const job = { key, gen: this._frameGen(false), ctx: wctx, pts: this._devMatrix(dpr), saved: null as any[] | null, first: first || !this._snap };   // 前の絵が無ければ (最初の絵を描き終える前に描き直したときも) 描いた所までを見せる
    this._job = job;
    // 区切って描く 1 回分。前に止めた所から描き、持ち時間を使い切ったら次の画面の更新まで待つ
    const step = () => {
      if (this._job !== job || !this.canvas) return;
      const keep = this.ctx;
      this.ctx = job.ctx;
      if (job.saved) [this._dashLastPoint, this._dashLastLineType, this._dashPhaseOffset, this._cullRect] = job.saved;
      this._lastLineWidth = undefined; this._lastColor = undefined; this._lastDashKey = undefined;   // 裏の画面の状態をもう一度入れ直す
      this._sliceDeadline = performance.now() + (job.first ? CAD_FIRST_SLICE_MS : CAD_SLICE_MS);
      let done = false;
      try { done = !!job.gen.next().done; } catch (e) { console.warn('図面を区切って描けない', e); done = true; }
      finally {
        this._sliceDeadline = Infinity;
        job.saved = [this._dashLastPoint, this._dashLastLineType, this._dashPhaseOffset, this._cullRect];
        this.ctx = keep;
        this._lastLineWidth = undefined; this._lastColor = undefined; this._lastDashKey = undefined;
      }
      if (!done) {
        // 【追加 0.2081】最初の絵は、描いた所までを見せていく (前の絵が無いので)。次のコマを待たずに続ける (コマを待つと 40 ms ごとに
        //   最大 16 ms 空き、描き終えるのが 2〜3 割遅れた。setTimeout の間にブラウザは画面を描き、押したキーなども受ける)
        if (job.first) { this._blit(work); this._overlays(); setTimeout(step, 0); return; }
        requestAnimationFrame(step); return;
      }
      this._job = null;
      // 描き終えた: 裏の画面を写し、その絵を次にずらして見せる絵にする (2 枚を入れ替える)
      this._blit(work);
      this._work = this._snap || null;
      this._snap = work;
      this._snapKey = key;
      this._snapPts = job.pts;
      this._overlays();
    };
    requestAnimationFrame(step);
  }
  /* 【追加 0.2121】縮小画像を 1 回 CAD_SLICE_MS ずつ描き、間に setTimeout 0 で本体を空ける (一覧の縮小画像で画面を止めない)。
   *  0.2120 までは 1 枚を止めずに描き、PC の Edge で 3D の DWG の 1 枚に 1.1〜1.9 秒、画面が止まった (43 回目のレビュー)。
   *  手順は主表示の区切って描く絵 (0.1169) と同じ _frameGen で、描き終えた絵は 1 回で描いたものと画素まで同じ。
   *  alive が偽になったら (一覧が作り直された・同じタイルをまた描き始めた) やめて false を返す */
  async finishThumb(alive: () => boolean): Promise<boolean> {
    const g = this._thumbGen;
    this._thumbGen = null;
    if (!g) return true;
    for (;;) {
      this._sliceDeadline = performance.now() + CAD_SLICE_MS;
      let done = false;
      try { done = !!g.next().done; } finally { this._sliceDeadline = Infinity; }
      if (done) return true;
      await yieldToMain();
      if (!alive() || !this.doc) return false;
    }
  }
  _blit(src: HTMLCanvasElement) {   // 裏で描いた絵を画面へ写す
    const vis = this.ctx;
    vis.setTransform(1, 0, 0, 1, 0, 0);
    vis.drawImage(src, 0, 0);
  }
  // 重ねて描く印は、図形と同じ変換 (回転・装置の画素) で描く
  _overlays() {
    if (this.isThumbnail || (!this.overlay && !this.toolOverlay)) return;
    const c = this._csize();
    this.ctx.save();
    this.ctx.setTransform(...this._rotMatrix(window.devicePixelRatio || 1, c.w, c.h));
    if (this.overlay) { try { this.overlay(this.ctx, this); } catch (e) { console.debug('重ね描きに失敗', e); } }
    if (this.toolOverlay) { try { this.toolOverlay(this.ctx, this); } catch (e) { console.debug('測る・探すの印を描けない', e); } }
    this.ctx.restore();
  }
  // -------------------------------------------------------------------------------------------------
  // 【新設 0.114】文字の最小描画サイズ
  //
  // 文字は本来「文字高 × 表示倍率」で描く。ただし小さくなりすぎると
  // 潰れて読めないので、下限を設けていた (4px)。
  // 主表示ではこの下限に当たることはほとんど無い (実データで 0 件) が、
  // サムネイルは倍率が小さいので、小さな文字だけが下限まで
  // 引き上げられ、図面に対して不釣り合いに大きくなる。
  // 実測 (heimenzu.dxf、A3 相当を 333px のサムネイルに描画):
  //   本来 2.4px の注記が 4px に底上げされ、45 文字のうち 18% が該当。
  //   見た目では注記が図面からはみ出し、重なって読めなくなっていた。
  //   主表示を同じ大きさに縮小した画像と並べると一目で分かる。
  // サムネイルは 166px 程度で表示するもので、そもそも読ませる場所では
  // ない。読みやすさより「主表示と同じ形」を優先し、下限をほぼ外す
  // (0 にすると fillText が不定になるので、極小値だけ残す)。
  //
  // 主表示側の下限は、呼び出し元ごとに元々違う値を使っていた
  // (通常の文字 4px / 文字高を持つ寸法値 1px / 文字高が無い寸法値 8px)。
  // ここを一律にすると主表示の見た目が変わってしまうので
  // (実際、一度 1px を 4px にしてしまい、SFC 2 件で主表示の画素が
  //  変わったのを回帰試験が検出した)、元の値を base として受け取り、
  // 変えるのはサムネイルのときだけにする。
  _minFontPx(base: number) {
    // 【変更 0.209】印刷では画面の最小の大きさ (画素) を使わない (紙では 0.8〜1.6 mm の下限になっていた)
    return (this.isThumbnail || (this as any)._printing) ? 0.05 : base;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.14701】文字の画面での最小の大きさ (画素)。読めるように 4 画素まで大きくするが、SXF で本来の大きさが 2 画素に満たない
   *  字は大きくしない (縮小した部分図の 0.4 mm の字が 10 倍ほどに膨らみ、重なって図を隠す) */
  _textMinPx(truePx: number) { return this.doc?._sxfCheck && truePx < SXF_TRUE_TEXT_PX ? 0.05 : this._minFontPx(4); }
  // -------------------------------------------------------------------------------------------------
  _resizeCanvas() {
    if (this.isThumbnail) return;
    const dpr = window.devicePixelRatio || 1;
    const cssW = this.canvas.clientWidth || 1000;
    const cssH = this.canvas.clientHeight || 700;
    const pxW = Math.max(1, Math.round(cssW * dpr));
    const pxH = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== pxW) this.canvas.width = pxW;
    if (this.canvas.height !== pxH) this.canvas.height = pxH;
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.12182】f の間は描かず、終わって次のタスクで 1 回だけ描く (preview-strategies が開くときに使う)。0.12181 までは render がすぐ全部を描き、
   * その後に参照図面のボタン・ページの帯などが出て覆う高さが変わるので、次のコマで全部を描き直していた (ボタンや帯の出る図面はどれも 2 回。
   * 3.8 万図形で 0.3 秒、6.2 万文字の測量データで約 1.1 秒)。ボタンは showPreview が同じタスクの最後に出すので、次のタスクまで待つ。
   * 最後の絵は同じ (refitInsets で合わせ直した位置に、同じ手順で描く)
   */
  drawAfter(f: () => void) {
    this._hold = true;
    try { f(); } catch (e) { this._hold = false; throw e; }
    setTimeout(() => {
      if (!this.canvas || !this.doc) return;   // もう別のファイルに移った
      try { this.refitInsets(); } finally { this._hold = false; }
      this.draw();
    }, 0);
  }
  draw() {   // 図面を描く (小さな図面はすぐ、重い図面は区切って)
    if (!this.doc || !this.ctx || this._hold) return;
    // 【追加 0.2121】縮小画像を区切って描くときは、手順 (_frameGen) を作るだけ。描くのは finishThumb
    if (this.isThumbnail && this.thumbSliced) { this._thumbGen = this._frameGen(false); return; }
    // 【追加 0.2081】図形のとても多い図面 (CAD_FIRST_SLICE_ENTS 以上。【変更 0.4321】頂点も数える _heavyFirst) は、開いて最初に描く絵から区切って描く (41 回目のレビュー、速さ)。
    //   0.2030 までは最初の 1 回は止めずに描き (かかった時間で重さを知るため)、40 万図形で 0.5〜1.8 秒、画面が止まった (待ちの表示も動かず、
    //   ほかのファイルを押しても受け付けない)。図形の数で重いと分かるので、最初から _drawSmart で 1 コマ CAD_FIRST_SLICE_MS ずつ描き、
    //   描いた所までを見せていく。描き終えた絵は 1 回で描いたものと画素まで同じ。縮小画像・印刷と、2 回目からの draw() は今までどおり
    if (this._lastFullMs === 0 && !this._job && !this.isThumbnail && !(this as unknown as { _printing?: boolean })._printing && typeof document !== 'undefined' && this._heavyFirst()) {   // 【変更 0.4321】頂点の数も見る
      this._lastFullMs = CAD_PROGRESSIVE_MS;   // 重い図面として扱う (動かす間も区切って描く)
      this._drawSmart(true);
      return;
    }
    // 【変更 0.1169】手順は _frameGen (区切って描くときと同じ)。ここでは止めずに描き、かかった時間を控える
    if (this._job) this._job = null;   // 区切って描いている途中なら捨てる (この絵の方が新しい)
    const t0 = performance.now();
    this._sliceDeadline = Infinity;
    const g = this._frameGen(true);
    while (!g.next().done) { /* 止めない */ }
    if (!this.isThumbnail && !(this as any)._printing) {
      this._lastFullMs = performance.now() - t0;
      // 重い図面は、この絵を次に動かすときにずらして見せる絵として控える
      if (this._lastFullMs >= CAD_PROGRESSIVE_MS && typeof document !== 'undefined' && this.canvas.width > 0 && this.canvas.height > 0) {
        try {
          const snap = this._snap || document.createElement('canvas');
          if (snap.width !== this.canvas.width) snap.width = this.canvas.width;
          if (snap.height !== this.canvas.height) snap.height = this.canvas.height;
          const sc = snap.getContext('2d') as CanvasRenderingContext2D;
          sc.setTransform(1, 0, 0, 1, 0, 0);
          sc.drawImage(this.canvas, 0, 0);
          this._snap = snap;
          this._snapKey = null;   // 印も一緒に写っているので、印だけの描き直しには使わない
          this._snapPts = this._devMatrix(window.devicePixelRatio || 1);
        } catch { this._snap = null; }
      }
    }
    // 【追加 0.947】図の上に重ねて描くもの (Shapefile で選んだ地物の強調。formats/geo/shapefile-view)
    if (this.overlay && !this.isThumbnail) {
      try { this.overlay(this.ctx, this); } catch (e) { console.debug('重ね描きに失敗', e); }
    }
    if (this.toolOverlay && !this.isThumbnail) {   // 【追加 0.1064】
      try { this.toolOverlay(this.ctx, this); } catch (e) { console.debug('測る・探すの印を描けない', e); }
    }
  }
  // 1 枚描く手順 (背景・変換・ビューポート・図形・選んだ印)。sync が false なら区切りごとに止まり、続きは次の暇に描く
  *_frameGen(sync: boolean): Generator<void, void, void> {
    if (!this.doc || !this.ctx) return;
    const dpr = window.devicePixelRatio || 1;
    // 【変更 0.105】サムネイルはスーパーサンプル倍率ぶんだけ変換行列を
    // 大きくする。論理座標系(=表示上の大きさ)は変わらないので、線の太さや
    // 文字サイズの見た目はそのままで、描画だけが高精細になる。
    const k = this.isThumbnail ? (dpr * this.superSample) : dpr;
    // 【変更 0.213】回しているときは、仮の画面 (w × h) に描いて実際の画面へ回して写す
    const c = this._csize();
    const { w, h } = this._vsize();
    this._lastVsize = { w, h };   // 【追加 0.216】_onResize の「前の大きさ」
    this.ctx.setTransform(...this._rotMatrix(k, c.w, c.h));
    // 【変更 0.115】サムネイルもテーマ(白/黒)に追随させる。
    // v0.89 以来サムネイルだけ白地固定だったため、黒や灰のテーマでは
    // 一覧のタイル(テーマ追随)の中に白い正方形が並ぶ状態だった。
    const bg = this.bgColor();
    this.ctx.fillStyle = bg;
    this.ctx.fillRect(0, 0, w, h);
    // 用紙サイズが判っている場合は用紙外形を薄く描いて図面範囲を示す
    // 【変更 0.135】用紙の実寸が分かるならその外形を描く。分からない
    // ときは 0.134 までと同じく表示範囲 (図形の外接矩形) を描く。
    const outline = this._sheetRect || this._viewBounds;
    if (!this.isThumbnail && outline) {
      const b = outline;
      const a = this.toScreen(b.minX, b.minY);
      const c = this.toScreen(b.maxX, b.maxY);
      this.ctx.save();
      this.ctx.setLineDash([]);
      this.ctx.lineWidth = 1;
      this.ctx.strokeStyle = (this.theme === 'white') ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.22)';
      this.ctx.strokeRect(Math.min(a[0], c[0]), Math.min(a[1], c[1]),
        Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]));
      this.ctx.restore();
    }
    // 【性能改善 0.104】画面の外にある図形は描かない(ビューポートカリング)。
    // 以前は倍率に関係なく毎フレーム全図形を描いていたため、5万図形の図面では
    // 1 フレーム約 143ms (7fps 相当) となり、拡大してのパンが引っかかっていた。
    // 拡大時は大半が画面外なので、ここが最も効く。
    // 取りこぼし防止に画面の 2 倍(上下左右に画面半分ずつ)を残す。文字は
    // 基準点しか境界に含まれないことがあるが、画面半分を超える文字は
    // 実在しないので、この余白で足りる。
    // 図面全体が可視範囲に収まっているとき(全体表示など)は 1 個も
    // 間引けないので、図形ごとの判定自体をやめる(全体表示での 7% の
    // 上乗せを避ける)。
    const cr = this._computeCullRect(w, h);
    this._cullRect = (cr && this._docFitsIn(cr)) ? null : cr;
    const diff = this.diffResult();   // 【追加 0.3345】重ねて比べているときは、図形を差の色で描き、元にだけある図形を後に重ねる
    // 毎フレームのループ計算をやめ、キャッシュを使う
    if (sync) this.renderEntitiesByLayer(this._byLayerCache, this._compositionScale);   // 【変更 0.1169】区切って描くときは途中で止まる形で
    else yield* this._renderGen(this._byLayerCache, this._compositionScale);
    // mathacad/renderer/svg/SvgRenderer.java がビューポートごとにclip-pathで
    // 切り抜いて描画する処理に相当。
    if (this._viewportClips?.length) {
      for (const vpc of this._viewportClips) {
        this.ctx.save();
        CadRenderer.clipViewport(this.ctx, this, vpc);   // 【変更 0.1179】多角形のビューポートは境界の多角形で切る
        if (sync) this.renderEntitiesByLayer(vpc.layerCache, vpc.compositionScale);
        else yield* this._renderGen(vpc.layerCache, vpc.compositionScale);
        this.ctx.restore();
      }
    }
    if (diff) {
      if (sync) this.renderEntitiesByLayer(diff.removed, this._compositionScale);
      else yield* this._renderGen(diff.removed, this._compositionScale);
    }
  }
  // 【追加 0.3345】重ねて比べる元があれば、今のシートの図形と比べた結果 (シートを替えて図形の仕分けが替わったら比べ直す)
  diffResult(): DiffResult | null {
    if (!this.diffRef || !this._byLayerCache || this.isThumbnail) return null;
    if (!this._diff || this._diff.of !== this._byLayerCache) {
      const cur = [this._byLayerCache, ...(this._viewportClips || []).map((v: { layerCache: LayerCache }) => v.layerCache)];
      this._diff = Object.assign(diffEntities(this.diffRef.caches, cur), { of: this._byLayerCache });
      if (this.onDiff) { try { this.onDiff(this._diff); } catch (e) { console.debug('重ね比べの知らせ', e); } }
    }
    return this._diff;
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/renderer/svg/SvgRenderer.java の renderEntitiesByLayer() 相当。
  // Javaは呼び出し毎にフラットなリストをレイヤーでグルーピングするが、キャンバスは
  // パン・ズーム毎に再描画されるため、あらかじめレイヤー別にグルーピング済みの
  // キャッシュ(_byLayerCache / ビューポート毎のlayerCache)を受け取る形に適応させている。
  // compositionScale: このキャッシュのエンティティが用紙合成で縮小された倍率
  // (線種パターンの長さ計算をエンティティ本体のスケールに合わせるために必要)。
  // 【追加 0.104】カリング用の可視範囲(世界座標)。画面の上下左右に
  // 画面半分ぶんの余白を足した矩形を返す。
  _computeCullRect(w: number, h: number) {
    try {
      const a = this._screenToWorld(0, 0);
      const b = this._screenToWorld(w, h);
      const minX = Math.min(a[0], b[0]),
        maxX = Math.max(a[0], b[0]);
      const minY = Math.min(a[1], b[1]),
        maxY = Math.max(a[1], b[1]);
      if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) return null;
      const px = (maxX - minX) * 0.5,
        py = (maxY - minY) * 0.5;
      return { minX: minX - px, minY: minY - py, maxX: maxX + px, maxY: maxY + py };
    } catch {
      return null;
    }
  }
  // 図面全体が矩形 r に収まっているか。図面の外接矩形は 1 回だけ求める。
  _docFitsIn(r: { minX: number; minY: number; maxX: number; maxY: number }) {
    let b = this._docBB;
    if (b === undefined) {
      try {
        b = this.doc ? this.doc.effectiveBounds() : null;
      } catch {
        b = null;
      }
      if (b && (!isFinite(b.minX) || !isFinite(b.minY) || !isFinite(b.maxX) || !isFinite(b.maxY))) b = null;
      this._docBB = b;
    }
    if (!b) return false;
    return b.minX >= r.minX && b.maxX <= r.maxX && b.minY >= r.minY && b.maxY <= r.maxY;
  }
  // 図形の外接矩形。毎フレーム計算し直すと(頂点数の多いポリライン等で)
  // かえって重くなるので、図形ごとに 1 回だけ求めて持たせる。
  static entityBounds(ent: CadEntity & { __bb?: Bounds2D | null }) {   // __bb: 外接矩形の控え
    let b = ent.__bb;
    if (b === undefined) {
      try {
        b = ent.bounds ? ent.bounds() : null;
      } catch {
        b = null;
      }
      if (b && (!Number.isFinite(b.minX) || !Number.isFinite(b.minY) || !Number.isFinite(b.maxX) || !Number.isFinite(b.maxY))) b = null;
      ent.__bb = b;
    }
    return b;
  }
  // 【追加 0.953】描くか省くかを決めるときの外接矩形。文字 (TEXT・MTEXT) の bounds() は回転・そろえ方・行の数を見ない
  // (基準点から右へ 1 行ぶん) ので、基準点のまわりに、文字の長さと行の数から見積もった大きめの正方形を取る。
  // 0.952 までは、長い注記の下の方だけが画面に入ったとき、回した文字の先だけが入ったとき、「表示中の範囲」の印刷で文字が
  // 範囲の縁にかかったときに、見えているはずの文字がまるごと消えた (0.952 のレビュー V-1)
  static cullBounds(ent: CadEntity & { __bb?: Bounds2D | null; __cb?: Bounds2D | null }) {
    if (ent instanceof CadXline) return null;   // 【追加 0.971】画面の端まで伸ばすので、いつも描く
    if (!(ent instanceof CadText || ent instanceof CadMtext)) return CadRenderer.entityBounds(ent);
    const keep = ent as { __cb?: Bounds2D | null };
    let b = keep.__cb;
    if (b === undefined) {
      b = null;
      try {
        const t = String(ent.txt || ''), h = Math.abs(ent.h) || 0, n = t.length;
        let r: number;
        const pts: Point2D[] = [ent.pos];
        if (ent instanceof CadMtext) {
          const paras = t.split(/\\P|\n/).length, wrapped = ent.refW > 0 && h > 0 ? Math.ceil(n * h / ent.refW) : 0;
          r = Math.max(ent.refW > 0 ? ent.refW : 0, n * h) + (paras + wrapped) * h * ent.lineSpacing();
        } else {
          r = n * h * Math.max(Math.abs(ent.wf) || 1, 1) + 2 * h;
          if (Number.isFinite(ent.fitW) && ent.fitW > 0) r = Math.max(r, ent.fitW + 2 * h);
          if (ent.alignPt) pts.push(ent.alignPt);
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const q of pts) { x0 = Math.min(x0, q.x - r); y0 = Math.min(y0, q.y - r); x1 = Math.max(x1, q.x + r); y1 = Math.max(y1, q.y + r); }
        if (Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(x1) && Number.isFinite(y1)) b = new Bounds2D(x0, y0, x1, y1);
      } catch { b = null; }
      keep.__cb = b;
    }
    return b;
  }
  // -------------------------------------------------------------------------------------------------
  // レイヤ別に仕分け済みの図形を、描画順に流し込む。
  //
  // layerCache は _byLayerCache と同じ形の { レイヤ名: [図形…] }。
  // ここへ入る前に expandAndPush() が部分図・ブロックを展開済みなので、
  // 中身は基本的に実体の図形だけになる。例外は「参照先のブロックが
  // 見つからなかった CadInsert」で、これだけは展開できずそのまま残り、
  // renderEntity() 側が [未定義ブロック: 名前] と描いて存在を知らせる。
  //
  // compositionScale は用紙合成でジオメトリを縮めた倍率。線幅は
  // ジオメトリとは別勘定なので、renderEntity 側でこの値を打ち消す。
  //
  // 非表示レイヤ・非印刷レイヤはここで丸ごと飛ばす。レイヤパネルの
  // チェックを外した状態がそのまま描画に効くのはこの判定のため。
  renderEntitiesByLayer(layerCache: LayerCache, compositionScale = 1.0) {
    // 【変更 0.1169】中身は _renderGen (区切って描くときに途中で止められる形)。ここでは止めずに最後まで描く
    const g = this._renderGen(layerCache, compositionScale);
    while (!g.next().done) { /* 止めない */ }
  }
  // 【追加 0.1169】時間で区切るときの見張り。_sliceDeadline (performance.now() の値) を過ぎたら止まる。Infinity なら止まらない
  _sliceDue() {
    return (++this._sliceN & CAD_SLICE_CHECK) === 0 && this._sliceDeadline !== Infinity && performance.now() > this._sliceDeadline;
  }
  // 【追加 0.1169】図形が多いときの格子の索引。仕分け先 (layerCache、SXF などは定義の順の並び) ごとに 1 度だけ作る。
  // 並びは描く順 (レイヤの順 → その中の順)。SXF などの並びでは、ラスタの図形は画面の外でも描く (0.1168 までと同じ) ので「いつも」の側に入れる
  _gridFor(layerCache: LayerCache, seq: CadEntity[] | undefined) {
    let total = 0, keys = 0;
    if (seq) total = seq.length;
    else for (const ln in layerCache) { total += layerCache[ln].length; keys++; }
    if (total < CAD_GRID_MIN_ENTS) return null;
    if (!this._grids) this._grids = new WeakMap();
    const key: object = seq || layerCache;
    let ix = this._grids.get(key);
    if (ix && ix.total === total && ix.keys === keys) return ix;
    const ents: CadEntity[] = [], lns: string[] = [];
    if (seq) { for (const e of seq) { ents.push(e); lns.push(e.properties().layerName); } }
    else for (const ln in layerCache) for (const e of layerCache[ln]) { ents.push(e); lns.push(ln); }
    const boxes = ents.map(e => (seq && e.properties().rasterIdx !== undefined) ? null : CadRenderer.cullBounds(e));
    ix = { ents, lns, total, keys, grid: new CadGrid(boxes) };
    this._grids.set(key, ix);
    return ix;
  }
  // 【追加 0.1169】格子で飛ばした図形 (from〜to-1) の中に、描くはずだった (レイヤが見えていてラスタでない) 図形があるか。
  // あれば 0.1168 までと同じく破線の続きを切る (画面の外で省いた図形は続きを切っていた)。長い間は調べずに切る
  _gapCuts(ix: { ents: CadEntity[]; lns: string[] }, from: number, to: number, seq: boolean, rasters: Map<number, RasterImg> | null) {
    if (!seq && !rasters) return to > from;   // 同じレイヤの続きの図形はみな見えている (省いたのは画面の外のものだけ)
    if (to - from > CAD_GRID_GAP_SCAN) return true;
    for (let k = from; k < to; k++) {
      const layer = this.doc.layer(ix.lns[k]);
      if (!layer.visible || !layer.plottable) continue;
      const ent = ix.ents[k];
      if (seq) {
        const ow = this._sxfOwners ? this._sxfOwners.get(ent) : undefined;
        if (ow?.some(o => { const l = this.doc.layer(o); return !l.visible || !l.plottable; })) continue;
      } else if (rasters) { const ri = ent.properties().rasterIdx; if (ri !== undefined && rasters.has(ri)) continue; }
      return true;
    }
    return false;
  }
  // レイヤごとの図形を順に描く。見えている範囲の外は飛ばし、一定の数ごとに止まる
  *_renderGen(layerCache: LayerCache, compositionScale = 1.0): Generator<void, void, void> {
    // 【追加 0.10741】扱える図面は Rust の命令の束で描く (cad/cad-draw-wasm.ts。canvas への命令の並びはこの下の JS と同じ)
    // 【追加 0.10742】WebGL2 が使えれば、線・円・円弧・折れ線・塗りは GPU で描く (cad-gl.ts)
    if (yield* glDraw(this, layerCache, compositionScale)) return;
    if (canDrawByKernel(this, layerCache) && (yield* drawByKernel(this, layerCache, compositionScale))) return;
    const cull = this._cullRect;
    // 【性能改善 0.120】この呼び出しの外(背景・枠線など)で ctx の状態が
    // 変わっていても、図形を描き始める最初の 1 個は必ず明示的に設定し直す
    // ようにする。
    this._lastLineWidth = undefined;
    this._lastColor = undefined;
    this._lastDashKey = undefined;
    const rasters: Map<number, RasterImg> | null = (this as any).rasterImgs || null;   // 【追加 0.576】ほかの図形の下に描く
    // 【追加 0.974】SXF は定義の順に 1 つずつ描く (画像もその順に。実装規約 2-1)。配置のレイヤが隠れている図形は描かない
    const seq = this._seqOf ? this._seqOf.get(layerCache) : undefined;   // 【変更 0.977】
    // 【追加 0.1169】図形が多く、一部だけを見ているときは、格子の索引で画面にかかる図形だけを調べる (描く順は同じ)
    const ix = cull ? this._gridFor(layerCache, seq) : null;
    if (ix && cull) {
      const own = this._sxfOwners;
      const hits = ix.grid.query(cull);
      let lastLn: string | null = null, prev = -1;
      if (!seq && rasters && rasters.size) this._drawRasters(layerCache, rasters);
      for (let h = 0; h < hits.length; h++) {
        if (this._sliceDue()) yield;
        const k = hits[h], ent = ix.ents[k], ln = ix.lns[k];
        if (this._gapCuts(ix, prev + 1, k, !!seq, rasters) || this._gapBefore?.has(ent)) { this._dashLastPoint = null; this._dashLastLineType = null; }   // 【変更 0.4641】_gapBefore
        prev = k;
        const layer = this.doc.layer(ln);
        if (!layer.visible || !layer.plottable) continue;
        if (seq) {
          const ow = own ? own.get(ent) : undefined;
          if (ow?.some(o => { const l = this.doc.layer(o); return !l.visible || !l.plottable; })) continue;
        }
        if (ln !== lastLn) { this._dashLastPoint = null; this._dashLastLineType = null; this._dashPhaseOffset = 0; lastLn = ln; }
        if (rasters) {
          const ri = ent.properties().rasterIdx;
          if (ri !== undefined && rasters.has(ri)) { if (seq) this._drawRasterEnt(ent, layer, rasters); continue; }
        }
        const b = CadRenderer.cullBounds(ent);
        if (b && (b.maxX < cull.minX || b.minX > cull.maxX || b.maxY < cull.minY || b.minY > cull.maxY)) { this._dashLastPoint = null; this._dashLastLineType = null; continue; }
        this._layerAlpha = layer.alpha;   // 【追加 0.1182】ByLayer の不透明度 (格子の索引で描くときも)
        this.renderEntity(ent, layer.color, compositionScale);
      }
      return;
    }
    if (seq) {
      const own = this._sxfOwners;
      let lastLn: string | null = null;
      for (const ent of seq) {
        if (this._sliceDue()) yield;
        const ln = ent.properties().layerName;
        const layer = this.doc.layer(ln);
        if (!layer.visible || !layer.plottable) continue;
        const ow = own ? own.get(ent) : undefined;
        if (ow?.some(o => { const l = this.doc.layer(o); return !l.visible || !l.plottable; })) continue;
        if (ln !== lastLn) { this._dashLastPoint = null; this._dashLastLineType = null; this._dashPhaseOffset = 0; lastLn = ln; }
        if (rasters) {
          const ri = ent.properties().rasterIdx;
          if (ri !== undefined && rasters.has(ri)) { this._drawRasterEnt(ent, layer, rasters); continue; }
        }
        if (cull) {
          const b = CadRenderer.cullBounds(ent);
          if (b && (b.maxX < cull.minX || b.minX > cull.maxX || b.maxY < cull.minY || b.minY > cull.maxY)) { this._dashLastPoint = null; this._dashLastLineType = null; continue; }
        }
        this._layerAlpha = layer.alpha;   // 【追加 0.1182】ByLayer の不透明度
        this.renderEntity(ent, layer.color, compositionScale);
      }
      return;
    }
    if (rasters?.size) this._drawRasters(layerCache, rasters);
    for (const ln in layerCache) {
      const layer = this.doc.layer(ln);
      if (!layer.visible || !layer.plottable) continue;
      // レイヤーが変わるたびにダッシュ位相の連続性トラッキングをリセットする
      // (別レイヤーの図形同士がたまたま同じ座標・線種でも、無関係な連続と誤認しないため)
      this._dashLastPoint = null;
      this._dashLastLineType = null;
      this._dashPhaseOffset = 0;
      for (const ent of layerCache[ln]) {
        if (this._sliceDue()) yield;
        if (this._gapBefore?.has(ent)) { this._dashLastPoint = null; this._dashLastLineType = null; }   // 【追加 0.4641】ビューポートの窓で省いた図形の後
        if (rasters) { const ri = ent.properties().rasterIdx; if (ri !== undefined && rasters.has(ri)) continue; }   // 【追加 0.576】描けたラスタの枠は描かない
        if (cull) {
          const b = CadRenderer.cullBounds(ent);
          if (b && (b.maxX < cull.minX || b.minX > cull.maxX ||
              b.maxY < cull.minY || b.minY > cull.maxY)) {
            // 描かなかった図形は破線位相の連鎖も切る。画面外の図形は
            // 画面内の図形と端点を共有しないので、描いた場合と同じ結果になる。
            this._dashLastPoint = null;
            this._dashLastLineType = null;
            continue;
          }
        }
        this._layerAlpha = layer.alpha;   // 【追加 0.1182】ByLayer の不透明度
        this.renderEntity(ent, layer.color, compositionScale);
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  /*
   * 【追加 0.1231】JWW の描く順。【変更 0.14351】並びの順を基にする (0.14091 まではレイヤごとにまとめていた)。first 1: 画像 → ソリッド → ほか、
   * 2: ソリッド → 画像 → ほか (分け方と順は JwwReader.stages)。ブロックから展開した図形は「ほか」(ブロックの中の順は読むときに直してある)。
   * textLast なら文字は全部その後 (同じ並びのまま)
   */
  static jwwSequence(cache: LayerCache, jo: { first: number; solidOrder: number; textLast: boolean; byLayer?: number; byColor?: number }): CadEntity[] {
    const all: CadEntity[] = [];
    for (const ln in cache) for (const e of cache[ln]) all.push(e);
    const { head, rest } = JwwReader.stages(all, jo, e => !!e.properties().jwwInBlock);
    if (!jo.textLast) return head.concat(rest);
    return head.concat(rest.filter(e => !(e instanceof CadText)), rest.filter(e => e instanceof CadText));
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.576】SXF のラスタ。枠の折線は左下から用紙の上で時計回り (共通属性セット編 3-4) なので、
  // 画像の左上が第 2 点、右が第 3 点 - 第 2 点、下が第 1 点 - 第 2 点。回転・倍率は折線に入っている。
  _drawRasters(layerCache: LayerCache, rasters: Map<number, RasterImg>) {
    for (const ln in layerCache) {
      const layer = this.doc.layer(ln);
      if (!layer.visible || !layer.plottable) continue;
      for (const ent of layerCache[ln]) {
        const own = this._sxfOwners ? this._sxfOwners.get(ent) : undefined;   // 【追加 0.974】
        if (own?.some(o => !this.doc.layer(o).visible)) continue;
        this._drawRasterEnt(ent, layer, rasters);
      }
    }
  }
  // 【変更 0.974】ラスタ 1 つ (0.973 までは _drawRasters の中。SXF で定義の順に描くときにも使う)
  _drawRasterEnt(ent: CadEntity, layer: CadLayer, rasters: Map<number, RasterImg>) {
    const ctx = this.ctx, cull = this._cullRect;
    const pr = ent.properties(), ri = pr.rasterIdx;
    const img = ri === undefined ? undefined : rasters.get(ri);
    if (!img || !(ent instanceof CadPolyline)) return;
    const v = ent.vertices();
    if (v.length < 4) return;
    // 画面の画素で大きさの決まった画像 (DynaCAD のアイコン) は、枠の外へはみ出すので範囲で省かない。印刷 (pxPerUnit あり) は枠に描く
    const px = ctx.pxPerUnit ? undefined : this.doc?._sxfRasters?.[ri!]?.px;
    if (cull && !px) {
      const b = CadRenderer.entityBounds(ent);
      if (b && (b.maxX < cull.minX || b.minX > cull.maxX || b.maxY < cull.minY || b.minY > cull.maxY)) return;
    }
    let a = this.toScreen(v[0].point.x, v[0].point.y);
    let o = this.toScreen(v[1].point.x, v[1].point.y), c = this.toScreen(v[2].point.x, v[2].point.y);
    // 【追加 0.12991】JWW のトリミングしない画像は、高さを画像の縦横比にする (左下 a はそのまま)
    const wide = Math.hypot(c[0] - o[0], c[1] - o[1]), tall = Math.hypot(o[0] - a[0], o[1] - a[1]);
    if (img.fitAspect && wide > 0 && tall > 0 && img.cv.width > 0) {
      const q = wide * img.cv.height / img.cv.width / tall;
      const top = [a[0] + (o[0] - a[0]) * q, a[1] + (o[1] - a[1]) * q];
      c = [c[0] + top[0] - o[0], c[1] + top[1] - o[1]] as typeof c;
      o = top as typeof o;
    }
    if (px) {
      const x = (a[0] + c[0]) / 2 - px[0] / 2, y = (a[1] + c[1]) / 2 - px[1] / 2;
      o = [x, y] as typeof o; c = [x + px[0], y] as typeof c; a = [x, y + px[1]] as typeof a;
    }
    // 紙の白黒印刷では黒、それ以外は図面の線の色
    const color = ctx.mono ? '#000000' : CadRenderer.resolveColor(pr.rasterColor || pr.color, layer.color, this.theme);   // 【変更 0.1564】as any を外した
    ctx.save();
    ctx.setLineDash([]);
    // 【追加 0.579】2 値の画像を拡大するときは補間をかけない。倍率は描く先の画素で決める (印刷は pxPerUnit)
    if (img.mono) ctx.imageSmoothingEnabled = SxfRasterView.smoothFor(Math.hypot(c[0] - o[0], c[1] - o[1]) * (ctx.pxPerUnit || window.devicePixelRatio || 1), img.cv.width);   // 【変更 0.1564】as any を外した
    ctx.transform(c[0] - o[0], c[1] - o[1], a[0] - o[0], a[1] - o[1], o[0], o[1]);
    ctx.drawImage(img.mono ? SxfRasterView.tinted(img, color) : img.cv, 0, 0, 1, 1);
    ctx.restore();
    this._lastLineWidth = undefined;
    this._lastColor = undefined;
    this._lastDashKey = undefined;
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/renderer/svg/SvgRenderer.java の renderDimensionFromPoints() 相当。
  // ブロックが見つからない寸法線について、寸法タイプ下位4bitで
  // 線形/半径・直径/その他 のどれとして描くかを振り分ける。
  renderDimensionFromPoints(dim: CadDimension) {
    const fp1 = dim.featurePoint1(),
      fp2 = dim.featurePoint2();
    // 【修正 0.374】点の欠けた寸法は描かない (0.373 までは null の点を読んで例外になり、図面の描画が止まりえた)。
    // 定義点・文字の位置が無いときは、寸法線の点で代える
    if (!fp1 || !fp2) return;
    const defPt = dim.definitionPoint() || fp2;
    const baseType = dim.dimensionType() & 0x0F;
    const textMid = dim.textMidpoint() || defPt;
    const textOffsetY = Math.abs(textMid.y - defPt.y);
    const textOffsetX = Math.abs(textMid.x - defPt.x);
    const textOffset = Math.max(textOffsetY, textOffsetX);
    const sw = textOffset > 0.001 ? Math.max(0.5, textOffset * 0.03 * this.view.scale) : Math.max(0.5, 0.5 * this.view.scale);
    if (baseType === 0 || baseType === 1) {
      // LINEAR(0) / ALIGNED(1)
      this.renderLinearDimFromPoints(dim, fp1, fp2, defPt, sw);
    } else if (baseType === 4 || baseType === 3) {
      // RADIUS(4) / DIAMETER(3)
      this.renderRadialDimFromPoints(fp1, fp2, sw);
    } else {
      this.renderSimpleDimFromPoints(fp1, fp2);
    }
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/renderer/svg/SvgRenderer.java の renderLinearDimFromPoints() 相当。
  renderLinearDimFromPoints(dim: CadDimension, fp1: Point2D, fp2: Point2D, defPt: Point2D, sw: number) {
    const dimY = defPt.y;
    const dimRotation = dim.dimRotation();
    let dl1x, dl1y, dl2x, dl2y;
    if (!Number.isNaN(dimRotation) && Math.abs(dimRotation) > 0.001) {
      const cos = Math.cos(dimRotation),
        sin = Math.sin(dimRotation);
      const dx1 = fp1.x - defPt.x,
        dy1 = fp1.y - defPt.y;
      const proj1 = dx1 * cos + dy1 * sin;
      dl1x = defPt.x + proj1 * cos;
      dl1y = defPt.y + proj1 * sin;
      const dx2 = fp2.x - defPt.x,
        dy2 = fp2.y - defPt.y;
      const proj2 = dx2 * cos + dy2 * sin;
      dl2x = defPt.x + proj2 * cos;
      dl2y = defPt.y + proj2 * sin;
    } else {
      // 水平・垂直寸法: defPt.yを寸法線の高さとして使う
      dl1x = fp1.x;
      dl1y = dimY;
      dl2x = fp2.x;
      dl2y = dimY;
    }
    this.drawDimLine(fp1.x, fp1.y, dl1x, dl1y); // 延長線1
    this.drawDimLine(fp2.x, fp2.y, dl2x, dl2y); // 延長線2
    this.drawDimLine(dl1x, dl1y, dl2x, dl2y); // 寸法線
    this.drawArrowhead(dl1x, dl1y, dl2x, dl2y, sw);
    this.drawArrowhead(dl2x, dl2y, dl1x, dl1y, sw);
  }
  // -------------------------------------------------------------------------------------------------
  renderRadialDimFromPoints(center: Point2D, onCircle: Point2D, sw: number) {
    this.drawDimLine(center.x, center.y, onCircle.x, onCircle.y);
    this.drawArrowhead(onCircle.x, onCircle.y, center.x, center.y, sw);
  }
  // -------------------------------------------------------------------------------------------------
  renderSimpleDimFromPoints(fp1: Point2D, fp2: Point2D) {
    this.drawDimLine(fp1.x, fp1.y, fp2.x, fp2.y);
  }
  // -------------------------------------------------------------------------------------------------
  drawDimLine(x1: number, y1: number, x2: number, y2: number) {
    const a = this.toScreen(x1, y1),
      b = this.toScreen(x2, y2);
    this.ctx.beginPath();
    this.ctx.moveTo(a[0], a[1]);
    this.ctx.lineTo(b[0], b[1]);
    this.ctx.stroke();
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/renderer/svg/SvgRenderer.java の drawArrowhead() 相当。
  // (tipX,tipY)に、(fromX,fromY)から離れる向きの開いた山形矢印を描く。
  drawArrowhead(tipX: number, tipY: number, fromX: number, fromY: number, sw: number) {
    let dx = tipX - fromX,
      dy = tipY - fromY;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-10) return;
    dx /= len;
    dy /= len;
    const arrowLen = sw * 4;
    const halfAngle = 15 * Math.PI / 180;
    const cosA = Math.cos(halfAngle),
      sinA = Math.sin(halfAngle);
    const tip = this.toScreen(tipX, tipY);
    const tx = tip[0],
      ty = tip[1];
    // 世界座標系での向きを画面座標系へ変換(Y反転を考慮)
    const dirPt = this.toScreen(tipX + dx, tipY + dy);
    let sdx = dirPt[0] - tx,
      sdy = dirPt[1] - ty;
    const slen = Math.sqrt(sdx * sdx + sdy * sdy);
    if (slen < 1e-10) return;
    sdx /= slen;
    sdy /= slen;
    const lwx = -(cosA * sdx - sinA * sdy);
    const lwy = -(cosA * sdy + sinA * sdx);
    const rwx = -(cosA * sdx + sinA * sdy);
    const rwy = -(cosA * sdy - sinA * sdx);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(tx + lwx * arrowLen, ty + lwy * arrowLen);
    ctx.lineTo(tx, ty);
    ctx.lineTo(tx + rwx * arrowLen, ty + rwy * arrowLen);
    ctx.stroke();
  }
  // -------------------------------------------------------------------------------------------------
  // 【性能改善 0.129】第3引数 out を渡すと、新しい配列を確保せず
  // out[0]/out[1] に書き込んでそのまま返す。ポリライン・スプライン・
  // ハッチ境界など「頂点ごとに呼ばれるループ」ではパン・ズームのたびに
  // 頂点数ぶんの配列が捨てられていたため、そうしたループ側で
  // 使い回しの配列を渡すようにした。out を渡さない既存の呼び出し側は
  // 今までどおり新しい配列を受け取るので、挙動は変わらない。
  toScreen(x: number, y: number, out?: number[]) {
    const sx = x * this.view.scale + this.view.tx;
    const sy = -y * this.view.scale + this.view.ty;
    if (out) { out[0] = sx; out[1] = sy; return out; }
    return [sx, sy];
  }
  // -------------------------------------------------------------------------------------------------
  // 背景テーマの地の色
  static themeBg(theme: string) {
    return theme === 'white' ? '#ffffff' : '#111111';
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.135】用紙そのものの外形 (用紙空間の座標)。分からなければ null。
  //
  // 0.134 まで、用紙レイアウトの表示範囲はレイアウト内の図形の外接矩形
  // (frameBounds) で、draw() はその矩形を薄い線で描いていた。つまり
  // 「用紙の外形」として描いていたものは実際には図形の外接矩形だった。
  // 用紙の実寸が分かるようになったので、本物の用紙外形を描く。
  // 図面と用紙の関係 (余白の取り方) が画面で分かるようになる。
  //
  // ただし実データには次の 2 つがあるので、そのまま信じてはいけない。
  //   ・用紙空間の図形が原点から大きくずれている図面
  //     (home_floor_plan.dwg は用紙 841×594 に対し図形が x≈40,000)。
  //     用紙の大きさは信用し、置き場所だけ図形の中心に合わせ直す。
  //   ・用紙の寸法と図形の広がりが桁違いの図面 (3D Gas station.dwg は
  //     A3 の宣言に対し図形が 522,840×210,177)。単位の取り違えか
  //     壊れた値なので、用紙外形は使わない。
  static sheetRect(layout: PaperLayout) {
    const fb = layout.frameBounds();
    let mb = null;
    try { mb = layout.mediaBounds(); } catch { mb = null; }
    if (!mb) return null;
    if (!fb) return mb;
    const mw = mb.width(),
      mh = mb.height(),
      fw = fb.width(),
      fh = fb.height();
    if (!(mw > 0 && mh > 0)) return null;
    if (!(fw > 0 && fh > 0)) return mb; // 図形側が点に潰れている
    const RATIO = 8; // これ以上ずれていたら用紙寸法を信用しない
    if (fw > mw * RATIO || fh > mh * RATIO ||
      mw > fw * RATIO || mh > fh * RATIO) return null;
    const eps = 0.01 * Math.max(mw, mh);
    if (fb.minX >= mb.minX - eps && fb.minY >= mb.minY - eps &&
      fb.maxX <= mb.maxX + eps && fb.maxY <= mb.maxY + eps) return mb;
    const cx = (fb.minX + fb.maxX) / 2,
      cy = (fb.minY + fb.maxY) / 2;
    return new Bounds2D(cx - mw / 2, cy - mh / 2, cx + mw / 2, cy + mh / 2);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.135】用紙レイアウトを開いたときに最初に見せる範囲。
  // 用紙外形が分かればそれを使うが、用紙からはみ出している図形がある図面
  // (実データ: Little Square は A4 の宣言に対し図形が 703×170) では
  // はみ出しぶんも入れる。開いた瞬間に図形が画面外にあるのは避ける。
  static sheetViewBounds(layout: PaperLayout, sheet: Bounds2D | null) {
    const fb = layout.frameBounds();
    if (!sheet) return fb;
    return fb ? sheet.expand(fb) : sheet;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.758】図形の描く色。JWW の図形は、設定で jw_cad の画面の色 (jwwMode 'screen') を選んだときだけ jwwScreenColor で描く。
  // ソリッドの任意色 (色番号 10 の RGB) は図面が指定した塗りの色なので、背景に合わせた補正をかけない
  // (補正すると白抜きのソリッドが白い地で黒い四角になる。0.701 のレビュー「JWW ソリッド色反転」)
  /*
   * 【追加 0.3402】JWW・JWC の図形を描くか・何色で描くか。false = 描かない、文字列 = その色で描く、true = いつもどおり。
   *   ・補助線種 (線種 9 の線・円・円弧) は Jw_cad が印刷しない線なので、Jw_cad の画面の色 (screen) のときだけ描く
   *     (作者の決定 2026-12-12。既定の描き方は印刷に寄せた見え方。仮点と同じ考え方)。0.3401 までは点線で描き、印刷にも出していた。
   *   ・表示のみレイヤ (状態 1) は、Jw_cad の画面の色ではグレー (見出しの画面の色 9 番)。既定の描き方と印刷では Jw_cad の印刷の設定に従い、
   *     「表示のみレイヤは出力しない」なら描かず、「グレー出力」ならプリンタ出力のグレー、どちらでもなければいつもどおり。0.3401 までは
   *     いつもどおりの色で描いていた
   */
  static jwwVisibility(ent: CadEntity, jw: { dispOnly?: { layers: string[]; screenGray: string; printGray: string; gray: boolean; noPrint: boolean } }, screen: boolean): boolean | string {
    const pr = ent.properties();
    if (!screen && pr.penAttr === 9 && (ent instanceof CadLine || ent instanceof CadArc || ent instanceof CadCircle || ent instanceof CadEllipse || ent instanceof CadPolyline)) return false;
    // 【追加 0.13271】線色 9 (補助線色) の文字は Jw_cad が印刷しない (印刷の下見で確かめた)。表示のみレイヤにある線色 9 の文字と線は黒で出る
    const pen9 = pr.penNumber === 9;
    const d = jw.dispOnly;
    let set = d && CadRenderer._dispOnlySets.get(d);
    if (d && !set) { set = new Set(d.layers); CadRenderer._dispOnlySets.set(d, set); }
    if (!d || !set!.has(pr.layerName)) return screen || !pen9 || !(ent instanceof CadText);
    if (screen) return d.screenGray;
    if (d.noPrint) return false;
    if (d.gray) return d.printGray;
    return pen9 && (ent instanceof CadText || ent instanceof CadLine || ent instanceof CadArc || ent instanceof CadCircle || ent instanceof CadEllipse || ent instanceof CadPolyline) ? '#000000' : true;
  }
  static _dispOnlySets = new WeakMap<object, Set<string>>();
  /* 【追加 0.3403】JWW・JWC の文字の、字の枠の下の端からベースラインまで (字の高さに対する比。MS ゴシックの descent 0.141) */
  static JWW_CELL_DESCENT = 0.14;
  // 【追加 0.12871】Jw_cad の縦字で欄の右上に寄せる句読点
  static readonly JWW_PUNCT = '、。，．,.､｡';
  // 【追加 0.12871】Jw_cad の縦字で 90 度寝かせる字 (括弧と長音・波線。common/draw.rs の lies と同じ)
  static readonly JWW_LIES = '()<>[]{}｢｣《》「」『』【】〔〕ー〜～（）［］｛｝';
  static entityColor(pr: EntityProperties, layerColor: CadColor | null | undefined, theme: string, jwwMode: string) {   // 図形の線の色 (JWW の色の設定・レイヤの色・背景を見る)
    const jwwScreen = !!pr.jwwScreenColor && jwwMode === 'screen';
    if (jwwScreen && pr.penNumber === 10) return pr.jwwScreenColor!.toHex();
    // 【変更 0.1231】既定の描き方 (印刷向けの色) でも、ソリッドの任意色は図面の RGB で塗る。0.1230 までは線と同じ印刷向けの黒で塗り、
    //   薄い色の塗り (見本の平面図の壁の灰色など) が黒い塊になって線を隠していた (JwwExchange の表示の見本も RGB で塗る)。
    //   真っ白は白抜き (背景で隠す) なので背景の色、真っ黒は線の黒と同じに背景に合わせる (黒い地では白)
    if (pr.penNumber === 10 && pr.jwwScreenColor) {
      const hex = pr.jwwScreenColor.toHex().toLowerCase();
      if (hex === '#ffffff') return CadRenderer.themeBg(theme);
      if (hex === '#000000') return CadRenderer.resolveDisplayColor(hex, theme);
      return hex;
    }
    return CadRenderer.resolveColor(jwwScreen ? pr.jwwScreenColor : pr.color, layerColor, theme);
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.5501】色の物ごとに、ByLayer かと 16 進の字を覚えて使う (速さ 9 回目)。Worker から来た図形の色は素の物で、0.5491 までは
  //   描くたびに図形ごとに CadColor.of が CadColor を作り直し、toHex が字を組み立てた (52 MB の DXF の拡大・移動で描く時間の約 1 割)。
  //   答えは CadColor.of(…).isByLayer()・toHex() と同じ (覚えた後に色の値が変わっていれば作り直す)
  // 図形の色 (entityColor) が ByLayer ならレイヤの色にして、背景に合わせた色にする
  static resolveColor(entityColor: CadColor | number | string | null | undefined, layerColor: CadColor | null | undefined, theme: string) {
    const ec = colorFacts(entityColor);
    const f = ec.byLayer && layerColor ? colorFacts(layerColor) : ec;
    if (f.asIs && !CadRenderer.printing) return f.hex;   // 【追加 0.13051】用紙の色が分かる図面の色は白い用紙でも濃くしない
    return CadRenderer.resolveDisplayColor(f.hex, theme);
  }
  // -------------------------------------------------------------------------------------------------
  // 背景テーマに応じて視認性を確保する。
  //   白背景 : 純白 → 黒。輝度 0.55 を超える明るい色は暗く補正
  //   黒背景 : 純黒 → 白。輝度 0.30 未満の暗い色は明るく補正
  // どちらも色相は保ったまま輝度だけを動かすので、図面の色分けは残る。
  // 純白/純黒だけを反転させるのは、CAD が「背景の反対色」として
  // 白または黒を既定色に使うため。それ以外の色は作図者の意図なので
  // 見える範囲で元の色に近づける。
  // (0.116 で灰テーマを廃止。以前あった「灰背景」の分岐は削除済み。)
  // 【追加 0.2161】結果を覚えておく (背景ごとに、色の文字 → 描く色)。描き直しのたびに図形ごとに正規表現と文字の組み立てをしていた
  //   (図形の多い図面で描き直しの 1 割近く)。図面に出る色の数は高々数百なので、上限を超えたら捨てて数え直す
  static _dispMemo = new Map<string, Map<string, string>>();
  static resolveDisplayColor(hex: string | null | undefined, theme: string) {   // 背景に埋もれない色に直す (結果は覚える)
    if (typeof hex !== 'string') return CadRenderer._resolveDisplayColor(hex, theme);
    const t = theme || 'black';
    let m = CadRenderer._dispMemo.get(t);
    if (!m) { m = new Map(); CadRenderer._dispMemo.set(t, m); }
    let v = m.get(hex);
    if (v === undefined) {
      v = CadRenderer._resolveDisplayColor(hex, theme);
      if (m.size >= 4096) m.clear();
      m.set(hex, v);
    }
    return v;
  }
  // 図形の色を背景 (黒・白) に合わせた見える色にする (背景と同じ色は反対の色に)
  static _resolveDisplayColor(hex: string | null | undefined, theme: string) {
    theme = theme || 'black';
    const fallback = (theme === 'white') ? '#000000' : '#ffffff';
    if (!hex || typeof hex !== 'string') return fallback;
    let h = hex.trim();
    if (h.length === 4 && h[0] === '#') {
      h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    }
    const m = /^#([0-9a-fA-F]{6})$/.exec(h);
    if (!m) return hex;
    let r = parseInt(m[1].slice(0, 2), 16);
    let g = parseInt(m[1].slice(2, 4), 16);
    let b = parseInt(m[1].slice(4, 6), 16);
    const lum = (v: number[]) => (0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]) / 255;   // 色の明るさ (0 〜 1)
    const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');   // 0 〜 255 を 16 進 2 桁に
    const out = (r: number, g: number, b: number) => `#${toHex(r)}${toHex(g)}${toHex(b)}`;   // 3 つの値を #RRGGBB に
    if (theme === 'white') {
      if (r === 255 && g === 255 && b === 255) return '#000000';
      const br = lum([r, g, b]);
      if (br > 0.55) {
        const f = 0.45 / br;
        return out(r * f, g * f, b * f);
      }
      return out(r, g, b);
    }
    if (theme === 'black') {
      if (r === 0 && g === 0 && b === 0) return '#ffffff';
      const br = lum([r, g, b]);
      if (br < 0.30) {
        // 暗すぎる色を持ち上げる(色相は保つ)
        const f = 0.42 / Math.max(0.04, br);
        return out(r * f, g * f, b * f);
      }
      return out(r, g, b);
    }
    // 【変更 0.116】灰テーマを廃止したので、ここに来るのは
    // 想定外のテーマ名だけ。色はそのまま返す。
    return out(r, g, b);
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/renderer/svg/SvgRenderer.java の resolveStrokeWidth() 相当。
  // エンティティ自身の線幅がBY_LAYER/DEFAULTの場合はレイヤーの線幅にフォールバックする
  // (以前はこのフォールバックが無く、該当する全エンティティが一律デフォルト線幅になっていた)。
  /*
   * 【追加 0.601】用紙座標 1 単位の mm。用紙の単位がインチのシートは 25.4、ほかは 1。
   * DWG は $INSUNITS を持たないので、0.600 まではインチの用紙でも mm とみなし、用紙空間の図形 (寸法など) の線が 25 倍の太さで上限に張り付いていた。
   */
  static paperMmPerUnit(layout: { paperUnits?: number; hasPaperSize?: () => boolean } | null | undefined) {
    return layout && layout.paperUnits === 0 && layout.hasPaperSize && layout.hasPaperSize() ? 25.4 : 1;
  }
  // -------------------------------------------------------------------------------------------------
  resolveStrokeWidth(ent: CadEntity) {
    let lwMm = ent.properties().lineWeightMm;
    if (lwMm === EntityProperties.LW_BY_LAYER || lwMm === EntityProperties.LW_DEFAULT) {
      const layer = this.doc.layer(ent.properties().layerName);
      lwMm = layer.lineWeightMm;
    }
    if (!(lwMm > 0)) lwMm = 0.25; // デフォルトの細線
    return lwMm;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.106】線幅の扱いを図面ごとに1回だけ決める。
  //
  // 線幅[mm]は「紙の上での太さ」であり、図面の座標単位とは別物である。
  // これまでは lw[mm] × fitScale[px/図面単位] で画面上の太さを出していた。
  // 図面単位が mm の SXF ではたまたま正しいが、他の単位の図面では桁が狂う。
  //   empty2013.dxf は $INSUNITS=1 (インチ) で 34.5×23 インチの図枠。
  //   fitScale ≒ 40px/インチ なので 0.25mm × 40 = 10px となり、
  //   上限 8px に張り付いて図枠が極端に太く塗り潰されていた。
  // そこで
  //   ・$INSUNITS が単位を宣言していれば、mm ↔ 図面単位 を換算する
  //   ・$LWDISPLAY が 0(=線幅を表示しない)の DXF では線幅を適用しない (【変更 0.2844】DWG も)
  // ようにした。AutoCAD 自身の既定動作と同じで、推測ではなくファイルの
  // 記載に従う。SXF・JWW・DWG には $ACADVER が無いので従来どおり。
  static INSUNITS_MM: Record<number, number> = {
    1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6,
    8: 2.54e-5, 9: 0.0254, 10: 914.4, 14: 100, 15: 10000, 16: 100000
  };
  // -------------------------------------------------------------------------------------------------
  // 線幅(LineWeight)をどう扱うかを、図面のヘッダ変数から一度だけ決める。
  //
  // 戻り値 { show, mmPerUnit }
  //   show      … 線幅を反映するか。false なら全部 1px で描く。
  //   mmPerUnit … 図面 1 単位が何 mm か。線幅は mm 指定なので、
  //               図面の単位系に合わせないと太さが桁で狂う。
  //
  // なぜ必要か: 線幅は mm で指定されるのに、図形の座標は図面固有の単位
  // (mm / inch / m …) である。0.106 まで単位を見ずに mm 扱いしていたため、
  // inch 系の DXF (empty2013.dxf は $INSUNITS=1) で 0.25mm の線が
  // 40px/inch 換算で 10px になり、極太の線として描かれていた。
  //
  // 結果は this._lwPol に覚えておく (図面 1 枚につき 1 回でよい)。
  _lwPolicy() {
    if (this._lwPol !== undefined) return this._lwPol;
    let show = true,
      mmPerUnit = 1;
    let pxPerMm: number | undefined, pxBaseMm: number | undefined;
    try {
      const h = this.doc ? this.doc.header() : null;
      const get = (k: string) => {   // ヘッダーの変数を引く (読み取りの作りの違いを吸収する)
        if (!h) return undefined;
        if (typeof h.variable === 'function') return h.variable(k);
        if (h.variables) return h.variables[k];
        return h[k];
      };
      // $ACADVER を持つのは DXF だけ。$LWDISPLAY だけを持つのは DWG (0.2843 までは DWG では見なかった)。
      if (get('$ACADVER')) {
        show = (String(get('$LWDISPLAY') || '0').trim() === '1');
      } else if (get('$LWDISPLAY') !== undefined) {
        // 【追加 0.2844】DWG も、ヘッダーの印 (FLAGS の 0x200、読めたときだけ $LWDISPLAY が入る) に従う。AutoCAD・DXF と同じ
        show = String(get('$LWDISPLAY')).trim() === '1';
      }
      const iu = parseInt(String(get('$INSUNITS') || '0').trim(), 10);
      const mm = CadRenderer.INSUNITS_MM[iu];
      if (mm > 0) mmPerUnit = mm;
      // 【追加 0.585】単位を宣言しない形式 (DGN) は、読み取り部が図面の広がりから決めた値を渡す
      const given = Number(get('$MMPERUNIT'));
      if (given > 0 && Number.isFinite(given)) mmPerUnit = given;
      // 【追加 0.596】DGN の太さは段階 (0〜31) で、画面では拡大しても変わらない画素の太さ。図面の大きさや用紙から求めない
      const px = Number(get('$LWPXPERMM'));
      if (px > 0 && Number.isFinite(px)) { pxPerMm = px; pxBaseMm = Number(get('$LWPXBASEMM')) || 0; }   // 【変更 0.599】基準の太さが 1 画素
    } catch {}
    this._lwPol = { show: show, mmPerUnit: mmPerUnit, pxPerMm, pxBaseMm };
    return this._lwPol;
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/renderer/svg/SvgRenderer.java の resolveDashArray() 相当。
  // エンティティ自身の線種名が空またはByLayerの場合はレイヤーの線種名にフォールバックする
  // (以前はこのフォールバックが無く、ByLayerの線種を持つエンティティ―実務上非常に多い―が
  // 常に実線として描画されていた)。
  resolveDashArray(ent: CadEntity): number[] | null {
    let ltName = ent.properties().lineTypeName || "";
    if (ltName === "" || ltName.toLowerCase() === "bylayer") {
      const layer = this.doc.layer(ent.properties().layerName);
      ltName = layer.lineTypeName || "";
    }
    const lower = ltName.toLowerCase();
    if (ltName === "" || lower === "continuous" || lower === "byblock") {
      return null;
    }
    const lts = this.doc.lineTypes();
    // 【修正 0.185】自分の項目だけを引く ("constructor" などの線種名で関数が返っていた)
    const pattern = Object.hasOwn(lts, ltName) ? lts[ltName] : null;
    if (!pattern || !(pattern.length > 0) || typeof pattern.map !== 'function') return null;
    return pattern;
  }
  // -------------------------------------------------------------------------------------------------
  // モデル空間のエンティティ群を、回転0・等倍スケールの仮想INSERT/BLOCKとして
  // DocumentPostProcessor.transformInsertEntities() に渡すことで用紙座標へ変換する。
  // (INSERTの入れ子解決など既存の変換ロジックをそのまま再利用できるため)
  // xf は CoordinateTransform のインスタンス。Y反転はキャンバスのtoScreen()側で
  // 別途行うため、ここではoffsetX/offsetY/scaleフィールドを直接使い(x()/y()は使わない)、
  // 反転なしの用紙座標への単純平行移動+スケールとして適用する。
  /* 【追加 0.4641】図形を composeModelEntities で展開したときに出るレイヤを、最初に出る順に返す関数を作る (展開した図形のレイヤ。
   *  ブロックの中のレイヤ 0 は置いた側のレイヤ (resolveByBlock と同じ)、寸法の *D ブロックは挿入と同じく中身)。
   *  図形を写さずにブロックを 1 度ずつたどる (覚えは作った関数ごと) */
  static layerWalker(blocks: Record<string, CadBlock>): (e: CadEntity) => string[] {
    const memo = new Map<string, string[]>();
    const own = (n: string) => Object.hasOwn(blocks, n) ? blocks[n] : undefined;   // ブロックを名前で引く (表が元から持つ名前は除く)
    const lay = (e: CadEntity, inh: string) => { const l = String(e.properties()?.layerName ?? ''); return l === '0' && inh && inh !== '0' ? inh : l; };   // 図形のレイヤ。レイヤ 0 なら挿入した側のレイヤ inh を継ぐ
    const walk = (list: CadEntity[], inh: string, dimHost: boolean, depth: number, path: Set<string>, sink: (ln: string) => void) => {   // 図形とブロックの中を順にたどり、使われているレイヤを sink に渡す
      for (const e0 of list) {
        if (!(e0 instanceof CadEntity)) continue;   // 【追加 0.4681】用紙のブロックの CadViewport など (写さない。transformInsertEntities と同じ)
        const bn = e0 instanceof CadInsert ? e0.blockName() : (!dimHost && e0 instanceof CadDimension && e0.blockName() && own(e0.blockName()) ? e0.blockName() : null);
        const blk = bn ? own(bn) : undefined;
        if (!blk || !bn) { if (!(e0 instanceof CadInsert)) sink(lay(e0, inh)); continue; }
        if (path.has(bn) || depth > CAD_EXPAND_DEPTH) continue;
        const ci = lay(e0, inh), key = bn + '\u0000' + ci;
        let got = memo.get(key);
        if (!got) {
          const acc: string[] = [], s2 = new Set<string>();
          path.add(bn);
          walk(blk.entities(), ci, /^\*D/i.test(bn), depth + 1, path, ln => { if (!s2.has(ln)) { s2.add(ln); acc.push(ln); } });   // 初めての画層だけを足す
          path.delete(bn);
          memo.set(key, got = acc);
        }
        for (const ln of got) sink(ln);
      }
    };
    return (e: CadEntity) => {
      const out: string[] = [], seen = new Set<string>();
      walk([e], '0', false, 0, new Set(), ln => { if (!seen.has(ln)) { seen.add(ln); out.push(ln); } });   // 初めての画層だけを足す
      return out;
    };
  }
  /* 【追加 0.4661】図形を写したときの重さ (_heavyFirst と同じ数え方: 図形 1 つ = 1、折れ線の頂点 CAD_VERTEX_WEIGHT 個 = 1)。
   *  ブロックは中身を入れ子までたどって足す (名前ごとに 1 度だけ。自分を参照するブロック・深すぎる入れ子は 0) */
  static drawWeigher(blocks: Record<string, CadBlock>): (e: CadEntity) => number {
    const memo = new Map<string, number>();
    const own = (n: string) => Object.hasOwn(blocks, n) ? blocks[n] : undefined;   // ブロックを名前で引く (表が元から持つ名前は除く)
    const one = (e: CadEntity, depth: number): number => {   // 図形 1 つの重さ (ブロックは中身を足す)
      if (!(e instanceof CadInsert)) { const v = (e as CadPolyline).verticesArr; return 1 + (v ? v.length / CAD_VERTEX_WEIGHT : 0); }
      const bn = e.blockName(), blk = own(bn);
      if (!blk) return 1;
      let w = memo.get(bn);
      if (w === undefined) {
        memo.set(bn, 0);
        w = 0;
        if (depth <= CAD_EXPAND_DEPTH) for (const c of blk.entities()) w += one(c, depth + 1);
        memo.set(bn, w);
      }
      return w;
    };
    return e => one(e, 1);
  }
  /* 【追加 0.4641】ビューポートの用紙の枠 (pb) をモデルの座標へ戻した窓 (composeModelEntities の逆。用紙 = (モデル + offset) × scale)。
   *  線の太さ・点の印・丸めの分として、窓の大きさの 2 % を外へ広げる。写せない値なら null (窓で省かない) */
  static viewportWindow(pb: Bounds2D | null, xf: CoordinateTransform): Bounds2D | null {
    if (!pb || !(Math.abs(xf.scale) > 0) || !Number.isFinite(xf.scale)) return null;
    const x0 = pb.minX / xf.scale - xf.offsetX, x1 = pb.maxX / xf.scale - xf.offsetX;
    const y0 = pb.minY / xf.scale - xf.offsetY, y1 = pb.maxY / xf.scale - xf.offsetY;
    if (![x0, x1, y0, y1].every(Number.isFinite)) return null;
    const mx = Math.abs(x1 - x0) * 0.02, my = Math.abs(y1 - y0) * 0.02;
    return new Bounds2D(Math.min(x0, x1) - mx, Math.min(y0, y1) - my, Math.max(x0, x1) + mx, Math.max(y0, y1) + my);
  }
  /* 【追加 0.4641】ビューポートの窓 win に掛かりうる図形か (R1)。範囲を確かに決められる図形だけを省き、決められないもの
   *  (寸法・無限の線・点・ふくらみの大きいポリライン・フィット点だけのスプライン・中身の分からないブロックなど) はいつも残す。
   *  ブロックの範囲は入れ子をたどって 1 度だけ求める (覚えは呼ぶたびに作る) */
  static viewportKeep(win: Bounds2D | null, blocks: Record<string, CadBlock>, layerLt: (ln: string) => string = () => ''): (e: CadEntity) => boolean {
    if (!win) return () => true;
    return CadRenderer.viewportRanges(blocks, layerLt).keepIn(win);
  }
  /* 【追加 0.8361】viewportKeep の中身 (図形 1 つ・ブロックの範囲の求め方) を、ブロックの中の図形を見分ける所 (viewportPlacedCull) と分け合う */
  static viewportRanges(blocks: Record<string, CadBlock>, layerLt: (ln: string) => string = () => '') {
    const memo = new Map<string, Bounds2D | null>();   // null = 範囲を決められない (省かない)
    // own はブロックの名前から定義を引く (名前が Object の持ち物と重なっても誤らない)。lay は図形のレイヤ
    // (レイヤ 0 の図形は挿入したブロックのレイヤを受け継ぐ)。plain は線種が実線か
    const own = (n: string) => Object.hasOwn(blocks, n) ? blocks[n] : undefined;
    const lay = (e: CadEntity, inh: string) => { const l = String(e.properties()?.layerName ?? ''); return l === '0' && inh && inh !== '0' ? inh : l; };   // 図形のレイヤ。レイヤ 0 なら挿入した側のレイヤ inh を継ぐ
    const plain = (t: string) => { const u = String(t || '').trim().toUpperCase(); return u === '' || u === 'CONTINUOUS'; };
    // 【追加 0.8361】線種の名前ごと・レイヤごとに「実線か」を 1 度だけ求める (ブロックの中の図形も 1 つずつ見るようになったので)
    const ltSolid = new Map<string, boolean>(), layerSolid = new Map<string, boolean>();
    const solidOf = (e: CadEntity, inh: string) => {   // 実線だけで描く図形か (レイヤの線種も見る)
      const lt = String(e.properties()?.lineTypeName ?? '');
      let ok = ltSolid.get(lt);
      if (ok === undefined) ltSolid.set(lt, ok = plain(lt));
      if (ok || lt.trim().toUpperCase() !== 'BYLAYER') return ok;
      const ln = lay(e, inh);
      let ly = layerSolid.get(ln);
      if (ly === undefined) layerSolid.set(ln, ly = plain(layerLt(ln)));
      return ly;
    };
    // 図形 1 つの範囲。決められないものは null (窓の外でも省かない)
    const leaf = (e: CadEntity, inh: string): Bounds2D | null => {
      // 破線の線・円弧は、続けて描く次の図形へ破線の位相を引き継ぐ (_paintLine の connects) ので、窓の外でも省かない
      if (e instanceof CadLine || e instanceof CadArc) {
        if (!solidOf(e, inh)) return null;
      }
      // 文字は小さくても 4 画素より小さく描かない (_minFontPx) ので、縮めると窓の外の文字が窓の中まで伸びる。範囲は倍率しだいで決められない
      if (e instanceof CadText || e instanceof CadMtext) return null;
      if (e instanceof CadLine || e instanceof CadCircle || e instanceof CadArc || e instanceof CadSolid || e instanceof CadEllipse || e instanceof CadHatch || e instanceof CadWipeout) return CadRenderer.cullBounds(e);
      if (e instanceof CadSpline) return e.cpts.length ? CadRenderer.cullBounds(e) : null;   // 制御点の囲みは曲線を含む。フィット点は曲線がはみ出す
      if (e instanceof CadPolyline) {
        const vs = e.verticesArr;
        let b = CadRenderer.cullBounds(e), grow = 0;
        if (!b) return null;
        for (let i = 0; i < vs.length; i++) {   // ふくらみ (円弧) は頂点の外へ出る。弦 × |ふくらみ| / 2 だけ広げる (半円 = 1 まで)
          const bu = Math.abs(vs[i].bulge || 0);
          if (!bu) continue;
          if (!(bu <= 1)) return null;
          const q = vs[(i + 1) % vs.length]?.point, p = vs[i].point;
          if (p && q) grow = Math.max(grow, Math.hypot(q.x - p.x, q.y - p.y) * bu / 2);
        }
        if (grow > 0) b = new Bounds2D(b.minX - grow, b.minY - grow, b.maxX + grow, b.maxY + grow);
        return b;
      }
      return null;
    };
    const blockExt = (name: string, inh: string, depth: number): Bounds2D | null => {   // ブロックの中身の範囲 (決められなければ null)
      const key = name + '\u0000' + inh;
      if (memo.has(key)) return memo.get(key)!;
      memo.set(key, null);   // 自分を参照するブロックは決められない扱い
      const blk = own(name);
      let r: Bounds2D | null = null, ok = !!blk && depth <= CAD_EXPAND_DEPTH;
      if (ok) for (const e of blk!.entities()) {
        const b = e instanceof CadInsert ? insertExt(e, inh, depth + 1) : leaf(e, inh);
        if (!b) { ok = false; break; }
        r = r ? r.expand(b) : b;
      }
      const v = ok && r && CadDocument.finiteBounds(r) ? r : null;
      memo.set(key, v);
      return v;
    };
    const insertExt = (ins: CadInsert, inh: string, depth: number): Bounds2D | null => {   // 挿入した図形の範囲 (決められなければ null)
      const blk = own(ins.blockName());
      const ext = blk ? blockExt(ins.blockName(), lay(ins, inh), depth) : null;
      if (!blk || !ext) return null;
      const t = ins.rotation() * Math.PI / 180;
      const b = CadDocument.transformInsertBounds(ext, ins, blk, Math.cos(t), Math.sin(t));
      return CadDocument.finiteBounds(b) ? b : null;
    };
    // 図形 1 つの範囲の覚え。inh が効くのは線・円弧の線種だけなので、それ以外 (ふくらみを見るポリラインなど) を覚える
    const leafMemo = new Map<CadEntity, Bounds2D | null>();
    const leafM = (e: CadEntity, inh: string) => {   // 図形 1 つの範囲 (求めたものを覚えておく)
      if (e instanceof CadLine || e instanceof CadArc) return leaf(e, inh);
      let b = leafMemo.get(e);
      if (b === undefined) leafMemo.set(e, b = leaf(e, inh));
      return b;
    };
    const keepIn = (win: Bounds2D) => (e: CadEntity) => {   // 窓 win に掛かりうる図形かの見分けを作る
      const b = e instanceof CadInsert ? insertExt(e, '0', 1) : leaf(e, '0');
      return !b || (b.maxX >= win.minX && b.minX <= win.maxX && b.maxY >= win.minY && b.minY <= win.maxY);
    };
    return { keepIn, leaf: leafM, insertExt, lay };
  }
  /* 【追加 0.8361】用紙のビューポートで、モデルの図形を用紙へ写す (composeModelEntities) ときに、ブロックの中の図形も窓 (用紙の座標の pw) の外なら
   *  写さない見分け (DocumentPostProcessor.placedCull)。0.8351 までは窓の外を省くのはモデルの図形 (いちばん上の並び) だけで、図面全体を 1 つの
   *  ブロックにして置いた DWG・DXF (home floor plan: モデルの図形 13 個・展開して 11 万図形) は、窓の小さいビューポートでも 11 万図形を写した。
   *  省いた所には、いちばん上の並びと同じく印の点 (gapProps) を置き、次の同じレイヤの図形で破線の続きを切る。続けて省いたものは 1 つの印にまとめる。
   *  範囲を決められない図形 (文字・破線・寸法など) は今までどおり写す */
  static viewportPlacedCull(pw: Bounds2D, rg: ReturnType<typeof CadRenderer.viewportRanges>, gapProps: Map<object, string[]>, layersOf: (e: CadEntity) => string[], onCull: (e: CadEntity) => void) {
    let open: string[] | null = null;
    // 置き方 1 つごとに、窓をブロックの座標へ戻した囲み (q) とレイヤ (inh) を 1 度だけ求める。ブロックの中の図形の範囲 (ブロックの座標) が q に
    // 掛からなければ、置いた先でも窓に掛からない。置き方が潰れている (尺度 0) ・数でないときは見分けない (q = null)
    let lastIns: CadInsert | null = null, inh = '', q: Bounds2D | null = null;
    const prep = (ins: CadInsert, blk: CadBlock) => {   // 挿入の位置・回転・倍率を、中の図形を見分けられる形にしておく
      lastIns = ins; inh = rg.lay(ins, '0'); q = null;
      const t = ins.rotation() * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t), sx = ins.xScale(), sy = ins.yScale();
      const P = ins.position(), B = blk.basePoint();
      if (!(Math.abs(sx) > 0) || !(Math.abs(sy) > 0)) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [X, Y] of [[pw.minX, pw.minY], [pw.maxX, pw.minY], [pw.minX, pw.maxY], [pw.maxX, pw.maxY]]) {
        const dx = X - P.x, dy = Y - P.y;
        const u = (dx * c + dy * sn) / sx + B.x, v = (-dx * sn + dy * c) / sy + B.y;
        x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v);
      }
      if ([x0, y0, x1, y1].every(Number.isFinite)) q = new Bounds2D(x0, y0, x1, y1);
    };
    return {
      cull(e: CadEntity, ins: CadInsert, blk: CadBlock): CadEntity | null | undefined {   // ブロックの中の図形 e が窓の外か調べる (undefined = 描く、null = 飛ばす、点 = 飛ばした組の始まりの印)
        let out: boolean;
        if (e instanceof CadInsert) {
          const b = rg.insertExt(e, '0', 1);
          out = !!b && !(b.maxX >= pw.minX && b.minX <= pw.maxX && b.maxY >= pw.minY && b.minY <= pw.maxY);
        } else {
          if (ins !== lastIns) prep(ins, blk);
          const b = q ? rg.leaf(e, inh) : null;
          out = !!b && !(b.maxX >= q!.minX && b.minX <= q!.maxX && b.maxY >= q!.minY && b.minY <= q!.maxY);
        }
        if (!out) { open = null; return undefined; }
        onCull(e);
        const ls = e instanceof CadInsert ? layersOf(e) : [rg.lay(e, inh)];
        if (open) { open.push(...ls); return null; }
        const gp = EntityProperties.of('0', '\u0000qd-gap', '#000000', 'CONTINUOUS', 0.25);
        gapProps.set(gp, open = ls.slice());
        return new CadPoint(new Point2D(0, 0), gp);
      },
      seen() { open = null; },   // 飛ばした組をここで区切る (描く図形が間に入ったとき)
    };
  }
  /* 【追加 0.13901】ビューポートに写した図形の線種の尺度を、ビューポートの尺度 scale で割る (描くときに掛かる尺度を打ち消し、用紙の上の長さにする)。
   *  元の図形と分け合うことのある属性は写して変える。skip にある属性 (省いた所の印) はそのまま */
  static paperDashScale(ents: CadEntity[], scale: number, skip: Map<object, unknown>, originals: Set<CadEntity>) {
    if (!(scale > 0) || !Number.isFinite(scale) || scale === 1) return;
    const done = new Map<EntityProperties, EntityProperties>();
    for (const e of ents) {
      const p = e.properties();
      if (!p || skip.has(p) || originals.has(e)) continue;
      let q = done.get(p);
      if (!q) {
        q = Object.assign(Object.create(EntityProperties.prototype) as EntityProperties, p);
        q.ltScale = (p.ltScale || 1) / scale;
        done.set(p, q);
      }
      e._props = q;
    }
  }
  /* DXF・DWG の凍結した画層かを見分ける関数。凍結した画層に置いた挿入が無ければ null (描き方を変えない) */
  static frozenLayerFilter(doc: CadDocument): ((layer: string) => boolean) | null {
    const names = new Set(Object.values(doc.layers()).filter(l => l.frozen).map(l => l.name));
    if (!names.size) return null;
    const hit = (ents: CadEntity[]) => ents.some(e => e instanceof CadInsert && names.has(e.properties().layerName));
    const used = hit(doc.entities()) || doc.paperLayouts().some(p => hit(p.entities())) || Object.values(doc.blocks()).some(b => hit(b.entities()));
    return used ? n => names.has(n) : null;
  }
  static composeModelEntities(entities: CadEntity[], xf: CoordinateTransform, blocksMap: Record<string, CadBlock>) {   // モデルの図形を、紙に置く位置と倍率へ写す
    const dummyBlock = new CadBlock("__compose__", new Point2D(0, 0), entities);
    const tx = xf.offsetX * xf.scale,
      ty = xf.offsetY * xf.scale;
    const dummyInsert = new CadInsert("__compose__", new Point2D(tx, ty), xf.scale, xf.scale, 0, EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25));
    return DocumentPostProcessor.transformInsertEntities(dummyInsert, dummyBlock, blocksMap, 0);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.706】ハッチングの方式で塗る輪を選ぶ。輪の入れ子の深さ (ほかの輪の中にいくつ入っているか) を 1 度だけ数えて図形に覚える
  static hatchLoopsForStyle(ent: CadHatch & { __styleLoops?: Point2D[][] }, loops: Point2D[][]) {
    if (ent.__styleLoops) return ent.__styleLoops;
    const inside = (p: Point2D, poly: Point2D[]) => {   // 点が多角形の中にあるか
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    const depth = loops.length > 400 ? loops.map(() => 0) : loops.map((l, i) => loops.reduce((n, o, k) => n + (k !== i && inside(l[0], o) ? 1 : 0), 0));
    const max = ent.style === 2 ? 0 : 1;
    return (ent.__styleLoops = loops.filter((_, i) => depth[i] <= max));
  }
  // 【追加 0.706】ハッチの模様の線の組を引く (クリップは呼ぶ側で済ませてある)。線の数は組ごとに 2,000 本まで
  drawHatchPatLines(ctx: CanvasRenderingContext2D, lines: HatchPatLine[], b: Bounds2D) {
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const diag = Math.hypot(b.maxX - b.minX, b.maxY - b.minY);
    const k = Math.abs(this.view.scale);
    // 【変更 0.4661】線は、引く範囲 (ハッチングの囲みと画面の近く _cullRect の重なり) の 4 隅に掛かる本だけを、4 隅の間の長さだけ引く (R1)。
    //   0.4641 までは、囲みの対角線の長さ (diag) を半径にした円に入る本を、真ん中から前後に diag ずつ (囲みの 2 倍以上の長さ) 引いた。
    //   破線は長さに比例して刻むので、縮めて細かい破線になったハッチングや、拡大して画面より大きいハッチングで描くのに時間がかかった。
    //   引く所は塗りの形で切ってある (呼ぶ側の clip) ので、見える線と破線の位相 (周期の頭を基準点からの距離でそろえる) は同じ
    const R = this._hatchSpanRect(b);
    if (!R) return;
    const pad = k > 0 ? 2 / k : 0;   // 端の 2 画素 (線の端を切り口の外に置く)
    // 点 (px, py) を通る向き (vx, vy) の直線が、切り口 R の中を通る範囲
    const range = (px: number, py: number, vx: number, vy: number) => CadRenderer.projRange(R, px, py, vx, vy);
    for (const l of lines) {
      const r = l.a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r), nx = -uy, ny = ux;
      const sp = l.dx * nx + l.dy * ny, along = l.dx * ux + l.dy * uy;   // 次の線までの間隔と、線の向きへのずれ
      if (!(Math.abs(sp) > diag / 2000)) continue;
      const dash = l.dash.length ? l.dash.map(d => Math.max(Math.abs(d) * k, d === 0 ? 0.5 : 0.01)) : [];
      const period = l.dash.reduce((s, d) => s + Math.abs(d), 0);
      ctx.setLineDash(dash.length >= 2 ? dash : []);
      const scrP = dash.length >= 2 && k > 0 ? dash.reduce((a, d) => a + d, 0) / k : 0;   // 画面の破線の周期 (モデルの長さ)
      // 【修正 0.4361】線の番号の始まりがとても大きい (模様の基準点が 1e300 など。壊れた・おかしな値の図面) と、i++ で値が変わらず
      //   (2^53 を超えた数は 1 足しても同じ)、無限大では i <= 終わりがいつまでも成り立ち、描くのが終わらず画面が止まった。
      //   始まりが有限で 2^52 以内のときだけ引く (本数は上の間隔の下限で 2,000 本ほどまで)
      const [n0, n1] = range(l.x, l.y, nx, ny);
      const i0 = Math.floor(Math.min(n0 / sp, n1 / sp)), i1 = Math.ceil(Math.max(n0 / sp, n1 / sp));
      if (!(Math.abs(i0) <= 2 ** 52) || !(Math.abs(i1) <= 2 ** 52)) continue;
      for (let i = i0; i <= i1; i++) {
        const ox = l.x + l.dx * i, oy = l.y + l.dy * i;   // この線の基準点 (破線の始まり)
        const [ta, tb] = range(ox, oy, ux, uy);
        // 始まりは 0.4641 までと同じ点 (図の真ん中に近い所から diag 戻って破線の周期の頭にそろえた所) から、画面の破線の周期
        //   (点は 0.5 画素などに広げるので、模様の周期 × 倍率とは違う) の整数倍だけ進めた所。破線の位置が画素まで同じになる
        const t0 = (cx - ox) * ux + (cy - oy) * uy;
        const so = period > 0 ? t0 - diag - ((t0 - diag) % period + period) % period : t0 - diag;
        const s0 = scrP > 0 ? so + Math.max(0, Math.floor((ta - pad - so) / scrP)) * scrP : Math.max(so, ta - pad);
        const w1 = this.toScreen(ox + ux * s0, oy + uy * s0, this._scratchPt1);
        const w2 = this.toScreen(ox + ux * (tb + pad), oy + uy * (tb + pad), this._scratchPt2);
        ctx.beginPath(); ctx.moveTo(w1[0], w1[1]); ctx.lineTo(w2[0], w2[1]); ctx.stroke();
      }
      void along;
    }
    ctx.setLineDash([]);
  }
  /* 【追加 0.4661】ハッチングの線を引く範囲: 囲み b と、画面の近く (_cullRect、図面が画面に収まるときは無い) の重なり。重ならなければ null */
  _hatchSpanRect(b: Bounds2D): { minX: number; minY: number; maxX: number; maxY: number } | null {
    const cr = this._cullRect;
    const r = cr ? { minX: Math.max(b.minX, cr.minX), minY: Math.max(b.minY, cr.minY), maxX: Math.min(b.maxX, cr.maxX), maxY: Math.min(b.maxY, cr.maxY) } : b;
    return r.minX <= r.maxX && r.minY <= r.maxY ? r : null;
  }
  /* 【追加 0.4661】矩形 R の 4 隅を、点 (px,py) からの向き (vx,vy) へ写した値の [最小, 最大] */
  static projRange(R: { minX: number; minY: number; maxX: number; maxY: number }, px: number, py: number, vx: number, vy: number): [number, number] {
    const a = (R.minX - px) * vx, c = (R.maxX - px) * vx, d = (R.minY - py) * vy, e = (R.maxY - py) * vy;
    return [Math.min(a, c) + Math.min(d, e), Math.max(a, c) + Math.max(d, e)];
  }
  // 【追加 0.706】モデルの図形を点 c のまわりに deg 度回す (部分図の展開と同じ変換を使う。文字・円弧の向きも合う)
  static twistEntities(doc: CadDocument, deg: number, c: Point2D) {
    return CadRenderer.moveEntities(doc, doc.entities(), c, c, 1, deg);
  }
  static moveEntities(doc: CadDocument, ents: CadEntity[], from: Point2D, to: Point2D, sy: number, deg: number) {
    const blk = new CadBlock('*VIEWTWIST', from, ents);
    return DocumentPostProcessor.transformInsertEntities(new CadInsert('*VIEWTWIST', to, 1, sy, deg, EntityProperties.of('0', '0', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER)), blk, doc.blocks(), 0);
  }
  /* ビューポートの見る向き (tilt) と傾き (twist) をモデルの図形に当てる。順は 向きの回転 → 縦を縮める → ビューの傾き (どれも目標点が中心) */
  static viewEntities(doc: CadDocument, vp: CadViewport) {
    const c = vp.target || new Point2D(0, 0), t = vp.tilt;
    if (!t) return CadRenderer.twistEntities(doc, vp.twist || 0, c);
    let ents: CadEntity[] = t.rot ? CadRenderer.moveEntities(doc, doc.entities(), c, c, 1, t.rot) : doc.entities();
    ents = CadRenderer.moveEntities(doc, ents, c, new Point2D(c.x, c.y + t.dy), t.k, 0);
    return vp.twist ? CadRenderer.moveEntities(doc, ents, c, c, 1, vp.twist) : ents;
  }
  /* 【追加 0.1233】JWW のランダム線の設定 (線種 11〜15 の線・円・円弧で、見出しに形があるときだけ)。
     【変更 0.12991】振幅とピッチは用紙の mm (印刷の値。mm が true)。分からない図面だけ画面の値 (画素) */
  _jwwRandom(ent: CadEntity): { pattern: number; wide: number; pitch: number; mm?: boolean } | null {
    const rl = this.doc && this.doc._jww && this.doc._jww.randomLines;
    if (!rl || !(ent instanceof CadLine || ent instanceof CadArc || ent instanceof CadCircle)) return null;
    const a = ent._props?.penAttr;
    if (!(a >= 11 && a <= 15)) return null;
    const v = rl[a - 11];
    if (!v) return null;
    if (v.ampMm! > 0 && v.stepMm! > 0) return { pattern: v.pattern, wide: v.ampMm!, pitch: v.stepMm!, mm: true };
    return v.wide > 0 ? v : null;
  }
  /*
   * 【変更 0.12991】画面の折れ線を Jw_cad のランダム線にする (仕様書 5.2・5.3)。進む向きの軸 (x・y の変化が大きいほう) で
   * ピッチ × (1.41 − 0.4 × 傾き) ごとに、形 (32 ビット) を上のビットから 1 つずつ使い、もう一方の軸を 0 なら下・右、1 なら上・左へ振幅だけずらす。
   * 始点と終点はずらさない。unit は mm の値を画素にする倍率。振れが 0.25 画素に足りないときと点が多すぎるときは元のまま
   */
  static randomWave(pts: number[][], rl: { pattern: number; wide: number; pitch: number; mm?: boolean }, unit = 1): number[][] {
    const z = rl.mm ? unit : 1;
    const amp = rl.wide * z, base = rl.pitch * z;
    if (!(amp >= 0.25) || !(base > 0)) return pts;
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (total / Math.max(2, base) > 20000) return pts;
    const out: number[][] = [pts[0]];
    let k = 0, need = 1;   // need: 次の折れ点までの残り (間隔を 1 とする)
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const dx = x1 - x0, dy = y1 - y0, ax = Math.abs(dx), ay = Math.abs(dy);
      const major = Math.max(ax, ay);
      if (!(major > 0)) continue;
      const u = major / Math.max(2, base * (1.41 - 0.4 * (Math.min(ax, ay) / major)));
      let pos = 0;
      while (pos + need < u - 1e-9) {
        pos += need; need = 1;
        const t = pos / u, off = ((rl.pattern >>> (31 - (k % 32))) & 1) === 1 ? -amp : amp;
        out.push(ax >= ay ? [x0 + dx * t, y0 + dy * t + off] : [x0 + dx * t + off, y0 + dy * t]);
        k++;
      }
      need -= u - pos;
    }
    if (out.length === 1) return pts;
    out.push(pts[pts.length - 1]);
    return out;
  }
  /* 【追加 0.12991】Jw_cad の点線・鎖線の直線: 進む向きの軸の長さに模様が整数個 (切り捨て、最小 1) 入るようにする、模様の長さの倍率。
     scale は図面の座標を画素にする倍率、unit は模様の 1 (mm) の画素 */
  static jwwDashFactor(pattern: number[], dx: number, dy: number, scale: number, unit: number): number {
    let sum = 0, max = 0;
    for (const d of pattern) { const a = Math.abs(d); sum += a; if (a > max) max = a; }
    const one = sum * unit, major = Math.max(Math.abs(dx), Math.abs(dy)) * scale, len = Math.sqrt(dx * dx + dy * dy) * scale;
    if (!(max * unit >= 1) || !(major > 0) || !Number.isFinite(len)) return 1;
    return len / (Math.max(1, Math.floor(major / one + 1e-9)) * one);
  }
  /* 【追加 0.12991】Jw_cad の画面の模様 (画面の画素) を canvas の単位にする。Jw_cad は拡大しても画素で同じ長さに描く */
  static jwwScreenDash(px: number[] | undefined): number[] | undefined {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (!px || dpr === 1) return px;
    // 【変更 0.14061】同じ模様には同じ配列を返す (命令の束と GPU の模様の表が、図形の数だけ増えないように)
    let m = CadRenderer._screenDashMemo.get(px);
    if (!m || m.dpr !== dpr) { m = { dpr, arr: px.map((v) => v / dpr) }; CadRenderer._screenDashMemo.set(px, m); }
    return m.arr;
  }
  static _screenDashMemo = new WeakMap<number[], { dpr: number; arr: number[] }>();
  /* 【追加 0.14061】Jw_cad の画面の直線の点線: 長さ len (画素) に模様が整数個 (切り捨て、最小 1) 入るようにする、模様の長さの倍率 (common/draw.rs・cad-gl と同じ) */
  static jwwScreenFit(pattern: number[], len: number): number {
    let p = 0;
    for (const d of pattern) p += Math.abs(d);
    return p > 0 && len > 0 && Number.isFinite(len) ? len / (Math.max(1, Math.floor(len / p + 1e-6)) * p) : 1;
  }
  static JWW_SCREEN_FIT = -1e30;   // 命令の束の線種の尺度の欄の印: 画面の模様を直線の長さに合わせて伸ばす (cad/common/draw.rs・cad/common/gl.rs と同じ)
  static isJwwCurve(e: CadEntity) { return e instanceof CadCircle || e instanceof CadArc || e instanceof CadEllipse; }
  /*
   * 【追加 0.13891】Jw_cad の画面の円・円弧の点線の刻み (Jw_cad の画面で画素を数えた): 模様は直線と同じ並びで、曲線の上の長さは横と縦の動きの
   *   大きい方で数え、始角から反時計回りに通して続ける。楕円も同じと考える (推測)。pt は媒介変数から画面の点、t0〜t1 は描く範囲 (t0 < t1)、
   *   len はおよその長さ (画素)。線を引く区間の [始め, 終わり] の並びを返す。区間が多すぎる大きさは null (canvas の破線で描く)
   */
  static jwwCurveDashes(pt: (t: number) => number[], t0: number, t1: number, pattern: number[], len: number): number[][] | null {
    const arr = pattern.length % 2 ? pattern.concat(pattern) : pattern;
    const sum = arr.reduce((a, b) => a + b, 0);
    if (!(sum >= 1) || !(len >= 0) || !(t1 > t0) || len > 40000 || len / sum > 4000) return null;
    const n = Math.max(8, Math.ceil(len / 3));
    const out: number[][] = [];
    let i = 0, remain = arr[0], start = t0, ta = t0, prev = pt(t0);
    for (let k = 1; k <= n; k++) {
      const t = t0 + (t1 - t0) * k / n, p = pt(t);
      let d = Math.max(Math.abs(p[0] - prev[0]), Math.abs(p[1] - prev[1]));
      while (d > 0 && d >= remain) {
        ta += (t - ta) * (remain / d);
        d -= remain;
        if (i % 2 === 0) out.push([start, ta]);
        i = (i + 1) % arr.length;
        remain = arr[i];
        if (i % 2 === 0) start = ta;
      }
      remain -= d;
      ta = t; prev = p;
    }
    if (i % 2 === 0 && t1 - start > 1e-9) out.push([start, t1]);
    return out;
  }
  _paintJwwCurveDash(ent: CadCircle | CadArc | CadEllipse, pattern: number[]) {
    const ctx = this.ctx, TAU = Math.PI * 2;
    const c = this.toScreen(ent.center().x, ent.center().y), cx = c[0], cy = c[1];
    const ccw = (from: number, to: number) => { const s = ((to - from) % TAU + TAU) % TAU; return s > 1e-12 ? s : TAU; };
    let a: number, b: number, rot = 0, t0 = 0, t1 = TAU;
    if (ent instanceof CadEllipse) {
      const me = ent.majorAxisEndpoint();
      rot = Math.atan2(me.y, me.x);
      a = Math.hypot(me.x, me.y) * this.view.scale; b = Math.abs(a * ent.minorRatio());
      t0 = ent.startParam(); t1 = t0 + ccw(t0, ent.endParam());
    } else {
      a = b = Math.abs(ent.radius() * this.view.scale);
      if (ent instanceof CadArc) {
        const s = ent.startAngle() * Math.PI / 180, e = ent.endAngle() * Math.PI / 180;
        t0 = ent.isCw ? e : s; t1 = t0 + ccw(t0, ent.isCw ? s : e);
      }
    }
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const pt = (t: number) => { const u = a * Math.cos(t), v = b * Math.sin(t); return [cx + u * cos - v * sin, cy - (u * sin + v * cos)]; };
    const arc = (from: number, to: number) => {
      if (ent instanceof CadEllipse) ctx.ellipse(cx, cy, a, b, -rot, -from, -to, true);
      else ctx.arc(cx, cy, a, -from, -to, true);
    };
    const dashes = CadRenderer.jwwCurveDashes(pt, t0, t1, pattern, Math.max(a, Math.abs(b)) * (t1 - t0));
    ctx.beginPath();
    if (dashes) for (const [from, to] of dashes) { const p = pt(from); ctx.moveTo(p[0], p[1]); arc(from, to); }
    else {   // 大きすぎる弧は canvas の破線
      ctx.setLineDash(pattern);
      this._lastDashKey = pattern.join(',');
      const p = pt(t0); ctx.moveTo(p[0], p[1]); arc(t0, t1);
    }
    ctx.stroke();
    this._dashLastPoint = null;
    this._dashLastLineType = null;
  }
  static JWW_STRETCH = /^JWW_(DOT[1-3]|CHAIN[1-4]|W[6-9]|SXF\d+)$/;   // 【追加 0.12991】伸び縮みさせる線種 (2〜8・16〜19)
  // 【追加 0.12991】JWW・JWC の字幅は Shift_JIS のバイト数 (英数字と半角カナが半分、ほかは全角)
  static isJwwFullChar(ch: string) {
    const c = ch.codePointAt(0) ?? 0;
    return (c >= 0x100 && !(c >= 0xFF61 && c <= 0xFF9F)) || '§¨°±´¶×÷'.includes(ch);
  }
  // 【追加 0.103】CADの等幅組版判定。全角(CJK・かな・全角英数・全角記号)は
  // 文字高と同じ幅、それ以外(半角英数記号・半角カナ)は文字高の半分を占める。
  static isFullWidthChar(ch: string) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x1100) return false;
    return (c >= 0x1100 && c <= 0x115F) ||
      (c >= 0x2E80 && c <= 0x303E) ||
      (c >= 0x3041 && c <= 0x33FF) ||
      (c >= 0x3400 && c <= 0x4DBF) ||
      (c >= 0x4E00 && c <= 0x9FFF) ||
      (c >= 0xA000 && c <= 0xA4CF) ||
      (c >= 0xAC00 && c <= 0xD7A3) ||
      (c >= 0xF900 && c <= 0xFAFF) ||
      (c >= 0xFE10 && c <= 0xFE19) ||
      (c >= 0xFE30 && c <= 0xFE6F) ||
      (c >= 0xFF00 && c <= 0xFF60) ||
      (c >= 0xFFE0 && c <= 0xFFE6) ||
      (c >= 0x20000 && c <= 0x3FFFD);
  }
  // -------------------------------------------------------------------------------------------------
  // 図形 1 個を canvas に描く。ここが描画の最下層。
  //
  // ent        … 展開済みの図形 (CadLine / CadText / CadArc …)
  // layerColor … その図形が属するレイヤの色。図形の色が ByLayer の
  //              ときの実際の色になる。
  // compositionScale … 用紙合成でジオメトリに掛けた倍率。
  //
  // 座標変換は toScreen() が持つので、ここでは「色・線幅・線種」を
  // 決めてから種類ごとの描画に振り分ける、という役割分担にしている。
  /* 【追加 0.3436】画面 (印刷の描き先でも) を十分に覆う四角 (x, y, 幅, 高さ)。反転の切り抜き・文字の枠を空ける塗りに使う */
  _coverRect(): [number, number, number, number] {
    const c = this.canvas as HTMLCanvasElement | null | undefined;
    const w = Math.max(c?.width || 0, c?.clientWidth || 0, 1), h = Math.max(c?.height || 0, c?.clientHeight || 0, 1);
    const pad = Math.max(w, h) * 64;
    return [-pad, -pad, w + 2 * pad, h + 2 * pad];
  }
  // 図形 1 つを描く入口。隠した色・線種は飛ばし、切り抜き (XCLIP) を当て、種類ごとの描き方に渡す
  renderEntity(ent: CadEntity, layerColor: CadColor, compositionScale = 1.0) {
    if (this.styleFilter?.hides(ent, layerColor)) return;   // 【追加 0.3343】色・線種で隠したもの
    const ctx = this.ctx;
    // 【追加 0.1185】ブロックの切り抜き (XCLIP) の付いた図形は、境界の多角形 (入れ子なら全部) で切り抜いて描く
    const clips = this._inClip ? undefined : DocumentPostProcessor.clips.get(ent);
    if (clips) {
      ctx.save();
      for (const poly of clips) {
        ctx.beginPath();
        // 【追加 0.3436】反転した切り抜きは、画面より広い四角と境界を 1 つおきで切り、境界の外だけを残す
        const inv = DocumentPostProcessor.invClips.has(poly);
        if (inv) { const r = this._coverRect(); ctx.rect(r[0], r[1], r[2], r[3]); }
        poly.forEach((q, i) => { const p = this.toScreen(q.x, q.y); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.closePath();
        if (inv) ctx.clip('evenodd'); else ctx.clip();
      }
      this._inClip = true;
      try { this.renderEntity(ent, layerColor, compositionScale); } finally {
        this._inClip = false;
        ctx.restore();
        this._lastLineWidth = undefined; this._lastColor = undefined; this._lastDashKey = undefined;   // restore で戻った ctx の状態と控えを合わせる
      }
      return;
    }
    // サムネイルかどうかに関わらず常に適用する（以前はサムネイルのみだった）
    // 【変更 0.115】色の解決もテーマに従う。背景を黒にしたのに
    // 「白地向けの色」で描くと、白い線が黒地に沈んで見えなくなる。
    // 【追加 0.758】JWW の図形は、設定で jw_cad の画面の色を選んだときだけその色 (jwwScreenColor) で描く
    let color = CadRenderer.entityColor(ent.properties(), layerColor, this.theme, JwwColor.current);
    // 【追加 0.3402】JWW・JWC の補助線種と表示のみレイヤ (jwwVisibility)
    const jw = this.doc && this.doc._jww;
    if (jw) {
      const v = CadRenderer.jwwVisibility(ent, jw, JwwColor.current === 'screen' && !(this as unknown as { _printing?: boolean })._printing);
      if (v === false) return;
      if (typeof v === 'string') color = CadRenderer.resolveDisplayColor(v, this.theme);
    }
    if (this._diff && this.diffRef) color = diffColor(this._diff.state.get(ent), this.theme) || color;   // 【追加 0.3345】重ね比べの差の色
    // 線幅（LineWeight）の解決とスケール適用。
    // 【重大バグ修正】線幅はエンティティのジオメトリとは別の名前参照値であり、
    // 用紙合成によるジオメトリの縮小(compositionScale)を受けないため、
    // view.scaleだけでなくcompositionScaleも掛けて実際の見た目の太さに合わせる。
    const lw = this.resolveStrokeWidth(ent);
    const effectiveScale = this.view.scale * compositionScale;
    // 【重要な挙動変更 v0.89】0.88 は線幅に view.scale を掛けていたため、
    // 拡大するほど線が太くなり、少し拡大しただけで図面が黒く潰れていた
    // (AutoCAD 等の CAD ビューワは既定でズームしても画面上の線の太さを
    //  変えない)。基準をフィット時のスケール(fitScale)に固定し、
    // 線幅の相対関係(0.13/0.18/0.25/0.35mm…)だけを保つ。
    // scaleLineWeight=true にすると従来どおり実寸追随になる。
    const pol = this._lwPolicy();
    // 【修正 0.106】mm → 図面単位 の換算を入れ、線幅を表示しない図面では
    // 一律の細線にする。上限もキャンバスの大きさに対する割合で決める
    // (従来は固定 8px で、A1 相当の図面でも 8px は 5mm 以上に相当した)。
    // 【修正 0.601】図面の単位が分からない形式 (mmPerUnit が 1 のまま) では、シートの用紙の単位で換算する。印刷は別に換算している
    const unitMm = pol.mmPerUnit === 1 && !(this as any)._printing ? (this._paperMmPerUnit || 1) : pol.mmPerUnit;
    const lwScale = (this.scaleLineWeight ? effectiveScale : (this.fitScale * compositionScale)) / unitMm;
    // 【変更 0.209】印刷では上限を設けない (紙の上の mm のまま。1.4 mm の線が 0.84〜1.2 mm に細っていた)
    const cap = (this as any)._printing ? Infinity : Math.max(2, Math.min(6, (this.canvas.width || 900) * 0.004));
    const fixedPx = pol.pxPerMm && !this.scaleLineWeight && !(this as any)._printing ? Math.min(8, 1 + (lw - (pol.pxBaseMm || 0)) * pol.pxPerMm) : 0;   // 【追加 0.596】
    const newLineWidth = this.isThumbnail ? 1.0 : fixedPx ||
      (pol.show ? Math.min(cap, Math.max(0.6, lw * lwScale)) : 1.0);
    if (this._lastLineWidth !== newLineWidth) {
      ctx.lineWidth = newLineWidth;
      this._lastLineWidth = newLineWidth;
    }
    // 線種（LineType）の解決と適用
    const dashPattern = this.resolveDashArray(ent);
    let finalDashPattern: number[] | null = null;
    let dashKey = '';
    // 【追加 0.2161】線種ごとに、最後に換算した尺度と結果を覚えておく。0.2141 までは破線の図形ごとに配列を 2 つ作り、
    //   比べるための文字 (join) も毎回作っていた。尺度 (表示の倍率 × 用紙の縮め × 図形の線種の尺度) が同じなら結果も同じ
    let lts0 = dashPattern ? (ent.properties().ltScale || 1) * this._ltMul : 1;
    // 【追加 0.12991】Jw_cad の点線・鎖線の直線は、整数個の模様が入るように伸び縮みさせる
    const stretched = !!(dashPattern && jw && jw.dashStretch && ent instanceof CadLine && CadRenderer.JWW_STRETCH.test(ent.properties().lineTypeName));
    // 【追加 0.12991】Jw_cad の点線・鎖線: 印刷はドット単位の図面の長さに直し、画面は 1 ドットを 1 画素より小さくしない
    const jwwDash = !!(dashPattern && jw && jw.dashStretch && CadRenderer.JWW_STRETCH.test(ent.properties().lineTypeName));
    const printing = !!(this as unknown as { _printing?: boolean })._printing;
    if (jwwDash && printing && !ent.properties().lineTypeName.startsWith('JWW_SXF')) lts0 *= jw!.dashPrint || 1;   // 【変更 0.14351】SXF の線種は線幅の単位によらない
    if (stretched) {
      const e = ent as CadLine, s = e.start(), t = e.end();
      lts0 *= CadRenderer.jwwDashFactor(dashPattern!, t.x - s.x, t.y - s.y, this.view.scale, effectiveScale * lts0);
    }
    // 【追加 0.12991】画面の Jw_cad の点線・鎖線は、見出しの画面の模様 (画素) のまま描く (拡大しても同じ長さ)
    const screenPx = !printing && jw?.dashStretch ? CadRenderer.jwwScreenDash(jw.screenDash?.[ent.properties().lineTypeName]) : undefined;
    const memo = dashPattern && !screenPx ? this._dashMemo.get(dashPattern) : undefined;
    // 【追加 0.13891】画面の Jw_cad の点線の円・円弧・楕円は canvas の破線 (実際の長さで刻む) を使わず、下で 1 本ずつの弧に分けて描く
    const curveDash = screenPx && CadRenderer.isJwwCurve(ent) ? screenPx : undefined;
    if (curveDash) { /* 実線のまま (dashKey は空) */ }
    else if (screenPx) {
      // 【追加 0.14061】画面の直線は、模様が整数個入るように伸ばす (線ごとに先頭から)
      if (ent instanceof CadLine) { const s = ent.start(), t = ent.end(), f = CadRenderer.jwwScreenFit(screenPx, Math.hypot(t.x - s.x, t.y - s.y) * this.view.scale); finalDashPattern = screenPx.map((v) => v * f); }
      else finalDashPattern = screenPx;
      dashKey = finalDashPattern.join(',');
    }
    else if (dashPattern && memo && memo.scale === effectiveScale && memo.lts === lts0) { finalDashPattern = memo.arr; dashKey = memo.key; }
    else if (dashPattern) {
      // 【重大バグ修正】以前は各セグメントを個別にmax(0.5,...)でクランプしており、
      // かつcompositionScaleを考慮していなかった。DOT([0.5,-4]のような8倍比の
      // パターン)を大きな図面全体を用紙合成して縮小表示する際、線種パターンの値は
      // (エンティティ本体のジオメトリと違って)未縮小のまま読まれるため、
      // view.scaleのみを掛けると本来より大幅に大きい点・間隔になり、結果的に
      // 「点がまばらに散る」はずの線種が「密な点描」のように見えていた。
      // compositionScaleも掛けてエンティティ本体と同じ縮尺に揃えた上で、
      // パターン全体の比率を保ったまま最低限見える大きさへ一括拡大する。
      const lts = lts0;   // 【追加 0.952】図形の線種の尺度 (DXF の 48)。全体の $LTSCALE は読むときに掛けてある
      const scaled = dashPattern.map((d: number) => Math.abs(d) * effectiveScale * lts);
      // 【変更 0.857】最大値は 1 つずつ比べて取る。Math.max(...scaled) は要素が約 12 万個を超えると引数が多すぎて RangeError になり、
      // その線種の図形で描画が止まって図面が出なかった (0.418 のレビューの U18。読み取り側でも個数を切る)
      let maxSeg = 0;
      for (const d of scaled) if (d > maxSeg) maxSeg = d;
      const MIN_VISIBLE = 1.0;
      let minSeg = maxSeg;
      for (const d of scaled) if (d > 0 && d < minSeg) minSeg = d;
      const base = jwwDash && !printing ? minSeg : maxSeg;   // 【変更 0.12991】Jw_cad の画面は、いちばん短い区間も 1 画素にする
      finalDashPattern = (base > 0 && base < MIN_VISIBLE) ?
        scaled.map((d: number) => d * (MIN_VISIBLE / base)) :
        scaled.map((d: number) => Math.max(0.3, d));
      if ((this.doc as { _dcz?: unknown } | null)?._dcz && !printing) finalDashPattern = finalDashPattern.map((d: number, i: number) => i % 2 ? d : Math.max(1, d));   // DynaCAD の画面の点は 1 画素より短くしない (ぼけて見えない)
      dashKey = finalDashPattern.join(',');
      this._dashMemo.set(dashPattern, { scale: effectiveScale, lts: lts0, arr: finalDashPattern, key: dashKey });
    }
    {
      if (this._lastDashKey !== dashKey) {
        ctx.setLineDash(finalDashPattern || []);
        this._lastDashKey = dashKey;
      }
    }
    // 【機能追加】複数の短い線分・円弧が連続して1本の手描きストロークを
    // 形成している場合、mathacad(SvgRenderer.java)も含め、これまでは
    // セグメントごとに独立してダッシュパターンの位相を0からリセットしていた。
    // これだと本来なめらかに見えるべき手描き曲線が、セグメントの継ぎ目ごとに
    // 途切れた密な破線に見えてしまう(実データで確認済み)。直前に描画した
    // 図形の終点と今回の図形の始点がほぼ一致し、かつ同じ線種であれば、
    // 位相(lineDashOffset)を引き継ぐことで継ぎ目のない連続した見た目にする。
    let dashSegStart = null,
      dashSegEnd = null,
      dashSegLenPx = 0;
    const ltName = ent.properties().lineTypeName;
    if (finalDashPattern && (ent instanceof CadLine || ent instanceof CadArc)) {
      if (ent instanceof CadLine) {
        dashSegStart = ent.start();
        dashSegEnd = ent.end();
        dashSegLenPx = dashSegStart.distanceTo(dashSegEnd) * this.view.scale;
      } else {
        const c = ent.center(),
          r = ent.radius();
        const saRad = ent.startAngle() * Math.PI / 180,
          eaRad = ent.endAngle() * Math.PI / 180;
        dashSegStart = new Point2D(c.x + r * Math.cos(saRad), c.y + r * Math.sin(saRad));
        dashSegEnd = new Point2D(c.x + r * Math.cos(eaRad), c.y + r * Math.sin(eaRad));
        let sweep = ent.isCw ? (saRad - eaRad) : (eaRad - saRad);
        // 【修正 0.439】足し引きの繰り返しでなく剰余で 0〜2π に収める。角度がとても大きい (Infinity・1e17 など) と、
        // 0.418 までの while が終わらず画面が固まった。有限でなければ破線の位相は引き継がない。
        const TAU = Math.PI * 2;
        if (!Number.isFinite(sweep)) sweep = 0;
        else if (sweep < 0) { sweep %= TAU; if (sweep < 0) sweep += TAU; }
        else if (sweep > TAU) { sweep %= TAU; if (sweep === 0) sweep = TAU; }
        dashSegLenPx = Math.abs(r) * sweep * this.view.scale;
      }
      const EPS_PX = 1.5; // 画面上でこの距離未満なら「同じ点」とみなす
      const connects = !stretched && !(screenPx && ent instanceof CadLine) && this._dashLastPoint && this._dashLastLineType === ltName &&
        Math.hypot(dashSegStart.x - this._dashLastPoint.x, dashSegStart.y - this._dashLastPoint.y) * this.view.scale < EPS_PX;
      const totalLen = finalDashPattern.reduce((a, b) => a + b, 0);
      ctx.lineDashOffset = (connects && totalLen > 0) ? (this._dashPhaseOffset % totalLen) : 0;
    } else {
      ctx.lineDashOffset = 0;
      // ダッシュ対象外の図形が挟まった場合は連続性を打ち切る
      this._dashLastPoint = null;
      this._dashLastLineType = null;
    }
    // 【追加 0.1182】透明度 (DXF の 440・DWG の色の透明度。無ければ画層の値)。半透明の塗りの下の線が見えるようにする
    const pa = ent.properties().alpha, alpha = (pa !== undefined && pa >= 0) ? pa : (this._layerAlpha ?? 1);
    const colorStr = CadRenderer.withAlpha(color || '#000000', alpha);
    if (this._lastColor !== colorStr) {
      ctx.strokeStyle = colorStr;
      ctx.fillStyle = colorStr;
      this._lastColor = colorStr;
    }
    // 【追加 0.1233】JWW のランダム線 1〜5 (線種 11〜15) の線・円・円弧は、見出しの形と画面の振幅・ピッチ (画素) で波立たせて描く
    const rl = this._jwwRandom(ent);
    // 【変更 0.1673】種類ごとの描き方は _paint… (16 個) に分けた。ここまでで線の太さ・線種・色を決め、ここからは振り分けだけ。
    //   0.1672 までは 686 行の 1 つの関数だった (描く手順は同じ。見本の図面で canvas への命令の並びが同じことを確かめた)
    if (rl) this._paintJwwRandom(ent, rl, effectiveScale);
    else if (curveDash) this._paintJwwCurveDash(ent as CadCircle | CadArc | CadEllipse, curveDash);
    else if (ent instanceof CadLine) this._paintLine(ent, dashSegEnd, dashSegLenPx, ltName);
    else if (ent instanceof CadCircle) this._paintCircle(ent);
    else if (ent instanceof CadArc) this._paintArc(ent, dashSegEnd, dashSegLenPx, ltName);
    else if (ent instanceof CadPolyline) this._paintPolyline(ent);
    else if (ent instanceof CadSolid) this._paintSolid(ent);
    else if (ent instanceof CadXline) this._paintXline(ent);
    else if (ent instanceof CadWipeout) this._paintWipeout(ent);
    else if (ent instanceof CadPoint) this._paintPoint(ent, effectiveScale);
    else if (ent instanceof CadText) this._paintText(ent, effectiveScale);
    else if (ent instanceof CadMtext) this._paintMtext(ent, layerColor);
    else if (ent instanceof CadEllipse) this._paintEllipse(ent);
    else if (ent instanceof CadSpline) this._paintSpline(ent);
    else if (ent instanceof CadDimension) this._paintDimension(ent, compositionScale, layerColor);
    else if (ent instanceof CadHatch) this._paintHatch(ent);
    else if (ent instanceof CadInsert) this._paintMissingInsert(ent);
  }
  // -------------------------------------------------------------------------------------------------
  /* 【変更 0.1673】JWW のランダム線 1〜5 (線種 11〜15) の線・円・円弧を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintJwwRandom(ent: CadEntity, rl: NonNullable<ReturnType<CadRenderer['_jwwRandom']>>, unit = 1) {
    const ctx = this.ctx;
    const pts: number[][] = [];
    let closed = false;
    if (ent instanceof CadLine) { pts.push(this.toScreen(ent.start().x, ent.start().y), this.toScreen(ent.end().x, ent.end().y)); }
    else {
      const ce = ent as CadArc | CadCircle, c = ce.center(), r = ce.radius();
      let a0 = 0, sw = Math.PI * 2;
      if (ent instanceof CadArc) {
        a0 = ent.startAngle() * Math.PI / 180;
        const a1 = ent.endAngle() * Math.PI / 180;
        sw = ent.isCw ? a0 - a1 : a1 - a0;
        sw = ((sw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2;
        if (ent.isCw) sw = -sw;
      } else closed = true;
      const n = Math.min(720, Math.max(8, Math.ceil(Math.abs(sw) * r * this.view.scale / 2)));
      for (let i = 0; i <= n; i++) { const t = a0 + sw * i / n; pts.push(this.toScreen(c.x + r * Math.cos(t), c.y + r * Math.sin(t))); }
    }
    const w = CadRenderer.randomWave(pts, rl, unit);
    ctx.save();
    ctx.setLineDash([]);
    ctx.beginPath();
    w.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (closed) ctx.closePath();
    ctx.stroke();
    ctx.restore();
    this._dashLastPoint = null;
    this._dashLastLineType = null;
  }
  /* 【変更 0.1673】線を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintLine(ent: CadLine, dashSegEnd: Point2D | null, dashSegLenPx: number, ltName: string | undefined) {
    const ctx = this.ctx;
    const a = this.toScreen(ent.start().x, ent.start().y);
    const b = this.toScreen(ent.end().x, ent.end().y);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    if (dashSegEnd) {
      this._dashPhaseOffset = ctx.lineDashOffset + dashSegLenPx;
      this._dashLastPoint = dashSegEnd;
      this._dashLastLineType = ltName;
    }
  }
  /* 【変更 0.1673】円を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintCircle(ent: CadCircle) {
    const ctx = this.ctx;
    const c = this.toScreen(ent.center().x, ent.center().y);
    const r = Math.abs(ent.radius() * this.view.scale);
    ctx.beginPath();
    ctx.arc(c[0], c[1], r, 0, Math.PI * 2);
    ctx.stroke();
    // 円は始点=終点で閉じており、連続するストロークの一部にはなり得ないため打ち切る
    this._dashLastPoint = null;
    this._dashLastLineType = null;
  }
  /* 【変更 0.1673】円弧を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintArc(ent: CadArc, dashSegEnd: Point2D | null, dashSegLenPx: number, ltName: string | undefined) {
    const ctx = this.ctx;
    const c = this.toScreen(ent.center().x, ent.center().y);
    const r = Math.abs(ent.radius() * this.view.scale);
    // 【変更 0.2161】上下を返した座標 (toScreen) の上で、角度の符号と回る向きを返して描く。0.2141 までは図形ごとに save・translate・scale(1, -1)・restore
    //   していた (図形の多い DynaCAD・DWG で save/restore だけで描き直しの 1 割ほど)。鏡に映した円弧は「角度 -θ・逆回り」と同じで、
    //   Canvas の arc の回る量の決め方 (終わり − 始まりを 0〜2π に) も向きを返すとそのまま対応する (試験で save・scale の形と同じ点列)
    ctx.beginPath();
    ctx.arc(c[0], c[1], r, -ent.startAngle() * Math.PI / 180, -ent.endAngle() * Math.PI / 180, !ent.isCw);
    ctx.stroke();
    if (dashSegEnd) {
      this._dashPhaseOffset = ctx.lineDashOffset + dashSegLenPx;
      this._dashLastPoint = dashSegEnd;
      this._dashLastLineType = ltName;
    }
  }
  /* 【変更 0.1673】ポリライン (ふくらみのある頂点は円弧)を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintPolyline(ent: CadPolyline) {
    const ctx = this.ctx;
    // 【修正箇所2】ポリラインの Bulge (ふくらみ成分) の描画対応
    const verts = ent.vertices();
    if (!verts.length) return;
    ctx.beginPath();
    const p0 = this.toScreen(verts[0].point.x, verts[0].point.y, this._scratchPt1);
    ctx.moveTo(p0[0], p0[1]);
    // 【追加 0.2841】DXF・DWG の 2D ポリラインで線種の生成 (PLINEGEN) が無いときは、AutoCAD と同じく線種の模様を頂点ごとに始め直す。
    //   辺ごとに別の小道 (moveTo) にすると、canvas も印刷の SVG も破線を小道の頭から始める。0.2281 までは全体を通して続けたので、
    //   短い辺の多いポリライン (等高線など) が AutoCAD ではほぼ実線なのに破線になり、角が空きになることもあった
    const restart = ent.segDash === true && !!this._lastDashKey;
    // 【追加 0.4541】実線のときは、前に引いた点から縦横とも POLY_SKIP_PX 未満しか動かない頂点を引かずに次へ送る (画素の中の頂点を間引く)。
    //   日本の海岸線の Shapefile (54 万頂点) を全体で見ると、ほとんどの頂点が同じ画素に重なり、canvas の塗り (ラスタ化) に 1 回 0.3 秒ほどかかっていた。
    //   送った点は円弧の前と最後に必ず引くので、端と円弧のつなぎは今までと同じ。破線 (位相が長さで決まる)・頂点ごとに始め直す破線・印刷 (SVG に
    //   そのまま書く) では間引かない
    const thin = !restart && !this._lastDashKey && !(this as unknown as { _printing?: boolean })._printing;
    let lx = p0[0], ly = p0[1], held = false, hx = 0, hy = 0;
    for (let i = 0; i < verts.length; i++) {
      const v1 = verts[i];
      const nextIdx = (i + 1 < verts.length) ? i + 1 : (ent.closed() ? 0 : -1);
      if (nextIdx === -1) break;
      const v2 = verts[nextIdx];
      if (restart && i > 0) { const q = this.toScreen(v1.point.x, v1.point.y, this._scratchPt1); ctx.moveTo(q[0], q[1]); }
      if (v1.hasBulge()) {
        if (held) { ctx.lineTo(hx, hy); held = false; }
        const b = v1.bulge;
        const dx = v2.point.x - v1.point.x;
        const dy = v2.point.y - v1.point.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 1e-10) {
          const rModel = Math.abs(dist * (1 + b * b) / (4 * b));
          const h = dist * (1 - b * b) / (4 * b);
          const chordAngle = Math.atan2(dy, dx);
          // 円弧の中心を計算
          const cx = (v1.point.x + v2.point.x) / 2 - h * Math.sin(chordAngle);
          const cy = (v1.point.y + v2.point.y) / 2 + h * Math.cos(chordAngle);
          const sa = Math.atan2(v1.point.y - cy, v1.point.x - cx);
          const ea = Math.atan2(v2.point.y - cy, v2.point.x - cx);
          const isCw = b < 0; // Bulgeが負の場合は時計回り
          const sc = this.toScreen(cx, cy, this._scratchPt1);
          // ctx.arc は現在のパス（直前の点）から円弧の開始点まで自動的に直線を引くため、そのまま繋がる
          // 【変更 0.2161】save・scale(1, -1)・restore をやめ、角度の符号と回る向きを返す (_paintArc と同じ)
          ctx.arc(sc[0], sc[1], rModel * this.view.scale, -sa, -ea, !isCw);
          // 【修正 0.4581】円弧の終わり (次の頂点) を間引きの比べる点にする。0.4541 は円弧の前の点のままで、円弧の後の頂点を円弧の前の点と比べていた
          if (thin) { const q = this.toScreen(v2.point.x, v2.point.y, this._scratchPt1); lx = q[0]; ly = q[1]; }
          continue;
        }
      }
      // バルジがない（直線）、または距離が近すぎる場合
      const p = this.toScreen(v2.point.x, v2.point.y, this._scratchPt1);
      if (thin && Math.abs(p[0] - lx) < POLY_SKIP_PX && Math.abs(p[1] - ly) < POLY_SKIP_PX) { held = true; hx = p[0]; hy = p[1]; continue; }
      ctx.lineTo(p[0], p[1]);
      lx = p[0]; ly = p[1]; held = false;
    }
    if (held) ctx.lineTo(hx, hy);
    if (ent.closed() && !restart) ctx.closePath();   // 【変更 0.2841】始め直すときは閉じる辺も上で 1 本の小道として引いた
    ctx.stroke();
  }
  /* 【変更 0.1673】SOLID (塗った 3・4 角形)を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintSolid(ent: CadSolid) {
    const ctx = this.ctx;
    // DXF/SXFのSOLID頂点順序は p1,p2,p4,p3 (連番ではない)。mathacad/model/entity/CadSolid.java
    // および SvgRenderer.renderSolid() のコメント・実装を参照。
    const p1 = this.toScreen(ent.p1.x, ent.p1.y);
    const p2 = this.toScreen(ent.p2.x, ent.p2.y);
    const p4 = this.toScreen(ent.p4.x, ent.p4.y);
    const p3 = this.toScreen(ent.p3.x, ent.p3.y);
    ctx.beginPath();
    ctx.moveTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.lineTo(p4[0], p4[1]);
    ctx.lineTo(p3[0], p3[1]);
    ctx.closePath();
    ctx.fill();
  }
  /* 【変更 0.1673】XLINE・RAYを描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintXline(ent: CadXline) {
    const ctx = this.ctx;
    // 【追加 0.971】XLINE・RAY。画面の外まで伸ばして引く
    const d = Math.hypot(ent.dir.x, ent.dir.y);
    if (!(d > 0) || !Number.isFinite(d)) return;
    const ux = ent.dir.x / d, uy = ent.dir.y / d;
    // 伸ばす長さ: 基点から画面 (仮の画面) の中心までと、画面の対角線の分 (回した表示でも足りる)
    const vs = this._vsize(), c = this._screenToWorld(vs.w / 2, vs.h / 2);
    const far = Math.hypot(c[0] - ent.base.x, c[1] - ent.base.y) + 3 * Math.hypot(vs.w, vs.h) / Math.abs(this.view.scale || 1);
    if (!(far > 0) || !Number.isFinite(far)) return;
    const a = this.toScreen(ent.ray ? ent.base.x : ent.base.x - ux * far, ent.ray ? ent.base.y : ent.base.y - uy * far);
    const b = this.toScreen(ent.base.x + ux * far, ent.base.y + uy * far);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  /* 【変更 0.1673】WIPEOUTを描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintWipeout(ent: CadWipeout) {
    const ctx = this.ctx;
    // 【追加 0.971】WIPEOUT。背景の色で塗って下の図形を隠し、枠を出す指定なら図形の色で枠を引く
    if (ent.boundary.length < 3) return;
    ctx.beginPath();
    ent.boundary.forEach((p, i) => { const s = this.toScreen(p.x, p.y); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
    ctx.closePath();
    ctx.save();
    ctx.fillStyle = this.bgColor();
    ctx.fill();
    ctx.restore();
    if (ent.frame) ctx.stroke();
  }
  /* 【追加 0.13871】この点を指定の半径 (用紙の mm) で描くならその値、ほかは 0。Jw_cad の図面は、画面と印刷で指定が別 */
  _pointMm(ent: CadPoint): number {
    const pm = ent._props?.pointMm, jw = this.doc?._jww;
    if (!pm || pm <= 0) return 0;
    if (!jw) return pm;
    return ((this as unknown as { _printing?: boolean })._printing ? jw.pointPrint : jw.pointScreen) ? pm : 0;
  }
  /*
   * 半径の指定の無い点の半径 (canvas の単位)。描く命令の表 (cad-draw-kernel) も同じ値を使う。
   * 【追加 0.13871】Jw_cad の実点は、画面では表示倍率によらず直径 7〜8 画素の塗りつぶし (Jw_cad の画面で測った)。
   *   印刷・一覧の小さな絵は今までどおり
   */
  _pointRadius(): number {
    const d = this.doc;
    if (d && d._jww && !this.isThumbnail && !(this as unknown as { _printing?: boolean })._printing) {
      return 3.5 / ((typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    }
    return d && (d._shp || d._sima || d._dm) ? 2.5 : 0.75;
  }
  /* 【変更 0.1673】点を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintPoint(ent: CadPoint, effectiveScale: number) {
    const ctx = this.ctx;
    const p = this.toScreen(ent.pos.x, ent.pos.y);
    ctx.beginPath();
    // 【変更 0.947】Shapefile の点は地物そのものなので、見える大きさ (半径 2.5 画素) で描く。図面の点は今までどおり小さく
    // 【追加 0.1232】JWW の「実点を指定半径で描く」図面は、線色ごとの半径 (用紙の mm。JWW の座標も用紙の mm) で描く
    const pm = this._pointMm(ent);
    const r = pm > 0 ? Math.max(0.75, pm * effectiveScale) : this._pointRadius();
    ctx.arc(p[0], p[1], r, 0, Math.PI * 2); // PDFRendererに合わせて点を小さく
    ctx.fill();
  }
  /* 【追加 0.3405】埋め込み文字を置き換えた文字 (置き換えないなら null)。ファイルの場所・保存日時は表示中のファイル、メモは見出しの $MEMO */
  _jwwEmbed(ent: CadText): string | null {
    const f = this.fileData && this.fileData.file;
    const path = String((f && f.customPath) || (this.fileData && this.fileData.name) || '');
    const saved = f && f.lastModified > 0 ? new Date(f.lastModified) : null;
    const h = this.doc && this.doc.header ? this.doc.header() : null;
    const memo = h ? String((typeof (h as { variable?: unknown }).variable === 'function' ? (h as { variable(n: string): unknown }).variable('$MEMO') : (h as Record<string, unknown>)['$MEMO']) ?? '') : '';
    return jwwEmbedText(ent.txt, { path, saved, now: new Date(), scale: ent.jwwEmbed || 1, memo });
  }
  /*
   * 【追加 0.2843】1 行の文字の飾り (下線・上線・取り消し線) を引く。今の座標系 (回転・幅の倍率・斜体を掛けた後) で、x・y は fillText に渡した位置、
   * 揃え・基準線は ctx の textAlign・textBaseline のまま。太さは字の大きさの 1/16 (1 画素以上)、色は字と同じ (fillStyle)
   */
  _strokeDeco(line: string, ranges: { bits: number; s: number; e: number }[] | undefined, x: number, y: number, fontSize: number) {
    if (!ranges || !ranges.length || !line) return;
    const ctx = this.ctx;
    const w = ctx.measureText(line).width;
    const al = ctx.textAlign, bl = ctx.textBaseline;
    const x0 = al === 'center' ? x - w / 2 : (al === 'right' || al === 'end') ? x - w : x;
    // 字の上端・下端は書体の値 (無ければ大きさの 0.88・0.12 とみなす) で、基準線からの位置にする
    const m = ctx.measureText('M');
    const asc = Number.isFinite(m.fontBoundingBoxAscent) && m.fontBoundingBoxAscent > 0 ? m.fontBoundingBoxAscent : fontSize * 0.88;
    const desc = Number.isFinite(m.fontBoundingBoxDescent) && m.fontBoundingBoxDescent >= 0 ? m.fontBoundingBoxDescent : fontSize * 0.12;
    const base = bl === 'top' || bl === 'hanging' ? y + asc : bl === 'middle' ? y + (asc - desc) / 2 : bl === 'bottom' || bl === 'ideographic' ? y - desc : y;
    ctx.save();
    ctx.setLineDash([]);
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = Math.max(1, fontSize / 16);
    ctx.beginPath();
    for (const r of ranges) {
      const a = x0 + (r.s > 0 ? ctx.measureText(line.slice(0, r.s)).width : 0), b = x0 + ctx.measureText(line.slice(0, r.e)).width;
      if (r.bits & 1) { ctx.moveTo(a, base + desc * 0.6); ctx.lineTo(b, base + desc * 0.6); }
      if (r.bits & 2) { ctx.moveTo(a, base - asc * 0.98); ctx.lineTo(b, base - asc * 0.98); }
      if (r.bits & 4) { ctx.moveTo(a, base - asc * 0.35); ctx.lineTo(b, base - asc * 0.35); }
    }
    ctx.stroke();
    ctx.restore();
  }
  /* 【追加 0.4062】字の書体と、文字の高さから字の大きさ (px) への倍率。TrueType の書体 (DXF・DWG の文字スタイルの Arial など) は
   *  その書体で、大文字の高さが文字の高さになる大きさ (AutoCAD と同じ) にする。書体が無い・SHX・日本語の書体は今までどおり MS ゴシックで、
   *  字の枠 (em) の高さを文字の高さにする (倍率 1) */
  static cadFace(family: string | null | undefined): { css: string; k: number } {
    if (!family) return CadRenderer.DEFAULT_FACE;
    const css = `'${family.replaceAll('\'', '')}', 'MS Gothic', sans-serif`;
    let k = CadRenderer._faceK.get(css);
    if (k === undefined && Object.hasOwn(CadRenderer.CAP_HEIGHT, family)) k = 1 / CadRenderer.CAP_HEIGHT[family];   // よく使う書体は書体の値 (無い PC で代わりの書体になっても大きさは同じ)
    // 【修正 0.4381】測って覚える書体は 256 まで。0.4361 までは図面の文字スタイルの書体名ごとに canvas を作って測り、いくらでも覚えた
    //   (書体名の違うスタイルが何万もある図面で、覚えが増え続ける)。超えた書体は測らず Arial の値にする
    if (k === undefined && CadRenderer._faceK.size >= 256) return { css, k: 1 / 0.716 };
    if (k === undefined) {
      k = 1 / 0.716;   // 測れない所 (試験) は Arial の大文字の高さ (em の 0.716)
      try {
        const m = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas')).getContext('2d') as CanvasRenderingContext2D | null;
        if (m && typeof m.measureText === 'function') {
          m.font = `100px ${css}`;
          const asc = m.measureText('H').actualBoundingBoxAscent;
          if (asc > 40 && asc < 100) k = 100 / asc;
        }
      } catch { /* 既定の倍率のまま */ }
      CadRenderer._faceK.set(css, k);
    }
    return { css, k };
  }
  static DEFAULT_FACE = { css: "'MS Gothic', sans-serif", k: 1 };
  /*
   * 【追加 0.4101】JWW・JWC の文字の書体 (図面の書体名)。大きさは字の枠 (em) なので k は 1。ＭＳ ゴシック・名前が無いものは今までどおり。
   * 0.4062 までは書体名を見ずに、どの文字も ＭＳ ゴシックで描いていた (ＭＳ 明朝の文字も)。無い PC では、明朝は serif、ほかは ＭＳ ゴシックになる
   */
  static jwwFace(name: string | null | undefined): { css: string; k: number } {
    const n = (name || '').trim().replace(/^@/, '');
    if (!n || /^(ＭＳ|MS) ?ゴシック$/.test(n)) return CadRenderer.DEFAULT_FACE;
    const hit = CadRenderer._jwwFaces.get(n);
    if (hit) return hit;
    const known: Record<string, string> = { 'ＭＳ 明朝': 'MS Mincho', 'ＭＳ Ｐ明朝': 'MS PMincho', 'ＭＳ Ｐゴシック': 'MS PGothic', 'ＭＳ UI Gothic': 'MS UI Gothic' };
    // CSS の書体名を ' で囲む (名前の中の ' は除く)
    const q = (f: string) => `'${f.replaceAll('\'', '')}'`;
    const serif = /明朝|Mincho|Serif|セリフ/i.test(n);
    const list = [...new Set([Object.hasOwn(known, n) ? known[n] : undefined, n, serif ? 'MS Mincho' : 'MS Gothic'].filter((f): f is string => !!f))].map(q);
    const css = list.join(', ') + (serif ? ', serif' : ', sans-serif');
    const face = { css, k: 1 };
    if (CadRenderer._jwwFaces.size < 64) CadRenderer._jwwFaces.set(n, face);
    return face;
  }
  static _jwwFaces = new Map<string, { css: string; k: number }>();
  /* 【追加 0.4062】よく使う TrueType の書体の大文字の高さ (em に対する比。各書体の OS/2 の sCapHeight ÷ unitsPerEm) */
  static CAP_HEIGHT: Record<string, number> = {
    'Arial': 0.716, 'Arial Narrow': 0.716, 'Arial Black': 0.716, 'Times New Roman': 0.662, 'Courier New': 0.571, 'Verdana': 0.727, 'Tahoma': 0.727,
    'Calibri': 0.644, 'Cambria': 0.667, 'Segoe UI': 0.700, 'Georgia': 0.692, 'Trebuchet MS': 0.715, 'Century Gothic': 0.718, 'Consolas': 0.638,
  };
  static _faceK = new Map<string, number>();
  // 【追加 0.13941】1 行の文字の書体。JWW・JWC と SXF は図面の書体名 (SXF は文字フォントフィーチャの名前。無い書体は名前の似た書体)
  _textFace(e: CadText): { css: string; k: number } {
    if (e.jwwCell) return CadRenderer.jwwFace(e.style);
    return this.doc?._sxfCheck ? CadRenderer.sxfFace(e.style) : CadRenderer.cadFace(this._styleFamily(e.style));
  }
  // 【追加 0.13941】SXF の書体。無い書体は、名前の似た書体 (丸ゴシック・行書など)、次に名前に明朝 (Mincho) とあれば明朝系、ほかはゴシック系で表示する。
  //   全角・半角 (英字・半角カナ) の違いは同じに扱う。実装規約 1-3 は一律 ＭＳ ゴシックだが、作者の指示 2026-12-30 で似た書体にする
  static sxfFace(name: string | null | undefined): { css: string; k: number } {
    const n = (name || '').trim().replace(/^@/, '').replaceAll('\'', '');
    const key = n.normalize('NFKC');
    if (!n || /^MS ?ゴシック$/.test(key)) return CadRenderer.DEFAULT_FACE;
    const hit = CadRenderer._sxfFaces.get(n);   // 【変更 0.14101】書体名ごとに 1 度だけ作る (字を描くたびに正規表現を当て直していた)
    if (hit) return hit;
    const known: Record<string, string> = { 'MS明朝': 'MS Mincho', 'MSP明朝': 'MS PMincho', 'MSPゴシック': 'MS PGothic' };
    const k = key.replaceAll(' ', '');
    const like = CadRenderer.SXF_LIKE_FACES.filter(([re]) => re.test(k)).flatMap(([, faces]) => faces);
    const mincho = /明朝|ミンチョ|mincho|行書|楷書|教科書/i.test(k);
    const rest = mincho ? ['MS Mincho', 'Yu Mincho', 'Hiragino Mincho ProN'] : ['MS Gothic', 'Yu Gothic', 'Hiragino Kaku Gothic ProN'];
    const list = [...new Set([...(Object.hasOwn(known, k) ? [known[k]] : []), n, key, ...like, ...rest])];
    const face = { css: list.map(f => `'${f}'`).join(', ') + (mincho ? ', serif' : ', sans-serif'), k: 1 };
    if (CadRenderer._sxfFaces.size < 64) CadRenderer._sxfFaces.set(n, face);
    return face;
  }
  static _sxfFaces = new Map<string, { css: string; k: number }>();
  // 名前 (空白を除いて NFKC) と、似た書体 (Windows・Office・macOS にある名前)。端末に無ければ次の候補に進む
  static SXF_LIKE_FACES: ReadonlyArray<[RegExp, string[]]> = [
    [/丸ゴ|丸ゴシック|maru ?gothic|rounded/i, ['HGMaruGothicMPRO', 'Hiragino Maru Gothic ProN']],
    [/行書|gyo+sho/i, ['HGGyoshotai']],
    [/楷書|kaisho/i, ['HGSeikaishotaiPRO']],
    [/教科書|kyokasho/i, ['UD Digi Kyokasho N-R', 'HGKyokashotai']],
    [/UD.*(明朝|mincho)/i, ['BIZ UDMincho']],
    [/UD.*(ゴシック|gothic)/i, ['BIZ UDGothic']],
    [/メイリオ|meiryo/i, ['Meiryo']],
    [/游明朝|yu ?mincho/i, ['Yu Mincho']],
    [/游ゴ|yu ?gothic/i, ['Yu Gothic']],
    [/ポップ|pop体/i, ['HGSoeiKakupoptai']],
  ];
  // 【追加 0.13941】SXF の縦書きフォント (名前が @ で始まる) の縦書き。半角と長音・かっこは寝かせる (フィーチャ仕様編 4 章 3 の図)
  _sxfVertFont(e: CadText): boolean { return !!(e.isVert && this.doc?._sxfCheck && e.style?.startsWith('@')); }
  static VERT_TURN = 'ー－～〜…‥＝（）「」『』【】〔〕［］｛｝〈〉《》';
  /* 【追加 0.4062】文字スタイルの名前から TrueType の書体名 (図面の _textFonts。DXF・DWG だけが持つ) */
  _styleFamily(style: string | null | undefined): string | null {
    const tf = this.doc && this.doc._textFonts;
    return tf ? tf[String(style || 'STANDARD').toUpperCase()] || null : null;   // 名前の無い文字は STANDARD (DXF の 7 の既定)
  }
  /* 【追加】JWW の文字の枠を背景色で塗る (文字と同じ向き・裏返し)。pad は四方に広げる長さ (mm、負なら縮める) */
  _paintJwwTextFrame(ent: CadText, pad: number) {
    const h = Math.abs(ent.height());
    // 画面で小さくなる文字には塗らない
    if (!(h * this.view.scale >= this._minFontPx(4))) return;
    let len = 0;
    if ((ent.ha === 3 || ent.ha === 5) && ent.alignPt) len = Math.hypot(ent.alignPt.x - ent.pos.x, ent.alignPt.y - ent.pos.y);
    else if (Number.isFinite(ent.fitW) && ent.fitW > 0) len = ent.fitW * (ent.isVert ? 1 : Math.abs(ent.wf) || 1);
    else if (ent.jwwEnd !== undefined && ent.jwwEnd > 0) len = ent.jwwEnd;
    else for (const c of ent.plainText()) len += (CadRenderer.isJwwFullChar(c) ? 1 : 0.5) * h * (Math.abs(ent.wf) || 1);
    const [w, t] = ent.isVert ? [h * (Math.abs(ent.wf) || 1), len] : [len, h];
    if (!(w + 2 * pad > 0 && t + 2 * pad > 0)) return;
    const a = (ent.alignPt && (ent.ha === 3 || ent.ha === 5)) ? Math.atan2(ent.alignPt.y - ent.pos.y, ent.alignPt.x - ent.pos.x) : (ent.rot || 0) * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a), mx = (ent.mirror || 0) & 2 ? -1 : 1, my = (ent.mirror || 0) & 4 ? -1 : 1;
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = this.bgColor();
    ctx.beginPath();
    [[-pad, -pad], [w + pad, -pad], [w + pad, t + pad], [-pad, t + pad]].forEach(([u0, v0], i) => {
      const u = u0! * mx, v = v0! * my;
      const [x, y] = this.toScreen(ent.pos.x + u * c - v * s, ent.pos.y + u * s + v * c);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // 1 行の文字 (TEXT・ATTRIB) を描く (MTEXT は _paintMtext)。書体・幅の比・傾き・揃え・縦書き・下線と上線・JWW の埋め込み文字を扱う
  /* 【変更 0.1673】1 行の文字を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintText(ent: CadText, effectiveScale: number, edge?: 'under' | 'over') {
    const ctx = this.ctx;
    // 【追加】JWW の文字の背景の指定 (見出し)。属性の旗 0x40・0x80・0x8000 の文字 (jwwKeepSize) には付けない (仕様書 8.5)
    const tbg = ent instanceof CadText && !ent.jwwKeepSize && this.doc && this.doc._jww && this.doc._jww.textBg;
    // 輪郭は、文字列の全部の縁取りを先に描いてから字を描く (後の字の縁取りが前の字を削らないように)
    if (tbg && tbg.mode === 2 && !edge) { this._paintText(ent, effectiveScale, 'under'); this._paintText(ent, effectiveScale, 'over'); return; }
    // 【追加 0.3405】JWW の埋め込み文字 (ファイル名・日付・縮尺など)。設定でオンにしたときだけ置き換える (Jw_cad の既定と同じに、既定は書いたまま)。
    //   置き換えた文字は元の文字の幅に縮めず、字の大きさのまま並べる
    if (ent.jwwEmbed !== undefined && JwwEmbed.current) {
      const rep = this._jwwEmbed(ent);
      if (rep !== null) ent = Object.assign(Object.create(ent) as CadText, { txt: rep, jwwGlyphs: undefined, fitW: NaN });
    }
    // 【変更】範囲の指定は、字を 1 つずつでなく文字の枠 (始点から長さ分 × 高さ) を増寸法だけ広げて 1 度塗る。0.14381 までは字の見た目の箱を塗った
    if (tbg && tbg.mode === 3) this._paintJwwTextFrame(ent, tbg.pad);
    const fillT = (t: string, x: number, y: number) => {   // 文字を描く (輪郭の指定があれば、1 回目は背景色の縁取りだけ)
      if (edge === 'under') {
        if (!t) return;
        ctx.save();
        ctx.strokeStyle = this.bgColor();
        ctx.lineWidth = 2 * (Math.abs(ent.height() * this.view.scale) / 30 + 1);   // 片側が高さの 1/30 + 1 画素 (仕様書 8.5)
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);
        ctx.strokeText(t, x, y);
        ctx.restore();
        return;
      }
      ctx.fillText(t, x, y);
    };
    // 【追加 0.209】DXF・DWG の「両端揃え」(72=3) と「フィット」(72=5) は、点 10 から点 11 までに
    // 文字を収める。0.208 までは点 11 (終わりの点) から左揃えで描いていたので、文字が範囲の外へ出ていた。
    //   両端揃え: 幅に合わせて文字の大きさごと変える。フィット: 高さはそのまま、幅だけ合わせる。
    if ((ent.ha === 3 || ent.ha === 5) && ent.alignPt && ent.pos && !ent.isVert) {
      const t1 = (ent.plainText().split('\n')[0]) || '';
      const a = this.toScreen(ent.pos.x, ent.pos.y), b = this.toScreen(ent.alignPt.x, ent.alignPt.y);
      const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (t1 && dist > 0.01) {
        const face = this._textFace(ent);   // 【追加 0.4062】【変更 0.4101】JWW は書体名
        const px = Math.abs(ent.height() * this.view.scale) * face.k, fs = Math.max(this._textMinPx(px), px);
        ctx.font = `${ent.bold ? 'bold ' : ''}${fs}px ${face.css}`;
        const mw = ctx.measureText(t1).width;
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.setLineDash([]);
        ctx.translate(a[0], a[1]);
        ctx.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
        if (ent.jwwCell) ctx.translate(0, -CadRenderer.JWW_CELL_DESCENT * fs);   // 【追加 0.3403】JWW の均等割付も始点は字の枠の下の端
        if (mw > 0.01) { const k = dist / mw; ctx.scale(k, ent.ha === 3 ? k : 1); }
        fillT(t1, 0, 0);
        this._strokeDeco(t1, ent.decoLines()?.[0], 0, 0, fs);   // 【追加 0.2843】
        ctx.restore();
        return;
      }
    }
    const pos = ent.effectivePosition();
    const [sx, sy] = this.toScreen(pos.x, pos.y);
    // 【変更 0.4062】TrueType の文字スタイルは、その書体で大文字の高さを文字の高さに (cadFace)
    const face = this._textFace(ent);   // 【変更 0.4101】JWW・JWC は図面の書体名
    const truePx = Math.abs(ent.height() * this.view.scale) * face.k, fontSize = Math.max(this._textMinPx(truePx), truePx);
    ctx.font = `${ent.bold ? 'bold ' : ''}${fontSize}px ${face.css}`;
    // SvgRendererに準拠したテキストのアライメント処理
    const ha = ent.ha || 0;
    const va = (ha === 4) ? 2 : (ent.va || 0);
    ctx.save();
    // 【修正 v0.89】textAlign を save() の前で変更していたため restore() で
    // 戻らず、後続の図形(寸法値等)の配置に影響していた。
    ctx.textAlign = (ha === 1 || ha === 4) ? "center" : (ha === 2 ? (ent.isVert ? "center" : "right") : "left");
    ctx.setLineDash([]);
    ctx.translate(sx, sy);
    if (Math.abs(ent.rot) > 0.01) ctx.rotate(-ent.rot * Math.PI / 180);
    if (Math.abs(ent.wf - 1.0) > 0.01) ctx.scale(ent.wf, 1);
    // 【追加 0.706】DXF の TEXT の鏡像 (71 の 2 = 左右、4 = 上下)。挿入点を軸に裏返す
    if (ent.mirror) ctx.scale(ent.mirror & 2 ? -1 : 1, ent.mirror & 4 ? -1 : 1);
    // 【追加 0.3403】JWW・JWC の文字の始点は字の枠 (MS ゴシックの em) の下の端なので、ベースラインを字の下の余白 (高さの 0.14) だけ上げる。
    //   0.3402 までは始点をベースラインにしていたので、字が高さの約 14 % 下にずれていた (Jw_cad 10 の画面と見比べて確かめた。寸法の数字の
    //   下の端が寸法線の 0.84 mm 上 (字の高さ 2.5 mm、始点は 0.5 mm 上) で、0.5 + 0.14 × 2.5 と合う)。縦字 (va 3) は今までどおり
    if (ent.jwwCell && !ent.isVert && va === 0) ctx.translate(0, -CadRenderer.JWW_CELL_DESCENT * fontSize);
    // 【追加 0.971】斜体 (DXF の 51・DWG の Oblique ang)。字の上ほど右へずらす (画面の y は下向きなので x' = x − tan(角度)·y)
    if (ent.oblique) ctx.transform(1, 0, -Math.tan(ent.oblique * Math.PI / 180), 1, 0, 0);
    // 【重大バグ修正】以前はplainText()(改行\nを含みうる)を1回のfillText()
    // 呼び出しでそのまま渡していたが、Canvas APIは\nを改行として解釈しない
    // ため、複数行が全て同じ位置に重なって描画されていた(実データ:
    // truetype.dwgのフォント名一覧で、複数のフォント名が完全に重なって
    // 見える原因だった)。CadMtextと同様に\nで分割し、縦方向にスタックする。
    const lines = ent.plainText().split('\n');
    // 【追加 0.103】縦書き(文字書出し方向=2)の1文字ずつ縦に積む組版。
    // 以前は isVert を保持していても描画側が横書きのまま扱っており、
    // 地形図の地名注記(「主要地方道住吉」「ゲートボール場」等)が
    // 横一列に並んでいた。
    if (ent.isVert && lines.length <= 1 && (lines[0] || '').length) {
      const s = Array.from(lines[0]);
      const sp = (Number.isFinite(ent.fitSp) ? ent.fitSp : 0) * this.view.scale;
      // 【追加 0.1263】JWW の縦字 (halfSp) は、半角の字を半分の送り・半分の字間にして寝かせて描く (Jw_cad の画面と同じ)。
      //   それ以外 (SXF・DXF・DWG の縦書き) は今までどおり、どの字も同じ送り
      const half = (ch: string) => !!ent.halfSp && !CadRenderer.isJwwFullChar(ch);
      const units = s.map(ch => half(ch) ? 0.5 : 1);
      const gaps = s.map((ch, i) => i === s.length - 1 ? 0 : (half(ch) ? sp / 2 : sp));
      const unitSum = units.reduce((a, u) => a + u, 0), gapSum = gaps.reduce((a, g) => a + g, 0);
      let cell = fontSize;
      if (Number.isFinite(ent.fitW) && ent.fitW > 0 && unitSum > 0) {
        const c = (Math.abs(ent.fitW * this.view.scale) - gapSum) / unitSum;
        if (c > fontSize * 0.5 && c < fontSize * 2) cell = c;
      }
      const totalPx = cell * unitSum + gapSum;
      // 縦書きの配置基点: 上(va=3)を起点に下方向へ流す。
      let cy = (va === 3) ? 0 : (va === 2 ? -totalPx / 2 : -totalPx);
      const cxOff = (ha === 0) ? fontSize / 2 : (ha === 2 ? -fontSize / 2 : 0);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // 【変更 0.13271】Jw_cad の属性の旗の縦字は、全角 1 字分の 1 行に半角を左右 2 字まで並べる。相手のいない半角は半分だけ送る (cad_draw.rs と同じ)
      // 【追加 0.13271】字間が負のときは、重ねずに字の高さを送りに縮める (common/draw.rs と同じ)
      const k = ent.halfUpright && cell < fontSize * 0.999 ? cell / fontSize : 1;
      const stood = (ch: string, x: number, y: number) => {
        if (k === 1) { fillT(ch, x, y); return; }
        ctx.save(); ctx.translate(x, y); ctx.scale(1, k); fillT(ch, 0, 0); ctx.restore();
      };
      let left = false;
      const vertFont = this._sxfVertFont(ent);
      const paired = (ch: string | undefined) => ch !== undefined && half(ch) && !CadRenderer.JWW_LIES.includes(ch);
      s.forEach((ch, i) => {
        const adv = cell * units[i];
        if (ent.halfUpright && paired(ch)) {
          const pairs = !left && ch !== ',' && paired(s[i + 1]);
          const right = left || ch === ',';
          if (ch !== ' ') stood(ch, cxOff + (right ? fontSize / 4 : -fontSize / 4), cy + (left || pairs ? cell / 2 : adv / 2));
          if (left) cy += cell + sp; else if (!pairs) cy += adv + gaps[i];
          left = pairs;
          return;
        }
        if (ch !== ' ' && ch !== '　') {
          if (ent.halfUpright ? CadRenderer.JWW_LIES.includes(ch) : half(ch) || (vertFont && (!CadRenderer.isFullWidthChar(ch) || CadRenderer.VERT_TURN.includes(ch)))) {   // 【変更 0.12871】Jw_cad の属性の旗の縦字は半角も立てる
            ctx.save();
            ctx.translate(cxOff, cy + adv / 2);
            ctx.rotate(Math.PI / 2);
            if (k !== 1) ctx.scale(k, 1);
            fillT(ch, 0, 0);
            ctx.restore();
          } else {
            // 【追加 0.12871】Jw_cad の縦字 (画面で確かめた形): 全角の句読点は右へ 0.6 × 字の幅、上へ 0.6 × 高さ (common/draw.rs と同じ)
            let dx = 0, dy = 0;
            if (ent.halfUpright && CadRenderer.JWW_PUNCT.includes(ch)) { dx += 0.6 * fontSize; dy -= 0.6 * cell; }
            stood(ch, cxOff + dx, cy + adv / 2 + dy);
          }
        }
        cy += adv + gaps[i];
      });
      ctx.restore();
      return;
    }
    // 【追加 0.3401】JWW の特殊文字 (jwwGlyphs、cad-engine/jww-special)。送る字は等幅組み (下と同じ升目・字間・終点までの縮め) で並べ、
    //   上付き・下付き・中付きは小さくして升目の上・下・真ん中に、重ね文字は前の字の升目の真ん中に描く
    if (ent.jwwGlyphs && ent.jwwGlyphs.length && !ent.isVert && lines.length <= 1) {
      const gs = ent.jwwGlyphs;
      const sp = (Number.isFinite(ent.fitSp) ? ent.fitSp : 0) * this.view.scale;
      const adv = gs.filter(g => g.adv);
      let sum = 0;
      adv.forEach((g, i) => { sum += g.w * fontSize + (i === adv.length - 1 ? 0 : (g.w < 1 ? sp / 2 : sp)); });
      const totalPx = Number.isFinite(ent.fitW) && ent.fitW > 0 ? Math.abs(ent.fitW * this.view.scale) : sum;
      let k = (sum > 0.01 && totalPx > 0.01) ? totalPx / sum : 1;
      if (!(k > 0.5 && k < 2)) k = 1;
      let cursor = (ha === 1 || ha === 4) ? -sum * k / 2 : (ha === 2 ? -sum * k : 0);
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      let prevLeft = cursor, prevCenter = cursor, n = 0;
      const baseFont = ctx.font;
      const screen = JwwColor.current === 'screen' && !(this as unknown as { _printing?: boolean })._printing;
      for (const g of gs) {
        let cx: number, from = 0, to = 0;
        if (g.adv) {
          const cell = g.w * fontSize * k;
          cx = cursor + cell / 2;
          prevLeft = cursor;
          prevCenter = cx;
          from = cursor;
          cursor += cell + (++n < adv.length ? (g.w < 1 ? sp / 2 : sp) * k : 0);
          to = cursor;
        } else cx = g.x === undefined ? prevCenter : prevLeft + (g.x + g.w * g.s / 2) * fontSize * k;   // 【変更 0.12991】前の字の左端から
        const st = g.st;
        if (!g.t.trim() && !(st && (st.u || st.x))) continue;
        ctx.save();
        // 【追加 0.3404】書体の途中変更 (^! 太字・^/ 斜体・^$n 文字色・^_ 下線・^- 消字線)。^\ (MS ゴシック) は、JWW の字をいつも MS ゴシックで描くので変わらない
        if (st) {
          if (st.b && !ent.bold) ctx.font = 'bold ' + baseFont;
          const hex = screen ? st.cs : st.c;
          if (hex) ctx.fillStyle = ctx.strokeStyle = CadRenderer.resolveDisplayColor(hex, this.theme);
          if (st.u || st.x) {
            ctx.save();
            ctx.lineWidth = Math.max(1, fontSize * 0.06);
            ctx.setLineDash([]);
            ctx.beginPath();
            for (const yy of [st.u ? fontSize * 0.07 : null, st.x ? -fontSize * 0.36 : null]) {
              if (yy === null || to <= from) continue;
              ctx.moveTo(from, yy);
              ctx.lineTo(to, yy);
            }
            ctx.stroke();
            ctx.restore();
          }
        }
        ctx.translate(cx, -g.y * fontSize + (ent.jwwCell ? CadRenderer.JWW_CELL_DESCENT * fontSize * (1 - g.s) : 0));   // 【変更 0.3403】小さな字も字の枠の下の端を g.y に
        if (st?.i && !ent.oblique) ctx.transform(1, 0, -Math.tan(15 * Math.PI / 180), 1, 0, 0);   // JWW の斜体と同じ 15°
        const gx = g.sx ?? g.s;
        if (g.s !== 1 || gx !== 1) ctx.scale(gx, g.s);
        if (g.t.trim()) fillT(g.t, 0, 0);
        ctx.restore();
      }
      ctx.restore();
      return;
    }
    // 【修正 0.103】SXFが文字列長を持つ文字要素は、CADの等幅組版
    // (全角=文字高、半角=文字高/2)に従って1文字ずつ位置を決めて描画する。
    // 以前は文字列全体を1回のfillText()に渡していたため、閲覧環境に
    // MS ゴシックが無く代替フォントに置き換わると字送りが変わり、
    // 表題欄のセルから文字がはみ出していた。文字列全体を横に引き伸ばす
    // 方式も試したが、全角空白を多く含む文字列(「　…　○○○○その2 工事」)で
    // 可視部分だけが2.5倍に伸びてしまうため、等幅組版に改めた。
    if (Number.isFinite(ent.fitW) && ent.fitW > 0 && !ent.isVert && lines.length <= 1 && (lines[0] || '').length) {
      const s = Array.from(lines[0]);
      // 1文字ぶんの送り = 全角なら文字高、半角なら文字高の半分。
      // 字間(fitSp)は文字と文字のあいだにのみ入る。
      const sp = (Number.isFinite(ent.fitSp) ? ent.fitSp : 0) * this.view.scale;
      const full = ent.halfSp ? CadRenderer.isJwwFullChar : CadRenderer.isFullWidthChar;
      const cellPx = s.map(ch => (full(ch) ? 1 : 0.5) * fontSize);
      // 【追加 0.616】JWW (halfSp) は半角の文字のあとの字間が半分
      const gapPx = s.map((ch, i) => i === s.length - 1 ? 0 : (ent.halfSp && !CadRenderer.isJwwFullChar(ch) ? sp / 2 : sp));
      let sum = 0;
      for (let i = 0; i < s.length; i++) sum += cellPx[i] + gapPx[i];
      const totalPx = Math.abs(ent.fitW * this.view.scale);
      // 実測(フォント高から算出した理論値)と文字列長のズレを吸収する。
      // 通常は 1.0 付近で、極端な値は元データ側の異常として無視する。
      let k = (sum > 0.01 && totalPx > 0.01) ? totalPx / sum : 1;
      if (!(k > 0.5 && k < 2)) k = 1;
      const drawnW = sum * k;
      let cursor = (ha === 1 || ha === 4) ? -drawnW / 2 : (ha === 2 ? -drawnW : 0);
      ctx.textAlign = "center";
      ctx.textBaseline = (va === 1) ? "bottom" : (va === 2 ? "middle" : (va === 3 ? "top" : "alphabetic"));
      for (let i = 0; i < s.length; i++) {
        const cell = cellPx[i] * k;
        const ch = s[i];
        if (ch !== ' ' && ch !== '　') fillT(ch, cursor + cell / 2, 0);
        cursor += cell + gapPx[i] * k;
      }
      ctx.restore();
      return;
    }
    const deco = ent.decoLines();   // 【追加 0.2843】下線・上線・取り消し線 (SXF・JWW の文字と縦書き・字ごとに置く文字は飾らない)
    if (lines.length <= 1) {
      ctx.textBaseline = (va === 1) ? "bottom" : (va === 2 ? "middle" : (va === 3 ? "top" : "alphabetic"));
      fillT(lines[0] || "", 0, 0);
      if (deco) this._strokeDeco(lines[0] || "", deco[0], 0, 0, fontSize);
    } else {
      ctx.textBaseline = "alphabetic";
      const lineH = fontSize * 1.2;
      const totalH = lineH * (lines.length - 1);
      // va(全体の垂直アライメント)は複数行ブロック全体に対して適用する
      const startY = (va === 1) ? -totalH : (va === 2 ? -totalH / 2 : (va === 3 ? 0 : 0));
      for (let i = 0; i < lines.length; i++) {
        fillT(lines[i], 0, startY + i * lineH);
        if (deco) this._strokeDeco(lines[i], deco[i], 0, startY + i * lineH, fontSize);
      }
    }
    ctx.restore();
  }
  /* 【変更 0.1673】複数行の文字を描く。0.1672 までは renderEntity の中にあった
   *  【変更 0.3434】組み版 (cad-mtext の layoutMtext) どおりに、折り返し・段組み・段落の揃え・タブ・字ごとの書式 (高さ・幅・斜体・字間・色・
   *  太字・斜体・下線・上線・取り消し線)・積み上げを描く。0.3433 までは書式を外した字を改行だけで同じ大きさで描いた (dxf-oss-1212 の I1〜I6) */
  _paintMtext(ent: CadMtext, layerColor?: CadColor) {
    const ctx = this.ctx;
    const lay = CadRenderer.mtextLayout(ent, this._styleFamily(ent.style));   // 【変更 0.4062】文字スタイルの TrueType の書体
    if (!lay.items.length) return;
    const pos = ent.position();
    const [sx, sy] = this.toScreen(pos.x, pos.y);
    const k = this.view.scale;
    const ap = ent.ap >= 1 && ent.ap <= 9 ? ent.ap : 1;
    const hAp = (ap - 1) % 3, vAp = Math.floor((ap - 1) / 3);   // 0 左・1 中・2 右 / 0 上・1 中・2 下
    const ox = -lay.width * hAp / 2, oy = -lay.height * vAp / 2;
    const minPx = this._minFontPx(4);
    const baseFill = ctx.fillStyle;
    const pa = ent.properties().alpha, alpha = (pa !== undefined && pa >= 0) ? pa : (this._layerAlpha ?? 1);
    const colorOf = (st: MtStyle) => CadRenderer.mtextColor(st, layerColor, this.theme, alpha, baseFill);   // その書式の文字の色
    ctx.save();
    ctx.setLineDash([]);
    ctx.translate(sx, sy);
    ctx.rotate(-ent.rotation() * Math.PI / 180);
    if (ent.back) ctx.scale(1, -1);   // 裏から見た文字
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (const p of lay.items) {
      const it = p.it, st = it.st;
      const hAbs = ent.h * st.h;
      const face = CadRenderer.cadFace(ttfFamily(st.font, true));   // 【追加 0.4062】TrueType は大文字の高さを字の高さに、ベースラインを行の上から字の高さの所に
      const fs = Math.max(minPx, Math.abs(hAbs * k) * face.k);
      const x = (ox + p.x) * k, yTop = (oy + p.y - hAbs) * k;
      const col = colorOf(st);
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      const font = (k2: number) => `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}${fs * k2}px ${face.css}`;   // canvas に渡す書体の指定
      ctx.save();
      ctx.translate(x, yTop);
      // 【追加 0.4062】TrueType の字 (face.k が 1 でない) は、行の上から字の高さの所をベースラインにして描く (大文字の上の端が行の上に来る)
      const ttfText = face.k !== 1 && it.k === 'text', hPx = Math.abs(hAbs * k);
      if (ttfText) { ctx.textBaseline = 'alphabetic'; ctx.translate(0, hPx); }
      // 小さく縮めたとき字は最小の大きさ (minPx) で描くので、組み版の幅をはみ出さないよう横だけ縮める
      const squeeze = fs > 0 ? Math.min(1, hPx * face.k / fs) : 1;
      const sxw = (st.wf > 0 ? st.wf : 1) * squeeze;
      if (Math.abs(sxw - 1) > 0.001) ctx.scale(sxw, 1);
      const oy0 = ttfText ? 0 : fs;   // 斜体の軸 (ベースライン)
      if (st.obl) { ctx.translate(0, oy0); ctx.transform(1, 0, -Math.tan(st.obl * Math.PI / 180), 1, 0, 0); ctx.translate(0, -oy0); }
      if (it.k === 'text') {
        ctx.font = font(1);
        if (st.trk !== 1 && it.s.length > 1) {
          // 字間: 字の幅の (倍率 − 1) を字の間に足す
          const chars = Array.from(it.s);
          const w0 = ctx.measureText(it.s).width;
          const extra = (w0 * (st.trk - 1)) / chars.length;
          let cx = 0;
          for (const ch of chars) { ctx.fillText(ch, cx, 0); cx += ctx.measureText(ch).width + extra; }
        } else ctx.fillText(it.s, 0, 0);
        const lw = Math.max(1, fs * 0.06);
        const wpx = p.w * k / sxw;
        const hline = (yy: number) => { ctx.beginPath(); ctx.lineWidth = lw; ctx.moveTo(0, yy); ctx.lineTo(wpx, yy); ctx.stroke(); };   // 文字の幅の横線を引く (下線・上線・取り消し線)
        if (ttfText) {   // 【追加 0.4062】ベースラインからの位置
          if (st.ul) hline(hPx * 0.15);
          if (st.ol) hline(-hPx * 1.15);
          if (st.st) hline(-hPx * 0.5);
        } else {
          if (st.ul) hline(fs * 1.08);
          if (st.ol) hline(-fs * 0.08);
          if (st.st) hline(fs * 0.5);
        }
      } else if (it.k === 'stack') {
        // 積み上げ: / は上下に横線、^ は上下 (線なし、公差)、# は斜めに
        ctx.font = font(0.7);
        const wa = ctx.measureText(it.a).width, wb = ctx.measureText(it.b).width;
        if (it.kind === '#') {
          ctx.fillText(it.a, 0, 0);
          const ws = ctx.measureText('/').width;
          ctx.fillText('/', wa, fs * 0.15);
          ctx.fillText(it.b, wa + ws, fs * 0.3);
        } else if (it.kind === '/' || it.kind === '^' || it.kind === '') {
          const w = Math.max(wa, wb);
          const cx = (t: number) => (it.kind === '^' ? 0 : (w - t) / 2);   // 分数の上下の文字を置く横の位置 (^ は左寄せ、ほかは中央)
          if (it.kind === '') ctx.fillText(it.a + it.b, 0, fs * 0.15);
          else {
            ctx.fillText(it.a, cx(wa), -fs * 0.05);
            ctx.fillText(it.b, cx(wb), fs * 0.55);
            if (it.kind === '/') { ctx.beginPath(); ctx.lineWidth = Math.max(1, fs * 0.05); ctx.moveTo(0, fs * 0.55); ctx.lineTo(w, fs * 0.55); ctx.stroke(); }
          }
        }
      }
      ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = baseFill;
    ctx.strokeStyle = baseFill;
  }
  /* 【変更 0.10843】MTEXT の字ごとの色 (命令の束 cad/cad-draw-wasm.ts と同じ決め方にするため _paintMtext の中から出した)。色の無い字は base (図形の色) */
  static mtextColor(st: Pick<MtStyle, 'rgb' | 'aci'>, layerColor: CadColor | undefined | null, theme: string, alpha: number, base: string | CanvasGradient | CanvasPattern) {
    let c: CadColor | null = null;
    if (st.rgb !== null) c = new CadColor(CadColor.RGB, (st.rgb >> 16) & 255, (st.rgb >> 8) & 255, st.rgb & 255);
    else if (st.aci !== null && st.aci > 0 && st.aci < 256) c = CadColor.byIndex(st.aci);
    else if (st.aci === 256 && layerColor) c = CadColor.of(layerColor);
    return c ? CadRenderer.withAlpha(CadRenderer.resolveDisplayColor(c.toHex(), theme), alpha) : base;
  }
  /* 【追加 0.3434】MTEXT の組み版 (文字・高さ・幅などが変わらない限り作り直さない) */
  static _mtLayouts = new WeakMap<CadMtext, { key: string; lay: MtLayout }>();
  static _mtMeasure: CanvasRenderingContext2D | null = null;
  static mtextLayout(ent: CadMtext, family: string | null = null): MtLayout {
    // 【変更 0.4062】family は文字スタイルの TrueType の書体名 (字の書体の始まりにし、\f で替えた所はその書体)
    const base: Partial<MtStyle> | undefined = ent.styleWf || ent.styleObl || family ? { wf: ent.styleWf || 1, obl: ent.styleObl || 0, ...(family ? { font: family } : {}) } : undefined;
    const key = [ent.txt, ent.h, ent.refW, ent.spacing, ent.ap, ent.defH, JSON.stringify(ent.cols || null), ent.styleWf, ent.styleObl, family || ''].join('\u0000');
    const c = CadRenderer._mtLayouts.get(ent);
    if (c && c.key === key) return c.lay;
    const ap = ent.ap >= 1 && ent.ap <= 9 ? ent.ap : 1;
    const lay = layoutMtext(ent.paragraphs(base), {
      h: ent.h, width: ent.refW, spacing: ent.spacingExact ? -ent.lineSpacing() : ent.lineSpacing(), hAlign: ((ap - 1) % 3) + 1, columns: ent.cols || null, defHeight: ent.defH,
      measure: CadRenderer.mtextMeasure,
    });
    CadRenderer._mtLayouts.set(ent, { key, lay });
    return lay;
  }
  /* 字の幅 (図面の単位)。100 px の字で測って高さに合わせる。canvas の無い所 (試験) は半角 0.6・全角 1 の見積もり */
  static mtextMeasure(s: string, st: MtStyle, hAbs: number) {
    let m = CadRenderer._mtMeasure;
    if (!m) {
      try { m = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas')).getContext('2d') as CanvasRenderingContext2D | null; } catch { m = null; }
      CadRenderer._mtMeasure = m;
    }
    let w: number;
    if (m && typeof m.measureText === 'function') {
      const face = CadRenderer.cadFace(ttfFamily(st.font, true));   // 【追加 0.4062】
      m.font = `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}100px ${face.css}`;
      w = (m.measureText(s).width || 0) / 100 * face.k;
      if (!(w > 0) && s) w = CadRenderer.mtextEstimate(s);
    } else w = CadRenderer.mtextEstimate(s);
    return w * hAbs * (st.wf > 0 ? st.wf : 1) * (st.trk > 0 ? st.trk : 1);
  }
  static mtextEstimate(s: string) {   // 文字の幅の見積もり (全角 1、半角 0.6)
    let w = 0;
    for (const ch of s) w += CadRenderer.isFullWidthChar(ch) ? 1 : 0.6;
    return w;
  }
  /* 【変更 0.1673】楕円・楕円弧を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintEllipse(ent: CadEllipse) {
    const ctx = this.ctx;
    // 【重大修正】majorAxisEndpointは中心からの相対ベクトルであり(mathacadの
    // rotationAngle()/majorAxisLength()もcenterを減算せず直接使っている)、
    // 以前はここでwCenterを誤って減算していたため、実際の長軸長(数単位程度)ではなく
    // 「原点から中心までの距離」に近い巨大な値が半径として使われ、楕円が図面全体を
    // 覆うほど巨大に描画される原因になっていた。
    const c = this.toScreen(ent.center().x, ent.center().y);
    const wMe = ent.majorAxisEndpoint();
    const rotation = Math.atan2(wMe.y, wMe.x);
    const majorLen = Math.sqrt(wMe.x * wMe.x + wMe.y * wMe.y) * this.view.scale;
    const minorLen = Math.abs(majorLen * ent.minorRatio());   // 【修正 0.14101】短軸の比が負の壊れた楕円で canvas が例外を出し、後の図形が描かれなかった
    // SFC/DXFのEllipseパラメータ角は標準的に反時計回りのため anticlockwise=false
    // 【変更 0.2161】save・translate・scale(1, -1)・rotate・restore をやめ、上下を返した座標で 傾き・媒介変数の符号と回る向きを返して描く (_paintArc と同じ)
    ctx.beginPath();
    ctx.ellipse(c[0], c[1], majorLen, minorLen, -rotation, -ent.startParam(), -ent.endParam(), true);
    ctx.stroke();
  }
  /* 【変更 0.1673】スプラインを描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintSpline(ent: CadSpline) {
    const ctx = this.ctx;
    // 制御点を直接結ぶのではなく、B-Spline曲線を評価して描画する
    const pts = SplineEvaluator.evaluate(ent);
    if (pts.length < 2) return;
    ctx.beginPath();
    const p0 = this.toScreen(pts[0].x, pts[0].y, this._scratchPt1);
    ctx.moveTo(p0[0], p0[1]);
    for (let i = 1; i < pts.length; i++) {
      const p = this.toScreen(pts[i].x, pts[i].y, this._scratchPt1);
      ctx.lineTo(p[0], p[1]);
    }
    // mathacad/renderer/svg/SvgRenderer.renderSpline(): isClosed()ならパスを閉じる
    if (ent.isClosed()) ctx.closePath();
    ctx.stroke();
  }
  /* 【変更 0.1673】寸法を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintDimension(ent: CadDimension, compositionScale: number, layerColor: CadColor) {
    const ctx = this.ctx;
    // SvgRenderer/PdfRendererと同様に、匿名ブロック(*D)を展開して描画
    // 【変更 0.857】寸法のブロックの中にある寸法は、そのブロックをたどらない (下の「測った点から描く」に回す)。
    // 正規の *D ブロックの中に DIMENSION は無い。0.802 までは上限なしにたどったので、「寸法 2 個が次のブロックを指す」を
    // N 段つないだ数 KB の DXF で描く回数が 2^N になり (22 段で 629 万回)、縮小画像を作るだけで画面が固まった。
    // 自分を指す寸法では呼び出しが深くなりすぎて RangeError になり、図面が空になった (0.802 のレビューの A1)
    const block = this._inDimBlock ? undefined : ownEntry<CadBlock>(this.doc.blocks(), ent.blockName());
    if (block) {
      this._inDimBlock = true;
      try {
      // 【重大バグ修正】以前は子要素をrenderEntity()に直接渡すだけで、
      // 子要素自体がCadInsert(端点記号"_ARCHTICK"等への参照)だった
      // 場合の再帰的なブロック展開を一切行っていなかった。renderEntity()
      // は既に解決済みのプリミティブ図形を描画するだけであり、ブロックを
      // 展開する機能を持たないため、未展開のCadInsertがそのまま渡されると
      // 「未定義ブロック」フォールバック表示に直行していた(実データ:
      // Little_Square.dwgで寸法線の端点記号がことごとく赤いフォールバック
      // 文字列として表示される原因だった)。CadInsertの子要素は
      // transformInsertEntitiesで再帰的に展開してから描画する。
      for (const bEnt of block.entities()) {
        if (bEnt instanceof CadInsert) {
          const nestedBlock = ownEntry<CadBlock>(this.doc.blocks(), bEnt.blockName());
          if (nestedBlock) {
            const expanded = DocumentPostProcessor.transformInsertEntities(bEnt, nestedBlock, this.doc.blocks(), 0);
            for (const ex of expanded) this.renderEntity(ex, layerColor, compositionScale);
            continue;
          }
        }
        this.renderEntity(bEnt, layerColor, compositionScale);
      }
      } finally { this._inDimBlock = false; }
    } else if (ent.featurePoint1() && ent.featurePoint2()) {
      // 【重大修正】mathacad/renderer/svg/SvgRenderer.java の
      // renderDimensionFromPoints()/renderLinearDimFromPoints()/drawArrowhead()相当。
      // 以前はdefPt(寸法線中点)→txtPos(文字位置)へ単純に直線を引くだけで、
      // これが斜めの「矢印のような」余計な線として見えていた。延長線・寸法線・
      // 矢印(開いた山形)を正しく再現する。
      this.renderDimensionFromPoints(ent);
      const tm = ent.textMidpoint();
      if (ent.dimensionText() && tm) {   // 【変更 0.388】文字の位置の無い寸法は、寸法の文字を描かない
        // 【修正 v0.89】font を指定していなかったため、直前に描いた図形の
        // フォントサイズをそのまま引き継いで寸法値が極端に大きく/小さく
        // 表示されることがあった。また textAlign を save/restore の外で
        // 変更しており、以降の描画に状態が漏れていた。
        const b = this.toScreen(tm.x, tm.y);
        // 【修正 0.103】SXFが実際に持っている文字高を最優先で使う。
        // 従来の「寸法線中点と文字位置の距離×0.7」という推定は、文字を
        // 寸法線から離して配置する図面で桁違いに大きな文字を生んでいた
        // (C0DF016Z.SFC で 3.25mm の寸法値が 27mm で描かれていた)。
        // 文字高を持たない形式(DXF/DWG)のみ従来の推定にフォールバックする。
        let fs;
        if (Number.isFinite(ent.txtH) && ent.txtH > 0) {
          fs = Math.max(this._minFontPx(1), ent.txtH * this.view.scale);
        } else {
          const dp = ent.definitionPoint();
          const off = dp ? Math.max(Math.abs(tm.y - dp.y), Math.abs(tm.x - dp.x)) : 0;
          fs = Math.max(this._minFontPx(8), (off > 0.001 ? off * 0.7 : 2.5) * this.view.scale);
        }
        ctx.save();
        ctx.font = `${fs}px 'MS Gothic', sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.setLineDash([]);
        // 【修正 0.103】文字回転角(末尾10パラメータの7番目)を反映する。
        const rotDeg = Number.isFinite(ent.txtRot) ? ((ent.txtRot % 360) + 360) % 360 : 0;
        const nrm = rotDeg > 180 ? rotDeg - 360 : rotDeg;
        if (Math.abs(nrm) > 0.5) {
          ctx.translate(b[0], b[1]);
          ctx.rotate(-nrm * Math.PI / 180);
          ctx.fillText(ent.dimensionText(), 0, 0);
        } else {
          ctx.fillText(ent.dimensionText(), b[0], b[1]);
        }
        ctx.restore();
      }
    }
  }
  /* 【追加 0.4164】ハッチングのグラデーションの塗り。輪を向き (ang) の軸で測った範囲に、名前ごとの形で 2 色を置く
   *  (LINEAR = 1→2、CYLINDER = 1→2→1、SPHERICAL = 中心が 2 の円、HEMISPHERICAL = 下の辺の中ほどが 2 の円、CURVED = 下が 2 の曲がった帯。
   *  INV… は 2 色を入れ替える)。shift が 0 でなければ中心を左上へずらす (AutoCAD の「中央」を外したとき)。座標は画面の上で作る */
  _hatchGradient(gr: NonNullable<CadHatch['grad']>, loops: Point2D[][]): CanvasGradient | null {
    const ctx = this.ctx;
    if (typeof ctx.createLinearGradient !== 'function') return null;
    const r = gr.ang * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const l of loops) for (const q of l) {
      const u = q.x * ux + q.y * uy, v = -q.x * uy + q.y * ux;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    if (!(u1 > u0) && !(v1 > v0)) return null;
    const W = (u: number, v: number) => { const p = this.toScreen(u * ux - v * uy, u * uy + v * ux); return [p[0], p[1]]; };   // 写す (toScreen は同じ配列を返すことがある)
    const inv = /^INV/.test(gr.name), kind = gr.name.replace(/^INV/, '');
    const a = inv ? gr.c2 : gr.c1, b = inv ? gr.c1 : gr.c2;
    // ずれ (461・GFSHIFT) は 0 = 中央、0 でない = 左上へずらす (BricsCAD の説明では Off・On の 2 つ)。ずらす量は範囲の 4 分の 1 とした
    const on = Number.isFinite(gr.shift) && gr.shift !== 0, sh = on ? 0.25 * (u1 - u0) : 0;
    const um = (u0 + u1) / 2 - sh, vm = (v0 + v1) / 2 + (on ? 0.25 * (v1 - v0) : 0);
    const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);   // 2 点の距離
    let g: CanvasGradient;
    if (kind === 'SPHERICAL' || kind === 'HEMISPHERICAL') {
      const c = kind === 'SPHERICAL' ? W(um, vm) : W(um, v0);
      const rad = kind === 'SPHERICAL' ? Math.hypot(u1 - u0, v1 - v0) / 2 : Math.max(v1 - v0, (u1 - u0) / 2);
      const e = W(um + rad, kind === 'SPHERICAL' ? vm : v0);
      g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], Math.max(1e-6, dist(c, e)));
      g.addColorStop(0, b); g.addColorStop(1, a);
    } else if (kind === 'CURVED') {
      const p0 = W(um, v0), p1 = W(um, v1);
      g = ctx.createLinearGradient(p0[0], p0[1], p1[0], p1[1]);
      g.addColorStop(0, b); g.addColorStop(0.35, a); g.addColorStop(1, a);
    } else if (kind === 'CYLINDER') {
      const p0 = W(u0 - sh, vm), p1 = W(u1 - sh, vm);
      g = ctx.createLinearGradient(p0[0], p0[1], p1[0], p1[1]);
      g.addColorStop(0, a); g.addColorStop(0.5, b); g.addColorStop(1, a);
    } else {
      const p0 = W(u0 - sh, vm), p1 = W(u1 - sh, vm);
      g = ctx.createLinearGradient(p0[0], p0[1], p1[0], p1[1]);
      g.addColorStop(0, a); g.addColorStop(1, b);
    }
    return g;
  }
  /* 【追加 0.13051】DynaCAD の面と大きな塗りの印刷。下の線と字が隠れないように透けさせる。
     白黒は黒を薄く (元の色が暗いほど濃く 0.08〜0.28)、カラーは元の色を 0.35。どちらも塗りの段の濃さを掛ける (白黒の下限は 0.06) */
  _fillPrintTint(ent: CadHatch, path: Path2D, mono: boolean) {
    const ec = colorFacts(ent.properties().color);
    const f = ec.byLayer ? colorFacts(this.doc?.layer(ent.properties().layerName)?.color) : ec;
    const own = ent.printColor || f.hex || '';
    const hex = /^#[0-9a-f]{6}$/i.test(own) ? own : '#000000', n = parseInt(hex.slice(1), 16);
    const y = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = mono ? Math.max(0.06, (ent.printTint as number) * (0.08 + 0.2 * (1 - y))) : (ent.printTint as number) * 0.35;   // 【変更 0.13221】白黒は下限 6 % (淡い色の薄い段が紙で見えなくならないように)
    ctx.fillStyle = mono ? '#000000' : hex;
    ctx.fill(path, 'evenodd');
    ctx.restore();
  }
  // ハッチングを描く。塗り (SOLID) は塗って輪郭、模様は輪郭と中の線。文字の枠の所は抜く
  /* 【変更 0.1673】ハッチングを描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintHatch(ent: CadHatch) {
    const ctx = this.ctx;
    // mathacad/renderer/svg/SvgRenderer.java の renderHatch()/renderHatchLines() 相当。
    // SOLIDは半透明フィル+輪郭線、LINE_PATTERN/PREDEFINEDは輪郭線+内部ハッチ線を描画する。
    // 【変更 0.3435】文字の枠の境界は塗りから外し、あとで切り抜く
    const tbSet = ent.textBoxes ? new Set(ent.textBoxes) : null;
    const all = ent.boundaries();
    const loops = all.filter((loop, k) => loop.length >= 3 && !tbSet?.has(k));
    const tbLoops = tbSet ? all.filter((loop, k) => loop.length >= 3 && tbSet.has(k)) : [];
    if (loops.length > 0) {
      // 【変更 0.4441】輪は LoopPath で足す (Path2D の closePath を輪の数だけ呼ぶと Chrome では輪の数の二乗で遅い。島の多いハッチング)
      const boundaryLp = new LoopPath();
      // 【追加 0.706】ハッチングの方式 (DXF の 75): 1 = いちばん外側の輪とその内の島まで、2 = いちばん外側の輪だけ (中も全部塗る)。
      // 塗りと模様に使う輪をここで選ぶ (輪郭は全部引く)。0.701 までは方式を見ずにいつも 1 つおきだった (0.680 のレビューの DXF ハッチング方式)
      const fillLoops = ent.style ? CadRenderer.hatchLoopsForStyle(ent, loops) : loops;
      const fillLp = fillLoops === loops ? boundaryLp : new LoopPath();
      if (fillLp !== boundaryLp) for (const loop of fillLoops) {
        const p0 = this.toScreen(loop[0].x, loop[0].y, this._scratchPt1);
        fillLp.moveTo(p0[0], p0[1]);
        for (let i = 1; i < loop.length; i++) { const p = this.toScreen(loop[i].x, loop[i].y, this._scratchPt1); fillLp.lineTo(p[0], p[1]); }
        fillLp.closePath();
      }
      for (const loop of loops) {
        const p0 = this.toScreen(loop[0].x, loop[0].y, this._scratchPt1);
        boundaryLp.moveTo(p0[0], p0[1]);
        for (let i = 1; i < loop.length; i++) {
          const p = this.toScreen(loop[i].x, loop[i].y, this._scratchPt1);
          boundaryLp.lineTo(p[0], p[1]);
        }
        boundaryLp.closePath();
      }
      const boundaryPath = boundaryLp.done()!, fillPath = fillLp.done()!;
      if (tbLoops.length) {
        // 画面より広い四角と文字の枠を 1 つおきで切り抜くと、文字の枠の外だけが残る (座標は画面の上。変換は掛かっていない)
        const cut = new Path2D();
        const r = this._coverRect();
        cut.rect(r[0], r[1], r[2], r[3]);
        for (const loop of tbLoops) {
          const p0 = this.toScreen(loop[0].x, loop[0].y, this._scratchPt1);
          cut.moveTo(p0[0], p0[1]);
          for (let i = 1; i < loop.length; i++) { const p = this.toScreen(loop[i].x, loop[i].y, this._scratchPt1); cut.lineTo(p[0], p[1]); }
          cut.closePath();
        }
        ctx.save();
        ctx.clip(cut, 'evenodd');
      }
      if (ent.printTint !== undefined && (this as unknown as { _printing?: boolean })._printing) {
        this._fillPrintTint(ent, fillPath, ctx.mono);
      } else if (ent.opaque && ent.grad && !ctx.mono) {
        // 【追加 0.4164】グラデーション (0.4163 までは 1 つ目の色で塗った)。白黒の印刷は今までどおり 1 色
        const g = this._hatchGradient(ent.grad, fillLoops);
        if (g) { ctx.save(); ctx.fillStyle = g; ctx.fill(fillPath, 'evenodd'); ctx.restore(); }
        else ctx.fill(fillPath, 'evenodd');
      } else if (ent.opaque) {
        ctx.fill(fillPath, 'evenodd');   // 【追加 0.605】JWW の円のソリッドは四角のソリッドと同じく、濃く塗るだけ
      } else if (ent.hType === CadHatch.HatchType.SOLID) {
        ctx.save();
        ctx.globalAlpha = 0.3;
        ctx.fill(fillPath, 'evenodd');   // 【変更 0.209】中の島 (穴) は塗らない
        ctx.restore();
        ctx.stroke(boundaryPath);
      } else {
        ctx.stroke(boundaryPath);
        ctx.save();
        ctx.clip(fillPath, 'evenodd');   // 【変更 0.209】中の島 (穴) にはハッチ線を引かない
        const b = ent.bounds();
        // 【追加 0.706】模様の線の組が 2 つ以上か破線を含むときは、組ごとに基準点・ずれ・破線のとおりに引く (0.701 までは 1 組目だけを実線で引いた。
        // 0.680 のレビューの DXF の複数線ハッチング)。1 組の実線は今までどおりの引き方
        if (ent.patLines && (ent.patLines.length > 1 || ent.patLines.some(l => l.dash.length > 0))) {
          this.drawHatchPatLines(ctx, ent.patLines, b);
          ctx.restore();
          if (tbLoops.length) ctx.restore();
          return;
        }
        const angleRad = (ent.ang || 0) * Math.PI / 180;
        const cos = Math.cos(angleRad),
          sin = Math.sin(angleRad);
        const cx = (b.minX + b.maxX) / 2,
          cy = (b.minY + b.maxY) / 2;
        const diag = Math.sqrt((b.maxX - b.minX) ** 2 + (b.maxY - b.minY) ** 2);
        // 【修正 0.185】線の本数は 4,000 本ほどまで (間隔がとても小さい値だと何百億本を
        // 引こうとして、一覧のサムネイルを含めて画面が固まった)
        const spacing = Math.max(ent.scl > 0 ? ent.scl : 5.0, diag / 2000);
        const count = Math.floor(diag / spacing) + 1;
        // 【変更 0.4661】引く範囲 (囲みと画面の近くの重なり) に掛かる本だけを、その間の長さだけ引く (R1。0.4641 までは真ん中から前後に
        //   diag ずつ、囲みの外まで全部引いた)。線の位置 (真ん中からの間隔の倍数) は同じなので、塗りの形で切った絵は変わらない
        const R = this._hatchSpanRect(b), k = Math.abs(this.view.scale), pad = k > 0 ? 2 / k : 0;
        const [n0, n1] = R ? CadRenderer.projRange(R, cx, cy, -sin, cos) : [0, 0];
        const iA = Math.max(-count, Math.floor(n0 / spacing)), iB = R ? Math.min(count, Math.ceil(n1 / spacing)) : iA - 1;
        for (let i = iA; i <= iB; i++) {
          const offset = i * spacing;
          const px = cx + offset * (-sin);
          const py = cy + offset * cos;
          const [ta, tb] = CadRenderer.projRange(R!, px, py, cos, sin);
          const w1 = this.toScreen(px + (ta - pad) * cos, py + (ta - pad) * sin, this._scratchPt1);
          const w2 = this.toScreen(px + (tb + pad) * cos, py + (tb + pad) * sin, this._scratchPt2);
          ctx.beginPath();
          ctx.moveTo(w1[0], w1[1]);
          ctx.lineTo(w2[0], w2[1]);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (tbLoops.length) ctx.restore();
    }
  }
  /* 【変更 0.1673】定義の見つからないブロックの挿入を描く。0.1672 までは renderEntity の中にあった (中身は同じ) */
  _paintMissingInsert(ent: CadInsert) {
    const ctx = this.ctx;
    // 注意: 正常なブロックは render() 内で展開・キャッシュ済みのためここには到達しません。
    // ここに到達するのは、ブロック定義が見つからない（データ欠損等）場合のみです。
    // フォールバックとして、挿入点とブロック名を描画して欠損状態を可視化します。
    const p = this.toScreen(ent.position().x, ent.position().y);
    ctx.beginPath();
    ctx.arc(p[0], p[1], 3, 0, Math.PI * 2);
    ctx.fill();
    const fontSize = Math.max(4, 8 * this.view.scale);
    ctx.font = `${fontSize}px 'MS Gothic', sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(`[未定義ブロック: ${ent.blockName()}]`, p[0] + 5, p[1] - 5);
  }
}
// 【変更 0.379】図面の解析の Worker と、届いた図面の復元は formats/cad/cad-worker-pool.ts に分けた。
// 【変更 0.1563】ここから出し直すのをやめた (中継の export。docs/naming.md の 9)。使う所は cad-worker-pool から直に読む
