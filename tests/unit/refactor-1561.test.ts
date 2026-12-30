// 【追加 0.1563】2 回目のリファクタリング (0.1561〜) の試験。報告は共有フォルダーの reports/リファクタリングの検討_1561.md。
// 動きを変えない直しが、また元の形 (同じ処理の写し・同じ名前の別の export・中継の export) に戻らないように見張る。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { unpackGzipBase64 } from '../../src/common/wasm/base64';
import { decodeXmlBytes } from '../../src/common/text/encoding';
import * as OfficePrelude from '../../src/office-core/common/prelude';

const SRC = path.resolve(__dirname, '../../src');
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p, out); }
    else if (/\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(SRC).sort();
const rel = (p: string) => path.relative(SRC, p).split(path.sep).join('/');
const text = new Map(files.map(f => [rel(f), fs.readFileSync(f, 'utf8')]));

describe('0.1561 DWG の parse() は BaseDwgParser に 1 つ', () => {
  test('版ごとの読み手は parse を持たず、基底のものを使う', () => {
    for (const P of [Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser]) {
      expect(Object.hasOwn(P.prototype, 'parse')).toBe(false);
      expect(P.prototype.parse).toBe(BaseDwgParser.prototype.parse);
      expect(Object.hasOwn(P.prototype, 'readFileHeader')).toBe(true);
    }
  });
  test('dwg-base に as any が無い (0.1560 までは 21 か所)', () => {
    const t = text.get('cad-engine/dwg/base.ts')!.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    expect(t.match(/\bas any\b/g) || []).toEqual([]);
  });
});

describe('0.1562 同梱部品の束 (gzip + base64) を解くのは common/wasm/base64 の 1 つだけ', () => {
  test('unpackGzipBase64 は gzip + base64 を元のバイト列に戻す', async () => {
    const src = new Uint8Array(5000).map((_, i) => (i * 7) & 255);
    const b64 = zlib.gzipSync(src).toString('base64');
    expect([...await unpackGzipBase64(b64.replace(/(.{60})/g, '$1\n'))]).toEqual([...src]);   // 改行入りの束も読む
  });
  test("DecompressionStream('gzip') を書くのは common/wasm/base64 と、画像を少しずつ読む svgz と、SPZ (gzip の 3DGS) を少しずつ読む gs-view だけ", () => {
    const bad = [...text].filter(([f, t]) => /new DecompressionStream\('gzip'\)/.test(t) && !['common/wasm/base64.ts', 'app/formats/image/svgz.ts', 'app/formats/points/gs-view.ts'].includes(f)).map(([f]) => f);
    expect(bad).toEqual([]);
  });
});

describe('0.1563 export する名前はプロジェクト全体で 1 つの意味 (docs/naming.md の 9)', () => {
  test('別のファイルに同じ名前の export が無い', () => {
    const where = new Map<string, Set<string>>();
    for (const [f, t] of text) {
      for (const m of t.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|enum|type|interface)\s+([A-Za-z_$][\w$]*)/gm)) {
        if (!where.has(m[1])) where.set(m[1], new Set());
        where.get(m[1])!.add(f);
      }
    }
    const dup = [...where].filter(([, fs_]) => fs_.size > 1).map(([n, fs_]) => n + ': ' + [...fs_].join(', '));
    expect(dup).toEqual([]);
  });
  test('中継の export (export * from・export { … } from・読んだ名前の export type { … }) は index.ts と dwg.ts だけ', () => {
    const bad: string[] = [];
    for (const [f, t] of text) {
      if (/(^|\/)index\.ts$/.test(f) || f === 'cad-engine/dwg/reader.ts') continue;
      for (const m of t.matchAll(/^export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*from\s*['"][^'"]+['"]/gm)) bad.push(f + ': ' + m[0]);
      const imported = new Set<string>();
      for (const m of t.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}\s*from/gm)) for (const s of m[1].split(',')) { const n = s.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!.trim(); if (n) imported.add(n); }
      for (const m of t.matchAll(/^export\s+type\s*\{([^}]*)\}\s*;?\s*$/gm)) for (const s of m[1].split(',')) { const n = s.trim().split(/\s+as\s+/)[0].trim(); if (n && imported.has(n)) bad.push(f + ': ' + n); }
    }
    expect(bad).toEqual([]);
  });
  test('Office の読み取りも XML の宣言の encoding を見る (0.1562 までは office-core/common/prelude の別の decodeXmlBytes が BOM だけを見た)', () => {
    expect('decodeXmlBytes' in OfficePrelude).toBe(false);
    const sjis = new Uint8Array([...Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><a>'), 0x93, 0xfa, ...Buffer.from('</a>')]);   // 「日」
    expect(decodeXmlBytes(sjis)).toContain('<a>日</a>');
    expect(decodeXmlBytes(new Uint8Array([0xEF, 0xBB, 0xBF, 0x41]))).toBe('A');
  });
});

describe('0.1564 要らない as any を外した', () => {
  // src (vendor を除く) の as any の行は 0.1541 で 171、0.1561 (DWG) で 151、0.1564 で 116 (注釈の行を除くと 115)。外しても型検査が通るもの (宣言された型で足りていたもの) を外した。
  // 残りは同梱ライブラリ (Leaflet・pdf.js など)・Worker との境目・型の宣言が無い値。増やさない
  test('as any は 115 か所まで', () => {
    let n = 0;
    for (const [, t] of text) for (const l of t.split('\n')) if (!/^\s*\/\//.test(l) && /\bas any\b/.test(l.replace(/\/\/.*$/, ''))) n++;
    expect(n).toBeLessThanOrEqual(115);
  });
});
