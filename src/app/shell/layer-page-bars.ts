import { failText } from '../../common/errors';   // 【追加 0.846】
import { devLog } from '../../common/ignore';   // 【追加 0.562】
import { html, setHtml } from '../../common/html';   // 【追加 0.547】
import { focusFirstShown, focusInside, pageEl, safeCssColor, showToast } from '../base/prelude';
import { AppState, revokePreviewUrl } from '../base/app-state';
import { fileOf } from '../base/file-rec';
import type { FileRec } from '../base/file-rec';
import { isPreviewStale } from '../formats/pdf/pdf-view';
import { CadEmpty, showUnsupported } from './unsupported';   // 【変更 0.445】0.444 までは 06-preview から
import { JtdSheetSource, OfficeSheetSource } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { decodeTiffPage } from '../formats/image/tiff-queue';
import { CadRenderer } from '../formats/cad/cad-renderer';   // 【追加 0.937】色の見本を線と同じ色で塗る
import { SvgLayers } from '../formats/image/svg-layers';   // 【変更 0.450】0.449 までは 15-file-info から
import { ImageView } from './gallery';
import { ImageHold } from './image-hold';
import { StatusBar } from './status-bar';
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
export interface PageSource { count(): number; index(): number; label(i: number): string | number; go(i: number): unknown; }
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
export const CadLayerSource = {
  infos() {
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
  setVisible(key: string, on: boolean) { const r = window.currentCadRenderer; if (r) r.setLayerVisible(key, on); },
  setAll(on: boolean, onlyKey?: string) {
    const r = window.currentCadRenderer;
    if (!r) return;
    if (onlyKey !== undefined) r.setAllLayersVisible(false, onlyKey);
    else r.setAllLayersVisible(on);
  },
  invert() {
    const r = window.currentCadRenderer;
    if (!r) return;
    for (const i of r.layerInfo()) if (i.plottable) r.doc.ensureLayer(i.name).visible = !i.visible;   // 【変更 0.953】印刷しないレイヤは変えない (V-2)
    r.draw();
  }
};
export const LayerPanel = {
  // 【変更 0.388】レイヤーの欄は使うときに引く
  get el() { return pageEl('overlay-layers'); },
  open: false,
  init() {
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
  src() {
    if (currentViewKind() === 'cad' && !!window.currentCadRenderer && !!window.currentCadRenderer.doc) return CadLayerSource;
    if (SvgLayers.active()) return SvgLayers;
    return null;
  },
  available() {
    return !!LayerPanel.src();
  },
  toggle() {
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
    const src = LayerPanel.src();
    if (!src) { LayerPanel.el.innerHTML = ''; return; }
    const infos = src.infos();
    const shown = infos.filter(i => i.visible).length;
    const restore = opts.keep ? LayerPanel.remember() : null;
    setHtml(LayerPanel.el, html`<div class="lp-head">レイヤ<span class="lp-count">${shown} / ${infos.length} 表示</span><button type="button" class="lp-close" data-close="1" title="レイヤを閉じる (L・Esc)">閉じる</button></div><div class="lp-actions"><button data-act="all">全表示</button><button data-act="none">全非表示</button><button data-act="invert">反転</button></div><div class="lp-list">${
      // 【変更 0.786】「単独」を、名前の付いた本物のボタンにし、チェックボックスの label の外に置く (Tab で来て Enter・Space で押せる)。
      // 0.766 までは label の中の span で、キーボードでは選べなかった (0.701 のレビューの CAD レイヤ単独キー操作)
      infos.length ? infos.map(i => html`<div class="lp-item${i.visible ? '' : ' off'}" data-layer="${i.key}"><label class="lp-label"><input type="checkbox"${i.visible ? ' checked' : ''}>${
        // 【変更 0.937】見本に吹き出しと読み上げ用の名前 (「レイヤの色: 白/黒 (色番号 7)」など)
        // 【変更 0.943】読み上げは、レイヤの名前を先に、色を後にする (Q41-02)。0.942 までは見本に読み上げ名を付けたので、チェックの名前が
        // 「レイヤの色: … レイヤ名」の順になり、名前を聞くのが後になった。見本は読み上げから外し、色は名前の後ろの見えない文字 (lp-sr) で伝える
        i.hex ? html`<span class="lp-swatch" aria-hidden="true" title="${i.tip || 'レイヤの色'}" style="background:${safeCssColor(i.hex, '#ffffff')}"></span>` : ''
      }<span class="lp-name" title="${i.name}">${i.name}</span>${
        i.count != null ? html`<span class="lp-num">${i.count}</span>` : ''
      }${i.hex ? html`<span class="lp-sr">${i.tip || 'レイヤの色'}</span>` : ''}</label><button type="button" class="lp-solo" data-solo="${i.key}" aria-label="${i.name} だけを表示" title="このレイヤだけを表示">単独</button></div>`)
      : html`<div class="lp-item"><span class="lp-name">レイヤ情報がありません</span></div>`
    }</div>`);
    if (restore) restore();
  },
  /** 【追加 0.938】作り直す前のスクロールとフォーカスを覚え、作り直した後に戻す関数を返す */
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
  _onClick(e: MouseEvent) {
    const src = LayerPanel.src();
    if (!src) return;
    // 【追加 0.936】見出しの「閉じる」(作者の依頼。属性の「閉じる」と同じ)。操作盤の「レイヤ」のボタンも押していない状態に戻る
    if ((e.target as HTMLElement).closest('[data-close]')) { e.preventDefault(); e.stopPropagation(); LayerPanel.hide(); return; }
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
  /** 【追加 0.786】作り直した後も、押したボタンにフォーカスを戻す (キーボードで続けて操作できるように) */
  refocus(sel: string, key: string, val: string | undefined, had: boolean) {
    if (!had || !LayerPanel.el) return;
    for (const b of Array.from(LayerPanel.el.querySelectorAll<HTMLElement>(sel))) if (b.dataset[key] === val) { b.focus(); return; }
  },
  _onChange(e: Event) {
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
  if (f.type === 'doc') return 'doc';
  if (f.type === 'text') return 'text';
  if (f.type === 'office') return 'office';   // 【追加 0.178】
  if (f.type === 'points') return 'points';   // 【追加 0.503】
  if (f.type === 'video') return 'video';     // 【追加 0.525】
  if (f.type === 'audio') return 'audio';     // 【追加 0.740】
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
  init() {
    PageBar.el = document.getElementById('page-bar');
    const jump = (pick: (s: PageSource) => number) => () => {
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
    const reset = () => { const s = PageBar.src; inp.classList.remove('is-bad'); if (s) inp.value = String(s.index() + 1); PageBar.inputTitle(); };
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('blur', reset);
    inp.addEventListener('keydown', (e) => {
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
  inputTitle() {
    const inp = document.getElementById('page-input');
    if (inp) inp.title = 'ページの番号を入れて Enter で移る (Esc で元に戻す)';
  },
  attach(src: PageSource) {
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
      const kind = (s === CadSheetSource || s === OfficeSheetSource || s === JtdSheetSource) ? 'シート' : 'ページ';   // 【変更 0.253】一太郎のシート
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
  hide() {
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

// =================================================================================================
// TIFF(マルチページ)ビューワ
//   図面としての操作性を保つため、PDFのような縦連結スクロールにはせず
//   「1ページ = 1枚の図面」としてページ送りで切り替える。
//   ページを切り替えても拡大率とスクロール位置は維持する(同じ図面の別ページを
//   見比べる用途が多いため)。
// =================================================================================================
export const TiffPager = {
  fileData: null as FileRec | null, index: 0, count: 1, info: null as any, size: null as { w: number; h: number } | null,   // info: TIFF の諸元 (tiff-decoder の pageInfo)
  busy: false, request: 0,
  // 【追加 0.461】展開している間に頼まれたページ (無ければ -1)。0.460 までは展開中の PageDown を捨てていたので、
  // 連打しても 1 ページずつしか進まなかった (操作性の改善案_0418 の 1-F)。展開が終わったら、最後に頼まれたページへ進む
  want: -1,
  // 【追加 0.463】いま展開しているページ (無ければ -1)。次・前はここから数える (UI改善提案_Qolede0455 の 4.2)。
  // 0.462 までは、1 回目の「次」の展開中に押した 2 回目の「次」も表示済みのページから数えたので、次・次が 2 ページ目で止まり、
  // 次・前は範囲外 (-1) になって捨てられた
  loading: -1,
  async load(fileData: FileRec, pageIndex: number, viewImageEl: HTMLImageElement, token = AppState.previewToken) {
    const request = ++TiffPager.request;
    const stale = () => isPreviewStale(token) || request !== TiffPager.request;
    TiffPager.busy = true;
    TiffPager.loading = pageIndex;   // 【追加 0.463】
    TiffPager.fileData = fileData;
    try {
      const r: any = await decodeTiffPage(fileOf(fileData), pageIndex, { stale });
      if (stale()) { revokePreviewUrl(r.url); return false; }
      const oldUrl = AppState.previewUrl;
      AppState.previewUrl = r.url;
      AppState.activeUrls.push(r.url);
      TiffPager.count = r.pageCount;
      TiffPager.index = r.pageIndex;
      TiffPager.info = r.info || null;
      // 【変更 0.871】間引いて縮めて出したときは、画素数の表示は原寸のまま。縮めたことを知らせる
      const ri = r.info || {};
      TiffPager.size = ri.reducedBy > 1 ? { w: ri.fullWidth, h: ri.fullHeight } : { w: r.width, h: r.height };
      if (ri.reducedBy > 1) showToast('画像が大きいため、1/' + ri.reducedBy + ' に縮めて表示しています (原寸 ' + ri.fullWidth + '×' + ri.fullHeight + '、表示 ' + r.width + '×' + r.height + ')。', 'info');
      viewImageEl.src = r.url;
      viewImageEl.style.display = 'block';
      ImageHold.endHold();   // 【追加 0.461】前の写真を残していたら、ここで差し替わる
      if (oldUrl) revokePreviewUrl(oldUrl);
      PageBar.attach(TiffPageSource);
      return true;
    } catch (e) {
      if (stale() || e.name === 'AbortError') return false;
      console.error('TIFF decode error:', e);
      showToast(failText('この TIFF 画像', e), 'error');
      // ページ送り失敗時は直前の正常なページを保持する。
      // 【変更 0.461】前のファイルの写真を残しているとき (ImageHold.isHolding) も、残したままにせず案内を出す
      if (viewImageEl.style.display !== 'block' || ImageHold.isHolding()) {
        ImageHold.endHold();
        viewImageEl.style.display = 'none';
        viewImageEl.removeAttribute('src');
        if (AppState.previewUrl) revokePreviewUrl(AppState.previewUrl);
        AppState.previewUrl = null;
        showUnsupported(failText('この TIFF 画像', e));
      }
      return false;
    } finally {
      if (request === TiffPager.request) {
        TiffPager.busy = false;
        TiffPager.loading = -1;   // 【追加 0.463】
        const w = TiffPager.want;
        TiffPager.want = -1;
        // 【追加 0.780】予約が外れた・読めなかったときも、帯の番号と前後のボタンを表示中のページに合わせる。0.759 までは予約したページの
        // 読み込みが失敗すると、帯が予約先の番号のまま残った (0.653 のレビューの X23)
        if (PageBar.src === TiffPageSource) PageBar.update();
        // 【変更 0.780】予約は、待ちの後でも同じ表示 (世代と同じ TIFF) のときだけ開く。0.759 までは登録のときだけ確かめたので、
        // その間に別の TIFF へ移ると、古い予約のページを新しい TIFF で開いた (0.680 のレビューの TIFF の予約タイマー)
        const fd = TiffPager.fileData;
        if (w >= 0 && w !== TiffPager.index && !isPreviewStale(token)) setTimeout(() => { if (!isPreviewStale(token) && TiffPager.fileData === fd) TiffPager.go(w); }, 0);
      }
    }
  },
  async go(i: number) {
    if (!TiffPager.fileData || i < 0 || i >= TiffPager.count) return;
    if (TiffPager.busy) { TiffPager.want = i; PageBar.update(); return; }   // 【変更 0.461】捨てずに覚える
    if (i === TiffPager.index) return;
    const token = AppState.previewToken;
    const keep = Object.assign({}, AppState.imgState);
    const was = AppState.imgState, sig = JSON.stringify(keep);
    const loaded = await TiffPager.load(TiffPager.fileData, i, document.getElementById('view-image') as HTMLImageElement, token);
    if (loaded && !isPreviewStale(token)) {
      // 【変更 0.780】読み込みを待つ間に拡大・移動・回転されていれば、その新しい状態を残す (古い控えで上書きしない)。
      // 0.759 までは無条件に控えを書き戻し、待つ間の操作が消えた (0.680 のレビューの TIFF のページ切り替え中の画像の操作)
      if (AppState.imgState === was && JSON.stringify(AppState.imgState) === sig) AppState.imgState = keep;
      ImageView.apply();
      ImageView.refit();   // 【追加 0.215】縦横の比が違うページでも合わせ直す
    }
  }
};

// =================================================================================================
// 【追加 0.132】PageBar へ渡す供給側の実装 2 つ
//
// TiffPager は count/index を「フィールド」として持っていて他からも参照される
// (属性パネルの「ページ数」など)。PageBar が求めるのは同名の「メソッド」なので、
// 直接生やすと衝突する。薄い変換役を挟んで既存のフィールドはそのまま残す。
// =================================================================================================
export const TiffPageSource = {
  count: () => TiffPager.count,
  // 【変更 0.463】頼まれたページ → 展開中のページ → 表示中のページ の順に、送りの起点にする
  index: () => TiffPager.want >= 0 ? TiffPager.want : TiffPager.loading >= 0 ? TiffPager.loading : TiffPager.index,   // 【変更 0.461】頼まれているページから数える
  // 0.131 までの表示と同じ文字にしてある (畳んだ状態の見え方を変えない)
  label: (i: number) => String(i + 1),   // 【変更 0.462】「1 / 3」をやめた (帯の後ろの「/ 3」と総数が重なっていた)
  go: (i: number) => TiffPager.go(i)
};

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
    // シートが変わると図形数・レイヤ数も変わる
    try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); }
    try { LayerPanel.render(); } catch (e) { devLog('LayerPanel.render', e); }
  }
};

