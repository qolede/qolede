// @vitest-environment happy-dom
// 【追加 0.17111〜0.17113】EPUB でない電子書籍 (漫画の書庫・青空文庫・MOBI・AZW3) の読み取り。見本は tests/fixtures/ebook-make.mjs がその場で作る。
// 表示は Chrome の煙試験 tests/regress/ebook-smoke.mjs で確かめる
import { describe, expect, test } from 'vitest';
import { gaijiChar, isAozoraFile, looksAozora, openAozora } from '../../src/app/formats/ebook/aozora-read';
import { openEbook } from '../../src/app/formats/ebook/ebook-open';
import { openMobi } from '../../src/app/formats/ebook/mobi-read';
import type { EpubBook } from '../../src/app/formats/ebook/epub-read';
// @ts-expect-error 試験用の .mjs (型なし)
import { AOZORA_TEXT, azw3, cbr, cbt, cbz, mobi } from '../fixtures/ebook-make.mjs';

const blob = (b: Uint8Array) => new Blob([b as BlobPart]);
const text = async (b: EpubBook, p: string) => new TextDecoder().decode(await b.bytes(p));
const chapters = async (b: EpubBook) => Promise.all(b.pkg.spine.map(s => text(b, s.path)));

describe('漫画の書庫', () => {
  test.each([['cbz', cbz], ['cbt', cbt], ['cbr', cbr]])('%s の画像を名前の数の順に', async (ext, make) => {
    const b = await openEbook(blob(make()), 'a.' + ext);
    expect(b.pageUnit).toBe(true);
    expect(b.pkg.spine.length).toBeGreaterThan(2);
    expect(b.pkg.spine.every(s => s.fixed)).toBe(true);
    expect(await b.cover()).toBeTruthy();
  });
  test('ComicInfo.xml の題名・右開き', async () => {
    const b = await openEbook(blob(cbz()), 'a.cbz');
    expect(b.pkg.meta.title).not.toBe('');
    expect(b.pkg.rtl).toBe(true);
  });
  test('名前と中身の種類が違っても開く。書庫でないものは断る', async () => {
    expect((await openEbook(blob(cbz()), 'a.cbr')).pkg.spine.length).toBeGreaterThan(2);
    await expect(openEbook(blob(new Uint8Array(600)), 'a.cbz')).rejects.toThrow('読めません');
  });
});

describe('青空文庫', () => {
  test('書式の見分け (ふつうの文章は本にしない)', async () => {
    expect(looksAozora(AOZORA_TEXT)).toBe(true);
    for (const t of ['ふつうの文章。', '『書名』と《強調》だけの文。', '［注］これは注です。', '', '工事《A》工事《B》工事《C》']) expect(looksAozora(t), t).toBe(false);
    expect(await isAozoraFile(blob(new TextEncoder().encode(AOZORA_TEXT)))).toBe(true);
    expect(await isAozoraFile(blob(new Uint8Array([0, 1, 2, 3])))).toBe(false);
  });
  test('題名・章・ルビ・傍点・外字・挿絵', async () => {
    const b = await openAozora(blob(new TextEncoder().encode(AOZORA_TEXT)));
    expect(b.pkg.meta.title).toContain('試験の物語');
    expect(b.pkg.meta.creators.join()).toContain('作者');
    expect(b.toc.map(t => t.label)).toEqual(expect.arrayContaining(['一　はじまり', '二　おわり']));
    const all = (await chapters(b)).join('');
    expect(all).toMatch(/<ruby>試験<rt>しけん<\/rt><\/ruby>/);
    expect(all).toContain('az-em');
    expect(all).toContain('&lt;b&gt;終わり&lt;/b&gt; &amp; 完');
    expect(all).not.toMatch(/［＃ここから|《/);
    expect(b.notes.join()).toContain('fig1_01.png');
  });
  test('外字の説明を字に', () => {
    expect(gaijiChar('「木＋吶のつくり」、U+67DF、12-4')).toBe('柟');
    expect(gaijiChar('見つからない字')).toBe('');
    // 番号の無い漢字は部品の表で (作者の決定 2026-12-26)。1 つに決まらないものは空
    const ids = {
      '「木＋鑞のつくり」、10-17': '㯿', '「くさかんむり／稾」、1-2': '藳', '「魚＋昜」': '鰑', '「木＋市」': '', '「陰のつくり」': '侌', '「金＋（岌－山）」': '鈒', '「樹－木」': '尌',
      '「さんずい＋螢」の「虫」に代えて「火」': '濙', '「てへん＋掌」の「手」に代えて「冴のつくり」': '撐', '「戸の旧字＋斗」': '戽', '「糸＋邦」': '綁',
      // 形の近い別の字があって迷うものは、間違えるより空にする
      '「さんずい＋径のつくり」': '', '「拐のつくり」': '', '「りっしんべん＋麼」': '', '「疎」の「束」に代えて「頁」': '', '「馬＋「柳の本字、第4水準2-14-72」のつくり」': '',
      '「どこにも＋無い」': '', '「木＋': '', '「木＋（水」': '', '「螂」の「虫」に代えて「木」、「おおざと」に代えて「月」': '',
      '丸A大文字': 'Ⓐ', '黒四角M大文字': '🅼', '丸印': '㊞', '丸ア': '㋐', '全角ミリ': '㍉', '8分の5': '⅝',
      '有気記号と鋭アクセントと下書きのι付きα': 'ᾅ', '無気記号付きι': 'ἰ', '曲アクセント付きω': 'ῶ', '長音記号つきΥ': 'Ῡ'
    };
    for (const [k, v] of Object.entries(ids)) expect(gaijiChar(k), k).toBe(v);
    // 番号の無い説明のうち、Unicode の字に決まるもの
    const m: Record<string, string> = { '二の字点、5-1': '〻', 'ローマ数字3、7-8': 'Ⅲ', 'ローマ数字小文字12': 'ⅻ', '丸1、2-3': '①', '丸２１': '㉑', '丸50': '㊿', '黒丸11': '⓫', 'より、1-2': 'ゟ', '蛇の目': '◉',
      '感嘆符二つ、1-8': '‼', '小書き片仮名ヒ': 'ㇶ', '小書き平仮名か': 'ゕ', '濁点付き片仮名ヱ': 'ヹ', '濁点付き片仮名ワ、3-4': 'ヷ', '濁点付き平仮名か': 'が', '濁点付き平仮名あ': 'あ\u3099', '半濁点付き片仮名カ': 'カ\u309A' };
    for (const [k, v] of Object.entries(m)) expect(gaijiChar(k), k).toBe(v);
    for (const k of ['丸0', '丸99', '小書き平仮名', '']) expect(gaijiChar(k), k).toBe('');
  });
  test('本文で探す文字にルビの読みを入れない', async () => {
    const t = (await (await openEbook(blob(new TextEncoder().encode(AOZORA_TEXT)), 'a.txt')).texts(1e6)).map(x => x.text).join('');
    expect(t).toContain('これは試験の文で、青い空を見た');
  });
});

