// @vitest-environment happy-dom
// 【追加 0.873】SHA-256 の計算 (FileHash)。別のファイルへ移ったら読み込みをやめ、計算は 1 つずつにする (0.848 のレビュー A6)。
import { describe, expect, it, vi } from 'vitest';
import { FileHash } from '../../src/app/delivery/file-hash';
import type { FileRec } from '../../src/app/base/file-rec';

const SIZE = 40 * 1024 * 1024;   // 進み具合を出す道 (32 MB 以上) を通す大きさ。中身は確保しない
// 読み込みを手で進められる、にせのファイル
const slow = (name: string) => {
  const st = { reads: 0, cancelled: 0, next: null as null | ((v: { done: boolean; value?: Uint8Array }) => void) };
  const file = { size: SIZE, stream: () => ({ getReader: () => ({
    read: () => { st.reads++; return new Promise<{ done: boolean; value?: Uint8Array }>(r => { st.next = r; }); },
    cancel: () => { st.cancelled++; return Promise.resolve(); } }) }) };
  return { st, fd: { name, file } as unknown as FileRec };
};
// 【変更 0.2121】属性の欄を開いている (show) 形にする。0.2121 から、大きなファイルは欄が閉じている間は計算しない (下の試験)
const row = (open = true) => {
  const el = document.createElement('div');
  if (open) el.classList.add('show');
  el.innerHTML = '<div class="attr-hash"><span class="attr-hash-v"></span></div>';
  document.body.appendChild(el);
  return el;
};
const tick = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
// 【修正 0.877】結果の行が出るまで待つ。0.876 までは 30 ms だけ待って見に行ったので、全件を流して機械が混んでいるとき (Windows) に、
//   読み込みと SHA-256 の計算が間に合わず、行がまだ無くて落ちることがあった (試験だけの直し。FileHash の動きは変えていない)
const shown = (el: HTMLElement) => vi.waitFor(() => {
  const c = el.querySelector('.attr-hash-hex');
  if (!c) throw new Error('SHA-256 の行がまだ出ていない');
  return c.textContent;
}, { timeout: 10000, interval: 5 });
const hex = async (u8: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', u8 as Uint8Array<ArrayBuffer>))).map(b => b.toString(16).padStart(2, '0')).join('');

describe('FileHash', () => {
  it('小さいファイルは値を出す (今までどおり)', async () => {
    const u8 = Uint8Array.from([1, 2, 3, 4]);
    const el = row();
    FileHash.attach(el, { name: 'a.bin', file: new Blob([u8]) } as unknown as FileRec, () => true);
    expect(await shown(el)).toBe(await hex(u8));
    expect(FileHash.current).toBeNull();
  });
  it('別のファイルへ移ったら、読み込みを取り消す', async () => {
    const a = slow('a.mp4'), el = row();
    let alive = true;
    FileHash.attach(el, a.fd, () => alive);
    await tick();
    expect(a.st.reads).toBe(1);
    alive = false;
    a.st.next!({ done: false, value: new Uint8Array(1024) });   // 次の片が届いたところで気づく
    await tick();
    expect(a.st.cancelled).toBe(1);
    expect(a.st.reads).toBe(1);
    expect(FileHash.current).toBeNull();
    expect(FileHash.pending.has(a.fd.file as Blob)).toBe(false);
    expect(el.querySelector('.attr-hash-v')!.textContent).toBe('計算しています…');   // 失敗の文は出さない (行はもう見えていない)
  });
  it('計算は 1 つずつ。新しい頼みが来たら前のものをやめる', async () => {
    const a = slow('a.mp4'), b = slow('b.mp4');
    FileHash.attach(row(), a.fd, () => true);
    await tick();
    FileHash.attach(row(), b.fd, () => true);   // a はまだ「生きている」と答えるが、b が来たのでやめる
    await tick();
    expect(FileHash.current!.file).toBe(b.fd.file);
    a.st.next!({ done: false, value: new Uint8Array(1024) });
    await tick();
    expect([a.st.cancelled, a.st.reads]).toEqual([1, 1]);
    expect(b.st.cancelled).toBe(0);
    FileHash.current!.stop();
    b.st.next!({ done: true });
    await tick();
  });
  it('同じファイルへ戻ってきたら、続いている計算の結果を新しい行に出す', async () => {
    const a = slow('a.mp4'), el1 = row(), el2 = row();
    let alive1 = true;
    FileHash.attach(el1, a.fd, () => alive1);
    await tick();
    alive1 = false; el1.remove();   // 離れて、次の片が届く前に戻る
    FileHash.attach(el2, a.fd, () => true);
    await tick();
    expect(a.st.reads).toBe(1);   // 読み直さない
    a.st.next!({ done: false, value: Uint8Array.from([1, 2, 3, 4]) });
    await tick();
    expect(a.st.cancelled).toBe(0);
    expect(el2.querySelector('.attr-hash-v')!.textContent).toContain('計算しています… 0%');
    a.st.next!({ done: true });
    expect(await shown(el2)).toBe(await hex(Uint8Array.from([1, 2, 3, 4])));
  });
  it('【0.2121】大きなファイルは、属性の欄が閉じている間は読まず、開いたら計算を始める。別のファイルへ移っていたら始めない', async () => {
    const a = slow('big.tif'), el = row(false);
    FileHash.attach(el, a.fd, () => true);
    await tick();
    expect(a.st.reads).toBe(0);
    expect(el.querySelector('.attr-hash-v')!.textContent).toBe('属性の欄を開いたときに計算します');
    el.classList.add('show');
    await vi.waitFor(() => { if (a.st.reads !== 1) throw new Error('まだ読んでいない'); }, { timeout: 2000, interval: 5 });
    expect(el.querySelector('.attr-hash-v')!.textContent).toContain('計算しています');
    a.st.next!({ done: true });
    await tick();
    const b = slow('gone.tif'), el2 = row(false);
    let alive = true;
    FileHash.attach(el2, b.fd, () => alive);
    alive = false;
    el2.classList.add('show');
    await tick(); await new Promise(r => setTimeout(r, 10));
    expect(b.st.reads).toBe(0);
    // 小さなファイルは閉じていてもすぐ計算する (今までどおり)
    const u8 = Uint8Array.from([9, 8, 7]);
    const el3 = row(false);
    FileHash.attach(el3, { name: 's.bin', file: new Blob([u8]) } as unknown as FileRec, () => true);
    expect(await shown(el3)).toBe(await hex(u8));
  });
});
