// @vitest-environment happy-dom
// 【追加 0.3421】49 回目のコード全体レビュー (速さの残り) で直した所の試験。直した前後で結果が同じであることを、前の書き方と比べて確かめる
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadArc, CadCircle, CadHatch, CadPoint, CadSolid, DxfReader, TransferPack, TransferShare } from '../../src/cad-engine/index';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';
import { unhashNames } from '../../src/app/formats/pdf/pdf-facts-scan';   // 【変更 0.3571】pdf-facts-scan へ移した
import { SvgParse } from '../../src/app/formats/image/svgz';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const shape = (doc: any) => JSON.stringify([doc.entities(), doc._blocks, doc._paperLayouts], (k, v) =>
  typeof v === 'number' ? (Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v) : v && typeof v === 'object' && !Array.isArray(v) && v.constructor && v.constructor !== Object ? { cls: v.constructor.name, ...v } : v);
/** Worker の中と同じ順 (TransferShare → TransferPack → 移して写す) で渡したものと、まとめずに写したものを本体で作り直す */
const both = (make: () => any) => {
  const a = make(), b = make();
  TransferShare.apply(a); TransferShare.apply(b);
  const n = TransferPack.apply(b);
  const ra = rehydrateCadDocument(structuredClone(a)), rb = rehydrateCadDocument(structuredClone(b, { transfer: TransferPack.transferList(b) }));
  return { n, ra, rb, b };
};

