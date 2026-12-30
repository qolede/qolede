// 【追加 0.1063】検査の印とひとこと: 印の置き場 (InspectStore) とツリーの印。画面の操作は inspect-panel。
// ツリー (shell/tree-view) がここを読むので、ここからツリーを読まない (読み合いにしない)。
// 印は成果品ごとに localStorage へ残す (鍵は一番上のフォルダの名前と工事名称・業務名称。common/delivery/inspect-marks の inspectKey)。
// ファイルは成果品の中の格納パス (customPath) で見分ける。訂正後の成果品を開き直しても、同じ名前のファイルには同じ印が付く。
import { devLog } from '../../common/ignore';
import { inspectKey, isEmptyMark } from '../../common/delivery/inspect-marks';
import type { InspectMark, InspectState } from '../../common/delivery/inspect-marks';
import { escapeHtml } from '../base/prelude';
import { AppState } from '../base/app-state';
import type { FileRec } from '../base/file-rec';
import { clipText } from '../../common/text/clip';   // 【追加 0.1971】

interface InspectNode { id: string; hasKids: boolean; isFolder: boolean; isGroup: boolean; parent: number; inspIssue?: number; }   // 検査の印の数を数えるときの、ツリーの 1 行

export const InspectStore = {
  key: '',
  marks: new Map<string, InspectMark>(),
  listeners: [] as (() => void)[],
  /* 成果品を開いたとき (ツリーを組む前) に呼ぶ */
  load() {
    const pi = (AppState as any).projectInfo || {};
    InspectStore.key = pi.folder ? inspectKey(pi.folder, pi.name || '') : '';
    InspectStore.marks = new Map();
    if (!InspectStore.key) return;
    try {
      const raw = localStorage.getItem(InspectStore.key);
      const list = raw ? JSON.parse(raw) : [];
      if (Array.isArray(list)) for (const m of list) if (m && typeof m.path === 'string') InspectStore.marks.set(m.path, { path: m.path, state: m.state === 'done' || m.state === 'issue' ? m.state : '', note: String(m.note || ''), at: +m.at || 0 });
    } catch (e) { devLog('検査の印を読めない (壊れた記録は使わない)', e); }
  },
  /* 置き場へ書く。書けなければ false (容量・プライベートモードなど) */
  save(): boolean {
    if (!InspectStore.key) return false;
    try {
      if (InspectStore.marks.size) localStorage.setItem(InspectStore.key, JSON.stringify(Array.from(InspectStore.marks.values())));
      else localStorage.removeItem(InspectStore.key);
      return true;
    } catch (e) { devLog('検査の印を書けない', e); return false; }
  },
  changed() { for (const f of InspectStore.listeners) { try { f(); } catch (e) { devLog('InspectStore.listeners', e); } } },   // 印が変わったことを知らせる
  pathOf(fd: FileRec | null | undefined): string {   // 印を付けるための道筋 (フォルダーなら空)
    if (!fd || fd.type === 'folder' || !fd.file) return '';
    return String(fd.file.customPath || fd.name);
  },
  get(path: string): InspectMark | null { return path ? InspectStore.marks.get(path) || null : null; },   // 道筋の印 (無ければ null)
  set(path: string, state: InspectState, note: string): boolean {   // 印とひとことを覚えて保存する (保存できなければ false)
    if (!path) return false;
    const m = { path, state, note, at: Date.now() };
    if (isEmptyMark(m)) InspectStore.marks.delete(path); else InspectStore.marks.set(path, m);
    const ok = InspectStore.save();
    InspectStore.changed();
    return ok;
  },
  counts() {   // 検査済・指摘あり・ひとことだけの数
    let done = 0, issue = 0, note = 0;
    for (const m of InspectStore.marks.values()) { if (m.state === 'done') done++; else if (m.state === 'issue') issue++; else note++; }
    return { done, issue, note };
  },
  fdOf(id: string): FileRec | null {   // id のファイル (無ければ null)
    const i = AppState.fileIdMap ? AppState.fileIdMap.get(id) : undefined;
    return i === undefined ? null : AppState.files[i] || null;
  },
  /* ツリーを組んだ後: フォルダ・分類の下の「指摘あり」の数を数え直す */
  recount(nodes: InspectNode[]) {
    for (const n of nodes) n.inspIssue = 0;
    if (!InspectStore.marks.size) return;
    nodes.forEach(n => {
      if (n.hasKids) return;
      const m = InspectStore.get(InspectStore.pathOf(InspectStore.fdOf(n.id)));
      if (m && m.state === 'issue') for (let p = n.parent; p >= 0; p = nodes[p].parent) nodes[p].inspIssue = (nodes[p].inspIssue || 0) + 1;
    });
  },
  badgeHtml(n: InspectNode): string {   // ツリーの行に付ける印の HTML
    if (!InspectStore.marks.size) return '';
    if (n.hasKids || n.isFolder || n.isGroup) {
      return n.inspIssue ? '<span class="tree-insp issue" title="この下に検査で「指摘あり」の印を付けたファイルが ' + n.inspIssue + ' 個あります">指摘 ' + n.inspIssue + '</span>' : '';
    }
    const m = InspectStore.get(InspectStore.pathOf(InspectStore.fdOf(n.id)));
    if (!m) return '';
    const tip = (m.state === 'done' ? '検査済' : m.state === 'issue' ? '指摘あり' : 'ひとことあり') + (m.note ? ': ' + clipText(m.note, 200) : '');
    const lab = m.state === 'done' ? '済' : m.state === 'issue' ? '指摘' : '✎';
    return '<span class="tree-insp ' + (m.state || 'note') + '" title="' + escapeHtml(tip) + '">' + lab + '</span>';
  }
};
