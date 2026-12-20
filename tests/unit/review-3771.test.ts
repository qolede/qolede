// 51 回目のコード全体レビュー 0.3771 (速さ 2/10: 図面の読み) の試験
import { describe, it, expect } from 'vitest';
import { DwgBitReader } from '../../src/cad-engine/dwg-bits';
// 【変更 0.10972】AP202 の読みは Rust (sxf_ap202/doc.rs) に移した。前の書き方の関数は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-10972/sxf-p21';
import { DxfReader } from '../../src/cad-engine/dxf';
import { FormatError } from '../../src/common/errors';
/** 【追加 0.10860】OBJECTS などの読み (dxf_objects.rs) を、節 sec の群コードだけの図面で受け取る */
const objectsOf = (codes: { code: number; value: string }[], sec = 'OBJECTS') => (DxfReader.splitCodes([{ code: 0, value: 'SECTION' }, { code: 2, value: sec }, ...codes, { code: 0, value: 'ENDSEC' }, { code: 0, value: 'EOF' }]) as any).objects;

const rnd = (seed: number) => () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;

describe('R1 DwgBitReader のスクラッチを読み手のすべてで 1 つに', () => {
  it('2 つの読み手を交互に読んでも RD の値はそれぞれ正しい', () => {
    const mk = (v: number[]) => { const b = new Uint8Array(v.length * 8); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setFloat64(i * 8, x, true)); return new DwgBitReader(b); };
    const a = mk([1.5, -2.25, 1e300]), b = mk([Math.PI, 0, -0]);
    expect([a.readRD(), b.readRD(), a.readRD(), b.readRD(), a.readRD(), b.readRD()]).toEqual([1.5, Math.PI, -2.25, 0, 1e300, -0]);
  });
});

describe('R2 readByteRun は readUnsignedByte を n 回と同じ', () => {
  it('ビットの位置 0〜7 と長さいろいろ', () => {
    const r = rnd(7);
    const data = Uint8Array.from({ length: 300 }, () => (r() * 256) | 0);
    for (let s = 0; s < 8; s++) for (const n of [0, 1, 2, 31, 200]) {
      const a = new DwgBitReader(data, s), b = new DwgBitReader(data, s);
      const ref = Array.from({ length: n }, () => a.readUnsignedByte());
      expect(Array.from(b.readByteRun(n))).toEqual(ref);
      expect(b.position()).toBe(a.position());
    }
  });
  it('足りなければ読めるだけ進めて FormatError (1 バイトずつ読んだときと同じ位置)', () => {
    const data = new Uint8Array(10);
    const a = new DwgBitReader(data, 3), b = new DwgBitReader(data, 3);
    try { for (;;) a.readUnsignedByte(); } catch { /* 終わり */ }
    expect(() => b.readByteRun(20)).toThrow(FormatError);
    expect(b.position()).toBe(a.position());
  });
});

describe('R3 P21 の参照の拾い方 (先に指す順に並べる)', () => {
  // 0.3761 までの拾い方
  const oldRefs = (params: string[]) => { const out: number[] = []; for (const p of params) { const t = p.replace(/'(?:[^']|'')*'/g, ''); for (const m of t.matchAll(/#(\d+)/g)) out.push(Number(m[1])); } return out; };
  const order = (insts: { id: number; params: string[] }[]) => {
    const map = new Map(insts.map(i => [i.id, { id: i.id, name: 'X', params: i.params }]));
    P21Ap202Parser.referencedFirst(map as never);
    return [...map.keys()];
  };
  const oldOrder = (insts: { id: number; params: string[] }[]) => {
    const map = new Map(insts.map(i => [i.id, i])), st = new Map<number, number>(), out: number[] = [];
    for (const root of map.values()) {
      if (st.has(root.id)) continue;
      const stack = [{ inst: root, refs: oldRefs(root.params), i: 0 }]; st.set(root.id, 1);
      while (stack.length) { const top = stack[stack.length - 1]; if (top.i < top.refs.length) { const id = top.refs[top.i++], nx = map.get(id); if (nx && !st.has(id)) { st.set(id, 1); stack.push({ inst: nx, refs: oldRefs(nx.params), i: 0 }); } } else { stack.pop(); out.push(top.inst.id); } }
    }
    return out;
  };
  it('引用符・## ・桁の多い数・# の無い引数', () => {
    const insts = [
      { id: 1, params: ["'#5'", '(#3,#2)', '##4', '$'] },
      { id: 2, params: ["'a''#6'", '#6'] },
      { id: 3, params: ['#0007', '#99999999999999999999'] },
      { id: 4, params: ['1.0', '.T.'] }, { id: 5, params: ['#1'] }, { id: 6, params: ["'it''s'", "#4"] }, { id: 7, params: ["'unterminated #2"] },
    ];
    expect(order(insts)).toEqual(oldOrder(insts));
  });
  it('乱数の引数 2,000 組で 0.3761 と同じ順', () => {
    const r = rnd(11), ch = "#0123456789'(),$ .A";
    for (let k = 0; k < 2000; k++) {
      const insts = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, params: Array.from({ length: 3 }, () => Array.from({ length: (r() * 12) | 0 }, () => ch[(r() * ch.length) | 0]).join('').replace(/#(?=\d)/g, () => '#' + ((r() * 7) | 0))) }));
      expect(order(insts)).toEqual(oldOrder(insts));
    }
  });
});

describe('R4 DXF の ACDSDATA の 16 進', () => {
  const codes = (hex: string[], size?: number) => [
    { code: 0, value: 'ACDSRECORD' }, { code: 320, value: 'a1' }, { code: 2, value: 'ASM_Data' },
    ...(size !== undefined ? [{ code: 94, value: String(size) }] : []),
    ...hex.map(v => ({ code: 310, value: v })), { code: 0, value: 'ENDSEC' },
  ];
  const old = (h: string, size: number) => { const n = Math.min(size || h.length / 2, h.length >> 1); const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = parseInt(h.substr(2 * i, 2), 16); return Array.from(u); };
  it('大文字・小文字・16 進でない字が混じるときも parseInt と同じ', () => {
    for (const h of [['00FFab10'], ['0g1G'], [' 1-1+1'], ['ZZ', '7f'], ['１２AB']]) {
      const m = (objectsOf(codes(h), 'ACDSDATA').acds as Map<string, Uint8Array>);
      expect(Array.from(m.get('A1')!)).toEqual(old(h.map(s => s.trim()).join(''), 0));
    }
    expect(Array.from((objectsOf(codes(['0102030405'], 3), 'ACDSDATA').acds as Map<string, Uint8Array>).get('A1')!)).toEqual([1, 2, 3]);
  });
});
