// 【追加 0.5001】誤り・安定性のレビュー 8 巡目 2 回目 (0.5001) の試験。
// S1 壊れた 7z で、展開 (lzma-rust2 の LZMA2) が 0 バイトのまま同じ所を回り続け、ページが固まった。
//    固まらずに「壊れている」(why = 1) になって返る (【変更】7z の部品は lzma-rust2 0.27。rust/patches の 0.15.8 は kernels だけが使う)
import { describe, expect, it } from 'vitest';
import '../../src/common/wasm/sevenz-pack';
import { sevenzExtract, sevenzList } from '../../src/common/archive/sevenz';

// 試験用の小さな 7z (LZMA2 + ARM の前処理、3 件) の圧縮した中身の 3 バイトを壊したもの (壊し試験で見つけた)
const BROKEN_7Z = new Uint8Array(Buffer.from('N3q8ryccAAQdjaU+AAEAAAAAAAAWAAAAAAAAAFc+RioBADtJU08tMTAzMDMtMjE7PD94bWwgdmVycwRvbj0iMS4wIj8+PPBvbnN0ZGF0YS8+JVBERi0xLjQgZHVtbXmv4AGFALhdAACBMweuD9Hy+/1Au5RkHH7rYmP2uZeSKtl0Ulr2rEfYja3Dgp5QqWeBiL40aMmq5Q2uG3gdY653wa3YdrTDqLBB7107+IupgR3TU9NRYShUIZZ8/12XMuqdQxBRxih5R1YN5HXy75Nk2xhQWrxONy77XlM50BiXaSdzBIC2xNeFpDCQ1jFL23anK8QE3ZR3AcmfqVVBOGxjmDhksDR2m5Qi7yKC/2KiISpg4SfleTgHzNjsjbL9AAAAFwZAAQmAwAAHCwEAASEhARgMgYYAAA==', 'base64'));

describe('0.5001 S1 壊れた 7z の展開が終わる', () => {
  it('目次は読め、中身は「壊れている」で返る (固まらない)', async () => {
    const items = await sevenzList(BROKEN_7Z);
    expect(items.filter(i => !i.dir).length).toBe(3);
    const t0 = performance.now();
    const out = await sevenzExtract(BROKEN_7Z, 1e9, 1e9);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(out.length).toBe(3);
    // 【変更】sevenz-rust2 は壊れる前の 1 件目 (D1.P21) を CRC まで合わせて取り出す。後ろの 2 件は「壊れている」
    expect(out.map(o => o.why)).toEqual([0, 1, 1]);
    expect(new TextDecoder().decode(out[0].data)).toBe('ISO-10303-21;');
    expect(out[1].data.length + out[2].data.length).toBe(0);
  }, 20000);
});
