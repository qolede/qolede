// @vitest-environment happy-dom
// 【追加 0.12463】速さと安定のレビュー 5 巡目 セット 3 の直しの試験
import { describe, expect, test } from 'vitest';
import * as L from '../../src/common/limits';
import { TextView } from '../../src/app/formats/text/text-view';
import { openMobi } from '../../src/app/formats/ebook/mobi-read';
import { mobi } from '../fixtures/ebook-make.mjs';
import { playMetafile } from '../../src/common/wasm/metafile-kernels';
import * as g from './metafile-gen';
import fs from 'node:fs';
import path from 'node:path';

describe('文字の表示: 改行の無い長い行は 2 万字ごとの塊に', () => {
  const fill = (text: string) => {
    const el = document.createElement('pre');
    (TextView as unknown as { el: HTMLElement }).el = el;
    TextView.fill(text);
    return el;
  };
  test('区切る字数は 2 万字 (日本語の 1 つの段落の折り返しは、字数の 2 乗に近く時間が伸びる)', () => {
    expect(L.TEXT_CHUNK_CHARS).toBe(20000);
  });
  test('256 KB に満たない文字列でも、長い行があれば塊に分ける。つなぐと元の文字', () => {
    const text = '見出し\n' + '電子成果品の文字。'.repeat(5000) + '\n終わり\n';   // 4.5 万字の 1 行
    expect(text.length).toBeLessThan(256 * 1024);
    const el = fill(text), parts = Array.from(el.children) as HTMLElement[];
    expect(parts.length).toBe(3);   // 頭から 2 万字、次の 2 万字、残り
    expect(parts.every(p => p.className === 'tv-chunk' && p.textContent!.length <= L.TEXT_CHUNK_CHARS + 1)).toBe(true);
    expect(el.textContent).toBe(text);
    expect(TextView.longSplit).toBe(true);
  });
  test('長い行の無い小さな文字列は、今までどおり 1 つのまま (区切った印も立てない)', () => {
    const text = ('あ'.repeat(L.TEXT_CHUNK_CHARS) + '\n').repeat(5);
    const el = fill(text);
    expect(el.children.length).toBe(0);
    expect(el.textContent).toBe(text);
    expect(TextView.longSplit).toBe(false);
  });
  test('hasLongLine: 終わりに改行の無い行・ちょうどの長さ', () => {
    const n = L.TEXT_CHUNK_CHARS;
    expect(TextView.hasLongLine('')).toBe(false);
    expect(TextView.hasLongLine('a'.repeat(n))).toBe(false);
    expect(TextView.hasLongLine('a'.repeat(n + 1))).toBe(true);
    expect(TextView.hasLongLine('x\n' + 'a'.repeat(n) + '\n' + 'b'.repeat(n + 1))).toBe(true);
    expect(TextView.hasLongLine(('a'.repeat(n) + '\n').repeat(3))).toBe(false);
  });
});

describe('Kindle・Mobipocket: 記録の位置が前へ戻る本', () => {
  const blob = (u: Uint8Array) => new Blob([u as Uint8Array<ArrayBuffer>]);
  test('正しい本は今までどおり開く', async () => {
    const b = await openMobi(blob(new Uint8Array(mobi())));
    expect(b.pkg.spine.length).toBeGreaterThan(0);
  });
  test('後ろの記録がみな前の位置を指していても、重ねて読まない (開くか、理由を出して断る)', async () => {
    const u = new Uint8Array(mobi()), dv = new DataView(u.buffer), n = dv.getUint16(76);
    expect(n).toBeGreaterThan(2);
    const first = dv.getUint32(78);
    for (let i = 2; i < n; i++) dv.setUint32(78 + i * 8, first);   // 3 つ目から後ろは、どれも最初の記録の位置
    const r = await openMobi(blob(u)).then(b => 'ok ' + b.pkg.spine.length, e => 'err ' + (e as Error).constructor.name);
    expect(r).toMatch(/^(ok \d+|err (FormatError|UserError))$/);
  });
  test('位置を前へ戻さない (mobi-read.ts)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../src/app/formats/ebook/mobi-read.ts'), 'utf8');
    expect(src).toContain('for (let i = 1; i < n; i++) if (at[i] < at[i - 1]) at[i] = at[i - 1];');
  });
});

