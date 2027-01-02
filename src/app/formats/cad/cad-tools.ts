// 【追加 0.1064】図面で測る・図面の中の文字を探す (他の電子納品ビューアにある機能_1011 の D1・D3、通しの実装計画の #43b)。
//   ・図面を開いているとき、操作盤の「測る・探す」(D キー) で図面の左上に小さな欄を出す。
//   ・測る: 距離 (2 点)・折れ線 (押した点を順に)・面積 (押した点で囲む)・座標。押した所の近く (画面で 12 画素) に端点・中点・中心・
//     頂点・点があれば吸い付く (欄に「端点」などと出す)。ドラッグは今までどおり図面を動かす (動かした押し方は点にしない)。
//     実寸は図面の単位 (DXF の $INSUNITS など) と、SXF の部分図の縮尺から出す (縮尺「自動」)。縮尺を選べば、図面の mm × 縮尺で出す。
//   ・文字を探す: 打った文字を含む図面の文字 (TEXT・MTEXT、SXF・JWW の文字) を上から順に並べ、▶ ◀ (Enter・Shift+Enter) で
//     その文字へ寄せて枠で示す。全角・半角、大文字・小文字、空白の違いは見ない。
//   ・【追加 0.1064 載せ直し】0.1047 の「測る」(formats/cad/cad-measure) をここにまとめた。そこから引き継いだもの: SXF で部分図の縮尺が無い図面の
//     縮尺「自動」は、管理ファイルの図面縮尺 (1:500 など) を使う。Backspace で 1 点戻す、Esc で欄を閉じる。欄を開いている間は、Shapefile・SIMA・DM の
//     図形を押しても選ばない (renderer.measuring)。
//   ・【追加 0.1354】吸い付く点を増やした (四分点・円弧の中点・楕円・スプライン・SOLID の角・ハッチングの境界の頂点・文字の基点・寸法の点・挿入点)。
//     点は格子の索引で引く (マウスを動かすたびに全部を調べない)。集める上限は 200 万点。
//   ・【追加 0.1353】距離は向きつきの ΔX・ΔY と角度も出す。Alt (Option) か Shift を押しながら押すと前の 2 点目から続けて測る (dxf-viewer の案 3)。
//   ・【追加 0.1352】調べる: 図形を押すと、種類・画層・色・線種・線幅・ブロック名 (いちばん外側)・ハンドルと大きさ (長さ・半径・面積・文字など) を出し、
//     その図形を光らせる (dxf-viewer の「線を押すと画層を出す」を、すべての CAD 形式と図形に広げた)。文字は枠の中を押しても当たる。
//   ・【追加 0.1351】交点に吸い付く (dxf-viewer (MIT) の案 1)。線・折れ線・円・円弧・楕円・スプラインなどの交点を、押した所の近く (12 画素) の
//     形だけでその場で求める (cad-engine/common/pick)。端点などと同じ所なら端点などを出す。
// 吸い付く点と文字は、欄を開いたとき (と図面・シートが変わったとき) に、描くために組んだ図形から 1 回だけ集める (common でなく cad-engine/common/measure)。
import type { CadBlock } from '../../../cad-engine/common/model';
import { ownEntry } from '../../../cad-engine/common/model';
import { collectSnaps, collectTexts, findTexts, fmtAngle, fmtArea, fmtLen, fmtSigned, nearestSnapIn, snapGrid, polyArea, polyLength, scaleLabel, SNAP_LABEL } from '../../../cad-engine/common/measure';
import type { CadTextHit, SnapPt } from '../../../cad-engine/common/measure';
import { addEntityPieces, describeEntity, nearestIntersection, pickEntity, PIECE_ARC, PIECE_STRIDE, pieceGrid, PieceSet, withTextBoxes } from '../../../cad-engine/common/pick';   // 【追加 0.1351】describeEntity・pickEntity は 0.1352
import type { BoxGrid } from '../../../cad-engine/common/box-grid';   // 【変更 0.1563】0.1562 までは cad-pick の出し直しから
import type { PieceGrid } from '../../../cad-engine/common/pick';   // 【追加 0.10714】
import type { CadEntity, CadDocument, SxfAttrGroup } from '../../../cad-engine/index';
import { SxfAttrPick } from '../../../cad-engine/index';
import { SxfSaf } from './sxf-saf';   // 【追加 0.1100】
import { CAD_FIND_TEXTS, CAD_PICK_PIECES, CAD_SNAP_POINTS } from '../../../common/limits';
import type { FileRec } from '../../base/file-rec';
import { imeBusy, pageEl } from '../../base/prelude';
import type { CadRenderer } from './cad-renderer';

const SNAP_PX = 12, MAX_SNAPS = CAD_SNAP_POINTS, MAX_TEXTS = CAD_FIND_TEXTS;
type Mode = 'dist' | 'poly' | 'area' | 'coord' | 'info' | 'attr';   // attr: 【追加 0.1100】SXF の属性の付いた図形を押して属性を出す。info: 【追加 0.1352】図形を押して調べる
interface MPt { x: number; y: number; snap: SnapPt | null; }   // 測る点 1 つ (snap は図形の点に吸い付いたとき)

