// @vitest-environment happy-dom
// 【追加 0.562】空の catch の補助 (src/common/ignore.ts) の試験と、残っている空の catch の見張り。
// 新しい空の catch を足すと、下の表と合わなくなって落ちる。ignored(理由, e) か devLog(場所, e) を使う。減らしたら表も減らす。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { devLog, ignored } from '../../src/common/ignore';
import { ViewMode } from '../../src/app/base/view-mode';

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
const EMPTY = /catch\s*(\([^)]*\))?\s*\{\s*(\/\/[^\n]*\n\s*)?\}|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined|false|true)\s*\)/g;

// 残している空の catch の数 (ファイルごと)
const LEFT: Record<string, number> = {
  'app/formats/cad/cad-renderer.ts': 2,
  'app/shell/thumbnails.ts': 7,
  'app/formats/pdf/pdf-view.ts': 1,
  'app/formats/office/office-view.ts': 1,
  'app/delivery/ref-strip.ts': 2,
  'app/shell/show-preview.ts': 1,
  'app/delivery/class-tree.ts': 2,
  'app/formats/image/tiff-queue.ts': 1,
  'app/delivery/file-kinds.ts': 3,
  'app/shell/navigation.ts': 5,
  'app/formats/pdf/pdf-meta.ts': 1,
  'app/delivery/tree-auth.ts': 2,
  'app/shell/file-info.ts': 1,
  'app/formats/image/svg-layers.ts': 1,
  'app/formats/image/svgz.ts': 2,
  'app/shell/gallery.ts': 1,
  'app/shell/status-bar.ts': 1,
  'app/shell/print.ts': 8,   // 【変更 0.705】単位の読み取りを mmPerUnitOf の 1 か所にまとめた
  'app/shell/start.ts': 2,
  'app/delivery/xml-in-tree.ts': 2,
  'app/formats/geo/geo-map.ts': 2,
  'cad-engine/model.ts': 1,
  // 【削除 0.9401】common/zip.ts (3 つ): 内蔵の展開 (DecompressionStream) の道を消した
  // 【削除 0.9914】office-core/prelude.ts (1 つ): 関係の行き先の decodeURIComponent は部品 (ooxml.rs) に移した
  'office-core/cfb.ts': 2,
  'office-core/dml.ts': 1,   // 【変更 0.961】グラフの枠の catch を ignored にした
  'pdfium/loader.ts': 7,
  'pdfium/worker-glue.ts': 2,   // 【変更 0.1242】TypeScript に (0.1241 までは worker-glue.js)。【追加 0.1061】埋め込みから出した Worker の Qolédé の部分 (0.1060 までも埋め込みの中にあった 2 つ)
  'scripts/landing.ts': 2,   // 0.896 で背景のアニメーションを取り除き、6 から 1 に。【変更 0.5921】getAsFileSystemHandle の .catch(function () { return null; }) をアロー関数にし、見張りの形に入って 2 (空の catch の数は前と同じ)
  'tiff/tiff-decoder.ts': 3,
};

describe('空の catch の見張り', () => {
  test('ファイルごとの数は表のとおり', () => {
    const now: Record<string, number> = {};
    for (const f of walk('src').filter(x => /\.(ts|js|mjs)$/.test(x) && !/\.d\.ts$/.test(x))) {
      const n = (fs.readFileSync(f, 'utf8').match(EMPTY) || []).length;
      if (n) now[path.relative('src', f).split(path.sep).join('/')] = n;
    }
    expect(now).toEqual(LEFT);
  });
});

describe('補助', () => {
  test('ignored は何もしない', () => {
    const d = vi.spyOn(console, 'debug').mockImplementation(() => {});
    expect(ignored('理由', new Error('x'))).toBeUndefined();
    expect(d).not.toHaveBeenCalled();
    d.mockRestore();
  });
  test('devLog は console.debug にだけ出し、投げない', () => {
    const d = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const w = vi.spyOn(console, 'warn'), e = vi.spyOn(console, 'error');
    const err = new Error('x');
    expect(() => devLog('場所', err)).not.toThrow();
    expect(d).toHaveBeenCalledWith('[Qolédé] 場所:', err);
    expect(w).not.toHaveBeenCalled();
    expect(e).not.toHaveBeenCalled();
    d.mockRestore(); w.mockRestore(); e.mockRestore();
  });
  test('ViewMode のリスナーが投げても、次のリスナーは呼ばれ、例外は外に出ない', () => {
    const d = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const save = ViewMode.listeners.slice();
    let called = 0;
    ViewMode.listeners.length = 0;
    ViewMode.listeners.push(() => { throw new Error('x'); }, () => { called++; });
    expect(() => ViewMode.set(ViewMode.pref)).not.toThrow();
    expect(called).toBe(1);
    expect(d).toHaveBeenCalled();
    ViewMode.listeners.length = 0;
    ViewMode.listeners.push(...save);
    d.mockRestore();
  });
});
