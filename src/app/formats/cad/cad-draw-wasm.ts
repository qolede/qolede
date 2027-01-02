// 【追加 0.10741】図面の 1 コマを Rust (rust/kernels/src/cad_draw.rs) の命令の束で描く (作者の依頼「描く所まで Rust に移す」、
// 報告 描画のRust・WASM化の検討_10631.md の ①、段 1)。
//   ・描く前に 1 度だけ、レイヤごとの図形 (LayerCache) を数の並び (場面) にして部品に置く (sceneFor)。色はテーマなどが変わったら置き直す。
//   ・1 コマごとに倍率・ずらし・画面の範囲・レイヤの表示を渡し、部品が返す命令を順に canvas に流す (drawGen)。
//   ・部品はレイヤの順になめ、画面の外の図形を省き、線の太さ・破線の模様と位相・色を決めて、線・円・円弧・折れ線・SOLID・WIPEOUT を
//     画面の座標の命令にする (0.10841 から楕円・点・文字・ハッチング・寸法なども)。部品で扱えない図形は「JS で描く」の命令で、renderEntity が描く。
//   ・canvas への命令の並びは 0.10731 の _renderGen と同じ (tests/unit/cad-draw-10741.test.ts)。
//   ・0.10741 では SXF などの定義の順に描く図面・ラスタ・重ね比べ・色や線種の絞り込み・Jw_cad・印刷を外していたが、後の版で扱うようにした。
//     今 _renderGen の JS で描くのは、部品が使えないときと、ブロックの切り抜き (XCLIP) のある図形を含む仕分け先。
import type { CadBlock } from '../../../cad-engine/common/model';
import { ownEntry } from '../../../cad-engine/common/model';
import { diffColor } from './cad-diff';   // 【追加 0.11191】
import { openKernels } from '../../../common/wasm/kernels';
import type { KernelsExports } from '../../../common/wasm/kernels';
import { CadArc, CadCircle, CadDimension, CadEllipse, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, CadXline, DocumentPostProcessor, SplineEvaluator } from '../../../cad-engine/index';
import type { CadEntity } from '../../../cad-engine/index';
import { JwwColor, JwwEmbed } from '../../base/view-prefs';
import { ttfFamily } from '../../../cad-engine/common/text-font';
import { LoopPath } from '../../../common/loop-path';
import type { MtLayout } from '../../../cad-engine/common/mtext-layout';

// 図形の種類 (cad/common/draw.rs の K_… と同じ番号)
// 【追加 0.11191】ラスタ画像の枠 (何もしない)・ラスタ画像 (定義の順に JS の _drawRasterEnt で描く)。【追加 0.11311】K_RANDOM = Jw_cad のランダム線
const K_NOP = 17, K_RASTER = 18, K_RANDOM = 19, O_RASTER = 47;
const K_SKIP = 16;   // 【追加 0.11173】描かない図形 (Jw_cad の補助線種・表示のみレイヤ)
const K_JS = 0, K_LINE = 1, K_CIRCLE = 2, K_ARC = 3, K_POLY = 4, K_SOLID = 5, K_WIPEOUT = 6,
  K_ELLIPSE = 7, K_SPLINE = 8, K_POINT = 9, K_XLINE = 10,   // 【追加 0.10841】
  K_TEXT = 11,   // 【追加 0.10842】
  K_MTEXT = 12,   // 【追加 0.10843】
  K_GROUP = 13,   // 【追加 0.10844】寸法の頭 (線の太さ・線種・色だけ決める。描くのは後に続く *D ブロックの子)
  K_HATCH = 14,   // 【追加 0.10845】
  K_DIMPT = 15;   // 【追加 0.11022】ブロックの無い寸法 (測った点から描く)
// 命令 (cad/common/draw.rs の O_… と同じ番号)
const O_LW = 1, O_COLOR = 2, O_DASH = 3, O_DOFF = 4, O_BEGIN = 5, O_MOVE = 6, O_LINE = 7, O_ARC = 8, O_CLOSE = 9, O_STROKE = 10, O_FILL = 11,
  O_WIPEFILL = 12, O_JS = 13, O_CIRCLE = 14, O_ELLIPSE = 15,
  // 【追加 0.10842】文字
  O_SAVE = 16, O_RESTORE = 17, O_FONT = 18, O_ALIGN = 19, O_BASE = 20, O_NODASH = 21, O_TRANSLATE = 22, O_ROTATE = 23, O_SCALE = 24, O_TRANSFORM = 25, O_TEXT = 26,
  // 【追加 0.10843】複数行の文字 (MTEXT)
  O_MTBEGIN = 27, O_MTCOL = 28, O_RAWLW = 29, O_MTEND = 30,
  // 【追加 0.10845】ハッチング: 輪の道 (LoopPath) を作り、塗る・線を引く・切り抜く
  O_PBEGIN = 31, O_PMOVE = 32, O_PLINE = 33, O_PCLOSE = 34, O_PDONE = 35, O_PFILL = 36, O_PSTROKE = 37, O_PCLIP = 38, O_ALPHA = 39, O_PSEL = 40,
  O_RAWDASH = 41,   // 【追加 0.11021】setLineDash (save の中なので模様の控えは変えない)
  // 【追加 0.11061】幅を測って収める文字・飾りの線
  O_FITM = 42, O_FITSCALE = 43, O_DECO = 44,
  // 【追加 0.11171】ハッチングの文字の枠の切り抜き・グラデーション
  O_TBCLIP = 45, O_GRADFILL = 46;
const ALIGNS: CanvasTextAlign[] = ['left', 'center', 'right'];
const BASES: CanvasTextBaseline[] = ['alphabetic', 'bottom', 'middle', 'top'];
/* 1 回に命令にする図形の数 (この数ごとに描く時間の持ち時間を見る) */
const STEP_ENTS = 256;
/** 【追加 0.14701】SXF で、本来の大きさがこれ (px) に満たない字は、読めるように大きくする下限を掛けない */
export const SXF_TRUE_TEXT_PX = 2;

