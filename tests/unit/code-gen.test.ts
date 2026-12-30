// @vitest-environment happy-dom
// 【追加 0.566】文字からコードを作る所は src/common/bundled-code.ts だけ。外に増えないよう見張る。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { bundled, bundledDataUrl, bundledWasmUrl, runBundledScript } from '../../src/common/wasm/bundled-code';
import { occtScriptSource } from '../../src/common/lib-patches.mjs';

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
  ['app/formats/ifc/ifc-reserve.ts', "worker.ts?worker&inline'", 'Vite が組み立てる IfcOpenShell の Worker (形の取り直し)。同上。0.1128 から'],
  ['app/formats/ifc/ifc-geom-offload.ts', "worker.ts?worker&inline'", 'Vite が組み立てる IFC の形状の Worker (web-ifc)。同上。0.3981 から'],
  ['app/formats/media/ffmpeg.ts', "worker.ts?worker&inline'", 'Vite が組み立てる FFmpeg の Worker (動画の詰め替え)。同上。0.10771 から'],
  ['app/formats/ifc/mesh-tools.ts', "worker.ts?worker&inline'", 'Vite が組み立てる 3D の切り口・押した面の Worker (kernels の mesh_cut)。同上。0.10812 から'],
  ['app/formats/pdf/pdf-facts.ts', "worker.ts?worker&inline'", 'Vite が組み立てる PDF の簡易な確かめの Worker (ファイルを読んで文字を探す)。同上。0.3771 から'],
  ['app/delivery/zip-inflate-offload.ts', "worker.ts?worker&inline'", 'Vite が組み立てる ZIP の大きな中身の展開の Worker (kernels の inflate)。同上。0.12245 から'],
  ['app/delivery/archive-offload.ts', "worker.ts?worker&inline'", 'Vite が組み立てる 7z・RAR の展開の Worker (sevenz・rar)。同上。0.12461 から'],
  ['app/formats/djvu/djvu-offload.ts', "worker.ts?worker&inline'", 'Vite が組み立てる DjVu のページを絵にする Worker (kernels の djvu)。同上。0.12461 から'],
  ['entry/probe.ts', 'new Worker(', '下調べの部品。QD_PROBE=1 のときだけ組み込む (配る HTML には入らない)'],
  ['common/lib-patches.mjs', "'import(self.QdOoxmlUrl('", '埋め込みの部品の import の文字を書き換える台帳 (R2)。動かすのは OoxmlLib'],
  ['common/lib-patches.mjs', "id: 'ooxml-dynamic-import'", '台帳の宣言の文字'],
];
// bundled() を呼ぶ所。入力は同梱の定数だけ
const SOURCES: [string, string][] = [
  ['occt/worker.ts', 'bundled(occtScriptSource(await unpack(glueGz)))'],
  ['ios/worker.ts', 'bundled(text)'],   // 【追加 0.1128】IfcOpenShell の接続部 (iosGlueSource で new Function を置き換えた本文) と口。本体が展開して渡す
  ['app/formats/ifc/ifc-geom.ts', 'bundled(webIfcGlueModule(parts.glue))'],   // 【変更 0.3981】本体が展開した文字 (Worker でも動く)
  ['app/formats/ifc/ifc-geom.ts', 'bundled(webIfcGeokernelModule(src))'],   // 【追加 0.1112】予備の形の計算部品 geokernel
  ['app/formats/image/jxl-jxr.ts', 'bundled(new TextDecoder().decode(g))'],   // 【追加 0.736】JPEG XR の接続部
  // 【削除 0.12071】jpx-reduce.ts の OpenJPEG の接続部 (rust/jpx の wasm だけになった)。【削除 0.10012】Draco の接続部 (rust/draco の wasm だけになった)
  // 【削除 0.10771】app/formats/media/ts-remux.ts の @mediabunny/ac3 (FFmpeg の部品に替えた)
  // 【削除 0.10772】app/formats/media/mediabunny.ts (mediabunny を外し、MP4 のまとめは FFmpeg の部品に替えた)
  ['app/formats/office/doc-fallback.ts', 'bundled(new TextDecoder().decode(g))'],   // 【追加 0.1085】@file-viewer/doc
  ['pdfium/loader.ts', 'bundled(p.script)'],
  ['app/formats/office/ooxml-lib.ts', 'bundled(f.s)'],   // wasm
  ['app/formats/office/ooxml-lib.ts', 'bundled(applyXlsSmooth(applyPptScript(f.s, name), name))'],   // Worker が読む部品 (【変更 0.13281・0.13701】同梱の本文に台帳の書き換えを当てる)
  ['app/formats/office/ooxml-lib.ts', "bundled('throw new Error(' + JSON.stringify('Qolédé に同梱していない部品です: ' + name) + ');')"],
  ['app/formats/office/ooxml-lib.ts', 'bundled(src)'],
];

