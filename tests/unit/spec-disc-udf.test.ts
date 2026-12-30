// 【追加】UDF の実時間ファイル (ファイルの種類 249。BD・DVD-RAM の録画。UDF 2.50 以降) を普通のファイルとして読む
import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { discList } from '../../src/common/archive/disc-image';
// @ts-ignore 試験の見本 (.mjs)
import * as D from '../fixtures/disc-images.mjs';

describe('UDF の実時間ファイル', () => {
  it('種類 249 のファイルも中身を取り出せる', async () => {
    const b = new Uint8Array(zlib.gunzipSync(Buffer.from((D as Record<string, string>).PY_UDFONLY, 'base64')));
    let n = 0;
    for (let s = 0; s + 2048 <= b.length; s += 2048) {
      const tag = b[s]! | b[s + 1]! << 8;
      if ((tag === 261 || tag === 266) && b[s + 27] === 5) { b[s + 27] = 249; n++; }
    }
    expect(n).toBeGreaterThan(0);
    const r = await discList(new Blob([b]));
    const files = r.items.filter(i => !i.dir);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter(i => (i as { bad?: unknown }).bad)).toEqual([]);
  });
});
