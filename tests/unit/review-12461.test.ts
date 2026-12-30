// @vitest-environment happy-dom
// 【追加 0.12461】速さと安定のレビュー 5 巡目 セット 1 の直しの試験
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ArchiveOffHook, readArchive } from '../../src/common/archive/archive';
import type { ArchiveOut } from '../../src/common/archive/archive';
import { UserError } from '../../src/common/errors';
import { ARCHIVE_OFF_MAIN_BYTES } from '../../src/common/limits';
import { playMetafile } from '../../src/common/wasm/metafile-wasm';
import { ArchiveOff } from '../../src/app/delivery/archive-offload';
import { DjvuOff } from '../../src/app/formats/djvu/djvu-offload';
import { openAozora } from '../../src/app/formats/ebook/aozora-read';
import { latexToHtml } from '../../src/app/formats/tex/tex-wasm';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import * as g from './metafile-gen';

const u8 = (s: string) => new TextEncoder().encode(s);

/* 7z の小さな書庫 (a.txt・empty.dat・写真/測点.txt)。sevenz-1193 と同じもの */
const SMALL = Uint8Array.from(Buffer.from('N3q8ryccAAS8o1LCvwAAAAAAAAAiAAAAAAAAAPaWFszgBYAANV0ANBlJ7o3pBhLsgZ0eVoLqlnxRsXLOly9T60kNCHgCG8P9ZY+lrsDq1oHswaHgczWCEV1e+QAAAACBMweuD9HFlIygkKB3XsVAGJ/h+Lz+FWdO7vH+MwnU+pOcbOcrA9Yteb75mSOUK3YUFppSagVFA9SHT6fwXNxV2a+jxfbUTBP/f2R16ki+uV+be4HobeGS/GY8VNU46EDPlybyEbQChDEgEWDkoYzs4j4P43+JrVWwFVNoHAAAABcGPQEJgIIABwsBAAEjAwEBBV0AEAAADIC2CgGhw78nAAA=', 'base64'));
class FakeWorker {   // 本体の外の Worker の代わり。mode で返事を変える
  static mode: 'ok' | 'error' | 'crash' | 'clone' = 'ok';
  static got: any[] = [];
  static ended = 0;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(m: any) {
    if (FakeWorker.mode === 'clone') throw new Error('渡せない');
    FakeWorker.got.push(m);
    queueMicrotask(() => {
      const say = (data: unknown) => this.onmessage?.({ data } as MessageEvent);
      if (FakeWorker.mode === 'crash') this.onerror?.();
      else if (FakeWorker.mode === 'error') say({ id: m.id, ok: false, kind: 'user', message: '開けない書庫です' });
      else say('page' in m ? { id: m.id, ok: true, pages: [{ w: 1, h: 2, dpi: 100, title: '' }], w: 1, h: 2, blob: new Blob(['png']) } : { out: [{ index: 0, data: u8(m.kind), why: 0 }] });
    });
  }
  terminate() { FakeWorker.ended++; }
}
beforeEach(() => { FakeWorker.mode = 'ok'; FakeWorker.got = []; FakeWorker.ended = 0; });

describe('7z・RAR を本体の外で展開する', () => {
  const make = ArchiveOff.make, hook = ArchiveOffHook.extract;
  beforeEach(() => { ArchiveOff.broken = false; ArchiveOff.make = () => new FakeWorker() as unknown as Worker; });
  afterEach(() => { ArchiveOff.make = make; ArchiveOffHook.extract = hook; });
  const big = new Uint8Array(100);

  test('結果が返り、Worker は 1 回ごとに止める。組み立て済みの部品を渡し、書庫のバイト列は手放さない', async () => {
    for (const kind of ['7z', 'rar'] as const) {
      const r = await ArchiveOff.run(kind, big, 10, 20);
      expect(r!.map(o => new TextDecoder().decode(o.data))).toEqual([kind]);
    }
    expect(FakeWorker.ended).toBe(2);
    expect(FakeWorker.got[0]).toMatchObject({ kind: '7z', each: 10, total: 20 });
    expect(FakeWorker.got.every(m => m.module instanceof WebAssembly.Module)).toBe(true);
    expect(big.length).toBe(100);
  });
  test('落ちた・渡せない・起こせないときは null (本体で展開する)。起こせなければ次から試さない', async () => {
    FakeWorker.mode = 'crash'; expect(await ArchiveOff.run('7z', big, 1, 1)).toBeNull(); expect(ArchiveOff.broken).toBe(false);
    FakeWorker.mode = 'clone'; expect(await ArchiveOff.run('7z', big, 1, 1)).toBeNull(); expect(FakeWorker.ended).toBe(2); expect(ArchiveOff.broken).toBe(false);
    ArchiveOff.make = () => { throw new Error('禁止'); };
    expect(await ArchiveOff.run('7z', big, 1, 1)).toBeNull(); expect(ArchiveOff.broken).toBe(true);
  });
  test('Worker の誤りは同じ種類・同じ文で出て、次の書庫は開ける', async () => {
    FakeWorker.mode = 'error';
    const e = await ArchiveOff.run('rar', big, 1, 1).catch(x => x);
    expect(e).toBeInstanceOf(UserError); expect(e.message).toBe('開けない書庫です');
    FakeWorker.mode = 'ok';
    expect(await ArchiveOff.run('rar', big, 1, 1)).toHaveLength(1);
  });
  test('小さな書庫は外へ渡さない。大きな書庫は渡し、null ならその場で展開する', async () => {
    const calls: number[] = [];
    ArchiveOffHook.extract = async (_k, b): Promise<ArchiveOut[] | null> => { calls.push(b.length); return null; };
    const read = async (b: Uint8Array) => {
      const r = await readArchive(new File([b as BlobPart], 'x.7z', { lastModified: 1 }), 'x.7z');
      return r.files.map(f => f.customPath + ':' + f.size).sort();
    };
    const small = await read(SMALL);
    expect(calls).toEqual([]);
    const pad = new Uint8Array(ARCHIVE_OFF_MAIN_BYTES + 1); pad.set(SMALL);   // 後ろに余りを付けて大きくした書庫
    expect(await read(pad)).toEqual(small);
    expect(calls).toEqual([pad.length]);
  });
});

