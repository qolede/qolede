// ================================================================================================
// Qolédé: PDFium を動かす Worker (メインスレッドの QdPdfium から使う)
//   init   {wasm, font, serif, extra} → PDFium を起こす。font・serif は同梱の日本語のゴシック・明朝 (無くてもよい)、
//                                    extra はネットから取ってきた書体 {種類: ArrayBuffer} (0.187)
//   font   {style, data}           → ネットから取ってきた書体を加える (順番待ちせず、すぐ受け取る)
//   Worker からは、同梱の書体で代わりに描いた種類を {type: 'needFont', style} で知らせる (0.187)
//   open   {data, password}        → {doc, numPages, form} / 失敗時 {error, code}。form はフォームの欄を描く用意ができたか (0.1111)
//   page   {doc, index}            → {width, height} (pt。/Rotate を反映した向き)
//   render {doc, index, width, height} → {rgba} (RGBA の画素。width × height)
//   meta   {doc}                   → {info: {Title, Author, ...}, version}
//   outline {doc}                  → {items: [{title, page, items}], truncated, pageMode} (しおり。page は 0 始まり、行き先が分からなければ -1。0.1061)
//   security {doc}                 → {revision, perms} (暗号化の版。暗号化していなければ -1。perms は許可のビット。0.1061)
//   attachments {doc}              → {items: [{index, name, size, mod}], total} (文書に添付されたファイルの目次。0.3341)
//   attachment {doc, index, limit} → {data, name} (添付ファイルの中身。limit バイトを超えれば {tooBig: 大きさ}。0.3341)
//   close  {doc}
//   mem    {}                      → {bytes} (WASM のメモリーの大きさ。手が空いたら作り直すかの判断に使う。0.212)
// 仕事は 1 件ずつ順に行う。取り消し (cancel {target}) が先に届いた仕事は飛ばす。
// 【変更 0.1242】0.1241 までは型の検査の外の JS (worker-glue.js) だった。TypeScript にし、tools/pdfium-pack.mjs が
//   JS に直して (型を消して) 埋め込みに入れる。PDFium の関数の名前 (FnName) は pdfium-pack.mjs の SIG と同じか、pack の --check が確かめる。
//   import・export は書かない (Worker の中で、PDFium の接続部の後ろにつないで動かすクラシックなスクリプトのため)。型は関数の中に置く。
// ================================================================================================
(function () {
  'use strict';
  /** PDFium の関数 (pdfium-pack.mjs の SIG の名前。cwrap で包んだもの) */
  type FnName =
    'EPDFAnnot_GenerateFormFieldAP' | 'EPDFForm_CloseModel' | 'EPDFForm_GetNeedAppearances' | 'EPDFForm_LoadModel' |
    'FPDFAnnot_GetSubtype' | 'FPDFPage_CloseAnnot' | 'FPDFPage_GetAnnot' | 'FPDFPage_GetAnnotCount' |
    'FORM_OnAfterLoadPage' | 'FORM_OnBeforeClosePage' | 'FPDFAction_GetDest' | 'FPDFAction_GetType' |
    'FPDFBitmap_Create' | 'FPDFBitmap_Destroy' | 'FPDFBitmap_FillRect' | 'FPDFBitmap_GetBuffer' | 'FPDFBitmap_GetStride' |
    'FPDFAttachment_GetFile' | 'FPDFAttachment_GetName' | 'FPDFAttachment_GetStringValue' | 'FPDFDoc_GetAttachment' | 'FPDFDoc_GetAttachmentCount' |
    'FPDFBookmark_GetAction' | 'FPDFBookmark_GetDest' | 'FPDFBookmark_GetFirstChild' | 'FPDFBookmark_GetNextSibling' | 'FPDFBookmark_GetTitle' |
    'FPDFDOC_ExitFormFillEnvironment' | 'FPDFDOC_InitFormFillEnvironment' | 'FPDFDest_GetDestPageIndex' | 'FPDFDoc_GetPageMode' |
    'FPDFText_ClosePage' | 'FPDFText_CountChars' | 'FPDFText_CountRects' | 'FPDFText_GetRect' | 'FPDFText_GetText' | 'FPDFText_LoadPage' |
    'FPDF_CloseDocument' | 'FPDF_ClosePage' | 'FPDF_FFLDraw' | 'FPDF_GetDocPermissions' | 'FPDF_GetFileVersion' | 'FPDF_GetFormType' |
    'FPDF_GetLastError' | 'FPDF_GetMetaText' | 'FPDF_GetPageCount' | 'FPDF_GetPageHeightF' | 'FPDF_GetPageWidthF' |
    'FPDF_GetSecurityHandlerRevision' | 'FPDF_InitLibrary' | 'FPDF_LoadMemDocument' | 'FPDF_LoadPage' | 'FPDF_PageToDevice' |
    'FPDF_RemoveFormFieldHighlight' | 'FPDF_RenderPageBitmap' | 'FPDF_SetSystemFontInfo';
  /** cwrap の関数。引数は数 (ポインタ) と文字。戻り値の boolean も数として扱う */
  type PdfiumFn = (...args: (number | string)[]) => number;
  /** Emscripten の Module (使う所だけ) */
  interface Emscripten {
    HEAPU8: Uint8Array;
    wasmExports: { malloc(n: number): number; free(p: number): void };
    setValue(ptr: number, v: number, type: string): void;
    getValue(ptr: number, type: string): number;
    addFunction(f: (...args: number[]) => number | void, sig: string): number;
  }
  type Wrapped = { pdfium: Emscripten } & Record<FnName, PdfiumFn>;
  interface Doc { ptr: number; handle: number; form: number; formInfo: number; needAP: boolean; apDone: Set<number> }
  interface FontHandle { charset: number; bytes: Uint8Array; name: string }
  /** メインスレッドから届く仕事 (cmd ごとに使う欄が違う。型はゆるく持つ) */
  interface Job {
    id: number; cmd: string; target?: number;
    wasm?: ArrayBuffer; font?: ArrayBuffer; serif?: ArrayBuffer; extra?: Record<string, ArrayBuffer>;
    style?: string; data?: ArrayBuffer; password?: string | null;
    doc?: number; index?: number; width?: number; height?: number;
    pageWidth?: number; pageHeight?: number; rotate?: number; x?: number; y?: number;
    ranges?: [number, number][];
    limit?: number;
  }
  type Reply = Record<string, unknown> & { transfer?: Transferable[] };
  /** Worker の self (lib に dom を使うので、Worker の形を書いておく) */
  const ctx = self as unknown as {
    postMessage(m: unknown, transfer?: Transferable[]): void;
    onmessage: ((e: MessageEvent<Job>) => void) | null;
    QdPdfiumInit(o: { wasmBinary: ArrayBuffer }): Promise<Wrapped>;
  };

  let M: Wrapped = null!;  // 包んだ関数群 (QdPdfiumInit の戻り値。【変更 0.1130】@embedpdf/engine-runtime-wasm32 3.6.0)。init の後に使う
  let P: Emscripten | null = null;   // emscripten の Module
  let fontBytes: Uint8Array | null = null;
  let serifBytes: Uint8Array | null = null;          // 同梱の明朝 (0.192)
  const extraFonts = new Map<string, Uint8Array>();   // 'serif-400' など → Uint8Array (ネットから取ってきた書体)
  const asked = new Set<string>();        // needFont を知らせた種類
  const docs = new Map<number, Doc>();  // id → {ptr, handle}
  let nextDoc = 1;
  const queue: Job[] = [];
  const cancelled = new Set<number>();
  let pumping = false;

  const em = () => P!;   // init の後に使う
  const heap = () => em().HEAPU8;
  const malloc = (n: number) => em().wasmExports.malloc(n);
  const free = (p: number) => { if (p) em().wasmExports.free(p); };
  // 【変更 0.1242】使われていなかった cstr (0 終わりの UTF-8 を読む) を消した。書体名は faceNames が読む

  // ---- 日本語の代わりの書体 (FPDF_SYSFONTINFO を JS で作る) ----------------------------------------
  // PDF に書体が埋め込まれていない日本語 (MS 明朝・MS ゴシックの指定だけ、など) は、PDFium が
  // MapFont で書体を求めてくる。日本語 (文字集合 128 = Shift_JIS) か日本語の書体名のときだけ、
  // 日本語の書体を渡す。それ以外は 0 を返し、PDFium 内蔵の欧文書体に任せる。
  // 【変更 0.187】求められた書体を「明朝かゴシックか」「太字か」で 4 種類に分ける。その種類を
  // ネットから取ってきてあれば (extraFonts) それを渡し、無ければ同梱のゴシック (0.1129 から BIZ UDゴシック) を渡して、
  // メインスレッドへ needFont で知らせる (ネットに繋がっていれば取ってきて描き直す)。
  // 同梱で足りる「ゴシック・標準の太さ」は知らせない。
  // 【変更 0.192】明朝の標準の太さも同梱した (Noto Serif JP。【変更 0.1126】BIZ UD明朝に替えた)。明朝の太字は、取ってくるまで同梱の明朝を
  // 太らせて描く (PDFium が太さを足す)。
  const JP_FACE = /mincho|gothic|明朝|ゴシック|ming|kaku|maru|hei|hg|ipa|osaka|meiryo|メイリオ|yu ?(gothic|mincho)|ryumin|midashi|jun|ms ?(p|ui)?(mincho|gothic)|教科書|丸/i;
  const SANS_FACE = /gothic|ゴシック|kaku|maru|丸|meiryo|メイリオ|sans|midashi.?go|jun|osaka|ud ?(角|kaku)/i;
  const SERIF_FACE = /mincho|明朝|ming|heiseimin|serif|ryumin|教科書|kyokasho|song|midashi.?mi|batang/i;
  let sjis: TextDecoder | null = null;
  try { sjis = new TextDecoder('shift_jis'); } catch (e) {}
  // 書体名は UTF-8 のことも Shift_JIS のバイト列 (ＭＳ 明朝 など) のこともあるので、両方で読む
  function faceNames(ptr: number) {
    if (!ptr) return '';
    const h = heap();
    let e = ptr;
    while (h[e]) e++;
    const bytes = h.subarray(ptr, e);
    let t = new TextDecoder('utf-8').decode(bytes);
    if (sjis) { try { t += '\n' + sjis.decode(bytes); } catch (err) {} }
    return t;
  }
  function styleOf(face: string, weight: number, pitch: number) {
    let serif: boolean;
    if (SANS_FACE.test(face)) serif = false;
    else if (SERIF_FACE.test(face)) serif = true;
    else serif = (pitch & 0xF0) === 0x10;   // 名前で分からなければ FontDescriptor の Serif 指定 (FF_ROMAN)
    return (serif ? 'serif' : 'sans') + '-' + (weight >= 600 ? 700 : 400);
  }
  function setupFonts() {
    const SIZE = 36;
    const st = malloc(SIZE);
    for (let i = 0; i < SIZE; i++) em().setValue(st + i, 0, 'i8');
    const handles = new Map<number, FontHandle>();
    let next = 1;
    const fn = (f: (...args: number[]) => number | void, sig: string) => em().addFunction(f, sig);
    const set = (off: number, v: number) => em().setValue(st + off, v, 'i32');
    // 種類に合う書体の印を作る。名前は PDFium が書体を覚えておく鍵になるので、中身ごとに変える。
    function handleFor(style: string, charset: number) {
      let bytes: Uint8Array | null | undefined = extraFonts.get(style), name = 'QdNoto-' + style;
      if (!bytes) {
        const serif = style.startsWith('serif') && serifBytes;
        bytes = serif ? serifBytes : fontBytes;
        name = serif ? 'QdBizUDMincho-CP932' : 'QdBizUDGothic-CP932';   // 【変更 0.1126】明朝は BIZ UD明朝。【変更 0.1129】ゴシックは BIZ UDゴシック
        if (style !== 'sans-400' && style !== 'serif-400' && !asked.has(style)) { asked.add(style); ctx.postMessage({ type: 'needFont', style }); }
      }
      if (!bytes) return 0;
      const h = next++;
      handles.set(h, { charset, bytes, name });
      return h;
    }
    set(0, 1);
    set(4, fn(() => {}, 'vi'));
    set(8, fn(() => {}, 'vii'));
    set(12, fn((_this, weight, _italic, charset, pitch, facePtr, exactPtr) => {
      const face = faceNames(facePtr);
      if (exactPtr) em().setValue(exactPtr, 0, 'i32');
      if (charset !== 128 && !JP_FACE.test(face)) return 0;
      return handleFor(styleOf(face, weight, pitch), charset);
    }, 'iiiiiiii'));
    set(16, fn((_this, facePtr) => {
      const face = faceNames(facePtr);
      if (!JP_FACE.test(face)) return 0;
      return handleFor(styleOf(face, 400, 0), 128);
    }, 'iii'));
    set(20, fn((_this, h, table, buf, size) => {
      const x = handles.get(h);
      if (!x || table !== 0) return 0;
      if (buf && size >= x.bytes.length) heap().set(x.bytes, buf);
      return x.bytes.length;
    }, 'iiiiii'));
    // GetFaceName: 0 終わりの名前。戻り値は 0 を含めた長さ
    set(24, fn((_this, h, buf, size) => {
      const x = handles.get(h);
      if (!x) return 0;
      const n = x.name.length + 1;
      if (buf && size >= n) { for (let i = 0; i < x.name.length; i++) em().setValue(buf + i, x.name.charCodeAt(i), 'i8'); em().setValue(buf + n - 1, 0, 'i8'); }
      return n;
    }, 'iiiii'));
    set(28, fn((_this, h) => { const x = handles.get(h); return x ? x.charset : 0; }, 'iii'));
    set(32, fn((_this, h) => { handles.delete(h); }, 'vii'));
    M.FPDF_SetSystemFontInfo(st);
  }

  function doc(id: number | undefined) {
    const d = docs.get(id ?? 0);
    if (!d) throw new Error('PDF の文書が閉じられています。');
    return d;
  }
  // 【変更 0.1111】フォームのある PDF は、ページを開いた後と閉じる前に、フォームの仕組みに知らせる
  //   (知らせたページで、外観の無い欄の外観を PDFium が作る)
  function withPage<T>(id: number | undefined, index: number | undefined, f: (page: number, d: Doc) => T): T {
    const d = doc(id);
    index = index ?? 0;
    const page = M.FPDF_LoadPage(d.handle, index);
    if (!page) throw new Error((index + 1) + ' ページを読み込めませんでした。');
    if (d.form) M.FORM_OnAfterLoadPage(page, d.form);
    if (d.form && d.needAP && !d.apDone.has(index)) { d.apDone.add(index); remakeAP(page); }
    try { return f(page, d); } finally {
      if (d.form) M.FORM_OnBeforeClosePage(page, d.form);
      M.FPDF_ClosePage(page);
    }
  }
  // 【追加 0.1130】/NeedAppearances true の文書は、欄の外観をページごとに 1 回作り直す。2.15.1 の PDFium は欄を読み込むときに
  //   自分で作り直していたが、3.x (@embedpdf/engine-runtime-wasm32) は作り直さず古い外観 (/AP) のまま描くので、EPDFAnnot_GenerateFormFieldAP で頼む
  function remakeAP(page: number) {
    try {
      const n = M.FPDFPage_GetAnnotCount(page);
      for (let i = 0; i < n; i++) {
        const a = M.FPDFPage_GetAnnot(page, i);
        if (!a) continue;
        try { if (M.FPDFAnnot_GetSubtype(a) === 20) M.EPDFAnnot_GenerateFormFieldAP(a); }   // 20 = FPDF_ANNOT_WIDGET
        finally { M.FPDFPage_CloseAnnot(a); }
      }
    } catch (e) { /* 作り直せなければ、元の外観のまま描く */ }
  }
  // 【追加 0.1111】フォーム (AcroForm) の欄を描く仕組みを用意する。FPDF_RenderPageBitmap は、外観 (/AP) の無い欄や、
  //   NeedAppearances で「見る側が外観を作る」とした欄の値を描かない。Acrobat などは値を描くので、受注者が入れた値が
  //   Qolédé だけ空欄に見えていた。PDFium の FORM の仕組み (JavaScript は動かさない作り) を開き、描いた後に FPDF_FFLDraw で欄を重ねる。
  //   欄の強調 (薄い青) は付けない (印刷の見え方に合わせる)。用意できなければ、これまでどおり欄を描かずに続ける
  // 【変更 0.1130】0.1129 までは @embedpdf/pdfium 2.15.1 の PDFiumExt_OpenFormFillInfo などを使っていた。3.x の PDFium には無いので、
  //   FPDF_FORMFILLINFO (版 2。呼び戻しは全部 0 = PDFium は空の呼び戻しを飛ばす) を自分で作って FPDFDOC_InitFormFillEnvironment に渡す
  const FORM_INFO_SIZE = 512;   // wasm32 の FPDF_FORMFILLINFO (版 2) は 200 バイトに満たない。余裕を見て 0 で埋める
  function openForm(handle: number) {
    let info = 0;
    try {
      if (!(M.FPDF_GetFormType(handle) > 0)) return null;   // 0 = フォームなし。2・3 = XFA (PDFium は XFA 抜きの作りなので AcroForm として扱う)
      info = malloc(FORM_INFO_SIZE);
      if (!info) return null;
      heap().fill(0, info, info + FORM_INFO_SIZE);
      em().setValue(info, 1, 'i32');   // version (1 = XFA なし。2.15.1 の PDFiumExt_OpenFormFillInfo と同じ)
      const form = M.FPDFDOC_InitFormFillEnvironment(handle, info);
      if (!form) { free(info); return null; }
      M.FPDF_RemoveFormFieldHighlight(form);
      let needAP = false;   // 【追加 0.1130】/NeedAppearances (欄の一覧 (model) から聞く。文書を渡すと常に true が返る)
      try { const mdl = M.EPDFForm_LoadModel(handle); if (mdl) { needAP = !!M.EPDFForm_GetNeedAppearances(mdl); M.EPDFForm_CloseModel(mdl); } } catch (e) { /* 分からなければ作り直さない */ }
      return { form, info, needAP };
    } catch (e) {
      if (info) free(info);
      return null;
    }
  }
  function closeForm(d: Doc) {
    if (!d.form) return;
    try { M.FPDFDOC_ExitFormFillEnvironment(d.form); free(d.formInfo); } catch (e) { /* 片付けの失敗は無視する */ }
    d.form = 0;
  }
  function metaText(handle: number, tag: string) {
    const n = M.FPDF_GetMetaText(handle, tag, 0, 0);
    if (!n || n <= 2) return '';
    const p = malloc(n);
    try {
      M.FPDF_GetMetaText(handle, tag, p, n);
      return new TextDecoder('utf-16le').decode(heap().subarray(p, p + n - 2));
    } finally { free(p); }
  }

  // 【追加 0.3341】PDFium の「UTF-16LE の文字を buf に書き、終わりの 0 を含むバイト数を返す」関数から文字を読む (添付の名前・日時)
  function wideText(get: (p: number, n: number) => number) {
    const n = get(0, 0);
    if (!n || n <= 2) return '';
    const p = malloc(n);
    try { get(p, n); return new TextDecoder('utf-16le').decode(heap().subarray(p, p + n - 2)); }
    finally { free(p); }
  }

  const jobs: Record<string, (m: Job) => Reply | Promise<Reply>> = {
    async init(m) {
      fontBytes = m.font ? new Uint8Array(m.font) : null;
      serifBytes = m.serif ? new Uint8Array(m.serif) : null;
      if (m.extra) for (const k of Object.keys(m.extra)) extraFonts.set(k, new Uint8Array(m.extra[k]));
      M = await ctx.QdPdfiumInit({ wasmBinary: m.wasm! });
      P = M.pdfium;
      M.FPDF_InitLibrary();   // 【変更 0.1130】0.1129 までは PDFiumExt_Init (@embedpdf/pdfium 2.15.1 の独自の関数)
      setupFonts();
      return {};
    },
    open(m) {
      const u8 = new Uint8Array(m.data!);
      const ptr = malloc(u8.length || 1);
      if (!ptr) throw new Error('PDF を読み込む記憶域を確保できませんでした。');
      heap().set(u8, ptr);
      const handle = M.FPDF_LoadMemDocument(ptr, u8.length, m.password == null ? '' : String(m.password));
      if (!handle) {
        const code = M.FPDF_GetLastError();
        free(ptr);
        return { fail: code === 4 ? 'パスワードが必要です。' : code === 3 ? 'PDF として読めませんでした (壊れているか、PDF ではありません)。' :
          code === 5 ? 'この PDF の暗号化には対応していません。' : 'PDF を開けませんでした (エラー ' + code + ')。', code };
      }
      const id = nextDoc++;
      const f = openForm(handle);
      docs.set(id, { ptr, handle, form: f ? f.form : 0, formInfo: f ? f.info : 0, needAP: !!f?.needAP, apDone: new Set() });
      return { doc: id, numPages: M.FPDF_GetPageCount(handle), form: !!f };
    },
    page(m) {
      return withPage(m.doc, m.index, (page) => ({ width: M.FPDF_GetPageWidthF(page), height: M.FPDF_GetPageHeightF(page) }));
    },
    render(m) {
      const w = Math.max(1, Math.floor(m.width ?? 0)), h = Math.max(1, Math.floor(m.height ?? 0));
      return withPage(m.doc, m.index, (page, d) => {
        const bmp = M.FPDFBitmap_Create(w, h, 1);
        if (!bmp) throw new Error('描画用の画像を確保できませんでした (' + w + '×' + h + ')。');
        try {
          M.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xFFFFFFFF);
          // FPDF_ANNOT (注釈も描く) | FPDF_REVERSE_BYTE_ORDER (RGBA の順で受け取る)
          M.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, 0x01 | 0x10);
          if (d.form) M.FPDF_FFLDraw(d.form, bmp, page, 0, 0, w, h, 0, 0x01 | 0x10);   // 【追加 0.1111】フォームの欄
          const buf = M.FPDFBitmap_GetBuffer(bmp), stride = M.FPDFBitmap_GetStride(bmp);
          const out = new Uint8ClampedArray(w * h * 4);
          const hp = heap();
          if (stride === w * 4) out.set(hp.subarray(buf, buf + w * h * 4));
          else for (let y = 0; y < h; y++) out.set(hp.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
          return { rgba: out.buffer, width: w, height: h, transfer: [out.buffer] };
        } finally { M.FPDFBitmap_Destroy(bmp); }
      });
    },
    // 【追加 0.235】ページの一部だけを描く (PdfPane が見えている範囲を画面の画素ちょうどで描くため)。
    //   ページ全体を pageWidth×pageHeight 画素 (回したあとの向き) で描いたときの、左上 (x, y) から
    //   width×height の四角だけを返す。rotate は時計回りに 90 度ずつの回数 (0〜3)。
    //   開始位置を負にずらして PDFium に渡すと、ビットマップに入る部分だけが描かれる。
    region(m) {
      const w = Math.max(1, Math.floor(m.width ?? 0)), h = Math.max(1, Math.floor(m.height ?? 0));
      const pw = Math.max(1, Math.round(m.pageWidth ?? 0)), ph = Math.max(1, Math.round(m.pageHeight ?? 0));
      const rot = ((((m.rotate ?? 0) | 0) % 4) + 4) % 4;
      const x = Math.round(m.x ?? 0) || 0, y = Math.round(m.y ?? 0) || 0;
      return withPage(m.doc, m.index, (page, d) => {
        const bmp = M.FPDFBitmap_Create(w, h, 1);
        if (!bmp) throw new Error('描画用の画像を確保できませんでした (' + w + '×' + h + ')。');
        try {
          M.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xFFFFFFFF);
          // FPDF_ANNOT (注釈も描く) | FPDF_REVERSE_BYTE_ORDER (RGBA の順で受け取る)
          M.FPDF_RenderPageBitmap(bmp, page, -x, -y, pw, ph, rot, 0x01 | 0x10);
          if (d.form) M.FPDF_FFLDraw(d.form, bmp, page, -x, -y, pw, ph, rot, 0x01 | 0x10);   // 【追加 0.1111】フォームの欄
          const buf = M.FPDFBitmap_GetBuffer(bmp), stride = M.FPDFBitmap_GetStride(bmp);
          const out = new Uint8ClampedArray(w * h * 4);
          const hp = heap();
          if (stride === w * 4) out.set(hp.subarray(buf, buf + w * h * 4));
          else for (let r = 0; r < h; r++) out.set(hp.subarray(buf + r * stride, buf + r * stride + w * 4), r * w * 4);
          return { rgba: out.buffer, width: w, height: h, transfer: [out.buffer] };
        } finally { M.FPDFBitmap_Destroy(bmp); }
      });
    },
    meta(m) {
      const d = doc(m.doc);
      const info: Record<string, string> = {};
      for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate']) {
        const v = metaText(d.handle, k);
        if (v) info[k] = v;
      }
      const vp = malloc(4);
      let version = '';
      try { if (M.FPDF_GetFileVersion(d.handle, vp)) { const v = em().getValue(vp, 'i32'); if (v > 0) version = Math.floor(v / 10) + '.' + (v % 10); } }
      finally { free(vp); }
      return { info, version };
    },
    // 【追加 0.1061】しおり (目次)。PdfPane のしおりの欄と、簡易整合確認の「しおりの有無」に使う。
    //   行き先は、しおりの /Dest か、/A の GoTo の行き先。名前で指す行き先も PDFium が引いてくれる。
    //   壊れた PDF で輪になっていても止まるよう、1 度見たしおりは見ない。深さ OUTLINE_DEPTH、件数 OUTLINE_MAX まで
    outline(m) {
      const d = doc(m.doc);
      const OUTLINE_DEPTH = 12, OUTLINE_MAX = 5000;
      const seen = new Set<number>();
      let truncated = false;
      const titleOf = (bm: number) => {
        const n = M.FPDFBookmark_GetTitle(bm, 0, 0);
        if (!n || n <= 2) return '';
        const p = malloc(n);
        try { M.FPDFBookmark_GetTitle(bm, p, n); return new TextDecoder('utf-16le').decode(heap().subarray(p, p + n - 2)); }
        finally { free(p); }
      };
      const pageOf = (bm: number) => {
        let dest = M.FPDFBookmark_GetDest(d.handle, bm);
        if (!dest) {
          const act = M.FPDFBookmark_GetAction(bm);
          if (act && M.FPDFAction_GetType(act) === 1) dest = M.FPDFAction_GetDest(d.handle, act);   // 1 = PDFACTION_GOTO
        }
        return dest ? M.FPDFDest_GetDestPageIndex(d.handle, dest) : -1;
      };
      interface Item { title: string; page: number; items: Item[] }
      const walk = (parent: number, depth: number): Item[] => {
        const out: Item[] = [];
        let bm = M.FPDFBookmark_GetFirstChild(d.handle, parent);
        while (bm) {
          if (seen.has(bm)) break;
          if (seen.size >= OUTLINE_MAX) { truncated = true; break; }
          seen.add(bm);
          const it: Item = { title: titleOf(bm), page: pageOf(bm), items: [] };
          if (depth < OUTLINE_DEPTH) it.items = walk(bm, depth + 1);
          else if (M.FPDFBookmark_GetFirstChild(d.handle, bm)) truncated = true;
          out.push(it);
          bm = M.FPDFBookmark_GetNextSibling(d.handle, bm);
        }
        return out;
      };
      const items = walk(0, 0);
      return { items, truncated, pageMode: M.FPDFDoc_GetPageMode(d.handle) };
    },
    // 【追加 0.1061】暗号化と許可。開くときのパスワードが要る PDF は open で分かる (code 4)。ここで分かるのは、所有者のパスワードだけで
    //   印刷・変更・写しなどを止めている PDF。perms は PDF の /P (32 ビット。符号なしにして返す)。暗号化していなければ revision は -1
    security(m) {
      const d = doc(m.doc);
      return { revision: M.FPDF_GetSecurityHandlerRevision(d.handle), perms: M.FPDF_GetDocPermissions(d.handle) >>> 0 };
    },
    // 【追加 0.3341】文書に添付されたファイル (/Names の /EmbeddedFiles) の目次。名前・大きさ・更新日時 (/Params の /ModDate) だけで、中身は読まない。
    //   壊れた PDF で数がおかしくても止まるよう、ATTACH_MAX 件まで。大きさが分からない (中身の流れが無い) ものは -1
    attachments(m) {
      const d = doc(m.doc);
      const ATTACH_MAX = 1000;
      const total = Math.max(0, M.FPDFDoc_GetAttachmentCount(d.handle) | 0);
      const items: { index: number; name: string; size: number; mod: string }[] = [];
      const out = malloc(4);
      try {
        for (let i = 0; i < Math.min(total, ATTACH_MAX); i++) {
          const a = M.FPDFDoc_GetAttachment(d.handle, i);
          if (!a) continue;
          em().setValue(out, 0, 'i32');
          const size = M.FPDFAttachment_GetFile(a, 0, 0, out) ? em().getValue(out, 'i32') >>> 0 : -1;
          items.push({ index: i, name: wideText((p, n) => M.FPDFAttachment_GetName(a, p, n)), size,
            mod: wideText((p, n) => M.FPDFAttachment_GetStringValue(a, 'ModDate', p, n)) });
        }
      } finally { free(out); }
      return { items, total };
    },
    // 【追加 0.3341】添付ファイルの中身。大きさを先に聞き、limit を超えれば読まない (WASM のメモリーを使い切らないため)
    attachment(m) {
      const d = doc(m.doc);
      const a = M.FPDFDoc_GetAttachment(d.handle, m.index ?? -1);
      if (!a) throw new Error('添付ファイルが見つかりません。');
      const name = wideText((p, n) => M.FPDFAttachment_GetName(a, p, n));
      const out = malloc(4);
      try {
        em().setValue(out, 0, 'i32');
        if (!M.FPDFAttachment_GetFile(a, 0, 0, out)) throw new Error('添付ファイルの中身がありません。');
        const size = em().getValue(out, 'i32') >>> 0;
        if (m.limit != null && size > m.limit) return { tooBig: size, name };
        const p = malloc(size || 1);
        if (!p) throw new Error('添付ファイルを読む記憶域を確保できませんでした。');
        try {
          if (!M.FPDFAttachment_GetFile(a, p, size, out)) throw new Error('添付ファイルの中身を読めませんでした (圧縮が壊れているかもしれません)。');
          const data = heap().slice(p, p + Math.min(size, em().getValue(out, 'i32') >>> 0));
          return { data: data.buffer, name, transfer: [data.buffer] };
        } finally { free(p); }
      } finally { free(out); }
    },
    // 【追加 0.1069】ページの文字 (全文検索)。文字の並び (FPDFText_GetText) をそのまま返す。文字の数は PAGE_TEXT_MAX まで
    text(m) {
      const PAGE_TEXT_MAX = 200000;
      return withPage(m.doc, m.index, (page) => {
        const tp = M.FPDFText_LoadPage(page);
        if (!tp) return { text: '' };
        try {
          const n = Math.min(M.FPDFText_CountChars(tp), PAGE_TEXT_MAX);
          if (!(n > 0)) return { text: '' };
          const p = malloc((n + 1) * 2);
          try {
            const got = M.FPDFText_GetText(tp, 0, n, p);
            return { text: got > 1 ? new TextDecoder('utf-16le').decode(heap().subarray(p, p + (got - 1) * 2)) : '' };
          } finally { free(p); }
        } finally { M.FPDFText_ClosePage(tp); }
      });
    },
    // 【追加 0.1069】文字の並びの範囲 ([始まり, 長さ] の並び。text の何文字目か) を囲む四角 (左下が原点の pt)。
    //   見つけた所に印を付けるため。範囲は RECT_RANGES 個、四角は 1 つの範囲で RECT_MAX 個まで
    // 【修正 0.1891】四角は、画面に出すページ (page で返す幅・高さ。/Rotate で回し、/CropBox で切ったもの) の座標にして返す。
    //   0.1890 までは FPDFText_GetRect の値 (回す前・切る前のページの座標) をそのまま返し、/Rotate 90 のページ (横向きの図面を
    //   縦の用紙に入れた PDF に多い) や、/CropBox の左下が 0,0 でないページでは、印がずれたりページの外に出たりした。
    //   描くとき (FPDF_RenderPageBitmap) と同じ置き方 (FPDF_PageToDevice) で写す。1/64 pt まで
    textRects(m) {
      const RECT_RANGES = 500, RECT_MAX = 50, K = 64;
      return withPage(m.doc, m.index, (page) => {
        const tp = M.FPDFText_LoadPage(page);
        if (!tp) return { rects: [] };
        const buf = malloc(32), dev = malloc(8);
        const W = M.FPDF_GetPageWidthF(page), H = M.FPDF_GetPageHeightF(page);
        const sx = Math.max(1, Math.round(W * K)), sy = Math.max(1, Math.round(H * K));
        /** ページの座標の点 → 画面に出すページの座標 (左下が原点の pt) */
        const shown = (x: number, y: number): [number, number] => {
          M.FPDF_PageToDevice(page, 0, 0, sx, sy, 0, x, y, dev, dev + 4);
          return [em().getValue(dev, 'i32') / K, H - em().getValue(dev + 4, 'i32') / K];
        };
        try {
          const out: number[][][] = [];
          for (const [st, len] of (m.ranges || []).slice(0, RECT_RANGES)) {
            const one: number[][] = [];
            const n = M.FPDFText_CountRects(tp, st | 0, len | 0);
            for (let i = 0; i < Math.min(n, RECT_MAX); i++) {
              if (!M.FPDFText_GetRect(tp, i, buf, buf + 8, buf + 16, buf + 24)) continue;
              const a = shown(em().getValue(buf, 'double'), em().getValue(buf + 8, 'double'));
              const c = shown(em().getValue(buf + 16, 'double'), em().getValue(buf + 24, 'double'));
              // 回すと左右・上下が入れ替わるので、[左, 上, 右, 下] に並べ直す
              one.push([Math.min(a[0], c[0]), Math.max(a[1], c[1]), Math.max(a[0], c[0]), Math.min(a[1], c[1])]);
            }
            out.push(one);
          }
          return { rects: out };
        } finally { free(buf); free(dev); M.FPDFText_ClosePage(tp); }
      });
    },
    close(m) {
      const d = docs.get(m.doc ?? 0);
      if (d) { docs.delete(m.doc ?? 0); closeForm(d); M.FPDF_CloseDocument(d.handle); free(d.ptr); }
      return {};
    },
    mem() {
      const h = P && P.HEAPU8;
      return { bytes: h ? h.buffer.byteLength : 0 };
    }
  };

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length) {
        // 取り消しの知らせが後ろに届いていれば先に受け取れるよう、1 件ごとに一息つく
        await new Promise(r => setTimeout(r, 0));
        const m = queue.shift()!;
        if (cancelled.delete(m.id)) { ctx.postMessage({ id: m.id, cancelled: true }); continue; }
        try {
          const r = await jobs[m.cmd](m);
          const transfer = r.transfer || [];
          delete r.transfer;
          ctx.postMessage(Object.assign({ id: m.id }, r), transfer);
        } catch (e) {
          const msg = String((e as { message?: unknown } | null)?.message || e);
          const fatal = !(e instanceof Error) || (typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError) || /abort|out of memory/i.test(msg);
          ctx.postMessage({ id: m.id, error: msg, fatal });
        }
      }
    } finally { pumping = false; }
  }
  ctx.onmessage = (e) => {
    const m = e.data;
    // 【変更 0.212】まだ並んでいる仕事の取り消しだけ覚える。済んだ仕事の番号が貯まり続けていた
    if (m.cmd === 'cancel') { if (m.target != null && queue.some(q => q.id === m.target)) cancelled.add(m.target); return; }
    if (m.cmd === 'font') { if (m.style && m.data) extraFonts.set(m.style, new Uint8Array(m.data)); return; }
    queue.push(m);
    pump();
  };
})();
