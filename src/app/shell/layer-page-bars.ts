import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.12391】
import { devLog } from '../../common/ignore';   // 【追加 0.562】
import { html, setHtml } from '../../common/html';   // 【追加 0.547】
import { focusFirstShown, focusInside, imeBusy, pageEl, safeCssColor } from '../base/prelude';
import { AppState } from '../base/app-state';
import { CadEmpty } from '../formats/cad/cad-empty';
import { CadTools } from '../formats/cad/cad-tools';   // 【追加 0.1170】   // 【変更 0.1011】0.1010 までは shell/unsupported
import { JtdSheetSource, OfficeSheetSource } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { TiffPager } from '../formats/image/tiff-pager';   // 【変更 0.1007】0.1006 まではこのファイルにあった
import { CadRenderer } from '../formats/cad/cad-renderer';   // 【追加 0.937】色の見本を線と同じ色で塗る
import type { StyleKind } from '../formats/cad/cad-style-filter';   // 【追加 0.3343】
import { SvgLayers } from '../formats/image/svg-layers';   // 【変更 0.450】0.449 までは 15-file-info から
import { StatusBar } from './status-bar';
import { PdfOutline } from '../formats/pdf/pdf-outline';   // 【追加 0.1061】
// 【変更 0.450】下の見出しは 0.449 まで shell/file-info.ts の終わりにあった (レイヤーの欄はこのファイル)
// =================================================================================================
// ============================ v0.89 UI レイヤ ====================================================
// =================================================================================================

