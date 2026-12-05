import { showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import type { FileRec } from '../base/file-rec';
import { showPreview } from './show-preview';
import { TreeMode } from '../delivery/class-tree';
import { TreeView } from './tree-view';
import { updateNavState } from './history-nav';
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
export function treeNeighborIndex(dir: number) {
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
  for (let k = (TreeView.idIndex.get(curId) ?? -1) + dir; k >= 0 && k < nodes.length; k += dir) {
    const n = nodes[k];
    if (!n.match) continue;
    const idx = AppState.fileIdMap.get(n.id) ?? -1;
    if (idx < 0) continue;
    // 【追加 0.461】送る範囲が「ファイルだけ」のときは、フォルダ (分類のまとまり) の行を飛ばす
    if (NavScope.mode === 'files' && AppState.files[idx] && AppState.files[idx].type === 'folder') continue;
    return idx;
  }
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
  init() {
    try { const v = localStorage.getItem(NavScope.KEY); if (v === 'folder' || v === 'tree' || v === 'files') NavScope.mode = v; } catch (e) {}
  },
  set(mode: string) {
    NavScope.mode = mode === 'tree' || mode === 'files' ? mode : 'folder';
    try { localStorage.setItem(NavScope.KEY, NavScope.mode); } catch (e) {}
    try { updateNavState(); } catch (e) {}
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
    const kids = (TreeMode.childIds && TreeMode.childIds.get(pid)) || [];
    const all = kids.filter((id: string) => {
      if (!AppState.fileIdMap.has(id)) return false;
      const d = AppState.files[AppState.fileIdMap.get(id)!];
      return !!d && d.type !== 'folder';
    });
    return { all, ids: all.filter((id: string) => NavScope.matches(id)) };
  },
  matches(id: string) {
    if (TreeView.idIndex && TreeView.idIndex.has(id)) {
      const n = TreeView.nodes[TreeView.idIndex.get(id)!];
      if (n && !n.match) return false;
    }
    return true;
  },
  files() {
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
// ツリーがまだ無いときの保険。ここも 0.138 でフォルダを飛ばさなくした。
// 【変更 0.202】送る範囲が「同じフォルダ」のときは NavScope に従い、端では知らせて止まる。
// 【追加 0.461】「ファイルだけ」で別のフォルダへ入るときに、その名前を覚える (TouchUI.updateFilePos が出す)
// 【追加 0.462】送りの端の知らせ。押しっぱなしで同じ知らせが続かないよう、1.5 秒に 1 回だけ出す
let lastEndToast = 0;
function endToast(msg: string) {
  const now = Date.now();
  if (now - lastEndToast < 1500) return;
  lastEndToast = now;
  showToast(msg, 'warn');
}
function noteCross(to: number) {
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
export function navStep(dir: number, opts: { noSettle?: boolean } = {}): Promise<unknown> {
  const go = (i: number) => showPreview(i, opts.noSettle ? { noSettle: true } : {});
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
export function navPrev(opts: { noSettle?: boolean } = {}) { return navStep(-1, opts); }
export function navNext(opts: { noSettle?: boolean } = {}) { return navStep(1, opts); }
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
  init() {
    try { const v = localStorage.getItem(NavHold.KEY); if (v === 'skip' || v === 'show') NavHold.mode = v; } catch (e) {}
  },
  set(mode: string) {
    NavHold.mode = mode === 'skip' ? 'skip' : 'show';
    try { localStorage.setItem(NavHold.KEY, NavHold.mode); } catch (e) {}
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
// =================================================================================================
// 【追加 0.148】参考図の逆引き索引
//
// 管理XMLには「この写真の参考図は ○○.jpg」という向きしか書かれていない。
// 画面で出したいのは逆向き —— 参考図を開いたときの「この図を参照している
// 写真」—— なので、全ファイルを 1 回走査して逆引きの Map を作る。
//
// ● ファイル名の正規化について
//   XML の参考図ファイル名は、フォルダ付き (PHOTO/REF/位置図.JPG) で
//   書かれていることがある。一方 AppState.fileNameMap の鍵はファイル名
//   だけ (位置図.jpg) なので、そのままでは一致せず「参考図が見つかりま
//   せん」になる。区切り (/ と \) より後ろだけを取り出し、前後の空白を
//   落として小文字に揃える。全角空白は refFiles を作る時点 (XML 解析)
//   で半角にしてあるので、ここでは触らない。
//
// ● 索引の値を添字にした理由
//   ファイルの id ではなく AppState.files の添字 (Index) にした。画面側の
//   showPreview() が添字を受け取るので、そのまま渡せる。添字は files を
//   並べ替えた後に確定し、それ以降に files へ増えるのは分類ツリー用の
//   擬似フォルダ (末尾へ push) だけなので、既存の添字はずれない。
// =================================================================================================
export function normRefName(name: string | null | undefined) {
  if (!name) return '';
  let t = String(name).trim();
  // フォルダ付きで書かれていたら、ファイル名だけにする
  const cut = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  if (cut >= 0) t = t.slice(cut + 1);
  return t.trim().toLowerCase();
}
// -------------------------------------------------------------------------------------------------
// AppState.files の並べ替えと fileIdMap / fileNameMap の構築が終わった後に
// 1 回だけ呼ぶ。走査量は (ファイル数 + 参考図の記載数) で O(n)。
// 【追加 0.279】名前 (normRefName の形) からファイルの添字を引く (コードレビュー_0277 の R1)。
// 成果品が 1 つのときは今までどおり AppState.fileNameMap。INDEX_*.XML のある成果品を 2 つ以上開いたときは、
// from (参照元の添字) と同じ成果品の中のものだけを返す (別の成果品の同じ名前の図を指さない)。無ければ -1
// 【追加 0.280】ファイルのパス (customPath) から成果品の根 (deliveryOf と同じ形) を引く。ツリーの id を作る前に使う
export function deliveryOfPath(customPath: string | null | undefined) {
  return deliveryOf(['root'].concat(String(customPath || '').split('/').filter(p => p !== '').slice(1)).join('/'));
}
export function deliveryOf(id: string | null | undefined) {
  const s = String(id || '');
  let d = AppState.deliveryCache.get(s);
  if (d !== undefined) return d;
  d = 'root/';
  for (const r of AppState.deliveryRoots) if (s.startsWith(r) && r.length > d.length) d = r;
  AppState.deliveryCache.set(s, d);
  return d;
}
// 【追加 0.622】参考図の鍵。フォルダ付きで書かれていればフォルダも残す (区切りは /、先頭の ./ と / は外す、小文字)。
// 0.621 までは normRefName でファイル名だけにしてから引いていたので、A/map.jpg と B/map.jpg があると、
// B/map.jpg と書かれていても先に見つかった A の図を開いていた (第 3 回の別レビューの R7)
export function refKey(raw: string | null | undefined) {
  if (!raw) return '';
  const parts = String(raw).trim().replace(/\\/g, '/').split('/').map(x => x.trim()).filter(x => x !== '' && x !== '.');
  return parts.join('/').toLowerCase();
}
// 【追加 0.622】ファイルの鍵 (成果品の根からのパス、小文字)。札の基準に使う。refIndexOf で引くとそのファイルだけに当たる
export function refKeyOfFile(f: FileRec | null | undefined) {
  if (!f) return '';
  const id = String(f.id || '');
  const d = deliveryOf(id);
  return (id.startsWith(d) ? id.slice(d.length) : id).toLowerCase();
}
// 【変更 0.622】key は refKey の形 (フォルダ付きでもよい)。決め方 (第 3 回の別レビューの R7):
//   1. 同じ名前のファイルを候補にする。成果品が 2 つ以上なら、参照元と同じ成果品の中だけ (0.279 から)
//   2. フォルダ付きなら、パスの後ろがそのフォルダと名前に合う候補がちょうど 1 つのときそれ。2 つ以上なら決めない (-1)。
//      1 つも合わなければ (成果品の根からの書き方でないなど) 3 へ
//   3. 名前だけで引くのは、候補がちょうど 1 つのとき。2 つ以上なら、参照元の写真のフォルダの隣の DRA
//      (写真管理基準の参考図のフォルダ。PHOTO/PIC の写真なら PHOTO/DRA) の中にちょうど 1 つあればそれ。ほかは決めない (-1)
//   0.621 までは名前だけで引き、同じ名前が何件あっても 1 つを選んで返していた
export function refIndexOf(key: string, from: number) {
  if (!key) return -1;
  const name = key.slice(key.lastIndexOf('/') + 1);
  let cands = (AppState.fileNameAll.get(name) || []).filter(i => !!AppState.files[i]);
  const f = AppState.files[from];
  if (AppState.deliveryRoots.length >= 2 && f) {
    const d = deliveryOf(f.id);
    cands = cands.filter(i => deliveryOf(AppState.files[i].id) === d);
  }
  if (cands.length === 0) return -1;
  const idOf = (i: number) => String(AppState.files[i].id || '').toLowerCase();
  if (key.includes('/')) {
    const tail = '/' + key;
    const hits = cands.filter(i => idOf(i).endsWith(tail));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return -1;
  }
  if (cands.length === 1) return cands[0];
  if (!f) return -1;
  const fid = String(f.id || '').toLowerCase(), dir = fid.slice(0, fid.lastIndexOf('/'));
  const dra = dir.slice(0, dir.lastIndexOf('/') + 1) + 'dra/';
  const inDra = cands.filter(i => idOf(i).startsWith(dra));
  return inDra.length === 1 ? inDra[0] : -1;
}
export function buildRefIndex() {
  AppState.refByMap.clear();
  AppState.refMissing = [];
  // 正規化した名前 → 管理XMLに書かれていたとおりの綴り。欠落を知らせる
  // ときはこちらを出す。小文字に均した名前を見せても、利用者は XML や
  // フォルダの中でそれを探せない。
  const rawOf = new Map();
  AppState.files.forEach((f, index) => {
    if (!f || !f.refFiles || f.refFiles.length === 0) return;
    // 同じ写真が同じ図を 2 回挙げていても 1 回だけ数える
    const seen = new Set();
    f.refFiles.forEach(raw => {
      const key = normRefName(raw);
      if (!key || seen.has(key)) return;
      seen.add(key);
      if (!rawOf.has(key)) rawOf.set(key, String(raw).trim());
      let list = AppState.refByMap.get(key);
      if (!list) { list = []; AppState.refByMap.set(key, list); }
      list.push(index);
    });
  });
  // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図を
  // 数える。これは成果品の不備なので、読み込みが終わった時点で 1 度だけ
  // 知らせる。押してみるまで分からない、という状態を避ける。
  // 【変更 0.280】成果品を 2 つ以上開いたときは、写真ごとに同じ成果品の中で引けるかを見る (コードレビュー_0279 の
  // C4・Codex R5)。0.279 は全体の名前で見ていたので、A に無い参考図でも B に同じ名前の図があると数えなかった
  // (開こうとすると「見つかりませんでした」になる)。数えるのは成果品ごとに 1 回で、名前に成果品のフォルダ名を添える
  // 【変更 0.622】写真ごとに、書かれたとおりの鍵 (refKey。フォルダ付きならフォルダも) で引けるかを見る。
  // 同じ名前の図が 2 つ以上あって決められないものも、開けないので数える (R7)
  const multi = AppState.deliveryRoots.length >= 2;
  AppState.refByMap.forEach((list, key) => {
    const seen = new Set<string>();
    for (const i of list) {
      for (const r of AppState.files[i].refFiles) {
        const k = refKey(r);
        if (normRefName(r) !== key || refIndexOf(k, i) >= 0) continue;
        const d = multi ? deliveryOf(AppState.files[i].id) : '';
        if (seen.has(d + '|' + k)) continue;
        seen.add(d + '|' + k);
        const raw = String(r).trim() || rawOf.get(key) || key;
        if (!multi) { AppState.refMissing.push(raw); continue; }
        const dn = d === 'root/' ? (((AppState as any).projectInfo && (AppState as any).projectInfo.folder) || '成果品') : d.replace(/\/$/, '').split('/').pop();
        AppState.refMissing.push(dn + ' の ' + raw);
      }
    }
  });
}
// -------------------------------------------------------------------------------------------------
// 参考図 → その図を参照している写真。Index の配列を返す (無ければ空配列)。
// 呼び出し側が並べ替えても索引が壊れないよう、控えを返す。
export function refSourcesOf(fileObj: FileRec | null | undefined) {
  if (!fileObj || !fileObj.name) return [];
  const key = normRefName(fileObj.name);
  const list = AppState.refByMap.get(key);
  if (!list) return [];
  // 【変更 0.279】成果品が複数あるときは、この図を引き当てる写真 (同じ成果品のもの) だけ (コードレビュー_0277 の R1)
  // 【変更 0.622】成果品が 1 つでも、書かれた参考図 (フォルダ付きならそのフォルダ) がこの図に当たる写真だけ (R7)
  const me = AppState.fileIdMap.get(fileObj.id);
  if (me === undefined) return list.slice();
  return list.filter(i => (AppState.files[i].refFiles || []).some(r => normRefName(r) === key && refIndexOf(refKey(r), i) === me));
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.152】ツリーの行末に付ける参考図の印。
//   🗺️     この写真は参考図を持つ
//   📷 n   この図を n 枚の写真が参照している
// 逆引き索引 (buildRefIndex) が出来た後でないと枚数が分からないので、
// 呼べるのはツリーを組み終えた後だけ。
//
// 【重要】素の文字列を返す。ツリーのノードの text は HTML ではない。
// buildNativeTreeData が jsTreeNode.text から
//   rawText = text.replace(/<[^>]*>?/gm, '')
// でタグを落として作っており、描画側もその素の文字列を出す。ここで
// <span> を返すと、行に生のタグがそのまま並ぶ (実測で確認)。
export function treeRefMark(f: FileRec | null | undefined) {
  if (!f) return '';
  if (f.hasRef) return '  🗺️';
  const n = refSourcesOf(f).length;
  return n > 0 ? '  📷' + n : '';
}
