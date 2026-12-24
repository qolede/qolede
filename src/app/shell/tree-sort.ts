// 【追加 0.768】左ツリーのファイルの並べ替え (左ツリーソート_実装仕様書（統合版）_20261115)。ここは画面を触らない部品だけ。
//   ・管理 XML の種類 (写真・打合せ簿・図面・その他資料・施工計画書) の見分けと、ファイルごとの順序の情報 (記載の位置・管理番号・日付) の取り出し
//   ・同じフォルダ (実フォルダ・分類の仮想フォルダ) の直下のファイルだけを並べ替えた表示用の木を作る (元の木は変えない)
// 画面との接続 (選択欄・保存・ツリーの組み直し・EXIF の時刻) は shell/file-order.ts。
// 【変更 0.11946】名前の分け方・並べ方・EXIF の時刻の読みは rust/kernels の file_lists.rs (0.11945 までの TypeScript は tests/unit/ref/small-11946/tree-sort.ts)。
//   ここに残すのは、ブラウザーの機能を使う所 (名前の比べの Intl.Collator・この PC の時刻帯での日時) と、木の作り直し
import type { TreeDataNode } from './tree-view';
import { setCollate, takeF64, takeI32, utf16Bytes, withKernels } from '../../common/kernels';
import { DiffArgs } from '../../common/office-diff';
// -------------------------------------------------------------------------------------------------
/** ファイルの順序 (内部名)。初期値は scan (読み込み順) */
// 【変更 0.951】「表題（図面名）順」(title) を足し、ファイル名順 (name) は「実ファイル名順」に戻した (作者の依頼。両方欲しい)
export type FileOrderMode = 'scan' | 'xml' | 'serial' | 'title' | 'name' | 'date-desc' | 'date-asc';
const FILE_ORDER_MODES: FileOrderMode[] = ['scan', 'xml', 'serial', 'title', 'name', 'date-desc', 'date-asc'];
export const FILE_ORDER_LABEL: Record<FileOrderMode, string> = {
  scan: '読み込み順', xml: '管理XMLに書かれた順', serial: '管理番号順', title: '表題（図面名）順', name: '実ファイル名順',
  'date-desc': '日付順（新しい順）', 'date-asc': '日付順（古い順）'
};
export function isFileOrderMode(v: unknown): v is FileOrderMode {   // 値がファイルの並び順の種類のどれかか
  return typeof v === 'string' && (FILE_ORDER_MODES as string[]).includes(v);
}
/** 管理 XML の中の記載の位置 (xml: XML の相対パスの小文字、rec: レコードの出現位置、child: レコードの中のファイルの出現位置) */
interface XmlOrderKey { xml: string; rec: number; child: number; }
/** 1 ファイルの並べ替えの材料 (ファイルの id ごとに 1 つ) */
export interface SortMeta {
  name: string;                 // 実ファイル名 (FileRec.name。表示ラベル・表題ではない)
  scanOrder: number;            // 走査の順 (読み込み順)
  xml?: XmlOrderKey | null;     // 管理 XML の記載の位置
  serial?: number | null;       // 管理番号 (写真・打合せ簿などのシリアル番号、図面番号)
  serialTag?: string;           // 採った番号の要素の名前
  day?: number | null;          // 管理 XML の日付 (UTC のその日の 0 時のミリ秒)
  dateTag?: string;             // 採った日付の要素の名前
  dateRaw?: string;             // 日付の原文
  mtime?: number | null;        // ファイルの更新日時 (File.lastModified)
  exifTime?: number | null;     // 写真の EXIF の撮影時刻 (その日の秒。日付の部分は使わない)。undefined はまだ読んでいない
  profile?: string;             // 管理 XML の種類 (photo・meet・drawings・othrs・plan)
  dup?: boolean;                // 正式な管理 XML を決められない重複の記載 (記載の位置・番号・XML の日付を使わない)
}
// 【削除 0.11231】normalizeSerial・parseXmlDate・管理 XML の種類の表の順序の欄 (XML_PROFILES の記録・要素の道筋)・readRecordKeys・
//   createXmlOrderCollector (管理ファイルに書かれた順・管理番号・日付を集める) は rust/kernels の scan_meta.rs の scan_note・scan_orders
//   (meta-scan.ts の note・orders)。0.11092 までの TypeScript は tests/unit/ref/folder-scan-ts/order.ts
/** EXIF の DateTimeOriginal (「YYYY:MM:DD HH:MM:SS」) から時刻の部分だけを秒にする。読めなければ null */
export function exifTimeOfDay(v: string | null | undefined): number | null {
  if (!v) return null;
  const s = String(v), r = withKernels((k, put) => k.exif_time_of_day(put(utf16Bytes(s)).ptr, s.length));
  return r < 0 ? null : r;
}
// -------------------------------------------------------------------------------------------------
// 比べ方
const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });   // 一度だけ作って使い回す
// 【変更 0.950】名前は「拡張子の前」を先に比べ、同じなら拡張子を比べる (エクスプローラーと同じ。「図.pdf」が「図 (1).pdf」より先)。
//   分けるのは name_parts。shown はツリーの行に出している名前 (行末の印 (🗺️ 参考図あり・📷n 参照している写真の枚数) を除く)。返すのは 1 つの名前につき 3 つ (前・拡張子・全体)
function nameParts(names: { s: string; shown: boolean }[]): string[] {
  const g = new DiffArgs().num(names.length);
  for (const n of names) g.str(n.s).num(n.shown ? 1 : 0);
  const f = g.run((k, ...v) => { k.name_parts(...v); return takeF64(k); });
  return names.flatMap(({ s }, i) => { const a = f[i * 3], d = f[i * 3 + 1], e = f[i * 3 + 2]; return [s.slice(a, d), s.slice(d + 1, Math.max(d + 1, e)), s.slice(a, e)]; });
}
const compareAt = (v: string[]) => (i: number, j: number) => collator.compare(v[i], v[j]);   // 並び v の i 番目と j 番目を比べる関数を作る
export function compareFileName(a: string, b: string) {   // ファイル名の比べ (拡張子を除いた名前 → 拡張子 → 全体、数字は数として自然に)
  const c = compareAt(nameParts([{ s: a, shown: false }, { s: b, shown: false }]));
  return c(0, 3) || c(1, 4) || c(2, 5);
}
/** 【追加 0.950】ツリーの行に出している名前 (表題があれば表題)。行末の印は除く */
export function shownNameOf(n: TreeDataNode): string { return nameParts([{ s: textOf(n), shown: true }])[2]; }
const textOf = (n: TreeDataNode) => String(n.text == null ? '' : n.text);   // ツリーの行の文字 (無ければ空)
function xmlOk(m: SortMeta | undefined): m is SortMeta & { xml: XmlOrderKey } { return !!(m?.xml && !m.dup); }   // 管理 XML の記載の位置があり、重複でないか
function serialOk(m: SortMeta | undefined) { return !!(m && !m.dup && m.serial != null); }   // 管理番号があり、重複でないか
/** 日付の並べ替えの値 (本物の時刻のミリ秒)。XML の日付 (写真は同じ日の中を EXIF の時刻で) → ファイルの更新日時。どちらも無ければ null。
 *  【変更 0.939】どちらも同じ本物の時刻の軸で比べる (938-02)。更新日時はそのまま、XML の日付と EXIF の時刻は「この PC の時刻帯での
 *  その日・その時刻」として本物の時刻に直す (localEpochOf)。0.938 は逆に更新日時を時計の読みに直したので、夏時間の終わりで時計が
 *  戻る時刻帯では、後から更新したファイルが先に並んだ。日本時間のように時計が動かない所では、0.938 と同じ順になる */
