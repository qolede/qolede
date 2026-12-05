// 【追加 0.782】0.680・0.701・0.720 のレビューの点群の読み取り (全点黒の RGB・一定の強度・分類 0 と 1・小さい RGB・OBJ の色の見本・PCD の DATA の行・
// 区切りテキストの引用符と TSV・PLY の間引きと末尾の欠け)。入力はレビューの台本と同じ形。LAS のゼロ点と EVLR・E57 の色の範囲と定数の項目は、
// レビューの台本を 0.782 の配布 HTML に当てて確かめた
// 【変更 0.806】一定の強度・小さい RGB・EVLR・E57 の色の範囲などは 0.769 が直したので、0.769 の直し方を残した (一定の強度と小さい RGB の試験は
// 0.769 と振る舞いが違うので外し、0.769 の試験に任せる)。全点黒の RGB・OBJ の色の見本・E57 の定数の項目が 0.806 の分
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (b: Uint8Array | string, name: string) => new File([b as BlobPart], name);
const ply = (props: string[], rows: string[]) => 'ply\nformat ascii 1.0\nelement vertex ' + rows.length + '\n' + props.map(p => 'property ' + p + '\n').join('') + 'end_header\n' + rows.join('\n') + '\n';

describe('Sampler: 欄があれば値によらず持つ', () => {
  test('全点黒の RGB は色として持つ (色の欄の無いものは null)', async () => {
    const black = await PointRead.read(file(ply(['float x', 'float y', 'float z', 'uchar red', 'uchar green', 'uchar blue'], ['0 0 0 0 0 0', '1 1 1 0 0 0']), 'a.ply'));
    expect(black && Array.from(black.col || [])).toEqual([0, 0, 0, 0, 0, 0]);
    const none = await PointRead.read(file(ply(['float x', 'float y', 'float z'], ['0 0 0', '1 1 1']), 'a.ply'));
    expect(none && none.col).toBeNull();
  });
});

describe('テキストの点群', () => {
  test('引用符の中のコンマで列がずれない', async () => {
    const ps = await PointRead.read(file('label,id,x,y,z\n"Bench, North",7,100,200,300\n"B",8,110,210,310\n', 'a.csv'));
    expect(ps && ps.min).toEqual([100, 200, 300]);
  });
  test('TSV・TAB も点群として読む', async () => {
    for (const ext of ['tsv', 'tab']) {
      const ps = await PointRead.read(file('1\t2\t3\n4\t5\t6\n', 'a.' + ext));
      expect(ps && ps.n).toBe(2);
    }
  });
});

describe('OBJ の色の見本', () => {
  test('見本が全部黒でも、後ろの 0〜1 の色を 255 倍する', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 5000; i++) lines.push('v ' + i + ' 0 0 0 0 0');
    lines.push('v 9999 1 1 0.5 0.5 1');
    const ps = await PointRead.read(file(lines.join('\n') + '\n', 'a.obj'), { cap: 1e6 });
    const c = ps && ps.col ? Array.from(ps.col.slice((ps.n - 1) * 3, ps.n * 3)) : null;
    expect(c).toEqual([128, 128, 255]);
  });
});

describe('PCD の DATA の行', () => {
  test('本文の先頭が 0A でも 1 バイトずれない', async () => {
    const head = 'VERSION .7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 1\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS 1\nDATA binary\n';
    const body = new Float32Array([1.0000011920928955, 2, 3]);
    expect(new Uint8Array(body.buffer)[0]).toBe(0x0A);
    const all = new Uint8Array(head.length + 12);
    all.set(new TextEncoder().encode(head)); all.set(new Uint8Array(body.buffer), head.length);
    const ps = await PointRead.read(file(all, 'a.pcd'));
    expect(ps && ps.n).toBe(1);
  });
});

describe('PLY の末尾の欠け', () => {
  test('宣言 4 点・中身 3 点は、間引きで欠けた点を読まなくても知らせる', async () => {
    const head = 'ply\nformat binary_little_endian 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nend_header\n';
    const body = new Float32Array([0, 0, 0, 1, 1, 1, 2, 2, 2]);
    const all = new Uint8Array(head.length + body.byteLength);
    all.set(new TextEncoder().encode(head)); all.set(new Uint8Array(body.buffer), head.length);
    const ps = await PointRead.read(file(all, 'a.ply'), { cap: 2 });
    expect(ps && ps.notes.join(' ')).toContain('途中で切れています');
  });
});
