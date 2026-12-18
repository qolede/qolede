// 【追加 0.1128】web-ifc で形が取れなかった物を IfcOpenShell で取り直す (src/ios/*、src/app/formats/ifc/ifc-reserve.ts)。
// 同梱の部品をそのまま動かす (Worker の代わりに runIos を直に呼び、ES モジュールは data: URL で読む)。画面は煙試験で見る
import fs from 'node:fs';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { IfcModel, IfcScanner } from '../../src/app/formats/ifc/ifc-read';
import { addReserveElems, IfcBatch, IfcElem, IFC_VERTEX_BYTES } from '../../src/app/formats/ifc/ifc-geom';
import { readIfcGeometry } from '../../src/app/formats/ifc/ifc-geom-run';
import { fileSchemaOf, iosSchemaOf } from '../../src/app/formats/ifc/ifc-reserve';
import { iosElem, IosElem, iosPlace } from '../../src/ios/convert';
import { runIos } from '../../src/ios/run';
import { iosGlueSource, IOS_NO_EVAL } from '../../src/common/lib-patches.mjs';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { IOS_TEXT } from '../fixtures/ios-make.mjs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9472】部品は Brotli (gzip も広げる)

const V = 'src/vendor/ios/';
const un = (f: string) => decodePackBytes(Buffer.from(fs.readFileSync(V + f, 'utf8').replace(/\s+/g, ''), 'base64'));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const bytes = new TextEncoder().encode(IOS_TEXT);
const model = () => { const s = new IfcScanner(); s.feed(IOS_TEXT); return new IfcModel(s); };

beforeEach(() => { vi.stubGlobal('process', undefined); vi.stubGlobal('window', globalThis); });
afterAll(() => vi.unstubAllGlobals());

describe('部品と置き換え', () => {
  test('接続部の new Function を使う 2 か所を置き換え、残るのは呼ばれなくなった createJsInvoker の中だけ', () => {
    const glue = un('ios.glue.br.b64.txt').toString('utf8');
    expect(glue.includes(IOS_NO_EVAL[0].find)).toBe(true);
    const out = iosGlueSource(glue);
    const at = [...out.matchAll(/new Function/g)].map(m => m.index!);
    expect(at.length).toBe(1);
    const def = out.indexOf('function createJsInvoker(');
    expect(at[0] > def && at[0] < out.indexOf('function craftInvokerFunction(')).toBe(true);
    expect(out.includes('createJsInvoker(_,o,n,r)')).toBe(false);   // 呼ぶ所は無い
    for (const p of IOS_NO_EVAL) expect(out.includes(p.replace)).toBe(true);
    expect(() => iosGlueSource('var x = 1;')).toThrow('置き換え先');
  });
  test('版の名前', () => {
    expect(iosSchemaOf('IFC2X3')).toBe('ifc2x3');
    expect(iosSchemaOf('IFC4')).toBe('ifc4');
    expect(iosSchemaOf('IFC4X3_ADD2')).toBe('ifc4x3_add2');
    expect(iosSchemaOf('IFC4X3')).toBe('ifc4x3_add2');
    expect(iosSchemaOf('CONFIG_CONTROL_DESIGN')).toBe('');
    expect(fileSchemaOf(bytes)).toBe('IFC4');
  });
});

