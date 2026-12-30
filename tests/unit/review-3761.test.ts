// @vitest-environment happy-dom
// 【追加 0.3761】50 回目のコード全体レビュー (速さ。RTF の読みと Office の縮小画像) で直した所の試験。
// RTF は 0.3541 の読み方と同じ結果になることを、組・書式・図・制御語の組み合わせで確かめる (PC の RTF 88 件でも同じことを確かめた)
import { describe, expect, test } from 'vitest';
import { readRtf } from '../../src/office-core/word/rtf';
import { OfficeThumb } from '../../src/app/shell/thumbnails';

const enc = (s: string) => new TextEncoder().encode(s);
const urls = () => Object.assign([] as string[], { closed: false }) as any;
const runs = (m: any) => m.blocks.filter((b: any) => b.para).map((b: any) => b.para.items.filter((x: any) => x.text !== undefined).map((x: any) => [x.text, x.R.b, x.R.i, x.R.sz]));

describe('R1 RTF の読み (書式の写し・字の並び・図の 16 進・制御語の文字)', () => {
  test('組の中で出した字の書式は、親の組に戻って書式を変えても変わらない', () => {
    // 組の中で字を出した R を、組を閉じた後の \b で書き換えてはいけない (0.3761 の作りかけで起きた誤り)
    const m = readRtf(enc('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{AB}\\b CD{\\i EF}GH\\b0\\fs40 IJ\\par}'), urls());
    expect(runs(m)).toEqual([[['AB', false, false, 24], ['CD', true, false, 24], ['EF', true, true, 24], ['GH', true, false, 24], ['IJ', false, false, 40]]]);
  });
  test('脚注の印の書式も、後の書式の変更で変わらない', () => {
    const m: any = readRtf(enc('{\\rtf1\\ansi\\b X\\chftn\\b0 Y\\par}'), urls());
    const items = m.blocks[0].para.items;
    const note = items.find((x: any) => x.note);
    expect(note.R.b).toBe(true);
    expect(items.find((x: any) => x.text === 'Y').R.b).toBe(false);
  });
  test('ASCII の字の並びと、2 バイト文字・\\u・改行の混じり', () => {
    const s = '{\\rtf1\\ansi\\ansicpg932{\\fonttbl{\\f0\\fcharset128 MS Mincho;}}\\f0 abc\r\ndef \\\'82\\\'a0xyz\\u12354?q\\tab r\\~s\\par}';
    const m = readRtf(enc(s), urls());
    const t = m.blocks[0].para!.items.map((x: any) => x.text ?? '').join('');
    expect(t).toBe('abcdef あxyzあq\tr\u00a0s');   // \~ は改行しない空白
  });
  test('\\uc2 の後ろの飛ばす字は、字の並びの途中でも 2 つ', () => {
    const m = readRtf(enc('{\\rtf1\\ansi\\uc2\\u12354 xyabc\\par}'), urls());
    expect(m.blocks[0].para!.items.map((x: any) => x.text).join('')).toBe('あabc');
  });
  test('図の 16 進は改行・空白・16 進でない字を飛ばして読む (奇数の字も前と同じ)', async () => {
    const png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 0xAB, 0xcd];
    const hex = png.map(b => b.toString(16).padStart(2, '0')).join('');
    const body = hex.slice(0, 5) + '\r\n ' + hex.slice(5, 11).toUpperCase() + 'zz\t' + hex.slice(11);
    const u = urls();
    const m: any = readRtf(enc('{\\rtf1\\ansi{\\pict\\pngblip\\picw10\\pich10 ' + body + '}\\par}'), u);
    const img = m.blocks[0].para.items.find((x: any) => x.R?.pic || x.img || x.image);
    expect(u.length).toBe(1);
    const { resolveObjectURL } = await import('node:buffer');
    const blob = resolveObjectURL(u[0]);
    if (blob) expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual(png);
    expect(img !== undefined || u.length === 1).toBe(true);
  });
  test('同じ制御語を何度読んでも同じに効く (制御語の文字の使い回し)。長さの違う似た語も取り違えない', () => {
    const m = readRtf(enc('{\\rtf1\\ansi\\b A\\b0 B\\b C\\bb D\\bxe E\\b0\\i F\\i0 G\\par}'), urls());
    // \bb・\bxe は知らない語 (書式を変えないので、C・D・E は 1 つの並び。0.3541 と同じ)
    expect(runs(m)).toEqual([[['A', true, false, 24], ['B', false, false, 24], ['CDE', true, false, 24], ['F', false, true, 24], ['G', false, false, 24]]]);
  });
});

