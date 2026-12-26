// @vitest-environment happy-dom
// 【追加 0.12341】DjVu の読み (rust/kernels の djvu.rs・djvu_codec.rs と src/app/formats/djvu/djvu-read.ts)。
// 見本は、手で作った 130 × 50 画素の図を DjVuLibre 3.5.28 の道具 (cjb2・c44・djvumake・djvused・djvm) で 3 ページに束ねたもの:
//   1 = 白黒の形 (JB2)・前景の色と背景 (IW44) の 3 層、2 = 白黒だけ・文字の層と見出しつき・左に 90 度回す、3 = 写真だけ (IW44)。
// 絵の答えは DjVuLibre の ddjvu が描いた画素の SHA-256。
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { djvuInfo, djvuPage, djvuText, isDjvuName } from '../../src/app/formats/djvu/djvu-read';
import { FormatError, UserError } from '../../src/common/errors';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';

const DOC = Buffer.from('QVQmVEZPUk0AAAJBREpWTURJUk0AAAA5gQADAAAAUgAAAUYAAAHa///Vv4ofpdkS1El1teo9ydGPRMJOh2t6fQuKYqbppBjZ4H+x5kaq0jNfAEZPUk0AAADrREpWVUlORk8AAAAKAIIAMhgAZAAWAVNqYnoAAAArgPytc4y26drwBlapnyf/lrxqb9mnIWTmzzja+pk0mjnzWfg5v1Ffl8uiWQBGRzQ0AAAAQwBQAQIAggAyiv+CUwtR5OjbmnyonNyo+4GsVBh9hUH3/+hdZnxh3z8///+ntpDGv7DUlQQ6Jj/pj3eiFEcixUoEeL8AQkc0NAAAAE0AUAECAIIAMor/gcknNhzSbmHeEflSQ6bCLxf+t6WOHcJqrWpV6///mg9ppL0CvNkyGP94co8v////whbaJnqgbzBB9017Yr3wFfFHLwBGT1JNAAAAi0RKVlVJTkZPAAAACgCCADIYAGQAFgZTamJ6AAAAK4D8rXOMtuna8AZWqZ8n/5a8am/ZpyFk5s842vqZNJo581n4Ob9RX5fLolkAVFhUegAAADn//6qIiS5CpS5E0aFiHp+qkUkqzOksix9kUrT6su3v1mwFZy1yYrYW1i/4UBNppFehPHRKy5nSEHMARk9STQAAAGtESlZVSU5GTwAAAAoAggAyGABkABYBQkc0NAAAAE0AUAECAIIAMor/gcknNhzSbmHeEflSQ6bCLxf+t6WOHcJqrWpV6///mg9ppL0CvNkyGP94co8v////whbaJnqgbzBB9017Yr3wFfFHLw==', 'base64');
const file = (b: Uint8Array) => new Blob([new Uint8Array(b)]);
const rgbHash = (rgba: Uint8Array) => {   // 透明度を除いた画素の SHA-256
  const rgb = Buffer.alloc(rgba.length / 4 * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4) { rgb[j++] = rgba[i]; rgb[j++] = rgba[i + 1]; rgb[j++] = rgba[i + 2]; }
  return createHash('sha256').update(rgb).digest('hex');
};

describe('DjVu の読み', () => {
  test('拡張子は画像の表示に入り、一覧の印は文書', () => {
    expect(['a.djvu', 'B.DJV', 'a.djvu.txt'].map(isDjvuName)).toEqual([true, true, false]);
    expect(FileTypeConfig.image.exts).toEqual(expect.arrayContaining(['djvu', 'djv']));
  });
  test('ページの大きさ (回した後)・細かさ・見出し', async () => {
    expect(await djvuInfo(file(DOC))).toEqual([{ w: 130, h: 50, dpi: 100, title: '' }, { w: 50, h: 130, dpi: 100, title: '表紙' }, { w: 130, h: 50, dpi: 100, title: '' }]);
  });
  test('3 ページとも DjVuLibre と同じ画素', async () => {
    const f = file(DOC), got: string[] = [];
    for (let i = 0; i < 3; i++) { const { image } = await djvuPage(f, i); got.push(image.w + '×' + image.h + ' ' + rgbHash(image.rgba)); }
    expect(got).toEqual([
      '130×50 7d54137406c2791fd427f562fd58c555bc4db2c7b978485d484bc8fba1b21569',
      '50×130 fa7579eac00e1f4b80e9c12dc244928e2413940a58fbf92b7b98183c386dc340',
      '130×50 172c5c54e25a311595105126130392b110d02f4b7601ef2d625dd3ac311b099b',
    ]);
  });
  test('縮めた絵は、長い辺が目安を下回らない整数分の 1', async () => {
    const { image } = await djvuPage(file(DOC), 2, 30);
    expect([image.w, image.h]).toEqual([33, 13]);
    expect(image.rgba.length).toBe(image.w * image.h * 4);
  });
  test('文字の層 (無いページは空)', async () => {
    const f = file(DOC);
    expect((await djvuText(f, 0)).trim()).toBe('');
    expect((await djvuText(f, 1)).replace(/\s+/g, ' ').trim()).toBe('概要 ABC');
  });
  test('ページが別々のファイルにある作り・DjVu でないもの・範囲の外は、理由の文を出す', async () => {
    const ind = Buffer.from(DOC); ind[ind.indexOf('DIRM') + 8] &= 0x7f;   // 束ねてある印を下ろす
    await expect(djvuInfo(file(ind))).rejects.toThrow(UserError);
    await expect(djvuInfo(file(ind))).rejects.toThrow('ページが別々のファイル');
    await expect(djvuInfo(file(Buffer.from('%PDF-1.4 not djvu')))).rejects.toThrow(FormatError);
    await expect(djvuPage(file(DOC), 3)).rejects.toThrow('範囲の外');
    expect((await djvuInfo(file(DOC))).length).toBe(3);   // 失敗の後も次は開ける
  });
  test('壊した・切ったファイルでも、返るか理由を出すかのどちらか (部品は止まらない)', async () => {
    let seed = 17151;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
    for (let i = 0; i < 300; i++) {
      let b = Buffer.from(DOC);
      for (let k = 0; k <= rnd(4); k++) b[4 + rnd(b.length - 4)] = rnd(256);
      if (rnd(4) === 0) b = b.subarray(0, rnd(b.length));
      const f = file(b);
      for (const run of [() => djvuPage(f, rnd(3)), () => djvuText(f, 1)]) {
        const e = await run().then(() => null, (x: unknown) => x as Error);
        if (e) { expect(e instanceof FormatError || e instanceof UserError, String(e)).toBe(true); expect(e.message).not.toContain('を読めません ('); }
      }
    }
  });
});
