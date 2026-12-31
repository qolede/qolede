// @vitest-environment happy-dom
// 【追加 0.10755】.ppt の予備の読み取りを自前の Rust (rust/ppt) で作る段 5 (描き足し)。
//   1. POI の見本 (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければ飛ばす) の Mac の PICT の図がどれも正しい SVG になる
//      (版 2 の拡張した頭は元の解像度の viewBox、白黒の画素は PNG に)。スライドの中では data:image/svg+xml で差し込まれる
//   2. Symbol の字 (U+F0xx と記号の書体の字) は Unicode の字に (↓・β)
//   3. ワードアート (形 136〜) は枠に伸ばした <text>、円弧 (形 19) は枠に合わせた弧 (A の命令)、絵は枠の塗りの上
//   4. 自動の番号 (PF9) と模様の塗り
//   5. 壊した PICT で止まらない (KERNELS_FUZZ 件、種 KERNELS_SEED)
//   絵の出来は LibreOffice の PDF と並べて目で確かめた (/tmp の道具。リポジトリには入れない)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { pptBlip, pptInfo, pptOpen, pptSvg } from '../../src/app/formats/office/ppt-wasm';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const N = Number(process.env.KERNELS_FUZZ || 200);
let seed = Number(process.env.KERNELS_SEED || 10805) | 0;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const has = (...f: string[]) => f.every((x) => fs.existsSync(path.join(FX, x)));
const NOW = new Date(2026, 11, 19, 8, 46, 36);
const open = async (f: string) => { const r = await pptOpen(fs.readFileSync(path.join(FX, f))); if (!r.ok) throw new Error(f); return r; };
const svgOk = (s: string) => {
  const d = new DOMParser().parseFromString(s, 'image/svg+xml');
  return d.getElementsByTagName('parsererror').length === 0 && d.documentElement.localName === 'svg';
};
const decodeDataSvg = (u: string) => new TextDecoder().decode(Uint8Array.from(atob(u), (c) => c.charCodeAt(0)));

describe.skipIf(!has('pictures.ppt', 'bug60345_paperfigures.ppt'))('PICT の図', () => {
  test('どの PICT も SVG になる', async () => {
    let n = 0;
    for (const f of ['pictures.ppt', 'bug60345_paperfigures.ppt']) {
      await open(f);
      const info = (await pptInfo())!;
      for (let i = 1; i <= info.blips.length; i++) {
        const b = await pptBlip(i);
        if (b?.kind !== 7) continue;
        n++;
      }
    }
    expect(n).toBe(17);
    // スライドに差し込まれた PICT (data:image/svg+xml) を取り出して確かめる
    const r = await open('bug60345_paperfigures.ppt');
    const pics: string[] = [];
    for (let i = 0; i < r.slides.length; i++) {
      const s = (await pptSvg(0, i, NOW))!;
      for (const [, u] of s.matchAll(/href="data:image\/svg\+xml;base64,([^"]+)"/g)) pics.push(decodeDataSvg(u));
    }
    expect(pics.length).toBeGreaterThanOrEqual(15);
    for (const p of pics) expect(svgOk(p)).toBe(true);
    // 版 2 の拡張した頭 (8 倍の解像度) の図: 幅は 72 dpi、viewBox は元の解像度
    expect(pics.some((p) => /^<svg [^>]*width="405" height="405" viewBox="0 0 3240 3240"/.test(p))).toBe(true);
    // 白黒の画素の絵は PNG で埋め込む
    expect(pics.some((p) => p.includes('data:image/png;base64,iVBORw0KGgo'))).toBe(true);
    // 文字 (Mac Roman) も描く
    expect(pics.some((p) => /<text [^>]*>p=0\.0033<\/text>|>MF negative</.test(p))).toBe(true);
  }, 60000);
  test('Symbol の字は Unicode に', async () => {
    await open('bug60345_paperfigures.ppt');
    const s4 = (await pptSvg(0, 3, NOW))!;
    expect(s4).toContain('>↓</span>');
    expect(s4).not.toMatch(/[\uF000-\uF0FF]/);
    const s5 = (await pptSvg(0, 4, NOW))!;
    expect(s5).toContain('β');
  });
  test('壊した PICT でも止まらない', async () => {
    await open('pictures.ppt');
    const info = (await pptInfo())!;
    const picts: Uint8Array[] = [];
    for (let i = 1; i <= info.blips.length; i++) { const b = await pptBlip(i); if (b?.kind === 7) picts.push(b.bytes); }
    expect(picts.length).toBeGreaterThan(0);
    // PICT を壊して 1 つの図だけの .ppt に差し替えるのは手間なので、部品の PICT の読み (ppt_pict) を直に呼ぶ
    const { pptPictForTest } = await import('../../src/app/formats/office/ppt-wasm');
    for (let i = 0; i < N; i++) {
      const src = picts[i % picts.length];
      let b: Uint8Array;
      if (i % 3 === 0) b = src.subarray(0, Math.floor(rnd() * src.length));
      else {
        b = Uint8Array.from(src);
        const k = 1 + Math.floor(rnd() * 32);
        for (let j = 0; j < k; j++) b[512 + Math.floor(rnd() * (b.length - 512))] = Math.floor(rnd() * 256);
      }
      const s = await pptPictForTest(b);
      if (s !== null) expect(svgOk(s)).toBe(true);
    }
  }, 60000);
});