describe('コードを作る所', () => {
  test('bundled-code.ts の外では、許可の表にあるものだけ', () => {
    const used = new Set<number>(), left: string[] = [];
    for (const f of sources) {
      const r = rel(f);
      if (r === 'common/wasm/bundled-code.ts') continue;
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
      if (r === 'common/wasm/bundled-code.ts') continue;
      for (const l of code(f)) {
        if (!/\bbundled\(/.test(l)) continue;
        const hit = SOURCES.find(([af, s]) => af === r && l.includes(s));
        got.push(hit ? hit : [r, '表に無い: ' + l.trim().slice(0, 100)]);
      }
    }
    expect(got.slice().sort()).toEqual(SOURCES.slice().sort());
  });
  test('CSP の理由は bundled-code.ts に書いてあり、HTML の注釈から指している', () => {
    const b = fs.readFileSync('src/common/wasm/bundled-code.ts', 'utf8');
    for (const k of ["'wasm-unsafe-eval'", 'blob:', 'data:', "'unsafe-inline'"]) expect(b).toContain(k);
    expect(fs.readFileSync('src/html/00-head-changelog.html', 'utf8')).toContain('src/common/wasm/bundled-code.ts');
  });
  test('【追加 0.1016】CSP に unsafe-eval が無く、src (同梱の部品を除く) に eval・new Function が無い', () => {
    const csp = fs.readFileSync('src/html/00-head-changelog.html', 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)![1];
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("'wasm-unsafe-eval'");
    const hits = sources.filter(f => code(f).some(l => /new Function\(|\beval\)?\(/.test(l))).map(rel);
    expect(hits).toEqual([]);
  });
});

describe('部品', () => {
  afterEach(() => { vi.unstubAllGlobals(); delete (self as any).QdBundledResult; });
  test('【変更 0.1016】runBundledScript は blob: を importScripts で読み、置かれた値を返して片付ける', () => {
    const urls: string[] = [];
    vi.stubGlobal('importScripts', (u: string) => { urls.push(u); (self as any).QdBundledResult = 3; });
    expect(runBundledScript(bundled('self.QdBundledResult = 3;'))).toBe(3);
    expect(urls.length).toBe(1);
    expect(urls[0].startsWith('blob:')).toBe(true);
    expect('QdBundledResult' in self).toBe(false);
  });
  test('runBundledScript は値が置かれないと止まり、importScripts が無い所では使えない', () => {
    vi.stubGlobal('importScripts', () => {});
    expect(() => runBundledScript(bundled(''))).toThrow('値を置きませんでした');
    vi.unstubAllGlobals();
    expect(() => runBundledScript(bundled(''))).toThrow('クラシックな Worker');
  });
  // 【削除 0.1481】ezjww の接続部への付け足しの試験 (接続部が無くなった。付け足しは下の occt-import-js の試験で確かめる)
  test('【追加 0.1016】occt-import-js の接続部は new Function を使う所を置き換え、残りに eval・Function の呼び出しが無い', () => {
    const glue = zlib.gunzipSync(Buffer.from(fs.readFileSync('src/vendor/occt/occt-import-js.glue.gz.b64.txt', 'utf8').replace(/\s+/g, ''), 'base64')).toString('utf8');
    const out = occtScriptSource(glue);
    expect(out.endsWith('\n;self.QdBundledResult = occtimportjs;')).toBe(true);
    expect(out).not.toMatch(/newFunc\(Function|new Function|[^\w.$]Function\(|[^\w.$]eval\(/);
    expect(() => occtScriptSource('var occtimportjs = 1;')).toThrow('置き換え先');
  });
  test('data: URL の形は今までと同じ', () => {
    expect(bundledDataUrl(bundled('a b'))).toBe('data:text/javascript;charset=utf-8,a%20b');
    expect(bundledWasmUrl(bundled('QUJD'))).toBe('data:application/wasm;base64,QUJD');
  });
});
