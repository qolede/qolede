// 【追加 0.13431】本文の機種依存文字を拾う (common/dep-chars)
import { expect, test } from 'vitest';
import { codeLabel, depClass, depScanSteps, depTotals } from '../../src/common/text/dep-chars';
import { findExact } from '../../src/common/delivery/fulltext';

function scan(text: string, o = { latin: false, radicals: true }) {
  const it = depScanSteps(text, o);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

test('囲み文字・単位の組文字・機種ごとの漢字・サロゲートの組を拾い、位置と何番目かを返す', () => {
  const t = 'A① ㈱と㎡、髙橋の𠮷①';
  const r = scan(t);
  expect(r.hits.map(h => [h.ch, t.slice(h.start, h.start + h.len), h.n])).toEqual([['①', '①', 0], ['㈱', '㈱', 0], ['㎡', '㎡', 0], ['髙', '髙', 0], ['𠮷', '𠮷', 0], ['①', '①', 1]]);
  expect(r.counts.get('①')).toBe(2);
});

test('JIS の字・ASCII・半角カナ・見えない字は拾わない', () => {
  expect(scan('漢字ｶﾅabc～−―　\u00A0\u00AD\u200B\uFEFF\uF0B7\uFE0F±×÷≒∫').hits).toEqual([]);
});

test('欧文の字と記号は頼まれたときだけ。№・℡・∑ は機種依存文字として拾う', () => {
  expect(scan('é–•²').hits).toEqual([]);
  expect(scan('é–•²', { latin: true, radicals: true }).hits.map(h => h.ch)).toEqual(['é', '–', '•', '²']);
  for (const ch of ['№', '℡', '∑', 'Ⅱ']) expect(depClass(ch.codePointAt(0)!)).toBe('main');
});

test('PDF で取り出される部首の字は数えない指定ができる', () => {
  expect(scan('\u2F2F事', { latin: false, radicals: false }).hits).toEqual([]);
  expect(scan('\u2F2F事').hits.length).toBe(1);
});

test('同じ字は場所を 50 件まで覚え、数は全部数える。長い本文は途中で手を離せる', () => {
  const r = scan('①'.repeat(200000));
  expect(r.hits.length).toBe(50);
  expect(r.counts.get('①')).toBe(200000);
  expect(depScanSteps('a'.repeat(200000), { latin: false, radicals: true }).next().done).toBe(false);
});

test('字の番号・数のまとめ・そのままの形で探す', () => {
  expect(codeLabel('①')).toBe('U+2460');
  expect(codeLabel('𠮷')).toBe('U+20BB7');
  expect(depTotals(new Map([['㎡', 1], ['①', 3], ['髙', 2]]), 2)).toBe('① 3、髙 2 ほか 1 種類');
  expect(findExact('1①1①', '①')).toEqual([[1, 1], [3, 1]]);
});
