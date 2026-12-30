// 【追加 0.13011】.doc の内蔵の読み取り: 図の切り取り・明るさ・コントラスト・白黒、字の効果、文字の種類の付いた書体名。中身は作りもの
import { expect, test } from 'vitest';
import { withKernels } from '../../src/common/wasm/kernels';
import { fontStack } from '../../src/office-core/common/prelude';

const u16 = (v: number) => [v & 255, v >> 8 & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];

test('図の性質を読む', () => {
  const props = [[0x0100, 0x4000], [0x0103, 0x8000], [0x0108, 0x4CCD], [0x0109, 0x599A], [0x013F, 0x00060004]];
  const fopt = [...u16(3 | props.length << 4), ...u16(0xF00B), ...u32(props.length * 6), ...props.flatMap(([id, v]) => [...u16(id), ...u32(v)])];
  const picf = new Uint8Array(68 + fopt.length);
  picf.set([...u32(picf.length), ...u16(68), ...u16(0x64)]);
  picf.set(fopt, 68);
  let out: number[] = [];
  withKernels((k, put) => {
    const p = put(picf), o = put(new Uint8Array(Float64Array.from([0, picf.length]).buffer));
    k.doc_pic_fx(p.ptr, p.len, o.ptr, 1);
    out = Array.from(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0));
    k.f64_free();
  });
  expect(out[0]).toBe(0.25);
  expect(out[3]).toBe(0.5);
  expect(out[4]).toBeCloseTo(0.3, 3);
  expect(out[5]).toBeCloseTo(0.7, 3);
  expect(out[6]).toBe(1);
  expect(out[7]).toBe(-1);
});

test('浮き出し・影・中抜き・大文字の指定を指図にする', () => {
  const b = new Uint8Array([0x58, 0x08, 1, 0x39, 0x08, 1, 0x38, 0x08, 1, 0x3A, 0x08, 1, 0x3B, 0x08, 1]);
  let out: number[] = [];
  withKernels((k, put) => {
    const p = put(b);
    k.doc_sprm_ops(p.ptr, p.len, 0, 0);
    out = Array.from(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0));
    k.f64_free();
  });
  expect([out[1], out[5], out[9], out[13], out[17]]).toEqual([31, 32, 33, 34, 35]);
});

test('書体の名前の末尾の文字の種類を除いた名前を次の候補にする', () => {
  expect(fontStack(['Times New Roman Cyr'])).toContain('"Times New Roman Cyr", "Times New Roman"');
  expect(fontStack(['Arial CE'])).toContain('"Arial"');
});
