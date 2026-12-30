// @vitest-environment happy-dom
// 【追加 0.7372】一太郎の文書の既定の書体 (/DocumentViewStyles の 1006 のビット 1・2 の書体の番号)。小さく作って読み、用紙に付くことを確かめる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
function viewStyles(recs: [number, number[]][]) {
  const body = recs.flatMap(([t, p]) => [...u16(t), ...u16(p.length), ...p]);
  return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(body.length), ...body]);
}
async function render(defaultFont: number | undefined, fonts: Map<number, string>) {
  const page = { ...JtdX.pageSetup(viewStyles([[0x100d, [2, ...u16(40)]]]))!, ...(defaultFont !== undefined ? { defaultFont } : {}) };
  const blocks: any = [{ type: 'paragraph', runs: [{ text: '本文' }] }];
  const model: any = { formatted: { page, blocks, fonts }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const ff = host.querySelector<HTMLElement>('.jtd-page')!.style.fontFamily;
  host.remove();
  return ff;
}

describe('一太郎の文書の既定の書体', () => {
  test('1006 のビット 1 の書体の番号を読む (大きさのビット 0 があってもなくても)', () => {
    expect(JtdX.pageSetup(viewStyles([[0x1006, [0x1f, ...u32(370), ...u16(3), ...u16(3), 0, 0]]]))!.defaultFont).toBe(3);
    expect(JtdX.pageSetup(viewStyles([[0x1006, [0x06, ...u16(2), ...u16(5)]]]))!.defaultFont).toBe(2);
    const ps = JtdX.pageSetup(viewStyles([[0x1006, [0x01, ...u32(420)]]]))!;
    expect(ps.defaultFont).toBeUndefined();
    expect(ps.fontPt).not.toBe(10.5);   // 大きさは今までどおり読む
  });
  test('既定の書体を用紙に付ける。ｼｽﾃﾑ明朝 と、表に無い番号は付けない', async () => {
    const fonts = new Map([[1, 'HG教科書体'], [2, 'ｼｽﾃﾑ明朝']]);
    expect(await render(1, fonts)).toContain('HG教科書体');
    expect(await render(2, fonts)).toBe('');
    expect(await render(9, fonts)).toBe('');
    expect(await render(undefined, fonts)).toBe('');
  });
});