export type Cache = Record<string, CadEntity[]>;   // レイヤ → 図形の並び
export interface CadDrawScene { gen: number; id: number; ents: CadEntity[]; layers: string[]; layerCounts: number[]; dashes: number[][]; shapeKey: string; colorKey: string; colors: string[];   // 部品に渡した図面 1 枚 (部品の中の番号と、番号で引く色・文字・レイヤの表)
  /* 【追加 0.10842】文字 (plainText) と書体 (CSS) の表 */
  texts: string[]; faces: string[];
  /* 【追加 0.10843】MTEXT の字の色の書式 (rgb・aci、無ければ null) */
  mtCols: [number | null, number | null][];
  /* 【追加 0.11061】文字の飾りの線 (下線・上線・取り消し線) の範囲 (行ごと) */
  decos: unknown[][];
  /* 【追加 0.11172】区間 (同じレイヤ・同じ配置の持ち主が続く図形の並び) ごとの SXF の持ち主 (配置のレイヤ)。無ければ undefined */
  owners: (string[] | undefined)[];
  /* 【追加 0.11172】重ならないレイヤ名 (色の表の印に使う) */
  uniq: string[] }

/* 【追加 0.11172】場面の区間。仕分け先のレイヤごと、描く順の指定のある図面 (SXF・WIPEOUT のある DXF/DWG) は定義の順に同じレイヤが続く所ごと */
interface Seg { ln: string; ents: CadEntity[]; own?: string[] }
interface SegSet { own: unknown; n: number; segs: Seg[]; uniq: string[]; seq: boolean }   // 区間に分けた結果の控え (own と n が同じ間は使い回す)
const SEGS = new WeakMap<object, SegSet>();
function segsOf(r: any, cache: Cache): SegSet {   // 場面を区間に分ける (描く順の指定が無ければレイヤごと、あれば同じレイヤ・同じ持ち主の続きごと。順のある方は覚えておく)
  const seq: CadEntity[] | undefined = r._seqOf ? r._seqOf.get(cache) : undefined;
  if (!seq) {
    const uniq = Object.keys(cache);
    return { own: undefined, n: -1, segs: uniq.map(ln => ({ ln, ents: cache[ln] })), uniq, seq: false };
  }
  const hit = SEGS.get(seq);
  const own = r._sxfOwners as Map<CadEntity, string[]> | undefined;
  if (hit && hit.n === seq.length && hit.own === own) return hit;
  const segs: Seg[] = [], names = new Set<string>();
  let cur: Seg | null = null;
  for (const e of seq) {
    const ln = e.properties().layerName, ow = own ? own.get(e) : undefined;
    if (!cur || cur.ln !== ln || cur.own !== ow) { cur = { ln, ents: [], own: ow }; segs.push(cur); names.add(ln); }
    cur.ents.push(e);
  }
  const set = { own, n: seq.length, segs, uniq: [...names], seq: true };
  SEGS.set(seq, set);
  return set;
}
/* 【追加 0.11172】区間ごとに見えるか (レイヤが見えて印刷できる。SXF の持ち主のレイヤも同じ) */
export function segVisible(r: any, sc: CadDrawScene, layers: any[]): boolean[] {
  return layers.map((l, i) => {
    if (!l.visible || !l.plottable) return false;
    const ow = sc.owners[i];
    return !(ow && ow.some(o => { const q = r.doc.layer(o); return !q.visible || !q.plottable; }));
  });
}

/* 描画で使う部品 (図面をまたいで 1 つ。止まったら起こし直し、場面は作り直す) */
let K: KernelsExports | null = null;
let gen = 0;
export function kern(): KernelsExports {   // 描画に使う部品 (初めてのとき起こし、世代 gen を進める)
  if (!K) { K = openKernels(); gen++; }
  return K;
}
/* 部品を起こし直した回数 (場面の番号が変わる) */
export function kernGen(): number { return gen; }
/* 部品の中で止まったら捨てる (次に起こし直す) */
export function broken(e: unknown) {
  if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) K = null;
}
// 仕分け先が要らなくなったら場面を放す
const reg = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry<{ gen: number; id: number }>(s => { if (K && s.gen === gen) { try { K.cad_draw_free(s.id); } catch (e) { broken(e); } } }) : null;

/* 仕分け先 → 場面 (場面を置けない仕分け先は null) */
const SCENES = new WeakMap<Cache, CadDrawScene | null>();
const SCENES_KEY = new WeakMap<Cache, string>();

/* 数を部品に置く */
export function kernPut(k: KernelsExports, a: Float64Array | Int32Array | Uint32Array | Uint8Array): number {
  const n = a.byteLength;
  const p = k.alloc8(Math.max(8, n)) >>> 0;
  new Uint8Array(k.memory.buffer, p, n).set(new Uint8Array(a.buffer, a.byteOffset, n));
  return p;
}

