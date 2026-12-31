// 【追加 0.10001】Markdown の整形を rust/md (comrak 1.4.0 を rust/patches/comrak で手直し) に移したものが、0.9992 までの
// markdown-it 15.1.0 の整形 (tests/unit/ref/md-render-ts.ts に凍結) と同じ HTML を出すかを比べる。
// markdown-it と追加部品は比べるためだけに devDependencies に残した (配る HTML には入らない)。
//   1. リポジトリの中の .md (docs/changes など 1,000 件余り) は全部同じ
//   2. 文書らしい部品 (見出し・箇条書き・表・脚注・リンク・コメントなど) を乱して並べたもの (KERNELS_FUZZ 件、既定 2000、種 KERNELS_SEED)。
//      違ってよいのは下の「前と違う所」に当たるものだけで、0.5% を超えたら誤り (5,000 件で 3〜6 件ほど)
//   3. 記号を詰め込んだもの: 止まらない・消毒の前の HTML に <script> などが出ない
//   4. 長さの 2 乗かかる形で固まらない
// 前と違う所 (どれも普通の文書には出にくいもの。docs/changes/10001.md):
//   - 段落の中で <!-- の行のすぐ下に === や --- が続いた後の細かい形、字下げしたコードの後の下線
//   - 箇条書きの中の中身の無い脚注の定義 ("1. [^a]:")
//   - URL のすぐ後に &#x41; などの文字参照・"*http" が続くときの URL の切れ目
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { MdRender } from '../../src/app/formats/text/md-render';
import { OldMdRender } from './ref/md-render-ts';

const N = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 10001) | 0;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
// 脚注の id の文書ごとの番号は別に数えるので揃える
const norm = (s: string) => s.replace(/qdmd\d+/g, 'qdmd');
const oldHtml = (s: string) => norm(OldMdRender.render(s));
const newHtml = (s: string) => norm(MdRender.render(s));

beforeAll(async () => { await MdRender.ready(); });

describe('リポジトリの中の Markdown', () => {
  test('全部同じ', () => {
    const root = path.resolve(__dirname, '../..');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'target' || e.name.startsWith('.')) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (/\.(md|markdown)$/i.test(e.name)) files.push(p);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(100);
    const bad: string[] = [];
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      if (oldHtml(t) !== newHtml(t)) bad.push(path.relative(root, f));
    }
    expect(bad).toEqual([]);
  });
});

// 文書らしい部品 (.tmp ではなく試験の中で作る)
const W = ['工事', '施工計画書', 'の', 'は', 'を', 'に', 'です。', 'ます。', '（注）', '「重要」', '**重要**', '*強調*', '_強調_', '~~取消~~', '`code`', 'R7.12', '100mm', '#3', 'A&B', '1 < 2', '"引用"', "it's", '電子納品', 'CAD', 'abc', 'x_y_z', 'a*b', '[^1]', '[^注]', '^[本文中の脚注]', '<br>', '<!-- メモ -->', '\\*', '&amp;', '&copy;', ':',
  'https://www.mlit.go.jp/tec/', 'http://example.jp/a_b(c)', 'https://例え.jp/パス?q=1&r=2#h', 'https://x.jp/a。', '（https://x.jp/b）', 'mailto:info@example.jp', '<https://a.jp/>', '<user@example.jp>', '[国交省](https://www.mlit.go.jp/ "題")', '[相対](../DOC/a.pdf)', '[週報](週報_第12週.txt)', '[頁内](#見出し)', '![図1](img/fig1.png)', '![図 *2*](https://x.jp/a.png)', '[参照][r1]', '[r1]', 'www.example.jp', 'user@example.jp'];
const sent = () => { let s = ''; const k = 1 + Math.floor(rnd() * 14); for (let i = 0; i < k; i++) s += pick(W) + (rnd() < 0.3 ? ' ' : ''); return s; };
const BLOCKS = [
  () => '# ' + sent(), () => '## ' + sent(), () => '### ' + sent() + ' ###', () => sent() + '\n' + sent(), () => sent() + '  \n' + sent(),
  () => '- ' + sent() + '\n- ' + sent() + '\n  - ' + sent(), () => '1. ' + sent() + '\n2. ' + sent(), () => '3) ' + sent(),
  () => '- [ ] ' + sent() + '\n- [x] ' + sent(), () => '- ' + sent() + '\n\n- ' + sent(),
  () => '> ' + sent() + '\n> ' + sent(), () => '> - ' + sent(),
  () => '```\n' + sent() + '\n<tag>&\n```', () => '    ' + sent(),
  () => '| 項目 | 値 |\n|:--|--:|\n| ' + sent() + ' | ' + sent() + ' |\n| a | `b|c` |', () => '項目 | 値\n---|---\n' + sent() + ' | x',
  () => '---', () => '***', () => '<!-- ' + sent() + ' -->', () => '<div>\n' + sent() + '\n</div>', () => '<!--\n複数行\n-->',
  () => sent() + '\n===', () => '[r1]: https://r.example.jp/x "参照"', () => '[^1]: ' + sent(), () => '[^注]: ' + sent() + '\n\n    ' + sent(),
];

