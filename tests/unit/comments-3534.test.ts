// @vitest-environment happy-dom
// 【追加 0.3534】コメント: .doc の注釈 (PlcfandRef・PlcfandTxt・GrpXstAtnOwners) を参照の印と末尾の「コメント」に出し、.xls のメモ
// (NOTE・OBJ・TXO) をセルの右上の赤い三角と上に置くと出る文字にする (src/office-core/word/reader.ts・xls.ts・sheet-view.ts)。0.3533 までは
// どちらも読まず、出なかった。見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ
// 飛ばす)。メモの位置・作者・本文は xlrd と同じ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc, renderDoc } from '../../src/office-core/word/reader';
import { readXls } from '../../src/office-core/excel/reader';
import { SheetView } from '../../src/office-core/common/sheet-view';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const ok = (...f: string[]) => f.every(x => fs.existsSync(path.join(FX, x)));
const buf = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

describe.skipIf(!ok('FloatingPictures.doc', 'MarkAuthorsTable.doc'))('.doc のコメント', () => {
  it('作者・頭文字・本文と、本文の参照の位置', async () => {
    const m = readDoc(readCfb(buf('MarkAuthorsTable.doc')));
    expect(m.comments).toEqual([
      { author: 'Ryan Lauck', initials: 'Ryan Lauc', text: 'Test comment' },
      { author: '', initials: '', text: 'Who are the Project Managers?' },
      { author: '', initials: '', text: 'What Diagram' }]);
    const refs = m.blocks.flatMap(b => b.para ? [b.para] : (b.cells || []).flat()).flatMap(p => p.items).filter(i => i.cmt).map(i => i.cmt);
    expect(refs).toEqual([1, 2, 3]);
  });
  it('参照の印と末尾の「コメント」を描く', async () => {
    const m = readDoc(readCfb(buf('FloatingPictures.doc')));
    expect(m.comments).toEqual([{ author: 'John Greer', initials: 'jmg', text: 'This is a comment.' }]);
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    expect(host.querySelector('.ofd-cmtref')!.textContent).toBe('[jmg1]');
    expect(host.textContent).toContain('[jmg1] John Greer: This is a comment.');
  });
});

describe.skipIf(!ok('SimpleWithComments.xls', 'comments.xls'))('.xls のメモ', () => {
  it('セルの位置・作者・本文 (BIFF8 の NOTE と TXO)', async () => {
    const sh = await readXls(readCfb(buf('SimpleWithComments.xls'))).sheets[0].load!();
    expect([...sh.notes!]).toEqual([
      ['1,2', { author: 'Yegor Kozlov', text: 'Yegor Kozlov:\nfirst cell' }],
      ['2,2', { author: 'Yegor Kozlov', text: 'Yegor Kozlov:\nsecond cell' }],
      ['3,2', { author: 'Yegor Kozlov', text: 'Yegor Kozlov:\nthird cell' }]]);
    const sh2 = await readXls(readCfb(buf('comments.xls'))).sheets[0].load!();
    expect(sh2.notes!.get('1,1')).toEqual({ author: 'Sven Nissel', text: 'comment top row1 (index0)\n' });
  });
  it('メモのあるセルに印と、上に置くと出る文字 (本文の頭に作者があれば重ねない)', async () => {
    const wb = readXls(readCfb(buf('SimpleWithComments.xls')));
    const sh = await wb.sheets[0].load!();
    const v: any = new SheetView(wb, sh, document.createElement('div'));
    await v.build().catch(() => undefined);
    const td = v._row(1).querySelectorAll('td')[1] as HTMLElement;
    expect(td.classList.contains('ocs-note')).toBe(true);
    expect(td.title).toBe('Yegor Kozlov:\nfirst cell');
    const wb2 = readXls(readCfb(buf('comments.xls')));
    const v2: any = new SheetView(wb2, await wb2.sheets[0].load!(), document.createElement('div'));
    await v2.build().catch(() => undefined);
    expect((v2._row(1).querySelectorAll('td')[0] as HTMLElement).title).toBe('Sven Nissel:\ncomment top row1 (index0)\n');
  });
});
