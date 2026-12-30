// 【追加 0.3530】日本語・韓国語・中国語の Word 95 (wIdent 0xA697〜0xA699) を内蔵の読み取りで読む (src/office-core/doc.ts)。
// 0.3529 までは「Word 97-2003 形式の文書として読めませんでした」と断っていた。本文は fExtChar (FIB の 0x1000) のとき 2 バイトの単位で、
// 0x3000 以上は 2 バイト文字 (上位・下位の順)、それより下は下位の 1 バイトが書体のコードページの文字 (LibreOffice と同じ読み方)。
// 見本は Apache POI (Apache-2.0) の Bug51944.doc (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)。文字は LibreOffice 24.2 と同じ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'Bug51944.doc'));
const lines = (b: Uint8Array) => {
  const m = readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
  return m.blocks.filter(x => x.para).map(x => x.para!.items.map(i => i.text || '').join('')).filter(Boolean);
};

describe.skipIf(!has)('POI の見本', () => {
  const raw = () => new Uint8Array(fs.readFileSync(path.join(FX, 'Bug51944.doc')));
  it('断らずに本文を出す (1 バイトの文字は書体のコードページ)', () => {
    const t = lines(raw());
    expect(t[0]).toBe('By Post and Fax (5555 5555)');
    expect(t).toContain('RE:\txxxxxxx xxxxxx xxxxxxx xxxxxxxxxxxx');
    expect(t.some(s => s.startsWith('Many thanks for xxxxxx’x block2xxxx'))).toBe(true);   // 0x1092 → 1252 の 0x92
    expect(t.some(s => s.includes('xxxxx59-55 xxxxx block5'))).toBe(true);   // 0x350D は 2 バイト文字として読み、最初の字
  });
  it('0x3000 以上の単位は 2 バイト文字 (日本語の言語なら Shift_JIS)', () => {
    const b = raw();
    const dv = new DataView(b.buffer);
    // ファイルの中の「By Post」の「By」を「あい」(0x82A0・0x82A2) に置き換え、言語を日本語に
    const pat = [...'By Post'].flatMap(c => [c.charCodeAt(0), 0]);
    const at = b.findIndex((_, i) => pat.every((v, k) => b[i + k] === v));
    expect(at).toBeGreaterThan(0);
    dv.setUint16(at, 0x82A0, true);
    dv.setUint16(at + 2, 0x82A2, true);
    const wdAt = (() => { for (let i = 0; i < b.length - 8; i += 512) if (dv.getUint16(i, true) === 0xA699 && dv.getUint16(i + 2, true) === 0x68) return i; return -1; })();
    expect(wdAt).toBeGreaterThan(0);
    dv.setUint16(wdAt + 6, 0x0411, true);
    expect(lines(b)[0]).toBe('あい Post and Fax (5555 5555)');
  });
});
