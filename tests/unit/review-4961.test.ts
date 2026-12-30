// @vitest-environment happy-dom
// 【追加 0.4961】速さのレビュー 8 巡目 2 回目: 書庫を成果品として開く間に画面へ手を離す (R1)
import { describe, expect, it, vi } from 'vitest';
import * as Y from '../../src/common/yield-main';
import { readDeliveryArchive } from '../../src/common/archive/archive';
import { ARCHIVE_YIELD_MS } from '../../src/common/limits';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildTar } from '../fixtures/lzh-make.mjs';

describe('R1 書庫の取り出しの間に手を離す', () => {
  it('時間がかかると yieldToMain を呼び、中身は同じ', async () => {
    const entries = [{ name: 'PRODUCT/INDEX_C.XML', data: Buffer.from('<x/>') }];
    for (let i = 0; i < 50; i++) entries.push({ name: 'PRODUCT/D/' + i + '.TXT', data: Buffer.from('t' + i) });
    const tar = buildTar(entries);
    const spy = vi.spyOn(Y, 'yieldToMain');
    let now = 0;
    const perf = vi.spyOn(performance, 'now').mockImplementation(() => (now += ARCHIVE_YIELD_MS / 4));   // 呼ぶたびに時が進む
    try {
      const r = await readDeliveryArchive(new File([tar as BlobPart], '成果品.tar'));
      expect(r.files.length).toBe(51);
      expect(spy.mock.calls.length).toBeGreaterThan(5);
      const f = r.files.find(x => (x as any).customPath === '成果品/D/7.TXT')!;
      expect(new TextDecoder().decode(new Uint8Array(await f.arrayBuffer()))).toBe('t7');
    } finally { perf.mockRestore(); spy.mockRestore(); }
  });
});
