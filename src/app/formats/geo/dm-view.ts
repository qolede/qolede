// =================================================================================================
// 【追加 0.957】数値地形図データ (DM) の本体の側 (DmView)。
//   図は CAD の解析の Worker が作る (src/cad-engine/geo/dm.ts)。CAD の図面と同じ画面で、拡大・移動・レイヤー (分類コードごと)・印刷も同じ。
//   ここでは属性の欄に、図郭 (番号・名称・地図情報レベル・範囲・作成と修正の履歴)・座標系・要素の数を出す。
//   図形を押すと、その要素の分類コードと名前・種類 (面・線・円・点・方向・注記)・要素識別番号・属性数値 (標高など)・取得年月を出し、赤く強調する。
// =================================================================================================
import { escapeHtml, safeSanitize } from '../../base/prelude';
import type { FileRec } from '../../base/file-rec';
import { AppState } from '../../base/app-state';
import { CadArc, CadCircle, CadLine, CadPoint, CadPolyline, CadText, DM_TYPE_NAMES, dmCodeName, dmiZone } from '../../../cad-engine/index';
import { FlatBuf } from '../../../cad-engine/common/flat';   // 【追加 0.11972】
import { takeF64, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.11972】
import { installTapPick, layerShown, selectionStyle } from './geo-pick';   // 【追加 0.1733】
import type { CadDocument, CadEntity, DmElem, DmMeta } from '../../../cad-engine/index';

const row = (tag: string, val: string, cls = '') => '<div class="attr-row' + (cls ? ' ' + cls : '') + '"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';   // 属性の行の HTML
const f2 = (v: number) => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 });   // 小数 2 桁までの数の字
/* 年月 (西暦の下 2 桁 + 月、例 1103) を読める形に。0000・空は '' */
// 【修正 0.964】下 2 桁が今年より後なら 1900 年代 (DM は 1980 年代から)。0.963 はいつも 20 を付け、9603 を 2096 年とした (0.963 のレビュー G-13)
export const dmYm = (s: string) => {
  const m = /^(\d{2})(\d{2})$/.exec(String(s || '').trim());
  if (!m || m[0] === '0000' || Number(m[2]) < 1 || Number(m[2]) > 12) return '';
  const yy = Number(m[1]);
  return (yy > new Date().getFullYear() % 100 ? 1900 : 2000) + yy + ' 年 ' + Number(m[2]) + ' 月 (' + m[0] + ')';
};
const DM_GEODETIC = ['日本測地系で作成 (旧日本測地系)', '世界測地系で作成', '日本測地系から世界測地系へ変換'];
const FIG_NAMES: Record<number, string> = { 11: '射影部の上端', 12: '射影部の下端', 21: '高欄', 22: '橋脚', 23: '親柱', 26: 'ガードレール', 27: 'ガードパイプ', 31: '中庭線', 32: '棟割線', 33: '階層線', 34: '外付階段', 35: 'ポーチ・ひさし', 46: '両側敷地のへい', 47: '輸送管 (空間)', 51: '表層面', 52: '海水面', 61: '直線', 62: '円弧', 63: 'クロソイド', 64: 'その他の緩和曲線', 81: 'オリジナルデータ', 82: 'グランドデータ', 99: '表現補助データ' };

