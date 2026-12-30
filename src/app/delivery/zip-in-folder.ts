// =================================================================================================
// 【追加 0.954】フォルダの中の ZIP を開く (ZipInFolder)。作者の依頼 (電子納品_未対応ファイル形式の洗い出し_0952 の #12)。
//   成果品の OTHRS・ORG・打合せ簿の添付などに入っている ZIP は、0.953 まで「対応していません」だった (ZIP を開けるのは、起動画面で
//   選んだ納品 ZIP 1 つだけ。delivery/zip-open)。
//
// 作り:
//   ・ツリーで ZIP を選ぶと、目次 (中のファイルの名前・大きさ) と「中のファイルをツリーに広げる」ボタンを出す。目次だけなら中身は展開しない。
//     勝手には広げない (大きな ZIP のメモリと時間を、利用者が選んだときだけ使う)。
//   ・広げると、ZIP の行がフォルダの行になり、その下に中のフォルダ・ファイルが並ぶ。ファイルはほかのファイルと同じ表示で開ける
//     (写真・PDF・図面・Office・点群など。ZIP の中の ZIP も同じように広げられる)。
//     展開は納品 ZIP と同じ部品 (common/delivery/zip-delivery。1 件ずつ取り出し、合計の上限・危ないパス・暗号化の扱いも同じ)。包みの段
//     (PRODUCT/ など) は外さない。
//   ・中の管理ファイル (INDEX_*.XML など) は読まない (属性・表題・分類は付かない)。中身が電子成果品なら、「電子成果品として開き直す」
//     で、今のフォルダを閉じて納品 ZIP として開ける (delivery/zip-open の ZipOpen.open)。
//   ・広げたファイルの記録は AppState.files の後ろに足す (前からある添字・履歴・参考図の索引は変えない)。
// 画面に触らない部分 (記録とツリーの行を作る zipChildren・目次の数の zipSummary) は delivery/zip-children。試験 tests/unit/zip-in-folder-0954.test.ts。
// 【変更 0.959】LZH (.lzh・.lha)・tar・gz・tar.gz (.tgz)・ifcZIP (.ifczip) も同じように目次を出して広げる (読みは common/archive)。
//   「電子成果品として開き直す」は ZIP だけ (納品 ZIP の部品が ZIP しか読まないため)。試験 tests/unit/archive-0959.test.ts。
// 【変更 0.4841】「電子成果品として開き直す」を LZH・7z・tar・tar.gz にも出す (common/archive の readDeliveryArchive。作者の依頼)。
// =================================================================================================
import { failReason } from '../../common/errors';
import { escapeHtml } from '../../common/text/html';
import { ZipReader } from '../../common/archive/zip';
import type { ZipEntryList } from '../../common/archive/zip';
import { archiveKind, archiveLabel, deliveryKind, listArchive, readArchive } from '../../common/archive/archive';
import type { ArchiveList } from '../../common/archive/archive';
import { showToast } from '../base/prelude';
import { Busy } from '../base/busy';   // 【追加 0.960】
import { AppState, HIDDEN_EXTENSIONS } from '../base/app-state';
import type { FileRec } from '../base/file-rec';
import { isPreviewStale } from '../formats/pdf/pdf-view';
import { showUnsupported } from '../shell/unsupported';
import { ArchiveView } from '../shell/archive-view';   // 【変更 0.1011】0.1010 までは shell/unsupported
import { TreeMode } from './class-tree';
import { TreeView, showStartScreen } from '../shell/tree-view';
import { FileInfo } from '../shell/file-info';
import type { TreeDataNode } from '../shell/tree-view';
import { XmlInTree } from './xml-in-tree';
import { ZipOpen } from './zip-open';
import { askZipPassword } from './zip-password';   // 【追加 0.1118】
import { FileOrder } from '../shell/file-order';
import { ZIP_LIST_ROWS, zipChildren, zipSummary } from './zip-children';
import type { ZipChildren } from './zip-children';
// 【変更 0.1563】zip-children を出し直すのをやめた (使う所は zip-children から直に読んでいた)

const fmtBytes = (n: number) => FileInfo.fmt(n);
// 【変更 0.4841】書庫の種類の呼び名 (archiveLabel) は common/archive に移した (起動画面から開く書庫の知らせと分け合う)

