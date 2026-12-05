// @vitest-environment happy-dom
// 【追加 0.568】読み取りの安全網。整理する前のコード (0.567) で、進み具合の呼ばれた列・alive を見た回数・cancel の回数・結果を記録した。
// 共通の土台に移した後も、この記録と同じになることを確かめる。
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { readIfc } from '../../src/app/formats/ifc/ifc-read';

function spy(f: File | Blob, n: { cancel: number }) {
  const orig = f.stream.bind(f);
  (f as any).stream = () => {
    const s = orig();
    const g = s.getReader.bind(s);
    (s as any).getReader = () => {
      const r = g();
      const c = r.cancel.bind(r);
      (r as any).cancel = (x: unknown) => { n.cancel++; return c(x); };
      return r;
    };
    return s;
  };
  return f;
}
function makeLas(n: number) {
  const recLen = 20;
  const buf = new ArrayBuffer(227 + n * recLen);
  const dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, 2);
  dv.setUint16(94, 227, true); dv.setUint32(96, 227, true); dv.setUint32(100, 0, true);
  dv.setUint8(104, 0); dv.setUint16(105, recLen, true); dv.setUint32(107, n, true);
  [0.001, 0.001, 0.001].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  for (let i = 0; i < Math.min(n, 2000); i++) dv.setInt32(227 + i * recLen, i * 1000, true);
  return new Uint8Array(buf);
}
const plyBin = () => {
  const head = 'ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n';
  const f = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  return new Uint8Array([...new TextEncoder().encode(head), ...new Uint8Array(f.buffer)]);
};
const pcdBin = () => {
  const head = 'FIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nPOINTS 3\nDATA binary\n';
  const f = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  return new Uint8Array([...new TextEncoder().encode(head), ...new Uint8Array(f.buffer)]);
};
const CASES: Record<string, () => File> = {
  'las': () => new File([makeLas(10) as BlobPart], 'a.las'),
  'las (2 ブロック)': () => new File([makeLas(210000) as BlobPart], 'a.las'),
  'csv': () => new File(['x,y,z\n1,2,3\n4,5,6\nbad,bad,bad\n7,8,9'], 'a.csv'),
  'xyz': () => new File(['1 2 3\n4 5 6\n'], 'a.xyz'),
  'pts': () => new File(['2\n1 2 3 10 1 2 3\n4 5 6 20 4 5 6\n'], 'a.pts'),
  'ply ascii': () => new File(['ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n4 5 6\n'], 'a.ply'),
  'ply ascii (余りの行で打ち切る)': () => new File(['ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n4 5 6\n7 8 9\n'], 'a.ply'),
  'ply binary': () => new File([plyBin() as BlobPart], 'a.ply'),
  'pcd ascii': () => new File(['FIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nPOINTS 2\nDATA ascii\n1 2 3\n\n4 5 6\n'], 'a.pcd'),
  'pcd binary': () => new File([pcdBin() as BlobPart], 'a.pcd'),
  'obj': () => new File(['# c\nv 1 2 3\nv 4 5 6 0.5 0.5 0.5\nf 1 2 3\nv 7 8 9'], 'a.obj'),
  'ptx': () => new File(['2\n1\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n1 2 3 0.5\n0 0 0 0\n'], 'a.ptx'),
};
const summary = (ps: any) => ps && { n: ps.n, total: ps.total, format: ps.format, notes: ps.notes, pos: Array.from(ps.pos).slice(0, 12) };

describe('点群', () => {
  for (const [name, mk] of Object.entries(CASES)) {
    test(name + ': 進み具合・alive・cancel・結果', async () => {
      const cnt = { cancel: 0 }; let alive = 0;
      const calls: [number, string][] = [];
      const ps = await PointRead.read(spy(mk(), cnt) as File, { alive: () => { alive++; return true; }, progress: (f, s) => calls.push([f, s]) });
      expect({ calls, alive, cancel: cnt.cancel, ps: summary(ps) }).toMatchSnapshot();
    });
    test(name + ': 最初から中断なら null', async () => {
      const cnt = { cancel: 0 }; let alive = 0;
      const calls: unknown[] = [];
      const ps = await PointRead.read(spy(mk(), cnt) as File, { alive: () => { alive++; return false; }, progress: (f, s) => calls.push([f, s]) });
      expect({ isNull: ps === null, calls, alive, cancel: cnt.cancel }).toMatchSnapshot();
    });
  }
  test('2 ブロックの途中で中断すると、次のブロックを読まない', async () => {
    let alive = 0; const calls: number[] = [];
    const ps = await PointRead.read(CASES['las (2 ブロック)'](), { alive: () => ++alive < 2, progress: f => calls.push(f) });
    expect(ps).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('LandXML の流し読み', () => {
  const big = '<LandXML><Surfaces><Surface name="S"><Definition><Pnts>' + '<P id="1">1 2 3</P>'.repeat(500000) + '</Pnts></Definition></Surface></Surfaces></LandXML>';
  test('進み具合と alive と結果', async () => {
    const cnt = { cancel: 0 }; let alive = 0; const calls: [number, string][] = [];
    const r: any = await LandXmlDraw.scan(spy(new File([big], 'a.xml'), cnt) as File, () => { alive++; return true; }, (f, s) => calls.push([f, s]));
    expect({ calls, alive, cancel: cnt.cancel, tins: r.tins.length, n: r.tins[0].n }).toMatchSnapshot();
  });
  test('中断すると null で cancel する', async () => {
    const cnt = { cancel: 0 };
    const r = await LandXmlDraw.scan(spy(new File([big], 'a.xml'), cnt) as File, () => false, () => {});
    expect({ r, cancel: cnt.cancel }).toMatchSnapshot();
  });
});

describe('IFC', () => {
  const pad = '#1=IFCPROJECT(\'a\',$,\'P\',$,$,$,$,$,$);\n';
  const big = 'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n' + pad.repeat(200000) + 'ENDSEC;\nEND-ISO-10303-21;\n';
  // 進み具合は割合で比べる (0.571 で (読んだ量, 全体) から (割合, 文) に変えるため)
  const frac = (a: number, b: unknown) => (typeof b === 'number' ? a / b : a);
  test('進み具合と alive', async () => {
    let alive = 0; const calls: number[] = [];
    const m = await readIfc(new Blob([big]), 'utf-8', () => { alive++; return true; }, ((a: number, b: unknown) => calls.push(frac(a, b))) as any);
    expect({ calls, alive, ok: !!m }).toMatchSnapshot();
  });
  test('中断すると null', async () => {
    expect(await readIfc(new Blob([big]), 'utf-8', () => false)).toBeNull();
  });
});
