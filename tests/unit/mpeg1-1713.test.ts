// @vitest-environment happy-dom
// 【追加 0.1713】.mpg の見分け (MPEG プログラムストリームか、映像が MPEG-1 か MPEG-2 か)。作り直しそのものは煙試験 (tests/regress/mpeg1-smoke.mjs)
import { describe, expect, test } from 'vitest';
import { isMpegPs, mpegVideoKind } from '../../src/app/formats/media/mpeg-kind';
import { FormatId } from '../../src/app/delivery/format-id';

const PACK1 = [0, 0, 1, 0xBA, 0x21, 0, 1, 0, 1, 0x80, 0x1B, 0x91];   // MPEG-1 の包みの頭 (12 バイト)
// 系列の見出し 320 × 240・25 コマ (量子化の表なし)
const SEQ = [0, 0, 1, 0xB3, 0x14, 0x00, 0xF0, 0x13, 0xFF, 0xFF, 0xE0, 0x18];
const GOP = [0, 0, 1, 0xB8, 0, 8, 0, 0];
const EXT = [0, 0, 1, 0xB5, 0x14, 0x8A, 0x00, 0x01, 0x00, 0x00];   // 系列の拡張 (識別 1)

describe('MPEG の見分け', () => {
  test('プログラムストリームの頭', () => {
    expect(isMpegPs(new Uint8Array(PACK1))).toBe(true);
    expect(isMpegPs(new Uint8Array([0, 0, 1, 0xB3]))).toBe(false);
  });
  test('系列の見出しの後ろが GOP なら MPEG-1、系列の拡張なら MPEG-2', () => {
    expect(mpegVideoKind(new Uint8Array([...PACK1, ...SEQ, ...GOP, 0, 0, 0, 0]))).toBe('mpeg1');
    expect(mpegVideoKind(new Uint8Array([...PACK1, ...SEQ, ...EXT, ...GOP]))).toBe('mpeg2');
  });
  test('量子化の表 (64 バイト) があっても、その後ろを見る', () => {
    const seqQ = [...SEQ]; seqQ[11] |= 0x02;   // load_intra_quantiser_matrix
    const q = new Array(64).fill(16);
    expect(mpegVideoKind(new Uint8Array([...seqQ, ...q, ...EXT, ...GOP]))).toBe('mpeg2');
  });
  test('拡張の識別が 1 でなければ MPEG-2 とみない。見出しが無ければ null', () => {
    const ext2 = [...EXT]; ext2[4] = 0x24;   // 識別 2 (表示の拡張だけ)
    expect(mpegVideoKind(new Uint8Array([...SEQ, ...ext2, ...GOP]))).toBe('mpeg1');
    expect(mpegVideoKind(new Uint8Array(PACK1.concat(new Array(40).fill(0xFF))))).toBeNull();
  });
});

describe('形式の名前 (状態欄・属性)', () => {
  test('中の映像で MPEG-1 と MPEG-2 を書き分ける (区分はどちらも mpeg2)', () => {
    expect(FormatId.sniff(new Uint8Array([...PACK1, ...SEQ, ...GOP, 0, 0, 0, 0]), 'mpg')).toEqual({ key: 'mpeg2', label: 'MPEG-1 (プログラムストリーム)' });
    expect(FormatId.sniff(new Uint8Array([...PACK1, ...SEQ, ...EXT, ...GOP]), 'mpg')).toEqual({ key: 'mpeg2', label: 'MPEG-2 (プログラムストリーム)' });
  });
});
