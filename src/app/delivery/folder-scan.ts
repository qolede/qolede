import { MGMT_XML_BYTES, RECORD_BIG, RECORD_WORK, SCAN_OPEN_PARALLEL, XML_META_BYTES, XML_META_SKIM_CHARS, XML_READ_AHEAD, XML_READ_AHEAD_BYTES } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { ignored } from '../../common/ignore';   // 【追加 0.2161】
import { isManagementXml } from '../../common/spec-check';   // 【追加 0.967】管理ファイルの形の名前 (大きさの上限を分ける)
import { escapeHtml, pageEl, showToast } from '../base/prelude';
import { RecentOpen } from '../shell/recent-open';   // 【追加 0.929】
import { AppState, HIDDEN_EXTENSIONS } from '../base/app-state';
import { showPreview } from '../shell/show-preview';
import { TreeMode, buildClassTreeData, isSpecFolder } from './class-tree';
import { decodeMetaXmlBytes, detectEncodingAndReadText, extractFolderItems, scopedFolderKey, sizeSummaryHtml, extractGroupPath, extractRecordItems, extractSmartLabel, findRecordNode, namesDeliveredFile, folderItemsHtml, getFileCategory, recordFieldsOf, recordItemsHtml, recordLeaves } from './file-kinds';
import type { RecordItem } from './file-kinds';
import { buildRefIndex, deliveryOfPath, treeRefMark } from './ref-index';
import { TreeAuth } from './tree-auth';   // 【変更 0.450】0.449 までは 14-pdf-meta-auth から
import { InspectStore } from './inspect-store';   // 【追加 0.1063】
import { XmlInTree } from './xml-in-tree';   // 【変更 0.1012】0.1011 までは formats/data/data-tree の中継から
import { FileOrder } from '../shell/file-order';   // 【追加 0.768】ファイルの順序
import { compareFileName, createXmlOrderCollector, detectXmlProfile } from '../shell/tree-sort';
import type { SortMeta } from '../shell/tree-sort';
import type { ScanFile } from '../base/file-rec';
import { isMissingScanFile, missingScanFile } from '../base/file-rec';
import type { TreeDataNode } from '../shell/tree-view';
import { ReadLog } from '../base/read-log';   // 【追加 0.861】
import { FormatSummary } from './format-summary';   // 【追加 0.867】
import { SpecCheck } from './spec-check-view';   // 【追加 0.963】
import { xmlErrorText, xmlParserError } from '../../common/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.5021】
import { errMessage } from '../../common/errors';   // 【追加 0.5061】
// 【追加 0.339】型。フォルダ・ファイルの並びを作るときの行 (parent が親の id。'#' は根の上)
interface JsTreeNode { id: string; parent: string; text: string; label?: string; icon: string; state?: { opened: boolean }; customOrder: number; missing?: boolean; undeclared?: boolean; }
/** 管理 XML から拾ったファイル 1 つの情報 */
interface FileMeta {
  html: string; treeExtra: string; hasRef: boolean; refFiles: string[];
  group: { key: string; values: string[] } | null; fields: [string, string][] | null; title: string;
  attrs: RecordItem[];   // 【追加 0.449】管理ファイルの項目 (html・refFiles・fields はここから作る)
}
// -------------------------------------------------------------------------------------------------
export const loadingStatus = pageEl('loading-status');
export const folderBtn = document.getElementById('folder-btn') as HTMLButtonElement;
// -------------------------------------------------------------------------------------------------
// 【追加 0.220】最初のスキャンの進み具合。ネットワークのフォルダでは 1 件ずつの問い合わせが遅く、
// 「ファイルをスキャン中...」のまま止まって見えたため、件数・経過秒・今のフォルダを出す。
export const ScanProgress = {
  files: 0, folders: 0, t0: 0, last: 0, path: '',
  failed: [] as string[],   // 【追加 0.693】読めなかったファイルのパス (0.653 のレビューの X22)
  start() { LoadCancel.begin(); ScanProgress.failed = []; ScanProgress.files = 0; ScanProgress.folders = 0; ScanProgress.t0 = performance.now(); ScanProgress.last = 0; ScanProgress.path = ''; ScanProgress.show(true); },
  counts() { return 'ファイル ' + ScanProgress.files.toLocaleString('ja-JP') + ' 件・フォルダ ' + ScanProgress.folders.toLocaleString('ja-JP') + ' 件'; },
  show(force: boolean) {
    const now = performance.now();
    if (!force && now - ScanProgress.last < 150) return;   // 書き換えは 0.15 秒に 1 回まで
    ScanProgress.last = now;
    const sec = Math.floor((now - ScanProgress.t0) / 1000);
    loadingStatus.innerText = 'スキャン中: ' + ScanProgress.counts() + ' (' + sec + ' 秒)' +
      (ScanProgress.path ? '\n' + ScanProgress.path : '');
  },
  // 【変更 0.901】読めないフォルダ (failed の中の「…/」) も数えて知らせる (R1)
  failedText() {
    const dirs = ScanProgress.failed.filter(p => p.endsWith('/')).length, n = ScanProgress.failed.length - dirs;
    return [n ? '読めないファイル ' + n.toLocaleString('ja-JP') + ' 件' : '', dirs ? '読めないフォルダ ' + dirs.toLocaleString('ja-JP') + ' 件' : ''].filter(Boolean).join('・');
  },
  done() { return ScanProgress.counts() + 'を読み込みました。' + (ScanProgress.failed.length ? ' (' + ScanProgress.failedText() + 'を飛ばしました)' : ''); },
  // 【追加 0.693】読めたファイルが 0 件のときの文言。読めないファイルがあったときは、空のフォルダと区別する (X22)
  emptyText() {
    const f = ScanProgress.failed;
    return f.length ? 'フォルダ内の' + (f.some(p => p.endsWith('/')) ? 'ファイル・フォルダ ' : 'ファイル ') + f.length.toLocaleString('ja-JP') + ' 件を読めませんでした (' + f.slice(0, 3).join('、') + (f.length > 3 ? ' ほか' : '') + ')。ほかのソフトで開いているか、読む権限が無いかを確かめてください。'
      : 'フォルダ内にファイルが見つかりませんでした。';
  }
};
// -------------------------------------------------------------------------------------------------
// 【追加 0.960】成果品の読み込み (フォルダのスキャン・納品 ZIP の展開・管理ファイルの解析) の「中止」。作者の依頼 (先送りしてきた実装候補_0956 の 5。
// 0.877 のレビューの「入れなかった提案」のフォルダー・ZIP の読み込みの中止)。0.959 までは、数千ファイル・数 GB の成果品を間違えて開くと、
// 終わるまで待つか、ページを読み込み直すしかなかった。
//   ・読み込みが始まって CANCEL_AFTER_MS たつと、起動画面の読み込みの表示 (#loading-status) の下に「中止」を出す (すぐ終わる読み込みで
//     ちらつかないように。base/busy と同じ 3 秒)。Esc でも止まる。
//   ・止める所は、フォルダの 1 件ごと・ZIP の 1 件ごと・管理ファイルの 1 件ごと (check が LoadCancelled を投げる)。ツリーを作り始めた後
//     (画面の組み立て) は止めない (途中の画面を残さないため。そこから先は短い)。
//   ・止めたら「読み込みを中止しました。」を出して、起動画面のボタンを戻す (選び直せる)。
export class LoadCancelled extends Error { constructor() { super('読み込みを中止しました。'); this.name = 'LoadCancelled'; } }
const LOAD_CANCEL_AFTER_MS = 3000;
export const LoadCancel = {
  active: false, requested: false, timer: 0 as ReturnType<typeof setTimeout> | 0,
  btn: null as HTMLButtonElement | null,
  button(): HTMLButtonElement {
    if (LoadCancel.btn) return LoadCancel.btn;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'load-cancel';
    b.className = 'qd-load-cancel';
    b.textContent = '中止';
    b.title = '成果品の読み込みをやめます (Esc)';
    b.hidden = true;
    b.addEventListener('click', () => LoadCancel.request());
    loadingStatus.insertAdjacentElement('afterend', b);
    return (LoadCancel.btn = b);
  },
  /** 読み込みの始まり。もう始まっていれば何もしない (スキャン → 組み立てと続くため) */
  begin() {
    if (LoadCancel.active) return;
    LoadCancel.active = true;
    LoadCancel.requested = false;
    const b = LoadCancel.button();
    b.hidden = true;
    b.disabled = false;
    if (LoadCancel.timer) clearTimeout(LoadCancel.timer);
    LoadCancel.timer = setTimeout(() => { if (LoadCancel.active && !LoadCancel.requested) b.hidden = false; }, LOAD_CANCEL_AFTER_MS);
  },
  /** 中止を頼む (次の check で止まる) */
  request() {
    if (!LoadCancel.active) return;
    LoadCancel.requested = true;
    if (LoadCancel.btn) { LoadCancel.btn.disabled = true; LoadCancel.btn.textContent = '中止しています…'; }
  },
  /** 止める所で呼ぶ。中止を頼まれていれば LoadCancelled を投げる */
  check() { if (LoadCancel.active && LoadCancel.requested) throw new LoadCancelled(); },
  /** 読み込みの終わり (うまくいっても、失敗しても、止めても) */
  end() {
    LoadCancel.active = false;
    LoadCancel.requested = false;
    if (LoadCancel.timer) { clearTimeout(LoadCancel.timer); LoadCancel.timer = 0; }
    if (LoadCancel.btn) { LoadCancel.btn.hidden = true; LoadCancel.btn.disabled = false; LoadCancel.btn.textContent = '中止'; }
  },
  /** 中止の例外なら、案内を出して起動画面を戻し、true を返す (呼ぶ側はそこで終える) */
  handled(e: unknown): boolean {
    if (!(e instanceof LoadCancelled)) return false;
    loadingStatus.innerText = '読み込みを中止しました。もう一度フォルダ (か ZIP) を選べます。';
    unlockFolderBtn();
    return true;
  }
};
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !LoadCancel.active || !LoadCancel.btn || LoadCancel.btn.hidden) return;
  const ss = document.getElementById('start-screen');
  if (ss && getComputedStyle(ss).display === 'none') return;
  LoadCancel.request();
});
// 【修正 0.901】下位のフォルダの一覧が読めない (権限が無い・途中で消えた・道筋が長すぎるなど) ときは、そのフォルダだけを飛ばして続ける
// (0.877 のレビューの R1)。0.900 までは例外が一番上まで抜け、読めたファイルも全部捨てて「フォルダへのアクセスに失敗しました。」と
// だけ出た。飛ばしたフォルダは ScanProgress.failed に「…/」の形で入れ、件数と読み取り結果の一覧で知らせる。途中まで読めた分は残す。
// 一番上のフォルダ (top) そのものが読めないときだけ、今までどおり呼んだ側へ投げる。
/** 【追加 0.5061】ツリーの同じ親の子の並び (93 回目のレビュー S1)。customOrder の順 (XML のフォルダ → XML に無いフォルダ → ファイル)。
 *  XML に無いフォルダどうしは名前 (エクスプローラーと同じ比べ方) で並べる */
