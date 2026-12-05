// 【追加 0.997】名前の整理の道具 (tools/rename-lib.mjs) の試験。docs/naming.md・docs/renames.tsv
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { compareIdTokens, compareMovedModules, firstDiff, normalizeOutput, parseRenames, rewriteBareNames, rewriteImports, rewritePathStrings } from '../../tools/rename-lib.mjs';

const moves = new Map([
  ['src/app/52-geo-overlay.ts', 'src/app/formats/geo/geo-overlay.ts'],
  ['src/app/02-file-rec.ts', 'src/app/base/file-rec.ts'],
  ['src/cad-engine/14-shapefile.ts', 'src/cad-engine/shapefile.ts'],
]);
const files = new Set([...moves.keys(), 'src/app/00-prelude.ts', 'src/app/index.ts', 'src/occt/worker.ts', 'src/common/zip.ts']);
const exists = (p: string) => files.has(p);

describe('rewriteImports', () => {
  test('動かしたファイルを読む側の import を直す (拡張子を書かない形のまま)', () => {
    const src = "import { GeoOverlay } from './52-geo-overlay';   // 【追加 0.955】\nexport * from './02-file-rec';\n";
    expect(rewriteImports(src, 'src/app/19-toolbar.ts', 'src/app/19-toolbar.ts', moves, exists))
      .toBe("import { GeoOverlay } from './formats/geo/geo-overlay';   // 【追加 0.955】\nexport * from './base/file-rec';\n");
  });
  test('動かしたファイルの中の import も、新しい置き場から数え直す', () => {
    const src = "import { must } from './00-prelude';\nimport type { FileRec } from './02-file-rec';\nimport { ZipReader } from '../common/zip';\n";
    expect(rewriteImports(src, 'src/app/52-geo-overlay.ts', 'src/app/formats/geo/geo-overlay.ts', moves, exists))
      .toBe("import { must } from '../../00-prelude';\nimport type { FileRec } from '../../base/file-rec';\nimport { ZipReader } from '../../../common/zip';\n");
  });
  test('型の import()・?worker の後ろ・試験の深い道筋', () => {
    expect(rewriteImports("declare _shp?: import('./14-shapefile').ShpMeta;", 'src/cad-engine/00-model.ts', 'src/cad-engine/00-model.ts', moves, exists))
      .toBe("declare _shp?: import('./shapefile').ShpMeta;");
    expect(rewriteImports("import W from '../occt/worker.ts?worker&inline';", 'src/app/52-geo-overlay.ts', 'src/app/formats/geo/geo-overlay.ts', moves, exists))
      .toBe("import W from '../../../occt/worker.ts?worker&inline';");
    expect(rewriteImports("import { GeoOverlay } from '../../src/app/52-geo-overlay';", 'tests/unit/a.test.ts', 'tests/unit/a.test.ts', moves, exists))
      .toBe("import { GeoOverlay } from '../../src/app/formats/geo/geo-overlay';");
  });
  test('外の部品・見つからない道筋・動かしていないファイル同士は変えない', () => {
    const src = "import DOMPurify from 'dompurify';\nimport { x } from './no-such';\nimport { must } from './00-prelude';\n";
    expect(rewriteImports(src, 'src/app/index.ts', 'src/app/index.ts', moves, exists)).toBe(src);
  });
});

test('rewritePathStrings は直下からの道筋と src/ を除いた道筋を直し、似た名前は巻き込まない', () => {
  const src = "readFileSync('src/app/52-geo-overlay.ts')\n\"file\": \"app/02-file-rec.ts\",\n'src/app/52-geo-overlay-x.ts'\n// 52-geo-overlay と同じ形\n";
  expect(rewritePathStrings(src, moves)).toBe(
    "readFileSync('src/app/formats/geo/geo-overlay.ts')\n\"file\": \"app/base/file-rec.ts\",\n'src/app/52-geo-overlay-x.ts'\n// 52-geo-overlay と同じ形\n");
});

