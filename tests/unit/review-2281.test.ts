// @vitest-environment happy-dom
// 【追加 0.2281】48 回目のコード全体レビューの試験
import { describe, expect, test } from 'vitest';
import { drawFeatures } from '../../src/app/shell/thumb-extra';
import { propDate } from '../../src/office-core/common/prelude';
import { readOoxmlProps } from '../../src/office-core/common/cfb';
import { readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { readOdfMeta } from '../../src/office-core/odf/ods';
import { loadMeshTextures, tgaPixels, textureNotes } from '../../src/app/formats/step/mesh-texture';
import { MESH_TEXTURE_PIXELS } from '../../src/common/limits';
import { keepOwnKeys } from '../../src/common/text/html';
import { propTable, treeSetOpen } from '../../src/app/formats/ifc/ifc-view';

(globalThis as unknown as { window: unknown }).window ??= globalThis;

// canvas の 2D の代わり (呼ばれた回数だけ数える)
function fakeCtx() {
  const n = { moveTo: 0, lineTo: 0, fillRect: 0 };
  const ctx: any = new Proxy({}, {
    get: (_t, k: string) => k in n ? (..._a: unknown[]) => { (n as any)[k]++; } : (k === 'canvas' ? { width: 150, height: 150 } : () => {}),
    set: () => true,
  });
  return { ctx: ctx as CanvasRenderingContext2D, n };
}

describe('R1 GeoJSON の Multi* の縮小画像 (要素が多くても投げない)', () => {
  const many = 200_000;
  test('MultiPoint 20 万点', () => {
    const pts = Array.from({ length: many }, (_, i) => [139 + (i % 1000) / 1000, 35 + Math.floor(i / 1000) / 1000]);
    const { ctx, n } = fakeCtx();
    expect(drawFeatures(ctx, 150, [{ geometry: { type: 'MultiPoint', coordinates: pts } }])).toBe(true);
    expect(n.fillRect).toBe(50_000);   // 点の印は先頭の 5 万点まで (今までどおり)
  });
  test('MultiLineString・MultiPolygon 20 万個', () => {
    const lines = Array.from({ length: many }, (_, i) => [[139, 35 + i * 1e-6], [139.001, 35 + i * 1e-6]]);
    const polys = Array.from({ length: many }, (_, i) => [[[139, 35 + i * 1e-6], [139.001, 35 + i * 1e-6], [139.001, 35.001 + i * 1e-6], [139, 35 + i * 1e-6]]]);
    const { ctx } = fakeCtx();
    expect(drawFeatures(ctx, 150, [{ geometry: { type: 'MultiLineString', coordinates: lines } }, { geometry: { type: 'MultiPolygon', coordinates: polys } }])).toBe(true);
  });
});

describe('R2 文書のプロパティの日時 (propDate)', () => {
  test('日付だけは PC の時刻の 0 時', () => {
    const d = propDate('2026-12-11')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 11, 0, 0]);
  });
  test('時刻つきは今までどおり (Z は UTC、時差の無いものは PC の時刻、9 桁の小数も)', () => {
    expect(propDate('2026-12-11T10:20:30Z')!.getTime()).toBe(Date.UTC(2026, 11, 11, 10, 20, 30));
    expect(propDate('2026-12-11T10:20:30')!.getTime()).toBe(new Date(2026, 11, 11, 10, 20, 30).getTime());
    expect(propDate('2026-12-11T10:20:30.123456789+09:00')!.getTime()).toBe(Date.UTC(2026, 11, 11, 1, 20, 30, 123));
  });
  test('無い日・読めない値は undefined', () => {
    for (const v of ['2026-02-30', '2026-02-30T10:00:00Z', '2026-13-01', '2026-00-10', 'あいう', '', null, undefined]) expect(propDate(v)).toBeUndefined();
    expect(propDate('2024-02-29')!.getDate()).toBe(29);   // 閏年
  });
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
  test('Word・Excel・PowerPoint の core.xml', async () => {
    // happy-dom の DOMParser は名前空間の付いた要素を getElementsByTagNameNS('*', …) で引けないので、引く所だけの代わりを渡す
    const vals: Record<string, string> = { created: '2026-12-11', modified: '2026-02-30T01:00:00Z' };
    const core = { getElementsByTagNameNS: (_ns: string, n: string) => vals[n] ? [{ textContent: vals[n] }] : [] } as unknown as Document;
    const p = await readOoxmlProps({ xml: async (n: string) => n === 'docProps/core.xml' ? core : null });
    expect([p.created!.getFullYear(), p.created!.getMonth(), p.created!.getDate(), p.created!.getHours()]).toEqual([2026, 11, 11, 0]);
    expect(p.modified).toBeUndefined();
  });
  test('XML スプレッドシート 2003', () => {
    const { props } = readSpreadsheetMl('<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<DocumentProperties xmlns="urn:schemas-microsoft-com:office:office"><Created>2026-12-11</Created><LastSaved>2026-12-11T05:06:07Z</LastSaved></DocumentProperties>' +
      '<Worksheet ss:Name="S"><Table/></Worksheet></Workbook>');
    expect([props.created!.getMonth(), props.created!.getDate(), props.created!.getHours()]).toEqual([11, 11, 0]);
    expect(props.modified!.getTime()).toBe(Date.UTC(2026, 11, 11, 5, 6, 7));
  });
  test('ODS (0.2261 の読み方のまま)', () => {
    const p = readOdfMeta(xml('<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      '<office:meta><meta:creation-date>2026-12-11</meta:creation-date><dc:date>2026-12-11T10:20:30</dc:date></office:meta></office:document-meta>'));
    expect([p.created!.getDate(), p.created!.getHours()]).toEqual([11, 0]);
    expect(p.modified!.getTime()).toBe(new Date(2026, 11, 11, 10, 20, 30).getTime());
  });
});

describe('R3 画素数の上限を超える TGA は「大きすぎる画像」', () => {
  const tga = (w: number, h: number) => { const b = new Uint8Array(18 + 16); b[2] = 2; b[12] = w & 255; b[13] = w >> 8; b[14] = h & 255; b[15] = h >> 8; b[16] = 24; return b; };
  test('tgaPixels', () => {
    expect(tgaPixels(tga(640, 480))).toBe(640 * 480);
    expect(tgaPixels(new Uint8Array(10))).toBe(0);
  });
  test('loadMeshTextures', async () => {
    const big = tga(65535, 65535);
    expect(tgaPixels(big)).toBeGreaterThan(MESH_TEXTURE_PIXELS);
    const sink = { maxTextureSize: 8192, setTexture: () => { throw new Error('貼らない'); } };
    const rep = await loadMeshTextures([{ name: 'big.tga', bytes: big } as any], sink as any, null, () => true);
    expect(rep.tooBig).toEqual(['big.tga']);
    expect(rep.unreadable).toEqual([]);
    expect(textureNotes(rep).join()).toMatch(/大きすぎる画像は貼っていません \(big\.tga\)/);
  });
});

describe('RF1 keepOwnKeys', () => {
  test('Enter・Space だけを外へ渡さない', () => {
    const outer = document.createElement('div'), b = document.createElement('button');
    outer.appendChild(b); document.body.appendChild(outer);
    keepOwnKeys(b);
    const got: string[] = [];
    outer.addEventListener('keydown', e => got.push((e as KeyboardEvent).key));
    for (const key of ['Enter', ' ', 'ArrowRight', 'a']) b.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    expect(got).toEqual(['ArrowRight', 'a']);
    outer.remove();
  });
});

describe('RF2 木の開け閉めと属性の表 (IfcView・StepView が分け合う)', () => {
  const row = (kids: boolean) => {
    const n = document.createElement('div');
    if (kids) n.setAttribute('aria-expanded', 'false');
    n.innerHTML = '<div class="ifc-h"><span class="ifc-tg">▸</span>名前</div>';
    return n;
  };
  test('開くと子の箱を 1 回だけ作り、閉じると隠す', () => {
    const rows = new Map([[1, row(true)], [2, row(false)]]);
    let filled = 0;
    const fill = (box: HTMLElement) => { filled++; box.textContent = '子'; };
    treeSetOpen(rows, 1, true, fill);
    const n = rows.get(1)!;
    expect(n.getAttribute('aria-expanded')).toBe('true');
    expect(n.querySelector('.ifc-tg')!.textContent).toBe('▾');
    const box = n.querySelector(':scope > .ifc-k') as HTMLElement;
    expect(box.getAttribute('role')).toBe('group');
    expect(box.hidden).toBe(false);
    treeSetOpen(rows, 1, false, fill);
    expect(box.hidden).toBe(true);
    expect(n.querySelector('.ifc-tg')!.textContent).toBe('▸');
    treeSetOpen(rows, 1, true, fill);
    expect(filled).toBe(1);
    treeSetOpen(rows, 2, true, fill);   // 子の無い行は何もしない
    treeSetOpen(rows, 9, true, fill);   // 無い行も
    expect(rows.get(2)!.hasAttribute('aria-expanded')).toBe(false);
    expect(filled).toBe(1);
  });
  test('属性の表 (単位・注)', () => {
    const t = propTable([{ name: '高さ', value: '3.5', unit: 'm', note: '注の文' }, { name: '名前', value: '壁' }]);
    expect(t.className).toBe('ifc-t');
    const tds = t.querySelectorAll('td'), ths = t.querySelectorAll('th');
    expect([...ths].map(x => [x.textContent, (x as HTMLTableCellElement).scope])).toEqual([['高さ', 'row'], ['名前', 'row']]);
    expect([...tds].map(x => [x.textContent, x.getAttribute('title')])).toEqual([['3.5 m', '注の文'], ['壁', null]]);
  });
});
