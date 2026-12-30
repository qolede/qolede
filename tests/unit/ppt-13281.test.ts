// 【追加 0.13281】.ppt の上付き・下付きの控えと、番号の形の欄が無い自動の番号の手直し。中身は作りもの
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { buildCfb } from '../fixtures/msg-make.mjs';
import { pptRepair } from '../../src/app/formats/office/ppt-wasm';
import { readCfb } from '../../src/office-core/common/cfb';
import { PPT_SCRIPT, applyPptScript } from '../../src/common/lib-patches.mjs';
import { decodePack } from '../../tools/pack-codec.mjs';

const u16 = (v: number) => [v & 255, v >> 8 & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];
const rec = (verInst: number, type: number, body: number[]) => [...u16(verInst), ...u16(type), ...u32(body.length), ...body];
const wide = (s: string) => [...s].flatMap(c => u16(c.charCodeAt(0)));

// 文字の枠 1 つと、___PPT9 の塊 (StyleTextProp9Atom) を持つスライドだけの .ppt
function make(text: string, runs: [number, number][], pf9: number[]) {
  const style = [...u32(text.length + 1), ...u16(0), ...u32(0), ...runs.flatMap(([n, pos]) => [...u32(n), ...u32(0x80000), ...u16(pos)])];
  const box = rec(0x0F, 0xF00D, [...rec(0, 0x0F9F, u32(4)), ...rec(0, 0x0FA0, wide(text)), ...rec(0, 0x0FA1, style)]);
  const tags = rec(0x0F, 0x1388, rec(0x0F, 0x138A, [...rec(0, 0x0FBA, wide('___PPT9')), ...rec(0, 0x138B, rec(0, 0x0FAC, pf9))]));
  const shape = rec(0x0F, 0xF004, [...rec(2 | 1 << 4, 0xF00A, [...u32(1025), ...u32(0x0A00)]), ...box, ...rec(0x0F, 0xF011, tags)]);
  const slide = rec(0x0F, 0x03EE, rec(0x0F, 0x040C, rec(0x0F, 0xF002, shape)));
  const dir = rec(0, 0x1772, [...u32(1 << 20 | 1), ...u32(0)]);
  const edit = rec(0, 0x0FF5, [...u32(0), ...u16(0), 0, 3, ...u32(0), ...u32(slide.length), ...u32(1), ...u32(2), ...u16(0), ...u16(0)]);
  const cu = rec(0, 0x0FF6, [...u32(0x14), ...u32(0xE391C05F), ...u32(slide.length + dir.length)]);
  return buildCfb({ 'PowerPoint Document': Buffer.from([...slide, ...dir, ...edit]), 'Current User': Buffer.from(cu) }) as Buffer;
}
const repair = async (f: Buffer) => Buffer.from(await pptRepair(new Uint8Array(f).slice().buffer, false));
const marks = (f: Buffer) => f.subarray(-4).toString() === 'QDPS' ? JSON.parse(f.subarray(f.length - 8 - f.readUInt32LE(f.length - 8), -8).toString()) : null;
/* 番号の形の欄が無い組 (自動の番号を使う) と、欄のある組 */
const bare = [...u32(0x0200_0000), ...u16(1), ...u32(0), ...u32(0)];
const full = [...u32(0x0300_0000), ...u16(1), ...u16(1), ...u16(5), ...u32(0), ...u32(0)];

test('上付き・下付きの段落の控えを、文書の後ろに付ける', async () => {
  const out = await repair(make('m3\rH2O', [[1, 0], [1, 30], [2, 0], [1, -25], [2, 0]], []));
  expect(marks(out)).toEqual({ H2O: [[1, 2, -25]], m3: [[1, 2, 30]] });
  expect(marks(await repair(make('m3', [[3, 0]], [])))).toBeNull();
});

test('番号の形の欄が無い自動の番号には、算用数字とピリオドの欄を足す', async () => {
  const d = Buffer.from(readCfb(new Uint8Array(await repair(make('a', [[2, 0]], [...bare, ...full]))).buffer).stream('PowerPoint Document')!);
  const want = rec(0, 0x0FAC, [...u32(0x0300_0000), ...u16(1), ...u16(3), ...u16(1), ...u32(0), ...u32(0), ...full]);
  expect(d.indexOf(Buffer.from(want))).toBeGreaterThan(0);
  // 長さが変わった分だけ、外側の記録の長さと編集の位置も直る
  expect(d.readUInt32LE(4) + 8).toBe(d.indexOf(Buffer.from([...u16(0), ...u16(0x1772)])));
});

test('変換の入口は控えを外して渡し、段落を分けて baseline を付ける', async () => {
  const pack = decodePack(fs.readFileSync('src/vendor/packs/qd-ooxml-pack.b64', 'utf8')) as Buffer;
  const hl = pack.readUInt32LE(0), e = JSON.parse(pack.subarray(4, 4 + hl).toString())[PPT_SCRIPT.part];
  const src = applyPptScript(pack.subarray(4 + hl + e.o, 4 + hl + e.o + e.n).toString(), PPT_SCRIPT.part);
  const { qdMarks, qdSlide } = new Function(PPT_SCRIPT.helpers + 'return{qdMarks,qdSlide}')();
  expect(src.startsWith('function qdMarks')).toBe(true);
  const j = Buffer.from(JSON.stringify({ m3: [[1, 2, 30]] })), n = Buffer.alloc(4);
  n.writeUInt32LE(j.length);
  const q = qdMarks(new Uint8Array(Buffer.concat([Buffer.from('file'), j, n, Buffer.from('QDPS')])));
  expect(Buffer.from(q.bytes).toString()).toBe('file');
  const slide = new TextEncoder().encode(JSON.stringify({ elements: [{ textBody: { paragraphs: [{ runs: [{ type: 'text', text: 'm3', bold: true }] }] } }] }));
  const got = JSON.parse(new TextDecoder().decode(qdSlide(slide, q.map, 1e6)));
  expect(got.elements[0].textBody.paragraphs[0].runs).toEqual([{ type: 'text', text: 'm', bold: true }, { type: 'text', text: '3', bold: true, baseline: 30000 }]);
  expect(qdSlide(slide, q.map, 10)).toBe(slide);   // 受け皿に入らない時は元のまま
});
