// @vitest-environment happy-dom
// 【追加 0.1118】ZIP の Deflate64 と、暗号化した ZIP (ZipCrypto・WinZip の AES) を合言葉で開く。
// 見本は tests/fixtures/zip-crypt-make.mjs が Node の crypto (OpenSSL の AES・PBKDF2・HMAC) で試験の場で作る (Qolédé の実装とは別の作り)。
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { ZipReader } from '../../src/common/archive/zip';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { inflate64 } from '../../src/common/archive/inflate64';
import { winzipAesCtr } from '../../src/common/archive/crypto';   // 【変更 0.1593】1 ブロックの暗号化は rust/kernels の中になった
import { askZipPassword, encryptedProbe } from '../../src/app/delivery/zip-password';
// @ts-expect-error 試験の見本の作り手 (JavaScript)
import { aesExtra, aesEncrypt, crc32, deflate64Fixed, encryptedZip, zipCryptoEncrypt, zipWith } from '../fixtures/zip-crypt-make.mjs';

const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
const TEXT = Buffer.from('暗号化した ZIP の見本です。工事写真・図面・報告書。\n'.repeat(80), 'utf8');
async function open(zip: Buffer, password?: string) {
  const list = ZipReader.listEntries(ab(zip));
  const e = { ...list[0], ...(password !== undefined ? { password } : {}) };
  return { list, out: await ZipReader.extract(ab(zip), e) };
}

// 【変更 0.1593】AES の 1 ブロックの暗号化は rust/kernels (WebAssembly) の中になったので、CTR の全体を Node (OpenSSL) と比べる。
// 4,080 バイトを超える長さ (0.1592 までは桁が上がらず化けた) と、2 桁目に上がる 1 MB 超も見る
describe('WinZip の AES-CTR', () => {
  const ref = (key: Buffer, data: Buffer) => {
    const ecb = crypto.createCipheriv('aes-' + key.length * 8 + '-ecb', key, null); ecb.setAutoPadding(false);
    const out = Buffer.alloc(data.length), ctr = Buffer.alloc(16);
    for (let off = 0; off < data.length; off += 16) {
      for (let i = 0; i < 16; i++) { ctr[i] = (ctr[i] + 1) & 0xff; if (ctr[i] !== 0) break; }
      const s = ecb.update(ctr);
      for (let i = 0; i < 16 && off + i < data.length; i++) out[off + i] = data[off + i] ^ s[i];
    }
    return out;
  };
  for (const kl of [16, 24, 32]) {
    test('鍵 ' + kl * 8 + ' ビット', () => {
      for (const n of [0, 1, 15, 16, 17, 4080, 4081, 4097, 70000, (65536 + 3) * 16 + 5]) {
        const key = crypto.randomBytes(kl), data = crypto.randomBytes(n);
        expect(Buffer.from(winzipAesCtr(key, data)).equals(ref(key, data)), 'n=' + n).toBe(true);
      }
    });
  }
  test('鍵の長さが違えば断る', () => { expect(() => winzipAesCtr(new Uint8Array(20), new Uint8Array(16))).toThrow(/鍵の長さ/); });
});

