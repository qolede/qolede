// 【追加 0.1063】検査の印とひとこと (他の電子納品ビューアにある機能_1011 の A1、通しの実装計画の #43a) の画面。
//   ・ツールバー「検査の印」(I キー) で、右下に小さな欄を出す。今のファイルに「未・検査済・指摘あり」の印を付け、ひとことを書く。
//     欄は裏の表示をふさがないので、→ で次のファイルへ送りながら印を付けていける (「次へ」のボタンもある)。
//   ・「一覧…」で印を付けたファイルの一覧を出す。指摘ありだけに絞る・CSV で保存・CSV を読む (続きから検査)・印刷。行を押すとそのファイルを開く。
//   ・【追加 0.3471】「ZIP に抜き出す」で、一覧のファイルを成果品のフォルダの形のまま ZIP にする (検査用の書類。delivery/extract-files)。
//   ・ツリーの行の末尾に「済」「指摘」「✎」(ひとことだけ) を出し、フォルダ・分類には下の「指摘 n」を出す (delivery/inspect-store)。
// 印はブラウザーの中に成果品ごとに残す (作者の決定 2026-12-05)。置き場が使えないとき (プライベートモードの容量など) は知らせる。
import { downloadBlob } from '../../common/dispose';
import { inspectCsv, INSPECT_LABEL, mergeMarks, parseInspectCsv } from '../../common/delivery/inspect-marks';
import type { InspectMark, InspectState } from '../../common/delivery/inspect-marks';
import { imeBusy, initModal, modalHide, modalShow, pageEl, showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import { showPreview } from '../shell/show-preview';
import { TreeView } from '../shell/tree-view';
import { PrintUi } from '../shell/print';
import { InspectStore } from './inspect-store';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { localStamp } from '../../common/date-text';   // 【追加 0.1951】
import { ExtractFiles } from './extract-files';   // 【追加 0.3471】

export const InspectPanel = {
  pop: null as HTMLElement | null,
  list: null as HTMLElement | null,
  issueOnly: false,
  next: null as (() => void) | null,   // 次のファイルへ (shell/start が入れる)
  _noteTimer: 0 as ReturnType<typeof setTimeout> | 0,
  _notePath: '',
  isOpen() { return !!InspectPanel.pop && !InspectPanel.pop.hidden; },   // 検査の欄が開いているか
  listOpen() { return !!InspectPanel.list && !InspectPanel.list.hidden; },   // 検査の一覧が開いているか
  available() { return !!InspectStore.key; },   // 検査の印を付けられるか (成果品のフォルダーを開いているか)
  toggle() { if (InspectPanel.isOpen()) InspectPanel.hide(); else InspectPanel.show(); },   // 検査の欄を開く・閉じる
  show() {   // 検査の欄を開く
    if (!InspectPanel.pop) return;
    if (!InspectPanel.available()) { showToast('電子成果品のフォルダを開いてから使えます', 'warning'); return; }
    InspectPanel.pop.hidden = false;
    InspectPanel.syncButton();
    InspectPanel.sync();
  },
  hide() {   // 検査の欄を閉じる (書きかけのひとことは残す)
    if (!InspectPanel.pop) return;
    InspectPanel.flushNote();
    InspectPanel.pop.hidden = true;
    InspectPanel.syncButton();
  },
  /* 【追加 0.1951】閉じて、欄の中にあったフォーカスをツールバーのボタンに戻す (ボタンが見えないときは戻さない) */
  hideToButton() {
    const inside = !!InspectPanel.pop && InspectPanel.pop.contains(document.activeElement);
    InspectPanel.hide();
    const b = document.getElementById('tb-inspect');
    if (inside && b && b.getClientRects().length) b.focus();
  },
  syncButton() {   // ツールバーのボタンの見た目を開閉に合わせる
    const b = document.getElementById('tb-inspect');
    if (b) { b.setAttribute('aria-pressed', InspectPanel.isOpen() ? 'true' : 'false'); b.classList.toggle('active', InspectPanel.isOpen()); }
  },
  currentPath() {   // 今のファイルの、印を付けるための道筋
    const i = AppState.currentIndex;
    return InspectStore.pathOf(i >= 0 ? AppState.files[i] : null);
  },
  /* 表示しているファイルが変わったとき (shell/start の PreviewHooks.selected) と、印が変わったときに欄を合わせる */
  sync() {
    if (!InspectPanel.isOpen()) return;
    const path = InspectPanel.currentPath();
    if (InspectPanel._notePath && InspectPanel._notePath !== path) InspectPanel.flushNote();
    const m = InspectStore.get(path);
    pageEl('ip-file').textContent = path ? '‎' + path + '‎' : 'ファイルを選んでください (フォルダには付けられません)';
    pageEl('ip-file').title = path;
    const st = m ? m.state : '';
    InspectPanel.pop!.querySelectorAll<HTMLButtonElement>('.ip-state').forEach(b => {
      b.disabled = !path;
      b.setAttribute('aria-pressed', path && (b.dataset.state || '') === st ? 'true' : 'false');
    });
    const note = pageEl('ip-note') as HTMLTextAreaElement;
    note.disabled = !path;
    if (document.activeElement !== note || InspectPanel._notePath !== path) note.value = m ? m.note : '';
    InspectPanel._notePath = path;
    InspectPanel.syncCount();
  },
  syncCount() {   // 検査済・指摘ありの数を書き直す
    const c = InspectStore.counts();
    const el = document.getElementById('ip-count');
    if (el) el.textContent = '検査済 ' + c.done + '・指摘あり ' + c.issue + (c.note ? '・ひとことだけ ' + c.note : '');
  },
  setState(state: InspectState) {   // 今のファイルに検査の印を付ける
    const path = InspectPanel.currentPath();
    if (!path) return;
    const note = (pageEl('ip-note') as HTMLTextAreaElement).value;
    InspectPanel.commit(path, state, note);
  },
  commit(path: string, state: InspectState, note: string) {   // 印とひとことを保存する (できなければ知らせる)
    if (!InspectStore.set(path, state, note)) showToast('検査の印をこのブラウザーに残せませんでした (プライベートモードや容量の不足)。CSV で保存してください', 'warning');
  },
  flushNote() {   // 書きかけのひとことをすぐ保存する
    if (InspectPanel._noteTimer) { clearTimeout(InspectPanel._noteTimer); InspectPanel._noteTimer = 0; }
    const path = InspectPanel._notePath;
    if (!path) return;
    const v = (pageEl('ip-note') as HTMLTextAreaElement).value;
    const m = InspectStore.get(path);
    if ((m ? m.note : '') === v) return;
    InspectPanel.commit(path, m ? m.state : '', v);
  },
  /* 印が変わった: ツリーの印を描き直し、欄と一覧を合わせる */
  onChanged() {
    InspectStore.recount(TreeView.nodes);
    TreeView.renderWindow(true);
    InspectPanel.sync();
    if (InspectPanel.listOpen()) InspectPanel.renderList();
  },
  // ---- 一覧 ----
  backFocus: null as HTMLElement | null,
  showList() {   // 検査の一覧を開く
    if (!InspectPanel.list) return;
    InspectPanel.flushNote();
    InspectPanel.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    InspectPanel.list.hidden = false;
    modalShow(InspectPanel.list);   // 【追加 0.1245】<dialog> を最前面に
    InspectPanel.renderList();
    pageEl('inspect-close').focus();
  },
  hideList() {   // 検査の一覧を閉じる
    if (!InspectPanel.list) return;
    InspectPanel.list.hidden = true;
    modalHide(InspectPanel.list);   // 【追加 0.1245】
    const b = InspectPanel.backFocus;
    InspectPanel.backFocus = null;
    if (b?.isConnected) b.focus();
  },
  // 【変更 0.13851】道筋 → ファイルの番号 の表 (同じ道筋は前の番号)。0.13741 までは印 1 件ごとに全部のファイルを探し、
  //   一覧の書き直しに印の数 × ファイルの数の手間がかかった
  pathIndex(): Map<string, number> {
    const at = new Map<string, number>();
    AppState.files.forEach((fd, i) => { const p = InspectStore.pathOf(fd); if (p && !at.has(p)) at.set(p, i); });
    return at;
  },
  titleOf(path: string, at: Map<string, number>): string {   // 道筋のファイルの題名 (無ければ空)
    const i = at.get(path) ?? -1;
    const fd = i >= 0 ? AppState.files[i] : null;
    return fd?.title ? String(fd.title) : '';
  },
  csvText(list: InspectMark[]): string {   // 印の一覧の CSV (題名の列は道筋の表を 1 度だけ作って引く)
    const at = InspectPanel.pathIndex();
    return inspectCsv(list, p => InspectPanel.titleOf(p, at));
  },
  /* 一覧の行 (ツリーの並びの順。成果品に無いファイルの印は後ろに) */
  rows(all = false): { m: InspectMark; idx: number }[] {
    const order = new Map<string, number>();
    TreeView.nodes.forEach((n, k) => { const fd = InspectStore.fdOf(n.id); const p = InspectStore.pathOf(fd); if (p && !order.has(p)) order.set(p, k); });
    const at = InspectPanel.pathIndex();
    const out = InspectStore.marks.values().filter(m => all || !InspectPanel.issueOnly || m.state === 'issue')
      .map(m => ({ m, idx: at.get(m.path) ?? -1, k: order.has(m.path) ? order.get(m.path)! : Infinity })).toArray();
    out.sort((a, b) => a.k - b.k || (a.m.path < b.m.path ? -1 : a.m.path > b.m.path ? 1 : 0));
    return out.map(({ m, idx }) => ({ m, idx }));
  },
  stamp(at: number) {   // 日時の字 (0 なら空)
    if (!at) return '';
    return localStamp(at);   // 【変更 0.1951】common/date-text の 1 つを使う
  },
  // 検査の印の一覧 (数と表) を書き直す
  renderList() {
    const c = InspectStore.counts();
    pageEl('inspect-summary').textContent = InspectStore.marks.size
      ? '検査済 ' + c.done + '・指摘あり ' + c.issue + (c.note ? '・ひとことだけ ' + c.note : '') + ' (全 ' + InspectStore.marks.size + ' 件)'
      : 'まだ印がありません。右下の欄で、ファイルごとに「検査済」「指摘あり」を付けてください。';
    const body = pageEl('inspect-tbody');
    body.textContent = '';
    const frag = document.createDocumentFragment();
    InspectPanel.rows().forEach(({ m, idx }, i) => {
      const tr = document.createElement('tr');
      tr.className = (m.state ? 'insp-' + m.state : '') + (idx < 0 ? ' insp-gone' : '');
      for (const v of [String(i + 1), m.path.replaceAll('/', '/​'), INSPECT_LABEL[m.state], m.note, InspectPanel.stamp(m.at)]) {
        const td = document.createElement('td'); td.textContent = v; tr.appendChild(td);
      }
      tr.title = idx >= 0 ? 'クリックでこのファイルを開きます' : 'この成果品にはないファイルです (CSV で読んだ印など)';
      if (idx >= 0) tr.addEventListener('click', () => { InspectPanel.hideList(); void showPreview(idx); });
      frag.appendChild(tr);
    });
    body.appendChild(frag);
    (pageEl('inspect-print') as HTMLButtonElement).disabled = !InspectStore.marks.size;
    (pageEl('inspect-csv') as HTMLButtonElement).disabled = !InspectStore.marks.size;
    const z = document.getElementById('inspect-zip') as HTMLButtonElement | null;
    if (z) z.disabled = !InspectPanel.rows().some(r => r.idx >= 0) || ExtractFiles.running;
  },
  /* 【追加 0.3471】一覧に出ているファイル (「指摘ありだけ」で絞っていればそれだけ) を、フォルダの形のまま ZIP に抜き出す。印の CSV も入れる */
  async saveZip() {
    const rows = InspectPanel.rows();
    const items = rows.filter(r => r.idx >= 0).map(r => ({ path: r.m.path, file: AppState.files[r.idx]?.file as File | undefined }));
    const what = '検査の印を付けたファイル' + (InspectPanel.issueOnly ? ' (指摘ありだけ)' : '');
    const z = pageEl('inspect-zip') as HTMLButtonElement;
    z.disabled = true;
    try {
      await ExtractFiles.run({
        what, zipHead: InspectPanel.issueOnly ? '検査用_指摘あり' : '検査用', items,
        extras: [{ name: '検査の印.csv', text: InspectPanel.csvText(rows.map(r => r.m)) }],
        tell: s => { pageEl('inspect-summary').textContent = s; }
      });
    } finally { if (InspectPanel.listOpen()) InspectPanel.renderList(); else z.disabled = false; }
  },
  saveCsv() {   // 検査の印を CSV で保存する
    const list = InspectPanel.rows(true).map(r => r.m);   // 「指摘ありだけ」で絞っていても全部 (読み戻しで続きから検査するため)
    const blob = new Blob([InspectPanel.csvText(list)], { type: 'text/csv' });
    const pi = (AppState as any).projectInfo || {};
    downloadBlob(blob, '検査の印_' + String(pi.folder || '成果品').replace(/[\\/:*?"<>|]/g, '_') + '.csv');   // 【変更 0.1249】共通の downloadBlob に
  },
  // 書き出した検査の印の CSV を読み込む (UTF-8 で読めなければ Shift_JIS)
  async loadCsv(file: File) {
    let text = '';
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      try { text = new TextDecoder('shift_jis').decode(new Uint8Array(await file.arrayBuffer())); } catch { text = ''; }   // Excel で保存し直すと Shift_JIS になる
    }
    const list = parseInspectCsv(text);
    if (!list) { showToast('検査の印の CSV ではありません (見出しに「ファイル」「印」の列が要ります)', 'warning'); return; }
    const r = mergeMarks(InspectStore.marks, list);
    const ok = InspectStore.save();
    InspectStore.changed();
    const at = InspectPanel.pathIndex();
    const gone = list.filter(m => !at.has(m.path)).length;
    showToast('CSV から印を読みました: 新しく ' + r.added + ' 件・更新 ' + r.updated + ' 件' + (r.kept ? '・こちらが新しいので残した ' + r.kept + ' 件' : '') +
      (gone ? '。この成果品に無いファイルが ' + gone + ' 件あります' : '') + (ok ? '' : '。ブラウザーには残せませんでした'), ok ? 'info' : 'warning');
  },
  // ---- 印刷 (shell/print の口から呼ばれる) ----
  preparePrint(): boolean {
    const rows = InspectPanel.rows();
    if (!rows.length) return false;
    PrintUi.pageStyle('@page { size: 210mm 297mm; margin: 14mm 10mm 12mm; @bottom-center { content: counter(page) " / " counter(pages); font-size: 8pt; } }');
    const info = (AppState as any).projectInfo || {};
    const box = htmlEl('div', 'pr-auth');
    box.appendChild(htmlEl('h1', '', '検査の印の一覧' + (InspectPanel.issueOnly ? ' (指摘ありだけ)' : '')));
    const it = htmlEl('table', 'pr-auth-info');
    const add = (k: string, v: string) => { if (!v) return; const tr = htmlEl('tr'); tr.appendChild(htmlEl('th', '', k)); tr.appendChild(htmlEl('td', '', v)); it.appendChild(tr); };   // 項目名と値の行を表に足す (値が空なら足さない)
    const c = InspectStore.counts();
    add('出力日時', InspectPanel.stamp(Date.now()));
    add(info.nameLabel || '工事名称', info.name);
    add('電子成果品', info.folder);
    add('件数', '検査済 ' + c.done + '・指摘あり ' + c.issue + (c.note ? '・ひとことだけ ' + c.note : ''));
    add('出力ソフトウェア', 'Qolédé ' + APP_VERSION);
    box.appendChild(it);
    const tb = htmlEl('table', 'pr-auth-tbl');
    const hr = htmlEl('tr');
    for (const [h, cls] of [['No.', 'c-no'], ['ファイル', 'c-path'], ['印', 'c-res'], ['ひとこと', 'c-soft']]) hr.appendChild(htmlEl('th', cls, h));
    const th = htmlEl('thead'); th.appendChild(hr); tb.appendChild(th);
    const body = htmlEl('tbody');
    rows.forEach(({ m }, i) => {
      const tr = htmlEl('tr', m.state === 'issue' ? 'auth-ng' : m.state === 'done' ? 'auth-ok' : 'auth-none');
      tr.appendChild(htmlEl('td', 'c-no', String(i + 1)));
      tr.appendChild(htmlEl('td', 'c-path', m.path));
      tr.appendChild(htmlEl('td', 'c-res', INSPECT_LABEL[m.state]));
      tr.appendChild(htmlEl('td', 'c-soft', m.note));
      body.appendChild(tr);
    });
    tb.appendChild(body);
    box.appendChild(tb);
    PrintUi.root.appendChild(box);
    PrintUi.markTarget(PrintUi.root);
    return true;
  },
  reset() {   // 別の成果品を開くとき、欄を初めに戻す
    ExtractFiles.stop();   // 【追加 0.3471】
    InspectPanel.flushNote();
    InspectPanel._notePath = '';
    if (InspectPanel.pop) InspectPanel.pop.hidden = true;
    if (InspectPanel.list) { InspectPanel.list.hidden = true; modalHide(InspectPanel.list); }
    InspectPanel.syncButton();
    InspectStore.key = '';
    InspectStore.marks = new Map();
  },
  // 検査の印の欄と一覧の窓のボタンをつなぐ
  init() {
    InspectPanel.pop = document.getElementById('inspect-pop');
    InspectPanel.list = document.getElementById('overlay-inspect');
    if (!InspectPanel.pop || !InspectPanel.list) return;
    InspectStore.listeners.push(() => InspectPanel.onChanged());
    const tb = document.getElementById('tb-inspect');
    if (tb) tb.addEventListener('click', () => InspectPanel.toggle());
    pageEl('ip-close').addEventListener('click', () => InspectPanel.hideToButton());   // 【変更 0.1951】ボタンにフォーカスを戻す
    // 【追加 0.1951】欄の中 (ひとことの欄も) で Esc を押したら閉じて、フォーカスをツールバーのボタンに戻す。変換中の Esc は変換の取り消しなので見ない。
    //   0.1950 までは閉じず、ひとことの欄では Esc で離れるだけ、× で閉じるとフォーカスが行き先を失った (37 回目のレビュー R1)
    InspectPanel.pop.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || imeBusy(e)) return;
      e.preventDefault(); e.stopPropagation();
      InspectPanel.hideToButton();
    });
    InspectPanel.pop.querySelectorAll<HTMLButtonElement>('.ip-state').forEach(b => b.addEventListener('click', () => InspectPanel.setState((b.dataset.state || '') as InspectState)));
    pageEl('ip-next').addEventListener('click', () => { InspectPanel.flushNote(); if (InspectPanel.next) InspectPanel.next(); });
    const note = pageEl('ip-note') as HTMLTextAreaElement;
    note.addEventListener('input', () => {
      if (InspectPanel._noteTimer) clearTimeout(InspectPanel._noteTimer);
      InspectPanel._noteTimer = setTimeout(() => { InspectPanel._noteTimer = 0; InspectPanel.flushNote(); }, 600);
    });
    note.addEventListener('blur', () => InspectPanel.flushNote());
    pageEl('ip-list').addEventListener('click', () => InspectPanel.showList());
    pageEl('inspect-close').addEventListener('click', () => InspectPanel.hideList());
    InspectPanel.list.addEventListener('click', e => { if (e.target === InspectPanel.list) InspectPanel.hideList(); });
    initModal(InspectPanel.list, () => InspectPanel.listOpen(), () => InspectPanel.hideList());   // 【追加 0.1245】<dialog>
    pageEl('inspect-issueonly').addEventListener('change', e => { InspectPanel.issueOnly = (e.target as HTMLInputElement).checked; InspectPanel.renderList(); });
    pageEl('inspect-csv').addEventListener('click', () => InspectPanel.saveCsv());
    const fi = pageEl('inspect-file') as HTMLInputElement;
    pageEl('inspect-load').addEventListener('click', () => fi.click());
    fi.addEventListener('change', () => { const f = fi.files && fi.files[0]; fi.value = ''; if (f) void InspectPanel.loadCsv(f); });
    pageEl('inspect-print').addEventListener('click', () => void PrintUi.run());
    pageEl('inspect-zip').addEventListener('click', () => void InspectPanel.saveZip());   // 【追加 0.3471】
    PrintUi.inspect = { isOpen: () => InspectPanel.listOpen(), prepare: () => InspectPanel.preparePrint() };
    window.addEventListener('beforeunload', () => InspectPanel.flushNote());
  }
};
