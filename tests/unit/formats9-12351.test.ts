// @vitest-environment happy-dom
// 【追加 0.12351】起動画面の対応ファイル形式を 9 つの欄に分けた。どの形式も、ちょうど 1 つの欄の一覧に出る
import { readFileSync } from 'node:fs';
import ts from 'ts5';
import { beforeAll, describe, expect, test } from 'vitest';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';

const CARDS = ['photo', 'cad', 'model', 'geo', 'doc', 'sheet', 'text', 'media', 'archive'];
const got: Record<string, string[]> = {};

describe('起動画面の 9 つの欄', () => {
  beforeAll(() => {
    document.body.innerHTML = readFileSync('src/html/02-start-screen.html', 'utf8').replace(/^[\s\S]*?<body>/, '');
    const js = ts.transpileModule(readFileSync('src/scripts/format-catalog.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
    new Function(js)();
    window.dispatchEvent(new Event('beforeprint'));
    for (const d of document.querySelectorAll<HTMLElement>('details[data-qd-cat]')) {
      got[d.dataset.qdCat!] = Array.from(d.querySelectorAll('.qd-fmt-ext')).flatMap(e => e.textContent!.split(' ').map(x => x.slice(1)));
    }
  });
  test('欄は 9 つで、どれにも一覧がある', () => {
    expect(Object.keys(got)).toEqual(CARDS);
    for (const c of CARDS) expect(got[c].length).toBeGreaterThan(0);
  });
  test('対応する拡張子は、どれもちょうど 1 つの欄に出る', () => {
    const all = Object.values(FileTypeConfig).flatMap(v => v.exts).sort();
    expect(Object.values(got).flat().sort()).toEqual(all);
  });
  test('分け直した形式の行き先', () => {
    const at = (ext: string) => CARDS.find(c => got[c].includes(ext));
    expect(['ifc', 'las', 'stp', 'shp', 'geojson', 'xlsx', 'csv', 'docx', 'xdw', 'djvu', 'saf', 'mp3', 'mp4', 'zip', 'xml'].map(at))
      .toEqual(['model', 'model', 'model', 'geo', 'geo', 'sheet', 'sheet', 'doc', 'doc', 'doc', 'cad', 'media', 'media', 'archive', 'text']);
  });
  // 【追加 0.13411】1 形式ずつ畳む。印刷のときだけ全部開く
  test('形式はどれも畳んであり、印刷の間だけ開く', () => {
    const items = () => Array.from(document.querySelectorAll<HTMLDetailsElement>('details.qd-fmt-item'));
    expect(items().length).toBe(document.querySelectorAll('.qd-fmt-list li').length);
    expect(items().every(d => d.open)).toBe(true);   // beforeAll の beforeprint で開いたまま
    window.dispatchEvent(new Event('afterprint'));
    expect(items().some(d => d.open)).toBe(false);
    window.dispatchEvent(new Event('beforeprint'));
    expect(items().every(d => d.open)).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
  });
});
