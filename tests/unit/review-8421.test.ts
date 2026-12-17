// @vitest-environment happy-dom
// 【追加 0.8421】誤り・安定のレビュー 16 巡目の 2 回目の試験。
//   S1 ブラウザーが画像として読めない画像 (0 バイト・中身が違う・壊れた SVG) は、壊れた画像の印だけでなく理由を出す。
//      ImageHold.show が見えない Image の展開の失敗を覚え (decodeFailed)、ImageHold.loaded で <img> でも読めないかを確かめる
//      (Chrome での確かめは手元の review-8311/コードレビュー_8421_採否一覧.md)
import { describe, expect, it } from 'vitest';
import { ImageHold } from '../../src/app/shell/image-hold';

const fakeImg = (o: { src?: string; complete?: boolean; naturalWidth?: number }) => {
  const ls: Record<string, (() => void)[]> = {};
  return {
    el: {
      getAttribute: (k: string) => (k === 'src' ? o.src ?? null : null), complete: !!o.complete, naturalWidth: o.naturalWidth ?? 0,
      addEventListener: (t: string, f: () => void) => { (ls[t] ||= []).push(f); },
      removeEventListener: (t: string, f: () => void) => { ls[t] = (ls[t] || []).filter(x => x !== f); },
    } as unknown as HTMLImageElement,
    fire: (t: string) => { for (const f of [...(ls[t] || [])]) f(); },
    count: () => Object.values(ls).reduce((a, l) => a + l.length, 0),
  };
};

describe('S1 ImageHold.loaded', () => {
  it('src が無ければ true', async () => { expect(await ImageHold.loaded(fakeImg({}).el)).toBe(true); });
  it('読み終わって幅が 0 なら false、幅があれば true', async () => {
    expect(await ImageHold.loaded(fakeImg({ src: 'blob:x', complete: true, naturalWidth: 0 }).el)).toBe(false);
    expect(await ImageHold.loaded(fakeImg({ src: 'blob:x', complete: true, naturalWidth: 10 }).el)).toBe(true);
  });
  it('読み込み中なら load・error を待ち、待ちの受け口を外す', async () => {
    const a = fakeImg({ src: 'blob:x' });
    const pa = ImageHold.loaded(a.el);
    a.fire('error');
    expect(await pa).toBe(false);
    expect(a.count()).toBe(0);
    const b = fakeImg({ src: 'blob:x' });
    const pb = ImageHold.loaded(b.el);
    b.fire('load');
    expect(await pb).toBe(true);
    expect(b.count()).toBe(0);
  });
});
