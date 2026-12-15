// @vitest-environment happy-dom
// 【追加 0.4921】86 回目のコード全体レビュー (誤り・安定 2/2)
//   R1 大きな Markdown (MARKDOWN_AUTO_CHARS 字・MARKDOWN_AUTO_LINES 行を超える) は開いたときに整形せず文字のまま出し、「整形」を押したときだけ整形する
//      (0.4901 までは 5 MB まで自動で整形し、20 万行の箇条書きで 10.6 秒固まった)
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { MARKDOWN_AUTO_CHARS, MARKDOWN_AUTO_LINES, MARKDOWN_BYTES } from '../../src/common/limits';
import { TextView } from '../../src/app/formats/text/text-view';

vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: vi.fn(), Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));

const src = fs.readFileSync(path.resolve(__dirname, '../../src/app/formats/text/text-view.ts'), 'utf8');

describe('R1 大きな Markdown は自動では整形しない', () => {
  const saved = { render: TextView.render, active: TextView.active, isMd: TextView.isMd, mode: TextView.mode, shownMode: TextView.shownMode, mdForce: TextView.mdForce, save: TextView.save };
  afterEach(() => { Object.assign(TextView, saved); });
  test('自動で整形する上限は 100 万字・2 万行 (「整形」を押したときの上限 MARKDOWN_BYTES より小さい)', () => {
    expect(MARKDOWN_AUTO_CHARS).toBe(1_000_000);
    expect(MARKDOWN_AUTO_LINES).toBe(20_000);
    expect(MARKDOWN_AUTO_CHARS).toBeLessThan(MARKDOWN_BYTES);
  });
  test('上限を超えると文字のまま出す。ただし「整形」を押した (mdForce) ときは整形する', () => {
    const body = src.slice(src.indexOf('  async render() {'));
    expect(body).toMatch(/mode === 'md' && TextView\.isMd && !TextView\.mdForce && \(text\.length > MARKDOWN_AUTO_CHARS \|\| TextView\.lines > MARKDOWN_AUTO_LINES\)/);
    // ファイルを開くたびに押した印を消す
    expect(src).toMatch(/TextView\.isMd = \['md', 'markdown'\]\.includes\(ext\);[^\n]*\n\s*TextView\.mdForce = false;/);
  });
  test('文字のまま出しているときに「整形」を押すと、押した印を付けて描き直す', () => {
    const render = vi.fn();
    Object.assign(TextView, { render, save: () => {}, active: true, isMd: true, mode: 'md', shownMode: 'text', mdForce: false });
    TextView.setMode('md');
    expect(TextView.mdForce).toBe(true);
    expect(render).toHaveBeenCalledTimes(1);
  });
  test('もう整形して出しているときに押しても描き直さない', () => {
    const render = vi.fn();
    Object.assign(TextView, { render, save: () => {}, active: true, isMd: true, mode: 'md', shownMode: 'md', mdForce: false });
    TextView.setMode('md');
    expect(render).not.toHaveBeenCalled();
  });
  test('文字を選んでいた (mdMode が text) ときに押しても整形する (押した印を付けて、選んだ形も md に)', () => {
    const render = vi.fn();
    Object.assign(TextView, { render, save: () => {}, active: true, isMd: true, mode: 'text', shownMode: 'text', mdForce: false });
    TextView.setMode('md');
    expect(TextView.mdForce).toBe(true);
    expect(TextView.mode).toBe('md');
    expect(render).toHaveBeenCalledTimes(1);
  });
});
