// @vitest-environment happy-dom
// 【追加 0.3961】大きなファイルを「開く」を押させずに、進み具合を出しながら読む (作者の求め。図面・TIFF・Office)
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { BigFile, LOW_MEMORY_GB, deviceMemoryGb } from '../../src/app/shell/big-file';
import { bigLimitOf } from '../../src/app/base/big-limit';
import { Busy } from '../../src/app/base/busy';
import { CadLoading } from '../../src/app/formats/cad/cad-loading';
import * as L from '../../src/common/limits';
import type { FileRec } from '../../src/app/base/file-rec';

const MB = 1024 * 1024;
const rec = (id: string, size: number, name: string): FileRec => {
  const file = new File([new Uint8Array(1)], name, { lastModified: 2000 });
  Object.defineProperty(file, 'size', { value: size });
  return { id, name, type: 'cad', file: file as any, attrHtml: '', tooltip: '' } as FileRec;
};
const host = () => { document.body.innerHTML = '<div id="view-unsupported" style="display:none"><p id="unsupported-main"></p></div>'; };
const setMem = (gb: number | undefined) => {
  if (gb === undefined) delete (navigator as any).deviceMemory;
  else Object.defineProperty(navigator, 'deviceMemory', { value: gb, configurable: true });
};
afterEach(() => { setMem(undefined); vi.useRealTimers(); });

describe('BigFile: 押さずに読む', () => {
  test.each([['cad', 300, 'a.dcz'], ['tiff', 700, 'b.tif'], ['office', 600, 'c.docx']] as const)('%s: ふだんの上限を超え 1 GB までは確かめず、押したのと同じ上限になる', (kind, mb, name) => {
    host();
    setMem(8);
    const a = rec('root/' + kind + '/' + name, mb * MB, name);
    expect(BigFile.isBig(kind, a.file!.size)).toBe(true);
    expect(bigLimitOf(kind, a.file as Blob)).toBe(BigFile.soft(kind));
    expect(BigFile.needsAsk(kind, a, a.file!.size)).toBe(false);
    expect(BigFile.maxBytes(kind, a)).toBe(BigFile.hard(kind));
    expect(bigLimitOf(kind, a.file as Blob)).toBe(BigFile.hard(kind));
    expect(document.querySelector('#view-unsupported button')).toBeNull();   // 案内も「開く」も出さない
  });
  test('メモリーが分からないブラウザーでも確かめない', () => {
    setMem(undefined);
    expect(deviceMemoryGb()).toBeNull();
    const a = rec('root/x/big.dxf', 400 * MB, 'big.dxf');
    expect(BigFile.needsAsk('cad', a, a.file!.size)).toBe(false);
  });
  test('ふだんの上限以下は大きなファイルとして扱わない (覚えもしない)', () => {
    setMem(8);
    const a = rec('root/x/small.dxf', L.CAD_FILE_BYTES, 'small.dxf');
    expect(BigFile.isBig('cad', a.file!.size)).toBe(false);
    expect(BigFile.needsAsk('cad', a, a.file!.size)).toBe(false);
    expect(BigFile.ok.cad.has(a.id + '\u0000' + a.file!.size + '\u00002000')).toBe(false);
  });
  test('読める上限 (1 GB) を超えるものは今までどおり理由だけ', () => {
    host();
    setMem(8);
    const a = rec('root/x/huge.dcz', 1500 * MB, 'huge.dcz');
    expect(BigFile.needsAsk('cad', a, a.file!.size)).toBe(true);
    BigFile.ask('cad', a, a.file!.size);
    expect(document.getElementById('unsupported-main')!.textContent).toContain('読める大きさ (1,024 MB) を超えるため開けません');
    expect(document.querySelector('#view-unsupported button')).toBeNull();
  });
  test(`メモリーの少ない PC (${LOW_MEMORY_GB} GB 以下) は今までどおり案内と「開く」。文にメモリーの量を添える`, () => {
    host();
    setMem(4);
    const a = rec('root/x/mid.tif', 300 * MB, 'mid.tif');
    expect(BigFile.needsAsk('tiff', a, a.file!.size)).toBe(true);
    BigFile.ask('tiff', a, a.file!.size);
    expect(document.getElementById('unsupported-main')!.textContent).toContain('このパソコンのメモリーは約 4 GB で、読んでいる途中でブラウザーのタブが落ちることがあります。「開く」を押すと読みます。');
    expect(document.querySelector('#view-unsupported button')!.textContent).toBe('開く');
  });
});

