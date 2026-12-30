// =================================================================================================
// 【追加 0.954】フォルダの中の ZIP (delivery/zip-in-folder) のうち、画面に触らない部分: 広げた中身から記録とツリーの行を作る、目次の数を出す。
// 画面の部品を読まないので、試験 (tests/unit/zip-in-folder-0954.test.ts) からそのまま呼べる。
// =================================================================================================
import { escapeHtml } from '../../common/text/html';
import { cleanEntryPath, wrapperOf } from '../../common/delivery/zip-delivery';
import type { ZipFile } from '../../common/delivery/zip-delivery';
import type { ZipEntryList } from '../../common/archive/zip';
import type { ArchiveList } from '../../common/archive/archive';
import type { FileRec } from '../base/file-rec';
import { getFileCategory } from './file-kinds';
import type { TreeDataNode } from '../shell/tree-view';
import type { SortMeta } from '../shell/tree-sort';

/* 目次に名前を並べる数 (それより多いときは件数だけ) */
export const ZIP_LIST_ROWS = 200;

export interface ZipChildren {   // ZIP を開いてツリーに足す中身
  recs: FileRec[];                 // 足すファイル・フォルダの記録 (並びは木の行きがけ順)
  nodes: TreeDataNode[];           // ZIP の行の子になる木
  metas: [string, SortMeta][];     // ファイルの並べ替えの材料
  fileCount: number;               // 足したファイルの数 (フォルダは数えない)
}

// 名前の拡張子 (小文字、無ければ '')
const ext = (name: string) => (name.includes('.') ? (name.split('.').pop() || '') : '').toLowerCase();
// 【変更 0.959】label は書庫の種類の呼び名 (ZIP・LZH・tar・gz・tar.gz)
const fileNote = (name: string, zipName: string, label: string) =>
  '<div class="attr-row attr-header">ファイル情報: ' + escapeHtml(name) + '</div>' +
  '<div class="attr-row attr-note">' + escapeHtml(label) + '「' + escapeHtml(zipName) + '」の中のファイルです (管理ファイルの属性は付きません)。</div>';
// 書庫の中のフォルダの属性の欄の HTML
const folderNote = (name: string, zipName: string, label: string) =>
  '<div class="attr-row attr-header">フォルダ: ' + escapeHtml(name) + '</div>' +
  '<div class="attr-row attr-note">' + escapeHtml(label) + '「' + escapeHtml(zipName) + '」の中のフォルダです。</div>';

/* 広げた ZIP の中身 (customPath が「base/中のパス」のファイル) から、記録と木の行を作る。zipId は ZIP の行の id。
 *  hides はツリーに出さないファイルか (管理ファイルの XML・DTD など。フォルダの読み込みと同じ決まりを渡す) */
export function zipChildren(zipId: string, zipName: string, base: string, files: ZipFile[],
  hides: (ext: string, path: string) => boolean = () => false, scanFrom = 0, label = 'ZIP'): ZipChildren {
  const recs: FileRec[] = [], metas: [string, SortMeta][] = [];
  const root: TreeDataNode = { id: zipId, text: '', children: [] };
  const folders = new Map<string, TreeDataNode>([[zipId, root]]);
  const pre = base + '/';
  let fileCount = 0;
  for (const f of files) {
    const cp = f.customPath || f.name;
    const inner = cp.startsWith(pre) ? cp.slice(pre.length) : f.name;
    if (hides(ext(f.name), cp)) continue;
    const parts = inner.split('/');
    let parent = root, pid = zipId;
    for (let i = 0; i < parts.length - 1; i++) {
      const id = pid + '/' + parts[i];
      let fo = folders.get(id);
      if (!fo) {
        fo = { id, text: parts[i], icon: '📁', state: { collapsed: true }, children: [] };
        folders.set(id, fo);
        parent.children!.push(fo);
        recs.push({ id, name: parts[i], type: 'folder', file: null, attrHtml: folderNote(parts[i], zipName, label), tooltip: folderNote(parts[i], zipName, label),
          hasRef: false, refFiles: [], smartLabel: parts[i], attrs: null });
      }
      parent = fo; pid = id;
    }
    const name = parts[parts.length - 1];
    const id = pid + '/' + name;
    if (folders.has(id)) continue;   // 同じ名前のフォルダがある (ZIP の目次の重複は zip-delivery が除いてある)
    parent.children!.push({ id, text: name, icon: '📄' });
    recs.push({ id, name, type: getFileCategory(ext(name)), file: f, attrHtml: fileNote(name, zipName, label), tooltip: fileNote(name, zipName, label),
      hasRef: false, refFiles: [], smartLabel: name, group: null, fields: null, title: '', attrs: null });
    metas.push([id, { name, scanOrder: scanFrom + fileCount, mtime: f.lastModified > 0 ? f.lastModified : null, xml: null, serial: null,
      serialTag: '', day: null, dateTag: '', dateRaw: '', profile: '', dup: false }]);
    fileCount++;
  }
  // フォルダの行に件数を添え (ほかのフォルダと同じ「名前  (n)」)、中身の無いフォルダは子を持たせない。並びはフォルダが先
  const finish = (n: TreeDataNode): number => {
    let c = 0;
    const kids = n.children || [];
    kids.sort((a, b) => (a.icon === '📁' ? 0 : 1) - (b.icon === '📁' ? 0 : 1));
    for (const k of kids) c += k.icon === '📁' ? finish(k) : 1;
    if (n !== root) {
      if (c > 0) n.text += '  (' + c + ')';
      if (!kids.length) delete n.children;
    }
    return c;
  };
  finish(root);
  return { recs, nodes: root.children || [], metas, fileCount };
}

/* 目次から、目次の表示に使う数を出す (画面に触らない)。【変更 0.959】ZIP 以外の書庫の目次 (common/archive の ArchiveList) も受ける */
export function zipSummary(entries: ZipEntryList | ArchiveList) {
  const files = entries.filter(e => !/[\\/]$/.test(e.name));
  const paths = files.map(e => cleanEntryPath(e.name)).filter((p): p is string => !!p && !/^__MACOSX\//.test(p));
  const bytes = files.reduce((s, e) => s + (e.uSize || 0), 0);
  const encrypted = files.filter(e => e.encrypted).length;
  const bad = files.filter(e => !!(e as { bad?: string }).bad).length;   // 【追加 0.959】取り出せない中身 (LZH の古い方式など)
  // 電子成果品を圧縮したものか (直下・PRODUCT/・包んだフォルダの下に INDEX_*.XML)
  const delivery = paths.some(p => /^INDEX_[A-Z]+\.XML$/i.test(p)) || wrapperOf(paths) !== '';
  return { files, paths, bytes, encrypted, bad, delivery };
}