describe('normalizeOutput', () => {
  test('印の行・注釈の道筋・識別子・文字を置き換え、置き換えた数を返す', () => {
    const before = Buffer.from('// src/app/52-geo-overlay.ts\nvar valueText = 1; valueText2; obj.valueText;\n<!-- 平面直角座標 -->\n', 'utf8');
    const rows = parseRenames('0998\tfile\tsrc/app/52-geo-overlay.ts\tsrc/app/formats/geo/geo-overlay.ts\n0998\tid\tvalueText\tdataValueText\n0998\ttext\t平面直角座標\t平面直角座標系\n');
    const { buf, counts } = normalizeOutput(before, rows);
    expect(buf.toString('utf8')).toBe('// src/app/formats/geo/geo-overlay.ts\nvar dataValueText = 1; valueText2; obj.dataValueText;\n<!-- 平面直角座標系 -->\n');
    expect(counts).toEqual([1, 2, 1]);
  });
  test('firstDiff', () => {
    expect(firstDiff(Buffer.from('abc'), Buffer.from('abc'))).toBe(-1);
    expect(firstDiff(Buffer.from('abc'), Buffer.from('abd'))).toBe(2);
    expect(firstDiff(Buffer.from('ab'), Buffer.from('abc'))).toBe(2);
  });
});

test('parseRenames は注釈・空の行を飛ばし、形の崩れた行は何行目かを添えて止まる', () => {
  expect(parseRenames('# 注\n\n0998\tfile\ta\tb\t注\n')).toEqual([{ ver: '0998', kind: 'file', from: 'a', to: 'b', note: '注' }]);
  expect(() => parseRenames('# 注\n998\tfile\ta\tb\n')).toThrow('2 行目');
  expect(() => parseRenames('0998\trename\ta\tb\n')).toThrow('1 行目');
  expect(() => parseRenames('0998\tfile\ta\ta\n')).toThrow('1 行目');
});

test('docs/renames.tsv は読める (形が崩れていない)', () => {
  const f = path.resolve(__dirname, '../../docs/renames.tsv');
  expect(() => parseRenames(fs.readFileSync(f, 'utf8'))).not.toThrow();
});

test('src のソースに NUL などの制御文字をそのまま書かない (grep がバイナリとして扱い、名前の書き換えから漏れる)', () => {
  const root = path.resolve(__dirname, '../../src');
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
  const bad = walk(root).filter(f => /\.(ts|js|mjs)$/.test(f) && /[\x00-\x08\x0e-\x1f\x7f]/.test(fs.readFileSync(f, 'latin1')));
  expect(bad.map(f => path.relative(root, f))).toEqual([]);
});

test('【0.998】rewriteBareNames は注釈の中の名前を直し、履歴の行は残す。rewritePathStrings も注釈の履歴の行は残す', () => {
  const bare = new Map([['23-start', 'shell/start'], ['52-geo-overlay', 'formats/geo/geo-overlay']]);
  const src = '// 23-start が渡す\n// 0.443 までは 23-start にあった\nexpect(src(\'23-start.ts\'))\n// 52-geo-overlay-x と 152-geo-overlay は別\n';
  expect(rewriteBareNames(src, bare)).toEqual({ text: '// shell/start が渡す\n// 0.443 までは 23-start にあった\nexpect(src(\'shell/start.ts\'))\n// 52-geo-overlay-x と 152-geo-overlay は別\n', kept: 1 });
  expect(rewritePathStrings("// 0.546 までは app/02-file-rec.ts にあった\nconst f = 'src/app/02-file-rec.ts';", moves))
    .toBe("// 0.546 までは app/02-file-rec.ts にあった\nconst f = 'src/app/base/file-rec.ts';");
});

test('【0.1000】declare module の道筋も直す', () => {
  expect(rewriteImports("declare module './14-shapefile' {", 'src/cad-engine/00-model.ts', 'src/cad-engine/00-model.ts', moves, exists))
    .toBe("declare module './shapefile' {");
});