const ZipInFolder = {
  busy: false,
  // 【追加 0.964】展開している書庫と、その待ちの表示・中止。目次を出し直したとき (ほかのファイルを見て戻ったときなど) に、待ちの表示を
  // 付け直す。0.963 は戻ると待ちの表示と「中止」が消え、押しても何も起きないボタンが出た (0.963 のレビュー A-4)
  running: null as { fd: FileRec; label: string; cancel: () => void; busy: ReturnType<typeof Busy.show> | null } | null,
  /* ツリーで選んだ ZIP の目次を出す。ZIP でなければ false (ほかの表示に回す) */
  async show(fd: FileRec, token: number): Promise<boolean> {
    const kind = fd.file ? archiveKind(fd.name) : null;
    if (!fd.file || !kind) return false;
    const label = archiveLabel(kind);
    showUnsupported(label + ' の目次を読んでいます...');
    let entries: ZipEntryList | ArchiveList;
    try { entries = kind === 'zip' ? await ZipReader.listEntriesOfBlob(fd.file) : await listArchive(fd.file, kind); }
    catch (e) {
      if (isPreviewStale(token)) return true;
      showUnsupported(label + ' を読めませんでした。' + (failReason(e) || ''), true);
      return true;
    }
    if (isPreviewStale(token)) return true;
    const s = zipSummary(entries);
    showUnsupported(label + '「' + fd.name + '」: ファイル ' + s.files.length.toLocaleString('ja-JP') + ' 件 (展開すると ' + fmtBytes(s.bytes) + ')');
    const host = document.getElementById('view-unsupported');
    if (!host) return true;
    const box = document.createElement('div');
    box.className = 'qd-zip-in';
    const bar = document.createElement('div');
    bar.className = 'qd-zip-in-bar';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = '中のファイルをツリーに広げる';
    open.title = '中のファイルを取り出して、この ZIP の行の下に並べます。ほかのファイルと同じように開けます';
    const off = !s.files.length || s.bad === s.files.length;
    if (off) open.dataset.off = '1';   // 展開が終わっても使えないままにする
    const run = ZipInFolder.running;
    open.disabled = off || !!run;
    if (run && run.fd !== fd) open.title = 'ほかの書庫 (' + run.fd.name + ') を展開しています。終わってから広げられます';
    open.addEventListener('click', () => { void ZipInFolder.expand(fd); });
    bar.appendChild(open);
    if (s.delivery && deliveryKind(fd.name) && kind !== 'gz') {   // 【変更 0.4841】ZIP だけでなく LZH・7z・tar・tar.gz も
      const again = document.createElement('button');
      again.type = 'button';
      again.textContent = '電子成果品として開き直す';
      again.title = '中に管理ファイル (INDEX_*.XML) があります。今のフォルダを閉じて、この ' + label + ' を電子成果品として開きます (属性・分類も付きます)';
      again.addEventListener('click', () => {
        if (!fd.file || ZipInFolder.busy) return;
        // 【変更 0.964】起動画面に戻してから読む (進み具合・中止・失敗の知らせが見えるように。前の木からは組み直さない。0.963 のレビュー A-1)
        TreeMode.trees = null;
        showStartScreen();
        void ZipOpen.open(fd.file);
      });
      bar.appendChild(again);
    }
    box.appendChild(bar);
    const notes: string[] = [];
    if (s.delivery) notes.push('中に電子成果品の管理ファイルがあります。ツリーに広げたときは管理ファイルの属性は付きません。');   // 【変更 0.4841】ZIP 以外も開き直せる
    if (s.bad) notes.push('取り出せない ' + s.bad.toLocaleString('ja-JP') + ' 件があります (古い圧縮方式・リンクなど)。');
    if (s.encrypted) notes.push('暗号化された ' + s.encrypted.toLocaleString('ja-JP') + ' 件があります。広げるときに合言葉 (パスワード) を聞きます。');   // 【変更 0.1118】
    if (entries.omitted) notes.push('目次の件数の上限を超えるため、' + entries.omitted.toLocaleString('ja-JP') + ' 件は数えていません。');
    if (entries.broken) notes.push('目次が途中で壊れているため、' + entries.broken.toLocaleString('ja-JP') + ' 件は読めませんでした。');
    for (const t of notes) { const p = document.createElement('p'); p.textContent = t; box.appendChild(p); }
    const ul = document.createElement('ul');
    ul.className = 'qd-zip-in-list';
    for (const e of s.files.slice(0, ZIP_LIST_ROWS)) {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.textContent = e.name.replaceAll('\\', '/');
      const z = document.createElement('span');
      z.className = 'qd-zip-in-size';
      const bad = (e as { bad?: string }).bad;
      z.textContent = fmtBytes(e.uSize || 0) + (e.encrypted ? ' (暗号化)' : '') + (bad ? ' (取り出せません: ' + bad + ')' : '');
      li.append(n, z);
      ul.appendChild(li);
    }
    box.appendChild(ul);
    if (s.files.length > ZIP_LIST_ROWS) { const p = document.createElement('p'); p.textContent = 'ほか ' + (s.files.length - ZIP_LIST_ROWS).toLocaleString('ja-JP') + ' 件'; box.appendChild(p); }
    host.appendChild(box);
    if (run && run.fd === fd) { if (run.busy) run.busy.done(); run.busy = Busy.show(host, run.label + '「' + fd.name + '」を展開しています', { cancel: run.cancel, cancelText: '展開をやめます (ツリーには何も足しません)' }); }
    return true;
  },
  /* ZIP の中身を取り出し、ZIP の行の下に広げる */
  async expand(fd: FileRec) {
    if (ZipInFolder.busy || !fd.file) return;
    const zip = fd.file;
    const label = archiveLabel(archiveKind(fd.name));
    const gen = AppState.datasetGeneration;
    const main = document.getElementById('unsupported-main');
    const host = document.getElementById('view-unsupported');
    ZipInFolder.busy = true;
    for (const b of document.querySelectorAll<HTMLButtonElement>('.qd-zip-in-bar button')) b.disabled = true;
    // 【変更 0.960】展開の待ちを共通の待ちの表示 (Busy: 進み具合・経過秒・3 秒後に「中止」) にした (先送りしてきた実装候補_0956 の 5)。
    // 0.959 までは案内の 1 行を書き換えるだけで、大きな書庫を止める手が無かった。止めたら何も足さない (途中まで取り出した分は捨てる)
    let stopped = false;
    // 展開を止める (待ちの表示の「中止」から)
    const cancel = () => { stopped = true; };
    const run = ZipInFolder.running = { fd, label, cancel, busy: host ? Busy.show(host, label + '「' + fd.name + '」を展開しています', { cancel, cancelText: '展開をやめます (ツリーには何も足しません)' }) : null };
    try {
      const base = zip.customPath || zip.name;
      let last = 0;
      // 【追加 0.1118】暗号化した中身があれば、展開の前に合言葉を聞く (delivery/zip-password)
      const password = archiveKind(fd.name) === 'zip' ? await askZipPassword(zip, await ZipReader.listEntriesOfBlob(zip), fd.name) : null;
      if (stopped) throw Object.assign(new Error('中止'), { name: 'ArchiveStopped' });
      const r = await readArchive(zip, base, (i, n) => {
        if (stopped) throw Object.assign(new Error('中止'), { name: 'ArchiveStopped' });
        const now = performance.now();
        if (now - last < 150 || AppState.files[AppState.currentIndex] !== fd) return;
        last = now;
        if (run.busy) run.busy.set(n ? i / n : null, i.toLocaleString('ja-JP') + ' / ' + n.toLocaleString('ja-JP') + ' 件');
      }, password);
      if (stopped) throw Object.assign(new Error('中止'), { name: 'ArchiveStopped' });
      if (gen !== AppState.datasetGeneration || AppState.fileIdMap.get(fd.id) === undefined) return;   // 別の成果品を開いた
      const hides = (x: string, path: string) => XmlInTree.hides(x, HIDDEN_EXTENSIONS, path);   // ツリーに出さないファイルか
      const c = zipChildren(fd.id, fd.name, base, r.files, hides, AppState.files.length, label);
      if (!c.fileCount) {
        showToast(label + '「' + fd.name + '」の中に開けるファイルがありませんでした' + (r.notes.length ? '。' + r.notes.join('。') : ''), 'warning');
        if (main && AppState.files[AppState.currentIndex] === fd) main.textContent = label + '「' + fd.name + '」の中に開けるファイルがありませんでした。';
        return;
      }
      ZipInFolder.apply(fd, c, label);
      if (r.notes.length) showToast(label + ': ' + r.notes.join('。'), 'warning');
      // 開いているのがこの ZIP なら、フォルダの一覧に出し直す (TreeMode.reorder が今の行がフォルダなら出し直す。ほかを開いていれば触らない)
    } catch (e) {
      if (stopped || (e as { name?: string }).name === 'ArchiveStopped') {
        if (host && AppState.files[AppState.currentIndex] === fd) Busy.stopped(host, label + 'の展開', null);
        return;
      }
      console.error(e);
      if (main && AppState.files[AppState.currentIndex] === fd) main.textContent = label + ' を展開できませんでした。' + (failReason(e) || '');
    } finally {
      if (run.busy) run.busy.done();
      ZipInFolder.running = null;
      ZipInFolder.busy = false;
      for (const b of document.querySelectorAll<HTMLButtonElement>('.qd-zip-in-bar button')) { b.disabled = b.dataset.off === '1'; if (!b.disabled && /ほかの書庫/.test(b.title)) b.title = '中のファイルを取り出して、この ZIP の行の下に並べます。ほかのファイルと同じように開けます'; }
    }
  },
  /* 作った記録と行を、今の成果品に足す (ZIP の行はフォルダの行になる) */
  apply(fd: FileRec, c: ZipChildren, label = 'ZIP') {
    const zipName = fd.name;
    fd.type = 'folder';
    fd.file = null;
    fd.attrHtml = fd.tooltip = '<div class="attr-row attr-header">' + escapeHtml(label) + ': ' + escapeHtml(zipName) + '</div>' +
      '<div class="attr-row attr-note">中のファイル ' + c.fileCount.toLocaleString('ja-JP') + ' 件をこの下に広げました (管理ファイルの属性は付きません)。</div>';
    for (const r of c.recs) {
      const i = AppState.files.length;
      AppState.files.push(r);
      AppState.fileIdMap.set(r.id, i);
      if (r.type === 'folder') continue;
      const k = r.name.toLowerCase();
      if (!AppState.fileNameMap.has(k)) AppState.fileNameMap.set(k, i);
      let all = AppState.fileNameAll.get(k);
      if (!all) AppState.fileNameAll.set(k, all = []);
      all.push(i);
    }
    // 元の木 (フォルダ・分類の両方) の ZIP の行に子を付ける。分類の木は表題を付けた写しの行のことがあるので、id で探す
    // 【変更 0.964】上のフォルダ・分類の行の「(n)」も、増えた分 (中のファイルの数 - 書庫の 1) だけ足す。0.963 は書庫の行だけを直し、
    // 「sub (2)」の下に 5 件あるなどと食い違った (0.963 のレビュー A-5)
    const seen = new Set<TreeDataNode>();
    const add = c.fileCount - 1;
    const bump = (n: TreeDataNode) => { if (add) n.text = String(n.text).replace(/  \((\d+)\)$/, (_m, k) => '  (' + (Number(k) + add) + ')'); };   // 枝の見出しの後ろの件数を、増えた分だけ直す
    const walk = (list: TreeDataNode[], up: TreeDataNode[]) => {   // 書庫の行をたどって探し、上の枝の件数も直す
      for (const n of list) {
        if (n.id === fd.id && !seen.has(n)) {
          seen.add(n);
          n.icon = '📁';
          n.children = c.nodes;
          n.text = n.text + '  (' + c.fileCount + ')';
          n.state = { collapsed: false };
          for (const a of up) bump(a);
        } else if (n.children) walk(n.children, up.concat(n));
      }
    };
    if (TreeMode.trees) for (const k of Object.keys(TreeMode.trees)) walk(TreeMode.trees[k], []);
    for (const [id, m] of c.metas) FileOrder.meta.set(id, m);
    FileOrder.views.clear();
    TreeMode.reorder();
    TreeView.setCollapsed(fd.id, false);
  }
};
ArchiveView.show = ZipInFolder.show;
