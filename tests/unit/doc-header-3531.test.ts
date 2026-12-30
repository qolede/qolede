// @vitest-environment happy-dom
// 【追加 0.3531】.doc のヘッダー・フッター (Plcfhdd と ccpHdd の文字) を用紙の上下に描く (src/office-core/doc.ts の readDoc・renderDoc)。
// 0.3530 までは読まず、ページ番号・文書名などが出なかった。PAGE の欄はページ番号を入れる。見本は Apache POI (Apache-2.0) の試験ファイル
// (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)。文字は POI の同じ名前の docx のヘッダー・フッターと同じ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc, renderDoc } from '../../src/office-core/word/reader';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'DiffFirstPageHeadFoot.doc')) && fs.existsSync(path.join(FX, 'FancyFoot.doc'));
const open = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); };
const text = (l: { items: { text?: string; pageNo?: boolean }[] }[] | null | undefined) =>
  (l || []).map(p => p.items.map(i => i.pageNo ? '{PAGE}' : i.text || '').join('')).join('\n');

describe.skipIf(!has)('POI の見本', () => {
  it('先頭ページだけ別のヘッダー・フッター (sprmSFTitlePage)', async () => {
    const m = open('DiffFirstPageHeadFoot.doc');
    const s = m.sects[0];
    expect(s.titlePg).toBe(true);
    expect(text(s.hdrFirst)).toBe('I am the header on the first page, and I’m nice and simple');
    expect(text(s.ftrFirst)).toBe('The footer of the first page');
    expect(text(s.hdr)).toContain('First header column!');
    expect(text(s.ftr)).toContain('Footer Left');
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    const pages = host.querySelectorAll('.ofd-page');
    expect(pages[0].querySelector('.ofd-hdr')!.textContent).toContain('header on the first page');
    expect(pages[0].querySelector('.ofd-ftr')!.textContent).toContain('footer of the first page');
    if (pages.length > 1) expect(pages[1].querySelector('.ofd-hdr')!.textContent).toContain('First header column!');
  });
  it('フッターのページ番号 (PAGE の欄は保存した時の数でなく、描くページの番号)', async () => {
    const m = open('FancyFoot.doc');
    expect(text(m.sects[0].ftr)).toBe('This is a fancy alphabet footer, with page number and everything\tPage {PAGE}');
    expect(m.sects[0].hdr).toBeFalsy();
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    const pages = host.querySelectorAll('.ofd-page');
    pages.forEach((pg, i) => expect(pg.querySelector('.ofd-ftr')!.textContent).toBe('This is a fancy alphabet footer, with page number and everything\tPage ' + (i + 1)));
    expect(host.querySelector('.ofd-hdr')).toBeNull();
  });
});
