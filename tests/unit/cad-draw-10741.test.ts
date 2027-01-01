// @vitest-environment happy-dom
// 【追加 0.10741】図面の 1 コマを Rust の命令の束で描く (cad-draw-kernel.ts・rust/kernels/src/cad_draw.rs) と、
// 0.10731 までの JS (_renderGen・renderEntity) と canvas への命令の並びが同じことを確かめる。
// canvas の代わりに、呼んだ関数と引数・設定した値を全部記録する物を渡し、2 つの描き方の記録を比べる。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CadColor, CadPolyline, CadText, CadWipeout, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { JwwColor } from '../../src/app/base/view-prefs';
import { CadDrawKernel } from '../../src/app/formats/cad/cad-draw-wasm';
import { makeDxf } from './cad-draw-make';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };

/** 記録する canvas。lineDashOffset は本物と同じく有限の値だけ受け付ける */
function recCanvas(log: string[]) {
  // 【追加 0.10845】ハッチングの輪の道 (Path2D) も記録する (番号で、どの道を塗る・引く・切り抜くか分かる)
  let pid = 0;
  (globalThis as any).Path2D = class {
    id = ++pid;
    constructor() { log.push('P new ' + this.id); }
    moveTo(x: number, y: number) { log.push('P' + this.id + ' M ' + x + ' ' + y); }
    lineTo(x: number, y: number) { log.push('P' + this.id + ' L ' + x + ' ' + y); }
    closePath() { log.push('P' + this.id + ' Z'); }
    rect(x: number, y: number, w: number, h: number) { log.push('P' + this.id + ' R ' + x + ' ' + y + ' ' + w + ' ' + h); }
    addPath(p: { id: number }) { log.push('P' + this.id + ' add ' + p.id); }
  };
  const st: Record<string, unknown> = { lineDashOffset: 0, lineWidth: 1, strokeStyle: '#000', fillStyle: '#000', globalAlpha: 1, font: '10px sans-serif' };
  const ctx: any = new Proxy(st, {
    get: (t: any, k: string) => {
      if (k in t) return t[k];
      if (k === 'measureText') return (s: string) => { log.push('measureText ' + s); return { width: 10 * String(s).length, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }; };
      if (k === 'getLineDash') return () => [];
      if (k === 'createPattern' || k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {}, setTransform() {} });
      if (k === 'getImageData' || k === 'createImageData') return (_a: number, _b: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w * h)), width: w, height: h });
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      return (...a: unknown[]) => { log.push(k + ' ' + a.map(v => typeof v === 'number' ? String(v) : JSON.stringify(v)).join(' ')); };
    },
    set: (t: any, k: string, v: any) => {
      log.push('=' + k + ' ' + (typeof v === 'number' ? String(v) : JSON.stringify(v)));
      if (k === 'lineDashOffset' && !Number.isFinite(v)) return true;
      t[k] = v; return true;
    },
  });
  return { width: 1200, height: 800, clientWidth: 1200, clientHeight: 800, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }), addEventListener() {}, removeEventListener() {} } as any;
}

