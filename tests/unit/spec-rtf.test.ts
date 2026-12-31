// RTF 1.9.1 の文字の書式・文字の符号の指定・\upr を仕様どおりに読むか
import { describe, expect, it } from 'vitest';
import { readRtf } from '../../src/office-core/word/rtf';

const read = (s: string) => readRtf(Uint8Array.from(Buffer.from(s, 'latin1')), Object.assign([] as string[], { closed: false }) as never);
const dump = (s: string) => JSON.stringify(read(s));

describe('RTF の公開仕様との照合', () => {
  it('\\caps・\\scaps・\\shad・\\outl', () => {
    const d = dump('{\\rtf1\\ansi {\\caps a}{\\scaps b}{\\shad c}{\\outl d}{\\caps\\caps0 e}\\par}');
    for (const k of ['caps', 'smallCaps', 'shadow', 'outline']) expect(d.split(`"${k}":true`).length).toBe(2);
  });
  it('\\pc は符号ページ 437、\\pca は 850', () => {
    expect(dump("{\\rtf1\\pc \\'82\\par}")).toContain('é');
    expect(dump("{\\rtf1\\pca \\'9b\\par}")).toContain('ø');
  });
  it('本文の \\upr は Unicode 版だけを読む', () => {
    const d = dump('{\\rtf1\\ansi x{\\upr{ANSITEXT}{\\*\\ud{UNITEXT}}}y\\par}');
    expect(d).toContain('UNITEXT');
    expect(d).not.toContain('ANSITEXT');
  });
});
