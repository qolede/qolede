// 【追加 0.590】IFC の形状の取り出し (src/app/formats/ifc/ifc-geom.ts)。同梱の wasm をそのまま動かす。画面は煙試験 (tests/regress/ifc-geom-smoke.mjs) で見る
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { IfcModel, scanIfcText } from '../../src/app/formats/ifc/ifc-read';
import { IFC_VERTEX_BYTES, IfcBatch, IfcElem, mainBox } from '../../src/app/formats/ifc/ifc-geom';
import { ifcNormalMatrix } from './ref/ifc-11943/ifc-geom';   // 【変更 0.11943】本体は rust/kernels の ifc_geom.rs (wasm-kernels-11943 が前の TypeScript と比べる)
import { readIfcGeometry } from '../../src/app/formats/ifc/ifc-geom-offload';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';

const model = () => new IfcModel(scanIfcText(IFC_GEOM_TEXT));
const bytes = new TextEncoder().encode(IFC_GEOM_TEXT);

// 接続部は Web 用の組み立てで、Node を見つけると起動を断る。process を隠し、window があるふりをする
const hideProcess = () => { vi.stubGlobal('process', undefined); vi.stubGlobal('window', globalThis); };
beforeEach(hideProcess);
afterAll(() => vi.unstubAllGlobals());

const run = async (b = bytes, ids = model().products(), hasAlignment = false, alive = () => true) => {
  const batches: IfcBatch[] = [], elems: IfcElem[] = [];
  const res = await readIfcGeometry(b, ids, hasAlignment, { alive, batch: x => batches.push(x), element: e => elems.push(e), progress: () => {} });
  return { res, batches, elems };
};

describe('形を取り出す相手', () => {
  test('形状を持つ物だけ。開口と空間は除く', () => {
    expect(model().products()).toEqual([20, 30, 40]);
  });
});

