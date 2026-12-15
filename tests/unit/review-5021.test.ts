// @vitest-environment happy-dom
// 【追加 0.5021】速さのレビュー 9 巡目 1 回目 (91 回目): 大きさを先に読む (R2)、知らせを重ねない (R3)、XML の先読み (R4)
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { showToast } from '../../src/app/base/prelude';
import { decodeMetaXmlBytes, detectEncodingAndReadText } from '../../src/app/delivery/file-kinds';
import { XML_READ_AHEAD, XML_READ_AHEAD_BYTES } from '../../src/common/limits';

let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  const fb = document.createElement('button'); fb.id = 'folder-btn'; document.body.appendChild(fb);
  F = await import('../../src/app/delivery/folder-scan');
});
afterEach(() => { F.LoadCancel.end(); vi.useRealTimers(); document.getElementById('toast-container')?.remove(); });

describe('R2 touchFileSizes: 大きさを先に読み、時間がかかれば手を離す', () => {
  test('全部の大きさを 1 度ずつ読む', async () => {
    let n = 0;
    const files = Array.from({ length: 300 }, () => ({ get size() { n++; return 1; } }));
    await F.touchFileSizes(files);
    expect(n).toBe(300);
  });
  test('遅い (1 件 2 ミリ秒) と途中で進み具合を出す', async () => {
    const busy = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms) { /* 待つ */ } };
    const files = Array.from({ length: 256 }, () => ({ get size() { busy(2); return 1; } }));
    const seen: number[] = [];
    await F.touchFileSizes(files, d => seen.push(d));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(d => d % 64 === 0)).toBe(true);
  });
  test('途中で「中止」を押すと止まる', async () => {
    const busy = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms) { /* 待つ */ } };
    const files = Array.from({ length: 512 }, () => ({ get size() { busy(2); return 1; } }));
    F.LoadCancel.begin();
    F.LoadCancel.request();
    await expect(F.touchFileSizes(files)).rejects.toThrow(F.LoadCancelled);
  });
});

describe('R3 showToast: 同じ知らせを重ねず、並べる数に上限', () => {
  test('同じ文・同じ種類が出ている間は足さない', () => {
    vi.useFakeTimers();
    showToast('XMLファイルの解析に失敗しました: a.xml', 'warning');
    showToast('XMLファイルの解析に失敗しました: a.xml', 'warning');
    showToast('XMLファイルの解析に失敗しました: a.xml', 'error');
    expect(document.getElementById('toast-container')!.children.length).toBe(2);
  });
  test('何千回呼ばれても並ぶのは 5 つまで (新しいものを残す)', () => {
    vi.useFakeTimers();
    for (let i = 0; i < 2000; i++) showToast('知らせ ' + i, 'warning');
    const kids = Array.from(document.getElementById('toast-container')!.children);
    expect(kids.length).toBe(5);
    expect(kids.map(k => k.textContent)).toEqual(['知らせ 1995', '知らせ 1996', '知らせ 1997', '知らせ 1998', '知らせ 1999']);
  });
  test('消えかけ (4 秒後) の知らせは数えず、同じ文をもう一度出せる', () => {
    vi.useFakeTimers();
    showToast('同じ', 'warning');
    vi.advanceTimersByTime(4000);
    showToast('同じ', 'warning');
    const kids = Array.from(document.getElementById('toast-container')!.children) as HTMLElement[];
    expect(kids.filter(k => !k.dataset.gone).length).toBe(1);
    vi.runAllTimers();
    expect(document.getElementById('toast-container')!.children.length).toBe(0);
  });
});

describe('R4 XML の先読み', () => {
  test('先に読んだバイト列からの文字は、今までの読み方と同じ', async () => {
    const sjis = new Uint8Array([0x3c, 0x3f, 0x78, 0x6d, 0x6c, 0x20, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x3d, 0x22, 0x31, 0x2e, 0x30, 0x22, 0x20,
      0x65, 0x6e, 0x63, 0x6f, 0x64, 0x69, 0x6e, 0x67, 0x3d, 0x22, 0x53, 0x68, 0x69, 0x66, 0x74, 0x5f, 0x4a, 0x49, 0x53, 0x22, 0x3f, 0x3e,
      0x3c, 0x61, 0x3e, 0x8d, 0x48, 0x8e, 0x96, 0x3c, 0x2f, 0x61, 0x3e]);   // <?xml version="1.0" encoding="Shift_JIS"?><a>工事</a>
    const utf8 = new TextEncoder().encode('﻿<a>写真</a>');
    for (const u of [sjis, utf8]) {
      const f = new File([u as BlobPart], 'x.xml');
      expect(decodeMetaXmlBytes(new Uint8Array(await f.arrayBuffer()))).toBe(await detectEncodingAndReadText(f));
    }
    expect(decodeMetaXmlBytes(sjis)).toContain('<a>工事</a>');
  });
  test('先読みの数と大きさは台帳の値', () => {
    expect(XML_READ_AHEAD).toBe(4);
    expect(XML_READ_AHEAD_BYTES).toBe(1024 * 1024);
  });
});