describe('DjVu を本体の外で描く', () => {
  const make = DjvuOff.make, file = new Blob(['x']);
  beforeEach(() => { vi.useFakeTimers(); DjvuOff.broken = false; DjvuOff.make = () => new FakeWorker() as unknown as Worker; });
  afterEach(() => { DjvuOff.stop(); DjvuOff.make = make; vi.useRealTimers(); });
  test('絵と一覧が返る。同じ Worker を使い、30 秒使わなければ止める', async () => {
    expect(await DjvuOff.png(file, 3, 40)).toMatchObject({ w: 1, h: 2, pages: [{ dpi: 100 }] });
    expect(await DjvuOff.info(file)).toHaveLength(1);
    expect(FakeWorker.got.map(m => [m.page, m.maxSide])).toEqual([[3, 40], [-1, 0]]);
    vi.advanceTimersByTime(29000); expect(FakeWorker.ended).toBe(0);
    vi.advanceTimersByTime(1500); expect(FakeWorker.ended).toBe(1); expect(DjvuOff.worker).toBeNull();
  });
  test('要らなくなった頼みは渡さない', async () => {
    expect(await DjvuOff.png(file, 0, 0, () => true)).toBe('stale');
    expect(FakeWorker.got).toEqual([]);
  });
  test('誤りは同じ種類・同じ文。落ちた・起こせないときは null', async () => {
    FakeWorker.mode = 'error';
    expect(await DjvuOff.png(file, 0, 0).catch(x => x)).toBeInstanceOf(UserError);
    FakeWorker.mode = 'crash';
    expect(await DjvuOff.png(file, 0, 0)).toBeNull();
    expect(DjvuOff.broken).toBe(true);
    expect(await DjvuOff.info(file)).toBeNull();
  });
});

describe('壊れた入力で部品が止まらない', () => {
  test('一太郎の背景: 長さが 0xFFFFFFFF・0xFFFFFFF0 の記録は背景なし', () => {
    const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
    for (const len of [0xffffffff, 0xfffffff0]) {
      const b = new Uint8Array([...be32(1), ...be32(0), 0xff, 0xff, ...be32(0), 0, 0x0c, ...be32(4), ...be32(1), 0, 0x0d, ...be32(len), 1, 2, 3, 4]);
      expect(JtdX.background(b)).toBeNull();
    }
  });
  test('青空文庫: 注記が 20,000 段重なっても本が開く', async () => {
    const body = '［＃「'.repeat(20000) + '終';
    const b = await openAozora(new Blob([u8('題\n作者\n\n前の行\n' + body + '\n後ろの行\n')]));
    expect(b.pkg.spine.length).toBeGreaterThan(0);
  });
  test('LaTeX: 括弧が 5,000 段・命令が 5,000 個重なった式があっても、ほかの本文が出る', async () => {
    for (const m of ['{'.repeat(5000) + 'x' + '}'.repeat(5000), '\\hat'.repeat(5000) + ' x', '\\left('.repeat(3000) + 'x' + '\\right)'.repeat(3000)]) {
      const { html } = await latexToHtml('\\documentclass{article}\\begin{document}前の文 $' + m + '$ 後ろの文 $a^2$\\end{document}', new Map());
      expect(html).toContain('前の文'); expect(html).toContain('後ろの文'); expect(html).toContain('<math');
    }
  });
});