async function record(dxf: string, opt: { thumb?: boolean; enabled: boolean; views?: { scale: number; tx: number; ty: number }[]; wipe?: boolean; dcz?: boolean }) {
  CadDrawKernel.enabled = opt.enabled;
  const log: string[] = [];
  const r: any = new CadRenderer(recCanvas(log), !!opt.thumb);
  const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
  if (opt.dcz) doc._dcz = {};
  if (opt.wipe) {
    // WIPEOUT (DXF の読みを通さずに入れる): 枠あり・枠なし・頂点が 2 つ (描かない)
    const mk = (pts: number[][], frame: boolean) => { return new CadWipeout(pts.map(p => new Point2D(p[0], p[1])), frame, EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER)); };
    doc.entities().push(mk([[0, 0], [300, 0], [300, 200], [0, 200]], true), mk([[-500, -500], [-100, -480], [-300, -100]], false), mk([[0, 0], [1, 1]], true));
    // 【追加 0.10842】SXF のような文字: 縦書き (揃え・字間・字の並びの長さ)・字の並びの長さ (等幅組み、全角と半角)・複数行
    const tx = (x: number, y: number, s: string, ha: number, va: number, vert: boolean, fitW?: number, fitSp?: number) => {
      const t = new CadText(new Point2D(x, y), 12, s, 30 * ha, 1, 'STANDARD', ha, va, null, vert, EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER));
      t.literal = true;
      if (fitW !== undefined) t.fitW = fitW;
      if (fitSp !== undefined) t.fitSp = fitSp;
      return t;
    };
    for (let ha = 0; ha < 3; ha++) for (let va = 0; va < 4; va++) {
      doc.entities().push(tx(-900 + ha * 200, 600 - va * 150, '主要地方道 1 号', ha, va, true, va === 1 ? 120 : undefined, ha === 1 ? 2 : undefined));
      doc.entities().push(tx(-300 + ha * 300, 600 - va * 150, 'その2　工事 AB', ha, va, false, 150 + 20 * va, va === 3 ? 1.5 : undefined));
      doc.entities().push(tx(400 + ha * 150, 600 - va * 150, '一行目\n二行目\n3', ha, va, false));
    }
  }
  const spy = vi.spyOn(r, 'renderEntity');
  r.render(doc);
  // WIPEOUT のある DXF は定義の順に描く (この段では JS)。WIPEOUT を Rust で描く所を試すため、並びを外して描き直す
  if (opt.wipe) { r._seqOf = new WeakMap(); spy.mockClear(); log.push('--- no seq'); r.draw(); }
  for (const v of opt.views ?? []) { r.view.scale = v.scale; r.view.tx = v.tx; r.view.ty = v.ty; log.push('--- view'); r.draw(); }
  const names = spy.mock.calls.map(c => (c[0] as object).constructor.name);
  return { log, js: spy.mock.calls.length, kinds: new Set(names), mtext: names.filter(n => n === 'CadMtext').length, dim: names.filter(n => n === 'CadDimension').length, hatch: names.filter(n => n === 'CadHatch').length };
}

afterEach(() => { CadDrawKernel.enabled = true; });