/* 場面を作って置く。切り抜きのある図形があれば null (この仕分け先は JS で描く) */
function build(r: any, cache: Cache): CadDrawScene | null {
  const R = r.constructor;
  const ents: CadEntity[] = [], layers: string[] = [], layerEnd: number[] = [];
  const owners: (string[] | undefined)[] = [];
  const data: number[] = [];
  const pats = new Map<number[], number>(), patList: number[][] = [];
  const ltIds = new Map<unknown, number>();
  const texts: string[] = [], faces: string[] = [], faceIds = new Map<string, number>();
  const decos: unknown[][] = [];
  const mtCols: [number | null, number | null][] = [], mtColIds = new Map<string, number>();
  const faceOf = (css: string) => {   // 書体の指定に番号を振る (同じものには同じ番号)
    let fi = faceIds.get(css);
    if (fi === undefined) { fi = faces.length; faceIds.set(css, fi); faces.push(css); }
    return fi;
  };
  const segSet = segsOf(r, cache);
  const jw = r.doc && r.doc._jww;
  const rasters: Map<number, unknown> | null = r.rasterImgs && r.rasterImgs.size ? r.rasterImgs : null;
  const sf = r.styleFilter && r.styleFilter.active() ? r.styleFilter : null;   // 【追加 0.11191】
  for (const sg of segSet.segs) {
    const layerColor = sf ? r.doc.layer(sg.ln).color : null;
    layers.push(sg.ln); owners.push(sg.own);
    for (const top of sg.ents) {
      if (DocumentPostProcessor.clips.get(top)) return null;
      // 【追加 0.10844】寸法は頭 (K_GROUP) の後に *D ブロックの子を並べる (_paintDimension と同じ順と色・線の太さ)。画面の外かは寸法の外接矩形で見る
      const kids = dimKids(r, top);
      const list = kids ? [top, ...kids] : [top];
      const tb = R.cullBounds(top), tgap = r._gapBefore?.has(top) ? 1 : 0;
      for (let q = 0; q < list.length; q++) {
        const ent = list[q];
        ents.push(ent);
        const pr = ent.properties();
        let k = K_JS;
        if (kids && q === 0) k = K_GROUP;
        else if (ent instanceof CadLine) k = K_LINE;
        else if (ent instanceof CadCircle) k = K_CIRCLE;
        else if (ent instanceof CadArc) k = K_ARC;
        else if (ent instanceof CadPolyline) k = K_POLY;
        else if (ent instanceof CadSolid) k = K_SOLID;
        else if (ent instanceof CadWipeout) k = K_WIPEOUT;
        else if (ent instanceof CadEllipse) k = K_ELLIPSE;   // 【追加 0.10841】
        else if (ent instanceof CadSpline) k = K_SPLINE;
        else if (ent instanceof CadPoint) k = K_POINT;
        else if (ent instanceof CadXline) k = K_XLINE;
        else if (ent instanceof CadText && textByKernel(r, ent) && !(jw && jw.textBg)) k = K_TEXT;   // 【追加 0.10842】
        else if (ent instanceof CadHatch && hatchByKernel(ent) && !(r._printing && ent.printTint !== undefined)) k = K_HATCH;   // 【追加 0.13051】印刷の薄い塗りは JS
        else if (ent instanceof CadDimension && q === 0 && !ownEntry(r.doc.blocks(), ent.blockName())) k = K_DIMPT;   // 【追加 0.11022】ブロックの無い寸法
        let lay: MtLayout | null = null;
        if (ent instanceof CadMtext) { lay = R.mtextLayout(ent, r._styleFamily(ent.style)) as MtLayout; if (mtextByKernel(lay)) k = K_MTEXT; }   // 【追加 0.10843】
        // 【追加 0.11173】Jw_cad・JWC: ランダム線は K_RANDOM (部品が波にして描く)、補助線種・表示のみレイヤで描かない図形は K_SKIP (色の上書きは colorsFor)
        if (jw) {
          if (k !== K_GROUP && r._jwwRandom(ent)) k = K_RANDOM;
          // 【追加 0.13891】画面の点線の円・円弧・楕円は JS で描く (横と縦の動きの大きい方で刻む。cad-renderer の _paintJwwCurveDash)
          else if (k !== K_GROUP && jw.dashStretch && !r._printing && R.isJwwCurve(ent) && jw.screenDash?.[pr.lineTypeName] && r.resolveDashArray(ent)) k = K_JS;
          if (R.jwwVisibility(ent, jw, JwwColor.current === 'screen' && !r._printing) === false || (q > 0 && R.jwwVisibility(top, jw, JwwColor.current === 'screen' && !r._printing) === false)) k = K_SKIP;   // 寸法の頭が描かれなければ子も描かない
        }
        // 【追加 0.11191】色・線種で隠した図形 (cad-style-filter) は描かない。寸法の頭が隠れたら子も隠れる (renderEntity の入口の判定と同じ)
        if (sf && (sf.hides(ent, layerColor) || (q > 0 && sf.hides(top, layerColor)))) k = K_SKIP;
        // 【追加 0.11191】ラスタ画像で描く枠: 定義の順に描くなら画像をその順に (K_RASTER)、そうでなければ画像は先にまとめて描くので枠は何もしない (K_NOP)
        if (rasters && pr.rasterIdx !== undefined && rasters.has(pr.rasterIdx)) k = segSet.seq ? K_RASTER : K_NOP;
        const b = tb;
        let pat = -1, lts = 1, lt = 0;
        if (k !== K_JS) {
          let dp: number[] | null = r.resolveDashArray(ent);
          // 【追加 0.12991】画面の Jw_cad の点線・鎖線は、見出しの画面の模様 (画素) のまま (尺度 0 の印)
          const screenPx = dp && jw && jw.dashStretch && !r._printing ? R.jwwScreenDash(jw.screenDash?.[pr.lineTypeName]) : undefined;
          if (screenPx) dp = screenPx;
          if (dp) {
            let i = pats.get(dp);
            if (i === undefined) { i = patList.length; pats.set(dp, i); patList.push(dp); }
            pat = i;
            lts = (pr.ltScale || 1) * r._ltMul;
            if (jw && jw.dashStretch && R.JWW_STRETCH.test(pr.lineTypeName)) lts = -lts * (r._printing && !pr.lineTypeName.startsWith('JWW_SXF') ? jw.dashPrint || 1 : 1);   // 【追加 0.12991】負は Jw_cad の点線・鎖線 (直線は伸び縮みさせる)。印刷はドット単位の図面の長さにする
            if (screenPx) lts = k === K_LINE ? R.JWW_SCREEN_FIT : 0;   // 【追加 0.14061】直線は模様を整数個に伸ばす
          }
          const name = pr.lineTypeName;
          let li = ltIds.get(name);
          if (li === undefined) { li = ltIds.size; ltIds.set(name, li); }
          lt = li;
        }
        data.push(k, q === 0 ? tgap : 0, b ? b.minX : NaN, b ? b.minY : NaN, b ? b.maxX : NaN, b ? b.maxY : NaN,
          k === K_JS ? 0 : r.resolveStrokeWidth(ent), pat, lts, lt);
        if (k === K_LINE) { const e = ent as CadLine, s = e.start(), t = e.end(); data.push(s.x, s.y, t.x, t.y); }
        else if (k === K_CIRCLE) { const e = ent as CadCircle, c = e.center(); data.push(c.x, c.y, e.radius()); }
        else if (k === K_ARC) { const e = ent as CadArc, c = e.center(); data.push(c.x, c.y, e.radius(), e.startAngle(), e.endAngle(), e.isCw ? 1 : 0); }
        else if (k === K_POLY) {
          const e = ent as CadPolyline, v = e.vertices();
          data.push(e.closed() ? 1 : 0, e.segDash === true ? 1 : 0, v.length);
          for (const q of v) data.push(q.point.x, q.point.y, q.hasBulge() ? q.bulge : 0);
        } else if (k === K_SOLID) { const e = ent as CadSolid; data.push(e.p1.x, e.p1.y, e.p2.x, e.p2.y, e.p4.x, e.p4.y, e.p3.x, e.p3.y); }
        else if (k === K_WIPEOUT) {
          const e = ent as CadWipeout;
          data.push(e.frame ? 1 : 0, e.boundary.length);
          for (const q of e.boundary) data.push(q.x, q.y);
        } else if (k === K_ELLIPSE) {
          const e = ent as CadEllipse, c = e.center(), m = e.majorAxisEndpoint();
          data.push(c.x, c.y, m.x, m.y, e.minorRatio(), e.startParam(), e.endParam());
        } else if (k === K_SPLINE) {
          // 曲線を折れ線にするのは今までどおり SplineEvaluator (図形に覚える)
          const e = ent as CadSpline, pts = SplineEvaluator.evaluate(e);
          data.push(e.isClosed() ? 1 : 0, pts.length);
          for (const q of pts) data.push(q.x, q.y);
        } else if (k === K_POINT) {
          // 半径: 線色ごとの半径 (JWW、用紙の mm) か、_pointRadius の画素 (_paintPoint と同じ)
          const e = ent as CadPoint;
          data.push(e.pos.x, e.pos.y, r._pointMm(e), r._pointRadius());
        } else if (k === K_RANDOM) {
          // 【追加 0.11311】形 (0 線・1 円弧・2 円)、形 (32 ビット)・振幅・ピッチ (画素)、形ごとの値 6 つ (_paintJwwRandom と randomWave は Rust)
          const rl0 = r._jwwRandom(ent)!;
          const rl = rl0.mm ? { pattern: rl0.pattern, wide: -rl0.wide, pitch: -rl0.pitch } : rl0;   // 【追加 0.12991】負は用紙の mm
          if (ent instanceof CadLine) { const a = ent.start(), b = ent.end(); data.push(0, rl.pattern, rl.wide, rl.pitch, a.x, a.y, b.x, b.y, 0, 0); }
          else { const e = ent as CadArc | CadCircle, c = e.center(); data.push(ent instanceof CadArc ? 1 : 2, rl.pattern, rl.wide, rl.pitch, c.x, c.y, e.radius(), ent instanceof CadArc ? ent.startAngle() : 0, ent instanceof CadArc ? ent.endAngle() : 0, ent instanceof CadArc && ent.isCw ? 1 : 0); }
        } else if (k === K_XLINE) {
          const e = ent as CadXline;
          data.push(e.base.x, e.base.y, e.dir.x, e.dir.y, e.ray ? 1 : 0);
        } else if (k === K_TEXT) {
          // 文字の値 (並べ方は cad/common/draw.rs の paint_text)。書体は文字スタイルの TrueType の書体 (cadFace)、文字は書式を除いた plainText
          const e = ent as CadText, pos = e.effectivePosition(), face = r._textFace(e);   // 【変更 0.11312】Jw_cad・JWC は図面の書体名
          const fi = faceOf(face.css);
          const t = e.plainText();
          const num = (v: unknown) => (typeof v === 'number' ? v : NaN);   // 数でなければ NaN にする
          data.push(pos.x, pos.y, e.height(), face.k, fi, e.bold ? 1 : 0, e.ha || 0, e.va || 0, e.isVert ? 1 : 0, num(e.rot), num(e.wf), e.mirror || 0, e.oblique || 0,
            num(e.fitW), num(e.fitSp), texts.length, t.length);
          texts.push(t);
          for (let j = 0; j < t.length; j++) data.push(t.charCodeAt(j));
        // 【追加 0.11061】両端揃え・フィットの点 (点 10・点 11)、飾りの線の範囲の番号 (無ければ -1)
        const fit = (e.ha === 3 || e.ha === 5) && e.alignPt && e.pos && !e.isVert;
        const dl = e.decoLines();
        data.push(fit ? 1 : 0, fit ? e.pos.x : 0, fit ? e.pos.y : 0, fit ? e.alignPt!.x : 0, fit ? e.alignPt!.y : 0, dl ? decos.push(dl as unknown[][]) - 1 : -1, e.jwwCell ? 1 : 0, e.halfSp ? (e.halfUpright ? 2 : 1) : 0);
        } else if (k === K_MTEXT && lay) {
          // 組み版 (字の幅を量って折り返す所) は今までどおり JS の mtextLayout。置いた字を描く手順は cad/common/draw.rs の paint_mtext
          const e = ent as CadMtext, pos = e.position();
          data.push(pos.x, pos.y, e.ap, e.rotation(), e.back ? 1 : 0, lay.width, lay.height, e.h, lay.items.length);
          for (const p of lay.items) {
            const it = p.it, st = it.st, face = R.cadFace(ttfFamily(st.font, true));
            const ck = String(st.rgb) + ',' + String(st.aci);
            let ci = mtColIds.get(ck);
            if (ci === undefined) { ci = mtCols.length; mtColIds.set(ck, ci); mtCols.push([st.rgb, st.aci]); }
            const s = it.k === 'text' ? it.s : '';
            data.push(p.x, p.y, p.w, st.h, face.k, faceOf(face.css), st.wf, st.obl, (st.bold ? 1 : 0) + (st.italic ? 2 : 0),
              st.ul ? 1 : 0, st.ol ? 1 : 0, st.st ? 1 : 0, ci, it.k === 'text' ? 1 : 0, texts.length, s.length);
            texts.push(s);
          }
        } else if (k === K_GROUP) data.push(kids!.length);
        else if (k === K_HATCH) {
          // 塗りと模様に使う輪 (方式 75 で選ぶ) と輪郭の輪。線の位置を決める外接矩形・角度・間隔 (並べ方は cad/common/draw.rs の paint_hatch)
          const e = ent as CadHatch, tbSet = e.textBoxes && e.textBoxes.length ? new Set(e.textBoxes) : null;
          const loops = e.boundaries().filter((l, kk) => l.length >= 3 && !tbSet?.has(kk));   // 【変更 0.11171】文字の枠の輪は塗らない (切り抜きに使う)
          const fill = e.style ? R.hatchLoopsForStyle(e, loops) as typeof loops : loops;
          // 【変更 0.11021】方式 3 = 模様の線の組 (基準点・ずれ・破線)。組は輪の後に [角度, 基準点 x・y, ずれ x・y, 破線の数, 破線…]
          const mode = e.opaque ? 0 : e.hType === CadHatch.HatchType.SOLID ? 1 : patHatch(e) ? 3 : 2;
          const bb = mode >= 2 && loops.length ? e.bounds() : null;
          const at = data.length;
          data.push(0, mode, (fill === loops ? 1 : 0) | (tbSet && e.boundaries().some((l, kk) => l.length >= 3 && tbSet.has(kk)) ? 2 : 0) | (e.opaque && e.grad ? 4 : 0), bb ? bb.minX : NaN, bb ? bb.minY : NaN, bb ? bb.maxX : NaN, bb ? bb.maxY : NaN, e.ang || 0, e.scl,
            loops.length, fill === loops ? 0 : fill.length);
          for (const l of fill === loops ? loops : [...fill, ...loops]) { data.push(l.length); for (const q of l) data.push(q.x, q.y); }
          if (mode === 3) { data.push(e.patLines!.length); for (const l of e.patLines!) data.push(l.a, l.x, l.y, l.dx, l.dy, l.dash.length, ...l.dash); }
          data[at] = data.length - at;
        } else if (k === K_DIMPT) {
          // 寸法の点 (無い点は NaN)・種類 (下 4 ビット)・向き・文字 (並べ方は cad/common/draw.rs の paint_dimpt、_paintDimension のブロックの無い所と同じ)
          const e = ent as CadDimension, f1 = e.featurePoint1(), f2 = e.featurePoint2(), dp = e.definitionPoint(), tm = e.textMidpoint();
          const t = e.dimensionText() && tm ? String(e.dimensionText()) : '';
          data.push(f1 ? f1.x : NaN, f1 ? f1.y : NaN, f2 ? f2.x : NaN, f2 ? f2.y : NaN, f1 && f2 ? 1 : 0, dp ? dp.x : NaN, dp ? dp.y : NaN, dp ? 1 : 0,
            tm ? tm.x : NaN, tm ? tm.y : NaN, tm ? 1 : 0, e.dimensionType() & 0x0F, e.dimRotation(), e.txtH, e.txtRot,
            faceOf("'MS Gothic', sans-serif"), texts.length, t.length);
          texts.push(t);
        }
      }
    }
    layerEnd.push(ents.length);
  }
  const dash: number[] = [];
  for (const p of patList) { dash.push(p.length); for (const v of p) dash.push(Number(v)); }
  const k = kern();
  const a = new Float64Array(data), le = new Uint32Array(layerEnd), d = new Float64Array(dash);
  const pa = kernPut(k, a), pl = kernPut(k, le), pd = kernPut(k, d);
  let id: number;
  try { id = k.cad_draw_scene(pa, a.length, ents.length, pl, le.length, pd, d.length); }
  finally { k.free8(pa, Math.max(8, a.byteLength)); k.free8(pl, Math.max(8, le.byteLength)); k.free8(pd, Math.max(8, d.byteLength)); }
  if (id < 0) return null;
  const layerCounts = layerEnd.map((e, i) => e - (i ? layerEnd[i - 1] : 0));
  const sc: CadDrawScene = { gen, id, ents, layers, layerCounts, dashes: patList.map(p => p.map(Number)), shapeKey: '', colorKey: '', colors: [], texts, faces, mtCols, decos, owners, uniq: segSet.uniq };
  if (segSet.seq) {
    const ix = new Map<string, number>(); segSet.uniq.forEach((n, i) => ix.set(n, i));
    const ids = new Uint32Array(layers.map(n => ix.get(n)!)), pi = kernPut(k, ids);
    try { k.cad_draw_seg_names(id, pi, ids.length); } finally { k.free8(pi, Math.max(8, ids.byteLength)); }
  }
  reg?.register(cache, { gen, id }, sc);
  return sc;
}

