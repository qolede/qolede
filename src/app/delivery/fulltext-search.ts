// 【追加 0.1069】本文で探す (他の電子納品ビューアにある機能_1011 の A5・E2、通しの実装計画の #49b)。
//   ・ツールバー (幅が足りなければ「…」の「場所」) の「本文で探す」(S キー) で窓を開き、成果品の PDF・Word・Excel・PowerPoint・文字の
//     ファイルの中の文字を探す (国のチェックシステムのビューアの全文検索に当たるもの。名前・管理項目で探すのは左の欄の検索)。
//   ・全角・半角、大文字・小文字、空白・改行の違いは見ない (common/delivery/fulltext)。結果はファイルごとに、ページ (PDF)・シート (Excel)・
//     スライド (PowerPoint) と前後の文字を出す。押すとそのファイルを開き、PDF はそのページへ送って見つけた所に印を付ける (formats/pdf/pdf-find)。
//   ・読んだ本文は成果品を開いている間だけ覚え (FULLTEXT_CACHE_CHARS まで)、2 回目からはすぐ探す。どこへも送らない。
//   ・【追加 0.1141】EPUB (電子書籍) も章ごとに探す (ルビの読みは除く)。押すとその章へ送り、見つけた所に色を付ける (formats/ebook/epub-view の reveal)。
//   ・【追加 0.12341】DjVu は文字の層 (作ったソフトが入れた文字認識の結果) をページごとに探す。押すとそのページへ送る。層の無いページは数えない。
//   ・【追加 0.3471】「当たったファイルを ZIP に」で、見つかったファイルを成果品のフォルダの形のまま ZIP にする (検査用の書類。delivery/extract-files)。
//     結果の一覧 (ファイル・場所・前後の文字) の CSV も入れる。
//   ・【追加 0.13431】「機種依存文字を探す」は、同じ範囲の本文から JIS X 0208 に無い字を拾う (common/dep-chars)。結果はファイルごとに、
//     字・数・場所 (初めの 1 か所) と前後の文字を出す。
//   ・読まないもの: 古い形式 (doc・xls・ppt・一太郎)・CAD・画像の中の文字 (OCR はしない)・パスワードのある PDF・大きすぎるファイル。
import { findAllSteps, normQuery, snippet } from '../../common/delivery/fulltext';
import { codeLabel, depScanSteps, depTotals } from '../../common/text/dep-chars';   // 【追加 0.13431】
import { ignored } from '../../common/ignore';
import { FULLTEXT_CACHE_CHARS, FULLTEXT_FILE_BYTES, FULLTEXT_FILES, FULLTEXT_OFFICE_ENTRY_BYTES, FULLTEXT_PARSE_AHEAD, FULLTEXT_PDF_PAGES, FULLTEXT_READ_AHEAD, FULLTEXT_READ_AHEAD_BYTES, FULLTEXT_SHOW_FILES } from '../../common/limits';
import { docxExtras, docxText, officeParts, pptxSlides, xlsxBook } from '../../common/delivery/office-text';   // 【変更 0.1871】書庫を開くのは common/office-text (比べ合わせと共通)
import { imeBusy, initModal, modalHide, modalShow, pageEl, showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import { ThumbHold } from '../base/thumb-hold';   // 【追加 0.12161】
import { isMissingScanFile } from '../base/file-rec';
import { PdfFind } from '../formats/pdf/pdf-find';
import { PdfPane } from '../formats/pdf/pdf-view';
import { looksAozora } from '../formats/ebook/aozora-read';   // 【追加 0.12391】
import { isTextBook, openEbook } from '../formats/ebook/ebook-open';   // 【追加 0.1141】
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1141】
import { DjvuPager } from '../formats/djvu/djvu-view';   // 【追加 0.12341】
import { djvuInfo, djvuText } from '../formats/djvu/djvu-read';   // 【追加 0.12341】
import { showPreview } from '../shell/show-preview';
import { decodeMetaXmlBytes, detectEncodingAndReadText } from './file-kinds';
import { cellNumberText } from '../../office-core/ooxml/xlsx';   // 【追加 0.3481】数値を表示形式どおりの文字で探す
import { dviPdfOf } from '../formats/tex/dvi-view';   // 【追加 0.12371】
import { SpecCheck } from './spec-check-view';
import { ExtractFiles } from './extract-files';   // 【追加 0.3471】
import { searchResultCsv } from '../../common/delivery/extract-pack';   // 【追加 0.3471】
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

type Kind = 'pdf' | 'office' | 'text' | 'epub' | 'djvu';   // 本文の取り出し方の区分
interface Part { label: string; page: number; text: string; ch?: number; }      // page: PDF・DjVu のページ (0 始まり)。ほかは -1。ch: EPUB の章 (読む順の番号)
interface Hit { part: Part; start: number; len: number; n: number; ch?: string; count?: number; }   // n: そのページ (部分) の中で何番目か。ch: 機種依存文字を探したときの字、count: そのファイルでの数
// ファイル名から、本文を探せる種類 (PDF と DVI・Office・文字と TeX・電子書籍・DjVu) を決める。探せなければ null
const kindOf = (name: string): Kind | null => /\.(pdf|dvi)$/i.test(name) ? 'pdf' : /\.(docx|docm|xlsx|xlsm|pptx|pptm)$/i.test(name) ? 'office' : /\.(txt|csv|md|log|tsv|tex|ltx|latex)$/i.test(name) ? 'text' : /\.(epub|mobi|prc|azw|azw3)$/i.test(name) ? 'epub' : /\.(djvu|djv)$/i.test(name) ? 'djvu' : null;

export const FullText = {
  el: null as HTMLElement | null,
  cache: new Map<string, Part[] | null>(),   // 格納パス → 読んだ本文 (読めなかったら null)
  chars: 0,
  gen: 0,
  running: false,
  found: [] as { path: string; file: File; hits: Hit[] }[],   // 【追加 0.3471】最後に探した結果 (ZIP に抜き出す)
  foundQuery: '',
  dep: false,   // 【追加 0.13431】最後に探したのは機種依存文字か
  backFocus: null as HTMLElement | null,
  isOpen() { return !!FullText.el && !FullText.el.hidden; },   // 本文で探す欄が開いているか
  open() {   // 本文で探す欄を開く
    if (!FullText.el) return;
    if (!SpecCheck.scanned.length) { showToast('先に成果品を開いてください', 'warning'); return; }
    FullText.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    FullText.el.hidden = false;
    modalShow(FullText.el);   // 【追加 0.1245】<dialog> を最前面に
    const q = pageEl('fts-q') as HTMLInputElement;
    q.focus(); q.select();
  },
  close() {   // 本文で探す欄を閉じる
    if (!FullText.el) return;
    FullText.el.hidden = true;
    modalHide(FullText.el);   // 【追加 0.1245】
    FullText.gen++;
    FullText.setRunning(false);
    const b = FullText.backFocus; FullText.backFocus = null;
    if (b?.isConnected) b.focus();
  },
  toggle() { if (FullText.isOpen()) FullText.close(); else FullText.open(); },   // 本文で探す欄を開く・閉じる
  syncBtn() {   // ボタンの字を「探す」「中止」に合わせる (機種依存文字を探す間は、そちらのボタンが「中止」)
    const b = pageEl('fts-go') as HTMLButtonElement, d = document.getElementById('fts-dep') as HTMLButtonElement | null;
    b.textContent = FullText.running && !FullText.dep ? '中止' : '探す';
    b.disabled = FullText.running && FullText.dep;
    if (!d) return;
    d.textContent = FullText.running && FullText.dep ? '中止' : '機種依存文字を探す';
    d.disabled = FullText.running && !FullText.dep;
  },
  /* 探すファイル (成果品の全ファイルのうち、本文を読める種類) */
  targets(): { path: string; file: File; kind: Kind }[] {
    const scope = (pageEl('fts-scope') as HTMLSelectElement).value;
    const want = (k: Kind) => (pageEl('fts-k-' + k) as HTMLInputElement).checked;   // その種類の欄にチェックが入っているか
    const cur = AppState.files[AppState.currentIndex];
    const curPath = cur?.file ? String(cur.file.customPath || cur.name) : '';
    const out: { path: string; file: File; kind: Kind }[] = [];
    for (const f of SpecCheck.scanned) {
      if (!f || isMissingScanFile(f)) continue;
      const path = String(f.customPath || f.name), k = kindOf(f.name);
      if (!k || !want(k)) continue;
      if (scope === 'here' && path !== curPath) continue;
      out.push({ path, file: f, kind: k });
    }
    return out;
  },
  /* 【追加 0.12161】探しているかを変える。探す間は一覧の縮小画像づくりを休ませる (同時に走ると検索が何倍も遅くなる) */
  setRunning(on: boolean) { FullText.running = on; ThumbHold.set(on); FullText.syncBtn(); },
  // 本文で探す (もう一度押したら止める)
  async run(dep = false) {
    if (FullText.running) { FullText.gen++; FullText.setRunning(false); return; }
    const g = ++FullText.gen;
    FullText.dep = dep;
    try { await FullText.search(g); }
    finally { if (g === FullText.gen && FullText.running) FullText.setRunning(false); }   // 思わぬ誤りで抜けても縮小画像を休ませたままにしない
  },
  // ファイルを順に読んで当たりを一覧に足す (g: 何回目の検索か。変わっていたら止められた)
  async search(g: number) {
    const dep = FullText.dep, latin = dep && (pageEl('fts-dep-latin') as HTMLInputElement).checked;
    const query = dep ? '機種依存文字' : (pageEl('fts-q') as HTMLInputElement).value;
    const totals = new Map<string, number>();
    const sum = pageEl('fts-summary'), list = pageEl('fts-list');
    list.textContent = '';
    FullText.pathIndex = null;   // 【追加 0.5471】成果品を開き直していれば作り直す
    FullText.found = []; FullText.foundQuery = query; FullText.syncZip();
    if (dep) PdfFind.clear();
    if (!dep && !normQuery(query)) { PdfFind.clear(); sum.textContent = '探す文字を入れてください'; return; }
    FullText.setRunning(true);
    const all = FullText.targets();
    const files = all.slice(0, FULLTEXT_FILES);
    let done = 0, nFiles = 0, nHits = 0, unread = 0, shown = 0;
    const tell = () => { sum.textContent = (FullText.running ? '探しています… ' + done + ' / ' + files.length + ' ファイル ・ ' : '') + '見つかった所 ' + nHits + ' (' + nFiles + ' ファイル)' + (unread ? ' ・ 読めなかったファイル ' + unread : '') + (all.length > files.length ? ' ・ 多いので ' + files.length + ' ファイルまで' : '') + (totals.size ? ' ・ ' + depTotals(totals) : ''); };   // 探した数・見つかった数を画面に出す
    tell();
    if (!files.length) { FullText.setRunning(false); sum.textContent = (pageEl('fts-scope') as HTMLSelectElement).value === 'here' ? '今のファイルは本文を探せる種類ではありません (PDF・Word・Excel・PowerPoint・文字・電子書籍・DjVu)' : '本文を探せるファイルがありません'; return; }
    let last = performance.now();
    // 【追加 0.5041】小さな文字のファイルは FULLTEXT_READ_AHEAD 件先まで読み始めておく (92 回目のレビュー R1)。0.5021 までは 1 件読み終えてから
    //   次を読み、読む待ち (1 件 1 ミリ秒ほど) が数だけ積み重なった (小さな文字のファイル 5,000 件で 6.7 秒)。覚えている本文は読まない
    // 【変更 0.12134】小さな Office の文書は、本文の取り出しも先に始めておく (書庫を開くたびの読む待ちが数だけ積み重なる。覚えるのは順番が来てから)
    const ahead = new Map<number, Promise<ArrayBuffer>>();
    const parsing = new Map<number, Promise<Part[] | null>>();
    const readAhead = (from: number) => {   // 次の数個の文書を先に読み始めておく (覚えのあるものは除く)
      for (let k = from; k < Math.min(files.length, from + FULLTEXT_READ_AHEAD); k++) {
        const t = files[k];
        if (t.kind === 'office' && k < from + FULLTEXT_PARSE_AHEAD && !parsing.has(k) && !FullText.cache.has(t.path) && t.file.size <= FULLTEXT_READ_AHEAD_BYTES) parsing.set(k, FullText.parse(t));
        if (ahead.has(k) || t.kind !== 'text' || FullText.cache.has(t.path) || !(t.file.size <= FULLTEXT_READ_AHEAD_BYTES)) continue;
        const p = t.file.arrayBuffer();
        p.catch(e => ignored('順番が来たときに「読めなかった」と数える', e));
        ahead.set(k, p);
      }
    };
    for (let i = 0; i < files.length; i++) {
      const t = files[i];
      if (g !== FullText.gen) return;
      const pre = ahead.get(i);
      ahead.delete(i);
      const early = parsing.get(i);
      parsing.delete(i);
      readAhead(i + 1);
      const parts = await FullText.read(t, pre, early);
      if (g !== FullText.gen) return;
      done++;
      if (!parts) unread++;
      else {
        const hits: Hit[] = [];
        let found = 0;
        const inFile = new Map<string, number>();
        // 【変更 0.4881】大きな本文 (文字のファイル 44 MB など) は塊ごとに区切って調べ、120 ms ごとに手を離す (0.4861 までは 1 つの本文を
        //   一息に調べ、当たりの無い 44 MB の文字で 1.3 秒、当たりがあると 5 秒ほど止まった)
        for (const p of parts) {
          if (dep) {   // 【追加 0.13431】
            const scan = depScanSteps(p.text, { latin, radicals: t.kind !== 'pdf' && t.kind !== 'djvu' });
            let s = scan.next();
            while (!s.done) {
              if (performance.now() - last > 120) { tell(); await yieldToMain(); last = performance.now(); if (g !== FullText.gen) return; }
              s = scan.next();
            }
            for (const h of s.value.hits) hits.push({ part: p, start: h.start, len: h.len, n: h.n, ch: h.ch });
            for (const [ch, n] of s.value.counts) { found += n; inFile.set(ch, (inFile.get(ch) || 0) + n); totals.set(ch, (totals.get(ch) || 0) + n); }
            continue;
          }
          const it = findAllSteps(p.text, query, 200);
          let r = it.next();
          while (!r.done) {
            if (performance.now() - last > 120) { tell(); await yieldToMain(); last = performance.now(); if (g !== FullText.gen) return; }
            r = it.next();
          }
          r.value.forEach(([start, len], n) => hits.push({ part: p, start, len, n }));
          found += r.value.length;
        }
        if (dep) for (const h of hits) h.count = inFile.get(h.ch!);
        if (hits.length) {
          nFiles++; nHits += found;
          FullText.found.push({ path: t.path, file: t.file, hits });
          if (shown < FULLTEXT_SHOW_FILES) { shown++; list.appendChild(FullText.rowsOf(t, hits, query)); }
        }
      }
      if (performance.now() - last > 120) { tell(); await yieldToMain(); last = performance.now(); }
    }
    FullText.setRunning(false);
    tell();
    FullText.syncZip();
    if (!nHits) sum.textContent += ' ・ 見つかりません';
    if (nFiles > shown) list.appendChild(Object.assign(document.createElement('div'), { className: 'fts-more', textContent: 'ほか ' + (nFiles - shown) + ' ファイル (多いので出していません。言葉を足して絞ってください)' }));
  },
  /* 【追加 0.3471】「当たったファイルを ZIP に」は、探し終えて見つかったファイルがあるときだけ */
  syncZip() {
    const z = document.getElementById('fts-zip') as HTMLButtonElement | null;
    if (!z) return;
    z.hidden = FullText.running || !FullText.found.length;
    z.disabled = ExtractFiles.running;
    if (!z.hidden) z.textContent = '当たった ' + FullText.found.length + ' ファイルを ZIP に';
  },
  /* 【追加 0.3471】見つかったファイルを、フォルダの形のまま ZIP に抜き出す。結果の一覧 (CSV) も入れる */
  async saveZip() {
    const found = FullText.found.slice(), query = FullText.foundQuery;
    if (!found.length) return;
    // 【変更 0.5041】表題は道筋の表から引く (R2)。0.5021 までは見つかったファイルごとに全ファイルを先頭から探した (5,000 件 × 2 万件)
    const titles = new Map<string, string>();
    for (const f of AppState.files) if (f?.file) { const k = String(f.file.customPath || f.name); if (!titles.has(k)) titles.set(k, f.title ? String(f.title) : ''); }
    const title = (path: string) => titles.get(path) ?? '';   // パスに対応する見出し (無ければ空)
    const rows: { path: string; place: string; text: string; title: string }[] = [];
    for (const f of found) {
      const tt = title(f.path);
      for (const h of f.hits) { const sn = snippet(h.part.text, h.start, h.len); rows.push({ path: f.path, place: h.ch ? (h.part.label + ' ' + h.ch + ' (' + codeLabel(h.ch) + ')').trim() : h.part.label, text: sn.before + '【' + sn.hit + '】' + sn.after, title: tt }); }
    }
    const z = pageEl('fts-zip') as HTMLButtonElement;
    z.disabled = true;
    try {
      await ExtractFiles.run({
        what: (FullText.dep ? '本文に機種依存文字のある' : '本文で「' + query + '」が見つかった') + 'ファイル', zipHead: '検査用_本文で探した結果',
        items: found.map(f => ({ path: f.path, file: f.file })),
        extras: [{ name: '本文で探した結果.csv', text: searchResultCsv(query, rows) }],
        tell: s => { pageEl('fts-summary').textContent = s; }
      });
    } finally { FullText.syncZip(); }
  },
  /* 1 つのファイルの本文 (覚えていればそれ) */
  // 【変更 0.5041】pre: 先に読み始めたバイト列 (文字のファイルだけ。R1)
  async read(t: { path: string; file: File; kind: Kind }, pre?: Promise<ArrayBuffer>, early?: Promise<Part[] | null>): Promise<Part[] | null> {
    if (FullText.cache.has(t.path)) return FullText.cache.get(t.path)!;
    const cache = FullText.cache;   // 読んでいる間に別のフォルダーを開いたら (reset で入れ替わる)、古い本文を覚えない
    const parts = await (early ?? FullText.parse(t, pre));
    if (cache !== FullText.cache) return parts;
    const n = parts ? parts.reduce((a, p) => a + p.text.length, 0) : 0;
    if (FullText.chars + n <= FULLTEXT_CACHE_CHARS) { FullText.cache.set(t.path, parts); FullText.chars += n; }
    return parts;
  },
  /* 【追加 0.12134】本文を取り出す (覚えない)。読めなければ null (例外にしない) */
  async parse(t: { file: File; kind: Kind }, pre?: Promise<ArrayBuffer>): Promise<Part[] | null> {
    if (!(t.file.size <= FULLTEXT_FILE_BYTES)) return null;
    try { return t.kind === 'pdf' ? await FullText.readPdf(t.file) : t.kind === 'office' ? await FullText.readOffice(t.file) : t.kind === 'epub' ? await FullText.readEpub(t.file) : t.kind === 'djvu' ? await FullText.readDjvu(t.file) : await FullText.readText(t.file, pre); }
    catch (e) { ignored('読めないファイルは数だけ出す', e); return null; }
  },
  /* 文字のファイル。【変更 0.12391】青空文庫の書式なら、ルビ・注記を除いた章ごとの本文で探す */
  async readText(file: File, pre?: Promise<ArrayBuffer>): Promise<Part[] | null> {
    const text = pre ? decodeMetaXmlBytes(new Uint8Array(await pre)) : await detectEncodingAndReadText(file);
    if (isTextBook(file.name) && looksAozora(text.slice(0, 32768) + '\n' + text.slice(-2048))) return FullText.readEpub(file);
    return [{ label: '', page: -1, text }];
  },
  async readPdf(file: File): Promise<Part[] | null> {   // PDF の本文をページごとに読む (読めなければ null)
    const w = window;   // 【変更 0.1564】as any を外した
    if (typeof w.ensurePdfJs === 'function') await w.ensurePdfJs();
    if (!w.pdfjsLib || !w.pdfjsLib.getDocument) return null;
    const dvi = /\.dvi$/i.test(file.name) ? await dviPdfOf(file, null) : null;   // 【追加 0.12371】DVI は PDF にして探す
    const task = w.pdfjsLib.getDocument({ data: new Uint8Array(await (dvi ? dvi.blob : file).arrayBuffer()) });
    task.onPassword = (cb: (p: string | null) => void) => cb(null);   // パスワードのある PDF は開かない
    let doc: any = null;
    try {
      doc = await task.promise;
      if (typeof doc.getPageTextQd !== 'function') return null;
      const out: Part[] = [];
      for (let i = 0; i < Math.min(doc.numPages, FULLTEXT_PDF_PAGES); i++) out.push({ label: (i + 1) + ' ページ', page: i, text: await doc.getPageTextQd(i) });
      return out;
    } finally { try { if (doc) await doc.destroy(); else await task.destroy(); } catch (e) { ignored('閉じ損ねても続ける', e); } }
  },
  /* 【追加 0.1141】EPUB の章ごとの本文。見出しは目次の名前 (無ければ「n 章目」) */
  async readEpub(file: File): Promise<Part[] | null> {
    const b = await openEbook(file, file.name);
    const out: Part[] = [];
    for (const c of await b.texts(FULLTEXT_CACHE_CHARS)) {
      const n = b.entryName(b.pkg.spine[c.index].path);
      const t = b.toc.find(x => x.path && b.entryName(x.path) === n);
      out.push({ label: t ? t.label : (c.index + 1) + ' 章目', page: -1, text: c.text, ch: c.index });
    }
    return out;
  },
  /* 【追加 0.12341】DjVu の文字の層をページごとに読む (文字認識をしていないページは空なので入れない) */
  async readDjvu(file: File): Promise<Part[] | null> {
    const pages = await djvuInfo(file), out: Part[] = [];
    let last = performance.now();
    for (let i = 0; i < Math.min(pages.length, FULLTEXT_PDF_PAGES); i++) {
      const text = await djvuText(file, i).catch(e => { ignored('壊れたページは飛ばし、ほかのページを探す', e); return ''; });
      if (text) out.push({ label: (i + 1) + ' ページ', page: i, text });
      if (performance.now() - last > 120) { await yieldToMain(); last = performance.now(); }
    }
    return out;
  },
  // 【変更 0.3481】Word はヘッダー・フッター・脚注・コメントも、Excel は数値を表示形式どおりの文字 (日付など) と図形・コメントの文字も、
  //   PowerPoint はスライドの並び (非表示のスライドに印) で探す (OOXML を OSS と比べた結果_20261212 の E1・I2・I3)
  async readOffice(file: File): Promise<Part[] | null> {
    const { read, names } = await officeParts(file, FULLTEXT_OFFICE_ENTRY_BYTES);
    if (/\.(docx|docm)$/i.test(file.name)) {
      const ps = await docxText(read);
      if (ps === null) return null;
      return [{ label: '', page: -1, text: ps.join('\n') }, ...(await docxExtras(read)).map(x => ({ label: x.label, page: -1, text: x.paras.join('\n') }))];
    }
    if (/\.(xlsx|xlsm)$/i.test(file.name)) {
      const book = await xlsxBook(read, cellNumberText);
      return book === null ? null : book.map(s => ({ label: 'シート ' + s.name, page: -1, text: [...s.cells.values(), ...(s.extra || [])].join('\n') }));
    }
    return (await pptxSlides(read, names)).map((s, i) => ({ label: 'スライド ' + (i + 1) + (s.hidden ? ' (非表示)' : ''), page: -1, text: s.text }));
  },
  /* 【追加 0.5471】道筋 → ツリーのファイル。1 回探すごとに 1 度だけ作る (0.5461 までは結果のファイルごとに全ファイルを find でなめ、
   *  2 万 3 千件の成果品で 300 件の結果を出すと 0.1 秒余り)。同じ道筋が 2 つあるときは前の方 (find と同じ) */
  pathIndex: null as Map<string, (typeof AppState.files)[number]> | null,
  fileByPath(path: string) {   // 道筋から成果品のファイルを引く
    let m = FullText.pathIndex;
    if (!m) {
      m = FullText.pathIndex = new Map();
      for (const f of AppState.files) {
        if (!f?.file) continue;
        const k = String(f.file.customPath || f.name);
        if (!m.has(k)) m.set(k, f);
      }
    }
    return m.get(path);
  },
  /* 1 つのファイルの結果 (見出しと、見つけた所 5 件まで) */
  rowsOf(t: { path: string; kind: Kind }, hits: Hit[], query: string): HTMLElement {
    const box = document.createElement('div');
    box.className = 'fts-file';
    const fd = FullText.fileByPath(t.path);
    const head = document.createElement('button');
    head.type = 'button'; head.className = 'fts-head';
    // 【追加 0.13431】機種依存文字は、字ごとに初めの 1 か所を出す
    const byChar = new Map<string, Hit>();
    if (hits[0].ch) for (const h of hits) if (!byChar.has(h.ch!)) byChar.set(h.ch!, h);
    const rows = byChar.size ? [...byChar.values()] : hits;
    const total = byChar.size ? rows.reduce((a, h) => a + h.count!, 0) : hits.length;
    const max = byChar.size ? 20 : 5;
    head.textContent = (fd?.title ? fd.title + ' ' : '') + t.path.split('/').slice(1).join('/') + ' (' + total + ')';
    head.title = t.path;
    head.addEventListener('click', () => void FullText.go(t.path, hits[0], query));
    box.appendChild(head);
    for (const h of rows.slice(0, max)) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fts-hit';
      const sn = snippet(h.part.text, h.start, h.len);
      if (h.ch) { const c = document.createElement('span'); c.className = 'fts-char'; c.textContent = h.ch + ' ' + codeLabel(h.ch) + ' × ' + h.count; b.appendChild(c); }
      if (h.part.label) { const l = document.createElement('span'); l.className = 'fts-where'; l.textContent = h.part.label; b.appendChild(l); }
      const m = document.createElement('mark'); m.textContent = sn.hit;
      b.append(document.createTextNode(sn.before), m, document.createTextNode(sn.after));
      b.addEventListener('click', () => void FullText.go(t.path, h, query));
      box.appendChild(b);
    }
    if (rows.length > max) { const more = document.createElement('div'); more.className = 'fts-more'; more.textContent = 'ほか ' + (rows.length - max) + (byChar.size ? ' 種類' : ' 件'); box.appendChild(more); }
    return box;
  },
  /* 結果を押したとき: そのファイルを開き、PDF はそのページへ送って印を付ける */
  async go(path: string, h: Hit, query: string) {
    if (h.ch) query = h.ch;   // 【追加 0.13431】機種依存文字はその字に印を付ける
    const idx = AppState.files.findIndex(f => f?.file && String(f.file.customPath || f.name) === path);
    if (idx < 0) { showToast('このファイルはツリーにありません (管理ファイルなど)', 'warning'); return; }
    const fd = AppState.files[idx];
    const pdf = /\.(pdf|dvi)$/i.test(fd.name);
    if (pdf) {
      const parts = FullText.cache.get(path);
      const texts = new Map<number, string>();
      if (parts) for (const p of parts) if (p.page >= 0) texts.set(p.page, p.text);
      PdfFind.set(fd.id, query, texts, h.part.page, h.n, !!h.ch);
    }
    FullText.close();
    if (AppState.currentIndex !== idx) await showPreview(idx);
    // 【追加 0.1141】EPUB はその章へ送り、見つけた所に色を付ける
    if (typeof h.part.ch === 'number') {
      for (let i = 0; i < 100 && AppState.currentIndex === idx; i++) {
        if (EpubView.book && EpubView.file === fd.file) { await EpubView.go(h.part.ch); await new Promise(r => requestAnimationFrame(r)); EpubView.reveal(query, h.n, !!h.ch); return; }
        await new Promise(r => setTimeout(r, 100));
      }
      return;
    }
    // 【追加 0.12341】DjVu はそのページへ送る (1 ページ目を出し終えるのを待つ)
    if (/\.(djvu|djv)$/i.test(fd.name)) {
      for (let i = 0; i < 100 && AppState.currentIndex === idx; i++) {
        if (DjvuPager.fileData === fd && DjvuPager.count && !DjvuPager.busy) { await DjvuPager.go(h.part.page); return; }
        await new Promise(r => setTimeout(r, 100));
      }
      return;
    }
    if (!pdf || h.part.page < 0) return;
    // PDF を開き終えるのを待って (最大 10 秒)、そのページへ送る
    for (let i = 0; i < 100; i++) {
      const s = PdfPane.session;
      if (s?.fileData && s.fileData.id === fd.id && s.pdf && s.base) {
        if (s.requestedIndex !== h.part.page) { if (s.pageSource) s.pageSource.go(h.part.page); else PdfPane.render(s, h.part.page); }
        else PdfPane.paint(s);
        return;
      }
      if (AppState.currentIndex !== idx) return;
      await new Promise(r => setTimeout(r, 100));
    }
  },
  reset() { FullText.found = []; FullText.syncZip(); FullText.close(); FullText.cache = new Map(); FullText.chars = 0; PdfFind.clear(); const l = document.getElementById('fts-list'); if (l) l.textContent = ''; const s = document.getElementById('fts-summary'); if (s) s.textContent = ''; },   // 別の成果品を開くとき、結果と覚えた本文を消す
  init() {   // 本文で探す欄の操作を用意する
    FullText.el = document.getElementById('overlay-fts');
    document.getElementById('tb-fts')?.addEventListener('click', () => FullText.open());
    if (!FullText.el) return;
    pageEl('fts-close').addEventListener('click', () => FullText.close());
    pageEl('fts-go').addEventListener('click', () => void FullText.run());
    pageEl('fts-dep').addEventListener('click', () => void FullText.run(true));   // 【追加 0.13431】
    pageEl('fts-zip').addEventListener('click', () => void FullText.saveZip());   // 【追加 0.3471】
    pageEl('fts-q').addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter' && !imeBusy(e as KeyboardEvent)) { e.preventDefault(); if (!FullText.running) void FullText.run(); } });   // Enter で探し始める
    FullText.el.addEventListener('click', e => { if (e.target === FullText.el) FullText.close(); });
    initModal(FullText.el, () => FullText.isOpen(), () => FullText.close());   // 【追加 0.1245】<dialog>
  }
};
