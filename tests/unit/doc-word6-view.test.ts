// @vitest-environment happy-dom
// 【追加】.doc の内蔵の読み取り: Word 6.0 / 95 の自動の番号、改ページしないセクション、罫線の指定が無い表、水平線、タブ位置。
// 番号の段落は作りもの。見本は Apache POI の試験ファイル (tests/fixtures/poi-old-fetch.mjs。無ければその試験は飛ばす)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { docAnldLabeler, docLineSpan, docTabStops, readDoc, renderDoc } from '../../src/office-core/word/reader';
import type { OfficeUrls } from '../../src/office-core/common/prelude';
import { docSprmReader } from './doc-sprm-ops';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = ['Bug60942.doc', 'Word6_sections.doc', 'Bug51890.doc', 'Bug50936_1.doc'].every(f => fs.existsSync(path.join(FX, f)));
const render = async (f: string) => {
  const b = fs.readFileSync(path.join(FX, f));
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderDoc(readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)), host, [] as OfficeUrls);
  return host;
};

/** 番号の指定 (52 バイト) を並べた領域と、その段落を作る */
function anlds(list: { nfc: number; before?: string; after?: string; start?: number; hang?: number; font?: number }[]) {
  const wd = new Uint8Array(list.length * 52);
  list.forEach((x, k) => {
    const o = k * 52, b = x.before || '', a = x.after || '';
    wd.set([x.nfc, b.length, a.length, x.hang ? 0x08 : 0], o);
    wd.set([x.font || 0, 0], o + 6);
    wd.set([x.start ?? 1, 0, x.hang || 0, (x.hang || 0) >> 8], o + 10);
    wd.set(Array.from(b + a, c => c.charCodeAt(0)), o + 20);
  });
  return { wd, P: (k: number, nlvl: number) => ({ anld: [k * 52, k * 52 + 52] as [number, number], nlvl }) };
}

describe('Word 6.0 / 95 の自動の番号', () => {
  const label = (wd: Uint8Array) => docAnldLabeler(wd, i => i === 1 ? 'Symbol' : 'Arial', b => String.fromCharCode(...b));
  it('前後の字を付けて数え、始まりの番号が変わった所で数え直す', () => {
    const { wd, P } = anlds([{ nfc: 0, before: '4.', hang: 360 }, { nfc: 0, after: '.0' }, { nfc: 0, before: '4.', start: 5 }]);
    const f = label(wd);
    expect(f(P(0, 1))).toEqual({ text: '4.1', hang: 360, width: 360, space: 0 });
    expect(f(P(1, 2))!.text).toBe('1.0');
    expect(f(P(0, 1))!.text).toBe('4.2');
    expect(f(P(1, 2))!.text).toBe('2.0');
    expect(f(P(2, 1))!.text).toBe('4.5');
    expect(f(P(2, 1))!.text).toBe('4.6');
  });
  it('箇条書き (段 11) は前後の字だけ。指定の無い段落には付けない', () => {
    const { wd, P } = anlds([{ nfc: 23, before: '\xB7', font: 1 }]);
    const f = label(wd);
    expect(f(P(0, 11))!.text).toBe('•');
    expect(f({})).toBeNull();
    expect(f(P(0, 0))).toBeNull();
  });
  it('番号・区切り・タブの指定を指図にする', () => {
    const u8 = new Uint8Array([12, 2, 0xAA, 0xBB, 13, 1, 142, 0, 187, ...new Array(12).fill(0)]);
    const v = docSprmReader(1)(u8, 0, u8.length);
    expect(Array.from({ length: v.length / 4 }, (_, i) => v[i * 4])).toEqual([64, 65, 67, 68]);
  });
});

describe('タブ位置', () => {
  it('スタイルからの追加と削除を重ね、ぶら下げの位置を足す', () => {
    const P = { indL: 720, indF: -720, tabs: [{ d: [], a: [[1440, 0], [8640, 2 | 1 << 3], [2000, 4]] }, { d: [1440], a: [[4320, 1]] }] } as never;
    expect(docTabStops(P)).toEqual([{ pos: 720, jc: 0, tlc: 0 }, { pos: 4320, jc: 1, tlc: 0 }, { pos: 8640, jc: 2, tlc: 1 }]);
  });
});

describe('番号の箱', () => {
  it('ANLD の字下げの幅の箱に番号を入れ、タブは付けない', async () => {
    const m = { blocks: [{ para: { P: {}, items: [{ text: '4.2', lw: [360, 0] }, { text: '本文' }] } }], sects: [{ cpEnd: Infinity, pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, cols: 1, pitch: null }], notes: [], txbx: [], data: null, mainLen: 0, word6: true, comments: [] } as never;
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    const box = [...host.querySelectorAll<HTMLElement>('.ofd-p span')].find(x => x.textContent === '4.2')!;
    expect(box.style.display).toBe('inline-block');
    expect(box.style.minWidth).toBe('24px');
  });
});

describe('タブの後の幅', () => {
  it('重なって返る矩形は、合わせた幅にする', () => {
    expect(docLineSpan([{ left: 10, right: 50 }, { left: 10, right: 50 }, { left: 50, right: 70 }])).toBe(60);
    expect(docLineSpan([])).toBe(0);
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('罫線の指定が無い Word 95 の表は線を描かない', async () => {
    const td = (await render('Bug60942.doc')).querySelectorAll<HTMLElement>('td');
    expect(td.length).toBeGreaterThan(0);
    for (const c of td) expect(c.style.border).toContain('none');
  });
  it('改ページしないセクションは同じ紙に続ける', async () => {
    const host = await render('Word6_sections.doc');
    expect(host.querySelectorAll('.ofd-body').length).toBeGreaterThanOrEqual(host.querySelectorAll('.ofd-page').length);
    expect(host.querySelectorAll('.ofd-page').length).toBe(1);
  });
  it('ぶら下げの段落のタブは、タブ位置の指定が無くても幅を合わせる箱にする', async () => {
    const hang = [...(await render('Bug50936_1.doc')).querySelectorAll<HTMLElement>('.ofd-p')].filter(p => p.style.textIndent.startsWith('-'));
    expect(hang.filter(p => p.querySelector('.ofd-tab')).length).toBeGreaterThan(0);
    for (const p of hang) expect(p.textContent, p.textContent!.slice(0, 60)).not.toContain('\t');   // 幅を合わせた箱は中の字が空になる
  });
  it('画像の無い図形の水平線を描く', async () => {
    expect((await render('Bug51890.doc')).querySelectorAll('.ofd-docshape').length).toBe(6);
  });
});
