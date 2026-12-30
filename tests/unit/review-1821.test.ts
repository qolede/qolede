// @vitest-environment happy-dom
// 【追加 0.1821】31 回目のコード全体レビューの直し (R1 本体の前に押した仮の履歴の行・R2 仮の行の日付・F1 base64 の写し)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { EARLY_RECENT_MS, RecentOpen, recentDay } from '../../src/app/shell/recent-open';
import { base64ToBytes } from '../../src/common/wasm/base64';
import type { RecentEntry } from '../../src/common/recent-store';

const ent = (name: string): RecentEntry => ({ id: name, kind: 'directory', name, title: '', time: 0, handle: { kind: 'directory', name } });

describe('R1 takeEarlyRecent', () => {
  let opened: RecentEntry[];
  beforeEach(() => {
    opened = [];
    RecentOpen.opener = async e => { opened.push(e); };
    document.body.innerHTML = '<p id="loading-status">準備をしています…</p>';
    window.QdEarlyFolder = { ready: true, pick: null, folderAt: 0, zipAt: 0, recent: null };
  });
  afterEach(() => { RecentOpen.opener = null; delete window.QdEarlyFolder; });
  const status = () => document.getElementById('loading-status')!.textContent;

  test('押してから時間内で同じ行なら開き、知らせを消す', () => {
    window.QdEarlyFolder!.recent = { at: 1000, i: 1, name: 'B' };
    RecentOpen.takeEarlyRecent([ent('A'), ent('B')], 1000 + EARLY_RECENT_MS - 1);
    expect(opened.map(e => e.name)).toEqual(['B']);
    expect(status()).toBe('');
    expect(window.QdEarlyFolder!.recent).toBeNull();
  });
  test('時間を過ぎていたら開かず、もう一度押すよう知らせる', () => {
    window.QdEarlyFolder!.recent = { at: 1000, i: 0, name: 'A' };
    RecentOpen.takeEarlyRecent([ent('A')], 1000 + EARLY_RECENT_MS);
    expect(opened).toEqual([]);
    expect(status()).toBe('準備ができました。もう一度押してください。');
  });
  test('同じ位置の行の名前が違えば (一覧が変わっていれば) 開かない', () => {
    window.QdEarlyFolder!.recent = { at: 1000, i: 0, name: 'A' };
    RecentOpen.takeEarlyRecent([ent('X')], 1001);
    expect(opened).toEqual([]);
    expect(status()).toBe('');
  });
  test('押していなければ何もしない (知らせも変えない)', () => {
    RecentOpen.takeEarlyRecent([ent('A')], 1);
    expect(opened).toEqual([]);
    expect(status()).toBe('準備をしています…');
  });
  test('1 回だけ受け取る', () => {
    window.QdEarlyFolder!.recent = { at: 1000, i: 0, name: 'A' };
    RecentOpen.takeEarlyRecent([ent('A')], 1001);
    RecentOpen.takeEarlyRecent([ent('A')], 1002);
    expect(opened.length).toBe(1);
  });
});

describe('R2 recentDay', () => {
  test('その地の暦の年-月-日 (landing.ts と同じ形)', () => {
    expect(recentDay(new Date(2026, 11, 10, 23, 59).getTime())).toBe('2026-12-10');
    expect(recentDay(new Date(2026, 11, 11, 0, 0).getTime())).toBe('2026-12-11');
    expect(recentDay(new Date(2027, 0, 1, 0, 0).getTime())).toBe('2027-1-1');
  });
});

describe('F1 base64ToBytes は 0.1820 までの atob の写しと同じバイトを返す', () => {
  const old = (s: string) => { const t = atob(s.replace(/\s+/g, '')); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; };
  test('改行・空白・= の無いもの', () => {
    let seed = 3;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let n = 0; n < 200; n++) {
      const b = new Uint8Array(Math.floor(rnd() * 300)).map(() => Math.floor(rnd() * 256));
      let s = btoa(String.fromCharCode(...b));
      if (n % 3 === 0) s = s.replace(/=+$/, '');
      if (n % 4 === 0) s = s.replace(/(.{76})/g, '$1\r\n ');
      expect(Array.from(base64ToBytes(s))).toEqual(Array.from(old(s)));
    }
  });
  test('壊れたものはどちらも例外', () => {
    for (const s of ['A', 'AB=C', '@@@@']) {
      expect(() => old(s)).toThrow();
      expect(() => base64ToBytes(s)).toThrow();
    }
  });
});
