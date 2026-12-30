// @vitest-environment happy-dom
// 【追加 0.846】画面に出す失敗の文の言い回し (src/common/errors.ts の failText・failReason) の試験。リファクタリングの R8 の第 3 段。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { FormatError, UserError, errorKind, errorWithKind, failReason, failText } from '../../src/common/errors';
import { OfficeError } from '../../src/office-core/common/prelude';

describe('種類', () => {
  test('クラスと、Worker から届く kind で見分ける', () => {
    expect(errorKind(new UserError('a'))).toBe('user');
    expect(errorKind(new OfficeError('a'))).toBe('user');
    expect(errorKind(new FormatError('a'))).toBe('format');
    expect(errorKind(new Error('a'))).toBe('internal');
    expect(errorKind(Object.assign(new Error('a'), { kind: 'format' }))).toBe('format');
    expect(errorKind('文字')).toBe('internal');
    expect(errorKind(null)).toBe('internal');
  });
  test('Worker の文と種類から作り直す', () => {
    expect(errorWithKind('a', 'user')).toBeInstanceOf(UserError);
    expect(errorWithKind('a', 'format')).toBeInstanceOf(FormatError);
    const e = errorWithKind('a', undefined);
    expect(errorKind(e)).toBe('internal');
    expect(e.message).toBe('a');
  });
});

describe('言い回し', () => {
  test('利用者向けは理由の文をそのまま。「できません」を含まなければ頭を付ける', () => {
    expect(failText('この文書', new OfficeError('ファイルが大きすぎるため表示できません (300 MB まで)。'))).toBe('ファイルが大きすぎるため表示できません (300 MB まで)。');
    expect(failText('この点群', new UserError('対応していない点群の形式です'))).toBe('この点群を表示できません。対応していない点群の形式です。');
    expect(failReason(new UserError('LAS に直してください'))).toBe('LAS に直してください。');
  });
  test('壊れたファイルは「壊れているか、形式が違うようです」', () => {
    expect(failText('この点群', new FormatError('PCD の圧縮が壊れています'))).toBe('この点群を表示できません。ファイルが壊れているか、形式が違うようです (PCD の圧縮が壊れています)。');
    expect(failReason(new FormatError('XML として読み取れません。'))).toBe('ファイルが壊れているか、形式が違うようです (XML として読み取れません)。');
  });
  test('内部の不具合は、利用者のせいにしない', () => {
    expect(failText('この図面', new Error('x is undefined'))).toBe('この図面を表示できません。ビューワの不具合かもしれません (x is undefined)。');
    expect(failText('この内容', new Error('a'), '印刷')).toBe('この内容を印刷できません。ビューワの不具合かもしれません (a)。');
    expect(failReason(new Error(''))).toBe('ビューワの不具合かもしれません。');
    expect(failReason('文字の理由')).toBe('ビューワの不具合かもしれません (文字の理由)。');
  });
});

describe('画面に出す所', () => {
  // 【0.846】直した所では、例外の文を直に画面の文に足さない (failText・failReason を通す)
  const SITES = ['app/formats/office/office-view.ts', 'app/shell/preview-strategies.ts', 'app/shell/layer-page-bars.ts', 'app/shell/print.ts', 'app/formats/geo/geo-map.ts', 'app/formats/landxml/landxml-draw.ts', 'app/formats/points/point-view.ts', 'app/formats/ifc/ifc-view.ts', 'app/shell/thumbnails.ts', 'app/delivery/zip-open.ts'];   // 【変更 0.848】N5 で 2 つ足した
  test('showToast・showUnsupported・知らせの文に e.message を直に足していない', () => {
    const bad: string[] = [];
    for (const f of SITES) fs.readFileSync('src/' + f, 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*\/\//.test(l)) return;
      if (/(showToast|showUnsupported|\.message\(host|\.message\(view|textContent\s*=|innerText\s*=|failHeld\(|toIcon\(|el\('div', 'ifc-msg')/.test(l) && /\b(e|err)\)?\.message|\(e as Error\)\.message/.test(l)) bad.push(f + ':' + (i + 1));
    });
    expect(bad).toEqual([]);
  });
});