const DIFF_IDS = new WeakMap<object, number>();
let diffSeq = 0;
function diffId(d: object): number { let n = DIFF_IDS.get(d); if (n === undefined) { n = ++diffSeq; DIFF_IDS.set(d, n); } return n; }   // 物ごとに決まった番号を振る (同じ物には同じ番号)

/* 図形ごとの色 (renderEntity と同じ決め方。テーマ・Jw_cad の色の設定・レイヤの色と不透明度で変わる) */
function colorsFor(r: any, sc: CadDrawScene) {
  const R = r.constructor;
  const diff = r._diff && r.diffRef ? r._diff : null;   // 【追加 0.11191】重ね比べの差の色
  let key = r.theme + '|' + JwwColor.current + (r._printing ? 'p' : '') + (diff ? 'd' + diffId(diff) : '');
  const byName = new Map<string, any>();
  for (const ln of sc.uniq) { const l = r.doc.layer(ln); byName.set(ln, l); key += '|' + JSON.stringify(l.color) + '/' + String(l.alpha); }
  if (sc.colorKey === key) return;
  const layerOf = sc.layers.map(ln => byName.get(ln));
  const jw = r.doc && r.doc._jww;
  const table = new Map<string, number>(), list: string[] = [];
  const ids = new Int32Array(sc.ents.length);
  let pos = 0;
  for (let i = 0; i < sc.layers.length; i++) {
    const layer = layerOf[i];
    for (let j = 0; j < sc.layerCounts[i]; j++, pos++) {
      const pr = sc.ents[pos].properties();
      let color = R.entityColor(pr, layer.color, r.theme, JwwColor.current);
      if (jw) { const v = R.jwwVisibility(sc.ents[pos], jw, JwwColor.current === 'screen' && !r._printing); if (typeof v === 'string') color = R.resolveDisplayColor(v, r.theme); }   // 【追加 0.11173】表示のみレイヤの色
      if (diff) color = diffColor(diff.state.get(sc.ents[pos]), r.theme) || color;   // 【追加 0.11191】重ね比べの差の色
      const pa = pr.alpha, alpha = (pa !== undefined && pa >= 0) ? pa : (layer.alpha ?? 1);
      const s = R.withAlpha(color || '#000000', alpha);
      let c = table.get(s);
      if (c === undefined) { c = list.length; table.set(s, c); list.push(s); }
      ids[pos] = c;
    }
  }
  const k = kern();
  const p = kernPut(k, ids);
  try { k.cad_draw_colors(sc.id, p, ids.length); } finally { k.free8(p, Math.max(8, ids.byteLength)); }
  sc.colors = list;
  sc.colorKey = key;
}

