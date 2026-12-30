// @vitest-environment happy-dom
// 【追加 0.8512】パスワードで暗号化された .doc・.xls・.ppt を、利用者が入れたパスワードで開く。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-crypt-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { readXls } from '../../src/office-core/excel/reader';
import { docKey, rc4Blocks } from '../../src/office-core/word/crypt';
import { OfficePasswordError } from '../../src/office-core/common/prelude';
import { rc4Key } from '../../src/office-core/excel/crypt';
import { PptFallback } from '../../src/app/formats/office/ppt-fallback';
import { OfficeView } from '../../src/app/formats/office/office-view';

const FX = path.resolve(__dirname, '../fixtures/poi-crypt');
const has = fs.existsSync(path.join(FX, 'password_tika_binaryrc4.doc'));
const ab = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const cfbOf = (f: string) => readCfb(ab(f));
const texts = (o: unknown, acc: string[] = []): string[] => {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (typeof v === 'string' && (k === 'text' || k === 't')) acc.push(v); else texts(v, acc); }
  return acc;
};
const errOf = (f: () => unknown) => { try { f(); } catch (e) { return e; } return null; };

describe('解く部品', () => {
  it('rc4Blocks は 512 バイトごとに鍵を作り直し、頭の skip バイトはそのまま (鍵の流れは進める)', () => {
    const keyFor = rc4Key('pw', new Uint8Array(16));
    const plain = Uint8Array.from({ length: 1300 }, (_, i) => i & 255);
    const enc = rc4Blocks(plain, keyFor, 0);
    expect(rc4Blocks(enc, keyFor, 0)).toEqual(plain);   // 同じ鍵で 2 回かけると元に戻る
    const part = rc4Blocks(plain, keyFor, 600);
    expect(part.subarray(0, 600)).toEqual(plain.subarray(0, 600));
    expect(part.subarray(600)).toEqual(enc.subarray(600));   // 600 バイト目からは頭から解いたのと同じ
  });
  it('docKey は知らない方式・短すぎる頭を断る', () => {
    expect(() => docKey(new Uint8Array([9, 0, 9, 0, 0, 0, 0, 0]), 'x')).toThrow('方式');
    expect(() => docKey(new Uint8Array([1, 0, 1, 0]), 'x')).toThrow('壊れて');
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('.doc (RC4・RC4 CryptoAPI) をパスワードで解いて読む', () => {
    expect(texts(readDoc(cfbOf('password_tika_binaryrc4.doc'), 'tika').blocks).join('')).toContain('This is an encrypted Word 2007 File.');
    expect(texts(readDoc(cfbOf('password_password_cryptoapi.doc'), 'password').blocks).join('')).toContain('This is a test');
  });
  it('.doc のパスワードが無い・違うときは OfficePasswordError (wrong で見分ける)', () => {
    const a = errOf(() => readDoc(cfbOf('password_tika_binaryrc4.doc')));
    expect(a).toBeInstanceOf(OfficePasswordError);
    expect((a as OfficePasswordError).wrong).toBe(false);
    expect((a as Error).message).toContain('パスワードで保護');
    const b = errOf(() => readDoc(cfbOf('password_password_cryptoapi.doc'), 'Password'));
    expect((b as OfficePasswordError).wrong).toBe(true);
  });
  it('.xls (RC4 CryptoAPI・XOR) をパスワードで解いて読む。既定のパスワードの知らせは出さない', () => {
    const w = readXls(cfbOf('password.xls'), 'password');
    expect(w.sheets.length).toBe(3);
    expect(w.decrypted).toBe(false);
    expect(readXls(cfbOf('xor-encryption-abc.xls'), 'abc').sheets.length).toBe(1);
    expect((errOf(() => readXls(cfbOf('password.xls'))) as OfficePasswordError).wrong).toBe(false);
    expect((errOf(() => readXls(cfbOf('xor-encryption-abc.xls'), 'abd')) as OfficePasswordError).wrong).toBe(true);
  });
  it('.ppt は予備の読み取りがパスワードで解く (【変更 0.10758】自前の rust/ppt。0.10757 までは @web-ppt/core)', async () => {
    await expect(PptFallback.open(ab('Password_Protected-hello.ppt'), null)).rejects.toBeInstanceOf(OfficePasswordError);
    const doc = await PptFallback.open(ab('Password_Protected-hello.ppt'), null, 'hello');
    expect(doc.pages).toBe(1);
    doc.destroy();
    const d2 = await PptFallback.open(ab('cryptoapi-proc2356.ppt'), null, 'crypto');
    expect(d2.pages).toBeGreaterThan(0);
    d2.destroy();
    const e = await PptFallback.open(ab('Password_Protected-hello.ppt'), null, 'hellp').catch(x => x);
    expect((e as OfficePasswordError).wrong).toBe(true);
  }, 60000);
  it('画面の側は 3 回まで聞き直し、やめたら null', async () => {
    const file = new File([new Uint8Array(ab('password_tika_binaryrc4.doc'))], 'a.doc');
    const rec = { name: 'a.doc', file } as unknown as Parameters<typeof OfficeView.openWithPassword>[0];
    const asked: string[] = [];
    const answers = ['x', 'y', 'tika'];
    const doc = await OfficeView.openWithPassword(rec, ab('password_tika_binaryrc4.doc'), false, () => false, async (_t, m) => { asked.push(m); return answers.shift() ?? null; });
    expect(doc?.kind).toBe('word');
    expect(asked.length).toBe(3);
    expect(asked[1]).toContain('合言葉が違います');
    doc?.destroy?.();
    const none = await OfficeView.openWithPassword(rec, ab('password_tika_binaryrc4.doc'), false, () => false, async () => null);
    expect(none).toBeNull();
  });
});
