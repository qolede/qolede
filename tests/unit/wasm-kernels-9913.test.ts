// @vitest-environment happy-dom
// 【追加 0.9913】OpenDocument のプレゼンテーション・図形描画 (odp・fodp・odg・odi) の読み (スタイル・グラデーション・用紙・背景・マスターの飾り・
// 図形・段落と箇条書き・枠の手がかり) を rust/kernels/src/office/odf/odp.rs にした。結果 (スライドの模型・文書の情報) が 0.9912 の TypeScript
// (tests/unit/ref/odp-ts.ts に凍結) と同じになるかを、作った資料 (tests/unit/odp-gen.ts) の fodp と、同じ中身を content・styles・meta に分けた
// odp (ZIP、画像入り) で比べる。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { readFlatOdp, readOdpZip } from '../../src/office-core/odf/odp';
import { OfficeError, openZip } from '../../src/office-core/common/prelude';
import * as Ref from './ref/odp-ts';
import { odpGen } from './odp-gen';
import { buildZip } from '../fixtures/zip-make.mjs';

const N = Number(process.env.KERNELS_FUZZ || 200);

/** Map・関数・要素・画像の URL を外して比べられる形に */
function plain(x: unknown): unknown {
  if (x instanceof Map) return [...x.entries()].map(([k, v]) => [k, plain(v)]);
  if (Array.isArray(x)) return x.map(plain);
  if (x instanceof Date) return 'date:' + x.getTime();
  if (typeof x === 'function') return 'fn';
  if (typeof x === 'number' && !Number.isFinite(x)) return String(x);
  if (x && typeof x === 'object' && 'nodeType' in x) {   // 枠の要素は名前と属性だけ
    const e = x as Element;
    return { el: e.localName, attrs: Array.from(e.attributes).map(a => a.localName.replace(/^.*:/, '') + '=' + a.value).sort() };
  }
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(x).sort()) { const v = (x as Record<string, unknown>)[k]; o[k] = k === 'url' && typeof v === 'string' ? 'url' : plain(v); }
    return o;
  }
  return x;
}
async function run(read: () => Promise<unknown>) {
  try {
    return plain(await read());
  } catch (e) {
    if (e instanceof RangeError) return { err: 'RangeError:' + e.message };
    return { err: e instanceof OfficeError ? 'OfficeError:' + e.message : String(e) };
  }
}
/** 同じか (大きなシートは JSON の文字にすると長すぎるので、たどって比べる) */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}
/** 最初に違う所 (大きな物の差分を vitest に作らせると止まるので、自分で探す) */
function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (same(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ks = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    for (const k of ks) { const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path + '/' + k); if (d) return d; }
  }
  if (typeof a === 'string' && typeof b === 'string') { let i = 0; while (a[i] === b[i]) i++; return path + ' @' + i + ' ' + a.charCodeAt(i) + '/' + b.charCodeAt(i) + ': ' + JSON.stringify(a.slice(Math.max(0, i - 10), i + 10)) + ' ≠ ' + JSON.stringify(b.slice(Math.max(0, i - 10), i + 10)) + ' ' + a.length + '/' + b.length; }
  return path + ': ' + String(JSON.stringify(a)).slice(0, 300) + ' ≠ ' + String(JSON.stringify(b)).slice(0, 300);
}
const urls = () => [] as string[];
const B = (s: string) => Buffer.from(s, 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function zipOf(g: { content: string; styles: string; meta: string }, seed: number) {
  const parts = [{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.presentation'), method: 0 as const }, { name: 'content.xml', data: B(g.content) },
    { name: 'Pictures/a.png', data: PNG }, { name: 'Pictures/b c.png', data: PNG }];
  if (seed % 5 !== 1) parts.push({ name: 'styles.xml', data: B(seed % 7 === 3 ? g.styles.slice(0, g.styles.length >> 1) : seed % 13 === 5 ? '<x' : g.styles) });
  if (seed % 5 !== 3) parts.push({ name: 'meta.xml', data: B(seed % 11 === 4 ? '<x' : g.meta) });
  const z = buildZip(parts);
  return openZip(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
}
const wrap = (inner: string) => '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:mimetype="application/vnd.oasis.opendocument.presentation"><office:body><office:presentation>' + inner + '</office:presentation></office:body></office:document>';

describe('ODP の読みを rust/kernels に (0.9913)', () => {
  test('作った fodp で 0.9912 の TypeScript と同じ', async () => {
    let fails = 0, errs = 0;
    for (let i = 0; i < N; i++) {
      const g = odpGen(9843 + i);
      const na: string[] = [], nb: string[] = [];
      const a = await run(() => readFlatOdp(g.fodp, urls(), na));
      const b = await run(() => Ref.readFlatOdp(g.fodp, urls(), nb));
      if ('err' in (a as object)) errs++;
      if (!same(a, b) || na.join() !== nb.join()) { if (fails++ < 3) console.log('seed', 9843 + i, firstDiff(a, b), na, nb); }
    }
    expect(fails).toBe(0);
    expect(errs).toBeLessThan(N / 3);
  }, 600000);
  test('作った odp (ZIP。styles・meta の無いもの・壊れたものも) で 0.9912 の TypeScript と同じ', async () => {
    let fails = 0;
    for (let i = 0; i < N; i++) {
      const g = odpGen(19843 + i);
      const z = await zipOf(g, i);
      const a = await run(() => readOdpZip(z, urls()));
      const b = await run(() => Ref.readOdpZip(z, urls()));
      if (!same(a, b)) { if (fails++ < 3) console.log('seed', 19843 + i, firstDiff(a, b)); }
    }
    expect(fails).toBe(0);
  }, 600000);
  test('壊れた fodp・content・種類の違う fodp は 0.9912 と同じ OfficeError', async () => {
    for (const t of ['', '<x', '<html/>', '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>', '<a:b xmlns:a="u"/>',
      '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body/></office:document>',
      '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:mimetype="application/vnd.oasis.opendocument.text"><x></office:document>',
      wrap('<draw:page><draw:frame><draw:text-box><text:p>a<text:s text:c="-1"/></text:p></draw:text-box></draw:frame></draw:page>')]) {
      const na: string[] = [], nb: string[] = [];
      const a = await run(() => readFlatOdp(t, urls(), na));
      const b = await run(() => Ref.readFlatOdp(t, urls(), nb));
      expect(a).toEqual(b);
      expect(na).toEqual(nb);
    }
  });
  test('入れ子の深いまとまり・リスト・書式も、部品のスタックを使い切らずに 0.9912 と同じ', async () => {
    const deep = (n: number, open: string, close: string, mid: string) => open.repeat(n) + mid + close.repeat(n);
    const lists = deep(80, '<text:list><text:list-item>', '</text:list-item></text:list>', '<text:p>' + deep(80, '<text:span>', '</text:span>', 'x') + '</text:p>');
    const t = wrap('<draw:page>' + deep(80, '<draw:g>', '</draw:g>', '<draw:frame><draw:text-box>' + lists + '</draw:text-box></draw:frame>') +
      '<draw:frame><draw:text-box>' + lists + '</draw:text-box></draw:frame></draw:page>');
    const a = await run(() => readFlatOdp(t, urls()));
    const b = await run(() => Ref.readFlatOdp(t, urls()));
    expect(same(a, b)).toBe(true);
  });
});
