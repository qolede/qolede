// 【追加 0.1125】AVCHD の音 (AC-3) の部品 (src/vendor/ac3、tools/ac3-pack.mjs で作る) の形を確かめる。
// 実際に音が入ることは、ffmpeg で作った H.264 + AC-3 (5.1ch) の .m2ts をブラウザーで開いて確かめる (画面の確かめ)。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9472】部品は Brotli (gzip も広げる)

const code = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/ac3/ac3.mjs.br.b64.txt', 'utf8').trim(), 'base64')).toString('utf8');

describe('AC-3 の部品', () => {
  test('mediabunny の import は 3 か所とも本体からの取り出しに替わっている', () => {
    expect(code).not.toMatch(/from"mediabunny"/);
    expect(code.match(/=globalThis\.__qdMediabunny;/g)!.length).toBe(3);
    expect(code).toMatch(/const\{CustomAudioDecoder:\w+,AudioSample:\w+,registerDecoder:\w+\}=globalThis\.__qdMediabunny;/);
  });
  test('復号の登録を書き出し、eval・new Function を使わない (CSP)', () => {
    expect(code).toMatch(/export\{[^}]*\bas registerAc3Decoder\b/);
    expect(code).not.toMatch(/new Function|\beval\(/);
  });
});