describe('文書らしい部品を乱して並べたもの', () => {
  test(`${N} 件で違いが 0.5% 以下`, () => {
    const diffs: string[] = [];
    for (let i = 0; i < N; i++) {
      const k = 1 + Math.floor(rnd() * 10), parts: string[] = [];
      if (rnd() < 0.1) parts.push('---\ntitle: 報告\ndate: 2026-12-19\n---');
      for (let j = 0; j < k; j++) parts.push(pick(BLOCKS)());
      const s = parts.join(rnd() < 0.85 ? '\n\n' : '\n');
      if (oldHtml(s) !== newHtml(s)) diffs.push(JSON.stringify(s).slice(0, 300));
    }
    if (diffs.length) console.log(`違い ${diffs.length} 件 / ${N}:\n` + diffs.slice(0, 5).join('\n'));
    expect(diffs.length).toBeLessThanOrEqual(Math.ceil(N / 200));
  });
});

describe('記号を詰め込んだもの', () => {
  const A = ['*', '_', '~', '~~', '`', '[', ']', '(', ')', '<', '>', '!', '#', '|', '-', '\\', '&', '"', "'", ':', '/', '^', '\n', '\n\n', ' ', '    ', '\t', 'a', 'あ', '1.', '- ', '> ', '```', '---', '===', '[^1]', '[^1]: x', '<!--', '-->', '<br>', '<script>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)', 'http://a.b/', 'https://例え.jp/', 'mailto:a@b.jp', 'data:text/html,x', 'data:image/png;base64,AA', '&#0;', '&#x110000;', '\u0000', '\uFEFF', '\r\n', '\uD800'];
  test('止まらず、危ない印を出さない', () => {
    for (let i = 0; i < 1500; i++) {
      let s = '';
      const k = 1 + Math.floor(rnd() * 60);
      for (let j = 0; j < k; j++) s += pick(A);
      const h = MdRender.render(s);
      expect(h).not.toMatch(/<(script|img|iframe|svg|style)\b|<div(?! class="md-table">)/i);
      expect(h).not.toMatch(/href="(javascript|data):/i);
      expect(h).not.toMatch(/<[^>]*\son[a-z]+=/i);
    }
  });
});

test('深い入れ子は markdown-it と同じく 100 段で打ち切る', () => {
  const cases = [
    '>'.repeat(99) + ' a\n\nb', '>'.repeat(100) + ' a', '>'.repeat(120) + ' a\n\nb',
    Array.from({ length: 120 }, (_, i) => ' '.repeat(i * 2) + '- a').join('\n'),
    '*'.repeat(300) + 'a' + '*'.repeat(300), '> - > - > 1. '.repeat(30) + 'a',
  ];
  for (const s of cases) expect(newHtml(s)).toBe(oldHtml(s));
});

describe('固まらない', () => {
  const cases: [string, string][] = [
    ['閉じない <!-- の並び', '<!-- a\n'.repeat(20000)],
    ['[a]( の並び', '[a]('.repeat(30000)],
    ['深い引用', '>'.repeat(5000) + ' a'],
    ['とても深い引用', '>'.repeat(200000) + ' a'],
    ['とても深い箇条書き', '- '.repeat(50000) + 'a'],
    ['深い強調', '*'.repeat(30000) + 'a' + '*'.repeat(30000)],
    ['深い角かっこ', '['.repeat(30000) + 'a' + ']'.repeat(30000)],
    ['深い箇条書き', Array.from({ length: 2000 }, (_, i) => ' '.repeat(i * 2) + '- a').join('\n')],
    ['* と _ の並び', '*a_'.repeat(30000)],
    ['~ の並び', '~~a~~~'.repeat(20000)],
    ['脚注の参照の並び', '[^1]'.repeat(20000) + '\n\n[^1]: x'],
    ['表の大きな行', '| a | b |\n|---|---|\n' + '| x |'.repeat(20000)],
    ['URL の並び', 'http://a.b/'.repeat(20000)],
    ['深い画像の入れ子 (代わりの文字)', '!['.repeat(16000) + '](x)'.repeat(16000)],
    ['空行の無いリンクの定義の並び', Array.from({ length: 30000 }, (_, i) => `[r${i}]: /u\n`).join('') + '\n[r1] [r29999]'],
  ];
  for (const [name, s] of cases) {
    test(name, async () => {
      await MdRender.ready();   // 前の場合で部品を捨てていても読み直す
      const t0 = performance.now();
      MdRender.render(s);
      expect(performance.now() - t0).toBeLessThan(5000);
    });
  }
});

test('続けて整形でき、脚注の id は文書ごとに変わる', () => {
  expect(MdRender.render('# a')).toBe('<h1>a</h1>\n');
  const a = MdRender.render('x[^1]\n\n[^1]: y'), b = MdRender.render('x[^1]\n\n[^1]: y');
  expect(/qdmd(\d+)/.exec(a)?.[1]).not.toBe(/qdmd(\d+)/.exec(b)?.[1]);
  expect(norm(a)).toBe(norm(b));
});