/* 場面を作り直す印 (図形の数と、線の太さ・線種を決めるレイヤの値) */
function shapeKey(r: any, cache: Cache, set: SegSet): string {
  let key = (r.styleFilter && r.styleFilter.active() ? 'F' + [...r.styleFilter.hidden.color].sort().join(',') + ';' + [...r.styleFilter.hidden.ltype].sort().join(',') + '@' : '') + (r.doc && r.doc._jww ? JwwColor.current + (r._printing ? 'p' : '') + (JwwEmbed.current ? 'e' : '') + '@' : '') + (r.doc && r.doc._dcz && r._printing ? 'p@' : '');   // 【追加 0.11173】Jw_cad は見え方 (補助線種・表示のみレイヤ) が色の設定と印刷で変わる
  if (set.seq) {
    key += 'S' + set.n + '#' + set.segs.length + (set.own ? 'o' : '') + (r.rasterImgs && r.rasterImgs.size ? 'R' + r.rasterImgs.size : '') + '|';   // 【追加 0.11172】描く順の指定のある図面 (定義の順の並びの長さと区間の数)
    for (const ln of set.uniq) { const l = r.doc.layer(ln); key += String(l.lineWeightMm) + '/' + String(l.lineTypeName) + '|'; }
    return key;
  }
  if (r.rasterImgs && r.rasterImgs.size) key += 'R' + r.rasterImgs.size + '|';   // 【追加 0.11191】ラスタ画像の数 (枠を描くか)
  for (const ln in cache) { const l = r.doc.layer(ln); key += cache[ln].length + '/' + String(l.lineWeightMm) + '/' + String(l.lineTypeName) + '|'; }
  return key;
}

