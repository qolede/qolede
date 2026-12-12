// @vitest-environment happy-dom
// 【追加 0.2181】46 回目のコード全体レビュー (速さが主眼) で直した所の試験。直した前後で結果が同じであることを、前の書き方と比べて確かめる
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadColor, CadLine, CadPolyline, DxfReader, EntityProperties, JwwReader, P21Reader, Point2D, SfcReader, TransferPack, TransferShare } from '../../src/cad-engine/index';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { DataRead, Xml } from '../../src/app/formats/data/data-read';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
/** 本体で作り直した図面の中身 (形・属性・並び) を比べられる形に (−0・NaN も見分ける) */
const shape = (doc: any) => JSON.stringify([doc.entities(), doc._blocks, doc._paperLayouts].map(x => x), (k, v) =>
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
describe('R1 Worker から渡す線・ポリラインを数の並びにまとめる (TransferPack)', () => {
  const dxfText = () => {
    const L = ['0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '2', 'B1', '8', '0', '10', '0', '20', '0', '70', '0'];
    for (let i = 0; i < 5; i++) L.push('0', 'LINE', '5', (900 + i).toString(16), '8', 'BL', '10', String(i), '20', '0', '11', String(i), '21', '1');
    L.push('0', 'ENDBLK', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
    for (let i = 0; i < 40; i++) L.push('0', 'LINE', '5', (100 + i).toString(16), '8', 'L' + (i % 3), '62', String(1 + (i % 2)), '10', String(i * 0.1), '20', '-0', '11', String(i + 1e-9), '21', '2');
    for (let i = 0; i < 6; i++) {
      L.push('0', 'LWPOLYLINE', '5', (300 + i).toString(16), '8', 'P', '90', '3', '70', String(i % 2));
      L.push('10', '0', '20', String(i), '42', i % 3 ? '0.5' : '0', '10', '5', '20', String(i), '10', '5', '20', String(i + 3));
    }
    L.push('0', 'INSERT', '5', '400', '8', '0', '2', 'B1', '10', '10', '20', '10');
    L.push('0', 'CIRCLE', '5', '401', '8', '0', '10', '1', '20', '1', '40', '2');
    L.push('0', 'ENDSEC', '0', 'EOF');
    return L.join('\n');
  };
  test('DXF: 線・ポリライン・ブロックの中の線が、まとめても本体で同じ図形・属性・ハンドル・並びになる', async () => {
    const t = dxfText();
    const docs = [await DxfReader.parse(enc(t), 'a.dxf'), await DxfReader.parse(enc(t), 'a.dxf')];
    const { n, ra, rb, b } = both(() => docs.shift());
    expect(n).toBe(40 + 6 + 5 + 1);   // 【変更 0.3421】円 (CIRCLE) もまとめる
    expect(b._shapePack.props.length).toBeLessThan(10);   // ハンドルを除いた値が同じ属性は 1 つ
    expect(shape(rb)).toBe(shape(ra));
    expect(rb!.entities().length).toBe(ra!.entities().length);
    const e0: any = rb!.entities()[0], e3: any = rb!.entities()[3];
    expect(e0).toBeInstanceOf(CadLine);
    expect(e0.properties().handle).toBe('64');
    expect(e0.properties()).not.toBe(e3.properties());   // 属性は図形ごとに別 (1 つを書き換えても、ほかに及ばない)
    expect(rb!.entities().some((e: any) => e instanceof CadPolyline && e.closed())).toBe(true);
  });
  test('SXF・JWW・P21 の見本 (tests/fixtures) でも同じ', async () => {
    const list: [string, any][] = [['tests/fixtures/min.sfc', SfcReader]];
    for (const f of ['title.sfc', 'raster.sfc']) list.push(['tests/fixtures/fmt/' + f, SfcReader]);
    for (const f of ['crisp.p21', 'title.p21', 'raster.p21']) list.push(['tests/fixtures/fmt/' + f, P21Reader]);
    const jw = 'tests/fixtures/cgts/jww';   // 取ってこられたときだけある見本
    if (fs.existsSync(jw)) for (const f of fs.readdirSync(jw).filter(f => /^(golden|sample).*\.jww$/i.test(f))) list.push([jw + '/' + f, JwwReader]);
    let packed = 0;
    for (const [f, R] of list) {
      if (!fs.existsSync(f)) continue;
      const buf = fs.readFileSync(f);
      const ab = () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const docs = [await R.parse(ab(), f), await R.parse(ab(), f)];
      const { n, ra, rb } = both(() => docs.shift());
      packed += n;
      expect(shape(rb), f).toBe(shape(ra));
    }
    expect(packed).toBeGreaterThan(0);
  });
  test('本体で作り直すと形が変わる図形 (点に z・頂点が点そのもの・閉じが真偽でない・ふくらみが null) はまとめない', () => {
    const p = () => ({ handle: 'A', layerName: '0', color: { aciIndex: 7, r: 0, g: 0, b: 0 }, lineTypeName: '', lineWeightMm: -1 });
    const make = () => ({
      _entities: [
        { _props: p(), startPt: { x: 1, y: 2, z: 3 }, endPt: { x: 4, y: 5 } },
        { _props: p(), startPt: { x: 1, y: 2 }, endPt: { x: 4, y: 5 }, extra: 1 },
        { _props: p(), verticesArr: [{ x: 1, y: 2 }], closedFlag: false },
        { _props: p(), verticesArr: [{ point: { x: 1, y: 2 }, bulge: 0 }], closedFlag: 0 },
        { _props: p(), verticesArr: [{ point: { x: 1, y: 2 }, bulge: null }], closedFlag: true },
        { _props: p(), startPt: { x: '1', y: 2 }, endPt: { x: 4, y: 5 } },
      ],
    });
    expect(TransferPack.apply(make())).toBe(0);
  });
  test('ふくらみの無い頂点・−0・NaN・とても大きな数も同じ', () => {
    const p = (h: string) => ({ handle: h, layerName: 'L', color: { aciIndex: 1, r: 255, g: 0, b: 0 }, lineTypeName: 'DASHED', lineWeightMm: 0.25, ltScale: 2 });
    const make = () => ({
      _layers: {},
      _entities: [
        { _props: p('1'), startPt: { x: -0, y: NaN }, endPt: { x: 1e308, y: -1e-308 } },
        { _props: p('2'), verticesArr: [{ point: { x: 0, y: 0 } }, { point: { x: 1, y: -0 }, bulge: -0.25 }], closedFlag: true },
        { _props: p('3'), verticesArr: [], closedFlag: false },
        { _props: { ...p('4'), fixAt: { x: 1, y: 1 } }, startPt: { x: 0, y: 0 }, endPt: { x: 1, y: 1 } },
      ],
      _blocks: { B: { _name: 'B', basePt: { x: 0, y: 0 }, entitiesArr: [{ _props: p(''), startPt: { x: 2, y: 2 }, endPt: { x: 3, y: 3 } }] } },
    });
    const { n, ra, rb } = both(make);
    expect(n).toBe(5);
    expect(shape(rb)).toBe(shape(ra));
    const v = (rb!.entities()[1] as any).vertices();
    expect(v[0].bulge).toBe(0);
    expect(Object.is(v[1].point.y, -0)).toBe(true);
    expect((rb!.entities()[3] as any).properties().fixAt).toBeInstanceOf(Point2D);
  });
  test('番号が並びの外 (壊れた受け取り) は図形を作らずに外す (止まらない)', () => {
    const doc: any = { _entities: [{ _props: { handle: '1', layerName: '0', color: null }, startPt: { x: 0, y: 0 }, endPt: { x: 1, y: 1 } }] };
    TransferPack.apply(doc);
    doc._entities.push(7, -9);
    const r = rehydrateCadDocument(structuredClone(doc))!;
    expect(r.entities().length).toBe(1);
  });
  test('同じ並びが 2 か所から指されていても 1 回だけまとめる', () => {
    const arr = [{ _props: { handle: '1', layerName: '0' }, startPt: { x: 0, y: 0 }, endPt: { x: 1, y: 1 } }];
    const doc: any = { _entities: arr, _blocks: { A: { _name: 'A', entitiesArr: arr } } };
    expect(TransferPack.apply(doc)).toBe(1);
    expect(doc._shapePack.lxy.length).toBe(4);
  });
  test('CadColor・EntityProperties の作りは今までどおり (色は値、属性は図形ごと)', () => {
    const c = CadColor.of({ aciIndex: 3, r: 0, g: 255, b: 0 });
    expect(EntityProperties.of('0', c, '', -1).color).toBe(c);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4 XML の子・葉の文字 (Xml.kids・leafText) を兄弟でたどる', () => {
  // 0.2161 までの書き方 (参照)
  const kidsOld = (n: Node) => { const out: Node[] = []; for (const c of Array.from(n.childNodes)) { if (c.nodeType === 3 && !(c.nodeValue || '').trim()) continue; out.push(c); } return out; };
  const leafOld = (n: Node) => { if (n.nodeType !== 1) return null; const k = kidsOld(n); if (!k.length) return ''; if (k.length === 1 && (k[0].nodeType === 3 || k[0].nodeType === 4)) return (k[0].nodeValue || '').trim(); return null; };
  test('空白の文字は trim と同じ文字 (全角空白・NBSP・BOM・改行の仲間) を空白と見る', () => {
    const ws = ' \t\n\v\f\r                 　﻿';
    for (const ch of ws) expect(/\S/.test(ch), ch.codePointAt(0)!.toString(16)).toBe(!!ch.trim());
    for (const ch of '\u0085᠎​‌‍⁠a字') expect(/\S/.test(ch), ch.codePointAt(0)!.toString(16)).toBe(!!ch.trim());
  });
  test('乱数の XML で前と同じ子・葉の文字', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const bits = [' ', '　', '\n ', 'x', '<a/>', '<b>t</b>', '<!--c-->', '<![CDATA[ d ]]>', '<?pi z?>', '<c> </c>', '<d> </d>'];
    for (let k = 0; k < 300; k++) {
      let s = '<r>';
      for (let i = rnd(6); i > 0; i--) s += bits[rnd(bits.length)];
      s += '</r>';
      const doc = new DOMParser().parseFromString(s, 'application/xml');
      const all = [doc as Node, ...Array.from(doc.getElementsByTagName('*'))];
      for (const n of all) {
        expect(Xml.kids(n).map(x => x.nodeType + ':' + x.nodeValue), s).toEqual(kidsOld(n).map(x => x.nodeType + ':' + x.nodeValue));
        expect(Xml.leafText(n), s).toBe(leafOld(n));
      }
    }
    expect(typeof DataRead.isBranch).toBe('function');
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('F1 フォルダの読み込みの中止: 開きかけのファイルが終わってから中止を伝える (0.2161 の同時に開く直しの続き)', () => {
  test('中止の例外が届いた後には、ファイルを読み終えない', async () => {
    (globalThis as unknown as { window: unknown }).window = globalThis;
    if (!document.getElementById('loading-status')) { const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el); }
    const F = await import('../../src/app/delivery/folder-scan');
    let done = 0, started = 0;
    const file = (name: string) => ({ kind: 'file', name, getFile: async () => { started++; await new Promise(r => setTimeout(r, 20)); done++; return new File(['x'], name); } });
    const kids = Array.from({ length: 200 }, (_, i) => file('f' + i));
    const root = { kind: 'directory', name: 'ROOT', async *values() { for (const k of kids) yield k; } };
    F.ScanProgress.start();
    F.LoadCancel.begin();
    setTimeout(() => F.LoadCancel.request(), 50);
    let err: unknown = null;
    try { await F.getFilesFromDirectoryHandle(root, 'ROOT/'); } catch (e) { err = e; }
    F.LoadCancel.end();
    expect(err).toBeInstanceOf(F.LoadCancelled);
    const atThrow = done;
    expect(atThrow).toBe(started);   // 開き始めた分は全部終わっている
    await new Promise(r => setTimeout(r, 60));
    expect(done).toBe(atThrow);   // 中止の後に読み終わるものは無い
    expect(started).toBeLessThan(200);
  });
});
