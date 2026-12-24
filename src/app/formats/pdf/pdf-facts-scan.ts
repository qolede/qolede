// 【追加 0.3781】PDF の簡易な確かめ (pdf-facts) の、ファイルを読んで文字を探す所 (52 回目のレビュー、速さ)。画面の部品を import せず、
//   本体と Worker (pdf-facts-worker) の両方から使う。0.3771 までは pdf-facts の中にあり、本体で PDF を全部読んで探していた
//   (成果品を開くとき・簡易整合確認で 1 本 50〜100 ms 画面が止まった)。中身はそのまま移した
// 【変更 0.9461】文字探しは rust/kernels (pdf_facts.rs) で行う (作者の依頼「PDF の簡易確かめの文字探しに関係する処理を Rust/WebAssembly に移す」
//   2026-12-18)。0.9460 までは TextDecoder('latin1') でファイル全体を文字にし、名前の # 書きを戻し (unhashNames)、正規表現を 20 回ほど当てていた。
//   部品はバイトのまま 1 回なめて同じ事実を拾う。前の TypeScript は tests/unit/ref/pdf-facts-scan-ts.ts に凍結し、
//   tests/unit/wasm-kernels-9461.test.ts が同じ結果かを比べる。部品が止まったとき (メモリー不足など) は今までどおり「出さない」(呼ぶ側の null)

import { PDF_FACTS_SCAN_BYTES } from '../../../common/limits';
import { takeResult, withKernels } from '../../../common/kernels';   // 【追加 0.9461】

export interface PdfFactsData {   // PDF を走査して分かったこと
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

// 【削除 0.9462】latin1Text (TextDecoder('latin1') で文字列にする)。文字探しも 1 ページ目の大きさも部品がバイトのまま読む

// 動作の名前 (並びは「動作・スクリプト」に出す順。部品の結果の 6 バイト目の 1・2・4…128 の順)
const ACTIONS = ['Launch', 'GoToR', 'GoToE', 'URI', 'SubmitForm', 'ImportData', 'JavaScript', 'RichMedia'];

/** 【追加 0.9461】バイト列から事実を拾う (部品 pdf_facts)。check なら先頭 1024 バイトに %PDF- が無いとき null */
export function scanPdfFactsBytes(u8: Uint8Array, whole: boolean, check = true): PdfFactsData | null {
  const r = withKernels((k, put) => {
    const d = put(u8);
    return k.pdf_facts(d.ptr, d.len, check ? 1 : 0) === 0 ? takeResult(k) : null;
  });
  if (!r) return null;
  const dv = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const ch = (b: number) => b ? String.fromCharCode(b) : '';   // 1 バイトを文字に (0 は空)
  const external = ACTIONS.filter((_, i) => r[5] & (1 << i));
  if (r[6] & 1) external.push('JavaScript');   // /JS・名前の木の /JavaScript (/S /JavaScript が無かったとき)
  if (r[6] & 2) external.push('RichMedia');    // /Subtype /RichMedia (/S /RichMedia が無かったとき)
  const auto: string[] = [];
  if (r[4] & 16) auto.push('OpenAction');
  if (r[4] & 32) auto.push('AA');
  return {
    version: r[0] ? ch(r[0]) + '.' + ch(r[1]) : '',
    pdfa: r[2] ? 'PDF/A-' + ch(r[2]) + ch(r[3]) : '',
    encrypted: !!(r[4] & 1),
    fontFiles: dv.getUint32(8, true),
    fonts: dv.getUint32(12, true),
    fontsMissing: dv.getUint32(16, true),
    external,
    auto,
    embedded: !!(r[4] & 2),
    whole,
    compressed: !!(r[4] & 4),
    outlines: !!(r[4] & 8)
  };
}

const WS_RE = /\s/;
/** 【追加 0.9462】文字列 (試験が渡す) を部品に渡すバイトにする。0x00〜0xFF の字はその値 (latin1 で読んだ文字と同じ)。
 *  それより上の字 (latin1 で読んだ文字には無い) は、空白なら 0x20、ほかは 0x80 にする (どちらも探す式の上で同じ扱いになる字) */
export function stringBytes(s: string): Uint8Array {
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    u8[i] = c < 256 ? c : WS_RE.test(s[i]) ? 0x20 : 0x80;
  }
  return u8;
}
/** 文字列から事実を拾う (PdfFacts.scan。試験で直接呼ぶ)。【変更 0.9461】字をバイトにして部品に渡す (stringBytes)。
 *  PDF かどうかは見ない (0.9460 までと同じ) */
export function scanPdfFacts(s: string, whole: boolean): PdfFactsData {
  return scanPdfFactsBytes(stringBytes(s), whole, false)!;
}

/** 【追加 0.9462】先頭 1024 バイトに %PDF- があるか (0.9461 までの /%PDF-/.test(文字.slice(0, 1024)) と同じ) */
export function hasPdfMark(u8: Uint8Array): boolean {
  const n = Math.min(u8.length, 1024) - 5;
  for (let i = 0; i <= n; i++) if (u8[i] === 0x25 && u8[i + 1] === 0x50 && u8[i + 2] === 0x44 && u8[i + 3] === 0x46 && u8[i + 4] === 0x2D) return true;
  return false;
}

/** 【追加 0.9462】1 ページ目の見た目の大きさ (pt。部品 pdf_page_size。0.9461 までは pdf-facts の PdfFacts.pageSizeOf が正規表現で探した)。
 *  ページの木 (/Root → /Pages → /Kids の先頭) をたどり、/MediaBox・/CropBox・/Rotate を親から受け継ぐ。分からなければ null */
export function pageSizeBytes(u8: Uint8Array): { w: number; h: number } | null {
  const r = withKernels((k, put) => {
    const d = put(u8);
    return k.pdf_page_size(d.ptr, d.len) === 0 ? takeResult(k) : null;
  });
  if (!r) return null;
  const dv = new DataView(r.buffer, r.byteOffset, r.byteLength);
  return { w: dv.getFloat64(0, true), h: dv.getFloat64(8, true) };
}

/** 【追加 0.3781】ファイルを読んで事実を拾う (PdfFacts.inspect の中身。大きなファイルは先頭と末尾を半分ずつ)。PDF でなければ null
 *  【変更 0.9461】文字にせずバイトのまま部品に渡す。先頭と末尾は間に改行 (0x0A) を 1 つ挟んでつなぐ (0.9460 までの文字のつなぎ方と同じ) */
export async function readPdfFacts(file: Blob): Promise<PdfFactsData | null> {
  const whole = file.size <= PDF_FACTS_SCAN_BYTES;
  const half = Math.floor(PDF_FACTS_SCAN_BYTES / 2);
  let u8: Uint8Array;
  if (whole) u8 = new Uint8Array(await file.arrayBuffer());
  else {
    const a = new Uint8Array(await file.slice(0, half).arrayBuffer()), b = new Uint8Array(await file.slice(file.size - half).arrayBuffer());
    u8 = new Uint8Array(a.length + 1 + b.length);
    u8.set(a);
    u8[a.length] = 0x0A;
    u8.set(b, a.length + 1);
  }
  return scanPdfFactsBytes(u8, whole);
}
