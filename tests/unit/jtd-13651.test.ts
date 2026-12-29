// 【追加 0.13651】下線のある末尾の空白 (.jtd-ultail) の縦の位置と、行の高さ。位置はブラウザーの組版で決まるので、Chromium で描いて測る
// (Chromium が起こせない所では飛ばす)。入力はこの中で組み立てる
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright-core';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const exe = '/opt/pw-browsers/chromium';
let browser: Browser | null = null;
let script = '';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-jtd-'));

beforeAll(async () => {
  browser = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : { channel: 'msedge' }).catch(() => null);
  if (!browser) return;
  const entry = path.join(dir, 'entry.ts');
  fs.writeFileSync(entry, `import { renderJtd } from ${JSON.stringify(path.resolve('src/office-core/jtd-layout'))};\n(globalThis as any).renderJtd = renderJtd;\n`);
  await build({ configFile: false, logLevel: 'error', root: dir, build: { outDir: path.join(dir, 'out'), minify: false, lib: { entry, formats: ['iife'], name: 'q', fileName: () => 'q.js' } } });
  script = path.join(dir, 'out', 'q.js');
}, 120000);
afterAll(async () => { await browser?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// 3 段落 (前の行・調べる行・次の行) を描き、下線の有無で字の位置と行の高さを比べる
async function measure(runs: [string, number?][], vertical = false) {
  const p = await browser!.newPage();
  await p.setContent('<!DOCTYPE html><style>' + fs.readFileSync('src/styles/30-viewers.css', 'utf8') + '</style><div id="h"></div>');
  await p.addScriptTag({ path: script });
  const r = await p.evaluate(async ([runs, vertical]) => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical, pageStart: 1, headers: [] };
    const one = async (underline: boolean) => {
      const run = (text: string, u?: number) => ({ text, style: u && underline ? { underline: 1 } : {}, ruby: null, inline: true });
      const blocks = [[['前の行']], runs, [['次の行']]].map((rs: any) => ({ type: 'paragraph', runs: rs.map((x: [string, number?]) => run(x[0], x[1])) }));
      const host = document.getElementById('h')!; host.innerHTML = '';
      await (globalThis as any).renderJtd({ formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} }, host, null, null, '');
      const ps = [...host.querySelectorAll('.ofd-p')];
      const chars: DOMRect[] = [];
      const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) for (let i = 0; i < t.length; i++) {
        if (/[\s\u200b]/.test(t.data[i]!)) continue;
        const g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + 1); chars.push(g.getBoundingClientRect());
      }
      const line = [...ps[1]!.querySelectorAll('.jtd-ul')].filter(e => e.textContent).map(e => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); })[0];
      const at = (c: DOMRect) => [Math.round(c.left * 10), Math.round(c.top * 10)];
      // 行の向きと直角の位置 (横書きは上の端、縦書きは左の端)
      return { chars: chars.map(at), line: line ? Math.round((vertical ? line.left : line.top) * 10) : null,
        last: chars.length > 6 ? Math.round((vertical ? chars[chars.length - 4]!.left : chars[chars.length - 4]!.top) * 10) : null };
    };
    return { plain: await one(false), under: await one(true) };
  }, [runs, vertical] as const);
  await p.close();
  return r;
}

describe('下線のある末尾の空白の縦の位置 (Chromium)', () => {
  test('字の後ろの下線は、その行の字と同じ高さ (横書き・縦書き)', async ctx => {
    if (!browser) return ctx.skip();
    for (const vertical of [false, true]) {
      const { plain, under } = await measure([['氏名'], ['　　　', 1]], vertical);
      expect(under.chars).toEqual(plain.chars);
      expect(under.line).toBe(under.last);
    }
  });
  test('空白だけの行は、行の高さが残り、下線はその行の高さに出る', async ctx => {
    if (!browser) return ctx.skip();
    const a = await measure([['　　　　', 1]]), b = await measure([['氏名'], ['　', 1]]);
    expect(a.under.chars).toEqual(a.plain.chars);   // 次の行が上へ寄らない
    expect(a.under.line).toBe(b.under.line);
  });
});
