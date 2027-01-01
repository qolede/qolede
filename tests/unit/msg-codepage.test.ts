// .msg の 1 バイト系の文字 (型 001E) のコードページ: 件名などは 0x3FFD、無ければ言語 (0x3FF1)。0x3FDE は本文と HTML のもの
import { describe, expect, it } from 'vitest';
import { msgToEml } from '../../src/common/msg';
import { buildCfb } from '../fixtures/msg-make.mjs';

const props = (list: [number, number][]) => {
  const b = Buffer.alloc(32 + 16 * list.length);
  list.forEach(([id, v], i) => { b.writeUInt16LE(0x0003, 32 + 16 * i); b.writeUInt16LE(id, 34 + 16 * i); b.writeUInt32LE(v, 40 + 16 * i); });
  return b;
};
const subject = (bytes: number[], list: [number, number][]) => {
  const eml = new TextDecoder().decode(msgToEml(new Uint8Array(buildCfb({ '__properties_version1.0': props(list), '__substg1.0_0037001E': Buffer.from(bytes) }))));
  const m = /^Subject: =\?UTF-8\?B\?([^?]*)\?=/m.exec(eml);
  return m ? Buffer.from(m[1]!, 'base64').toString() : /^Subject: (.*)$/m.exec(eml)?.[1]?.trim();
};
const west = [0x61, 0xF6, 0xE4, 0xFC];                       // aöäü (windows-1252)
const sjis = [0x93, 0xFA, 0x96, 0x7B];                       // 日本 (Shift_JIS)

describe('.msg の件名のコードページ', () => {
  it('インターネットのコードページが UTF-8 でも、言語のコードページで読む', () => {
    expect(subject(west, [[0x3FDE, 65001], [0x3FF1, 1031]])).toBe('aöäü');
  });
  it('本文の windows-1251 は件名に使わない', () => {
    expect(subject(west, [[0x3FDE, 1251], [0x3FF1, 1031]])).toBe('aöäü');
  });
  it('日本語の JIS (50220) は Shift_JIS で読む', () => {
    expect(subject(sjis, [[0x3FDE, 50220], [0x3FF1, 1041]])).toBe('日本');
  });
  it('英語の環境で作った日本語 (932) は 932 のまま', () => {
    expect(subject(sjis, [[0x3FDE, 932], [0x3FF1, 1033]])).toBe('日本');
  });
  it('UTF-8 と書いてあって中身も UTF-8 ならそのまま', () => {
    expect(subject([...Buffer.from('件名')], [[0x3FDE, 65001], [0x3FF1, 1033]])).toBe('件名');
  });
});
