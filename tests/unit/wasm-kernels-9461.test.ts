// 【追加 0.9461】PDF の簡易な確かめの文字探しを rust/kernels (pdf_facts.rs) に移した試験。
// 前の TypeScript (tests/unit/ref/pdf-facts-scan-ts.ts。TextDecoder('latin1') + 正規表現) と、乱数で作ったバイト列・実物に近い PDF で同じ結果かを比べる。
// 回数は QD_PDF_FACTS_N で増やせる (既定 20000)
import { describe, expect, it } from 'vitest';
import * as ref from './ref/pdf-facts-scan-ts';
import { readPdfFacts, scanPdfFacts, scanPdfFactsBytes } from '../../src/app/formats/pdf/pdf-facts-scan';
import { PDF_FACTS_SCAN_BYTES } from '../../src/common/limits';
import * as refPage from './ref/pdf-page-size-ts';   // 【追加 0.9462】
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';

const latin1 = (u8: Uint8Array) => new TextDecoder('latin1').decode(u8);
const bytesOf = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
/** 前の readPdfFacts と同じ判定 (先頭 1024 字に %PDF- が無ければ null) で前の scan を呼ぶ */
const oldOf = (u8: Uint8Array, whole = true) => {
  const s = latin1(u8);
  return /%PDF-/.test(s.slice(0, 1024)) ? ref.scanPdfFacts(s, whole) : null;
};

// 式の境目を突く切れ端 (空白は \s になる 0x09〜0x0D・0x20・0xA0 と、ならない 0x85・0x1C)
const WS = ['\t', '\n', '\x0b', '\x0c', '\r', ' ', '\xa0', '\x85', '\x1c', '', '', '  '];
const PIECES = [
  '/', '#', '#2F', '#41', '#20', '#a0', '#A0', '#25', '#5', '#4', '#xz', '#53', '#55RI', '#46ont', '#54ype', '#30', '%', '%PDF-', '%PDF-1.7', '1.', '.4',
  '<', '<<', '>', '>>', '(', ')', '[', ']', '{', '}', '=', '"', "'", '0', '1', '12', '007', '9', 'R', 'Rx', 'R_', 'x', '_', 'D', 's', '2', '3',
  ' obj', 'obj', 'endobj', '1 0 obj', '12 0 obj\n', '0 obj', '\nendobj\n',
  '/S', '/S ', '/S/', '/Subtype', '/Type', '/Type ', '/Font', '/FontDescriptor', '/FontFile', '/FontFile2', '/FontFile3', '/FontFile4', 'Descriptor', 'Descriptorx',
  '/Type3', '/Type0', 'Type3', 'Type0', '/TrueType', '/RichMedia', 'RichMedia', 'RichMediaX', '/JS', '/JSON', '/JavaScript', 'JavaScript', 'JavaScriptx',
  'Launch', 'GoToR', 'GoToE', 'URI', 'URIx', 'SubmitForm', 'ImportData', '/OpenAction', '/AA', '/AAx', '/Encrypt', '/EmbeddedFile', '/EmbeddedFiles', 's_',
  '/Outlines', '/ObjStm', 'ObjStm', 'pdfaid:part', '<pdfaid:part>', 'pdfaid:conformance', '<pdfaid:conformance>', 'a', 'B', 'z',
  '\xe9', '\xff', '\x80', '\x9f', '\x00', ...WS,
];
let seed = 9331;
// mulberry32 (掛け算を 32 ビットで。浮動小数点の掛け算の線形合同法は下の桁が潰れて偏る)
const rnd = (n: number) => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (((t ^ (t >>> 14)) >>> 0) % n);
};
const randomText = (n: number) => {
  let s = '';
  for (let i = 0; i < n; i++) {
    const r = rnd(100);
    s += r < 70 ? PIECES[rnd(PIECES.length)] : r < 95 ? WS[rnd(WS.length)] : r < 99 ? String.fromCharCode(rnd(256)) : 'x'.repeat(rnd(20000));   // 長い詰め物 (オブジェクトの前後 16384 字)
  }
  return s;
};

