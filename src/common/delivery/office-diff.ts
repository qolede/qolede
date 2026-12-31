// 【追加 0.1046】2 つの納品の比べ合わせで、中身の違う PDF・Word・Excel の「どこが違うか」を短い文にする (使う人の目で通しで使った確認_1011 の #9)。
// 0.1045 までは管理ファイル (XML) のほかは「大きさ: …」だけで、同じ内容で作り直しただけの PDF も、どこを直した文書かも分からなかった。
//   ・PDF: ページ数・ページごとの用紙・文書の情報 (表題・作成者・作成ソフト・PDF 変換・作成日時・更新日時)。文字は比べない (描画エンジンに文字を取り出す口が無い)
//   ・Word (docx): 段落の文字。前後の同じ所を除き、違う段落を並べる
//   ・Excel (xlsx): シートの有無と、セルの値 (共有文字列・数式の結果の値)。数式そのものは比べない
// ここは文字 (XML) と数だけを受け取る純粋な関数。書庫・PDF を開くのは呼ぶ側 (app/delivery/delivery-compare)
// 【変更 0.10713】違いの文を作る所 (pdfDiff・seqDiff・xlsxDiff と delivery-diff の xmlDiff の比べ) は rust/kernels/src/office/common/office_diff.rs。
//   ここは文字と数を DiffArgs で並べて渡し、返った文を受け取るだけ。【変更 0.11946】xlsx の XML から文字を取り出す所も Rust (xlsx_text.rs)。
//   0.10712 までの TypeScript は tests/unit/ref/office-diff-ts.ts・delivery-diff-ts.ts (試験 wasm-kernels-10713 が比べる)。
import { xmlParagraphs } from './fulltext';   // 【変更 0.1151】0.1150 までは写しがあり、範囲の外の文字参照 (&#x110000; など) で RangeError になった
import { resolvePart } from '../text/ooxml-escape';   // 【追加 0.3481】
import { f64Bytes, kernelsF64, kernelsTextExact, takeResult, utf16Bytes, withKernels, type KernelsExports } from '../wasm/kernels';