export function byTreeOrder(a: { customOrder: number; label?: string; undeclared?: boolean }, b: { customOrder: number; label?: string; undeclared?: boolean }) {
  if (a.undeclared && b.undeclared) {
    const x = a.label || '', y = b.label || '';
    // 比べ方で同じになる名前 (ORG2 と org002 など) も、文字の符号で決める (読んだ順に戻らない)
    return compareFileName(x, y) || (x < y ? -1 : x > y ? 1 : 0) || a.customOrder - b.customOrder;
  }
  return a.customOrder - b.customOrder;
}
export function skipFolder(path: string, e: unknown) {
  console.warn('読めないフォルダを飛ばしました:', path, e);
  ScanProgress.failed.push(path);
}
/**
 * 【追加 0.2161】ファイルを開く (getFile・FileSystemFileEntry.file) のを、順を保ったまま SCAN_OPEN_PARALLEL 件まで同時に待つ。
 * 0.2141 までは 1 件ずつ待っていた。PC の OneDrive のフォルダで 1,247 件を開くのが 1 件ずつ 0.26〜0.31 秒、8 件ずつ 0.07 秒 (45 回目のレビュー)。
 * 並びは今までどおり (フォルダの中の順。下位のフォルダの中身はそのフォルダの位置) で、読めないファイルの数え方・知らせも同じ
 */
class OpenQueue {
  pending: { name: string; p: Promise<ScanFile | { failed: unknown }> }[] = [];
  path: string;
  files: ScanFile[];   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(path: string, files: ScanFile[]) { this.path = path; this.files = files;}
  push(name: string, open: () => Promise<ScanFile>) {
    let p: Promise<ScanFile | { failed: unknown }>;
    try { p = open().catch(e => ({ failed: e })); } catch (e) { p = Promise.resolve({ failed: e }); }
    this.pending.push({ name, p });
    return this.drain(SCAN_OPEN_PARALLEL - 1);
  }
  /** 古い方から受け取って並べる (待ちが keep 件以下になるまで) */
  async drain(keep = 0) {
    while (this.pending.length > keep) {
      const { name, p } = this.pending.shift()!;
      const r = await p;
      if ('failed' in r) { console.warn('読めないファイルを飛ばしました:', this.path + name, r.failed); ScanProgress.failed.push(this.path + name); continue; }   // 【変更 0.693】数えて知らせる (X22)
      r.customPath = this.path + name;
      this.files.push(r);
      ScanProgress.files++;   // 【追加 0.220】
      ScanProgress.show(false);
    }
  }
  /** 【追加 0.2181】中止したとき: 同時に開き始めた残りが終わるのを待つ (結果は並べない)。0.2161 は中止の案内を出した後にも、
   *  開き始めていた (最大 SCAN_OPEN_PARALLEL - 1 件の) ファイルを読み終えていた (煙試験 cancel-smoke の「止めた後は読まない」が
   *  ときどき落ちた)。1 件ずつ開いていた 0.2141 までと同じく、中止の案内は開きかけの分が終わってから出る */
  async settle() {
    const ps = this.pending.map(x => x.p);
    this.pending = [];
    await Promise.all(ps);   // 失敗は { failed } にしてあるので、落ちない
  }
}
export async function getFilesFromDirectoryHandle(dirHandle: any, path = '', top = true): Promise<ScanFile[]> {   // dirHandle: FileSystemDirectoryHandle
  let files: ScanFile[] = [];
  ScanProgress.path = path;   // 【追加 0.220】
  ScanProgress.show(false);
  const q = new OpenQueue(path, files);
  try {
    for await (const entry of dirHandle.values()) {
      LoadCancel.check();   // 【追加 0.960】
      if (entry.kind === 'file') {
        // 【修正 0.185】読めないファイル (使用中・途中で消えたなど) が 1 つあると、
        // フォルダ全体の読み込みが失敗していた。そのファイルだけ飛ばす。
        await q.push(entry.name, () => entry.getFile());   // 【変更 0.2161】同時に SCAN_OPEN_PARALLEL 件まで
      } else if (entry.kind === 'directory') {
        await q.drain();   // 【追加 0.2161】ここまでのファイルを先に並べる (順を保つ)
        ScanProgress.folders++;   // 【追加 0.220】
        const nestedFiles = await getFilesFromDirectoryHandle(entry, path + entry.name + '/', false);
        for (const f of nestedFiles) files.push(f);   // 【修正 0.185】件数がとても多いと引数に広げられない
        ScanProgress.path = path;
      }
    }
    await q.drain();
  } catch (e) {
    if (e instanceof LoadCancelled) await q.settle();   // 【追加 0.2181】開きかけの分を待ってから中止を伝える
    if (top || e instanceof LoadCancelled) throw e;   // 【変更 0.960】中止は飛ばさずに一番上まで投げる
    await q.drain().catch(e2 => ignored('読めたファイルを並べ終えてから飛ばす', e2));
    skipFolder(path, e);   // 【修正 0.901】R1
  }
  return files;
}
// -------------------------------------------------------------------------------------------------
// 【0.101】二重起動を防ぐ。
// クリックした瞬間にボタンを無効化し、以降のクリックは何も起こさない。
// 取り消し・失敗・空フォルダのときだけ元に戻して、やり直せるようにする
// (無効化したままだと、キャンセルした利用者が詰んでしまう)。
export let folderPicking = false;

// 【追加 0.221】起動画面の飾りの動き (泡・ボタンの縁・矢印) を止める / 戻す
export function setStartStill(on: boolean) {
  const ss = document.getElementById('start-screen');
  if (ss) ss.classList.toggle('qd-still', !!on);
}

export function lockFolderBtn() {
  setStartStill(true);   // 【追加 0.221】押した直後に止める
  folderPicking = true;
  folderBtn.disabled = true;
  folderBtn.classList.add('is-busy');
}

export function unlockFolderBtn() {
  LoadCancel.end();   // 【追加 0.960】
  setStartStill(false);   // 【追加 0.221】取り消し・失敗・0 件で起動画面に戻ったら動きも戻す
  folderPicking = false;
  folderBtn.disabled = false;
  folderBtn.classList.remove('is-busy');
  // display は CSS 側の inline-flex に戻す ('block' を直接入れると
  // アイコンと文字の並びが崩れる)
  folderBtn.hidden = false;   // 【変更 0.3755】隠すのは hidden 属性 (0.3754 までは style.display。K5)
}

