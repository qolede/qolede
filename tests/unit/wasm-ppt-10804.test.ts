// @vitest-environment happy-dom
// 【追加 0.10804】.ppt の予備の読み取りを自前の Rust (rust/ppt) で作る段 4: スライドを SVG にする (pptSvg)。
//   1. POI の見本 (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければ飛ばす) の全スライドが XML として正しい SVG になり、
//      本文の語が SVG の中にあり、図の印 (qd-blip:) が残らない
//   2. 見本を壊したもので ppt_svg が止まらない (KERNELS_FUZZ 件、種 KERNELS_SEED)
//   絵の出来は LibreOffice の PDF と並べて目で確かめた (/tmp の道具。リポジトリには入れない)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { pptOpen, pptSlide, pptSvg, type PptArt } from '../../src/app/formats/office/ppt-wasm';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const N = Number(process.env.KERNELS_FUZZ || 200);
let seed = Number(process.env.KERNELS_SEED || 10804) | 0;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const NAMES = ['41246-2.ppt', '53446.ppt', '42486.ppt', 'backgrounds.ppt', 'bug55902-mixedFontChineseCharacters.ppt'];
const has = NAMES.every((f) => fs.existsSync(path.join(FX, f)));
const arts = (a: PptArt | null | undefined, out: PptArt[] = []): PptArt[] => { if (a) { out.push(a); for (const k of a.kids || []) arts(k, out); } return out; };
const NOW = new Date(2026, 11, 19, 8, 46, 36);

describe.skipIf(!has)('POI の見本', () => {
  test('全スライドが正しい SVG になり、本文の語がある', async () => {
    for (const f of NAMES) {
      const r = await pptOpen(fs.readFileSync(path.join(FX, f)));
      if (!r.ok) throw new Error(f);
      for (let i = 0; i < r.slides.length; i++) {
        // 【変更 0.10805】記号の書体の字 (U+F0xx) は Unicode の字に換わるので語の区切りにする
        const words = arts((await pptSlide(0, i))!.tree).flatMap((a) => (a.body?.text ?? '').split(/[\s\r\v*\uF000-\uF0FF]+/)).filter((w) => w.length > 1);
        const svg = await pptSvg(0, i, NOW);
        expect(svg, f + ' ' + i).not.toBe(null);
        const doc = new DOMParser().parseFromString(svg!, 'image/svg+xml');
        expect(doc.getElementsByTagName('parsererror').length, f + ' ' + i).toBe(0);
        expect(doc.documentElement.localName).toBe('svg');
        expect(svg!.includes('qd-blip:'), f + ' ' + i).toBe(false);
        const text = doc.documentElement.textContent || '';
        for (const w of words) expect(text.includes(w.replace(/[\u0000-\u001f]/g, '')), f + ' ' + i + ' ' + w).toBe(true);
      }
      expect(await pptSvg(0, r.slides.length)).toBe(null);
    }
  }, 60000);
  test('図は data: URL・マスターも描ける・日付の欄', async () => {
    const r = await pptOpen(fs.readFileSync(path.join(FX, '53446.ppt')));
    if (!r.ok) throw new Error('open');
    const svg = (await pptSvg(0, 0, NOW))!;
    expect(svg).toMatch(/href="data:image\/(png|jpeg|svg\+xml);base64,/);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('viewBox="0 0 ' + r.w + ' ' + r.h + '"');
    expect(await pptSvg(1, 0, NOW)).toContain('<foreignObject');
  });
  test('壊したものでも止まらない', async () => {
    const bufs = NAMES.map((f) => fs.readFileSync(path.join(FX, f)));
    for (let i = 0; i < N; i++) {
      const src = bufs[i % bufs.length];
      let b: Uint8Array;
      if (i % 3 === 0) b = src.subarray(0, Math.floor(rnd() * src.length));
      else {
        b = Uint8Array.from(src);
        const k = 1 + Math.floor(rnd() * 64);
        for (let j = 0; j < k; j++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
      }
      const r = await pptOpen(b);
      if (!r.ok) { expect(await pptSvg(0, 0, NOW)).toBe(null); continue; }
      for (let k = 0; k < Math.min(r.slides.length, 3); k++) expect(typeof await pptSvg(0, k, NOW)).toBe('string');
    }
  }, 120000);
});