/* 仕分け先の場面 (無ければ作る)。使えなければ null */
export function sceneFor(r: any, cache: Cache): CadDrawScene | null {
  kern();
  const sk = shapeKey(r, cache, segsOf(r, cache));
  let sc = SCENES.get(cache);
  if (sc === null && SCENES.has(cache) && (SCENES_KEY.get(cache) === sk)) return null;
  if (!sc || sc.gen !== gen || sc.shapeKey !== sk) {
    if (sc) reg?.unregister(sc);
    if (sc && sc.gen === gen) { try { K!.cad_draw_free(sc.id); } catch (e) { broken(e); } }
    sc = build(r, cache);
    if (sc) sc.shapeKey = sk;
    SCENES.set(cache, sc);
    SCENES_KEY.set(cache, sk);
    if (!sc) return null;
  }
  colorsFor(r, sc);
  return sc;
}

/*
 * 【追加 0.10842】1 行の文字を命令の束で描けるか。字の幅を測る所 (両端揃え・フィット・下線などの飾り) と、JWW・JWC の文字
 * (升目・特殊文字・埋め込み文字・背景) は今までどおり JS の _paintText で描く
 */
function textByKernel(r: any, e: CadText): boolean {
  // 【変更 0.11312】Jw_cad・JWC の升目の普通の文字 (字の枠の下の端が始点) も束。特殊文字・両端揃えと、埋め込み文字を置き換えるとき (設定)は JS
  if (e.jwwGlyphs) return false;
  if (e.jwwEmbed !== undefined && JwwEmbed.current) return false;
  if (e.jwwCell && (e.ha === 3 || e.ha === 5) && e.alignPt) return false;
  if (r._sxfVertFont(e)) return false;   // 【追加 0.13941】SXF の縦書きフォントの縦書きは JS
  return true;
}

/*
 * 【追加 0.10844】寸法の *D ブロックの子 (入れ子の INSERT は展開する。_paintDimension と同じ)。ブロックの無い寸法 (測った点から描く)、
 * 子に寸法や切り抜きのあるものは null (今までどおり JS の _paintDimension で描く)
 */
function dimKids(r: any, ent: CadEntity): CadEntity[] | null {
  if (!(ent instanceof CadDimension)) return null;
  const blocks = r.doc.blocks(), block = ownEntry<CadBlock>(blocks, ent.blockName());
  if (!block) return null;
  const out: CadEntity[] = [];
  for (const bEnt of block.entities()) {
    if (bEnt instanceof CadInsert) {
      const nested = ownEntry<CadBlock>(blocks, bEnt.blockName());
      if (nested) { for (const ex of DocumentPostProcessor.transformInsertEntities(bEnt, nested, blocks, 0)) out.push(ex); continue; }
    }
    out.push(bEnt);
  }
  for (const e of out) if (e instanceof CadDimension || DocumentPostProcessor.clips.get(e)) return null;
  return out;
}

/*
 * 【追加 0.10845】ハッチングを命令の束で描けるか。0.11171 からはすべて描ける (それまでは、文字の枠を切り抜くもの・グラデーション・
 * 模様の線の組が 2 つ以上か破線のあるものを JS の _paintHatch で描いた)
 */
function hatchByKernel(_e: CadHatch): boolean {
  return true;   // 【変更 0.11171】文字の枠の切り抜き・グラデーションも束 (O_TBCLIP・O_GRADFILL)。【変更 0.11021】模様の線の組が 2 つ以上か破線のあるもの (drawHatchPatLines) も束で描く
}
/* 【追加 0.11021】模様の線の組で引くハッチングか (_paintHatch と同じ見分け) */
function patHatch(e: CadHatch): boolean {
  return !!e.patLines && (e.patLines.length > 1 || e.patLines.some(l => l.dash.length > 0));
}

/* 【追加 0.10843】複数行の文字を命令の束で描けるか。字を測って置く積み上げ (分数・公差) と字間のある字は今までどおり JS の _paintMtext */
function mtextByKernel(lay: MtLayout): boolean {
  for (const p of lay.items) {
    const it = p.it;
    if (it.k === 'stack') return false;
    if (it.k === 'text' && it.st.trk !== 1 && it.s.length > 1) return false;
  }
  return true;
}

/* 命令の束で描けるか (切り替えを切ったときと、WebAssembly の無いときは偽) */
export function canDraw(_r: any, _cache: Cache): boolean {
  if (!CadDrawKernel.enabled || typeof WebAssembly !== 'object') return false;
  // 【変更 0.10791】印刷 (SVG に書く) も命令の束で描く (作者の順 ②)。0.10744 までは JS で描いた
  return true;
}

/*
 * 仕分け先を命令の束で描く (_renderGen の代わり)。区切って描くとき (_sliceDeadline が有限) は STEP_ENTS 個ごとに持ち時間を見て止まる。
 * 場面を置けなかったら false を返す (呼んだ側が JS で描く)
 */
