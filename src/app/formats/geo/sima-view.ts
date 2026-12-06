// =================================================================================================
// 【追加 0.956】SIMA (測量データ共通フォーマット) の本体の側 (SimaView)。
//   図は CAD の解析の Worker が作る (src/cad-engine/sima.ts)。CAD の図面と同じ画面で、拡大・移動・レイヤー・印刷も同じ。
//   ここでは属性の欄に、現場名・点や画地の数・範囲・画地ごとの面積 (座標法) を出す。
//   図を押すと、点ならその点番号・点名・X・Y・H、画地ならその構成点と面積・周長を出し、赤く強調する。
//   SIMA には座標系の定義が無い。X は北、Y は東 (測量の向き) で、図は北を上にして描く。
// =================================================================================================
import { escapeHtml, safeSanitize } from '../../base/prelude';
import type { FileRec } from '../../base/file-rec';
import type { CadDocument, SimaMeta } from '../../../cad-engine/index';
import { simaCountMismatch } from '../../../cad-engine/index';   // 【追加 0.1281】

// 【修正 0.966】Math.min(...配列) は点が十数万を超えると引数が多すぎて RangeError になり、図も出なくなる。1 つずつ比べる
const arrMin = (a: number[]) => { let m = Infinity; for (const x of a) if (x < m) m = x; return m; };
const arrMax = (a: number[]) => { let m = -Infinity; for (const x of a) if (x > m) m = x; return m; };

