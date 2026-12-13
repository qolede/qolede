// @vitest-environment happy-dom
// 【追加 0.4541】71 回目のコード全体レビュー (速さ 1/2)。
//   R1 実線のポリラインで、前に引いた点から縦横とも 0.4 画素未満の頂点を引かない (端と円弧のつなぎは同じ。破線・印刷では間引かない)
//   R2 レイヤ・色・線種の一覧と写真の並べ替えを Intl.Collator で (localeCompare に言語と numeric を渡すと遅い。並びは同じ)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const TABLES = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LTYPE', '0', 'LTYPE', '2', 'DASHED', '70', '0', '3', '', '72', '65', '73', '2', '40', '10', '49', '6', '49', '-4', '0', 'ENDTAB', '0', 'ENDSEC'];
const dxf = (ents: string[]) => DxfReader.parse(enc([...TABLES, '0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF', ''].join('\n')), 'a.dxf');

function fakeCanvas(log: unknown[][]) {
  const ctx: any = new Proxy({}, {
    get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : (k === 'canvas' ? fake : (...a: unknown[]) => { log.push([k, ...a]); return undefined; })),
    set: (t: any, k: string, v: any) => { t[k] = v; return true; },
  });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}
/** 1000 × 1000 の範囲に、細かい頂点 (0.01 刻みのぎざぎざ) を n 個並べたポリライン。最後の頂点は (1000, 1000) */
function zigzag(n: number, extra: string[] = [], bulgeAt = -1) {
  const v: string[] = [];
  for (let i = 0; i < n; i++) {
    v.push('10', String(i * 0.01), '20', String(i % 2 ? 0.01 : 0));
    if (i === bulgeAt) v.push('42', '1');
  }
  v.push('10', '1000', '20', '1000');
  return ['0', 'LWPOLYLINE', '8', '0', ...extra, '90', String(n + 1), '70', '128', ...v];
}
async function paths(ents: string[]) {
  const doc: any = await dxf(ents);
  const log: unknown[][] = [];
  const r: any = new CadRenderer(fakeCanvas(log), true);
  r.render(doc); log.length = 0; r.draw();
  return log;
}

describe('R1 ポリラインの画素の中の頂点を引かない', () => {
  test('実線: 1 画素に重なる 2000 頂点はほとんど引かず、最後の頂点は必ず引く', async () => {
    const log = await paths(zigzag(2000));
    const lines = log.filter(l => l[0] === 'lineTo');
    expect(lines.length).toBeLessThan(50);   // ぎざぎざの幅 20 は画面で十数画素
    const last = lines[lines.length - 1] as number[];
    const first = log.find(l => l[0] === 'moveTo') as number[];
    expect(last[1]).toBeGreaterThan(first[1] + 100);   // (1000, 1000) は右上
    expect(last[2]).toBeLessThan(first[2] - 100);
  });
  test('破線では間引かない (模様の位相が長さで決まる)', async () => {
    const log = await paths(zigzag(2000, ['6', 'DASHED']));
    expect(log.filter(l => l[0] === 'lineTo').length).toBe(2000);
  });
  test('円弧 (ふくらみ) の前に送った頂点を引いてからつなぐ', async () => {
    const log = await paths(zigzag(300, [], 200));
    const k = log.findIndex(l => l[0] === 'arc');
    expect(k).toBeGreaterThan(0);
    expect(log[k - 1][0]).toBe('lineTo');   // 送った頂点 (円弧の始まり) を引いてから arc
  });
  test('間引かないときと同じ所で終わる (閉じたポリラインは closePath)', async () => {
    const a = await paths(['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1', '10', '0', '20', '0', '10', '0.001', '20', '0', '10', '100', '20', '0', '10', '100', '20', '50']);
    expect(a.filter(l => l[0] === 'closePath').length).toBe(1);
    expect(a.filter(l => l[0] === 'lineTo').length).toBe(3);   // 0.001 の頂点だけ飛ばす (閉じる辺の (0, 0) も引く。間引かなければ 4)
  });
});

describe('R2 名前の並べ方', () => {
  test('Intl.Collator と localeCompare(…, ja, numeric) は同じ並び', () => {
    const names = ['A10', 'A2', 'あ', 'ア', 'a1', '壁', '0', '_x', 'B-1', 'b-01', '図面2', '図面10', 'ｶ', 'カ'];
    const c = new Intl.Collator('ja', { numeric: true });
    expect([...names].sort(c.compare)).toEqual([...names].sort((a, b) => a.localeCompare(b, 'ja', { numeric: true })));
  });
});
