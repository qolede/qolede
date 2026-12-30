// pax の拡張見出しの size は、次の見出しの大きさの欄より先に使う (POSIX.1 の pax)
import { describe, expect, test } from 'vitest';
import { listArchive } from '../../src/common/archive/archive';

(globalThis as unknown as { window: unknown }).window = globalThis;

function head(name: string, size: number, type: string): Uint8Array {
  const h = new Uint8Array(512), put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) h[at + i] = s.charCodeAt(i); };
  put(0, name); put(100, '0000644'); put(124, size.toString(8).padStart(11, '0')); put(136, '00000000000'); put(148, '        '); put(156, type); put(257, 'ustar'); put(263, '00');
  put(148, h.reduce((a, c) => a + c, 0).toString(8).padStart(6, '0') + '\0 ');
  return h;
}
const block = (s: string) => { const b = new Uint8Array(Math.ceil(s.length / 512) * 512); new TextEncoder().encodeInto(s, b); return b; };

describe('tar の pax の size', () => {
  test('見出しの欄が 0 でも pax の大きさで読み、次の項目も読める', async () => {
    const pax = '10 size=5\n';
    const tar = new File([head('pax', pax.length, 'x'), block(pax), head('a.txt', 0, '0'), block('hello'), head('b.txt', 2, '0'), block('ok'), new Uint8Array(1024)], 'a.tar');
    const list = await listArchive(tar, 'tar');
    expect(list.map(e => [e.name, e.uSize])).toEqual([['a.txt', 5], ['b.txt', 2]]);
    expect(new TextDecoder().decode(await list[0].data!())).toBe('hello');
  });
});
