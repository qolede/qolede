import { devLog, ignored } from '../../common/ignore';   // 【追加 0.562】
import { TOOLBAR_STATUS_FIT_MS } from '../../common/limits';   // 【追加 0.12246】
import { anchorPop, coveredByOverlay, escapeHtml, focusFirstShown, focusInside, hidePop, holdNavKeys, initPop, pageEl, showPop } from '../base/prelude';
import { ViewMode } from '../base/view-mode';   // 【追加 0.514】
import { clearSavedPrefs, DrawEngine, GalleryTip, ImgSelf, INITIAL_FIT_CHOICES, InitialFit, JwwColor, JwwEmbed, NativePdfBar, RecentPref, ToolbarSize, TreeTip, UiText, type TipPref } from '../base/view-prefs';   // 【変更 0.444】0.443 までは 00-prelude から
import { NativeImg } from '../formats/image/native-img';   // 【追加 0.802】
import { AppState } from '../base/app-state';
import { PdfPane } from '../formats/pdf/pdf-view';
import { OfficeView } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { TreeMode } from '../delivery/class-tree';
import { Icons } from '../delivery/file-kinds';
import { NavHold, NavScope, navNext, navPrev } from './navigation';
import { TreeView } from './tree-view';
import { LayerPanel, currentViewKind } from './layer-page-bars';
import { Gallery, ImageView } from './gallery';
import { ViewCmd, goToId, goUp, hasNextFile, hasPrevFile, parentFolderId } from './history-nav';
import { StatusBar } from './status-bar';
import { FileOrder } from './file-order';   // 【追加 0.768】
import { PanelPlace } from './panel-place';   // 【追加 0.926】
import { RecentOpen } from './recent-open';   // 【追加 0.929】
import { RecentStore } from '../../common/recent-store';   // 【追加 0.929】
import { normQuery } from '../../common/fulltext';   // 【追加 0.1321】
import { GeoOverlay } from '../formats/geo/geo-overlay';   // 【追加 0.955】
import { PhotoPair } from '../formats/image/photo-pair';   // 【追加 0.1065】
// =================================================================================================
// 初期化
// =================================================================================================
// =================================================================================================
// 【追加 0.194】指の操作と画面の配置 (TouchUi)
//
// 0.193 までは、写真 (img#view-image) と図面 (canvas#view-cad-drawing) が
// touch-action:none なのに、受け手がマウスの mousedown / mousemove だけだった。
// 指で触るとブラウザもビューワも動かず、移動も拡大もできなかった
// (タッチ入力の試験で、写真・図面とも位置が変わらないことを確かめた)。
// PDFium の表示は Pointer Events なので 1 本指の移動はできたが、ピンチは無かった。
//
// ここでは指 (pointerType === 'touch') だけを引き受け、マウスはこれまでどおり
// 各表示の受け手に任せる。3 つの表示で同じ操作にする:
//   1 本指のドラッグ … 移動 (パン)
//   2 本指のピンチ   … 指の間を中心に拡大縮小 (2 本指のまま動かせば移動も)
//   ダブルタップ     … 全体に合わせた表示 ⇔ 2.5 倍 を切り替え
//   左右のスワイプ   … 全体に合わせて表示しているときだけ、前 / 次のファイルへ
//                      (拡大しているときは、横に払っても移動になる)
//
// あわせて、画面の配置にかかわる次のものもここで受け持つ。
//   ・ツリーの表示 / 非表示 (T キー・ツールバーの「ツリー」)。幅が狭い画面
//     (900px 以下) では、ツリーを左から引き出す形にする。
//   ・パンくず (#crumbs): 今いる場所を 1 行で出し、どの段も押せば移る。
//   ・ツールバーの整理: 表示中のファイル用の操作 (拡大縮小・合わせ方・
//     PDF の表示方式・レイヤ・サムネイルの列数) を右下の操作盤 (#view-dock) へ、
//     一度決めたら変えない設定 (背景色・ホイールの向き・ツールバーの大きさ・
//     共通キー優先) を ⚙ の設定 (#settings-pop) へ移す。要素は作り直さず
//     移すだけなので、id とイベントはそのまま働く。
// =================================================================================================
// 【追加 0.337】型。指の操作の受け口 (表示ごと。TouchUi.gesture の説明を参照)
interface GestureAdapter {
  ready(): boolean; fitted(): boolean; canSwipe?(): boolean;
  pan(dx: number, dy: number): void; zoomAt(x: number, y: number, f: number): void; fit(): void;
}
/* いまの指の操作 (n: 指の本数。1 本: 始めた位置 sx・sy と前の位置 lx・ly、lock は swipe か pan。2 本: 中心 cx・cy と指の間 d) */
// 【変更 0.385】1 本の指と 2 本の指の 2 通りの型に分けた
type TouchGesture =
  | { n: 1; sx: number; sy: number; lx: number; ly: number; t0: number; lock: string | null; moved: boolean }
  | { n: 2; cx: number; cy: number; d: number; lock?: undefined; moved?: boolean };
