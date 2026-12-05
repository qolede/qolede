// @vitest-environment happy-dom
// 【追加 0.566】文字からコードを作る所は src/common/bundled-code.ts だけ。外に増えないよう見張る。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { bundled, bundledDataUrl, bundledWasmUrl, evalBundled } from '../../src/common/bundled-code';

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
const rel = (f: string) => path.relative('src', f).split(path.sep).join('/');
const sources = walk('src').filter(f => /\.(ts|js|mjs)$/.test(f) && !/\.d\.ts$/.test(f));
const code = (f: string) => fs.readFileSync(f, 'utf8').split('\n').map(l => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l.replace(/\s\/\/ .*$/, '')));

// コードを作る形: eval・Function・Worker・文字からの import・スクリプトの data:・スクリプトの Blob・Vite の Worker
const GEN = /\beval\)?\(|new Function\(|new Worker\(|\bimport\(\s*(?!['"])[^)]|data:text\/javascript|data:application\/wasm|type:\s*'text\/javascript'|\?worker|importScripts\(/;
// bundled-code.ts の外で残すもの [ファイル, 行に含まれる文字, 理由]
const ALLOW: [string, string, string][] = [
  ['entry/cad-main.ts', "worker.ts?worker&inline'", 'Vite が組み立てる CAD の Worker。別のバンドルで、起こす形は Vite が作る'],
  ['entry/tiff-main.ts', "worker.ts?worker&inline'", 'Vite が組み立てる TIFF の Worker。同上'],
  ['app/formats/step/step-read.ts', "worker.ts?worker&inline'", 'Vite が組み立てる STEP・IGES・BREP の Worker (occt-import-js)。同上。0.756 から'],
  ['entry/probe.ts', 'new Worker(', '下調べの部品。QD_PROBE=1 のときだけ組み込む (配る HTML には入らない)'],
  ['common/lib-patches.mjs', "'import(self.QdOoxmlUrl('", '埋め込みの部品の import の文字を書き換える台帳 (R2)。動かすのは OoxmlLib'],
  ['common/lib-patches.mjs', "id: 'ooxml-dynamic-import'", '台帳の宣言の文字'],
];
// bundled() を呼ぶ所。入力は同梱の定数だけ
const SOURCES: [string, string][] = [
  ['cad-engine/worker.ts', 'bundled(ezjwwEvalSource(ezjwwGlue))'],
  ['occt/worker.ts', 'bundled(occtEvalSource(await unpack(glueGz)))'],
  ['app/formats/points/point-read.ts', 'bundled(lazGlueModule(lazGlue))'],
  ['app/formats/ifc/ifc-geom.ts', 'bundled(webIfcGlueModule(new TextDecoder().decode(g)))'],
  ['app/formats/image/jxl-jxr.ts', 'bundled(new TextDecoder().decode(g))'],   // 【追加 0.736】JPEG XL の接続部
  ['app/formats/image/jxl-jxr.ts', 'bundled(new TextDecoder().decode(g))'],   // 【追加 0.736】JPEG XR の接続部
  ['pdfium/loader.ts', 'bundled(p.script)'],
  ['app/formats/office/ooxml-lib.ts', 'bundled(f.s)'],   // wasm
  ['app/formats/office/ooxml-lib.ts', 'bundled(f.s)'],   // Worker が読む部品
  ['app/formats/office/ooxml-lib.ts', "bundled('throw new Error(' + JSON.stringify('Qolédé に同梱していない部品です: ' + name) + ');')"],
  ['app/formats/office/ooxml-lib.ts', 'bundled(src)'],
];

describe('コードを作る所', () => {
  test('bundled-code.ts の外では、許可の表にあるものだけ', () => {
    const used = new Set<number>(), left: string[] = [];
    for (const f of sources) {
      const r = rel(f);
      if (r === 'common/bundled-code.ts') continue;
      code(f).forEach((l, i) => {
        if (!GEN.test(l)) return;
        const k = ALLOW.findIndex(([af, s]) => af === r && l.includes(s));
        if (k >= 0) used.add(k); else left.push(r + ':' + (i + 1) + ': ' + l.trim().slice(0, 120));
      });
    }
    expect(left).toEqual([]);
    expect(ALLOW.filter((_, k) => !used.has(k)).map(a => a[0] + ' ' + a[1])).toEqual([]);
  });
  test('bundled() を呼ぶ所と中身は、表のとおり', () => {
    const got: [string, string][] = [];
    for (const f of sources) {
      const r = rel(f);
      if (r === 'common/bundled-code.ts') continue;
      for (const l of code(f)) {
        if (!/\bbundled\(/.test(l)) continue;
        const hit = SOURCES.find(([af, s]) => af === r && l.includes(s));
        got.push(hit ? hit : [r, '表に無い: ' + l.trim().slice(0, 100)]);
      }
    }
    expect(got.slice().sort()).toEqual(SOURCES.slice().sort());
  });
  test('CSP の理由は bundled-code.ts に書いてあり、HTML の注釈から指している', () => {
    const b = fs.readFileSync('src/common/bundled-code.ts', 'utf8');
    for (const k of ["'unsafe-eval'", "'wasm-unsafe-eval'", 'blob:', 'data:', "'unsafe-inline'"]) expect(b).toContain(k);
    expect(fs.readFileSync('src/html/00-head-changelog.html', 'utf8')).toContain('src/common/bundled-code.ts');
  });
});

describe('部品', () => {
  test('evalBundled は最後の式の値を返す', () => { expect(evalBundled(bundled('1 + 2'))).toBe(3); });
  test('data: URL の形は今までと同じ', () => {
    expect(bundledDataUrl(bundled('a b'))).toBe('data:text/javascript;charset=utf-8,a%20b');
    expect(bundledWasmUrl(bundled('QUJD'))).toBe('data:application/wasm;base64,QUJD');
  });
});
