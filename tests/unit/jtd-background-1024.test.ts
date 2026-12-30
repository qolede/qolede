// @vitest-environment happy-dom
// 【追加 0.1024】一太郎のページの背景 (/HtmlAdditionalData)。読み方は ezpzfile-jtd 0.5.14 の frames.rs の background。
// Qolédé の見本 420 文書には背景のある文書が無いので、形式資料どおりに小さく作って確かめる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const tag = (t: number, d: number[]) => [...be16(t), ...be32(d.length), ...d];
// u32 種類、u32、道筋 (u16、u32 字数、UTF-16)、ffff と u32 0、レコード … fffe
function hdata(path: string | null, recs: number[][]) {
  const p = path === null ? [] : [...be16(0), ...be32(path.length), ...[...path].flatMap(c => be16(c.charCodeAt(0)))];
  return new Uint8Array([...be32(1), ...be32(0), ...p, ...be16(0xffff), ...be32(0), ...recs.flat(), ...be16(0xfffe), ...be32(0)]);
}

describe('一太郎のページの背景', () => {
  test('種類 1 は色 (00 BB GG RR)', () => {
    expect(JtdX.background(hdata(null, [tag(0x0c, be32(1)), tag(0x10, [0, 0xfa, 0xe6, 0xe6])]))).toEqual({ color: '#e6e6fa', pic: null });
  });
  test('種類 3 は絵 (道筋の後ろ)。絵の形は頭の印で決める', () => {
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
    const bg = JtdX.background(hdata('C:\\waku.jpg', [tag(0x0c, be32(3)), tag(0x0d, jpeg), tag(0x10, [0, 0, 0, 0])]));
    expect(bg!.color).toBeNull();
    expect(bg!.pic!.mime).toBe('image/jpeg');
    expect([...bg!.pic!.data]).toEqual(jpeg);
  });
  test('種類が 1・3 でないもの、絵の形が分からないもの、壊れたものは背景なし', () => {
    expect(JtdX.background(hdata(null, [tag(0x0c, be32(0)), tag(0x10, [0, 1, 2, 3])]))).toBeNull();
    expect(JtdX.background(hdata(null, [tag(0x0c, be32(3)), tag(0x0d, [1, 2, 3])]))).toBeNull();
    expect(JtdX.background(new Uint8Array([0, 0, 0, 1]))).toBeNull();
    expect(JtdX.background(hdata(null, [[0, 0x0c, 0, 0, 0x10, 0]]))).toBeNull();   // 長さが流れの外まで
  });
  test('用紙ごとに色を塗り、絵は用紙いっぱいに本文の下へ敷く', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }] }], { tabMm: null });
    const go = async (background: any) => {
      const model: any = { formatted: { page, blocks, fonts: new Map(), background }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
      const host = document.createElement('div');
      document.body.appendChild(host);
      await renderJtd(model, host, null, [] as any, '');
      return host;
    };
    let host = await go({ color: '#e6e6fa', pic: null });
    const pg = host.querySelector<HTMLElement>('.jtd-page')!;
    expect(pg.style.backgroundColor).toMatch(/#e6e6fa|rgb\(230, 230, 250\)/);
    expect(host.querySelector('.jtd-bg')).toBeNull();
    host.remove();
    host = await go({ color: null, pic: { mime: 'image/png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) } });
    const im = host.querySelector<HTMLImageElement>('.jtd-page > img.jtd-bg')!;
    expect(im).not.toBeNull();
    expect(im.src).toMatch(/^blob:/);
    expect(host.querySelector('.jtd-page')!.firstElementChild).toBe(im);   // 本文より前 (下)
    host.remove();
  });
  // 【追加 0.1771】29 回目のレビュー: 背景の絵の URL を描き直すたびに作り足していた・閉じた後にも作っていた (片付けられずに残る)
  test('背景の絵の URL は描き直しても 1 つ。閉じた後は作らない', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), background: { color: null, pic: { mime: 'image/png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) } } }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const urls: any = [];
    const srcs: string[] = [];
    for (let i = 0; i < 2; i++) {
      const host = document.createElement('div');
      await renderJtd(model, host, null, urls, '');
      srcs.push(host.querySelector<HTMLImageElement>('img.jtd-bg')!.src);
    }
    expect(urls.length).toBe(1);
    expect(srcs[1]).toBe(srcs[0]);
    urls.splice(0); urls.of.clear(); urls.closed = true;
    await renderJtd(model, document.createElement('div'), null, urls, '');
    expect(urls.length).toBe(0);
  });
});