describe('web-ifc', () => {
  test('物ごとの形・色・透明の分け方', async () => {
    const { res, batches, elems } = await run();
    expect(res).not.toBeNull();
    expect(elems.map(e => e.id)).toEqual([20, 30]);
    expect(res!.empty).toEqual([40]);        // 軸線だけの物は面にならない
    expect(res!.failed).toEqual([]);
    expect(res!.tris).toBeGreaterThan(12);
    const glass = batches.find(b => b.alpha), solid = batches.find(b => !b.alpha);
    expect(glass && solid).toBeTruthy();
    const color = (b: IfcBatch) => Array.from(new Uint8Array(b.data, 24, 4));
    expect(color(solid!)).toEqual([255, 0, 0, 255]);
    expect(color(glass!)[2]).toBe(255);
    expect(color(glass!)[3]).toBeLessThan(255);
    expect(new Float32Array(solid!.data, 28, 1)[0]).toBe(0);    // 物の通し番号
    expect(new Float32Array(glass!.data, 28, 1)[0]).toBe(1);
    expect(solid!.data.byteLength).toBe(solid!.nV * IFC_VERTEX_BYTES);
  });
  test('高さが z になり、大きな座標は原点の近くに寄る', async () => {
    const { elems } = await run();
    const wall = elems[0].box;
    expect(wall[5] - wall[2]).toBeCloseTo(3, 3);         // 押し出しの 3 m が高さ
    expect(wall[3] - wall[0]).toBeCloseTo(10, 3);
    expect(wall[4] - wall[1]).toBeCloseTo(0.5, 3);
    expect(Math.abs(wall[0])).toBeLessThan(1000);        // 120000 のまま Float32 に入れない
  });
  test('開口は切り抜かれる (開口のない同じ壁より面が増える)', async () => {
    const without = new TextEncoder().encode(IFC_GEOM_TEXT.replace(/#70=[^\n]*\n/, ''));
    const a = await run(), b = await run(without);
    expect(a.res!.tris).toBeGreaterThan(b.res!.tris);
  });
  test('読み止めると null', async () => {
    let n = 0;
    const { res } = await run(bytes, model().products(), false, () => n++ < 0);
    expect(res).toBeNull();
  });
  test('IFC でないものは例外か空', async () => {
    const r = await run(new TextEncoder().encode('これは IFC ではない'), [1]).catch(e => e);
    if (!(r instanceof Error)) expect(r.res!.elems).toBe(0);
  });
});

describe('最初に見せる範囲', () => {
  const e = (x: number, tris: number): IfcElem => ({ id: x, ord: 0, tris, box: [x, 0, 0, x + 1, 1, 1] });
  test('遠くの小さな印を外す', () => {
    const b = mainBox([e(0, 500), e(2, 500), e(4, 500), e(5000, 12)]);
    expect(b && b[3]).toBe(5);
  });
  test('印が無ければ全体', () => {
    expect(mainBox([e(0, 100), e(2, 100), e(4, 100), e(6, 100)])).toBeNull();
    expect(mainBox([e(0, 100), e(5000, 100)])).toBeNull();
  });
});

describe('同梱の部品', () => {
  test('全スキーマを含まない大きさに収まる', () => {
    const size = (n: string) => readFileSync('src/vendor/webifc/' + n, 'utf8').length;
    expect(size('web-ifc.wasm.br.b64.txt')).toBeLessThan(900 * 1024);
    expect(size('web-ifc.glue.br.b64.txt')).toBeLessThan(100 * 1024);
  });
});

// 【追加 0.699】0.653 のレビューの X13。非一様な拡大の置き方で、法線を逆転置で変える
const NU_IFC = (scale2: number) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('nu.ifc','2026-11-14T00:00:00',('Q'),('Q'),'t','t','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#6),#2);
#2=IFCUNITASSIGNMENT((#3));
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#4=IFCCARTESIANPOINT((0.,0.,0.));
#5=IFCAXIS2PLACEMENT3D(#4,$,$);
#6=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#5,$);
#7=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#6,$,.MODEL_VIEW.,$);
#8=IFCLOCALPLACEMENT($,#5);
#9=IFCDIRECTION((0.,0.,1.));
#10=IFCSITE('0000000000000000000010',$,'Site',$,$,#8,$,$,.ELEMENT.,$,$,$,$,$);
#15=IFCRELAGGREGATES('0000000000000000000015',$,$,$,#1,(#10));
#17=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000017',$,$,$,(#20),#10);
#20=IFCBUILDINGELEMENTPROXY('0000000000000000000020',$,'P',$,$,#8,#21,$,$);
#21=IFCPRODUCTDEFINITIONSHAPE($,$,(#22));
#22=IFCSHAPEREPRESENTATION(#7,'Body','MappedRepresentation',(#23));
#23=IFCMAPPEDITEM(#24,#30);
#24=IFCREPRESENTATIONMAP(#5,#25);
#25=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#26));
#26=IFCEXTRUDEDAREASOLID(#27,#5,#9,1.);
#27=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#28);
#28=IFCPOLYLINE((#4,#31,#32,#4));
#31=IFCCARTESIANPOINT((1.,0.));
#32=IFCCARTESIANPOINT((0.,1.));
#30=IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM($,$,#4,2.,$,${scale2},1.);
ENDSEC;
END-ISO-10303-21;
`;
describe('X13 非一様な拡大の法線', () => {
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  test('逆転置の 3×3: 回転は変えず、非一様な拡大でも面の向きに垂直のまま', () => {
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(ifcNormalMatrix(I)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const R = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];   // z 軸まわりの 90° (平行移動は見ない)
    expect(ifcNormalMatrix(R).map(v => v + 0)).toEqual([0, 1, 0, -1, 0, 0, 0, 0, 1]);
    const S = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];   // x だけ 2 倍
    const m = ifcNormalMatrix(S), e = [1, -1, 0], n = [1, 1, 0];
    const Ae = [2 * e[0], e[1], e[2]], Mn = [m[0] * n[0] + m[3] * n[1] + m[6] * n[2], m[1] * n[0] + m[4] * n[1] + m[7] * n[2], m[2] * n[0] + m[5] * n[1] + m[8] * n[2]];
    expect(dot(Ae, Mn)).toBeCloseTo(0, 12);   // 0.680 までの A n では 2.12 (レビューの表のとおり)
    expect(ifcNormalMatrix([1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])).toEqual([1, 0, 0, 2, 0, 0, 0, 0, 0]);   // 潰れた行列はそのまま
  });
  test('本物の web-ifc: 斜めの面のある三角柱を x 2 倍・y 3 倍に置いても、どの頂点の法線も三角形の辺に垂直', async () => {
    const { res, batches } = await run(new TextEncoder().encode(NU_IFC(3)), [20]);
    expect(res && res.elems).toBe(1);
    let worst = 0, tris = 0;
    for (const b of batches) {
      const f = new Float32Array(b.data), W = IFC_VERTEX_BYTES / 4;
      const P = (i: number) => [f[i * W], f[i * W + 1], f[i * W + 2]], N = (i: number) => [f[i * W + 3], f[i * W + 4], f[i * W + 5]];
      for (let k = 0; k < b.idx.length; k += 3, tris++) {
        const [p, q, r] = [P(b.idx[k]), P(b.idx[k + 1]), P(b.idx[k + 2])];
        const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        for (const v of [b.idx[k], b.idx[k + 1], b.idx[k + 2]]) for (const e of [e1, e2]) {
          const n = N(v);
          worst = Math.max(worst, Math.abs(dot(n, e)) / (Math.hypot(...n) * Math.hypot(...e)));
        }
      }
    }
    expect(tris).toBeGreaterThanOrEqual(8);
    expect(worst).toBeLessThan(1e-4);   // 0.680 までは斜めの面で 0.5 を超えた
  });
});

// 【追加 0.1112】予備の形の計算部品 geokernel を wasm に渡す (IfcAPI.Init と同じ)
describe('予備の形の計算部品 (geokernel)', () => {
  test('引き算のひと続きを調べる。外すと数えない', async () => {
    const { setIfcBooleanReserve } = await import('../../src/app/formats/ifc/ifc-geom');
    const on = await run();
    expect(on.res!.reserve).not.toBeNull();
    expect(on.res!.reserve!.checked).toBeGreaterThanOrEqual(1);   // 開口のある壁
    expect((globalThis as any).__morphBoolLast ?? null).toBeNull();
    setIfcBooleanReserve(false);
    try {
      const off = await run();
      expect(off.res!.reserve).toBeNull();
      expect(off.res!.tris).toBe(on.res!.tris);   // 縁が閉じている見本では形は同じ
    } finally { setIfcBooleanReserve(true); }
  });
  test('geokernel の export の書き換えは 1 か所', async () => {
    const { webIfcGeokernelModule } = await import('../../src/common/lib-patches.mjs');
    expect(() => webIfcGeokernelModule('(function(root) {})(x);')).toThrow(/0 か所/);
  });
});

describe('geokernel の引き算そのもの', () => {
  // vitest の読み込みは CommonJS の包みと噛み合わないので、Node の子プロセスで module として読む (画面と同じ読み方)
  test('箱から箱を引くと、閉じた形で体積が減る。グローバルには置かない', async () => {
    const { execFileSync } = await import('node:child_process');
    const script = `
      import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
      import { decodePackBytes } from './tools/pack-codec.mjs';
      import { webIfcGeokernelModule } from './src/common/lib-patches.mjs';
      const src = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/webifc/web-ifc.geokernel.br.b64.txt', 'utf8').trim(), 'base64')).toString('utf8');
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gk-')), 'gk.mjs');
      fs.writeFileSync(file, webIfcGeokernelModule(src));
      const gk = (await import('file://' + file)).default;
      const box = (x0, y0, z0, x1, y1, z1) => ({
        positions: Float64Array.from([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]),
        indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) });
      const vol = (m) => { let v = 0; const P = m.positions, I = m.indices;
        for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
          v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6; }
        return v; };
      const wall = box(0, 0, 0, 10, 0.5, 3), door = box(4, -1, 0, 5, 1.5, 2);
      const r = gk.webifcBool('DIFFERENCE', wall, door, { unitToMetre: 1 });
      console.log(JSON.stringify({ wall: vol(wall), diff: vol(r), tri: r.indices.length % 3, global: typeof globalThis.geokernel }));`;
    const out = JSON.parse(execFileSync((await import('node:process')).execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }).trim().split('\n').pop()!);
    expect(out.wall).toBeCloseTo(15, 6);
    expect(out.diff).toBeCloseTo(14, 6);
    expect(out.tri).toBe(0);
    expect(out.global).toBe('undefined');
  });
});