describe('待ちの表示', () => {
  test('Busy: cancelNow なら「中止」を初めから出す (ふだんは 3 秒後)', () => {
    host();
    const h = document.getElementById('view-unsupported')!;
    const a = Busy.show(h, 'x', { cancel: () => {} });
    expect(a.el.querySelector<HTMLButtonElement>('.qd-busy-stop')!.hidden).toBe(true);
    const b = Busy.show(h, 'y', { cancel: () => {}, cancelNow: true });
    expect(b.el.querySelector<HTMLButtonElement>('.qd-busy-stop')!.hidden).toBe(false);
    a.done(); b.done();
  });
  test('CadLoading: 大きな図面は大きさを見出しに、画像は段階を出さず動く帯', () => {
    vi.useFakeTimers();
    host();
    const c = CadLoading.start(() => {}, 300 * MB);
    vi.advanceTimersByTime(500);
    expect(document.querySelector('.qd-busy-what')!.textContent).toBe('大きな図面 (300 MB) を読み込んでいます… (ファイルを読んでいます 0%)');
    expect(document.querySelector<HTMLButtonElement>('.qd-busy-stop')!.hidden).toBe(false);
    c.done();
    expect(document.querySelector('.qd-busy')).toBeNull();
    const t = CadLoading.start(() => {}, 700 * MB, '画像');
    vi.advanceTimersByTime(500);
    expect(document.querySelector('.qd-busy-what')!.textContent).toBe('大きな画像 (700 MB) を読み込んでいます…');
    expect(document.querySelector('.qd-busy-bar')!.classList.contains('qd-busy-indef')).toBe(true);
    t.done();
  });
  test('CadLoading: 「中止」の後に遅れて来た done は、次のファイルの待ちの表示を消さない', () => {
    vi.useFakeTimers();
    host();
    const h = document.getElementById('view-unsupported')!;
    const old = CadLoading.start(() => {}, 700 * MB, '画像');
    vi.advanceTimersByTime(500);
    document.querySelector<HTMLButtonElement>('.qd-busy-stop')!.click();   // 中止 (自分の表示を外す)
    const next = CadLoading.start(() => {}, 300 * MB);
    vi.advanceTimersByTime(500);
    old.done();
    expect(h.classList.contains('vu-busy')).toBe(true);
    expect(h.querySelector('.qd-busy')).not.toBeNull();
    next.done();
    expect(h.classList.contains('vu-busy')).toBe(false);
  });
  test('入口: 図面・TIFF・Office とも大きなものは大きさを添えた待ちの表示と「中止」', () => {
    const ps = readFileSync('src/app/shell/preview-strategies.ts', 'utf8');
    expect(ps).toContain("CadLoading.start(() => cancelCadParse('preview'), BigFile.isBig('cad', cadSize) ? cadSize : 0)");
    expect(ps).toContain("}, size0, '画像');");
    const ov = readFileSync('src/app/formats/office/office-view.ts', 'utf8');
    expect(ov).toContain("big ? '大きな文書 (' + mbText(fileSize) + ') を読み込んでいます'");
    expect(ov).toContain('await readWhole(fileOf(fileData)');
  });
  test('読み取りの割合: DXF は字を読んだ所と節に分けた所 (【変更 0.10052】字句は部品が 1 度に行う)、DWG は段階ごと', () => {
    const dxf = readFileSync('src/cad-engine/dxf.ts', 'utf8');
    for (const f of ['0.1', '0.7']) expect(dxf).toContain('ParseProgress.report(' + f + ')');
    const dwg = readFileSync('src/cad-engine/dwg-base.ts', 'utf8');
    for (const f of ['0.1', '0.4', '0.9']) expect(dwg).toContain('ParseProgress.report(' + f + ')');
  });
});
