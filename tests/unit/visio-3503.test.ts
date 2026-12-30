// 【追加 0.3503】Visio 2000〜2010 の .vsd の読み取り (vsd-stream.ts・vsd.ts) の試験。
// 見本があれば (QD_VISIO_SAMPLES = libvisio の src/test/data などの置き場)、版 6・11 の .vsd をすべて読み、図形を描く物にできるかを見る。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { vsdChunks, vsdInflate } from '../../src/office-core/visio/vsd-stream';
import { readVsd } from '../../src/office-core/visio/vsd';
import { layoutPage } from '../../src/office-core/visio/model';
import { readCfb } from '../../src/office-core/common/cfb';

describe('Visio の .vsd', () => {
  test('縮めたストリームをほどく (そのまま 3 バイト + 窓の先頭から 6 バイトの写し)', () => {
    const src = Uint8Array.from([0x07, 0x41, 0x42, 0x43, 0xee, 0xf3]);
    expect(new TextDecoder().decode(vsdInflate(src, 1 << 20))).toBe('ABCABCABC');
    expect(() => vsdInflate(Uint8Array.from([0x00, 0xee, 0xff, 0xee, 0xff, 0xee, 0xff, 0xee, 0xff]), 16)).toThrow(RangeError);
  });
  test('チャンクの頭 (19 バイト) と添え物の長さ', () => {
    const head = (type: number, id: number, list: number, len: number, level: number, unk: number) => {
      const b = new Uint8Array(19); const dv = new DataView(b.buffer);
      dv.setUint32(0, type, true); dv.setUint32(4, id, true); dv.setUint32(8, list, true); dv.setUint32(12, len, true); dv.setUint16(16, level, true); b[18] = unk;
      return b;
    };
    // MoveTo (0x8A、段 3・不明 0x50 → 添え物なし) の後に、形の一覧 (0x6C、リストあり → 12 バイト)
    const a = head(0x8a, 1, 0, 18, 3, 0x50), body = new Uint8Array(18);
    const b = head(0x6c, 2, 1, 8, 2, 0x54), body2 = new Uint8Array(8 + 12);
    const all = new Uint8Array([...a, ...body, ...b, ...body2]);
    const cs = vsdChunks(all, 11, 100);
    expect(cs.map(c => [c.type, c.id, c.level, c.trailer])).toEqual([[0x8a, 1, 3, 0], [0x6c, 2, 2, 12]]);
    // 版 6 は 0x6C に 8 バイトの添え物
    expect(vsdChunks(new Uint8Array([...b, ...new Uint8Array(16)]), 6, 100)[0].trailer).toBe(8);
  });
  const dir = process.env.QD_VISIO_SAMPLES;
  test.skipIf(!dir)('見本の .vsd (版 6・11) を読んで描く', () => {
    const files = fs.readdirSync(dir!).filter(n => /\.vs[dst]$/i.test(n));
    let read = 0;
    for (const n of files) {
      const b = fs.readFileSync(path.join(dir!, n));
      let vd: Uint8Array | null = null;
      try { vd = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).stream('VisioDocument'); } catch { continue; }
      if (!vd || (vd[0x1a] !== 6 && vd[0x1a] !== 11)) continue;
      const r = readVsd(vd);
      expect(r.doc.pages.length, n).toBeGreaterThan(0);
      const items = r.doc.pages.reduce((a, p) => a + layoutPage(r.doc, p, { maxItems: 100000 }).items.length, 0);
      expect(items, n).toBeGreaterThan(0);
      read++;
    }
    expect(read).toBeGreaterThan(0);
  });
});
