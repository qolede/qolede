import { showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import { showPreview } from './show-preview';
import { TreeMode } from '../delivery/class-tree';
import { TreeView } from './tree-view';
import { updateNavState } from './history-nav';
import { PhotoAhead } from './photo-ahead';   // 【追加 0.2101】
// -------------------------------------------------------------------------------------------------
// 【新設 0.137】← / → (と ◀ ▶ の帯) の移動先を、いま画面に出ている
// ツリーの並び順で決める。
//
// AppState.files は読み込みの最後に「フォルダ表示のツリー順」へ
// 並べ替えている (buildDirectoryAndMetadata の sortedTreeIds)。
// そのためフォルダ表示のときは配列の並び = 画面の並びで、
// 添字を ±1 する従来のやり方でも隣の行に移れていた。
//
// ところが v0.96 で既定を分類表示にしたあと、この前提が崩れていた。
// 分類表示は管理 XML の分類項目 (打合せ簿種類・写真区分など) で
// ファイルを並べ直した別の木で、AppState.files の並びとは一致しない。
// 実測 (手元の成果品 / ファイル 757 件) では、
// 画面の並びと配列の並びが同じ位置にあるのは 306 件だけで、
// 「→ で次の行に移れる」のは 756 回中 699 回。残り 57 回は
// 関係のない行へ飛んでいた (例: 打合せ簿の最後の SFC から → を
// 押すと、画面では次が M0004_01.PDF なのに M0001_01.PDF へ跳ぶ)。
//
// そこで TreeView.nodes (画面の木を行きがけ順に並べたもの) をたどる。
//   ・折りたたまれている枝の中も対象にする。移動先を選ぶと
//     TreeView.select(id, true) が祖先を自動で開いてくれるので、
//     「見えていない行に飛んだ」ことにはならない。
//   ・検索で絞り込んでいるときは、隠れている行 (match=false) を飛ばす。
//   ・【変更 0.138】フォルダ (分類表示のグループ行を含む) も移動先にする。
//     0.137 まではファイルだけを移動先にしていたので、ツリーで隣に
//     見えているフォルダを飛び越していた。フォルダを選んだときは
//     右ペインにその配下の一覧が出るので、行を 1 つずつ順に見ていく
//     ぶんには飛ばす理由がない。
// ツリーがまだ無いときだけ、従来の AppState.files 順に落とす。
export function treeNeighborIndex(dir: number, peek = false) {   // 【変更 0.2101】peek: 何も動かさずに求めるだけ (分類をまたいだ知らせを出さない)
  const nodes = TreeView.nodes;
  if (!nodes || !nodes.length || !TreeView.idIndex.size) return undefined;
  // 【修正 0.139】起点の決め方と、見つからなかったときの戻り値を直した。
  //  ・プレビュー中の行を第一候補、ツリーの選択を第二候補にする。
  //    (表示モードを切り替えた直後など、片方だけ今のツリーに載って
  //     いないことがある)
  //  ・どちらも載っていないときは undefined ではなく -1 を返す。
  //    undefined は呼び出し側で「ツリーが無い」の合図として使われ、
  //    AppState.files の添字順へ落ちてしまうため。配列の並びは
  //    分類表示の画面の並びと一致しないので、そこへ落ちると
  //    0.137 で直した「関係のない行へ飛ぶ」が再発する。
  const cur = AppState.files[AppState.currentIndex];
  let curId = null;
  if (cur && TreeView.idIndex.has(cur.id)) curId = cur.id;
  else if (TreeView.selectedId != null && TreeView.idIndex.has(TreeView.selectedId)) curId = TreeView.selectedId;
  if (curId == null) return -1;
  // 【追加 0.1041】写真から送るときは、分類 (写真区分・工種・種別・細別) のまとまりの行を飛ばして次の写真へ進む
  //   (使う人の目で通しで使った確認_1011 の #2)。0.1040 までは「ツリーの順 (フォルダにも止まる)」の既定で分類の段ごとに止まり、
  //   写真 14 枚を見るのに → を 38 回押した。実在のフォルダ (PHOTO → REGISTER など) と、写真でないファイルの前の分類には今までどおり止まる
  const fromPhoto = !!cur && cur.id === curId && cur.type === 'image';
  let skipped = -1;   // 飛ばした分類の行のうち最初のもの (その先が写真でなければ、そこに止まる)
  for (let k = (TreeView.idIndex.get(curId) ?? -1) + dir; k >= 0 && k < nodes.length; k += dir) {
    const n = nodes[k];
    if (!n.match) continue;
    const idx = AppState.fileIdMap.get(n.id) ?? -1;
    if (idx < 0) continue;
    // 【追加 0.461】送る範囲が「ファイルだけ」のときは、フォルダ (分類のまとまり) の行を飛ばす
    if (NavScope.mode === 'files' && AppState.files[idx] && AppState.files[idx].type === 'folder') continue;
    if (fromPhoto && NavScope.mode === 'tree' && n.isGroup) { if (skipped < 0) skipped = idx; continue; }
    if (skipped >= 0 && AppState.files[idx] && AppState.files[idx].type !== 'image') return dir > 0 ? skipped : idx;
    if (skipped >= 0 && !peek) noteGroupCross(idx);
    return idx;
  }
  if (skipped >= 0) return skipped;
  return -1;   // ツリーはあるが、この向きにはもう行が無い
}
// -------------------------------------------------------------------------------------------------
// -------------------------------------------------------------------------------------------------
// 【追加 0.202】ファイル送りの範囲 (NavScope)。UI改善提案_0199 の 6.2。
//   'folder' (既定) … 今のファイルと同じフォルダ (分類表示では同じ分類) のファイルだけを、
//                     ツリーの並びで送る。端では止まる。写真を続けて見ている途中で、
//                     隣のフォルダの一覧へ飛ばないようにするため。
//   'tree'          … 0.201 までと同じ。ツリーの並びで、フォルダも含めて送る。
// フォルダ (一覧) を表示しているときは、どちらでもツリーの並びで送る。
// 検索で絞り込んでいるときは、隠れているファイルを飛ばす。
// 【追加 0.461】'files' … ツリーの並びで、フォルダの行を飛ばしてファイルだけを送る。フォルダの端では隣のフォルダの
//                     最初のファイルへ続けて進み、またいだときは操作盤の位置の表示に「→ フォルダ名」を少し出す
//                     (操作性の改善案_0418 の 1-I。既定は今までどおり 'tree'。作者の決め)。
export const NavScope = {
  KEY: 'edeliv-viewer-nav-scope',
  mode: 'tree',   // 【変更 0.224】既定をツリーの順に (作者の依頼)
  cross: '',      // 【追加 0.461】「ファイルだけ」でフォルダをまたいだときに出す、入ったフォルダの名前
  crossUntil: 0,
  init() {   // 保存した、前後に移る範囲を読む
    try { const v = localStorage.getItem(NavScope.KEY); if (v === 'folder' || v === 'tree' || v === 'files') NavScope.mode = v; } catch {}
  },
  set(mode: string) {   // 前後に移る範囲を替えて保存する
    NavScope.mode = mode === 'tree' || mode === 'files' ? mode : 'folder';
    try { localStorage.setItem(NavScope.KEY, NavScope.mode); } catch {}
    try { updateNavState(); } catch {}
  },
  // 今のファイルと同じフォルダのファイルの id (ツリーの並び)。範囲を作れないときは null。
  // 【変更 0.939】検索で絞る前の並び (all) と、検索に一致するもの (ids) を分けて返す (937-09)。
  //   0.938 までは一致するものだけを返したので、表示中のファイルが検索で外れると今の位置が分からず、
  //   ツリー全体の送りに落ちて、別のフォルダへ進んでいた。
  scope(): { all: string[]; ids: string[] } | null {
    const f = AppState.files[AppState.currentIndex];
    if (!f || f.type === 'folder' || !TreeMode.parentIds) return null;
    const pid = TreeMode.parentIds.get(f.id);
    if (!pid) return null;
    const kids = (TreeMode.childIds?.get(pid)) || [];
    const all = kids.filter((id: string) => {
      if (!AppState.fileIdMap.has(id)) return false;
      const d = AppState.files[AppState.fileIdMap.get(id)!];
      return !!d && d.type !== 'folder';
    });
    return { all, ids: all.filter((id: string) => NavScope.matches(id)) };
  },
  matches(id: string) {   // id の行が検索に一致しているか (絞っていないときは一致とみなす)
    if (TreeView.idIndex?.has(id)) {
      const n = TreeView.nodes[TreeView.idIndex.get(id)!];
      if (n && !n.match) return false;
    }
    return true;
  },
  files() {   // 前後に移る相手 (同じフォルダーで検索に一致するファイル) の id (無ければ null)
    const s = NavScope.scope();
    return s ? s.ids : null;
  },
  // 【変更 0.230】表示と移動で、実際に適用される範囲を共有する。
  // 【変更 0.939】表示中のファイルが検索で外れていても、同じフォルダの範囲のままにする (index は -1、at は絞る前の位置)。
  effective(): { mode: 'tree' } | { mode: 'folder'; ids: string[]; index: number; all: string[]; at: number } {
    if (NavScope.mode !== 'folder') return { mode: 'tree' };
    const s = NavScope.scope();
    const f = AppState.files[AppState.currentIndex];
    if (!s || !f) return { mode: 'tree' };
    const at = s.all.indexOf(f.id);
    if (at < 0) return { mode: 'tree' };
    return { mode: 'folder', ids: s.ids, index: s.ids.indexOf(f.id), all: s.all, at };
  },
  // 同一範囲で送る場合だけ位置を返す (ツリー順に局所件数を混ぜない)。
  // 【変更 0.939】表示中のファイルが検索で外れているときは、位置を出さない。
  position() {
    const scope = NavScope.effective();
    return scope.mode === 'folder' && scope.index >= 0 ? { i: scope.index + 1, n: scope.ids.length } : null;
  },
  // 隣の添字。範囲を使わないときは undefined、端なら -1。
  // 【変更 0.939】絞る前の並びで今の位置から進み、検索に一致する最初のファイルを返す。
  neighbor(dir: number) {
    const scope = NavScope.effective();
    if (scope.mode !== 'folder') return undefined;
    for (let j = scope.at + dir; j >= 0 && j < scope.all.length; j += dir) {
      if (NavScope.matches(scope.all[j])) return AppState.fileIdMap.get(scope.all[j]) ?? -1;
    }
    return -1;
  }
};
// -------------------------------------------------------------------------------------------------
// 【追加 0.462】送りの端の知らせ。押しっぱなしで同じ知らせが続かないよう、1.5 秒に 1 回だけ出す
let lastEndToast = 0;
function endToast(msg: string) {   // 先頭・末尾に着いたことを知らせる (1.5 秒以内に続けては出さない)
  const now = Date.now();
  if (now - lastEndToast < 1500) return;
  lastEndToast = now;
  showToast(msg, 'warn');
}
// 【追加 0.1041】写真から分類を飛ばして次の写真へ進んだとき、操作盤の位置の表示に入った分類の名前を少し出す (「ファイルだけ」と同じ)
function noteGroupCross(to: number) {
  if (!TreeMode.parentIds) return;
  const b = AppState.files[to];
  const pb = b ? TreeMode.parentIds.get(b.id) : undefined;
  if (!pb) return;
  const di = AppState.fileIdMap.get(pb);
  const n = TreeView.nodeAt ? TreeView.nodeAt(pb) : null;
  NavScope.cross = (di !== undefined && AppState.files[di] ? AppState.files[di].name : '') || (n && n.text) || '';
  NavScope.crossUntil = Date.now() + 1500;
}
// 【追加 0.461】「ファイルだけ」で別のフォルダへ入るときに、その名前を覚える (TouchUi.updateFilePos が出す)
function noteCross(to: number) {   // 移る先が別のフォルダなら、その名前をしばらく (1.5 秒) 出すよう控える
  if (NavScope.mode !== 'files' || !TreeMode.parentIds) return;
  const a = AppState.files[AppState.currentIndex], b = AppState.files[to];
  if (!a || !b || a.type === 'folder') return;
  const pa = TreeMode.parentIds.get(a.id), pb = TreeMode.parentIds.get(b.id);
  if (!pb || pa === pb) return;
  const n = TreeView.nodeAt ? TreeView.nodeAt(pb) : null;
  const di = AppState.fileIdMap.get(pb);
  // フォルダの名前 (ツリーの行の文字は「DOCS (15)」のように件数を含むので、記録の名前を先に使う)
  NavScope.cross = (di !== undefined && AppState.files[di] ? AppState.files[di].name : '') || (n && n.text) || '';
  NavScope.crossUntil = Date.now() + 1500;
}
// 【変更 0.464】移る先を開く showPreview の約束 (Promise) を返す。押しっぱなしで「表示しながら送る」(NavHold) が、描き終えるのを待つため。
//   opts.noSettle … 続けて押されても間引かずに開く (NavHold の 'show')
// 送る範囲が「同じフォルダ」のときは NavScope に従い、端では知らせて止まる (0.202)。
// ツリーがまだ無いときは AppState.files の順で送る (0.138 からフォルダも飛ばさない)
function navStep(dir: number, opts: { noSettle?: boolean } = {}): Promise<unknown> {
  PhotoAhead.dir = dir;   // 【追加 0.2101】先に展開する隣の向き
  const go = (i: number) => showPreview(i, opts.noSettle ? { noSettle: true } : {});   // i 番目のファイルを開く
  const sc = NavScope.neighbor(dir);
  if (sc !== undefined) {
    if (sc >= 0) return go(sc);
    endToast(dir < 0 ? 'この一覧の最初のファイルです' : 'この一覧の最後のファイルです');
    return Promise.resolve();
  }
  const t = treeNeighborIndex(dir);
  // 【変更 0.462】ツリーの最初・最後でも知らせる (0.461 までは何も起きず、押せたのかどうか分からなかった)
  if (t !== undefined) {
    if (t >= 0) { noteCross(t); return go(t); }
    if (t === -1) endToast(dir < 0 ? 'ツリーの最初です' : 'ツリーの最後です');
    return Promise.resolve();
  }
  const k = AppState.currentIndex + dir;
  return k >= 0 && k < AppState.files.length ? go(k) : Promise.resolve();
}
/* 【追加 0.2101】navStep が次に開く添字を、何も動かさずに求める (端・無ければ -1)。shell/photo-ahead が隣の写真を先に展開するのに使う */
export function peekNeighborIndex(dir: number): number {
  const sc = NavScope.neighbor(dir);
  if (sc !== undefined) return sc;
  const t = treeNeighborIndex(dir, true);
  if (t !== undefined) return t;
  const k = AppState.currentIndex + dir;
  return k >= 0 && k < AppState.files.length ? k : -1;
}
PhotoAhead.neighbor = peekNeighborIndex;
// 前・次のファイルへ送る
export function navPrev(opts: { noSettle?: boolean } = {}) { return navStep(-1, opts); }
export function navNext(opts: { noSettle?: boolean } = {}) { return navStep(1, opts); }   // 次のファイルへ移る
// -------------------------------------------------------------------------------------------------
// 【追加 0.464】← → ・Space を押しっぱなしにしたときの送り方 (作者の依頼)。⚙ で選ぶ。
//   'skip' (既定) … 止まったところだけ表示 (速い)。途中は選択と位置だけを動かし、0.4 秒ごとに写真を 1 枚見せる (0.461・0.463)
//   'show'        … 1 つずつ表示しながら送る。前のファイルを描き終えてから次へ進み、描いている間に来たキーの自動の繰り返しは
//                   捨てる (溜めない)。写真は前の写真を残して差し替える
export const NavHold = {
  KEY: 'edeliv-viewer-hold-mode',
  mode: 'skip',   // 【変更 0.916】既定を「止まったところだけ表示」に (作者の依頼。0.464〜0.915 は「1 つずつ表示しながら送る」)。保存してある選択はそのまま使う
  busy: false,
  seq: 0,   // 【追加 0.697】送りの要求の世代。最新の要求が終わったときだけ busy を解く
  step: (dir: number, opts?: { noSettle?: boolean }) => navStep(dir, opts),   // 【追加 0.697】送る処理 (試験で差し替える)
  init() {   // 保存した、押し続けたときの動きを読む
    try { const v = localStorage.getItem(NavHold.KEY); if (v === 'skip' || v === 'show') NavHold.mode = v; } catch {}
  },
  set(mode: string) {   // 押し続けたときの動きを替えて保存する
    NavHold.mode = mode === 'skip' ? 'skip' : 'show';
    try { localStorage.setItem(NavHold.KEY, NavHold.mode); } catch {}
  },
  // キーの入口 (shell/start の keydown)。repeat はキーの自動の繰り返しか
  key(dir: number, repeat: boolean) {
    if (NavHold.mode !== 'show') { NavHold.step(dir); return; }
    if (repeat && NavHold.busy) return;   // 描いている間の自動の繰り返しは溜めずに捨てる
    NavHold.busy = true;
    // 【変更 0.697】古い要求の終わりでは busy を解かない。0.680 までは右・左と続けて押し、右が先に終わると、
    // 左を描いている間に左の自動の繰り返しが通った (0.653 のレビューの X41)
    const my = ++NavHold.seq;
    const done = () => requestAnimationFrame(() => { if (my === NavHold.seq) NavHold.busy = false; });   // 描いた絵が画面に出てから次を受ける
    NavHold.step(dir, { noSettle: true }).then(done, done);
  }
};
// -------------------------------------------------------------------------------------------------
// 参考図の対応づけ (normRefName・deliveryOf・refKey・refIndexOf・buildRefIndex・refSourcesOf・treeRefMark など) は
// 0.1007 まではここにあった。0.1008 で delivery/ref-index.ts へ移した
