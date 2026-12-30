// 【追加 0.1735】28 回目のコード全体レビュー (採否一覧は共有フォルダーの review-1735/)
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

const calls = { importBundled: 0, failFirst: false };
vi.mock('../../src/common/wasm/bundled-code', async orig => {
  const real = await orig<typeof import('../../src/common/wasm/bundled-code')>();
  return {
    ...real,
    importBundled: (url: string) => {
      calls.importBundled++;
      if (calls.failFirst && calls.importBundled === 1) return Promise.reject(new RangeError('WebAssembly.instantiate(): Out of memory'));
      return real.importBundled(url as never);
    },
  };
});
/** 構造化複製を戻せなかったふりをする Worker (受け取ると onmessageerror だけを起こす) */
class MsgErrorWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  terminated = false;
  static last: MsgErrorWorker | null = null;
  constructor() { MsgErrorWorker.last = this; }
  postMessage() { setTimeout(() => { if (this.onmessageerror) this.onmessageerror(new MessageEvent('messageerror')); }, 0); }
  terminate() { this.terminated = true; }
}
vi.mock('../../src/mesh/worker.ts?worker&inline', () => ({ default: MsgErrorWorker }));
vi.mock('../../src/occt/worker.ts?worker&inline', () => ({ default: MsgErrorWorker }));

(globalThis as unknown as { window: unknown }).window = globalThis;

afterEach(() => { calls.importBundled = 0; calls.failFirst = false; });

describe('R1 pl_mpeg: 半画素の動きの補償で面の外を読まない', () => {
  test('見張りが s[si + dw]・s[si + 1] まで見る (0.1734 までは si だけ)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'rust', 'mpeg1', 'c', 'pl_mpeg.h'), 'utf8');
    expect(src).toContain('si + (odd_v ? dw : 0) + (odd_h ? 1 : 0) > max_address');
    expect(src).toContain('si > max_address ||');   // 足し算の桁あふれ (負の動きで si が大きくなる) を先に除く
  });
  test('組み立てた部品が記録 (docs/wasm.txt) と合う', async () => {
    const crypto = await import('node:crypto');
    const { decodePack } = await import('../../tools/pack-codec.mjs');   // 【変更 0.9712】Brotli
    const b64 = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'vendor', 'mpeg1', 'mpeg1.wasm.br.b64.txt'), 'utf8');
    const wasm = decodePack(b64);
    const rec = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('mpeg1 '))!;
    expect(rec.split(' ')[3]).toBe(crypto.createHash('sha256').update(wasm).digest('hex'));
  });
});

/** LAZ の見出しだけ (laszip の VLR 付き、点 1)。中身は無いので、部品を起こせても展開で失敗する */
function lazHead() {
  const hs = 227, vlr = 54 + 34, recLen = 20;
  const buf = new ArrayBuffer(hs + vlr + 64), dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, 2);
  dv.setUint16(94, hs, true); dv.setUint32(96, hs + vlr, true); dv.setUint32(100, 1, true);
  dv.setUint8(104, 0x80); dv.setUint16(105, recLen, true); dv.setUint32(107, 1, true);
  [0.01, 0.01, 0.01].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  'laszip encoded'.split('').forEach((c, i) => dv.setUint8(hs + 2 + i, c.charCodeAt(0)));
  dv.setUint16(hs + 18, 22204, true); dv.setUint16(hs + 20, 34, true);
  return new File([new Uint8Array(buf) as BlobPart], 'a.laz');
}
describe('R2 LAZ: 部品を起こせなかった失敗を覚えない', () => {
  // 【変更 0.10011】LAZ の部品は rust/laszip (laz-rs) の wasm になった (src/common/laszip.ts の laszipModule)。0.10010 までは laz-perf の接続部を importBundled で読んでいた
  test('1 回目に起こせなくても、2 回目は起こし直す (0.1734 は 1 回しか起こさず、2 回目も同じ失敗)', async () => {
    const { PointRead } = await import('../../src/app/formats/points/point-read');
    const real = WebAssembly.compile;
    // 起こすのは LAZ の部品の wasm だけ数える (点群の計算の芯 kernels・Brotli の部品も compile を通る)。見分けは docs/wasm.txt の大きさ
    const size = Number(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('laszip '))!.split(' ')[1]);
    let n = 0;
    const spy = vi.spyOn(WebAssembly, 'compile').mockImplementation((b) => {
      if ((b as ArrayBufferView).byteLength !== size) return real(b);
      n++;
      return n === 1 ? Promise.reject(new RangeError('WebAssembly.compile(): Out of memory')) : real(b);
    });
    try {
      const e1 = await PointRead.read(lazHead()).then(() => null, (e: unknown) => e);
      expect(String(e1)).toMatch(/Out of memory/);
      const e2 = await PointRead.read(lazHead()).then(() => null, (e: unknown) => e);
      expect(n).toBe(2);
      expect(String(e2)).not.toMatch(/Out of memory/);
    } finally { spy.mockRestore(); }
  }, 30000);
});

describe('R3 Worker の結果を受け取れない (onmessageerror) ときに止まらない', () => {
  test('3D メッシュ: 失敗で返り、Worker を止める (0.1734 は決まらないまま)', async () => {
    const { readMeshGeometry, StepReadError, MSG_ERROR } = await import('../../src/app/formats/step/step-read');
    const p = readMeshGeometry(new Blob([new Uint8Array(100)]), () => true);
    await expect(p).rejects.toBeInstanceOf(StepReadError);
    await expect(p).rejects.toThrow(MSG_ERROR);
    expect(MsgErrorWorker.last!.terminated).toBe(true);
  });
  test('STEP: 同じ', async () => {
    const { readStepGeometry, StepReadError } = await import('../../src/app/formats/step/step-read');
    await expect(readStepGeometry(new Blob([new Uint8Array(100)]), 'step', () => true)).rejects.toBeInstanceOf(StepReadError);
    expect(MsgErrorWorker.last!.terminated).toBe(true);
  });
  test('IFC の形の取り直し (IfcOpenShell) も onmessageerror を受ける', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'app', 'formats', 'ifc', 'ifc-reserve.ts'), 'utf8');
    expect(src).toMatch(/w\.onmessageerror = /);
  });
});
