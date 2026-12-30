// @vitest-environment happy-dom
// 【追加 0.3533】.doc の浮動する図・図形 (FSPA と OfficeArt の図形・BStore の図) を、錨の段落の位置に重ねて描く
// (src/office-core/word/art.ts・doc.ts)。0.3532 までは読まず、消えていた。見本は Apache POI (Apache-2.0) の試験ファイル
// (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)。位置・色は LibreOffice 24.2 で PDF にしたものと同じ見え方
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc, renderDoc } from '../../src/office-core/word/reader';
import type { DocModel } from '../../src/office-core/word/model';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'WithArtShapes.doc')) && fs.existsSync(path.join(FX, 'FloatingPictures.doc'));
const open = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); };
const shapes = (m: DocModel) => m.blocks.flatMap(b => b.para ? [b.para] : (b.cells || []).flat()).flatMap(p => p.items).flatMap(i => i.shapes || []);
afterEach(() => { vi.restoreAllMocks(); });

describe.skipIf(!has)('POI の見本', () => {
  it('WithArtShapes.doc: 四角とグループ (四角・楕円) を色つきで描く', async () => {
    const m = open('WithArtShapes.doc');
    const s = shapes(m);
    expect(s.map(x => x.type)).toEqual([1, 1, 3]);   // 四角、グループの中の四角と楕円
    for (const x of s) { expect(x.fill).toBe('#99ccff'); expect(x.line?.color).toBe('#000000'); expect(x.by).toBe('para'); }
    expect(s[0]).toMatchObject({ x: 1425, y: 635, w: 3615, h: 1737 });
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    expect(host.querySelectorAll('.ofd-shape').length).toBe(3);
    expect(host.querySelector('.ofd-shape ellipse')).not.toBeNull();
  });
  it('FloatingPictures.doc: 回した図・文字の後ろの図を、錨の段落に置く', async () => {
    const m = open('FloatingPictures.doc');
    const paras = m.blocks.flatMap(b => b.para ? [b.para] : []);
    const anchored = paras.filter(p => p.items.some(i => i.shapes));
    expect(anchored.length).toBe(4);
    expect(anchored.map(p => p.items.map(i => i.text || '').join('').match(/“([^”]+)” layout/)![1])).toEqual(['Square', 'Tight', 'Behind text', 'In front of text']);
    const s = shapes(m);
    expect(s.every(x => x.type === 75 && x.img)).toBe(true);
    expect(s.map(x => x.behind)).toEqual([false, true, true, false]);
    expect(Math.round(s[0].rot)).toBe(-24);
    const types: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((x: Blob | MediaSource) => { types.push((x as Blob).type); return 'blob:' + types.length; });
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    const imgs = [...host.querySelectorAll('.ofd-shape img')] as HTMLImageElement[];
    expect(imgs.length).toBe(4);
    expect(new Set(imgs.map(i => i.getAttribute('src'))).size).toBe(1);   // 同じ図は 1 回だけ画像にする
    expect(types.filter(t => t.startsWith('image/')).length).toBeGreaterThanOrEqual(1);
  });
});
