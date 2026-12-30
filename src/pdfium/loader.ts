// 【変更 0.302】PDF の描画の起動役は、HTML の中のクラシックなスクリプトから、本体の入口が読むモジュールにした。中身 (window に窓口を作る即時実行関数) は変えていない。
import { bundled, bundledBlobUrl, startBundledWorker } from '../common/wasm/bundled-code';   // 【追加 0.566】
import { PDFIUM_IDLE_BYTES, PDF_ATTACH_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { whenParsed } from '../common/dom-parsed';
import { unpackGzipBase64 } from '../common/wasm/base64';   // 【追加 0.1241】
// =================================================================================================
// 【追加 0.186】PDF の描画を PDFium (Chrome・Edge の PDF 表示と同じ描画エンジン) に替えた
//
// 0.183 まで同梱していた pdf.js 3.11.174 (本体・ワーカー・CMap) と、同梱分が使えないときに
// CDN から pdf.js を取りに行く予備の経路は外した。PDFium は WebAssembly にした
// @embedpdf/engine-runtime-wasm32 3.10.0 (Apache-2.0。【変更 0.1130】0.1129 までは @embedpdf/pdfium 2.15.1、MIT) を、この HTML の id="qd-pdfium-pack" に埋め込んである。
//   ・PDFium は専用の Worker 1 本で動かす (画面が固まらないように)。最初に PDF を描くときに
//     埋め込みを展開して起こし、以後は使い回す。止まったら次の要求で起こし直す。
//   ・書体を埋め込んでいない日本語 (MS 明朝・MS ゴシックの指定だけ、など) は、同梱の
//     BIZ UDゴシック (Shift_JIS / CP932 の文字だけに絞ったもの。【変更 0.1129】0.1128 までは Noto Sans JP) で描く。0.191 までは明朝もゴシックで出ていたが、
//     0.192 から明朝は同じく絞った BIZ UD明朝で描く (【変更 0.1126】0.1125 までは Noto Serif JP。tools/jpfont-pack.py)。
//   ・呼び出し側 (PdfPane・サムネイル・PDF 情報) は pdf.js の使い方のまま書かれているので、
//     ここで pdf.js と同じ形の窓口 (window.pdfjsLib・ensurePdfJs・createPdfWorker) を用意する。
//     pdf.js と同じ形なのは getDocument / numPages / getPage / getViewport / render / getMetadata /
//     destroy と、パスワードを尋ねる onPassword。ほかに PDFium だけの窓口 (renderRegion、名前が Qd で終わる
//     しおり・添付・文字など) を持つ。
//
// 【追加 0.187】ネットに繋がっているときだけ、足りない日本語の書体を取ってくる
//   同梱の書体は「ゴシック・標準の太さ」(Noto Sans JP、0.1129 から BIZ UDゴシック) と、0.192 からの「明朝・標準の太さ」(Noto Serif JP、0.1126 から BIZ UD明朝)。
//   太字は、その PDF が求めたとき (Worker から needFont が届いたとき) に、版を固定した jsDelivr の
//   URL から取ってくる。
//   ・取ってきた書体は integrity (SHA-384) で中身を確かめる。合わなければ使わない。
//   ・取れたら、開いている PDF を Worker の中で開き直し、'qd-pdfium-fonts' を知らせる
//     (PdfPane が表示中のページを描き直す)。それまでは同梱のゴシックで出ている。
//   ・繋がっていない・取れないときは何もしない (0.186 と同じ表示)。失敗した種類は、この画面を
//     開いている間は取りに行き直さない。一度取れた書体はブラウザのキャッシュに残る。
//   ・取りに行く先は CSP の connect-src で https://cdn.jsdelivr.net だけ許している。
//     PDF の中身や名前は送らない (送るのは書体のファイルの要求だけ)。
// =================================================================================================
// 【追加 0.329】型。Worker に頼んだこと 1 件 (送り直せるよう、中身 args と PDF の目印 key も控える)
interface PdfReq {
  resolve: (v: any) => void; reject: (e: any) => void; cmd: string; args: Record<string, any> | null; key: string | null;
  box?: { id: number };   // 【追加 0.3541】今の送り番号 (起こし直しで送り直すと変わる。取り消しはこの番号へ送る)
}
/* 埋め込みから取り出した PDFium の部品 */
interface PdfiumParts { script: string; wasm: Uint8Array; font: Uint8Array | null; serif: Uint8Array | null; }
(() => {
  'use strict';
  let worker: Worker | null = null, ready: Promise<number> | null = null, generation = 0, seq = 0, parts: PdfiumParts | null = null;
  const pending = new Map<number, PdfReq>();
  const liveDocs = new Set<PdfiumDocument>();   // 開いている PdfiumDocument (書体が届いたら開き直す)
  // 【追加 0.200】Worker が固まったときの見張り (コードレビュー_0193・0199 の 1)
  //   Worker は仕事を 1 件ずつ順に処理する。PDFium の描画は同期処理なので、重い・壊れた PDF で
  //   止まると、後から送る cancel・close も、次の PDF・サムネイル・PDF 情報もその後ろで待ち続け、
  //   ページを読み込み直すまで PDF が一切出なくなっていた (Worker のエラーも起きないため reset()
  //   に届かない)。
  //   ・要求が残っているのに、Worker から最後に返事が来てから HANG_MS 何も来なければ、固まったと
  //     みなして Worker を止め、新しい Worker を起こす。要求ごとの時計にしないのは、重いが
  //     進んでいる描画の後ろに並んでいるだけの要求を時間切れにしないため。
  //   ・そのとき Worker が処理していたのは一番古い要求。その PDF には「止まった」印 (hungKeys) を
  //     付け、以後 PDFium では開かない (サムネイルを作るたびに固まらないように)。
  //   ・ほかの開いている PDF は新しい Worker で開き直し、並んでいた要求は送り直す。
  const HANG_MS = 35000, INIT_HANG_MS = 90000;
  let lastHeard = 0, watchTimer: ReturnType<typeof setInterval> | null = null;
  // 【追加 0.212】手が空いた Worker の作り直し (コードレビュー_0209 の M5)
  //   WASM のメモリーは伸びるだけで縮まないので、大きな PDF を一度開くと、閉じた後もその大きさ
  //   (108 MB の PDF で 448 MB) のまま残っていた。開いている文書も頼みごとも無いまま IDLE_MS 経ち、
  //   WASM のメモリーが IDLE_BYTES を超えていれば、Worker を止める。次に PDF を開くとき起こし直す。
  const IDLE_MS = 30000, IDLE_BYTES = PDFIUM_IDLE_BYTES;
  let lastUse = 0, idleTimer: ReturnType<typeof setTimeout> | null = null, opening = 0;
  function touch() {   // 使った時刻を控え、休ませるかを見るタイマーが無ければ掛ける
    lastUse = Date.now();
    if (!idleTimer) idleTimer = setTimeout(idleCheck, IDLE_MS);
  }
  function isIdle() { return !!worker && pending.size === 0 && liveDocs.size === 0 && opening === 0; }   // Worker は動いているが、返事待ちも開いている文書も無いか
  async function idleCheck() {   // しばらく使っておらず WASM のメモリーが大きければ、Worker を止める
    idleTimer = null;
    if (!isIdle()) return;   // 文書を閉じたとき・頼みごとが済んだときに、また見る
    const wait = lastUse + IDLE_MS - Date.now();
    if (wait > 0) { idleTimer = setTimeout(idleCheck, wait); return; }
    const gen = generation;
    let bytes = 0;
    try { bytes = (await call('mem', {})).bytes || 0; } catch { return; }   // 【変更 0.1564】as any を外した
    if (gen !== generation || !isIdle() || Date.now() - lastUse < IDLE_MS) return;
    if (bytes > IDLE_BYTES) reset(new Error('PDF の描画エンジンを休ませました。'));
  }
  // 【変更 0.203】止まった PDF の見分け方 (コードレビュー_0200 の 2)。0.202 までは大きさと先頭・末尾 64 KB
  //   だけの目印で断っていたので、同じ様式で中ほどだけ違う別の PDF まで PDFium で開けなくなった。
  //   部分の目印 (pdfKey) は候補を絞るためだけに使い、一致したときだけ中身全体の目印 (fullKey) を
  //   計算して確かめる。止まった PDF が無いあいだは、全体の目印は計算しない (普段の速さは変わらない)。
  const hungKeys = new Map<string, Set<string>>();   // 部分の目印 → 止まった PDF の全体の目印の集まり
  const docKeys = new Map<number, { key: string; data: ArrayBuffer | null }>();    // 今の Worker での文書番号 → { key, data } (閉じた文書の分も残す。止まった要求の持ち主を探すため)
  const fullKeyCache = new WeakMap<ArrayBuffer, string>();
  // 中身全体の目印。32 ビットのハッシュ 2 つ (FNV-1a と、別の掛け数のもの) を合わせて 64 ビットにする。
  function fullKey(buf: ArrayBuffer) {
    const hit = fullKeyCache.get(buf);
    if (hit !== undefined) return hit;
    const u8 = new Uint8Array(buf);
    let a = 0x811c9dc5, b = 0x9747b28c;
    for (let i = 0; i < u8.length; i++) {
      a = Math.imul(a ^ u8[i], 0x01000193);
      b = Math.imul(b ^ u8[i], 0x5bd1e995); b ^= b >>> 15;
    }
    const k = (a >>> 0).toString(16) + '-' + (b >>> 0).toString(16);
    fullKeyCache.set(buf, k);
    return k;
  }
  function markHung(key: string | null, data: ArrayBuffer | null) {   // 止まった PDF として控える (部分の目印 key の下に、中身全体の目印を足す)
    if (!key || !data) return;
    let set = hungKeys.get(key);
    if (!set) hungKeys.set(key, set = new Set());
    set.add(fullKey(data));
  }
  function isHung(key: string | null, data: ArrayBuffer | null) {   // 前に止まった PDF と同じ中身か (部分の目印が合うときだけ、中身全体の目印で確かめる)
    const set = key && hungKeys.get(key);
    return !!(set && data && set.has(fullKey(data)));
  }
  function pdfKey(buf: ArrayBuffer) {   // 部分の目印 (大きさと、先頭・末尾 64 KB の FNV-1a)
    const u8 = new Uint8Array(buf);
    let h = 0x811c9dc5;
    const mix = (a: number, b: number) => { for (let i = a; i < b; i++) { h ^= u8[i]; h = Math.imul(h, 0x01000193) >>> 0; } };   // a 〜 b のバイトをハッシュ (FNV-1a) に混ぜる
    mix(0, Math.min(u8.length, 65536));
    mix(Math.max(65536, u8.length - 65536), u8.length);
    return u8.length + ':' + h.toString(16);
  }
  function hungError(message?: string) {   // 描画が止まって中断したときの誤り (name は PdfEngineHung)
    const e = new Error(message || 'PDF の描画が' + (HANG_MS / 1000) + '秒以上止まったので中断し、描画エンジンを起動し直しました。');
    e.name = 'PdfEngineHung';
    return e;
  }
  function watch() {   // 返事待ちがある間、2 秒ごとに見て、返事が長く途絶えていたら止まったとみなす (hang)
    if (watchTimer) return;
    watchTimer = setInterval(() => {
      if (!worker || pending.size === 0) { clearInterval(watchTimer); watchTimer = null; return; }
      const first = pending.values().next().value;
      if (Date.now() - lastHeard < (first && first.cmd === 'init' ? INIT_HANG_MS : HANG_MS)) return;
      hang();
    }, 2000);
  }
  /* 【追加 0.2011】返事を 1 件受け取れなかった (messageerror)。いちばん古い頼みごとを失敗にする */
  function lostReply() {
    lastHeard = Date.now();
    const id: number | undefined = pending.keys().next().value;
    if (id === undefined) return;
    const q = pending.get(id)!;
    pending.delete(id);
    q.reject(new Error('PDF の描画の結果を受け取れませんでした (メモリーが足りないときなど)。'));
    if (q.cmd !== 'mem') touch();
  }
  // Worker が返事をしなくなったとき、頼んでいたものを失敗にして起こし直す (起動が止まったなら諦める)
  function hang() {
    const list = Array.from(pending.values());   // 送った順
    const first = list[0];
    const err = hungError();
    pending.clear();
    if (first.cmd === 'init') {   // 起動そのものが止まった。起こし直しても同じなので諦める
      reset(new Error('PDF の描画エンジンが起動の途中で止まりました。'));
      list.forEach(q => q.reject(err));
      return;
    }
    if (first.key && first.args && first.args.data) markHung(first.key, first.args.data);
    else if (first.args && first.args.doc !== undefined) {
      const info = docKeys.get(first.args.doc);
      if (info) markHung(info.key, info.data);
    }
    console.warn('Qolédé: PDFium が応答しないので起動し直します (' + first.cmd + ')。');
    first.reject(err);
    reset(err);
    window.dispatchEvent(new CustomEvent('qd-pdfium-restart'));
    restart(list.slice(1), err);
  }
  // Worker を起こし直し、開いていた文書を開き直してから残りの頼みを送り直す
  async function restart(rest: PdfReq[], err: Error) {
    try {
      await start();
      const map = new Map<number, number>();   // 古い Worker での文書番号 → 新しい Worker での番号
      for (const d of Array.from(liveDocs)) {
        if (d._closed) continue;
        const old = d._id;
        if (isHung(d._key, d._data)) { d._gen = -1; continue; }   // 止まった PDF は開き直さない
        if (d._gen === -1) continue;   // 【追加 0.3541】前の起こし直しで開き直せなかった PDF は、もう開かない
        try {
          // 【変更 0.3541】key を渡す。0.3540 までは渡さなかったので、開き直しの途中で止まると hang() がその PDF に印を付けられず、
          // 起こし直すたびに同じ PDF を開き直して止まり、35 秒ごとに起こし直しを繰り返しえた (0.418 のレビューの P1)
          const r: any = await call('open', { data: d._data, password: d._password }, null, d._key);
          if (!r.doc) { d._gen = -1; continue; }
          d._id = r.doc;
          d._gen = generation;
          docKeys.set(r.doc, { key: d._key, data: d._data });
          map.set(old, r.doc);
          if (d._closed) {   // 開き直している間に閉じられた。閉じ終えたら控えも消す (0.212)
            const g = generation, id = r.doc;
            call('close', { doc: id }).catch(() => {}).then(() => { if (g === generation) docKeys.delete(id); });
          }
        } catch { d._gen = -1; }
      }
      for (const q of rest) {
        if (q.cmd === 'close' || q.cmd === 'cancel') { q.resolve({}); continue; }
        if (q.key && q.args && isHung(q.key, q.args.data)) { q.reject(hungError('この PDF は前に描画が止まったので、PDFium では開きません。')); continue; }
        const args = { ...q.args };
        if (args.doc !== undefined) {
          if (!map.has(args.doc)) { q.reject(err); continue; }
          args.doc = map.get(args.doc);
        }
        resend(q, args);   // data は送るときに写される (0.212 から slice しない)
      }
    } catch (e) {
      rest.forEach(q => q.reject(e));
    }
  }

  // ---- ネットから取ってくる書体 (0.187) ----
  const FONT_CDN: Record<string, { url: string; integrity: string; size: number }> = {
    // 【変更 0.1129】ゴシックの太字も BIZ UDゴシックに。0.1128 までは @embedpdf/fonts-jp 1.0.0 の Noto Sans JP の太字
    'sans-700': { url: 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/biz-udgothic@0.4.0/700Bold/BIZUDGothic_700Bold.ttf',
      integrity: 'sha384-ziqOZ5LzJyvRETmkz4DUb8QWr1N4hPZolAe/r9FvxAYLgy4Bnp0uXhrp+TNnximB', size: 4457640 },
    // 【変更 0.1126】明朝の太字も BIZ UD明朝に (同梱の標準の太さと合わせる)。0.1125 までは Noto Serif JP の太字
    'serif-700': { url: 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/biz-udmincho@0.4.0/700Bold/BIZUDMincho_700Bold.ttf',
      integrity: 'sha384-7nM6ht+QdGOtHh30e7Rr+ZCrRjDgW/7rdZznxTGgMcoAfWeWCxiSa54cLAFkyAqS', size: 6789924 }
  };
  const FONT_TIMEOUT_MS = 120000;
  const netFonts: Record<string, ArrayBuffer> = {};      // 種類 → ArrayBuffer (取れた書体)
  const fontState: Record<string, string> = {};     // 種類 → 'loading' | 'ok' | 'failed'
  // 太字などの足りない日本語の書体を、版を固定した CDN から取る (integrity で確かめる)
  async function fetchFont(style: string) {
    const src = FONT_CDN[style];
    if (!src || fontState[style]) return;
    if (navigator.onLine === false) return;   // 繋がっていないと分かっているときは試さない (次に求められたら試す)
    fontState[style] = 'loading';
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ac) ac.abort(); }, FONT_TIMEOUT_MS);
    try {
      const res = await fetch(src.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
        cache: 'force-cache', integrity: src.integrity, signal: ac ? ac.signal : undefined });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      if (buf.byteLength !== src.size) throw new Error('大きさが違います');
      netFonts[style] = buf;
      fontState[style] = 'ok';
    } catch (e) {
      fontState[style] = 'failed';
      console.info('Qolédé: 書体 ' + style + ' を取ってこられなかったので、同梱の書体で描きます。', (e as { message?: unknown } | null)?.message || e);
      return;
    } finally { clearTimeout(timer); }
    if (!worker) return;   // 次に起こすときの init で渡す
    worker.postMessage({ cmd: 'font', style, data: netFonts[style].slice(0) });
    await reopenAll();
    window.dispatchEvent(new CustomEvent('qd-pdfium-fonts', { detail: { style } }));
  }
  // PDFium は文書ごとに書体を覚えるので、新しい書体を使うには開き直す
  async function reopenAll() {
    for (const d of Array.from(liveDocs)) {
      if (d._closed || d._gen !== generation) continue;
      try {
        const r: any = await call('open', { data: d._data, password: d._password }, null, d._key);   // 【変更 0.3541】key も渡す (止まったら印を付ける)
        if (!r.doc) continue;
        if (d._closed || d._gen !== generation) { call('close', { doc: r.doc }).catch(() => {}); continue; }
        const old = d._id, g = generation;
        d._id = r.doc;
        if (d._key) docKeys.set(r.doc, { key: d._key, data: d._data });
        // 【変更 0.212】古い番号の控えは閉じ終えたら消す。0.211 までは残り、文書を閉じた後も
        // PDF の中身を Worker を作り直すまで握っていた (コードレビュー_0209 の M7)。
        call('close', { doc: old }).catch(() => {}).then(() => { if (g === generation) docKeys.delete(old); });
      } catch {}
    }
  }

  function cancelled() {   // 描画を取り消したときの誤り (name は RenderingCancelledException)
    const e = new Error('描画を取り消しました。');
    e.name = 'RenderingCancelledException';
    return e;
  }
  // 埋め込み (id="qd-pdfium-pack") を展開する。中身は ooxml と同じ形:
  // [見出しの長さ 4 バイト][見出し JSON {名前: {o, n}}][本文をつなげたもの] を gzip → base64
  async function unpack(): Promise<PdfiumParts> {
    if (parts) return parts;
    await whenParsed();   // 【追加 0.380】埋め込みを読み終えるまで待つ
    const el = document.getElementById('qd-pdfium-pack');
    const b64 = el ? el.textContent.replace(/\s+/g, '') : '';
    if (!b64) throw new Error('PDF の描画エンジン (PDFium) がこの HTML に入っていません。');
    if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザでは PDF の描画エンジンを展開できません (DecompressionStream がありません)。');
    const u8 = await unpackGzipBase64(b64);   // 【変更 0.1562】common/base64 の 1 つを使う   // 【変更 0.1241】ブラウザ内蔵の解き方があれば使う
    const hl = u8[0] | (u8[1] << 8) | (u8[2] << 16) | (u8[3] << 24);
    const head = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + hl)));
    // 束ねた部品の中から名前の部品を取り出す (無ければ null)
    const part = (name: string) => { const e = head[name]; return e ? u8.slice(4 + hl + e.o, 4 + hl + e.o + e.n) : null; };
    const font = part('BIZUDGothic-Regular-cp932.ttf');   // 【変更 0.1129】Noto Sans JP から BIZ UDゴシックに
    const serif = part('BIZUDMincho-Regular-cp932.ttf');   // 0.192 から (【変更 0.1126】Noto Serif JP から BIZ UD明朝に)
    const script = part('pdfium-worker.js'), wasm = part('pdfium.wasm');
    if (!script || !wasm) throw new Error('PDF の描画エンジン (PDFium) の部品が埋め込みにありません。');
    parts = { script: new TextDecoder().decode(script), wasm, font, serif };
    if (el) el.textContent = '';
    return parts;
  }
  function reset(error: Error) {   // Worker を止めて初めの状態に戻し、返事待ちをすべて error で失敗にする
    if (worker) { try { worker.terminate(); } catch {} }
    worker = null;
    ready = null;
    generation++;
    docKeys.clear();   // 文書番号は Worker ごと (0.200)
    for (const [, q] of pending) q.reject(error);
    pending.clear();
  }
  // Worker に頼みを送り、返事の Promise を返す (返事が来るまで見張る)
  function send(cmd: string, args: Record<string, any>, transfer?: Transferable[] | null, key?: string | null) {
    const id = ++seq;
    const box = { id };
    const promise = new Promise<any>((resolve, reject) => {
      if (!worker) { reject(new Error('PDF の描画エンジンが動いていません。')); return; }
      if (pending.size === 0) lastHeard = Date.now();   // 手が空いていた Worker に頼んだ時から数える
      // 送り直せるよう、中身も控えておく (0.200)。init は wasm を手放すので控えない。
      pending.set(id, { resolve, reject, cmd, args: cmd === 'init' ? null : args, key: key || null, box });
      if (cmd !== 'mem') lastUse = Date.now();
      worker.postMessage(Object.assign({ id, cmd }, args), transfer || []);
      watch();
    });
    return { id, promise, box };
  }
  function resend(q: PdfReq, args: Record<string, any>) {   // 返事待ちだった頼みごと q を、新しい番号で今の Worker に送り直す
    if (!worker) { q.reject(new Error('PDF の描画エンジンが動いていません。')); return; }
    const id = ++seq;
    if (q.box) q.box.id = id;   // 【追加 0.3541】取り消しが新しい番号へ届くように
    if (pending.size === 0) lastHeard = Date.now();
    q.args = args;
    pending.set(id, q);
    worker.postMessage(Object.assign({ id, cmd: q.cmd }, args));
    watch();
  }
  // Worker に命令を送り、答えを待つ
  function call(cmd: string, args: Record<string, any>, transfer?: Transferable[] | null, key?: string | null) { return send(cmd, args, transfer, key).promise; }
  // PDFium の Worker を一度だけ起こす (埋め込みを解いて Worker を作り、書体を渡す)
  function start() {
    if (ready) return ready;
    ready = (async () => {
      const p = await unpack();
      const url = bundledBlobUrl(bundled(p.script));
      try {
        worker = startBundledWorker(url, 'qolede-pdfium');
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
      const gen = generation;
      worker.onmessage = (e) => {
        const m = e.data;
        if (gen === generation) lastHeard = Date.now();
        if (m && m.type === 'needFont') { fetchFont(m.style); return; }
        const q = pending.get(m.id);
        if (!q) return;
        pending.delete(m.id);
        if (q.cmd !== 'mem' && gen === generation) touch();
        if (m.cancelled) q.reject(cancelled());
        else if (m.error !== undefined) {
          q.reject(new Error(m.error));
          if (m.fatal && gen === generation) reset(new Error('PDF の描画エンジンが止まりました: ' + m.error));
        } else q.resolve(m);
      };
      // 【追加 0.2011】返事を受け取れない (構造化複製を戻せない。大きな絵でメモリーが足りないときなど) 知らせ (40 回目のレビュー R3)。
      //   0.1735 で STEP・IFC の Worker に足したが、PDFium の Worker には無く、返事の来ない頼みごとは見張り (HANG_MS = 35 秒) まで待ち、
      //   「止まった」として Worker を起こし直し、その PDF を以後 PDFium で開かなくなっていた。Worker は頼みごとを受けた順に 1 件ずつ
      //   返すので、受け取れなかったのは残っている中でいちばん古いもの。それだけを失敗にし、Worker はそのまま使い続ける
      worker.onmessageerror = () => { if (gen === generation) lostReply(); };
      worker.onerror = (e) => {
        if (e?.preventDefault) e.preventDefault();
        if (gen === generation) reset(new Error('PDF の描画エンジンが止まりました' + (e?.message ? ': ' + e.message : '。')));
      };
      // wasm と書体は Worker を起こし直すときにも使うので、写しを渡す
      const extra: Record<string, ArrayBuffer> = {};
      for (const k of Object.keys(netFonts)) extra[k] = netFonts[k].slice(0);
      await call('init', { wasm: p.wasm.slice().buffer, font: p.font ? p.font.slice().buffer : null,
        serif: p.serif ? p.serif.slice().buffer : null, extra });
      return gen;
    })();
    ready.catch(() => { if (worker) reset(new Error('PDF の描画エンジンを起動できませんでした。')); ready = null; });
    return ready;
  }

  // PDF の 1 ページ (pdf.js と同じ形の窓口: getViewport・render・renderRegion など)
  class PdfiumPage {
    // 【追加 0.307】TypeScript のための値の宣言
    declare _doc: PdfiumDocument;
    declare _index: number;
    declare rotate: number;
    declare userUnit: number;
    declare view: number[];
    constructor(doc: PdfiumDocument, index: number, size: { width: number; height: number }) {
      this._doc = doc;
      this._index = index;
      this.view = [0, 0, size.width, size.height];   // /Rotate を反映した向きの寸法 (pt)
      this.rotate = 0;
      this.userUnit = 1;
    }
    getViewport(opts?: { scale?: number }) {   // 倍率 scale でのページの大きさ
      const scale = opts?.scale || 1;
      return { width: this.view[2] * scale, height: this.view[3] * scale, scale };
    }
    // ページを canvas に描く
    render(opts: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) {
      const vp = opts.viewport;
      return this._drawTo(opts.canvasContext, 'render', { width: vp.width, height: vp.height });
    }
    // 【追加 0.235】ページ全体を pageWidth×pageHeight 画素で描いたときの (x, y, width, height) の
    // 四角だけを描いて canvasContext に置く。rotate は時計回り 90 度の回数 (0〜3)
    renderRegion(opts: { canvasContext: CanvasRenderingContext2D; x: number; y: number; width: number; height: number; pageWidth: number; pageHeight: number; rotate?: number }) {
      return this._drawTo(opts.canvasContext, 'region', { x: opts.x, y: opts.y, width: opts.width, height: opts.height,
        pageWidth: opts.pageWidth, pageHeight: opts.pageHeight, rotate: opts.rotate || 0 });
    }
    // 【追加 0.1565】Worker に描かせて ctx に置く (render・renderRegion で共通)。0.1564 までは 2 つが同じ 20 行をそれぞれ持っていた。
    // 取り消し・描画が止まった文書・起動し直した後の扱いと、書き込みの失敗を待っている側へ返すこと (0.244) は 2 つで同じ
    _drawTo(ctx: CanvasRenderingContext2D, cmd: 'render' | 'region', args: Record<string, number>) {
      const doc = this._doc;
      let box: { id: number } | null = null, done = false, cancel: (() => void) | null = null;
      const promise = new Promise((resolve: any, reject) => {
        // 【変更 0.3541】取り消しは今の送り番号へ送る。0.3540 までは最初の番号のままで、Worker を起こし直して送り直した後は取り消しが効かず、
        // 捨てる描画が最後まで走った (0.418 のレビューの P1)
        cancel = () => { if (!done) { done = true; if (box && box.id && worker) worker.postMessage({ cmd: 'cancel', target: box.id }); reject(cancelled()); } };
        if (doc._gen === -1) { done = true; reject(hungError('この PDF は描画が止まったので、PDFium では表示できません。')); return; }
        if (doc._gen !== generation || doc._closed) { done = true; reject(new Error('PDF の描画エンジンが起動し直されました。もう一度開いてください。')); return; }
        const req = send(cmd, { doc: doc._id, index: this._index, ...args });
        box = req.box;
        req.promise.then((r: any) => {
          if (done) return;
          done = true;
          // 【変更 0.244】書き込みの失敗 (ImageData を作れない・putImageData の例外) も待っている側へ返す
          // (コードレビュー_0241 の R3)。0.243 までは決着しないまま上の 30 秒の期限まで待っていた
          try { ctx.putImageData(new ImageData(new Uint8ClampedArray(r.rgba), r.width, r.height), 0, 0); }
          catch (e) { reject(e); return; }
          resolve();
        }, (e) => { if (!done) { done = true; reject(e); } });
      });
      return { promise, cancel: () => cancel && cancel() };
    }
    cleanup() {}   // 何もしない (pdf.js と同じ呼び方のため)
  }
  interface PdfOutlineItem { title: string; page: number; items: PdfOutlineItem[] }   // 【追加 0.1061】
  /* 【追加 0.3341】添付ファイルの目次の 1 件。size は分からなければ -1。mod は /ModDate の文字のまま (無ければ空) */
  interface PdfAttachmentItem { index: number; name: string; size: number; mod: string }
  // 開いた PDF の文書 (pdf.js と同じ形の窓口: numPages・getPage・getMetadata・destroy など)
  class PdfiumDocument {
    // 【追加 0.307】TypeScript のための値の宣言
    declare _closed: boolean;
    declare _data: ArrayBuffer | null;
    declare _gen: number;
    declare _id: number;
    declare _key: string;
    declare _password: string | null | undefined;
    declare numPages: number;
    constructor(r: { doc: number; numPages: number }, gen: number, data: ArrayBuffer, password: string | null | undefined) {
      this._id = r.doc; this._gen = gen; this._closed = false; this.numPages = r.numPages;
      this._data = data; this._password = password;   // 書体が届いたときに開き直す材料 (0.187)
      liveDocs.add(this);
    }
    _check() {   // 文書が使えるか確かめる (閉じた・描画が止まったなら投げる)
      if (this._closed) throw new Error('PDF の文書は閉じられています。');
      if (this._gen === -1) throw hungError('この PDF は描画が止まったので、PDFium では表示できません。');
      if (this._gen !== generation) throw new Error('PDF の描画エンジンが起動し直されました。もう一度開いてください。');
    }
    async getPage(n: number) {   // n ページ目 (1 から) を取り出す
      this._check();
      if (!(n >= 1 && n <= this.numPages)) throw new Error('ページ番号が範囲外です: ' + n);
      const size = await call('page', { doc: this._id, index: n - 1 });
      return new PdfiumPage(this, n - 1, size);
    }
    async getMetadata(): Promise<{ info: Record<string, any>; metadata: object | null }> {   // metadata は pdf.js の XMP (PDFium では無し)
      this._check();
      const r: any = await call('meta', { doc: this._id });
      const info = { ...r.info };
      if (r.version) info.PDFFormatVersion = r.version;
      return { info, metadata: null };
    }
    // 【追加 0.1061】しおり (目次) と、暗号化・許可。PDFium だけの窓口 (pdf.js の getOutline・getPermissions とは形が違う)。
    //   しおりの項目は {title, page (0 始まり。行き先が分からなければ -1), items}。pageMode は /PageMode (1 = UseOutlines)
    async getOutlineQd(): Promise<{ items: PdfOutlineItem[]; truncated: boolean; pageMode: number }> {
      this._check();
      const r: any = await call('outline', { doc: this._id });
      return { items: r.items || [], truncated: !!r.truncated, pageMode: typeof r.pageMode === 'number' ? r.pageMode : -1 };
    }
    async getSecurityQd(): Promise<{ revision: number; perms: number }> {   // 暗号化の版と許可を読む
      this._check();
      const r: any = await call('security', { doc: this._id });
      return { revision: typeof r.revision === 'number' ? r.revision : -1, perms: typeof r.perms === 'number' ? r.perms : 0xFFFFFFFF };
    }
    // 【追加 0.3341】文書に添付されたファイル。目次 (名前・大きさ・更新日時) と、1 つの中身。中身は PDF_ATTACH_BYTES まで
    //   (超えれば tooBig に大きさを入れて返す)。index は目次の index (0 始まり)
    async getAttachmentsQd(): Promise<{ items: PdfAttachmentItem[]; total: number }> {
      this._check();
      const r: any = await call('attachments', { doc: this._id });
      return { items: Array.isArray(r.items) ? r.items : [], total: typeof r.total === 'number' ? r.total : 0 };
    }
    async getAttachmentQd(index: number): Promise<{ name: string; data?: ArrayBuffer; tooBig?: number }> {   // index 番目の添付ファイルを読む (大きすぎればその大きさだけ)
      this._check();
      const r: any = await call('attachment', { doc: this._id, index, limit: PDF_ATTACH_BYTES });
      return { name: typeof r.name === 'string' ? r.name : '', data: r.data instanceof ArrayBuffer ? r.data : undefined, tooBig: typeof r.tooBig === 'number' ? r.tooBig : undefined };
    }
    // 【追加 0.1069】ページの文字 (全文検索) と、文字の範囲を囲む四角 (見つけた所の印)。index は 0 始まり。
    //   四角は [左, 上, 右, 下] (ページの座標、左下が原点の pt)。範囲は text の何文字目からいくつか
    async getPageTextQd(index: number): Promise<string> {
      this._check();
      const r: any = await call('text', { doc: this._id, index });
      return typeof r.text === 'string' ? r.text : '';
    }
    async getTextRectsQd(index: number, ranges: [number, number][]): Promise<[number, number, number, number][][]> {   // 文字の範囲ごとの四角を求める
      this._check();
      const r: any = await call('textRects', { doc: this._id, index, ranges });
      return Array.isArray(r.rects) ? r.rects : [];
    }
    async destroy() {   // 文書を閉じる
      if (this._closed) return;
      this._closed = true;
      liveDocs.delete(this);
      this._data = null;
      if (this._gen === generation && worker) {
        const id = this._id, gen = this._gen;
        try { await call('close', { doc: id }); } catch {}
        if (gen === generation) docKeys.delete(id);
      }
      if (worker) touch();
    }
  }
  // PDF を開く (pdf.js の getDocument と同じ形。パスワードは onPassword で尋ねる)
  function getDocument(opts: { data?: ArrayBuffer | ArrayBufferView | null; url?: string; password?: string | null }) {
    const task: any = { onPassword: null, destroyed: false, _doc: null, _stopWait: null };
    opening++;
    task.promise = (async () => {
      const gen = await start();
      let data: any = opts.data;   // ArrayBuffer か Uint8Array など (下で ArrayBuffer にそろえる)
      if (!data) {
        if (!opts.url) throw new Error('PDF のデータも URL もありません。');
        const res = await fetch(opts.url);
        data = await res.arrayBuffer();
      } else if (data.buffer) data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      const key = pdfKey(data);
      if (isHung(key, data)) throw hungError('この PDF は前に描画が止まったので、PDFium では開きません。');
      let password = opts.password, asked = false;
      for (;;) {
        if (task.destroyed) throw new Error('PDF の読み込みを取り消しました。');
        // 【変更 0.212】送るときに構造化複製で写されるので、先に slice で写さない (コードレビュー_0209 の M7)
        const r: any = await call('open', { data, password }, null, key);
        if (r.doc) {
          // 開いている間に Worker が起こし直されることがある (0.200) ので、世代は返事が来た時点のもの
          const doc = new PdfiumDocument(r, gen === generation ? gen : generation, data, password);
          doc._key = key;
          docKeys.set(r.doc, { key, data });
          task._doc = doc;
          if (task.destroyed) { await doc.destroy(); throw new Error('PDF の読み込みを取り消しました。'); }
          return doc;
        }
        if (r.code === 4 && typeof task.onPassword === 'function') {
          if (task.destroyed) throw new Error('PDF の読み込みを取り消しました。');
          // pdf.js と同じく、1 = パスワードが要る、2 = パスワードが違う
          // 【変更 0.212】null を渡されたら取り消し。destroy() でも待ちを終える (コードレビュー_0209 の M4)。
          // 0.211 までは、入力を取り消すとこの待ちが終わらず、PDF の中身を抱えたまま残っていた。
          password = await new Promise((resolve, reject) => {
            task._stopWait = reject;
            task.onPassword(resolve, asked ? 2 : 1);
          });
          task._stopWait = null;
          if (password === null || password === undefined) {
            throw Object.assign(new Error('パスワード入力をキャンセルしました。'), { name: 'PasswordCancelledError' });
          }
          asked = true;
          continue;
        }
        throw Object.assign(new Error(r.fail || 'PDF を開けませんでした。'), { code: r.code });   // 【変更 0.1061】code (4 = パスワードが要る) を付ける
      }
    })();
    task.promise.catch(() => {}).then(() => { opening--; task._stopWait = null; touch(); });
    task.destroy = async () => {
      task.destroyed = true;
      if (task._stopWait) { const stop = task._stopWait; task._stopWait = null; stop(new Error('PDF の読み込みを取り消しました。')); }
      if (task._doc) await task._doc.destroy();
    };
    return task;
  }

  window.QdPdfium = { start, info: () => ({ running: !!worker, generation, hung: hungKeys.size, fonts: { ...fontState } }) };
  window.pdfjsLib = { getDocument, PDFWorker: () => {} };
  window.ensurePdfJs = () => Promise.resolve(window.pdfjsLib);
  // pdf.js ではサムネイル 1 枚ごとにワーカーを作っていた。PDFium は Worker 1 本を共用するので、
  // 呼び出し側の作り・後片付けは形だけ残す。
  window.createPdfWorker = () => ({ qdPdfium: true });
  window.disposePdfWorker = () => {};
  window.PdfCMapReaderFactory = null;
})();
export {};
