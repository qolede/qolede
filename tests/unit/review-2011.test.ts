// @vitest-environment happy-dom
// 【追加 0.2011】40 回目のコード全体レビュー (採否一覧は共有フォルダーの review-2011/):
//   R2 数の区切りをブラウザの言語に任せない・R3 PDFium の Worker の messageerror・RF1 大きさの文字を common/size-text に
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { bytesText, sizeText } from '../../src/common/size-text';

const SRC = path.resolve(__dirname, '../../src');
function walk(d: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p, out); }
    else if (/\.(ts|js|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('R2 数の区切り・並べ方をブラウザの言語に任せない', () => {
  test('src に言語を渡さない toLocaleString・localeCompare が無い (ドイツ語のブラウザで 600,000 行が「600.000 行」になっていた)', () => {
    const bad: string[] = [];
    for (const f of walk(SRC)) {
      const s = fs.readFileSync(f, 'utf8');
      s.split('\n').forEach((l, i) => {
        if (/\.toLocale(String|DateString|TimeString)\(\s*(\)|undefined)/.test(l) || /\.localeCompare\([^,()]*(\([^()]*\))?[^,()]*\)/.test(l)) bad.push(path.relative(SRC, f) + ':' + (i + 1));
      });
    }
    expect(bad).toEqual([]);
  });
  test('ja-JP なら言語の設定によらず 3 桁ごとの「,」と小数の「.」', () => {
    expect((600000).toLocaleString('ja-JP')).toBe('600,000');
    expect((12.5).toLocaleString('ja-JP')).toBe('12.5');
  });
});

describe('R3 PDFium の Worker で返事を受け取れなかったとき', () => {
  test('いちばん古い頼みごとだけをすぐ失敗にし、Worker は止めず次の頼みごとは届く', async () => {
    const workers: FakeWorker[] = [];
    class FakeWorker {
      onmessage: ((e: { data: any }) => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      sent: any[] = [];
      terminated = false;
      constructor() { workers.push(this); }
      postMessage(m: any) {
        this.sent.push(m);
        if (m.cmd === 'init') queueMicrotask(() => this.onmessage!({ data: { id: m.id } }));
      }
      terminate() { this.terminated = true; }
    }
    vi.resetModules();
    vi.doMock('../../src/common/wasm/bundled-code', () => ({ bundled: (s: string) => s, bundledBlobUrl: () => 'blob:x', startBundledWorker: () => new FakeWorker() }));
    vi.doMock('../../src/common/dom-parsed', () => ({ whenParsed: () => Promise.resolve() }));
    // 埋め込みの形: 4 バイトの見出しの長さ + JSON の見出し + 中身
    const body = new TextEncoder().encode('workerwasm');
    const head = new TextEncoder().encode(JSON.stringify({ 'pdfium-worker.js': { o: 0, n: 6 }, 'pdfium.wasm': { o: 6, n: 4 } }));
    const pack = new Uint8Array(4 + head.length + body.length);
    new DataView(pack.buffer).setUint32(0, head.length, true); pack.set(head, 4); pack.set(body, 4 + head.length);
    vi.doMock('../../src/common/wasm/base64', () => ({ unpackGzipBase64: () => Promise.resolve(pack) }));
    const el = document.createElement('script'); el.id = 'qd-pdfium-pack'; el.textContent = 'x'; document.body.appendChild(el);
    (globalThis as any).DecompressionStream ??= class {};
    await import('../../src/pdfium/loader');
    const lib = (window as any).pdfjsLib;
    const t1 = lib.getDocument({ data: new Uint8Array([1, 2, 3]).buffer });
    const t2 = lib.getDocument({ data: new Uint8Array([4, 5, 6]).buffer });
    await vi.waitFor(() => expect(workers[0]?.sent.filter((m: any) => m.cmd === 'open').length).toBe(2));
    const w = workers[0];
    const opens = w.sent.filter((m: any) => m.cmd === 'open');
    const t0 = Date.now();
    w.onmessageerror!();   // 1 件目の返事を受け取れなかった
    await expect(t1.promise).rejects.toThrow(/受け取れませんでした/);
    expect(Date.now() - t0).toBeLessThan(1000);   // 見張りの 35 秒を待たない
    w.onmessage!({ data: { id: opens[1].id, doc: 7, pages: 1 } });   // 2 件目は届く
    const doc = await t2.promise;
    expect(doc).toBeTruthy();
    expect(w.terminated).toBe(false);
    expect(workers.length).toBe(1);
    t2.destroy?.();
    vi.doUnmock('../../src/common/wasm/bundled-code'); vi.doUnmock('../../src/common/dom-parsed'); vi.doUnmock('../../src/common/wasm/base64');
  });
  test('Worker を作る所は、どれも messageerror を受ける', () => {
    const miss: string[] = [];
    for (const f of walk(SRC)) {
      const s = fs.readFileSync(f, 'utf8');
      if (/\.onmessage\s*=/.test(s) && /(new Worker|startBundledWorker|new \w*Worker)\(/.test(s) && !/messageerror/.test(s) && !/entry[\\/]probe\.ts$/.test(f)) miss.push   // 【変更 0.3541】Windows の区切り (\) でも除く(path.relative(SRC, f));
    }
    expect(miss).toEqual([]);
  });
});

describe('RF1 大きさの文字を common/size-text に (属性の「サイズ」は 1 GB から GB)', () => {
  test('bytesText は B・KB・MB・GB (今までの FileInfo.fmt と 1 GB 未満は同じ)', () => {
    expect(bytesText(0)).toBe('0 B');
    expect(bytesText(1023)).toBe('1023 B');
    expect(bytesText(1536)).toBe('1.5 KB');
    expect(bytesText(16_500_000)).toBe('15.74 MB');
    expect(bytesText(1024 ** 3 - 1)).toBe('1.00 GB');   // 【変更 0.5541】0.5531 までは '1024.00 MB' (丸めて次の単位になるものは次の単位で)
    expect(bytesText(1024 ** 3)).toBe('1.00 GB');
    expect(bytesText(2.5 * 1024 ** 3)).toBe('2.50 GB');
  });
  test('sizeText (成果品の合計) は今までどおり', () => {
    expect(sizeText(1023)).toBe('1,023 バイト');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(5 * 1024 ** 3)).toBe('5 GB');
  });
  test('FileInfo.fmt と file-kinds の sizeText は size-text のものを使う (写しを残さない)', () => {
    const fi = fs.readFileSync(path.join(SRC, 'app/shell/file-info.ts'), 'utf8');
    expect(fi).toMatch(/fmt\(bytes: number\) \{ return bytesText\(bytes\); \}/);
    const fk = fs.readFileSync(path.join(SRC, 'app/delivery/file-kinds.ts'), 'utf8');
    expect(fk).not.toMatch(/function sizeText/);
  });
});
