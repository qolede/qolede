// 【追加 0.9821】Office の暗号 (MD5・SHA-1・RC4・Excel の RC4 と XOR・Word の RC4・Blowfish) を rust/kernels/src/office_crypt.rs にした
// src/office-core/excel/crypt.ts・doc-crypt.ts・src/common/blowfish.ts が、0.9811 までの TypeScript の版
// (tests/unit/ref/office-crypt-ts.ts・blowfish-ts.ts に凍結) と同じ結果を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import * as New from '../../src/office-core/excel/crypt';
import { rc4Blocks } from '../../src/office-core/word/crypt';
import * as NewBf from '../../src/common/blowfish';
import * as Ref from './ref/office-crypt-ts';
import * as RefBf from './ref/blowfish-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9821;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const hex = (b: Uint8Array | null) => (b ? Buffer.from(b).toString('hex') : 'null');
const randPw = () => { let s = ''; const n = rnd(18); for (let i = 0; i < n; i++) s += String.fromCharCode(rnd(5) ? 0x21 + rnd(94) : 0x3041 + rnd(80)); return s; };
const le16 = (v: number) => Uint8Array.of(v & 255, (v >> 8) & 255);
const le32 = (v: number) => Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
const rec = (type: number, body: Uint8Array) => Ref.catBytes(le16(type), le16(body.length), body);

// FILEPASS を頭に置いた Workbook の流れ (レコードの中身は乱数。解いて比べるだけなので暗号文として正しい必要は無い)
function workbook(filepass: Uint8Array): Uint8Array {
  const parts = [rec(0x0809, randBytes(16)), rec(0x002F, filepass)];
  const n = rnd(40);
  const types = [0x0085, 0x00E1, 0x0194, 0x0203, 0x00FC, 0x003C, 0x0809, 0x000A];
  for (let i = 0; i < n; i++) parts.push(rec(rnd(3) ? types[rnd(types.length)] : rnd(0x10000), randBytes(rnd(6) ? rnd(300) : rnd(9000))));
  let wb = Ref.catBytes(...parts);
  if (rnd(5) === 0) wb = wb.slice(0, rnd(wb.length + 1));   // 途中で切れた流れ
  return wb;
}
function rc4Pass(pw: string, good: boolean): Uint8Array {
  const salt = randBytes(16), ev = randBytes(16), evh = Ref.md5Digest(ev);
  const r = new Ref.Rc4Cipher(Ref.rc4Key(good ? pw : pw + 'x', salt)(0));
  return Ref.catBytes(le16(1), le16(1), le16(1), salt, r.apply(ev.slice()), r.apply(evh.slice()));
}
function apiPass(pw: string, good: boolean): Uint8Array {
  const bits = [0, 40, 56, 64, 128, 48, 136, 41][rnd(8)];
  const salt = randBytes(16), ev = randBytes(16), evh = Ref.sha1Digest(ev);
  const r = new Ref.Rc4Cipher(Ref.cryptoApiKey(good ? pw : pw + 'x', salt, bits)(0));
  const header = Ref.catBytes(randBytes(16), le32(bits), randBytes(12));
  return Ref.catBytes(le16(1), le16(2 + rnd(3)), le16(2), le32(0), le32(32), header, le32(16), salt, r.apply(ev.slice()), le32(20), r.apply(evh.slice()));
}
const xorPass = (pw: string, biff5: boolean) => (biff5 ? Ref.catBytes(le16(rnd(65536)), le16(Ref.xorVerifier(pw))) : Ref.catBytes(le16(0), le16(rnd(65536)), le16(Ref.xorVerifier(pw))));

describe('Office の暗号を Rust にした版が凍結した TypeScript と同じ', () => {
  test('MD5・SHA-1 (Node の crypto とも)', () => {
    for (let i = 0; i < N; i++) {
      const m = randBytes(i < 200 ? i : rnd(5000));
      expect(hex(New.md5Digest(m))).toBe(crypto.createHash('md5').update(m).digest('hex'));
      expect(hex(New.sha1Digest(m))).toBe(crypto.createHash('sha1').update(m).digest('hex'));
    }
  });
  test('RC4 を何回かに分けて当てる (鍵の長さ 0〜300)', () => {
    for (let i = 0; i < N; i++) {
      const key = randBytes(rnd(300));
      const a = new New.Rc4Cipher(key), b = new Ref.Rc4Cipher(key);
      for (let j = rnd(5) + 1; j > 0; j--) { const d = randBytes(rnd(3000)); expect(hex(a.apply(d.slice()))).toBe(hex(b.apply(d.slice()))); }
    }
  });
  test('Excel の Workbook を解く (RC4・RC4 CryptoAPI・XOR・BIFF5 の XOR、合う・合わないパスワード、壊れた FILEPASS)', () => {
    for (let i = 0; i < N; i++) {
      const pw = rnd(4) ? randPw() : New.XLS_DEFAULT_PASSWORD, good = rnd(4) > 0;
      const kind = rnd(5);
      let fp = kind === 0 ? rc4Pass(pw, good) : kind === 1 ? apiPass(pw, good) : kind === 2 ? xorPass(pw, false) : kind === 3 ? xorPass(pw, true) : randBytes(rnd(80));
      if (rnd(8) === 0) { fp = fp.slice(); fp[rnd(fp.length || 1)] ^= 1 << rnd(8); }
      const wb = workbook(fp);
      const usePw = good || kind >= 2 ? pw : pw + 'y';
      expect(hex(New.decryptXlsWorkbook(wb, usePw))).toBe(hex(Ref.decryptXlsWorkbook(wb, usePw)));
    }
  });
  test('Word の流れを 512 バイトごとの鍵で解く (RC4・RC4 CryptoAPI、頭の skip)', () => {
    for (let i = 0; i < N; i++) {
      const pw = randPw(), salt = randBytes(16), api = rnd(2) === 1, bits = [0, 40, 56, 128][rnd(4)];
      const kn = api ? New.cryptoApiKey(pw, salt, bits) : New.rc4Key(pw, salt);
      const kr = api ? Ref.cryptoApiKey(pw, salt, bits) : Ref.rc4Key(pw, salt);
      const data = randBytes(rnd(4) ? rnd(5000) : rnd(70000));
      const skip = rnd(3) ? rnd(100) : rnd(data.length + 600);
      expect(hex(rc4Blocks(data, kn, skip))).toBe(hex(Ref.rc4Blocks(data, kr, skip)));
    }
  });
  test('Blowfish の CFB (解く・暗号化、鍵 1〜56 バイト) と、引数の誤りの例外', () => {
    for (let i = 0; i < N; i++) {
      const key = randBytes(1 + rnd(56)), iv = randBytes(8), data = randBytes(rnd(4) ? rnd(200) : rnd(20000));
      expect(hex(NewBf.blowfishCfbDecrypt(key, iv, data))).toBe(hex(RefBf.blowfishCfbDecrypt(key, iv, data)));
      expect(hex(NewBf.blowfishCfbEncrypt(key, iv, data))).toBe(hex(RefBf.blowfishCfbEncrypt(key, iv, data)));
    }
    const err = (f: () => unknown) => { try { f(); } catch (e) { return String(e); } return 'なし'; };
    for (const [k, v] of [[0, 8], [57, 8], [8, 7], [8, 9]]) {
      expect(err(() => NewBf.blowfishCfbDecrypt(new Uint8Array(k), new Uint8Array(v), new Uint8Array(4))))
        .toBe(err(() => RefBf.blowfishCfbDecrypt(new Uint8Array(k), new Uint8Array(v), new Uint8Array(4))));
    }
  });
});