describe.skipIf(!has('41246-2.ppt', '23884_defense_FINAL_OOimport_edit.ppt'))('ワードアート・円弧・絵', () => {
  test('ワードアートは伸ばした文字', async () => {
    await open('41246-2.ppt');
    const s = (await pptSvg(0, 15, NOW))!;
    expect(s).toMatch(/<text [^>]*lengthAdjust="spacingAndGlyphs"[^>]*>Fin<\/text>/);
  });
  test('円弧は枠に合わせた弧、絵は塗りの上', async () => {
    await open('23884_defense_FINAL_OOimport_edit.ppt');
    const s4 = (await pptSvg(0, 3, NOW))!;
    expect((s4.match(/ A\d/g) || []).length).toBeGreaterThan(40);
    const s6 = (await pptSvg(0, 5, NOW))!;
    // 絵の枠の塗りが絵の前 (下) にある
    expect(s6).toMatch(/<path [^>]*fill="#[0-9a-f]{6}"[^>]*\/><svg x="0" y="0"[^>]*><image [^>]*href="data:image\/png/);
  });
});

describe.skipIf(!has('numbers.ppt'))('自動の番号', () => {
  test('PF9 の番号の形と始まり', async () => {
    await open('numbers.ppt');
    const s1 = (await pptSvg(0, 0, NOW))!;
    for (const n of ['>4.</span>', '>5.</span>', '>c)</span>', '>d)</span>']) expect(s1).toContain(n);
    const s2 = (await pptSvg(0, 1, NOW))!;
    for (const n of ['>9)</span>', '>C.</span>', '>D.</span>']) expect(s2).toContain(n);
  });
});

describe('作り物の PICT', () => {
  const w16 = (v: number) => [v >> 8 & 255, v & 255];
  const rect = [...w16(0), ...w16(0), ...w16(1), ...w16(8)];   // 高さ 1・幅 8
  const z = (n: number) => Array(n).fill(0);
  // 画素を直に置く命令 (0x9A) 1 つだけの絵
  const pict = (row: number, pack: number, depth: number, data: number[]) => new Uint8Array([...w16(0), ...rect, 0, 0x11, 2, 0xff, 0, 0x9a, ...z(4), ...w16(0x8000 | row), ...rect, ...w16(0), ...w16(pack), ...z(12), ...w16(0), ...w16(depth), ...w16(3), ...w16(8), ...z(12), ...rect, ...rect, ...w16(0), ...data, 0, 0xff]);
  test('色の表に無い番号・16 ビットで pack 2 でも止まらない', async () => {
    const { pptPictForTest } = await import('../../src/app/formats/office/ppt-wasm');
    expect(await pptPictForTest(pict(8, 0, 8, [9, 7, 5, 5, 5, 5, 5, 5, 5, 5]))).toContain('<svg');
    expect(await pptPictForTest(pict(16, 2, 16, z(32)))).toContain('<svg');
  });
});
