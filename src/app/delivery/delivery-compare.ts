// 【追加 0.993】2 つの納品の比べ合わせ (参考の電子納品ビューアを読んで取り入れるとよいものの補足 11)。
// 完了の後に訂正が出て納め直したとき (訂正前と訂正後) などに、今開いている成果品と、選んだもう 1 つのフォルダを比べ、
//   ・こちらだけにあるファイル・相手だけにあるファイル
//   ・両方にあって中身の違うファイル (大きさが同じなら中身を頭から比べる)
//   ・中身の違う管理ファイルの項目の違い (common/delivery/diff の xmlDiff)
// を一覧にする。CSV にも保存できる。相手のフォルダは読むだけで、ツリーには出さない (今の成果品はそのまま)。
// ツールバーの「…」の「別の納品と比べる」から開く。比べる道筋は、両方の INDEX_C.XML などのある根から下 (無ければ共通の先頭のフォルダから下)。
import { downloadBlob } from '../../common/dispose';
import { csvCell } from '../../common/text/csv';   // 【追加 0.1281】
import { COMPARE_AHEAD, COMPARE_CHUNK_BYTES, COMPARE_OFFICE_BYTES } from '../../common/limits';
import { pairFiles, shortPath, xmlDiff } from '../../common/delivery/diff';
import { isManagementXml } from '../../common/delivery/spec-check';   // 【変更 0.1012】0.1011 までは delivery-diff の中継から
import { pdfDiff, seqDiff, xlsxDiff } from '../../common/delivery/office-diff';
import { docxExtras, docxText, officeParts, xlsxBook } from '../../common/delivery/office-text';   // 【変更 0.1871】書庫を開くのは common/office-text (本文で探すと共通)
import type { PdfSummary } from '../../common/delivery/office-diff';
import { PdfMetadata } from '../formats/pdf/pdf-meta';
import { ignored } from '../../common/ignore';
import { initModal, modalHide, modalShow, pageEl, showToast, trapTab } from '../base/prelude';
import { AppState } from '../base/app-state';
import { showPreview } from '../shell/show-preview';
import { detectEncodingAndReadText } from './file-kinds';
import { cellNumberText } from '../../office-core/ooxml/xlsx';   // 【追加 0.3481】
import { SpecCheck } from './spec-check-view';
import { DirPicker } from '../shell/dir-picker';   // 【追加 0.1014】

type CFile = File & { customPath?: string };   // 比べるファイル (customPath は成果品の中の道筋)
interface CompareRow { kind: '相手だけ' | 'こちらだけ' | '中身が違う'; path: string; other: string; detail: string[]; id: string | null; }   // 比べた結果の 1 行

/* 2 つの並びが同じか。【追加 0.12185】4 バイトずつ比べる (0.12184 までは 1 バイトずつで、比べる時間が約 4 倍かかった) */
export function sameBuffer(x: ArrayBuffer, y: ArrayBuffer): boolean {
  if (x.byteLength !== y.byteLength) return false;
  const n = x.byteLength >> 2, p = new Int32Array(x, 0, n), q = new Int32Array(y, 0, n);
  for (let i = 0; i < n; i++) if (p[i] !== q[i]) return false;
  const u = new Uint8Array(x, n * 4), v = new Uint8Array(y, n * 4);   // 4 で割り切れない残り
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
  return true;
}
/* 2 つのファイルの中身が同じか (大きさが同じものだけを頼む)。塊ごとに読み、違えばそこでやめる */
async function sameBytes(a: Blob, b: Blob, stopped: () => boolean): Promise<boolean> {
  if (a.size !== b.size) return false;
  for (let at = 0; at < a.size; at += COMPARE_CHUNK_BYTES) {
    if (stopped()) throw Object.assign(new Error('比べるのをやめました'), { name: 'AbortError' });
    const [x, y] = await Promise.all([a.slice(at, at + COMPARE_CHUNK_BYTES).arrayBuffer(), b.slice(at, at + COMPARE_CHUNK_BYTES).arrayBuffer()]);
    if (!sameBuffer(x, y)) return false;
  }
  return true;
}
/* フォルダの扱い口から、全ファイル (customPath 付き)。読めないフォルダ・ファイルは飛ばす */
async function walkDir(dir: any, path: string, out: CFile[], stopped: () => boolean) {   // dir: FileSystemDirectoryHandle
  try {
    for await (const e of dir.values()) {
      if (stopped()) return;
      if (e.kind === 'file') { try { const f = await e.getFile() as CFile; f.customPath = path + e.name; out.push(f); } catch (err) { ignored('読めないファイルは比べない', err); } }
      else if (e.kind === 'directory') await walkDir(e, path + e.name + '/', out, stopped);
    }
  } catch (err) { ignored('読めないフォルダは比べない', err); }
}