export function dateKeyOf(m: SortMeta | undefined): number | null {
  if (!m) return null;
  if (!m.dup && m.day != null) return localEpochOf(m.day, m.exifTime || 0);
  if (m.mtime != null && Number.isFinite(m.mtime) && m.mtime > 0) return m.mtime;
  return null;
}
/** 【追加 0.939】XML の日付 (その日の UTC 0 時のミリ秒) と、その日の中の秒 (EXIF の時刻。時刻帯は書かれていない) を、この PC の時刻帯の
 *  日時として本物の時刻に直す。時計が戻って同じ読みが 2 回ある時刻は先の方、時計が進んで存在しない時刻はその分だけ後ろへずれた時刻になる
 *  (どちらも Date の決まりどおり)。0.937 までは日付を UTC のまま更新日時と比べたので、日本時間では 9 時間ずれた (937-08) */
export function localEpochOf(day: number, sec: number): number {
  const d = new Date(day);
  const ms = Math.round(sec * 1000);
  const t0 = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();   // その日の 0 時
  const date = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, ms);
  const t = date.getTime();
  if (!Number.isFinite(t) || !Number.isFinite(t0)) return day + sec * 1000;
  // 【修正 0.943】夏時間の始まりで時計が飛ぶ、存在しない時刻 (ニューヨークの 3 月の 02:00〜03:00 など) は、時計が飛ぶ瞬間に置き、その中は
  // 時計の読みの順に並べる (939-01)。0.942 までは Date の決まりどおり飛んだ分だけ後ろへずらしたので、02:50 の写真が 03:10 の写真の後に並んだ。
  // 置き方: 飛ぶ瞬間 T の直前の 1 秒 (T - 1000ms から T) に、飛んだ区間の中での位置の割合で入れる。飛ぶ前の最後の 1 秒の写真や
  // 更新日時とは前後することがあるが、飛んだ区間の中どうしと、その前後の時刻との順は保たれる。値は 1 ファイルにつき 1 つで、比べる相手で変わらない
  const wall = date.getHours() * 3600000 + date.getMinutes() * 60000 + date.getSeconds() * 1000 + date.getMilliseconds();
  const dayMs = 24 * 3600 * 1000;
  if (ms < 0 || !(ms < dayMs) || wall === ms) return t;   // 時計の読みが頼んだとおりなら、そのまま
  // 時計が飛んだ: t の手前で時差が変わる瞬間を二分探索で探す (1 日に 1 回のことなので、0 時から t の間)
  const off = (x: number) => new Date(x).getTimezoneOffset();
  const target = off(t);
  let lo = t0, hi = t;
  if (off(lo) === target) return t;   // 0 時にはもう変わっている (ここへは来ないはず)
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (off(mid) === target) hi = mid; else lo = mid; }
  const at = new Date(hi);
  const wallT = at.getHours() * 3600000 + at.getMinutes() * 60000 + at.getSeconds() * 1000 + at.getMilliseconds();   // 飛んだ先の時計の読み
  const gap = wall - ms;                  // 飛んだ長さ (ふつうは 1 時間)
  if (!(gap > 0) || !(wallT - gap <= ms)) return t;    // 見立てと合わなければ Date の決まりのまま
  const frac = Math.min(1, Math.max(0, (ms - (wallT - gap)) / gap));
  return hi - 1000 + 0.2 + frac * 999.6;
}
/** 日付の出所 */
export function dateSourceOf(m: SortMeta | undefined): 'xml' | 'mtime' | '' {
  if (!m) return '';
  if (!m.dup && m.day != null) return 'xml';
  return dateKeyOf(m) === null ? '' : 'mtime';
}
interface Entry { n: TreeDataNode; i: number; m: SortMeta | undefined; }   // 並べ替えるファイル 1 つ
const SORT_MODE: Record<FileOrderMode, number> = { scan: 0, xml: 1, serial: 2, title: 3, name: 4, 'date-desc': 5, 'date-asc': 6 };   // rust の file_lists.rs の tree_sort と同じ番号
/** 並べ替えた後の順 (files の番号)。比べ方は file_lists.rs の tree_sort: 欠損は両方向とも末尾、同じ値のときは管理ファイルの位置・管理番号・実ファイル名・元の順・id */
function sortedOrder(files: Entry[], mode: FileOrderMode): Int32Array {
  const names = nameParts(files.flatMap(e => [{ s: mode === 'title' ? textOf(e.n) : '', shown: true }, { s: e.m ? e.m.name : '', shown: false }]));
  const g = new DiffArgs().num(files.length), byDate = mode === 'date-desc' || mode === 'date-asc';
  for (const { n, i, m } of files) {
    const x = xmlOk(m) ? m.xml : null, day = byDate ? dateKeyOf(m) : null, no = serialOk(m) ? m!.serial! : null;
    g.str(x ? x.xml : null).num(x ? x.rec : 0).num(x ? x.child : 0).num(no === null ? 0 : 1).num(no ?? 0).num(day === null ? 0 : 1).num(day ?? 0).num(m ? m.scanOrder : i).str(n.id);
  }
  return g.run((k, ...v) => {
    setCollate(compareAt(names));
    try { k.tree_sort(SORT_MODE[mode], ...v); } finally { setCollate(null); }
    return takeI32(k);
  });
}
/** ファイルの行か (フォルダ・分類の行でない) */
function isFileNode(n: TreeDataNode) { return !n.children?.length && n.icon !== '📁'; }
/**
 * 同じ親 (実フォルダ・分類の仮想フォルダ) の直下のファイルだけを並べ替えた表示用の木を返す。
 * フォルダ・分類の行の位置と親子関係は変えない (ファイルが入っていた枠の中だけで入れ替える)。元の木 (nodes) は変えない。
 * 読み込み順 (scan) は元の木そのものを返す。
 */