// =================================================================================================
// レイヤーの表示 / 非表示 パネル (v0.90 新設)
//
// 図面の判読では「注記だけ消す」「寸法だけ残す」といった操作が効く。
// CadColor 導入でレイヤー名と色が正しく取れるようになったので、実用になった。
// ・チェックで個別に表示/非表示
// ・[単独] でそのレイヤーだけ表示
// ・全表示 / 全非表示 / 反転
// 状態は図面ごと(表示中のファイルごと)にリセットされる。
// =================================================================================================
// 【変更 0.195】レイヤー化工事写真 (SVG) にも使う。どちらのレイヤかは src() が返す受け口で吸収し、
// 図面のときの動きは 0.194 と同じ。
// 【追加 0.333】型。ページ送りの帯 (PageBar) に渡す供給側 (TIFF のページ・CAD のシート・Excel のシートなど)
export interface PageSource { count(): number; index(): number; label(i: number): string | number; go(i: number): unknown; kind?(): string; }   // 【変更 0.1140】kind: 帯の札 (無ければ ページ・シート)
// 【追加 0.937】色の見本の説明 (作者の依頼)。色番号 (ACI) 1〜7 は名前で、それ以外は番号、番号の無い色 (SXF・JWW など) は #rrggbb
const ACI_NAME: Record<number, string> = { 1: '赤', 2: '黄', 3: '緑', 4: '水色', 5: '青', 6: '紫', 7: '白/黒' };
// 【変更 0.940】番号の無い色が真っ白・真っ黒で、今の背景では反対の色で描くとき (見本もその色) は、そのことを書き添える (937-I2)。
// 0.939 までは「#ffffff」とだけ出て、黒い見本との対応が読み取りにくかった。shown は見本の色 (今の背景で線を描く色)
export function layerColorLabel(c: { aciIndex?: number; toHex?: () => string } | null | undefined, shown?: string): string {
  if (!c || !c.toHex) return 'レイヤの色: 決まっていない (白/黒で描く)';
  const n = typeof c.aciIndex === 'number' ? c.aciIndex : -1;
  if (n >= 1 && n <= 255) return 'レイヤの色: ' + (ACI_NAME[n] ? ACI_NAME[n] + ' (色番号 ' + n + ')' : '色番号 ' + n);
  const hex = c.toHex(), a = hex.toLowerCase(), b = String(shown || '').toLowerCase();
  const swap = a === '#ffffff' && b === '#000000' ? '黒' : a === '#000000' && b === '#ffffff' ? '白' : '';
  return 'レイヤの色: ' + hex + (swap ? ' (この背景では' + swap + 'で描く)' : '');
}
const CadLayerSource = {
  infos() {   // 図面のレイヤの並び (名前・色の見本・表示しているか)
    const r = window.currentCadRenderer;
    if (!r) return [];
    // 【変更 0.937】見本は、ファイルのレイヤの色そのものではなく、今の背景で線を描く色で塗る (resolveDisplayColor と同じ補正)。
    // 0.936 までは色番号 7 (白/黒) がいつも白で、白い背景では黒で描く線と食い違い、白っぽいパネルの上で空の四角に見えた
    return r.layerInfo().map(i => {
      const fileHex = (i.color && i.color.toHex) ? i.color.toHex() : '#ffffff';
      const hex = CadRenderer.resolveDisplayColor(fileHex, r.theme);
      const tip = layerColorLabel(i.color, hex) + (i.plottable ? '' : '\n印刷しないレイヤ (ふだんは描きません。チェックを入れると描きます)');   // 【追加 0.953】V-2
      return { key: i.name, name: i.name, visible: i.visible, count: i.count, hex, tip: tip as string | null };
    });
  },
  setVisible(key: string, on: boolean) { const r = window.currentCadRenderer; if (r) r.setLayerVisible(key, on); },   // レイヤを出す・隠す
  setAll(on: boolean, onlyKey?: string) {   // すべてのレイヤを出す・隠す
    const r = window.currentCadRenderer;
    if (!r) return;
    if (onlyKey !== undefined) r.setAllLayersVisible(false, onlyKey);
    else r.setAllLayersVisible(on);
  },
  invert() {   // レイヤの表示を逆にする
    const r = window.currentCadRenderer;
    if (!r) return;
    for (const i of r.layerInfo()) if (i.plottable) r.doc.ensureLayer(i.name).visible = !i.visible;   // 【変更 0.953】印刷しないレイヤは変えない (V-2)
    r.draw();
  }
};
/* 【追加 0.3343】図面の色・線種で絞る一覧 (formats/cad/cad-style-filter)。レイヤの一覧 (CadLayerSource) と同じ形 */
function cadStyleSource(kind: StyleKind) {
  return {
    infos() {   // 色・線種などの並び (名前・見本・表示しているか)
      const r = window.currentCadRenderer;
      if (!r) return [];
      return r.styleInfo(kind).map(i => {
        const hex = i.hex ? CadRenderer.resolveDisplayColor(i.hex, r.theme) : null;
        return { key: i.key, name: i.name, visible: i.visible, count: i.count, hex, tip: hex ? '色: ' + i.name : null };
      });
    },
    setVisible(key: string, on: boolean) { const r = window.currentCadRenderer; if (r) r.setStyleVisible(kind, key, on); },   // 1 つを出す・隠す
    setAll(on: boolean, onlyKey?: string) { const r = window.currentCadRenderer; if (r) r.setAllStyles(kind, on, onlyKey); },   // すべてを出す・隠す
    invert() { const r = window.currentCadRenderer; if (r) r.invertStyles(kind); }   // 表示を逆にする
  };
}
/* 【追加 0.3343】図面のときの欄の切り替え (レイヤ・色・線種) */
const CAD_TABS: [string, string][] = [['layer', 'レイヤ'], ['color', '色'], ['ltype', '線種']];
export const LayerPanel = {
  /* 【追加 0.3343】図面の欄で出しているもの */
  tab: 'layer' as 'layer' | StyleKind,
  // 【変更 0.388】レイヤーの欄は使うときに引く
  get el() { return pageEl('overlay-layers'); },
  open: false,
  init() {   // レイヤの欄の操作を用意する
    LayerPanel.el.addEventListener('click', LayerPanel._onClick);
    LayerPanel.el.addEventListener('change', LayerPanel._onChange);
    // 【追加 0.937】背景色を切り替えたら、開いている欄の見本を塗り直す (見本は今の背景で線を描く色なので)
    new MutationObserver(() => { if (LayerPanel.open) LayerPanel.render({ keep: true }); }).observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
    // 【追加 0.786】パネルのボタンの Enter・Space は、ボタンを押すことに使う (ファイルの送りなど全体のキー操作へ渡さない)
    LayerPanel.el.addEventListener('keydown', (e: KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).tagName === 'BUTTON') e.stopPropagation();
      // 【追加 0.936】属性と同じく、欄の中の Esc で閉じる (フォーカスは「レイヤ」のボタンへ戻る)
      if (e.key === 'Escape' && LayerPanel.open) { e.preventDefault(); e.stopPropagation(); LayerPanel.hide(); }
    });
  },
  src() {   // レイヤの出どころ (CAD か SVG。無ければ null)
    if (currentViewKind() === 'cad' && !!window.currentCadRenderer && !!window.currentCadRenderer.doc) return LayerPanel.tab === 'layer' ? CadLayerSource : cadStyleSource(LayerPanel.tab);   // 【変更 0.3343】
    if (SvgLayers.active()) return SvgLayers;
    return null;
  },
  available() {   // レイヤの欄を使えるか
    return !!LayerPanel.src() || LayerPanel.outline();
  },
  /* 【追加 0.1061】PDF のしおりを出すとき (PDF を出していて、しおりがある)。レイヤの欄とボタンを使い回す */
  outline() {
    return currentViewKind() === 'doc' && PdfOutline.available();
  },
  toggle() {   // レイヤの欄を開く・閉じる
    if (!LayerPanel.available()) return;
    if (LayerPanel.open) { LayerPanel.hide(); return; }   // 【変更 0.903】閉じる側は hide に寄せる (フォーカスの戻しを 1 か所に。K1)
    LayerPanel.open = true;
    LayerPanel.render();
    LayerPanel.el.classList.add('show');
    pageEl('layer-toggle-btn').classList.add('active');
  },
  hide() {
    // 【追加 0.903】フォーカスが欄の中にあれば、開いたボタンへ戻す (0.877 のレビューの K1)。0.902 までは、閉じて見えなくなった
    // 欄の中のボタンにフォーカスが残り、Enter・Space で見えないままレイヤが切り替わった (閉じた欄は CSS でも Tab を止めない)
    if (LayerPanel.open && focusInside(LayerPanel.el)) {
      if (!focusFirstShown('layer-toggle-btn', 'tb-more')) (document.activeElement as HTMLElement).blur();
    }
    LayerPanel.open = false;
    if (LayerPanel.el) LayerPanel.el.classList.remove('show');
    const b = document.getElementById('layer-toggle-btn');
    if (b) b.classList.remove('active');
  },
  // 【変更 0.938】opts.keep: 同じ図面のまま描き直すとき (背景色の切替・チェック・ボタン)。一覧のスクロールと、欄の中のフォーカスを
  // 同じレイヤの同じ部品に戻す (937-01・937-07)。0.937 までは欄ごと作り直してフォーカスが body に落ち、チェックを Space で切り替えた
  // 直後の次の Space がファイルの送りになった。背景色の切替では一覧が先頭に戻った
  render(opts: { keep?: boolean } = {}) {
    if (!LayerPanel.el) return;
    if (LayerPanel.outline()) { LayerPanel.renderOutline(); return; }   // 【追加 0.1061】
    const src = LayerPanel.src();
    if (!src) { LayerPanel.el.innerHTML = ''; return; }
    const infos = src.infos();
    const shown = infos.filter(i => i.visible).length;
    const restore = opts.keep ? LayerPanel.remember() : null;
    const cad = currentViewKind() === 'cad';   // 【追加 0.3343】図面はレイヤ・色・線種を切り替える
    const what = cad ? (CAD_TABS.find(t => t[0] === LayerPanel.tab) || CAD_TABS[0])[1] : 'レイヤ';
    const head = cad ? html`<span class="lp-tabs" role="group" aria-label="絞り方">${CAD_TABS.map(([k, t]) => html`<button type="button" class="lp-tab" data-tab="${k}" aria-pressed="${String(LayerPanel.tab === k)}" title="${t}ごとに表示を絞ります">${t}</button>`)}</span>` : html`レイヤ`;
    setHtml(LayerPanel.el, html`<div class="lp-head">${head}<span class="lp-count">${shown} / ${infos.length} 表示</span><button type="button" class="lp-close" data-close="1" title="レイヤを閉じる (L・Esc)">閉じる</button></div><div class="lp-actions"><button data-act="all">全表示</button><button data-act="none">全非表示</button><button data-act="invert">反転</button></div><div class="lp-list">${
      // 【変更 0.786】「単独」を、名前の付いた本物のボタンにし、チェックボックスの label の外に置く (Tab で来て Enter・Space で押せる)。
      // 0.766 までは label の中の span で、キーボードでは選べなかった (0.701 のレビューの CAD レイヤ単独キー操作)
      infos.length ? infos.map(i => html`<div class="lp-item${i.visible ? '' : ' off'}" data-layer="${i.key}"><label class="lp-label"><input type="checkbox"${i.visible ? ' checked' : ''}>${
        // 【変更 0.937】見本に吹き出しと読み上げ用の名前 (「レイヤの色: 白/黒 (色番号 7)」など)
        // 【変更 0.943】読み上げは、レイヤの名前を先に、色を後にする (Q41-02)。0.942 までは見本に読み上げ名を付けたので、チェックの名前が
        // 「レイヤの色: … レイヤ名」の順になり、名前を聞くのが後になった。見本は読み上げから外し、色は名前の後ろの見えない文字 (lp-sr) で伝える
        i.hex ? html`<span class="lp-swatch" aria-hidden="true" title="${i.tip || 'レイヤの色'}" style="background:${safeCssColor(i.hex, '#ffffff')}"></span>` : ''
      }<span class="lp-name" title="${i.name}">${i.name}</span>${
        i.count != null ? html`<span class="lp-num">${i.count}</span>` : ''
      }${i.hex ? html`<span class="lp-sr">${i.tip || 'レイヤの色'}</span>` : ''}</label><button type="button" class="lp-solo" data-solo="${i.key}" aria-label="${i.name} だけを表示" title="この${what}だけを表示">単独</button></div>`)
      : html`<div class="lp-item"><span class="lp-name">${what === 'レイヤ' ? 'レイヤ情報' : what + 'の情報'}がありません</span></div>`
    }</div>`);
    if (restore) restore();
  },
  /* 【追加 0.4421】図面を開いた・シートを替えたときの描き直し。欄を閉じているときは作らずに空にする (開くときに toggle が作る)。
   *  0.4420 までは閉じていても毎回全部の行を作り、閉じた欄も visibility: hidden で配置は計算されるので、レイヤが数千ある図面
   *  (AutoCAD.DXF の見本で行の要素 1 万 7 千) では開くたびに配置だけで 0.1 秒ほど止まった */
  refresh() {
    if (LayerPanel.open) { LayerPanel.render(); return; }
    if (LayerPanel.el && LayerPanel.el.firstChild) LayerPanel.el.textContent = '';
  },
  /* 【追加 0.1061】しおりの欄を描く。今のページの印へスクロールする (欄が開いたとき・ページが変わったとき) */
  renderOutline() {
    const st = PdfOutline.current;
    if (!st) return;
    const list0 = LayerPanel.el.querySelector<HTMLElement>('.po-list');
    const top = list0 ? list0.scrollTop : 0;
    setHtml(LayerPanel.el, PdfOutline.html(st));
    const list = LayerPanel.el.querySelector<HTMLElement>('.po-list');
    const here = LayerPanel.el.querySelector<HTMLElement>('.po-here');
    if (list) {
      list.scrollTop = top;
      if (here && (here.offsetTop < list.scrollTop || here.offsetTop + here.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = Math.max(0, here.offsetTop - list.clientHeight / 3);
    }
  },
  /* 【追加 0.938】作り直す前のスクロールとフォーカスを覚え、作り直した後に戻す関数を返す */
  remember(): () => void {
    const el = LayerPanel.el;
    const list = el.querySelector<HTMLElement>('.lp-list');
    const top = list ? list.scrollTop : 0;
    const a = document.activeElement as HTMLElement | null;
    let layer: string | undefined, part: ((x: HTMLElement) => boolean) | null = null;
    if (a && a !== el && el.contains(a)) {
      const item = a.closest<HTMLElement>('.lp-item');
      layer = item ? item.dataset.layer : undefined;
      if (a.matches('input[type="checkbox"]')) part = x => x.matches('input[type="checkbox"]');
      else if (a.classList.contains('lp-solo')) part = x => x.classList.contains('lp-solo');
      else if (a.dataset.act) { const v = a.dataset.act; part = x => x.dataset.act === v; }
      else if (a.dataset.close) part = x => !!x.dataset.close;
    }
    return () => {
      const nl = el.querySelector<HTMLElement>('.lp-list');
      if (nl && top) nl.scrollTop = top;
      if (!part) return;
      const scope: HTMLElement | undefined = layer === undefined ? el
        : Array.from(el.querySelectorAll<HTMLElement>('.lp-item')).find(x => x.dataset.layer === layer);
      const t = scope ? Array.from(scope.querySelectorAll<HTMLElement>('input, button')).find(part) : undefined;
      if (t) t.focus({ preventScroll: true });
    };
  },
  // レイヤ・しおりの欄を押したとき (閉じる・しおりのページへ送る・レイヤを出す・隠す・全部)
  _onClick(e: MouseEvent) {
    // 【追加 0.936】見出しの「閉じる」(作者の依頼。属性の「閉じる」と同じ)。操作盤の「レイヤ」のボタンも押していない状態に戻る
    // 【変更 0.1061】しおりの欄でも使うので、レイヤの供給側が無くても先に見る
    if ((e.target as HTMLElement).closest('[data-close]')) { e.preventDefault(); e.stopPropagation(); LayerPanel.hide(); return; }
    // 【追加 0.1061】しおりを押したら、そのページへ送る (欄は開いたまま。続けて別の章を選べる)
    const po = (e.target as HTMLElement).closest<HTMLElement>('[data-outline-page]');
    if (po && LayerPanel.outline()) {
      e.preventDefault();
      e.stopPropagation();
      const st = PdfOutline.current!;
      const p = Number(po.dataset.outlinePage);
      if (p >= 0 && p !== st.index()) st.go(p);
      return;
    }
    // 【追加 0.3343】レイヤ・色・線種の切り替え
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (tab) {
      e.preventDefault();
      e.stopPropagation();
      const had = tab === document.activeElement;
      LayerPanel.tab = (tab.dataset.tab === 'color' || tab.dataset.tab === 'ltype') ? tab.dataset.tab : 'layer';
      LayerPanel.render();
      LayerPanel.refocus('[data-tab]', 'tab', LayerPanel.tab, had);
      return;
    }
    const src = LayerPanel.src();
    if (!src) return;
    const solo = (e.target as HTMLElement).closest<HTMLElement>('.lp-solo');
    if (solo) {
      e.preventDefault();
      e.stopPropagation();
      const had = solo === document.activeElement;   // 【追加 0.786】作り直す前に見る
      src.setAll(false, solo.dataset.solo);
      LayerPanel.render({ keep: true });
      LayerPanel.refocus('.lp-solo', 'solo', solo.dataset.solo, had);   // 【追加 0.786】
      return;
    }
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (act) {
      const a = act.dataset.act;
      if (a === 'all') src.setAll(true);
      else if (a === 'none') src.setAll(false);
      else src.invert();
      const had = act === document.activeElement;
      LayerPanel.render({ keep: true });
      LayerPanel.refocus('[data-act]', 'act', a, had);   // 【追加 0.786】
    }
  },
  /* 【追加 0.786】作り直した後も、押したボタンにフォーカスを戻す (キーボードで続けて操作できるように) */
  refocus(sel: string, key: string, val: string | undefined, had: boolean) {
    if (!had || !LayerPanel.el) return;
    for (const b of Array.from(LayerPanel.el.querySelectorAll<HTMLElement>(sel))) if (b.dataset[key] === val) { b.focus(); return; }
  },
  _onChange(e: Event) {   // レイヤの印を押したとき
    const item = (e.target as HTMLInputElement).closest<HTMLElement>('.lp-item');
    if (!item || (e.target as HTMLInputElement).type !== 'checkbox') return;
    const src = LayerPanel.src();
    if (!src) return;
    if (item.dataset.layer) src.setVisible(item.dataset.layer, (e.target as HTMLInputElement).checked);
    LayerPanel.render({ keep: true });   // 【変更 0.938】チェックにフォーカスを戻す (937-07)
  }
};

// ---- 右ペインに「今なにが出ているか」を判定する ------------------------------------------------
export function currentViewKind() {
  const f = AppState.files[AppState.currentIndex];
  if (!f) return 'none';
  if (f.type === 'folder') return 'gallery';
  // 【変更 0.964】.p21 で中身が 3D の STEP のものは文字の表示 (STEP の 3D) で出すので、図面の描き手が無ければ 'text' (0.963 のレビュー U-4)
  if (f.type === 'cad') return !window.currentCadRenderer && TextView.active ? 'text' : 'cad';
  if (f.type === 'image') return 'image';
  if (f.type === 'doc' || f.type === 'dvi') return 'doc';   // 【変更 0.12371】DVI は PDF にして同じ画面で
  if (f.type === 'text') return EpubView.showsText(f.file) ? 'ebook' : 'text';   // 【変更 0.12391】青空文庫のテキストを本の形で
  if (f.type === 'office') return 'office';   // 【追加 0.178】
  if (f.type === 'points') return 'points';   // 【追加 0.503】
  if (f.type === 'video') return 'video';     // 【追加 0.525】
  if (f.type === 'audio') return 'audio';     // 【追加 0.740】
  if (f.type === 'ebook') return 'ebook';     // 【追加 0.1140】EPUB
  if (TextView.active) return 'text';          // 【追加 0.179】拡張子の分からない文字のファイル
  return 'other';
}

// =================================================================================================
// 【変更 0.132】ページ送り(下端中央の帯)
//
// 0.131 まではマルチページ TIFF 専用で、TiffPager を直接呼んでいた。
// 複数シート(用紙レイアウト)を持つ CAD 図面にも同じ操作が要るので、
// 「順番に並んだものを 1 つずつ選ぶ」という一般の形に切り出し、
// TIFF のページと CAD のシートで同じ帯を共用する。
//
// 供給側 (src) が満たす形:
//   count()   … 全体の数。1 以下なら帯は出さない
//   index()   … いま選ばれている番号 (0 起点)
//   label(i)  … 選択肢に出す文字
//   go(i)     … i 番へ移動する (非同期でもよい)
//
// 真ん中を「1 / 3」という文字からドロップダウンに変えたのは、
//   ・ページ数が多いとき、端から順に送らずに直接飛べる
//   ・CAD のシートは名前を持つことがあり、番号だけでは選べない
// という 2 点のため。番号と総数は選択肢の文字に残してあるので、
// 従来と同じ情報は畳んだ状態でも見える。
// =================================================================================================
export const PageBar = {
  el: null as HTMLElement | null,
  get sel() { return pageEl<HTMLSelectElement>('page-select'); },   // 【変更 0.388】使うときに引く
  src: null as PageSource | null,
  _built: null as string | null,
  // ページの帯 (先頭・前・番号・次・最後) のボタンと入力をつなぐ
  init() {
    PageBar.el = document.getElementById('page-bar');
    const jump = (pick: (s: PageSource) => number) => () => {   // pick で決めたページへ移る操作を作る
      const s = PageBar.src;
      if (s) s.go(pick(s));
    };
    pageEl('page-first').onclick = jump(() => 0);
    pageEl('page-prev').onclick = jump(s => s.index() - 1);
    pageEl('page-next').onclick = jump(s => s.index() + 1);
    pageEl('page-last').onclick = jump(s => s.count() - 1);
    PageBar.sel.addEventListener('change', () => {
      const s = PageBar.src;
      if (s) s.go(parseInt(PageBar.sel.value, 10));
    });
    // 【追加 0.463】ページ (PDF・TIFF) は番号を打ち込んで Enter で移る (Edge の PDF 表示と同じ。UI改善提案_Qolede0455 の 7・
    // UI操作設計提案_0454 の 8.2・操作性の改善案_0418 の 4-A)。打っている途中では移らない。範囲の外・空は、その場で知らせて
    // 移らない。Esc で元の番号に戻す。シートは名前で選ぶので、今までどおりドロップダウン
    const inp = document.createElement('input');
    inp.id = 'page-input';
    inp.type = 'text';
    inp.inputMode = 'numeric';
    inp.autocomplete = 'off';
    inp.hidden = true;
    PageBar.sel.after(inp);
    const reset = () => { const s = PageBar.src; inp.classList.remove('is-bad'); if (s) inp.value = String(s.index() + 1); PageBar.inputTitle(); };   // 入力欄を今のページの番号に戻す
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('blur', reset);
    inp.addEventListener('keydown', (e) => {
      if (imeBusy(e)) { e.stopPropagation(); return; }   // 【追加 0.1153】全角の数字を変換中の Enter・Esc は変換に任せる (R2)
      const s = PageBar.src;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); reset(); inp.blur(); return; }
      if (e.key !== 'Enter' || !s) return;
      e.preventDefault();
      const t = inp.value.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
      const n = /^[0-9]+$/.test(t) ? parseInt(t, 10) : NaN;
      if (!(n >= 1 && n <= s.count())) {
        inp.classList.add('is-bad');
        inp.title = '1 から ' + s.count() + ' までの番号を入れて Enter を押してください (Esc で元に戻す)';
        return;
      }
      inp.classList.remove('is-bad');
      s.go(n - 1);
      inp.blur();
    });
  },
  inputTitle() {   // ページの番号の欄の説明を元に戻す
    const inp = document.getElementById('page-input');
    if (inp) inp.title = 'ページの番号を入れて Enter で移る (Esc で元に戻す)';
  },
  attach(src: PageSource) {   // ページをめくる相手を替える
    PageBar.src = src;
    PageBar._built = null;   // 供給側が変わったら選択肢を作り直す
    PageBar.update();
  },
  // 供給側の現在値で帯の表示を合わせ直す。移動のたびに呼ぶ。
  update() {
    const s = PageBar.src,
      el = PageBar.el;
    if (!el) return;
    const n = s ? s.count() : 0;
    if (!s || n <= 1) {
      el.classList.remove('show');
      return;
    }
    el.classList.add('show');
    const labels = [];
    for (let i = 0; i < n; i++) labels.push(String(s.label(i)));
    const key = labels.join('\x01');
    if (PageBar._built !== key) {
      setHtml(PageBar.sel, html`${labels.map((t, i) => html`<option value="${i}">${t}</option>`)}`);
      PageBar._built = key;
    }
    const idx = Math.max(0, Math.min(n - 1, s.index()));
    PageBar.sel.value = String(idx);
    // 【追加 0.202】ファイルの位置と見分けがつくよう、「ページ」「シート」と総数を添える
    const kindEl = document.getElementById('page-kind'), totalEl = document.getElementById('page-total');
    if (kindEl) {
      const kind = s.kind ? s.kind() : (s === CadSheetSource || s === OfficeSheetSource || s === JtdSheetSource) ? 'シート' : 'ページ';   // 【変更 0.1140】EPUB の章   // 【変更 0.253】一太郎のシート
      kindEl.textContent = kind;
      // 【変更 0.462】札は常に出す。0.461 までは選択肢の文字に「ページ」「シート」が含まれると隠したので、一太郎では
      // 「(開いたときのシート)」に引っかかって札が消えていた。選択肢の側から「ページ」の言葉を外した (TIFF・PDF は番号だけ)
      kindEl.hidden = false;
      // 【追加 0.462】ボタンの説明に、何を送るか (ページ・シート) とキーを書く (操作性の改善案_0418 の 4-E)
      const tip: [string, string][] = [['page-first', '最初の' + kind + ' (Ctrl+Home)'], ['page-prev', '前の' + kind + ' (PageUp)'],
        ['page-next', '次の' + kind + ' (PageDown)'], ['page-last', '最後の' + kind + ' (Ctrl+End)']];
      for (const [id, t] of tip) { const b = document.getElementById(id); if (b && b.title !== t) b.title = t; }
      if (PageBar.sel.title !== kind + 'を選ぶ') PageBar.sel.title = kind + 'を選ぶ';
      // 【追加 0.463】ページは番号の欄、シートはドロップダウン
      const inp = document.getElementById('page-input') as HTMLInputElement | null;
      if (inp) {
        const usePage = kind === 'ページ';
        inp.hidden = !usePage;
        PageBar.sel.hidden = usePage;
        if (usePage && document.activeElement !== inp) { inp.value = String(idx + 1); inp.classList.remove('is-bad'); PageBar.inputTitle(); }
      }
    }
    if (totalEl) totalEl.textContent = '/ ' + n;
    (document.getElementById('page-first') as HTMLButtonElement).disabled = idx <= 0;
    (document.getElementById('page-prev') as HTMLButtonElement).disabled = idx <= 0;
    (document.getElementById('page-next') as HTMLButtonElement).disabled = idx >= n - 1;
    (document.getElementById('page-last') as HTMLButtonElement).disabled = idx >= n - 1;
  },
  // 【追加 0.462】最初 / 最後のページ・シートへ (Ctrl + Home / End)。帯が出ているときだけ効く
  jump(where: 'first' | 'last') {
    const s = PageBar.src;
    if (!s || s.count() <= 1) return false;
    s.go(where === 'first' ? 0 : s.count() - 1);
    return true;
  },
  // キーボード (PageUp/PageDown) の入口。帯が出ているときだけ効く。
  step(d: number) {
    const s = PageBar.src;
    if (!s || s.count() <= 1) return false;
    s.go(s.index() + d);
    return true;
  },
  hide() {   // ページの操作盤を隠す
    PageBar.src = null;
    PageBar._built = null;
    if (PageBar.el) PageBar.el.classList.remove('show');
    ++TiffPager.request;
    TiffPager.busy = false;
    TiffPager.fileData = null;
    TiffPager.index = 0;
    TiffPager.want = -1;   // 【追加 0.461】
    TiffPager.loading = -1;   // 【追加 0.463】
    TiffPager.count = 1;
    TiffPager.info = null;
    TiffPager.size = null;
  }
};

