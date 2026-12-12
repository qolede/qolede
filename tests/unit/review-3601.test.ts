// @vitest-environment happy-dom
// 55 回目のコード全体レビュー 0.3601 (速さ 6/10: 3D・点群・地図) の試験
import { describe, it, expect } from 'vitest';
import { readMesh } from '../../src/mesh';
import { XyzGrid } from '../../src/app/formats/geo/grid-read';

const enc = (s: string) => new TextEncoder().encode(s);
const edgeCount = (r: any) => (r.geometry.edges || []).reduce((s: number, e: any) => s + e.positions.length / 6, 0);

describe('R1 3D の輪郭線 (featureEdges) の辺の表', () => {
  it('立方体: 12 本の角の辺だけ (面の対角線は出さない)', async () => {
    const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map(p => 'v ' + p.join(' '));
    const f = ['f 1 4 3 2', 'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8'];
    const r: any = await readMesh(enc([...v, ...f].join('\n')));
    expect(edgeCount(r)).toBe(12);
  });
  it('1 枚の三角形は 3 本の境界の辺。重なった頂点はつなぐ', async () => {
    const stl = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex 1 0 0\nvertex 1 1 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a';
    const r: any = await readMesh(enc(stl));
    expect(edgeCount(r)).toBe(4);   // 平らな 2 枚: 共有の対角線は出さず、外周の 4 本
  });
  it('つながらない三角形がたくさん (表を何度か広げる) でも、辺の数と並びが見つけた順', async () => {
    const st = ['solid r'];
    for (let i = 0; i < 3000; i++) st.push(`facet normal 0 0 1\nouter loop\nvertex ${i * 3} 0 0\nvertex ${i * 3 + 1} 0 0\nvertex ${i * 3} 1 0\nendloop\nendfacet`);
    st.push('endsolid r');
    const r: any = await readMesh(enc(st.join('\n')));
    expect(edgeCount(r)).toBe(9000);
    const p = r.geometry.edges[0].positions;
    // 1 つ目の三角形の 3 本 (0-1, 1-2, 2-0) が最初に並ぶ (Map の順と同じ)
    expect(p[0]).toBeCloseTo(p[9], 5);
    expect(p[3]).toBeCloseTo(p[6], 5);
  });
});

describe('R2 文字の格子 (X・Y・Z) の行の速い道', () => {
  const read = (text: string) => { const g = new XyzGrid(); g.push(text); const d = g.finish(); return { g, d }; };
  it('区切り (空白・カンマ・タブ・セミコロン・CR) と先頭の通し番号の列', () => {
    const rows: string[] = [];
    let k = 1;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) rows.push(`${k++},${(i * 0.5).toFixed(1)};${(j * 0.5).toFixed(1)}\t${i + j * 10}.25\r`);
    const { g, d } = read(rows.join('\n'));
    expect(d!.nx).toBe(4); expect(d!.ny).toBe(4);
    expect(g.skipped).toBe(0);
    expect(Array.from(d!.z.slice(0, 4))).toEqual([30.25, 31.25, 32.25, 33.25]);   // 北 (y の大きい) 行が先
  });
  it('# の行・全角の数・読めない語は今までどおり飛ばす', () => {
    const rows = ['# x y z', '０ 0 1'];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) rows.push(`${i} ${j} ${i * j}`);
    rows.push('abc def', '1 2');
    const { g, d } = read(rows.join('\n'));
    expect(d!.nx).toBe(3);
    expect(g.skipped).toBe(4);
  });
});
