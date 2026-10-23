import { OfficeCore } from '../office-core/index';   // 【追加 0.299】0.298 までは window から名前で使っていた
import { escapeHtml, pageEl, showToast, ViewTheme } from './00-prelude';
import { CadRenderer, parseCadInWorker } from './01-cad-renderer';
import { AppState, createTrackedObjectURL, revokePreviewUrl } from './02-app-state';
import { fileOf } from './02-file-rec';
import type { FileRec } from './02-file-rec';
import { MdRender, releaseGalleryCanvases, thumbObserver } from './03-thumbnails';
import { buildGalleryHtmlForFolder, buildRecordTableHtml } from './04-record-table';
import { PdfDisplay, PdfPane, isPreviewStale } from './05-pdf-view';
import { showPreview } from './07-ref-strip';
import { NativePdf } from './14-pdf-meta-auth';
import { FileInfo, SvgLayers, Svgz } from './15-file-info';
import { CadSheetSource, LayerPanel, PageBar, TiffPager } from './16-layers-pages';
import { whenParsed } from '../common/dom-parsed';
import { StatusBar, updateNavState } from './18-nav-status';
import { PrintUI } from './21-print';
import { DataTree } from './24-data-tree';
export function showUnsupported(message = '電子成果品ビューワは、このファイル形式のプレビューに対応していません。') {
  pageEl('unsupported-main').textContent = message;
  pageEl('view-unsupported').style.display = 'flex';
}
// =================================================================================================
// 【追加 0.178】外部ライブラリ @silurus/ooxml (xlsx・docx・pptx の表示) の読み込み役
//
// ライブラリは ES モジュール + wasm で配られていて、そのままでは file:// で開いた
// ページから import できない (モジュールの読み込みと wasm の取得が file:// を
// 受け付けない)。そこで、同じフォルダの qolede-ooxml/ に「モジュールの本文を
// 文字列として持つ普通の JS」(qd-ooxml-*.js) を置き、ここで Blob URL にしてから
// import する。モジュール同士の参照先は変換のときに「@@QD:名前@@」という印に
// してあるので、Blob URL を作るときに差し替える (依存先から順に作る)。
//   ・qd-ooxml-common.js は 3 形式で共通の部品、-docx / -xlsx / -pptx は形式ごと。
//     開いた形式の分だけ読む (Word を開かなければ Word の部品は読まない)。
//   ・同梱していない部品 (描画を Worker で行う方式の部品) は、読み込もうとしたら
//     例外を出す小さな代わりのモジュールにする (既定の使い方では読まれない)。
// =================================================================================================
// 【追加 0.341】型。Office 文書の概要 (属性パネル・ステータスバー向けに File ごとに控える。jtd* は一太郎のシート)
export interface OfficeInfo {
  format: string; kind: string; info: any; sheets: { name: string; state: string; kind: string }[] | null; pages: number;
  lib?: boolean; lite?: boolean; stats?: any; pagesDone?: boolean; jtdSheets?: string[]; jtdActive?: number; jtdCurrent?: number;
}
/** 主表示の組み立て方 (showPreview から呼ぶ) */
type PreviewStrategy = (fileData: FileRec, viewImageEl: HTMLImageElement, token: number) => Promise<void>;
export const OoxmlLib = {
  DIR: 'qolede-ooxml-0.88.0.claudecode/',
  scripts: new Map<string, Promise<void>>(),
  urls: new Map<string, string>(),
  files() { return (self as any).QdOoxmlFiles || {}; },
  // 【追加 0.184】HTML に埋め込んだライブラリ (id="qd-ooxml-pack") を展開して QdOoxmlFiles にする。
  // 中身: [見出しの長さ 4 バイト][見出し JSON {名前: {t, o, n}}][部品の本文をつなげたもの] を gzip → base64。
  packed: null as Promise<void> | null,
  unpack() {
    if (!OoxmlLib.packed) {
      OoxmlLib.packed = (async () => {
        await whenParsed();   // 【追加 0.380】埋め込みを読み終えるまで待つ
        const el = pageEl('qd-ooxml-pack');
        const b64 = el.textContent.replace(/\s+/g, '');
        const bin = atob(b64);
        const gz = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
        if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザでは同梱のライブラリを展開できません (DecompressionStream がありません)。');
        const u8 = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
        const hl = u8[0] | (u8[1] << 8) | (u8[2] << 16) | (u8[3] << 24);
        const head = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + hl)));
        const base = 4 + hl;
        const dec = new TextDecoder();
        const toB64 = (b: Uint8Array) => {
          let out = '';
          for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
          return btoa(out);
        };
        const files: Record<string, { t: string; s: string }> = {};
        for (const [name, e] of Object.entries(head)) {
          const part = u8.subarray(base + (e as any).o, base + (e as any).o + (e as any).n);
          files[name] = { t: (e as any).t, s: (e as any).t === 'wasm' ? toB64(part) : dec.decode(part) };
        }
        (self as any).QdOoxmlFiles = Object.assign((self as any).QdOoxmlFiles || {}, files);
        // 【変更 0.185】埋め込みの文字列 (約 5.6 MB) を捨てるのは、展開がうまくいってから。
        // 0.184 は展開の前に捨てていたので、途中で失敗すると 2 度目からは
        // 「フォルダが見つかりません」になり、やり直せなかった。
        el.textContent = '';
      })();
      OoxmlLib.packed.catch(() => { OoxmlLib.packed = null; });
    }
    return OoxmlLib.packed;
  },
  loadScript(part: string): Promise<unknown> {
    // 【追加 0.380】HTML を読んでいる途中なら、埋め込みがあるかどうかを読み終えてから決める
    if (document.readyState === 'loading') return whenParsed().then(() => OoxmlLib.loadScript(part));
    const packEl = document.getElementById('qd-ooxml-pack');
    if (packEl && (packEl.textContent.length > 0 || OoxmlLib.packed)) return OoxmlLib.unpack();
    let loading = OoxmlLib.scripts.get(part);
    if (!loading) {
      OoxmlLib.scripts.set(part, loading = new Promise((resolve: any, reject) => {
        const s = document.createElement('script');
        s.src = OoxmlLib.DIR + 'qd-ooxml-' + part + '.js';
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => {
          OoxmlLib.scripts.delete(part);
          reject(new Error('ライブラリのファイル (' + OoxmlLib.DIR + 'qd-ooxml-' + part + '.js) が見つかりません。'));
        };
        document.head.appendChild(s);
      }));
    }
    return loading;
  },
  url(name: string, depth = 0): string {
    const hit = OoxmlLib.urls.get(name);
    if (hit) return hit;
    const f = OoxmlLib.files()[name];
    let blob;
    if (!f) {
      blob = new Blob(['throw new Error(' + JSON.stringify('Qolédé に同梱していない部品です: ' + name) + ');'], { type: 'text/javascript' });
    } else if (f.t === 'wasm') {
      // wasm は data: URL で渡す。ライブラリの解析用 Worker は data: URL なら
      // 取得 (fetch) せずにその場で読み込む。file:// のページから作った Worker は
      // Blob URL も file:// も取得できないため、この形にする。
      const u = 'data:application/wasm;base64,' + f.s;
      OoxmlLib.urls.set(name, u);
      f.s = '';
      return u;
    } else {
      if (depth > 64) throw new Error('ライブラリの部品の参照が深すぎます: ' + name);
      // 【追加 0.391】import() で読む部品は、その import() が動いたときに Blob URL を作る。0.89 から
      // 「A が B を import() し、B が A を import する」輪があり、先に作ろうとすると終わらない (参照が深すぎる)。
      (self as any).QdOoxmlUrl ??= (n: string) => OoxmlLib.url(n);
      let src = f.s.replace(/\bimport\(\s*"@@QD:([^@"'`]+)@@"\s*\)/g, (m: string, n: string) => 'import(self.QdOoxmlUrl(' + JSON.stringify(n) + '))');
      src = src.replace(/@@QD:([^@"'`]+)@@/g, (m: string, n: string) => OoxmlLib.url(n, depth + 1));
      // 【変更 0.391】0.89 からリンクの判定は hyperlink-* ではなく別の部品 (bounded-raw-part-cache-*) に入ったので、名前ではなく中身で探す
      src = OoxmlLib.guardLinks(src);
      blob = new Blob([src], { type: 'text/javascript' });
    }
    const u = URL.createObjectURL(blob);
    OoxmlLib.urls.set(name, u);
    if (f) f.s = '';          // 本文の文字列はもう要らない (メモリを返す)
    return u;
  },
  // 【追加 0.185】文書の中のリンク (Word・Excel・PowerPoint) で開いてよい先を絞る。
  // ライブラリは http・https・mailto・tel のほかに「スキームの無い値」も通して
  // window.open する。この HTML は file:// で開くので、"\\server\share" や
  // "//server/share" のような値は file://server/share になり、Windows では
  // ネットワーク上の共有 (UNC) へ繋ぎに行く (そのとき Windows のログオン情報の
  // 一部が相手に送られうる)。内蔵の読み取り (OfficeCore の safeUrl) と同じく、
  // スキームの無い値は開かないようにする。文書の中の「しおり」への移動は
  // 別の経路なので影響しない。
  // 置き換える箇所が無い部品は何もしない (どれか 1 つの部品にあることは tools/ooxml-pack.mjs が確かめる)。
  guardLinks(src: string) {
    const from = 'return n === null || t.includes(n) ? e : null;';
    if (src.indexOf(from) < 0) return src;
    return src.replace(from, 'return n !== null && t.includes(n) ? e : null;');
  },
  // kind: 'docx' | 'xlsx' | 'pptx' → そのモジュールの公開物 (DocxScrollViewer など)
  async module(kind: string): Promise<any> {   // @silurus/ooxml のモジュール (型の宣言が無い)
    await Promise.all([OoxmlLib.loadScript('common'), OoxmlLib.loadScript(kind)]);
    return await import(OoxmlLib.url(kind + '.mjs'));
  }
};
// =================================================================================================
// 【追加 0.178】Excel・Word・PowerPoint の表示 (閲覧のみ)
//
// 2 つの読み取り方を併用する。
//   ・新しい形式 (xlsx・docx・pptx): 外部ライブラリ @silurus/ooxml (同じフォルダの
//     qolede-ooxml-*/ に置く。読み込み役は OoxmlLib)。Excel・Word と同じ割り付けで
//     Canvas に描く。
//   ・古い形式 (xls・doc): ライブラリは読めないので、内蔵の読み取り OfficeCore
//     (別の script 要素 office-core) で表として / 用紙の形で描く。
//   ・ライブラリのフォルダが無い・ライブラリで開けなかった xlsx・docx は、内蔵の
//     読み取りで「簡易表示」する (pptx は内蔵の読み取りが無いので案内だけ出す)。
// ここは右ペインへの出し入れ・シートの切り替え (内蔵の表示のみ。ライブラリの Excel は
// 自前のシート見出しを持つ)・拡大縮小を受け持つ。
// =================================================================================================
const OfficeView_ = {
  // 【変更 0.386】表示の部品は使うときに引く (無ければどの部品が無いかを出す)
  get el() { return pageEl('view-office'); },
  doc: null as any,          // 内蔵の読み取りの結果 (OfficeCore.open・textTable。kind でシートか文書かを分ける)
  lib: null as { kind: string; viewer: any } | null,          // ライブラリの表示 { kind, viewer }
  file: null as File | null,
  // 【追加 0.394】表示用ライブラリを待つ長さ (ms)。過ぎたら内蔵の表示にする (書いていない種類は終わるまで待つ)
  // (この PC で 1 MB ほどの docx は 30〜45 秒かかり、待つのをやめた後もライブラリは働き続けて次の文書を遅らせたので、
  //  本文 (document.xml) が LIB_MAX_MAIN を超えるものは初めからライブラリを使わない。待つのは念のための上限)
  LIB_WAIT_MS: { docx: 10000 } as Record<string, number>,
  LIB_MAX_MAIN: { docx: 1024 * 1024 } as Record<string, number>,
  content: null as HTMLElement | null,
  sheet: null as any,   // 表示中のシート (OfficeCore の sheet() の結果)
  sheetIndex: 0,
  zoom: 1,
  seq: 0,
  // 属性パネル・ステータスバー向けに、読み取った概要を File ごとに控える
  infoCache: new WeakMap<Blob, OfficeInfo>(),
  init() {
    // 文書の中の「しおり」へのリンク (目次など) は、同じ表示の中で飛ぶ (内蔵の表示)
    OfficeView.el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest<HTMLElement>('a[data-anchor]');
      if (!a) return;
      e.preventDefault();
      const name = a.dataset.anchor;
      const t: any = Array.from(OfficeView.el.querySelectorAll('.ofd-bm')).find((s: any) => s.dataset.bm === name);
      if (t) t.scrollIntoView({ block: 'start' });
    });
  },
  dispose() {
    ++OfficeView.seq;
    if (OfficeView.sheet) { try { OfficeView.sheet.destroy(); } catch (e) {} }
    if (OfficeView.doc) { try { OfficeView.doc.destroy(); } catch (e) {} }
    if (OfficeView.lib) { try { OfficeView.lib.viewer.destroy(); } catch (e) {} }
    OfficeView.sheet = null;
    OfficeView.doc = null;
    OfficeView.lib = null;
    OfficeView.file = null;
    OfficeView.content = null;
    OfficeView.zoom = 1;
    if (OfficeView.el) {
      OfficeView.el.textContent = '';
      OfficeView.el.classList.remove('oc-has-bar', 'oc-word', 'oc-sheet', 'oc-libview');
    }
  },
  fail(e: any) {
    // 【追加 0.244】表示しないと決めた文書・シート・画像の URL・スクロールの登録を、その場で片付ける
    // (コードレビュー_0241 の R1)。呼ぶのはどれも今の表示の失敗だと確かめた後 (stale でない) なので、
    // 新しく開いた別の文書は壊さない。seq が進むので、同じ読み込みの残りの処理も古い扱いになって止まる
    OfficeView.dispose();
    const el = OfficeView.el;
    el.textContent = '';
    el.style.display = 'none';
    if (!(e instanceof OfficeCore.OfficeError)) console.error(e);
    showUnsupported(e instanceof OfficeCore.OfficeError ? e.message : 'この文書を表示できませんでした: ' + (e && e.message));
  },
  async load(fileData: FileRec, token: number) {
    OfficeView.dispose();
    const seq = OfficeView.seq;
    const el = OfficeView.el;
    const stale = () => isPreviewStale(token) || seq !== OfficeView.seq;
    el.style.display = 'block';
    el.appendChild(Object.assign(document.createElement('div'), { className: 'oc-loading', textContent: '読み込んでいます…' }));
    if (typeof OfficeCore === 'undefined') { OfficeView.fail(new Error('Office 文書の解析部が読み込まれていません。')); return; }
    let buf: ArrayBuffer, sn: { zip?: boolean; kind?: string | null; info?: any; sheets?: any; mainSize?: number };
    try {
      if (fileOf(fileData).size > 300 * 1024 * 1024) throw new OfficeCore.OfficeError('ファイルが大きすぎるため表示できません (300 MB まで)。');
      buf = await fileOf(fileData).arrayBuffer();
      sn = await OfficeCore.sniff(buf);
    } catch (e) {
      if (!stale()) OfficeView.fail(e);
      return;
    }
    if (stale()) return;
    OfficeView.file = fileData.file;
    let note = null;
    if (sn.kind) {
      OfficeView.infoCache.set(fileOf(fileData), { format: sn.kind, kind: sn.kind === 'xlsx' ? 'sheet' : (sn.kind === 'pptx' ? 'slides' : 'word'),
        info: sn.info, sheets: sn.sheets, pages: 0, lib: true });
      // 【変更 0.394】docx はライブラリを LIB_WAIT_MS だけ待ち、終わらなければ内蔵の表示 (簡易表示) にする。
      // ライブラリは 1 MB ほどの docx で 30〜45 秒かかり (この PC)、そのあいだ「読み込んでいます…」のままだった
      let abandoned = false;
      const libStale = () => stale() || abandoned;
      try {
        // 本文の大きな docx は、ライブラリを使わずに内蔵の表示にする (1 MB を超えると 30 秒を超えた)
        const max = OfficeView.LIB_MAX_MAIN[sn.kind];
        if (max && (sn.mainSize || 0) > max) { const x = new Error('大きな文書のため'); x.name = 'LibTooBig'; throw x; }
        const lib = OfficeView.loadLib(sn.kind, buf, libStale);
        const wait = OfficeView.LIB_WAIT_MS[sn.kind];
        if (wait) {
          lib.catch(() => {});   // 待つのをやめた後の失敗は使わない
          let timer: ReturnType<typeof setTimeout> | null = null;
          const late = new Promise<never>((_, reject) => {
            timer = setTimeout(() => { const x = new Error('時間がかかるため'); x.name = 'LibTimeout'; reject(x); }, wait);
          });
          try { await Promise.race([lib, late]); } finally { clearTimeout(timer); }
        } else await lib;
        return;
      } catch (e) {
        abandoned = true;
        if (stale()) return;
        if (OfficeView.lib) { try { OfficeView.lib.viewer.destroy(); } catch (x) {} OfficeView.lib = null; }
        el.classList.remove('oc-libview');
        console.warn('ooxml library:', e);
        const missing = /見つかりません/.test(String(e && e.message));
        if (sn.kind === 'pptx') {
          OfficeView.fail(new OfficeCore.OfficeError(missing
            ? 'PowerPoint の表示用ライブラリを読み込めませんでした。'   // 【変更 0.279】ライブラリは HTML の中にある (R5)
            : 'この PowerPoint のファイルを表示できませんでした: ' + (e && e.message)));
          return;
        }
        note = e && (e.name === 'LibTimeout' || e.name === 'LibTooBig') ? '表示用ライブラリでは時間がかかるため、簡易表示で表示しています。'   // 【追加 0.394】
          : missing ? '表示用ライブラリを読み込めなかったため、簡易表示で表示しています。'   // 【変更 0.279】
          : '表示用ライブラリで開けなかったため、簡易表示で表示しています (' + (e && e.message ? String(e.message).slice(0, 80) : '') + ')。';
      }
    }
    // 内蔵の読み取り (xls・doc、またはライブラリが使えない xlsx・docx)
    el.textContent = '';
    el.appendChild(Object.assign(document.createElement('div'), { className: 'oc-loading', textContent: '読み込んでいます…' }));
    let doc: any;   // OfficeCore.open の結果 (kind でシートか文書かを分ける)
    try {
      doc = await OfficeCore.open(fileOf(fileData), buf);
    } catch (e) {
      if (!stale()) OfficeView.fail(e);
      return;
    }
    if (stale()) { doc.destroy(); return; }
    OfficeView.doc = doc;
    OfficeView.infoCache.set(fileOf(fileData), { format: doc.format, kind: doc.kind, info: doc.info, lite: !!note, stats: doc.stats || null,   // 【変更 0.249】stats (一太郎)
      sheets: doc.kind === 'sheet' ? doc.sheets.map((s: { name: string; state: string; kind: string }) => ({ name: s.name, state: s.state, kind: s.kind })) : null, pages: 0 });
    if (note) showToast(note, 'warn');
    try {
      if (doc.kind === 'sheet') {
        el.classList.add('oc-sheet');
        await OfficeView.showSheet(doc.active, stale);
        if (stale()) return;
        if (doc.sheets.length > 1) { el.classList.add('oc-has-bar'); PageBar.attach(OfficeSheetSource); }
      } else {
        el.classList.add('oc-word');
        el.textContent = '';
        const box = document.createElement('div');
        box.className = 'ofd-doc';
        el.appendChild(box);
        OfficeView.content = box;
        await doc.render(box, { stale });
        if (stale()) return;
        const c = OfficeView.infoCache.get(fileOf(fileData));
        if (c) c.pages = doc.pages;
        // 【追加 0.253】一太郎のシートが複数あるときは、Excel のシートと同じ下端の帯で切り替える
        if (doc.format === 'jtd' && doc.sheets) {
          if (c) { c.jtdSheets = doc.sheets.map((x: { name: string }) => x.name); c.jtdActive = doc.active; c.jtdCurrent = doc.current; }
          el.classList.add('oc-has-bar');
          PageBar.attach(JtdSheetSource);
        }
        // 用紙が右ペインより広いときは幅に合わせる
        const w = box.scrollWidth, avail = el.clientWidth;
        if (w > avail && avail > 100) OfficeView.setZoom(Math.max(0.25, (avail - 4) / w));
      }
    } catch (e) {
      if (!stale()) OfficeView.fail(e);
    }
  },
  // 外部ライブラリで表示する
  async loadLib(kind: string, buf: ArrayBuffer, stale: () => boolean) {
    const el = OfficeView.el;
    const m = await OoxmlLib.module(kind);
    if (stale()) return;
    el.textContent = '';
    el.classList.add('oc-libview');
    const host = document.createElement('div');
    host.className = 'oc-lib';
    el.appendChild(host);
    // 読み込みが終わるまで「読み込んでいます…」を重ねておく (大きな文書は数秒かかる)
    const busy = Object.assign(document.createElement('div'), { className: 'oc-loading oc-busy', textContent: '読み込んでいます…' });
    el.appendChild(busy);
    const cache = OfficeView.file ? OfficeView.infoCache.get(OfficeView.file) : undefined;
    const base = { useGoogleFonts: false, cjkFallback: 'jp', enableHyperlinks: true, onError: (e: unknown) => console.warn('ooxml:', e) };
    let v: any;   // @silurus/ooxml の表示
    if (kind === 'docx') {
      v = new m.DocxScrollViewer(host, Object.assign({}, base, { enableTextSelection: true, background: 'transparent',
        onVisiblePageChange: (top: number, total: number, done: boolean) => { if (cache) { cache.pages = total; cache.pagesDone = done; } } }));
    } else if (kind === 'pptx') {
      v = new m.PptxScrollViewer(host, Object.assign({}, base, { enableTextSelection: true, background: 'transparent',
        onVisibleSlideChange: (top: number, total: number) => { if (cache) cache.pages = total; } }));
    } else {
      v = new m.XlsxViewer(host, Object.assign({}, base, { hiddenSheetMode: 'dim',
        onSheetChange: (i: number, total: number) => { OfficeView.sheetIndex = i; try { StatusBar.update(); } catch (e) {} } }));
    }
    OfficeView.lib = { kind, viewer: v };
    OfficeView.sheetIndex = 0;
    // ライブラリは受け取ったバッファーを Worker へ渡す (手放す) ことがあるので写しを渡す
    await v.load(buf.slice(0));
    if (stale()) return;
    OfficeView.content = host;
    // Word・PowerPoint は、PDF と同じく 1 ページ全体が見える大きさで開く
    // (ライブラリの既定は「幅に合わせる」で、横長の右ペインではページの上だけが見える)
    if (kind !== 'xlsx') await OfficeView.fitLib(v, 'page');
    busy.remove();
    if (cache && kind === 'pptx' && v.slideCount) cache.pages = v.slideCount;
    if (cache && kind === 'docx' && v.pageCount) cache.pages = v.pageCount;
    try { StatusBar.update(); } catch (e) {}
  },
  // 【追加 0.179】テキスト表示の「表」の形 (CSV / TSV) を、シートと同じ描き方で出す
  async showTable(doc: any, stale: () => boolean) {
    OfficeView.dispose();
    const el = OfficeView.el;
    el.style.display = 'block';
    el.classList.add('oc-sheet');
    OfficeView.doc = doc;
    await OfficeView.showSheet(0, stale);
  },
  async showSheet(i: number, stale?: () => boolean) {
    const doc = OfficeView.doc;
    const el = OfficeView.el;
    if (!doc || doc.kind !== 'sheet') return;
    if (OfficeView.sheet) { OfficeView.sheet.destroy(); OfficeView.sheet = null; }
    const seq = OfficeView.seq;
    // 【追加 0.212】頼んだ順の番号 (コードレビュー_0209 の M2)。0.211 までは、シートを組み立てて
    // いる間にもう一度切り替えると (▶ の 2 回押し・PageDown の連打)、2 回とも描いて先の分を
    // OfficeView.sheet から上書きし、destroy しなかった。スクロールの登録が残り、シートの
    // 中身を抱えたまま画面に無い表へ行を足し続けた。後から頼まれた分があれば自分は捨てる。
    const req = OfficeView.sheetReq = (OfficeView.sheetReq || 0) + 1;
    const s = await doc.sheet(i, el);
    if ((stale && stale()) || seq !== OfficeView.seq || req !== OfficeView.sheetReq || !s) { if (s) s.destroy(); return; }
    if (OfficeView.sheet && OfficeView.sheet !== s) { OfficeView.sheet.destroy(); OfficeView.sheet = null; }
    el.textContent = '';
    el.appendChild(s.root);
    el.scrollTop = 0;
    el.scrollLeft = 0;
    OfficeView.sheet = s;
    OfficeView.sheetIndex = i;
    OfficeView.content = s.root;
    s.root.style.zoom = OfficeView.zoom === 1 ? '' : String(OfficeView.zoom);
    await s.start();
    try { StatusBar.update(); } catch (e) {}
  },
  // 【追加 0.253】一太郎のシートを切り替える (描き直す)。文字数などの数・用紙の数も、そのシートのものにする
  async goJtdSheet(i: number) {
    const doc = OfficeView.doc, box = OfficeView.content;
    if (!doc || doc.format !== 'jtd' || !doc.sheets || !box || i < 0 || i >= doc.sheets.length || i === doc.current) return;
    const token = AppState.previewToken;
    const seq = OfficeView.seq;
    // 【追加 0.257】頼んだ順の番号 (Codex のコードレビュー_0256 の R1)。0.256 は同じ文書の中の切り替えを見分けず、
    // 長いシートを描いている間に別のシートを選ぶと、先の描き込みが再開して新しいシートの後ろに用紙を足した
    const req = OfficeView.jtdReq = (OfficeView.jtdReq || 0) + 1;
    const stale = () => isPreviewStale(token) || seq !== OfficeView.seq || req !== OfficeView.jtdReq;
    doc.current = i;
    box.textContent = '';
    OfficeView.el.scrollTop = 0;
    try {
      await doc.render(box, { stale });
    } catch (e) {
      console.error(e);
      showToast('シートを表示できませんでした: ' + e.message, 'error');
    }
    if (stale()) return;
    const c = OfficeView.file ? OfficeView.infoCache.get(OfficeView.file) : undefined;
    if (c) { c.pages = doc.pages; c.stats = doc.stats; c.jtdCurrent = doc.current; }
    PageBar.update();
    try { StatusBar.update(); } catch (e) {}
    if (c) { try { FileInfo.replaceJtdRows(c); } catch (e) {} }   // 【追加 0.257】属性もいまのシートに (Claude C2)
  },
  async goSheet(i: number) {
    const doc = OfficeView.doc;
    if (!doc || doc.kind !== 'sheet' || i < 0 || i >= doc.sheets.length || i === OfficeView.sheetIndex) return;
    const token = AppState.previewToken;
    const seq = OfficeView.seq;
    try {
      await OfficeView.showSheet(i, () => isPreviewStale(token) || seq !== OfficeView.seq);
    } catch (e) {
      console.error(e);
      showToast('シートを表示できませんでした: ' + e.message, 'error');
    }
    PageBar.update();
  },
  setZoom(z: number) {
    const lib = OfficeView.lib;
    if (lib) { try { lib.viewer.setScale(z); } catch (e) {} return; }
    const el = OfficeView.el, c = OfficeView.content;
    if (!c) return;
    z = Math.max(0.25, Math.min(4, z));
    // 見ている位置 (中央) を保ったまま倍率を変える
    const cx = (el.scrollLeft + el.clientWidth / 2) / (el.scrollWidth || 1);
    const cy = (el.scrollTop + el.clientHeight / 2) / (el.scrollHeight || 1);
    OfficeView.zoom = z;
    c.style.zoom = z === 1 ? '' : String(z);
    el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2;
  },
  zoomBy(f: number) {
    const lib = OfficeView.lib;
    if (lib) {
      try { lib.viewer.setScale(Math.max(0.1, Math.min(8, lib.viewer.getScale() * f))); } catch (e) {}
      return;
    }
    OfficeView.setZoom(OfficeView.zoom * f);
  },
  fit(mode: string) {
    const lib = OfficeView.lib;
    if (lib) { OfficeView.fitLib(lib.viewer, mode); return; }
    const el = OfficeView.el, c = OfficeView.content;
    if (!c) return;
    const z0 = OfficeView.zoom;
    const w = c.scrollWidth, hh = c.scrollHeight;
    if (!w || !hh) return;
    // Word は 1 枚目の用紙の大きさ、Excel は表全体の大きさに合わせる
    let fw = w, fh = hh;
    const page = c.querySelector && c.querySelector<HTMLElement>('.ofd-page');
    if (page) { fw = page.offsetWidth + 32; fh = page.offsetHeight + 32; }
    const zw = (el.clientWidth - 4) / fw, zh = (el.clientHeight - 4) / fh;
    let z = mode === 'width' ? zw : (mode === 'height' ? zh : Math.min(zw, zh));
    if (!page && mode !== 'height') z = Math.min(z, Math.max(1, z0));
    OfficeView.setZoom(z);
    if (mode !== 'width') el.scrollTop = 0;
  },
  // ライブラリの表示を合わせる。ページ全体のときは、ページの端が切れないよう少し小さくする
  // (ライブラリの fitPage はページ間の余白を含めずに合わせるため、下端がわずかに隠れる)。
  // 【変更 0.200】縦フィットを全体フィットと分けた (コードレビュー_0193・0199)。ライブラリには高さに
  // 合わせる操作が無いので、描かれている 1 枚目のページの高さを測って倍率を出す。Excel (シート) には
  // 1 ページの高さが無いので、今までどおり全体に合わせる。測れないときも全体に合わせる。
  // ※ ライブラリが描く要素の形 (ページごとの枠の中に canvas) に頼っている。@silurus/ooxml の版を
  //   上げたら、縦フィットで 1 ページの高さが表示領域に収まるかを確かめること。
  async fitLib(v: any, mode: string) {
    try {
      if (mode === 'width') { await v.fitWidth(); return; }
      if (mode === 'height' && OfficeView.lib && OfficeView.lib.kind !== 'xlsx') {
        const h = OfficeView.libPageHeight();
        const avail = OfficeView.el.clientHeight - 32;   // 上下の余白と、横のスクロールバーの分
        if (h > 0 && avail > 50) {
          await v.setScale(Math.max(0.1, Math.min(8, v.getScale() * avail / h)));
          return;
        }
      }
      await v.fitPage();
      await v.setScale(v.getScale() * 0.96);
    } catch (e) {}
  },
  // ライブラリが描いた 1 枚目のページ (canvas を持つ枠) の、画面上の高さ
  libPageHeight() {
    const c: any = Array.from(OfficeView.el.querySelectorAll('.oc-lib canvas')).find((x: any) => x.getBoundingClientRect().height > 0);
    return c && c.parentElement ? c.parentElement.getBoundingClientRect().height : 0;
  },
  // ライブラリの Excel 表示は、矢印キーなどでセルを選ぶ。そこにフォーカスが
  // あるあいだは、本体のキー操作 (←→ でファイル移動など) を横取りしない。
  ownsKeys(target: Element | null) {
    return !!(OfficeView.lib && OfficeView.lib.kind === 'xlsx' && target && target.closest && target.closest('#view-office'));
  },
  // ステータスバーに足す文字 (シート・ページの枚数)
  statusText(f: FileRec) {
    const c = OfficeView.infoCache.get(fileOf(f));
    if (!c || OfficeView.file !== f.file) return '';
    let s = '';
    if (c.kind === 'sheet' && c.sheets && c.sheets.length) {
      const sh = c.sheets[OfficeView.sheetIndex];
      s = '<span class="sb-sep">│</span><span class="sb-k">シート</span> ' + (OfficeView.sheetIndex + 1) + ' / ' + c.sheets.length +
        (sh ? ' ' + escapeHtml(sh.name) : '');
    } else if (c.kind === 'word' && c.pages) s = '<span class="sb-sep">│</span><span class="sb-k">' + (c.lib ? 'ページ' : '用紙') + '</span> ' + c.pages;
    else if (c.kind === 'slides' && c.pages) s = '<span class="sb-sep">│</span><span class="sb-k">スライド</span> ' + c.pages;
    if (c.lite) s += '<span class="sb-sep">│</span><span class="sb-k sb-warn">簡易表示</span>';
    return s;
  }
};
// 【追加 0.306】型 (中身は OfficeView_ のとおり。後から足す値はここに足す)
export type OfficeViewType = typeof OfficeView_ & {
  jtdReq: number;
  sheetReq: number;
};
export const OfficeView: OfficeViewType = OfficeView_ as OfficeViewType;
// =================================================================================================
// 【追加 0.179】テキストファイルの表示 (TextView)
//
// ・txt・csv・log などを、文字のまま (等幅の書体で) 表示する。
// ・文字コードは自動で判定する (BOM → UTF-16 の NUL の並び → JIS の ESC → UTF-8 として
//   正しいか → EUC-JP と Shift_JIS は、復号してひらがな・漢字が多く出る方)。
//   判定を誤ったときのために、右下の欄で手動でも選べる。
// ・折り返しの有無と文字の大きさ (+ − 0・ツールバー) を変えられる。この 2 つは覚えておく。
// ・CSV / TSV は、表 (Excel と同じ描き方) と文字のどちらでも見られる。
// ・拡張子からは種類が分からないファイルも、中身が文字なら文字として表示する。
// ・とても大きなファイルは先頭の 50 MB だけを表示する。
// =================================================================================================
const TextView_ = {
  KEY: 'edeliv-viewer-text-view',
  LIMIT: 50 * 1024 * 1024,
  ENCODINGS: <[string, string][]>[['utf-8', 'UTF-8'], ['shift_jis', 'Shift_JIS'], ['euc-jp', 'EUC-JP'], ['iso-2022-jp', 'JIS (ISO-2022-JP)'],
    ['utf-16le', 'UTF-16LE'], ['utf-16be', 'UTF-16BE']],
  wrap: true,
  size: 15,
  csvMode: 'table',
  mdMode: 'md',          // 【追加 0.183】Markdown は整形 (md) か文字 (text) か
  isMd: false,
  treeMode: 'tree',      // 【追加 0.390】JSON・YAML・XML は木 (tree) か文字 (text) か
  treeFmt: null as ReturnType<typeof DataTree.formatOf>,
  MD_LIMIT: 5 * 1024 * 1024,
  active: false,
  file: null as File | null,
  bytes: null as Uint8Array | null,
  enc: 'auto',
  detected: 'utf-8',
  lines: 0,
  cut: false,
  isCsv: false,
  mode: 'text',
  tableRows: 0,
  tableCut: false,
  guessed: false,
  seq: 0,
  token: 0,
  init() {
    TextView.el = pageEl('view-text');
    TextView.bar = pageEl('text-tools');
    TextView.note = pageEl('text-note');
    TextView.encSel = document.getElementById('text-enc') as HTMLSelectElement;
    TextView.wrapChk = document.getElementById('text-wrap') as HTMLInputElement;
    TextView.modeBox = pageEl('text-mode');
    TextView.mdEl = pageEl('view-md');
    try {
      const v = JSON.parse(localStorage.getItem(TextView.KEY) || '{}');
      if (typeof v.wrap === 'boolean') TextView.wrap = v.wrap;
      if (typeof v.size === 'number' && v.size >= 8 && v.size <= 48) TextView.size = v.size;
      if (v.csvMode === 'text' || v.csvMode === 'table') TextView.csvMode = v.csvMode;
      if (v.mdMode === 'text' || v.mdMode === 'md') TextView.mdMode = v.mdMode;
      if (v.treeMode === 'text' || v.treeMode === 'tree') TextView.treeMode = v.treeMode;
    } catch (e) {}
    TextView.wrapChk.checked = TextView.wrap;
    TextView.wrapChk.addEventListener('change', () => { TextView.wrap = TextView.wrapChk.checked; TextView.save(); TextView.applyStyle(); });
    TextView.encSel.addEventListener('change', () => {
      TextView.enc = TextView.encSel.value;
      TextView.render();
    });
    pageEl('text-mode-table').addEventListener('click', () => TextView.setMode(TextView.isMd ? 'md' : (TextView.treeFmt ? 'tree' : 'table')));
    pageEl('text-mode-text').addEventListener('click', () => TextView.setMode('text'));
    TextView.applyStyle();
  },
  save() {
    try { localStorage.setItem(TextView.KEY, JSON.stringify({ wrap: TextView.wrap, size: TextView.size, csvMode: TextView.csvMode, mdMode: TextView.mdMode, treeMode: TextView.treeMode })); } catch (e) {}
  },
  applyStyle() {
    const el = TextView.el;
    el.style.fontSize = TextView.size + 'px';
    el.classList.toggle('tv-nowrap', !TextView.wrap);
    if (TextView.mdEl) TextView.mdEl.style.fontSize = TextView.size + 'px';
  },
  dispose() {
    ++TextView.seq;
    TextView.active = false;
    TextView.file = null;
    TextView.bytes = null;
    TextView.guessed = false;
    if (TextView.bar) TextView.bar.hidden = true;
    if (TextView.el) TextView.el.textContent = '';
    if (TextView.mdEl) TextView.mdEl.textContent = '';
    DataTree.dispose();     // 【追加 0.390】
  },
  // 文字コードを判定する (先頭 4 MB で見る)
  detect(u8: Uint8Array) {
    if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return 'utf-8';
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return 'utf-16le';
    if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return 'utf-16be';
    let s = u8.subarray(0, Math.min(u8.length, 4 * 1024 * 1024));
    // 途中で切った分の文字の欠けで誤判定しないよう、最後の改行までで見る
    if (s.length < u8.length) { const k = s.lastIndexOf(0x0A); if (k > 0) s = s.subarray(0, k + 1); }
    // BOM の無い UTF-16。文字のファイルに 0 のバイトは普通は無いので、0 がある程度あって
    // 偶数番目か奇数番目のどちらかに偏っていれば UTF-16 とみる (半角の文字は上のバイトが 0。
    // 日本語が多いと 0 は少ないが、偏りは残る)。念のため UTF-16 として読めるかも確かめる。
    let zEven = 0, zOdd = 0;
    const m = Math.min(s.length, 8192) & ~1;
    for (let i = 0; i < m; i++) if (s[i] === 0) { if (i & 1) zOdd++; else zEven++; }
    if (m >= 16 && zEven + zOdd >= m * 0.02) {
      const be = zEven > zOdd * 4, le = zOdd > zEven * 4;
      const okU = (enc: string) => { try { new TextDecoder(enc, { fatal: true }).decode(s.subarray(0, m)); return true; } catch (e) { return false; } };
      if (le && okU('utf-16le')) return 'utf-16le';
      if (be && okU('utf-16be')) return 'utf-16be';
    }
    let high = false, esc = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] >= 0x80) { high = true; break; }
      if (s[i] === 0x1B && s[i + 1] === 0x24 && (s[i + 2] === 0x42 || s[i + 2] === 0x40)) esc = true;
    }
    if (!high) return esc ? 'iso-2022-jp' : 'utf-8';
    const ok = (enc: string) => { try { return new TextDecoder(enc, { fatal: true }).decode(s); } catch (e) { return null; } };
    if (ok('utf-8') !== null) return 'utf-8';
    const sj = ok('shift_jis'), eu = ok('euc-jp');
    if (sj !== null && eu === null) return 'shift_jis';
    if (eu !== null && sj === null) return 'euc-jp';
    if (sj !== null && eu !== null) {
      const score = (t: string) => { let n = 0; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if ((c >= 0x3041 && c <= 0x30FF) || (c >= 0x4E00 && c <= 0x9FFF)) n++; } return n; };
      return score(eu) > score(sj) ? 'euc-jp' : 'shift_jis';
    }
    return 'shift_jis';   // どれでも読み切れないときは、電子納品の既定の Shift_JIS
  },
  // 中身が文字かどうか (拡張子の分からないファイル用。先頭 64 KB で見る)
  looksText(u8: Uint8Array) {
    if (!u8.length) return false;
    if ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF)) return true;
    let ctl = 0;
    for (let i = 0; i < u8.length; i++) {
      const b = u8[i];
      if (b === 0) return false;
      if (b < 0x20 && b !== 0x09 && b !== 0x0A && b !== 0x0D && b !== 0x0C && b !== 0x1A && b !== 0x1B) ctl++;
    }
    if (ctl > u8.length * 0.005) return false;
    const enc = TextView.detect(u8);
    let t = u8;
    const k = t.lastIndexOf(0x0A);
    if (k > 0 && t.length >= 65536) t = t.subarray(0, k + 1);
    try { new TextDecoder(enc, { fatal: true }).decode(t); return true; } catch (e) { return false; }
  },
  async tryGuess(fileData: FileRec, token: number) {
    const f = fileData.file;
    if (!f || !f.size) return false;
    const head = new Uint8Array(await f.slice(0, 65536).arrayBuffer());
    if (isPreviewStale(token) || !TextView.looksText(head)) return false;
    await TextView.load(fileData, token, { guessed: true });
    return true;
  },
  async load(fileData: FileRec, token: number, opts?: { guessed?: boolean }) {
    TextView.dispose();
    const seq = TextView.seq;
    const f = fileOf(fileData);
    TextView.cut = f.size > TextView.LIMIT;
    const u8 = new Uint8Array(await (TextView.cut ? f.slice(0, TextView.LIMIT) : f).arrayBuffer());
    if (isPreviewStale(token) || seq !== TextView.seq) return;
    TextView.active = true;
    TextView.file = f;
    TextView.bytes = u8;
    TextView.token = token;
    TextView.guessed = !!(opts && opts.guessed);
    TextView.detected = TextView.detect(u8);
    TextView.enc = 'auto';
    const ext = (fileData.name.split('.').pop() || '').toLowerCase();
    TextView.isCsv = ['csv', 'tsv', 'tab'].includes(ext);
    TextView.delimiter = ext === 'csv' ? ',' : (ext === 'tsv' || ext === 'tab' ? '\t' : null);
    TextView.isMd = ['md', 'markdown'].includes(ext);   // 【追加 0.183】
    TextView.treeFmt = DataTree.formatOf(ext);          // 【追加 0.390】JSON・YAML・XML は木の形で見る
    TextView.mode = TextView.isCsv ? TextView.csvMode : (TextView.isMd ? TextView.mdMode : (TextView.treeFmt ? TextView.treeMode : 'text'));
    const richBtn = pageEl('text-mode-table');
    const what = TextView.isMd ? 'Markdown' : (TextView.treeFmt ? DataTree.formatName(ext) : 'CSV');
    richBtn.textContent = TextView.isMd || TextView.treeFmt ? '整形' : '表';
    richBtn.title = TextView.isMd ? 'Markdown を整形して見る' : (TextView.treeFmt ? what + ' を木の形で見る' : 'CSV を表で見る');
    pageEl('text-mode-text').title = what + ' を文字のまま見る';
    TextView.mdEl.setAttribute('aria-label', TextView.treeFmt ? what + ' の木の表示領域' : 'Markdown の表示領域');
    // 文字コードの欄 (自動の行に判定結果を出す)
    const name = (e: string) => (TextView.ENCODINGS.find(x => x[0] === e) || [e, e])[1];
    TextView.encSel.textContent = '';
    const add = (v: string, label: string) => { const o = document.createElement('option'); o.value = v; o.textContent = label; TextView.encSel.appendChild(o); };
    add('auto', '自動 (' + name(TextView.detected) + ')');
    for (const [v, label] of TextView.ENCODINGS) add(v, label);
    TextView.encSel.value = 'auto';
    TextView.modeBox.hidden = !(TextView.isCsv || TextView.isMd || TextView.treeFmt);
    TextView.bar.hidden = false;
    await TextView.render();
  },
  encoding() { return TextView.enc === 'auto' ? TextView.detected : TextView.enc; },
  decode() {
    let dec;
    try { dec = new TextDecoder(TextView.encoding()); } catch (e) { dec = new TextDecoder('shift_jis'); }
    return dec.decode(TextView.bytes || new Uint8Array(0));
  },
  async render() {
    if (!TextView.active || !TextView.bytes) return;
    const seq = TextView.seq, token = TextView.token;
    const text = TextView.decode();
    let n = 1;
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
    if (text.endsWith('\n')) n--;
    TextView.lines = text.length ? n : 0;
    const notes: string[] = [];
    if (TextView.guessed) notes.push('拡張子からは種類が分からないため、中身を文字として表示しています');
    if (TextView.cut) notes.push('大きなファイルのため、先頭の 50 MB だけを表示しています');
    const office = pageEl('view-office');
    const mdEl = TextView.mdEl;
    let mode = TextView.mode;
    if (mode === 'md' && text.length > TextView.MD_LIMIT) {
      notes.push('大きな Markdown のため、整形せずに文字のまま表示しています');
      mode = 'text';
    }
    // 【追加 0.390】JSON・YAML・XML の木。読み取れなければ理由を出して文字のまま
    let tree = null;
    const fmt = TextView.treeFmt;
    if (mode === 'tree' && fmt) {
      if (TextView.cut || text.length > DataTree.LIMIT[fmt]) {
        notes.push('大きなファイルのため、木にせず文字のまま表示しています');
        mode = 'text';
      } else {
        try { tree = DataTree.parse(text, fmt); } catch (e) {
          notes.push('読み取れないため、文字のまま表示しています (' + ((e as Error).message || e) + ')');
          mode = 'text';
        }
      }
    }
    // 【追加 0.407】木を作れなかったときも、読み取れないときと同じく文字のまま出す (0.406 までは show を囲んでいなかった)
    if (mode === 'tree' && tree) {
      try { DataTree.show(mdEl, tree, TextView.file ? TextView.file.name : ''); } catch (e) {
        console.warn('木の表示:', e);
        notes.push('木にできなかったため、文字のまま表示しています (' + ((e as Error).message || e) + ')');
        mode = 'text';
        tree = null;
      }
    }
    if (mode !== 'md' && mode !== 'tree') { mdEl.style.display = 'none'; mdEl.textContent = ''; DataTree.dispose(); }
    if (mode === 'tree' && tree) {
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.style.display = 'block';
      mdEl.scrollTop = 0;
    } else if (mode === 'md') {     // 【追加 0.183】Markdown の整形表示
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      const body = document.createElement('div');
      body.className = 'md-body';
      // 【追加 0.185】万一整形に失敗しても、真っ白にせず文字のまま出す
      let html;
      try { html = MdRender.render(text); } catch (e) {
        console.warn('Markdown の整形:', e);
        notes.push('整形できなかったため、文字のまま表示しています');
        html = '<pre class="md-code"><code>' + MdRender.esc(text) + '</code></pre>';
      }
      body.innerHTML = html;
      // 【追加 0.189】脚注の行き来 (#fn-…・#fnref-…) は、アドレスを変えずに表示の中で移動する
      body.addEventListener('click', (ev) => {
        const a = (ev.target as HTMLElement).closest && (ev.target as HTMLElement).closest('a[href^="#"]');
        if (!a) return;
        ev.preventDefault();
        const to = body.querySelector('[id="' + CSS.escape((a.getAttribute('href') || '').slice(1)) + '"]');
        if (to) to.scrollIntoView({ block: 'center' });
      });
      mdEl.textContent = '';
      mdEl.appendChild(body);
      mdEl.style.display = 'block';
      mdEl.scrollTop = 0;
    } else if (mode === 'table') {
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      const doc = OfficeCore.textTable(text, { delimiter: TextView.delimiter, name: TextView.file ? TextView.file.name : 'CSV' });
      TextView.tableRows = doc.rowCount ?? 0;
      TextView.tableCut = !!doc.cut;
      if (doc.cut) notes.push('行が多いため、表では先頭の ' + (doc.rowCount ?? 0).toLocaleString() + ' 行を表示しています');
      await OfficeView.showTable(doc, () => isPreviewStale(token) || seq !== TextView.seq);
    } else {
      OfficeView.dispose();
      office.style.display = 'none';
      // 【追加 0.390】1 行に詰めた JSON は、文字の表示でも字下げして整える
      const pretty = fmt === 'json' && text.length > 200 && TextView.lines <= 2 ? DataTree.pretty(text, fmt) : null;
      if (pretty) notes.push('1 行に詰めた JSON のため、字下げして表示しています');
      TextView.fill(pretty || text);
      TextView.el.style.display = 'block';
      TextView.el.scrollTop = 0;
    }
    if (isPreviewStale(token) || seq !== TextView.seq) return;
    TextView.note.textContent = notes.join('。');
    TextView.note.hidden = !notes.length;
    pageEl('text-mode-table').setAttribute('aria-pressed', String(TextView.mode !== 'text'));
    pageEl('text-mode-text').setAttribute('aria-pressed', String(TextView.mode === 'text'));
    TextView.wrapChk.disabled = mode !== 'text';
    try { updateNavState(); } catch (e) {}
  },
  // 大きな文字列は 2,000 行ずつの塊に分け、画面の外の塊は描かない (content-visibility)。
  // 1 つの塊のままだと、数 MB のログで全体の折り返し計算に十数秒かかっていた。
  // 塊に分けても、文字の選択・コピー・ページ内検索 (Ctrl+F) はそのまま使える。
  fill(text: string) {
    const el = TextView.el;
    el.textContent = '';
    if (text.length <= 256 * 1024) { el.textContent = text; return; }
    const frag = document.createDocumentFragment();
    const lh = TextView.size * 1.5;
    for (let start = 0; start < text.length;) {
      let end = start, n = 0;
      while (n < 2000) {
        const k = text.indexOf('\n', end);
        if (k < 0) { end = text.length; n++; break; }
        end = k + 1;
        n++;
      }
      const d = document.createElement('div');
      d.className = 'tv-chunk';
      d.textContent = text.slice(start, end);
      d.style.containIntrinsicSize = 'auto ' + Math.ceil(n * lh) + 'px';
      frag.appendChild(d);
      start = end;
    }
    el.appendChild(frag);
  },
  setMode(m: string) {
    if (!TextView.active || TextView.mode === m) return;
    TextView.mode = m;
    if (TextView.isCsv) { TextView.csvMode = m; TextView.save(); }
    if (TextView.isMd) { TextView.mdMode = m; TextView.save(); }
    if (TextView.treeFmt) { TextView.treeMode = m; TextView.save(); }
    TextView.render();
  },
  zoomBy(f: number) {
    if (TextView.mode === 'table') { OfficeView.zoomBy(f); return; }
    const s = Math.round(TextView.size * f);
    TextView.size = Math.max(8, Math.min(48, s === TextView.size ? TextView.size + (f > 1 ? 1 : -1) : s));
    TextView.save();
    TextView.applyStyle();
  },
  actual() {
    if (TextView.mode === 'table') { OfficeView.setZoom(1); return; }
    TextView.size = 15;
    TextView.save();
    TextView.applyStyle();
  },
  fit(mode: string) {
    if (TextView.mode === 'table') OfficeView.fit(mode);
  },
  // ステータスバーに足す文字 (文字コード・行数)
  statusText(f: FileRec) {
    if (!TextView.active || TextView.file !== f.file) return '';
    const name = (TextView.ENCODINGS.find(x => x[0] === TextView.encoding()) || ['', TextView.encoding()])[1];
    let s = '<span class="sb-sep">│</span><span class="sb-k">文字コード</span> ' + escapeHtml(name) + (TextView.enc === 'auto' ? '' : ' (手動)') +
      '<span class="sb-sep">│</span><span class="sb-k">行</span> ' + TextView.lines.toLocaleString();
    if (TextView.cut) s += '<span class="sb-sep">│</span><span class="sb-k sb-warn">先頭 50 MB のみ</span>';
    return s;
  }
};
// 【追加 0.306】型 (中身は TextView_ のとおり。後から足す値はここに足す)
export type TextViewType = typeof TextView_ & {
  bar: HTMLElement;
  delimiter: string | null;
  el: HTMLElement;
  encSel: HTMLSelectElement;
  mdEl: HTMLElement;
  modeBox: HTMLElement;
  note: HTMLElement;
  wrapChk: HTMLInputElement;
};
export const TextView: TextViewType = TextView_ as TextViewType;
// シートを PageBar (下端のページ送りの帯) で切り替える (内蔵の表示のとき)
export const OfficeSheetSource = {
  count: () => (OfficeView.doc && OfficeView.doc.kind === 'sheet') ? OfficeView.doc.sheets.length : 0,
  index: () => OfficeView.sheetIndex,
  label: (i: number) => {
    const s = OfficeView.doc.sheets[i];
    return (i + 1) + '. ' + s.name + (s.state !== 'visible' ? ' (非表示)' : '') + (s.kind === 'chart' ? ' (グラフ)' : '');
  },
  go: (i: number) => OfficeView.goSheet(i)
};
// 【追加 0.253】一太郎のシート (下端の帯の供給側)
export const JtdSheetSource = {
  count: () => (OfficeView.doc && OfficeView.doc.format === 'jtd' && OfficeView.doc.sheets) ? OfficeView.doc.sheets.length : 0,
  index: () => OfficeView.doc ? OfficeView.doc.current : 0,
  label: (i: number) => (i + 1) + '. ' + OfficeView.doc.sheets[i].name + (i === OfficeView.doc.active ? ' (開いたときのシート)' : ''),
  go: (i: number) => OfficeView.goJtdSheet(i)
};
export const PreviewStrategies: Record<string, PreviewStrategy> = {
  image: async (fileData, viewImageEl, token) => {
    const ext = (fileData.name.split('.').pop() || '').toLowerCase();
    if (ext === 'tif' || ext === 'tiff') {
      // 【新規 v0.89】マルチページTIFF対応。
      // 設計方針: TIFFは「図面のラスタ版」として使われることが多いため、
      // PDFのような連続スクロール表示にはせず、1ページ=1枚の図面として扱う。
      // ホイールは拡大縮小のまま、ページ送りは下部のページャで行う。
      await TiffPager.load(fileData, 0, viewImageEl, token);
    } else {
      // 【変更 0.279】拡張子が .svg でも中身が gzip なら、.svgz と同じく Svgz で展開して出す (展開後 200 MB まで)。
      // 0.278 までは SvgLayers.load が上限なしで展開していた (コードレビュー_0277 の R3)
      if (Svgz.isName(fileData.name) || (SvgLayers.isSvgFile(fileData) && await Svgz.sniffGzip(fileOf(fileData)))) {
        // 【追加 0.250】SVGZ は展開した SVG を出す。開けなければ理由を出す
        let svg;
        try { svg = await Svgz.toSvg(fileOf(fileData)); }
        catch (e) {
          if (!isPreviewStale(token)) showUnsupported('この SVGZ ファイルを表示できません。' + (e && e.message ? e.message : ''));
          return;
        }
        if (isPreviewStale(token)) return;
        const old = AppState.previewUrl;
        AppState.previewUrl = createTrackedObjectURL(svg);
        if (old) revokePreviewUrl(old);
      }
      // 【追加 0.280】先頭の 2 バイトを読む間に別のファイルへ移っていたら、何もしない (コードレビュー_0279 の C1)。
      // 0.279 は、移った先のファイルの URL (文字・図面などでは null) を <img> に入れて、壊れた画像の枠を残していた
      if (isPreviewStale(token)) return;
      viewImageEl.src = AppState.previewUrl || '';
      viewImageEl.style.display = 'block';
      // 【追加 0.195】レイヤー化工事写真 (SVG) なら、レイヤを切り替えられるようにする
      if (SvgLayers.isSvgFile(fileData)) await SvgLayers.load(fileData, viewImageEl, token);
    }
  },
  doc: async (fileData, viewImageEl, token) => {
    if (PdfDisplay.isPdf(fileData)) {
      if (PdfDisplay.activeMode === 'pdfjs') {
        await PdfPane.load(fileData, token);
        return;
      }
      if (!PdfDisplay.nativeAvailable()) {
        if (!PdfDisplay.fallback('pdfjs', token, 'この端末では標準PDF表示が無効です。')) {
          showUnsupported('このPDFは表示できませんでした。標準PDF表示が無効で、PDFiumでの表示にも失敗しました。');
        }
        return;
      }
    }
    const viewDocEl = document.getElementById('view-doc') as HTMLIFrameElement;
    viewDocEl.src = AppState.previewUrl || '';
    viewDocEl.style.display = 'block';
    pageEl('view-native').style.display = 'flex';
    if (PdfDisplay.isPdf(fileData)) NativePdf.watch(token);
  },
  folder: async (fileData) => {
    let folderHtml = buildGalleryHtmlForFolder(fileData.id);
    // 【v0.98】XML の構造ダンプ(dashboardHtml)をやめ、管理項目一覧表を出す。
    folderHtml += buildRecordTableHtml(fileData.id);
    // 【修正 0.107】innerHTML を差し替える前に、今出ているサムネイルの
    // 画素バッファを明示的に捨てる。DOM から外すだけでは回収が GC 任せに
    // なり、スーパーサンプリングで 1 枚あたり最大 2.4MB あるため、
    // フォルダを渡り歩くと解放されない画素バッファが積み上がる
    // (実測: 12 枚で 3.8MB が離脱したまま残っていた)。
    releaseGalleryCanvases();
    pageEl('folder-attr-container').innerHTML = folderHtml;
    pageEl('view-folder').style.display = 'flex';
    document.querySelectorAll('#gallery-container [data-file-index]').forEach(el => {
      thumbObserver.observe(el);
    });
    // 【追加 0.246】一覧の「印刷…」は、ツールバーの印刷と同じパネルを開く
    const rtp = document.querySelector('#folder-attr-container .rt-print');
    if (rtp) rtp.addEventListener('click', (e) => { e.stopPropagation(); PrintUI.open(); });
    // 【v0.98】表の行をクリックしたらそのファイルを開く
    document.querySelectorAll('.record-table tbody tr[data-preview-index]').forEach((tr: any) => {
      tr.addEventListener('click', () => {
        const i = parseInt(tr.dataset.previewIndex, 10);
        if (!Number.isNaN(i)) showPreview(i);
      });
    });
  },
  // 【変更 0.179】文字コードの切り替え・折り返し・CSV の表などは TextView が受け持つ
  text: async (fileData, viewImageEl, token) => {
    await TextView.load(fileData, token);
  },
  cad: async (fileData, viewImageEl, token) => {
    const canvas = document.getElementById('view-cad-drawing') as HTMLCanvasElement;
    canvas.style.display = 'block';
    // 【変更 0.110】自分が作った Renderer をローカルに持つ。
    // 以降は window.currentCadRenderer を読み直さない。読み直すと、
    // 解析を待っている間に別の図面へ切り替わっていた場合に、
    // 「新しい図面の Renderer に古い図面を描く」ことになる。
    const renderer: any = new CadRenderer(canvas, false);
    window.currentCadRenderer = renderer;
    try {
      const doc: any = await parseCadInWorker(fileOf(fileData), 30000, 'preview');
      // 【追加 0.110 / 整理 0.111】解析中に別の図面へ移られていたら捨てる。
      //
      // 0.110 は「window.currentCadRenderer が自分でなければ destroy」と
      // 条件を付けていた。既に showPreview 側が destroy 済みの場合に
      // 二重呼び出しを避けたかったのだが、実際にはこの条件は
      // ほぼ常に真になる (showPreview は自分を destroy して null か
      // 次の Renderer に差し替えてから token を進めるため) ので、
      // 避けたかった二重呼び出しをむしろ必ず起こしていた。
      // destroy() を冪等にしたので、条件を外して常に呼ぶ。
      // 「stale なら自分の Renderer は必ず捨てる」と読めるようにする。
      if (isPreviewStale(token)) {
        // 万一グローバルがまだ自分を指していたら、破棄した Renderer への
        // 参照を残さない (ツールバーやレイヤパネルが触りにいくため)。
        if (window.currentCadRenderer === renderer) window.currentCadRenderer = null;
        renderer.destroy();
        return;
      }
      renderer.render(doc);
      renderer.setTheme(ViewTheme.current);
      // 【追加 0.104】ステータスバーの「要素」数はここで初めて確定する。
      renderer.fileData = fileData;
      try { StatusBar.update(); } catch (e) {
        console.debug('StatusBar 更新に失敗', e);
      }
      LayerPanel.render();
      // 【追加 0.132】シートが 2 枚以上あるならページ送りの帯を出す。
      // TIFF のページ送りと同じ帯・同じ操作 (|◀ ◀ ドロップダウン ▶ ▶| と
      // PageUp/PageDown) をそのまま使う。
      if (renderer.sheetCount() > 1) PageBar.attach(CadSheetSource);
      // 【追加 0.131】解析には成功したのに描くものが 1 つも無い場合、
      // 0.130 まではキャンバスが背景色のまま何も出ず、利用者からは
      // 「開いたのに真っ白」としか見えなかった (ステータスバーに
      // 「図形 0」と小さく出るだけ)。エラーとして扱うのは行き過ぎなので
      // (中身が空の図面や、3D 主体で 2D 要素を持たない図面は実在する)、
      // 警告色のトーストで理由の見当だけ伝える。
      if (renderer.drawableCount() === 0) {
        const w = (doc && doc.parseWarn) ? doc.parseWarn.count : 0;
        showToast('この図面には表示できる図形がありませんでした。' +
          (w > 0 ? '解析中に ' + w.toLocaleString() + ' 件を読み飛ばしています。' : '') +
          '3D 主体の図面など、本ビューワが対応していない要素だけで' +
          '構成されている可能性があります。', 'warning');
      }
    } catch (e) {
      // 切り替え済みなら、古い図面の失敗で新しい表示を邪魔しない
      if (isPreviewStale(token)) return;
      console.error(e);
      showToast('CADファイルの読み込みまたは描画に失敗しました: ' + e.message, 'error');
    }
  },
  // 【追加 0.178】Excel・Word
  office: async (fileData, viewImageEl, token) => {
    await OfficeView.load(fileData, token);
  },
  unsupported: async (fileData, viewImageEl, token) => {
    // 【追加 0.179】拡張子からは種類が分からなくても、中身が文字なら文字として出す
    if (fileData.file && await TextView.tryGuess(fileData, token)) return;
    if (isPreviewStale(token)) return;
    showUnsupported();
  }
};
