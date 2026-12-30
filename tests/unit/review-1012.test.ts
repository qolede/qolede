// 【追加 0.1012】名前の整理 (0.997〜0.1011) の後のコード全体レビュー (11 回目) の試験。
// 名前の決まり (docs/naming.md) とソースが合っていること、DWG の節の種類の確かめ、使われていない部品が残っていないこと。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error  道具は .mjs (型の宣言が無い)
import { graph, ruleViolations } from '../../tools/deps-check.mjs';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';

const SRC = path.resolve(__dirname, '../../src');
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p, out); }
    else if (/\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(SRC).sort();
const rel = (p: string) => path.relative(SRC, p).split(path.sep).join('/');

describe('R1 base/ は画面の部品 (shell・delivery・formats) を読まない (docs/naming.md の 3)', () => {
  test('今のソースで、base/ から shell・delivery・formats への import が無い', () => {
    const g: Map<string, string[]> = graph();
    const bad: string[] = [];
    for (const [f, ts] of g) if (f.startsWith('app/base/')) for (const t of ts) if (/^app\/(shell|delivery|formats)\//.test(t)) bad.push(f + ' -> ' + t);
    expect(bad).toEqual([]);
  });
  test('deps-check の決まりが base/ の違反を見つける', () => {
    const g = new Map([['app/base/x.ts', ['app/shell/y.ts']], ['app/shell/y.ts', []]]);
    expect(ruleViolations(g).length).toBeGreaterThan(0);
  });
});

describe('R2 中継の export (別のファイルから読んだ名前を、そのまま export し直す) が無い (docs/naming.md の 9)', () => {
  test('export { … } で出す名前は、そのファイルで宣言したもの', () => {
    const bad: string[] = [];
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      const imported = new Set<string>();
      for (const m of t.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}\s*from/gm)) {
        for (const s of m[1].split(',')) { const n = s.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!.trim(); if (n) imported.add(n); }
      }
      for (const m of t.matchAll(/^export\s*\{([^}]*)\}\s*;?\s*$/gm)) {
        for (const s of m[1].split(',')) { const n = s.trim().split(/\s+as\s+/)[0].trim(); if (n && imported.has(n)) bad.push(rel(f) + ': ' + n); }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('R3 一般の言葉だけ・3 文字以下の名前を export しない (docs/naming.md の 9・10)', () => {
  // 形式の名前 (決まり 10 の例外)
  const FORMAT_NAMES = new Set(['Xml', 'Crs', 'Dbf', 'Prj', 'Jpx', 'Cfb', 'Dml', 'Jtd', 'Dm', 'Ifc', 'Shp']);
  // common/text/html の raw は、HTML として差し込む所の目印 (tests/unit/html-sinks.json の台帳が raw( で数える) なので残す
  const ALLOWED = new Set(['raw']);
  const GENERAL = new Set(['path', 'text', 'all', 'kids', 'kid', 'at', 'rid', 'num', 'h', 'open', 'sniff', 'compile', 'collect']);
  test('export する名前に、短すぎる・一般の言葉だけの名前が無い', () => {
    const bad: string[] = [];
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      for (const m of t.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|enum|type|interface)\s+([A-Za-z_$][\w$]*)/gm)) {
        const n = m[1];
        if (ALLOWED.has(n)) continue;
        if ((n.length <= 3 && !FORMAT_NAMES.has(n)) || GENERAL.has(n)) bad.push(rel(f) + ': ' + n);
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});

describe('R4 DWG 2010 以降も、システムの節の種類を確かめる (2004 と同じ)', () => {
  // 0x100 に、種類の違う節の頭 (種類・展開後の大きさ・圧縮後の大きさ) を置いた 0x200 バイト
  const buf = () => {
    const b = new ArrayBuffer(0x200), dv = new DataView(b);
    dv.setInt32(0x100, 0x12345678, true);   // 種類 (正しくは 0x41630E3B か 0x4163003B)
    dv.setInt32(0x104, 16, true);
    dv.setInt32(0x108, 4, true);
    return b;
  };
  test('2004: 種類が違えば形式の誤り', () => {
    expect(() => (new Dwg2004Parser(buf()) as any).readSystemSection(0x100, 0x41630E3B)).toThrow(/区画の種類/);   // 【変更 0.1301】文言を日本語に
  });
  test('2010: 種類が違えば形式の誤り (0.1011 までは確かめずに展開した)', () => {
    expect(() => (new Dwg2010Parser(buf()) as any).readSystemSection(0x100, 0x41630E3B)).toThrow(/区画の種類/);   // 【変更 0.1301】文言を日本語に
  });
});

describe('R5 使われていない宣言・import が無い (tsconfig の noUnusedLocals)', () => {
  test('tsconfig.json で noUnusedLocals を入れてある (型検査で見張る)', () => {
    const cfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../tsconfig.json'), 'utf8'));
    expect(cfg.compilerOptions.noUnusedLocals).toBe(true);
  });
  test('extractFolderAttributesHtml (どこからも呼ばない) が無い', () => {
    expect(fs.readFileSync(path.join(SRC, 'app/delivery/file-kinds.ts'), 'utf8')).not.toMatch(/export function extractFolderAttributesHtml/);
  });
});

describe('T1 ブラウザーを使う試験の台本は、どれも QD_BROWSER を見る (Edge の無い所でも走る)', () => {
  test('tests/regress の chromium.launch がすべて QD_BROWSER を見る', () => {
    const dir = path.resolve(__dirname, '../regress');
    const bad = fs.readdirSync(dir).filter(n => n.endsWith('.mjs')).filter(n => {
      const t = fs.readFileSync(path.join(dir, n), 'utf8');
      return /chromium\.launch\(/.test(t) && !/QD_BROWSER/.test(t);
    });
    expect(bad).toEqual([]);
  });
  test('表示の形のボタン (#text-mode-*) を locator で押していない (0.982 から操作盤の中で、見えないまま押せない)', () => {
    const dir = path.resolve(__dirname, '../regress');
    const bad = fs.readdirSync(dir).filter(n => n.endsWith('.mjs')).filter(n => /locator\('#text-mode-\w+'\)\.click/.test(fs.readFileSync(path.join(dir, n), 'utf8')));
    expect(bad).toEqual([]);
  });
});
