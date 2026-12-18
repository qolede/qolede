// 【追加 0.843】PDF の簡易な確かめ (改良案 V2)。PDF/A の申告・PDF の版・暗号化・フォントの埋め込みの印・外を参照する動作を、
// ファイルの文字をそのまま探して並べる。完全な検証はしない。「適合」とは書かず、見つかった事実だけを出す。
// 圧縮された部分 (オブジェクトストリーム) の中は読まないので、そこにしか無いものは「見つからない」になる。その旨も出す。
// 大きなファイルは先頭と末尾だけを読む (PDF_FACTS_SCAN_BYTES)。読んだ範囲も出す。
import { ignored } from '../../../common/ignore';
import { InitialFit } from '../../base/view-prefs';   // 【追加 0.924】
import { PDF_PAGE_HEAD_BYTES, PDF_PAGE_TAIL_BYTES } from '../../../common/limits';
import { latin1Text as latin1, readPdfFacts, scanPdfFacts, type PdfFactsData as ScanFacts } from './pdf-facts-scan';   // 【追加 0.3781】
import PdfFactsWorker from './pdf-facts-worker.ts?worker&inline';   // 【追加 0.3781】
import { kernelsModule } from '../../../common/kernels';   // 【追加 0.9461】

/** 【追加 0.3781】PDF の事実を Worker で調べる。Worker は使うときに起こし、30 秒使わなければ止める */
const PdfFactsRunner = {
  worker: null as Worker | null,
  broken: false,
  seq: 0,
  waits: new Map<number, (r: { ok: boolean; facts?: ScanFacts | null; message?: string }) => void>(),
  idle: 0 as ReturnType<typeof setTimeout> | 0,
  stop() {
    const w = PdfFactsRunner.worker;
    PdfFactsRunner.worker = null;
    if (w) w.terminate();
  },
  /** Worker を起こす。起こせなければ null (本体で読む) */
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
  async run(file: Blob): Promise<PdfFacts | null> {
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

export interface PdfFacts extends ScanFacts {}

export const PdfFacts = {
  cache: new WeakMap<Blob, PdfFacts | null>(),
  // 文字列から事実を拾う (試験で直接呼ぶ)。【変更 0.3781】中身は pdf-facts-scan へ移した
  scan(s0: string, whole: boolean): PdfFacts { return scanPdfFacts(s0, whole); },
  // 【変更 0.3781】ファイルを読んで探すのは Worker (pdf-facts-worker) で行う (52 回目のレビュー、速さ)。0.3771 までは本体で PDF を全部読んで
  //   文字にして探し、成果品を開くとき (形式の見分け)・簡易整合確認・ファイルの情報で 1 本 50〜100 ms ずつ画面が止まった
  //   (10 MB の PDF 10 本の成果品で合計 0.75 秒)。Worker を起こせないとき (試験など) や Worker が落ちたときは本体で今までどおり読む。
  //   同じファイルを同時に調べるときは 1 回にまとめる (pending)
  pending: new WeakMap<Blob, Promise<PdfFacts | null>>(),
  async inspect(file: Blob): Promise<PdfFacts | null> {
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
  pageSizeOf(s: string): { w: number; h: number } | null {
    type Rect = [number, number, number, number];
    // 【修正 0.939】数は PDF の書き方 (整数・実数、先頭の + と -、「.5」「4.」) をどれも読む (938-01)。0.938 は - だけを許したので、
    // 「+320」のような値のある /CropBox を読み落とし、/MediaBox の大きさで幅・高さの選び方を決めた。直書きの配列と参照先の配列で同じ式を使う
    // 【修正 0.948】整数の部分と小数の部分の分け方が 1 通りになるように書く。0.946 までは \d+\.?\d* で、長い数字の並び (n 桁) を
    // n 通りに分けて試し、細工した PDF (/MediaBox [ の後ろに数字を 200 万字) で数十分止まった
    const NUM = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))';
    const NUM4 = '\\[\\s*' + NUM + '\\s+' + NUM + '\\s+' + NUM + '\\s+' + NUM + '\\s*\\]';
    const rect = (a: string[]): Rect | null => {
      const v = a.map(Number);
      if (!v.every(isFinite)) return null;
      return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
    };
    // 辞書 t の key (MediaBox・CropBox) の四角。直書きの配列か、配列だけを持つオブジェクトへの参照
    const rectOf = (t: string, key: string): Rect | null => {
      const m = new RegExp('/' + key + '(?![a-zA-Z])\\s*(?:' + NUM4 + '|(\\d+)\\s+(\\d+)\\s+R)').exec(t);
      if (!m) return null;
      if (m[1] !== undefined) return rect([m[1], m[2], m[3], m[4]]);
      const o = objOf(m[5], m[6]);
      const a = o ? new RegExp('obj\\s*' + NUM4).exec(o) : null;
      return a ? rect([a[1], a[2], a[3], a[4]]) : null;
    };
    const sizeOf = (media: Rect | null, crop: Rect | null): { w: number; h: number } | null => {
      let r = media;
      if (media && crop) {
        const c: Rect = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])];
        if (c[2] > c[0] && c[3] > c[1]) r = c;
      }
      if (!r) return null;
      const w = r[2] - r[0], h = r[3] - r[1];
      return w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h) ? { w, h } : null;
    };
    const own = (o: string) => o.replace(/\/Kids\s*\[[^\]]*\]/, '');   // 子の /Kids の配列を除いた、自分の辞書の値
    const rotOf = (t: string) => { const r = /\/Rotate\s+(-?\d+)/.exec(t); return r ? ((+r[1] % 360) + 360) % 360 : null; };
    // 番号 n・世代 g のオブジェクトの中身 (obj から endobj まで)。追記で同じ番号が何度も出るときは、後ろ (新しい方) を使う
    const objOf = (n: string, g: string) => {
      const re = new RegExp('(?:^|[^0-9])' + n + '\\s+' + g + '\\s+obj\\b', 'g');
      let at = -1;
      for (const m of s.matchAll(re)) at = m.index;
      if (at < 0) return null;
      const end = s.indexOf('endobj', at);
      return s.slice(at, end >= 0 ? end : at + 65536);
    };
    // 辞書の中で key が指す参照 (n g R) の最初のもの
    const refOf = (t: string, key: string) => {
      const m = new RegExp('/' + key + '\\s*(\\[\\s*)?(\\d+)\\s+(\\d+)\\s+R').exec(t);
      return m ? [m[2], m[3]] as [string, string] : null;
    };
    // 辞書の字が /Type /name か (名前の続きの字は除く)
    const isType = (t: string, name: string) => new RegExp('/Type\\s*/' + name + '(?![a-zA-Z])').test(t);
    const shape = (size: { w: number; h: number } | null, rot: number | null) =>
      !size ? null : rot === 90 || rot === 270 ? { w: size.h, h: size.w } : size;
    // ページの木の根 (/Pages) を探す: 末尾の /Root (trailer か xref ストリームの辞書) の /Pages、無ければ /Type /Catalog の /Pages
    let rootRef: [string, string] | null = null;
    { const re = /\/Root\s+(\d+)\s+(\d+)\s+R/g; for (const m of s.matchAll(re)) rootRef = [m[1], m[2]]; }
    let catalog = rootRef ? objOf(rootRef[0], rootRef[1]) : null;
    if (!catalog) { const c = /\/Type\s*\/Catalog(?![a-zA-Z])/.exec(s); if (c) { const st = s.lastIndexOf('obj', c.index); const en = s.indexOf('endobj', c.index); catalog = s.slice(st >= 0 ? st : c.index, en >= 0 ? en : c.index + 4096); } }
    const pagesRef = catalog ? refOf(catalog, 'Pages') : null;
    if (pagesRef) {
      // 根から /Kids の先頭をたどる。/MediaBox・/Rotate は下の段にあれば上書き (受け継ぎ)。輪や深すぎる木は諦める
      let ref: [string, string] | null = pagesRef, media: Rect | null = null, crop: Rect | null = null, rot: number | null = null;
      for (let depth = 0; ref && depth < 64; depth++) {
        const o = objOf(ref[0], ref[1]);
        if (!o) return null;   // 圧縮された部分か、読んでいない所にある
        // 子の /Kids の配列より前の部分 (自分の辞書の値) から /MediaBox・/CropBox・/Rotate を読む
        const d = own(o);
        media = rectOf(d, 'MediaBox') || media;
        crop = rectOf(d, 'CropBox') || crop;
        const r = rotOf(o); if (r !== null) rot = r;
        if (isType(o, 'Page')) return shape(sizeOf(media, crop), rot);
        if (!isType(o, 'Pages')) return null;
        ref = refOf(o, 'Kids');
      }
      return null;
    }
    // 木が見つからないとき (断片だけのとき): ページが 1 つだけなら、そのページと親から読む
    const pages = s.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
    if (!pages || pages.length !== 1) return null;
    const page = /\/Type\s*\/Page(?![a-zA-Z])/.exec(s)!;
    const start = s.lastIndexOf('obj', page.index), end = s.indexOf('endobj', page.index);
    let obj: string | null = s.slice(start >= 0 ? start : page.index, end >= 0 ? end : page.index + 4096);
    let media: Rect | null = null, crop: Rect | null = null, rot: number | null = null;
    for (let depth = 0; obj && depth < 64; depth++) {
      const d = own(obj);
      if (!media) media = rectOf(d, 'MediaBox');
      if (!crop) crop = rectOf(d, 'CropBox');
      if (rot === null) rot = rotOf(obj);
      if (media && crop && rot !== null) break;
      const p = refOf(obj, 'Parent');
      obj = p ? objOf(p[0], p[1]) : null;
    }
    return shape(sizeOf(media || rectOf(s, 'MediaBox'), crop), rot);
  },
  async firstPageSize(file: Blob): Promise<{ w: number; h: number } | null> {
    try {
      const head = latin1(new Uint8Array(await file.slice(0, PdfFacts.PAGE_HEAD_BYTES).arrayBuffer()));
      if (!/%PDF-/.test(head.slice(0, 1024))) return null;
      // 【追加 0.924】末尾も読む (/Root のある trailer や、追記された /Catalog・/Pages は末尾にあることが多い)
      const from = Math.max(PdfFacts.PAGE_HEAD_BYTES, file.size - PdfFacts.PAGE_TAIL_BYTES);
      const tail = file.size > from ? latin1(new Uint8Array(await file.slice(from).arrayBuffer())) : '';
      return PdfFacts.pageSizeOf(tail ? head + '\n' + tail : head);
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
