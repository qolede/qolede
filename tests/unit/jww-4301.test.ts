// 【追加 0.4301】拡張子 .jww で中身が DOS 版 JWC のファイルを開く (soul の jww-reader の実装メモ 6)
// 【追加 0.4301】Jw_cad が図面に書く設定の文字 (Printer_ など) は (0, −1000) に置かれたものだけを隠す (soul の jww-reader の罠 9 の確かめ)
import { describe, expect, test } from 'vitest';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadText } from '../../src/cad-engine/common/model';
import { makeJwc } from './jwc-make';
import { ascii, buf, header, newClass, text, w } from './jww-make';

describe('拡張子 .jww の中身が DOS 版 JWC', () => {
  test('JWC として読む (0.4300 までは「JWW ファイルではありません」)', async () => {
    const u8 = makeJwc({ lines: [[1, 2, 3, 4, 1, 1, 0]] });
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    await expect(JwwReader.parse(ab, 'a.jww')).rejects.toThrow();
    const doc = await JwcReader.parseJww(ab, 'a.jww');
    expect(doc.header().variable('$JWCPROFILE')).toBeDefined();
  });
  test('中身が JWW ならいつもどおり JwwReader', async () => {
    const doc = await JwcReader.parseJww(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('X')), ...w(0)]), 'b.jww');
    expect(doc.header().variable('$JWWVERSION')).toBe('600');
  });
});

describe('Jw_cad の設定の文字', () => {
  // 作者の PC の見本 162 件・ezjww の見本・cgts の見本 (計 295 件) で、設定の文字 966 個はすべて (0, −1000) の長さ 0 の文字だった
  // (Printer_Orientation・Printer_PaperSize・Printer_D2dBMP・Printer_BmpZENTAI・View_Direct2d・Draw_BmpTOUKA の 6 つ)。
  // 文字の形だけで隠すと、図面の本当の文字 (見本 Airport.jww の「Espesor = 6mm.」など) まで消すので、位置も見る今のままにする
  const parse = (items: Array<{ s: string; x: number; y: number }>) => {
    const bytes: number[] = [...header(), ...w(items.length), ...newClass('CDataMoji')];
    items.forEach((it, i) => { if (i > 0) bytes.push(...w(0x8001)); bytes.push(...text(ascii(it.s), { x: it.x, y: it.y, ex: it.x, ey: it.y })); });
    bytes.push(...w(0));
    return JwwReader.parse(buf(bytes), 'd.jww');
  };
  const texts = (doc: any): string[] => (doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities).filter((e: any) => e instanceof CadText).map((e: any) => e.text());
  test('(0, −1000) の設定の文字は隠し、ほかの位置の「名前 = 値」の文字は残す', async () => {
    const doc = await parse([{ s: 'Printer_Orientation = 2', x: 0, y: -1000 }, { s: 'View_Direct2d = 0', x: 0, y: -1000 }, { s: 'Draw_BmpTOUKA = 0', x: 10, y: 10 }, { s: 'Espesor = 6mm.', x: 20, y: 20 }]);
    expect(texts(doc).sort()).toEqual(['Draw_BmpTOUKA = 0', 'Espesor = 6mm.']);
  });
});
