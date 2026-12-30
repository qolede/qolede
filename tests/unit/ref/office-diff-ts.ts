// 【追加 0.10713】0.10712 までの src/common/office-diff.ts を凍結した (違いの文を rust/kernels/src/office_diff.rs に移した前の版)。import の位置だけ直した。直さない。
// 【追加 0.1046】2 つの納品の比べ合わせで、中身の違う PDF・Word・Excel の「どこが違うか」を短い文にする (使う人の目で通しで使った確認_1011 の #9)。
// 0.1045 までは管理ファイル (XML) のほかは「大きさ: …」だけで、同じ内容で作り直しただけの PDF も、どこを直した文書かも分からなかった。
//   ・PDF: ページ数・ページごとの用紙・文書の情報 (表題・作成者・作成ソフト・PDF 変換・作成日時・更新日時)。文字は比べない (描画エンジンに文字を取り出す口が無い)
//   ・Word (docx): 段落の文字。前後の同じ所を除き、違う段落を並べる
//   ・Excel (xlsx): シートの有無と、セルの値 (共有文字列・数式の結果の値)。数式そのものは比べない
// ここは文字 (XML) と数だけを受け取る純粋な関数。書庫・PDF を開くのは呼ぶ側 (app/delivery/delivery-compare)
import { decodeXmlEntities, xmlParagraphs } from './text-11973/small';   // 【変更 0.1151】0.1150 までは写しがあり、範囲の外の文字参照 (&#x110000; など) で RangeError になった
import { clipText } from '../../../src/common/text/clip';   // 【追加 0.1971】
import { resolvePart, unescapeX } from '../../../src/common/text/ooxml-escape';   // 【追加 0.3481】

const DIFF_MAX = 8;   // 1 つのファイルで並べる違いの数

const clip = (s: string, n = 40) => clipText(s, n);   // 【変更 0.1971】common/text-clip
const q = (s: string | null) => (s === null ? '(無い)' : '「' + clip(s) + '」');

// ---- PDF -----------------------------------------------------------------------------------------------
export interface PdfSummary { pages: number; papers: string[]; info: Record<string, string>; }
const PDF_INFO: [string, string][] = [['Title', '表題'], ['Author', '作成者'], ['Creator', '作成ソフト'], ['Producer', 'PDF 変換'], ['CreationDate', '作成日時'], ['ModDate', '更新日時']];
// 2 つの PDF のページ数・用紙・文書の情報の違いを文にする
export function pdfDiff(a: PdfSummary, b: PdfSummary): string[] {
  const out: string[] = [];
  if (a.pages !== b.pages) out.push('ページ数: こちら ' + a.pages + '・相手 ' + b.pages);
  let paperDiff = 0;
  for (let i = 0; i < Math.min(a.papers.length, b.papers.length); i++) {
    if (a.papers[i] === b.papers[i]) continue;
    if (++paperDiff <= 3) out.push((i + 1) + ' ページの用紙: こちら ' + a.papers[i] + '・相手 ' + b.papers[i]);
  }
  if (paperDiff > 3) out.push('(用紙の違うページは、ほかに ' + (paperDiff - 3) + ' ページあります)');
  for (const [k, label] of PDF_INFO) {
    const x = a.info[k] || '', y = b.info[k] || '';
    if (x !== y) out.push(label + ': ' + q(x || null) + ' ← 相手 ' + q(y || null));
  }
  if (a.pages === b.pages && !paperDiff) out.push('ページ数・用紙は同じです (ページの中の文字・絵は比べていません。「開く」で見比べてください)');
  return out;
}

