// 【追加 0.12101】Outlook のメール (.msg) を .eml に組み直す (common/msg、rust/kernels/src/msg.rs)。見本は作りもの (fixtures/msg-make.mjs)
import { describe, expect, test } from 'vitest';
import { msgToEml } from '../../src/common/msg';
import { headerText, parseMime, partText, walkParts, type MimePart } from '../../src/common/mime';
import { PROPS, attach, bin, buildCfb, props, recip, uni } from '../fixtures/msg-make.mjs';

const filetime = (iso: string) => (BigInt(Date.parse(iso)) + 11644473600000n) * 10000n;
const sjisHello = Buffer.from([0x8c, 0x8f, 0x96, 0xbc]);   // 「件名」の Shift_JIS
const parse = (tree: Record<string, unknown>) => parseMime(msgToEml(new Uint8Array(buildCfb(tree))));
const parts = (m: MimePart) => [...walkParts(m)];
const big = Buffer.alloc(10000, 7);   // 4096 バイト以上 (小さい区画でない流れ)

const main = {
  [PROPS]: props(32, [[0x0039, 0x0040, filetime('2026-12-25T01:02:03Z')]]),
  ...uni('0037', '打合せ記録の送付'), ...uni('0C1A', '佐藤 太郎'), ...uni('5D01', 'taro@example.jp'),
  ...uni('1000', '本文の 1 行目\r\n2 行目\r\n'), ...bin('1013', '<html><head><meta charset="utf-8"></head><body><p>HTML の本文</p></body></html>'),
  [recip(0)]: { [PROPS]: props(8, [[0x0c15, 3, 1]]), ...uni('3001', '鈴木 花子'), ...uni('39FE', 'hanako@example.jp') },
  [recip(1)]: { [PROPS]: props(8, [[0x0c15, 3, 2]]), ...uni('3001', '田中'), ...uni('39FE', 'tanaka@example.jp') },
  [attach(0)]: { [PROPS]: props(8, [[0x3705, 3, 1]]), ...uni('3707', '図面一覧 (最終).csv'), ...bin('3701', big) },
  [attach(1)]: {
    [PROPS]: props(8, [[0x3705, 3, 5]]), ...uni('3001', '転送したメール'),
    '__substg1.0_3701000D': { [PROPS]: props(24), ...uni('0037', '中のメール'), ...uni('1000', '中の本文') },
  },
};

describe('.msg を .eml に (0.12101)', () => {
  test('件名・差出人・宛先・日付・本文・添付・埋め込んだメール', () => {
    const m = parse(main);
    expect(headerText(m, 'subject')).toBe('打合せ記録の送付');
    expect(headerText(m, 'from')).toContain('佐藤 太郎');
    expect(headerText(m, 'from')).toContain('taro@example.jp');
    expect(headerText(m, 'to')).toContain('hanako@example.jp');
    expect(headerText(m, 'cc')).toContain('tanaka@example.jp');
    expect(headerText(m, 'date')).toContain('25 Dec 2026');
    const all = parts(m);
    expect(all.some(p => p.type === 'text/plain' && partText(p).includes('本文の 1 行目'))).toBe(true);
    expect(all.some(p => p.type === 'text/html' && partText(p).includes('HTML の本文'))).toBe(true);
    const att = all.find(p => p.filename === '図面一覧 (最終).csv');
    expect(att && Buffer.from(att.body).equals(big)).toBe(true);
    const inner = all.find(p => p.type === 'message/rfc822');
    expect(inner).toBeTruthy();
    expect(all.some(p => partText(p).includes('中の本文'))).toBe(true);
  });
  test('Unicode でない保存 (Shift_JIS、コードページ 932)', () => {
    const m = parse({ [PROPS]: props(32, [[0x3ffd, 3, 932]]), '__substg1.0_0037001E': sjisHello, '__substg1.0_1000001E': sjisHello });
    expect(headerText(m, 'subject')).toBe('件名');
    expect(parts(m).some(p => partText(p).includes('件名'))).toBe(true);
  });
  // 【追加 0.12181】無圧縮の RTF の長さが合わないと部品が止まり、件名も添付も出なかった
  test('RTF だけの本文: 無圧縮、長さが合わないもの、後ろに余分なもの', () => {
    const rtf = Buffer.from('{\\rtf1 hello}');
    const pack = (kind: number, raw: number, body: Buffer, crc = 0) => {
      const h = Buffer.alloc(16);
      h.writeUInt32LE(body.length + 12, 0); h.writeUInt32LE(raw, 4); h.writeUInt32LE(kind, 8); h.writeUInt32LE(crc, 12);
      return Buffer.concat([h, body]);
    };
    const open = (c: Buffer) => parts(parse({ [PROPS]: props(32), ...uni('0037', '件名'), ...bin('1009', c) }));
    const body = (c: Buffer) => { const a = open(c).find(p => p.filename === '本文.rtf'); return a && Buffer.from(a.body).toString('latin1'); };
    for (const raw of [rtf.length, rtf.length + 5, 0xffffffff]) expect(body(pack(0x414C454D, raw, rtf))).toBe(rtf.toString('latin1'));
    // [MS-OXRTFCP] 4.1.1 の見本
    const c = Buffer.from('2d0000002b0000004c5a4675f1c5c7a703000a00726370673132354232' + '0af32068656c090020627705b06c647d0a800fa0', 'hex');
    expect(body(c)).toBe('{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n');
    expect(body(Buffer.concat([c, Buffer.alloc(3)]))).toBe('{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n');
    expect(body(pack(0x75465A4C, 5, rtf))).toBeUndefined();   // CRC が違う。件名などは出る
    expect(body(Buffer.alloc(10))).toBeUndefined();
  });
  test('読めないもの', () => {
    expect(() => msgToEml(new TextEncoder().encode('not a compound file'))).toThrow(/形式ではありません/);
    expect(() => msgToEml(new Uint8Array(buildCfb({ WordDocument: Buffer.from('x') })))).toThrow(/中身がありません/);
  });
  test('壊れたものは例外か .eml を返し、止まらない', () => {
    const src = new Uint8Array(buildCfb(main));
    let seed = 1;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let i = 0; i < 1500; i++) {
      const d = i % 3 ? src.slice() : src.slice(0, rnd(src.length));
      for (let j = rnd(8); j >= 0 && d.length; j--) d[rnd(d.length)] = rnd(256);
      try { msgToEml(d); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
    expect(headerText(parse(main), 'subject')).toBe('打合せ記録の送付');   // 壊れた入力の後も部品は使える
  }, 120000);
});
