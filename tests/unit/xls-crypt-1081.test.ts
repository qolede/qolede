// 【追加 0.1081】暗号化した xls を既定のパスワード (VelvetSweatshop) で解く (src/office-core/xls-crypt.ts)。
// 見本は msoffcrypto-tool (MIT) の試験ファイル (tests/fixtures/offcrypto-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readXls } from '../../src/office-core/excel/reader';
import type { Cfb } from '../../src/office-core/common/cfb';
import { Rc4Cipher, cryptoApiKey, decryptXlsWorkbook, findFilePass, md5Digest, sha1Digest, XLS_DEFAULT_PASSWORD } from '../../src/office-core/excel/crypt';
import { xorVerifier } from './ref/small-11946/xls-crypt';

const FX = path.resolve(__dirname, '../fixtures/offcrypto');
const has = fs.existsSync(path.join(FX, 'plain.xls'));
const workbookOf = (f: string) => {
  const b = fs.readFileSync(path.join(FX, f));
  return readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).stream('Workbook')!;
};
const fakeCfb = (wb: Uint8Array): Cfb => ({ has: n => n === 'Workbook', names: () => ['Workbook'], sub: () => [], at: () => null, stream: n => (n === 'Workbook' ? wb : null) });
const cellsOf = async (wb: Uint8Array) => {
  const book = readXls(fakeCfb(wb));
  const out: string[] = [];
  for (const s of book.sheets) {
    if (!s.load) continue;
    const sh = await s.load();
    for (const [r, row] of [...sh.rows].sort((a, b) => a[0] - b[0])) for (const [c, cell] of [...row.cells].sort((a, b) => a[0] - b[0])) {
      const v = (cell as any).v;
      if (v !== undefined && v !== null && v !== '') out.push(s.name + '!' + r + ',' + c + '=' + (typeof v === 'object' ? JSON.stringify(v) : String(v)));
    }
  }
  return { book, out };
};

describe('ハッシュと RC4', () => {
  it('MD5・SHA-1 が Node の crypto と同じ', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 336, 1000]) {
      const m = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255);
      expect(Buffer.from(md5Digest(m)).toString('hex')).toBe(crypto.createHash('md5').update(m).digest('hex'));
      expect(Buffer.from(sha1Digest(m)).toString('hex')).toBe(crypto.createHash('sha1').update(m).digest('hex'));
    }
  });
  it('RC4 の既知の値 (Key / Plaintext)', () => {
    const enc = (k: string, p: string) => Buffer.from(new Rc4Cipher(new TextEncoder().encode(k)).apply(new TextEncoder().encode(p))).toString('hex');
    expect(enc('Key', 'Plaintext')).toBe('bbf316e8d940af0ad3');
    expect(enc('Wiki', 'pedia')).toBe('1021bf0420');
  });
  it('XOR の確かめの値: VelvetSweatshop は 0x9A0A', () => {
    expect(xorVerifier(XLS_DEFAULT_PASSWORD)).toBe(0x9A0A);
  });
});

describe.skipIf(!has)('msoffcrypto-tool の見本', () => {
  it('RC4 CryptoAPI: パスワードで解いた流れが、解いた見本の流れと同じ', () => {
    const enc = workbookOf('rc4cryptoapi_password.xls');
    expect(findFilePass(enc)).not.toBeNull();
    expect(decryptXlsWorkbook(enc, 'wrong')).toBeNull();
    const dec = decryptXlsWorkbook(enc, 'Password1234_')!;
    expect(Buffer.from(dec).equals(Buffer.from(workbookOf('rc4cryptoapi_password_plain.xls')))).toBe(true);
  });
  it('XOR: パスワードで解いたブックの中身が、解いた見本と同じ (見本は保存し直してあり流れは同じでない)', async () => {
    const enc = workbookOf('xor_password_123456789012345.xls');
    expect(decryptXlsWorkbook(enc, 'wrong')).toBeNull();
    const dec = decryptXlsWorkbook(enc, '123456789012345')!;
    const got = await cellsOf(dec), want = await cellsOf(workbookOf('xor_password_123456789012345_plain.xls'));
    expect(got.out.length).toBeGreaterThan(10);
    expect(got.out).toEqual(want.out);
  });
  it('暗号化されていない流れはそのまま返す', () => {
    const plain = workbookOf('plain.xls');
    expect(findFilePass(plain)).toBeNull();
    expect(decryptXlsWorkbook(plain)).toBe(plain);
  });
  it('本当のパスワードがあるブックは、これまでどおり断る', () => {
    expect(() => readXls(fakeCfb(workbookOf('rc4cryptoapi_password.xls')))).toThrow(/暗号化/);
  });
  it('VelvetSweatshop で暗号化したブックは、パスワード無しで開けて中身が同じ', async () => {
    // 見本 (Password1234_) を解いてから、同じ方式・同じ塩で VelvetSweatshop で暗号化し直す (RC4 は同じ操作で暗号化にもなる)
    const enc = workbookOf('rc4cryptoapi_password.xls');
    const plain = decryptXlsWorkbook(enc, 'Password1234_')!;
    const fp = findFilePass(enc)!;
    const rec = enc.slice(fp.off - 4, fp.off + fp.len);
    const d = rec.subarray(4);
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const hsz = dv.getUint32(10, true), keyBits = dv.getUint32(14 + 16, true);
    const v = 14 + hsz + 4;
    const salt = d.slice(v, v + 16);
    const verifier = new Uint8Array(16).map((_, i) => i * 13 + 1);
    const both = new Uint8Array(36);
    both.set(verifier); both.set(sha1Digest(verifier), 16);
    new Rc4Cipher(cryptoApiKey(XLS_DEFAULT_PASSWORD, salt, keyBits)(0)).apply(both);
    d.set(both.subarray(0, 16), v + 16);
    d.set(both.subarray(16), v + 16 + 16 + 4);
    const withPass = plain.slice();
    withPass.set(rec, fp.off - 4);
    const velvet = decryptXlsWorkbook(withPass, XLS_DEFAULT_PASSWORD)!;   // 暗号化 (FILEPASS は 0 になるので戻す)
    velvet.set(rec, fp.off - 4);
    expect(decryptXlsWorkbook(velvet, 'Password1234_')).toBeNull();

    const got = await cellsOf(velvet);
    const want = await cellsOf(plain);
    expect(got.book.decrypted).toBe(true);
    expect(want.book.decrypted).toBe(false);
    expect(got.book.sheets.map(s => s.name)).toEqual(want.book.sheets.map(s => s.name));
    expect(got.out.length).toBeGreaterThan(0);
    expect(got.out).toEqual(want.out);
  });
});
