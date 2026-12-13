// @vitest-environment happy-dom
// 【追加 0.2871】もっと大きなファイルまで表示 (shell/big-file の「開く」を TIFF・Office にも・文字 256 MB・JSON の木 64 MB・改行の無い長い行)
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { BigFile } from '../../src/app/shell/big-file';
import { BigCad } from '../../src/app/formats/cad/cad-big';
import * as L from '../../src/common/limits';
import { DataTree } from '../../src/app/formats/data/data-tree';
import { TextView } from '../../src/app/formats/text/text-view';
import type { FileRec } from '../../src/app/base/file-rec';

const MB = 1024 * 1024;
const rec = (id: string, size: number, name = 'a.tif'): FileRec => {
  const file = new File([new Uint8Array(1)], name, { lastModified: 1000 });
  Object.defineProperty(file, 'size', { value: size });
  return { id, name, type: 'image', file: file as any, attrHtml: '', tooltip: '' } as FileRec;
};
const host = () => { document.body.innerHTML = '<div id="view-unsupported"><p id="unsupported-main"></p></div>'; };

describe('上限の値', () => {
  test('TIFF・Office は「開く」で 1 GB まで、ふだんは今までどおり', () => {
    expect(L.TIFF_FILE_BYTES).toBe(100 * MB);
    expect(L.TIFF_FILE_MAX_BYTES).toBe(1024 * MB);
    expect(L.OFFICE_FILE_BYTES).toBe(300 * MB);
    expect(L.OFFICE_FILE_MAX_BYTES).toBe(1024 * MB);
  });
  test('窓で描く TIFF の包んだ PDF は「開く」の上限より大きくてよい (包む分の余裕)', () => {
    expect(L.TIFF_PDF_PANE_BYTES).toBeGreaterThan(L.TIFF_FILE_MAX_BYTES);
  });
  test('文書から取り出す画像の合計は文書の上限と同じ (写真の多い大きな文書の後ろの写真も出す)', () => {
    expect(L.OFFICE_MEDIA_TOTAL_BYTES).toBe(L.OFFICE_FILE_MAX_BYTES);
  });
  test('JSON・NDJSON の木は 64 MB、XML は 20 MB のまま (大きな LandXML は図の流し読み)', () => {
    expect(DataTree.LIMIT.json).toBe(64 * MB);
    expect(DataTree.LIMIT.ndjson).toBe(64 * MB);
    expect(DataTree.LIMIT.xml).toBe(20 * MB);
  });
  test('文字は 256 MB、EPUB は 2 GB、JPEG XL・XR は 256 MB', () => {
    expect(L.TEXT_FILE_BYTES).toBe(256 * MB);
    expect(L.EPUB_FILE_BYTES).toBe(2048 * MB);
    expect(L.JXL_JXR_FILE_BYTES).toBe(256 * MB);
  });
});

