// @vitest-environment happy-dom
// 【追加 0.1215】DWG のファイルの情報を属性の欄に出す (app/formats/cad/dwg-info) の書き方
import { describe, expect, test } from 'vitest';
import { DwgInfo, editText, julianText } from '../../src/app/formats/cad/dwg-info-view';

describe('0.1215 DWG のファイルの情報の行', () => {
  test('日時と編集時間の書き方', () => {
    expect(julianText(2460000.5, true)).toBe('2023-02-25 00:00');
    expect(julianText(0, true)).toBe('');
    expect(editText(1 / 24 + 5 / 1440)).toBe('1 時間 5 分');
    expect(editText(3 / 1440)).toBe('3 分');
  });
  test('図面のプロパティ・アプリ・単位を行にする。無いものは出さない', () => {
    const doc: any = {
      _dwgInfo: { app: 'AutoCAD', appVersion: '24.1', title: '平面図', lastSavedBy: '作者', created: 2460000.5, editDays: 0.5, custom: [['工事名', '〇〇']] },
      header: () => ({ variable: (k: string) => ({ $INSUNITS: 4 } as Record<string, unknown>)[k] }),
    };
    const html = DwgInfo.rows(doc);
    for (const s of ['保存したアプリ', 'AutoCAD 24.1', '表題', '平面図', '最終保存者', '工事名', '作成日時', '2023-02-25 00:00', '編集時間', '12 時間 0 分', '図面の単位', 'ミリメートル'])
      expect(html).toContain(s);
    expect(html).not.toContain('件名');
    expect(html).not.toContain('更新日時');
  });
  test('版にアプリの名前が入っていれば重ねない', () => {
    const doc: any = { _dwgInfo: { app: 'Teigha®', appVersion: 'Teigha(R) 4.3.2.0' }, header: () => ({}) };
    expect(DwgInfo.rows(doc)).toContain('保存したアプリ</span> Teigha(R) 4.3.2.0<');
  });
  test('R2000 はヘッダーの世界時の日時を使う', () => {
    const doc: any = { header: () => ({ $TDUCREATE: 2460000.5 }) };
    expect(DwgInfo.rows(doc)).toContain('作成日時');
  });
});