const TouchUi_ = {
  DRAWER_MQ: '(max-width: 900px)',
  TREE_KEY: 'edeliv-viewer-tree-hidden',
  drawer: false,
  // 【追加 0.982】いつも「…」へ移すボタン 【変更 0.993】納品の比べ合わせも
  // 【変更 0.996】窓の幅に収まらないときだけ「…」へ移す (作者の依頼「広いときは多くのボタンを出す」)。並びは移す順 (先頭ほど先に移す)。
  //   名前で検索 (tb-search-entry) は左の欄の検索欄と同じ働きなので、今までどおりいつも「…」の中 (FOLDED_ALWAYS)
  //   信憑性確認は移してよく、閲覧履歴を進むはなるべく移さない (作者の言葉) ので、それぞれ先頭近くと末尾に置いた
  FOLDED: ['tb-second', 'tb-fts', 'tb-dmap', 'tb-compare', 'tb-inspect', 'tb-auth', 'tb-open', 'tb-root', 'fullscreen-btn', 'tb-up', 'btn-forward'],
  FOLDED_ALWAYS: ['tb-search-entry'],
  SIDE_MIN: 1400,
  PHONE_W: 560,   // 【追加 0.983】スマホとして扱う内容の幅の上限 (操作盤を 1 段にし、引き出しのツリーを始めは閉じる)   // 【追加 0.980】属性を右の列に並べられる、作業域 (左欄 + 内容) の幅の下限
  lastIndex: -1,
  // 画面の作りを整える入口 (操作盤の並べ替え・追加のボタン・回転・幅の調整など)
  init() {
    TouchUi.arrangeToolbar();
    TouchUi.initExtras();   // 【追加 0.202】
    TouchUi.initPhase1();   // 【追加 0.206】
    TouchUi.initPolish();   // 【追加 0.210】
    TouchUi.initRotate();   // 【追加 0.213】
    TouchUi.initTree();
    TouchUi.initCrumbs();
    TouchUi.initResizer();
    TouchUi.attachGestures();
    TouchUi.initPhase2();
    TouchUi.initPhase3();
    TouchUi.initMode();   // 【追加 0.514】(操作盤の可変の操作の先頭に入れるので、initStableDock より前)
    TouchUi.initStableDock();
    TouchUi.initCaps();   // 【追加 0.845】(ボタンが全部そろった後)
    PanelPlace.init();    // 【追加 0.926】属性・レイヤなどのつまみ (属性の入れ物を作る initPhase3 の後)
    PanelPlace.afterLayout.push(() => TouchUi.updateCover());   // 【追加 0.927】操作盤の置き場が変わったら、文字の上下の余白も測り直す
    PanelPlace.buildSettings(pageEl('settings-pop'));   // 【追加 0.928】⚙ の「部品の位置」
    PanelPlace.onFold.push(() => TouchUi.closeZoomMenu?.());   // 【追加 0.928】畳むと倍率のメニューの位置がずれるので閉じる
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.845】記号・アイコンだけのボタンに、小さな名前を添える (改良案 U5 の残り)。
  // 名前は aria-hidden (読み上げの名前は今の aria-label・中身のまま)。title のキーの表示とキー操作は変えない。
  // ⚙ の「ボタンの名前」で出さないこともできる (既定は出す。保存する)。ツールバー・操作盤が詰まった形 (compact) では CSS で隠す
  CAPS_KEY: 'edeliv-viewer-btn-caps',
  CAPS: [['tb-settings', '設定'], ['tb-help', 'ヘルプ'], ['tb-more', 'その他'],
    ['dock-prev', '前'], ['dock-next', '次'], ['dock-rotl', '左回転'], ['dock-rotr', '右回転'],
    ['tb-zoom-out', '縮小'], ['tb-zoom-in', '拡大']] as [string, string][],
  // 小さな画面でボタンの下に出す短い名前を付ける
  initCaps() {
    for (const [id, text] of TouchUi.CAPS) {
      const b = document.getElementById(id);
      if (!b || b.querySelector('.tb-cap')) continue;
      const s = document.createElement('span');
      s.className = 'tb-cap';
      s.setAttribute('aria-hidden', 'true');
      s.textContent = text;
      b.appendChild(s);
    }
    let on = true;
    try { on = localStorage.getItem(TouchUi.CAPS_KEY) !== '0'; } catch (e) { ignored('保存できない環境では既定 (出す)', e); }
    document.body.classList.toggle('no-btn-caps', !on);
    const pop = document.getElementById('settings-pop');
    if (!pop || document.getElementById('set-btn-caps')) return;
    const r = document.createElement('div');
    r.className = 'set-row';
    const l = document.createElement('span');
    l.className = 'set-label';
    l.textContent = 'ボタンの名前';
    const v = document.createElement('div');
    v.className = 'set-value';
    const lab = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'set-btn-caps';
    box.checked = on;
    lab.append(box, ' 記号だけのボタンに名前を添える (⚙・？・◀ ▶・回転・拡大縮小など)');
    const n = document.createElement('span');
    n.className = 'set-note';
    n.textContent = '画面が狭くてツールバーや操作盤が詰まったときは、名前を出しません';
    v.append(lab, n);
    r.append(l, v);
    pop.appendChild(r);
    box.addEventListener('change', () => {
      document.body.classList.toggle('no-btn-caps', !box.checked);
      try { localStorage.setItem(TouchUi.CAPS_KEY, box.checked ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今の閲覧では効く', e); }
      window.dispatchEvent(new Event('resize'));   // ツールバー・操作盤の詰め方を測り直す
    });
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.514】操作のモード (図面・写真 / 文書。base/view-mode の ViewMode)。操作盤の左端に置く。
  // 選べるのは、写真・TIFF・図面・PDF (見る)・Office・一太郎・RTF・文字のとき。一覧・標準PDF・未対応では出さない
  modeKind(): string | null {
    const k = currentViewKind();
    if (PdfPane.session?.pdf) return PdfPane.modeKey(PdfPane.session);   // 【変更 0.687】窓で描く TIFF は写真・画像のモード
    if (k === 'image') return ImageView.el?.getAttribute('src') ? 'image' : null;
    if (k === 'cad') return window.currentCadRenderer?.doc ? 'cad' : null;
    if (k === 'office') return OfficeView.content ? 'office' : null;
    if (k === 'text') return 'text';
    return null;
  },
  toggleMode() {   // 操作のモード (動かす・選ぶ) を替える
    const k = TouchUi.modeKind();
    if (!k) return;
    ViewMode.set(ViewMode.of(k) === 'draw' ? 'doc' : 'draw');
  },
  // 表示の形 (図面・文書) の切り替えのボタンを作る
  initMode() {
    const dock = pageEl('view-dock');
    const g = document.createElement('div');
    g.className = 'tb-group';
    g.id = 'dock-mode';
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', '操作のモード');
    g.hidden = true;
    // 【変更 0.982】3 つのボタン (図面・文書・自動) を、今のモードを出して押すと切り替わる 1 つのボタンにまとめた (UIUX改良案 7。
    //   モードは 0.418 の P2 のとおり図面・文書の 2 つで、変えたのは見せ方だけ)。自動のときは「自動・」の印を付け、
    //   自分で選んだときだけ「自動に戻す」を出す。M キーは今までどおり
    g.innerHTML = '<button type="button" class="tb-btn" id="mode-draw">図面</button>' +
      '<button type="button" class="tb-btn" id="mode-auto" hidden>自動に戻す</button>';
    dock.insertBefore(g, dock.firstChild);
    pageEl('mode-draw').addEventListener('click', () => TouchUi.toggleMode());
    // 【修正 0.994】押すと「自動に戻す」は隠れるので、キーボードの選択をモードのボタンへ移す (0.994 のレビュー R7。0.982〜0.993 は選択が外れた)
    pageEl('mode-auto').addEventListener('click', () => { const had = document.activeElement === pageEl('mode-auto'); ViewMode.set('auto'); if (had) pageEl('mode-draw').focus(); });
    ViewMode.listeners.push(() => { TouchUi.updateMode(); TouchUi.modeNote(); });
    // 【追加 0.982】文字・CSV・Markdown・XML の「整形・文字・表」と文字コード・折り返しの帯 (#text-tools) は、操作盤のボタンで
    //   開いたときだけ出す (UIUX改良案 7。0.981 までは操作盤の上にもう 1 段浮かび、2 段で内容を覆っていた)。
    //   ボタンの名前は今の表示の形 (無ければ「文字コード」)。知らせ (#text-note) があるときは閉じていても出す
    const t = document.createElement('div');
    t.className = 'tb-group'; t.id = 'dock-text'; t.hidden = true;
    const tb = document.createElement('button');
    tb.type = 'button'; tb.className = 'tb-btn'; tb.id = 'dock-text-btn';
    tb.setAttribute('aria-expanded', 'false'); tb.setAttribute('aria-controls', 'text-tools');
    tb.title = '表示の形 (整形・文字・表など)・文字コード・折り返し';
    t.appendChild(tb);
    g.after(t);
    document.body.classList.add('tt-closed');
    tb.addEventListener('click', () => {
      const open = document.body.classList.toggle('tt-closed') === false;
      tb.setAttribute('aria-expanded', String(open));
      tb.classList.toggle('active', open);
      PanelPlace.layout();
      if (open) { const f = document.querySelector<HTMLElement>('#text-tools button:not([hidden]), #text-tools select'); if (f) f.focus(); }
    });
    const tt = document.getElementById('text-tools');
    if (tt) new MutationObserver(() => TouchUi.updateTextBtn()).observe(tt, { attributes: true, subtree: true, attributeFilter: ['hidden', 'aria-pressed'] });
  },
  updateTextBtn() {   // 文字の操作のボタンを今の表示に合わせる
    const t = document.getElementById('dock-text');
    const tools = document.getElementById('text-tools');
    if (!t || !tools) return;
    const on = !tools.hidden;
    if (t.hidden === on) t.hidden = !on;
    if (!on) return;
    const mode = document.getElementById('text-mode');
    const pressed = mode && !mode.hidden ? mode.querySelector<HTMLElement>('button[aria-pressed="true"]:not([hidden])') : null;
    const label = (pressed ? pressed.textContent : '文字コード') + ' ▾';
    const b = pageEl('dock-text-btn');
    if (b.textContent !== label) b.textContent = label;
  },
  // 表示の形の切り替えのボタンを、今のファイルに合わせて出す・隠す
  updateMode() {
    const g = document.getElementById('dock-mode');
    if (!g) return;
    const k = TouchUi.modeKind();
    g.hidden = !k;
    const m = k ? ViewMode.of(k) : null;
    document.body.classList.toggle('vm-draw', m === 'draw');
    document.body.classList.toggle('vm-doc', m === 'doc');
    const sb = document.getElementById('sb-mode');
    if (sb) sb.hidden = !k;
    if (!k || !m) return;
    const auto = ViewMode.pref === 'auto';
    const label = ViewMode.label(m), why = ViewMode.why(k);
    const b = pageEl('mode-draw');
    const text = (auto ? '自動・' : '') + (m === 'draw' ? '図面' : '文書');
    if (b.textContent !== text) b.textContent = text;
    b.classList.toggle('active', !auto);
    const other = m === 'draw' ? '文書モード (ホイールで上下にスクロール、Shift + ホイールで左右、Ctrl + ホイールで拡大縮小)'
      : '図面・写真モード (ホイールで拡大縮小、ドラッグで全方向に移動)';
    b.title = (auto ? '自動で' + label + 'モードにしています。' + why : label + 'モードを選んでいます (次のファイルでも同じ)。') +
      '\n押すと' + other + 'に切り替えます (M)';
    b.setAttribute('aria-label', text + ' (操作のモード: ' + (auto ? '自動で' : '') + label + '。押すと切り替え)');   // 【変更 0.1971】見えている字を名前の頭に (声で「自動・図面」と言って押せるように)
    const a = pageEl('mode-auto');
    a.hidden = auto;
    a.title = 'ファイルの種類から選ぶのに戻す (写真・図面は図面、文書・表・文字は文書、PDF は横長・大きな用紙なら図面)。今のファイルなら: ' + why;
    g.title = '操作のモード: ' + label + (auto ? ' (ファイルの種類から自動で選んだもの)' : ' (選んだもの。次のファイルでも同じ)');
    // 【追加 0.528】今のモードを下の状態表示にも出しておく
    if (sb) {
      const t = 'モード ' + label + (auto ? ' (自動)' : '');
      if (sb.textContent !== t) sb.innerHTML = '<span class="sb-k">モード</span> ' + label + (auto ? ' (自動)' : '');
      sb.title = auto ? '操作のモード: 自動で' + label + '。' + why : '操作のモード: ' + label + ' (選んだもの。次のファイルでも同じ)';
    }
  },
  // 切り替えたときに 1.6 秒だけ、表示の上の真ん中にモードの意味を出す
  modeNote() {
    const k = TouchUi.modeKind();
    if (!k) return;
    const host = pageEl('content-pane');
    let n = document.getElementById('qd-mode-note');
    if (!n) { n = document.createElement('div'); n.id = 'qd-mode-note'; n.setAttribute('role', 'status'); host.appendChild(n); }
    n.textContent = ViewMode.of(k) === 'draw' ? '図面・写真モード: ホイールで拡大縮小・ドラッグで移動' : '文書モード: ホイールでスクロール・Ctrl + ホイールで拡大縮小';
    n.hidden = false;
    clearTimeout(TouchUi._modeNoteTimer);
    TouchUi._modeNoteTimer = setTimeout(() => { if (n) n.hidden = true; }, 1600);
  },
  // 0.233: DOM順とTab順を揃え、可変操作だけをスクロールする。
  initStableDock() {
    const dock = pageEl('view-dock');
    const tools = document.createElement('div'); tools.id = 'dock-tools';
    const file = pageEl('dock-file');
    Array.from(dock.children).forEach(el => { if (el !== file) tools.appendChild(el); });
    dock.append(tools, file);
    // 【追加 0.983】スマホの幅 (TouchUi.PHONE_W 未満) では、操作盤を「位置と ◀ ▶」と「…」の 1 段にし、他の操作は「…」で開く
    //   (UIUX改良案 13。0.982 までは 2 段で一覧の下 4 分の 1 を覆っていた)。指で広げる・つまむ拡大はそのまま
    const toolsBtn = document.createElement('button');
    toolsBtn.type = 'button'; toolsBtn.className = 'tb-btn'; toolsBtn.id = 'dock-tools-btn';
    toolsBtn.textContent = '…'; toolsBtn.title = '表示の操作 (倍率・モードなど)';
    toolsBtn.setAttribute('aria-label', '表示の操作'); toolsBtn.setAttribute('aria-expanded', 'false'); toolsBtn.setAttribute('aria-controls', 'dock-tools');
    file.appendChild(toolsBtn);
    toolsBtn.addEventListener('click', () => {
      const open = dock.classList.toggle('dock-tools-open');
      toolsBtn.setAttribute('aria-expanded', String(open));
      toolsBtn.classList.toggle('active', open);
      TouchUi.closeZoomMenu?.();
      PanelPlace.layout();
    });
    const layout = () => {   // 幅と文字の大きさに合わせて、道具の並びを決める
      const width = dock.parentElement ? dock.parentElement.clientWidth : 0;
      const scale = ToolbarSize.scale();
      const phone = width > 0 && width < TouchUi.PHONE_W;
      if (dock.classList.contains('dock-phone') !== phone) {
        dock.classList.toggle('dock-phone', phone);
        if (!phone) { dock.classList.remove('dock-tools-open'); toolsBtn.setAttribute('aria-expanded', 'false'); toolsBtn.classList.remove('active'); }
      }
      // 【変更 0.1048】狭いときは、まず操作盤の道具の文字 (縮小・拡大・左回転・右回転) を隠して 1 段に収まるかを見る。収まらないときだけ 2 段にする。
      //   0.1047 までは幅 720 未満で必ず 2 段にし、1024 幅でツリーを出すと操作盤が写真・図面の下 1/4 ほどを覆った (使う人の目で通しで使った確認_1011 の #18)
      const lean = width < 720 * scale;
      dock.classList.toggle('dock-lean', lean);
      const toolsEl = document.getElementById('dock-tools'), fileEl = document.getElementById('dock-file');
      const need = (toolsEl && !toolsEl.hidden ? toolsEl.scrollWidth : 0) + (fileEl && !fileEl.hidden ? fileEl.offsetWidth : 0) + 40 * scale;
      const stacked = lean && (need > width - 24 || !toolsEl);
      const compact = width - 40 < 230 * scale;
      if (dock.classList.contains('dock-stacked') !== stacked || dock.classList.contains('dock-compact') !== compact) TouchUi.closeZoomMenu?.();
      dock.classList.toggle('dock-stacked', stacked);
      dock.classList.toggle('dock-compact', compact);
      TouchUi.updateRot();
    };
    let pending = false;
    // 次の画面の更新で 1 度だけ並べ直す (続けて呼ばれてもまとめる)
    const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; layout(); }); } };
    TouchUi.relayoutDock = schedule;   // 【追加 0.1048】
    if (window.ResizeObserver) { const ro = new ResizeObserver(schedule); ro.observe(pageEl('viewer-column')); ro.observe(dock); }
    window.addEventListener('resize', schedule);
    layout(); TouchUi.refresh();
  },
  visibleControl(el: HTMLElement | null) {   // 画面に見えていて使える部品か
    if (!el || el.hidden || !el.getClientRects().length) return false;
    if (el.closest('#sidebar') && (document.body.classList.contains('tree-hidden') ||
        (document.body.classList.contains('tree-drawer') && !document.body.classList.contains('tree-open')))) return false;
    return getComputedStyle(el).visibility !== 'hidden';
  },
  // 【追加 0.902】下の状態表示の中のボタンが、状態表示の枠 (= 画面の幅) からはみ出して押せないか。
  // 状態表示は 1 行で overflow: hidden なので、狭い画面では右のボタンが枠の外へ出る (0.877 のレビューの U3)
  clippedInStatusbar(el: HTMLElement) {
    const bar = document.getElementById('statusbar');
    if (!bar || !el.getClientRects().length) return true;
    const r = el.getBoundingClientRect(), s = bar.getBoundingClientRect();
    // 縮めて「形式: …」のように途中で切れているときも、押す所が小さいので入口を出す
    return r.width < 1 || r.left < s.left - 0.5 || r.right > s.right + 0.5 || el.scrollWidth > el.clientWidth + 1;
  },
  // 【追加 0.12331】狭い幅の状態表示は、半分も出せない欄を縮めずに隠す。0.12325 までは「形式: …」「簡易整…」のように頭の数文字まで縮み、
  //   何の欄かも読めなかった。隠した「簡易整合確認」「形式」は「…」の中の入口から開ける (clippedInStatusbar)。
  //   隠す順は SB_DROP (作りかけの数 → 形式 → 操作のモード → 簡易整合確認)。横に巻ける作り (指で使う狭い画面) では何もしない
  SB_DROP: ['sb-thumbs', 'sb-formats', 'sb-mode', 'sb-spec'],
  fitStatusbar() {
    const bar = document.getElementById('statusbar');
    if (!bar) return;
    const els = TouchUi.SB_DROP.map(id => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
    els.forEach(el => el.classList.remove('sb-drop'));
    if (!bar.clientWidth || getComputedStyle(bar).overflowX !== 'hidden') return;
    const cut = () => els.some(el => el.getClientRects().length > 0 && el.clientWidth < el.scrollWidth * 0.5);   // 半分も出ていない欄があるか
    for (const el of els) {
      if (!cut()) break;
      if (el.getClientRects().length) el.classList.add('sb-drop');
    }
  },
  // 【追加 0.996】中のボタンがみな「…」へ移ったまとまりは、区切りごと隠す
  markFoldedGroups() {
    document.querySelectorAll('#toolbar > .tb-group').forEach(g => {
      const kids = Array.from(g.children);
      // 【変更 0.12331】「…」へ移したボタンのほかは CSS で隠れたボタンだけ、というまとまりも隠す (指で使う狭い画面の「属性」など)。
      //   0.12325 までは空のまとまりが区切りの幅だけ残り、fit がそれを「2 行に折り返した」と見て、残りのボタンも小さくした
      g.classList.toggle('tb-folded-group', kids.length > 0 && kids.some(k => k.classList.contains('tb-folded')) &&
        kids.every(k => k.classList.contains('tb-folded') || getComputedStyle(k).display === 'none'));
    });
  },
  // 開いたメニューの中を矢印のキーで動き、Esc・Tab で閉じる
  bindMenuKeys(pop: HTMLElement, trigger: HTMLElement, close: () => void) {
    pop.addEventListener('keydown', e => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      e.stopPropagation();
      if (e.key === 'Tab') { close(); trigger.focus(); return; }
      if (e.key === 'Escape') { e.preventDefault(); close(); trigger.focus(); return; }
      if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Backspace'].includes(e.key)) { e.preventDefault(); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const buttons = Array.from(pop.querySelectorAll<HTMLElement>('button:not([hidden]):not(:disabled)'));
      if (!buttons.length) return;
      const i = buttons.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
        (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();   // 【変更 0.1564】as any を外した
    });
    pop.addEventListener('focusout', e => {
      if (e.relatedTarget && !pop.contains(e.relatedTarget as Node) && e.relatedTarget !== trigger) close();
    });
  },
  openSearch() {   // 検索の欄を開いて字を打てるようにする
    if (TouchUi.drawer) TouchUi.setDrawerOpen(true);
    else if (document.body.classList.contains('tree-hidden')) TouchUi.toggleTree();
    pageEl('tb-search').focus();
  },
  // 表示の枠・棚・引き出しのツリーなど、画面の組み立てを作り直す
  initPhase3() {
    const pane = pageEl('content-pane');
    const workspace = pageEl('workspace');
    const column = document.createElement('div'); column.id = 'viewer-column';
    pane.before(column); column.appendChild(pane);
    const shelf = document.createElement('div'); shelf.id = 'viewer-shelf'; column.appendChild(shelf);
    const attr = pageEl('overlay-attr');
    const host = document.createElement('aside'); host.id = 'attr-host'; host.setAttribute('aria-label', 'ファイル属性');
    // 【追加 0.980】広い画面では、属性を内容の右の列に並べる (UIUX改良案 3。0.935 で外した「右側に固定」を、見出しの切り替えで戻した)。
    //   覚え方: edeliv-attr-side (無ければ並べる、'0' で浮かべる)。狭い画面では切り替えを隠し、いつも浮かべる
    host.innerHTML = '<div class="attr-heading"><strong>属性</strong><button type="button" id="attr-side" aria-pressed="true" hidden>浮かべる</button>' +
      '<button type="button" id="attr-close">閉じる</button></div>';
    pane.appendChild(host); host.appendChild(attr);
    const close = pageEl('attr-close');
    close.addEventListener('click', () => {
      pageEl('attr-toggle-btn').click();
      const trigger = pageEl('attr-toggle-btn');
      (trigger.getClientRects().length ? trigger : pageEl('tb-more')).focus();
    });
    close.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    host.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.click(); }
    });
    const sideBtn = pageEl('attr-side');
    const sidePref = () => { try { return localStorage.getItem('edeliv-attr-side') !== '0'; } catch (e) { ignored('読めなければ並べる', e); return true; } };   // 属性を横に並べる設定か
    sideBtn.addEventListener('click', () => {
      try { localStorage.setItem('edeliv-attr-side', sidePref() ? '0' : '1'); } catch (e) { ignored('保存できない環境でも今の閲覧では効く', e); }
      apply();
      sideBtn.focus();
    });
    sideBtn.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    const controls = document.createElement('div'); controls.id = 'tree-controls';
    pageEl('sidebar').prepend(controls);
    const searchGroup = pageEl('tb-search').closest('.tb-group') || pageEl('tb-search');
    const modeGroup = pageEl('tb-mode-group').closest('.tb-group') || pageEl('tb-mode-group');
    const entry = document.createElement('button'); entry.type = 'button'; entry.className = 'tb-btn tb-folded';   // 【変更 0.982】「…」へ移す (UIUX改良案 8・10)
    entry.id = 'tb-search-entry'; entry.textContent = '名前・項目で検索'; entry.title = 'ツリーを開いて名前・管理項目の値で検索 ( / )';
    const entryGroup = document.createElement('div'); entryGroup.className = 'tb-group tb-folded-group';
    searchGroup.before(entryGroup); entryGroup.appendChild(entry);
    // 【変更 0.768】「分類／フォルダ」のすぐ下、検索欄の上に「ファイルの順序」の選択欄を置く
    const orderGroup = FileOrder.buildUi();
    controls.append(modeGroup, orderGroup, searchGroup);
    TouchUi.compactControls(controls, modeGroup, orderGroup, searchGroup);
    controls.addEventListener('keydown', e => {
      if ((e.target as HTMLElement).tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) e.stopPropagation();
    });
    entry.addEventListener('click', () => TouchUi.openSearch());
    entry.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    const row = document.createElement('div'); row.className = 'set-row';
    row.innerHTML = '<span class="set-label">閲覧領域の配置</span><div class="set-value">' +
      '<label><input type="checkbox" id="layout-bottom-dock">操作盤を内容の外の下端に置く</label>' +
      '<span class="set-note">未選択の場合は内容に重ねて表示します。</span></div>';
    pageEl('settings-pop').appendChild(row);
    // 【削除 0.935】「属性を右側に固定 (広い画面のみ)」をやめた (作者の依頼。部品の位置 (0.926) で属性を好きな所に置けるので不要)。
    //   0.934 までに保存した値 (edeliv-layout-pin-attr) は消し、属性はいつも内容に重ねる
    try { localStorage.removeItem('edeliv-layout-pin-attr'); } catch (e) { ignored('消せない環境でも、もう読まないので害はない', e); }
    const bottom: any = document.getElementById('layout-bottom-dock');
    for (const input of [bottom]) {
      try { input.checked = localStorage.getItem('edeliv-' + input.id) === '1'; } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }   // 【変更 0.1564】as any を外した
      input.addEventListener('change', () => {
        try { localStorage.setItem('edeliv-' + input.id, input.checked ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }   // 【変更 0.1564】as any を外した
        apply();
      });
    }
    const tools = ['page-bar', 'text-tools', 'view-dock'].map(id => pageEl(id));
    // 画面の幅と設定に合わせて、左欄・属性の欄・道具の置き場所を決め直す
    const apply = () => {
      // object-fitの基準寸法が変わっても、自由拡大した写真の実倍率と中心を保つ。
      const imageState: any = AppState.imgState;
      const keepImage = currentViewKind() === 'image' && imageState && !imageState.fit;
      const imageWidth = keepImage ? ImageView.renderedSize().w : 0;
      const shown = attr.classList.contains('show');
      host.hidden = !shown;
      pageEl('attr-toggle-btn').setAttribute('aria-expanded', String(shown));
      let changed = false;
      // 広い画面 = 内容と左欄を合わせた幅が TouchUi.SIDE_MIN 以上 (属性の列を除いて測る)
      const wide = workspace.clientWidth >= TouchUi.SIDE_MIN && !TouchUi.drawer;
      const side = wide && sidePref();
      sideBtn.hidden = !wide;
      sideBtn.textContent = side ? '浮かべる' : '右に並べる';
      sideBtn.title = side ? '属性を内容の上に重ねて表示します' : '属性を内容の右に並べて、内容を隠さないようにします';
      sideBtn.setAttribute('aria-pressed', String(side));
      host.classList.toggle('attr-side', side);
      const hostTarget = side ? workspace : pane;
      if (host.parentElement !== hostTarget) { hostTarget.appendChild(host); changed = true; }
      const toolTarget = bottom.checked ? shelf : pane;
      for (const tool of tools) if (tool.parentElement !== toolTarget) { toolTarget.appendChild(tool); changed = true; }
      if (imageWidth > 0) {
        const width = ImageView.renderedSize().w;
        if (width > 0 && Math.abs(width - imageWidth) > 0.01) {
          imageState.scale *= imageWidth / width;
          ImageView.apply();
        }
      }
      const key = [shown, bottom.checked, side].join('/');
      if (changed || TouchUi.layoutKey !== key) { TouchUi.closeZoomMenu?.(); TouchUi.layoutKey = key; TouchUi.relayout(); }
    };
    new MutationObserver(apply).observe(attr, { attributes: true, attributeFilter: ['class'] });
    let scheduled = false;
    const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; apply(); }); } };   // 次の描画の番に 1 回だけ当て直す
    if (window.ResizeObserver) { const observer = new ResizeObserver(schedule); observer.observe(workspace); observer.observe(column); }
    window.addEventListener('resize', schedule);
    apply();
  },
  // 0.231: リサイズ、ボタン倍率、実際の折り返しから整理段階を決める。
  initPhase2() {
    const tb = pageEl('toolbar');
    const pane = pageEl('content-pane');
    let frame = 0;
    /* 【追加 0.2121】下の見張り (MutationObserver)。fit が自分で付け外しした hidden の知らせは fit の終わりで捨てる */
    const watchers: MutationObserver[] = [];
    const fit = () => {   // 並びを合わせ、その間に自分が起こした変化は見なかったことにする
      frame = 0;
      try { fitNow(); } finally { for (const w of watchers) w.takeRecords(); }
    };
    // 【変更 0.2121】fit の中で「…」(tb-more) とその中の項目の hidden を付け直すと、同じ値でも hidden の付け外しの知らせが出て、
    //   それを下の見張りが拾って次のコマにまた fit を積み、何もしていなくても毎コマ fit が回り続けていた (PC の Edge で本体の CPU を
    //   約 20%、LandXML の一覧ではほぼ 100%。43 回目のレビュー)。fit が出した知らせは fit の終わりに takeRecords で捨てる
    //   (ほかの所の変更はその前のマイクロタスクで届いているので、捨てるのは fit 自身の分だけ)
    const fitNow = () => {
      if (!tb.clientWidth) return;
      tb.classList.remove('toolbar-compact', 'toolbar-small', 'toolbar-tiny');
      const overflow = () => {   // 道具があふれているか、2 行に折り返しているか
        const groups = Array.from(tb.children).filter(el => el.getBoundingClientRect().width > 0);
        return tb.scrollWidth > tb.clientWidth + 1 || groups.some(el =>
          el.getBoundingClientRect().top > groups[0].getBoundingClientRect().top + 4);
      };
      // 【追加 0.996】窓の幅に応じてボタンの数を増減する (作者の依頼)。まず全部出し、1 段に収まらなければ TouchUi.FOLDED の順に
      //   1 つずつ「…」へ移す。0.982〜0.995 は幅にかかわらず 6 つを「…」へ移したので、広い窓でも 8 個ほどしか出なかった
      const more = document.getElementById('tb-more');
      if (more) more.hidden = false;
      const folded = TouchUi.FOLDED.map(id => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
      folded.forEach(el => el.classList.remove('tb-folded'));
      // 【追加 0.12331】スマホの幅 (TouchUi.PHONE_W 未満) では「左に残す」を「…」へ移す。2 つ並べる幅が無く、ツールバーの 1 つ分を
      //   ほかのボタンに空ける (先に移してから、残りが収まるかを測る)。FOLDED の順 (幅が足りないときに移す順) は変えない
      const pin = document.getElementById('tb-side-pin');
      if (pin) { pin.classList.toggle('tb-folded', window.innerWidth < TouchUi.PHONE_W); }
      TouchUi.markFoldedGroups();
      for (const el of folded) {
        if (!overflow()) break;
        el.classList.add('tb-folded');
        TouchUi.markFoldedGroups();
      }
      TouchUi.fitStatusbar();
      if (overflow()) tb.classList.add('toolbar-compact');
      if (overflow()) tb.classList.add('toolbar-small');
      if (overflow()) tb.classList.add('toolbar-tiny');
      // 【追加 0.996】全部がツールバーに出ていて「…」の中が空なら、「…」も隠す
      if (more && TouchUi.refreshMore) more.hidden = TouchUi.refreshMore() === 0;
      const scale = parseFloat(getComputedStyle(tb).getPropertyValue('--tb-scale')) || 1;
      // 【0.1246】ほかの「欄の幅で並びを変える」は CSS のコンテナクエリ (@container qd-pane) にしたが、ここはボタンの大きさ (--tb-scale、
      //   9 段 × 文字 3 段) を掛けた幅で比べるので JavaScript のまま (コンテナクエリの条件には CSS 変数を書けない)
      pane.classList.toggle('controls-narrow', pane.clientWidth < 720 * scale);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };   // 次の描画の番に 1 回だけ合わせ直す
    window.addEventListener('qd-fit-toolbar', () => { if (frame) cancelAnimationFrame(frame); fit(); });   // 図面を合わせる前に道具の並びを決める (出来事で受けて、import の回り込みを作らない)
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(schedule);
      observer.observe(tb); observer.observe(pane);
    }
    const watch = (target: Node, opts: MutationObserverInit) => { const w = new MutationObserver(schedule); w.observe(target, opts); watchers.push(w); };   // 変化を見張って合わせ直す
    watch(tb, { attributes: true, attributeFilter: ['style'] });
    // 【追加 0.996】文脈で出し入れするボタン (信憑性確認・地図・レイヤなど) が変わったら、収まり方を測り直す。
    //   下の状態表示が変わったら、「…」に入れる状態表示の入口 (切れているときだけ出す) の有無も見直す
    watch(tb, { attributes: true, subtree: true, attributeFilter: ['hidden', 'disabled'] });
    const sb = document.getElementById('statusbar');
    // 【変更 0.12246】状態表示の変化では、間を置いてまとめて合わせ直す (TOOLBAR_STATUS_FIT_MS)。状態表示の字は、写真の信憑性を裏で調べている間
    //   毎コマ変わる (「調べた n / m 枚」)。0.12245 まではそのたびに次のコマで fit が走り、配置の測り直しを毎コマ強いた
    //   (信憑性確認の一覧を開いて調べている間、写真 1 万枚で止まりの合計 5.5 秒・2 万枚で 88 秒。速さのレビュー 4 巡目 セット 9)。
    //   ここで見るのは「…」に入れる状態表示の入口の有無だけなので、少し遅れても困らない
    let slow = 0;
    const scheduleSlow = () => { if (!slow) slow = window.setTimeout(() => { slow = 0; schedule(); }, TOOLBAR_STATUS_FIT_MS); };   // 間を置いて 1 度だけ合わせ直す (待つ間の変化はまとめる)
    if (sb) { const w = new MutationObserver(scheduleSlow); w.observe(sb, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] }); watchers.push(w); }
    window.addEventListener('resize', schedule);
    pageEl('search-reset').addEventListener('click', () => {
      TreeView.kindFilter = '';   // 【追加 0.838】形式の絞り込みも外す
      pageEl('tb-search-clear').click();
      const entry = document.getElementById('tb-search-entry');
      if (entry) entry.focus();
    });
    pageEl('search-show-results').addEventListener('click', () => {
      if (TouchUi.drawer) TouchUi.setDrawerOpen(true);
      else if (document.body.classList.contains('tree-hidden')) TouchUi.toggleTree();
      pageEl('file-tree').focus();
    });
    // 【追加 0.838】結果を前へ・次へ
    pageEl('search-prev').addEventListener('click', () => TreeView.stepMatch(-1));
    pageEl('search-next').addEventListener('click', () => TreeView.stepMatch(1));
    for (const id of ['search-reset', 'search-show-results', 'search-prev', 'search-next']) {
      pageEl(id).addEventListener('keydown', e => {
        if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
      });
    }
    schedule();
  },
  // 【追加 0.982】左の欄の上の部分を 2 行に詰める (UIUX改良案 8)。0.981 までは「分類/フォルダ」「ファイルの順序」と説明 2 行・
  //   検索欄・形式の札 7 つ・「名前が合ったフォルダ…」が縦に並び、1366×768 で約 290px を使っていた。
  //   1 行目: 分類/フォルダ と「並べ替え」(今の順序の名前 ▾。押すと順序の選択欄と説明を開く)
  //   2 行目: 検索欄と「絞る ▾」(押すと形式の札と「中も出す」を開く。絞っているあいだは印を付ける)
  compactControls(controls: HTMLElement, modeGroup: Element, orderGroup: HTMLElement, searchGroup: Element) {
    const row = document.createElement('div'); row.className = 'tc-row';
    const orderBtn = document.createElement('button');
    orderBtn.type = 'button'; orderBtn.className = 'tb-btn tc-toggle'; orderBtn.id = 'tc-order-btn';
    orderBtn.setAttribute('aria-expanded', 'false'); orderBtn.setAttribute('aria-controls', 'tb-order-group');
    modeGroup.before(row); row.append(modeGroup, orderBtn);
    orderGroup.hidden = true;
    const sel = orderGroup.querySelector('select') as HTMLSelectElement | null;
    const syncOrder = () => {   // 並べ替えのボタンの文字を、選んだ順に合わせる
      const t = sel?.selectedOptions[0] ? sel.selectedOptions[0].text : '並べ替え';
      const label = t + ' ▾';
      if (orderBtn.textContent !== label) orderBtn.textContent = label;
      orderBtn.title = 'ファイルの順序: ' + t + ' (押すと選べます)';
    };
    TouchUi.syncOrderBtn = syncOrder;
    if (sel) sel.addEventListener('change', syncOrder);
    orderBtn.addEventListener('click', () => {
      orderGroup.hidden = !orderGroup.hidden;
      orderBtn.setAttribute('aria-expanded', String(!orderGroup.hidden));
      orderBtn.classList.toggle('active', !orderGroup.hidden);
      if (!orderGroup.hidden && sel) sel.focus();
    });
    queueMicrotask(syncOrder);
    const wrap = searchGroup.querySelector('.tb-search-wrap');
    const filterBtn = document.createElement('button');
    filterBtn.type = 'button'; filterBtn.className = 'tb-btn tc-toggle'; filterBtn.id = 'tc-filter-btn';
    filterBtn.textContent = '絞る ▾';
    filterBtn.setAttribute('aria-expanded', 'false'); filterBtn.setAttribute('aria-controls', 'search-kinds');
    filterBtn.title = '形式 (写真・図面など) で絞る・名前が合ったフォルダの中も出す';
    if (wrap) wrap.after(filterBtn); else searchGroup.appendChild(filterBtn);
    searchGroup.classList.add('tc-search');
    filterBtn.addEventListener('click', () => {
      const open = !searchGroup.classList.contains('tc-filters-open');
      searchGroup.classList.toggle('tc-filters-open', open);
      filterBtn.setAttribute('aria-expanded', String(open));
      filterBtn.classList.toggle('active', open);
    });
    for (const b of [orderBtn, filterBtn]) b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    controls.classList.add('tc-compact');
  },
  syncOrderBtn: null as null | (() => void),
  // 絞り込みの状態 (検索の文字・種類・並べ方) を見出しに出す
  updateSearchState() {
    const state = pageEl('search-state');
    TouchUi.syncOrderBtn?.();
    // 【追加 0.982】絞っているあいだは「絞る」に印を付ける (札を畳んでいても分かるように)
    const fb = document.getElementById('tc-filter-btn');
    if (fb) {
      const on = !!TreeView.kindFilter || !!TreeView.deepMatch;
      fb.classList.toggle('tc-on', on);
      const t = on ? '絞り込み中 ▾' : '絞る ▾';
      if (fb.textContent !== t) fb.textContent = t;
    }
    // 【追加 0.838】形式のボタンの押した状態と、形式ごとの数 (0 件の形式は隠す)
    const kinds = document.getElementById('search-kinds');
    if (kinds) {
      const counts = TreeView.nodes?.length ? TreeView.kindCounts() : {};
      kinds.querySelectorAll<HTMLButtonElement>('button[data-kind]').forEach(b => {
        const k = b.dataset.kind || '';
        const on = k === TreeView.kindFilter;
        b.classList.toggle('active', on);
        if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
        if (!k) return;
        const n = counts[k] || 0;
        b.hidden = !n && !on;
        const t = TreeView.KINDS[k].label + ' ' + n;
        if (b.textContent !== t) b.textContent = t;
      });
    }
    const query = TreeView.filterText;
    const filtering = TreeView.filtering();   // 【変更 0.838】形式だけで絞っているときも出す
    state.hidden = !filtering;
    if (!filtering) return;
    const count = TreeView.searchHits || 0;   // 【変更 0.1564】as any を外した
    const current = AppState.files[AppState.currentIndex];
    const nodeIndex = current && TreeView.idIndex.get(current.id);
    const excluded = current && (nodeIndex === undefined || !TreeView.nodes[nodeIndex].match);
    const kind = TreeView.kindFilter ? TreeView.KINDS[TreeView.kindFilter].label : '';
    const label = (query ? '「' + (document.getElementById('tb-search') as HTMLInputElement).value.trim() + '」' + (TreeView.deepMatch ? ' (中も)' : '') : '') +
      (kind ? (query ? '・' : '') + (TreeView.FLAG_FIELDS[TreeView.kindFilter] ? '' : '形式: ') + kind : '') +   // 【変更 0.1045】代表写真・提出頻度写真は形式でない
      (count ? ' ファイル一致 ' + count + ' 件' : ' 一致するファイルはありません') +
      (excluded ? '。表示中の項目は検索結果の対象外です。' : '');
    const text = pageEl('search-state-text');
    if (text.textContent !== label) text.textContent = label;
  },
  // -----------------------------------------------------------------------------------------------
  // ツールバーの整理
  // 【追加 0.556】設定の各行に、保存されるかを小さく添える (改良案 U14)。行は別々のファイルの初期化で足されるので、開くときにまとめて付ける。
  // ⚙ の行はどれも localStorage に保存する。保存しないのは操作のモードだけで、切り替えは操作盤と M キーのまま、ここには説明の行だけを置く
  tagSettings() {
    const pop = pageEl('settings-pop');
    const tag = (r: Element, text: string, title: string) => {   // 設定の見出しに小さな印を足す
      const l = r.querySelector('.set-label');
      if (!l || l.querySelector('.set-keep')) return;
      const s = document.createElement('span');
      s.className = 'set-keep';
      s.textContent = text;
      s.title = title;
      l.appendChild(s);
    };
    if (!document.getElementById('set-mode-note')) {
      const r = document.createElement('div');
      r.className = 'set-row';
      r.id = 'set-mode-note';
      const l = document.createElement('span');
      l.className = 'set-label';
      l.textContent = '操作のモード';
      const v = document.createElement('div');
      v.className = 'set-value';
      const n = document.createElement('span');
      n.className = 'set-note';
      n.textContent = '図面・文書・自動。右下の操作盤か M キーで切り替えます。開き直すと自動に戻ります';
      v.appendChild(n);
      r.append(l, v);
      pop.appendChild(r);
      tag(r, 'この閲覧だけ', '保存しません。開き直すと自動に戻ります');
    }
    pop.querySelectorAll('.set-row').forEach(r => tag(r, '保存される', 'このブラウザに保存され、次回も使います'));
    TouchUi.sortSettings();   // 【追加 0.865】
    TouchUi.addResetAll();    // 【追加 0.917】
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.865】⚙ の棚卸し (改良案 U21)。行を分類ごとの見出しの下に並べ直し、上に検索の欄を置く。
  // 行は別々のファイルの初期化で足されるので、開くたびに見出しの下へ移す (知らない見出しの行は「その他」)。
  // 行の中身・保存のしかた・キー操作は変えない。
  // 【変更 0.979】めったに変えない行 (JWW の線の色・画像の表示・標準PDF・XML のファイル) は「詳しい設定」にまとめて畳む (UIUX改良案 12)。
  // 「最初の倍率」は「移動と操作」へ (0.978 までは知らない行として「その他」の末尾だった)
  SET_GROUPS: [
    ['移動と操作', ['ファイルを送る範囲', '押しっぱなしの送り方', '最初の倍率', 'ホイールの向き', '操作のモード']],
    ['見た目', ['右側の背景', 'ボタンの大きさ', '文字の大きさ', 'ボタンの名前', '閲覧領域の配置', '部品の位置', '属性の吹き出し']],   // 【変更 0.928】部品の位置
    ['写真', ['ツリーの検証の印']],
    ['その他', ['開いた成果品の履歴']],
    ['詳しい設定', ['JWW の線の色', '画像の表示', '標準PDF', '標準PDFのツールバー', 'XML のファイル']]
  ] as [string, string[]][],
  NOTE_HEAD: /^(.{12,}?。)\s*(.+)$/s,   // 【追加 0.994】⚙ の説明の最初の文 (shortenNotes)
  SET_FOLDED: '詳しい設定',   // 【追加 0.979】畳んで出す見出し (押すと開く。設定を探すときは畳まない)
  // 【追加 0.979】行の説明は最初の 1 文だけを出し、続きは「詳しく」で開く (UIUX改良案 12)。0.978 までは ⚙ の説明が 2,900 字あり、
  // 「最初の倍率」1 行だけで 300 字を超えて、見渡せなかった。設定を探す欄は続きの文字も探す (textContent に残す)
  shortenNotes(pop: HTMLElement) {
    pop.querySelectorAll<HTMLElement>('.set-row .set-note').forEach(n => {
      if (n.dataset.short) return;
      n.dataset.short = '1';
      const t = String(n.textContent || '');
      // 【修正 0.994】最初の文は「。」で切る (0.994 のレビュー R2)。0.979〜0.993 は閉じ括弧でも切ったので、「… (次に開いたファイルから)」で
      //   切れて「。」が続きの頭に回り、「左上のつまみ (6 つの点)」のように文の途中で切れる行もあった (12 行のうち 5 行)
      const m = TouchUi.NOTE_HEAD.exec(t);
      if (t.length <= 70 || !m || m[2].length < 20) return;
      n.textContent = '';
      const head = document.createElement('span');
      head.textContent = m[1];
      const rest = document.createElement('span');
      rest.className = 'set-note-rest';
      rest.hidden = true;
      rest.textContent = ' ' + m[2];
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'set-note-more';
      more.textContent = '詳しく';
      more.setAttribute('aria-expanded', 'false');
      more.addEventListener('click', () => {
        rest.hidden = !rest.hidden;
        more.textContent = rest.hidden ? '詳しく' : '閉じる';
        more.setAttribute('aria-expanded', String(!rest.hidden));
      });
      n.append(head, rest, ' ', more);
    });
  },
  // 設定の欄の項目を、まとまりごとに名前の順に並べる
  sortSettings() {
    const pop = pageEl('settings-pop');
    const name = (r: Element) => {   // 設定の行の見出しの文字 (印は除く)
      const l = r.querySelector('.set-label');
      const keep = l ? l.querySelector('.set-keep') : null;
      return l ? String(l.textContent || '').replace(keep ? String(keep.textContent || '') : '', '').trim() : '';
    };
    // 検索の欄 (1 回だけ作る)
    let search = document.getElementById('set-search') as HTMLInputElement | null;
    if (!search) {
      search = document.createElement('input');
      search.type = 'search';
      search.id = 'set-search';
      search.placeholder = '設定を探す';
      search.setAttribute('aria-label', '設定を探す');
      const h = pop.querySelector('h2');
      if (h) h.after(search); else pop.prepend(search);
      const box = search;
      box.addEventListener('input', () => TouchUi.filterSettings(box.value));
      box.addEventListener('keydown', e => {
        e.stopPropagation();   // 打った文字を閲覧のキー操作に渡さない
        if (e.key === 'Escape' && box.value) { e.preventDefault(); box.value = ''; TouchUi.filterSettings(''); }
      });
    }
    // 見出し (分類) ごとの入れ物
    const secs = new Map<string, HTMLElement>();
    for (const [title] of TouchUi.SET_GROUPS) {
      let sec = pop.querySelector<HTMLElement>('.set-sec[data-sec="' + title + '"]');
      if (!sec) {
        sec = document.createElement('section');
        sec.className = 'set-sec';
        sec.dataset.sec = title;
        const h = document.createElement('h3');
        h.className = 'set-sec-h';
        if (title === TouchUi.SET_FOLDED) {
          // 【追加 0.979】畳む見出しは押せるボタンにする
          sec.classList.add('is-folded');
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'set-sec-fold';
          b.setAttribute('aria-expanded', 'false');
          b.textContent = '▸ ' + title;
          b.addEventListener('click', () => {
            const folded = sec!.classList.toggle('is-folded');
            b.textContent = (folded ? '▸ ' : '▾ ') + title;
            b.setAttribute('aria-expanded', String(!folded));
          });
          h.appendChild(b);
        } else h.textContent = title;
        sec.appendChild(h);
        pop.appendChild(sec);
      }
      secs.set(title, sec);
    }
    // 行を分類の順に入れ直す (分類の中は SET_GROUPS の順。知らない行は「その他」の末尾)
    const rows = Array.from(pop.querySelectorAll<HTMLElement>('.set-row'));
    const order = (r: HTMLElement) => {   // 設定の行が、どの組の何番目か
      const n = name(r);
      for (const [title, list] of TouchUi.SET_GROUPS) { const i = list.indexOf(n); if (i >= 0) return { title, i }; }
      return { title: 'その他', i: 999 };
    };
    rows.map(r => ({ r, o: order(r) })).sort((a, b) => a.o.i - b.o.i).forEach(({ r, o }) => {
      const sec = secs.get(o.title);
      if (sec) sec.appendChild(r);
    });
    for (const sec of secs.values()) sec.hidden = !sec.querySelector('.set-row');
    TouchUi.shortenNotes(pop);   // 【追加 0.979】
    // 開くたびに探す欄を空にする (Esc は ⚙ を閉じるので、前の絞り込みが残らないように)
    search.value = '';
    TouchUi.filterSettings('');
  },
  // 【追加 0.917】⚙ の下端に「すべて初期値に戻す」を置く (作者の依頼)。設定の検索で絞り込んでも隠さない。
  // 押すと確かめてから、このブラウザに保存した設定 (clearSavedPrefs) をすべて消し、開き直す。開いている成果品は閉じて起動画面に戻る
  // (各部品の表示を一つずつ初期値へ戻すより、開き直して初期値で組み立て直す方が確実なため)
  addResetAll() {
    const pop = pageEl('settings-pop');
    let r = document.getElementById('set-reset-all');
    if (!r) {
      r = document.createElement('div');
      r.id = 'set-reset-all';
      const b = document.createElement('button');
      b.type = 'button';
      b.id = 'set-reset-all-btn';
      b.textContent = 'すべて初期値に戻す';
      b.title = 'このブラウザに保存した Qolédé の設定をすべて消して、初期値で開き直します';
      const n = document.createElement('span');
      n.className = 'set-note';
      n.textContent = '上の設定のほか、ツリーの幅・一覧の列数・印刷の設定なども初期値に戻ります。最近開いた成果品の履歴も消えます。開いている成果品は閉じて、起動画面に戻ります';
      r.append(b, n);
      b.addEventListener('click', async () => {
        if (!window.confirm('このブラウザに保存した設定をすべて初期値に戻します。開いている成果品は閉じて、起動画面に戻ります。よろしいですか？')) return;
        clearSavedPrefs();
        await RecentStore.clear();   // 【追加 0.929】最近開いた成果品の履歴も消す
        (AppState as any).leaving = true;
        location.reload();
      });
    }
    pop.appendChild(r);   // 分類の見出しより後ろ (いつも下端) に置く
  },
  filterSettings(q: string) {   // 設定の項目を字で絞る
    const pop = pageEl('settings-pop');
    const v = normQuery(q);   // 【変更 0.1321】全角の「ＰＤＦ」「ｊｗｗ」でも当たるように (R2)
    pop.classList.toggle('set-searching', !!v);   // 【追加 0.979】探している間は「詳しい設定」も畳まない
    pop.querySelectorAll<HTMLElement>('.set-sec').forEach(sec => {
      let any = false;
      sec.querySelectorAll<HTMLElement>('.set-row').forEach(r => {
        const hit = !v || normQuery(String(r.textContent || '')).includes(v) || normQuery(String(sec.dataset.sec || '')).includes(v);
        r.hidden = !hit;
        if (hit) any = true;
      });
      sec.hidden = !any;
    });
  },
  // 【追加 0.802】設定の「画像の表示」に、形式ごとの判定の結果 (対応・非対応・未判定) を並べる
  renderImgProbe() {
    const list = document.getElementById('set-img-probe');
    if (!list) return;
    const box = document.getElementById('set-img-self') as HTMLInputElement | null;
    if (box) box.checked = ImgSelf.current;
    list.textContent = '';
    for (const s of NativeImg.summary()) {
      const line = document.createElement('div');
      line.className = 'set-img-probe-row';
      line.dataset.fmt = s.fmt;
      line.dataset.state = s.state;
      const way = !s.self ? 'ブラウザ (部品なし)' : ImgSelf.current ? '自前 (設定)' : s.state === '対応' ? 'ブラウザ' : s.state === '非対応' ? '自前' : '開いたときに判定';
      line.textContent = s.label + ': ' + s.state + ' → ' + way;
      if (s.why) line.title = s.why;
      list.appendChild(line);
    }
  },
  // 操作盤 (拡大縮小・合わせ方・PDF の表示方式・レイヤなど) のボタンを置き場に並べる
  arrangeToolbar() {
    const dock = pageEl('view-dock');
    const pop = pageEl('settings-pop');
    // ボタンの id から、それを含むツールバーの組
    const groupOf = (id: string) => { const el = document.getElementById(id); return el ? el.closest('.tb-group') : null; };
    // 右下の操作盤: サムネイルの列数 / 拡大縮小・合わせ方 / PDF の表示方式 / レイヤ
    const cols = groupOf('tb-cols-dec');
    const zoom = groupOf('tb-fit-both');
    const pdf = document.getElementById('tb-pdf-mode');
    const layerBtn = document.getElementById('layer-toggle-btn');
    const layer = document.createElement('div');
    layer.className = 'tb-group';
    layer.id = 'dock-layer';
    if (layerBtn) layer.appendChild(layerBtn);
    // 【追加 0.955】写真地図・シェープファイルの「地図」。開けるファイルのときだけ出す
    const geoBtn = document.getElementById('tb-geo-map');
    const geo = document.createElement('div');
    geo.className = 'tb-group';
    geo.id = 'dock-geo';
    geo.hidden = true;
    if (geoBtn) { geoBtn.hidden = false; geo.appendChild(geoBtn); }
    const pho = document.createElement('div');   // 【追加 0.1065】写真を並べる・明るさ (写真のときだけ出す)
    pho.className = 'tb-group';
    pho.id = 'dock-photo';
    pho.hidden = true;
    for (const id of ['tb-photo-pair', 'tb-photo-tone']) { const b = document.getElementById(id); if (b) { b.hidden = false; pho.appendChild(b); } }
    const ctb = document.getElementById('tb-cadtools');   // 【追加 0.1064】図面で測る・文字を探す (図面のときだけ出す)
    const cad = document.createElement('div');
    cad.className = 'tb-group';
    cad.id = 'dock-cad';
    cad.hidden = true;
    if (ctb) { ctb.hidden = false; cad.appendChild(ctb); }
    const cfb = document.getElementById('tb-cadframes');   // 【追加 0.1170】図枠 (見つかったときだけ出す。出す・隠すは CadTools.syncFrames)
    if (cfb) cad.appendChild(cfb);
    const cmb = document.getElementById('tb-cadmarks');   // 【追加 0.1233】JWW のマークジャンプ (記録があるときだけ出す。出す・隠すは CadTools.syncMarks)
    if (cmb) cad.appendChild(cmb);
    const j25 = document.getElementById('tb-jww25d');   // 【追加 0.4303】Jw_cad の 2.5D の立体 (出す・隠すは Jww25dView)
    if (j25) cad.appendChild(j25);
    const cdb = document.getElementById('tb-caddiff');   // 【追加 0.3345】図面の新旧を重ねて比べる (図面のときいつも出す)
    if (cdb) { cdb.hidden = false; cad.appendChild(cdb); }
    const s3 = document.getElementById('tb-shp-3d');   // 【追加 0.972】Z 付きの Shapefile の 3D (出す・隠すは ShpView)
    if (s3) geo.appendChild(s3);
    GeoOverlay.onChange = () => TouchUi.refresh();
    if (cols) { cols.id = 'dock-cols'; dock.appendChild(cols); }
    if (zoom) { zoom.id = 'dock-zoom'; dock.appendChild(zoom); }
    if (pdf) dock.appendChild(pdf);
    dock.appendChild(layer);
    dock.appendChild(cad);   // 【追加 0.1064】
    dock.appendChild(pho);   // 【追加 0.1065】
    dock.appendChild(geo);
    // 設定: 背景色 / ホイールの向き / ツールバーの大きさ / 共通キー優先
    const row = (label: string, node: Node | null, note?: string) => {
      if (!node) return;
      const r = document.createElement('div');
      r.className = 'set-row';
      const l = document.createElement('span');
      l.className = 'set-label';
      l.textContent = label;
      r.appendChild(l);
      const v = document.createElement('div');
      v.className = 'set-value';
      v.appendChild(node);
      if (note) { const n = document.createElement('span'); n.className = 'set-note'; n.textContent = note; v.appendChild(n); }
      r.appendChild(v);
      pop.appendChild(r);
    };
    row('右側の背景', groupOf('tb-bg-white'), '白・黒・システム。システムは Windows のダーク・ライトの設定に合わせます');
    const wheel = groupOf('tb-wheel-zoom-dir');
    row('ホイールの向き', wheel, 'ボタンを押すと、拡大と縮小の向きが入れ替わります');
    const size = document.querySelector('#statusbar .sb-size');
    if (size) {
      // 見出しの「ツールバー」は行の見出しと重なるので、選択欄だけを移す
      const sel = document.getElementById('sb-toolbar-size');
      size.remove();
      const g = document.createElement('div');
      g.className = 'tb-group';
      if (sel) { g.appendChild(sel); sel.setAttribute('aria-label', 'ボタンの大きさ'); }   // 【追加 0.1971】包んでいた <label> から出すので、名前を付ける
      row('ボタンの大きさ', g, '上のツールバーと右下の操作盤のボタンをまとめて変えます');
    }
    // 【追加 0.921】ファイルを開いたときの最初の倍率・合わせ方 (作者の依頼。既定は全体に合わせる)
    {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const sel = document.createElement('select');
      sel.id = InitialFit.selId;
      sel.setAttribute('aria-label', '最初の倍率');
      for (const [v, t] of INITIAL_FIT_CHOICES) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        sel.appendChild(o);
      }
      sel.value = InitialFit.current;
      sel.addEventListener('change', () => InitialFit.apply(sel.value));
      g.appendChild(sel);
      row('最初の倍率', g, 'ファイルを開いたときの倍率です (次に開いたファイルから)。写真・画像・TIFF・PDF・図面・Word などの用紙のある文書に効きます。' +
        '種類で選ぶ (既定) は、写真・画像・図面は全体、Word などの文書は幅、PDF は縦長のページ (A4 縦の文書など) は幅・横長のページ (図面) は全体で開きます。' +   // 【追加 0.978】
        '図面の 100% は全体で開きます。標準PDFは、ブラウザの PDF ビューワーに開き方を指定します (Edge は全体の指定を読まないので、1 ページ目の形に合わせて幅か高さに合わせます。Firefox はその指定の書き方で開きます)。表 (Excel・CSV)・テキスト・LandXML の図・地図・点群・IFC は対象外で、今までどおりに開きます。' +
        '前のファイルを引き継ぐは、前のファイルの合わせ方 (全体・幅・高さ) で開きます。手で拡大縮小していたときは、同じ種類のファイルなら同じ倍率、種類が違えば全体で開きます (開き直すと全体から)。' +
        '自動は 0.920 までと同じで、A4 縦などの文書の PDF は幅、Word などは 1 ページ全体、ほかは全体 (縦長の画面では PDF・TIFF は幅) で開きます');
    }
    // 【追加 0.549】画面の文字の大きさ
    {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const sel = document.createElement('select');
      sel.id = 'set-ui-text';
      sel.setAttribute('aria-label', '文字の大きさ');
      for (const [v, t] of [['small', '小'], ['mid', '中'], ['large', '大']]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        sel.appendChild(o);
      }
      sel.value = UiText.current;
      sel.addEventListener('change', () => UiText.apply(sel.value));
      g.appendChild(sel);
      row('文字の大きさ', g, 'ツリー・下の状態表示・属性・ヘルプ・ボタンをまとめて変えます。図面や文書の中身は変わりません');
    }
    // 【追加 0.914】ツリーの属性の吹き出し。【変更 0.915】右の一覧のサムネイルの吹き出しも同じ行に (別々に切り替える)
    {
      const g = document.createElement('div');
      g.className = 'tb-group set-tips';
      const box = (pref: TipPref, text: string) => {   // チェック欄を 1 つ作る
        const lab = document.createElement('label');
        const b = document.createElement('input');
        b.type = 'checkbox';
        b.id = pref.boxId;
        b.checked = pref.current;
        b.addEventListener('change', () => pref.apply(b.checked));
        lab.append(b, document.createTextNode(' ' + text));
        g.appendChild(lab);
      };
      box(TreeTip, 'ツリーの行');
      box(GalleryTip, '右の一覧のサムネイル');
      row('属性の吹き出し', g, 'ポインタを乗せたときに、そのファイル・フォルダの属性を吹き出しで出します。チェックを外した方は出しません。選んだファイルの属性は、オフでも属性の欄 (A キー) で見られます');
    }
    // 【追加 0.929】起動画面の「最近開いた成果品」。Edge・Chrome のみ (残せないブラウザーでは行を出さない)。既定はオン (作者の決定)
    if (RecentOpen.supported()) {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const lab = document.createElement('label');
      const b = document.createElement('input');
      b.type = 'checkbox';
      b.id = RecentPref.boxId;
      b.checked = RecentPref.current;
      b.addEventListener('change', () => RecentPref.apply(b.checked));
      lab.append(b, document.createTextNode(' 起動画面に、最近開いた成果品を 5 件まで出す'));
      g.appendChild(lab);
      row('開いた成果品の履歴', g, '開いたフォルダ・ZIP の場所と工事名を、このブラウザーに残します (中身の写しは残しません)。オフにすると、今までの履歴も消します。' +
        '共用のパソコンでは、オフにしておくと次の人に成果品の名前が見えません');
    }
    // 【追加 0.758】JWW の線の色
    {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const sel = document.createElement('select');
      sel.id = 'set-jww-color';
      sel.setAttribute('aria-label', 'JWW の線の色');
      for (const [v, t] of [['print', '印刷向け (黒・灰)'], ['screen', 'jw_cad の画面の色 (既定)']]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        sel.appendChild(o);
      }
      sel.value = JwwColor.current;
      sel.addEventListener('change', () => JwwColor.apply(sel.value));
      g.appendChild(sel);
      row('JWW の線の色', g, '印刷向けは線色 1〜7 を黒、8 を灰、9 を薄灰で描きます。jw_cad の画面の色 (既定) は、図面に保存された画面の色 (水色・緑・紫など) とソリッドの任意色で描きます。印刷にも効きます');
    }
    // 【追加 0.10742】図面の描き方
    {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const sel = document.createElement('select');
      sel.id = 'set-draw-engine';
      sel.setAttribute('aria-label', '図面の描き方');
      for (const [v, t] of [['auto', '自動 (既定)'], ['webgpu', 'GPU (WebGPU)'], ['webgl2', 'GPU (WebGL2)'], ['canvas', 'canvas (GPU を使わない)']]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        sel.appendChild(o);
      }
      sel.value = DrawEngine.current;
      sel.addEventListener('change', () => DrawEngine.apply(sel.value));
      g.appendChild(sel);
      row('図面の描き方', g, '自動 (既定) は、GPU で線・円・円弧・折れ線・塗りを描き、拡大や移動を速くします (WebGPU が使えればそれで、使えなければ WebGL2、どちらも使えなければ canvas)。表示が崩れる・かえって遅いときは WebGL2 か canvas を選んでください');
    }
    // 【追加 0.3405】JWW の埋め込み文字
    {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const lab = document.createElement('label');
      const b = document.createElement('input');
      b.type = 'checkbox';
      b.id = JwwEmbed.boxId;
      b.checked = JwwEmbed.current;
      b.addEventListener('change', () => {
        JwwEmbed.apply(b.checked);
        if (window.currentCadRenderer) window.currentCadRenderer.draw();
      });
      lab.append(b, document.createTextNode(' ファイル名・日付・縮尺などの埋め込み文字を置き換えて描く'));
      g.appendChild(lab);
      row('JWW の埋め込み文字', g, 'Jw_cad の図面枠などにある %f (ファイル名)・$J (今日の日付)・=f (保存した日)・%SS (縮尺) などを、値に置き換えて描きます。' +
        '画面にも印刷にも効きます。既定はオフで、Jw_cad の既定と同じに書いたまま描きます');
    }
    // 【追加 0.802】画像の表示 (ブラウザ優先・常に自前) と、形式ごとの判定の結果
    {
      const g = document.createElement('div');
      g.className = 'tb-group set-img';
      const lab = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = 'set-img-self';
      box.checked = ImgSelf.current;
      box.addEventListener('change', () => { ImgSelf.apply(box.checked); TouchUi.renderImgProbe(); });   // 【修正 0.886】形式ごとの経路の行もすぐ書き直す (0.802 の追加レビューの 0802-03)
      lab.append(box, document.createTextNode(' 画像は常に自前で表示する'));
      const list = document.createElement('div');
      list.id = 'set-img-probe';
      list.className = 'set-img-probe';
      const check = document.createElement('button');
      check.type = 'button';
      check.className = 'tb-btn';
      check.id = 'set-img-probe-run';
      check.textContent = 'このブラウザの対応を確かめる';
      check.addEventListener('click', () => { void NativeImg.probeAll().then(() => TouchUi.renderImgProbe()); });
      g.append(lab, list, check);
      row('画像の表示', g, 'オフ (既定) では、JPEG XL・JPEG XR・JPEG 2000・TIFF のうち、このブラウザが表示できる形式はブラウザに任せ、' +
        'できない形式は Qolédé の中の部品で表示します (多ページ・大きな TIFF はいつも部品で)。オンにすると、いつも部品で表示します (次に開いた画像から)。' +
        'HEIC・AVIF は部品が無いので、いつもブラウザで表示します');
      TouchUi.renderImgProbe();
    }
    const keyBox = document.getElementById('pdf-key-priority');
    const keyLabel = keyBox ? keyBox.closest('label') : null;
    if (keyLabel) {
      const g = document.createElement('div');
      g.className = 'tb-group';
      g.appendChild(keyLabel);
      row('標準PDF', g, 'ON にすると、標準PDFの表示をクリックしたあとも ← → などのキーでファイルを送れます。PDF の中の検索・文字の選択を使うときは OFF にしてください');
    }
    // 【追加 0.918】標準PDF (ブラウザ内蔵の PDF ビューワー) のツールバー。既定は出さない (書き込みのボタンを出さないため。作者の依頼)
    {
      const g = document.createElement('div');
      g.className = 'tb-group';
      const lab = document.createElement('label');
      const b = document.createElement('input');
      b.type = 'checkbox';
      b.id = NativePdfBar.boxId;
      b.checked = NativePdfBar.current;
      b.addEventListener('change', () => NativePdfBar.apply(b.checked));
      lab.append(b, document.createTextNode(' ツールバーを出す'));
      g.appendChild(lab);
      row('標準PDFのツールバー', g, 'オフ (既定) では、標準PDFのツールバーを隠します。Qolédé はファイルの写しを表示しているので、手書きや強調表示などを書き込んでも元のファイルは変わりません。' +
        'そのため書き込みのボタンを出さないようにしています。ツールバーごと隠れるので、倍率・ページ番号・保存・印刷のボタンも出ません (Ctrl+ホイールの拡大、Ctrl+F の検索は使えます)。' +
        'ブラウザによっては、右クリックなどから書き込めることがあります。オンにすると、ブラウザのツールバーをそのまま出します');
    }
    // 空になったツールバーの区切りを消す
    document.querySelectorAll('#toolbar > .tb-group').forEach(g => { if (!g.children.length) g.remove(); });
    const btn = pageEl('tb-settings');
    const close = () => { hidePop(pop); btn.classList.remove('active'); btn.setAttribute('aria-expanded', 'false'); };   // 開いた欄を閉じる
    initPop(pop, btn, close);   // 【追加 0.1244】ブラウザのポップオーバーに (外を押す・Esc で閉じるのはブラウザ)
    // 【追加 0.204】右上の × でも閉じる
    const x = document.getElementById('settings-close');
    if (x) x.addEventListener('click', () => { close(); btn.focus(); });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = pop.hidden;
      if (open) TouchUi.tagSettings();   // 【追加 0.556】
      if (open) TouchUi.renderImgProbe();   // 【追加 0.802】開くたびに、その時点までの判定の結果を出す
      if (open) showPop(pop, btn); else hidePop(pop);   // 【変更 0.1244】popover
      if (open) anchorPop(pop, btn);   // 【追加 0.996】押した ⚙ のすぐ下に出す (作者の依頼。0.995 までは窓の右上に出た)
      btn.classList.toggle('active', !!open);   // 【変更 0.301】型の検査のため (hidden は真偽のほか 'until-found' もとりうる)
      btn.setAttribute('aria-expanded', String(open));
      // 【追加 0.903】開いたらフォーカスを欄の「×」へ移す (0.877 のレビューの K9)。0.902 までは ⚙ に残り、欄の最初の部品へは
      // 「？」とパンくずを通って Tab 4 回以上かかった。検索の欄へは移さない (指の画面でキーボードが出るため)
      if (open && x) x.focus();
    });
    // 【追加 0.903】欄の中で押した送りのキー (← → ・Space・Backspace・Home・PageUp/Down) を裏のビューワへ渡さない。Tab で欄の外へ
    // 出たら閉じる (「…」のメニューと同じ)。0.902 までは欄を開いたまま裏のファイルが変わり、Tab は裏のツリーの操作へ出た (K9)
    holdNavKeys(pop);
    pop.addEventListener('focusout', e => {
      if (!pop.hidden && e.relatedTarget && !pop.contains(e.relatedTarget as Node) && e.relatedTarget !== btn) close();
    });
    // 【変更 0.1244】外を押したとき・Esc で閉じる処理 (document の pointerdown・keydown) はブラウザのポップオーバーに任せた。
    // Esc ではブラウザが開く前のフォーカス (⚙) へ戻す。欄は最前面に出るので、全面の窓の下に隠れること (0.902 の U10) は無い
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.202】右下の操作盤に足すもの (UI改善提案_0199 の 5.2・5.3・6.1・10)
  //   ・ファイルの位置「ファイル 12 / 84」と前 / 次
  //   ・今の合わせ方と倍率「全体 · 83%」。押すと合わせ方と倍率を選べる
  //   ・サムネイルの列数のボタンを「小さく / 大きく」に (＋で小さくなるのが分かりにくかった)
  //   ・PDF の表示方式のボタンに目的を書く
  // あわせて ⚙ の設定に「ファイルを送る範囲」を足し、ツールバーに「開く」を置く。
  initExtras() {
    const dock = pageEl('view-dock');
    // ファイルの位置と前 / 次
    const fg = document.createElement('div');
    fg.className = 'tb-group';
    fg.id = 'dock-file';
    fg.innerHTML = '<button class="tb-btn" id="dock-prev" title="同じ一覧の前のファイル (←)">◀</button>' +
      '<span id="dock-filepos" class="dock-label"></span>' +
      '<button class="tb-btn" id="dock-next" title="同じ一覧の次のファイル (→)">▶</button>';
    dock.insertBefore(fg, dock.firstChild);
    pageEl('dock-prev').addEventListener('click', () => navPrev());
    pageEl('dock-next').addEventListener('click', () => navNext());
    // 合わせ方と倍率
    const out = document.getElementById('tb-zoom-out');
    if (out) {
      const rb = document.createElement('button');
      rb.className = 'tb-btn';
      rb.id = 'zoom-readout';
      rb.title = '今の合わせ方と倍率。押すと合わせ方と倍率を選べます (0 で全体に合わせる)';
      rb.setAttribute('aria-haspopup', 'menu');
      rb.setAttribute('aria-expanded', 'false');
      out.after(rb);
      const menu = document.createElement('div');
      menu.id = 'zoom-menu';
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      // 【変更 0.206】操作盤の ⛶ ⇔ ⇕ 1:1 を隠し、このメニューにまとめた (UI改善提案_0204 の 4.3)
      // 【変更 0.211】表示の種類に合う項目だけを出す (UI洗練化提案_0209 の 5)。文字のファイルは
      // 文字の大きさを選ぶ (0.206 で 1:1 を隠したため、標準の大きさへ戻す手段が無くなっていた)。
      const items = [['both', '全体に合わせる'], ['width', '幅に合わせる'], ['height', '高さに合わせる'],
        ['1', '100% (等倍)'], null, [0.5, '50%'], [2, '200%'], [4, '400%'],
        ['tstd', '標準の大きさ (15px)'], null, ['t12', '12px'], ['t18', '18px'], ['t24', '24px'],
        null, ['rl', '左へ 90° 回す'], ['rr', '右へ 90° 回す']];   // 【追加 0.213】操作盤に収まらないときだけ出す
      menu.innerHTML = items.map(it => it ? '<button type="button" role="menuitem" data-v="' + it[0] + '">' + it[1] + '</button>'
        : '<div class="zm-sep" role="separator"></div>').join('');
      // 使えない合わせ方は薄くする (元のボタンが無効なとき)
      const src: Record<string, string> = { both: 'tb-fit-both', width: 'tb-fit-width', height: 'tb-fit-height', '1': 'tb-zoom-100' };
      document.body.appendChild(menu);
      const close = () => { menu.hidden = true; rb.setAttribute('aria-expanded', 'false'); };   // メニューを閉じる
      TouchUi.closeZoomMenu = close;
      TouchUi.bindMenuKeys(menu, rb, close);
      let anchorRect: DOMRect | null = null;
      const position = () => {   // メニューをボタンの近くに置く
        const r = rb.getBoundingClientRect(), margin = 8, gap = 6;
        anchorRect = r;
        const vv = window.visualViewport;
        const left = vv ? vv.offsetLeft : 0, top = vv ? vv.offsetTop : 0;
        const width = vv ? vv.width : innerWidth, height = vv ? vv.height : innerHeight;
        menu.style.maxHeight = 'none'; menu.style.maxWidth = Math.max(0, width - margin * 2) + 'px';
        const h = menu.getBoundingClientRect().height;
        const above = Math.max(0, r.top - top - margin - gap);
        const below = Math.max(0, top + height - r.bottom - margin - gap);
        const up = h <= above || (h > below && above >= below);
        menu.style.maxHeight = (up ? above : below) + 'px';
        const box = menu.getBoundingClientRect();
        menu.style.left = Math.max(left + margin, Math.min(r.right - box.width, left + width - margin - box.width)) + 'px';
        menu.style.top = (up ? Math.max(top + margin, r.top - gap - box.height) : r.bottom + gap) + 'px';
      };
      window.addEventListener('resize', close);
      window.visualViewport?.addEventListener('resize', close);
      window.visualViewport?.addEventListener('scroll', close);
      document.addEventListener('scroll', e => {
        if (menu.hidden || menu.contains((e.target as HTMLElement)) || !anchorRect) return;
        const r = rb.getBoundingClientRect();
        // 入口を表示するためのスクロール通知が遅れて届く場合は閉じない。
        if (Math.abs(r.x - anchorRect.x) > 0.5 || Math.abs(r.y - anchorRect.y) > 0.5) close();
      }, true);
      rb.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.hidden) {
          TouchUi.closeMoreMenu?.();
          const z: any = TouchUi.zoomState() || {};
          const text = !!z.textPx, cad = !!z.rel;
          menu.querySelectorAll('button[data-v]').forEach((b: any) => {
            const v = b.getAttribute('data-v');
            const tv = v.startsWith('t');
            const o: any = document.getElementById(src[v] || '');
            b.hidden = text ? !tv : (tv || (cad && v === '1'));
            if (v === 'rl' || v === 'rr') b.hidden = !(dock.classList.contains('rot-in-menu') && ViewCmd.rotation() !== null);
            b.disabled = !!(o && o.disabled);
            if (!tv && !Number.isNaN(Number(v)) && v !== '1') b.textContent = (cad ? '全体の ' : '') + Math.round(Number(v) * 100) + '%';
          });
          // 区切りは、前後に見える項目があるときだけ
          menu.querySelectorAll('.zm-sep').forEach((sp: any) => {
            const vis = (el: any) => { while (el && (el.hidden || el.classList.contains('zm-sep'))) el = el.nextElementSibling; return el; };   // 隠れていない次の要素
            const prevVis = (() => { let el: any = sp.previousElementSibling; while (el && el.hidden) el = el.previousElementSibling; return el && !el.classList.contains('zm-sep'); })();   // 隠れていない前の要素 (区切りなら無し)
            const nx = vis(sp.nextElementSibling);
            sp.hidden = !(prevVis && nx && !nx.classList.contains('zm-sep'));
          });
        }
        menu.hidden = !menu.hidden;
        rb.setAttribute('aria-expanded', String(!menu.hidden));
        if (!menu.hidden) { position(); menu.querySelector<HTMLButtonElement>('button:not([hidden]):not(:disabled)')?.focus(); }
      });
      menu.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
        if (!b || b.disabled) return;
        const v = b.getAttribute('data-v');
        if (v === 'rl' || v === 'rr') ViewCmd.rotate(v === 'rl' ? -90 : 90);   // 【追加 0.213】
        else if (v === 'both' || v === 'width' || v === 'height') ViewCmd.fit(v);
        else if (v === 'tstd') TextView.actual();
        else if (v && v.startsWith('t')) { TextView.size = Number(v.slice(1)); TextView.save(); TextView.applyStyle(); }
        else {
          const z = TouchUi.zoomState();
          if (z && z.scale > 0) ViewCmd.zoom(Number(v) / z.scale);
        }
        close();
        if (TouchUi.visibleControl(rb)) rb.focus();
        TouchUi.updateReadout();
      });
      document.addEventListener('pointerdown', (e) => {
        if (!menu.hidden && !(e.target as HTMLElement).closest('#zoom-menu') && !(e.target as HTMLElement).closest('#zoom-readout')) close();
      });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden && !coveredByOverlay()) { close(); rb.focus(); e.preventDefault(); e.stopPropagation(); } }, true);   // 【修正 0.902】全面の窓の下に隠れているときは取らない (U10)
      // 倍率はホイール・指・キーなど色々な所で変わるので、見えている間だけ少しずつ見直す
      // 【変更 0.942】成果品を開く前 (起動画面) は見直さない (Q39-04。見直す倍率・回転が無い)
      setInterval(() => { if (!document.hidden && AppState.files.length) { TouchUi.updateReadout(); TouchUi.updateRot(); } }, 250);
    }
    // サムネイルの大きさ: 「小さく」(列を増やす) を左、「大きく」(列を減らす) を右に
    const dec = document.getElementById('tb-cols-dec'), inc = document.getElementById('tb-cols-inc');
    if (dec && inc) {
      inc.textContent = '小さく';
      inc.title = 'サムネイルを小さくする (1 行に並ぶ枚数が増える)';
      dec.textContent = '大きく';
      dec.title = 'サムネイルを大きくする (1 行に並ぶ枚数が減る)';
      const g = dec.parentElement;
      if (g) {
        g.insertBefore(inc, g.firstChild);
        g.appendChild(dec);
        g.title = 'サムネイルの大きさ';
      }
    }
    // PDF の表示方式に目的を書く
    const pj = document.getElementById('tb-pdf-js'), pn = document.getElementById('tb-pdf-native');
    // 【変更 0.206】括弧の部分は指の画面では隠す (操作盤を 1 段に収めるため。titleに全文がある)
    if (pj) pj.innerHTML = '見る<span class="pdf-eng">(PDFium)</span>';
    if (pn) pn.innerHTML = '検索・印刷<span class="pdf-eng">(標準)</span>';
    // ⚙ の設定: ファイルを送る範囲
    const pop = document.getElementById('settings-pop');
    if (pop) {
      const r = document.createElement('div');
      r.className = 'set-row';
      r.innerHTML = '<span class="set-label">ファイルを送る範囲</span><div class="set-value">' +
        '<label><input type="radio" name="nav-scope" value="folder"> 同じフォルダ (分類表示では同じ分類) のファイルだけ</label>' +
        '<label><input type="radio" name="nav-scope" value="tree"> ツリーの順 (フォルダにも止まる)</label>' +
        // 【追加 0.461】フォルダの行を飛ばし、隣のフォルダへ続けて進む (操作性の改善案_0418 の 1-I)
        '<label><input type="radio" name="nav-scope" value="files"> ツリーの順でファイルだけ (フォルダには止まらない)</label>' +
        '<span class="set-note">← → ・◀ ▶ ・左右のスワイプで移る範囲です。「同じフォルダのファイルだけ」では、フォルダの最後で止まります。' +
        '「ツリーの順」の 2 つは、どちらもツリーのすべての行を上から順に (閉じたフォルダの中にも入って) たどり、違いはフォルダの行 (一覧の画面) に止まるかどうかだけです</span></div>';
      const first = pop.querySelector('.set-row');
      pop.insertBefore(r, first || null);
      r.querySelectorAll('input[name="nav-scope"]').forEach((x: any) => {
        x.checked = x.value === NavScope.mode;
        x.addEventListener('change', () => { if (x.checked) NavScope.set(x.value); });
      });
      // 【追加 0.464】← → ・Space を押しっぱなしにしたときの送り方 (NavHold)
      const h = document.createElement('div');
      h.className = 'set-row';
      h.innerHTML = '<span class="set-label">押しっぱなしの送り方</span><div class="set-value">' +
        '<label title="途中は選択と位置だけを動かし、止めたファイルを開く (写真は 0.4 秒ごとに 1 枚見せる)。既定"><input type="radio" name="hold-mode" value="skip"> 止まったところだけ表示 (速い・既定)</label>' +
        '<label title="1 つずつ描き終えてから次へ進む。重いファイルではゆっくりになる"><input type="radio" name="hold-mode" value="show"> 1 つずつ表示しながら送る</label>' +
        '<span class="set-note">← → ・Space を押し続けたときの動きです。既定の「止まったところだけ表示」では途中を飛ばし、止めたファイルを開きます (写真は 0.4 秒ごとに 1 枚見せる)。「表示しながら送る」では、前のファイルを描き終えてから次へ進みます (描いている間のキーの繰り返しは溜めません)。1 回ずつ押したときは、どちらも同じです</span></div>';
      r.after(h);
      h.querySelectorAll('input[name="hold-mode"]').forEach((x: any) => {
        x.checked = x.value === NavHold.mode;
        x.addEventListener('change', () => { if (x.checked) NavHold.set(x.value); });
      });
    }
    // 開く: 別の成果品フォルダを開くため、起動画面に戻る
    const ob = document.getElementById('tb-open');
    if (ob) ob.addEventListener('click', () => {
      if (window.confirm('別の電子成果品(電子納品物)フォルダを開くため、起動画面に戻ります。よろしいですか？')) { (AppState as any).leaving = true; location.reload(); }
    });
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.206】UI改善提案_0204 の第 1 段 (作者が「第1段まで」を選んだ)
  //   ・⚙ 設定と印刷のパネルを、ツールバーの実際の下端の下に出す (--tb-bottom)。
  //     指の画面でツールバーが 2 段になると、設定が 2 段目に重なっていた。
  //   ・指で操作する画面では、使う頻度の低いボタン (ルート・属性・信憑性確認・全画面・印刷・?) を
  //     「…」の「その他」メニューへ移し、ツールバーを 1 段に収める。幅 900px 以下では
  //     分類 / フォルダもここへ。元のボタンは隠すだけで、メニューは元のボタンを押す。
  //     マウスの画面は今の並びのまま (CSS の pointer: coarse のときだけ)。
  initPhase1() {
    const root = document.documentElement;
    const tb = pageEl('toolbar');
    const setBottom = () => {   // 道具の並びの下の端を CSS に伝える
      const r = tb.getBoundingClientRect();
      if (r.height > 0) root.style.setProperty('--tb-bottom', Math.round(r.bottom) + 'px');
    };
    if (window.ResizeObserver) new ResizeObserver(setBottom).observe(tb);
    window.addEventListener('resize', setBottom);
    setBottom();
    // 「その他」
    const set = document.getElementById('tb-settings');
    if (!set) return;
    const more = document.createElement('button');
    more.className = 'tb-btn';
    more.id = 'tb-more';
    more.textContent = '…';
    more.title = 'その他の操作';
    more.setAttribute('aria-label', 'その他の操作');
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', 'more-pop');
    // 【変更 0.982】ツールバーの右端に 【変更 0.996】「？」の左に (作者の依頼。右端はヘルプ)
    const helpBtn = document.getElementById('tb-help');
    if (helpBtn) helpBtn.before(more); else set.after(more);
    const pop = document.createElement('div');
    pop.id = 'more-pop';
    pop.setAttribute('role', 'menu');
    pop.hidden = true;   // 【0.1244】popover は下の initPop で付ける
    // 【変更 0.211】見出しでまとめた (UI洗練化提案_0209 の 3)
    const items = ['表示', ['tb-mode-group', '分類で表示', 'mode'], ['tb-mode-folder', 'フォルダで表示', 'mode'],
      ['fullscreen-btn', '全画面', 'fs'], ['tb-second', '別の窓に出す'], ['tb-side-pin', '左に残す', 'toggle'], '場所', ['tb-search-entry', '名前・項目で検索'], ['tb-fts', '本文で探す'], ['tb-root', 'ルートフォルダへ'], ['tb-up', '1 つ上のフォルダへ'],
      ['btn-back', '閲覧履歴を戻る'], ['btn-forward', '閲覧履歴を進む'],
      '確認・出力', ['attr-toggle-btn', '属性', 'toggle'], ['tb-auth', '信憑性確認'], ['tb-inspect', '検査の印'], ['tb-dmap', '成果品の地図'], ['tb-compare', '別の納品と比べる'], ['tb-print', '印刷'],
      // 【追加 0.902】下の状態表示の「読み取り結果」「形式」が画面の外へ切れているときの入口 (0.877 のレビューの U3)
      ['sb-readlog', '読み取り結果', 'sb'], ['sb-formats', '形式の一覧', 'sb'], ['sb-spec', '簡易整合確認', 'sb'],
      'アプリ', ['tb-open', '別の成果品を開く'], ['tb-help', '操作のヘルプ']];
    pop.innerHTML = items.map(it => typeof it === 'string'
      ? '<div class="mp-head" role="presentation">' + it + '</div>'
      // 【変更 0.952】入・切のある項目は menuitemcheckbox と aria-checked (menuitem の aria-pressed は読み上げで使われない)
      : '<button type="button" role="' + (['mode', 'toggle', 'fs'].includes(it[2] || '') ? 'menuitemcheckbox' : 'menuitem') + '" data-for="' + it[0] + '" data-kind="' + (it[2] || '') + '">' + it[1] + '</button>').join('');
    document.body.appendChild(pop);
    // ツールバーから全部「その他」へ移るまとまりは、区切りごと隠す
    const moved = new Set(['tb-root', 'attr-toggle-btn', 'tb-auth', 'fullscreen-btn', 'tb-print', 'tb-help']);
    document.querySelectorAll('#toolbar > .tb-group').forEach(g => {
      const kids = Array.from(g.children);
      if (kids.length && kids.every(k => moved.has(k.id))) g.classList.add('more-only');
    });
    // 【追加 0.982】ツールバーを 13 個から 8 個ほどに減らす (UIUX改良案 10)。どの画面でも、別の成果品を開く・ルート・上へ・
    //   履歴を進む・名前で検索・全画面は「…」へ移す (働き・キーはそのまま。上へ・ルートはパンくずと「一覧へ」、進むは Alt+→ と
    //   マウスの進むボタン、名前で検索は / キーと左の欄の検索欄でもできる)
    // 【変更 0.996】名前で検索のほかは、窓の幅に収まらないときだけ移す (initPhase2 の fit が TouchUi.FOLDED から順に移す)
    TouchUi.FOLDED_ALWAYS.forEach(id => { const el = document.getElementById(id); if (el) el.classList.add('tb-folded'); });
    TouchUi.markFoldedGroups();
    // 「その他」の窓を閉じる
    const close = () => { hidePop(pop); more.classList.remove('active'); more.setAttribute('aria-expanded', 'false'); };
    initPop(pop, more, close);   // 【追加 0.1244】ブラウザのポップオーバーに
    TouchUi.closeMoreMenu = close;
    TouchUi.bindMenuKeys(pop, more, close);
    // 【追加 0.996】中に出す項目があるかを数える (無ければ「…」を隠す。fit が呼ぶ)
    TouchUi.refreshMore = () => {
      pop.querySelectorAll('button[data-for]').forEach((b: any) => {
        const o: any = document.getElementById(b.getAttribute('data-for'));
        if (!o || o.hidden) { b.hidden = true; return; }   // 【変更 0.548】文脈で隠した操作は「その他」にも出さない
        // 【追加 0.902】状態表示のボタンは、全体が見えていないとき (狭い画面で右へ切れる) だけ出す
        if (b.getAttribute('data-kind') === 'sb') { b.hidden = !TouchUi.clippedInStatusbar(o); b.disabled = false; return; }
        b.hidden = TouchUi.visibleControl(o);
        // 【追加 0.1048】「名前で検索」は、左の欄の検索欄が見えているあいだは出さない (同じ働き。それだけだと「…」の中が名前で検索だけになった。#17)
        if (o.id === 'tb-search-entry') { const si = document.getElementById('tb-search'); if (si && TouchUi.visibleControl(si)) b.hidden = true; }
        b.disabled = !!o.disabled;
        const k = b.getAttribute('data-kind');
        if (k === 'mode' || k === 'toggle') b.setAttribute('aria-checked', String(o.classList.contains('active')));
        else if (k === 'fs') b.setAttribute('aria-checked', String(!!document.fullscreenElement));
      });
      pop.querySelectorAll('.mp-head').forEach((head: any) => {
        let next: any = head.nextElementSibling, any = false;
        while (next && !next.classList.contains('mp-head')) { if (!next.hidden) any = true; next = next.nextElementSibling; }
        head.hidden = !any;
      });
      return pop.querySelectorAll('button[data-for]:not([hidden])').length;
    };
    const open = () => {   // 「その他」を開く
      TouchUi.closeZoomMenu?.();
      TouchUi.refreshMore?.();
      showPop(pop, more);   // 【変更 0.1244】popover
      anchorPop(pop, more);   // 【追加 0.996】押した「…」のすぐ下に出す (作者の依頼。0.995 までは窓の右上に出た)
      more.classList.add('active');
      more.setAttribute('aria-expanded', 'true');
      const first: any = pop.querySelector('button:not([hidden]):not(:disabled)');
      if (first) first.focus();
    };
    more.addEventListener('click', (e) => { e.stopPropagation(); if (pop.hidden) open(); else close(); });
    pop.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-for]');
      if (!b || b.disabled) return;
      close();
      more.focus();
      const o = document.getElementById(b.getAttribute('data-for') || '');
      if (o) o.click();
    });
    // 【変更 0.1244】外を押したとき・Esc で閉じるのはブラウザのポップオーバー (欄の中の Esc は bindMenuKeys が閉じて「…」へ戻す)
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.210】見た目の洗練 (UIの洗練化_0209)。CSS は [CSS] 10。
  //   ・ヘルプの中身を .help-body に包み、見出しと × を残して中だけを送る
  //   ・⚙ を線画のアイコンに
  //   ・操作盤の高さを --dock-h に入れ、ページ送り・文字の切替をその真上に置く
  initPolish() {
    const card = document.querySelector('#overlay-help .help-card');
    if (card && !card.querySelector('.help-body')) {
      const body = document.createElement('div');
      body.className = 'help-body';
      body.tabIndex = 0;   // 【追加 0.903】中身を Tab で止まれるようにし、↑↓・PageUp/Down で送れるようにする (0.877 のレビューの K2)
      Array.from(card.children).forEach(el => {
        if (el.tagName !== 'H2' && !el.classList.contains('help-close')) body.appendChild(el);
      });
      card.appendChild(body);
    }
    const set = document.getElementById('tb-settings');
    if (set) { set.innerHTML = Icons.html('gear'); set.setAttribute('aria-label', '設定'); }
    const dock = document.getElementById('view-dock');
    if (dock && window.ResizeObserver) {
      const root = document.documentElement;
      new ResizeObserver(() => {
        const h = dock.hidden ? 0 : Math.round(dock.getBoundingClientRect().height);
        if (h > 0) root.style.setProperty('--dock-h', h + 'px');
      }).observe(dock);
      // 【追加 0.902】内容の下端に重なっている操作盤・帯の高さ (--cover-h)。大きさが変わるたびに測り直す (U4)
      const cover = new ResizeObserver(() => TouchUi.updateCover());
      for (const id of ['view-dock', 'page-bar', 'text-tools', 'content-pane']) { const el = document.getElementById(id); if (el) cover.observe(el); }
    }
  },
  // 【追加 0.902】内容 (#content-pane) の下端から、重なっている操作盤・ページ送り・文字の帯のいちばん上までの高さを --cover-h に入れる。
  // 文字・表・木の下の余白に使う (30-viewers.css)。操作盤を内容の外に置いているときは 0 (0.877 のレビューの U4)
  // 【変更 0.927】操作盤を上に置いたときは、上端から重なっている分を --cover-top に入れる (文字・Markdown の上の余白に使う)
  updateCover() {
    const pane = document.getElementById('content-pane');
    if (!pane) return;
    const pr = pane.getBoundingClientRect();
    let h = 0, t = 0;
    for (const id of ['view-dock', 'page-bar', 'text-tools']) {
      const el = document.getElementById(id);
      if (!el || !pane.contains(el) || !el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (!(r.height > 0)) continue;
      if (el.dataset.place && el.dataset.place[0] === 't') t = Math.max(t, r.bottom - pr.top);
      else h = Math.max(h, pr.bottom - r.top);
    }
    const root = document.documentElement.style;
    root.setProperty('--cover-h', Math.max(0, Math.round(h)) + 'px');
    root.setProperty('--cover-top', Math.max(0, Math.round(t)) + 'px');
  },
  // 今の表示の倍率。{ scale: 1 = 100%, mode: 'both'|'width'|'height'|null }。出せないときは null。
  zoomState(): { scale: number; mode: string | null; rel?: boolean; textPx?: number } | null {   // 【0.337】型
    const s = PdfPane.session;
    if (s?.pdf) return { scale: s.scale, mode: s.fitMode || null };
    const kind = currentViewKind();
    if (kind === 'image') {
      const r = ImageView.renderedSize(), el = ImageView.el;
      const nw = el ? el.naturalWidth : 0;
      if (!nw || !r.w) return null;
      const st = AppState.imgState, k = r.w / nw;
      const near = (a: number, b: number) => Math.abs(a - b) < 0.005 * Math.max(1, b);   // ほぼ等しい倍率か
      let mode = null;
      // 【修正 0.924】幅・高さに合わせていて (imgState.fit)、その倍率のままなら、その合わせ方を先に出す。0.923 までは全体の倍率と
      // 同じになる縦横比のとき (幅に合わせた横長の写真など) に「全体」と出し、前のファイルを引き継ぐときに次の写真が全体で開いた (0.921 のレビューの 921-01)
      const f = (st as any).fit;
      if ((f === 'width' || f === 'height') && near(st.scale, ImageView.fitScale(f))) mode = f;
      // 【変更 0.213】回しているときも、回したあとの見た目で合わせ方を判定する
      else if (near(st.scale, ImageView.fitScale('both'))) mode = 'both';
      else if (near(st.scale, ImageView.fitScale('width'))) mode = 'width';
      else if (near(st.scale, ImageView.fitScale('height'))) mode = 'height';
      return { scale: k * st.scale, mode };
    }
    if (kind === 'cad') {
      const r = window.currentCadRenderer;
      if (!r || !r.doc || !r.view) return null;
      // 【変更 0.921】幅・高さに合わせて開いた図面もその合わせ方を出す (_isFitted は最後に合わせた方で比べる)
      // 【修正 0.924】幅・高さに合わせたままなら、全体と同じ倍率でも幅・高さを先に出す (921-01。0.923 までは全体と出た)
      let mode: string | null = r.fitMode && r.fitMode !== 'both' && r._isFitted && r._isFitted(r._vsize()) ? r.fitMode : null;
      if (!mode && r.fitScale && Math.abs(r.view.scale / r.fitScale - 1) < 0.01) mode = 'both';
      // 【変更 0.211】図面の倍率は「全体に合わせた大きさ」を 100% として出す (画面の画素あたりの
      // 図面の単位では、人が読んで意味の分かる数にならなかった)。UI洗練化提案_0209 の 5
      if (r.fitScale > 0) return { scale: r.view.scale / r.fitScale, mode, rel: true };
      return { scale: r.view.scale, mode };
    }
    // 【追加 0.211】文字のファイル: 表 (CSV) は Excel と同じ倍率、文字は文字の大きさ (px)
    if (kind === 'text' && TextView.mode !== 'table') {
      return { scale: TextView.size / 15, mode: null, textPx: TextView.size };
    }
    if (kind === 'office' || kind === 'text') {
      const lib = OfficeView.lib;
      let z = null;
      if (lib) { try { z = lib.viewer.getScale(); } catch (e) { ignored('拡大率を読めなければ表示を更新しないだけ', e); } } else if (OfficeView.content) z = OfficeView.zoom;
      return (typeof z === 'number' && z > 0) ? { scale: z, mode: kind === 'office' ? OfficeView.fitMode : null } : null;   // 【変更 0.921】合わせ方も
    }
    return null;
  },
  // 拡大率の表示を今の倍率にする
  updateReadout() {
    const rb = document.getElementById('zoom-readout');
    if (!rb) return;
    const g = document.getElementById('dock-zoom');
    if (g?.hidden) return;
    const z = TouchUi.zoomState();
    let t = '';
    if (z) {
      const p = z.scale * 100;
      const pct = (p < 10 ? p.toFixed(1) : String(Math.round(p))) + '%';
      const name = ({ both: '全体', width: '幅', height: '高さ' } as Record<string, string>)[z.mode!];
      if (z.textPx) t = '文字 ' + z.textPx + 'px';            // 【追加 0.211】
      else if (z.rel) t = z.mode === 'both' ? '全体' : name ? name + ' · 全体の ' + pct : '全体の ' + pct;   // 【追加 0.211】図面 【変更 0.921】幅・高さ
      else t = name ? name + ' · ' + pct : pct;
    }
    if (rb.hidden !== !t) rb.hidden = !t;   // 【変更 0.8421】同じ値を入れ直さない (隠れたままの間も 0.25 秒ごとに属性を書き、変わりを見る側を起こしていた)
    if (t) t += ' ▾';
    if (rb.textContent !== t) rb.textContent = t;
  },
  // 【追加 0.213】表示の回転のボタン (操作盤の倍率の右)。写真・画像・図面・PDF (PDFium) のときだけ出す。
  // 【変更 0.2221】Word・Excel・文字・EPUB・動画・標準PDF などの 2D の表示でも出す (ViewCmd.rotation が null でないとき。3D・地図・一覧・音声では出さない)
  // 狭い画面で操作盤が 2 段に折り返すときは、ボタンを隠して倍率のメニューの中に出す (rot-in-menu)。
  initRotate() {
    const dock = document.getElementById('view-dock');
    if (!dock) return;
    const g = document.createElement('div');
    g.className = 'tb-group';
    g.id = 'dock-rot';
    g.hidden = true;
    g.innerHTML = '<button type="button" class="tb-btn" id="dock-rotl" title="左へ 90 度回す (Shift+R)">' + Icons.html('rotl', '左へ回す') + '</button>' +
      '<span class="dock-label" id="dock-rotdeg" hidden></span>' +
      '<button type="button" class="tb-btn" id="dock-rotr" title="右へ 90 度回す (R)">' + Icons.html('rotr', '右へ回す') + '</button>';
    const zoom = document.getElementById('dock-zoom');
    if (zoom && zoom.parentNode === dock) zoom.after(g); else dock.appendChild(g);
    pageEl('dock-rotl').addEventListener('click', () => ViewCmd.rotate(-90));
    pageEl('dock-rotr').addEventListener('click', () => ViewCmd.rotate(90));
  },
  relayoutDock: null as null | (() => void),
  // 回転のボタンを、今の表示で回せるときだけ出す
  updateRot() {
    const g = document.getElementById('dock-rot');
    if (!g) return;
    const dock = pageEl('view-dock');
    const tools = document.getElementById('dock-tools') || dock;
    ViewCmd.syncTurn();   // 【追加 0.2221】文字・表・木などの形を切り替えたら、回す欄を付け替える
    const deg = ViewCmd.rotation();
    // 【変更 0.982】回転のボタンは写真・画像のときだけ出す (UIUX改良案 7。図面・PDF は R・Shift+R で回せ、回しているあいだは戻せるよう出す)
    // 【変更 0.2221】回せる表示ではいつも出す (作者の依頼。PDF・図面でもボタンが無く、回せないと思った)。0.982〜0.2220 は写真・画像のときと、回しているときだけ
    const on = deg !== null;
    if (g.hidden === on) { g.hidden = !on; TouchUi.relayoutDock?.(); }   // 【追加 0.1048】道具の幅が変わったら 1 段か 2 段かを決め直す
    const lab = pageEl('dock-rotdeg');
    const t = on && deg ? deg + '°' : '';
    if (lab.textContent !== t) lab.textContent = t;
    if (lab.hidden !== !t) lab.hidden = !t;
    const title = t ? '表示を ' + t + ' 回しています (ファイルは変わりません)' : '';
    if (g.title !== title) g.title = title;
    // 操作盤が折り返して 2 段になるなら、倍率のメニューへ移す
    // 【変更 0.216】判定は、操作盤の置き場所の幅・見えている部品・文字が変わったときだけにする。
    // 0.215 までは 250 ms ごとに class を外して付け直し、何もしていない間も配置を計算し直していた
    // (コードレビュー_0213 の N4)。
    const host = tools;
    // 【変更 0.217】操作部の大きさ (⚙ の設定、--tb-scale) と指の画面かどうかも含める。0.216 は含めず、
    // 大きさを 200% などに変えて回転ボタンが 2 段目に折り返しても、メニューへ移さなかった
    // (外部のコードレビュー_0216 の R2)。
    const coarse = (TouchUi._coarseMq || (TouchUi._coarseMq = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null));
    const sig = on + '|' + dock.hidden + '|' + (host ? host.clientWidth : 0) + '|' +
      ToolbarSize.scale() + '|' + (coarse && coarse.matches ? 1 : 0) + '|' +
      (tools ? Array.from(tools.children).map((c: any) => c.hidden ? 0 : 1).join('') + '|' + tools.textContent : '');
    if (sig === TouchUi._rotSig) return;
    TouchUi._rotSig = sig;
    dock.classList.remove('rot-in-menu', 'dock-lean-rot');
    if (on && !dock.hidden && tools) {
      const over = () => {   // 道具が幅に収まらないか
        const children = Array.from(tools.children).filter((c: any) => !c.hidden && getComputedStyle(c).display !== 'none');
        const gap = parseFloat(getComputedStyle(tools).columnGap) || 0;
        const needed = children.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) + Math.max(0, children.length - 1) * gap;
        return needed > tools.clientWidth + 1;
      };
      // 【変更 0.2221】収まらないときは、まず道具の文字 (縮小・拡大・左回転・右回転) を隠して収まるかを見て、それでも収まらないときだけ
      //   倍率のメニューへ移す。0.2220 までは文字を残したまま移したので、ツリーを出した 1280 幅の画面でも写真の回転のボタンが見えず、
      //   回せないと思われた (作者の依頼)
      if (over() && !dock.classList.contains('dock-lean')) dock.classList.add('dock-lean-rot');
      if (over() && TouchUi.visibleControl(document.getElementById('zoom-readout'))) dock.classList.add('rot-in-menu');
    }
  },
  // フォルダ (分類) の中で何件目かの表示を書く
  updateFilePos() {
    const g = document.getElementById('dock-file');
    if (!g) return false;
    const pos = NavScope.position();
    const on = !!AppState.files[AppState.currentIndex];
    g.hidden = !on;
    if (on) {
      const grouped = TreeMode.current === 'group';
      const files = NavScope.mode === 'files';   // 【追加 0.461】
      let label = pos ? (grouped ? '分類内 ' : 'フォルダ内 ') + pos.i + ' / ' + pos.n : (files ? 'ファイル順' : 'ツリー順');
      // 【追加 0.462】ツリー順・ファイル順でも、今のフォルダの中で何件目かを出す (「3 / 15 · DOCS」。操作性の改善案_0418 の 1-J)。
      // 数は、ステータスバーの左と同じくそのフォルダ (分類) の直下のファイルで数える。番号を先に置き、長い名前は「…」で切る
      const cur = AppState.files[AppState.currentIndex];
      if (!pos && cur && cur.type !== 'folder' && TreeMode.parentIds) {
        const pid = TreeMode.parentIds.get(cur.id);
        const sibs = pid ? (TreeMode.childIds.get(pid) || []).filter((id: string) => {
          const k = AppState.fileIdMap.get(id);
          return k !== undefined && AppState.files[k] && AppState.files[k].type !== 'folder';
        }) : [];
        const at = sibs.indexOf(cur.id);
        const di = pid ? AppState.fileIdMap.get(pid) : undefined;
        const pname = di !== undefined && AppState.files[di] ? AppState.files[di].name : '';
        if (at >= 0) label = (at + 1) + ' / ' + sibs.length + (pname ? ' · ' + pname : '');
      }
      // 【追加 0.461】「ファイルだけ」でフォルダをまたいだ直後は、入ったフォルダの名前を 1.5 秒出す
      const left = NavScope.crossUntil - Date.now();
      if (left > 0 && NavScope.cross) {   // 【変更 0.1041】写真から分類を飛ばしたとき (ツリーの順) も出す
        label = '→ ' + NavScope.cross;
        clearTimeout(TouchUi._crossTimer);
        TouchUi._crossTimer = setTimeout(() => TouchUi.updateFilePos(), left + 20);
      }
      const descriptionText = (pos ? '' : (files ? 'ツリーの順でファイルだけ: ' : 'ツリーの順 (フォルダにも止まる): ')) + label + (TreeView.filterText ? ' (絞込中)' : '');
      const labelEl = pageEl('dock-filepos');
      labelEl.textContent = label; labelEl.title = descriptionText;
      g.setAttribute('role', 'group'); g.setAttribute('aria-label', descriptionText);
      (document.getElementById('dock-prev') as any).disabled = !hasPrevFile();
      (document.getElementById('dock-next') as any).disabled = !hasNextFile();
      for (const [dir, word, key] of [['prev', '前', '←'], ['next', '次', '→・Space']]) {
        const description = pos ? '同じ' + (grouped ? '分類' : 'フォルダ') + 'の' + word + 'のファイル'
          : files ? 'ツリーの順で' + word + 'のファイル (フォルダには止まらない)' : 'ツリーの順で' + word + 'の項目 (フォルダにも止まる)';
        for (const id of ['dock-' + dir, 'nav-' + dir]) {
          const button = document.getElementById(id);
          if (button) {
            button.title = description + ' (' + key + ')';
            button.setAttribute('aria-label', description);
          }
        }
      }
    }
    return on;
  },
  // 選択や表示が変わったとき (updateNavState の末尾から呼ぶ)
  refresh() {
    if (TouchUi._menuIndex !== AppState.currentIndex) { TouchUi.closeZoomMenu?.(); TouchUi._menuIndex = AppState.currentIndex; }
    TouchUi.updateSearchState();
    const kind = currentViewKind();
    document.body.classList.toggle('view-gallery', kind === 'gallery');   // 【追加 0.210】端の ◀ ▶ を一覧で隠す
    const zoomBtn = document.getElementById('tb-fit-both') as HTMLButtonElement;
    // 要素を見せる・隠す
    const show = (id: string, on: boolean) => { const el = document.getElementById(id); if (el) el.hidden = !on; };
    show('dock-cols', kind === 'gallery');
    TouchUi.updateTextBtn();   // 【追加 0.982】
    show('dock-zoom', !!(zoomBtn && !zoomBtn.disabled));
    show('dock-layer', LayerPanel.available());   // 【変更 0.195】レイヤー化工事写真も
    show('dock-geo', GeoOverlay.offered);   // 【追加 0.955】
    show('dock-cad', kind === 'cad' && !!window.currentCadRenderer);   // 【追加 0.1064】
    show('dock-photo', kind === 'image' || PhotoPair.isOpen());   // 【追加 0.1065】並べている間は、写真でないファイルでも閉じられるように
    // 【追加 0.548】調べる写真が 1 枚も無い成果品では、信憑性確認のボタンを隠す (K キーは今までどおり開く)
    show('tb-auth', !TouchUi.authAvailable || TouchUi.authAvailable());
    TouchUi.updateFilePos();    // 【追加 0.202】
    TouchUi.updateReadout();    // 【追加 0.202】
    TouchUi.updateRot();        // 【追加 0.213】
    TouchUi.updateMode();       // 【追加 0.514】
    const dock = pageEl('view-dock');
    const tools = document.getElementById('dock-tools');
    const anyTools = Array.from((tools || dock).children).some((c: any) => !c.hidden && getComputedStyle(c).display !== 'none');
    if (tools) tools.hidden = !anyTools;
    const any = anyTools || !pageEl('dock-file').hidden;
    dock.hidden = !any;
    if (!TouchUi.visibleControl(document.getElementById('zoom-readout'))) TouchUi.closeZoomMenu?.();
    TouchUi.updateCrumbs();
    // 引き出し式のツリーは、何かを選んだら引っ込める (選んだものが見えるように)。
    // フォルダを開くだけ (▶) なら選択は変わらないので、出したまま。
    // 読み込んだ直後の最初の選択 (ルート) では引っ込めない。
    if (AppState.currentIndex !== TouchUi.lastIndex) {
      const first = TouchUi.lastIndex === -1;
      TouchUi.lastIndex = AppState.currentIndex;
      if (TouchUi.drawer && !first) TouchUi.setDrawerOpen(false);
    }
  },
  // -----------------------------------------------------------------------------------------------
  // ツリーの表示 / 非表示と引き出し式
  initTree() {
    const mq = window.matchMedia ? window.matchMedia(TouchUi.DRAWER_MQ) : null;
    let hidden = false;
    try { hidden = localStorage.getItem(TouchUi.TREE_KEY) === '1'; } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    document.body.classList.toggle('tree-hidden', hidden);
    const applyMode = (initial: boolean) => {   // ツリーを引き出し式にするかを、画面の幅で切り替える
      TouchUi.drawer = !!mq?.matches;
      document.body.classList.toggle('tree-drawer', TouchUi.drawer);
      // 引き出し式になった最初は、ツリーを出しておく (何も選べない画面にしない)
      // 【変更 0.983】スマホの幅では始めは閉じる (一覧にフォルダが並ぶので選べる。UIUX改良案 13。0.982 までは開いたままで、成果品を
      //   開くと引き出しが画面を覆っていた)
      if (TouchUi.drawer && initial && window.innerWidth >= TouchUi.PHONE_W) document.body.classList.add('tree-open');
      if (!TouchUi.drawer) document.body.classList.remove('tree-open');
      TouchUi.syncTreeButton();
      if (!initial) TouchUi.relayout();
    };
    applyMode(true);
    if (mq) {
      if (mq.addEventListener) mq.addEventListener('change', () => applyMode(false));
      else if (mq.addListener) mq.addListener(() => applyMode(false));
    }
    pageEl('tb-tree').addEventListener('click', () => TouchUi.toggleTree());
    pageEl('tree-backdrop').addEventListener('click', () => TouchUi.setDrawerOpen(false));
    // 【追加 0.903】開いた引き出しから Tab で幕の裏 (表示の中の参考図のボタン・操作盤など) へ出たら、幕を押したときと同じく引き出しを閉じる
    // (0.877 のレビューの K4)。0.902 までは引き出しを開いたまま、幕に隠れた部品にフォーカスが止まった
    pageEl('sidebar').addEventListener('focusout', e => {
      const to = e.relatedTarget as Node | null;
      if (TouchUi.drawer && document.body.classList.contains('tree-open') && to &&
        pageEl('workspace').contains(to) && !pageEl('sidebar').contains(to)) TouchUi.setDrawerOpen(false);
    });
  },
  toggleTree() {   // ツリーを出す・隠す
    if (TouchUi.drawer) { TouchUi.setDrawerOpen(!document.body.classList.contains('tree-open')); return; }
    const hidden = !document.body.classList.contains('tree-hidden');
    document.body.classList.toggle('tree-hidden', hidden);
    try { localStorage.setItem(TouchUi.TREE_KEY, hidden ? '1' : '0'); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
    TouchUi.syncTreeButton();
    TouchUi.relayout();
  },
  setDrawerOpen(open: boolean) {
    // 【追加 0.903】閉じるときにフォーカスが引き出しの中にあれば、「ツリー」のボタンへ戻す (0.877 のレビューの K4)。0.902 までは
    // 画面の外へ出たツリーにフォーカスが残り、↑↓ で見えないまま選択とファイルが変わった (閉じた引き出しは CSS でも Tab を止めない)
    if (!open && TouchUi.drawer && document.body.classList.contains('tree-open') && focusInside(document.getElementById('sidebar'))) {
      if (!focusFirstShown('tb-tree', 'tb-more')) (document.activeElement as HTMLElement).blur();
    }
    document.body.classList.toggle('tree-open', !!open);
    TouchUi.syncTreeButton();
  },
  syncTreeButton() {   // ツリーのボタンの見た目を開閉に合わせる
    const b = document.getElementById('tb-tree');
    if (!b) return;
    const shown = TouchUi.drawer ? document.body.classList.contains('tree-open')
      : !document.body.classList.contains('tree-hidden');
    b.classList.toggle('active', shown);
    b.setAttribute('aria-pressed', String(shown));
  },
  // 右側の幅が変わったことを、図面・サムネイル・PDF に知らせる
  relayout() {
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
      try { Gallery.reflow(); } catch (e) { devLog('Gallery.reflow', e); }
    });
  },
  // -----------------------------------------------------------------------------------------------
  // パンくず
  initCrumbs() {
    pageEl('crumbs').addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('#crumb-list')) { goUp(); return; }   // 【追加 0.211】一覧へ
      const b = (e.target as HTMLElement).closest('button[data-id]');
      const id = b && b.getAttribute('data-id');
      if (id) goToId(id);
    });
  },
  // 今のファイルまでのフォルダの道筋 (パンくず) を書く
  updateCrumbs() {
    const host = document.getElementById('crumbs');
    if (!host) return;
    const f = AppState.files[AppState.currentIndex];
    if (!f) { host.textContent = ''; return; }
    const chain = [];
    let id: string | null = f.id, guard = 0;
    while (id && guard++ < 200) { chain.unshift(id); id = parentFolderId(id); }
    const label = (nid: string) => {   // ツリーの番号から表示の名前を引く
      const idx = AppState.fileIdMap.get(nid) ?? -1;
      const d = idx >= 0 ? AppState.files[idx] : null;
      return StatusBar._label(nid) || (d && d.name) || nid;
    };
    const parts = chain.map((nid, i) => {
      const last = i === chain.length - 1;
      const t = escapeHtml(label(nid));
      return last ? '<span class="crumb-cur" aria-current="location">' + t + '</span>'
        : '<button type="button" class="crumb" data-id="' + escapeHtml(nid) + '">' + t + '</button>';
    });
    host.innerHTML = parts.join('<span class="crumb-sep" aria-hidden="true">›</span>') +
      // 【追加 0.211】ファイルを見ているときは「一覧へ」(このファイルのある一覧に戻る。位置は保たれる)
      (f.type !== 'folder' && parentFolderId(f.id)
        ? '<button type="button" class="crumb-list" id="crumb-list" title="このファイルのある一覧へ戻る (Backspace)">一覧へ</button>' : '');
    host.scrollLeft = host.scrollWidth;   // 長いときは、今いる場所 (右端) を見せる
  },
  // -----------------------------------------------------------------------------------------------
  // ツリーとの境目: マウスの処理 (mousedown 等) はそのまま。指は Pointer Events で受ける。
  // ダブルクリック・ダブルタップでツリーを畳む / 戻す。
  // 【追加 0.462】ツリーの幅を覚えて、次に開いたときに戻す (操作性の改善案_0418 の 6-D。0.461 までは読み直すと戻った)
  WIDTH_KEY: 'edeliv-viewer-tree-width',
  saveTreeWidth() {   // ツリーの幅を保存する
    const w = pageEl('sidebar').offsetWidth;
    if (w >= 160) { try { localStorage.setItem(TouchUi.WIDTH_KEY, String(w)); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); } }
  },
  // ツリーと表示の間の境をドラッグして幅を変える (幅は覚える。ダブルクリックでツリーを畳む)
  initResizer() {
    const rz = pageEl('resizer-h');
    const side = pageEl('sidebar');
    let saved = NaN;
    try { saved = parseInt(localStorage.getItem(TouchUi.WIDTH_KEY) || '', 10); } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    if (saved >= 160) side.style.width = Math.min(Math.max(240, window.innerWidth - 260), saved) + 'px';
    let drag: { id: number; x: number; w: number } | null = null, lastTap = 0;
    rz.addEventListener('dblclick', () => TouchUi.toggleTree());
    rz.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastTap < 350) { lastTap = 0; TouchUi.toggleTree(); return; }
      lastTap = now;
      drag = { id: e.pointerId, x: e.clientX, w: side.offsetWidth };
      rz.setPointerCapture(e.pointerId);
      rz.classList.add('is-dragging');
    });
    rz.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const max = Math.max(240, window.innerWidth - 260);
      side.style.width = Math.min(max, Math.max(160, drag.w + e.clientX - drag.x)) + 'px';
    });
    const end = (e: PointerEvent) => {   // 引く操作を終える
      if (!drag || drag.id !== e.pointerId) return;
      const moved = Math.abs(e.clientX - drag.x) > 4;
      drag = null;
      rz.classList.remove('is-dragging');
      if (moved) { lastTap = 0; TouchUi.relayout(); TouchUi.saveTreeWidth(); }
    };
    rz.addEventListener('pointerup', end);
    rz.addEventListener('pointercancel', end);
  },
  // -----------------------------------------------------------------------------------------------
  // 指の操作
  attachGestures() {
    const img = pageEl('view-image');
    TouchUi.gesture(img, {
      ready: () => img.offsetWidth > 0 && !!img.getAttribute('src'),
      fitted: () => AppState.imgState.scale <= ImageView.fitScale('both') * 1.001,
      // 【追加 0.202】横に収まっているときだけスワイプ (はみ出していればパン)
      // 【変更 0.213】回したあとの見た目の幅で調べる
      canSwipe: () => { const v = ImageView.visualSize(); return v.w * AppState.imgState.scale <= v.cw + 1; },
      pan: (dx, dy) => { AppState.imgState.tx += dx; AppState.imgState.ty += dy; requestAnimationFrame(ImageView.apply); },
      zoomAt: (x, y, f) => {
        const r = (img.parentElement || img).getBoundingClientRect();
        ImageView.zoomAt(x - r.left, y - r.top, f);
      },
      fit: () => ImageView.fit('both')   // 【変更 0.213】reset() だと回転まで戻るため
    });
    const cad = pageEl('view-cad-drawing');
    const R = () => { const r = window.currentCadRenderer; return r && r.canvas === cad && r.doc ? r : null; };   // 画面に出ている図面の描画の物 (無ければ null)
    TouchUi.gesture(cad, {
      ready: () => !!R(),
      fitted: () => { const r = R(); return !r || !r.fitScale || r.view.scale <= r.fitScale * 1.01; },
      canSwipe: () => {
        const r = R(); if (!r) return true;
        const b = r._viewBounds || r.doc.effectiveBounds();
        return r.screenSpan(b).w * r.view.scale <= cad.clientWidth + 1;   // 【変更 0.213】回した向き
      },
      pan: (dx, dy) => { const r = R(); if (r) r.panBy(dx, dy); },   // 【変更 0.213】回した向きに直して動かす
      zoomAt: (x, y, f) => {
        const r = R(); if (!r) return;
        const b = cad.getBoundingClientRect();
        r.zoomAt(x - b.left, y - b.top, f);
      },
      fit: () => { const r = R(); if (r) r.fitToScreen('both'); }
    });
    const stage = PdfPane.stage;
    const S = () => { const s = PdfPane.session; return s?.pdf && PdfPane.current(s) ? s : null; };   // 画面に出ている PDF (無ければ null)
    TouchUi.gesture(stage, {
      ready: () => !!S(),
      fitted: () => { const s = S(); return !s || !!s.fitMode; },
      // 【修正 0.202】0.201 までは「幅・高さ・全体のどれかに合わせているか」で判定していたので、
      // 高さに合わせて横にはみ出したページを横へ動かそうとすると、別のファイルへ移っていた。
      canSwipe: () => {
        // 【変更 0.235】canvas は表示領域いっぱいになったので、ページの幅で判定する
        const s = S();
        return !s || !stage || PdfPane.pageCssWidth(s) <= stage.clientWidth + 1;
      },
      pan: (dx, dy) => { const s = S(); if (!s) return; s.tx += dx; s.ty += dy; PdfPane.applyTransform(s); },
      zoomAt: (x, y, f) => {
        if (!stage) return;
        const r = stage.getBoundingClientRect();
        PdfPane.zoom(f, x - r.left - r.width / 2, y - r.top - r.height / 2);
      },
      fit: () => PdfPane.fit(PdfPane.defaultFit())
    });
  },
  // el に指の操作をつける。ad は表示ごとの受け口:
  //   ready()  … 今この表示が出ているか
  //   fitted() … 全体に合わせた倍率以下か (ダブルタップで拡大するか全体に戻すかの判定)
  //   canSwipe() … 内容が横に収まっているか (このときだけ横スワイプでファイルを送る)。
  //                無ければ fitted() で代える
  //   pan(dx, dy) / zoomAt(clientX, clientY, 倍率) / fit()
  gesture(el: HTMLElement | null, ad: GestureAdapter) {
    if (!el) return;
    const pts = new Map<number, { x: number; y: number }>();
    let g: TouchGesture | null = null;          // 今の操作
    let lastTap = { t: 0, x: 0, y: 0 };
    const SLOP = 10, SWIPE = 70, DOUBLE_MS = 320;
    const center = () => {   // 2 本の指の真ん中と間の距離
      const a = Array.from(pts.values());
      return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
    };
    const startOne = (p: { x: number; y: number }, lock: string | null): TouchGesture => ({ n: 1, sx: p.x, sy: p.y, lx: p.x, ly: p.y, t0: Date.now(), lock, moved: false });
    const resetSwipe = () => { el.style.translate = ''; };   // 横に送る動きの途中のずれを戻す
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !ad.ready()) return;
      e.preventDefault();
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (err) { ignored('捕まえられなくてもドラッグは動く', err); }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        g = startOne({ x: e.clientX, y: e.clientY }, null);
      } else if (pts.size === 2) {
        resetSwipe();
        const c = center();
        g = { n: 2, cx: c.x, cy: c.y, d: c.d || 1 };
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !pts.has(e.pointerId) || !g) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (g.n === 2 && pts.size >= 2) {
        const c = center();
        if (c.d > 0 && g.d > 0) ad.zoomAt(c.x, c.y, c.d / g.d);
        ad.pan(c.x - g.cx, c.y - g.cy);
        g.cx = c.x; g.cy = c.y; g.d = c.d || g.d;
        return;
      }
      if (g.n !== 1) return;
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (!g.lock) {
        if (Math.hypot(dx, dy) < SLOP) return;
        g.moved = true;
        // 全体を見ているときの横向きの動きはスワイプ。それ以外は移動。
        const swipeOk = ad.canSwipe ? ad.canSwipe() : ad.fitted();
        g.lock = (swipeOk && Math.abs(dx) > Math.abs(dy) * 1.2) ? 'swipe' : 'pan';
        if (g.lock === 'pan') { ad.pan(dx, dy); g.lx = e.clientX; g.ly = e.clientY; return; }
      }
      if (g.lock === 'swipe') {
        // 指に少しついてくるように見せる (離すと戻る)
        el.style.translate = Math.max(-120, Math.min(120, dx * 0.4)) + 'px 0';
      } else {
        ad.pan(e.clientX - g.lx, e.clientY - g.ly);
        g.lx = e.clientX; g.ly = e.clientY;
      }
    });
    // 指を離した: 2 本指から 1 本になれば移動を続け、すべて離したらスワイプ・タップを決める
    const up = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (e.pointerType !== 'touch' || !p) return;
      pts.delete(e.pointerId);
      if (!g) return;
      if (g.n === 2) {
        // 2 本指から 1 本に減ったら、残った指で移動を続ける (倍率は飛ばさない)
        const q = pts.size === 1 ? pts.values().next().value : undefined;
        if (q) { g = startOne(q, 'pan'); g.moved = true; }
        else if (pts.size === 0) g = null;
        lastTap.t = 0;
        return;
      }
      if (pts.size > 0) return;
      const cur = g; g = null;
      if (cur.lock === 'swipe') {
        resetSwipe();
        const dx = p.x - cur.sx;
        if (e.type === 'pointerup' && Math.abs(dx) >= SWIPE) { if (dx < 0) navNext(); else navPrev(); }
        lastTap.t = 0;
        return;
      }
      if (cur.moved || e.type !== 'pointerup') { lastTap.t = 0; return; }
      // 触れて離しただけ: ダブルタップの判定
      const now = Date.now();
      if (now - lastTap.t < DOUBLE_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
        lastTap.t = 0;
        if (ad.fitted()) ad.zoomAt(p.x, p.y, 2.5); else ad.fit();
      } else {
        lastTap = { t: now, x: p.x, y: p.y };
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);   // 【追加 0.14101】指を離した知らせが来ないまま捕まえが外れたら、その指を忘れる (残ると次の 1 本が 2 本指になる)
  }
};
// 【追加 0.306】型 (中身は TouchUi_ のとおり。後から足す値はここに足す)
export type TouchUiType = typeof TouchUi_ & {
  _coarseMq: any;
  _crossTimer: any;
  _modeNoteTimer: any;
  authAvailable?: () => boolean;   // 【追加 0.548】shell/start が渡す
  _menuIndex: any;
  _rotSig: any;
  closeMoreMenu: any;
  refreshMore?: () => number;
  closeZoomMenu: any;
  layoutKey: any;
};
export const TouchUi: TouchUiType = TouchUi_ as TouchUiType;
