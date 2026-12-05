// @vitest-environment happy-dom
// 【追加 0.960】成果品の読み込みの「中止」(LoadCancel) と (書庫の展開の待ち表示は煙試験で確かめる)
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  const fb = document.createElement('button'); fb.id = 'folder-btn'; document.body.appendChild(fb);
  F = await import('../../src/app/delivery/folder-scan');
});
afterEach(() => { F.LoadCancel.end(); vi.useRealTimers(); });

const file = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['x'], name) });

describe('LoadCancel', () => {
  test('「中止」は 3 秒たってから出し、終わると隠す', () => {
    vi.useFakeTimers();
    F.LoadCancel.begin();
    const b = document.getElementById('load-cancel') as HTMLButtonElement;
    expect(b).not.toBeNull();
    expect(b.hidden).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(b.hidden).toBe(true);
    vi.advanceTimersByTime(2);
    expect(b.hidden).toBe(false);
    F.LoadCancel.end();
    expect(b.hidden).toBe(true);
    expect(F.LoadCancel.active).toBe(false);
  });
  test('begin を二度呼んでも頼まれた中止は消えない (スキャン → 組み立て)', () => {
    F.LoadCancel.begin();
    F.LoadCancel.request();
    F.LoadCancel.begin();
    expect(() => F.LoadCancel.check()).toThrow(F.LoadCancelled);
  });
  test('読み込みの外では request も check も何もしない', () => {
    F.LoadCancel.request();
    expect(F.LoadCancel.requested).toBe(false);
    expect(() => F.LoadCancel.check()).not.toThrow();
  });
  test('handled: 中止だけを引き受け、案内を出してボタンを戻す', () => {
    F.LoadCancel.begin();
    F.lockFolderBtn();
    expect(F.LoadCancel.handled(new Error('x'))).toBe(false);
    expect(F.LoadCancel.handled(new F.LoadCancelled())).toBe(true);
    expect(F.loadingStatus.innerText).toContain('読み込みを中止しました');
    expect(F.folderBtn.disabled).toBe(false);
    expect(F.LoadCancel.active).toBe(false);
  });
});

describe('スキャンの途中で止まる', () => {
  test('showDirectoryPicker の道: 下位のフォルダの中で頼まれても飛ばさずに一番上まで投げる', async () => {
    F.ScanProgress.start();
    let n = 0;
    const kids = Array.from({ length: 50 }, (_, i) => ({ ...file('p' + i + '.txt'), getFile: async () => { if (++n === 10) F.LoadCancel.request(); return new File(['x'], 'p' + i + '.txt'); } }));
    const sub = { kind: 'directory', name: 'PHOTO', async *values() { for (const k of kids) yield k; } };
    const root = { kind: 'directory', name: 'ROOT', async *values() { yield file('a.txt'); yield sub; yield file('b.txt'); } };
    await expect(F.getFilesFromDirectoryHandle(root, 'ROOT/')).rejects.toBeInstanceOf(F.LoadCancelled);
    expect(n).toBe(10);
    expect(F.ScanProgress.failed).toEqual([]);   // 読めないフォルダとしては数えない
  });
  test('落とした道 (webkitGetAsEntry) も同じ', async () => {
    F.ScanProgress.start();
    let n = 0;
    const fe = (name: string) => ({ isFile: true, name, file: (res: (f: File) => void) => { if (++n === 3) F.LoadCancel.request(); res(new File(['x'], name)); } });
    const de = (name: string, kids: unknown[]) => ({ isDirectory: true, name, createReader() {
      let done = false;
      return { readEntries: (res: (b: unknown[]) => void) => { res(done ? [] : kids); done = true; } };
    } });
    const root = de('ROOT', [fe('a.txt'), de('SUB', [fe('b.txt'), fe('c.txt'), fe('d.txt'), fe('e.txt')])]);
    await expect(F.readDropEntry(root, 'ROOT/')).rejects.toBeInstanceOf(F.LoadCancelled);
    expect(n).toBe(3);
    expect(F.ScanProgress.failed).toEqual([]);
  });
});