// 【新設 0.109】解析の入口をここ 1 か所にまとめた。
//
// 0.108 まではフォルダ選択の 2 経路 (showDirectoryPicker と
// webkitdirectory) がそれぞれ setTimeout の中で
// buildDirectoryAndMetadata を呼び、catch もそれぞれ別に書いていた。
// そのどちらの catch も unlockFolderBtn() を呼んでいなかったため、
// 解析中に例外が出るとボタンが「隠れたまま・disabled のまま・
// folderPicking = true のまま」になり、利用者は再読込以外に
// やり直す手段が無くなっていた (実測で再現)。
// 「表示できるファイルが 0 件」で早期 return する経路も同じだった。
//
// 成功・失敗・0 件の 3 つの行き先をこの関数だけが決める形にして、
// 失敗と 0 件は必ず選び直せる状態へ戻す。
// 【追加 0.929】組み立ての終わりを「最近開いた成果品」に知らせる (組み上がったときだけ残す)
function afterBuild(ok: boolean) {
  try { void RecentOpen.built(ok); } catch (e) { console.warn(e); }
}
// フォルダの読み込みの入口 (中止の受け付けを始め、組み立てが済んだら最初の表示へ)
export async function startBuild(filesArray: ScanFile[]) {
  LoadCancel.begin();   // 【追加 0.960】フォルダの <input> (まとめて渡される) と試験の入口はここから
  try {
      const ok = await buildDirectoryAndMetadata(filesArray);
      LoadCancel.end();
      // 表示できるファイルが無かった場合は false が返る。
      // 画面は組み上がっていないので、選び直せる状態に戻す。
      if (ok === false) unlockFolderBtn();
      afterBuild(ok !== false);
    } catch (err) {
      if (LoadCancel.handled(err)) { afterBuild(false); return; }   // 【追加 0.960】
      console.error(err);
      loadingStatus.innerText = `解析エラーが発生しました。コンソールを確認してください。`;
      unlockFolderBtn();
      afterBuild(false);
    }
  }
  // webkitGetAsEntry でたどる (getAsFileSystemHandle が使えないブラウザ向け)
  // 【修正 0.901】読めない下位のフォルダは飛ばして続ける (getFilesFromDirectoryHandle と同じ。R1)
  export async function readDropEntry(dirEntry: any, path: string, top = true): Promise<ScanFile[]> {   // dirEntry: FileSystemDirectoryEntry
    const files: ScanFile[] = [];
    ScanProgress.path = path;
    ScanProgress.show(false);
    const q = new OpenQueue(path, files);   // 【変更 0.2161】ファイルを開くのを同時に SCAN_OPEN_PARALLEL 件まで (getFilesFromDirectoryHandle と同じ)
  try {
    const reader = dirEntry.createReader();
    for (;;) {
      const batch: any = await new Promise((res, rej) => reader.readEntries(res, rej));   // 100 件ずつ返る
      if (!batch.length) break;
      for (const en of batch) {
        LoadCancel.check();   // 【追加 0.960】
        if (en.isFile) {
          await q.push(en.name, () => new Promise<ScanFile>((res, rej) => en.file(res, rej)));   // 【変更 0.693】X22
        } else if (en.isDirectory) {
          await q.drain();
          ScanProgress.folders++;
          const sub = await readDropEntry(en, path + en.name + '/', false);
          for (const f of sub) files.push(f);
          ScanProgress.path = path;
        }
      }
    }
    await q.drain();
  } catch (e) {
    if (e instanceof LoadCancelled) await q.settle();   // 【追加 0.2181】開きかけの分を待ってから中止を伝える
    if (top || e instanceof LoadCancelled) throw e;   // 【変更 0.960】
    await q.drain().catch(e2 => ignored('読めたファイルを並べ終えてから飛ばす', e2));
    skipFolder(path, e);
  }
  return files;
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.279】XML の記録が指すファイルを、同じ名前の候補から選ぶ (コードレビュー_0277 の R1)。
// 0.278 までは名前だけで集め、XML のあるフォルダの名前 (photo など) をパスに含む最初のものにしていたので、
// 成果品を 2 つ並べて開くと、A の写真に B の記録が付き、B の写真には何も付かなかった。
//   1. XML のあるフォルダの下にあるもの (同じ成果品・同じフォルダの中)
//   2. 記録の中にフォルダの名前 (オリジナルファイルフォルダ名 ORG001 など) があれば、それをパスに含むもの
//   3. 今までと同じ (XML のフォルダ名をパスに含む最初のもの → 最初のもの)
//   【変更 0.280】成果品 (INDEX_*.XML のあるフォルダ) を 2 つ以上開いたときは、XML と同じ成果品の中の候補だけから
//   選び、無ければ付けない (null)。0.279 は、候補が 1 つのときや XML の下に無いときに別の成果品のファイルへ
//   付けていた (コードレビュー_0279 の Codex R2)
// 【変更 0.693】relPath (記録の値がフォルダ付き: B/map.jpg など。小文字・区切りは /) があれば、パスの後ろがそれに合う候補を先に絞る。
// ちょうど 1 つならそれ。0.653 までは名前だけで選び、A/map.jpg と B/map.jpg があると並び順で付く先が変わった (0.653 のレビュー。既報 R7 に関わる経路)
export function pickXmlTarget(cands: ScanFile[], xmlDirLower: string, folderLower: string, recordNode: ParentNode | null, xmlDelivery: string | undefined, relPath = '') {
  if (xmlDelivery !== undefined && AppState.deliveryRoots.length >= 2) {
    cands = cands.filter(c => deliveryOfPath(c.customPath) === xmlDelivery);
    if (!cands.length) return null;
  }
  const lp = (c: ScanFile) => (c.customPath || c.name).toLowerCase();
  if (relPath.includes('/')) {
    const hit = cands.filter(c => lp(c).endsWith('/' + relPath));
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) cands = hit;
  }
  if (cands.length === 1) return cands[0];
  let pool = cands.filter(c => lp(c).startsWith(xmlDirLower));
  if (!pool.length) pool = cands;
  if (pool.length > 1 && recordNode) {
    const hints: string[] = [];
    const hint = (l: Element) => {
      const v = l.textContent.trim();
      if (v && !v.includes('.') && !/[\/\\]/.test(v) && /フォルダ|FOLDER|DIR/i.test(l.nodeName)) hints.push('/' + v.toLowerCase() + '/');
    };
    for (const l of recordLeaves(recordNode)) hint(l);
    // 【追加 0.280】記録の中に無ければ、記録の祖先の直下の葉からも拾う (コードレビュー_0279 の C3)。
    // OTHRS.XML はフォルダの名前 (その他サブフォルダ名) を記録 (その他資料情報) の外、1 つ上の
    // サブフォルダ情報の直下に書くので、0.279 では手掛かりが無く、同じ名前のファイルの最初のものに付いていた
    if (!hints.length) {
      for (let p = recordNode.parentNode; p && p.nodeType === 1; p = p.parentNode) {
        for (const c of p.children) if (!c.firstElementChild) hint(c);
        if (hints.length) break;
      }
    }
    if (hints.length) {
      const h = pool.filter(c => hints.some(x => lp(c).includes(x)));
      if (h.length) pool = h;
    }
  }
  return pool.find(c => lp(c).includes('/' + folderLower + '/')) || pool[0];
}
// 【追加 0.693】XML 宣言の中の encoding だけを消す (X38)。DOMParser には文字にした後で渡すので、宣言の encoding は要らない
export function stripXmlDeclEncoding(text: string) {
  return text.replace(/^(\s*<\?xml\b[^?]*?)\s*\bencoding\s*=\s*['"][^'"]+['"]/i, '$1');
}
// 【追加 0.693】全体情報の元の管理 XML を選ぶ (X24)。ルート直下の INDEX_*.XML → どこかの INDEX_*.XML (浅い順) → ルート直下のほかの XML。同じ段ではパスの順
export function pickIndexXml(xmlFiles: ScanFile[]) {
  // depthOf はパスの段の数 (ルート直下のファイルは 2)。isIndex は INDEX_*.XML か。byPath はパスの日本語の順
  const depthOf = (f: ScanFile) => (f.customPath || f.name).split('/').filter(p => p !== '').length;
  const isIndex = (f: ScanFile) => f.name.toUpperCase().startsWith('INDEX_') && f.name.toLowerCase().endsWith('.xml');
  const byPath = (a: ScanFile, b: ScanFile) => (a.customPath || a.name).localeCompare(b.customPath || b.name, 'ja');
  return xmlFiles.filter(f => depthOf(f) === 2 && isIndex(f)).sort(byPath)[0]
    || xmlFiles.filter(isIndex).sort((a, b) => depthOf(a) - depthOf(b) || byPath(a, b))[0]
    || xmlFiles.filter(f => depthOf(f) === 2 && f.name.toLowerCase().endsWith('.xml')).sort(byPath)[0];
}
// 【追加 0.904】管理ファイルでない XML の DOM を早く放すための見分け (0.877 のレビューの P10)。後の走査 (ファイル情報の構築) が XML の DOM を使うのは次のとき:
//   (1) INDEX_ で始まる (全体情報)・成果品のいちばん上の段にある (INDEX が無いときの全体情報の元 = pickIndexXml)
//   (2) そのフォルダーで最初に読む XML と、フォルダーと同じ名前の XML (フォルダ情報)
//   (3) 葉の値が、成果品の中のファイルの名前に当たる (属性・表題・分類を付ける) か、ファイル名の項目である (実体の無いファイルを数える)
// ここは (1)(2)。seenFolders は、もう XML を読めたフォルダーの控え (呼ぶ側が持ち、ここで足す。読めなかった XML では呼ばない)
export function xmlKeptByPlace(f: ScanFile, seenFolders: Set<string>): boolean {
  const kept = xmlPlaceKept(f, seenFolders);
  if (!/^INDEX_/i.test(f.name)) seenFolders.add(xmlFolderOf(f));
  return kept;
}
function xmlFolderOf(f: ScanFile): string {
  return (f.customPath || f.name).split('/').filter(p => p !== '').slice(0, -1).join('/');
}
/** 【追加 0.5491】xmlKeptByPlace と同じ答え。ただし seenFolders に足さない (DOM にする前に見るため) */
export function xmlPlaceKept(f: ScanFile, seenFolders: Set<string>): boolean {
  if (/^INDEX_/i.test(f.name)) return true;
  const parts = (f.customPath || f.name).split('/').filter(p => p !== '');
  const folderName = parts.length > 1 ? parts[parts.length - 2] : 'root';
  return !seenFolders.has(parts.slice(0, -1).join('/')) || parts.length === 2 || f.name.toUpperCase() === folderName.toUpperCase() + '.XML';
}
/**
 * 【追加 0.5491】DOM にしなくても、後で使わない (xmlKeptByPlace でも xmlLeafNamesFile でも残らず、フォルダ名の項目も無い) と文字だけで
 * 言える XML なら、根の要素の名前 (localName) を返す。言えなければ null (今までどおり DOM にする)。速さ 8 回目。
 * 0.5481 までは、管理ファイルでないデータの XML (施工履歴・測量のデータなど、16 MB まで) も 1 つずつ DOM にして葉を全部見てから捨て、
 * 1.5 MB の XML 40 個のフォルダを開くときの止まりが合計 12.8〜14.5 秒あった (→ 1.8〜2.3 秒)。
 * 確かめ方: 葉の値の最後の「/」「\」より後ろは、文字では閉じタグ「</」の直前から「/」「\」「>」まで。そこがファイルの名前に当たるかを見る。
 *   「>」が値の中にあると短く切れるが、名前に「<」「>」を含むファイルが無ければ、当たらない答えは同じ (当たれば DOM にするだけ)。
 *   見分けられない形 (注釈・CDATA・DOCTYPE・処理命令・実体参照の & を含む値) と、項目の名前に「フォルダ名」「ディレクトリ名」「ファイル名」
 *   「DIR_NAME」がある XML は DOM にする。壊れた XML の知らせは、DOM にした XML だけに出る (使わないデータの XML は開くときに知らせる)
 */
export function xmlSkimUnused(text: string, fileNameMap: Map<string, unknown[]>): string | null {
  if (text.includes('<!') || text.includes('フォルダ名') || text.includes('ディレクトリ名') || text.includes('ファイル名') || /dir_name/i.test(text)) return null;
  let s = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const skipWs = () => { while (s < text.length && /\s/.test(text[s])) s++; };
  skipWs();
  if (text.startsWith('<?', s)) { const e = text.indexOf('?>', s + 2); if (e < 0) return null; s = e + 2; skipWs(); }
  if (text.includes('<?', s) || text.charCodeAt(s) !== 60) return null;
  const m = /^<([^\s/>]+)/.exec(text.slice(s, s + 512));
  if (!m) return null;
  for (let p = text.indexOf('</', s); p >= 0; p = text.indexOf('</', p + 2)) {
    let q = p;
    while (q > s) { const c = text.charCodeAt(q - 1); if (c === 62 || c === 60 || c === 47 || c === 92) break; q--; }
    if (q === p) continue;
    const raw = text.slice(q, p);
    if (raw.includes('&')) return null;
    const c = text.charCodeAt(q - 1);
    const v = (c === 47 || c === 92 ? raw.trimEnd() : raw.trim()).replaceAll('\u00a0', ' ');
    if (v && fileNameMap.get(v.toLowerCase())?.length) return null;
  }
  const colon = m[1].indexOf(':');
  return colon >= 0 ? m[1].slice(colon + 1) : m[1];
}
/** 【追加 0.5491】xmlSkimUnused を使ってよいか (ファイルの名前に「<」「>」が無い。ふつうの成果品はいつも当たる) */
export function fileNamesSkimSafe(fileNameMap: Map<string, unknown[]>): boolean {
  for (const k of fileNameMap.keys()) if (k.includes('<') || k.includes('>')) return false;
  return true;
}
// 【追加 0.904】(3) 葉の値 (「.」を含むもの) が、後の走査で使われるか。後の走査と同じ読み方 (最後の / ・\ より後ろを、小文字にして名前で引く)
export function xmlLeafNamesFile(tag: string, value: string, fileNameMap: Map<string, unknown[]>): boolean {
  const same = fileNameMap.get((value.split(/[/\\]/).pop() || '').toLowerCase());
  return !!same?.length || namesDeliveredFile(tag, value);
}
const SCAN_SLICE_MS = 100;   // 【追加 0.2141】管理ファイルの葉を続けて見る長さ (これを超えたら手を離す)
export const XML_META_MAX = XML_META_BYTES;   // 【追加 0.280】管理ファイルとして読む XML の大きさの上限
export const MGMT_XML_MAX = MGMT_XML_BYTES;   // 【追加 0.967】名前が管理ファイルの形 (isManagementXml) の XML の上限
const LANDXML_HEAD = /<(?:[\w.-]+:)?LandXML[\s>/]/;   // 【追加 0.4001】先頭 4 KB にこの形があれば LandXML (headIsLandXml と同じ)
/** 【追加 0.4001】根の要素が LandXML か (前の XML 宣言・注釈・処理命令・DOCTYPE・空白は飛ばす。先頭 4 KB の中で決まらなければ違うとする) */
export function rootIsLandXml(text: string): boolean {
  const head = text.slice(0, 4096).replace(/^\uFEFF/, '').replace(/^(?:\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>\[]*(?:\[[\s\S]*?\])?\s*>)*/i, '');
  return /^<(?:[\w.-]+:)?LandXML[\s>/]/.test(head);
}
/** 【追加 0.967】先頭が LandXML か (名前が管理ファイルの形でも、大きな LandXML は管理ファイルとして読まない) */
async function headIsLandXml(f: Blob): Promise<boolean> {
  try {
    const head = new TextDecoder('latin1').decode(new Uint8Array(await f.slice(0, 4096).arrayBuffer()));
    return LANDXML_HEAD.test(head);
  } catch { return false; }
}
/** 【追加 0.967】管理ファイルとして読むには大きすぎるか。名前が管理ファイルの形 (INDEX_C.XML・PHOTO/PHOTO.XML・フォルダと同じ名前の XML など) のものは
 *  MGMT_XML_MAX (64 MB) まで、ほかは XML_META_MAX (16 MB) まで読む。先頭が LandXML のもの (大きな 3 次元設計データ) は名前によらず 16 MB まで。
 *  0.966 までは 16 MB で切り、写真が 2 万枚ほどを超える PHOTO.XML (3 万枚で約 22 MB) を管理ファイルとして読まず、写真の表題・分類・属性が全部出なかった
 *  (3 万枚の PHOTO.XML の DOM は Chromium で約 2.4 秒) */
