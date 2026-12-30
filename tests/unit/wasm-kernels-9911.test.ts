// @vitest-environment happy-dom
// 【追加 0.9911】OpenDocument の表計算 (ods・fods) の読み (XML・書式・表示形式・セル・行と列・設定・文書の情報) を rust/kernels/src/ods.rs にした。
// 結果 (全部のシートを順に読んだ後のブック・シート・文書の情報) が 0.9840 の TypeScript (tests/unit/ref/ods-ts.ts に凍結) と同じになるかを、
// 作った表 (tests/unit/ods-gen.ts) の fods と、同じ中身を content・styles・settings・meta に分けた ods (ZIP) で比べる。
// 表示用ライブラリへ渡す前の表示形式の直し (odf-lib-numfmt の odfLibNumFmtFixes) も 0.9840 の TypeScript と比べる。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { readFlatOds, readOdsZip } from '../../src/office-core/odf/ods';
import { OfficeError, openZip, parseXml } from '../../src/office-core/common/prelude';
import { odfLibNumFmtFixes } from '../../src/office-core/odf/lib-numfmt';
import * as Ref from './ref/ods-ts';
import { odfLibNumFmtFixes as refFixes } from './ref/odf-lib-numfmt-ts';
import { odfAttr, odfChildren, odfLocalName } from '../../src/office-core/odf/xml';
import { odsGen } from './ods-gen';
import { buildZip } from '../fixtures/zip-make.mjs';

const N = Number(process.env.KERNELS_FUZZ || 120);   // 600 で約 4 分 (2026-12-19 に 600 で一致を確かめた)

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
    // 【変更 0.10672】シートの図 (pic を持つもの) の node・ctx は 0.10672 から持たない (描くのに使わない) ので外して比べる
    const drawing = 'pic' in x && 'kind' in x;
    for (const k of Object.keys(x).sort()) { if (drawing && (k === 'node' || k === 'ctx')) continue; const v = (x as Record<string, unknown>)[k]; o[k] = k === 'url' && typeof v === 'string' ? 'url' : plain(v); }
    return o;
  }
  return x;
}
type Loaded = { wb: { sheets: { load?: () => Promise<unknown> }[] }; props: unknown };
async function run(read: () => Promise<Loaded> | Loaded) {
  try {
    const { wb, props } = await read();
    const sheets: unknown[] = [];
    for (const s of wb.sheets) sheets.push(await s.load!());
    return plain({ wb, props, sheets });
  } catch (e) {
    if (e instanceof RangeError) return { err: 'RangeError' };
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
  return path + ': ' + String(JSON.stringify(a)).slice(0, 300) + ' ≠ ' + String(JSON.stringify(b)).slice(0, 300);
}
const urls = () => [] as string[];
const B = (s: string) => Buffer.from(s, 'utf8');
async function zipOf(g: { content: string; styles: string; settings: string; meta: string }, seed: number) {
  const parts = [{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.spreadsheet'), method: 0 as const }, { name: 'content.xml', data: B(g.content) }];
  if (seed % 5 !== 1) parts.push({ name: 'styles.xml', data: B(seed % 7 === 3 ? g.styles.slice(0, g.styles.length >> 1) : g.styles) });
  if (seed % 5 !== 2) parts.push({ name: 'settings.xml', data: B(g.settings) });
  if (seed % 5 !== 3) parts.push({ name: 'meta.xml', data: B(seed % 11 === 4 ? '<x' : g.meta) });
  const z = buildZip(parts);
  return openZip(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
}

describe('ODS の読みを rust/kernels に (0.9911)', () => {
  test('作った fods で 0.9840 の TypeScript と同じ', async () => {
    let fails = 0;
    for (let i = 0; i < N; i++) {
      const g = odsGen(9841 + i);
      const a = await run(() => readFlatOds(g.fods, urls(), []));
      const b = await run(() => Ref.readFlatOds(g.fods, urls(), []));
      if (!same(a, b)) { if (fails++ < 3) console.log('seed', 9841 + i, firstDiff(a, b)); }
    }
    expect(fails).toBe(0);
  }, 300000);
  test('作った ods (ZIP。styles・settings・meta の無いもの・壊れたものも) で 0.9840 の TypeScript と同じ', async () => {
    let fails = 0;
    for (let i = 0; i < N; i++) {
      const g = odsGen(19102 + i);
      const z = await zipOf(g, i);
      const a = await run(() => readOdsZip(z, urls(), 'ods'));
      const b = await run(() => Ref.readOdsZip(z, urls(), 'ods'));
      if (!same(a, b)) { if (fails++ < 3) console.log('seed', 19102 + i, firstDiff(a, b)); }
    }
    expect(fails).toBe(0);
  }, 300000);
  test('壊れた fods・content は OfficeError (途中で切れたものは読めた所まで)', async () => {
    const g = odsGen(5);
    for (const t of ['', '<', 'abc', '<html/>', g.fods.slice(0, 40)]) {
      const r = await run(() => readFlatOds(t, urls(), []));
      expect(r).toEqual({ err: 'OfficeError:fods を読めませんでした (XML として壊れています)。' });
    }
    const notes: string[] = [];
    const cut = g.fods.slice(0, g.fods.indexOf('</office:spreadsheet>'));
    const r = await run(() => readFlatOds(cut, urls(), notes));
    expect('err' in (r as object) ? (r as { err: string }).err : 'ok').toMatch(/ok|OfficeError/);
  });
  test('表示用ライブラリへ渡す前の表示形式の直しの名前と書式記号が 0.9840 の TypeScript と同じ', () => {
    const DATA = /^(number|currency|percentage|date|time|boolean|text)-style$/;
    const collect = (docs: string[]) => {
      const out = new Map<string, Element>();
      for (const t of docs) {
        let d: Document;
        try { d = parseXml(t); } catch { continue; }
        for (const sec of odfChildren(d.documentElement)) {
          const sn = odfLocalName(sec);
          if (sn !== 'styles' && sn !== 'automatic-styles') continue;
          for (const s of odfChildren(sec)) { const name = odfAttr(s, 'name'); if (name && DATA.test(odfLocalName(s))) out.set(name, s); }
        }
      }
      return out;
    };
    let fails = 0, some = 0;
    for (let i = 0; i < N * 2; i++) {
      const g = odsGen(29102 + i);
      const head = g.content.slice(0, g.content.indexOf('<office:body>')) + '</office:document-content>';
      const a = [...odfLibNumFmtFixes(g.styles, head)];
      let b: [string, string][];
      try { b = [...refFixes(collect([g.styles, head]))]; } catch { b = [['throw', '']]; }
      if (a.length) some++;
      if (JSON.stringify(a.sort()) !== JSON.stringify(b.sort())) { if (fails++ < 3) console.log('seed', 29102 + i, firstDiff(a, b)); }
    }
    expect(fails).toBe(0);
    expect(some).toBeGreaterThan(0);
  });
});
