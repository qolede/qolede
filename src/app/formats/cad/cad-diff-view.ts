// =================================================================================================
// 【追加 0.3345】図面の新旧を重ねて比べる操作 (CadDiffView)。比べる中身は formats/cad/cad-diff、色を付けて描くのは CadRenderer。
//   ・図面の操作盤の「重ね比べ」: 元が無ければ、今の図面を元 (訂正前) に覚える。元があって別の図面を出していれば、重ねて比べる。
//     比べているときに押すとやめる (元も忘れる)。
//   ・比べている間は図面の上の真ん中に帯を出す: 元と今の名前、同じ・増えた (青)・消えた (赤) の数、「今の図面を元に」「やめる」。
//   ・比べている間に別の図面へ送ると、その図面と元を比べ直す (preview-strategies が attach を呼ぶ)。元の図面に戻ると色は付けない。
// =================================================================================================
import { safeCssColor, showToast } from '../../base/prelude';
import { html, setHtml } from '../../../common/text/html';
import { AppState } from '../../base/app-state';
import type { DiffResult } from './cad-diff';
import { diffColor } from './cad-diff';

type LayerCache = Record<string, unknown[]>;   // レイヤ → 図形の並び
interface DiffRenderer {   // 図面の違いを重ねて描くために使う、描く側の持ち物
  _byLayerCache: LayerCache | null;
  _viewportClips: { layerCache: LayerCache }[] | null;
  fileData?: { id: string; name: string; title?: string } | null;
  theme: string;
  diffRef: { caches: LayerCache[]; name: string } | null;
  _diff: unknown;
  onDiff: ((d: DiffResult) => void) | null;
  draw(): void;
}

// 数を 3 桁区切りに
const fmt = (n: number) => n.toLocaleString('ja-JP');

export const CadDiffView = {
  ref: null as { caches: LayerCache[]; name: string; fdId: string } | null,
  active: false,
  bar: null as HTMLElement | null,
  renderer(): DiffRenderer | null { return (window.currentCadRenderer as unknown as DiffRenderer) || null; },   // 今の図面の描き手
  nameOf(r: DiffRenderer) {   // 図面の題名とファイル名
    const fd = r.fileData || AppState.files[AppState.currentIndex];
    return fd ? (fd.title ? fd.title + ' (' + fd.name + ')' : fd.name) : '';
  },
  /* 操作盤のボタン */
  toggle() {
    const r = CadDiffView.renderer();
    if (CadDiffView.active) { CadDiffView.stop(); return; }
    if (!r || !r._byLayerCache) { showToast('図面を表示してから押してください', 'warning'); return; }
    const id = r.fileData?.id || '';
    if (!CadDiffView.ref || CadDiffView.ref.fdId === id) { CadDiffView.setRef(r); return; }
    CadDiffView.active = true;
    CadDiffView.attach(r);
  },
  setRef(r: DiffRenderer) {   // 今の図面を比べる元として覚える
    CadDiffView.ref = { caches: [r._byLayerCache || {}, ...(r._viewportClips || []).map(v => v.layerCache)], name: CadDiffView.nameOf(r), fdId: r.fileData?.id || '' };
    showToast('「' + CadDiffView.ref.name + '」を比べる元に覚えました。比べる図面を開いて、もう一度「重ね比べ」を押してください', 'info');
    CadDiffView.sync();
  },
  /* 図面を出したとき (preview-strategies) と、比べ始めたとき */
  attach(r: DiffRenderer) {
    if (!CadDiffView.active || !CadDiffView.ref) { CadDiffView.sync(); return; }
    const same = (r.fileData?.id || '') === CadDiffView.ref.fdId;
    r.diffRef = same ? null : { caches: CadDiffView.ref.caches, name: CadDiffView.ref.name };
    r._diff = null;
    r.onDiff = d => CadDiffView.show(r, d);
    r.draw();
    if (same) CadDiffView.show(r, null);
  },
  stop() {   // 重ね比べをやめて元の表示に戻す
    const r = CadDiffView.renderer();
    CadDiffView.active = false;
    CadDiffView.ref = null;
    if (r && r.diffRef) { r.diffRef = null; r._diff = null; r.onDiff = null; r.draw(); }
    CadDiffView.sync();
  },
  reset() { CadDiffView.active = false; CadDiffView.ref = null; CadDiffView.sync(); },   // 別の成果品を開くとき、覚えた図面を消す
  /* 帯を出す。d が null なら元の図面を出している */
  show(r: DiffRenderer, d: DiffResult | null) {
    const bar = CadDiffView.ensureBar();
    const sw = (st: 'same' | 'add' | 'del') => html`<span class="cdf-sw" style="background:${safeCssColor(diffColor(st, r.theme) || '#888888', '#888888')}"></span>`;   // 違いの種類の色見本
    const head = html`<b>重ね比べ</b> 元「${CadDiffView.ref?.name || ''}」`;
    setHtml(bar.querySelector('.cdf-text')!, d
      ? html`${head} と 今「${CadDiffView.nameOf(r)}」<br>${sw('same')}同じ ${fmt(d.same)}　${sw('add')}増えた ${fmt(d.added)}　${sw('del')}消えた ${fmt(d.deleted)}${
        d.same === 0 && d.added + d.deleted > 0 ? html`<br><small>同じ図形がありません。座標・縮尺の違う図面かもしれません。</small>` : ''}`
      : html`${head}<br>元の図面を出しています。比べる図面へ送ってください。`);
    bar.hidden = false;
    CadDiffView.syncButton();
  },
  // 比べている間の帯 (どれと比べているか・増えた数・消えた数・やめる) を一度だけ作る
  ensureBar(): HTMLElement {
    if (CadDiffView.bar) return CadDiffView.bar;
    const bar = document.createElement('div');
    bar.id = 'cad-diff-bar';
    bar.setAttribute('role', 'status');
    bar.hidden = true;
    setHtml(bar, html`<div class="cdf-text"></div><div class="cdf-acts"><button type="button" class="cdf-repin" title="今の図面を比べる元にし直す">今の図面を元に</button><button type="button" class="cdf-stop" title="重ねて比べるのをやめる (元も忘れる)">やめる</button></div>`);
    bar.querySelector('.cdf-repin')!.addEventListener('click', () => {
      const r = CadDiffView.renderer();
      if (!r) return;
      CadDiffView.setRef(r);
      CadDiffView.attach(r);
    });
    bar.querySelector('.cdf-stop')!.addEventListener('click', () => CadDiffView.stop());
    (document.getElementById('content-pane') || document.body).appendChild(bar);
    CadDiffView.bar = bar;
    return bar;
  },
  /* 表示が替わったとき (図面でなくなったら帯を隠す) とボタンの押された印 */
  sync() {
    const r = CadDiffView.renderer();
    const cad = !!r && AppState.files[AppState.currentIndex]?.type === 'cad';
    if (CadDiffView.bar && (!CadDiffView.active || !cad)) CadDiffView.bar.hidden = true;
    CadDiffView.syncButton();
  },
  syncButton() {   // ツールバーのボタンの見た目を合わせる
    const b = document.getElementById('tb-caddiff');
    if (!b) return;
    b.setAttribute('aria-pressed', String(CadDiffView.active));
    b.classList.toggle('active', CadDiffView.active);
    b.textContent = CadDiffView.active ? '重ね比べ中' : CadDiffView.ref ? '重ね比べ (元あり)' : '重ね比べ';
  },
  init() {   // ボタンの操作を用意する
    document.getElementById('tb-caddiff')?.addEventListener('click', () => CadDiffView.toggle());
  }
};