describe('Deflate64', () => {
  test('ふつうの Deflate も読める (Node の zlib で圧縮したもの)', () => {
    const data = Buffer.concat([TEXT, crypto.randomBytes(5000), TEXT]);
    for (const level of [0, 1, 9]) expect(Buffer.from(inflate64(zlib.deflateRawSync(data, { level }), 1 << 20, false)).equals(data)).toBe(true);
  });
  test('64 KB の窓 (距離 32 KB 超え)・長さの符号 285 の 16 ビット (3〜65,538)', () => {
    const r = crypto.randomBytes(40000);
    const data = Buffer.concat([r, r.subarray(0, 30000), r.subarray(5, 8)]);
    const comp = deflate64Fixed(data, [{ lit: 40000 }, { len: 30000, dist: 40000 }, { lit: 3 }]);
    expect(Buffer.from(inflate64(comp, 1 << 20)).equals(data)).toBe(true);
    // ふつうの Deflate としては、距離が 32 KB を超える (距離の符号 30) ので壊れている
    const far = deflate64Fixed(Buffer.concat([r, r.subarray(0, 100)]), [{ lit: 40000 }, { len: 100, dist: 40000 }]);
    expect(Buffer.from(inflate64(far, 1 << 20)).equals(Buffer.concat([r, r.subarray(0, 100)]))).toBe(true);
    expect(() => inflate64(far, 1 << 20, false)).toThrow();
  });
  test('ZIP の方式 9 を展開して CRC を確かめる。上限を超えるものは断る', async () => {
    const r = crypto.randomBytes(1000);
    const data = Buffer.concat([r, r, r, r]);
    const zip = zipWith([{ name: 'a.bin', data, method: 9, store: deflate64Fixed(data, [{ lit: 1000 }, { len: 3000, dist: 1000 }]) }]);
    const { out } = await open(zip);
    expect(Buffer.from(out).equals(data)).toBe(true);
    await expect(ZipReader.extract(ab(zip), ZipReader.listEntries(ab(zip))[0], 0, 100)).rejects.toMatchObject({ tooLarge: true });
    const bad = zipWith([{ name: 'a.bin', data, method: 9, crc: 1234, store: deflate64Fixed(data, [{ lit: 1000 }, { len: 3000, dist: 1000 }]) }]);
    await expect(open(bad)).rejects.toThrow(/CRC/);
  });
});

describe('ZipCrypto', () => {
  test('合言葉で解いて展開する (Deflate・無圧縮)', async () => {
    expect(Buffer.from((await open(encryptedZip('zipcrypto', 'a.txt', TEXT, 'qolede'), 'qolede')).out).equals(TEXT)).toBe(true);
    expect(Buffer.from((await open(encryptedZip('zipcrypto', 'a.txt', TEXT, 'p@ss 日本', { store: true }), 'p@ss 日本')).out).equals(TEXT)).toBe(true);
  });
  test('合言葉が無ければ今までどおり断り、違えば badPassword', async () => {
    const zip = encryptedZip('zipcrypto', 'a.txt', TEXT, 'qolede');
    await expect(open(zip)).rejects.toThrow(/暗号化/);
    // 確かめの 1 バイトが偶然合う (256 分の 1) こともあるので、何通りか試す
    let rejected = 0;
    for (const pw of ['x', 'qoled', 'Qolede', 'qolede ', '1234']) { try { await open(zip, pw); } catch (e: any) { if (e.badPassword || /CRC|壊れ/.test(e.message)) rejected++; } }
    expect(rejected).toBe(5);
  });
  test('データ記述子のある書庫 (フラグ 3) は、更新時刻の上の 1 バイトでも確かめる', async () => {
    const crc = crc32(TEXT), comp = zlib.deflateRawSync(TEXT);
    const zip = zipWith([{ name: 'a.txt', data: TEXT, method: 8, flags: 1 | 8, crc, time: 0x7a00, store: zipCryptoEncrypt(comp, 'qolede', 0x7a) }]);
    expect(Buffer.from((await open(zip, 'qolede')).out).equals(TEXT)).toBe(true);
  });
});

