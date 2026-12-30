// 【追加 0.843】PDF の簡易な確かめ (改良案 V2)。PDF/A の申告・PDF の版・暗号化・フォントの埋め込みの印・外を参照する動作を、
// ファイルの文字をそのまま探して並べる。完全な検証はしない。「適合」とは書かず、見つかった事実だけを出す。
// 圧縮された部分 (オブジェクトストリーム) の中は読まないので、そこにしか無いものは「見つからない」になる。その旨も出す。
// 大きなファイルは先頭と末尾だけを読む (PDF_FACTS_SCAN_BYTES)。読んだ範囲も出す。
import { ignored } from '../../../common/ignore';
import { InitialFit } from '../../base/view-prefs';   // 【追加 0.924】
import { PDF_PAGE_HEAD_BYTES, PDF_PAGE_TAIL_BYTES } from '../../../common/limits';
import { hasPdfMark, pageSizeBytes, readPdfFacts, scanPdfFacts, stringBytes, type PdfFactsData as ScanFacts } from './pdf-facts-scan';   // 【追加 0.3781】【変更 0.9462】文字にせず部品へ
import PdfFactsWorker from './pdf-facts-worker.ts?worker&inline';   // 【追加 0.3781】
import { kernelsModule } from '../../../common/wasm/kernels';   // 【追加 0.9461】

/* 【追加 0.3781】PDF の事実を Worker で調べる。Worker は使うときに起こし、30 秒使わなければ止める */
const PdfFactsRunner = {
  worker: null as Worker | null,
  broken: false,
  seq: 0,
  waits: new Map<number, (r: { ok: boolean; facts?: ScanFacts | null; message?: string }) => void>(),
  idle: 0 as ReturnType<typeof setTimeout> | 0,
  stop() {   // Worker を止める
    const w = PdfFactsRunner.worker;
    PdfFactsRunner.worker = null;
    if (w) w.terminate();
  },
  /* Worker を起こす。起こせなければ null (本体で読む) */
  start(): Worker | null {
    if (PdfFactsRunner.worker || PdfFactsRunner.broken) return PdfFactsRunner.worker;
    try {
      if (typeof Worker === 'undefined') throw new Error('Worker が無い');
      const w = new PdfFactsWorker();
      w.onmessage = (e: MessageEvent) => {
        const d = e.data as { id: number; ok: boolean; facts?: ScanFacts | null; message?: string };
        const f = PdfFactsRunner.waits.get(d.id);
        PdfFactsRunner.waits.delete(d.id);
        f?.(d);
      };
      // 落ちたら、待っているものは本体で読み直し、以後は Worker を使わない
      w.onerror = () => {
        PdfFactsRunner.broken = true;
        PdfFactsRunner.stop();
        const ws = [...PdfFactsRunner.waits.values()];
        PdfFactsRunner.waits.clear();
        for (const f of ws) f({ ok: false, message: 'worker' });
      };
      PdfFactsRunner.worker = w;
    } catch (e) {
      ignored('Worker を起こせないときは本体で読む', e);
      PdfFactsRunner.broken = true;
    }
    return PdfFactsRunner.worker;
  },
  async run(file: Blob): Promise<PdfFacts | null> {   // Worker で PDF を調べる (使えなければこの場で)
    const w = PdfFactsRunner.start();
    if (w) {
      if (PdfFactsRunner.idle) clearTimeout(PdfFactsRunner.idle);
      const id = ++PdfFactsRunner.seq;
      const d = await new Promise<{ ok: boolean; facts?: ScanFacts | null; message?: string }>(res => {
        PdfFactsRunner.waits.set(id, res);
        // 【変更 0.9461】計算の部品 (組み立て済み) も渡す。Worker は組み立て直さない
        try { w.postMessage({ id, file, kernels: kernelsModule() }); } catch (e) { PdfFactsRunner.waits.delete(id); res({ ok: false, message: 'worker' }); ignored('渡せないときは本体で読む', e); }
      });
      if (!PdfFactsRunner.waits.size) PdfFactsRunner.idle = setTimeout(() => { PdfFactsRunner.idle = 0; if (!PdfFactsRunner.waits.size) PdfFactsRunner.stop(); }, 30000);
      if (d.ok) return d.facts ?? null;
      if (d.message !== 'worker') { ignored('読めないときは出さない', new Error(d.message || '')); return null; }
    }
    try { return await readPdfFacts(file); } catch (e) { ignored('読めないときは出さない', e); return null; }
  },
};

