// 【追加 0.843】PDF の簡易な確かめ (改良案 V2)。PDF/A の申告・PDF の版・暗号化・フォントの埋め込みの印・外を参照する動作を、
// ファイルの文字をそのまま探して並べる。完全な検証はしない。「適合」とは書かず、見つかった事実だけを出す。
// 圧縮された部分 (オブジェクトストリーム) の中は読まないので、そこにしか無いものは「見つからない」になる。その旨も出す。
// 大きなファイルは先頭と末尾だけを読む (PDF_FACTS_SCAN_BYTES)。読んだ範囲も出す。
import { ignored } from '../common/ignore';
import { PDF_FACTS_SCAN_BYTES } from '../common/limits';

export interface PdfFacts {
  version: string;        // 見出しの版 (1.7 など)
  pdfa: string;           // PDF/A の申告 (例 PDF/A-2B)。無ければ ''
  encrypted: boolean;     // /Encrypt が見つかった
  fontFiles: number;      // /FontFile・/FontFile2・/FontFile3 の数 (埋め込みの印)
  fonts: number;          // /Type /Font の数
  external: string[];     // 外を参照する動作 (/Launch・/GoToR・/URI・/SubmitForm・/ImportData) で見つかったもの
  whole: boolean;         // ファイル全体を読んだか (偽なら先頭と末尾だけ)
  compressed: boolean;    // オブジェクトストリーム (/ObjStm) がある (中は読んでいない)
}

// 【変更 0.873】TextDecoder で文字列にする。0.872 までは 32 KB ごとに配列にしてから String.fromCharCode に渡し、32 MB の PDF で
// 画面が 1 秒ほど固まった (0.848 のレビュー A7)。latin1 の名前は windows-1252 として読まれ、0x80〜0x9F の字だけ違うが、探すのは ASCII の語だけ
const latin1 = (u8: Uint8Array) => new TextDecoder('latin1').decode(u8);
const count = (s: string, re: RegExp) => (s.match(re) || []).length;

export const PdfFacts = {
  cache: new WeakMap<Blob, PdfFacts | null>(),
  // 文字列から事実を拾う (試験で直接呼ぶ)
  scan(s: string, whole: boolean): PdfFacts {
    const v = /%PDF-(\d\.\d)/.exec(s.slice(0, 1024));
    // XMP の pdfaid:part と pdfaid:conformance (属性の形と要素の形の両方)
    const part = /pdfaid:part\s*=\s*["'](\d)["']|<pdfaid:part>\s*(\d)\s*</.exec(s);
    const conf = /pdfaid:conformance\s*=\s*["']([A-Za-z])["']|<pdfaid:conformance>\s*([A-Za-z])\s*</.exec(s);
    const p = part ? (part[1] || part[2]) : '';
    const c = conf ? (conf[1] || conf[2]).toUpperCase() : '';
    const external: string[] = [];
    for (const k of ['Launch', 'GoToR', 'URI', 'SubmitForm', 'ImportData']) if (new RegExp('/S\\s*/' + k + '\\b').test(s)) external.push(k);
    return {
      version: v ? v[1] : '',
      pdfa: p ? 'PDF/A-' + p + c : '',
      encrypted: /\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(s),
      fontFiles: count(s, /\/FontFile[23]?\b/g),
      fonts: count(s, /\/Type\s*\/Font\b/g),
      external,
      whole,
      compressed: /\/Type\s*\/ObjStm\b/.test(s)
    };
  },
  async inspect(file: Blob): Promise<PdfFacts | null> {
    if (PdfFacts.cache.has(file)) return PdfFacts.cache.get(file) || null;
    let r: PdfFacts | null = null;
    try {
      const whole = file.size <= PDF_FACTS_SCAN_BYTES;
      const half = Math.floor(PDF_FACTS_SCAN_BYTES / 2);
      const s = whole ? latin1(new Uint8Array(await file.arrayBuffer()))
        : latin1(new Uint8Array(await file.slice(0, half).arrayBuffer())) + '\n' + latin1(new Uint8Array(await file.slice(file.size - half).arrayBuffer()));
      if (/%PDF-/.test(s.slice(0, 1024))) r = PdfFacts.scan(s, whole);
    } catch (e) { ignored('読めないときは出さない', e); }
    PdfFacts.cache.set(file, r);
    return r;
  },
  // ファイル情報に出す行 [見出し, 値]
  rows(f: PdfFacts): [string, string][] {
    // 見つからないときに添える断り (読んだ範囲・圧縮された部分)
    const notes = (zip: boolean) => {
      const n = [zip && f.compressed ? '圧縮された部分の中は調べていない' : '', f.whole ? '' : '先頭と末尾だけを調べた'].filter(Boolean);
      return n.length ? ' (' + n.join('。') + ')' : '';
    };
    return [
      ['PDF の版', f.version ? f.version : '見出しから読めない'],
      ['PDF/A の申告', f.pdfa ? f.pdfa + ' を申告 (XMP の pdfaid。適合かどうかは調べていない)' : '見つからない' + notes(true)],
      ['暗号化', f.encrypted ? 'あり (/Encrypt)' : 'なし' + notes(false)],
      ['フォントの埋め込み', (f.fontFiles ? '埋め込みの印あり (/FontFile ' + f.fontFiles + ' 個、フォント ' + f.fonts + ' 個)'
        : f.fonts ? '埋め込みの印が見つからない (フォント ' + f.fonts + ' 個)' : '見つからない') + notes(true)],
      ['外を参照する動作', f.external.length ? f.external.map(x => '/' + x).join('・') + ' が見つかった' + notes(false) : '見つからない' + notes(true)]
    ];
  }
};
