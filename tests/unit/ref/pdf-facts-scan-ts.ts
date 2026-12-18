// 【追加 0.9461】0.9460 までの PDF の簡易な確かめの文字探し (src/app/formats/pdf/pdf-facts-scan.ts。TextDecoder('latin1') で文字にし、
// 正規表現で探していた) を凍結したもの。rust/kernels の pdf_facts.rs を使う今の版と同じ結果かを wasm-kernels-9461.test.ts が比べる。
// 【追加 0.3781】PDF の簡易な確かめ (pdf-facts) の、ファイルを読んで文字を探す所 (52 回目のレビュー、速さ)。画面の部品を import せず、
//   本体と Worker (pdf-facts-worker) の両方から使う。0.3771 までは pdf-facts の中にあり、本体で PDF を全部読んで探していた
//   (成果品を開くとき・簡易整合確認で 1 本 50〜100 ms 画面が止まった)。中身はそのまま移した
import { PDF_FACTS_SCAN_BYTES } from '../../../src/common/limits';

export interface PdfFactsData {
  version: string;        // 見出しの版 (1.7 など)
  pdfa: string;           // PDF/A の申告 (例 PDF/A-2B)。無ければ ''
  encrypted: boolean;     // /Encrypt が見つかった
  fontFiles: number;      // /FontFile・/FontFile2・/FontFile3 の数 (埋め込みの印)
  fonts: number;          // /Type /Font の数
  fontsMissing: number;   // 【追加 0.3951】埋め込まれていないフォントの数 (/FontFile の無いフォント記述子と、記述子の無い Type1・TrueType のフォント)
  external: string[];     // 動作 (/S /Launch・/GoToR・/GoToE・/URI・/SubmitForm・/ImportData・/JavaScript・/RichMedia) で見つかったもの
  auto: string[];         // 【追加 0.901】開いたとき・操作のときに自動で動く指定 (OpenAction・AA) で見つかったもの
  embedded: boolean;      // 【追加 0.901】埋め込みファイル (/EmbeddedFile・/EmbeddedFiles) がある
  whole: boolean;         // ファイル全体を読んだか (偽なら先頭と末尾だけ)
  compressed: boolean;    // オブジェクトストリーム (/ObjStm) がある (中は読んでいない)
  outlines: boolean;      // 【追加 0.1044】しおり (/Outlines) の指定が見つかった (簡易整合確認 #21)
}

// 【変更 0.873】TextDecoder で文字列にする。0.872 までは 32 KB ごとに配列にしてから String.fromCharCode に渡し、32 MB の PDF で
// 画面が 1 秒ほど固まった (0.848 のレビュー A7)。latin1 の名前は windows-1252 として読まれ、0x80〜0x9F の字だけ違うが、探すのは ASCII の語だけ
export const latin1Text = (u8: Uint8Array) => new TextDecoder('latin1').decode(u8);
// 字の中に re が何回出るか
const count = (s: string, re: RegExp) => (s.match(re) || []).length;

// 【追加 0.3421】動作の名前 (並びは「動作・スクリプト」に出す順)。RichMedia だけは後ろに語の切れ目を求めない (0.901 から同じ)
const ACTIONS = ['Launch', 'GoToR', 'GoToE', 'URI', 'SubmitForm', 'ImportData', 'JavaScript', 'RichMedia'];
const ACTION_RE = /\/S\s*\/(?:(Launch|GoToR|GoToE|URI|SubmitForm|ImportData|JavaScript)\b|(RichMedia))/g;
// 名前に使えない字 (空白・区切り)。0.901 の式の [^\s/<>[\](){}%] と同じ字
const NAME_STOP_RE = /[\s/<>[\](){}%]/;
const NAME_STOP = new Uint8Array(128);   // ASCII の字の番号 → 区切りなら 1 (ほかの字は式で見る。\s は ASCII の外の空白も含む)
for (let c = 0; c < 128; c++) if (NAME_STOP_RE.test(String.fromCharCode(c))) NAME_STOP[c] = 1;
const isStop = (s: string, i: number) => { const c = s.charCodeAt(i); return c < 128 ? NAME_STOP[c] === 1 : NAME_STOP_RE.test(s[i]); };
/** 【追加 0.3421】名前 (/ で始まる語) の中の # 書き (#55) を字に戻す。0.901〜0.3411 の名前の式 (上の NAME_STOP の字を含まない、# のある語) での
 *  置き換えと同じ結果を、# の所だけを見て作る。名前は / の直後から区切りの字の前まで (/ も区切りなので、名前は次の / の前で終わる)。# の前に区切りの字が無く / まで戻れれば、その / から
 *  区切りの前までが 1 つの名前で、その中の # をまとめて戻す (同じ名前の中の次の # は飛ばす) */