describe('WinZip の AES', () => {
  for (const strength of [1, 2, 3]) for (const version of [1, 2]) {
    test('鍵 ' + [0, 128, 192, 256][strength] + ' ビット・AE-' + version, async () => {
      const zip = encryptedZip('aes', 'a.txt', TEXT, 'qolede', { strength, version });
      const { list, out } = await open(zip, 'qolede');
      expect(list[0].aes).toEqual({ version, strength, method: 8 });
      expect(Buffer.from(out).equals(TEXT)).toBe(true);
    });
  }
  test('合言葉が違えば badPassword、中身を書き換えると認証の値で見つける', async () => {
    const zip = encryptedZip('aes', 'a.txt', TEXT, 'qolede');
    await expect(open(zip, 'wrong')).rejects.toMatchObject({ badPassword: true });
    const t = Buffer.from(zip);
    t[30 + 5 + 11 + 16 + 2 + 3] ^= 1;   // 頭 30・名前 5・拡張 11・塩 16・確かめ 2 の後の暗号
    await expect(open(t, 'qolede')).rejects.toThrow(/認証/);
  });
  test('【追加 0.1593】4,080 バイトを超える中身も解ける (0.1592 までは CTR の桁が上がらず化けた)', async () => {
    const big = crypto.randomBytes(100000);
    for (const strength of [1, 3]) expect(Buffer.from((await open(encryptedZip('aes', 'big.bin', big, 'qolede', { strength }), 'qolede')).out).equals(big)).toBe(true);
  });
  test('無圧縮の中身 (方式 0) も', async () => {
    const data = Buffer.from('abc'.repeat(100));
    const zip = zipWith([{ name: 'b.txt', data, method: 99, flags: 1, crc: 0, extra: aesExtra(2, 1, 0), store: aesEncrypt(data, 'pw', 1) }]);
    expect(Buffer.from((await open(zip, 'pw')).out).equals(data)).toBe(true);
  });
});

describe('合言葉を聞く・確かめる', () => {
  test('checkPassword は中身を解かずに確かめる (ZipCrypto・AES)', async () => {
    for (const kind of ['zipcrypto', 'aes']) {
      const zip = encryptedZip(kind, 'a.txt', TEXT, 'qolede');
      const blob = new Blob([zip]);
      const e = (await ZipReader.listEntriesOfBlob(blob))[0];
      expect(await ZipReader.checkPassword(blob, e, 'qolede')).toBe(true);
      expect(await ZipReader.checkPassword(blob, e, 'nope!')).toBe(kind === 'zipcrypto' ? await ZipReader.checkPassword(blob, e, 'nope!') : false);
    }
  });
  test('askZipPassword: 違えば聞き直し、合えば返す。やめれば null。暗号化が無ければ聞かない', async () => {
    const zip = encryptedZip('aes', 'a.txt', TEXT, 'qolede');
    const blob = new Blob([zip]);
    const entries = await ZipReader.listEntriesOfBlob(blob);
    const said: string[] = [];
    const answers = ['bad', 'qolede'];
    expect(await askZipPassword(blob, entries, 'x.zip', async (_t, m) => { said.push(m); return answers.shift() ?? null; })).toBe('qolede');
    expect(said[1]).toMatch(/違います/);
    expect(await askZipPassword(blob, entries, 'x.zip', async () => null)).toBeNull();
    expect(await askZipPassword(blob, entries, 'x.zip', async () => 'bad')).toBeNull();   // 3 回とも違う
    const plain = new Blob([zipWith([{ name: 'p.txt', data: TEXT, method: 0, store: TEXT }])]);
    let asked = false;
    expect(await askZipPassword(plain, await ZipReader.listEntriesOfBlob(plain), 'p.zip', async () => { asked = true; return 'x'; })).toBeNull();
    expect(asked).toBe(false);
    expect(encryptedProbe(entries)).toBe(entries[0]);
  });
  test('ZipDelivery.read: 合言葉があれば暗号化した中身も開き、無ければ数を知らせる', async () => {
    const zip = zipWith([
      { name: 'PRODUCT/INDEX_C.XML', data: Buffer.from('<a/>'), method: 0, store: Buffer.from('<a/>') },
      { name: 'PRODUCT/OTHRS/a.txt', data: TEXT, method: 8, flags: 1, crc: crc32(TEXT), store: zipCryptoEncrypt(zlib.deflateRawSync(TEXT), 'qolede', crc32(TEXT) >>> 24) }]);
    const blob = Object.assign(new Blob([zip]), { name: 'x.zip' });
    const a = await ZipDelivery.read(blob, () => {}, { password: 'qolede' });
    expect(a.files.map(f => (f as any).customPath).sort()).toEqual(['x/INDEX_C.XML', 'x/OTHRS/a.txt']);
    const b = await ZipDelivery.read(blob);
    expect(b.files.length).toBe(1);
    expect(b.notes.join()).toMatch(/暗号化された 1 件は開けません/);
  });
});