describe('部品 (pdf_facts) と前の TypeScript が同じ事実を拾う', () => {
  const N = Number(process.env.QD_PDF_FACTS_N || 20000);
  it(`乱数のバイト列 ${N} 個 (# 書き・空白・数・参照・フォントのオブジェクト)`, () => {
    for (let t = 0; t < N; t++) {
      const s = (rnd(4) ? '%PDF-1.' + rnd(10) + '\n' : '') + randomText(rnd(60));
      const u8 = bytesOf(s);
      const whole = !!rnd(2);
      expect(scanPdfFactsBytes(u8, whole), JSON.stringify(s.length > 400 ? s.slice(0, 400) + '…' : s)).toEqual(oldOf(u8, whole));
      expect(scanPdfFacts(s, whole)).toEqual(ref.scanPdfFacts(s, whole));   // PDF かどうかを見ない入口 (PdfFacts.scan)
    }
  });
  it('フォントのオブジェクトの組み合わせ (埋め込み・Type0・Type3 の記述子・同じオブジェクトの 2 つ目)', () => {
    const objs = [
      '<< /Type /Font /Subtype /TrueType /FontDescriptor 2 0 R >>', '<< /Type /FontDescriptor /FontFile2 9 0 R >>', '<< /Type /FontDescriptor /Flags 4 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type0 /DescendantFonts [6 0 R] >>',
      '<< /Type /Font /Subtype /Type3 /FontDescriptor 4 0 R >>', '<< /Type /Font /Subtype /Type3 /FontDescriptor\xa04 0 R >>', '<< /Type /Font /Subtype#20/Type3 >>',
      '<< /Type /Font /A << /Type /Font >> >>', '<< /Type/FontDescriptor/FontFile3 1 0 R>>', '<< /Type /FontDescriptor /Subtype /Type3 >>', '<< /T#79pe /Font >>',
    ];
    for (let t = 0; t < 10000; t++) {
      let s = '%PDF-1.4\n';
      const n = 1 + rnd(8);
      for (let i = 0; i < n; i++) s += (1 + rnd(5)) + (rnd(4) ? ' 0 obj\n' : ' 0  x\n') + objs[rnd(objs.length)] + (rnd(6) ? '\nendobj\n' : '\n');
      const u8 = bytesOf(s);
      expect(scanPdfFactsBytes(u8, true), JSON.stringify(s)).toEqual(oldOf(u8));
    }
  });
  it('PDF/A の申告・版・動作の並び (JavaScript と RichMedia を後から足す順)', () => {
    const cases = [
      '%PDF-1.7 <pdfaid:part> 2 </pdfaid:part><pdfaid:conformance>\tb\n<', '%PDF-2.0 pdfaid:part = "3" pdfaid:conformance=\'a\'', 'x <pdfaid:part>1</ pdfaid:part="2"',
      '%PDF-1.4 /S /RichMedia /JS (x)', '%PDF-1.4 /S /URI /Subtype /RichMedia /JavaScript 3 0 R', '%PDF-1.4 /S\xa0/Launch /S /JavaScript /Subtype /RichMedia',
      '%PDF-1.4 /OpenAction [3 0 R /Fit] /AA << >> /Encrypt\n5 0 R /Outlines << >>', '%PDF-1.4 /OpenAction 3 0 Rx /Encrypt<<', '%PDF-1.4 /Encrypt 5 0 Rx',
      // 番号の無い記述子 (前に endobj がある) は、その前のオブジェクトの番号を使わない
      '%PDF-1.4\n4 0 obj\n<< /Type /Font /Subtype /Type3 /FontDescriptor 4 0 R >>\nendobj\n5 0  x\n<< /Type /FontDescriptor /Flags 4 >>\n',
      '%PDF-1.4\n4 0 obj\n<< /Type /Font /Subtype /Type3 /FontDescriptor 0004 0 R >>\nendobj\n 7\xa0 0 obj << /Type /FontDescriptor >>', '%PDF-1.4 12345678901234567890123 0 obj << /Type /FontDescriptor >>',
      '%PDF-1.4 /EmbeddedFiles /EmbeddedFile_ /Type /ObjStm /Type/ObjStmX', '%PDF-1.x %PDF-1.5', ' '.repeat(1020) + '%PDF-1.5', '%PDF-1.4 /#4A#53 (x)',
    ];
    for (const s of cases) expect(scanPdfFactsBytes(bytesOf(s), true), JSON.stringify(s)).toEqual(oldOf(bytesOf(s)));
  });
  it('PdfFacts.scan の字の置き換え: 0xFF より上の字 (空白・ほか) も前と同じ', () => {
    for (let t = 0; t < 3000; t++) {
      let s = '/S' + ['\u3000', '\u2028', '\ufeff', '\u0100', '\u65e5', ' '][rnd(6)] + '/URI ' + randomText(rnd(20)).replaceAll('x', () => ['\u3000', '\u65e5', '\u00a0'][rnd(3)]);
      if (rnd(2)) s = '/A#42\u3000/Type\u2029/Font ' + s;
      expect(scanPdfFacts(s, true), JSON.stringify(s)).toEqual(ref.scanPdfFacts(s, true));
    }
  });
  it('ファイルから: 全体を読むもの・先頭と末尾だけのもの (間に改行を挟む)・PDF でないもの', async () => {
    const small = new Blob([bytesOf('%PDF-1.6\n1 0 obj << /Type /Font /Subtype /Type1 >> endobj /S /GoToR')]);
    expect(await readPdfFacts(small)).toEqual(await ref.readPdfFacts(small));
    const half = Math.floor(PDF_FACTS_SCAN_BYTES / 2);
    const big = new Uint8Array(PDF_FACTS_SCAN_BYTES + 100);
    big.set(bytesOf('%PDF-1.4\n/Type /Font'));
    big.set(bytesOf('/S'), half - 2);                // 先頭の終わりの /S と末尾の頭の /URI は改行でつながる (\s)
    big.set(bytesOf('/URI /Encrypt<<'), big.length - half);
    big.set(bytesOf('/S /Launch'), half + 10);       // 読まない真ん中
    const b = new Blob([big]);
    const r = await readPdfFacts(b);
    expect(r).toEqual(await ref.readPdfFacts(b));
    expect(r).toMatchObject({ whole: false, encrypted: true, external: ['URI'], fonts: 1 });
    expect(await readPdfFacts(new Blob(['PK\x03\x04']))).toBeNull();
  });
});

