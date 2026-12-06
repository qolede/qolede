// 【追加 0.1301】17 回目のコード全体レビューの直し
import { describe, expect, it } from 'vitest';
import { gzipSync, deflateRawSync } from 'node:zlib';
import { gunzip, gunzipMembers } from '../../src/common/archive';
import { inflate64 } from '../../src/common/inflate64';
import { UserError, errorKind } from '../../src/common/errors';
import { DwgReader, JwwReader, P21Reader } from '../../src/cad-engine/index';
import { DwgR12Reader } from '../../src/cad-engine/dwg-r12';
import { gpsLeapSeconds } from '../../src/app/formats/points/point-read';

const enc = (s: string) => new TextEncoder().encode(s);
const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const cat = (...xs: Uint8Array[]) => { const o = new Uint8Array(xs.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };
const jp = /[぀-ヿ一-鿿]/;

describe('R1 読み取りの失敗の知らせを日本語に', () => {
  it('JWW・DWG・P21 の形式の誤りが日本語で出る', async () => {
    const bad = enc('JwwDatX.' + '\0'.repeat(200));
    for (const p of [JwwReader.parse(ab(bad), 'a.jww'), DwgReader.parse(ab(enc('AC10')), 'a.dwg'), P21Reader.parse(ab(enc('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;\n')), 'a.p21')]) {
      const e: any = await p.catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Error);
      expect(errorKind(e)).not.toBe('internal');
      expect(String(e.message)).toMatch(jp);
    }
  });
});

describe('R2 メンバーが 2 つ以上の gzip・後ろが 0 の詰め物の .gz', () => {
  const a = enc('はじめのメンバー '.repeat(500)), b = enc('次のメンバー '.repeat(300));
  const two = cat(gzipSync(a), gzipSync(b));
  it('メンバーごとに展開してつなぐ', () => {
    expect(gunzipMembers(two, 1 << 20)).toEqual(cat(a, b));
  });
  it('後ろの 0 の詰め物を読み飛ばす', () => {
    expect(gunzipMembers(cat(gzipSync(a), new Uint8Array(10240)), 1 << 20)).toEqual(a);
  });
  it('CRC が合わない・後ろにごみがあるときは null (元の失敗を出す)', () => {
    const broken = two.slice(); broken[gzipSync(a).length - 6] ^= 0xff;
    expect(gunzipMembers(broken, 1 << 20)).toBeNull();
    expect(gunzipMembers(cat(gzipSync(a), enc('junk')), 1 << 20)).toBeNull();
  });
  it('上限を超えたら UserError', () => {
    expect(() => gunzipMembers(two, 1000)).toThrow(UserError);
  });
  it('gunzip (Blob) でも 2 つのメンバーを全部返す', async () => {
    expect(await gunzip(new Blob([two]), 1 << 20)).toEqual(cat(a, b));
    expect(await gunzip(new Blob([cat(gzipSync(a), new Uint8Array(512))]), 1 << 20)).toEqual(a);
  });
  it('inflate64 が使った入力のバイト数を返す', () => {
    const raw = deflateRawSync(a), info = { consumed: -1 };
    expect(inflate64(cat(raw, enc('TAIL')), 1 << 20, false, info)).toEqual(a);
    expect(info.consumed).toBe(raw.length);
  });
});

describe('R3 ENDREP の無い REPEAT の後ろに図形が多い R12 以前の DWG', () => {
  it('20 万件でも RangeError にならない', () => {
    const recs: any[] = [[{ code: 0, value: 'REPEAT' }]];
    for (let i = 0; i < 200000; i++) recs.push([{ code: 0, value: 'LINE' }]);
    const top = DwgR12Reader.prototype.repeats.call({}, recs, []);
    expect(top.length).toBe(200000);
  });
});

describe('R4 LAS の計測の日時の閏秒 (1999 年より前)', () => {
  it('時期ごとの GPS − UTC', () => {
    expect(gpsLeapSeconds(Date.UTC(1980, 5, 1))).toBe(0);
    expect(gpsLeapSeconds(Date.UTC(1985, 0, 1))).toBe(3);
    expect(gpsLeapSeconds(Date.UTC(1997, 5, 30))).toBe(11);
    expect(gpsLeapSeconds(Date.UTC(1997, 6, 2))).toBe(12);
    expect(gpsLeapSeconds(Date.UTC(2005, 0, 1))).toBe(13);
    expect(gpsLeapSeconds(Date.UTC(2020, 0, 1))).toBe(18);
  });
});