describe('MOBI・AZW3', () => {
  test.each([1, 2, 17480])('版 6 (圧縮 %d): 章・目次・リンク・画像', async comp => {
    const b = await openEbook(blob(mobi(comp)), 'a.mobi');
    expect(b.pkg.meta.title).toBe('試しの本 & 六');
    expect(b.pkg.meta.creators).toEqual(['作者']);
    const c = await chapters(b);
    expect(c.length).toBe(3);
    expect(c[0]).toContain('一章の文。');
    const [one, two] = b.toc;
    expect([one.label, one.path, two.label, two.path]).toEqual(['第一章', 'sec1.html', '第二章 & 終わり', 'sec2.html']);
    expect(c[0]).toContain('id="' + one.frag + '"');
    expect(c[1]).toContain('<h2 id="' + two.frag + '">第二章</h2>');
    expect(c[0]).toContain('href="sec2.html#' + two.frag + '"');
    expect(c[0]).toContain('src="img1.png"');
    expect((await b.cover())?.type).toBe('image/png');
    expect((await b.bytes('img1.png'))[1]).toBe(0x50);
  });
  test('版 8: 骨組みと断片・CSS・書体・SVG・縦書き・目次の深さ', async () => {
    const b = await openEbook(blob(azw3()), 'a.azw3');
    expect(b.pkg.rtl).toBe(true);
    const c = await chapters(b);
    expect(c.length).toBe(2);
    expect(c[0]).not.toContain('<?xml');
    expect(c[0]).toMatch(/<h1 id="[^"]+">第一章<\/h1><p>後の段落。/);   // 後の断片が前に入る
    expect(b.toc.map(t => [t.label, t.path, t.depth])).toEqual([['第一章', 'part1.html', 0], ['第二章', 'part2.html', 0], ['図', 'part2.html', 1]]);
    expect(b.toc[1].frag).toBe('c2');
    expect(c[0]).toContain('href="part2.html#' + b.toc[2].frag + '"');
    expect(c[1]).toContain('<p id="' + b.toc[2].frag + '"><img src="img1.png"/>');
    expect(c[1]).toContain('<svg xmlns');
    expect(c.join('')).not.toContain('kindle:');
    expect(await text(b, 'flow1.css')).toContain('url(font2.ttf)');
    expect(Array.from(await b.bytes('font2.ttf'))).toEqual([0, 1, 0, 0, 9, 9, 9, 9]);   // XOR を戻した中身
  });
  test('固定レイアウトは元の画面の大きさを使う', async () => {
    const b = await openMobi(blob(azw3({ fixed: true })));
    expect(b.pkg.spine.every(s => s.fixed)).toBe(true);
    expect((await chapters(b))[0]).toContain('content="width=600, height=800"');
  });
  test('著作権保護・読まない形式・壊れたものは理由を出す', async () => {
    const T = (s: string) => new Uint8Array(Array.from(s, c => c.charCodeAt(0)));
    await expect(openMobi(blob(mobi(2, true)))).rejects.toThrow('著作権保護');
    await expect(openMobi(blob(T('\xEADRMION\xEE' + 'x'.repeat(100))))).rejects.toThrow('著作権保護');
    await expect(openMobi(blob(T('CONT' + '\0'.repeat(100))))).rejects.toThrow('KFX');
    await expect(openMobi(blob(T('TPZ' + '\0'.repeat(100))))).rejects.toThrow('Topaz');
    await expect(openMobi(blob(T('x'.repeat(200))))).rejects.toThrow('読めません');
    const u8: Uint8Array = mobi(2);
    for (const n of [70, 90, 200, 400, 900]) await openMobi(blob(u8.slice(0, n))).then(() => {}, e => expect(String(e.message)).toMatch(/読めません|切れています|見つかりません/));
  });
});