describe('BigFile (「開く」を押してから読む)', () => {
  // 【変更 0.3961】「開く」を出すのはメモリーの少ない PC だけになった (ほかは押さずに読む。tests/unit/bigauto-3961.test.ts)。ここはその PC として確かめる
  beforeEach(() => { Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true }); });
  afterEach(() => { delete (navigator as any).deviceMemory; });
  test('TIFF: 100 MB を超えると確かめ、押すと 1 GB まで。中身 (Blob) でも上限が引ける', () => {
    host();
    const a = rec('root/DRAWING/big.tif', 700 * MB);
    expect(BigFile.needsAsk('tiff', a, a.file!.size)).toBe(true);
    expect(BigFile.limitOf('tiff', a.file as Blob)).toBe(L.TIFF_FILE_BYTES);
    BigFile.ask('tiff', a, a.file!.size);
    expect(document.getElementById('unsupported-main')!.textContent).toContain('大きな画像です (700 MB)');
    const b = document.querySelector<HTMLButtonElement>('#view-unsupported button');
    expect(b?.textContent).toBe('開く');
    b!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(BigFile.needsAsk('tiff', a, a.file!.size)).toBe(false);
    expect(BigFile.maxBytes('tiff', a)).toBe(L.TIFF_FILE_MAX_BYTES);
    expect(BigFile.limitOf('tiff', a.file as Blob)).toBe(L.TIFF_FILE_MAX_BYTES);
    // 押した種類だけ。同じファイルでも Office・図面は確かめる
    expect(BigFile.needsAsk('office', a, a.file!.size)).toBe(true);
    expect(BigFile.limitOf('office', a.file as Blob)).toBe(L.OFFICE_FILE_BYTES);
  });
  test('Office: 300 MB までは確かめない。1 GB を超えるものは理由だけ (「開く」を出さない)', () => {
    host();
    const small = rec('root/a.docx', 300 * MB, 'a.docx');
    expect(BigFile.needsAsk('office', small, small.file!.size)).toBe(false);
    const huge = rec('root/b.docx', 1500 * MB, 'b.docx');
    BigFile.ask('office', huge, huge.file!.size);
    expect(document.getElementById('unsupported-main')!.textContent).toContain('この文書は 1,500 MB あり、読める大きさ (1,024 MB) を超えるため開けません');
    expect(document.querySelector('#view-unsupported button')).toBeNull();
  });
  test('図面 (0.1761) の案内の文と覚え方は今までどおり', () => {
    host();
    BigCad.ok.clear();
    const a = rec('root/DRAWING/a.dcz', 300 * MB, 'a.dcz');
    expect(BigCad.ok).toBe(BigFile.ok.cad);
    BigCad.ask(a, a.file!.size);
    expect(document.getElementById('unsupported-main')!.textContent).toBe('大きな図面です (300 MB)。読むのに時間がかかり、パソコンのメモリーを多く使います (目安: 300 MB の図面で 10 秒ほど、メモリー 1〜2 GB)。このパソコンのメモリーは約 2 GB で、読んでいる途中でブラウザーのタブが落ちることがあります。「開く」を押すと読みます。');
    document.querySelector<HTMLButtonElement>('#view-unsupported button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(BigCad.maxBytes(a)).toBe(L.CAD_FILE_MAX_BYTES);
  });
});

describe('入口が「開く」を見る', () => {
  test('TIFF の主表示・判定・復号の入口と、Office の表示', () => {
    const ps = readFileSync('src/app/shell/preview-strategies.ts', 'utf8');
    expect(ps).toContain("BigFile.needsAsk('tiff', fileData, file0.size)");
    expect(ps).toContain("if (file.size > BigFile.limitOf('tiff', file)) return false;");
    expect(readFileSync('src/app/formats/image/image-entry.ts', 'utf8')).toContain("bigLimitOf('tiff', file)");
    expect(readFileSync('src/app/formats/image/tiff-queue.ts', 'utf8')).toContain("const MAX_FILE_SIZE = bigLimitOf('tiff', file);");
    expect(readFileSync('src/app/formats/office/office-view.ts', 'utf8')).toContain("BigFile.needsAsk('office', fileData, fileSize)");
    expect(readFileSync('src/office-core/office-open.ts', 'utf8')).toContain('const FILE_LIMIT = OFFICE_FILE_MAX_BYTES;');
  });
});

describe('文字の表示: 改行の無い長い行を区切る (0.2870 までは 1 つの塊で画面が数分固まった)', () => {
  const fill = (text: string) => {
    const el = document.createElement('pre');
    (TextView as any).el = el;
    TextView.fill(text);
    return Array.from(el.children) as HTMLElement[];
  };
  test('1 行の長い文字は TEXT_CHUNK_CHARS 字ずつの塊に。つなぐと元の文字', () => {
    const text = 'x'.repeat(L.TEXT_CHUNK_CHARS * 2 + 5);
    const parts = fill(text);
    expect(parts.length).toBe(3);
    expect(parts[0].textContent!.length).toBe(L.TEXT_CHUNK_CHARS);
    expect(parts.map(p => p.textContent).join('')).toBe(text);
    expect(TextView.longSplit).toBe(true);
    expect(parts[0].style.containIntrinsicSize).not.toBe('auto 23px');   // 高さを 1 行と見込まない
  });
  test('サロゲートの組の間では区切らない', () => {
    const text = 'a'.repeat(L.TEXT_CHUNK_CHARS - 1) + '𠮷' + 'b'.repeat(300000);
    const parts = fill(text);
    expect(parts[0].textContent!.endsWith('𠮷')).toBe(true);
    expect(parts.map(p => p.textContent).join('')).toBe(text);
  });
  test('ふつうの行の文字は今までどおり 2,000 行ずつ (区切った印も立てない)', () => {
    const text = 'abc\n'.repeat(70000);
    const parts = fill(text);
    expect(parts.length).toBe(35);
    expect(TextView.longSplit).toBe(false);
  });
});
