// @vitest-environment happy-dom
// 【追加 0.5061】誤り・安定のレビュー 9 巡目 1 回目 (93 回目): 管理ファイルに無いフォルダを名前で並べる (S1)。
//   S2 (読めなかった XML を読み取り結果に) は組み立て全体が要るので、煙試験 tests/regress/review-5061.mjs で確かめる
import { beforeAll, describe, expect, test } from 'vitest';

let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  const fb = document.createElement('button'); fb.id = 'folder-btn'; document.body.appendChild(fb);
  F = await import('../../src/app/delivery/folder-scan');
});

describe('S1 byTreeOrder', () => {
  test('XML のフォルダ (XML の順) → XML に無いフォルダ (名前の順) → ファイル (読んだ順)', () => {
    const nodes = [
      { label: 'b.txt', customOrder: 1000001 },
      { label: 'Z9', customOrder: 5, undeclared: true },
      { label: '写真', customOrder: 2 },
      { label: 'M10', customOrder: 6, undeclared: true },
      { label: 'a.txt', customOrder: 1000000 },
      { label: 'A1', customOrder: 7, undeclared: true },
      { label: '発注図', customOrder: 1 },
      { label: 'M2', customOrder: 8, undeclared: true },
    ];
    expect(nodes.slice().sort(F.byTreeOrder).map(n => n.label)).toEqual(['発注図', '写真', 'A1', 'M2', 'M10', 'Z9', 'a.txt', 'b.txt']);
  });
  test('読み込んだ順に依らない (逆から入れても同じ)', () => {
    const names = ['ORG010', 'org002', 'ORG001', '資料', 'ORG2'];
    const mk = (list: string[]) => list.map((label, i) => ({ label, customOrder: 10 + i, undeclared: true }));
    const a = mk(names).sort(F.byTreeOrder).map(n => n.label);
    const b = mk(names.slice().reverse()).sort(F.byTreeOrder).map(n => n.label);
    expect(a).toEqual(b);
    expect(a.slice(0, 4)).toEqual(['ORG001', 'ORG2', 'org002', 'ORG010']);
  });
  test('比べ方で同じ名前 (大文字・小文字だけ違う) も文字の符号で決まる', () => {
    const n = [{ label: 'abc', customOrder: 3, undeclared: true }, { label: 'ABC', customOrder: 9, undeclared: true }];
    expect(n.sort(F.byTreeOrder).map(x => x.label)).toEqual(['ABC', 'abc']);
  });
});
