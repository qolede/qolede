// 【追加 0.10751】.ppt の予備の読み取りを自前の Rust (rust/ppt) で作る段 1: 骨組み (複合文書・UserEdit の鎖・持続オブジェクトの表・
// 文書・スライドの一覧・暗号) を読み、スライドの数と大きさを今の 2 つの予備 (@file-viewer/ppt・@web-ppt/core) と比べる。
//   1. POI の見本 (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければ飛ばす) のスライドの数と大きさ
//   2. 見本を壊したもの (途中で切る・バイトを乱す、KERNELS_FUZZ 件、種 KERNELS_SEED) で部品が止まらない (例外・trap にならない)
//   3. QD_PPT_YARD (tools/ppt-yardstick.mjs の出力) があれば、2 つのどちらかが開けるものは全部開け、スライドの数がどちらかと同じ。
//      違ってよいのは下の EXPECT_DIFF だけ (壊れたファイルで数え方が分かれるもの・段 2 で入れる「文字だけのスライドの一覧」)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { pptOpen } from '../../src/app/formats/office/ppt-wasm';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10801) | 0;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const SAMPLES: [string, number, number][] = [
  // 名前・スライドの数 (LibreOffice 24.2 で PDF にしたページ数と同じ)・幅 (px)
  ['41246-2.ppt', 16, 960], ['53446.ppt', 29, 960], ['42486.ppt', 33, 960], ['backgrounds.ppt', 4, 1056], ['bug55902-mixedFontChineseCharacters.ppt', 1, 960],
];
const has = SAMPLES.every(([f]) => fs.existsSync(path.join(FX, f)));

describe.skipIf(!has)('POI の見本', () => {
  test('スライドの数と大きさ', async () => {
    for (const [f, n, w] of SAMPLES) {
      const r = await pptOpen(fs.readFileSync(path.join(FX, f)));
      expect(r.ok, f).toBe(1);
      if (!r.ok) continue;
      expect(r.slides.length, f).toBe(n);
      expect(r.w / 6, f).toBe(w);
      expect(r.encrypted, f).toBe(0);
    }
  });
  test('壊したものでも止まらない', async () => {
    const bufs = SAMPLES.map(([f]) => fs.readFileSync(path.join(FX, f)));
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
      expect([0, 1]).toContain(r.ok);
    }
  }, 120000);
});

describe('合言葉', () => {
  test('暗号化されていないものに合言葉を付けても開ける・壊れた入力は not_cfb', async () => {
    expect((await pptOpen(new Uint8Array(100))).ok).toBe(0);
    const r = await pptOpen(new Uint8Array(1000), 'x');
    expect(r.ok ? '' : r.err).toBe('not_cfb');
  });
});

// 壊れたファイルで、2 つの部品と数え方が分かれるもの (名前 → 理由)
const EXPECT_DIFF: Record<string, string> = {
  'ofz21531-1.ppt': '文字だけのスライドの一覧 (段 2)',
  'clusterfuzz-testcase-minimized-POIHSLFFuzzer-6710128412590080.ppt': '文字だけのスライドの一覧 (段 2)',
  '57272_corrupted_usereditatom.ppt': 'UserEdit が壊れ、表を全部読むと 6 枚 (@web-ppt/core は 5 枚)',
  'clusterfuzz-testcase-minimized-POIFileHandlerFuzzer-5802475696488448.ppt': '鎖では 5 枚 (@web-ppt/core は表を全部読んで 12 枚)',
};
const YARD = process.env.QD_PPT_YARD;
describe.skipIf(!YARD)('物差し (QD_PPT_YARD)', () => {
  test('2 つのどちらかが開けるものは開け、スライドの数がどちらかと同じ', async () => {
    type Side = { err?: string; slides?: number; w?: number };
    const yard = JSON.parse(fs.readFileSync(String(YARD), 'utf8')) as { file: string; a: Side; b: Side }[];
    const ok = (x: Side) => !x.err && (x.slides || 0) > 0;
    const bad: string[] = [];
    let opened = 0;
    for (const y of yard) {
      const name = path.basename(y.file);
      if (!fs.existsSync(y.file) || (!ok(y.a) && !ok(y.b))) continue;
      const r = await pptOpen(fs.readFileSync(y.file));
      if (r.ok) opened++;
      if (EXPECT_DIFF[name]) continue;
      if (!r.ok) { bad.push(name + ' 開けない ' + r.err); continue; }
      if (r.slides.length !== y.a.slides && r.slides.length !== y.b.slides) bad.push(name + ' 数 ' + r.slides.length + ' (' + y.a.slides + '・' + y.b.slides + ')');
      const w = ok(y.b) ? y.b.w : y.a.w;
      if (Math.abs((w || 0) - r.w / 6) > 0.01) bad.push(name + ' 幅 ' + r.w / 6 + ' (' + w + ')');
    }
    expect(bad).toEqual([]);
    expect(opened).toBeGreaterThan(0);
  }, 300000);
});
