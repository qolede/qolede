// 【追加 0.1241】base64 の行き来 (common/base64)。ブラウザ内蔵の Uint8Array.fromBase64・toBase64 がある道と無い道で、Node の Buffer と同じになるか。
import fs from 'node:fs';
import path from 'node:path';
import { decodePackBytes } from '../../tools/pack-codec.mjs';
import { afterEach, describe, expect, test } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '../../src/common/wasm/base64';

const U = Uint8Array as unknown as { fromBase64?: unknown };
const P = Uint8Array.prototype as unknown as { toBase64?: unknown };
const had = { from: Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64'), to: Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64') };
afterEach(() => {
  if (had.from) Object.defineProperty(Uint8Array, 'fromBase64', had.from); else delete U.fromBase64;
  if (had.to) Object.defineProperty(Uint8Array.prototype, 'toBase64', had.to); else delete P.toBase64;
});
const useNative = (on: boolean) => {
  if (on) {
    U.fromBase64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
    P.toBase64 = function (this: Uint8Array) { return Buffer.from(this).toString('base64'); };
  } else { delete U.fromBase64; delete P.toBase64; }
};
const sample = new Uint8Array(70000).map((_, i) => (i * 2654435761) >>> 24);

describe.each([false, true])('内蔵の解き方 %s', (native) => {
  test('行って戻ると同じ・Buffer と同じ', () => {
    useNative(native);
    const b64 = bytesToBase64(sample);
    expect(b64).toBe(Buffer.from(sample).toString('base64'));
    expect(base64ToBytes(b64)).toEqual(sample);
    expect(bytesToBase64(new Uint8Array(0))).toBe('');
    expect(base64ToBytes('')).toEqual(new Uint8Array(0));
  });
  test('改行・空白は読み飛ばす', () => {
    useNative(native);
    const b64 = Buffer.from(sample.subarray(0, 300)).toString('base64');
    const wrapped = b64.replace(/.{76}/g, '$&\r\n') + '\n  ';
    expect(base64ToBytes(wrapped)).toEqual(sample.subarray(0, 300));
  });
  test('同梱の pack を解くと Brotli として開ける'   // 【変更 0.9712】0.9711 までは gzip
  , () => {
    useNative(native);
    const pack = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/sevenz/sevenz.wasm.br.b64.txt'), 'utf8');   // 【変更 0.1631】0.1630 までは qd-sha256-pack (kernels に入れて無くなった)
    const wasm = decodePackBytes(Buffer.from(base64ToBytes(pack)));
    expect(Array.from(wasm.subarray(0, 4))).toEqual([0, 0x61, 0x73, 0x6d]);
  });
});
test('base64 でない文字は例外 (内蔵の解き方が無い道)', () => {
  useNative(false);
  expect(() => base64ToBytes('ab$c')).toThrow();
});
