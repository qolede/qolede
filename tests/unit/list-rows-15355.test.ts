// @vitest-environment happy-dom
// 【追加 0.15355】速さと安定のレビュー 3 巡目の 5 セット目。閉じた一覧の行を残さないこと (残すと、次に開くときに前の行の並びも計算する)
import { expect, test } from 'vitest';
import { AuthList } from '../../src/app/delivery/auth-list';
import { ReadLogView } from '../../src/app/shell/read-log-view';
import { sameBuffer } from '../../src/app/delivery/delivery-compare';

test('信憑性確認の一覧: 閉じたら行を片付け、調べ終えた結果は残す', () => {
  document.body.innerHTML = '<button id="b"></button><dialog id="overlay-auth" style="display:flex"><table><tbody id="auth-tbody"><tr><td>1</td></tr></tbody></table></dialog>';
  AuthList.el = document.getElementById('overlay-auth');
  AuthList.trs = [document.querySelector('tr')!];
  const rows = AuthList.rows = [{ idx: 0 } as any], run = AuthList.running;
  AuthList.hide();
  expect(document.querySelectorAll('#auth-tbody tr').length).toBe(0);
  expect(AuthList.trs).toEqual([]);
  expect(AuthList.rows).toBe(rows);
  expect(AuthList.running).toBe(run + 1);
  AuthList.updateRow(0);   // 閉じた後に届いた結果で落ちない
  AuthList.rows = [];
});

test('読み取り結果の窓: 閉じたら行を片付け、開き直すと作り直す', () => {
  document.body.innerHTML = '';
  ReadLogView.el = null as any;
  ReadLogView.show();
  const tb = document.getElementById('readlog-tbody')!;
  tb.append(document.createElement('tr'));
  ReadLogView.hide();
  expect(tb.children.length).toBe(0);
  expect(() => ReadLogView.show()).not.toThrow();
  ReadLogView.hide();
});

test('納品の比べ合わせ: 4 バイトずつ比べても、どの位置の違いも見つける', () => {
  for (const n of [0, 1, 3, 4, 5, 8, 11, 64]) {
    const a = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255);
    expect(sameBuffer(a.buffer, a.slice().buffer)).toBe(true);
    for (let i = 0; i < n; i++) { const b = a.slice(); b[i] ^= 128; expect(sameBuffer(a.buffer, b.buffer)).toBe(false); }
    expect(sameBuffer(a.buffer, new Uint8Array(n + 1).buffer)).toBe(false);
  }
});
