// @vitest-environment happy-dom
// 【追加 0.1151】12 回目のコード全体レビュー (0.1150 が対象) の直しの試験。採否は docs/changes/1151.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';
import { HeightGrid, diffStats, diffStatsCsv } from '../../src/app/formats/points/point-compare';
import { startEmscripten } from '../../src/common/bundled-code';
import { docxParagraphs, xlsxCells, xlsxSharedStrings } from '../../src/common/office-diff';

const ROOT = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('R1 点群の座標が原点から Float32 に収まらないほど離れた点', () => {
  test('読み取りで捨て、pos はすべて有限', async () => {
    const ps = await PointRead.read(new File(['0 0 0\n1e300 0 0\n1 2 3\n0 -1e300 5\n'], 'a.xyz'));
    expect(ps!.n).toBe(2);
    for (let i = 0; i < ps!.n * 3; i++) expect(Number.isFinite(ps!.pos[i])).toBe(true);
  });
  test('升に分ける所 (HeightGrid) は、有限でない座標でも止まる (0.1150 は終わらなかった)', () => {
    const g = new HeightGrid(new Float32Array([0, 0, 0, Infinity, 0, 0, 1, 1, 1]), 3, [0, 0, 0], 0.1);
    expect(g.sum.length).toBe(0);
    expect(g.zAt(0, 0)).toBeNaN();
    const ok = new HeightGrid(new Float32Array([0, 0, 1, 1, 1, 3]), 2, [0, 0, 0], 1);
    expect(ok.zAt(0.5, 0.5)).toBe(1);
  });
});

describe('R2 Emscripten の部品を起こせないときは失敗にする', () => {
  test('wasm を起こせなければ Promise が失敗する (0.1150 は決まらないまま)', async () => {
    // 接続部の代わり: instantiateWasm を呼び、done が呼ばれるまで決まらない Promise を返す
    const factory = (o: any) => new Promise((resolve) => { o.instantiateWasm({}, () => resolve('ok')); });
    await expect(startEmscripten(factory, new Uint8Array([0, 1, 2, 3]), {})).rejects.toBeTruthy();
  });
  test('起こせれば接続部の結果を返し、渡した設定もそのまま届く', async () => {
    const empty = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);   // 中身の無い wasm
    let seen: any = null;
    const factory = (o: any) => { seen = o; return new Promise((resolve) => { o.instantiateWasm({}, (i: WebAssembly.Instance) => resolve(i)); }); };
    const r = await startEmscripten(factory, empty, { noInitialRun: true });
    expect(r).toBeInstanceOf(WebAssembly.Instance);
    expect(seen.noInitialRun).toBe(true);
  });
  test('3 か所 (JPEG の予備・JPEG 2000 の縮め・JPEG XR) とも startEmscripten を使い、失敗を捨てる書き方が残っていない', () => {
    for (const f of ['src/app/formats/image/jpeg-fallback.ts', 'src/app/formats/image/jpx-reduce.ts', 'src/app/formats/image/jxl-jxr.ts']) {
      const s = read(f);
      expect(s).toContain('startEmscripten(');
      expect(s).not.toMatch(/instantiateWasm/);
    }
  });
});

describe('R3 点群の比べ合わせの CSV のファイル名', () => {
  test('= で始まる名前は Excel が式として動かさないように \' を付ける', () => {
    const st = diffStats(new Float32Array([0.01, -0.02]), 2, 0.05);
    expect(diffStatsCsv(st, 'm', '=HYPERLINK("x")')).toContain('比べた相手,"\'=HYPERLINK(""x"")"');
    expect(diffStatsCsv(st, 'm', '設計面.xml')).toContain('比べた相手,設計面.xml');
  });
});

describe('R4 Word・Excel の文字参照', () => {
  test('範囲の外の番号 (&#x110000;) で例外にならず、そのまま残す。大文字の &#X41; も戻す', () => {
    expect(docxParagraphs('<w:body><w:p><w:r><w:t>&#x110000;&#X41;&amp;</w:t></w:r></w:p></w:body>')).toEqual(['&#x110000;A&']);
    expect(xlsxSharedStrings('<sst><si><t>&#99999999;b</t></si></sst>')).toEqual(['&#99999999;b']);
  });
});

describe('R5 Excel のセルの番地 (r) を省いたシート', () => {
  test('前の行・前のセルの次として拾う (0.1150 は飛ばした)', () => {
    const m = xlsxCells('<sheetData><row><c t="inlineStr"><is><t>名前</t></is></c><c><v>1</v></c></row><row><c><v>2</v></c><c r="D2"><v>4</v></c><c><v>5</v></c></row><row r="10"><c><v>9</v></c></row></sheetData>', []);
    expect([...m.entries()]).toEqual([['A1', '名前'], ['B1', '1'], ['A2', '2'], ['D2', '4'], ['E2', '5'], ['A10', '9']]);
  });
  test('番地のあるシートは今までどおり', () => {
    const m = xlsxCells('<sheetData><row r="3"><c r="AA3"><v>7</v></c><c r="AB3"/></row></sheetData>', []);
    expect([...m.entries()]).toEqual([['AA3', '7']]);
  });
});

describe('D1 BUILD.md の見取り図', () => {
  test('src/app のファイルはすべて名前が出ている', () => {
    const b = read('BUILD.md');
    const miss: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.ts$/.test(e.name) && e.name !== 'index.ts' && !b.includes(e.name.replace(/\.ts$/, ''))) miss.push(path.relative(ROOT, p));
      }
    };
    walk(path.join(ROOT, 'src/app'));
    expect(miss).toEqual([]);
  });
});

describe('D2 同梱の部品の使用許諾の一覧', () => {
  test('@file-viewer/ppt・@file-viewer/doc が画面の一覧・ATTRIBUTION.md・ソースの入手先にある', () => {
    for (const k of ['@file-viewer/ppt', '@file-viewer/doc']) {
      expect(read('src/html/02-start-screen.html')).toContain(k);
      expect(read('ATTRIBUTION.md')).toContain(k);
      expect(read('src/html/30-licenses-end.html')).toContain(k);
    }
    const src = read('src/html/30-licenses-end.html');
    expect(src).toContain('IfcOpenShell 0.9.0');
    expect(src).toContain('@sunbox/occt-import-js 0.0.29');
    expect(read('src/html/02-start-screen.html')).toContain('Abseil (PDFium の中)');
  });
});

describe('T1 npm run fixtures がリポジトリの根に書かない', () => {
  test('zip-crypt-make.mjs は置き場を渡さなければ何も書かない', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-zc-'));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tests/fixtures/zip-crypt-make.mjs')], { cwd: tmp, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(fs.readdirSync(tmp)).toEqual([]);
    const out = path.join(tmp, 'out');
    expect(spawnSync(process.execPath, [path.join(ROOT, 'tests/fixtures/zip-crypt-make.mjs'), out], { cwd: tmp, encoding: 'utf8' }).status).toBe(0);
    expect(fs.readdirSync(out).sort()).toEqual(['aes256.zip', 'deflate64.zip', 'zipcrypto.zip']);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('T2 inflate の試験は台帳が無くても走る', () => {   // 【変更 0.1491】inflate は TypeScript になり、試験は inflate-raw.test.ts
  test('台帳を要るのは「壊れた入力」の 1 件だけ', () => {
    const s = read('tests/unit/inflate-raw.test.ts');
    expect(s).not.toContain("describe.skipIf(!ledger)");
    expect((s.match(/skipIf\(!ledger\)/g) || []).length).toBe(1);
  });
});
