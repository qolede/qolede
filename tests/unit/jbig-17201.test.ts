// @vitest-environment node
// 【追加 0.17201】JBIG (T.82・T.85)・JBIG2 (T.88) の単体のファイルと、TIFF の中の同じ圧縮 (34661・9・34715) の試験。
// 見本は下の式の絵 (75×48) を JBIG-KIT (pbmtojbg・pbmtojbg85) と jbig2enc で圧縮したもの。答えは元の絵の画素
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { isTiffRouteName, jbigKind, jbigToTiff, tiffRouteLabel } from '../../src/tiff/jbig-file';
import { FormatId } from '../../src/app/delivery/format-id';

const B64: Record<string, string> = {
  jbg: 'AAABAAAAAEsAAAAwAAAAAggAAxz7PXCEv9lPgP8CgP8C/wKUOikf3UD/AuD/AsD/AoZjinrE/wJfBUdVb6IxXq5Tehj/AgbxX9AZuJpA/wIZfMq9qP8CEDRv/ZIadP8CBeFmgdD/Ajq0aQL/AgK1gP8C1BU6q7i0ffm05Wr/AhERseD/Ak6cpKD/AhnhycXrR782gP8CCQxE/wL/Av8C/gOnOP8C/wL/Ag==',
  t85: 'AAABAAAAAEsAAAAwAAAAgH8AAAj7PXCEv9lPaG3ykf3UZRHZxpXhIn6gldufZ4pigEgiM5tNoMm8p5phVzlCt+lZGiK4dcnNm02cfr8+qAm10ZMyiXnD34Sq11tHpPzP/onDrB/5e47mIiWXHqdPLiBnIP8C',
  gray: 'AAAEAAAAAEsAAAAwAAAAAggAAxyrKTb4/wKt+jAk4P8Cs4MDqhbRQP8CuCMTP2Mb0DSPbP8CR4r/AhJp7v8CnSA1Y2j/AlciBobdFYD/Agb/Amks/wIptuD/AnkGjm7/AktA/wKDgP8ClS7/AsaSlMD/Aook/wIz4P8Cx2f/AjXPgP8CMTD/Aj7/AmUw/wJGjDu4/wIh/wKc/wIvQP8CULeg/wKg/wLo/wIsmeD/Asl84P8CR/8CaP8CiyyA/wJASUD/Ajj/Aij/Ak8K/wKWBP8Cq/8CU8r/Ak1o/wIlyv8CFv8CmMD/Ahvg/wILex7/AlD/Ag+g/wLdwP8CMzzA/wIM/wJA/wJYuv8CYCD/AsT/AoqA/wIu/wLAD4D/AmD/Agb/AtPA/wI6Bv8CK7D/Arv/AhZA/wKo1P8CPUD/AgX/AmD/AmfM/wKgoP8Cj/8COv8CY0yO/wIu/wJt/wKzaP8CTpT/AphA/wJg/wJkrv8Cedv/Ahj/AkD/AivQ/wI8XxD/Aqz/ArD/AsRM/wJWMv8CyYD/AmD/Apag/wKdJ/8C',
  top: 'AAABAAAAAEsAAAAYAAAAAggAAxz7PXCEv9lPgP8CgP8C/wKUOikf3UD/AuD/AsD/AoZjinrE/wJfBUdVb6IxXq5Tehj/AgbxX9AZuJpA/wIZfMq9qP8CEDRv/ZIadP8CBeFmgdD/Ag==',
  bottom: 'AAABAAAAAEsAAAAYAAAAAggAAxz7PXCEv9lPC7rHVyNo/wLp5RNoqk1g/wLj8kK+UJDsTZOZr0Dw/wICrmbKZ4D/AjTsyFBH/wIp5BA0xEKsmP8CAcr+cv8C/wL/Avy8NTj/Av8C/wI=',
  file: 'l0pCMg0KGgoBAAAAAQAAAAAwAAEAAAATAAAASwAAADAAAAAAAAAAAAEAAAAAAAEmAAEAAACXAAAASwAAADAAAAAAAAAAAAAAA//9/wL+/v79KOnbhywRk7CIv3RKlWpu7/92jSfl/icMSw/8NclbT45fGzTeiv5y5+DPiEYTG63DRU+9r3zu5ptT5+hghUck4LxigWdUJ7MvB7pt6TMnGn8RNxcYUTnMaJloAb+z16udmJTRXBWgLJCxKjLE6ckJq5ku3W1waP0yFRf/rAAAAAIxAAEAAAAAAAAAAzMAAQAAAAA=',
  sym: 'l0pCMg0KGgoBAAAAAQAAAAAAAQAAAACeAAAD//3/Av7+/gAAAAsAAAALk/qAnY9YYg2qF6AJBU39O0NTaTzGZKEw+Uf139h9uFfkt/WsAwGIxPnszJ+mzXEXtAlpHYmKXeO/ooRVq2Go3Auaa0d9YXXDHMOojNhhajbAt5Cz/Ui30cuh6IGEPXJBc1PSzd0P0B6eahSClMjENxb5dz26gMrFHK/aowjLvcxfvaVk9QfiOSfm/6wAAAABMAABAAAAEwAAAEsAAAAwAAAAAAAAAAAAAAAAAAACBiIAAQAAADYAAABLAAAAMAAAAAAAAAAAAAAAAAAAD58tSZtCqEhsnk8JqpeyyBOSBpmKMnLnYXKeGZDf/6wAAAADMQABAAAAAA==',
  jb2: 'AAAAADAAAQAAABMAAABLAAAAMAAAAAAAAAAAAQAAAAAAASYAAQAAAJcAAABLAAAAMAAAAAAAAAAAAAAD//3/Av7+/v0o6duHLBGTsIi/dEqVam7v/3aNJ+X+JwxLD/w1yVtPjl8bNN6K/nLn4M+IRhMbrcNFT72vfO7mm1Pn6GCFRyTgvGKBZ1Qnsy8Hum3pMycafxE3FxhROcxomWgBv7PXq52YlNFcFaAskLEqMsTpyQmrmS7dbXBo/TIVF/+s',
  jb2Top: 'AAAAADAAAQAAABMAAABLAAAAGAAAAAAAAAAAAQAAAAAAASYAAQAAAGYAAABLAAAAGAAAAAAAAAAAAAAD//3/Av7+/v0o6duHLBGTsIi/dEqVam7v/3aNJ+X+JwxLD/w1yVtPjl8bNN6K/nLn4M+IRhMbrcNFT72vfO7mm1Pn6GCFRyTgvGKBZ1Qnsy8H/6w=',
  jb2Bottom: 'AAAAADAAAQAAABMAAABLAAAAGAAAAAAAAAAAAQAAAAAAASYAAQAAAGkAAABLAAAAGAAAAAAAAAAAAAAD//3/Av7+/v0o6duHLBGTsE+XeFhets1IBTzQLBClXBNWQ4CNouv3HB0eqMDCy/lcQ9xxXtNW+nthB9o0wJEUuEBfkJDMYy92ecH7dh2rLrAJP/9//6w=',
  symAnswer: 'AAAAAAAPgB8AIHwAAAAAD4AfACB8AHwB8A+AHwAgfAB8AfAPgB8AIHwAfAHwD4AfACB8AHwB8A+AHwAgfAB8AfAPgB8AIHwAfAHx8APgA+AAAHwB8fAD4APgAA+APgHwA+AD4AAPgD4B8APgA+AAD4A+AfAD4APgAA+APgHwA+AD4AAPgD7v8APgA+AAD4A/vqB8AHwgAA+AP/7kfAB8IAHwB8A+AHwAfCAB8AfX/nd8AHwgAfAH1b5VfAB8IAHwB/f+d3wAfCAB8AfAPgB8AHwgAfAH/+5/gA+AIAHwB9/qX4APgCA+APh/7n+AD4AgPgD4B8APgA+AID4A+O/u74APgCA+APiv6q+AD4AgPgD4b+7vgA+AID4A+PgB8AHwA+A+APj+f/4B8APgAB8A+lv6AfAD4AAfAP5//gHwA+AAHwD4AfAB8APgAB8A/u/4AfAD4AAfAPqr8AHwA+AAHx8A/sA+AHwgAB8fAD4APgB8IAPgHwA+AD4AfCAD4B8APgA+AHwgA+AfAD4APgB8IAPgHwA+AD4AfCAD4B8APgA+AHwgA+PgB8AHwA+AIAPj4AfAB8APgCB8A+AHwAfAD4AgfAPgB8AHwA+AIHwD4AfAB8APgCB8A+AHwAfAD4Ag',
  two: 'l0pCMg0KGgoBAAAAAgAAAAAwAAEAAAATAAAASwAAADAAAAAAAAAAAAEAAAAAAAEmAAEAAACXAAAASwAAADAAAAAAAAAAAAAAA//9/wL+/v79KOnbhywRk7CIv3RKlWpu7/92jSfl/icMSw/8NclbT45fGzTeiv5y5+DPiEYTG63DRU+9r3zu5ptT5+hghUck4LxigWdUJ7MvB7pt6TMnGn8RNxcYUTnMaJloAb+z16udmJTRXBWgLJCxKjLE6ckJq5ku3W1waP0yFRf/rAAAAAowAAIAAAATAAAASwAAABgAAAAAAAAAAAEAAAAAAAsmAAIAAABpAAAASwAAABgAAAAAAAAAAAAAA//9/wL+/v79KOnbhywRk7BPl3hYXrbNSAU80CwQpVwTVkOAjaLr9xwdHqjAwsv5XEPccV7TVvp7YQfaNMCRFLhAX5CQzGMvdnnB+3Ydqy6wCT//f/+sAAAAYzMAAAAAAAA=',
};
const W = 75, H = 48;
const u8 = (k: string) => new Uint8Array(Buffer.from(B64[k], 'base64'));
const buf = (b: Uint8Array) => b.slice().buffer as ArrayBuffer;
const black = (x: number, y: number) => ((x / 5 | 0) + (y / 7 | 0)) % 3 === 0 || ((x - 37) ** 2 + (y - 24) ** 2 < 150 && (x * y) % 4 !== 0) || x === 74;
const mono = (y0 = 0, h = H) => Array.from({ length: W * h }, (_, i) => (black(i % W, y0 + (i / W | 0)) ? 0 : 255));
const red = (rgba: ArrayLike<number>) => Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4]);
const reversed = (b: Uint8Array) => b.map((v) => parseInt(v.toString(2).padStart(8, '0').split('').reverse().join(''), 2));
/* ストリップを並べた TIFF (リトルエンディアン) */
function tiff(comp: number, strips: Uint8Array[], rows: number, more: [number, number][] = []) {
  const n = strips.length, total = strips.reduce((s, b) => s + b.length, 0), tags: [number, number, number][] = [];
  const at = 8 + total, one = n === 1;
  for (const [t, v] of [[256, W], [257, H], [258, 1], [259, comp], [262, 0], [277, 1], [278, rows], ...more]) tags.push([t, 1, v]);
  tags.push([273, n, one ? 8 : at], [279, n, one ? strips[0].length : at + 4 * n]);
  tags.sort((a, b) => a[0] - b[0]);
  const out = new Uint8Array(at + 8 * n + 2 + tags.length * 12 + 4), v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); v.setUint32(4, at + 8 * n, true);
  let p = 8;
  strips.forEach((b, i) => { out.set(b, p); v.setUint32(at + 4 * i, p, true); v.setUint32(at + 4 * (n + i), b.length, true); p += b.length; });
  p = at + 8 * n; v.setUint16(p, tags.length, true); p += 2;
  for (const [t, c, val] of tags) { v.setUint16(p, t, true); v.setUint16(p + 2, 4, true); v.setUint32(p + 4, c, true); v.setUint32(p + 8, val, true); p += 12; }
  return out.buffer as ArrayBuffer;
}
const decode = (b: ArrayBuffer, page = 0) => TiffDecoder.decode(b, page);

