// 【追加 0.12245】ZIP の大きな Deflate の中身を本体の外で展開する (速さのレビュー 4 巡目 セット 8)。
//   ・common/zip の口 (ZipReader.bigInflater) は大きな中身だけを渡し、null が返ればその場で展開する
//   ・app/delivery/zip-inflate-off は Worker の返しを _inflateKernels と同じ結果・誤りに戻す
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ZipReader } from '../../src/common/archive/zip';
import type { ZipEntry } from '../../src/common/archive/zip';
import { FormatError, UserError, errorKind } from '../../src/common/errors';
import { ZIP_OFF_MAIN_BYTES } from '../../src/common/limits';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

vi.mock('../../src/app/delivery/zip-inflate-worker.ts?worker&inline', () => ({ default: class {} }));
const { ZipInflateOff } = await import('../../src/app/delivery/zip-inflate-offload');

const ab = (z: Buffer) => z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
/** Worker の代わり: 受け取ったものを本物と同じ手順 (ZipReader._inflateKernels) で展開して返す。mode で落ち方を変える */
class FakeWorker {
  static mode: 'ok' | 'crash' = 'ok';
  static posted: { raw: Uint8Array; entry: ZipEntry }[] = [];
  static ended = 0;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(m: { id: number; raw: Uint8Array; entry: ZipEntry; want: number; maxBytes: number }) {
    FakeWorker.posted.push({ raw: m.raw, entry: m.entry });
    queueMicrotask(() => {
      if (FakeWorker.mode === 'crash') { this.onerror?.(); return; }
      let crcZero = false;
      const keep = ZipReader.onCrcZero;
      ZipReader.onCrcZero = () => { crcZero = true; };
      let d: unknown;
      try { d = { id: m.id, ok: true, bytes: ZipReader._inflateKernels(m.raw, m.entry, m.want, m.maxBytes), crcZero }; }
      catch (err) { d = { id: m.id, ok: false, kind: errorKind(err), message: (err as Error).message, tooLarge: !!(err as { tooLarge?: boolean }).tooLarge }; }
      ZipReader.onCrcZero = keep;
      this.onmessage?.({ data: d } as MessageEvent);
    });
  }
  terminate() { FakeWorker.ended++; }
}
const rawOf = (z: Buffer, cSize: number) => new Uint8Array(ab(z), 30 + 5, cSize);   // 名前は a.bin (5 字)

describe('ZipReader.bigInflater に渡すもの', () => {
  const hook = ZipReader.bigInflater;
  afterEach(() => { ZipReader.bigInflater = hook; });
  test('小さな中身は渡さず、大きな中身 (展開後 32 MB 以上) だけ渡す。null が返ればその場で展開する', async () => {
    const calls: string[] = [];
    ZipReader.bigInflater = async (_raw, e) => { calls.push(e.name); return null; };
    const small = Buffer.from('hello '.repeat(1000));
    const big = Buffer.alloc(ZIP_OFF_MAIN_BYTES, 0x41);
    const z = ab(buildZip([{ name: 's.txt', data: small }, { name: 'b.bin', data: big }]));
    const es = ZipReader.listEntries(z);
    expect(Buffer.from(await ZipReader.extract(z, es[0])).equals(small)).toBe(true);
    expect(calls).toEqual([]);
    const out = await ZipReader.extract(z, es[1]);
    expect(calls).toEqual(['b.bin']);
    expect(out.length).toBe(big.length);
    expect(out[0]).toBe(0x41); expect(out[out.length - 1]).toBe(0x41);
  });
  test('口が返した結果はそのまま返る。口の誤りもそのまま出る', async () => {
    const z = ab(buildZip([{ name: 'b.bin', data: Buffer.alloc(ZIP_OFF_MAIN_BYTES, 1) }]));
    const e = ZipReader.listEntries(z)[0];
    ZipReader.bigInflater = async () => new Uint8Array([7, 8, 9]);
    expect([...await ZipReader.extract(z, e)]).toEqual([7, 8, 9]);
    ZipReader.bigInflater = async () => { throw new FormatError('こわれ'); };
    await expect(ZipReader.extract(z, e)).rejects.toThrow(FormatError);
  });
});