export async function metaXmlTooLarge(f: ScanFile): Promise<boolean> {
  if (f.size <= XML_META_MAX) return false;
  if (!isManagementXml(String(f.customPath || f.name)) || f.size > MGMT_XML_MAX) return true;
  return headIsLandXml(f);
}
/** 【追加 0.5021】ファイルの大きさを先に読む (91 回目のレビュー R2)。フォルダの <input> で選んだ File (Firefox・Safari、選ぶ画面が止められた Edge・Chrome) は、
 *  Chromium で大きさを初めて読むたびにファイルを 1 つずつ調べる (2 万 3 千件で 3.9 秒)。0.5001 までは管理ファイルの大きさの確かめと合計の大きさの所で
 *  まとめて調べ、その間の 6 秒ほどは画面も「中止」も止まった。ここで SCAN_SLICE_MS ごとに手を離して進み具合を出す。
 *  選ぶ画面 (getFile) ・ドラッグ＆ドロップ・書庫から来た File は大きさを持っているので、すぐ終わる */
export async function touchFileSizes(files: { size: number }[], onSlice?: (done: number) => void): Promise<void> {
  let t0 = performance.now();
  for (let i = 0; i < files.length; i++) {
    void files[i].size;
    if ((i & 63) === 63 && performance.now() - t0 > SCAN_SLICE_MS) {
      onSlice?.(i + 1);
      await yieldToMain();
      LoadCancel.check();
      t0 = performance.now();
    }
  }
}
/** 【追加 0.5061】管理ファイルとして読めなかった XML (組み立ての最後に読み取り結果へ載せる。S2) */
let xmlFailedLog: { path: string; name: string; why: string }[] = [];
// 渡されたファイルから、ツリー・管理ファイルの記録・名前の引き表・参照を組み立てる
export async function buildDirectoryAndMetadata(filesArray: ScanFile[]) {
  await touchFileSizes(filesArray, done => { loadingStatus.innerText = `ファイルの大きさを確かめています... (${done.toLocaleString('ja-JP')} / ${filesArray.length.toLocaleString('ja-JP')})`; });
  const fileNameMap = new Map<string, ScanFile[]>();
  filesArray.forEach(f => {
    let nameLower = f.name.toLowerCase();
    let same = fileNameMap.get(nameLower);
    if (!same) fileNameMap.set(nameLower, same = []);
    same.push(f);
  });
  let xmlFiles = filesArray.filter(f => f.name.toLowerCase().endsWith('.xml'));
  xmlFiles.sort((a, b) => {
    let aIsRootIndex = (a.customPath || a.name).split('/').filter(p => p !== "").length === 2 || a.name.toUpperCase().startsWith('INDEX_');
    let bIsRootIndex = (b.customPath || b.name).split('/').filter(p => p !== "").length === 2 || b.name.toUpperCase().startsWith('INDEX_');
    return aIsRootIndex === bIsRootIndex ? 0 : aIsRootIndex ? -1 : 1;
  });
  // 【追加 0.279】INDEX_*.XML のあるフォルダを成果品の根とする (ツリーの id の形 + '/')。2 つ以上あれば、
  // 参考図などの名前の引き当てを成果品ごとに分ける (コードレビュー_0277 の R1)
  AppState.deliveryRoots = Array.from(new Set(xmlFiles.filter(f => /^INDEX_/i.test(f.name))
    .map(f => ['root'].concat((f.customPath || f.name).split('/').filter(p => p !== '').slice(1, -1)).join('/') + '/')));
  AppState.deliveryCache = new Map();
  loadingStatus.innerText = `XMLメタデータを抽出中...`;
  const skimSafe = fileNamesSkimSafe(fileNameMap);   // 【追加 0.5491】
  const xmlSeenFolders = new Set<string>();   // 【追加 0.904】もう XML を読めたフォルダー (P10)
  let folderOrderMap: Record<string, { order: number; jpName: string }> = {};
  let folderOrderCounter = 1;
  // 【変更 0.5021】手を離すのは SCAN_SLICE_MS ごとに (91 回目のレビュー R1)。0.5001 までは 5 件ごとに setTimeout で待ち、入れ子の最短 4 ミリ秒が
  //   積み重なった (小さな XML 2,000 個で 1.6 秒)。下の「ファイル情報を構築中」も同じ
  const xmlParseFailed: string[] = [];   // 【追加 0.5021】読めなかった XML の名前 (知らせは最後に 1 つにまとめる。R3)
  xmlFailedLog = [];   // 【追加 0.5061】同じく、道筋と理由 (読み取り結果に載せる。S2)
  let xmlSliceT0 = -Infinity;
  // 【追加 0.5021】小さな XML は XML_READ_AHEAD 個先まで読み始めておく (91 回目のレビュー R4)。0.5001 までは 1 つ読み終えてから次を読み始め、
  //   読む待ち (1 つ 1 ミリ秒ほど) が数だけ積み重なった。読めない (消えたなど) ものは、順番が来たときに今までどおり「解析に失敗」になる
  const ahead = new Map<number, Promise<ArrayBuffer>>();
  const readAhead = (from: number) => {
    for (let k = from; k < Math.min(xmlFiles.length, from + XML_READ_AHEAD); k++) {
      if (ahead.has(k) || !(xmlFiles[k].size <= XML_READ_AHEAD_BYTES)) continue;
      const p = xmlFiles[k].arrayBuffer();
      p.catch(e => ignored('順番が来たときに知らせる', e));
      ahead.set(k, p);
    }
  };
  for (let i = 0; i < xmlFiles.length; i++) {
    if (performance.now() - xmlSliceT0 > SCAN_SLICE_MS) {
      loadingStatus.innerText = `XMLデータを解析中... (${i + 1} / ${xmlFiles.length})`;
      await yieldToMain();
      LoadCancel.check();   // 【追加 0.960】
      xmlSliceT0 = performance.now();
    }
    const xmlFile = xmlFiles[i];
    // 【追加 0.280】大きな XML (3 次元設計データの LandXML など) は管理ファイルとして読まない (コードレビュー_0279 の C5)。
    // 0.279 までは大きさに関係なく全部を DOM にし、葉を 2 回ずつ見ていた (42.8 MB で 4 秒ほど)。管理ファイルは
    // 大きくても数 MB。ファイルとしてはツリーに出し、開けば文字で見られる
    // 【変更 0.967】名前が管理ファイルの形のものは 64 MB まで読む (metaXmlTooLarge)
    if (await metaXmlTooLarge(xmlFile)) {
      console.info('大きな XML のため、管理ファイルとしては読みませんでした:', xmlFile.customPath, xmlFile.size);
      xmlFile.xmlRoot = '#large';   // 【追加 0.938】管理ファイルとして隠さない (923-01)
      continue;
    }
    const pre = ahead.get(i);
    ahead.delete(i);
    readAhead(i + 1);
    try {
      const text = pre ? decodeMetaXmlBytes(new Uint8Array(await pre)) : await detectEncodingAndReadText(xmlFile);
      // 【追加 0.4001】LandXML (3 次元設計データ・線形・TIN) は管理ファイルでないので、大きさによらず DOM にしない。0.3981 までは 16 MB までの
      //   LandXML を全部 DOM にし、成果品のいちばん上の段にあれば全体情報の元 (座標の葉が何千行も並ぶ) に、フォルダで最初の XML ならフォルダ情報の元にした
      //   (6 MB で解析 0.5 秒 + 葉の取り出し 0.2 秒、本体が 1 秒止まった)。根の名前はツリーに出すかの見分けに使うので付けておく
      if (rootIsLandXml(text)) { xmlFile.xmlRoot = 'LandXML'; continue; }
      // 【追加 0.5491】後で使わないと文字だけで分かる大きめの XML は DOM にしない (xmlSkimUnused)
      if (skimSafe && text.length >= XML_META_SKIM_CHARS && !xmlPlaceKept(xmlFile, xmlSeenFolders)) {
        const root = xmlSkimUnused(text, fileNameMap);
        if (root !== null) { xmlFile.xmlRoot = root; continue; }
      }
      // 【修正 0.185】消すのは既定の名前空間 (xmlns="…") だけにする。xmlns:xsi="…" まで消すと、
      // xsi:noNamespaceSchemaLocation のような接頭辞付きの属性が宙に浮いて構文エラーになり、
      // その XML の項目がすべて読めなくなっていた。
      // 【変更 0.693】encoding を消すのは先頭の XML 宣言の中だけにする。0.653 までは本文の「encoding="…"」の形まで消し、工事名称などが変わっていた (X38)
      let cleanText = stripXmlDeclEncoding(text).replace(/\bxmlns="[^"]*"/gi, '');
      const doc = new DOMParser().parseFromString(cleanText, "text/xml");
      // DOMParser固有の構文エラー検知
      const parserError = xmlParserError(doc);
      if (parserError) {
        throw new Error('XML構文エラー: ' + xmlErrorText(parserError));   // 【変更 0.1931】英語の前置きを外す
      }
      xmlFile.parsedDoc = doc;
      xmlFile.xmlRoot = doc.documentElement ? doc.documentElement.localName || doc.documentElement.nodeName : '';   // 【追加 0.938】ツリーに出すかの判定に使う (923-01)
      // 【追加 0.904】この XML を後の走査 (ファイル情報の構築) で使うか (0.877 のレビューの P10)。使わないと分かった DOM は、下ですぐ放す
      let usedLater = xmlKeptByPlace(xmlFile, xmlSeenFolders);
      const allElements = Array.from(doc.querySelectorAll('*'));
      for (let el of allElements) {
        if (el.firstElementChild) continue;   // 【変更 0.2141】子の有無は firstElementChild で (children を作らない。写真 3 万枚で 0.4 秒)
        let tagName = el.nodeName;
        let upperTagName = tagName.toUpperCase();
        let textVal = el.textContent.trim().replaceAll(' ', ' ');
        if (!usedLater && textVal.includes('.') && xmlLeafNamesFile(tagName, textVal, fileNameMap)) usedLater = true;   // 【追加 0.904】
        if (!textVal || textVal.includes('.')) continue;
        if (upperTagName.includes('フォルダ名') || upperTagName.includes('ディレクトリ名') || upperTagName === 'DIR_NAME') {
          let dirPathLower = textVal.toLowerCase().replaceAll('\\', '/');
          // 【修正 0.1042】フォルダ名は、それを書いた管理ファイルのフォルダからの道筋として控える (OTHRS.XML の ORG001 は othrs/org001)。
          //   0.1041 までは書いてある名前のまま (org001) 控え、ツリーでは道筋で見つからないとフォルダの名前だけで引いたので、
          //   REGISTER/ORG001 にも OTHRS/ORG001 の日本語名「出来形管理資料」が付いた (使う人の目で通しで使った確認_1011 の #14)。
          //   自分のフォルダの名前 (OTHRS.XML の その他フォルダ名 OTHRS) と、自分のフォルダから書いた道筋 (PHOTO/PIC) は、そのフォルダの親から数える
          dirPathLower = scopedFolderKey(xmlFile.customPath || xmlFile.name, dirPathLower);
          let jpName = "";
          let parent = el.parentNode;
          // 【v0.96 バグ修正】以前は「日本語名を含む最初の兄弟」を無条件に採用していた。
          // OTHRS.XML のように 1 レコードに 1 組しか無い場合は正しく動くが、
          // INDEX_C.XML のようにフォルダ名と日本語名の組が同じ親の下へ平らに
          // 並ぶ構成では、全フォルダが最初の 1 件(例:「発注図」)の名前になってしまい、
          // 「発注図 <PHOTO>」「発注図 <OTHRS>」のような表示になっていた。
          // タグ名の接頭辞(写真フォルダ名 → 写真)が一致する兄弟を優先して拾う。
          const stripFolderSuffix = (t: string) => t
            .replace(/ファイルフォルダ名$/, '').replace(/フォルダ名$/, '')
            .replace(/ディレクトリ名$/, '').replace(/フォルダ$/, '');
          const tagPrefix = stripFolderSuffix(tagName);
          if (parent) {
            const jpSibs = [];
            for (let sibling of parent.children) {
              let sibUpper = sibling.nodeName.toUpperCase();
              if (sibling !== el && (sibUpper.includes('日本語名') || sibUpper.includes('JPN'))) {
                jpSibs.push(sibling);
              }
            }
            let picked = null;
            if (tagPrefix) {
              picked = jpSibs.find(sb => sb.nodeName.startsWith(tagPrefix));
            }
            // 接頭辞一致が無く、日本語名が 1 つしか無いなら従来どおりそれを使う
            if (!picked && jpSibs.length === 1) picked = jpSibs[0];
            if (picked) jpName = picked.textContent.trim().replaceAll(' ', ' ');
          }
          if (!jpName) {
            jpName = tagName.replace(/ファイルフォルダ名$/, '').replace(/フォルダ名$/, '').replace(/ディレクトリ名$/, '');
            if (jpName.toUpperCase() === 'DIR_NAME') jpName = "";
          }
          if (!folderOrderMap[dirPathLower]) {
            folderOrderMap[dirPathLower] = {
              order: folderOrderCounter++,
              jpName: jpName
            };
          }
        }
      }
      // 【追加 0.904】管理ファイルでない XML (LandXML・測量や施工履歴のデータなど) の DOM は、ここで放す (P10)。0.902 までは 16 MB 以下の XML を
      // 全部 DOM にしたまま、ツリーを作り終えるまで持った。データの XML が多い成果品では、メモリーが XML の合計の約 13 倍になり
      // (3.3 MB × 200 個で +8.4 GB)、タブが落ちた。後の走査はこの XML を飛ばすので、時間もおよそ半分になる
      if (!usedLater) delete xmlFile.parsedDoc;
    } catch (e) {
      console.warn("XML Parse Exception on ", xmlFile.name, e);
      xmlParseFailed.push(xmlFile.name);   // 【変更 0.5021】1 件ずつ知らせを出さない (R3)
      xmlFailedLog.push({ path: String(xmlFile.customPath || xmlFile.name), name: xmlFile.name, why: errMessage(e) || String(e) });   // 【追加 0.5061】S2
    }
  }
  // 【変更 0.5021】読めなかった XML の知らせを 1 つにまとめる (91 回目のレビュー R3)。0.5001 までは 1 件ごとに知らせを出し、壊れた XML が 2,000 個の
  //   成果品では知らせを 2,000 個重ね (1 つ出すたびに画面の配置を計算し直すので、開くのが 16 秒遅れた)、画面の上を埋めた
  if (xmlParseFailed.length) {
    const names = xmlParseFailed.slice(0, 3).join('、');
    showToast(`XMLファイルの解析に失敗しました: ${names}` + (xmlParseFailed.length > 3 ? ` ほか ${(xmlParseFailed.length - 3).toLocaleString('ja-JP')} 件` : ''), 'warning');
  }
  AppState.fileMissing = [];   // 【追加 0.557】
  let metadataMap: Record<string, FileMeta> = {};
  // 【追加 0.693】ファイル名の項目 (写真ファイル名など。namesDeliveredFile) で付けた記録か。ほかの項目 (備考などにファイル名と同じ文字があるもの) の記録は、
  // まだ記録の無いファイルにだけ付け、すでにある記録を上書きしない。0.653 までは別の XML の <備考>map.jpg</備考> で
  // 正しい写真の題名が置き換わった (0.653 のレビューの「既報に関連する XML 属性の誤割当て」)
  const strongMeta = new Set<string>();
  const strongNear = new Map<string, number>();   // 【追加 0.953】ファイルの記録を書いた XML の近さ (XML のフォルダがファイルの上にあればその深さ、無ければ -1)
  let folderMetadataMap: Record<string, { html: string; tooltip: string; attrs: RecordItem[] }> = {};
  // 【追加 0.768】ファイルの順序 (左ツリーのソート) の材料。管理 XML の記載の位置・管理番号・日付を、下の照合 (pickXmlTarget) で
  // 決まった実ファイルごとに控える。対応表 (shell/tree-sort の XML_PROFILES) にある種類の XML だけ。parsedDoc を捨てる前に取り出す
  const orderCol = createXmlOrderCollector();
  // 【追加 0.1040】管理ファイルに書かれているのに無いファイル (使う人の目で通しで使った確認_1011 の #1)。0.1011 までは知らせが数秒出るだけで、
  // ツリー・一覧からは黙って消え、検査員が欠けに気付けなかった。記録の属性・分類を作り、ツリーと一覧に「ファイルなし」の行で残す
  const missingRecs: { xmlKey: string; xmlDir: string; rel: string; meta: FileMeta; leaf: Element; profile: ReturnType<typeof detectXmlProfile>; xmlDirLower: string }[] = [];
  const xmlFileDirs = new Map<string, Map<string, number>>();   // 管理ファイル → 書かれたファイルが見つかったフォルダ (元の大文字・小文字) と数
  let infoSliceT0 = -Infinity;
  for (let i = 0; i < xmlFiles.length; i++) {
    if (performance.now() - infoSliceT0 > SCAN_SLICE_MS) {   // 【変更 0.5021】SCAN_SLICE_MS ごとに (R1)
      loadingStatus.innerText = `ファイル情報を構築中... (${i + 1} / ${xmlFiles.length})`;
      await yieldToMain();
      LoadCancel.check();   // 【追加 0.960】
      infoSliceT0 = performance.now();
    }
    const xmlFile = xmlFiles[i];
    if (!xmlFile.parsedDoc) continue;
    const pathParts = (xmlFile.customPath || xmlFile.name).split('/').filter(p => p !== "");
    const folderName = pathParts.length > 1 ? pathParts[pathParts.length - 2].toLowerCase() : "root";
    const doc = xmlFile.parsedDoc;
    const upperName = xmlFile.name.toUpperCase();
    const xmlDirLower = (xmlFile.customPath || xmlFile.name).toLowerCase().replace(/[^/]*$/, '');   // 【追加 0.279】XML のあるフォルダ (末尾 /)
    const xmlDelivery = deliveryOfPath(xmlFile.customPath);   // 【追加 0.280】XML のある成果品の根
    const orderProfile = detectXmlProfile(doc);   // 【追加 0.768】ルート要素と DTD で種類を見分ける (無ければ順序の材料にしない)
    const xmlKey = (xmlFile.customPath || xmlFile.name).toLowerCase();
    if (!upperName.startsWith('INDEX_')) {
      let fIdParts = ["root"];
      for (let j = 1; j < pathParts.length - 1; j++) fIdParts.push(pathParts[j]);
      let targetFolderId = fIdParts.join('/');
      let relativePath = targetFolderId.replace(/^root\//, '').toLowerCase().replace(/\/$/, '');
      let folderDispName = folderOrderMap[relativePath]?.jpName ? folderOrderMap[relativePath].jpName : folderName.toUpperCase();
      if (!folderMetadataMap[targetFolderId] || upperName === folderName.toUpperCase() + '.XML') {
        // 【変更 0.449】項目をデータとして取り出してから HTML にする
        const folderItems = extractFolderItems(doc);
        let safeAttrHtml = folderItemsHtml(folderDispName, folderItems);
        folderMetadataMap[targetFolderId] = {
          html: safeAttrHtml,
          tooltip: safeAttrHtml,
          attrs: folderItems
        };
      }
    }
    const leaves = Array.from(doc.querySelectorAll('*')).filter(el => !el.firstElementChild);   // 【変更 0.2141】同上
    // 【追加 0.859】大きな記録 (要素が RECORD_BIG 個を超える) から属性を作る手間を、管理ファイル 1 つにつき RECORD_WORK までにする。
    //   記録の要素が無く、1 つの親の下にファイル名が何千個も並ぶ XML (壊れた管理ファイル・独自の形式) では、どの葉にも同じ親が記録として返り、
    //   葉ごとにその親の全部の葉から属性を作るので、時間もメモリーも件数の 2 乗になった (6,000 個でタブが落ちた。0.802 のレビューの A3)。
    //   ふつうの記録 (写真 1 枚で数十個) は数えないので、今までどおり。
    const recSize = new Map<ParentNode, number>();
    let recWork = 0, recSkipped = 0;
    const tooBig = (n: ParentNode | null) => {
      if (!n) return false;
      let c = recSize.get(n);
      if (c === undefined) { c = n.querySelectorAll('*').length; recSize.set(n, c); }
      if (c <= RECORD_BIG) return false;
      recWork += c;
      if (recWork <= RECORD_WORK) return false;
      recSkipped++;
      return true;
    };
    let sliceT0 = performance.now(), leafN = 0;
    for (let leaf of leaves) {
      // 【追加 0.2141】大きな管理ファイル (写真 3 万枚の PHOTO.XML で約 1 秒) の途中でも、SCAN_SLICE_MS ごとに手を離す (進み具合の表示と「中止」が効くように)
      if ((++leafN & 1023) === 0 && performance.now() - sliceT0 > SCAN_SLICE_MS) {
        loadingStatus.innerText = `ファイル情報を構築中... (${i + 1} / ${xmlFiles.length}・${xmlFile.name} ${Math.floor(leafN * 100 / leaves.length)}%)`;
        await yieldToMain();   // 【変更 0.5021】
        LoadCancel.check();
        sliceT0 = performance.now();
      }
      let textVal = (leaf as any).textContent.trim().replaceAll(' ', ' ');
      if (textVal.includes('.')) {
        let fileNameLower = textVal.split(/[/\\]/).pop().toLowerCase();
        let folderLower = folderName.toLowerCase();
        let actualFile = null;
        let candidates = fileNameMap.get(fileNameLower);
        let recordNode: ParentNode | null = null;
        if (candidates && candidates.length > 0) {
          // 【変更 0.279】XML のある場所の下を先に探す (pickXmlTarget。コードレビュー_0277 の R1)
          recordNode = findRecordNode(leaf as Node, folderName);
          const relPath = textVal.replaceAll('\\', '/').split('/').map((x: string) => x.trim()).filter((x: string) => x !== '' && x !== '.').join('/').toLowerCase();   // 【追加 0.693】
          actualFile = pickXmlTarget(candidates, xmlDirLower, folderLower, recordNode, xmlDelivery, relPath);
        }
        // 【追加 0.557】書いてあるのに実体が無いファイルを数える。木に出ないだけで気づけなかった
        if (!actualFile && namesDeliveredFile((leaf as Element).nodeName, textVal)) {
          AppState.fileMissing.push(textVal);
          // 【追加 0.1040】無いファイルの記録も、属性・分類・一覧の項目を作って控える (置き場は下で決める)
          let rn = findRecordNode(leaf as Node, folderName);
          if (tooBig(rn)) rn = null;
          const items = extractRecordItems(rn, textVal);
          const smart = extractSmartLabel(rn, textVal);
          missingRecs.push({ xmlKey, xmlDir: (xmlFile.customPath || xmlFile.name).replace(/[^/]*$/, ''), rel: textVal.replaceAll('\\', '/'),
            meta: { html: rn ? recordItemsHtml(textVal, items) : '', treeExtra: smart ? smart.full : '', hasRef: false, refFiles: [],
              group: extractGroupPath(rn, folderName), fields: recordFieldsOf(items), title: smart ? smart.title : '', attrs: items },
            leaf: leaf as Element, profile: orderProfile, xmlDirLower });
        }
        if (actualFile) {
          let actualFilePath = (actualFile.customPath || actualFile.name).toLowerCase();
          const strong = namesDeliveredFile((leaf as Element).nodeName, textVal);   // 【追加 0.693】
          if (strong) {   // 【追加 0.1040】無いファイルの置き場を、同じ管理ファイルのほかのファイルの置き場から決める
            const dir = (actualFile.customPath || actualFile.name).replace(/[^/]*$/, '');
            let m = xmlFileDirs.get(xmlKey);
            if (!m) xmlFileDirs.set(xmlKey, m = new Map());
            m.set(dir, (m.get(dir) || 0) + 1);
          }
          if (strong && orderProfile) orderCol.note(orderProfile, leaf as Element, xmlKey, xmlDirLower, actualFilePath);   // 【追加 0.768】
          if (!strong && metadataMap[actualFilePath]) continue;
          if (strong) {
            // 【追加 0.953】ファイルの上のフォルダにある XML (図面なら DRAWINGF の DRAWING.XML) の記録を、よそのフォルダの XML
            // (打合せ簿の 関連資料 の 図面ファイル名 など) の記録で上書きしない。近い XML を優先する。0.952 までは後から読んだ XML が勝ち、
            // 図面の図面名・縮尺・分類が消えて「(分類情報なし)」に入った (0.952 のレビュー D-03)
            const near = actualFilePath.startsWith(xmlDirLower) ? xmlDirLower.length : -1, had = strongNear.get(actualFilePath);
            if (had !== undefined && near < had) continue;
            strongNear.set(actualFilePath, near);
            strongMeta.add(actualFilePath);
          }
          else if (strongMeta.has(actualFilePath)) continue;
          // 【変更 0.280】0.279 の「ファイルに近いフォルダの XML の記録は上書きしない」をやめた (コードレビュー_0279 の C2)。
          // 管理ファイルかどうかを見なかったので、ORG フォルダの中の普通の XML が OTHRS.XML などの記録を必ず
          // 押しのけていた。別の成果品の XML の記録が付かないことは pickXmlTarget で守る。同じ成果品の中では
          // 0.278 までと同じく、後の記録で上書きする
          // 【変更 0.449】項目をデータ (RecordItem) として 1 回だけ取り出し、属性の HTML・参考図・一覧表の項目をそこから作る。
          // 0.448 までは、それぞれが同じ葉をたどっていた (中身は同じ)
          if (tooBig(recordNode)) recordNode = null;   // 【追加 0.859】属性・表題・分類は付けず、木には出す
          const items = extractRecordItems(recordNode, textVal);
          let attrHtml = recordNode ? recordItemsHtml(textVal, items) : "";
          const smart = extractSmartLabel(recordNode, textVal);
          let treeExtraText = smart ? smart.full : "";
          // 【v1.00】表題だけの形。サムネイルのキャプションと分類ツリーで使う。
          let titleText = smart ? smart.title : "";
          const refFiles = items.filter(it => it.isRef).map(it => it.value);
          metadataMap[actualFilePath] = {
            html: attrHtml,
            treeExtra: treeExtraText,
            hasRef: refFiles.length > 0,
            refFiles: refFiles,
            // 【v0.95】分類表示モード用。写真なら 写真-大分類/写真区分/工種/種別/細別
            group: extractGroupPath(recordNode, folderName),
            // 【v0.98】管理項目一覧表用
            fields: recordFieldsOf(items),
            // 【v1.00】表題だけ(種類の接頭辞なし)
            title: titleText,
            attrs: items   // 【追加 0.449】
          };
        }
      }
    }
    if (recSkipped) showToast(xmlFile.name + ': 記録の区切りが読み取れず、要素が多すぎるため、' + recSkipped.toLocaleString('ja-JP') + ' 件のファイルには属性を付けていません', 'warning');   // 【追加 0.859】
  }
  // 【追加 0.1040】無いファイルの行の置き場。記録にフォルダが書いてあれば管理ファイルのフォルダからの道筋、無ければ同じ管理ファイルの
  // ほかのファイルがいちばん多く入っているフォルダ (打合せ簿なら MEET/ORG)、それも無ければ管理ファイルのフォルダ
  const phantoms: ScanFile[] = [];
  {
    const seen = new Set<string>();
    const existing = new Set(filesArray.map(f => (f.customPath || f.name).toLowerCase()));
    for (const m of missingRecs) {
      const parts = m.rel.split('/').map(x => x.trim()).filter(x => x && x !== '.' && x !== '..');
      const name = parts.pop() || m.rel;
      let dir = m.xmlDir;
      if (parts.length) dir = m.xmlDir + parts.join('/') + '/';
      else {
        const d = xmlFileDirs.get(m.xmlKey);
        if (d?.size) dir = [...d.entries()].sort((a, b) => b[1] - a[1])[0][0];
      }
      const p = dir + name, key = p.toLowerCase();
      if (seen.has(key) || existing.has(key)) continue;
      seen.add(key);
      metadataMap[key] = m.meta;
      if (m.profile) orderCol.note(m.profile, m.leaf, m.xmlKey, m.xmlDirLower, key);   // 管理番号・日付の順にも並ぶように
      phantoms.push(missingScanFile(name, p));
    }
  }
  let rootName = filesArray.length > 0 ? (filesArray[0].customPath || filesArray[0].name).split('/')[0] : "電子成果品";
  let rootTooltipHtml = '';
  let rootAttrHtml = '';
  let rootAttrs: RecordItem[] | null = null;   // 【追加 0.449】
  // 【変更 0.693】全体情報の元は、ルート直下の INDEX_*.XML → どこかの INDEX_*.XML (浅い順) → ルート直下のほかの XML の順に選ぶ (同じ段ではパスの順)。
  // 0.653 までは、ルート直下の XML なら名前を問わず並び順で最初のものを採り、OTHER.XML が先だと工事名称などが別の XML のものになった (0.653 のレビューの X24)
  const indexXmlFile = pickIndexXml(xmlFiles);
  // 【追加 0.241】信憑性確認・改ざん検知結果の印刷の表紙に出す工事名称・発注者・受注者
  // (要領の版で要素名が違うので、いくつかの名前を順に探す。見つからなければ空)
  (AppState as any).projectInfo = { name: '', nameLabel: '工事名称', orderer: '', contractor: '',
    folder: filesArray.length > 0 ? (filesArray[0].customPath || filesArray[0].name).split('/')[0] : '' };
  if (indexXmlFile?.parsedDoc) {
    const doc = indexXmlFile.parsedDoc;
    {
      const pick = (tags: string[]) => {
        for (const t of tags) {
          const els = doc.getElementsByTagName(t);
          for (const e of els) { const v = e.textContent.replace(/\s+/g, ' ').trim(); if (v) return v; }
        }
        return '';
      };
      const pi = (AppState as any).projectInfo;
      pi.name = pick(['工事名称', 'KOUJI_NAME']);
      if (!pi.name) { pi.name = pick(['業務名称', 'GYOUMU_NAME']); if (pi.name) pi.nameLabel = '業務名称'; }
      const ord: string[] = [];
      ['発注者-大分類', '発注者-中分類', '発注者-小分類'].forEach(t => { const v = pick([t]); if (v && !ord.includes(v)) ord.push(v); });
      pi.orderer = ord.length ? ord.join(' ') : pick(['発注者機関事務所名', '発注者名', '発注者機関名']);
      pi.contractor = pick(['受注者名', '請負者名', '受注者-名称']);
      // 【追加 0.965】工事写真台帳の表紙: 工事番号・発注年度・工期・工事箇所 (住所は複数なら「、」でつなぐ)
      pi.no = pick(['工事番号']);
      pi.year = pick(['発注年度']);
      pi.start = pick(['工期開始日']);
      pi.end = pick(['工期終了日']);
      const addr: string[] = [];
      for (const e of doc.getElementsByTagName('住所')) { const v = e.textContent.replace(/\s+/g, ' ').trim(); if (v && !addr.includes(v)) addr.push(v); }
      pi.place = addr.join('、');
    }
    const nameTags = ['KOUJI_NAME', '工事名称', 'GYOUMU_NAME', '業務名称'];
    for (let tag of nameTags) {
      const els = doc.getElementsByTagName(tag);
      if (els.length > 0) {
        let val = els[0].textContent.trim().replaceAll(' ', ' ');
        if (val) {
          rootName = val;
          break;
        }
      }
    }
    rootAttrs = extractFolderItems(doc, true);   // 【変更 0.1042】深い項目も (#3)。 【変更 0.449】項目をデータとして取り出してから HTML にする
    rootAttrHtml = folderItemsHtml(rootName, rootAttrs);
    // 【修正 0.185】中の名前はエスケープ済みなので、エスケープした名前で探す。置き換え後の文字は関数で返す
    // ("$&" などが特別な意味にならないように)
    rootAttrHtml = rootAttrHtml.replace('フォルダ情報: ' + escapeHtml(rootName), () => '全体情報: ' + escapeHtml(rootName));
    rootTooltipHtml = rootAttrHtml;
  } else {
    rootAttrHtml = `<div class="attr-row attr-header">全体情報: ${escapeHtml(rootName)}</div><div class="attr-row attr-note">管理XMLが見つかりません。</div>`;
    rootTooltipHtml = rootAttrHtml;
  }
  // 【追加 0.1048】合計の大きさと収まる媒体を全体情報の終わりに足す (#16)
  {
    const total = filesArray.reduce((a, f) => a + (f.size || 0), 0);
    rootAttrHtml += sizeSummaryHtml(total, filesArray.length);
    rootTooltipHtml = rootAttrHtml;
  }
  loadingStatus.innerText = `ツリーを展開中...`;
  let treeData: JsTreeNode[] = [];
  let createdFolders = new Set();
  let fileCounter = 0;
  const sortMeta = new Map<string, SortMeta>();   // 【追加 0.768】ファイルの id → 並べ替えの材料
  let visibleFiles = filesArray.filter(f => {
    const ext = fileExt(f.name);
    return !XmlInTree.hides(ext, HIDDEN_EXTENSIONS, f.customPath || f.name, f.xmlRoot);   // 【変更 0.390】XML は設定で出す (【変更 0.916】既定は出さない。【変更 0.922】隠すのは管理ファイルだけ)
  });
  // 【追加 0.938】管理ファイル (XML) しか無いフォルダ・ZIP は、設定で隠していてもこの回だけ出して開く (Fable レビュー B6)。0.937 までは
  // 「表示できるファイルがありませんでした」になり、起動画面からは ⚙ の切り替えにも届かなかった
  if (visibleFiles.length === 0) {
    visibleFiles = filesArray.filter(f => fileExt(f.name) === 'xml');
    if (visibleFiles.length) showToast('管理ファイル (XML) だけの成果品なので、管理ファイルも出しています。', 'info');
  }
  if (visibleFiles.length > 0 && phantoms.length) visibleFiles = visibleFiles.concat(phantoms);   // 【追加 0.1040】無いファイルの行
  if (visibleFiles.length === 0) {
    loadingStatus.innerText = "表示できるファイルがありませんでした。";
    // 【変更 0.109】false を返して、呼び出し元 (startBuild) に
    // 「画面は組み上がっていない」ことを伝える。
    // 以前はここで素の return をしており、フォルダ選択ボタンが
    // 無効のまま戻らなかった。
    return false;
  }
  treeData.push({
    id: "root",
    parent: "#",
    // 【変更 0.953】名前そのものを label に持つ。0.952 までは text からタグを除いて名前に戻したので、「<」を含む工事名・業務名
    // (「L<100m 区間」など) が「<」の所で切れた (0.952 のレビュー D-05)
    text: `<span>${escapeHtml(rootName)}</span>`,
    label: rootName,
    icon: "jstree-folder",
    state: {
      opened: true
    },
    customOrder: 0
  });
  createdFolders.add("root");
  AppState.files.push({
    id: "root",
    name: rootName,
    type: 'folder',
    file: null,
    attrHtml: rootAttrHtml,
    tooltip: rootTooltipHtml,
    hasRef: false,
    refFiles: [],
    smartLabel: rootName,
    attrs: rootAttrs   // 【追加 0.449】
  });
  visibleFiles.forEach(f => {
    let parts = (f.customPath || f.name).split('/');
    let currentParent = "root";
    for (let i = 1; i < parts.length; i++) {
      let part = parts[i];
      let isFile = (i === parts.length - 1);
      let nodeId = currentParent + "/" + part;
      if (isFile) {
        let ext = fileExt(part);
        const isMissing = isMissingScanFile(f);   // 【追加 0.1040】管理ファイルにあって成果品に無いファイルの行
        let category = isMissing ? 'missing' : getFileCategory(ext);
        let mapKey = (f.customPath || f.name).toLowerCase();
        let meta = metadataMap[mapKey];
        let displayText = '';
        let tooltipHtml = '';
        let attrHtml = meta ? meta.html : "";
        let hasAttributes = meta?.treeExtra && meta.treeExtra.trim() !== '';
        let hasRef = meta ? meta.hasRef : false;
        let refFiles = meta?.refFiles ? meta.refFiles : [];
        let smartLabel = hasAttributes ? meta.treeExtra : part;
        if (isMissing) {
          // 【追加 0.1040】属性の先頭に、無いことを書く
          const note = `<div class="attr-row attr-note attr-missing">このファイルは管理ファイルに書かれていますが、電子成果品の中にありません (置き場は推定: ${escapeHtml(f.customPath || part)})。</div>`;
          attrHtml = (attrHtml || `<div class="attr-row attr-header">ファイル情報: ${escapeHtml(part)}</div>`).replace(/(<div class="attr-row attr-header">[\s\S]*?<\/div>)/, (h: string) => h + note);
          if (!attrHtml.includes('attr-missing')) attrHtml += note;
        }
        if (hasAttributes) {
          displayText = `<span>${escapeHtml(meta.treeExtra)}</span>`;
          tooltipHtml = attrHtml;
        } else {
          // 【修正 0.3541】名前はエスケープして入れる (ZIP の中の名前の「<」「&」で表示が崩れた。0.418 のレビューの U13)
          displayText = `<span style="color:#999;">${escapeHtml(part)}</span>`;
          tooltipHtml = `<div class="attr-row attr-header">ファイル情報: ${escapeHtml(part)}</div><div class="attr-row attr-note">※XML上に紐づく属性情報が見つかりません。</div>`;
        }
        if (hasRef) {
          displayText += ` <span style="font-size: 1.1em; margin-left: 4px;" title="参考図あり">🗺️</span>`;
        }
        {   // 【追加 0.768】
          const oi = orderCol.info.get(mapKey);
          sortMeta.set(nodeId, {
            name: part, scanOrder: fileCounter,
            mtime: typeof f.lastModified === 'number' && f.lastModified > 0 ? f.lastModified : null,
            xml: oi ? { xml: oi.xml, rec: oi.rec, child: oi.child } : null,
            serial: oi ? oi.serial : null, serialTag: oi ? oi.serialTag : '',
            day: oi ? oi.day : null, dateTag: oi ? oi.dateTag : '', dateRaw: oi ? oi.dateRaw : '',
            profile: oi ? oi.profile : '', dup: !!oi?.dup
          });
        }
        treeData.push({
          id: nodeId,
          parent: currentParent,
          text: displayText,
          // 【追加 0.200】ツリーに出す名前を文字のまま持つ (コードレビュー_0184・0193・0199)。
          // 0.199 までは text (HTML) からタグを正規表現で剥がしていたため、表題の「<」から
          // 後ろが消えていた (例: 管径φ<300 の施工写真 → 管径φ)。
          label: smartLabel + (hasRef ? ' 🗺️' : ''),
          icon: "jstree-file",
          customOrder: 1000000 + fileCounter++,
          missing: isMissing || undefined   // 【追加 0.1040】
        });
        AppState.files.push({
          id: nodeId,
          name: part,
          type: category,
          file: isMissing ? null : f,   // 【追加 0.1040】無いファイルの行は中身を持たない
          attrHtml: attrHtml,
          tooltip: tooltipHtml,
          hasRef: hasRef,
          refFiles: refFiles,
          smartLabel: smartLabel,
          group: meta ? meta.group : null,  // 【v0.95】分類表示モード用
          fields: meta ? meta.fields : null, // 【v0.98】管理項目一覧表用
          title: (meta?.title) ? meta.title : '', // 【v1.00】表題
          attrs: meta ? meta.attrs : null   // 【追加 0.449】管理ファイルの項目
        });
      } else {
        if (!createdFolders.has(nodeId)) {
          let openedState = false;
          let relativePath = nodeId.replace(/^root\//, '').toLowerCase();
          let fMeta = folderOrderMap[relativePath];
          // 【変更 0.1042】道筋で見つからなければ、道筋の後ろが合うもののうち長いもの (0.1041 まではフォルダの名前だけで引いた。#14)
          if (!fMeta) fMeta = folderOrderMap[Object.keys(folderOrderMap).filter(k => relativePath.endsWith('/' + k)).sort((a, b) => b.length - a.length)[0] || ''];
          let cOrder = fMeta ? fMeta.order : folderOrderCounter++;
          let jpName = fMeta?.jpName ? fMeta.jpName : "";
          let displayText = `<span>${part}</span>`;
          if (jpName && jpName !== part) {
            displayText = `<span>${jpName}</span>`;
          }
          let folderDispName = jpName ? jpName : part;
          treeData.push({
            id: nodeId,
            parent: currentParent,
            text: displayText,
            // 【追加 0.279】名前を文字のまま持つ (タグを剥がすと日本語名の < から後ろが消えた。コードレビュー_0277 の R6)
            label: folderDispName,
            icon: "jstree-folder",
            state: {
              opened: openedState
            },
            customOrder: cOrder,
            undeclared: !fMeta || undefined   // 【追加 0.5061】管理ファイルに無いフォルダ (S1)
          });
          createdFolders.add(nodeId);
          let folderMetadata = folderMetadataMap[nodeId];
          let folderAttrHtml = folderMetadata ? folderMetadata.html : `<div class="attr-row attr-header">フォルダ: ${escapeHtml(folderDispName)}</div><div class="attr-row attr-note">※固有のXML属性情報はありません。</div>`;
          AppState.files.push({
            id: nodeId,
            name: folderDispName,
            type: 'folder',
            file: null,
            attrHtml: folderAttrHtml,
            tooltip: folderAttrHtml,
            hasRef: false,
            refFiles: [],
            smartLabel: folderDispName,
            attrs: folderMetadata ? folderMetadata.attrs : null   // 【追加 0.449】
          });
        }
      }
      currentParent = nodeId;
    }
  });
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.5061】管理ファイルに無いフォルダどうしは名前で並べる (93 回目のレビュー S1)。0.5001 までは読み込んだ順 (OS・書庫が返す順) のままで、
  //   ZIP・フォルダの選び方・PC によって同じ成果品でもフォルダの並びが変わった。管理ファイルにあるフォルダ (XML の順) の後、ファイルの前は変えない
  let childrenMap: Record<string, JsTreeNode[]> = {};
  treeData.forEach(node => {
    if (!childrenMap[node.parent]) childrenMap[node.parent] = [];
    childrenMap[node.parent].push(node);
  });
  for (let parentId in childrenMap) {
    childrenMap[parentId].sort(byTreeOrder);
  }
  // 【性能改善 0.104】id → ノード の索引。
  // buildNativeTreeData() はノード1件ごとに treeData.find() で
  // 全件を線形探索していたため、成果品の点数の2乗で効いていた
  // (10,000 点で読み込み時間の約 26% がここ)。Map で一度に引く。
  const treeById = new Map<string, JsTreeNode>();
  treeData.forEach(node => treeById.set(node.id, node));
  // -------------------------------------------------------------------------------------------------
  // ネイティブHTMLツリー用のデータ変換
  function buildNativeTreeData(nodeId: string): TreeDataNode | null {
    const jsTreeNode = treeById.get(nodeId);
    if (!jsTreeNode) return null;
    const isFolder = jsTreeNode.icon === "jstree-folder";
    let hasSubFolder = false;
    let children: TreeDataNode[] = [];
    if (childrenMap[nodeId]) {
      hasSubFolder = childrenMap[nodeId].some(child => child.icon === "jstree-folder");
      children = childrenMap[nodeId].map(child => buildNativeTreeData(child.id)).filter((n): n is TreeDataNode => !!n);
    }
    let rawText = jsTreeNode.label !== undefined ? jsTreeNode.label : jsTreeNode.text.replace(/<[^>]*>?/gm, '');
    // 【追加 0.104】要領のフォルダ一覧に無いフォルダに印を付ける。
    // 「要領・基準に適合した電子成果品を閲覧する」のが目的なので、
    // 規定外の名前は目で分かるようにしておく。
    let offSpec = false;
    if (isFolder && nodeId !== 'root') {
      offSpec = !isSpecFolder((String(nodeId).split('/').pop() || ''), folderOrderMap, nodeId);
    }
    // 【v0.96】フォルダには 要領のフォルダ名 <CODE> と 配下のファイル件数 を添える。
    // 例: 発注図 <DRAWINGS>  (54)  ── 市販ソフトの左ツリーと同じ読み方ができる。
    if (isFolder && nodeId !== 'root') {
      const code = String(nodeId).split('/').pop();
      let n = 0;
      const countLeaves = (nd: TreeDataNode): void => {
        if (!nd.children || nd.children.length === 0) {
          if (nd.icon !== '📁') n++;
          return;
        }
        nd.children.forEach(countLeaves);
      };
      children.forEach(countLeaves);
      if (code && code.toUpperCase() !== rawText.toUpperCase()) rawText += ' <' + code + '>';
      if (n > 0) rawText += '  (' + n + ')';
    }
    return {
      id: jsTreeNode.id,
      text: rawText,
      icon: isFolder ? '📁' : '📄',
      offSpec: offSpec,
      missing: jsTreeNode.missing || undefined,   // 【追加 0.1040】
      state: {
        collapsed: !(nodeId === "root" || hasSubFolder)
      },
      children: children.length > 0 ? children : undefined
    };
  }
  const nativeTreeData: TreeDataNode[] = [];
  if (childrenMap["#"]) {
    childrenMap["#"].forEach(rootNode => {
      const nodeData = buildNativeTreeData(rootNode.id);
      if (nodeData) nativeTreeData.push(nodeData);
    });
  }
  let sortedTreeIds: string[] = [];

  // ツリーを親→子の順(行きがけ順)でたどり、id を並べ直す。
  // これがフォルダ表示の並び順そのものになる。
  // 【注意 0.137】ここで決まるのは AppState.files の並びだけで、
  // 「次のファイル/前のファイル」(◀▶ とスペースキー) の移動順は
  // treeNeighborIndex() が TreeView.nodes から決める。分類表示では
  // 画面の並びがこことは違うため、こちらを基準にすると行が飛ぶ。
  function traverseJsTreeIds(nodeId: string) {
    sortedTreeIds.push(nodeId);
    if (childrenMap[nodeId]) {
      childrenMap[nodeId].forEach(child => traverseJsTreeIds(child.id));
    }
  }
  if (childrenMap["#"]) {
    childrenMap["#"].forEach(rootNode => traverseJsTreeIds(rootNode.id));
  }
  // 【性能修正 v0.89】indexOf を比較関数の中で呼ぶと O(n^2 log n) になり、
  // 数千ファイル規模の電子成果品でツリー構築が数十秒単位で固まっていた。
  // 事前に順序表(Map)を作って O(n log n) にする。
  const orderMap = new Map<string, number>();
  sortedTreeIds.forEach((id, i) => orderMap.set(id, i));
  AppState.files.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
  // インデックスマップの構築
  AppState.fileIdMap.clear();
  AppState.fileNameMap.clear();
  AppState.fileNameAll.clear();   // 【追加 0.279】
  AppState.deliveryCache = new Map();
  AppState.files.forEach((f, index) => {
    AppState.fileIdMap.set(f.id, index);
    // 【追加 0.1040】無いファイルの行は名前で引かせない (参考図の「同梱なし」の見分けが、この行を見つけて「ある」にならないように)
    if (f.name && f.type !== 'missing') {
      AppState.fileNameMap.set(f.name.toLowerCase(), index);
      // 【追加 0.279】同じ名前をすべて持つ (refIndexOf で成果品ごとに選ぶ)
      const k = f.name.toLowerCase();
      let all = AppState.fileNameAll.get(k);
      if (!all) AppState.fileNameAll.set(k, all = []);
      all.push(index);
    }
  });
  // 【追加 0.148】参考図の逆引き索引。添字が確定したここで 1 回だけ作る。
  buildRefIndex();
  // 【追加 0.152】ツリーの参考図の行に「この図を参照している写真の枚数」を
  // 出す。0.151 まで、ツリーの印は「参考図を持つ写真」側の 🗺️ だけで、
  // 参考図そのものには何も付かなかった。ツリーから参考図を開く手掛かりが
  // 無いので、関連の帯 (0.150) に出会う機会が写真からの一方向に限られて
  // いた。枚数は逆引き索引が出来た後でないと分からないので、ここで後から
  // 文字列に差し込む。分類ツリーはこの後この配列から作るので、両方に載る。
  (function markRefNodes(nodes) {
    nodes.forEach(nd => {
      if (nd.children?.length) {
        markRefNodes(nd.children);
        return;
      }
      const i = AppState.fileIdMap.get(nd.id);
      if (i === undefined) return;
      const f = AppState.files[i];
      // 写真側の 🗺️ はツリーを組むときに既に付いている。ここで足すのは
      // 参考図側の 📷 n だけ。
      if (!f || f.hasRef) return;
      nd.text += treeRefMark(f);
    });
  })(nativeTreeData);
  // 全てのXML解析が完了し、必要な文字列情報(HTML等)の抽出が終わったため、DOMツリーの永続キャッシュを破棄する
  xmlFiles.forEach(file => {
    delete file.parsedDoc;
  });
  // 【v0.95】分類表示モード用のツリーを作る。
  // ファイルノードの id はフォルダ表示とまったく同じものを使い回すので、
  // 選択・プレビュー・参考図ジャンプ・検索はモードを問わずそのまま動く。
  const classTreeData = buildClassTreeData(nativeTreeData);
  TreeMode.trees = { folder: nativeTreeData, group: classTreeData };
  TreeMode.hasGroups = classTreeData !== nativeTreeData;
  FileOrder.setData(sortMeta);   // 【追加 0.768】保存した並べ方を、この成果品で使えるか確かめて当てる (TreeMode.init より前)

  loadingStatus.innerText = "画面を構築しています...";
  setTimeout(() => {
    InspectStore.load();        // 【追加 0.1063】この成果品の検査の印 (ツリーの印に使うので、ツリーを描く前に)
    TreeMode.init();            // 【v0.95】保存されたモードでツリーを描画
    TreeAuth.start();
    void FormatSummary.start();   // 【追加 0.867】形式の集計 (手の空いたときに進める)
    void SpecCheck.start(filesArray);   // 【追加 0.963】簡易整合確認 (管理ファイルを含む全ファイル)
    // 【追加 0.861】読めなかったファイルを、読み取り結果の一覧に名前で出す (0.693 までは件数だけ)
    // 【変更 0.901】読めなかったフォルダ (「…/」) は、フォルダの名前と「中身を読めなかった」で載せる (R1)
    for (const p of ScanProgress.failed) {
      if (p.endsWith('/')) ReadLog.put(p, p.slice(0, -1).split('/').pop() + '/', null, 'scan', ['フォルダの中身を読めなかった (読む権限が無い・途中で消えたなど)。この下のファイルは一覧に出ていない'], true);
      else ReadLog.put(p, p.split('/').pop() || p, null, 'scan', ['フォルダの読み込みで読めなかった (使用中・途中で消えたなど)'], true);
    }           // 【追加 0.219】ツリーの検証の印
    // 【追加 0.5061】管理ファイルとして読めなかった XML も、読み取り結果の一覧に名前と理由で載せる (93 回目のレビュー S2)。0.5021 で知らせを 1 つに
    //   まとめ (名前は 3 つまで)、0.5001 までも知らせは 4 秒で消えたので、どの XML が読めなかったかを後から確かめる所が無かった
    if (xmlFailedLog.length) {
      const idOf = new Map<string, string>();
      for (const f of AppState.files) if (f?.file) idOf.set(String(f.file.customPath || f.name), f.id);
      for (const x of xmlFailedLog) ReadLog.put(x.path, x.name, idOf.get(x.path) || null, 'xml', ['管理ファイル (XML) として読めなかった: ' + x.why], true);
      xmlFailedLog = [];
    }
    if (AppState.files.length > 0) showPreview(0);
    // 【追加 0.152】参考図の欠落を 1 度だけ知らせる。件数が多いと名前で
    // 埋まるので、先頭 3 件だけ挙げて残りは件数にする。
    if (AppState.refMissing.length > 0) {
      const m = AppState.refMissing;
      const head = m.slice(0, 3).join('、');
      showToast('管理XMLに書かれた参考図 ' + m.length + ' 件が、電子成果品に' +
        '含まれていません (' + head + (m.length > 3 ? ' ほか ' + (m.length - 3) + ' 件' : '') + ')',
        'warning');
    }
    // 【追加 0.557】参考図のほかのファイルの欠落も同じ形で知らせる
    if (AppState.fileMissing.length > 0) {
      const m = Array.from(new Set(AppState.fileMissing));
      const head = m.slice(0, 3).join('、');
      showToast('管理XMLに書かれたファイル ' + m.length + ' 件が、電子成果品に' +
        '含まれていません (' + head + (m.length > 3 ? ' ほか ' + (m.length - 3) + ' 件' : '') + ')。ツリーと一覧に「ファイルなし」で出しています',
        'warning');
    }
  }, 50);
}
