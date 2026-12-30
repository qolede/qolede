// @vitest-environment happy-dom
// 【追加 0.12221】一太郎の英字・数字の書体 (/DocumentViewStyles の 1006 の印 8・10) と、欧文の書体の英数字の両側の 1/4 字のあき
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
function viewStyles(recs: [number, number[]][]) {
  const body = recs.flatMap(([t, p]) => [...u16(t), ...u16(p.length), ...p]);
  return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(body.length), ...body]);
}
/** 書体の番号 (漢字・かな・英字・数字) を入れた用紙の設定 */
const setup = (f: number[]) => JtdX.pageSetup(viewStyles([[0x1006, [0x1f, ...u32(370), ...f.flatMap(u16)]], [0x100d, [2, ...u16(40)]]]))!;
const FONTS = new Map([[0, 'ＭＳ 明朝'], [1, 'Times New Roman'], [2, 'ＭＳ ゴシック']]);
async function render(f: number[], runs: object[]) {
  const model: any = { formatted: { page: setup(f), blocks: [{ type: 'paragraph', runs }], fonts: FONTS }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const out = [...host.querySelectorAll<HTMLElement>('.jtd-w')].map((e) => (e.classList.contains('jtd-wb') ? '|' : '') + e.textContent + (e.classList.contains('jtd-wa') ? '|' : ''));
  const text = host.querySelector('.ofd-p')!.textContent;
  host.remove();
  return { out, text };
}

describe('一太郎の英数字の書体', () => {
  test('英字と数字の書体を別々に読む (fffe は漢字、fffd は英字と同じ)', () => {
    const a = setup([0, 0, 1, 0xfffd]), b = setup([0, 0, 1, 0xfffe]), c = setup([0, 0xfffe, 0xfffe, 0xfffd]), d = setup([0, 0, 0, 0xfffd]);
    expect([a.westFont, a.digitFont]).toEqual([1, 1]);
    expect([b.westFont, b.digitFont]).toEqual([1, undefined]);
    expect([c.westFont, c.digitFont]).toEqual([undefined, undefined]);
    expect([d.westFont, d.digitFont]).toEqual([undefined, undefined]);
  });
  test('漢字との間だけをあける (約物・空白・行の端との間はあけない)', async () => {
    const { out, text } = await render([0, 0, 1, 0xfffd], [{ text: '午前12時、30分AB' }]);
    expect(out).toEqual(['|12|', '30|', '|AB']);
    expect(text).toBe('午前12時、30分AB');   // 写した文字に空白は入らない
  });
  test('半角の括弧は漢字の書体のまま', async () => {
    expect((await render([0, 0, 1, 0xfffd], [{ text: '第(1)号' }])).out).toEqual(['1']);
  });
  test('数字の書体が漢字と同じなら、英字だけをあける', async () => {
    expect((await render([0, 0, 1, 0xfffe], [{ text: '出力12とAB線' }])).out).toEqual(['|AB|']);
  });
  test('字ごとの書体が優先する', async () => {
    expect((await render([0, 0, 1, 0xfffd], [{ text: '第12号', style: { font: 0 } }])).out).toEqual([]);
    expect((await render([0, 0, 0xfffe, 0xfffd], [{ text: '第' }, { text: '12', style: { font: 1 } }, { text: '号' }])).out).toEqual(['|12|']);
  });
});