describe('ZipInflateOff (Worker の返しを戻す)', () => {
  const make = ZipInflateOff.make;
  beforeEach(() => { FakeWorker.mode = 'ok'; FakeWorker.posted = []; FakeWorker.ended = 0; ZipInflateOff.broken = false; ZipInflateOff.make = () => new FakeWorker() as unknown as Worker; vi.useFakeTimers(); });
  afterEach(() => { ZipInflateOff.stop(); ZipInflateOff.make = make; ZipReader.onCrcZero = null; vi.useRealTimers(); });
  const one = (data: Buffer) => { const z: Buffer = buildZip([{ name: 'a.bin', data }]); const e = ZipReader.listEntries(ab(z))[0]; return { z, e, raw: rawOf(z, e.cSize) }; };

  test('展開した中身が返る。渡すのは中身の写しで、元のバイト列はそのまま使える。合言葉は渡さない', async () => {
    const data = Buffer.from('abc '.repeat(5000));
    const { e, raw } = one(data);
    const before = raw.slice();
    const out = await ZipInflateOff.run(raw, { ...e, password: 'secret' }, 0, 0);
    expect(Buffer.from(out!).equals(data)).toBe(true);
    expect(raw.length).toBe(before.length);
    expect(Buffer.from(raw).equals(Buffer.from(before))).toBe(true);
    expect(FakeWorker.posted[0].raw.buffer).not.toBe(raw.buffer);
    expect(FakeWorker.posted[0].raw.buffer.byteLength).toBe(raw.length);
    expect((FakeWorker.posted[0].entry as ZipEntry).password).toBeUndefined();
  });
  test('先頭だけ (want) も本体と同じ', async () => {
    const { e, raw } = one(Buffer.from('0123456789'.repeat(100)));
    expect(Buffer.from((await ZipInflateOff.run(raw, e, 4, 0))!).toString()).toBe('0123');
  });
  test('上限を超えるものは tooLarge の誤り、壊れた中身は形式の誤り (本体と同じ文)', async () => {
    const { e, raw } = one(Buffer.alloc(5000, 3));
    const big = await ZipInflateOff.run(raw, e, 0, 100).catch(x => x);
    expect(big).toBeInstanceOf(UserError); expect(big.tooLarge).toBe(true);
    let here: Error | null = null;
    try { ZipReader._inflateKernels(raw, { ...e, crc: 1 }, 0, 0); } catch (x) { here = x as Error; }
    const off = await ZipInflateOff.run(raw, { ...e, crc: 1 }, 0, 0).catch(x => x);
    expect(off).toBeInstanceOf(FormatError);
    expect(off.message).toBe(here!.message);
  });
  test('CRC の欄が 0 の知らせは本体の側で出る', async () => {
    const seen: string[] = [];
    ZipReader.onCrcZero = n => seen.push(n);
    const { e, raw } = one(Buffer.from('xyz'.repeat(50)));
    const out = await ZipInflateOff.run(raw, { ...e, crc: 0 }, 0, 0);
    expect(out!.length).toBe(150);
    expect(seen).toEqual(['a.bin']);
  });
  test('Worker が落ちたら null (本体がその場で展開する)。以後は Worker を起こさない', async () => {
    FakeWorker.mode = 'crash';
    const { e, raw } = one(Buffer.from('q'.repeat(300)));
    expect(await ZipInflateOff.run(raw, e, 0, 0)).toBeNull();
    expect(ZipInflateOff.broken).toBe(true);
    FakeWorker.mode = 'ok';
    expect(await ZipInflateOff.run(raw, e, 0, 0)).toBeNull();
    expect(FakeWorker.posted.length).toBe(1);
  });
  test('使い終わって 5 秒たてば Worker を止める。続けて使う間は止めない', async () => {
    const { e, raw } = one(Buffer.from('q'.repeat(300)));
    await ZipInflateOff.run(raw, e, 0, 0);
    vi.advanceTimersByTime(3000);
    await ZipInflateOff.run(raw, e, 0, 0);
    vi.advanceTimersByTime(3000);
    expect(FakeWorker.ended).toBe(0);
    vi.advanceTimersByTime(2500);
    expect(FakeWorker.ended).toBe(1);
    expect(ZipInflateOff.worker).toBeNull();
  });
});
