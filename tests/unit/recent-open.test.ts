// @vitest-environment happy-dom
// 【追加 0.929】起動画面の「最近開いた成果品」の並べ替え・日時の書き方・対応の見分け・行の組み立て
import { describe, expect, test } from 'vitest';
import { mergeRecent, recentSupported, recentWhen, sameEntry, RECENT_MAX, type RecentEntry } from '../../src/common/recent-store';

const ent = (id: string, kind: 'directory' | 'file', name: string, time = 0): RecentEntry => ({ id, kind, name, title: '', time, handle: { kind, name } });

describe('mergeRecent', () => {
  test('新しいものを先頭に置き、同じものは前のものを除く', async () => {
    const list = [ent('a', 'directory', 'A'), ent('b', 'file', 'B.zip'), ent('c', 'directory', 'C')];
    const out = await mergeRecent(list, ent('n', 'directory', 'C'), sameEntry);
    expect(out.map(e => e.id)).toEqual(['n', 'a', 'b']);
  });
  test('種類が違えば同じ名前でも別のもの', async () => {
    const out = await mergeRecent([ent('a', 'file', 'X')], ent('n', 'directory', 'X'), sameEntry);
    expect(out.map(e => e.id)).toEqual(['n', 'a']);
  });
  test(`${RECENT_MAX} 件を超えた古いものは落とす`, async () => {
    const list = Array.from({ length: RECENT_MAX }, (_, i) => ent('e' + i, 'directory', 'D' + i));
    const out = await mergeRecent(list, ent('n', 'directory', 'new'), sameEntry);
    expect(out.length).toBe(RECENT_MAX);
    expect(out[0].id).toBe('n');
    expect(out.map(e => e.id)).not.toContain('e' + (RECENT_MAX - 1));
  });
  test('isSameEntry があればそれで見分ける (名前が同じでも別の場所なら残す)', async () => {
    const h = (p: string) => ({ kind: 'directory', name: 'PRODUCT', p, isSameEntry: async (o: any) => o.p === p });
    const a = { ...ent('a', 'directory', 'PRODUCT'), handle: h('/x') };
    const n = { ...ent('n', 'directory', 'PRODUCT'), handle: h('/y') };
    expect((await mergeRecent([a], n, sameEntry)).map(e => e.id)).toEqual(['n', 'a']);
    const n2 = { ...ent('n2', 'directory', 'PRODUCT'), handle: h('/x') };
    expect((await mergeRecent([a], n2, sameEntry)).map(e => e.id)).toEqual(['n2']);
  });
  test('見分けで例外が出ても別のものとして残す', async () => {
    const out = await mergeRecent([ent('a', 'directory', 'A')], ent('n', 'directory', 'A'), async () => { throw new Error('x'); });
    expect(out.map(e => e.id)).toEqual(['n', 'a']);
  });
});

describe('recentWhen', () => {
  const now = new Date(2026, 10, 22, 2, 0).getTime();
  test('今日・昨日・今年・去年', () => {
    expect(recentWhen(new Date(2026, 10, 22, 1, 5).getTime(), now)).toBe('今日 01:05');
    expect(recentWhen(new Date(2026, 10, 21, 15, 30).getTime(), now)).toBe('昨日 15:30');
    expect(recentWhen(new Date(2026, 10, 18, 9, 2).getTime(), now)).toBe('11/18 09:02');
    expect(recentWhen(new Date(2025, 0, 3, 9, 2).getTime(), now)).toBe('2025/1/3');
  });
});

describe('recentSupported', () => {
  test('Edge・Chrome (showDirectoryPicker・IndexedDB・requestPermission) のときだけ', () => {
    class H { requestPermission() { return 'granted'; } }
    expect(recentSupported({ showDirectoryPicker() {}, indexedDB: {}, FileSystemHandle: H })).toBe(true);
    class F {}
    expect(recentSupported({ showDirectoryPicker() {}, indexedDB: {}, FileSystemHandle: F })).toBe(false);   // requestPermission が無い
    expect(recentSupported({ indexedDB: {}, FileSystemHandle: H })).toBe(false);   // Firefox (選ぶ画面が無い)
    expect(recentSupported({ showDirectoryPicker() {}, FileSystemHandle: H })).toBe(false);   // IndexedDB が無い
  });
});

describe('RecentOpen.row', () => {
  test('名前・工事名・日時・× を並べ、見つからないものは印を付ける', async () => {
    const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
    const { RecentOpen } = await import('../../src/app/shell/recent-open');
    const li = RecentOpen.row({ ...ent('a', 'directory', '電子成果品_○○'), title: '○○工事', time: Date.now() });
    expect(li.querySelector('b')!.textContent).toBe('電子成果品_○○');
    expect(li.querySelector('small')!.textContent).toBe('○○工事');
    expect(li.querySelector('.qd-recent-dt')!.textContent).toMatch(/^今日 /);
    expect(li.querySelector('.qd-recent-x')).not.toBeNull();
    const g = RecentOpen.row({ ...ent('b', 'file', 'X.zip'), gone: true, time: Date.now() });
    expect(g.className).toBe('qd-recent-gone');
    expect(g.querySelector('small')!.textContent).toContain('見つかりません');
    const z = RecentOpen.row({ ...ent('c', 'file', 'Y.zip'), time: Date.now() });
    expect(z.querySelector('small')!.textContent).toBe('ZIP');   // 工事名が無ければ種類
  });
});