describe('単体の JBIG・JBIG2 (0.12301 までは「対応していない形式」)', () => {
  for (const [k, kind, label] of [['jbg', 'jbig', 'JBIG (T.82)'], ['t85', 'jbig', 'JBIG (T.82)'], ['file', 'jbig2', 'JBIG2 (T.88)']]) {
    test('白黒: ' + k, async () => {
      expect(jbigKind(u8(k))).toBe(kind);
      const r = await decode(jbigToTiff(buf(u8(k)), 'a.' + (kind === 'jbig' ? 'jbg' : 'jb2')));
      expect([r.width, r.height, r.pageCount]).toEqual([W, H, 1]);
      expect(red(r.rgba)).toEqual(mono());
      expect(r.info.compression).toBe(label);
    });
  }
  test('文字の形の辞書を使う JBIG2 (jbig2enc -s は似た形をまとめるので、答えは jbig2dec の結果)', async () => {
    const r = await decode(jbigToTiff(buf(u8('sym')), 'a.jb2')), a = u8('symAnswer');
    expect(red(r.rgba)).toEqual(Array.from({ length: W * H }, (_, i) => (a[(i / W | 0) * 10 + (i % W >> 3)] >> (7 - (i % W & 7)) & 1 ? 0 : 255)));
  });
  test('灰色 (4 面、交番 2 進符号)', async () => {
    const r = await decode(jbigToTiff(buf(u8('gray')), 'g.jbg'));
    expect(red(r.rgba)).toEqual(Array.from({ length: W * H }, (_, i) => (((i % W) * 3 + (i / W | 0) * 5) % 256 >> 4) * 17));
  });
  test('2 ページの JBIG2', async () => {
    const t = jbigToTiff(buf(u8('two')), 'two.jb2');
    const a = await decode(t, 0), b = await decode(t, 1);
    expect([a.pageCount, a.height, b.height]).toEqual([2, H, 24]);
    expect(red(a.rgba)).toEqual(mono());
    expect(red(b.rgba)).toEqual(mono(24, 24));
  });
  test('名前と中身', () => {
    expect(isTiffRouteName('a.JB2') && isTiffRouteName('a.bie') && isTiffRouteName('a.tiff')).toBe(true);
    expect(isTiffRouteName('a.jpg')).toBe(false);
    expect([tiffRouteLabel('a.jbig2'), tiffRouteLabel('a.jbg'), tiffRouteLabel('a.tif')]).toEqual(['JBIG2', 'JBIG', 'TIFF']);
    expect(() => jbigToTiff(buf(new TextEncoder().encode('JBIG でない中身です。ただの文')), 'a.jbg')).toThrow('中身が JBIG・JBIG2 ではありません');
    const t = tiff(34661, [u8('jbg')], H);
    expect(jbigToTiff(t, 'a.tif')).toBe(t);   // TIFF はそのまま
  });
  test('途中で切れたもの・壊れたものも、止まらずに終わる', async () => {
    for (const k of ['jbg', 'gray', 'sym', 'two']) for (let n = 0; n < u8(k).length; n += 7) {
      const cut = u8(k).slice(0, n), bad = u8(k); bad[n] ^= 0x5A;
      for (const b of [cut, bad]) await (async () => decode(jbigToTiff(buf(b), 'a.jbg')))().catch((e) => expect(String(e.message)).toMatch(/[ぁ-ん]/));
    }
  });
});

