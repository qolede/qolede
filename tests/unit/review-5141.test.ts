// @vitest-environment happy-dom
// 【追加 0.5141】誤り・安定のレビュー 10 巡目 1 回目 (97 回目): JSON の誤りの知らせ (S1・S2)、深い入れ子の名前の重なり (S3)、「形状を読む」の置き場 (S4)
import { describe, expect, test } from 'vitest';
import { DataRead, jsonScan } from '../../src/app/formats/data/data-read';
import { addGeomLoadButton } from '../../src/app/formats/ifc/ifc-view';
const jsonDupKeys = (s: string) => jsonScan(s).dup;   // 【変更 0.11946】数えるのは部品 (json_check.rs)

const msgOf = (s: string) => { try { DataRead.parse(s, 'json'); return ''; } catch (e) { return (e as Error).message; } };

describe('S1 \\ の後ろの崩れも行と桁で知らせる (英語の知らせにしない)', () => {
  test.each([
    ['{"a":"\\q"}', '1 行 8 桁: 「q」 を読めません'],
    ['{"d":"\\u042"}', '1 行 8 桁: 「u」 を読めません'],
    ['{"d":"\\u30.42"}', '1 行 8 桁: 「u」 を読めません'],
    ['["\\', '1 行 4 桁: ファイルの終わり を読めません'],
  ])('%s', (s, want) => { expect(msgOf(s)).toBe(want); });
  test('正しいエスケープは今までどおり読める', () => {
    expect(msgOf('{"a":"\\" \\\\ \\/ \\b \\f \\n \\r \\t \\u3042 \\uABcd"}')).toBe('');
  });
});

describe('S2 何万段もの入れ子で辿れないときも、JSON.parse の位置から行と桁を出す', () => {
  test('20 万段の [ で 1 つ閉じが足りない', () => {
    const m = msgOf('['.repeat(200000) + ']'.repeat(199999));
    expect(m).toMatch(/^1 行 \d+ 桁: /);
  });
});

describe('S3 深い入れ子の奥で名前が重なっても積みが溢れない (0.5101 の道筋の組み立て)', () => {
  test('20 万段', () => {
    const d = 200000;
    const r = jsonDupKeys('['.repeat(d) + '{"a":1,"a":2}' + ']'.repeat(d));
    expect(r?.n).toBe(1);
    expect(r?.first).toBe('[0]'.repeat(d - 1) + '[0].a');
  });
});

describe('S4 「形状を読む」は知らせの文のすぐ下に置き、押したら外す', () => {
  test('置き場と押したとき', () => {
    const box = document.createElement('div');
    const info = document.createElement('div');
    info.className = 'ifc-gl-info';
    info.textContent = '大きなファイル (95 MB) なので、形状はまだ読んでいません';
    box.appendChild(info);
    document.body.appendChild(box);
    let n = 0;
    const b = addGeomLoadButton(info, () => { n++; });
    expect(b.parentElement).toBe(box);
    expect(b.textContent).toBe('形状を読む');
    expect(b.style.top).toBe((info.offsetTop + info.offsetHeight + 4) + 'px');
    b.click();
    expect(n).toBe(1);
    expect(b.isConnected).toBe(false);
    box.remove();
  });
});