export function unhashNames(s: string): string {
  let i = s.indexOf('#');
  if (i < 0) return s;
  const parts: string[] = [];
  let last = 0;
  while (i >= 0) {
    let j = i - 1;
    while (j >= last && !isStop(s, j)) j--;
    if (j >= last && s[j] === '/') {
      let e = i + 1;
      while (e < s.length && !isStop(s, e)) e++;
      parts.push(s.slice(last, j), s.slice(j, e).replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
      last = e;
      i = s.indexOf('#', e);
    } else i = s.indexOf('#', i + 1);
  }
  if (!parts.length) return s;
  parts.push(s.slice(last));
  return parts.join('');
}

/**
 * 【追加 0.3951】埋め込まれていないフォントを数える。0.3941 までは /FontFile が 1 つでもあれば「埋め込みの印あり」とし、埋め込んだフォントと
 * 埋め込んでいないフォント (MS 明朝・Helvetica など) が混ざった PDF を簡易整合確認で見逃した。
 * フォントの記述子 (/Type /FontDescriptor) は、同じオブジェクトに /FontFile・/FontFile2・/FontFile3 が無ければ埋め込みなし。
 * フォント (/Type /Font) は、Type0 (中の CID フォントの記述子で見る)・Type3 (字の形を中に持つ) を除き、記述子を持たなければ埋め込みなし
 * (標準の 14 書体を名前だけで使うもの)。オブジェクトは「N G obj」から「endobj」まで (圧縮された部分の中は見えない)
 */
const FONT_OBJ_SPAN = 16384;
/** /Type /Font と /Type /FontDescriptor の置き場所ごとに、それを含むオブジェクトの中身と番号 (「N G obj」の N。見つからなければ -1) */
function fontObjects(s: string): { desc: boolean; body: string; start: number; num: number }[] {
  const out: { desc: boolean; body: string; start: number; num: number }[] = [];
  const re = /\/Type\s*\/Font(Descriptor)?\b/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    // 前後は FONT_OBJ_SPAN 字まで見る (見つからなければそこまでを 1 つのオブジェクトとみなす。大きな PDF で頭から探し直さない)
    const at = m.index, w0 = Math.max(0, at - FONT_OBJ_SPAN), before = s.slice(w0, at), after = s.slice(at, at + FONT_OBJ_SPAN);
    const ob = before.lastIndexOf(' obj'), st = Math.max(ob, before.lastIndexOf('endobj')), en = after.indexOf('endobj');
    const start = st < 0 ? -1 : w0 + st;
    const num = ob >= 0 && ob === st ? Number((/(\d+)\s+\d+$/.exec(before.slice(Math.max(0, ob - 24), ob)) || [])[1] ?? -1) : -1;
    out.push({ desc: !!m[1], body: s.slice(start < 0 ? w0 : start, en < 0 ? at + after.length : at + en), start, num });
  }
  return out;
}
/**
 * 【追加 0.3951】埋め込まれていないフォントを数える。0.3941 までは /FontFile が 1 つでもあれば「埋め込みの印あり」とし、埋め込んだフォントと
 * 埋め込んでいないフォント (MS 明朝・Helvetica など) が混ざった PDF を簡易整合確認で見逃した。
 * フォントの記述子 (/Type /FontDescriptor) は、同じオブジェクトに /FontFile・/FontFile2・/FontFile3 が無ければ埋め込みなし
 * (Type3 のフォントの記述子は除く。LibreOffice は絵文字を Type3 にして記述子を付ける)。
 * フォント (/Type /Font) は、Type0 (中の CID フォントの記述子で見る)・Type3 (字の形を中に持つ) を除き、記述子を持たなければ埋め込みなし
 * (標準の 14 書体を名前だけで使うもの)。オブジェクトは「N G obj」から「endobj」まで (圧縮された部分の中は見えない)
 */
function countMissingFonts(s: string): number {
  const objs = fontObjects(s);
  const type3Desc = new Set<number>();
  for (const o of objs) {
    if (o.desc || !/\/Subtype\s*\/Type3\b/.test(o.body)) continue;
    const r = /\/FontDescriptor\s+(\d+)\s+\d+\s+R\b/.exec(o.body);
    if (r) type3Desc.add(Number(r[1]));
  }
  let missing = 0, lastStart = -2;
  for (const o of objs) {
    if (o.desc) {
      if (!/\/FontFile[23]?\b/.test(o.body) && !(o.num >= 0 && type3Desc.has(o.num)) && !/\/Subtype\s*\/Type3\b/.test(o.body)) missing++;
      continue;
    }
    if (/\/Subtype\s*\/(?:Type0|Type3)\b/.test(o.body) || /\/FontDescriptor\b/.test(o.body)) continue;
    if (o.start >= 0 && o.start === lastStart) continue;   // 同じオブジェクトの 2 つ目の /Type /Font (中に書いた辞書など) は数えない
    missing++;
    lastStart = o.start;
  }
  return missing;
}