describe('0.10741 図面を Rust の命令の束で描く', () => {
  const views = [{ scale: 0.3, tx: 600, ty: 400 }, { scale: 4, tx: 100, ty: -50 }, { scale: 40, tx: -8000, ty: 9000 }, { scale: 0.002, tx: 600, ty: 400 }];
  test('DynaCAD の図面は、画面の破線の描く区間を 1 画素より短くしない (JS と同じ)', async () => {
    const dxf = makeDxf(2, 600);
    const a = await record(dxf, { enabled: false, views, dcz: true });
    const b = await record(dxf, { enabled: true, views, dcz: true });
    expect(b.log).toEqual(a.log);
    const dashes = a.log.filter(l => l.startsWith('setLineDash [')).map(l => JSON.parse(l.slice(12)) as number[]).filter(d => d.length);
    expect(dashes.length).toBeGreaterThan(0);
    expect(Math.min(...dashes.flatMap(d => d.filter((_, i) => i % 2 === 0)))).toBeGreaterThanOrEqual(1);
  });
  for (const seed of [1, 2, 3, 4, 5]) {
    test('乱数の図面 ' + seed + ': canvas への命令の並びが JS と同じ (全体・拡大・画面の外)', async () => {
      const dxf = makeDxf(seed, 600);
      const a = await record(dxf, { enabled: false, views, wipe: seed === 1 });
      const b = await record(dxf, { enabled: true, views, wipe: seed === 1 });
      expect(a.log.length).toBeGreaterThan(5000);
      expect(b.log.length).toBe(a.log.length);
      for (let i = 0; i < a.log.length; i++) if (a.log[i] !== b.log[i]) expect(b.log.slice(Math.max(0, i - 8), i + 4)).toEqual(a.log.slice(Math.max(0, i - 8), i + 4));
      // 線・円・円弧・折れ線・SOLID は Rust が描き、renderEntity を呼ぶのは文字・楕円・点だけ
      expect(b.js).toBeLessThan(a.js * 0.35);
      // 【追加 0.10841】楕円・スプライン・点・XLINE も Rust が描く (JS で描くのは文字だけ)
      // 【変更 0.10842】文字も (JS で描くのは字の幅を測る両端揃え・フィット・下線の文字だけ)
      // 【変更 0.10843】複数行の文字も (JS で描くのは積み上げと字間のある複数行の文字だけ)
      // 【変更 0.10844】寸法も (JS で描くのはブロックの無い寸法と、ブロックの中の無いブロックの印だけ)
      for (const c of b.kinds) expect(['CadMtext', 'CadDimension', 'CadInsert', 'CadHatch']).toContain(c);   // 【変更 0.11061】1 行の文字も全部束で
      expect(a.dim).toBeGreaterThan(0);
      expect(b.dim).toBe(0);   // 【変更 0.11022】ブロックの無い寸法も束で
      // 【追加 0.10845】ハッチングも (JS で描くのは模様の線の組が 2 つ以上か破線のものだけ)
      expect(a.hatch).toBeGreaterThan(0);
      expect(b.hatch).toBe(0);   // 【変更 0.11021】破線・複数の組の模様も束で
      expect(b.js).toBeLessThan(a.js * 0.15);
      expect(a.mtext).toBeGreaterThan(0);
      expect(b.mtext).toBeLessThan(a.mtext * 0.7);
      if (seed === 1) expect(b.log.filter(l => l === 'fill ').length).toBeGreaterThan(0);
    });
  }
  // 【追加 0.11172】描く順の指定のある図面 (WIPEOUT のある DXF・SXF) も束で描く。同じレイヤが続く区間ごと、SXF の持ち主 (配置のレイヤ) が隠れたら描かない
  test('描く順の指定のある図面も同じ (区間・持ち主のレイヤを隠す・拡大・画面の外)', async () => {
    const dxf = makeDxf(21, 500);
    const run = async (enabled: boolean) => {
      CadDrawKernel.enabled = enabled;
      const log: string[] = [];
      const r: any = new CadRenderer(recCanvas(log), false);
      const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
      const wp = new CadWipeout([new Point2D(0, 0), new Point2D(300, 0), new Point2D(300, 200)], true, EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER));
      doc.entities().push(wp);
      const spy = vi.spyOn(r, 'renderEntity');
      r.render(doc);
      expect(r._seqOf).toBeTruthy();
      const seq: any[] = r._seqOf.get(r._byLayerCache);
      expect(seq.length).toBeGreaterThan(100);
      // 持ち主: 3 つおきの図形に配置のレイヤ A か B (SXF の _sxfOwners と同じ形)
      const own = new Map<unknown, string[]>(); const oa = ['A'], ob = ['B'];
      seq.forEach((e, i) => { if (i % 3 === 0) own.set(e, i % 2 ? oa : ob); });
      r._sxfOwners = own;
      log.push('--- owners'); r.draw();
      doc.layer('A').visible = false; log.push('--- hide A'); r.draw();
      doc.layer('A').visible = true; doc.layer('B').plottable = false; log.push('--- B off'); r.draw();
      r.view.scale = 4; r.view.tx = 100; r.view.ty = -50; log.push('--- zoom'); r.draw();
      return { log, js: spy.mock.calls.length };
    };
    const a = await run(false), b = await run(true);
    expect(a.log.length).toBeGreaterThan(2000);
    { let i = 0; while (i < a.log.length && a.log[i] === b.log[i]) i++; if (i < Math.max(a.log.length, b.log.length)) expect({ i, b: b.log.slice(Math.max(0, i - 6), i + 6), mk: a.log.slice(0, i).filter(l => l.startsWith('---')) }).toEqual({ i, b: a.log.slice(Math.max(0, i - 6), i + 6), mk: a.log.slice(0, i).filter(l => l.startsWith('---')) }); }
    expect(b.log.length).toBe(a.log.length);
    for (let i = 0; i < a.log.length; i++) if (a.log[i] !== b.log[i]) expect(b.log.slice(Math.max(0, i - 8), i + 4)).toEqual(a.log.slice(Math.max(0, i - 8), i + 4));
    expect(b.js).toBeLessThan(a.js * 0.5);
  });
  // 【追加 0.11173】Jw_cad・JWC の図面も束で描く (補助線種・表示のみレイヤは描かない・グレー、ランダム線と文字の背景は JS)
  test('Jw_cad の図面も同じ (画面の色・印刷の色・表示のみレイヤ・補助線種・ランダム線)', async () => {
    const dxf = makeDxf(31, 500);
    const run = async (enabled: boolean, mode: string, gray: boolean, noPrint: boolean) => {
      CadDrawKernel.enabled = enabled; JwwColor.current = mode;
      const log: string[] = [];
      const r: any = new CadRenderer(recCanvas(log), false);
      const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
      doc._jww = { dispOnly: { layers: ['B', 'C'], screenGray: '#c0c0c0', printGray: '#7b7b7b', gray, noPrint }, randomLines: [{ pattern: 0xAAAAAAAA, wide: 3, pitch: 8 }, { pattern: 0x0F0F0F0F, wide: 2, pitch: 5 }, null, null, null] };
      // 【追加 0.11312】升目の文字 (字の枠の下の端が始点): 揃え・縦字・回転・斜体・文字の書体
      for (let ha = 0; ha < 3; ha++) for (let va = 0; va < 4; va++) for (const vert of [false, true]) {
        const t = new CadText(new Point2D(-900 + ha * 250 + (vert ? 60 : 0), 600 - va * 160), 12, vert ? (ha === 1 ? '2,3 縦(4)5,,6 F字7' : '縦書きの字') : '升目 ABC 12', 20 * ha, 1, ['ＭＳ ゴシック', 'ＭＳ 明朝', ''][ha], ha, va, null, vert, EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER));
        t.literal = true; t.jwwCell = true; if (ha === 1) t.oblique = 15;
        t.halfSp = ha !== 2; if (vert && ha === 1) t.halfUpright = true; if (va === 1) { t.fitW = 120; t.fitSp = 2; } if (vert && ha === 1 && va === 2) t.fitW = 100;   // 0.11313: 半角の字送り・字間 (縦字は寝かせる)・字の並びの長さ
        doc.entities().push(t);
      }
      doc.entities().forEach((e: any, i: number) => { const p = e.properties(); if (i % 7 === 0) p.penAttr = 9; else if (i % 11 === 0) p.penAttr = 11 + (i % 2); });
      const spy = vi.spyOn(r, 'renderEntity');
      r.render(doc);
      r.view.scale = 4; r.view.tx = 100; r.view.ty = -50; log.push('--- zoom'); r.draw();
      // ランダム線は JS の波線で、点線の位相 (JS が持つ _dashPhaseOffset) を線の模様 [] の canvas に入れる (描いた絵は変わらない)。命令の並びからは位相の設定だけ除いて比べる
      return { log: log.filter(l => !l.startsWith('=lineDashOffset')), js: spy.mock.calls.length, kinds: new Set(spy.mock.calls.map(c => (c[0] as object).constructor.name)) };
    };
    try {
      for (const [mode, gray, noPrint] of [['screen', true, false], ['print', true, false], ['print', false, true], ['print', false, false]] as [string, boolean, boolean][]) {
        const a = await run(false, mode, gray, noPrint), b = await run(true, mode, gray, noPrint);
        expect(a.log.length).toBeGreaterThan(2000);
        { let i = 0; while (i < a.log.length && a.log[i] === b.log[i]) i++; if (i < Math.max(a.log.length, b.log.length)) expect({ mode, gray, noPrint, i, b: b.log.slice(Math.max(0, i - 6), i + 6) }).toEqual({ mode, gray, noPrint, i, b: a.log.slice(Math.max(0, i - 6), i + 6) }); }
        expect(b.js).toBeLessThan(a.js * 0.6);
        // 【追加 0.11311】ランダム線も束 (JS で描くのは線・円・円弧以外だけ)
        for (const c of ['CadLine', 'CadArc', 'CadCircle']) expect(b.kinds.has(c)).toBe(false);
        expect(a.kinds.has('CadLine')).toBe(true);
      }
    } finally { JwwColor.current = 'screen'; }
  });
  // 【追加 0.11191】ラスタ画像のある図面 (SXF) も束で描く。画像は、定義の順に描く図面ではその順に、ほかは図形の下にまとめて先に描く
  test('ラスタ画像のある図面も同じ (まとめて先に・定義の順に・拡大・画面の外)', async () => {
    const dxf = makeDxf(41, 500);
    const run = async (enabled: boolean, seq: boolean) => {
      CadDrawKernel.enabled = enabled;
      const log: string[] = [];
      const r: any = new CadRenderer(recCanvas(log), false);
      const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
      const V = CadPolyline.Vertex;
      const frame = (x: number, y: number, ri: number) => { const p = EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER); p.rasterIdx = ri; return new CadPolyline([new V(new Point2D(x, y)), new V(new Point2D(x + 200, y)), new V(new Point2D(x + 200, y + 150)), new V(new Point2D(x, y + 150))], true, p); };
      const ents = doc.entities();
      ents.splice(40, 0, frame(0, 0, 0)); ents.splice(200, 0, frame(-600, 300, 1)); ents.splice(300, 0, frame(900, 900, 5));   // 5 は画像が無いので枠のまま
      if (seq) ents.push(new CadWipeout([new Point2D(0, 0), new Point2D(300, 0), new Point2D(300, 200)], true, EntityProperties.of('B', CadColor.byLayer(), '', EntityProperties.LW_BY_LAYER)));
      const img = () => ({ cv: { width: 8, height: 8 }, mono: false, tint: null, tintColor: '' });
      r.rasterImgs = new Map([[0, img()], [1, img()]]);
      const spy = vi.spyOn(r, 'renderEntity');
      r.render(doc);
      expect(!!r._seqOf).toBe(seq);
      for (const v of [{ scale: 4, tx: 100, ty: -50 }, { scale: 40, tx: -8000, ty: 9000 }]) { r.view.scale = v.scale; r.view.tx = v.tx; r.view.ty = v.ty; log.push('--- view'); r.draw(); }
      return { log, js: spy.mock.calls.length };
    };
    for (const seq of [false, true]) {
      const a = await run(false, seq), b = await run(true, seq);
      expect(a.log.filter(l => l.startsWith('drawImage')).length).toBeGreaterThan(0);
      { let i = 0; while (i < a.log.length && a.log[i] === b.log[i]) i++; if (i < Math.max(a.log.length, b.log.length)) expect({ seq, i, b: b.log.slice(Math.max(0, i - 6), i + 6) }).toEqual({ seq, i, b: a.log.slice(Math.max(0, i - 6), i + 6) }); }
      expect(b.js).toBeLessThan(a.js * 0.5);
    }
  });
  // 【追加 0.11191】色・線種で絞った図面と、重ね比べの図面も束で描く (隠す図形は描かない、差の色は図形ごとの色に)
  test('色・線種で絞る・重ね比べも同じ', async () => {
    const dxfA = makeDxf(51, 500), dxfB = makeDxf(52, 500);
    const run = async (enabled: boolean) => {
      CadDrawKernel.enabled = enabled;
      const log: string[] = [];
      const r: any = new CadRenderer(recCanvas(log), false);
      const doc: any = await DxfReader.parse(enc(dxfA), 'a.dxf');
      const spy = vi.spyOn(r, 'renderEntity');
      r.render(doc);
      const cols = r.styleInfo('color'), lts = r.styleInfo('ltype');
      expect(cols.length).toBeGreaterThan(1);
      r.setStyleVisible('color', cols[0].key, false); log.push('--- hide color'); r.draw();
      if (lts.length > 1) { r.setStyleVisible('ltype', lts[1].key, false); log.push('--- hide ltype'); r.draw(); }
      r.setStyleVisible('color', cols[0].key, true);
      if (lts.length > 1) r.setStyleVisible('ltype', lts[1].key, true);
      log.push('--- show all'); r.draw();
      // 重ね比べ: もう 1 つの図面を元にして差の色で描く (元にだけある図形は後に重ねる)
      const other: any = new CadRenderer(recCanvas([]), false);
      other.render(await DxfReader.parse(enc(dxfB), 'b.dxf'));
      r.diffRef = { caches: [other._byLayerCache], name: 'b' }; r._diff = null;
      log.push('--- diff'); r.draw();
      r.view.scale = 4; r.view.tx = 100; r.view.ty = -50; log.push('--- zoom'); r.draw();
      return { log, js: spy.mock.calls.length };
    };
    const a = await run(false), b = await run(true);
    expect(a.log.length).toBeGreaterThan(2000);
    { let i = 0; while (i < a.log.length && a.log[i] === b.log[i]) i++; if (i < Math.max(a.log.length, b.log.length)) expect({ i, b: b.log.slice(Math.max(0, i - 6), i + 6) }).toEqual({ i, b: a.log.slice(Math.max(0, i - 6), i + 6) }); }
    expect(b.js).toBeLessThan(a.js * 0.6);
  });
  test('縮小画像も同じ (線の太さは 1)', async () => {
    const dxf = makeDxf(7, 400);
    const a = await record(dxf, { enabled: false, thumb: true });
    const b = await record(dxf, { enabled: true, thumb: true });
    expect(b.log).toEqual(a.log);
    expect(b.js).toBeLessThan(a.js);
  });
  test('図形が多く格子の索引で描く図面も同じ', async () => {
    const dxf = makeDxf(11, 9000);
    const v = [{ scale: 3, tx: 200, ty: 300 }, { scale: 12, tx: -3000, ty: 2500 }];
    const a = await record(dxf, { enabled: false, views: v });
    const b = await record(dxf, { enabled: true, views: v });
    expect(b.log.length).toBe(a.log.length);
    for (let i = 0; i < a.log.length; i++) if (a.log[i] !== b.log[i]) expect(b.log.slice(Math.max(0, i - 8), i + 4)).toEqual(a.log.slice(Math.max(0, i - 8), i + 4));
  });
  test('レイヤを隠す・色を変える・テーマを変えると描き直しに出る', async () => {
    const dxf = makeDxf(13, 300);
    const run = async (enabled: boolean) => {
      CadDrawKernel.enabled = enabled;
      const log: string[] = [];
      const r: any = new CadRenderer(recCanvas(log), false);
      const doc: any = await DxfReader.parse(enc(dxf), 'a.dxf');
      r.render(doc);
      doc.layer('A').visible = false; log.push('--- hide A'); r.draw();
      doc.layer('B').color = doc.layer('C').color; log.push('--- color B'); r.draw();
      r.theme = r.theme === 'dark' ? 'light' : 'dark'; log.push('--- theme'); r.draw();
      return log;
    };
    const a = await run(false), b = await run(true);
    expect(b).toEqual(a);
  });
});
