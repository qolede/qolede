// .ppt の予備の読み取り: 置き場所でない図形の字の大きさと、式を参照する輪郭。中身は作りもの
import { expect, test } from 'vitest';
import { buildCfb } from '../fixtures/msg-make.mjs';
import { pptOpen, pptSvg } from '../../src/app/formats/office/ppt-wasm';

const u16 = (v: number) => [v & 255, v >> 8 & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];
const rec = (verInst: number, type: number, body: number[]) => [...u16(verInst), ...u16(type), ...u32(body.length), ...body];
const NOW = new Date(2026, 0, 2, 3, 4, 5);

/** 図形 1 つ。props は [番号, 値, 複合の中身?] */
function shape(kind: number, props: [number, number, number[]?][], text?: number[]) {
  const table = props.flatMap(([id, v, d]) => [...u16(d ? id | 0xC000 : id), ...u32(d ? d.length : v)]);
  return rec(0x0F, 0xF004, [
    ...rec(2 | kind << 4, 0xF00A, [...u32(1025), ...u32(0x0A00)]),
    ...rec(3 | props.length << 4, 0xF00B, [...table, ...props.flatMap(p => p[2] ?? [])]),
    ...rec(0, 0xF010, [...u16(100), ...u16(100), ...u16(1100), ...u16(600)]),
    ...(text ? rec(0x0F, 0xF00D, text) : []),
  ]);
}
/** 「その他の文字」のマスターの書式 (段 1 つ、大きさだけ) */
const other = (size: number) => rec(4 << 4, 0x0FA3, [...u16(1), ...u32(0), ...u32(0x20000), ...u16(size)]);

async function render(shapes: number[], envSize?: number) {
  const slide = rec(0x0F, 0x03EE, rec(0x0F, 0x040C, rec(0x0F, 0xF002, rec(0x0F, 0xF003, [...rec(0x0F, 0xF004, rec(2, 0xF00A, [...u32(1024), ...u32(0x0005)])), ...shapes]))));
  const doc = rec(0x0F, 0x03E8, [...rec(1, 0x03E9, [...u32(5760), ...u32(4320), ...new Array(32).fill(0)]), ...rec(0x0F, 0x03F2, envSize ? other(envSize) : [])]);
  const dirAt = slide.length + doc.length;
  const dir = rec(0, 0x1772, [...u32(2 << 20 | 1), ...u32(slide.length), ...u32(0)]);
  const edit = rec(0, 0x0FF5, [...u32(0), ...u16(0), 0, 3, ...u32(0), ...u32(dirAt), ...u32(1), ...u32(3), ...u16(0), ...u16(0)]);
  const cu = rec(0, 0x0FF6, [...u32(0x14), ...u32(0xE391C05F), ...u32(dirAt + dir.length)]);
  const file = buildCfb({ 'PowerPoint Document': Buffer.from([...slide, ...doc, ...dir, ...edit]), 'Current User': Buffer.from(cu) }) as Buffer;
  const r = await pptOpen(new Uint8Array(file));
  if (!r.ok) throw new Error('開けない');
  return (await pptSvg(0, 0, NOW))!;
}

test('大きさの指定が無い字は、文書の「その他の文字」の大きさ', async () => {
  const text = [...rec(0, 0x0F9F, u32(4)), ...rec(0, 0x0FA8, [...Buffer.from('abc')])];
  const svg = await render(shape(1, [], text), 10);
  expect(svg).toContain('font-size:80px');
  expect(svg).not.toContain('font-size:144px');
});

test('頂点の値 0x80000000 + n は式 n の値', async () => {
  const arr = (n: number, cb: number, body: number[]) => [...u16(n), ...u16(n), ...u16(cb), ...body];
  const R = 0x80000000;
  const verts = arr(4, 8, [0, 0, R, 0, R, 1000, 0, 1000].flatMap(u32));
  const segs = arr(4, 2, [0x4000, 0x0003, 0x6001, 0x8000].flatMap(u16));
  const guides = arr(1, 8, [0x2000, 0x147, 0, 0].flatMap(u16));   // 調整値 1 + 0 − 0
  const svg = await render(shape(100, [[0x142, 1000], [0x143, 1000], [0x145, 0, verts], [0x146, 0, segs], [0x147, 500], [0x156, 0, guides]]));
  expect(svg).toContain('L500,0');
});

test('字のある段落は、字の並びの大きさだけで行の高さを決める', async () => {
  const text = [...rec(0, 0x0F9F, u32(4)), ...rec(0, 0x0FA8, [...Buffer.from('abc')])];
  const svg = await render(shape(1, [], text), 36);
  expect(svg).toMatch(/<p style="[^"]*line-height:1\.200;[^"]*font-size:0px"><span style="font-size:288px/);
});

test('「その他の文字」の書式は、字の種類が 4 の時だけ', async () => {
  const text = [...rec(0, 0x0F9F, u32(1)), ...rec(0, 0x0FA8, [...Buffer.from('abc')])];
  const other = await render(shape(1, [], [...rec(0, 0x0F9F, u32(4)), ...rec(0, 0x0FA8, [...Buffer.from('abc')])]), 10);
  expect(other).toContain('font-size:80px');
  expect(await render(shape(1, [], text), 10)).toContain('<span style="font-size:80px');   // マスターが無ければ、今までどおり文書の書式が下地
});

test('曲がるコネクタの矢じりは、端の線分の向き', async () => {
  const svg = await render(shape(34, [[0x1D1, 1]]));
  // 終点 (1000,500) に左から入る。矢じりの底の 2 点は x が同じで、終点より左
  const m = svg.match(/<path d="M([\d.]+),([\d.]+) L([\d.]+),([\d.]+) L([\d.]+),([\d.]+) Z"/)!;
  expect(Number(m[3])).toBeCloseTo(Number(m[5]), 1);
  expect(Number(m[3])).toBeLessThan(Number(m[1]));
  expect(Number(m[2])).toBeCloseTo(500, 0);
});

// マスターの並びだけがあり、スライドの並びが無いひな形 (.pot) は、古い形式とは言わない
test('スライドの無いひな形', async () => {
  const master = rec(0x0F, 0x03F8, []);
  const list = rec(0x1F, 0x0FF0, rec(0, 0x03F3, [...u32(2), ...u32(0), ...u32(0), ...u32(0x80000000), ...u32(0)]));
  const doc = rec(0x0F, 0x03E8, [...rec(1, 0x03E9, [...u32(5760), ...u32(4320), ...new Array(32).fill(0)]), ...list]);
  const dirAt = doc.length + master.length;
  const dir = rec(0, 0x1772, [...u32(2 << 20 | 1), ...u32(0), ...u32(doc.length)]);
  const edit = rec(0, 0x0FF5, [...u32(0), ...u16(0), 0, 3, ...u32(0), ...u32(dirAt), ...u32(1), ...u32(3), ...u16(0), ...u16(0)]);
  const cu = rec(0, 0x0FF6, [...u32(0x14), ...u32(0xE391C05F), ...u32(dirAt + dir.length)]);
  const file = buildCfb({ 'PowerPoint Document': Buffer.from([...doc, ...master, ...dir, ...edit]), 'Current User': Buffer.from(cu) }) as Buffer;
  expect(await pptOpen(new Uint8Array(file))).toMatchObject({ ok: 0, err: 'empty_template' });
});