// 【追加 0.9462】1 ページ目の大きさ (pdf_page_size) を前の PdfFacts.pageSizeOf と比べる
const NUMS = ['0', '300', '600', '-0', '+320', '.5', '4.', '-.5', '1e3', '00012', '9'.repeat(400), '7.25', '+', '-', '.', '12a'];
const pick = <T,>(a: T[]) => a[rnd(a.length)];
const box = () => rnd(8) ? '[' + pick(WS) + [0, 1, 2, 3].map(() => pick(NUMS)).join(pick([' ', '\n', '\xa0', '  ', ''])) + pick(WS) + (rnd(10) ? ']' : '') : (1 + rnd(6)) + ' 0 R';
const pageObj = () => {
  const parts = ['<<'];
  for (let k = rnd(7); k > 0; k--) parts.push(pick([
    '/Type /Page', '/Type/Pages', '/Type /Catalog', '/Type /PageX', '/MediaBox ' + box(), '/MediaBoxX ' + box(), '/CropBox' + pick(WS) + box(), '/Rotate ' + pick(['90', '270', '-90', '450', '-0', '- 9', '0090', '180']),
    '/Kids [' + (1 + rnd(6)) + ' 0 R ' + (1 + rnd(6)) + ' 0 R]', '/Kids [' + (1 + rnd(6)) + ' 0 R', '/Kids ' + (1 + rnd(6)) + ' 0 R', '/Pages ' + (1 + rnd(6)) + ' 0 R', '/Pages [' + (1 + rnd(6)) + ' 0 R',
    '/Parent ' + (1 + rnd(6)) + ' 0 R', '/Root ' + (1 + rnd(6)) + ' 0 R', ' ' + pick(PIECES) + ' ']));
  return parts.join(' ') + ' >>';
};
// 形の整った木 (目録 1・根 2・中の段 5・ページ 3 と 4) を作り、値を乱数で変え、切れ端を差し込む
const treeDoc = () => {
  const objs: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [' + pick(['5 0 R 4 0 R', '3 0 R 4 0 R', '4 0 R 3 0 R']) + '] /Count 2 ' + (rnd(2) ? '/MediaBox ' + box() : '') + (rnd(3) ? '' : ' /Rotate ' + pick(['90', '270', '-90'])) + ' >>',
    5: '<< /Type /Pages /Parent 2 0 R /Kids [3 0 R] ' + (rnd(2) ? '/CropBox ' + box() : '') + ' >>',
    3: '<< /Type /Page /Parent ' + pick(['2', '5']) + ' 0 R ' + (rnd(3) ? '/MediaBox ' + box() : '') + (rnd(3) ? '' : ' /CropBox ' + box()) + (rnd(3) ? '' : ' /Rotate ' + pick(['90', '270', '0', '-270'])) + ' >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 300] >>',
    6: '[0 0 ' + pick(NUMS) + ' ' + pick(NUMS) + ']',
  };
  const order = [1, 2, 3, 4, 5, 6].sort(() => rnd(3) - 1).filter(() => rnd(12));
  let s = '%PDF-1.7\n';
  for (const n of order) s += n + ' 0 obj\n' + objs[n] + '\nendobj\n';
  if (rnd(4)) s += 'trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF\n';
  if (!rnd(4)) s += '2 0 obj\n<< /Type /Pages /Kids [4 0 R 3 0 R] >>\nendobj\n';   // 追記
  // 切れ端を差し込む
  for (let k = rnd(4); k > 0; k--) { const at = rnd(s.length); s = s.slice(0, at) + pick([...PIECES, ' 0 R', '/Kids [', ']', '[', '/MediaBox', '/Rotate 90', '/Parent 2 0 R']) + s.slice(at); }
  return s;
};
const pageDoc = () => {
  if (rnd(2)) return treeDoc();
  let s = rnd(3) ? '%PDF-1.7\n' : '';
  for (let n = rnd(9); n > 0; n--) {
    const num = rnd(10) ? String(1 + rnd(6)) : pick(['01', '1 1', 'x1', '11']);
    s += num + pick([' 0 obj', ' 0 obj\n', '\t0\xa0obj', ' 0 objx', ' 1 obj']) + '\n' + (rnd(6) ? pageObj() : '[' + [0, 1, 2, 3].map(() => pick(NUMS)).join(' ') + ']') + (rnd(8) ? '\nendobj\n' : '\n');
  }
  if (rnd(3)) s += 'trailer\n<< /Size 9 /Root ' + (1 + rnd(6)) + ' 0 R >>\n';
  if (!rnd(5)) s += 'x'.repeat(rnd(70000));   // 65536 字・4096 字の切り詰め
  return s;
};
describe('1 ページ目の大きさ (pdf_page_size) が前と同じ', () => {
  it(`乱数のページの木 ${Math.floor(Number(process.env.QD_PDF_FACTS_N || 20000) / 2)} 個`, () => {
    const N = Math.floor(Number(process.env.QD_PDF_FACTS_N || 20000) / 2);
    let found = 0;
    for (let t = 0; t < N; t++) {
      const s = pageDoc();
      const a = refPage.pageSizeOf(s);
      if (a) found++;
      expect(PdfFacts.pageSizeOf(s), JSON.stringify(s.length > 600 ? s.slice(0, 600) + '…' : s)).toEqual(a);
    }
    expect(found).toBeGreaterThan(N / 20);   // 大きさの分かるものも十分に混ざる
  });
});