// TIFF のページ送り (TiffPager・TiffPageSource) は 0.1006 まではここにあった。0.1007 で formats/image/tiff-pager.ts へ移した

// CAD のシート(用紙レイアウト)。実体は表示中の CadRenderer が持つ。
export const CadSheetSource = {
  count: () => {
    const R = window.currentCadRenderer;
    return R ? R.sheetCount() : 0;
  },
  index: () => {
    const R = window.currentCadRenderer;
    return R ? R.sheetIndex() : 0;
  },
  label: (i: number) => {
    const R = window.currentCadRenderer;
    return R ? R.sheetLabel(i) : String(i + 1);
  },
  go: (i: number) => {
    const R = window.currentCadRenderer;
    if (!R) return;
    R.setSheet(i);
    PageBar.update();
    CadEmpty.sync(R);   // 【追加 0.902】図形の無いシートの案内を、今のシートに合わせる (U9)
    if (CadTools.r === R) CadTools.attach(R);   // 【追加 0.1170】図枠をシートごとに探し直す (測る・探すの欄も今のシートの図形で)
    // シートが変わると図形数・レイヤ数も変わる
    try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); }
    try { LayerPanel.refresh(); } catch (e) { devLog('LayerPanel.render', e); }   // 【変更 0.4421】閉じていれば作らない
  }
};