describe('TIFF の中の JBIG・JBIG2 圧縮 (0.12301 までは「未対応の圧縮方式」)', () => {
  const fx = (b: Uint8Array) => { const o = new Uint8Array(b.length + 7); new DataView(o.buffer).setUint32(3, b.length, true); o.set(b, 7); return o; };   // 版 0・共有の辞書 0・長さ
  const cases: [string, ArrayBuffer][] = [
    ['34661', tiff(34661, [u8('jbg')], H)],
    ['34661、ビットが逆順 (libtiff の書き方)', tiff(34661, [reversed(u8('jbg'))], H)],
    ['34661、ビットが逆順で FillOrder 2', tiff(34661, [reversed(u8('jbg'))], H, [[266, 2]])],
    ['34661、2 ストリップ', tiff(34661, [u8('top'), u8('bottom')], 24)],
    ['9 (T.85)', tiff(9, [u8('t85')], H)],
    ['34715', tiff(34715, [u8('jb2')], H)],
    ['34715、2 ストリップ', tiff(34715, [u8('jb2Top'), u8('jb2Bottom')], 24)],
    ['34715、ストリップの頭つき (TIFF-FX の草案)', tiff(34715, [fx(u8('jb2Top')), fx(u8('jb2Bottom'))], 24)],
    ['34715、ファイルの見出しつき', tiff(34715, [u8('file')], H)],
  ];
  for (const [name, t] of cases) test(name, async () => { expect(red((await decode(t)).rgba)).toEqual(mono()); });
  test('読めないときは理由を出す', async () => {
    await expect(decode(tiff(34661, [new Uint8Array(40).fill(0xFF)], H))).rejects.toThrow('JBIG の見出しが読めません');
  });
});

test('中身からの形式の見分け', () => {
  expect(FormatId.sniff(u8('sym'), 'jb2')?.key).toBe('jbig2');
  expect(FormatId.sniff(u8('sym'), 'tif')?.key).toBe('jbig2');   // 名前が違っても見出しで分かる
  expect(FormatId.sniff(u8('jbg'), 'jbg')?.key).toBe('jbig');
  expect(FormatId.sniff(u8('jbg'), 'bin')?.key).not.toBe('jbig');   // JBIG は見出しに印が無いので、名前が合うときだけ
});
