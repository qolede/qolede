// @vitest-environment happy-dom
// 【追加 0.5081】誤り・安定のレビュー 9 巡目 2 回目 (94 回目): BCJ2 の 7z の塊を 1 度だけ展開する (S1)。
//   (【変更】今は sevenz-rust2 が塊を 1 度だけ展開する。その前は rust/sevenz の bcj2_folder)。0.5061 までは 1 件ごとに塊を頭から展開し直し、小さな exe・dll 2,000 個の書庫で 66 秒ページが固まった
import { describe, expect, it } from 'vitest';
import { readArchive } from '../../src/common/archive/archive';
import '../../src/common/wasm/sevenz-pack';
import { sevenzExtract, sevenzList } from '../../src/common/archive/sevenz';

// 7-Zip 16.02 で作った小さな書庫 (-mf=BCJ2: 主の流れ LZMA2、CALL・JUMP は LZMA、範囲の流れはそのまま。ソリッド): bin/m00.dll〜m11.dll
const BCJ2 = Uint8Array.from(Buffer.from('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', 'base64'));
// 中身 (書庫を作ったときと同じ式): CALL (E8)・Jcc (0F 84)・JMP (E9) を 40 組
function dll(k: number) {
  const b: number[] = [];
  const le = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (let j = 0; j < 40; j++) b.push(0x55, 0x8b, 0xec, 0xe8, ...le(0x1000 + j * 16 + k), 0x0f, 0x84, ...le(j * 4), 0xe9, ...le(k * 256 + j), 0xc3);
  return Uint8Array.from(b);
}
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });

describe('S1 BCJ2 の 7z', () => {
  it('目次', async () => {
    const l = await sevenzList(BCJ2);
    expect(l.filter(e => !e.dir).map(e => e.name).sort()).toEqual(Array.from({ length: 12 }, (_, k) => 'bin/m' + String(k).padStart(2, '0') + '.dll'));
  });
  it('12 個とも元どおり (CALL・JUMP の番地の戻しも)', async () => {
    const r = await readArchive(fileOf(BCJ2, 'x.7z'), 'x.7z');
    expect(r.notes).toEqual([]);
    expect(r.files.length).toBe(12);
    for (const f of r.files) {
      const k = Number(/m(\d\d)\.dll$/.exec(String(f.customPath))![1]);
      expect(new Uint8Array(await f.arrayBuffer())).toEqual(dll(k));
    }
  });
  it('主の流れが壊れていると、取れなかったことにする (部品は止まらない)', async () => {
    const bad = BCJ2.slice(); bad[40] ^= 0xFF; bad[41] ^= 0x55;
    const out = await sevenzExtract(bad, 1 << 26, 1 << 29);
    expect(out.length).toBe(12);
    expect(out.every(o => o.why === 1 && o.data.length === 0)).toBe(true);
    // 部品はそのまま使える
    expect((await sevenzExtract(BCJ2, 1 << 26, 1 << 29)).filter(o => o.why === 0).length).toBe(12);
  });
});
