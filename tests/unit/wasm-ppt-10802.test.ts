// 【追加 0.10802】.ppt の予備の読み取りを自前の Rust (rust/ppt) で作る段 2: 文字 (図形の本文・一覧の文字・書式・定規・欄・ヘッダーとフッター)。
//   1. POI の見本 (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければ飛ばす) の本文と書式の続きの長さ
//   2. 見本を壊したもので、ppt_slide・ppt_info が止まらず JSON を返す (KERNELS_FUZZ 件、種 KERNELS_SEED)
//   3. QD_PPT_YARD (tools/ppt-yardstick.mjs の出力) があれば、2 つの部品の描いた文字の語のうち、自前の本文 (+ マスター・ヘッダーとフッター)
//      に無いものが 1% 未満。描くときに作る語 (箇条書きの印・自動の番号・日付・スライド番号) と部品の知らせは数えない
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { pptInfo, pptOpen, pptSlide, type PptArt, type PptSlide } from '../../src/app/formats/office/ppt-wasm';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10802) | 0;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const NAMES = ['41246-2.ppt', '53446.ppt', '42486.ppt', 'backgrounds.ppt', 'bug55902-mixedFontChineseCharacters.ppt'];
const has = NAMES.every((f) => fs.existsSync(path.join(FX, f)));

// 図形の木の本文を順に (0.10803 で図形を木にした)
const arts = (a: PptArt | null | undefined, out: PptArt[] = []): PptArt[] => { if (a) { out.push(a); for (const k of a.kids || []) arts(k, out); } return out; };
const textOf = (s: PptSlide | null) => (s ? arts(s.tree).map((x) => x.body?.text ?? '').join('\n') : '');
async function slides(kind: 0 | 1, n: number) { const out: (PptSlide | null)[] = []; for (let i = 0; i < n; i++) out.push(await pptSlide(kind, i)); return out; }

describe.skipIf(!has)('POI の見本', () => {
  test('日本語と 4 バイトの字・書式の続きが本文 + 1 字を覆う', async () => {
    const r = await pptOpen(fs.readFileSync(path.join(FX, 'bug55902-mixedFontChineseCharacters.ppt')));
    expect(r.ok).toBe(1);
    const s = await pptSlide(0, 0);
    expect(textOf(s)).toContain('Single byte\r複数の文字\rカタカナ\rﾊﾝｶｸ\r表十ソ\r𠮟');
    for (const f of NAMES) {
      const o = await pptOpen(fs.readFileSync(path.join(FX, f)));
      if (!o.ok) throw new Error(f);
      for (const [kind, list] of [[0, o.slides], [1, o.masters]] as const) {
        for (const sl of await slides(kind, list.length)) {
          for (const sh of arts(sl!.tree)) {
            const b = sh.body;
            if (!b || !b.paras.length) continue;
            expect(b.paras.reduce((a, x) => a + x[0], 0), f).toBeGreaterThanOrEqual(b.text.length + 1);
            expect(b.runs.reduce((a, x) => a + x[0], 0), f).toBeGreaterThanOrEqual(b.text.length + 1);
          }
        }
      }
      const inf = await pptInfo();
      expect(inf!.fonts.length, f).toBeGreaterThan(0);
      expect(inf!.masters.length, f).toBe(o.masters.length);
    }
  });
  test('マスターの本文とマスターの書式', async () => {
    const r = await pptOpen(fs.readFileSync(path.join(FX, '41246-2.ppt')));
    if (!r.ok) throw new Error('open');
    const m = await pptSlide(1, 0);
    expect(arts(m!.tree).some((x) => x.ph && x.body)).toBe(true);
    const inf = await pptInfo();
    expect(Object.keys(inf!.env).length).toBeGreaterThan(0);
    expect(inf!.masters.some((x) => Object.keys(x.styles).length > 0)).toBe(true);
  });
  test('壊したものでも止まらず JSON を返す', async () => {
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
      if (!r.ok) { expect(await pptSlide(0, 0)).toBe(null); continue; }
      await slides(0, Math.min(r.slides.length, 8));
      await slides(1, Math.min(r.masters.length, 4));
      expect(await pptInfo()).not.toBe(null);
      expect(await pptSlide(0, r.slides.length)).toBe(null);
    }
  }, 120000);
});

const YARD = process.env.QD_PPT_YARD;
describe.skipIf(!YARD)('物差し (QD_PPT_YARD)', () => {
  test('2 つの部品の描いた文字の語が自前の本文にある', async () => {
    type Side = { err?: string; slides?: number; text?: (string | null)[] };
    const yard = JSON.parse(fs.readFileSync(String(YARD), 'utf8')) as { file: string; a: Side; b: Side }[];
    const words = (s: string | null | undefined) => (s || '').split(/[\s\u000b\u000d\u3000]+/).filter((w) => w.length > 0);
    // 描くときに作る語 (日付・番号)・部品の知らせ・箇条書きの印 (Wingdings の字) は数えない
    const skip = (w: string) => !/[\p{L}\p{N}]/u.test(w) || /不支持|MSOSPT|unavailable|^Image$|^OLE$|对象|^\d+）$|^[üØwvq§]$|^\(?\d+[).]?$|^\d+[/:]\d+|時|分|秒|年|月|日/u.test(w);
    let tot = 0, hit = 0;
    for (const y of yard) {
      if (!fs.existsSync(y.file)) continue;
      const r = await pptOpen(fs.readFileSync(y.file));
      if (!r.ok) continue;
      const want = [y.a, y.b].find((x) => x.text && x.text.length === r.slides.length);
      if (!want) continue;
      const inf = await pptInfo();
      const hf = inf!.hf.map(([, h]) => [h.date, h.header, h.footer].join(' ')).join(' ');
      const mt = new Map<number, string>();
      for (let i = 0; i < r.masters.length; i++) mt.set(r.masters[i].id, textOf(await pptSlide(1, i)));
      for (let i = 0; i < r.slides.length; i++) {
        const s = await pptSlide(0, i);
        const have = [textOf(s), s?.hf ? [s.hf.date, s.hf.header, s.hf.footer].join(' ') : '', mt.get(r.slides[i].master) || '', hf].join(' ');
        const set = new Set(words(have));
        for (const w of words(want.text![i])) { if (skip(w)) continue; tot++; if (set.has(w) || have.includes(w)) hit++; }
      }
    }
    expect(tot).toBeGreaterThan(0);
    expect(hit / tot).toBeGreaterThan(0.99);
  }, 300000);
});