export interface PdfFacts extends ScanFacts {}   // PDF を走査して分かったこと (画面の側で使う名前)

export const PdfFacts = {
  cache: new WeakMap<Blob, PdfFacts | null>(),
  // 文字列から事実を拾う (試験で直接呼ぶ)。【変更 0.3781】中身は pdf-facts-scan へ移した
  scan(s0: string, whole: boolean): PdfFacts { return scanPdfFacts(s0, whole); },
  // 【変更 0.3781】ファイルを読んで探すのは Worker (pdf-facts-worker) で行う (52 回目のレビュー、速さ)。0.3771 までは本体で PDF を全部読んで
  //   文字にして探し、成果品を開くとき (形式の見分け)・簡易整合確認・ファイルの情報で 1 本 50〜100 ms ずつ画面が止まった
  //   (10 MB の PDF 10 本の成果品で合計 0.75 秒)。Worker を起こせないとき (試験など) や Worker が落ちたときは本体で今までどおり読む。
  //   同じファイルを同時に調べるときは 1 回にまとめる (pending)
  pending: new WeakMap<Blob, Promise<PdfFacts | null>>(),
  async inspect(file: Blob): Promise<PdfFacts | null> {   // PDF を調べる (結果はファイルごとに覚える)
    if (PdfFacts.cache.has(file)) return PdfFacts.cache.get(file) || null;
    let p = PdfFacts.pending.get(file);
    if (!p) {
      p = PdfFactsRunner.run(file);
      PdfFacts.pending.set(file, p);
    }
    const r = await p;
    PdfFacts.cache.set(file, r);
    PdfFacts.pending.delete(file);
    return r;
  },
  // 【追加 0.921】1 ページ目の見た目の大きさ (pt。/Rotate が 90・270 なら幅と高さを入れ替える)。標準PDFを「全体」で開くときに、
  // Edge の PDF ビューワーが #view=Fit を読まないため、幅に合わせる (FitH) か高さに合わせる (FitV) かを決めるのに使う。
  // 先頭の PAGE_HEAD_BYTES (と末尾の PAGE_TAIL_BYTES) だけを文字のまま探す。圧縮された部分にしか無いなど、見つからなければ null
  // 【修正 0.924】ページの木 (/Root → /Pages → /Kids の先頭) をたどって、表示の順で 1 ページ目のものを使う。0.923 までは
  // ファイルの中で最初に現れる /Type /Page を使ったので、2 ページ目以降が先に書かれた PDF では別のページの大きさで決めた
  // (0.921 のレビューの 921-02)。/MediaBox・/Rotate は親の /Pages から受け継ぐ形も読む。木をたどれないときは、
  // ページが 1 つしか見つからない場合だけそのページを使い、ほかは null (呼ぶ側は高さに合わせる)
  PAGE_HEAD_BYTES: PDF_PAGE_HEAD_BYTES,
  PAGE_TAIL_BYTES: PDF_PAGE_TAIL_BYTES,
  // 【修正 0.938】見える範囲は /CropBox (無ければ /MediaBox。/CropBox は /MediaBox の中に切り詰める) で決める (937-03)。どちらも親から受け継ぐ。
  // 配列が別のオブジェクトにある形 (/MediaBox 5 0 R) も読む (937-04)。0.937 までは /MediaBox の直書きの配列だけを見たので、
  // 見える範囲を切った PDF や間接参照の PDF で、全体に合わせるときの幅・高さの選び方を誤った
  // 【変更 0.9462】中身は rust/kernels の pdf_page_size (pdf-facts-scan の pageSizeBytes) に移した。0.9461 までの TypeScript は
  //   tests/unit/ref/pdf-page-size-ts.ts。ここは文字列を渡す入口 (試験で直接呼ぶ)。字のバイトへの直し方は scanPdfFacts と同じ
  pageSizeOf(s: string): { w: number; h: number } | null { return pageSizeBytes(stringBytes(s)); },
  async firstPageSize(file: Blob): Promise<{ w: number; h: number } | null> {   // 1 ページ目の大きさ (先頭と末尾だけを読む。分からなければ null)
    try {
      // 【変更 0.9462】文字にせずバイトのまま部品 (pdf_page_size) に渡す。先頭と末尾は改行のバイトでつなぐ (0.9461 までの文字のつなぎ方と同じ)
      const head = new Uint8Array(await file.slice(0, PdfFacts.PAGE_HEAD_BYTES).arrayBuffer());
      if (!hasPdfMark(head)) return null;
      // 【追加 0.924】末尾も読む (/Root のある trailer や、追記された /Catalog・/Pages は末尾にあることが多い)
      const from = Math.max(PdfFacts.PAGE_HEAD_BYTES, file.size - PdfFacts.PAGE_TAIL_BYTES);
      const tail = file.size > from ? new Uint8Array(await file.slice(from).arrayBuffer()) : null;
      if (!tail || !tail.length) return pageSizeBytes(head);
      const u8 = new Uint8Array(head.length + 1 + tail.length);
      u8.set(head);
      u8[head.length] = 0x0A;
      u8.set(tail, head.length + 1);
      return pageSizeBytes(u8);
    } catch (e) { ignored('読めないときは大きさが分からないとして扱う', e); return null; }
  },
  // 【追加 0.924】標準PDFの URL に付ける開き方。実際に使う合わせ方 (keep で引き継いだものも含む) が全体のときだけ、1 ページ目の大きさと
  // 枠 (frameW・frameH) を比べて決める。ほかは undefined (NativePdfBar.url が大きさ無しで決める)。0.923 までは ⚙ の設定が「全体」の
  // ときだけ大きさを測り、「前のファイルを引き継ぐ」で全体になったときと、PDFium の画面の「標準PDFビューワで開く」では測らずに、
  // 横長のページでも高さに合わせた (921-03)
  async nativeFit(file: Blob, frameW: number, frameH: number): Promise<string | undefined> {
    const m = InitialFit.pick('pdf').mode;
    if (m !== 'both' && m !== 'scale' && InitialFit.current !== 'kind') return undefined;   // 【変更 0.978】種類で選ぶもページの形で決める
    const page = InitialFit.isFirefox() ? null : await PdfFacts.firstPageSize(file);
    return InitialFit.nativeParam(page, frameW, frameH);
  },
  // ファイル情報に出す行 [見出し, 値]
  rows(f: PdfFacts): [string, string][] {
    // 見つからないときに添える断り (読んだ範囲・圧縮された部分)
    const notes = (zip: boolean) => {
      const n = [zip && f.compressed ? '圧縮された部分の中は調べていない' : '', f.whole ? '' : '先頭と末尾だけを調べた'].filter(Boolean);
      return n.length ? ' (' + n.join('。') + ')' : '';
    };
    const found = [
      ...f.external.map(x => '/' + x),
      ...(f.auto || []).map(x => x === 'OpenAction' ? '開いたときに動く指定 (/OpenAction)' : '操作のときに動く指定 (/AA)'),
      ...(f.embedded ? ['埋め込みファイル (/EmbeddedFile)'] : [])
    ];
    return [
      ['PDF の版', f.version ? f.version : '見出しから読めない'],
      ['PDF/A の申告', f.pdfa ? f.pdfa + ' を申告 (XMP の pdfaid。適合かどうかは調べていない)' : '見つからない' + notes(true)],
      ['暗号化', f.encrypted ? 'あり (/Encrypt)' : 'なし' + notes(false)],
      // 【変更 0.3951】埋め込みの印があっても、埋め込まれていないフォントが混ざっていればその数を添える
      ['フォントの埋め込み', (f.fontFiles ? '埋め込みの印あり (/FontFile ' + f.fontFiles + ' 個、フォント ' + f.fonts + ' 個)' + (f.fontsMissing ? '。埋め込まれていないフォント ' + f.fontsMissing + ' 個' : '')
        : f.fonts ? '埋め込みの印が見つからない (フォント ' + f.fonts + ' 個)' : '見つからない') + notes(true)],
      // 【変更 0.901】見出しを「外を参照する動作」から広げ、スクリプト・自動で動く指定・埋め込みファイルも並べる (S4)。
      // 0.900 までは JavaScript や自動実行のある PDF でも「見つからない」と出て、安全の目安に読む人には弱かった
      ['動作・スクリプト', found.length ? found.join('・') + ' が見つかった' + notes(false) : '見つからない (外を参照する動作・スクリプト・自動で動く指定・埋め込みファイル)' + notes(true)]
    ];
  }
};