// 実物の PDF (QD_PDF_LIST = 1 行に 1 つのパスを書いたファイル)。無ければ飛ばす。そのままのものと、壊したもの (切れ端を差し込む・バイトを変える) を比べ、速さも測る
const LIST = process.env.QD_PDF_LIST;
describe.skipIf(!LIST)('実物の PDF', () => {
  it('前と同じ事実 (そのまま・壊したもの) と速さ', async () => {
    const fs = await import('node:fs');
    const files = fs.readFileSync(LIST!, 'utf8').split('\n').filter(Boolean);
    let tOld = 0, tNew = 0, bytes = 0, found = 0, tPageOld = 0, tPageNew = 0, pageFound = 0;
    for (const f of files) {
      const u8 = new Uint8Array(fs.readFileSync(f));
      for (let v = 0; v < 6; v++) {
        let x = u8;
        if (v) {   // 壊したもの: 切れ端を差し込み、バイトを変える
          const parts: Uint8Array[] = [];
          let at = 0;
          for (let k = 0; k < 40; k++) {
            const p = Math.min(u8.length, at + rnd(Math.max(1, Math.floor(u8.length / 20))));
            parts.push(u8.subarray(at, p), bytesOf(PIECES[rnd(PIECES.length)] + WS[rnd(WS.length)]));
            at = p;
          }
          parts.push(u8.subarray(at));
          x = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
          let o = 0;
          for (const p of parts) { x.set(p, o); o += p.length; }
          for (let k = 0; k < 20; k++) x[rnd(x.length)] = rnd(256);
        }
        const t0 = performance.now();
        const a = oldOf(x);
        const t1 = performance.now();
        const b = scanPdfFactsBytes(x, true);
        const t2 = performance.now();
        expect(b, f + ' #' + v).toEqual(a);
        // 【追加 0.9462】1 ページ目の大きさ (先頭 2 MB と末尾 1 MB を改行でつなぐ。前の firstPageSize と同じ)
        const head = x.subarray(0, PdfFacts.PAGE_HEAD_BYTES), from = Math.max(PdfFacts.PAGE_HEAD_BYTES, x.length - PdfFacts.PAGE_TAIL_BYTES);
        const s2 = latin1(head) + (x.length > from ? '\n' + latin1(x.subarray(from)) : '');
        const t3 = performance.now();
        const pa = /%PDF-/.test(s2.slice(0, 1024)) ? refPage.pageSizeOf(s2) : null;
        const t4 = performance.now();
        const pb = await PdfFacts.firstPageSize(new Blob([x]));
        const t5 = performance.now();
        expect(pb, f + ' #' + v + ' 大きさ').toEqual(pa);
        if (!v) { tPageOld += t4 - t3; tPageNew += t5 - t4; if (pa) pageFound++; }
        if (!v) { tOld += t1 - t0; tNew += t2 - t1; bytes += x.length; if (a && (a.fonts || a.external.length || a.pdfa)) found++; }
      }
    }
    console.log(`実物 ${files.length} 本 ${(bytes / 1e6).toFixed(1)} MB (事実のあるもの ${found} 本): 前 ${tOld.toFixed(0)} ms、部品 ${tNew.toFixed(0)} ms`);
    console.log(`1 ページ目の大きさ (分かったもの ${pageFound} 本): 前 ${tPageOld.toFixed(0)} ms (読む時間を除く)、部品 ${tPageNew.toFixed(0)} ms (読む時間を含む)`);
  }, 600000);
});
