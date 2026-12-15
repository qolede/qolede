// @vitest-environment happy-dom
// 【追加 0.4781】81 回目のコード全体レビュー (誤り・安定 1/2) の試験。
// R1 Word・Excel の縮小画像で表示用ライブラリが断ったら (英語の RangeError など)、開いたときと同じく内蔵の読み取りで作る
import { describe, expect, test } from 'vitest';
import { OfficeThumb } from '../../src/app/shell/thumbnails';

describe('R1 ライブラリで作れなかったときに内蔵の読み取りで作り直すか (OfficeThumb.builtinAfter)', () => {
  const rangeErr = new RangeError('Columns must be ordered, disjoint, and inside the logical page');
  test('Word・Excel でライブラリが断った: 作り直す (0.4761 まではアイコン)', () => {
    expect(OfficeThumb.builtinAfter('docx', rangeErr)).toBe(true);
    expect(OfficeThumb.builtinAfter('xlsx', new TypeError('x is undefined'))).toBe(true);
  });
  test('PowerPoint は内蔵の読み取りが無いので作り直さない', () => {
    expect(OfficeThumb.builtinAfter('pptx', rangeErr)).toBe(false);
    expect(OfficeThumb.builtinAfter('pptx', new Error('表示用ライブラリが見つかりません'))).toBe(false);
  });
  test('時間切れ・前の文書が残っている (縮小画像の側で打ち切った) は作り直さない', () => {
    expect(OfficeThumb.builtinAfter('docx', OfficeThumb.ownError('縮小画像の作成が 30 秒以内に終わりませんでした。'))).toBe(false);
    expect(OfficeThumb.isOwnError(OfficeThumb.ownError('a'))).toBe(true);
    expect(OfficeThumb.isOwnError(new Error('a'))).toBe(false);
    expect(OfficeThumb.isOwnError(null)).toBe(false);
  });
  test('大きさの上限 (大きな表) は作り直さない。ライブラリが無いときは今までどおり作り直す', () => {
    const lim = Object.assign(new Error('resource limit exceeded: cells'), { name: 'OoxmlResourceLimitError' });
    expect(OfficeThumb.builtinAfter('xlsx', lim)).toBe(false);
    expect(OfficeThumb.builtinAfter('docx', new Error('表示用ライブラリが見つかりません'))).toBe(true);
  });
});