export const CadTools = {
  r: null as CadRenderer | null,
  events: null as AbortController | null,   // 【追加 0.3754】attach で図面に付けたイベントを detach でまとめて外す (K3)
  el: null as HTMLElement | null,
  wanted: false,          // 欄を開いている (次の図面でも開く)
  mode: 'dist' as Mode,
  pts: [] as MPt[],
  hover: null as MPt | null,
  snaps: [] as SnapPt[],
  snapsCut: false,
  sgrid: null as BoxGrid | null,   // 【追加 0.1354】吸い付く点の格子の索引
  pieces: null as PieceSet | null,   // 【追加 0.1351】線の形 (交点・押して調べる)。欄を開いたときに描くための図形から 1 回だけ作る
  pgrid: null as PieceGrid | null,   // 【変更 0.10714】形の並びと索引を置いた部品
  texts: [] as CadTextHit[],
  hits: [] as CadTextHit[],
  hitAt: -1,
  builtFor: null as unknown,
  builtVis: '',   // 【追加 0.1371】集めたときのレイヤの表示・非表示 (visKey)
  _down: null as { x: number; y: number } | null,
  attrGroups: new WeakMap<CadDocument, SxfAttrGroup[]>(),   // 【追加 0.1100】図面ごとの属性のグループ (属性を初めて押したときに集める)
  attrHit: null as SxfAttrGroup | null,
  infoHit: null as { e: CadEntity; idx: number[] } | null,   // 【追加 0.1352】「調べる」で押した図形と、その形の番号 (光らせる)
  attrPicked: false,
  _raf: 0,
  available() { return !!CadTools.r && !!CadTools.r.doc; },   // 測る・探す操作が使えるか (図面を開いているか)
  /* 【追加 0.1047、0.1064 でここへ】管理ファイルの図面縮尺 (「1:500」「1/500」「S=1:500」) から分母。無ければ 0 */
  scaleOf(fd: FileRec | null | undefined): number {
    const v = fd?.fields ? (fd.fields.find(([t]) => /縮尺/.test(t)) || [])[1] : '';
    const m = /1\s*[:/：／]\s*([\d,]+)/.exec(String(v || ''));
    const n = m ? Number(m[1].replaceAll(',', '')) : 0;
    return n > 0 && Number.isSafeInteger(n) ? n : 0;
  },
  isSxf(r: CadRenderer | null): r is CadRenderer { return !!(r && r.fileData && /\.(p21|sfc|p2z|sfz)$/i.test(r.fileData.name)); },   // 【変更 0.1564】型を書いた (0.1563 までは any)
  /* 図面を描き終えたとき (shell/preview-strategies) */
  attach(r: CadRenderer) {
    CadTools.detach();
    CadTools.r = r;
    r.toolOverlay = (ctx, rr) => CadTools.draw(ctx, rr);
    // 【変更 0.3754】1 つの AbortController の signal で付け、detach で abort() 1 回で外す (新しい書き方の 2 回目の K3)
    CadTools.events = new AbortController();
    const signal = CadTools.events.signal;
    r.canvas.addEventListener('pointerdown', CadTools._onDown, { signal });
    r.canvas.addEventListener('pointerup', CadTools._onUp, { signal });
    r.canvas.addEventListener('pointermove', CadTools._onMove, { signal });
    r.canvas.addEventListener('pointerleave', CadTools._onLeave, { signal });
    CadTools.syncButton();
    if (CadTools.wanted) CadTools.show();
    // 【追加 0.1170】図枠を探す (図形の多い図面では少し時間がかかるので、描き終えて手が空いてから)
    CadTools.frameAt = -1;
    CadTools.syncFrames();
    CadTools.markAt = -1;
    CadTools.syncMarks();   // 【追加 0.1233】
    setTimeout(() => { if (CadTools.r === r && r.doc) { r.frames(); CadTools.syncFrames(); } }, 0);   // 先に図面を出してから図枠を数える
  },
  // ---- 【追加 0.1170】図枠 (formats/cad/cad-frames) ----
  frameAt: -1,
  syncFrames() {   // 図枠を移るボタンを今の図面に合わせる
    const b = document.getElementById('tb-cadframes');
    if (!b) return;
    const r = CadTools.r;
    const fs = r && r._framesFor === r._byLayerCache && r._frames ? r._frames : [];
    b.hidden = fs.length < 2;
    b.textContent = CadTools.frameAt >= 0 && CadTools.frameAt < fs.length ? '図枠 ' + (CadTools.frameAt + 1) + '/' + fs.length : '図枠 (' + fs.length + ')';
    b.setAttribute('aria-label', '図枠へ寄せる。' + fs.length + ' 枚' + (CadTools.frameAt >= 0 ? 'のうち ' + (CadTools.frameAt + 1) + ' 枚目を表示中' : ''));
  },
  stepFrame(dir: number) {   // 前・次の図枠へ移る
    const r = CadTools.r;
    if (!r) return;
    const fs = r.frames(), n = fs.length;
    if (n < 2) return;
    // 最後の次 (最初の前) は全体
    let k = CadTools.frameAt + dir;
    if (CadTools.frameAt < 0) k = dir > 0 ? 0 : n - 1;
    if (k >= n || k < 0) { CadTools.frameAt = -1; r.fitToScreen(r.fitMode); }
    else { CadTools.frameAt = k; r.fitRect(fs[k]); }
    CadTools.syncFrames();
    if (CadTools.markAt >= 0) { CadTools.markAt = -1; CadTools.syncMarks(); }   // 【追加 0.1233】
  },
  // ---- 【追加 0.1233】JWW の保存時の表示・マークジャンプ (見出しに記録された倍率と中心) ----
  markAt: -1,
  marks(): Array<{ label: string; box: [number, number, number, number] }> {   // JWW の図面の目印
    const r = CadTools.r;
    return (r && r.doc && r.doc._jww && r.doc._jww.marks) || [];
  },
  syncMarks() {   // 目印を移るボタンを今の図面に合わせる
    const b = document.getElementById('tb-cadmarks');
    if (!b) return;
    const ms = CadTools.marks();
    b.hidden = !ms.length;
    const cur = CadTools.markAt >= 0 && CadTools.markAt < ms.length ? ms[CadTools.markAt] : null;
    b.textContent = cur ? cur.label : 'マーク (' + ms.length + ')';
    b.setAttribute('aria-label', 'Jw_cad の記録した位置へ寄せる。' + ms.length + ' か所' + (cur ? '。' + cur.label + 'を表示中' : ''));
  },
  stepMark(dir: number) {   // 前・次の目印へ移る
    const r = CadTools.r;
    const ms = CadTools.marks(), n = ms.length;
    if (!r || !n) return;
    let k = CadTools.markAt + dir;
    if (CadTools.markAt < 0) k = dir > 0 ? 0 : n - 1;
    if (k >= n || k < 0) { CadTools.markAt = -1; r.fitToScreen(r.fitMode); }
    else { CadTools.markAt = k; r.fitRect(ms[k].box); }
    CadTools.syncMarks();
    if (CadTools.frameAt >= 0) { CadTools.frameAt = -1; CadTools.syncFrames(); }
  },
  /* 表示するファイルが変わったとき・図面を捨てたとき */
  detach() {
    const r = CadTools.r;
    if (r) {
      r.toolOverlay = null;
      r.measuring = false;
      if (r.canvas) r.canvas.style.cursor = '';
    }
    CadTools.events?.abort();   // 【変更 0.3754】attach で付けた 4 つを外す (図面の canvas が先に捨てられていても外れる)
    CadTools.events = null;
    CadTools.r = null;
    CadTools.frameAt = -1;
    CadTools.syncFrames();   // 【追加 0.1170】図面でないときは「図枠」を隠す
    CadTools.markAt = -1;
    CadTools.syncMarks();   // 【追加 0.1233】
    CadTools.pts = []; CadTools.hover = null; CadTools.snaps = []; CadTools.sgrid = null; CadTools.pieces = null; CadTools.pgrid = null; CadTools.texts = []; CadTools.hits = []; CadTools.hitAt = -1; CadTools.builtFor = null; CadTools.builtVis = '';
    CadTools.attrHit = null; CadTools.attrPicked = false; CadTools.infoHit = null;
    if (CadTools.el) CadTools.el.hidden = true;
    CadTools.syncButton();
  },
  toggle() {   // 測る・探す欄を開く・閉じる
    if (!CadTools.available()) return;
    if (CadTools.el && !CadTools.el.hidden) { CadTools.wanted = false; CadTools.hide(); }
    else { CadTools.wanted = true; CadTools.show(); }
  },
  show() {   // 測る・探す欄を開く
    const r = CadTools.r;
    if (!r || !CadTools.el) return;
    CadTools.el.hidden = false;
    r.measuring = true;
    CadTools.build();
    r.canvas.style.cursor = 'crosshair';
    CadTools.syncModes();
    CadTools.syncButton();
    CadTools.renderResult();
    CadTools.runFind();
  },
  hide() {   // 測る・探す欄を閉じ、測りかけの点を消す
    if (CadTools.el) CadTools.el.hidden = true;
    if (CadTools.r) { CadTools.r.canvas.style.cursor = ''; CadTools.r.measuring = false; }
    CadTools.pts = []; CadTools.hover = null; CadTools.hits = []; CadTools.hitAt = -1;
    CadTools.redraw();
    CadTools.syncButton();
  },
  isOpen() { return !!CadTools.el && !CadTools.el.hidden; },   // 測る・探す欄が開いているか
  syncButton() {   // ツールバーのボタンの見た目を開閉に合わせる
    const b = document.getElementById('tb-cadtools');
    if (!b) return;
    b.setAttribute('aria-pressed', CadTools.isOpen() ? 'true' : 'false');
    b.classList.toggle('active', CadTools.isOpen());
  },
  /* 図面の 1 単位の mm (図面の単位。分からなければ用紙の単位) */
  mmPerUnit(): number {
    const r = CadTools.r;   // 【変更 0.1564】as any を外した
    if (!r) return 1;
    let mm = 1;
    try { mm = r._lwPolicy().mmPerUnit || 1; } catch { mm = 1; }
    return mm === 1 ? (r._paperMmPerUnit || 1) : mm;
  },
  /* 【追加 0.1371】レイヤの表示・非表示の並び (変わったら集め直す) */
  visKey(): string {
    const doc = CadTools.r?.doc;   // 【変更 0.1564】as any を外した
    const ls = doc && doc._layers;
    if (!ls) return '';
    let k = '';
    for (const n in ls) { const l = ls[n]; k += l && l.visible !== false && l.plottable !== false ? '1' : '0'; }
    return k;
  },
  // 測る・探すための点と線の一覧を、今見えている図形から集め直す
  build() {
    const r = CadTools.r;   // 【変更 0.1564】as any を外した
    if (!r) return;
    // 【変更 0.1371】レイヤを隠したり出したりしたときも集め直す。0.1370 までは欄を開いたときの表示のままで、隠したレイヤの点に吸い付き、
    //   隠した図形を「調べる」で拾い、隠した文字を探し当て、後から出したレイヤには吸い付かなかった
    const vis = CadTools.visKey();
    if (CadTools.builtFor === r._byLayerCache && CadTools.builtVis === vis) return;
    CadTools.builtFor = r._byLayerCache;
    CadTools.builtVis = vis;
    CadTools.infoHit = null;   // 光らせる形の番号は作り直すと変わる
    const mm = CadTools.mmPerUnit();
    const doc = r.doc;
    const shown = (n: string) => { const l = doc.layer(n); return !!l && l.visible !== false && l.plottable !== false; };
    // 【変更 0.1371】SXF の部分図・作図部品の配置のレイヤを隠したときは、中身も隠れる (描く側の _sxfOwners と同じ)
    const owners: WeakMap<CadEntity, string[]> | null = r._sxfOwners || null;
    const hidden = (e: CadEntity) => !shown(e.properties().layerName) || !!owners?.get(e)?.some(o => !shown(o));   // 自分か、入っているブロックのレイヤが隠れている図形か
    const flat = (cache: Record<string, CadEntity[]>) => ({ *[Symbol.iterator]() { for (const k in cache) yield* cache[k]; } });   // レイヤごとの並びを、続けて 1 つずつ取り出せるようにする
    const exp: WeakMap<CadEntity, number> | null = r._expScale || null;
    const groups = [{ ents: flat(r._byLayerCache || {}), f: (e: CadEntity) => mm / ((exp && exp.get(e)) || 1), hidden }];
    for (const vp of r._viewportClips || []) groups.push({ ents: flat(vp.layerCache || {}), f: () => mm / (vp.compositionScale || 1), hidden });
    const s = collectSnaps(groups, MAX_SNAPS);
    // 【追加 0.1354】ブロック (部分図) の挿入点
    for (const q of r._insertPts || []) { if (s.pts.length >= MAX_SNAPS) { s.truncated = true; break; } s.pts.push({ x: q.x, y: q.y, k: 'ins', f: mm }); }
    CadTools.snaps = s.pts; CadTools.snapsCut = s.truncated;
    CadTools.sgrid = snapGrid(s.pts);
    // 【追加 0.1351】線の形と格子の索引 (交点に吸い付くため。dxf-viewer に倣う。交点は押した所の近くでその場で求める)
    const ps = new PieceSet(CAD_PICK_PIECES);
    const blocks = doc.blocks ? doc.blocks() : {};
    const blockEnts = (name: string) => { const b = name ? ownEntry<CadBlock>(blocks, name) : null; return b ? b.entities() : null; };   // ブロックの中の図形 (無ければ null)
    // 【変更 0.12243】文字の枠は先にまとめて求める (withTextBoxes)。0.12242 までは文字ごとに部品を呼び、文字 10 万個で約 0.5 秒かかった
    const seen = { *[Symbol.iterator]() { for (const g of groups) for (const e of g.ents) if (!(g.hidden && g.hidden(e))) yield e; } };
    try {
      withTextBoxes(seen, () => {
        for (const g of groups) for (const e of g.ents) {
          if (ps.truncated) break;
          if (g.hidden && g.hidden(e)) continue;
          addEntityPieces(ps, e, g.f(e), blockEnts);
        }
      });
    } catch (e) { void e; }
    CadTools.pieces = ps;
    CadTools.pgrid = pieceGrid(ps);
    CadTools.texts = collectTexts(groups, MAX_TEXTS);
  },
  /* 実寸の倍率 (実寸 mm / 図面の 1 単位) と、縮尺の札 */
  factor(): { f: number; label: string } {
    const sel = (document.getElementById('ct-scale') as HTMLSelectElement | null)?.value || 'auto';
    const mm = CadTools.mmPerUnit();
    if (sel !== 'auto') return { f: mm * Number(sel), label: '1:' + sel + ' (選んだ縮尺)' };
    const s = CadTools.pts.find(p => p.snap);
    const f = s?.snap ? s.snap.f : mm;
    // SXF で部分図の縮尺が掛かっていない (用紙の mm のまま) ときは、管理ファイルの図面縮尺で実寸にする (0.1047 から)
    const doc = f === mm && CadTools.isSxf(CadTools.r) ? CadTools.scaleOf(CadTools.r.fileData) : 0;   // 【変更 0.1564】as any を外した
    if (doc) return { f: mm * doc, label: '1:' + doc + ' (管理ファイルの図面縮尺)' };
    const l = scaleLabel(f, mm);
    return { f, label: l && l !== '1:1' ? l + ' (部分図・ビューの縮尺)' : '' };
  },
  // 測った結果 (距離・角度・面積・座標) を縮尺に合わせて欄に書く
  renderResult() {
    const out = document.getElementById('ct-result');
    if (!out) return;
    const p = CadTools.pts, { f, label } = CadTools.factor();
    const tail = label ? ' ・ 縮尺 ' + label : '';
    let t = '';
    if (CadTools.mode === 'attr') {
      // 【追加 0.1100】属性の付いた図形を押したときの属性
      const n = CadTools.groups().length;
      if (!n) t = 'この図面には属性 (SXF の属性付加機構) の付いた図形がありません';
      else if (!CadTools.attrPicked) t = '属性の付いた図形を押してください (属性の付いた図形のまとまり ' + n.toLocaleString('ja-JP') + ' 個)';
      else if (!CadTools.attrHit) t = '押した所の近くに、属性の付いた図形がありません';
      else t = SxfSaf.describe(CadTools.attrHit, SxfSaf.byDoc.get(CadTools.r!.doc)   /* attrHit があるのは図面があるときだけ */ || null).join('\n');   // 【変更 0.1564】as any を外した
      out.textContent = t;
      return;
    }
    if (CadTools.mode === 'info') {
      // 【追加 0.1352】押した図形の種類・画層・色・線種・線幅・ブロック名と大きさ
      const h = CadTools.infoHit, r = CadTools.r;   // 【変更 0.1564】as any を外した
      if (!h || !r) t = CadTools.attrPicked ? '押した所の近くに図形がありません' : '図形を押してください (種類・画層・色・線種・ブロック名と大きさを出します)';
      else {
        const sel = (document.getElementById('ct-scale') as HTMLSelectElement | null)?.value || 'auto';
        const fi = sel !== 'auto' ? CadTools.mmPerUnit() * Number(sel) : (CadTools.pieces?.factor(h.idx[0]) || CadTools.mmPerUnit());
        const ln = h.e.properties?.().layerName;
        const layer = ln !== undefined && r.doc ? r.doc.layer(ln) : null;
        const blk = (r._fromBlock && r._fromBlock.get(h.e)) || '';
        t = describeEntity(h.e, { layer, block: blk, f: fi }).join('\n') + (sel !== 'auto' ? '\n縮尺 1:' + sel + ' (選んだ縮尺)' : '');
      }
      out.textContent = t;
      return;
    }
    if (CadTools.mode === 'coord') {
      const q = p[p.length - 1];
      t = q ? '座標 X ' + q.x.toFixed(3) + ' ・ Y ' + q.y.toFixed(3) + ' (図面の座標)' + (q.snap ? ' ・ ' + SNAP_LABEL[q.snap.k] : '') : '点を押してください';
    } else if (!p.length) t = CadTools.mode === 'dist' ? '1 点目を押してください' : '点を順に押してください';
    else if (CadTools.mode === 'dist') {
      if (p.length < 2) t = '2 点目を押してください';
      else {
        const dx = p[1].x - p[0].x, dy = p[1].y - p[0].y;
        // 【変更 0.1353】横・縦は向きつき (ΔX・ΔY、1 点目から 2 点目へ) にし、角度 (X 軸から反時計回り) を添える。0.1352 までは横・縦の絶対値だけで、
        // どちらへ離れているかが分からなかった (dxf-viewer の案 3)。Alt (Option) か Shift を押しながら押すと、2 点目を 1 点目にして続けて測る
        t = '距離 ' + fmtLen(Math.hypot(dx, dy) * f) + ' ・ ΔX ' + fmtSigned(dx * f) + ' ・ ΔY ' + fmtSigned(dy * f) + ' ・ 角度 ' + fmtAngle(dx, dy) + tail
          + '\n(Alt か Shift を押しながら押すと、この 2 点目から続けて測ります)';
      }
    } else if (CadTools.mode === 'poly') t = '長さ ' + fmtLen(polyLength(p) * f) + ' (' + p.length + ' 点)' + tail;
    else t = p.length < 3 ? '3 点目からは面積を出します (' + p.length + ' 点)' : '面積 ' + fmtArea(polyArea(p) * f * f) + ' ・ 周 ' + fmtLen((polyLength(p) + Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y)) * f) + ' (' + p.length + ' 点)' + tail;
    if (CadTools.snapsCut || CadTools.pieces?.truncated) t += ' ・ 図形が多いので吸い付く点は途中まで';
    out.textContent = t;
  },
  syncModes() {   // 測り方のボタンを今の選び方に合わせる (SXF でなければ属性は選べない)
    if (CadTools.mode === 'attr' && !CadTools.isSxf(CadTools.r)) CadTools.mode = 'dist';
    CadTools.el?.querySelectorAll<HTMLButtonElement>('.ct-modes button').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.mode === CadTools.mode ? 'true' : 'false');
      if (b.dataset.mode === 'attr') b.hidden = !CadTools.isSxf(CadTools.r);   // 【追加 0.1100】属性は SXF だけ
    });
  },
  setMode(m: Mode) { CadTools.mode = m; CadTools.pts = []; CadTools.attrHit = null; CadTools.attrPicked = false; CadTools.infoHit = null; CadTools.syncModes(); CadTools.renderResult(); CadTools.redraw(); },   // 測り方を替える
  /* 【追加 0.1100】今の図面の属性のグループ (初めてのときに集める) */
  groups(): SxfAttrGroup[] {
    const doc = CadTools.r?.doc as CadDocument | undefined;   // 【変更 0.1564】as any を外した
    if (!doc) return [];
    let g = CadTools.attrGroups.get(doc);
    if (!g) { try { g = SxfAttrPick.collect(doc); } catch (e) { void e; g = []; } CadTools.attrGroups.set(doc, g); }
    return g;
  },
  clear() { CadTools.pts = []; CadTools.attrHit = null; CadTools.attrPicked = false; CadTools.infoHit = null; CadTools.renderResult(); CadTools.redraw(); },   // 測った点と選んだ図形を消す
  redraw() { const r = CadTools.r; if (r && r._queueOverlay) r._queueOverlay(); else if (r && r._queueDraw) r._queueDraw(); },   // 【変更 0.1169】印だけ   // 【変更 0.1564】as any を外した
  // ---- 押した点 ----
  pick(e: PointerEvent): MPt | null {
    const r = CadTools.r;   // 【変更 0.1564】as any を外した
    if (!r) return null;
    CadTools.build();   // 【追加 0.1371】レイヤの表示が変わっていれば集め直す
    const rect = r.canvas.getBoundingClientRect();
    const [vx, vy] = r._toVirtual(e.clientX - rect.left, e.clientY - rect.top);
    const [x, y] = r._screenToWorld(vx, vy);
    const scale = r.view?.scale || 1;
    // 【変更 0.1354】吸い付く点は格子の索引で引く (画面の 12 画素 = 図面の 12 / 倍率。0.1353 までは全部の点を画面の座標に直して比べた)
    const s = CadTools.sgrid ? nearestSnapIn(CadTools.snaps, CadTools.sgrid, x, y, SNAP_PX / scale) : null;
    // 【追加 0.1351】交点。端点などと重なるときは端点などを先にする (交点のほうが 2 画素より近いときだけ交点)
    if (CadTools.pieces && CadTools.pgrid) {
      const c = nearestIntersection(CadTools.pieces, CadTools.pgrid, x, y, SNAP_PX / scale);
      if (c) {
        const sd = s ? Math.hypot(s.x - x, s.y - y) * scale : Infinity;
        if (c.d * scale + 2 < sd) return { x: c.x, y: c.y, snap: { x: c.x, y: c.y, k: 'cross', f: c.f } };
      }
    }
    if (s) return { x: s.x, y: s.y, snap: s };
    return { x, y, snap: null };
  },
  _onDown(e: PointerEvent) { if (CadTools.isOpen() && e.button === 0) CadTools._down = { x: e.clientX, y: e.clientY }; },
  // 図面を押して離したとき (動かしていなければ)、今の動き (測る・属性・交点など) に合わせて点を足すか図形を選ぶ
  _onUp(e: PointerEvent) {
    const d = CadTools._down;
    CadTools._down = null;
    if (!d || !CadTools.isOpen() || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;   // 動かしたらドラッグ (図面を動かす)
    if (CadTools.mode === 'attr') {   // 【追加 0.1100】押した所から 8 画素までの図形
      const r = CadTools.r;   // 【変更 0.1564】as any を外した
      if (!r) return;
      const rect = r.canvas.getBoundingClientRect();
      const [vx, vy] = r._toVirtual(e.clientX - rect.left, e.clientY - rect.top);
      const [x, y] = r._screenToWorld(vx, vy);
      CadTools.attrHit = SxfAttrPick.pick(CadTools.groups(), x, y, 8 / (r.view.scale || 1));
      CadTools.attrPicked = true;
      CadTools.renderResult();
      CadTools.redraw();
      return;
    }
    if (CadTools.mode === 'info') {   // 【追加 0.1352】押した所から 8 画素までの図形
      const r = CadTools.r;   // 【変更 0.1564】as any を外した
      CadTools.build();   // 【追加 0.1371】
      if (!r || !CadTools.pieces || !CadTools.pgrid) return;
      const rect = r.canvas.getBoundingClientRect();
      const [vx, vy] = r._toVirtual(e.clientX - rect.left, e.clientY - rect.top);
      const [x, y] = r._screenToWorld(vx, vy);
      CadTools.infoHit = pickEntity(CadTools.pieces, CadTools.pgrid, x, y, 8 / (r.view.scale || 1));
      CadTools.attrPicked = true;
      CadTools.renderResult();
      CadTools.redraw();
      return;
    }
    const p = CadTools.pick(e);
    if (!p) return;
    // 【変更 0.1353】距離で 2 点を測った後、Alt (Option) か Shift を押しながら押すと、前の 2 点目を 1 点目にして続けて測る (dxf-viewer の案 3)
    if (CadTools.mode === 'dist' && CadTools.pts.length >= 2) CadTools.pts = e.altKey || e.shiftKey ? [CadTools.pts[1]] : [];
    if (CadTools.mode === 'coord') CadTools.pts = [];
    CadTools.pts.push(p);
    CadTools.renderResult();
    CadTools.redraw();
  },
  _onMove(e: PointerEvent) {   // 指しの動き (次のコマでまとめて行う)
    if (!CadTools.isOpen() || CadTools._down) return;
    if (CadTools._raf) return;
    CadTools._raf = requestAnimationFrame(() => {
      CadTools._raf = 0;
      CadTools.hover = CadTools.mode === 'info' || CadTools.mode === 'attr' ? null : CadTools.pick(e);   // 【変更 0.1352】調べる・属性では吸い付く印を出さない
      CadTools.redraw();
    });
  },
  _onLeave() { if (CadTools.hover) { CadTools.hover = null; CadTools.redraw(); } },
  // ---- 文字を探す ----
  runFind() {
    if (CadTools.isOpen()) CadTools.build();   // 【追加 0.1371】
    const q = (document.getElementById('ct-find') as HTMLInputElement | null)?.value || '';
    CadTools.hits = findTexts(CadTools.texts, q);
    CadTools.hitAt = -1;
    CadTools.syncHits(q);
    CadTools.redraw();
  },
  syncHits(q = (document.getElementById('ct-find') as HTMLInputElement | null)?.value || '') {   // 見つかった数を書き直す
    const el = document.getElementById('ct-hits');
    if (el) el.textContent = !q.trim() ? '' : CadTools.hits.length ? (CadTools.hitAt >= 0 ? (CadTools.hitAt + 1) + ' / ' : '') + CadTools.hits.length + ' 件' : '見つかりません';
  },
  step(dir: number) {   // 前・次の見つかった文字へ移る
    if (CadTools.builtVis !== CadTools.visKey()) CadTools.runFind();   // 【追加 0.1371】レイヤの表示が変わっていれば探し直す
    const n = CadTools.hits.length;
    if (!n) return;
    CadTools.hitAt = CadTools.hitAt < 0 ? (dir > 0 ? 0 : n - 1) : (CadTools.hitAt + dir + n) % n;
    CadTools.syncHits();
    CadTools.goTo(CadTools.hits[CadTools.hitAt]);
  },
  /* 文字へ寄せる (文字の高さが画面で 28 画素ほどになるように拡大し、真ん中に置く。今より拡大しているときは倍率を変えない) */
  goTo(t: CadTextHit) {
    const r = CadTools.r;   // 【変更 0.1564】as any を外した
    if (!r) return;
    const { w, h } = r._vsize();
    const want = 28 / t.h;
    if (r.view.scale < want) r.view.scale = Math.min(want, r.view.scale * 400);
    // 【変更 0.1371】枠の真ん中へ (0.1370 までは基点から右へ字数で見積もった所。中央・右揃えや縦書きの字では外れた)
    const cx = t.box.reduce((a, q) => a + q.x, 0) / 4, cy = t.box.reduce((a, q) => a + q.y, 0) / 4;
    r.view.tx = w / 2 - cx * r.view.scale;
    r.view.ty = h / 2 + cy * r.view.scale;
    CadTools.redraw();
  },
  // ---- 重ねて描く (CadRenderer.draw の最後。ctx は回した仮の画面の座標) ----
  draw(ctx: CanvasRenderingContext2D, r: CadRenderer) {
    if (!CadTools.isOpen()) return;
    const S = (x: number, y: number) => r.toScreen(x, y);   // 図面の座標を画面の座標に
    ctx.save();
    ctx.setLineDash([]);
    // 文字を探した結果: 当たった文字すべてに薄い枠、今の文字に太い枠
    CadTools.hits.forEach((t, i) => {
      const corners = t.box.map(q => S(q.x, q.y));   // 【変更 0.1371】文字の枠 (textFrame)
      ctx.beginPath();
      corners.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      const cur = i === CadTools.hitAt;
      ctx.lineWidth = cur ? 3 : 1.5;
      ctx.strokeStyle = cur ? '#ff6d00' : 'rgba(255,145,0,.75)';
      if (cur) { ctx.fillStyle = 'rgba(255,145,0,.18)'; ctx.fill(); }
      ctx.stroke();
    });
    // 【追加 0.1100】押した属性のグループの範囲
    const ah = CadTools.attrHit;
    if (ah?.box && CadTools.mode === 'attr') {
      const b = ah.box, c = [S(b.minX, b.minY), S(b.maxX, b.minY), S(b.maxX, b.maxY), S(b.minX, b.maxY)];
      ctx.beginPath(); c.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#d500f9'; ctx.fillStyle = 'rgba(213,0,249,.10)'; ctx.fill(); ctx.stroke();
    }
    // 【追加 0.1352】「調べる」で押した図形を光らせる
    const ih = CadTools.infoHit, ps = CadTools.pieces;
    if (ih && ps && CadTools.mode === 'info') {
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(213,0,249,.8)';
      ctx.beginPath();
      for (const i of ih.idx) {
        const o = i * PIECE_STRIDE, d = ps.d;
        if (d[o] === PIECE_ARC) {
          const n = Math.max(8, Math.ceil(Math.abs(d[o + 5]) / (Math.PI * 2) * 96));
          for (let k = 0; k <= n; k++) {
            const a = d[o + 4] + d[o + 5] * k / n, [sx, sy] = S(d[o + 1] + d[o + 3] * Math.cos(a), d[o + 2] + d[o + 3] * Math.sin(a));
            if (k) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
          }
        } else {
          const [ax, ay] = S(d[o + 1], d[o + 2]), [bx, by] = S(d[o + 3], d[o + 4]);
          ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
        }
      }
      ctx.stroke();
    }
    // 測った線
    const p = CadTools.pts.slice();
    const hv = CadTools.hover;
    const live = hv && CadTools.mode !== 'coord' && !(CadTools.mode === 'dist' && p.length >= 2) ? p.concat([hv]) : p;
    if (live.length) {
      const sp = live.map(q => S(q.x, q.y));
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#00b0ff';
      if (CadTools.mode === 'area' && live.length >= 3) {
        ctx.beginPath(); sp.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
        ctx.fillStyle = 'rgba(0,176,255,.15)'; ctx.fill(); ctx.stroke();
      } else if (sp.length >= 2) {
        ctx.beginPath(); sp.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      }
      ctx.fillStyle = '#00b0ff';
      for (const [x, y] of sp.slice(0, p.length)) { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill(); }
    }
    // 吸い付く点の印
    if (hv?.snap) {
      const [x, y] = S(hv.x, hv.y);
      ctx.lineWidth = 2; ctx.strokeStyle = '#00e676';
      ctx.strokeRect(x - 6, y - 6, 12, 12);
      ctx.font = '12px sans-serif'; ctx.fillStyle = '#00c853';
      ctx.fillText(SNAP_LABEL[hv.snap.k], x + 9, y - 8);
    }
    ctx.restore();
  },
  // 図面の道具の欄のボタンとキーの受け口をつなぐ
  init() {
    CadTools.el = document.getElementById('cad-tools');
    const b = document.getElementById('tb-cadtools');
    if (b) b.addEventListener('click', () => CadTools.toggle());
    const fb = document.getElementById('tb-cadframes');   // 【追加 0.1170】
    if (fb) fb.addEventListener('click', e => CadTools.stepFrame((e as MouseEvent).shiftKey ? -1 : 1));
    const mb = document.getElementById('tb-cadmarks');   // 【追加 0.1233】
    if (mb) mb.addEventListener('click', e => CadTools.stepMark((e as MouseEvent).shiftKey ? -1 : 1));
    if (!CadTools.el) return;
    pageEl('ct-close').addEventListener('click', () => { CadTools.wanted = false; CadTools.hide(); });
    CadTools.el.querySelectorAll<HTMLButtonElement>('.ct-modes button').forEach(x => x.addEventListener('click', () => CadTools.setMode(x.dataset.mode as Mode)));
    pageEl('ct-clear').addEventListener('click', () => CadTools.clear());
    pageEl('ct-scale').addEventListener('change', () => CadTools.renderResult());
    const f = pageEl('ct-find') as HTMLInputElement;
    f.addEventListener('input', () => CadTools.runFind());
    f.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !imeBusy(e)) { e.preventDefault(); e.stopPropagation(); CadTools.step(e.shiftKey ? -1 : 1); }
    });
    pageEl('ct-prev').addEventListener('click', () => CadTools.step(-1));
    // 【追加 0.1047、0.1064 でここへ】Esc で閉じる・Backspace で 1 点戻す (文字の欄・縮尺を打っている間の Backspace は文字を消す)
    document.addEventListener('keydown', e => {
      if (!CadTools.isOpen() || imeBusy(e)) return;   // 【変更 0.1153】文字を探す欄の変換中の Esc は変換の取り消し (R2)
      const t = e.target;
      if (e.key === 'Escape') { e.stopPropagation(); CadTools.wanted = false; CadTools.hide(); }
      else if (e.key === 'Backspace' && !(t instanceof HTMLInputElement || t instanceof HTMLSelectElement) && CadTools.pts.length) {
        e.preventDefault(); e.stopPropagation(); CadTools.pts.pop(); CadTools.renderResult(); CadTools.redraw();
      }
    }, true);
    pageEl('ct-next').addEventListener('click', () => CadTools.step(1));
    // 【追加 0.1353】Alt を押して放したとき、Windows のブラウザーがメニューに移らないように (Alt を押しながら押して続けて測るため)
    document.addEventListener('keyup', e => { if (e.key === 'Alt' && CadTools.isOpen() && CadTools.mode === 'dist') e.preventDefault(); }, true);
  }
};
