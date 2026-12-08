// 【追加 0.1046】2 つの納品の比べ合わせで、中身の違う PDF・Word・Excel の「どこが違うか」を短い文にする (使う人の目で通しで使った確認_1011 の #9)。
// 0.1045 までは管理ファイル (XML) のほかは「大きさ: …」だけで、同じ内容で作り直しただけの PDF も、どこを直した文書かも分からなかった。
//   ・PDF: ページ数・ページごとの用紙・文書の情報 (表題・作成者・作成ソフト・PDF 変換・作成日時・更新日時)。文字は比べない (描画エンジンに文字を取り出す口が無い)
//   ・Word (docx): 段落の文字。前後の同じ所を除き、違う段落を並べる
//   ・Excel (xlsx): シートの有無と、セルの値 (共有文字列・数式の結果の値)。数式そのものは比べない
// ここは文字 (XML) と数だけを受け取る純粋な関数。書庫・PDF を開くのは呼ぶ側 (app/delivery/delivery-compare)
import { decodeXmlEntities } from './fulltext';   // 【変更 0.1151】0.1150 までは写しがあり、範囲の外の文字参照 (&#x110000; など) で RangeError になった

const DIFF_MAX = 8;   // 1 つのファイルで並べる違いの数

const clip = (s: string, n = 40) => (s.length > n ? s.slice(0, n) + '…' : s);
const q = (s: string | null) => (s === null ? '(無い)' : '「' + clip(s) + '」');

// ---- PDF -----------------------------------------------------------------------------------------------
export interface PdfSummary { pages: number; papers: string[]; info: Record<string, string>; }
const PDF_INFO: [string, string][] = [['Title', '表題'], ['Author', '作成者'], ['Creator', '作成ソフト'], ['Producer', 'PDF 変換'], ['CreationDate', '作成日時'], ['ModDate', '更新日時']];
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
/** word/document.xml の段落の文字 (空の段落は除く)。表の中の段落も、出てくる順に並べる */
export function docxParagraphs(xml: string): string[] {
  const out: string[] = [];
  const body = xml.replace(/<w:(del|instrText)\b[\s\S]*?<\/w:\1>/g, '');   // 削除した変更履歴・フィールドの命令は文字に入れない
  for (const m of body.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)) {
    const t = [...m[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>/g)].map(x => (x[1] === undefined ? '\t' : decodeXmlEntities(x[1]))).join('').trim();
    if (t) out.push(t);
  }
  return out;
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
/** xl/sharedStrings.xml の文字列 (書式付きの文字列は文字だけをつなぐ) */
export function xlsxSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => [...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(x => decodeXmlEntities(x[1])).join(''));
}
/** xl/workbook.xml と xl/_rels/workbook.xml.rels から、シートの名前と中身の場所 (xl/ からの道筋) */
export function xlsxSheets(workbook: string, rels: string): { name: string; path: string }[] {
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0]), t = /\bTarget="([^"]+)"/.exec(m[0]);
    if (id && t) target.set(id[1], t[1].replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const out: { name: string; path: string }[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const n = /\bname="([^"]*)"/.exec(m[0]), r = /\br:id="([^"]+)"/.exec(m[0]) || /\bid="([^"]+)"/.exec(m[0]);
    if (n && r && target.has(r[1])) out.push({ name: decodeXmlEntities(n[1]), path: 'xl/' + target.get(r[1]) });
  }
  return out;
}
/** シートの XML のセルの値 (番地 → 文字)。空のセルは入れない。
 * 【変更 0.1151】番地 (c の r・row の r) は省いてよい決まり (ECMA-376 の 18.3.1.4・18.3.1.73) なので、省いたものは前の行・前のセルの次とする。
 * 0.1150 までは r の無いセルを飛ばし、本文で探す・成果品の比べ合わせでその文字を拾わなかった */
export function xlsxCells(xml: string, shared: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const colName = (c: number) => { let s = ''; for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s; };
  let row = 0;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rr = /\br="(\d+)"/.exec(rm[1]);
    row = rr ? Number(rr[1]) : row + 1;
    let col = 0;
    for (const m of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(m[1]);
      if (ref) { col = 0; for (const ch of ref[1]) col = col * 26 + ch.charCodeAt(0) - 64; row = Number(ref[2]); }
      else col++;
      if (!m[2]) continue;
      const t = (/\bt="([^"]+)"/.exec(m[1]) || [])[1] || '';
      let v: string;
      if (t === 'inlineStr') v = [...m[2].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(x => decodeXmlEntities(x[1])).join('');
      else {
        const vv = /<v>([^<]*)<\/v>/.exec(m[2]);
        if (!vv) continue;
        v = t === 's' ? (shared[Number(vv[1])] ?? '') : decodeXmlEntities(vv[1]);
      }
      if (v !== '') out.set(colName(col) + row, v);
    }
  }
  return out;
}
const colNum = (ref: string) => { const m = /^([A-Z]+)(\d+)$/.exec(ref)!; let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [Number(m[2]), c]; };
export function xlsxDiff(a: { name: string; cells: Map<string, string> }[], b: { name: string; cells: Map<string, string> }[]): string[] {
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
  if (!out.length) out.push('シートとセルの値は同じです (書式・数式・図などだけが違います)');
  return out;
}