export const DeliveryCompare = {
  el: null as HTMLElement | null,
  gen: 0,
  rows: [] as CompareRow[],
  otherName: '',
  backFocus: null as HTMLElement | null,
  openedByPointer: false,   // 【追加 0.1048】マウス・指で開いたか (閉じたときにボタンへ戻すかを決める)
  NOTE: '今開いている成果品 (こちら) と、選んだフォルダ (相手) を比べた結果です。訂正前と訂正後の成果品を比べて、何を直したかを確かめるときなどに使います。' +
    '道筋は、両方の INDEX_C.XML などのある根から下で比べます。中身の違う管理ファイルは、項目の違いも並べます (同じ名前の項目は、前から何番目かで組にします)。相手のフォルダは読むだけです。',
  init() {   // 比べ合わせのボタンを用意する
    const b = document.getElementById('tb-compare');
    if (b) b.addEventListener('click', (e) => { DeliveryCompare.openedByPointer = e.detail > 0; void DeliveryCompare.pick(); });
  },
  /* 相手のフォルダを選ぶ (Edge・Chrome はフォルダの選択、ほかは input の webkitdirectory) */
  async pick() {
    const mine = SpecCheck.scanned;
    if (!mine.length) { showToast('先に成果品を開いてください', 'info'); return; }
    const w = window as any;
    if (DirPicker.usable()) {   // 【変更 0.1014】止められていると分かった後は input で選ぶ (shell/dir-picker)
      let dir: any;
      try { dir = await w.showDirectoryPicker({ mode: 'read' }); } catch (e) {
        if (DirPicker.noteError(e)) { showToast(DirPicker.BLOCKED_MSG, 'info'); return; }
        ignored('選ぶのを取り消した', e); return;
      }
      const g = ++DeliveryCompare.gen;
      DeliveryCompare.show(dir.name);
      DeliveryCompare.status('相手のフォルダを読んでいます…');
      const files: CFile[] = [];
      await walkDir(dir, dir.name + '/', files, () => g !== DeliveryCompare.gen);
      if (g !== DeliveryCompare.gen) return;
      await DeliveryCompare.run(files, g);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    (input as any).webkitdirectory = true;
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []).map(f => { const c = f as CFile; c.customPath = (f as any).webkitRelativePath || f.name; return c; });
      if (!files.length) return;
      const g = ++DeliveryCompare.gen;
      DeliveryCompare.show(String(files[0].customPath).split('/')[0]);
      void DeliveryCompare.run(files, g);
    });
    input.click();
  },
  // 今の成果品と選んだ成果品のファイルを道筋で組にし、有無・大きさ・中身の違いを調べる
  async run(other: CFile[], g: number) {
    const alive = () => g === DeliveryCompare.gen && !!DeliveryCompare.el && !DeliveryCompare.el.hidden;   // この比べ合わせがまだ有効か (新しく始めていない・画面が開いている)
    const ids = new Map<string, string>();
    for (const fd of AppState.files) if (fd?.file && fd.id) ids.set(String((fd.file as CFile).customPath || fd.name), fd.id);
    const pairs = pairFiles(SpecCheck.scanned.map(f => ({ path: String(f.customPath || f.name), item: f as CFile })), other.map(f => ({ path: String(f.customPath || f.name), item: f })));
    const rows: CompareRow[] = [];
    for (const x of pairs.onlyA) rows.push({ kind: 'こちらだけ', path: x.path, other: '', detail: [], id: ids.get(x.path) || null });
    for (const y of pairs.onlyB) rows.push({ kind: '相手だけ', path: y.path.slice(pairs.baseB.length), other: y.path, detail: [], id: null });   // 【修正 0.994】根から下の実際の名前 (0.993 は大文字にした鍵。0.994 のレビュー R4)
    let n = 0;
    const kb = (v: number) => v.toLocaleString('ja-JP') + ' バイト';
    // 【追加 0.5831】中身の比べは、後ろの組 (COMPARE_AHEAD 組まで) も先に読み始めておく (ファイルの読みの待ちを重ねる)。結果は前から順に使うので、並びは同じ。
    //   0.5821 までは 1 組ずつ読み終えてから次を読んだので、写真 3,000 組 (49 MB) で 4.4 秒かかり、大半が読みの待ちだった
    const both = pairs.both;
    const ahead: (Promise<boolean | Error> | undefined)[] = [];
    const startAt = (k: number) => {   // k 番目の組の中身の比べを先に始めておく
      if (k >= both.length || ahead[k]) return;
      const [a, b] = both[k];
      ahead[k] = sameBytes(a.item, b.item, () => !alive()).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
    };
    for (let k = 0; k < both.length; k++) {
      const [x, y] = both[k];
      if (!alive()) return;
      if (++n % 20 === 0 || x.item.size > COMPARE_CHUNK_BYTES) DeliveryCompare.status('中身を比べています ' + n + ' / ' + both.length + ' (' + x.key + ')');
      for (let j = k; j < k + COMPARE_AHEAD; j++) startAt(j);
      const r = await ahead[k];
      ahead[k] = undefined;
      let same = false;
      if (r instanceof Error) { if (!alive()) return; ignored('読めないファイルは違うものとして出す', r); }
      else same = !!r;
      if (same) continue;
      const detail: string[] = [];
      if (x.item.size !== y.item.size) detail.push('大きさ: こちら ' + kb(x.item.size) + '・相手 ' + kb(y.item.size));
      if (isManagementXml(x.path)) {
        try {
          const d = xmlDiff(await detectEncodingAndReadText(x.item), await detectEncodingAndReadText(y.item));
          if (!d) detail.push('管理ファイルの項目は、どちらかが XML として読めないので比べていません');
          else {
            for (const l of d.lines) detail.push(shortPath(l.path) + ': ' + (l.a === null ? '(無い)' : '「' + l.a + '」') + ' ← 相手 ' + (l.b === null ? '(無い)' : '「' + l.b + '」'));
            if (d.more) detail.push('(項目の違いは、ほかに ' + d.more + ' 件あります)');
            if (!d.lines.length) detail.push('項目の値は同じです (書き方・文字コード・並びだけが違います)');
          }
        } catch (e) { ignored('管理ファイルが読めなければ項目は比べない', e); }
      } else {
        // 【追加 0.1046】PDF・Word・Excel は、どこが違うかを短く並べる (#9)
        try { detail.push(...await contentDiff(x.item, y.item, x.path)); }
        catch (e) { ignored('中身を比べられなければ大きさだけ', e); }
        if (!alive()) return;
      }
      rows.push({ kind: '中身が違う', path: x.path, other: y.path, detail, id: ids.get(x.path) || null });
    }
    if (!alive()) return;
    const order = { '中身が違う': 0, 'こちらだけ': 1, '相手だけ': 2 };
    const coll = new Intl.Collator('ja', { numeric: true });
    rows.sort((a, b) => order[a.kind] - order[b.kind] || coll.compare(a.path, b.path));
    DeliveryCompare.rows = rows;
    // 比べた結果のうち、種類 k の行の数
    const c = (k: string) => rows.filter(r => r.kind === k).length;
    DeliveryCompare.status('同じ ' + (pairs.both.length - c('中身が違う')) + '・中身が違う ' + c('中身が違う') + '・こちらだけ ' + c('こちらだけ') + '・相手だけ ' + c('相手だけ') +
      ' (比べた根: こちら ' + (pairs.baseA || '(先頭)') + '、相手 ' + (pairs.baseB || '(先頭)') + ')' +
      // 【追加 0.994】根の外にあって比べなかったファイルの数 (0.994 のレビュー R3)
      (pairs.outA || pairs.outB ? '。根の外のファイル (こちら ' + pairs.outA + '・相手 ' + pairs.outB + ' 個) は比べていません' : ''));
    DeliveryCompare.render();
  },
  // 比べ合わせの窓 (表・絞り込み・CSV) を作る
  build() {
    const el = document.createElement('dialog');   // 【変更 0.1245】<dialog> (0.1244 までは div)
    el.id = 'overlay-compare';
    // 【変更 0.1245】role=dialog・aria-modal (0.995 の R5) は <dialog> を showModal で開くとブラウザが付ける
    el.setAttribute('aria-label', '納品の比べ合わせ');
    el.hidden = true;
    const card = document.createElement('div');
    card.className = 'auth-card readlog-card';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'help-close readlog-close';
    close.setAttribute('aria-label', '閉じる');
    close.textContent = '×';
    close.addEventListener('click', (e) => DeliveryCompare.hide(e.detail > 0));
    const h = document.createElement('h2');
    h.id = 'compare-title';
    const note = document.createElement('p');
    note.className = 'auth-note';
    note.textContent = DeliveryCompare.NOTE;
    const bar = document.createElement('div');
    bar.className = 'auth-bar';
    const sum = document.createElement('span');
    sum.id = 'compare-summary';
    sum.setAttribute('role', 'status');   // 【追加 0.995】比べ終わった件数を読み上げる (R5)
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'tb-btn';
    again.textContent = 'ほかのフォルダと比べる';
    again.addEventListener('click', () => { void DeliveryCompare.pick(); });
    const csv = document.createElement('button');
    csv.type = 'button';
    csv.className = 'tb-btn';
    csv.id = 'compare-csv';
    csv.textContent = 'CSV で保存';
    csv.addEventListener('click', () => DeliveryCompare.csv());
    bar.append(sum, again, csv);
    const scroll = document.createElement('div');
    scroll.className = 'auth-scroll';
    const t = document.createElement('table');
    t.className = 'auth-table readlog-table compare-table';
    const hr = t.createTHead().insertRow();
    for (const s of ['違い', 'ファイル', '詳しく', '']) { const th = document.createElement('th'); th.textContent = s; hr.appendChild(th); }
    t.createTBody().id = 'compare-tbody';
    scroll.appendChild(t);
    card.append(close, h, note, bar, scroll);
    el.appendChild(card);
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); DeliveryCompare.hide(); return; }
      trapTab(e, el);
      e.stopPropagation();
    });
    el.addEventListener('pointerdown', e => { if (e.target === el) DeliveryCompare.hide(true); });
    document.body.appendChild(el);
    initModal(el, () => !!DeliveryCompare.el && !DeliveryCompare.el.hidden, () => DeliveryCompare.hide());   // 【追加 0.1245】
    DeliveryCompare.el = el;
    return el;
  },
  show(otherName: string) {   // 比べ合わせの欄を開く
    const el = DeliveryCompare.el || DeliveryCompare.build();
    DeliveryCompare.otherName = otherName;
    DeliveryCompare.rows = [];
    pageEl('compare-title').textContent = '納品の比べ合わせ (相手: ' + otherName + ')';
    if (el.hidden) DeliveryCompare.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    el.hidden = false;
    modalShow(el);   // 【追加 0.1245】<dialog> を最前面に
    DeliveryCompare.render();
    const c = el.querySelector<HTMLElement>('.readlog-close');
    if (c) c.focus();
  },
  // 【変更 0.1048】マウス・指で開いてマウス・指で閉じたときは、ボタンに戻さない。0.1047 までは戻した印 (フォーカスの色) が残り、
  //   「比べる」が押されたままに見えた (使う人の目で通しで使った確認_1011 の #20)。キーボードで開け閉めしたときは今までどおり戻す
  hide(byPointer = false) {
    DeliveryCompare.gen++;   // 比べている途中ならやめる
    if (DeliveryCompare.el) { DeliveryCompare.el.hidden = true; modalHide(DeliveryCompare.el); }   // 【変更 0.1245】
    const b = DeliveryCompare.backFocus;
    DeliveryCompare.backFocus = null;
    if (b?.isConnected && !(byPointer && DeliveryCompare.openedByPointer)) b.focus();
    else if (b && document.activeElement && DeliveryCompare.el && DeliveryCompare.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  },
  status(text: string) { const s = document.getElementById('compare-summary'); if (s) s.textContent = text; },   // まとめの字を書き直す
  ROWS_MAX: 2000,
  // 比べ合わせの表を書き直す (上限 ROWS_MAX 行まで)
  render() {
    const tb = document.getElementById('compare-tbody') as HTMLTableSectionElement | null;
    if (!tb) return;
    tb.textContent = '';
    const rows = DeliveryCompare.rows;
    const csv = document.getElementById('compare-csv');
    if (csv) csv.hidden = !rows.length;
    rows.slice(0, DeliveryCompare.ROWS_MAX).forEach(r => {
      const tr = tb.insertRow();
      tr.insertCell().textContent = r.kind;
      tr.insertCell().textContent = r.path;
      const d = tr.insertCell();
      for (const t of r.detail) { const div = document.createElement('div'); div.textContent = '・' + t; d.appendChild(div); }
      if (r.kind === '相手だけ') d.textContent = '相手: ' + r.other;
      const o = tr.insertCell();
      const idx = r.id ? AppState.fileIdMap.get(r.id) : undefined;
      if (idx !== undefined) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tb-btn';
        b.textContent = '開く';
        b.addEventListener('click', () => { DeliveryCompare.hide(); showPreview(idx); });
        o.appendChild(b);
      }
    });
    if (rows.length > DeliveryCompare.ROWS_MAX) { const td = tb.insertRow().insertCell(); td.colSpan = 4; td.textContent = 'ほかに ' + (rows.length - DeliveryCompare.ROWS_MAX) + ' 件あります (CSV にはすべて出ます)'; }
  },
  csvText(): string {   // 違いの一覧を CSV の字にする
    const q = csvCell;   // 【変更 0.1281】common/csv にまとめ、全角の ＝ ＋ － も防ぐ
    const lines = [['No.', '違い', 'ファイル', '相手のファイル', '詳しく'].map(q).join(',')];
    DeliveryCompare.rows.forEach((r, i) => lines.push([i + 1, r.kind, r.kind === '相手だけ' ? '' : r.path, r.other, r.detail.join(' / ')].map(q).join(',')));
    return '﻿' + lines.join('\r\n') + '\r\n';
  },
  csv() {   // 違いの一覧を CSV で保存する
    const blob = new Blob([DeliveryCompare.csvText()], { type: 'text/csv' });
    downloadBlob(blob, '納品の比べ合わせ.csv');   // 【変更 0.1249】共通の downloadBlob に
  },
  reset() { DeliveryCompare.hide(); DeliveryCompare.rows = []; }   // 別の成果品を開くとき、比べた結果を消す
};

