// @vitest-environment happy-dom
// 【追加 0.12462】速さと安定のレビュー 5 巡目 セット 2 の直しの試験
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');

describe('CSS: 文書全体に掛かる :has() を書かない', () => {
  const dir = path.join(ROOT, 'src', 'styles');
  const css = fs.readdirSync(dir).filter(f => f.endsWith('.css')).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')] as const);
  test('body・html・:root に :has() を掛けた指定が無い (画面に要素を足すたびに、文書全体をたどって調べ直される)', () => {
    const bad: string[] = [];
    for (const [f, t] of css) for (const m of t.matchAll(/(?:^|[\s,{}>+~])(?:body|html|:root)(?:[.#[][^\s,{>+~]*)?:has\(/gm)) bad.push(f + ': ' + m[0].trim());
    expect(bad).toEqual([]);
  });
  test('パンくずは、ツールバーが用意できたら出す (#toolbar の後ろの兄弟)', () => {
    const touch = css.find(c => c[0] === '60-touch-ui.css')![1];
    expect(touch).toContain('body #toolbar.ready ~ #crumbs { display: flex; }');
    const html = fs.readFileSync(path.join(ROOT, 'src', 'html', '04-app-screen.html'), 'utf8');
    const head = html.indexOf('<header id="toolbar"'), end = html.indexOf('</header>', head), nav = html.indexOf('<nav id="crumbs"');
    expect(head).toBeGreaterThan(0);
    expect(nav).toBeGreaterThan(end);
    expect(html.slice(end + '</header>'.length, nav).replace(/<!--[\s\S]*?-->/g, '').trim()).toBe('');   // 間に別の要素を挟まない (同じ親の兄弟のまま)
  });
});

describe('書庫の Worker: 結果を渡せないときは本体に戻す', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'app', 'delivery', 'archive-worker.ts'), 'utf8');
  test('渡すときの誤りは空の返事にする (書庫の誤りとして知らせない)', () => {
    expect(src).toMatch(/try \{ post\(\{ out \}, out\.map\(o => o\.data\.buffer\)\); \} catch \{ post\(\{\}\); \}/);
  });
  test('空の返事を受けた本体は null を返す (その場で展開する)', async () => {
    const { ArchiveOff } = await import('../../src/app/delivery/archive-offload');
    const make = ArchiveOff.make;
    let ended = 0;
    ArchiveOff.broken = false;
    ArchiveOff.make = () => ({ onmessage: null as ((e: MessageEvent) => void) | null, postMessage() { queueMicrotask(() => this.onmessage?.({ data: {} } as MessageEvent)); }, terminate() { ended++; } }) as unknown as Worker;
    try { expect(await ArchiveOff.run('7z', new Uint8Array(8), 1, 1)).toBeNull(); expect(ended).toBe(1); expect(ArchiveOff.broken).toBe(false); }
    finally { ArchiveOff.make = make; }
  });
});

describe('一太郎: 欧文の 1 字の幅を覚える', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'office-core', 'jtd', 'layout.ts'), 'utf8');
  test('覚えるのは 1 字だけ (2 字以上の並びは字の組で詰まることがあるので、その都度測る)', () => {
    const at = src.indexOf('const westEm = ');
    const body = src.slice(at, src.indexOf('\n  };', at));
    expect(body).toContain('const one = s.length === 1;');
    expect(body).toContain("westSeen.get(font)");
    expect(body).toContain("pen.font = '100px ' + font; const w = pen.measureText(s).width / 100;");
    expect(body).toContain('if (one) m!.set(s, w);');
  });
});
