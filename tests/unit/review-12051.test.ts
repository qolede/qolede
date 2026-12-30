// 速さと安定性のレビュー (1 セット目) で直した所の試験
import { describe, expect, test } from 'vitest';
import { readOldTaro, readSanshiro } from '../../src/office-core/old/old-docs';
import { rowRunFinder } from '../../src/office-core/common/sheet-view';
import type { Cfb } from '../../src/office-core/common/cfb';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u = (s: string) => [...s].flatMap(c => w(c.charCodeAt(0)));
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

describe('壊れた古い一太郎', () => {
  test('ファイルの終わりちょうどのブロックが自分を指しても回り続けない', () => {
    const unit = 0x100, base = 0x200;
    const b = new Uint8Array(base + unit * 2);
    b.set([68, 79, 67, 0]);
    const put = (o: number, v: number) => { b[o] = v & 255; b[o + 1] = v >> 8; };
    put(0x12, 2); put(0xe2, 0x140); put(0xe4, 1); put(0xe6, base); put(0xe8, unit);
    put(0x100, 3); put(0x102, 3); put(0x110, 3);   // ブロック 3 (ファイルの終わりから) の次が 3
    put(0x142, 2); put(0x148, 3); put(0x14c, 100);
    expect(() => readOldTaro(b, 'a.jsw')).toThrow();
  });
});

describe('三四郎のブック', () => {
  const book = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表')])];
  const cfbOf = (streams: Record<string, number[]>): Cfb => ({
    has: (n: string) => n in streams, stream: (n: string) => n in streams ? new Uint8Array(streams[n]!) : null, sub: () => Object.keys(streams)
  }) as unknown as Cfb;

  test('長い縦の罫線を何度も繰り返す壊れたファイルは、途中で打ち切る', () => {
    const sheet = Array.from({ length: 3000 }, () => rec(0x31, [...w(1, 0, 65535)])).flat();
    const t = performance.now();
    expect(readSanshiro(cfbOf({ Book: book, WorkSheet1: sheet })).cut).toBe(true);
    expect(performance.now() - t).toBeLessThan(5000);
  });

  test('高さの範囲は値のある行に付け、0x2F の記録では行を隠さない (0.12911)', async () => {
    const num = (r: number) => rec(0x1000, [...w(2, 0, 0, r), ...w(5)]);
    const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
    const sheet = [
      ...num(1), ...num(5), ...num(9),
      ...rec(0x28, [...w(0, 2), ...d(200), ...w(5, 5), ...d(300), ...w(8, 9), ...d(400)]),
      ...rec(0x2F, w(8, 9)), ...rec(0x2F, w(3, 6))
    ];
    const s = await readSanshiro(cfbOf({ Book: book, WorkSheet1: sheet })).wb.sheets[0]!.load!();
    expect(s.rows.get(2)!.ht).toBeGreaterThan(0);
    expect(s.rows.get(6)!.hidden).toBeFalsy();
    expect(s.rows.get(10)!.hidden).toBeFalsy();
    expect(s.rowRuns!.map(x => [x.r1, x.r2, x.hidden])).toEqual([[1, 3, false], [6, 6, false], [9, 10, false]]);
  });
});

describe('行の範囲の引き方', () => {
  test('重ならない範囲は二分探索、重なる範囲は並びの最初のもの (頭から探すのと同じ)', () => {
    const disjoint = [{ r1: 10, r2: 12 }, { r1: 2, r2: 4 }, { r1: 20, r2: 20 }];
    const overlap = [{ r1: 5, r2: 9 }, { r1: 1, r2: 6 }];
    for (const runs of [disjoint, overlap, []]) {
      const at = rowRunFinder(runs);
      for (let r = 0; r <= 25; r++) expect(at(r)).toBe(runs.find(x => r >= x.r1 && r <= x.r2));
    }
  });
});

// 計算の部品を使う Worker は、本体から部品を受け取る (渡し忘れると Worker の中だけで失敗し、node の試験では気付けない)
describe('Worker に計算の部品を渡す', () => {
  const src = join(process.cwd(), 'src');
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []);
  const imports = (f: string): string[] => [...readFileSync(f, 'utf8').matchAll(/^(?:import|export)(?! type)[^;'"]*?from '(\.[^'?]+)'/gm)]
    .map(m => join(dirname(f), m[1]!)).map(p => [p, p + '.ts', join(p, 'index.ts')].find(c => c.endsWith('.ts') && existsSync(c))).filter((p): p is string => !!p);
  const usesKernels = (f: string, seen = new Set<string>()): boolean => {
    if (f.endsWith(join('common', 'wasm', 'kernels.ts'))) return true;
    if (seen.has(f)) return false;
    seen.add(f);
    return imports(f).some(x => usesKernels(x, seen));
  };
  const workers = files(src).flatMap(f => [...readFileSync(f, 'utf8').matchAll(/from '(\.[^'?]+)\?worker&inline'/g)].map(m => join(dirname(f), m[1]!)));

  test('部品を読む Worker はすべて provideKernels を呼ぶ', () => {
    const need = workers.filter(w => usesKernels(w));
    expect(need.length).toBeGreaterThan(5);
    expect(need.filter(w => !readFileSync(w, 'utf8').includes('provideKernels('))).toEqual([]);
  });
});