describe('LaTeX の siunitx の数', () => {
  const math = async (s: string) => (await latexToHtml('\\documentclass{article}\\begin{document}$' + s + '$\\end{document}', new Map())).html.replace(/<annotation[\s\S]*?<\/annotation>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, '');
  test('指数は全部の字が 10 の肩に乗る', async () => {
    for (const s of ['\\num{1.5e-3}', '\\SI{1.5e-3}{m}', '\\qty{1.5e-3}{m}']) expect(await math(s)).toContain('1.5×10−3');
    expect(await math('\\num{6.02e23}')).toContain('6.02×1023');
    expect(await math('\\num{1e+6}')).toContain('1×106');
  });
  test('指数の無い数・命令の入った数はそのまま', async () => {
    expect(await math('\\num{12.5}')).toContain('12.5');
    expect(await math('\\SI{3 \\times 4}{m}')).toContain('3×4');
  });
});

test('EMF: 同じ画像ブラシで何度も塗っても、画像の定義は 1 つ', () => {
  const pat = g.dib24(8, 8, (x, y) => [x * 7 & 255, y * 3 & 255, x * y & 255]);
  const b = g.emf([0, 0, 799, 599], [g.rec(17, g.u32(8)), g.rec(9, g.i32(1600, 1200)), g.rec(11, g.i32(800, 600)),
    g.rec(94, g.u32(1, 0, 32, pat.head.length, 32 + pat.head.length, pat.bits.length), pat.head, pat.bits), g.select(1),
    ...Array.from({ length: 20 }, (_, i) => g.shape(43, i * 30, 5, i * 30 + 20, 30))]);
  const svg = new TextDecoder().decode(playMetafile(b)!.svg);
  expect(svg.split('data:image/').length - 1).toBe(1);
});

describe('1・2・4・16 ビットの TIFF: 1 画素ずつ計算した値と同じ', () => {
  const W = 37, H = 5;
  function tiff(bps: number, spp: number, photo: number, le: boolean) {   // 乱れた値の無圧縮の TIFF。返す値は 1 画素ずつ計算した RGB
    const rowBytes = Math.ceil(W * spp * bps / 8), data = new Uint8Array(rowBytes * H), rgb: number[] = [];
    let x = 7;
    for (let i = 0; i < data.length; i++) data[i] = (x = (x * 1103515245 + 12345) % 2147483648) >> 16;
    const max = 2 ** bps - 1;
    const at = (y: number, i: number) => {
      if (bps === 16) { const o = y * rowBytes + i * 2; return data[le ? o + 1 : o]; }
      const v = data[y * rowBytes + (i * bps >> 3)] >> (8 - bps - i * bps % 8) & max;
      return Math.floor(v * 255 / max);
    };
    for (let y = 0; y < H; y++) for (let c = 0; c < W; c++) for (let k = 0; k < 3; k++) { const v = at(y, c * spp + (spp === 3 ? k : 0)); rgb.push(photo === 0 ? 255 - v : v); }
    const bits = spp === 3 ? [bps, bps, bps] : [bps];
    const tags: [number, number, number[]][] = [[256, 3, [W]], [257, 3, [H]], [258, 3, bits], [259, 3, [1]], [262, 3, [photo]], [273, 4, [0]], [277, 3, [spp]], [278, 3, [H]], [279, 4, [data.length]]];
    const ifdEnd = 8 + 2 + tags.length * 12 + 4, dataAt = ifdEnd + 8, u = new Uint8Array(dataAt + data.length), dv = new DataView(u.buffer);
    u.set(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]); dv.setUint32(4, 8, le); dv.setUint16(8, tags.length, le);
    tags.forEach(([id, type, v], i) => {
      const o = 10 + i * 12;
      dv.setUint16(o, id, le); dv.setUint16(o + 2, type, le); dv.setUint32(o + 4, v.length, le);
      if (id === 273) dv.setUint32(o + 8, dataAt, le);
      else if (v.length > 2) { dv.setUint32(o + 8, ifdEnd, le); v.forEach((n, j) => dv.setUint16(ifdEnd + j * 2, n, le)); }
      else if (type === 3) dv.setUint16(o + 8, v[0], le);
      else dv.setUint32(o + 8, v[0], le);
    });
    u.set(data, dataAt);
    return { file: u.buffer, rgb };
  }
  for (const bps of [1, 2, 4, 16]) for (const [spp, photo] of [[1, 1], [1, 0], [3, 2]]) for (const le of [true, false]) {
    test(`${bps} ビット × ${spp} 色・photometric ${photo}・${le ? 'II' : 'MM'}`, async () => {
      const { file, rgb } = tiff(bps, spp, photo, le);
      const { rgba } = await TiffDecoder.decode(file, 0);
      expect(Array.from(rgba as Uint8Array).filter((_, i) => i % 4 < 3)).toEqual(rgb);
    });
  }
});
