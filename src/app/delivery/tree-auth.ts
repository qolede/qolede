// 【追加 0.450】ツリーの信憑性確認・改ざん検知の印 (TreeAuth)。
// 0.449 までは 14-pdf-meta-auth.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
import { escapeHtml } from '../base/prelude';
import { AppState } from '../base/app-state';
import { TreeView } from '../shell/tree-view';
import type { FileRec } from '../base/file-rec';
import type { TreeNode } from '../shell/tree-view';
import { PhotoAuth } from './photo-auth';
import type { AuthResult } from './photo-auth';
// =================================================================================================
// 【追加 0.219】ツリーの信憑性確認・改ざん検知の印 (TreeAuth)
//
// 写真の行の末尾に、OK は青地の「OK」、NG は赤地の「NG」、一部未照合は黄地の「一部」を付ける。
// 対象外 (J-COMSIA 方式の値が無い) と読めない写真には付けない。行の文字の色は変えない
// (選んだ行の地や黒の背景で青・赤の文字が読みにくくなるのと、色の見分けにくい人のため)。
// フォルダ・分類の行には、その下の NG の数を「NG 3」と出す (畳んだ枝の中の NG も見つかる)。
//
// 印は調べ終わった写真 (PhotoAuth.cache) にだけ付ける。成果品を開いたとき (最初のファイルの
// スキャン) には調べない (作者の指示。写真をすべて読むと CD やネットワークのフォルダで重い)。
// 開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真に印が付く (lazy、既定)。
// ⚙ の設定で auto を選んだときだけ、ツリーを組み終えた後に裏で 1 枚ずつ調べる。
//
// ツリーは見えている行だけを DOM にしている (TreeView.renderWindow)。結果が出たら、その行と
// 祖先の行が画面にあれば印だけ差し替える (行を作り直すとダブルクリックが効かなくなるため。v0.94)。
// =================================================================================================
export const TreeAuth = {
  KEY: 'edeliv-viewer-tree-auth',
  mode: 'lazy',   // 既定は調べない (作者の指示)
  gen: 0,
  idsOf: new Map<Blob, string[]>(),   // File → その写真のノード id (同じ File を持つ行が複数あることもある)
  // ツリーで写真の信憑性を調べるか (自動・開いたとき) の設定の行を作る
  init() {
    try { const v = localStorage.getItem(TreeAuth.KEY); if (v === 'auto' || v === 'lazy') TreeAuth.mode = v; } catch {}
    const pop = document.getElementById('settings-pop');
    if (!pop) return;
    const r = document.createElement('div');
    r.className = 'set-row';
    r.innerHTML = '<span class="set-label">ツリーの検証の印</span><div class="set-value">' +
      '<label><input type="radio" name="tree-auth" value="lazy"> 開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真に付ける</label>' +
      '<label><input type="radio" name="tree-auth" value="auto"> 成果品を開いたら、裏ですべての写真を調べて付ける</label>' +
      '<span class="set-note">青の OK・赤の NG・黄の「一部」(一部未照合)。対象外の写真には付きません。一覧 (K キー) を一度開けば、すべての写真に付きます。下を選ぶと写真をすべて読むので、CD やネットワークのフォルダでは重くなります</span></div>';
    pop.appendChild(r);
    r.querySelectorAll('input[name="tree-auth"]').forEach((x: any) => {
      x.checked = x.value === TreeAuth.mode;
      x.addEventListener('change', () => {
        if (!x.checked) return;
        TreeAuth.mode = x.value;
        try { localStorage.setItem(TreeAuth.KEY, TreeAuth.mode); } catch {}
        if (TreeAuth.mode === 'auto') TreeAuth.scan(++TreeAuth.gen, AppState.datasetGeneration);
        else TreeAuth.gen++;
      });
    });
  },
  // 成果品のツリーを組み終えたときに呼ぶ
  start() {
    const g = ++TreeAuth.gen;
    TreeAuth.idsOf = new Map();
    AppState.files.forEach(fd => {
      if (!fd || fd.type === 'folder' || !fd.file || !PhotoAuth.isTarget(fd.name)) return;
      const l = TreeAuth.idsOf.get(fd.file);
      if (l) l.push(fd.id); else TreeAuth.idsOf.set(fd.file, [fd.id]);
    });
    if (TreeAuth.mode === 'auto') TreeAuth.scan(g, AppState.datasetGeneration);
    TreeAuth.updateSummary();   // 【追加 0.683】
  },
  // -----------------------------------------------------------------------------------------------
  // 【追加 0.683】下の状態表示の件数 (改良案 U9)。調べ終わった写真 (PhotoAuth.cache) だけを数える。
  // ここから写真を調べることはしない (数えるために読むと、CD やネットワークのフォルダで重い)。
  // 押すと NG・一部未照合だけの一覧を開く (shell/start が AuthList.openNg を繋ぐ)
  _sumFrame: 0,
  summary() {   // 調べた写真・NG・一部だけの数
    const s = { total: 0, checked: 0, ng: 0, part: 0 };
    // 対象外 (J-COMSIA 方式の値が無い普通の写真) は数に入れない (分母からも外す)
    for (const file of TreeAuth.idsOf.keys()) {
      const r = PhotoAuth.cache.get(file);
      if (r && r.status === 'none') continue;
      s.total++;
      if (!r) continue;
      s.checked++;
      if (/^ng/.test(r.status)) s.ng++;
      else if (r.status === 'partial') s.part++;
    }
    return s;
  },
  // ステータスバーの信憑性の数を書き直す (1 こまに 1 回)
  updateSummary() {
    if (TreeAuth._sumFrame) return;
    TreeAuth._sumFrame = requestAnimationFrame(() => {
      TreeAuth._sumFrame = 0;
      const el = document.getElementById('sb-auth');
      if (!el) return;
      const s = TreeAuth.summary();
      // 【変更 0.12246】同じ値は書かない。hidden は同じ値を書いても「変わった」と見張り (shell/touch-ui の fit) に届き、調べている間は毎コマ、
      // ツールバーの並べ直し (配置の測り直し) が走った (写真 1 万枚の一覧で止まりの合計 5.5 秒。速さのレビュー 4 巡目 セット 9)
      if (el.hidden !== !s.checked) el.hidden = !s.checked;
      if (!s.checked) return;
      // 色だけに頼らないよう、記号と「NG」の字を出す (NG は赤地、一部未照合だけなら黄地。ツリーの印と同じ)
      el.classList.toggle('sb-auth-bad', s.ng > 0);
      el.classList.toggle('sb-auth-part', !s.ng && s.part > 0);
      const parts = [];
      if (s.ng) parts.push('NG ' + s.ng);
      if (s.part) parts.push('一部未照合 ' + s.part);
      // 【変更 0.978】まだ調べていない写真があるうちは「NG なし」と言い切らない (UIUX改良案 2)。0.977 までは 1 枚だけ調べたときも
      // 「✓ 信憑性 NG なし (調べた 1 / 8 枚)」と出たので、残りの 7 枚に NG があっても無いように読めた。✓ は全部を調べて NG・一部未照合が無いときだけ
      const rest = Math.max(0, s.total - s.checked);
      const head = parts.length ? '⚠ 信憑性 ' + parts.join('・') : rest ? '信憑性 NG 0' : '✓ 信憑性 NG なし';
      const t = head + (rest ? ' (調べた ' + s.checked + ' / ' + s.total + ' 枚・残り ' + rest + ' 枚は未確認)' : ' (全 ' + s.total + ' 枚を確認)');
      el.classList.toggle('sb-auth-pending', !s.ng && !s.part && rest > 0);
      if (el.textContent !== t) el.textContent = t;
      const tip = '開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真だけを数えています (まだ調べていない写真 ' + (s.total - s.checked) +
        ' 枚は数に入りません。J-COMSIA 方式の値が無い対象外の写真は、調べた後は数から外します)。押すと一覧を開き、まだの写真も調べます';
      if (el.title !== tip) el.title = tip;
    });
  },
  alive(g: number, ds: number) { return g === TreeAuth.gen && ds === AppState.datasetGeneration && TreeAuth.mode === 'auto'; },   // 調べ続けてよいか (別の成果品を開いた・やめたなら false)
  idle() {   // 手の空くのを待つ (0.3 秒まで)
    return new Promise<void>((res) => {
      if ((window as Partial<Window>).requestIdleCallback) requestIdleCallback(() => res(), { timeout: 300 });
      else setTimeout(res, 0);
    });
  },
  // 裏で 1 枚ずつ調べる。ツリーの上から (TreeView.nodes の並び) 調べるので、見えている写真から印が付く
  async scan(g: number, ds: number) {
    await TreeAuth.idle();
    const order: File[] = [];
    const seen = new Set<Blob>();
    const take = (id: string) => {   // 検証の対象になる写真なら、待ちの列に入れる
      const i = AppState.fileIdMap.get(id);
      const fd = i === undefined ? null : AppState.files[i];
      if (!fd || fd.type === 'folder' || !fd.file || seen.has(fd.file) || !PhotoAuth.isTarget(fd.name)) return;
      seen.add(fd.file);
      order.push(fd.file);
    };
    (TreeView.nodes || []).forEach(n => take(n.id));
    AppState.files.forEach(fd => { if (fd) take(fd.id); });
    for (const file of order) {
      if (!TreeAuth.alive(g, ds)) return;
      if (PhotoAuth.cache.has(file)) continue;
      await TreeAuth.idle();
      if (!TreeAuth.alive(g, ds)) return;
      await PhotoAuth.check(file);
    }
  },
  // TreeView.build の後に呼ぶ。フォルダの NG の数を数え直す
  recount() {
    const nodes = TreeView.nodes;
    for (const n of nodes) n.authNg = 0;
    nodes.forEach(n => {
      if (n.hasKids) return;
      const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
      const fd = i === undefined ? null : AppState.files[i];
      const r = fd?.file ? PhotoAuth.cache.get(fd.file) : null;
      if (r && /^ng/.test(r.status)) for (let p = n.parent; p >= 0; p = nodes[p].parent) nodes[p].authNg!++;
    });
  },
  badgeHtml(n: TreeNode) {   // ツリーの行に付ける信憑性の印の HTML
    if (n.hasKids || n.isFolder || n.isGroup) {
      return n.authNg ? '<span class="tree-auth ng" title="この下に信憑性確認・改ざん検知が NG の写真が ' + n.authNg + ' 枚あります">NG ' + n.authNg + '</span>' : '';
    }
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
    const fd = i === undefined ? null : AppState.files[i];
    const r = fd?.file ? PhotoAuth.cache.get(fd.file) : null;
    if (!r) return '';
    if (r.status === 'ok') return '<span class="tree-auth ok" title="信憑性確認・改ざん検知: OK">OK</span>';
    if (/^ng/.test(r.status)) return '<span class="tree-auth ng" title="信憑性確認・改ざん検知: ' + escapeHtml(PhotoAuth.LABEL[r.status]) + '">NG</span>';
    if (r.status === 'partial') return '<span class="tree-auth part" title="信憑性確認・改ざん検知: 一部未照合">一部</span>';
    return '';
  },
  // 写真 1 枚の結果が出たら、その写真のツリーの行に印を付ける
  onResult(file: Blob, r: AuthResult) {
    TreeAuth.updateSummary();   // 【追加 0.683】
    const ids = TreeAuth.idsOf.get(file);
    if (!ids || !TreeView.rootEl) return;
    const touched = new Set<string>();
    for (const id of ids) {
      const idx = TreeView.idIndex.get(id);
      if (idx === undefined) continue;
      touched.add(id);
      if (/^ng/.test(r.status)) {
        for (let p = TreeView.nodes[idx].parent; p >= 0; p = TreeView.nodes[p].parent) {
          TreeView.nodes[p].authNg = (TreeView.nodes[p].authNg || 0) + 1;
          touched.add(TreeView.nodes[p].id);
        }
      }
    }
    if (!touched.size || !TreeView.canvasEl) return;
    for (const row of TreeView.canvasEl.children as HTMLCollectionOf<HTMLElement>) {
      const id = row.dataset.id;
      if (!id || !touched.has(id)) continue;
      const n = TreeView.nodeAt(id);
      if (!n) continue;
      const old = row.querySelector('.tree-auth');
      if (old) old.remove();
      const h = TreeAuth.badgeHtml(n);
      if (h) row.insertAdjacentHTML('beforeend', h);
    }
  },
  // ツリーのプレビュー (ツールチップ) に足す 1 行。調べ終わっていなければ空
  tipHtml(fd: FileRec) {
    if (!fd || !fd.file || !PhotoAuth.isTarget(fd.name)) return '';
    return PhotoAuth.summaryRow(PhotoAuth.cache.get(fd.file), false);
  }
};