/** 文字列から事実を拾う (PdfFacts.scan) */
export function scanPdfFacts(s0: string, whole: boolean): PdfFactsData {
  // 【修正 0.901】名前の # 書き (/#55RI は /URI と同じ意味) を戻してから探す (0.877 のレビューの S4)。0.900 までは素通りした。
  // 戻すのは名前 (/ で始まる語) の中だけ。文字列やストリームの中の # には触らない
  // 【変更 0.3421】# のある名前を、# の所から前後に探して戻す (unhashNames。49 回目のレビュー、速さ)。0.3411 までは名前の式を文字全体に
  //   当て、画像の多い 10 MB の PDF で 1 本 50 ms かかった (簡易整合確認は PDF を全部読むので、30 本で 1.5 秒画面が止まった)。結果の文字は同じ
  const s = unhashNames(s0);
  const v = /%PDF-(\d\.\d)/.exec(s.slice(0, 1024));
  // XMP の pdfaid:part と pdfaid:conformance (属性の形と要素の形の両方)
  const part = /pdfaid:part\s*=\s*["'](\d)["']|<pdfaid:part>\s*(\d)\s*</.exec(s);
  const conf = /pdfaid:conformance\s*=\s*["']([A-Za-z])["']|<pdfaid:conformance>\s*([A-Za-z])\s*</.exec(s);
  const p = part ? (part[1] || part[2]) : '';
  const c = conf ? (conf[1] || conf[2]).toUpperCase() : '';
  const external: string[] = [];
  // 【変更 0.901】JavaScript・GoToE (埋め込みファイルへ移る)・RichMedia も拾う (S4)。JavaScript は /S /JavaScript のほか、スクリプトの本体 (/JS) と
  // 名前の木 (/Names の /JavaScript) でも見つける。/JS は後ろに文字列・16 進・参照が続く形だけ (圧縮されていないバイト列の偶然の一致を避ける)
  // 【変更 0.3421】8 つの動作を 1 回の式でまとめて探す (0.3411 までは動作ごとに文字全体を 8 回探し、10 MB の PDF で 1 本 70 ms)。並びは今までどおり
  const acts = new Set<string>();
  for (const m of s.matchAll(ACTION_RE)) acts.add(m[1] || m[2]);
  for (const k of ACTIONS) if (acts.has(k)) external.push(k);
  if (!external.includes('JavaScript') && /\/JS\s*(?:\(|<|\d+\s+\d+\s+R\b)|\/JavaScript\s*(?:<<|\d+\s+\d+\s+R\b)/.test(s)) external.push('JavaScript');
  if (!external.includes('RichMedia') && /\/Subtype\s*\/RichMedia\b/.test(s)) external.push('RichMedia');
  // 【追加 0.901】自動で動く指定 (S4)。OpenAction は、行き先 (配列。「1 ページ目を全体表示で開く」など、よくある害の無い指定) は数えず、
  // 動作の辞書か参照のときだけ拾う。AA (追加の動作) も辞書か参照が続く形だけ
  const auto: string[] = [];
  if (/\/OpenAction\s*(?:<<|\d+\s+\d+\s+R\b)/.test(s)) auto.push('OpenAction');
  if (/\/AA\s*(?:<<|\d+\s+\d+\s+R\b)/.test(s)) auto.push('AA');
  return {
    version: v ? v[1] : '',
    pdfa: p ? 'PDF/A-' + p + c : '',
    encrypted: /\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(s),
    fontFiles: count(s, /\/FontFile[23]?\b/g),
    fonts: count(s, /\/Type\s*\/Font\b/g),
    fontsMissing: countMissingFonts(s),
    external,
    auto,
    embedded: /\/EmbeddedFiles?\b/.test(s),
    whole,
    compressed: /\/Type\s*\/ObjStm\b/.test(s),
    outlines: /\/Outlines\s*(?:\d+\s+\d+\s+R\b|<<)/.test(s)
  };
}

/** 【追加 0.3781】ファイルを読んで事実を拾う (PdfFacts.inspect の中身。大きなファイルは先頭と末尾を半分ずつ)。PDF でなければ null */
export async function readPdfFacts(file: Blob): Promise<PdfFactsData | null> {
  const whole = file.size <= PDF_FACTS_SCAN_BYTES;
  const half = Math.floor(PDF_FACTS_SCAN_BYTES / 2);
  const s = whole ? latin1Text(new Uint8Array(await file.arrayBuffer()))
    : latin1Text(new Uint8Array(await file.slice(0, half).arrayBuffer())) + '\n' + latin1Text(new Uint8Array(await file.slice(file.size - half).arrayBuffer()));
  return /%PDF-/.test(s.slice(0, 1024)) ? scanPdfFacts(s, whole) : null;
}