const row = (tag: string, val: string, cls = '') => '<div class="attr-row' + (cls ? ' ' + cls : '') + '"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';
const f3 = (v: number) => v.toLocaleString('ja-JP', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
/** 現場名の、読めない制御文字を除く */
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim();

interface SimaState {
  fileData: FileRec;
  meta: SimaMeta;
  sel: string;        // 選んでいる図形 ('P3'・'D0' など。'' = なし)
  baseRows: string;
}
export const SimaView = {
  PICK_PX: 8,
  installed: false,
  /** 画地の表 (面積の大きい順ではなく、ファイルの順) の行 */
  parcelRows(m: SimaMeta, max = 200): string {
    let h = '';
    m.parcels.slice(0, max).forEach(pc => {
      const n = pc.refs.length;
      const warn = pc.missing.length ? '、⚠ 見つからない点 ' + pc.missing.slice(0, 5).join('・') + (pc.missing.length > 5 ? ' ほか' : '') : '';
      h += row(pc.name || '(名前なし)', n >= 3 ? f3(pc.area) + ' m²・' + n + ' 点' + warn : '構成点が ' + n + ' 点 (面積なし)' + warn, warn ? 'attr-warn' : '');
    });
    if (m.parcels.length > max) h += row('…', 'ほか ' + (m.parcels.length - max).toLocaleString() + ' 画地');
    return h;
  },
  summary(m: SimaMeta): string {
    let h = '';
    const kinds = [m.points.length ? '座標 ' + m.points.length.toLocaleString() + ' 点' : '', m.parcels.length ? '画地 ' + m.parcels.length.toLocaleString() : '',
      m.routes.length ? '路線 ' + m.routes.length : '', m.profile.length ? '縦断 ' + m.profile.length + ' 点' : '', m.sections.length ? '横断 ' + m.sections.length + ' 測点' : ''].filter(Boolean);
    h += row('SIMA', kinds.join('、') || '描けるものがありません');
    const t = clean(m.title);
    if (t) h += row('現場名', t.indexOf('�') >= 0 ? t + ' (読めない文字があります)' : t);
    h += row('文字コード', m.encoding === 'utf-8' ? 'UTF-8' : 'Shift_JIS');
    if (m.bbox) {
      h += row('範囲', 'X (北) ' + f3(m.bbox[0]) + ' 〜 ' + f3(m.bbox[2]) + '、Y (東) ' + f3(m.bbox[1]) + ' 〜 ' + f3(m.bbox[3]));
      h += row('座標の向き', 'SIMA の X は北、Y は東 (測量の向き)。図は北を上にして描いています。座標系 (平面直角座標系の何系か) はファイルに書かれていません');
      const hs = m.points.map(p => p.h).filter((v): v is number => v !== null && v !== 0);
      if (hs.length) h += row('標高 (H)', f3(arrMin(hs)) + ' 〜 ' + f3(arrMax(hs)) + ' (' + hs.length.toLocaleString() + ' 点)');
    }
    if (m.parcels.length) {
      const total = m.parcels.reduce((a, p) => a + (p.refs.length >= 3 ? p.area : 0), 0);
      h += '<div class="attr-row attr-header">画地 ' + m.parcels.length.toLocaleString() + ' (面積は座標法、合計 ' + escapeHtml(f3(total)) + ' m²)</div>';
      h += SimaView.parcelRows(m);
      // 【変更 0.1281】D00 の 2 つ目の欄は、構成点の数を書くソフト (作者の手元の見本 HEIMEN1.sim など) と、画地番号を書く資料
      // (国土交通省 近畿地方整備局の用地の地図データの説明。例 D00,103,135-1,1) がある。数が合う画地が 1 つも無いファイルは画地番号と
      // 見て知らせない。0.1280 までは画地番号のファイルのほぼすべての画地に「数が違う」と出た (0.964 の G-7 の見直し、16 回目のレビューの R4)
      const bad = simaCountMismatch(m.parcels);
      if (bad) h += row('画地の点の数', '⚠ D00 に書かれた構成点の数と B01 の数が違う画地が ' + bad + ' あります', 'attr-warn');
    }
    if (m.routes.length) {
      h += row('路線', m.routes.map(r => (r.name || '(名前なし)') + ' (' + r.refs.length + ' 点' + (r.curves ? '、曲線の記録 ' + r.curves + ' は使っていません' : '') + ')').join('、'));
    }
    if (m.profile.length) {
      const d = m.profile.map(p => p.dist);
      h += row('縦断', '追加距離 ' + f3(arrMin(d)) + ' 〜 ' + f3(arrMax(d)) + ' m、主要な測点 ' + m.profile.filter(p => p.kind === '1' || p.name).length + '。図は高さを ' + m.profileK + ' 倍にしています');
    }
    if (m.sections.length) h += row('横断', m.sections.slice(0, 30).map(s => s.name || '(名前なし)').join('、') + (m.sections.length > 30 ? ' ほか' : '') + '。図は縦横同じ縮尺 (左が負)');
    const others = Object.entries(m.others);
    if (others.length) h += row('読まなかった記録', others.map(([k, n]) => k + ' ' + n + ' 行').join('、'));
    if (m.points.length || m.parcels.length) h += row('点・画地の属性', '点か画地を押すと、ここに出します');
    return h;
  },
  /** 図面を開いたときに呼ぶ。属性の欄の HTML (エスケープ済み) を返し、図を押せるようにする */
  prepare(fileData: FileRec, doc: CadDocument, renderer: any): string {
    const m = doc._sima;
    if (!m) return '';
    const h = SimaView.summary(m);
    const st: SimaState = { fileData, meta: m, sel: '', baseRows: h };
    renderer.simaState = st;
    renderer.overlay = SimaView.overlay;
    SimaView.install(renderer.canvas);
    return h;
  },
  install(canvas: HTMLCanvasElement | null) {
    if (SimaView.installed || !canvas) return;
    SimaView.installed = true;
    let downX = 0, downY = 0, down = false;
    canvas.addEventListener('pointerdown', e => { downX = e.clientX; downY = e.clientY; down = true; });
    canvas.addEventListener('click', e => {
      const r: any = window.currentCadRenderer;
      if (!down || !r || !r.simaState || r.canvas !== canvas || r.measuring) return;   // 【変更 0.1047】測っているあいだは選ばない
      down = false;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;   // ドラッグ (図を動かした) は選ばない
      const b = canvas.getBoundingClientRect();
      const [vx, vy] = r._toVirtual(e.clientX - b.left, e.clientY - b.top);
      const [wx, wy] = r._screenToWorld(vx, vy);
      const vis = (name: string) => { const l = r.doc && r.doc.layers()[name]; return !l || l.visible !== false; };
      const st: SimaState = r.simaState;
      st.sel = SimaView.pick(st.meta, wx, wy, SimaView.PICK_PX / r.view.scale, vis);
      r._queueOverlay ? r._queueOverlay() : r._queueDraw();   // 【変更 0.1169】選んだ印だけ描き直す
      SimaView.show(r, st);
    });
  },
  /** 図の座標 (x 東, y 北) の位置にある点 ('P' + 番号)、無ければその位置を含む画地 ('D' + 番号。いちばん小さいもの)。無ければ '' */
  pick(m: SimaMeta, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): string {
    let best = '', bestD = tol;
    if (visible('座標点') || visible('点名')) {
      m.points.forEach((p, k) => { const d = Math.hypot(p.y - wx, p.x - wy); if (d <= bestD) { bestD = d; best = 'P' + k; } });
    }
    if (best) return best;
    if (!visible('画地')) return '';
    let inA = Infinity;
    m.parcels.forEach((pc, k) => {
      if (pc.refs.length < 3) return;
      let c = 0;
      const n = pc.refs.length;
      for (let i = 0; i < n; i++) {
        const a = m.points[pc.refs[i]], b = m.points[pc.refs[(i + 1) % n]];
        if ((a.x > wy) !== (b.x > wy) && wx < (b.y - a.y) * (wy - a.x) / (b.x - a.x) + a.y) c++;
      }
      if ((c & 1) && pc.area < inA) { inA = pc.area; best = 'D' + k; }
    });
    return best;
  },
  /** 選んだ点・画地の行を属性の欄に出す */
  show(r: any, st: SimaState) {
    const m = st.meta, k = Number(st.sel.slice(1));
    let h = '';
    if (!st.sel) h = row('点・画地の属性', 'この位置に点・画地はありません', 'sima-pick');
    else if (st.sel[0] === 'P') {
      const p = m.points[k];
      h += '<div class="attr-row attr-header sima-pick">点 ' + escapeHtml(p.name || p.no) + '</div>';
      h += row('点番号', p.no, 'sima-pick') + row('点名', p.name, 'sima-pick') + row('X (北)', f3(p.x), 'sima-pick') + row('Y (東)', f3(p.y), 'sima-pick') +
        row('H (標高)', p.h === null ? '(空欄)' : f3(p.h), 'sima-pick') + row('行', p.line + ' 行目', 'sima-pick');
      const used = m.parcels.filter(pc => pc.refs.includes(k)).map(pc => pc.name);
      if (used.length) h += row('使っている画地', used.slice(0, 20).join('、') + (used.length > 20 ? ' ほか' : ''), 'sima-pick');
    } else {
      const pc = m.parcels[k];
      h += '<div class="attr-row attr-header sima-pick">画地 ' + escapeHtml(pc.name || '(名前なし)') + '</div>';
      h += row('面積 (座標法)', f3(pc.area) + ' m²', 'sima-pick') + row('周長', f3(pc.perim) + ' m', 'sima-pick');
      if (pc.kind) h += row('区分 (D00 の 4 つ目の欄)', pc.kind, 'sima-pick');
      h += row('構成点', pc.refs.length + ' 点: ' + pc.refs.slice(0, 60).map(i => m.points[i].name || m.points[i].no).join('・') + (pc.refs.length > 60 ? ' ほか' : ''), 'sima-pick');
      if (pc.missing.length) h += row('見つからない点', pc.missing.join('・'), 'sima-pick attr-warn');
    }
    r.sxfRows = st.baseRows.replace(/<div class="attr-row"><span class="attr-tag">点・画地の属性<\/span>[^<]*<\/div>/, '') + h;
    const el = document.getElementById('overlay-attr');
    if (!el || r.fileData !== st.fileData) return;
    el.querySelectorAll('.sima-pick').forEach(x => x.remove());
    for (const x of Array.from(el.querySelectorAll('.attr-row'))) {
      const t = x.querySelector('.attr-tag');
      if (t && t.textContent === '点・画地の属性') x.remove();
    }
    el.insertAdjacentHTML('beforeend', safeSanitize(h));
    const first = el.querySelector('.sima-pick');
    if (first && el.classList.contains('show')) (first as HTMLElement).scrollIntoView({ block: 'nearest' });
  },
  // 選んだ点・画地を赤く重ねて描く (CadRenderer.draw の最後に呼ばれる)
  overlay(ctx: CanvasRenderingContext2D, r: any) {
    const st: SimaState | undefined = r.simaState;
    if (!st || !st.sel) return;
    const m = st.meta, k = Number(st.sel.slice(1));
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ff3b30';
    ctx.fillStyle = 'rgba(255,59,48,0.25)';
    if (st.sel[0] === 'P') {
      const p = m.points[k], q = r.toScreen(p.y, p.x);
      ctx.beginPath(); ctx.arc(q[0], q[1], 7, 0, Math.PI * 2); ctx.stroke();
    } else {
      const pc = m.parcels[k];
      ctx.beginPath();
      pc.refs.forEach((i, n) => { const p = m.points[i], q = r.toScreen(p.y, p.x); if (n) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }
};