export function* drawGen(r: any, cache: Cache, compositionScale: number): Generator<void, boolean, void> {
  let sc: CadDrawScene | null;
  try { sc = sceneFor(r, cache); } catch (e) { broken(e); return false; }
  if (!sc) return false;
  const ctx = r.ctx;
  // 【追加 0.11191】ラスタ画像は (定義の順に描くとき以外) ほかの図形の下にまとめて先に描く
  const rasters: Map<number, unknown> | null = r.rasterImgs && r.rasterImgs.size ? r.rasterImgs : null;
  if (rasters && !(r._seqOf && r._seqOf.get(cache))) r._drawRasters(cache, rasters);
  r._lastLineWidth = undefined; r._lastColor = undefined; r._lastDashKey = undefined;
  // 1 コマの値 (renderEntity の線の太さの式の、図形によらない所)
  const pol = r._lwPolicy();
  const effectiveScale = r.view.scale * compositionScale;
  const unitMm = pol.mmPerUnit === 1 && !r._printing ? (r._paperMmPerUnit || 1) : pol.mmPerUnit;
  const lwScale = (r.scaleLineWeight ? effectiveScale : (r.fitScale * compositionScale)) / unitMm;
  const cap = r._printing ? Infinity : Math.max(2, Math.min(6, (r.canvas.width || 900) * 0.004));
  const pxPerMm = pol.pxPerMm && !r.scaleLineWeight && !r._printing ? pol.pxPerMm : 0;
  const cull = r._cullRect;
  // 【追加 0.10841】XLINE を伸ばす長さ (仮の画面の中心の図面の座標と対角線。_paintXline と同じ)
  const vs = r._vsize(), vc = r._screenToWorld(vs.w / 2, vs.h / 2);
  const params = new Float64Array([r.view.scale, r.view.tx, r.view.ty, compositionScale, r.isThumbnail ? 1 : 0, pxPerMm, pol.pxBaseMm || 0,
    pol.show ? 1 : 0, cap, lwScale, r._printing ? 0 : 1, cull ? 1 : 0, cull ? cull.minX : 0, cull ? cull.minY : 0, cull ? cull.maxX : 0, cull ? cull.maxY : 0,
    r._printing && r._printLwMm > 0 ? r._printLwMm : 0, vc[0], vc[1], Math.hypot(vs.w, vs.h), r._minFontPx(4), r.doc._dcz && !r._printing ? 1 : 0, r.doc._sxfCheck ? SXF_TRUE_TEXT_PX : 0]);
  const layers = sc.layers.map(ln => r.doc.layer(ln));
  const vis = new Uint8Array(segVisible(r, sc, layers).map(v => v ? 1 : 0));
  const k = kern();
  const kgen = gen;
  let h: number;
  {
    const pp = kernPut(k, params), pv = kernPut(k, vis);
    try { h = k.cad_draw_begin(sc.id, pp, pv, vis.length); }
    catch (e) { broken(e); return false; }
    finally { if (K === k) { k.free8(pp, params.byteLength); k.free8(pv, Math.max(8, vis.length)); } }
  }
  if (h < 0) return false;
  const bg = r.bgColor();
  try {
    for (;;) {
      if (K !== k || gen !== kgen) return true;   // 部品が替わった (この絵は描きかけのまま)
      let st: number;
      try { st = k.cad_draw_step(h, STEP_ENTS); } catch (e) { broken(e); return true; }
      if (st < 0) return true;
      const o = new Float64Array(k.memory.buffer, k.cad_draw_out_ptr() >>> 0, k.cad_draw_out_len() >>> 0).slice();
      replay(r, ctx, o, sc, layers, compositionScale, bg);
      if (st === 1) break;
      if (r._sliceDeadline !== Infinity && performance.now() > r._sliceDeadline) yield;
    }
    const ll = k.cad_draw_last_layer(h);
    if (ll >= 0) r._layerAlpha = layers[ll].alpha;
  } finally {
    if (K === k) { try { k.cad_draw_end(h); } catch (e) { broken(e); } }
  }
  return true;
}