describe('Kindle・Mobipocket: 「<」ばかりが並ぶ壊れた本文', () => {
  // 圧縮していない本文 1 つの、いちばん小さな本 (PDB の見出し 78 + 記録の表 + 見出しの記録 + 本文の記録)
  const book = (text: string) => {
    const body = new TextEncoder().encode(text), head = new Uint8Array(248), hv = new DataView(head.buffer);
    hv.setUint16(0, 1); hv.setUint32(4, body.length); hv.setUint16(8, 1); hv.setUint16(10, 4096);
    head.set([0x4d, 0x4f, 0x42, 0x49], 16); hv.setUint32(20, 232); hv.setUint32(24, 2); hv.setUint32(28, 65001); hv.setUint32(36, 6);
    for (let i = 244; i < 248; i++) head[i] = 0xff;   // 索引は無い
    const u = new Uint8Array(78 + 16 + 2 + head.length + body.length), dv = new DataView(u.buffer);
    u.set(new TextEncoder().encode('BOOKMOBI'), 60); dv.setUint16(76, 2);
    dv.setUint32(78, 96); dv.setUint32(86, 96 + head.length);
    u.set(head, 96); u.set(body, 96 + head.length);
    return new Blob([u]);
  };
  test('ふつうの本文は章になる', async () => {
    const b = await openMobi(book('<html><body><p>前の章</p><mbp:pagebreak/><p>後ろの章 <a filepos=0000000012>戻る</a></p></body></html>'));
    expect(b.pkg.spine.length).toBe(2);
  });
  test('「<」が 60 万個並んでも、すぐ終わる (0.12462 までは「<」ごとに遠くの「>」を探し、字数の 2 乗の時間がかかった)', async () => {
    const t = performance.now();
    const r = await openMobi(book('<p>前</p>' + '<'.repeat(600000) + 'a filepos=0000000003>' + '<p>後ろ</p>')).then(b => b.pkg.spine.length, e => (e as Error).constructor.name);
    expect(typeof r === 'number' ? r > 0 : /^(FormatError|UserError)$/.test(r)).toBe(true);
    expect(performance.now() - t).toBeLessThan(10000);
  });
});

describe('EMF: 見出しだけ大きい画像', () => {
  const big = (w: number, h: number, bits: Uint8Array) => {   // w × h、24 ビットと名乗る画像を貼る命令 (画素のデータは bits だけ)
    const head = new Uint8Array(40), hv = new DataView(head.buffer);
    hv.setUint32(0, 40, true); hv.setInt32(4, w, true); hv.setInt32(8, h, true); hv.setUint16(12, 1, true); hv.setUint16(14, 24, true);
    return g.emf([0, 0, 799, 599], [g.rec(17, g.u32(8)), g.rec(9, g.i32(800, 600)), g.rec(11, g.i32(800, 600)), g.stretch([10, 10, 300, 200], [0, 0, w, h], { head, bits })]);
  };
  test('小さなファイルの中の 8,100 万画素と名乗る画像は描かない (画素数の上限をファイルの大きさからも決める)', () => {
    const r = playMetafile(big(9000, 9000, new Uint8Array(12)));
    expect(r === null || !new TextDecoder().decode(r.svg).includes('data:image/')).toBe(true);
  });
  test('400 万画素までの画像は、小さなファイルでも今までどおり描く', () => {
    const r = playMetafile(big(1000, 1000, new Uint8Array(3000)))!;
    expect(new TextDecoder().decode(r.svg)).toContain('data:image/');
  });
});
