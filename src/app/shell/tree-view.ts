import { devLog } from '../../common/ignore';   // 【追加 0.562】
import { escapeHtml, pageEl } from '../base/prelude';
import { AppState } from '../base/app-state';
import { showPreview } from './show-preview';
import { Icons } from '../delivery/file-kinds';
import { TreeAuth } from '../delivery/tree-auth';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { InspectStore } from '../delivery/inspect-store';   // 【追加 0.1063】検査の印
import { updateNavState } from './history-nav';
import { clipText } from '../../common/text/clip';   // 【追加 0.1971】
// -------------------------------------------------------------------------------------------------
// =================================================================================================
// 左ペインのツリー (v0.90 で仮想スクロール化)
//
// 0.89 は全ノードを DOM に持っていた。大規模な電子成果品では数千〜数万ノードに
// なり、初期描画・検索・開閉のたびに全 DOM を触るため体感が重かった。
// 0.90 では
//   ・全ノードを「フラットな配列(nodes)」+「可視インデックス配列(visible)」で保持
//   ・実際に DOM 化するのはスクロール位置から見える 40 行程度だけ
//   ・行の高さを固定(--tree-row-h)して位置計算を O(1) にする
// という構成にした。ノード数に関係なく DOM 数が一定になる。
//
// 操作感は 0.89 と同じ(エクスプローラー風):
//   ・行全体がクリック/ホバー対象、▶/▼ だけが開閉
//   ・フォルダのダブルクリック / Enter で開閉
//   ・キーボード ↑↓←→ / Home / End / Enter
// =================================================================================================
// 【追加 0.333】型。ツリーを組む元のノード (delivery/class-tree・delivery/folder-scan が作る)
export interface TreeDataNode { id: string; text: string; icon?: string; isGroup?: boolean; offSpec?: boolean; missing?: boolean; state?: { collapsed?: boolean }; children?: TreeDataNode[]; }
/* ツリーの行 1 つ (parent は親の行番号、match は検索に合ったか) */
export interface TreeNode {
  id: string; text: string; isFolder: boolean; isGroup: boolean; offSpec: boolean; depth: number; parent: number;
  missing?: boolean;   // 【追加 0.1040】管理ファイルにあって成果品に無いファイルの行
  hasKids: boolean; collapsed: boolean; match: boolean;
  // 【追加 0.939】名前検索の照合用の文字 (NFC にして小文字にしたもの)。元の文字 (keySrc) が変わったら作り直す (937-10)
  keySrc?: string; keyText?: string; keyFile?: string;
  // 【追加 0.1060】管理項目の値 (工種・撮影箇所・発議事項など) の照合用の文字 (値を \u0001 でつないだもの) と、元の組。
  //   hitField は、名前では合わず管理項目の値で合ったときの「項目名: 値」(行の後ろに小さく出す)
  keyFieldSrc?: [string, string][] | null; keyFields?: string; hitField?: string;
  inspIssue?: number;   // 【追加 0.1063】この下の、検査で「指摘あり」の印を付けたファイルの数 (delivery/inspect-store が数える)
  authNg?: number;   // この下の信憑性確認が NG の写真の数 (delivery/tree-auth の TreeAuth が数える。0.449 までは 14-pdf-meta-auth)
}
const TreeView_ = {
  rootEl: null as HTMLElement | null,
  canvasEl: null as HTMLElement | null,
  nodes: [] as TreeNode[],        // 先行順(pre-order)の全ノード
  visible: [] as number[],      // 表示対象の nodes インデックス
  rowH: 22,
  selectedId: null as string | null,
  idIndex: new Map<string, number>(),
  filterText: '',
  // 【追加 0.838】形式で絞る (改良案 U3)。'' はすべて。KINDS の鍵。この閲覧の間だけ (保存しない)
  kindFilter: '',
  // 【追加 0.838】名前が一致したフォルダ・分類の中を全部出す (既定は切。切のときは今までどおり)
  deepMatch: false,
  // 【追加 0.1060】管理項目の値でも探す (他の電子納品ビューアにある機能_1011 の A4。既定は入。この閲覧の間だけ)。
  //   0.1059 までは表示名とファイル名だけで探したので、工種・撮影箇所・発議事項・発議者・日付などの値では 1 件も当たらなかった
  fieldMatch: true,
  _renderedRange: [-1, -1],
  // 【追加 0.853】行番号 (nodes の添字) → visible の何番目か (見えなければ -1)。0.852 までは visible.indexOf で毎回先頭から探していた
  _visPos: new Int32Array(0),
  _raf: 0,              // 【追加 0.853】予約した描き直し (requestAnimationFrame の番号)
  _wantScroll: false,   // 【追加 0.853】描き直しのときに、選んだ行が見える所までスクロールする
  _needFull: false,     // 【追加 0.853】描き直しのときに、行を作り直す (開いた枝が増えた)

  // ツリーを組み直す。成果品を読み込んだときに 1 回だけ呼ぶ。
  //
  // ここで作るのは「行の一次元配列」(TreeView.nodes) で、階層は
  // 各行が持つ深さと親番号で表す。1 万件規模でも軽く動かすために、
  // 実際に DOM を作るのは画面に見えている範囲だけ (仮想スクロール)。
  // 描画は rebuild() / renderWindow() が担当する。
  build(treeDataNodes: TreeDataNode[]) {
    const el = pageEl('file-tree');
    TreeView.rootEl = el;
    // 【追加 0.1971】読み上げソフトに木として伝える (role=tree・treeitem と、選んだ行を aria-activedescendant で)。0.1970 までは
    //   行の div に aria-expanded だけがあり (役割の無い div では使えない属性)、↑↓ で選んでもフォーカスのある入れ物に名前が無く何も読まれなかった
    el.setAttribute('role', 'tree');
    el.setAttribute('aria-label', '成果品のフォルダとファイル');
    el.innerHTML = '<div id="tree-canvas" role="none"></div>';
    TreeView.canvasEl = document.getElementById('tree-canvas');
    TreeView.nodes = [];
    TreeView.idIndex = new Map();
    const walk = (list: TreeDataNode[], depth: number, parentIdx: number) => {   // 木をたどって、深さと親の番号つきの 1 列にする
      for (const n of list) {
        const idx = TreeView.nodes.length;
        const kids = n.children || [];
        TreeView.nodes.push({
          id: n.id,
          text: n.text,
          isFolder: n.icon === '📁',
          // 【追加 0.104】分類ツリーが作った階層(実在しないフォルダ)と、
          // 要領のフォルダ一覧に無い実フォルダを、アイコンで見分けられるようにする。
          isGroup: !!n.isGroup,
          offSpec: !!n.offSpec,
          missing: !!n.missing,   // 【追加 0.1040】
          depth: depth,
          parent: parentIdx,
          hasKids: kids.length > 0,
          collapsed: !!n.state?.collapsed && kids.length > 0,
          match: true
        });
        TreeView.idIndex.set(n.id, idx);
        walk(kids, depth + 1, idx);
      }
    };
    walk(treeDataNodes, 0, -1);
    try { TreeAuth.recount(); } catch (e) { devLog('TreeAuth.recount', e); }   // 【追加 0.219】フォルダの NG の数
    try { InspectStore.recount(TreeView.nodes); } catch (e) { devLog('InspectStore.recount', e); }   // 【追加 0.1063】フォルダの「指摘あり」の数
    const probeH = parseInt(getComputedStyle(document.documentElement)
      .getPropertyValue('--tree-row-h'), 10);
    if (probeH > 0) TreeView.rowH = probeH;
    TreeView.rebuild();
    el.addEventListener('scroll', TreeView._onScroll, { passive: true });
    el.addEventListener('click', TreeView._onClick);
    // 【追加 0.12271】「…」で切れている名前は、マウスを載せると全文を出す (title)。0.12261 までは欄を広げるほかに読む手が無かった。
    //   行は巻くたびに作り直すので、載せたときにその行だけ調べる
    el.addEventListener('mouseover', TreeView._onMouseOver);
    // 【v0.94】dblclick は使わない。行を作り直すと発火しないため、
    // _onClick 側で e.detail === 2 を見て判定している。
    // 併せて、ダブルクリックでの意図しない範囲選択(青反転)を止める。
    //
    // 【修正 0.110】ここだけ無名関数で登録していたため、build() のたびに
    // 別の関数オブジェクトになり、addEventListener の重複排除が効かず
    // 積み上がっていた。他の 4 つは同じ関数参照なので弾かれる。
    // 実測: build() を 30 回呼ぶと mousedown だけ 1 → 31 になっていた
    // (window の resize は同一参照なので 2 のまま。増えていたのは
    //  resize ではなくこちらだった)。
    el.addEventListener('mousedown', TreeView._onMouseDown);
    el.addEventListener('keydown', TreeView._onKeyDown);
    window.addEventListener('resize', TreeView._onScroll);
  },

  // 可視ノード一覧を作り直す (折りたたみ・検索の結果を反映)
  rebuild() {   // 【変更 0.1633】使っていなかった引数 (keepScroll) を外した。どこからも渡していなかった
    TreeView._computeVisible();
    TreeView.renderWindow(true);
  },
  // 【追加 0.853】rebuild から分けた: 可視ノード一覧と位置の表だけを作り直す (DOM は描かない。レイアウトも読まない)
  _computeVisible() {
    const nodes = TreeView.nodes;
    const vis = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.match) continue;
      if (n.collapsed) {
        vis.push(i);
        // 折りたたまれている枝は丸ごと飛ばす
        const d = n.depth;
        let j = i + 1;
        while (j < nodes.length && nodes[j].depth > d) j++;
        i = j - 1;
      } else {
        vis.push(i);
      }
    }
    TreeView.visible = vis;
    const pos = new Int32Array(nodes.length).fill(-1);
    for (let k = 0; k < vis.length; k++) pos[vis[k]] = k;
    TreeView._visPos = pos;
    if (TreeView.canvasEl) TreeView.canvasEl.style.height = (vis.length * TreeView.rowH) + 'px';
    TreeView._renderedRange = [-1, -1];
  },
  /* 【追加 0.853】id の行が visible の何番目か (見えなければ -1) */
  visIndexOf(id: string | null | undefined) {
    const i = id == null ? undefined : TreeView.idIndex.get(id);
    if (i === undefined) return -1;
    const p = TreeView._visPos[i];
    return p === undefined ? -1 : p;
  },

  _onScroll() { TreeView.renderWindow(false); },
  // 【追加 0.110】ダブルクリック時の範囲選択(青反転)を止める。
  // build() ごとの重複登録を避けるため、名前付きで 1 つだけ持つ。
  _onMouseDown(ev: MouseEvent) { if (ev.detail > 1) ev.preventDefault(); },

  // スクロール位置から見える範囲だけを DOM 化する
  renderWindow(force?: boolean): boolean {
    const el = TreeView.rootEl, vis = TreeView.visible;
    if (!el) return false;
    const h = el.clientHeight || 400;
    const BUF = 8;
    let start = Math.max(0, Math.floor(el.scrollTop / TreeView.rowH) - BUF);
    let end = Math.min(vis.length, Math.ceil((el.scrollTop + h) / TreeView.rowH) + BUF);
    if (!force && start === TreeView._renderedRange[0] && end === TreeView._renderedRange[1]) return false;
    TreeView._renderedRange = [start, end];
    const nodes = TreeView.nodes;
    let html = '';
    for (let k = start; k < end; k++) {
      const n = nodes[vis[k]];
      // 【追加 0.411】字下げの縦の線を 1 本ずつの枠線で描く (.tree-guide)。0.390 の繰り返しの模様では、表示倍率 125% などで線が 1 画素と 2 画素に分かれた
      let guides = '';
      for (let i = 0; i < n.depth; i++) guides += '<i class="tree-guide" style="--i:' + i + '"></i>';
      const twisty = n.hasKids ? (n.collapsed ? '▶' : '▼') : '';
      const sel = n.id === TreeView.selectedId;
      html += '<div class="tree-row title' + (sel ? ' selected' : '') + (n.missing ? ' is-missing' : '') + (n.isGroup && !n.hasKids ? ' is-empty-group' : '') +   // 【追加 0.1048】0 件の分類は薄く (#12)
        '" data-id="' + escapeHtml(n.id) + '" data-folder="' + (n.isFolder ? 1 : 0) +
        '" data-vi="' + k + '" id="' + TreeView.rowDomId(vis[k]) + '" role="treeitem" aria-level="' + (n.depth + 1) + '" aria-selected="' + sel + '"' +   // 【追加 0.1971】
        (n.hasKids ? ' aria-expanded="' + (n.collapsed ? 'false' : 'true') + '"' : '') +
        ' style="top:' + (k * TreeView.rowH) + 'px;padding-left:' + (4 + n.depth * 14) + 'px">' +   // 【変更 0.411】--d (縦の線の数) をやめ、線は guides
        guides +
        '<span class="tree-twisty' + (n.hasKids ? '' : ' leaf') + '" aria-hidden="true">' + twisty + '</span>' +   // 【変更 0.1971】▶▼ は aria-expanded で伝わる
        '<span class="tree-ico">' + TreeView._icon(n) + '</span>' +
        '<span class="tree-label">' + escapeHtml(n.text) + '</span>' +
        (n.match && n.hitField && TreeView.filterText ? '<span class="tree-hitfield" title="管理項目の値で一致">' + escapeHtml(n.hitField) + '</span>' : '') +   // 【追加 0.1060】
        (n.offSpec ? '<span class="tree-offspec" title="要領のフォルダ一覧にない名前です">要領外</span>' : '') +
        (n.missing ? '<span class="tree-offspec tree-missing" title="管理ファイルに書かれていますが、電子成果品の中にありません">ファイルなし</span>' : '') +   // 【追加 0.1040】
        InspectStore.badgeHtml(n) +   // 【追加 0.1063】検査の印
        TreeAuth.badgeHtml(n) +   // 【追加 0.219】
        '</div>';
    }
    if (TreeView.canvasEl) TreeView.canvasEl.innerHTML = html;
    TreeView.markGuide();
    TreeView._markActive();
    return true;   // 【追加 0.853】行を作り直した (選択の印と縦の線は付け終わっている)
  },
  // 【追加 0.390】字下げの縦の線 (VS Code の字下げの目安と同じ考え)。線そのものは行の中の .tree-guide (0.411 から。0.390 は .tree-row::before)。
  // 選んだ行の入っている枝 (開いたフォルダを選んだときは、その中) の線だけを少し濃くする (.g-on と --g)。
  markGuide() {
    const cv = TreeView.canvasEl;
    if (!cv) return;
    const nodes = TreeView.nodes, vis = TreeView.visible;
    const si = TreeView.selectedId == null ? undefined : TreeView.idIndex.get(TreeView.selectedId);
    let lo = -1, hi = -1, g = -1;
    if (si !== undefined) {
      const sn = nodes[si];
      const b = sn.hasKids && !sn.collapsed ? si : sn.parent;
      if (b >= 0) {
        g = nodes[b].depth;
        lo = b + 1;
        hi = lo;
        while (hi < nodes.length && nodes[hi].depth > g) hi++;
      }
    }
    // 【変更 0.853】変わった行だけ付け替える (行に今の値を覚えておく)。0.852 までは querySelectorAll で全行の class と --g を書き直していた
    const rows = cv.children;
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k] as HTMLElement & { __g?: number };
      const i = vis[Number(r.dataset.vi)];
      const want = g >= 0 && i >= lo && i < hi ? g : -1;
      if ((r.__g ?? -1) === want) continue;
      r.__g = want;
      r.classList.toggle('g-on', want >= 0);
      if (want >= 0) r.style.setProperty('--g', String(want)); else r.style.removeProperty('--g');
    }
  },

  // 【追加 0.104】🏷 = XML の分類情報から作った階層(実在するフォルダではない)
  //               📁 = 実在するフォルダ / 📄 = ファイル
  _icon(n: TreeNode) {
    // 【変更 0.210】絵文字をやめ、線画のアイコンにした (ファイルは種類で形と色を分ける)
    if (n.isGroup) return Icons.html('group');
    if (n.isFolder) return Icons.html('folder');
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
    const f = i === undefined ? null : AppState.files[i];
    return Icons.html(Icons.kindOf(f ? f.name : n.text));
  },

  nodeAt(id: string) {   // id の行 (無ければ null)
    const i = TreeView.idIndex.get(id);
    return (i === undefined) ? null : TreeView.nodes[i];
  },

  setCollapsed(id: string, collapsed: boolean) {   // フォルダーを畳む・開く
    const n = TreeView.nodeAt(id);
    if (!n || !n.hasKids) return false;
    n.collapsed = collapsed;
    TreeView.rebuild();
    return true;
  },

  expandTo(id: string) {   // id の行が見えるように上のフォルダーを開く
    if (TreeView._openAncestors(id)) TreeView.rebuild();
    return TreeView.idIndex.has(id);
  },
  // 【追加 0.853】expandTo から分けた: 祖先を開くだけ (開いたら true)。描き直しは呼び出し側が決める
  _openAncestors(id: string) {
    const i = TreeView.idIndex.get(id);
    if (i === undefined) return false;
    let changed = false;
    let p = TreeView.nodes[i].parent;
    while (p >= 0) {
      if (TreeView.nodes[p].collapsed) { TreeView.nodes[p].collapsed = false; changed = true; }
      p = TreeView.nodes[p].parent;
    }
    return changed;
  },

  // 【変更 0.853】選択は selectedId (と祖先を開くこと) だけをすぐ済ませ、スクロール・選択の印・縦の線の付け替えは
  // requestAnimationFrame で 1 フレームに 1 回にまとめる (_flushSelection)。画面の待ち時間の改善_0852 の計測では、select の時間の
  // ほとんどが、showPreview が DOM を変えた直後に clientHeight・scrollTop を読むことによる強制レイアウトだった
  // (読み込み直後の 1 回で 0.67 秒、フォルダを選ぶと最大 52 ms)。showPreview は 1 回で select を 2 回呼ぶので、描き直しも 1 回にまとまる。
  // selectedId はすぐ入れるので、0.139 の「↑ の連打で取りこぼす」の修正 (キー操作の起点は selectedId) はそのまま効く。
  select(id: string, scroll?: boolean) {
    TreeView.selectedId = id;
    if (TreeView._openAncestors(id)) { TreeView._computeVisible(); TreeView._needFull = true; }
    if (scroll !== false) TreeView._wantScroll = true;
    // 【v0.94】以前は選択が変わるたびに renderWindow(true) を呼び、表示中の行を innerHTML ごと作り直していた。すると 1 回目の
    // クリックで対象の DOM が消え、dblclick が一度も発火しなかった。選択が変わっただけなら行を作り直さず、class の付け替えだけで済ませる
    // (_flushSelection)。
    TreeView._scheduleFlush();
  },
  _scheduleFlush() {   // 選びの見た目を次のコマでまとめて直す
    if (TreeView._raf) return;
    if (typeof requestAnimationFrame !== 'function') { TreeView._flushSelection(); return; }
    TreeView._raf = requestAnimationFrame(() => { TreeView._raf = 0; TreeView._flushSelection(); });
  },
  // 【追加 0.853】select の続き (1 フレームに 1 回)。見えない行を選んだら見える所までスクロールし、見える行を描き直して印を付ける
  _flushSelection() {
    const el = TreeView.rootEl;
    if (!el) return;
    if (TreeView._wantScroll) {
      TreeView._wantScroll = false;
      const vi = TreeView.visIndexOf(TreeView.selectedId);
      if (vi >= 0) {
        const top = vi * TreeView.rowH;
        const h = el.clientHeight;
        if (top < el.scrollTop) el.scrollTop = top;
        else if (top + TreeView.rowH > el.scrollTop + h) el.scrollTop = top + TreeView.rowH - h;
      }
    }
    const full = TreeView._needFull;
    TreeView._needFull = false;
    // 行を作り直したときは、選択の印と縦の線は付け終わっている (markGuide は 1 回だけ)
    if (!TreeView.renderWindow(full)) TreeView._paintSelection();
  },

  // 表示中の行の .selected を付け替えるだけ (DOM は作り直さない)
  _paintSelection() {
    if (!TreeView.canvasEl) return;
    const rows = TreeView.canvasEl.children;
    for (let i = 0; i < rows.length; i++) {
      const on = (rows[i] as HTMLElement).dataset.id === TreeView.selectedId;
      if (rows[i].classList.contains('selected') !== on) { rows[i].classList.toggle('selected', on); rows[i].setAttribute('aria-selected', String(on)); }   // 【変更 0.853】変わる行だけ 【変更 0.1971】aria-selected も
    }
    TreeView.markGuide();   // 【追加 0.390】
    TreeView._markActive();
  },
  /* 【追加 0.1971】行の DOM の id (nodes の番号から。行を作り直しても同じ行は同じ id) */
  rowDomId(i: number) { return 'tv-r' + i; },
  /* 【追加 0.1971】選んだ行が描かれていれば、木の入れ物の aria-activedescendant をその行に (読み上げソフトが選んだ行を読む) */
  _markActive() {
    const el = TreeView.rootEl;
    if (!el) return;
    const i = TreeView.selectedId == null ? undefined : TreeView.idIndex.get(TreeView.selectedId);
    const id = i === undefined ? '' : TreeView.rowDomId(i);
    if (id && document.getElementById(id)) { if (el.getAttribute('aria-activedescendant') !== id) el.setAttribute('aria-activedescendant', id); }
    else el.removeAttribute('aria-activedescendant');
  },

  // ツリーの行が選ばれたときの入口。
  //
  // AppState.files にはファイルもフォルダも入っていて (フォルダは
  // type:'folder')、fileIdMap から引ければどちらも showPreview に渡す。
  // フォルダを渡すと folder 戦略が働いて、その配下の一覧が右ペインに出る。
  // 既に開いている行を選び直したときだけ showPreview を呼ばず選択だけ
  // 動かすのは、閲覧履歴が同じ項目で埋まるのを避けるため。
  // 【修正 0.139】選択を先に済ませてから showPreview を呼ぶ。
  //
  // showPreview は AppState.currentIndex を先頭で同期的に入れるが、
  // TreeView.select を呼ぶのは中身を読み込む await のあとだった。
  // ツリーのキー操作 (_onKeyDown) は起点を TreeView.selectedId から
  // 取るので、読み込みが終わるまでのあいだに押したキーは同じ起点から
  // 同じ行を選び直すだけになり、押したぶんだけ動かない。
  // 実測: ↑ を 6 回連打して 3 行しか動かない (13→12→12→11→11→10)。
  // ←/→ (プレビュー側) は currentIndex を起点にしているので、
  // もともとこの取りこぼしは起きていない (6 回で 6 行)。
  _open(id: string) {
    const idx = AppState.fileIdMap.get(id) ?? -1;
    TreeView.select(id, true);
    if (idx >= 0 && idx !== AppState.currentIndex) showPreview(idx);
  },

  // 【v0.94】Windows エクスプローラーのツリー操作に合わせる。
  //   ・「▶」「▼」をクリック  → その枝の開閉だけ。選択は動かさない
  //   ・「📁 名前」をクリック  → その行の選択だけ。開閉はしない
  //   ・フォルダをダブルクリック → 開閉 (エクスプローラー標準)
  _onMouseOver(e: Event) {
    const lab = (e.target as HTMLElement | null)?.closest?.('.tree-row')?.querySelector<HTMLElement>('.tree-label');
    if (lab && !lab.title && lab.scrollWidth > lab.clientWidth + 1) lab.title = lab.textContent || '';
  },
  _onClick(e: MouseEvent) {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.tree-row');
    if (!row) return;
    const n = row.dataset.id ? TreeView.nodeAt(row.dataset.id) : null;
    if (!n) return;

    // ▶ / ▼ 部分: 開閉のみ。選択もプレビューも変えない。
    const tw = (e.target as HTMLElement).closest('.tree-twisty');
    if (tw && !tw.classList.contains('leaf')) {
      TreeView.setCollapsed(n.id, !n.collapsed);
      return;
    }

    if (TreeView.rootEl) TreeView.rootEl.focus({ preventScroll: true });

    // ダブルクリックはフォルダの開閉。dblclick イベントに頼らず
    // click の detail(連続クリック回数) で判定する。行を作り直しても
    // detail はマウスイベント列から算出されるため取りこぼさない。
    if (e.detail === 2 && n.hasKids) {
      TreeView.setCollapsed(n.id, !n.collapsed);
      return;
    }

    // 📁 / 📄 と名前の部分: 選択のみ (ファイルならプレビューも開く)
    TreeView._open(n.id);
  },

  // ツリーのキーボード操作。Windows エクスプローラーの作法に合わせる。
  //   ↑ ↓      … 見えている行を 1 つ上/下へ移動
  //   ← →      … 【変更 0.603】ここでは扱わず、shell/start のファイル送り (NavHold・navStep) に任せる。
  //               0.602 までは → が「閉じた枝なら開く・それ以外は次の行」、← が「開いた枝なら閉じる・
  //               それ以外は一つ前の兄弟 (無ければ親)」で、ツリーにフォーカスがあるとき (行をクリックした後)
  //               だけ ← が送りの逆にならず、フォルダを飛び飛びに渡り、開いたフォルダを順に閉じていた。
  //               フォーカスが無いときの ← → (ツリーの行きがけ順を 1 行ずつ) と同じ動きにそろえた (作者の依頼)。
  //   Home End … 見えている範囲の先頭/末尾へ
  //   Enter    … 枝の開閉を切り替える (葉では何もしない)
  // 移動対象が TreeView.visible (折りたたみを反映した可視行) なのが要点で、
  // 閉じた枝の中の行は飛ばされる。処理したキーは preventDefault して、
  // ページ全体のスクロールやショートカットと二重に効かないようにする。
  _onKeyDown(e: KeyboardEvent) {
    // 【修正 0.439】Alt・Ctrl などとの組み合わせは扱わない (Alt + ← → は閲覧履歴。shell/start が受ける)。
    // 0.418 までは修飾キーを見ずに ← → をツリーの移動に使い、ツリーを触った後は履歴が効かなかった。
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const vis = TreeView.visible;
    if (!vis.length) return;
    let vi = TreeView.visIndexOf(TreeView.selectedId);   // 【変更 0.853】0.852 までは vis.indexOf
    if (vi < 0) vi = 0;
    const cur = TreeView.nodes[vis[vi]];
    let handled = true;
    switch (e.key) {
      case 'ArrowDown':
        if (vi + 1 < vis.length) TreeView._open(TreeView.nodes[vis[vi + 1]].id);
        break;
      case 'ArrowUp':
        if (vi - 1 >= 0) TreeView._open(TreeView.nodes[vis[vi - 1]].id);
        break;
      case 'Home':
        TreeView._open(TreeView.nodes[vis[0]].id);
        break;
      case 'End':
        TreeView._open(TreeView.nodes[vis[vis.length - 1]].id);
        break;
      case 'Enter':
        if (cur.hasKids) TreeView.setCollapsed(cur.id, !cur.collapsed);
        break;
      default:
        handled = false;
    }
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  },

  parentId(id: string) {   // 1 つ上のフォルダーの id
    const n = TreeView.nodeAt(id);
    if (!n || n.parent < 0) return null;
    return TreeView.nodes[n.parent].id;
  },

  /*
   * 検索。一致したノードとその祖先だけを表示対象にする。
   * ノード数に対して O(n) の 2 パスで済ませる。
   */
  // 【追加 0.838】検索の帯の「前へ・次へ」。ツリーの順で、合ったファイルの行を巡る (端では反対の端へ回る)
  stepMatch(dir: number) {
    const ids = TreeView.nodes.filter(n => n.match && !n.isFolder && !n.isGroup && !n.hasKids).map(n => n.id);
    if (!ids.length) return;
    const cur = AppState.files[AppState.currentIndex];
    const at = cur ? ids.indexOf(cur.id) : -1;
    let next: number;
    if (at >= 0) next = (at + dir + ids.length) % ids.length;
    else {
      // 今の行が結果に無いときは、ツリーの上で今の行より後 (前へなら前) の最初の結果へ
      const pos = cur ? (TreeView.idIndex.get(cur.id) ?? -1) : -1;
      const idxs = ids.map(id => TreeView.idIndex.get(id) ?? -1);
      next = dir > 0 ? idxs.findIndex(i => i > pos) : idxs.map(i => i < pos).lastIndexOf(true);
      if (next < 0) next = dir > 0 ? 0 : ids.length - 1;
    }
    TreeView._open(ids[next]);
  },
  // 【追加 0.206】検索欄の右に、一致したファイルの数を出す (フォルダ・分類の行は数えない)。
  // n < 0 で消す。UI改善提案_0204 の 6.3。
  showHits(n: number) {
    TreeView.searchHits = n;
    const c = document.getElementById('tb-search-count');
    if (!c) return;
    c.hidden = n < 0;
    c.textContent = n < 0 ? '' : (n > 0 ? '一致 ' + n + ' 件' : '一致なし');
  },
  // 【追加 0.838】形式の分け方。Icons.kindOf の種類をまとめる (文書は Word・表・スライド・一太郎)
  KINDS: {
    photo: { label: '写真', kinds: ['photo'] },
    cad: { label: '図面', kinds: ['cad'] },
    pdf: { label: 'PDF', kinds: ['pdf'] },
    doc: { label: '文書', kinds: ['doc', 'sheet', 'slide'] },
    points: { label: '点群', kinds: ['points'] },
    other: { label: 'その他', kinds: ['xml', 'text', 'archive', 'video', 'other'] },
    // 【追加 0.1045】写真管理項目の印で絞る (使う人の目で通しで使った確認_1011 の #5)。形式ではないので kinds は空 (kindKey はこれらを返さない)
    rep: { label: '代表写真', kinds: [] },
    freq: { label: '提出頻度写真', kinds: [] }
  } as Record<string, { label: string; kinds: string[] }>,
  // 【追加 0.1045】絞り込みの鍵に合うファイルの行か。代表写真・提出頻度写真は管理項目の値が 1 のもの
  FLAG_FIELDS: { rep: '代表写真', freq: '提出頻度写真' } as Record<string, string>,
  kindMatch(n: TreeNode, kind: string) {   // 行 n が種類 kind に当たるか
    const tag = TreeView.FLAG_FIELDS[kind];
    if (!tag) return TreeView.kindKey(n) === kind;
    if (n.isFolder || n.isGroup || n.hasKids) return false;
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
    const fd = i === undefined ? null : AppState.files[i];
    return !!(fd?.fields?.some(([t, v]) => t === tag && String(v).trim() === '1'));
  },
  // ファイルの行の形式 (KINDS の鍵)。フォルダ・分類の行は ''
  kindKey(n: TreeNode) {
    if (n.isFolder || n.isGroup || n.hasKids) return '';
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
    const fd = i === undefined ? null : AppState.files[i];
    const k = Icons.kindOf(fd ? fd.name : n.text);
    for (const key of Object.keys(TreeView.KINDS)) if (TreeView.KINDS[key].kinds.includes(k)) return key;
    return 'other';
  },
  // 形式ごとのファイルの数 (ボタンに出す。ツリーを組み直すまで覚えておく)
  _kindCounts: null as null | { nodes: TreeNode[]; counts: Record<string, number> },
  kindCounts() {   // 種類ごとのファイルの数 (覚えて使い回す)
    const c = TreeView._kindCounts;
    if (c && c.nodes === TreeView.nodes) return c.counts;
    const counts: Record<string, number> = {};
    for (const n of TreeView.nodes) {
      const k = TreeView.kindKey(n); if (k) counts[k] = (counts[k] || 0) + 1;
      if (k === 'photo') for (const f of Object.keys(TreeView.FLAG_FIELDS)) if (TreeView.kindMatch(n, f)) counts[f] = (counts[f] || 0) + 1;   // 【追加 0.1045】
    }
    TreeView._kindCounts = { nodes: TreeView.nodes, counts };
    return counts;
  },
  filtering() { return !!(TreeView.filterText || TreeView.kindFilter); },   // 検索の文字か形式で絞っているか
  // 【追加 0.902】ファイルの行の実際のファイル名 (小文字)。フォルダ・分類の行と、ファイルの記録の無い行は ''
  fileNameOf(n: TreeNode) {
    if (n.isFolder || n.isGroup || n.hasKids) return '';
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
    const fd = i === undefined ? null : AppState.files[i];
    return fd && fd.type !== 'folder' && fd.name ? fd.name.toLowerCase() : '';
  },
  // 【追加 0.939】照合用の文字。濁点が結合文字で書かれた名前 (NFD) と、ふつうに打った検索語 (NFC) を同じに扱う (937-10)。
  //   入力のたびに全部の行を正規化しないよう、行ごとに覚えておく (表示名・ファイル名が変わったときだけ作り直す)
  // 【変更 0.1153】NFC を NFKC に。全角の英数字 (日本語入力のままの「ｐ０００１」「ＤＷＧ」)・半角のカナ・「Ｎｏ．５」のような管理項目の値も
  //   ふつうの字と同じに扱う (本文で探す common/delivery/fulltext・図面の文字を探す cad-measure と同じ。0.1153 のレビューの R3)。NFKC は NFD の濁点もまとめる
  searchKey(s: string) { return String(s || '').normalize('NFKC').toLowerCase(); },
  keysOf(n: TreeNode) {   // 検索で比べる字
    const name = TreeView.fileNameOf(n);
    const src = n.text + '\u0000' + name;
    if (n.keySrc !== src) { n.keySrc = src; n.keyText = TreeView.searchKey(n.text); n.keyFile = name ? TreeView.searchKey(name) : ''; }
    // 【追加 0.1060】管理項目の値。ファイルの記録の fields (管理項目一覧表と同じもの) が変わったときだけ作り直す
    const fl = TreeView.fieldsOf(n);
    if (n.keyFieldSrc !== fl) { n.keyFieldSrc = fl; n.keyFields = fl?.length ? fl.map(([, val]) => TreeView.searchKey(val)).join('\u0001') : ''; }
    return n;
  },
  // 【追加 0.1060】ファイルの行の管理項目 ([項目名, 値] の並び)。フォルダ・分類の行と、管理ファイルに載っていないファイルは null
  fieldsOf(n: TreeNode): [string, string][] | null {
    if (n.isFolder || n.isGroup || n.hasKids) return null;
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
    const fd = i === undefined ? null : AppState.files[i];
    return fd?.fields?.length ? fd.fields : null;
  },
  // 【追加 0.1060】管理項目の値で合ったものの最初の 1 つを「項目名: 値」で返す (値は 40 字まで)
  fieldHit(n: TreeNode, v: string) {
    const fl = n.keyFieldSrc;
    if (!fl) return '';
    for (const [name, val] of fl) {
      if (TreeView.searchKey(val).includes(v)) return name + ': ' + clipText(val, 40);
    }
    return '';
  },
  // ツリーを検索の文字と種類で絞る (当たったものの親も出す)
  filter(q: string, { scroll = 'top' }: { scroll?: string } = {}) {
    const v = TreeView.searchKey((q || '').trim());
    TreeView.filterText = v;
    const nodes = TreeView.nodes;
    const kind = TreeView.kindFilter;
    if (!v && !kind) {
      for (const n of nodes) n.match = true;
      TreeView.showHits(-1);   // 【追加 0.206】
      TreeView.rebuild();
      updateNavState();  // 0.230: 検索解除後の送り範囲と件数を更新
      return 0;
    }
    let hits = 0, fileHits = 0;
    // 【変更 0.838】形式で絞るときは、ファイルの行だけが合う (フォルダ・分類は中に合うものがあれば出る)。
    // 「中を全部出す」のときは、名前の合ったフォルダ・分類の下のファイルも合うことにする
    const inside = new Uint8Array(nodes.length);
    nodes.forEach((n, i) => {
      // 【修正 0.902】ファイルの行は、実際のファイル名でも当てる。管理 XML に表題のあるファイルはツリーの表示名が表題に
      // なるので、0.901 までは P0000001.JPG・M0001_01.PDF のようなファイル名を打っても 1 件も当たらなかった (0.877 のレビューの U1)
      // 【変更 0.939】表示名・ファイル名・検索語を同じ NFC にしてから比べる (937-10)
      const k = v ? TreeView.keysOf(n) : n;
      const byName = !v || k.keyText!.includes(v) || (!!k.keyFile && k.keyFile.includes(v));
      // 【追加 0.1060】名前で合わなければ、管理項目の値でも当てる (値をまたいで合わないよう、つなぎの字は検索語に無い \u0001)
      const byField = !byName && TreeView.fieldMatch && !!k.keyFields && k.keyFields.includes(v);
      n.hitField = byField ? TreeView.fieldHit(n, v) : '';
      const own = byName || byField;
      const up = n.parent >= 0 && inside[n.parent] === 1;
      if (TreeView.deepMatch && v && n.hasKids && (own || up)) inside[i] = 1;
      const isFile = !n.isFolder && !n.isGroup && !n.hasKids;
      if (kind) n.match = isFile && TreeView.kindMatch(n, kind) && (own || (TreeView.deepMatch && up));
      else n.match = own || (TreeView.deepMatch && up);
      if (n.match) { hits++; if (isFile) fileHits++; }
    });
    TreeView.showHits(fileHits);   // 【追加 0.206】
    // 後ろから走査して「子孫に一致があれば自分も表示」を伝播させる
    for (let i = nodes.length - 1; i >= 0; i--) {
      if (nodes[i].match && nodes[i].parent >= 0) {
        let p = nodes[i].parent;
        while (p >= 0 && !nodes[p].match) { nodes[p].match = true; nodes[p].collapsed = false; p = nodes[p].parent; }
        if (p >= 0) nodes[p].collapsed = false;
      }
    }
    // 一致したフォルダの直下は開いて見せる
    for (const n of nodes) if (n.match && n.hasKids) n.collapsed = false;
    TreeView.rebuild();
    const sid = TreeView.selectedId;
    const selected = sid ? TreeView.idIndex.get(sid) : undefined;
    if (scroll === 'selected' && sid && selected !== undefined && TreeView._visPos[selected] >= 0) TreeView.select(sid, true);   // 【変更 0.853】0.852 までは visible.includes
    else {
      TreeView._wantScroll = false;   // 【追加 0.853】位置はここで決める。予約してあった「選んだ行まで」のスクロールで上書きしない
      if (scroll !== 'keep') { if (TreeView.rootEl) TreeView.rootEl.scrollTop = 0; TreeView.renderWindow(true); }
    }   // 【変更 0.768】'keep' は位置を呼び出し側が決める (TreeMode.reorder)
    updateNavState();  // 0.230: 絞り込み後の送り範囲と件数を更新
    return hits;
  }
};
// 【追加 0.306】型 (中身は TreeView_ のとおり。後から足す値はここに足す)
export type TreeViewType = typeof TreeView_ & {
  searchHits: number;
};
export const TreeView: TreeViewType = TreeView_ as TreeViewType;

// -------------------------------------------------------------------------------------------------
export function initTrees(treeDataNodes: TreeDataNode[]) {
  TreeView.build(treeDataNodes);
  pageEl('start-screen').style.display = 'none';
  pageEl('workspace').style.opacity = '1';
  pageEl('workspace').removeAttribute('inert');   // 【追加 0.903】起動画面のあいだ止めていた Tab を戻す (0.877 のレビューの K5。HTML の側で inert を付けてある)
  pageEl('toolbar').classList.add('ready');
  pageEl('statusbar').classList.add('ready');
}
/* 【追加 0.964】initTrees の逆。成果品を表示している所から別の成果品を読み始めるとき (電子成果品として開き直す)、起動画面に戻して
 *  進み具合・中止 (Esc)・失敗の知らせを見えるようにする。0.963 は起動画面を隠したまま読み、空の画面のまま止められなかった (0.963 のレビュー A-1) */
export function showStartScreen() {
  pageEl('start-screen').style.display = '';
  pageEl('workspace').style.opacity = '0';
  pageEl('workspace').setAttribute('inert', '');
  pageEl('toolbar').classList.remove('ready');
  pageEl('statusbar').classList.remove('ready');
}
