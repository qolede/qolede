// @vitest-environment happy-dom
// 【追加 0.9912】OpenDocument の文書 (odt・fodt) の読み (スタイル・文字と段落の書式・箇条書きと章番号・表・用紙・脚注・枠の手がかり) を
// rust/kernels/src/office/odf/odt.rs にした。結果 (文書の模型・文書の情報) が 0.9911 の TypeScript (tests/unit/ref/odt-ts.ts に凍結) と同じになるかを、
// 作った文書 (tests/unit/odt-gen.ts) の fodt と、同じ中身を content・styles・meta に分けた odt (ZIP、画像入り) で比べる。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { readFlatOdt, readOdtZip } from '../../src/office-core/odf/odt';
import { OfficeError, openZip } from '../../src/office-core/common/prelude';
import * as Ref from './ref/odt-ts';
import { odtGen } from './odt-gen';
import { buildZip } from '../fixtures/zip-make.mjs';
import { ODT_NEST_TEXT } from '../../src/common/limits';

const N = Number(process.env.KERNELS_FUZZ || 150);

/** Map・関数・要素・画像の URL を外して比べられる形に */
function plain(x: unknown): unknown {
  if (x instanceof Map) return [...x.entries()].map(([k, v]) => [k, plain(v)]);
  if (Array.isArray(x)) return x.map(plain);
  if (x instanceof Date) return 'date:' + x.getTime();
  if (typeof x === 'function') return 'fn';
  if (typeof x === 'number' && Number.isNaN(x)) return 'NaN';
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
/** 0.9911 の結果の文字の数 (ODT_NEST_TEXT を超えるもの・文字の長さの上限で止まったものは、0.9912 では入れ子の表の文字を切るので比べない) */
function overNest(b: unknown): boolean {
  if (b && typeof b === 'object' && 'err' in b) return /Invalid string length/.test(String((b as { err: string }).err));
  let n = 0;
  const walk = (x: unknown): void => { if (typeof x === 'string') n += x.length; else if (x && typeof x === 'object') for (const v of Object.values(x)) walk(v); };
  walk((b as { blocks?: unknown }).blocks);
  return n > ODT_NEST_TEXT;
}
/** 切った文書は、壊れずに読めて文字の数が上限ほどまでに収まること */
function capped(a: unknown): boolean {
  if (!a || typeof a !== 'object' || 'err' in a) return false;
  let n = 0;
  const walk = (x: unknown): void => { if (typeof x === 'string') n += x.length; else if (x && typeof x === 'object') for (const v of Object.values(x)) walk(v); };
  walk((a as { blocks?: unknown }).blocks);
  return n < ODT_NEST_TEXT * 8;
}
const B = (s: string) => Buffer.from(s, 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function zipOf(g: { content: string; styles: string; meta: string }, seed: number) {
  const parts = [{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.text'), method: 0 as const }, { name: 'content.xml', data: B(g.content) },
    { name: 'Pictures/a.png', data: PNG }, { name: 'Pictures/b c.png', data: PNG }, { name: 'Pictures/あ.png', data: PNG }];
  if (seed % 5 !== 1) parts.push({ name: 'styles.xml', data: B(seed % 7 === 3 ? g.styles.slice(0, g.styles.length >> 1) : seed % 13 === 5 ? '<x' : g.styles) });
  if (seed % 5 !== 3) parts.push({ name: 'meta.xml', data: B(seed % 11 === 4 ? '<x' : g.meta) });
  const z = buildZip(parts);
  return openZip(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
}

describe('ODT の読みを rust/kernels に (0.9912)', () => {
  test('作った fodt で 0.9911 の TypeScript と同じ', async () => {
    let fails = 0, errs = 0;
    for (let i = 0; i < N; i++) {
      const g = odtGen(9842 + i);
      const na: string[] = [], nb: string[] = [];
      const a = await run(() => readFlatOdt(g.fodt, urls(), na));
      const b = await run(() => Ref.readFlatOdt(g.fodt, urls(), nb));
      if ('err' in (a as object)) errs++;
      if (!same(a, b) && overNest(b)) { if (!capped(a)) fails++; continue; }
      if (!same(a, b) || na.join() !== nb.join()) { if (fails++ < 3) console.log('seed', 9842 + i, firstDiff(a, b), na, nb); }
    }
    expect(fails).toBe(0);
    expect(errs).toBeLessThan(N / 4);
  }, 600000);
  test('作った odt (ZIP。styles・meta の無いもの・壊れたものも) で 0.9911 の TypeScript と同じ', async () => {
    let fails = 0;
    for (let i = 0; i < N; i++) {
      const g = odtGen(19842 + i);
      const z = await zipOf(g, i);
      const a = await run(() => readOdtZip(z, urls()));
      const b = await run(() => Ref.readOdtZip(z, urls()));
      if (!same(a, b) && overNest(b)) { if (!capped(a)) fails++; continue; }
      if (!same(a, b)) { if (fails++ < 3) console.log('seed', 19842 + i, firstDiff(a, b)); }
    }
    expect(fails).toBe(0);
  }, 600000);
  test('壊れた fodt・content・種類の違う fodt は 0.9911 と同じ OfficeError', async () => {
    const g = odtGen(5);
    for (const t of ['', '<', 'abc', '<html/>', g.fodt.slice(0, 40), '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"/>',
      '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>', '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"><office:body/></office:document>']) {
      expect(await run(() => readFlatOdt(t, urls(), []))).toEqual(await run(() => Ref.readFlatOdt(t, urls(), [])));
    }
  });
  test('深い入れ子 (表の中の表・リストの中のリスト・書式の中の書式) でも 0.9911 と同じ', async () => {
    const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"';
    const wrap = (b: string) => `<office:document${NS}><office:body><office:text>${b}</office:text></office:body></office:document>`;
    let t = 'x', l = '<text:p>x</text:p>', sp = 'x';
    for (let i = 0; i < 80; i++) { t = `<table:table><table:table-row><table:table-cell><text:p>${i}</text:p>${t}</table:table-cell></table:table-row></table:table>`; l = `<text:list><text:list-item>${l}</text:list-item></text:list>`; sp = `<text:span>${sp}</text:span>`; }
    for (const doc of [wrap(t.replace(/^x/, '')), wrap(l), wrap(`<text:p>${sp}</text:p>`), wrap(`<text:p><text:note><text:note-body><text:p>${sp}</text:p></text:note-body></text:note></text:p>`)]) {
      const a = await run(() => readFlatOdt(doc, urls(), [])), b = await run(() => Ref.readFlatOdt(doc, urls(), []));
      expect(firstDiff(a, b)).toBe(null);
    }
  });
});