// ---- 【追加 0.1046】PDF・Word・Excel の中身の違い (#9) ---------------------------------------------------
const OFFICE_ENTRY_MAX = COMPARE_OFFICE_BYTES;   // 書庫の 1 つの中身はここまで展開する
const partsOf = async (blob: Blob) => (await officeParts(blob, OFFICE_ENTRY_MAX)).read;   // 【変更 0.1871】common/office-text
// PDF のページ数・ページごとの文字を読む (パスワードのあるものは開かない)
async function pdfOf(blob: Blob): Promise<PdfSummary | null> {
  const w = window as any;
  if (typeof w.ensurePdfJs === 'function') await w.ensurePdfJs();
  if (!w.pdfjsLib || !w.pdfjsLib.getDocument) return null;
  const task = w.pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  task.onPassword = (cb: (p: string | null) => void) => cb(null);   // パスワードのある PDF は開かない
  let doc: any = null;
  try {
    doc = await task.promise;
    const papers: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 200); i++) papers.push(PdfMetadata.paper(await doc.getPage(i)).replace(/／定形判定なし$/, '').replace(/相当（推定）$/, ''));
    const meta = await doc.getMetadata().catch(() => ({ info: {} }));
    const info: Record<string, string> = {};
    for (const [k, v] of Object.entries((meta && meta.info) || {})) if (typeof v === 'string') info[k] = /Date$/.test(k) ? String(PdfMetadata.date(v) || v) : v;
    return { pages: doc.numPages, papers, info };
  } finally { try { if (doc) await doc.destroy(); else await task.destroy(); } catch (e) { ignored('閉じ損ねても続ける', e); } }
}
// 2 つのファイルの中身の違いを文にする (PDF・Word・Excel・文字で比べ方を変える)
async function contentDiff(a: Blob, b: Blob, path: string): Promise<string[]> {
  if (/\.PDF$/i.test(path)) {
    const [x, y] = [await pdfOf(a), await pdfOf(b)];
    return x && y ? pdfDiff(x, y) : ['PDF の中は、どちらかが開けない (パスワードなど) ので比べていません'];
  }
  if (/\.DOCX$/i.test(path)) {
    const [ra, rb] = [await partsOf(a), await partsOf(b)];
    const [x, y] = [await docxText(ra), await docxText(rb)];
    if (x === null || y === null) return ['Word の中は、どちらかが読めないので比べていません'];
    const d = seqDiff(x, y, '段落');
    // 【追加 0.3481】ヘッダー・フッター・脚注・文末脚注・コメントの段落も比べる (OOXML を OSS と比べた結果_20261212 の I2)
    const [ea, eb] = [await docxExtras(ra), await docxExtras(rb)];
    for (const label of [...new Set([...ea, ...eb].map(e => e.label))]) {
      d.push(...seqDiff(ea.find(e => e.label === label)?.paras || [], eb.find(e => e.label === label)?.paras || [], label + 'の段落'));
    }
    return d.length ? d : ['段落の文字 (ヘッダー・フッター・脚注・コメントも) は同じです (書式・図・表の罫線などだけが違います)'];
  }
  if (/\.XLSX$/i.test(path)) {
    const [x, y] = [await xlsxBook(await partsOf(a), cellNumberText), await xlsxBook(await partsOf(b), cellNumberText)];   // 【変更 0.3481】数値は表示形式どおりの文字で比べる (I3)
    return x && y ? xlsxDiff(x, y) : ['Excel の中は、どちらかが読めないので比べていません'];
  }
  if (/\.(CSV|TXT|SIM|XYZ)$/i.test(path) && a.size <= OFFICE_ENTRY_MAX && b.size <= OFFICE_ENTRY_MAX) {
    const lines = async (f: Blob) => (await detectEncodingAndReadText(f as File)).split(/\r?\n/).filter(l => l !== '');   // 文書を空でない行に分ける
    const d = seqDiff(await lines(a), await lines(b), '行');
    return d.length ? d : ['行の文字は同じです (改行・文字コードなどだけが違います)'];
  }
  return [];
}