interface DmState {   // 開いている DM の表示の状態
  fileData: FileRec;
  meta: DmMeta;
  byElem: Map<number, CadEntity[]>;
  sel: number;
  baseRows: string;
  flat?: FlatEnts;   // 【追加 0.11972】押して選ぶ計算に渡す図形の並び
}
/* 【追加 0.11972】図形の並び (rust/kernels の view_calc.rs の Ent) と、画層の番号ごとの名前 */
interface FlatEnts { buf: FlatBuf; layers: string[] }
/* 【追加 0.11972】(要素の番号, 図形) を部品に渡す並びにする: 番号・画層・種類・面か・閉じているか・数の個数・数 */
function flatEnts(list: [number, CadEntity][], elems: DmElem[]): FlatEnts {
  const buf = new FlatBuf(), ids = new Map<string, number>();
  for (const [k, e] of list) {
    const name = e.properties().layerName;
    let layer = ids.get(name);
    if (layer === undefined) ids.set(name, layer = ids.size);
    const area = elems[k]?.t === 'E1' ? 1 : 0;
    if (e instanceof CadPolyline) {
      const vs = e.vertices();
      buf.push(k, layer, 1, area, e.closed() ? 1 : 0, vs.length * 2);
      buf.points(vs.map(v => v.point));
    } else if (e instanceof CadLine) buf.push(k, layer, 0, area, 0, 4, e.start().x, e.start().y, e.end().x, e.end().y);
    else if (e instanceof CadArc) buf.push(k, layer, 3, area, 0, 5, e.center().x, e.center().y, e.radius(), e.startAngle(), e.endAngle());
    else if (e instanceof CadCircle) buf.push(k, layer, 2, area, 0, 5, e.center().x, e.center().y, e.radius(), 0, 360);
    else if (e instanceof CadPoint) buf.push(k, layer, 4, area, 0, 2, e.pos.x, e.pos.y);
    else if (e instanceof CadText) buf.push(k, layer, 5, area, 0, 2, e.pos.x, e.pos.y);
  }
  return { buf, layers: [...ids.keys()] };
}
/* 【追加 0.11972】DM の図形を地図に重ねる GeoJSON の形にする (系 zone の平面直角座標 → 経緯度。日本の外の点は落として数える)。注記は入れない */
export function dmShapes(ents: Iterable<CadEntity>, elems: DmElem[], zone: number | null): { feats: any[]; outside: number } {
  const list: [number, CadEntity][] = [];
  for (const e of ents) { const k = Number(e.properties().handle); if (Number.isInteger(k) && k >= 0) list.push([k, e]); }
  const { buf } = flatEnts(list, elems);
  const r = withKernels((k, put) => { k.dm_shapes(put(buf.bytes()).ptr, buf.n, zone || 0); return takeF64(k); });
  const byElem = new Map<number, any[]>();
  for (let i = 1; i < r.length;) {
    const k = r[i], form = r[i + 1], n = r[i + 2];
    i += 3;
    const vs = Array.from({ length: n }, (_, j): [number, number] => [r[i + j * 2], r[i + j * 2 + 1]]);
    i += n * 2;
    let a = byElem.get(k);
    if (!a) byElem.set(k, a = []);
    a.push(form === 1 ? { type: 'Point', coordinates: vs[0] } : form === 3 ? { type: 'Polygon', coordinates: [vs] } : { type: 'LineString', coordinates: vs });
  }
  const feats: any[] = [];
  for (const [k, gs] of byElem) feats.push({ type: 'Feature', properties: { k }, geometry: gs.length === 1 ? gs[0] : { type: 'GeometryCollection', geometries: gs } });
  return { feats, outside: r[0] };
}
export const DmView = {
  PICK_PX: 8,
  installed: false,
  /* 要素の分類コードの説明 (「3001 普通建物」) */
  codeLabel(code: number) { const n = dmCodeName(code); return String(code).padStart(4, '0') + (n ? ' ' + n : ' (分類コード表にない)'); },
  // DM の情報 (要素の数・種類・計画機関名・作業名など) を情報の欄の行 (HTML) にする
  summary(m: DmMeta): string {
    let h = '';
    const kinds = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8'].filter(k => m.counts[k]).map(k => DM_TYPE_NAMES[k] + ' ' + m.counts[k].toLocaleString('ja-JP'));
    h += row('DM (数値地形図データ)', '要素 ' + m.elems.length.toLocaleString('ja-JP') + (kinds.length ? ' (' + kinds.join('、') + ')' : '') + (m.grids ? '、グリッド ' + m.grids : '') + (m.tins ? '、不整三角網 ' + m.tins : ''));
    if (m.index) {
      h += row('計画機関名', m.index.planner);
      if (m.index.rule) h += row('作業規程', (m.index.year ? m.index.year + ' 年 ' : '') + m.index.rule);
    }
    m.sheets.forEach((s, k) => {
      h += '<div class="attr-row attr-header">図郭 ' + escapeHtml(s.id) + (m.sheets.length > 1 ? ' (' + (k + 1) + '/' + m.sheets.length + ')' : '') + '</div>';
      if (s.name && s.name !== s.id) h += row('図郭名称', s.name);
      if (s.title) h += row('タイトル名', s.title);
      h += row('地図情報レベル', String(s.level) + (s.unit === 1 ? ' (座標は mm 単位)' : s.unit === 10 ? ' (座標は cm 単位)' : s.unit === 999 ? ' (座標は m 単位)' : ''));
      h += row('範囲', 'X (北) ' + f2(s.ll[0]) + ' 〜 ' + f2(s.ur[0]) + '、Y (東) ' + f2(s.ll[1]) + ' 〜 ' + f2(s.ur[1]) + ' (' + f2(Math.abs(s.ur[1] - s.ll[1])) + ' m × ' + f2(Math.abs(s.ur[0] - s.ll[0])) + ' m)');
      if (s.mods) h += row('修正回数', String(s.mods));
      s.history.forEach((hs, n) => {
        const t = [dmYm(hs.made) ? '作成 ' + dmYm(hs.made) : '', dmYm(hs.survey) ? '現地調査 ' + dmYm(hs.survey) : '', hs.org.trim(), hs.device ? '入力機器 ' + hs.device : '', hs.approval ? '承認 ' + hs.approval : ''].filter(Boolean);
        h += row(n === 0 ? '作成' : '修正 ' + n, t.join('、') || '(記載なし)');
      });
      const nb = s.neighbors.filter(Boolean);
      if (nb.length) h += row('隣接図郭', nb.join('・'));
    });
    h += row('座標系', m.zone ? '平面直角座標系 第 ' + m.zone + ' 系 (' + m.zoneWhy + ')' : '書かれていません (地図に重ねるときは系を選んでください)');
    if (m.geodetic >= 0) h += row('測地系', DM_GEODETIC[m.geodetic] || String(m.geodetic), m.geodetic === 0 ? 'attr-warn' : '');
    h += row('座標の向き', 'DM の X は北、Y は東 (測量の向き)。図は北を上にして描いています');
    if (m.layers.length) {
      h += '<div class="attr-row attr-header">分類コード ' + m.layers.length + ' 種 (要素の数)</div>';
      h += m.layers.slice(0, 120).map(l => row(String(l.code).padStart(4, '0'), (l.name || '(分類コード表にない)') + ' ' + l.n.toLocaleString('ja-JP'))).join('');
      if (m.layers.length > 120) h += row('…', 'ほか ' + (m.layers.length - 120) + ' 種');
      if (m.layers.some(l => !l.name)) h += row('分類コードの名前', '名前は作業規程の準則の取得分類コード表 (令和 5 年) によります。古い図式のコードには名前の無いもの・違うものがあります');
    }
    if (m.attrs) h += row('属性レコード', m.attrs.toLocaleString('ja-JP') + ' 件 (要素を押すと中身を出します)');
    h += row('要素の属性', '図形を押すと、ここに出します');
    return h;
  },
  /* 【追加 0.1425】DM の中に系が無ければ (I レコードが無く、図郭番号からも決まらない)、同じフォルダのインデックスファイル (.dmi) の
   *  座標系を使う。同じ名前の .dmi を先に見て、無ければフォルダの .dmi を全部見て、系が 1 つにそろうときだけ使う。meta を書き換える */
  async zoneFromDmi(fileData: FileRec, m: DmMeta): Promise<void> {
    if (m.zone) return;
    const slash = fileData.id.lastIndexOf('/');
    const dir = fileData.id.slice(0, slash + 1);
    const base = fileData.name.toLowerCase().replace(/\.[^.]*$/, '');
    const all: FileRec[] = [];
    for (const r of AppState.files) if (r?.file && /\.dmi$/i.test(r.name) && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) all.push(r);
    if (!all.length) return;
    const same = all.filter(r => r.name.toLowerCase().replace(/\.[^.]*$/, '') === base);
    const zoneOf = async (r: FileRec) => { try { return dmiZone(new Uint8Array(await r.file!.slice(0, 1024).arrayBuffer())); } catch { return null; } };   // .dmi のファイルから座標系の番号を読む (読めなければ null)
    for (const list of [same, all]) {
      if (!list.length || list.length > 50) continue;
      const zs = new Map<number, string>();
      for (const r of list) { const z = await zoneOf(r); if (z) zs.set(z, r.name); }
      if (zs.size === 1) { const [z, name] = [...zs][0]; m.zone = z; m.zoneWhy = 'インデックスファイル ' + name + ' の座標系'; return; }
      if (zs.size > 1) return;   // 系の違う .dmi が並ぶときは決めない
    }
  },
  /* 図面を開いたときに呼ぶ。属性の欄の HTML (エスケープ済み) を返し、図形を押せるようにする */
  prepare(fileData: FileRec, doc: CadDocument, renderer: any): string {
    const m = doc._dm;
    if (!m) return '';
    const h = DmView.summary(m);
    const byElem = new Map<number, CadEntity[]>();
    for (const e of doc.entities()) {
      const k = Number(e.properties().handle);
      if (!Number.isInteger(k) || k < 0) continue;
      let a = byElem.get(k);
      if (!a) byElem.set(k, a = []);
      a.push(e);
    }
    renderer.dmState = { fileData, meta: m, byElem, sel: -1, baseRows: h } as DmState;
    renderer.overlay = DmView.overlay;
    DmView.install(renderer.canvas);
    return h;
  },
  install(canvas: HTMLCanvasElement | null) {   // 図面の押したときの操作を用意する (1 度だけ)
    if (DmView.installed || !canvas) return;
    DmView.installed = true;
    installTapPick(canvas, r => !!r.dmState, (r, sx, sy) => {   // 【変更 0.1733】押したことを拾うのは geo-pick に
      const [vx, vy] = r._toVirtual(sx, sy);
      const [wx, wy] = r._screenToWorld(vx, vy);
      const st: DmState = r.dmState;
      st.sel = DmView.pick(st, wx, wy, DmView.PICK_PX / r.view.scale, layerShown(r));
      r._queueOverlay ? r._queueOverlay() : r._queueDraw();   // 【変更 0.1169】選んだ印だけ描き直す
      DmView.show(r, st);
    });
  },
  /* 図の座標 (x 東, y 北) の位置にある要素の番号。線・点・円・注記の位置は tol 以内で最も近いもの、無ければ点を含む面 (いちばん小さいもの)。無ければ -1 */
  pick(st: DmState, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): number {
    // 【変更 0.11972】計算は rust/kernels の view_calc.rs の dm_pick (0.11971 までの TypeScript は tests/unit/ref/view-11972/view.ts)。図形の並びは 1 度だけ作る
    const f = st.flat ??= flatEnts([...st.byElem].flatMap(([k, es]) => es.map(e => [k, e] as [number, CadEntity])), st.meta.elems);
    const vis = Uint8Array.from(f.layers, l => visible(l) ? 1 : 0);
    return withKernels((k, put) => k.dm_pick(put(f.buf.bytes()).ptr, f.buf.n, put(vis).ptr, vis.length, wx, wy, tol));
  },
  /* 要素の属性の行 ([項目, 値]) */
  elemRows(m: DmMeta, el: DmElem): [string, string][] {
    const out: [string, string][] = [];
    out.push(['分類コード', DmView.codeLabel(el.c)]);
    out.push(['種類', (DM_TYPE_NAMES[el.t] || el.t) + ' (' + el.t + ')' + (el.t !== 'E7' && el.t !== 'E8' && el.n ? '、座標 ' + el.n + ' 点' : '')]);
    if (el.text) out.push([el.t === 'E7' ? '注記' : '属性', el.text]);
    out.push(['要素識別番号', String(el.id)]);
    if (el.fig) out.push(['図形区分', String(el.fig) + (FIG_NAMES[el.fig] ? ' ' + FIG_NAMES[el.fig] : '')]);
    if (el.av !== null && el.av !== 0) out.push(['属性数値', (el.av / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + ' m (' + el.av + ' mm)']);
    if (el.ak) out.push(['属性区分', String(el.ak)]);
    if (el.acc) out.push(['精度区分', el.acc]);
    const ym = dmYm(el.got);
    if (ym) out.push(['取得年月', ym]);
    if (m.sheets.length > 1 && m.sheets[el.sheet]) out.push(['図郭', m.sheets[el.sheet].id]);
    out.push(['行', el.line.toLocaleString('ja-JP') + ' 行目']);
    return out;
  },
  // 押した要素の属性 (分類コード・図形の種類・座標の数など) を欄に出す
  show(r: any, st: DmState) {
    const el = st.sel >= 0 ? st.meta.elems[st.sel] : null;
    let h = '';
    if (!el) h = row('要素の属性', 'この位置に要素はありません', 'dm-pick');
    else {
      h += '<div class="attr-row attr-header dm-pick">要素 ' + escapeHtml(DmView.codeLabel(el.c)) + '</div>';
      for (const [a, b] of DmView.elemRows(st.meta, el)) h += row(a, b, 'dm-pick');
    }
    r.sxfRows = st.baseRows.replace(/<div class="attr-row"><span class="attr-tag">要素の属性<\/span>[^<]*<\/div>/, '') + h;
    const box = document.getElementById('overlay-attr');
    if (!box || r.fileData !== st.fileData) return;
    box.querySelectorAll('.dm-pick').forEach(x => x.remove());
    for (const x of Array.from(box.querySelectorAll('.attr-row'))) {
      const t = x.querySelector('.attr-tag');
      if (t && t.textContent === '要素の属性') x.remove();
    }
    box.insertAdjacentHTML('beforeend', safeSanitize(h));
    const first = box.querySelector('.dm-pick');
    if (first && box.classList.contains('show')) (first as HTMLElement).scrollIntoView({ block: 'nearest' });
  },
  // 選んだ要素を赤く重ねて描く (CadRenderer.draw の最後に呼ばれる)
  overlay(ctx: CanvasRenderingContext2D, r: any) {
    const st: DmState | undefined = r.dmState;
    if (!st || st.sel < 0) return;
    const ents = st.byElem.get(st.sel);
    if (!ents) return;
    ctx.save();
    selectionStyle(ctx);   // 【変更 0.1733】
    for (const e of ents) {
      ctx.beginPath();
      if (e instanceof CadPolyline) {
        e.vertices().forEach((v, i) => { const p = r.toScreen(v.point.x, v.point.y); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        if (e.closed()) { ctx.closePath(); ctx.fill(); }
        ctx.stroke();
      } else if (e instanceof CadLine) {
        const a = r.toScreen(e.start().x, e.start().y), b = r.toScreen(e.end().x, e.end().y);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      } else if (e instanceof CadCircle || e instanceof CadArc) {
        const c = r.toScreen(e.center().x, e.center().y);
        ctx.arc(c[0], c[1], Math.max(4, e.radius() * r.view.scale), 0, Math.PI * 2); ctx.stroke();
      } else if (e instanceof CadPoint || e instanceof CadText) {
        const p = r.toScreen(e.pos.x, e.pos.y);
        ctx.arc(p[0], p[1], 7, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  }
};