// ---- Word (docx) -------------------------------------------------------------------------------------
/** word/document.xml の段落の文字 (空の段落は除く)。表の中の段落も、出てくる順に並べる。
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
/** 2 つの並び (段落など) の違い。前と後ろの同じ所を除いた残りを、何番目かとともに並べる */
export function seqDiff(a: string[], b: string[], what: string): string[] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const out: string[] = [];
  const n = Math.max(ea - s, eb - s);
  if (a.length !== b.length) out.push(what + 'の数: こちら ' + a.length + '・相手 ' + b.length);
  for (let i = 0; i < n && out.length < DIFF_MAX; i++) {
    const x = s + i < ea ? a[s + i] : null, y = s + i < eb ? b[s + i] : null;
    if (x !== y) out.push((s + i + 1) + ' 番目の' + what + ': ' + q(x) + ' ← 相手 ' + q(y));
  }
  if (n > DIFF_MAX) out.push('(違いは ' + (s + 1) + '〜' + (s + n) + ' 番目の' + what + 'のあたりに、ほかにもあります)');
  return out;
}

// ---- Excel (xlsx) -------------------------------------------------------------------------------------
// 【変更 0.1871】要素の名前の接頭辞 (x:worksheet・x:row など) があっても読む。Open XML SDK で作った xlsx は既定で x: を付ける。
//   0.1870 までは接頭辞の無い名前だけを探し、そのような Excel は本文で探すで文字が見つからず、比べ合わせでは中身が違っても
//   「シートとセルの値は同じです」と出た (33 回目のレビュー R2。表示 (office-core/ooxml/xlsx) は名前空間で読むので見えていた)
const PX = '(?:[\\w.-]+:)?';
/** 開く名前 (接頭辞を 1 番目に取る) と、同じ接頭辞で閉じる名前の組の正規表現 */
const tagRe = (name: string, body: string) => new RegExp('<(' + PX + ')' + name + body + '</\\1' + name + '>', 'g');
/** xl/sharedStrings.xml の文字列 (書式付きの文字列は文字だけをつなぐ) */
export function xlsxSharedStrings(xml: string): string[] {
  // 【変更 0.1911】空の文字列 (<si/>。決まりでは中身を省いてよい) も 1 つに数える。0.1910 までは数えず、その後ろの文字列の番号が
  //   1 つずつずれて、本文で探す・比べ合わせで別のセルの文字になった (35 回目のレビュー R2。表示 (office-core/ooxml/xlsx) は DOM で読むので正しい)
  const rph = new RegExp('<(' + PX + ')rPh\\b[\\s\\S]*?</\\1rPh>', 'g');
  const siRe = new RegExp('<(' + PX + ')si(?:\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</\\1si>)', 'g');
  // 【変更 0.3481】_x000D_ のような逃がし表記を戻す (表示の office-core/xlsx と同じ。E3)
  // 【変更 0.5471】<t> の正規表現は 1 度だけ作る (0.5461 までは文字列 1 つごとに作り直していた。matchAll は写しで探すので使い回せる)
  const tRe = tagRe('t', '(?:\\s[^>]*)?>([^<]*)');
  return [...xml.matchAll(siRe)].map(m => unescapeX([...(m[2] || '').replace(rph, '').matchAll(tRe)].map(x => decodeXmlEntities(x[2])).join('')));
}
/** xl/workbook.xml と xl/_rels/workbook.xml.rels から、シートの名前と中身の場所 (xl/ からの道筋) */
// 【変更 0.3481】Target はブックの部品 (base) から解く (../ や xl 以外の置き場も。0.2480 までは xl/ の下とみなした)
export function xlsxSheets(workbook: string, rels: string, base = 'xl/workbook.xml'): { name: string; path: string }[] {
  const target = new Map<string, string>();
  for (const m of rels.matchAll(new RegExp('<' + PX + 'Relationship\\b[^>]*>', 'g'))) {
    const id = /\bId="([^"]+)"/.exec(m[0]), t = /\bTarget="([^"]+)"/.exec(m[0]);
    if (id && t) target.set(id[1], resolvePart(base, decodeXmlEntities(t[1])));
  }
  const out: { name: string; path: string }[] = [];
  for (const m of workbook.matchAll(new RegExp('<' + PX + 'sheet\\b[^>]*>', 'g'))) {
    const n = /\bname="([^"]*)"/.exec(m[0]), r = /\b[\w.-]+:id="([^"]+)"/.exec(m[0]) || /\bid="([^"]+)"/.exec(m[0]);
    if (n && r && target.has(r[1])) out.push({ name: decodeXmlEntities(n[1]), path: target.get(r[1])! });
  }
  return out;
}
/** シートの XML のセルの値 (番地 → 文字)。空のセルは入れない。
 * 【変更 0.1151】番地 (c の r・row の r) は省いてよい決まり (ECMA-376 の 18.3.1.4・18.3.1.73) なので、省いたものは前の行・前のセルの次とする。
 * 0.1150 までは r の無いセルを飛ばし、本文で探す・成果品の比べ合わせでその文字を拾わなかった */