/* 命令を canvas に流す。線の太さ・模様・色は renderEntity と同じく、控え (_lastLineWidth・_lastDashKey・_lastColor) と違うときだけ設定する */
function replay(r: any, ctx: CanvasRenderingContext2D, o: Float64Array, sc: CadDrawScene, layers: any[], compositionScale: number, bg: string) {
  const n = o.length;
  let i = 0;
  const paths: (LoopPath | null)[] = [null, null], done: (Path2D | null)[] = [null, null];
  let cur: LoopPath | null = null;
  let fitW = 0;
  let mt: { base: string | CanvasGradient | CanvasPattern; alpha: number; color: any } | null = null;
  while (i < n) {
    switch (o[i]) {
      case O_LW: { const w = o[i + 1]; if (r._lastLineWidth !== w) { ctx.lineWidth = w; r._lastLineWidth = w; } i += 2; break; }
      case O_DASH: {
        const m = o[i + 1], arr: number[] = [];
        for (let j = 0; j < m; j++) arr.push(o[i + 2 + j]);
        const key = arr.join(',');
        if (r._lastDashKey !== key) { ctx.setLineDash(arr); r._lastDashKey = key; }
        i += 2 + m; break;
      }
      case O_DOFF: ctx.lineDashOffset = o[i + 1]; i += 2; break;
      case O_COLOR: {
        const s = sc.colors[o[i + 1]];
        if (r._lastColor !== s) { ctx.strokeStyle = s; ctx.fillStyle = s; r._lastColor = s; }
        i += 2; break;
      }
      case O_RASTER: r._drawRasterEnt(sc.ents[o[i + 1]], layers[o[i + 2]], r.rasterImgs); i += 3; break;   // 【追加 0.11191】
      case O_BEGIN: ctx.beginPath(); i += 1; break;
      case O_MOVE: ctx.moveTo(o[i + 1], o[i + 2]); i += 3; break;
      case O_LINE: ctx.lineTo(o[i + 1], o[i + 2]); i += 3; break;
      case O_ARC: ctx.arc(o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6] !== 0); i += 7; break;
      case O_CIRCLE: ctx.arc(o[i + 1], o[i + 2], o[i + 3], 0, Math.PI * 2); i += 4; break;
      case O_SAVE: ctx.save(); i += 1; break;
      case O_RESTORE: ctx.restore(); i += 1; break;
      case O_FONT: { const f = o[i + 3]; ctx.font = (f & 2 ? 'italic ' : '') + (f & 1 ? 'bold ' : '') + o[i + 1] + 'px ' + sc.faces[o[i + 2]]; i += 4; break; }   // 【変更 0.10843】1 太字・2 斜体
      case O_ALIGN: ctx.textAlign = ALIGNS[o[i + 1]]; i += 2; break;
      case O_BASE: ctx.textBaseline = BASES[o[i + 1]]; i += 2; break;
      case O_NODASH: ctx.setLineDash([]); i += 1; break;
      case O_TRANSLATE: ctx.translate(o[i + 1], o[i + 2]); i += 3; break;
      case O_ROTATE: ctx.rotate(o[i + 1]); i += 2; break;
      case O_SCALE: ctx.scale(o[i + 1], o[i + 2]); i += 3; break;
      case O_TRANSFORM: ctx.transform(o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6]); i += 7; break;
      case O_TEXT: {
        const t = sc.texts[o[i + 1]], a = o[i + 2], b = o[i + 3];
        ctx.fillText(a === 0 && b === t.length ? t : t.slice(a, b), o[i + 4], o[i + 5]);
        i += 6; break;
      }
      case O_ELLIPSE: ctx.ellipse(o[i + 1], o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6], o[i + 7], o[i + 8] !== 0); i += 9; break;
      case O_CLOSE: ctx.closePath(); i += 1; break;
      case O_STROKE: ctx.stroke(); i += 1; break;
      case O_FILL: ctx.fill(); i += 1; break;
      case O_WIPEFILL: ctx.save(); ctx.fillStyle = bg; ctx.fill(); ctx.restore(); i += 1; break;
      case O_MTBEGIN: {
        // 【追加 0.10843】MTEXT の始め: 図形の色 (字の色の無い所) と不透明度を控える (_paintMtext の baseFill・alpha)
        const ent = sc.ents[o[i + 1]], layer = layers[o[i + 2]], pa = ent.properties().alpha;
        mt = { base: ctx.fillStyle, alpha: (pa !== undefined && pa >= 0) ? pa : (layer.alpha ?? 1), color: layer.color };
        i += 3; break;
      }
      case O_MTCOL: {
        const [rgb, aci] = sc.mtCols[o[i + 1]];
        const col = r.constructor.mtextColor({ rgb, aci }, mt!.color, r.theme, mt!.alpha, mt!.base);
        ctx.fillStyle = col; ctx.strokeStyle = col;
        i += 2; break;
      }
      case O_RAWLW: ctx.lineWidth = o[i + 1]; i += 2; break;   // save の中で使うので線の太さの控えは変えない
      case O_MTEND: ctx.fillStyle = mt!.base; ctx.strokeStyle = mt!.base; i += 1; break;
      // 【追加 0.10845】ハッチングの輪 (_paintHatch と同じく LoopPath に足す)
      case O_PBEGIN: cur = paths[o[i + 1]] = new LoopPath(); i += 2; break;
      case O_FITM: { const t = sc.texts[o[i + 1]]; fitW = ctx.measureText(t.slice(o[i + 2], o[i + 3])).width; i += 4; break; }
      case O_FITSCALE: { if (fitW > 0.01) { const k = o[i + 1] / fitW; ctx.scale(k, o[i + 2] ? k : 1); } i += 3; break; }
      case O_DECO: { const t = sc.texts[o[i + 3]]; r._strokeDeco(t.slice(o[i + 4], o[i + 5]), (sc.decos[o[i + 1]] as any)[o[i + 2]], o[i + 6], o[i + 7], o[i + 8]); i += 9; break; }
      case O_TBCLIP: {
        // 画面より広い四角と文字の枠を 1 つおきで切り抜くと、文字の枠の外だけが残る (_paintHatch と同じ。座標は画面の上)
        const e = sc.ents[o[i + 1]] as CadHatch, tbs = new Set(e.textBoxes);
        const cut = new Path2D();
        const rc = r._coverRect();
        cut.rect(rc[0], rc[1], rc[2], rc[3]);
        e.boundaries().forEach((loop, kk) => {
          if (loop.length < 3 || !tbs.has(kk)) return;
          const p0 = r.toScreen(loop[0].x, loop[0].y, r._scratchPt1);
          cut.moveTo(p0[0], p0[1]);
          for (let j = 1; j < loop.length; j++) { const pq = r.toScreen(loop[j].x, loop[j].y, r._scratchPt1); cut.lineTo(pq[0], pq[1]); }
          cut.closePath();
        });
        ctx.save();
        ctx.clip(cut, 'evenodd');
        i += 2; break;
      }
      case O_GRADFILL: {
        // グラデーション (0.4164)。白黒の印刷は 1 色
        const e = sc.ents[o[i + 1]] as CadHatch, tbs = e.textBoxes && e.textBoxes.length ? new Set(e.textBoxes) : null;
        const loops = e.boundaries().filter((l, kk) => l.length >= 3 && !tbs?.has(kk));
        const fillLoops = e.style ? r.constructor.hatchLoopsForStyle(e, loops) : loops;
        const gr = (ctx as any).mono ? null : r._hatchGradient(e.grad!, fillLoops);
        if (gr) { ctx.save(); ctx.fillStyle = gr; ctx.fill(done[o[i + 2]]!, 'evenodd'); ctx.restore(); }
        else ctx.fill(done[o[i + 2]]!, 'evenodd');
        i += 3; break;
      }
      case O_RAWDASH: { const m = o[i + 1]; ctx.setLineDash(Array.from(o.subarray(i + 2, i + 2 + m))); i += 2 + m; break; }
      case O_PSEL: cur = paths[o[i + 1]]; i += 2; break;
      case O_PMOVE: cur!.moveTo(o[i + 1], o[i + 2]); i += 3; break;
      case O_PLINE: cur!.lineTo(o[i + 1], o[i + 2]); i += 3; break;
      case O_PCLOSE: cur!.closePath(); i += 1; break;
      case O_PDONE: { const s = o[i + 1]; done[s] = paths[s]!.done(); i += 2; break; }
      case O_PFILL: ctx.fill(done[o[i + 1]]!, 'evenodd'); i += 2; break;
      case O_PSTROKE: ctx.stroke(done[o[i + 1]]!); i += 2; break;
      case O_PCLIP: ctx.clip(done[o[i + 1]]!, 'evenodd'); i += 2; break;
      case O_ALPHA: ctx.globalAlpha = o[i + 1]; i += 2; break;
      case O_JS: {
        const ent = sc.ents[o[i + 1]], layer = layers[o[i + 2]];
        r._layerAlpha = layer.alpha;
        r.renderEntity(ent, layer.color, compositionScale);
        i += 3; break;
      }
      default: throw new Error('図面の描く命令が分からない: ' + o[i]);
    }
  }
}

/* 【追加 0.10741】命令の束で描くかの切り替え (試験で前の描き方と比べるため) */
export const CadDrawKernel = { enabled: true };
