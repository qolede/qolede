// @vitest-environment happy-dom
// 【追加 0.13561】下線のある末尾の空白は落とさず、幅を持たない箱に入れる。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const draw = async (align: string | undefined, underline: boolean) => {
  const run = (text: string, style: object) => ({ text, style, ruby: null, inline: true });
  const blocks = [{ type: 'paragraph', align, runs: [run('氏名', {}), run('  ', underline ? { underline: 1 } : {}), run(' ', {})] }];
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host.querySelector('.ofd-p')!;
};

describe('下線のある末尾の空白', () => {
  test('左寄せは幅を持たない箱に入れて残す', async () => {
    const p = await draw(undefined, true);
    expect(p.querySelector('.jtd-ultail .jtd-ul')!.textContent).toBe('  ');
    expect(p.textContent).toBe('氏名  ');   // 下線の無い末尾の空白は落とす
  });
  test('下線が無ければ今までどおり落とす', async () => {
    const p = await draw(undefined, false);
    expect([p.querySelector('.jtd-ultail'), p.textContent]).toEqual([null, '氏名']);
  });
  test('下線の無い空白と下線の空白が続く段落末は、1 つの箱にする (0.14351)', async () => {
    const run = (text: string, style: object) => ({ text, style, ruby: null, inline: true });
    const blocks = [{ type: 'paragraph', runs: [run('氏名', {}), run('  ', {}), run('  ', { underline: 1 })] }];
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    const tails = host.querySelectorAll('.ofd-p .jtd-ultail');
    expect([tails.length, tails[0]?.textContent]).toEqual([1, '    ']);
  });
});