describe('置き場と色', () => {
  test('寄せる行列が単位行列ならそのまま、寄せた分は web-ifc と同じ向きに引く', () => {
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(iosPlace(I, 1, 2, 3)).toEqual([1, 2, 3]);
    const T = I.slice(); T[12] = -100; T[13] = -5; T[14] = 40;   // 高さが y の座標で (x, 高さ, -y) を寄せる
    expect(iosPlace(T, 101, 42, 7)).toEqual([1, 2, 2]);
  });
  test('三角形ごとの法線・材料の色・透明は別の部品', () => {
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const e = iosElem(5, [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 1, 2, 0, 2, 3, 1, 1, 1], [0, 1, 0],
      [{ rgb: [1, 0, 0], transparency: 0 }, { rgb: null, transparency: 0.5 }], I);
    expect(e.tris).toBe(2);   // 潰れた三角形は捨てる
    const op = e.parts.find(p => !p.alpha)!, tr = e.parts.find(p => p.alpha)!;
    expect(Array.from(op.nrm.slice(0, 3))).toEqual([0, 0, 1]);
    expect(Array.from(op.rgba.slice(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(tr.rgba.slice(0, 4))).toEqual([179, 179, 179, 128]);
  });
});

describe('取り直し (IfcOpenShell 0.9.0 + manifold)', () => {
  test('web-ifc が面にしない物を取り直し、web-ifc の壁と同じ所に置く', async () => {
    const m = model(), ids = m.products();
    expect(ids).toContain(900);
    const elems: IfcElem[] = [];
    const res = (await readIfcGeometry(bytes, ids, false, { alive: () => true, batch: () => {}, element: e => elems.push(e), progress: () => {} }))!;
    expect(res.empty).toContain(900);
    expect(res.coord && res.coord.length).toBe(16);
    const got: IosElem[] = [], msgs: string[] = [];
    await runIos({
      glue: un('ios.glue.br.b64.txt').toString('utf8'), api: un('ios.api.br.b64.txt').toString('utf8'), wasm: ab(un('ios.wasm.br.b64.txt')),
      plugins: { schema: ab(un('ios.schema-ifc4.br.b64.txt')), mapping: ab(un('ios.mapping-ifc4.br.b64.txt')), kernel: ab(un('ios.kernel-manifold.br.b64.txt')) },
      schema: 'ifc4', buffer: ab(Buffer.from(bytes)), ids: [900, 30], coord: res.coord!,
    }, text => import('data:text/javascript;base64,' + Buffer.from(text).toString('base64')), (msg: any) => {
      msgs.push(msg.kind);
      if (msg.kind === 'elem') got.push(msg.elem);
      if (msg.kind === 'error') throw new Error(msg.error);
    });
    expect(msgs[msgs.length - 1]).toBe('done');
    const two = got.find(e => e.id === 900)!, wall = got.find(e => e.id === 30)!;   // 30 は半透明の板 (web-ifc も描く物。置き場を比べる)
    expect(two.tris).toBeGreaterThanOrEqual(4);   // 2 つの四角
    // 板: web-ifc の箱と同じ所
    const batches: IfcBatch[] = [], placed: IfcElem[] = [];
    const add = addReserveElems([wall, two], 7, { alive: () => true, batch: b => batches.push(b), element: e => placed.push(e), progress: () => {} });
    expect(add.elems).toBe(2);
    expect(placed.map(p => p.ord)).toEqual([7, 8]);
    const wi = elems.find(e => e.id === 30)!.box, io = placed[0].box;
    for (let k = 0; k < 6; k++) expect(io[k]).toBeCloseTo(wi[k], 2);
    expect(Math.abs(io[0])).toBeLessThan(1000);   // 寄せた後の座標
    expect(placed[0].tris).toBe(12);
    // 外周 2 つの面は、板 (x が -5〜5) から見て x が 20〜25、幅 2 m の四角 2 つ (間が 1 m)
    const pb = placed[1].box;
    expect(pb[0] - wi[0]).toBeCloseTo(25, 2);
    expect(pb[3] - pb[0]).toBeCloseTo(5, 2);
    const glass = batches.find(b => b.alpha)!, solid = batches.find(b => !b.alpha)!;
    expect(glass.data.byteLength).toBe(glass.nV * IFC_VERTEX_BYTES);
    expect(new Float32Array(glass.data, 28, 1)[0]).toBe(7);
    expect(Array.from(new Uint8Array(glass.data, 24, 4))).toEqual([0, 0, 255, 128]);   // 透明 0.5 の青
    expect(new Float32Array(solid.data, 28, 1)[0]).toBe(8);
  }, 120000);
});