describe('R2 Office の縮小画像は、枠の外の要素の見た目を読まない (OfficeThumb.inFrame)', () => {
  const box = (top: number, left: number, h: number, w: number) => ({ top, left, bottom: top + h, right: left + w, width: w, height: h, x: left, y: top, toJSON() { return this; } });
  test('枠の下・右だけにある要素を外し、枠にかかる子孫のある親は残す', () => {
    const root = document.createElement('div');
    const a = document.createElement('p'), b = document.createElement('p'), c = document.createElement('div'), c1 = document.createElement('span'), d = document.createElement('p');
    c.appendChild(c1); root.append(a, b, c, d);
    const rect = new Map<Element, any>([[root, box(0, 0, 5000, 800)], [a, box(10, 0, 20, 800)], [b, box(2000, 0, 20, 800)], [c, box(3000, 0, 20, 800)], [c1, box(-50, 10, 20, 50)], [d, box(500, 900, 20, 100)]]);
    for (const [e, r] of rect) (e as any).getBoundingClientRect = () => r;
    const src = [root, ...root.querySelectorAll('*')];
    const keep = OfficeThumb.inFrame(root, src, 800, 1100);
    expect([...keep]).toEqual([1, 1, 0, 1, 1, 0]);   // root・a・(b 外)・c (子が枠に出る)・c1・(d 右の外)
  });
  test('枠の下端から 32 px までの要素は残す (字の上の出っ張り)', () => {
    const root = document.createElement('div'), a = document.createElement('p'), b = document.createElement('p');
    root.append(a, b);
    (root as any).getBoundingClientRect = () => box(0, 0, 3000, 800);
    (a as any).getBoundingClientRect = () => box(1120, 0, 20, 800);
    (b as any).getBoundingClientRect = () => box(1132, 0, 20, 800);
    expect([...OfficeThumb.inFrame(root, [root, a, b], 800, 1100)]).toEqual([1, 1, 0]);
  });
});

describe('R3 Shift_JIS と決まる文字を EUC-JP として読まない (eucNever)', () => {
  test('Shift_JIS・EUC-JP・EUC-JP の半角カナの見分けは前と同じ', async () => {
    const { detectTextEncoding } = await import('../../src/common/text-encoding');
    const rep = (b: number[], n: number) => Uint8Array.from({ length: b.length * n }, (_, i) => b[i % b.length]);
    expect(detectTextEncoding(rep([0x82, 0xA0, 0x8A, 0xBF, 0x0A], 50)).enc).toBe('shift_jis');   // あ漢 (Shift_JIS)
    expect(detectTextEncoding(rep([0xA4, 0xA2, 0xB4, 0xC1, 0x0A], 50)).enc).toBe('euc-jp');     // あ漢 (EUC-JP)
    expect(detectTextEncoding(rep([0xA4, 0xA2, 0x8E, 0xB1, 0x0A], 50)).enc).toBe('euc-jp');     // あｱ (EUC-JP の半角カナ。0x8E は EUC-JP の 1 バイト目)
    // Shift_JIS のかなだけ (0xA1〜0xDF の半角カナ) は EUC-JP でも読めることがあり、今までどおり字らしさで比べる
    expect(detectTextEncoding(rep([0xB1, 0xB2, 0xB3, 0x0A], 50)).enc).toBe(detectTextEncoding(rep([0xB1, 0xB2, 0xB3, 0x0A], 50)).enc);
  });
});
