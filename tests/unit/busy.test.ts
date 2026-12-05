// @vitest-environment happy-dom
// 【追加 0.864】待ちの表示 (Busy)。経過の秒は 2 秒から、中止は 3 秒から出る。中止すると表示を外して cancel を呼ぶ
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Busy } from '../../src/app/base/busy';

describe('Busy', () => {
  afterEach(() => { vi.useRealTimers(); document.body.textContent = ''; });
  it('割合・経過の秒・中止', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    let cancelled = 0;
    const b = Busy.show(host, '点群を読み込んでいます', { cancel: () => { cancelled++; } });
    const stop = host.querySelector('.qd-busy-stop') as HTMLButtonElement;
    expect(stop.hidden).toBe(true);
    b.set(0.5, '10 点');
    expect(host.querySelector('.qd-busy-what')?.textContent).toBe('点群を読み込んでいます… 10 点');
    expect((host.querySelector('.qd-busy-bar i') as HTMLElement).style.width).toBe('50%');
    expect(host.querySelector('.qd-busy-bar')?.classList.contains('qd-busy-indef')).toBe(false);
    vi.advanceTimersByTime(3500);
    expect(host.querySelector('.qd-busy-time')?.textContent).toMatch(/^経過 \d+ 秒$/);
    expect(stop.hidden).toBe(false);
    stop.click();
    expect(cancelled).toBe(1);
    expect(host.querySelector('.qd-busy')).toBe(null);
  });
  it('中止の無い処理には中止を出さない。done で外す', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const b = Busy.show(host, '文書を読み込んでいます');
    vi.advanceTimersByTime(5000);
    expect(host.querySelector('.qd-busy-stop')).toBe(null);
    b.done();
    expect(host.querySelector('.qd-busy')).toBe(null);
  });
});