// ---------------------------------------------------------------------------------------------------------------
describe('R1 円・円弧・ソリッド・点・ハッチングも数の並びにまとめる (TransferPack)', () => {
  const dxf = () => {
    const L = ['0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '2', 'B1', '8', '0', '10', '0', '20', '0', '70', '0'];
    L.push('0', 'CIRCLE', '5', 'A00', '8', 'BL', '10', '1', '20', '1', '40', '0.5');
    L.push('0', 'ENDBLK', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
    for (let i = 0; i < 8; i++) L.push('0', 'CIRCLE', '5', (100 + i).toString(16), '8', 'C', '62', String(1 + (i % 3)), '10', String(i), '20', '-0', '40', String(1 + i / 3));
    for (let i = 0; i < 8; i++) L.push('0', 'ARC', '5', (200 + i).toString(16), '8', 'A', '10', String(i), '20', '2', '40', '3', '50', String(i * 40), '51', String(350 - i * 7));
    for (let i = 0; i < 4; i++) L.push('0', 'SOLID', '5', (300 + i).toString(16), '8', 'S', '10', '0', '20', '0', '11', '1', '21', '0', '12', '0', '22', '1', ...(i % 2 ? ['13', '1', '23', String(1 + i)] : []));
    for (let i = 0; i < 5; i++) L.push('0', 'POINT', '5', (400 + i).toString(16), '8', 'P', '10', String(i * 1.5), '20', String(-i));
    for (let i = 0; i < 3; i++) {
      L.push('0', 'HATCH', '5', (500 + i).toString(16), '8', 'H', '10', '0', '20', '0', '30', '0', '2', i ? 'ANSI31' : 'SOLID', '70', i ? '0' : '1', '71', '0', '91', '2');
      for (const o of [0, 10]) L.push('92', '1', '93', '4', '72', '1', '10', String(o), '20', '0', '11', String(o + 5), '21', '0', '72', '1', '10', String(o + 5), '20', '0', '11', String(o + 5), '21', '5', '72', '1', '10', String(o + 5), '20', '5', '11', String(o), '21', '5', '72', '1', '10', String(o), '20', '5', '11', String(o), '21', '0', '97', '0');
      L.push('75', '0', '76', '1', ...(i ? ['52', '45', '41', '2', '77', '0', '78', '0'] : ['98', '0']));
    }
    L.push('0', 'LINE', '5', '600', '8', '0', '10', '0', '20', '0', '11', '1', '21', '1');
    L.push('0', 'ELLIPSE', '5', '601', '8', '0', '10', '0', '20', '0', '11', '2', '21', '0', '40', '0.5', '41', '0', '42', '6.283185307179586');
    L.push('0', 'INSERT', '5', '602', '8', '0', '2', 'B1', '10', '5', '20', '5');
    L.push('0', 'ENDSEC', '0', 'EOF');
    return L.join('\n');
  };
  test('DXF: まとめても本体で同じ図形・属性・ハンドル・並びになる (ブロックの中も)', async () => {
    const t = dxf();
    const docs = [await DxfReader.parse(enc(t), 'a.dxf'), await DxfReader.parse(enc(t), 'a.dxf')];
    const { n, ra, rb } = both(() => docs.shift());
    const c: any = await DxfReader.parse(enc(t), 'a.dxf');
    TransferPack.apply(c);   // 移す前の数の並び (移すと元の並びは空になる)
    expect(n).toBeGreaterThanOrEqual(8 + 8 + 4 + 5 + 1 + 1);   // 円・円弧・ソリッド・点・線・ブロックの円 (ハッチングは読み方しだいで加わる)
    expect(c._shapePack.cv.length).toBe(9 * 3);
    expect(c._shapePack.av.length).toBe(8 * 5);
    expect(shape(rb)).toBe(shape(ra));
    const es: any[] = rb!.entities();
    expect(es.filter(e => e instanceof CadCircle).length).toBe(8);
    expect(es.filter(e => e instanceof CadArc).length).toBe(8);
    expect(es.filter(e => e instanceof CadSolid).length).toBe(4);
    expect(es.filter(e => e instanceof CadPoint).length).toBe(5);
    expect(es.filter(e => e instanceof CadHatch).length).toBe(3);
    expect(es[0].properties().handle).toBe('64');
    expect(es[0].properties()).not.toBe(es[1].properties());   // 属性は図形ごとに別
  });
  test('ハッチング・円弧・ソリッドの値 (向き・塗り・−0・NaN・4 つ目の点) も同じ', () => {
    const p = (h: string) => ({ handle: h, layerName: 'L', color: { aciIndex: 1, r: 255, g: 0, b: 0 }, lineTypeName: '', lineWeightMm: -1 });
    const make = () => ({
      _layers: {},
      _entities: [
        { _props: p('1'), centerPt: { x: -0, y: NaN }, r: 1e308, sa: -0, ea: 360, isCw: true },
        { _props: p('2'), centerPt: { x: 1, y: 2 }, r: 0 },
        { _props: p('3'), p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, p3: { x: 0, y: 1 }, p4: { x: 0, y: 1 } },
        { _props: p('4'), pos: { x: -0, y: 3 } },
        { _props: p('5'), boundariesArr: [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], [], [{ x: 5, y: 5 }]], hType: 0, pattern: 'SOLID', ang: 0, scl: 1, opaque: true },
        { _props: p('6'), boundariesArr: [], hType: 1, pattern: '', ang: -0, scl: NaN },
      ],
      _blocks: {},
    });
    const { n, ra, rb } = both(make);
    expect(n).toBe(6);
    expect(shape(rb)).toBe(shape(ra));
    const e: any[] = rb!.entities();
    expect(e[0].isCw).toBe(true);
    expect(Object.is(e[0].sa, -0)).toBe(true);
    expect(e[4].opaque).toBe(true);
    expect(e[4].boundaries().map((l: any[]) => l.length)).toEqual([3, 0, 1]);
    expect(e[5].opaque).toBeUndefined();
  });
  test('本体で作り直すと形が変わるもの (持ち物が多い・型が違う・4 つ目の点が無い) はまとめない', () => {
    const p = () => ({ handle: 'A', layerName: '0' });
    const make = () => ({
      _entities: [
        { _props: p(), centerPt: { x: 1, y: 2, z: 0 }, r: 1 },
        { _props: p(), centerPt: { x: 1, y: 2 }, r: '1' },
        { _props: p(), centerPt: { x: 1, y: 2 }, r: 1, sa: 0, ea: 90 },   // 向き (isCw) が無い
        { _props: p(), centerPt: { x: 1, y: 2 }, r: 1, sa: 0, ea: 90, isCw: 0 },
        { _props: p(), p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, p3: { x: 0, y: 1 }, p4: null },
        { _props: p(), pos: { x: 0, y: 0 }, extra: 1 },
        { _props: p(), boundariesArr: [[{ x: 0, y: 0 }]], hType: 0, pattern: 'SOLID', ang: 0, scl: 1, patLines: [] },
        { _props: p(), boundariesArr: [[{ x: 0, y: 0 }]], hType: 0, pattern: 'SOLID', ang: 0, scl: 1, opaque: 1 },
        { _props: p(), boundariesArr: [{ x: 0, y: 0 }], hType: 0, pattern: 'SOLID', ang: 0, scl: 1 },
        { _props: p(), centerPt: { x: 0, y: 0 }, majorEnd: { x: 1, y: 0 }, ratioVal: 0.5, sp: 0, ep: 1 },
      ],
    });
    const d = make();
    expect(TransferPack.apply(d)).toBe(0);
    expect(d._entities.every((e: unknown) => typeof e === 'object')).toBe(true);
  });
  test('番号の種類が無いもの・並びの外は図形を作らずに外す (止まらない)', () => {
    const doc: any = { _entities: [{ _props: { handle: '1', layerName: '0' }, centerPt: { x: 0, y: 0 }, r: 1 }] };
    TransferPack.apply(doc);
    doc._entities.push(7, 8 * 5 + 2, 1.5, -1, 8 * 3 + 6);
    const r = rehydrateCadDocument(structuredClone(doc))!;
    expect(r.entities().length).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R2 PDF の文字から事実を拾う所を速く (PdfFacts.scan)', () => {
  // 0.3411 までの書き方 (名前の # 書きを戻す式・動作ごとに 8 回探す)
  const oldHash = (s0: string) => s0.replace(/\/[^\s/<>[\](){}%]*#[^\s/<>[\](){}%]*/g, m => m.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
  const oldActs = (s: string) => {
    const out: string[] = [];
    for (const k of ['Launch', 'GoToR', 'GoToE', 'URI', 'SubmitForm', 'ImportData', 'JavaScript', 'RichMedia']) if (new RegExp('/S\\s*/' + k + (k === 'RichMedia' ? '' : '\\b')).test(s)) out.push(k);
    return out;
  };
  const pieces = ['/', '#', '5', '5', 'R', 'I', ' ', '\n', '<', '>', '(', ')', '[', ']', '%', '{', 'a', 'S', 'U', '#4', '#2F', '#5', '/S /URI', '/S/Launch', '/S /RichMediaX', '/S /JavaScriptx',
    '/S#20/URI', '/#53 /#55RI', '/S /GoToE', '/S /GoToR', '/S\t/SubmitForm', '/S /ImportData ', '/S /S /Launch', '/Type /Font', '/FontFile2', 'é', ' '];
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  test('# 書きを戻した文字が前の式と同じ (乱数の文字 3 万個)', () => {
    for (let t = 0; t < 30000; t++) {
      let s = '';
      const n = rnd(48);
      for (let i = 0; i < n; i++) s += pieces[rnd(pieces.length)];
      expect(unhashNames(s), JSON.stringify(s)).toBe(oldHash(s));
      expect(PdfFacts.scan(s, true).external, JSON.stringify(s)).toEqual(oldActs(oldHash(s)).concat(
        !oldActs(oldHash(s)).includes('JavaScript') && /\/JS\s*(?:\(|<|\d+\s+\d+\s+R\b)|\/JavaScript\s*(?:<<|\d+\s+\d+\s+R\b)/.test(oldHash(s)) ? ['JavaScript'] : [],
        !oldActs(oldHash(s)).includes('RichMedia') && /\/Subtype\s*\/RichMedia\b/.test(oldHash(s)) ? ['RichMedia'] : []));
    }
  });
  test('# の無い文字はそのまま返す (同じ文字)', () => {
    const s = '%PDF-1.7\n/Type /Font /FontFile2 5 0 R';
    expect(unhashNames(s)).toBe(s);
    expect(PdfFacts.scan(s, true)).toMatchObject({ version: '1.7', fonts: 1, fontFiles: 1, external: [] });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R3 SVG の解析をレイヤの欄と信憑性確認で分け合う (SvgParse)', () => {
  const text = '<svg xmlns="http://www.w3.org/2000/svg"><g id="a" style="display:none"><rect width="1" height="1"/></g></svg>';
  test('同じファイル・同じ文字なら、解析した文書の写しを返す (書き換えても次に渡すものに及ばない)', () => {
    SvgParse.clear();
    const f = new Blob([text]);
    const d1 = SvgParse.parse(f, text);
    d1.querySelector('#a')!.setAttribute('style', 'display:inline');
    const d2 = SvgParse.parse(f, text);
    expect(d2).not.toBe(d1);
    expect(d2.querySelector('#a')!.getAttribute('style')).toBe('display:none');
    const d3 = SvgParse.parse(f, text);
    expect(new XMLSerializer().serializeToString(d3)).toBe(new XMLSerializer().serializeToString(new DOMParser().parseFromString(text, 'image/svg+xml')));
  });
  test('別のファイル・別の文字 (読んだ文字コードが違うなど)・ファイル無しは解析し直す', () => {
    SvgParse.clear();
    const f = new Blob([text]);
    SvgParse.parse(f, text);
    expect(SvgParse.last!.file).toBe(f);
    SvgParse.parse(new Blob([text]), text);
    expect(SvgParse.last!.file).not.toBe(f);
    const g = SvgParse.last!.file;
    const other = text.replace('rect', 'circle').replace('rect', 'circle');
    expect(SvgParse.parse(g, other).getElementsByTagName('circle').length).toBe(1);
    SvgParse.parse(null, text);
    expect(SvgParse.last!.text).toBe(other);   // ファイル無しは控えない
    SvgParse.clear();
    expect(SvgParse.last).toBeNull();
  });
  test('レイヤの欄・信憑性確認・成果品の開き直しが SvgParse を通る', () => {
    expect(fs.readFileSync('src/app/formats/image/svg-layers.ts', 'utf8')).toMatch(/SvgParse\.parse\(file, text\)/);
    expect(fs.readFileSync('src/app/delivery/photo-auth.ts', 'utf8')).toMatch(/SvgParse\.parse\(file, text\)/);
    expect(fs.readFileSync('src/app/shell/dataset-reset.ts', 'utf8')).toMatch(/SvgParse\.clear\(\)/);
  });
});