/** 【追加 0.3481】数値のセルを表示の文字にする口 (書式の番号 s → 文字。null なら保存した値のまま)。表示形式は office-core/numfmt なので、呼ぶ側 (app) が渡す */
export type XlsxCellFormat = (v: number, s: number) => string | null;
// シートの XML からセルの番地 → 表示の文字の表を作る (共有文字列を引き、数は書式を当てる)
export function xlsxCells(xml: string, shared: string[], fmt?: XlsxCellFormat | null): Map<string, string> {
  const out = new Map<string, string>();
  // 列の番号 (1 始まり) を A・B…Z・AA の名前に
  const colName = (c: number) => { let s = ''; for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s; };
  const rowRe = new RegExp('<(' + PX + ')row\\b([^>]*?)(?:/>|>([\\s\\S]*?)</\\1row>)', 'g');
  const cRe = new RegExp('<(' + PX + ')c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</\\1c>)', 'g');
  const vRe = new RegExp('<(' + PX + ')v>([^<]*)</\\1v>');
  const tRe = tagRe('t', '(?:\\s[^>]*)?>([^<]*)');
  const rphRe = new RegExp('<(' + PX + ')rPh\\b[\\s\\S]*?</\\1rPh>', 'g');   // 【変更 0.5471】セルごとに作り直さない (replace は g の正規表現の lastIndex を 0 に戻して使う)
  let row = 0;
  for (const rm of xml.matchAll(rowRe)) {
    const rr = /\br="(\d+)"/.exec(rm[2]);
    row = rr ? Number(rr[1]) : row + 1;
    let col = 0;
    for (const m of (rm[3] || '').matchAll(cRe)) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(m[2]);
      if (ref) { col = 0; for (const ch of ref[1]) col = col * 26 + ch.charCodeAt(0) - 64; row = Number(ref[2]); }
      else col++;
      if (!m[3]) continue;
      const t = (/\bt="([^"]+)"/.exec(m[2]) || [])[1] || '';
      let v: string;
      // 【変更 0.3481】inlineStr・str の _x000D_ を戻す (E3)。inlineStr のふりがな (rPh) は入れない。
      //   数値 (t 無し・n) は、書式の口があれば表示の文字にする (日付が 45383 でなく 2024/4/1 で探せる。OOXML を OSS と比べた結果_20261212 の I3)
      if (t === 'inlineStr') v = unescapeX([...m[3].replace(rphRe, '').matchAll(tRe)].map(x => decodeXmlEntities(x[2])).join(''));
      else {
        const vv = vRe.exec(m[3]);
        if (!vv) continue;
        v = t === 's' ? (shared[Number(vv[2])] ?? '') : decodeXmlEntities(vv[2]);
        if (t === 'str') v = unescapeX(v);
        else if ((t === '' || t === 'n') && fmt) {
          const n = Number(v), sm = /\bs="(\d+)"/.exec(m[2]);
          if (v.trim() !== '' && Number.isFinite(n)) { const f = fmt(n, sm ? Number(sm[1]) : 0); if (f !== null) v = f; }
        }
      }
      if (v !== '') out.set(colName(col) + row, v);
    }
  }
  return out;
}
/** 【追加 0.3481】xl/styles.xml の cellXfs の表示形式の番号 (s の順) と、自前の表示形式 (numFmts)。数値のセルを表示の文字にするのに使う (I3) */
export function xlsxNumFmts(xml: string): { xf: number[]; custom: Map<number, string> } {
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(new RegExp('<' + PX + 'numFmt\\b[^>]*>', 'g'))) {
    const id = /\bnumFmtId="(\d+)"/.exec(m[0]), c = /\bformatCode="([^"]*)"/.exec(m[0]);
    if (id && c) custom.set(Number(id[1]), decodeXmlEntities(c[1]));
  }
  const xf: number[] = [];
  const cx = new RegExp('<(' + PX + ')cellXfs\\b[^>]*>([\\s\\S]*?)</\\1cellXfs>').exec(xml);
  if (cx) for (const m of cx[2].matchAll(new RegExp('<' + PX + 'xf\\b[^>]*>', 'g'))) { const id = /\bnumFmtId="(\d+)"/.exec(m[0]); xf.push(id ? Number(id[1]) : 0); }
  return { xf, custom };
}
/** 【追加 0.3481】セルのコメント (xl/comments*.xml。ふりがなは除く) と、スレッドのコメント (threadedComments の text) の文字 (I2) */
export function xlsxCommentTexts(xml: string): string[] {
  const out: string[] = [];
  const rph = new RegExp('<(' + PX + ')rPh\\b[\\s\\S]*?</\\1rPh>', 'g');
  for (const m of xml.matchAll(tagRe('comment', '\\b[^>]*>([\\s\\S]*?)'))) {
    const t = unescapeX([...m[2].replace(rph, '').matchAll(tagRe('t', '(?:\\s[^>]*)?>([^<]*)'))].map(x => decodeXmlEntities(x[2])).join('')).trim();
    if (t) out.push(t);
  }
  for (const m of xml.matchAll(tagRe('text', '(?:\\s[^>]*)?>([^<]*)'))) { const t = decodeXmlEntities(m[2]).trim(); if (t) out.push(t); }
  return out;
}
// セルの番地 (A1 の形) を [行, 列] の番号に
const colNum = (ref: string) => { const m = /^([A-Z]+)(\d+)$/.exec(ref)!; let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [Number(m[2]), c]; };
/** 【変更 0.3481】extra: シートの図形の文字・コメント (あれば、出てくる順に比べる。I2) */
export interface XlsxSheetText { name: string; cells: Map<string, string>; extra?: string[]; }
// 2 つのブックのシートとセルの違いを文にする (多ければ数だけ)
export function xlsxDiff(a: XlsxSheetText[], b: XlsxSheetText[]): string[] {
  const out: string[] = [];
  const bn = new Map(b.map(s => [s.name, s])), an = new Set(a.map(s => s.name));
  for (const s of a) if (!bn.has(s.name)) out.push('シート「' + s.name + '」はこちらだけにあります');
  for (const s of b) if (!an.has(s.name)) out.push('シート「' + s.name + '」は相手だけにあります');
  let more = 0;
  for (const s of a) {
    const o = bn.get(s.name);
    if (!o) continue;
    const refs = [...new Set([...s.cells.keys(), ...o.cells.keys()])].sort((x, y) => { const [r1, c1] = colNum(x), [r2, c2] = colNum(y); return r1 - r2 || c1 - c2; });
    for (const r of refs) {
      const x = s.cells.get(r) ?? null, y = o.cells.get(r) ?? null;
      if (x === y) continue;
      if (out.length < DIFF_MAX) out.push(s.name + '!' + r + ': ' + q(x) + ' ← 相手 ' + q(y));
      else more++;
    }
  }
  if (more) out.push('(セルの違いは、ほかに ' + more + ' か所あります)');
  for (const s of a) {
    const o = bn.get(s.name);
    if (o && (s.extra?.length || o.extra?.length)) for (const d of seqDiff(s.extra || [], o.extra || [], 'シート「' + s.name + '」の図形・コメントの文字')) if (out.length < DIFF_MAX + 4) out.push(d);
  }
  if (!out.length) out.push('シートとセルの値は同じです (書式・数式・図などだけが違います)');
  return out;
}
