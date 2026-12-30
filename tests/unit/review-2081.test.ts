// @vitest-environment happy-dom
// 【追加 0.2081】41 回目のコード全体レビュー (速さが主眼) で直した所の試験。直した前後で結果が同じであることを、前の書き方を写した参照と比べて確かめる
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CadArc, CadCircle, CadColor, CadLine, CadPolyline, CadText, DxfReader, EntityProperties, Point2D, SfcReader, SxfCheck, TransferShare } from '../../src/cad-engine/index';
import type { CadEntity } from '../../src/cad-engine/index';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { photoPlan } from '../../src/common/delivery/photo-check';
import { CAD_FIRST_SLICE_ENTS, CAD_PROGRESSIVE_MS, CAD_THUMB_AHEAD_BYTES, CAD_THUMB_PARALLEL } from '../../src/common/limits';

// 図面の一覧の縮小画像の読み取り (Worker) は、数を数える偽物に替える
const parseLog = vi.hoisted(() => ({ inflight: 0, max: 0, names: [] as string[], delay: 30 }));
vi.mock('../../src/app/formats/cad/cad-worker-pool', async (orig) => {
  const m: any = await orig();
  return { ...m, parseCadInWorker: vi.fn(async (file: File) => {
    parseLog.inflight++; parseLog.max = Math.max(parseLog.max, parseLog.inflight); parseLog.names.push(file.name);
    await new Promise(r => setTimeout(r, parseLog.delay));
    parseLog.inflight--;
    throw new Error('試験の偽物');   // 描かずに絵の印にする (数えるのが目的)
  }) };
});
import { AppState } from '../../src/app/base/app-state';
import { CadThumbAhead, processThumbQueue } from '../../src/app/shell/thumbnails';

(globalThis as unknown as { window: unknown }).window = globalThis;
const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

