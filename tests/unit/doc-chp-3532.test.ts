// @vitest-environment happy-dom
// 【追加 0.3532】.doc の文字の書式: 傍点 (sprmCKcd)・文字の幅の倍率 (sprmCCharScale)・文字間隔 (sprmCDxaSpace)・二重取り消し線
// (sprmCFDStrike)・囲み線 (sprmCBrc・80)・網掛け (sprmCShd・80)・縦中横と割注 (sprmCFELayout) を読んで描く (src/office-core/word/reader.ts)。
// 0.3531 までは読まず、どれも消えた。見本は Apache POI (Apache-2.0) の FloatingPictures.doc (tests/fixtures/poi-old-fetch.mjs が取ってくる。
// 無ければ飛ばす)。傍点・倍率は見本に無いので、見本の二重取り消し線・文字間隔の書式の番号を書き換えて試す (操作の長さが同じ)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc, renderDoc } from '../../src/office-core/word/reader';
import type { DocModel } from '../../src/office-core/word/model';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'FloatingPictures.doc'));
const raw = () => new Uint8Array(fs.readFileSync(path.join(FX, 'FloatingPictures.doc')));
const open = (b: Uint8Array) => readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
const runs = (m: DocModel) => m.blocks.flatMap(b => b.para ? [b.para] : []).flatMap(p => p.items).filter(i => i.text && i.R);
const find = (b: Uint8Array, pat: number[]) => b.findIndex((_, i) => pat.every((v, k) => b[i + k] === v));

describe.skipIf(!has)('POI の見本', () => {
  it('文字間隔・二重取り消し線・囲み線を読んで描く', async () => {
    const m = open(raw());
    const r = runs(m);
    expect(r.find(i => i.text === 'double strikethrough')!.R!.dstrike).toBe(true);
    expect(r.find(i => i.text === 'border')!.R!.cbrc).toMatchObject({ w: 4, type: 1 });
    expect(r.some(i => i.R!.spc === 40)).toBe(true);
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    const spans = [...host.querySelectorAll('span')];
    const st = (t: string) => spans.find(s => s.textContent === t)!.getAttribute('style') || '';
    expect(st('double strikethrough')).toMatch(/line-through.*text-decoration-style: ?double/);
    expect(st('border')).toMatch(/border: ?0\.5pt solid/);
    expect(spans.some(s => /letter-spacing: ?2pt/.test(s.getAttribute('style') || ''))).toBe(true);
  });
  it('傍点と文字の幅の倍率 (書式の番号を書き換えた見本)', async () => {
    const b = raw();
    const at = find(b, [0x53, 0x2A, 0x01]);   // sprmCFDStrike 1 → sprmCKcd 1 (点)
    expect(at).toBeGreaterThan(0);
    b[at] = 0x34;
    let n = 0;
    for (let i = find(b, [0x40, 0x88, 0x28, 0x00]); i > 0; i = find(b, [0x40, 0x88, 0x28, 0x00]), n++) { b[i] = 0x52; b[i + 1] = 0x48; }   // 文字間隔 2 pt → 幅 40%
    expect(n).toBeGreaterThan(0);
    const m = open(b);
    const r = runs(m);
    expect(r.find(i => i.text === 'double strikethrough')!.R!.kcd).toBe(1);
    const sc = r.find(i => i.R!.scale === 40)!;
    expect(sc).toBeTruthy();
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    const spans = [...host.querySelectorAll('span')];
    expect(spans.find(s => s.textContent === 'double strikethrough')!.getAttribute('style')).toMatch(/text-emphasis: ?filled dot/);
    expect(spans.find(s => s.textContent === sc.text)!.getAttribute('style')).toMatch(/scaleX\(0\.4\)/);
  });
});