// 【追加 0.1002】識別子の段の比べ方 (同じ名前が 2 つあると Vite が片方に $1 を付ける)
describe('compareIdTokens', () => {
  const rows = parseRenames('1002\tid\tvalueText\tifcValueText\ta.ts\n1002\tid\tvalueText\tdataValueText\tb.ts\n');
  const B = (s: string) => Buffer.from(s, 'utf8');
  test('対応表どおりの名前の違いと $1 の付け直しだけなら同じ', () => {
    const r = compareIdTokens(B('function valueText(v){}\nfunction valueText$1(v){} valueText(1); valueText$1(2); /* 平面 */'),
      B('function ifcValueText(v){}\nfunction dataValueText(v){} ifcValueText(1); dataValueText(2); /* 平面 */'), rows);
    expect(r.ok).toBe(true);
    expect(r.pairs).toEqual([['valueText', 'ifcValueText', 2], ['valueText$1', 'dataValueText', 2]]);
  });
  test('対応表にない名前・単語でない所・1 対 1 でない対応は違うと見る', () => {
    expect(compareIdTokens(B('foo(1)'), B('bar(1)'), rows).ok).toBe(false);
    expect(compareIdTokens(B('valueText(1)'), B('ifcValueText(2)'), rows).ok).toBe(false);
    expect(compareIdTokens(B('valueText; valueText'), B('ifcValueText; dataValueText'), rows).ok).toBe(false);
    expect(compareIdTokens(B('a b'), B('a b c'), rows).ok).toBe(false);
  });
});

describe('compareIdTokens (短く書いた属性)', () => {
  test('{ open } が { open: openOfficeFile } になったのは同じと見る', () => {
    const rows = parseRenames('1003\tid\topen\topenOfficeFile\to.ts\n');
    const r = compareIdTokens(Buffer.from('function open(){}\nconst O = { open, x };'), Buffer.from('function openOfficeFile(){}\nconst O = { open: openOfficeFile, x };'), rows);
    expect(r.ok).toBe(true);
  });
});

// 【追加 0.1007】中身の移し替えの段の比べ方
describe('compareMovedModules', () => {
  const rows = parseRenames('1007\tmove\tsrc/a/x.ts\tsrc/b/y.ts\tY\n');
  const B = (s: string) => Buffer.from(s, 'utf8');
  const before = B('<html>\n// src/a/x.ts\nvar X = {};\nvar Y = { go() {} };\n// src/c/z.ts\nvar Z = 1;\n// src/d/w.ts\nvar W = 2;\n');
  test('移したものが置き場だけ違うなら同じ。並びの変わったモジュールを出す', () => {
    const now = B('<html>\n// src/d/w.ts\nvar W = 2;\n// src/b/y.ts\nvar Y = { go() {} };\n// src/a/x.ts\nvar X = {};\n// src/c/z.ts\nvar Z = 1;\n');
    const r = compareMovedModules(before, now, rows);
    expect(r.ok).toBe(true);
    expect(r.reordered).toEqual(['// src/d/w.ts']);
    expect(r.sideEffects).toEqual([]);
  });
  test('宣言の中身が変わったときは違うと見る。読み込みで動く文は目で確かめるに出す', () => {
    expect(compareMovedModules(before, B('<html>\n// src/a/x.ts\nvar X = {};\n// src/b/y.ts\nvar Y = { go() { 1; } };\n// src/c/z.ts\nvar Z = 1;\n// src/d/w.ts\nvar W = 2;\n'), rows).ok).toBe(false);
    expect(compareMovedModules(before, B('<html>\n// src/a/x.ts\nvar X = {};\n// src/b/y.ts\nvar Y = { go() {} };\n// src/c/z.ts\nvar Z = 9;\n// src/d/w.ts\nvar W = 2;\n'), rows).ok).toBe(false);
    const r = compareMovedModules(B('<html>\n// src/a/x.ts\nvar Y = 1;\n// src/d/w.ts\nvar W = 2;\n// src/c/z.ts\nvar Z = 1;\nstart();\n'),
      B('<html>\n// src/c/z.ts\nvar Z = 1;\nstart();\n// src/d/w.ts\nvar W = 2;\n// src/b/y.ts\nvar Y = 1;\n'), rows);
    expect(r.ok).toBe(true);
    expect(r.sideEffects).toEqual(['// src/c/z.ts']);
  });
  test('Worker の文字列の中も宣言ごとに比べる (0.1009)', () => {
    const w = (body: string) => 'var jsContent = ' + JSON.stringify('(function() {\n' + body + '})();\n') + ';\n';
    const a = B('<html>\n// src/a/x.ts\n' + w('\tvar A = 1;\n\tvar Y = 2;\n'));
    expect(compareMovedModules(a, B('<html>\n// src/a/x.ts\n' + w('\tvar Y = 2;\n\tvar A = 1;\n')), rows).ok).toBe(true);
    expect(compareMovedModules(a, B('<html>\n// src/a/x.ts\n' + w('\tvar Y = 3;\n\tvar A = 1;\n')), rows).ok).toBe(false);
  });
});
