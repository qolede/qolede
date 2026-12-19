// 【追加 0.9971】文字コードの見分け (rust/kernels/src/text_encoding.rs) を、0.9970 までの TypeScript (tests/unit/ref/text-encoding-ts.ts) と比べる。
// 乱したバイト列 (ASCII・Shift_JIS・EUC-JP・UTF-8・BOM 無しの UTF-16・JIS のエスケープ・半角カナ・壊れたバイト・XML の宣言・HTML の meta・
// 途中で切れた字・4 MB を超えるもの) で、推し量りの答えと理由、宣言の名前、短い文字列の読み方などが同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。KERNELS_TEXT=フォルダーで実物のファイルも比べる (下のファイルを全部)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import * as N from '../../src/common/text-encoding';
import * as Ref from './ref/text-encoding-ts';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9971) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0) & 255);
const enc8 = new TextEncoder();

// 字の片 (バイト)
function piece(kind: number): number[] {
  switch (kind) {
    case 0: return cc(pick(['abc', ' ', '\n', '\r\n', '0123', 'Hello, World. ', '\t', ',', 'x']));
    case 1: { const r = rnd(4); return r === 0 ? [0x82, 0x9F + rnd(83)] : r === 1 ? [0x83, 0x40 + rnd(0x56)] : r === 2 ? [0x88 + rnd(0x10), 0x40 + rnd(0xBC)] : [0x81, 0x40 + rnd(0x3E)]; }   // Shift_JIS
    case 2: return [0xA1 + rnd(0x3F)];   // 半角カナ
    case 3: { const r = rnd(5); return r === 0 ? [0xA4, 0xA1 + rnd(83)] : r === 1 ? [0xA5, 0xA1 + rnd(86)] : r === 2 ? [0xB0 + rnd(0x44), 0xA1 + rnd(0x5E)] : r === 3 ? [0x8E, 0xA1 + rnd(0x3F)] : [0x8F, 0xA1 + rnd(0x5E), 0xA1 + rnd(0x5E)]; }   // EUC-JP
    case 4: return [...enc8.encode(pick(['あいう', '漢字', 'é', 'café', 'Ω', '😀', '－', 'ｱｲ', 'ü', 'テスト']))];
    case 5: return [rnd(256)];
    case 6: return [0x1B, ...pick([[0x24, 0x42], [0x24, 0x40], [0x28, 0x42], [0x28, 0x4A], [0x28, 0x49], [0x24, 0x28, pick([0x44, 0x4F, 0x50, 0x51, 0x41])]]), 0x30 + rnd(0x40), 0x21 + rnd(0x5E)];
    case 7: return [0];
    default: return [0xEF, 0xBF, 0xBD];
  }
}
function body(): number[] {
  const out: number[] = [];
  const mix = Array.from({ length: 1 + rnd(3) }, () => rnd(9));
  const n = pick([0, 1, 2, 3, 5, 10, 40, 200, 2000]);
  for (let i = 0; i < n; i++) out.push(...piece(rnd(5) ? pick(mix) : rnd(9)));
  return out;
}
function utf16(s: string, le: boolean, bom: boolean): number[] {
  const out: number[] = bom ? (le ? [0xFF, 0xFE] : [0xFE, 0xFF]) : [];
  for (const ch of s) for (let i = 0; i < ch.length; i++) { const c = ch.charCodeAt(i); out.push(...(le ? [c & 255, c >> 8] : [c >> 8, c & 255])); }
  return out;
}
const NAMES = ['UTF-8', 'utf-8', 'Shift_JIS', 'shift-jis', 'SJIS', 'cp932', 'CP932', 'windows-31j', 'EUC-JP', 'euc_jp', 'eucJP', 'x-euc-jp', 'ujis', 'iso-2022-jp',
  'UTF-16', 'utf-16le', 'UTF16BE', 'ucs-2', 'unicode', 'UTF-32', 'latin1', 'windows-1252', 'ISO-8859-1', 'foo', '', ' utf-8 ', 'MS932', 'ibm-943', 'cp51932', 'cp50220', 'unicode-1-1-utf-8', 'US-ASCII', 'utf-8\t'];
