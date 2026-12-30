// @vitest-environment happy-dom
// 【追加 0.8411】誤り・安定のレビュー 16 巡目の 1 回目の試験。
//   S1 合言葉つきの OpenDocument で、manifest の鍵の長さ・初期化ベクトルの長さ・Argon2 の値が方式に合わないものを OfficeError にする
//      (0.8401 までは DOMException・RangeError がそのまま出て「ビューワの不具合」と知らせ、大きな鍵の長さでは何分も止まった)
import { describe, expect, it } from 'vitest';
import { odfDecryptZip, type OdfCryptEntry } from '../../src/office-core/odf/crypt';
import { storedZip } from '../../src/office-core/ooxml/flat-opc';
import { OfficeError } from '../../src/office-core/common/prelude';

const AES_CBC = 'http://www.w3.org/2001/04/xmlenc#aes256-cbc', AES_GCM = 'http://www.w3.org/2009/xmlenc11#aes256-gcm';
const enc = new TextEncoder();
const zip = storedZip([{ name: 'mimetype', data: enc.encode('application/vnd.oasis.opendocument.text') }, { name: 'content.xml', data: new Uint8Array(64).fill(7) }]);
const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
const entry = (o: Partial<OdfCryptEntry>): OdfCryptEntry => ({
  path: 'content.xml', size: 10, checksumType: 'SHA256/1K', checksum: new Uint8Array(32), algorithm: AES_CBC, iv: new Uint8Array(16),
  kdf: 'PBKDF2', salt: new Uint8Array(16), iterations: 10, keySize: 32, argon2: null, startKey: 'SHA256', startKeySize: 32, ...o,
});
const run = (o: Partial<OdfCryptEntry>) => odfDecryptZip(buf, { entries: [entry(o)], whole: false }, 'pw');

describe('S1 暗号の設定の長さ', () => {
  it('合う形では合言葉の違い (null) になる', async () => {
    expect(await run({})).toBeNull();
    expect(await run({ algorithm: 'Blowfish CFB', iv: new Uint8Array(8), keySize: 16 })).toBeNull();
  });
  for (const [label, o] of [
    ['AES の鍵 24 バイト', { keySize: 24 }],
    ['AES の鍵 10 万バイト', { keySize: 100000 }],
    ['AES の鍵 -16', { keySize: -16 }],
    ['AES の鍵 1.5', { keySize: 1.5 }],
    ['AES-CBC の初期化ベクトル 8 バイト', { iv: new Uint8Array(8) }],
    ['Blowfish の鍵 57 バイト', { algorithm: 'Blowfish CFB', iv: new Uint8Array(8), keySize: 57 }],
    ['Blowfish の初期化ベクトル 4 バイト', { algorithm: 'Blowfish CFB', iv: new Uint8Array(4), keySize: 16 }],
    ['Argon2 のメモリー 2 GB (回数 1)', { algorithm: AES_GCM, kdf: 'argon2id', argon2: { iterations: 1, memoryKiB: 2 * 1024 * 1024, lanes: 1 } }],
  ] as [string, Partial<OdfCryptEntry>][]) {
    it(label + ' は OfficeError', async () => {
      const t = performance.now();
      await expect(run(o)).rejects.toBeInstanceOf(OfficeError);
      expect(performance.now() - t).toBeLessThan(5000);
    });
  }
});
