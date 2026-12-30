// @vitest-environment happy-dom
// 【追加 0.803】0.680 のレビューの JTD タブの文字選択・JTD 先頭行右余白・DOC 縦書きの節。レビューの台本は 0.762 からの組み立てでは
// 中を取り出せないので、同じ形のモデル (全角の Ａ・タブ・Ｂ の段落、先頭行の右余白、縦書きの節) をここで作って描く
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';
import { renderDoc } from '../../src/office-core/word/reader';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageNumber: null };
async function jtd(para: Record<string, unknown>) {
  const blocks = Object.assign([Object.assign({ type: 'paragraph', runs: [] }, para)], { tabMm: null });
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return host;
}

describe('一太郎の書式付きの本文', () => {
  test('タブの箱にタブの文字を残す (選んで写すとタブが入る)', async () => {
    const host = await jtd({ runs: [{ text: 'Ａ\tＢ' }] });
    const tab = host.querySelector('.jtd-tab');
    expect(tab).toBeTruthy();
    expect(tab?.textContent).toBe('\t');
    expect(host.querySelector('.jtd-fp')?.textContent).toBe('Ａ\tＢ');
    host.remove();
  });
  test('先頭行の右余白が後ろの行より大きければ、1 行目だけを短くする箱を段落の頭に置く', async () => {
    let host = await jtd({ runs: [{ text: 'あいう' }], indent: { mm: false, left: 0, right: 3, firstLeft: 0, firstRight: 40 } });
    const sp = host.querySelector<HTMLElement>('.jtd-fp > .jtd-first-right');
    expect(sp).toBeTruthy();
    expect(sp?.style.inlineSize).toBe('calc(18.5 * (1em + var(--jtd-ls, 0em)))');   // (40 − 3) ÷ 2 字 (【変更 0.10861】1 字は字送り)
    expect(host.querySelector('.jtd-fp')?.firstElementChild).toBe(sp);
    host.remove();
    host = await jtd({ runs: [{ text: 'あいう' }], indent: { mm: false, left: 0, right: 14, firstLeft: 0, firstRight: 0 } });
    expect(host.querySelector('.jtd-first-right')).toBeNull();   // 1 行目のほうが長いときは今までどおり
    host.remove();
  });
});

describe('DOC の縦書きの節', () => {
  const model = (vertical: boolean): any => ({
    blocks: [{ para: { P: {}, items: [{ text: '縦書きの本文', R: { sz: 21 } }] }, cpEnd: 0 }],
    sects: [{ cpEnd: Infinity, pgW: 11906, pgH: 16838, mT: 1440, mB: 1440, mL: 1440, mR: 1440, cols: 1, pitch: null, vertical }],
    notes: [], txbx: [],
  });
  test('縦書きの節は ofd-vert の用紙にする。横書きは今までどおり', async () => {
    const host = document.createElement('div');
    await renderDoc(model(true), host, { add: () => '', list: [] } as any);
    const pg = host.querySelector<HTMLElement>('section.ofd-page');
    expect(pg?.classList.contains('ofd-vert')).toBe(true);
    expect(pg?.style.width).toBe('');
    const h2 = document.createElement('div');
    await renderDoc(model(false), h2, { add: () => '', list: [] } as any);
    const p2 = h2.querySelector<HTMLElement>('section.ofd-page');
    expect(p2?.classList.contains('ofd-vert')).toBe(false);
    expect(p2?.style.width).not.toBe('');
  });
});