function head(): number[] {
  const nm = pick(NAMES);
  const q = pick(['"', "'"]);
  switch (rnd(9)) {
    case 0: return cc(pick(['', ' ', '\n', '\uFEFF']) + `<?xml version="1.0" encoding=${q}${nm}${q}?>\n`);
    case 1: return cc(`<?xml version="1.0"${pick([' ', '  ', '\n'])}encoding ${pick(['=', ' = '])} ${q}${nm}${pick([q, '', '"', "'"])} standalone="yes"?>`);
    case 2: return cc(`<?xml version="1.0"?><a encoding="${nm}"/>`);
    case 3: return cc(`<?XML x="?" encoding="${nm}"?>`);
    case 4: return cc(pick(['<!DOCTYPE html>', '<html>', '<head>', '<HTML lang="ja">', '<htmlx>', '<!doctype  html>', '']) + `<meta ${pick(['charset', 'http-equiv="Content-Type" content="text/html; charset', 'xcharset', 'CHARSET'])}${pick(['=', ' = '])}${pick(['"', "'", '', '" '])}${nm}"${pick(['>', '/>', ' x>'])}`);
    case 5: return cc(`<html><meta name="a"><meta charset="${nm}">`);
    case 6: return pick([[0xEF, 0xBB, 0xBF], [0xFF, 0xFE], [0xFE, 0xFF], [0x3C, 0, 0x3F, 0], [0, 0x3C, 0, 0x3F], [0xEF, 0xBB]]);
    case 7: return cc('<?xmlencoding="utf-8"?>');
    default: return [];
  }
}
function sample(): Uint8Array {
  const r = rnd(10);
  if (r === 0) { const s = pick(['あいうえおかきくけこ漢字テスト', 'abc あいう 123\r\n', 'ｱｲｳｴｵ', '日本語だけの文です。', 'Hello World this is ascii text']).repeat(1 + rnd(30)); return new Uint8Array(utf16(s, !!rnd(2), !rnd(4))); }
  if (r === 1) return new Uint8Array([...head(), ...body()]);
  const b = body();
  if (rnd(4) === 0 && b.length) b.length = rnd(b.length);   // 途中で切る
  return new Uint8Array(b);
}
const guess = (f: (u: Uint8Array) => N.TextEncodingGuess, u: Uint8Array) => { const g = f(u); return { enc: g.enc, why: g.why, ascii: !!g.ascii }; };

