// 【追加 0.13271】.ppt の台形と、識別子が 2 つの PNG の手直し。中身は作りもの
import { expect, test } from 'vitest';
import { buildCfb } from '../fixtures/msg-make.mjs';
import { pptRepair } from '../../src/app/formats/office/ppt-wasm';
import { readCfb } from '../../src/office-core/common/cfb';
import { metafileSvg } from '../../src/office-core/common/metafile';

const u16 = (v: number) => [v & 255, v >> 8 & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];
const rec = (verInst: number, type: number, body: number[]) => [...u16(verInst), ...u16(type), ...u32(body.length), ...body];
const fopt = (ps: [number, number][]) => rec(3 | ps.length << 4, 0xF00B, ps.flatMap(([id, v]) => [...u16(id), ...u32(v)]));
const shape = (kind: number, ps: [number, number][]) => rec(0x0F, 0xF004, [...rec(2 | kind << 4, 0xF00A, [...u32(1025), ...u32(0x0A00)]), ...fopt(ps)]);

function make(shapes: number[], pictures?: number[]) {
  const slide = rec(0x0F, 0x03EE, rec(0x0F, 0x040C, rec(0x0F, 0xF002, shapes)));
  const dir = rec(0, 0x1772, [...u32(1 << 20 | 1), ...u32(0)]);
  const edit = rec(0, 0x0FF5, [...u32(0), ...u16(0), 0, 3, ...u32(0), ...u32(slide.length), ...u32(1), ...u32(2), ...u16(0), ...u16(0)]);
  const cu = rec(0, 0x0FF6, [...u32(0x14), ...u32(0xE391C05F), ...u32(slide.length + dir.length)]);
  return buildCfb({ 'PowerPoint Document': Buffer.from([...slide, ...dir, ...edit]), 'Current User': Buffer.from(cu), ...(pictures ? { Pictures: Buffer.from(pictures) } : {}) }) as Buffer;
}
const run = async (f: Buffer) => readCfb(await pptRepair(new Uint8Array(f).slice().buffer, false));

test('台形は、上の辺が長い自由な形にする', async () => {
  const d = Buffer.from((await run(make(shape(8, [[0x147, 3600]])))).stream('PowerPoint Document')!);
  const has = (p: number[]) => d.indexOf(Buffer.from(p)) >= 0;
  expect(has([...u16(2), ...u16(0xF00A)])).toBe(true);
  expect(has([...u32(0), ...u32(0), ...u32(21600), ...u32(0), ...u32(18000), ...u32(21600), ...u32(3600), ...u32(21600)])).toBe(true);
  expect(has([...u16(0x147), ...u32(3600)])).toBe(false);
});

test('識別子が 2 つの PNG は 1 つにする。記録の長さは変えない', async () => {
  const png = [0x89, 0x50, 0x4E, 0x47, 1, 2, 3];
  const pic = rec(0x6E1 << 4, 0xF01E, [...new Array(16).fill(0xAA), ...new Array(16).fill(0xBB), 0xFF, ...png]);
  const next = rec(0x6E0 << 4, 0xF01E, [...new Array(17).fill(0xCC), ...png]);
  const out = (await run(make(shape(1, []), [...pic, ...next]))).stream('Pictures')!;
  const want = [...rec(0x6E0 << 4, 0xF01E, [...new Array(16).fill(0xAA), 0xFF, ...png, ...new Array(16).fill(0)]), ...next];
  expect([...out.subarray(0, want.length)]).toEqual(want);
});

test('WMF の文字の種類 0 で、高いバイトが 0xC0 以上だけなら欧文で読む', () => {
  const r = (fn: number, body: number[]) => { const b = body.length % 2 ? [...body, 0] : body; return [...u32(3 + b.length / 2), ...u16(fn), ...b]; };
  const font = r(0x02FB, [...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(400), 0, 0, 0, 0, 0, 0, 0, 0, ...new Array(32).fill(0)]);
  const text = (bytes: number[]) => r(0x0521, [...u16(bytes.length), ...bytes, ...(bytes.length % 2 ? [0] : []), ...u16(50), ...u16(10)]);
  const recs = [...r(0x020C, [...u16(100), ...u16(200)]), ...font, ...r(0x012D, u16(0)), ...text([0x52, 0xE9, 0x67, 0x69, 0x6D, 0x65]), ...text([0x93, 0xFA, 0x96, 0x7B]), ...r(0, [])];
  const wmf = new Uint8Array([...u16(1), ...u16(9), ...u16(0x300), ...u32((18 + recs.length) / 2), ...u16(1), ...u32(30), ...u16(0), ...recs]);
  const svg = metafileSvg(wmf, 'wmf')!;
  expect(svg).toContain('>Régime<');
  expect(svg).toContain('>日本<');
});
