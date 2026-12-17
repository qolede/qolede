// 0.5691 誤り・安定のレビュー 15 巡目 1/2
import { describe, it, expect } from 'vitest';
import { parseParams, parseMime } from '../../src/common/mime';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

describe('S1 メールの引数の引用の中の \\', () => {
  it('\\\\ で終わる引用の後ろの引数を呑まない', () => {
    const r = parseParams('attachment; filename="C:\\\\tmp\\\\"; size=12');
    expect(r.params.get('filename')).toBe('C:\\tmp\\');
    expect(r.params.get('size')).toBe('12');
  });
  it('\\" は引用を閉じない', () => {
    const r = parseParams('text/plain; name="a\\";b.txt"; charset=utf-8');
    expect(r.params.get('name')).toBe('a";b.txt');
    expect(r.params.get('charset')).toBe('utf-8');
  });
  it('引用の外の \\ はそのまま', () => {
    expect(parseParams('text/plain; name=a\\b; charset=x').params.get('charset')).toBe('x');
  });
  it('メール全体でも添付ファイルの名前と文字コードが取れる', () => {
    const src = 'Content-Type: text/plain; name="d:\\\\x\\\\"; charset=iso-2022-jp\r\n\r\nbody';
    const p = parseMime(new TextEncoder().encode(src));
    expect(p.filename).toBe('d:\\x\\');
    expect(p.params.get('charset')).toBe('iso-2022-jp');
  });
});

describe('S2 TIFF の対応しないビット深度の知らせの長さ', () => {
  // 1×1、BitsPerSample を n 個 (値はばらばら) 持つ TIFF を作る
  const tiff = (n: number) => {
    const entries: [number, number, number, number][] = [];   // tag, type, count, value
    const extra = 8 + 2 + 12 * 6 + 4;
    entries.push([256, 3, 1, 1], [257, 3, 1, 1], [258, 3, n, extra], [262, 3, 1, 1], [273, 4, 1, extra + n * 2], [277, 3, 1, 3]);
    const buf = new Uint8Array(extra + n * 2 + 16);
    const dv = new DataView(buf.buffer);
    buf.set([0x49, 0x49, 42, 0]); dv.setUint32(4, 8, true);
    dv.setUint16(8, entries.length, true);
    entries.forEach(([t, ty, c, v], i) => { const o = 10 + i * 12; dv.setUint16(o, t, true); dv.setUint16(o + 2, ty, true); dv.setUint32(o + 4, c, true); if (ty === 3 && c === 1) dv.setUint16(o + 8, v, true); else dv.setUint32(o + 8, v, true); });
    for (let i = 0; i < n; i++) dv.setUint16(extra + i * 2, i % 2 ? 8 : 7, true);
    return buf;
  };
  it('値が多くても頭の 4 つと数だけ', async () => {
    const e = await TiffDecoder.decode(tiff(50000).buffer as ArrayBuffer, 0, {}).then(() => null, (x: Error) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e!.message).toContain('7・8・7・8 ほか 50000 個');
    expect(e!.message.length).toBeLessThan(80);
  });
  it('4 つ以下はそのまま', async () => {
    const e = await TiffDecoder.decode(tiff(3).buffer as ArrayBuffer, 0, {}).then(() => null, (x: Error) => x);
    expect(e!.message).toContain('(7・8・7 ビット)');
  });
});