// ---------------------------------------------------------------------------------------------------------------
describe('R2 Worker から渡す前に、同じ値の色・属性を 1 つにする (TransferShare)', () => {
  const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
  const HEAD = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-12-11T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
  const sfcText = () => {
    let b = F(1, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(2, "layer_feature(\\'D-STR\\','1')") + F(3, "layer_feature(\\'D-BMK\\','1')");
    let n = 10;
    for (let i = 0; i < 60; i++) b += F(n++, `line_feature('${1 + (i % 2)}','${1 + (i % 3)}','1','${1 + (i % 2)}','${i}','0','${i + 5}','7')`);
    for (let i = 0; i < 10; i++) b += F(n++, `circle_feature('1','2','1','1','${i}','${i}','3')`);
    for (let i = 0; i < 10; i++) b += F(n++, `text_string_feature('2','4','1',\\'字${i}\\','${i}','${i}','3.5','3','0','0','0','1','1')`);
    return HEAD + b + 'ENDSEC;\nEND-ISO-10303-21;\n';
  };
  const dxfText = () => {
    const L = ['0', 'SECTION', '2', 'ENTITIES'];
    for (let i = 0; i < 40; i++) L.push('0', 'LINE', '5', (100 + i).toString(16), '8', 'L' + (i % 3), '62', String(1 + (i % 2)), '10', String(i), '20', '0', '11', String(i + 1), '21', '2');
    L.push('0', 'ENDSEC', '0', 'EOF');
    return L.join('\n');
  };
  /** 本体で作り直した図面の中身 (形と属性) を比べられる形に */
  const shape = (doc: any) => JSON.stringify(doc.entities().map((e: any) => [e.constructor.name, { ...e, _props: { ...e._props, color: { ...e._props.color } } }]));
  test('SXF: 属性 (ハンドルの空のもの) と色が 1 つにまとまり、本体で作り直した図面は前と同じ', async () => {
    const a: any = await SfcReader.parse(enc(sfcText()), 'a.sfc'), b: any = await SfcReader.parse(enc(sfcText()), 'a.sfc');
    const n = TransferShare.apply(b);
    expect(n.props).toBeGreaterThan(50);
    const es = b._entities;
    expect(es[0]._props).toBe(es[6]._props);   // 同じレイヤ・色・線種・線幅 (6 本ごと)
    expect(es[0]._props).not.toBe(es[1]._props);
    const ra = rehydrateCadDocument(structuredClone(a)), rb = rehydrateCadDocument(structuredClone(b));
    expect(shape(rb)).toBe(shape(ra));
    // 本体では図形ごとに別の属性 (1 つを書き換えても、ほかに及ばない)
    const e0: any = rb!.entities()[0], e6: any = rb!.entities()[6];
    expect(e0.properties()).not.toBe(e6.properties());
    e0.properties().color = CadColor.of('#0000FF');
    expect(e6.properties().color.b).not.toBe(255);
  });
  test('DXF: ハンドルの付いた属性はまとめず、色だけまとめる。作り直した図面は前と同じ', async () => {
    const a: any = await DxfReader.parse(enc(dxfText()), 'a.dxf'), b: any = await DxfReader.parse(enc(dxfText()), 'a.dxf');
    const n = TransferShare.apply(b);
    expect(n.props).toBe(0);
    expect(n.colors).toBeGreaterThan(30);
    const es = b._entities;
    expect(es[0]._props).not.toBe(es[2]._props);
    expect(es[0]._props.color).toBe(es[2]._props.color);
    expect(shape(rehydrateCadDocument(structuredClone(b)))).toBe(shape(rehydrateCadDocument(structuredClone(a))));
  });
  test('入れ物 (点など) を持つ属性・ほかの値を持つ色はまとめない', () => {
    const p1: any = EntityProperties.of('A', CadColor.of('#FF0000'), '', -1), p2: any = EntityProperties.of('A', CadColor.of('#FF0000'), '', -1);
    p1.fixAt = new Point2D(1, 2); p2.fixAt = new Point2D(1, 2);
    const c3: any = CadColor.of('#00FF00'), c4: any = CadColor.of('#00FF00');
    c3.extra = 1; c4.extra = 1;
    const p3 = EntityProperties.of('B', c3, '', -1), p4 = EntityProperties.of('B', c4, '', -1);
    const doc: any = { _entities: [new CadLine(new Point2D(0, 0), new Point2D(1, 1), p1), new CadLine(new Point2D(0, 0), new Point2D(1, 1), p2),
      new CadLine(new Point2D(0, 0), new Point2D(1, 1), p3), new CadLine(new Point2D(0, 0), new Point2D(1, 1), p4)] };
    TransferShare.apply(doc);
    expect(doc._entities[0]._props).not.toBe(doc._entities[1]._props);
    expect(doc._entities[0]._props.color).toBe(doc._entities[1]._props.color);   // 色は同じ値なので 1 つ
    expect(doc._entities[2]._props.color).not.toBe(doc._entities[3]._props.color);
    expect(doc._entities[2]._props).not.toBe(doc._entities[3]._props);
  });
  test('ブロックと用紙の図形の並びもまとめる。おかしな入れ物でも止まらない', () => {
    const mk = () => new CadLine(new Point2D(0, 0), new Point2D(1, 1), EntityProperties.of('A', CadColor.of('#123456'), '', -1));
    const doc: any = { _entities: [mk(), null, 3, { _props: null }], _blocks: { X: { entitiesArr: [mk(), mk()] }, Y: null }, _paperLayouts: [{ entitiesArr: [mk()] }, null] };
    expect(() => TransferShare.apply(doc)).not.toThrow();
    expect(doc._blocks.X.entitiesArr[0]._props).toBe(doc._entities[0]._props);
    expect(doc._paperLayouts[0].entitiesArr[0]._props).toBe(doc._entities[0]._props);
    expect(TransferShare.apply(null)).toEqual({ colors: 0, props: 0 });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R3 SXF の図面確認 (用紙に並べた後) の鍵の作り方を替えても、結果は前と同じ', () => {
  // 0.2030 までの afterLayout の数え方を写したもの (0.14381 で、文字の重なりと、続いている短い線分だけを数える形にした)
  const EXCLUDED = /^(SUV|[SDCM]-SUV(-.*)?|C-ORD(-.*)?)$/i;   // sxf-check と同じ
  function ref(ents: CadEntity[], sheetW: number, sheetH: number) {
    let outside = 0, small = 0, big = 0, dup = 0;
    const stubs: string[][] = [];
    const seen = new Set<string>();
    const r6 = (v: number) => Math.round(v * 1e4) / 1e4;
    for (const e of ents) {
      const p: any = e.properties();
      if (EXCLUDED.test(p.layerName || '')) continue;
      if (sheetW > 0 && sheetH > 0) { const b: any = (e as any).bounds(); if (b && isFinite(b.minX) && (b.minX < -0.5 || b.minY < -0.5 || b.maxX > sheetW + 0.5 || b.maxY > sheetH + 0.5)) outside++; }
      if (e instanceof CadText && !e.isVert) { if (e.h < 0.6 - 0.01) small++; else if (e.h > 20 + 0.01) big++; }
      let key = e instanceof CadText ? 'T' + [e.h, e.pos.x, e.pos.y, e.rot].map(r6).join(',') + ',' + e.txt : '';
      const a = [p.layerName, p.color ? String(p.color.r) + ',' + p.color.g + ',' + p.color.b : '', p.lineTypeName, p.lineWeightMm].join('|');
      if (e instanceof CadLine) {
        if (Math.hypot(e.endPt.x - e.startPt.x, e.endPt.y - e.startPt.y) < 0.01) stubs.push([e.startPt, e.endPt].map(q => r6(q.x) + ',' + r6(q.y)));
        const [s, t] = [e.startPt, e.endPt].sort((m, n) => m.x - n.x || m.y - n.y);
        key = 'L' + [s.x, s.y, t.x, t.y].map(r6).join(',');
      } else if (e instanceof CadArc) key = 'A' + [e.centerPt.x, e.centerPt.y, e.r, e.sa, e.ea, e.isCw ? 1 : 0].map(Number).map(r6).join(',');
      else if (e instanceof CadCircle) key = 'C' + [e.centerPt.x, e.centerPt.y, e.r].map(r6).join(',');
      else if (e instanceof CadPolyline && e.verticesArr.length >= 2) {
        const v = e.verticesArr;
        if (v.length === 2 && Math.hypot(v[1].point.x - v[0].point.x, v[1].point.y - v[0].point.y) < 0.01) stubs.push(v.map(q => r6(q.point.x) + ',' + r6(q.point.y)));
        if (v.length <= 64) key = 'P' + v.map(q => r6(q.point.x) + ',' + r6(q.point.y)).join(';');
      }
      if (key) { key += '|' + a; if (seen.has(key)) dup++; else seen.add(key); }
    }
    const at = (k: string) => stubs.filter(s => s.includes(k)).length;
    const shortV = stubs.filter(s => s.some(k => at(k) > 1)).length;
    return { outside, small, big, shortV, dup };
  }
  const num = (notes: { item: string; text: string }[], item: string) => { const n = notes.find(x => x.item === item); return n ? Number((/([\d,]+) 個/.exec(n.text) || ['', '0'])[1].replaceAll(',', '')) : 0; };
  test('線の端の向き・同じ所・0.01 mm 未満・NaN・レイヤ名の無い属性・円弧・円・折れ線を混ぜた 3,000 図形', () => {
    let seed = 11;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const props = () => { const p: any = EntityProperties.of(pick(['A', 'B', 'C-ORD', undefined, null, '']), pick([CadColor.of('#000000'), CadColor.of('#FF0000'), null]), pick(['', 'DASHED', undefined]), pick([0.13, -1, undefined])); return p; };
    const pt = () => new Point2D(pick([0, 1, 2, 2.00001, -1, NaN, 100.123456]), pick([0, 1, 5, 5.000004, NaN]));
    const ents: CadEntity[] = [];
    for (let i = 0; i < 3000; i++) {
      const k = rnd();
      if (k < 0.5) { const a = pt(), b = rnd() < 0.2 ? new Point2D(a.x, a.y + 0.001) : pt(); ents.push(rnd() < 0.5 ? new CadLine(a, b, props()) : new CadLine(b, a, props())); }
      else if (k < 0.65) ents.push(new CadArc(pt(), pick([1, 2, NaN]), pick([0, 90]), pick([180, 270]), props(), rnd() < 0.5));
      else if (k < 0.8) ents.push(new CadCircle(pt(), pick([1, 3]), props()));
      else if (k < 0.9) ents.push(new CadPolyline([new CadPolyline.Vertex(pt()), new CadPolyline.Vertex(pt()), new CadPolyline.Vertex(pt())], false, props()));
      else { const t: any = new CadText(pt(), pick([0.5, 3, 25]), 'x', 0, 1, '', 0, 0, null, false, props()); ents.push(t); }
    }
    const want = ref(ents, 420, 297);
    const got = SxfCheck.afterLayout(ents, 420, 297);
    expect(want.dup).toBeGreaterThan(100);
    expect(num(got, '重複図形')).toBe(want.dup);
    expect(num(got, 'ショートベクトル')).toBe(want.shortV);
    expect(num(got, '用紙外図形')).toBe(want.outside);
    expect(num(got, '文字の大きさ')).toBe(want.small + want.big);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R4 写真の確かめの並び (photoPlan) は、名前ごとにたどり直さなくても同じ値を拾う', () => {
  // 0.2030 までの leaf (幅の順に、子の無いその名前の最初の要素。そのまま写したもの)
  const refLeaf = (el: Element, name: string): string => {
    const stack: Element[] = [el];
    while (stack.length) { const e = stack.shift() as Element; if ((e.localName || e.nodeName) === name && !e.children.length) return (e.textContent || '').trim(); stack.push(...Array.from(e.children)); }
    return '';
  };
  test('同じ名前が深さを変えて何度も出る・子を持つ同じ名前の要素・空の名前', () => {
    const INDEX = '<?xml version="1.0" encoding="UTF-8"?><constdata><基礎情報><工期開始日>2026-04-01</工期開始日><工期終了日>2027-03-31</工期終了日></基礎情報></constdata>';
    const photo = (i: number) => `<写真情報><写真ファイル情報><シリアル番号>${i}</シリアル番号><写真ファイル名>P${i}.JPG</写真ファイル名></写真ファイル情報>`
      + `<撮影工種区分><写真区分><写真区分>入れ子${i}</写真区分></写真区分><工種>工種${i}</工種><写真区分>施工状況写真</写真区分></撮影工種区分>`
      + `<撮影情報><撮影箇所>No.${i}</撮影箇所><撮影年月日> 2026-06-0${i} </撮影年月日><付加情報><撮影年月日>2099-01-01</撮影年月日></付加情報></撮影情報>`
      + (i === 2 ? '<写真ファイル名>P9.JPG</写真ファイル名>' : '') + '</写真情報>';
    const PHOTO = '<?xml version="1.0" encoding="UTF-8"?><photodata>' + [1, 2, 3].map(photo).join('') + '<写真情報><写真ファイル情報><写真ファイル名></写真ファイル名></写真ファイル情報></写真情報></photodata>';
    const files = ['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML', 'R/PHOTO/PIC/P1.JPG', 'R/PHOTO/PIC/P9.JPG', 'R/PHOTO/PIC/P3.JPG'];
    const plan = photoPlan(files, [{ path: 'R/INDEX_C.XML', text: INDEX } as any, { path: 'R/PHOTO/PHOTO.XML', text: PHOTO } as any]);
    const recs = [...new DOMParser().parseFromString(PHOTO, 'text/xml').getElementsByTagName('写真情報')].filter(e => refLeaf(e, '写真ファイル名'));
    expect(plan.length).toBe(3);
    expect(plan.map(p => [p.name, p.date, p.division, p.terms?.['工種'], p.terms?.['撮影箇所']])).toEqual(recs.map(e =>
      [refLeaf(e, '写真ファイル名'), refLeaf(e, '撮影年月日'), refLeaf(e, '写真区分'), refLeaf(e, '工種'), refLeaf(e, '撮影箇所')]));
    expect(plan[1].name).toBe('P9.JPG');   // 浅い段の方が先 (幅の順)
    expect(plan[0].date).toBe('2026-06-01');
    expect(plan.map(p => p.path)).toEqual(['R/PHOTO/PIC/P1.JPG', 'R/PHOTO/PIC/P9.JPG', 'R/PHOTO/PIC/P3.JPG']);
    expect([plan[0].start, plan[0].end]).toEqual(['2026-04-01', '2027-03-31']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R1 図面の一覧の縮小画像: 読み取りを先の予約の分まで同時に始める (描くのは 1 枚ずつ)', () => {
  const run = async (sizes: number[], cores: number) => {
    document.body.innerHTML = '<div id="view-folder"><div id="gallery-container">' + sizes.map((_, i) => `<div class="gallery-item"><div class="gallery-thumb"><canvas id="c${i}"></canvas></div></div>`).join('') + '</div></div>';
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(cores);
    parseLog.inflight = 0; parseLog.max = 0; parseLog.names = [];
    const keep = AppState.thumbQueue, keepPaused = AppState.isThumbPaused;
    AppState.isThumbPaused = false;
    AppState.thumbQueue = sizes.map((sz, i) => {
      const f = new File(['x'], 'D' + i + '.SFC'); Object.defineProperty(f, 'size', { value: sz });
      return { url: null, canvas: document.getElementById('c' + i) as HTMLCanvasElement, fileData: { id: 'f' + i, name: f.name, type: 'cad', file: f } as any, px: 100, gen: AppState.galleryGeneration };
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      void processThumbQueue();
      await vi.waitFor(() => { expect(AppState.isThumbProcessing).toBe(false); expect(parseLog.inflight).toBe(0); }, { timeout: 5000 });
    } finally { AppState.thumbQueue = keep; AppState.isThumbPaused = keepPaused; }
    return { max: parseLog.max, names: parseLog.names };
  };
  test('小さな図面 6 枚: 同時に CAD_THUMB_PARALLEL 本まで、どの図面も 1 回だけ読む', async () => {
    const r = await run([1e6, 1e6, 1e6, 1e6, 1e6, 1e6], 8);
    expect(r.max).toBe(CAD_THUMB_PARALLEL);
    expect([...r.names].sort()).toEqual(['D0.SFC', 'D1.SFC', 'D2.SFC', 'D3.SFC', 'D4.SFC', 'D5.SFC']);
    expect(CadThumbAhead.running).toBe(0);
    expect(CadThumbAhead.bytes).toBe(0);
  });
  test('右の表示の図面を読んでいる間は、先の分を始めない', async () => {
    const { cadParseSlots } = await import('../../src/app/formats/cad/cad-worker-pool');
    cadParseSlots.set('preview', () => {});
    try { expect((await run([1e6, 1e6, 1e6], 8)).max).toBe(1); } finally { cadParseSlots.delete('preview'); }
  });
  test('コアが 2 つの PC は 1 本ずつ (今までどおり)', async () => {
    expect((await run([1e6, 1e6, 1e6], 2)).max).toBe(1);
  });
  test('大きな図面は、大きさの合計が CAD_THUMB_AHEAD_BYTES に収まる分だけ同時に読む', async () => {
    const big = Math.floor(CAD_THUMB_AHEAD_BYTES * 0.6);
    const r = await run([big, big, big], 8);
    expect(r.max).toBe(1);
    expect(r.names.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R5 図形のとても多い図面は、開いて最初の絵から区切って描く', () => {
  const fake = () => {
    const ctx: any = new Proxy({}, { get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : () => undefined), set: (t: any, k: string, v: any) => { t[k] = v; return true; } });
    return { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} } as any;
  };
  const doc = () => DxfReader.parse(enc('0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n10\n21\n10\n0\nENDSEC\n0\nEOF\n'), 'a.dxf');
  test('図形の数が CAD_FIRST_SLICE_ENTS 以上なら、最初の draw は _drawSmart(true) に回し、重い図面として扱う', async () => {
    const r: any = new CadRenderer(fake(), false);
    r._entityCount = () => CAD_FIRST_SLICE_ENTS;
    const smart = vi.spyOn(r, '_drawSmart').mockImplementation(() => {});
    r.render(await doc());
    expect(smart).toHaveBeenCalledWith(true);
    expect(r._lastFullMs).toBe(CAD_PROGRESSIVE_MS);
    smart.mockClear();
    r.draw();   // 2 回目からの draw() は今までどおり止めずに描く
    expect(smart).not.toHaveBeenCalled();
  });
  test('少ない図面・縮小画像・印刷は今までどおり 1 回で描く', async () => {
    for (const [thumb, printing, n] of [[false, false, CAD_FIRST_SLICE_ENTS - 1], [true, false, CAD_FIRST_SLICE_ENTS], [false, true, CAD_FIRST_SLICE_ENTS]] as const) {
      const r: any = new CadRenderer(fake(), thumb);
      if (printing) r._printing = true;
      r._entityCount = () => n;
      const smart = vi.spyOn(r, '_drawSmart');
      r.render(await doc());
      expect(smart).not.toHaveBeenCalled();
    }
  });
  test('_entityCount はレイヤごとの並びとビューポートの中の並びを足す', () => {
    const r: any = Object.create(CadRenderer.prototype);
    r._byLayerCache = { A: [1, 2], B: [3] };
    r._viewportClips = [{ layerCache: { C: [4, 5, 6] } }, { layerCache: null }];
    expect(r._entityCount()).toBe(6);
  });
});