export function sortFolderFileChildren(nodes: TreeDataNode[], mode: FileOrderMode, metaOf: (id: string) => SortMeta | undefined): TreeDataNode[] {
  if (mode === 'scan') return nodes;
  const sortList = (list: TreeDataNode[]): TreeDataNode[] => {   // 枝ごとに並べ替えた写しを作る
    const out = list.map(n => (n.children?.length) ? { ...n, children: sortList(n.children) } : n);
    const slots: number[] = [];
    const files: Entry[] = [];
    out.forEach((n, i) => { if (isFileNode(n)) { slots.push(i); files.push({ n, i, m: metaOf(n.id) }); } });
    if (files.length < 2) return out;
    const order = sortedOrder(files, mode);
    slots.forEach((s, k) => { out[s] = files[order[k]].n; });
    return out;
  };
  return sortList(nodes);
}
/** 木のファイルの id を先行順に並べる (試験と件数の確かめに使う) */
export function fileIdsInOrder(nodes: TreeDataNode[]): string[] {
  const out: string[] = [];
  const walk = (l: TreeDataNode[]) => { for (const n of l) { if (isFileNode(n)) out.push(n.id); if (n.children) walk(n.children); } };   // ファイルの番号を上から順に集める
  walk(nodes);
  return out;
}
/** その並べ方で、値の無いファイルの数 (末尾に回るもの) */
export function missingCount(mode: FileOrderMode, metas: Iterable<SortMeta>): number {
  let n = 0;
  for (const m of metas) {
    if (mode === 'xml' && !xmlOk(m)) n++;
    else if (mode === 'serial' && !serialOk(m)) n++;
    else if ((mode === 'date-desc' || mode === 'date-asc') && dateKeyOf(m) === null) n++;
  }
  return n;
}
/** その並べ方に使える値が 1 件でもあるか (無ければ選択肢を無効にする) */
export function modeAvailable(mode: FileOrderMode, metas: Iterable<SortMeta>): boolean {
  if (mode === 'scan' || mode === 'name' || mode === 'title') return true;
  for (const m of metas) {
    if (mode === 'xml' && xmlOk(m)) return true;
    if (mode === 'serial' && serialOk(m)) return true;
    if ((mode === 'date-desc' || mode === 'date-asc') && dateKeyOf(m) !== null) return true;
  }
  return false;
}
