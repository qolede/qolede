// @vitest-environment happy-dom
// 圧縮した花子の図面 (.jhdc・.jhtc) の試験。見本は使わず、docs/formats/hanako-jhd.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { crc16 } from '../../src/common/archive/lh5';

const SEC = 512;
/** 小さい複合文書 (CFB)。流れは 4,096 バイト以上 (ミニの流れにしない)、数は 3 つまで */
function cfb(streams: { name: string; data: Uint8Array }[]): Uint8Array {
  const need = streams.map(s => Math.ceil(Math.max(4096, s.data.length) / SEC));
  const u8 = new Uint8Array(SEC * (3 + need.reduce((a, b) => a + b, 0))), dv = new DataView(u8.buffer);
  u8.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1], 0);
  dv.setUint16(24, 0x3E, true); dv.setUint16(26, 3, true); dv.setUint16(28, 0xFFFE, true); dv.setUint16(30, 9, true); dv.setUint16(32, 6, true);
  dv.setUint32(44, 1, true); dv.setUint32(48, 1, true); dv.setUint32(56, 4096, true); dv.setUint32(60, 0xFFFFFFFE, true); dv.setUint32(68, 0xFFFFFFFE, true);
  for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, i === 0 ? 0 : 0xFFFFFFFF, true);
  const sec = (i: number) => SEC * (1 + i);
  for (let i = 0; i < SEC / 4; i++) dv.setUint32(sec(0) + i * 4, 0xFFFFFFFF, true);
  dv.setUint32(sec(0), 0xFFFFFFFD, true); dv.setUint32(sec(0) + 4, 0xFFFFFFFE, true);
  const entry = (i: number, name: string, type: number, child: number, right: number, start: number, size: number) => {
    const o = sec(1) + i * 128;
    for (let k = 0; k < name.length; k++) dv.setUint16(o + k * 2, name.charCodeAt(k), true);
    dv.setUint16(o + 64, (name.length + 1) * 2, true); u8[o + 66] = type; u8[o + 67] = 1;
    dv.setUint32(o + 68, 0xFFFFFFFF, true); dv.setUint32(o + 72, right, true); dv.setUint32(o + 76, child, true);
    dv.setUint32(o + 116, start, true); dv.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, 0xFFFFFFFF, 0xFFFFFFFE, 0);
  let first = 2;
  streams.forEach((s, k) => {
    const n = need[k]!;
    for (let i = 0; i < n; i++) dv.setUint32(sec(0) + (first + i) * 4, i === n - 1 ? 0xFFFFFFFE : first + i + 1, true);
    u8.set(s.data, sec(first));
    entry(1 + k, s.name, 2, 0xFFFFFFFF, k + 1 < streams.length ? 2 + k : 0xFFFFFFFF, first, Math.max(4096, s.data.length));
    first += n;
  });
  return u8;
}
/** -lh5- の一番単純な形: どの字も 8 ビットの符号、一致の参照なし */
function lh5Literals(data: Uint8Array): number[] {
  const out: number[] = [];
  let acc = 0, bits = 0;
  const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) { acc = (acc << 1) | ((v >> i) & 1); if (++bits === 8) { out.push(acc); acc = 0; bits = 0; } } };
  put(data.length, 16);
  put(0, 5); put(10, 5);    // 符号の長さの表: いつも 10 (長さ 8)
  put(256, 9);              // 字の表: 256 個
  put(0, 4); put(0, 4);     // 位置の表 (使わない)
  for (const b of data) put(b, 8);
  if (bits) out.push(acc << (8 - bits));
  return out;
}
/** JSCompDocument: 38 バイトの頭と、中身 1 つの LHA (レベル 1) */
function packed(inner: Uint8Array): Uint8Array {
  const body = lh5Literals(inner), h = 27, a = new Array(h).fill(0), le = (at: number, v: number, n: number) => { for (let i = 0; i < n; i++) a[at + i] = (v >>> (8 * i)) & 255; };
  a[0] = h - 2; [...'-lh5-'].forEach((c, i) => { a[2 + i] = c.charCodeAt(0); });
  le(7, body.length, 4); le(11, inner.length, 4); a[19] = 0x20; a[20] = 1; le(22, crc16(inner), 2); a[24] = 0x4D;
  a[1] = a.slice(2).reduce((s, v) => (s + v) & 255, 0);
  return new Uint8Array([38, 0, ...[...'JustCompressedDocument'].map(c => c.charCodeAt(0)), ...new Array(14).fill(0), ...a, ...body, 0]);
}
/** 線 1 本の花子の図面 */
function drawing(): Uint8Array {
  const vec = new Uint8Array(4096);
  vec.set([1, 0, 1, 0x60, 0, 32, 0, 0, 0, 16, 0, 0x11, 0x22, 0x33, 0, 0], 0);   // 画層・種類・長さ・印・太さ・色
  const dv = new DataView(vec.buffer);
  [-16000, -16000, -15000, -16000].forEach((v, i) => dv.setInt32(16 + 4 * i, v));
  return cfb([{ name: 'FDMVector', data: vec }, { name: 'FDMIndex', data: new Uint8Array(4096) }]);
}

describe('圧縮した花子の図面', () => {
  for (const name of ['図面.jhdc', 'ひな形.jhtc']) {
    test(name + ' を展開して、花子の図面として開く', async () => {
      const outer = cfb([{ name: 'JSCompDocument', data: packed(drawing()) }]).buffer as ArrayBuffer;
      const doc: any = await OfficeCore.open(new File([outer], name), outer);
      expect([doc.format, doc.pages]).toEqual(['jhd', 1]);
      const host = document.createElement('div');
      await doc.render(host);
      expect(host.querySelector('path')!.getAttribute('d')).toBe('M-16000 -16000L-15000 -16000');
      doc.destroy();
    });
  }
});