describe('0.9971 文字コードの見分け (Rust と前の TypeScript)', () => {
  test('乱したバイト列で推し量り・宣言・小さな確かめが同じ', () => {
    for (let i = 0; i < FUZZ; i++) {
      const u = sample();
      const where = `#${i} ${Array.from(u.subarray(0, 64)).map(x => x.toString(16).padStart(2, '0')).join(' ')}`;
      expect(guess(N.detectTextEncoding, u), where).toEqual(guess(Ref.detectTextEncoding, u));
      expect(N.sniffTextEncoding(u), where).toBe(Ref.sniffTextEncoding(u));
      expect(N.xmlHeadEncoding(u), where).toBe(Ref.xmlHeadEncoding(u));
      expect(N.htmlMetaEncoding(u), where).toBe(Ref.htmlMetaEncoding(u));
      expect(N.bomEncoding(u), where).toBe(Ref.bomEncoding(u));
      expect(N.xmlUtf16NoBom(u), where).toBe(Ref.xmlUtf16NoBom(u));
      expect(N.jisEscapes(u), where).toBe(Ref.jisEscapes(u));
      expect(N.trimUtf8Tail(u).length, where).toBe(Ref.trimUtf8Tail(u).length);
      const from = rnd(u.length + 2);
      expect(N.firstHigh(u, from), where).toBe(Ref.firstHigh(u, from));
      expect(N.sjisLooksJapanese(u), where).toBe(Ref.sjisLooksJapanese(u));
      expect(N.decodeXmlBytes(u), where).toBe(Ref.decodeXmlBytes(u));
      const short = u.subarray(0, rnd(24));
      expect(N.decodeShortText(short), where).toBe(Ref.decodeShortText(short));
      expect(N.sjisStrict(short), where).toBe(Ref.sjisStrict(short));
      const t = new TextDecoder().decode(short);
      expect(N.utf8LooksLikeSjisKana(t), where).toBe(Ref.utf8LooksLikeSjisKana(t));
      const h = String.fromCharCode(...u.subarray(0, 300)) + (rnd(3) ? '' : '\u3000\uD800é\u00A0');
      expect(N.xmlDeclEncoding(h), where).toBe(Ref.xmlDeclEncoding(h));
      expect(N.xmlDeclRawEncoding(h), where).toBe(Ref.xmlDeclRawEncoding(h));
    }
  });

  test('文字コードの名前', () => {
    const more = ['UTF_8', 'Euc-Jp-Ms', 'SJIS-win', 'X-MS-CP932', 'Windows_932', 'İ', 'ß', 'shift_jis\u3000', '\uFEFFutf-8', 'Σ', 'utf-16BE', 'EUC-JP'];
    for (const nm of [...NAMES, ...more]) {
      expect(N.encodingLabel(nm), nm).toBe(Ref.encodingLabel(nm));
      expect(N.encodingDisplayName(nm), nm).toBe(Ref.encodingDisplayName(nm));
    }
    for (let i = 0; i < 500; i++) {
      const nm = Array.from({ length: rnd(12) }, () => String.fromCharCode(pick([0x41 + rnd(26), 0x61 + rnd(26), 0x2D, 0x5F, 0x30 + rnd(10), 0x20, rnd(0x300)]))).join('');
      if (/^(constructor|__proto__)$/i.test(nm.trim())) continue;
      expect(N.encodingLabel(nm), JSON.stringify(nm)).toBe(Ref.encodingLabel(nm));
      expect(N.encodingDisplayName(nm), JSON.stringify(nm)).toBe(Ref.encodingDisplayName(nm));
    }
  });

  test('4 MB を超えるもの (先頭が ASCII だけで、後ろに日本語がある・無い)', () => {
    const MB = 1 << 20;
    const asc = (n: number, nl: boolean) => { const b = new Uint8Array(n).fill(0x61); if (nl) for (let i = 99; i < n; i += 100) b[i] = 0x0A; return b; };
    const cat = (...a: (Uint8Array | number[])[]) => { const n = a.reduce((s, x) => s + x.length, 0); const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
    const sj = [0x82, 0xA0, 0x8A, 0xBF, 0x8E, 0x9A];
    const eu = [0xA4, 0xA2, 0xB4, 0xC1, 0xBB, 0xFA];
    const cases: [string, Uint8Array][] = [
      ['ASCII だけ 9 MB', asc(9 * MB, true)],
      ['後ろに Shift_JIS', cat(asc(6 * MB, true), sj, asc(MB, true))],
      ['後ろに EUC-JP (改行なし)', cat(asc(5 * MB, false), eu, eu, asc(10, false))],
      ['4 MB ちょうどの所に UTF-8', cat(asc(4 * MB, true), enc8.encode('あいう\n'))],
      ['8 MB の境に Shift_JIS', cat(asc(8 * MB - 1, true), sj)],
      ['先頭から Shift_JIS が 5 MB', (() => { const b = new Uint8Array(5 * MB); const r = [...sj, 0x0D, 0x0A]; for (let i = 0; i < b.length; i++) b[i] = r[i % 8]!; return b; })()],
      ['途中で切れた UTF-8', cat(asc(4 * MB - 2, true), enc8.encode('あ'), asc(100, true))],
    ];
    for (const [name, u] of cases) {
      expect(guess(N.detectTextEncoding, u), name).toEqual(guess(Ref.detectTextEncoding, u));
      expect(N.sjisLooksJapanese(u), name).toBe(Ref.sjisLooksJapanese(u));
    }
  });

  const dir = process.env.KERNELS_TEXT;
  test.skipIf(!dir)('実物のファイル (KERNELS_TEXT)', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
    walk(dir!);
    let n = 0;
    const tm = { N: 0, T: 0 };
    for (const f of files) {
      const u = new Uint8Array(fs.readFileSync(f));
      let t0 = performance.now();
      const a = guess(Ref.detectTextEncoding, u);
      tm.T += performance.now() - t0; t0 = performance.now();
      const b = guess(N.detectTextEncoding, u);
      tm.N += performance.now() - t0;
      expect(b, f).toEqual(a);
      expect(N.sjisLooksJapanese(u), f).toBe(Ref.sjisLooksJapanese(u));
      expect(N.xmlHeadEncoding(u), f).toBe(Ref.xmlHeadEncoding(u));
      n++;
    }
    console.log(`実物 ${n} 個が同じ。推し量りの時間 N ${tm.N.toFixed(1)} ms・T ${tm.T.toFixed(1)} ms`);
  });
});
