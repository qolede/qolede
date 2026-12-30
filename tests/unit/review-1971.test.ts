// @vitest-environment happy-dom
// 【追加 0.1971】38 回目のコード全体レビュー: ツリーを木として読み上げる (R1)・設定の行の選ぶ欄の名前 (R3)・
//   表示用の切り詰め (RF1)・失敗の文の取り出し (RF2)
import { describe, expect, test } from 'vitest';
import { clipText } from '../../src/common/text/clip';
import { errorDetail } from '../../src/common/errors';
import { nameRowControls } from '../../src/common/text/html';
import { xmlErrorText } from '../../src/common/text/xml-error';
import { TreeView } from '../../src/app/shell/tree-view';

describe('RF1 表示用の切り詰め (common/text/clip)', () => {
  test('今までの写し (先頭の n 字 + …) と同じ', () => {
    const old = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);
    for (const s of ['', 'あ', 'abcdef', 'x'.repeat(40), 'x'.repeat(41), '測点 No.12+5.0 左岸の護岸工'.repeat(5)])
      for (const n of [0, 1, 5, 40, 200]) expect(clipText(s, n)).toBe(old(s, n));
    expect(clipText('abcdef', 3, ' …(全 6 文字)')).toBe('abc …(全 6 文字)');
  });
  test('サロゲート対を割らない (上の片割れを残さない)', () => {
    const s = 'あ'.repeat(39) + '😀' + 'い';   // 😀 が 40・41 字目
    const r = clipText(s, 40);
    expect(r).toBe('あ'.repeat(39) + '…');
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(r)).toBe(false);
    expect(clipText('😀😀', 3)).toBe('😀…');
  });
});

describe('RF2 失敗の文の取り出し (common/errors の errorDetail)', () => {
  test('今までの式と同じ', () => {
    const old = (e: any, n: number) => (e && e.message ? String(e.message).slice(0, n) : String(e));
    for (const e of [new Error('壊れています'), new Error('x'.repeat(300)), 'ただの文字', 42, null, undefined, { message: '' }])
      expect(errorDetail(e, 120)).toBe(old(e, 120));
    expect(errorDetail(null, 80, 'decode の失敗')).toBe('decode の失敗');
    expect(errorDetail(new Error('😀'.repeat(100)), 81)).toBe('😀'.repeat(40));
  });
  test('XML の誤りの文の切り詰めも今までどおり', () => {
    const doc = new DOMParser().parseFromString('<a><b></a>', 'application/xml');
    const t = xmlErrorText(doc.querySelector('parsererror'), 10);
    expect(t.length).toBeLessThanOrEqual(11);
    expect(t.endsWith('…')).toBe(true);
  });
});

describe('R3 設定の行の選ぶ欄に見出しの名前を付ける', () => {
  test('印刷の欄の形 (見出し + select)', () => {
    const d = document.createElement('div');
    d.innerHTML = '<div class="set-row"><div class="set-label">用紙</div><div class="set-value"><select data-pref="docPaper"><option>A4</option></select></div></div>' +
      '<div class="set-row"><div class="set-label">余白</div><div class="set-value"><label><input type="checkbox">ファイル名を入れる</label></div></div>' +
      '<div class="set-row"><div class="set-label">部</div><div class="set-value"><label><input type="checkbox">分ける</label><select id="p"><option>1</option></select></div></div>' +
      '<div class="set-row"><div class="set-label">範囲</div><div class="set-value"><select aria-label="もとの名前"></select></div></div>';
    nameRowControls(d);
    expect(d.querySelector('select[data-pref]')!.getAttribute('aria-label')).toBe('用紙');
    expect(d.querySelector('input[type=checkbox]')!.hasAttribute('aria-label')).toBe(false);   // <label> で包んだものはそのまま
    expect(d.querySelector('#p')!.getAttribute('aria-label')).toBe('部');
    expect(d.querySelector('select[aria-label="もとの名前"]')).not.toBeNull();
  });
});

describe('R1 ツリーを木として読み上げる', () => {
  test('role=tree・treeitem・aria-level・aria-selected・aria-activedescendant', () => {
    document.body.innerHTML = '<div id="file-tree" tabindex="0" style="height:400px"></div>';
    TreeView.build([{ id: 'root', text: '工事', icon: '📁', children: [{ id: 'a', text: 'a.pdf', icon: '📄' }, { id: 'b', text: 'b.dxf', icon: '📄' }] }] as any);
    const tree = document.getElementById('file-tree')!;
    expect(tree.getAttribute('role')).toBe('tree');
    expect(tree.getAttribute('aria-label')).toBeTruthy();
    const rows = [...tree.querySelectorAll('.tree-row')];
    expect(rows.length).toBe(3);
    expect(rows.every(r => r.getAttribute('role') === 'treeitem' && r.id)).toBe(true);
    expect(rows.map(r => r.getAttribute('aria-level'))).toEqual(['1', '2', '2']);
    expect(rows[0].getAttribute('aria-expanded')).toBe('true');
    expect(rows[0].querySelector('.tree-twisty')!.getAttribute('aria-hidden')).toBe('true');
    TreeView.select('b', false);
    TreeView._flushSelection();
    const b = tree.querySelector('[data-id="b"]')!;
    expect(b.getAttribute('aria-selected')).toBe('true');
    expect(tree.querySelector('[data-id="a"]')!.getAttribute('aria-selected')).toBe('false');
    expect(tree.getAttribute('aria-activedescendant')).toBe(b.id);
    TreeView.select('a', false);
    TreeView._flushSelection();
    expect(tree.getAttribute('aria-activedescendant')).toBe(tree.querySelector('[data-id="a"]')!.id);
  });
});
