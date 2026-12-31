// @vitest-environment happy-dom
// 【追加】JWW の文字の背景の指定と、文字を最後に描く指定 (仕様書 8.5)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadDrawKernel } from '../../src/app/formats/cad/cad-draw-wasm';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { ascii, base, buf, dw, fullHeader, newClass, text, w } from './jww-make';

const file = (mojiBG: number, mojiPad = 1, flag = 0) => buf([...fullHeader({ lineTypes: { 2: [0x99999999, 4, 5, 5] }, mojiBG, mojiPad }), ...w(1),
  ...newClass('CDataMoji'), ...text(ascii('AB'), { base: base({ color: 2 }).map((v, i, a) => i === a.length - 2 ? flag : v), x: 0, y: 0, ex: 6, ey: 0, sx: 3, sy: 3 }), ...w(0), ...dw(0)]);

const draw = async (mojiBG: number, mojiPad = 1, flag = 0) => {
  const out: string[] = [];
  const st: Record<string, unknown> = {};
  const ctx: any = new Proxy(st, {
    get: (t, k: string) => k in t ? t[k] : k === 'fillText' || k === 'strokeText' ? (c: string) => out.push(k + ':' + c) : k === 'fill' ? () => out.push('fill')
      : k === 'getLineDash' ? () => [] : () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    set: (t, k: string, v) => { t[k] = v; return true; }
  });
  const canvas: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }), addEventListener() {}, removeEventListener() {} };
  const doc: any = await JwwReader.parse(file(mojiBG, mojiPad, flag));
  const was = CadDrawKernel.enabled;
  CadDrawKernel.enabled = false;
  try { new CadRenderer(canvas, false).render(doc); } finally { CadDrawKernel.enabled = was; }
  return { doc, out: out.filter(x => x === 'fill' || x.includes('Text:')) };
};

describe('文字の背景の指定', () => {
  test('値の読み方 (v = (値 − 1) の下 2 桁) と増寸法の範囲', async () => {
    const read = async (v: number, pad = 1) => { const d: any = await JwwReader.parse(file(v, pad)); return [d._jww.textBg ?? null, d._jww.order.textLast]; };
    expect(await read(0)).toEqual([null, false]);
    expect(await read(1)).toEqual([null, false]);
    expect(await read(2)).toEqual([{ mode: 2, pad: 1 }, false]);
    expect(await read(3, -0.5)).toEqual([{ mode: 3, pad: -0.5 }, false]);
    expect(await read(3, 20)).toEqual([{ mode: 3, pad: 0 }, false]);
    expect(await read(8)).toEqual([null, false]);
    expect(await read(10)).toEqual([null, false]);
    expect(await read(11)).toEqual([null, true]);
    expect(await read(12)).toEqual([{ mode: 2, pad: 1 }, true]);
    expect(await read(13)).toEqual([{ mode: 3, pad: 1 }, true]);
    expect(await read(113)).toEqual([{ mode: 3, pad: 1 }, true]);
  });
  test('範囲は枠を 1 度塗ってから字、輪郭は縁取りを全部描いてから字', async () => {
    expect((await draw(3)).out).toEqual(['fill', 'fillText:A', 'fillText:B']);
    expect((await draw(2)).out).toEqual(['strokeText:A', 'strokeText:B', 'fillText:A', 'fillText:B']);
    expect((await draw(0)).out).toEqual(['fillText:A', 'fillText:B']);
  });
  test('属性の旗 0x40・0x80・0x8000 の文字には付けない (Worker から戻した後も)', async () => {
    for (const f of [0x40, 0x80]) expect((await draw(3, 1, f)).out).toEqual(['fillText:A', 'fillText:B']);
    const doc: any = await JwwReader.parse(file(3, 1, 0x80));
    const back: any = rehydrateCadDocument(structuredClone(doc));
    const es = back._paperLayouts?.length ? back._paperLayouts.flatMap((p: any) => p.entitiesArr) : back._entities;
    expect(es[0].jwwKeepSize).toBe(true);
  });
});
