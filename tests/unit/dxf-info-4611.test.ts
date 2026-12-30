// @vitest-environment happy-dom
// 【追加 0.4611】DXF にも DWG と同じファイルの情報 (図面のプロパティ・作成日時・更新日時・編集時間・最終保存者・単位) を出す (作者の依頼)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { DwgInfo } from '../../src/app/formats/cad/dwg-info-view';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const HEADER = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1032', '9', '$TDCREATE', '40', '2460000.875', '9', '$TDUCREATE', '40', '2460000.5',
  '9', '$TDUPDATE', '40', '2460010.875', '9', '$TDUUPDATE', '40', '2460010.5', '9', '$TDINDWG', '40', '0.0625', '9', '$LASTSAVEDBY', '1', 'sato', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC'];
const ENTS = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1', '21', '1', '0', 'ENDSEC'];
const PROPS = ['0', 'SECTION', '2', 'OBJECTS', '0', 'XRECORD', '5', 'A1', '100', 'AcDbXrecord', '280', '1', '1', 'DWGPROPS COOKIE', '2', '平面図', '3', '\\U+4EF6名', '4', '作者',
  '6', '', '7', 'key', '8', '保存した人', '9', '3', '300', '工事名=〇〇工事', '301', '=', '302', '空=', '40', '0.5', '41', '2460100.25', '42', '2460200.75', '0', 'ENDSEC'];
const parse = async (secs: string[]) => await DxfReader.parse(enc([...secs, '0', 'EOF', ''].join('\n')), 'a.dxf') as any;

describe('0.4611 DXF のファイルの情報', () => {
  test('ヘッダーだけ: 作成・更新日時 (世界時の変数)・編集時間・最終保存者・単位', async () => {
    const doc = await parse([...HEADER, ...ENTS]);
    expect(doc._dwgInfo).toEqual({ lastSavedBy: 'sato', editDays: 0.0625 });
    const html = DwgInfo.rows(doc);
    for (const s of ['作成日時', '更新日時', '編集時間', '1 時間 30 分', '最終保存者', 'sato', '図面の単位', 'ミリメートル']) expect(html).toContain(s);
  });
  test('DWGPROPS の XRECORD: 表題・件名・カスタムと、その日時・編集時間を先に使う', async () => {
    const doc = await parse([...HEADER, ...ENTS, ...PROPS]);
    const i = doc._dwgInfo;
    expect(i.title).toBe('平面図');
    expect(i.subject).toBe('件名');
    expect(i.author).toBe('作者');
    expect(i.comments).toBeUndefined();
    expect(i.lastSavedBy).toBe('保存した人');
    expect(i.revision).toBe('3');
    expect(i.custom).toEqual([['工事名', '〇〇工事']]);
    expect(i.editDays).toBe(0.5);
    expect(i.created).toBe(2460100.25);
    expect(i.updated).toBe(2460200.75);
    const html = DwgInfo.rows(doc);
    for (const s of ['表題', '平面図', '工事名', '12 時間 0 分', '2023-06-04 18:00']) expect(html).toContain(s);
  });
  test('何も無い DXF は情報なし (行も出さない)', async () => {
    const doc = await parse(ENTS);
    expect(doc._dwgInfo).toBeUndefined();
    expect(DwgInfo.rows(doc)).toBe('');
  });
});