// 【追加 0.10713】部品に渡す文字と数の並び。文字は UTF-16 の単位をつないだ 1 つの並び (pool) に入れ、形 (shape) には長さ (null は -1) を置く
export class DiffArgs {
  private pool: string[] = [];
  private poolLen = 0;
  readonly shape: number[] = [];
  num(v: number): this { this.shape.push(v); return this; }   // 数を足す
  str(v: string | null): this {   // 文字を足す (null なら -1)
    if (v === null) { this.shape.push(-1); return this; }
    this.pool.push(v); this.poolLen += v.length; this.shape.push(v.length);
    return this;
  }
  list(a: string[]): this { this.num(a.length); for (const x of a) this.str(x); return this; }   // 文字の並びを、数を先に付けて足す
  /* 【追加 0.11946】部品の fn を呼び、返った JSON を読む */
  json<T>(fn: (k: KernelsExports, pool: number, poolLen: number, shape: number, shapeLen: number) => void): T {
    return this.run((k, ...v) => { fn(k, ...v); return JSON.parse(new TextDecoder().decode(takeResult(k))) as T; });
  }
  /* 【追加 0.11946】並びを部品に置いて fn を呼び、その答えを返す */
  run<T>(fn: (k: KernelsExports, pool: number, poolLen: number, shape: number, shapeLen: number) => T): T {
    const u = new Uint16Array(this.poolLen);
    let at = 0;
    for (const s of this.pool) { for (let i = 0; i < s.length; i++) u[at + i] = s.charCodeAt(i); at += s.length; }
    return withKernels((k, put) => fn(k, put(new Uint8Array(u.buffer)).ptr, u.length, put(f64Bytes(this.shape)).ptr, this.shape.length));
  }
  /* 部品の fn を呼び、返った (位置, 長さ) の並びと文を read に渡す */
  call<T>(fn: (k: KernelsExports, pool: number, poolLen: number, shape: number, shapeLen: number) => number | void, read: (r: number | void, f: Float64Array, text: (p: number, n: number) => string) => T): T {
    return this.run((k, ...v) => {
      const r = fn(k, ...v);
      try { return read(r, kernelsF64(k).slice(), kernelsTextExact(k)); } finally { k.f64_free(); k.text_free(); }
    });
  }
}
/* 部品が返した文の並び */
const lines = (_r: number | void, f: Float64Array, text: (p: number, n: number) => string): string[] => {
  const out: string[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push(text(f[i]!, f[i + 1]!));
  return out;
};

// ---- PDF -----------------------------------------------------------------------------------------------
export interface PdfSummary { pages: number; papers: string[]; info: Record<string, string>; }   // 比べるための PDF のあらまし
const PDF_INFO: [string, string][] = [['Title', '表題'], ['Author', '作成者'], ['Creator', '作成ソフト'], ['Producer', 'PDF 変換'], ['CreationDate', '作成日時'], ['ModDate', '更新日時']];   // 見出しの名前は rust の office_diff.rs の PDF_INFO と同じ順
// 2 つの PDF のページ数・用紙・文書の情報の違いを文にする (【変更 0.10713】文は Rust の diff_pdf)
export function pdfDiff(a: PdfSummary, b: PdfSummary): string[] {
  const g = new DiffArgs().num(a.pages).num(b.pages).list(a.papers).list(b.papers);
  for (const x of [a, b]) for (const [k] of PDF_INFO) g.str(x.info[k] || '');
  return g.call((k, ...v) => k.diff_pdf(...v), lines);
}

// ---- Word (docx) -------------------------------------------------------------------------------------
/* word/document.xml の段落の文字 (空の段落は除く)。表の中の段落も、出てくる順に並べる。
 *  【変更 0.1871】段落の中の段落 (文字の箱 w:txbxContent。Word は段落の中の図形として置く) を数えて、段落の始まりの順に並べる。
 *  0.1870 までは「<w:p から次の </w:p> まで」を 1 段落としたので、箱の中の段落の終わりで外の段落が切れ、箱より後ろの外の段落の文字
 *  (箱を段落の頭に置いたときは、その段落の文字のほぼすべて) が本文で探す・比べ合わせに入らなかった。互換の写し (mc:Fallback の VML の箱。
 *  mc:Choice の箱と同じ文字) は 2 度数えないよう除く (33 回目のレビュー R3) */
export function docxParagraphs(xml: string): string[] {
  // 【変更 0.1911】空の要素 (<w:del …/>) は、そこだけを除く。0.1910 までは「<w:del から次の </w:del> まで」を除いたので、
  //   段落記号の削除の印 (w:pPr/w:rPr の中の <w:del …/>。変更履歴を残して段落をつなぐと Word が書く) があると、その段落から
  //   次の削除 (</w:del>) までの本文 (間の段落すべて) が、本文で探す・比べ合わせに入らなかった (35 回目のレビュー R1)
  // 【変更 0.3481】変更履歴の「移動元」(w:moveFrom。移動先の w:moveTo と同じ文字) も除く。0.2480 までは移動した文が 2 回入った。
  //   簡易表示 (office-core/common/page-flow) と mammoth は移動元を描かない (OOXML を OSS と比べた結果_20261212 の E2)。
  //   moveFromRangeStart などの印は名前が続くので \b で外れる
  const body = xml.replace(/<w:(del|moveFrom|instrText)\b[^>]*?(?:\/>|>[\s\S]*?<\/w:\1>)/g, '')   // 削除した変更履歴・フィールドの命令は文字に入れない
    .replace(/<mc:Fallback\b[^>]*?(?:\/>|>[\s\S]*?<\/mc:Fallback>)/g, '');
  return xmlParagraphs(body, 'w', true);
}
/* 2 つの並び (段落など) の違い。前と後ろの同じ所を除いた残りを、何番目かとともに並べる (【変更 0.10713】文は Rust の diff_seq) */
export function seqDiff(a: string[], b: string[], what: string): string[] {
  return new DiffArgs().list(a).list(b).str(what).call((k, ...v) => k.diff_seq(...v), lines);
}

// ---- Excel (xlsx) -------------------------------------------------------------------------------------
// 【変更 0.11946】XML から文字を取り出す所は rust/kernels の xlsx_text.rs。0.11945 までの TypeScript (正規表現) は tests/unit/ref/small-11946/office-diff.ts、
//   同じ結果かは wasm-kernels-11946 が比べる。表示用の読み (rust の xlsx.rs) と違い、XML を木にせず、要る要素を文字のまま探す
/* XML (1 つか 2 つ) を UTF-16 で部品に渡し、返った数の並びと文を読む */
function xlsxText<T>(xmls: string[], fn: (k: KernelsExports, a: number[]) => void, read: (f: Float64Array, text: (p: number, n: number) => string) => T): T {
  return withKernels((k, put) => {
    fn(k, xmls.flatMap(x => [put(utf16Bytes(x)).ptr, x.length]));
    try { return read(kernelsF64(k).slice(), kernelsTextExact(k)); } finally { k.f64_free(); k.text_free(); }
  });
}
/* xl/sharedStrings.xml の文字列 (書式付きの文字列は文字だけをつなぐ。空の <si/> も 1 つに数える。ふりがなは除く) */
export function xlsxSharedStrings(xml: string): string[] {
  return xlsxText([xml], (k, [p, n]) => k.xlsx_text_shared(p, n), (f, t) => lines(0, f, t));
}
/* xl/workbook.xml と xl/_rels/workbook.xml.rels から、シートの名前と中身の場所 (xl/ からの道筋) */
// 【変更 0.3481】Target はブックの部品 (base) から解く (../ や xl 以外の置き場も。0.2480 までは xl/ の下とみなした)
export function xlsxSheets(workbook: string, rels: string, base = 'xl/workbook.xml'): { name: string; path: string }[] {
  const v = xlsxText([workbook, rels], (k, [w, wn, r, rn]) => k.xlsx_text_sheets(w, wn, r, rn), (f, t) => lines(0, f, t));
  return v.flatMap((name, i) => i % 2 ? [] : [{ name, path: resolvePart(base, v[i + 1]) }]);
}
/* 【追加 0.3481】数値のセルを表示の文字にする口 (書式の番号 s → 文字。null なら保存した値のまま)。表示形式は office-core/numfmt なので、呼ぶ側 (app) が渡す */
export type XlsxCellFormat = (v: number, s: number) => string | null;
/* シートの XML のセルの値 (番地 → 文字)。空のセルは入れない。番地 (c の r・row の r) は省いてよい決まり (ECMA-376 の 18.3.1.4・18.3.1.73) なので、
 *  省いたものは前の行・前のセルの次とする。数は fmt があれば書式を当てる (日付が 45383 でなく 2024/4/1 で探せる) */
export function xlsxCells(xml: string, shared: string[], fmt?: XlsxCellFormat | null): Map<string, string> {
  return xlsxText([xml], (k, [p, n]) => k.xlsx_text_cells(p, n, fmt ? 1 : 0), (f, t) => {
    const out = new Map<string, string>();
    for (let i = 0; i < f.length; i += 7) {
      const v = f[i] === 1 ? shared[f[i + 5]] ?? '' : (f[i] === 2 ? fmt!(f[i + 5], f[i + 6]) : null) ?? t(f[i + 3], f[i + 4]);
      if (v !== '') out.set(t(f[i + 1], f[i + 2]), v);
    }
    return out;
  });
}
/* 【追加 0.3481】xl/styles.xml の cellXfs の表示形式の番号 (s の順) と、自前の表示形式 (numFmts)。数値のセルを表示の文字にするのに使う (I3) */
export function xlsxNumFmts(xml: string): { xf: number[]; custom: Map<number, string> } {
  return xlsxText([xml], (k, [p, n]) => k.xlsx_text_numfmts(p, n), (f, t) => {
    const custom = new Map<number, string>(), e = 1 + f[0] * 3;
    for (let i = 1; i < e; i += 3) custom.set(f[i], t(f[i + 1], f[i + 2]));
    return { xf: Array.from(f.subarray(e)), custom };
  });
}
/* 【追加 0.3481】セルのコメント (xl/comments*.xml。ふりがなは除く) と、スレッドのコメント (threadedComments の text) の文字 (I2) */
export function xlsxCommentTexts(xml: string): string[] {
  return xlsxText([xml], (k, [p, n]) => k.xlsx_text_comments(p, n), (f, t) => lines(0, f, t));
}
/* 【変更 0.3481】extra: シートの図形の文字・コメント (あれば、出てくる順に比べる。I2) */
export interface XlsxSheetText { name: string; cells: Map<string, string>; extra?: string[]; }
// 2 つのブックのシートとセルの違いを文にする (多ければ数だけ)。【変更 0.10713】文は Rust の diff_xlsx (番地の並べ方・図形とコメントの文字の並びも)
export function xlsxDiff(a: XlsxSheetText[], b: XlsxSheetText[]): string[] {
  const g = new DiffArgs();
  for (const side of [a, b]) {
    g.num(side.length);
    for (const s of side) {
      g.str(s.name).num(s.cells.size);
      for (const [r, v] of s.cells) g.str(r).str(v);
      g.list(s.extra || []);
    }
  }
  return g.call((k, ...v) => k.diff_xlsx(...v), (r, f, text) => {
    if (r === -1) throw new TypeError('セルの番地が A1 の形ではありません');
    return lines(r, f, text);
  });
}
