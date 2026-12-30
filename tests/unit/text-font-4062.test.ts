// 【追加 0.4062】DXF・DWG の TrueType の文字スタイル (Arial など) をその書体で、大文字の高さを文字の高さにして描く
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { ttfFamily } from '../../src/cad-engine/common/text-font';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const style = (name: string, file: string, xdata: string[] = []) => ['0', 'STYLE', '2', name, '70', '0', '40', '0', '41', '1', '3', file, '4', '', ...xdata];

describe('書体の名前から TrueType の書体名', () => {
  test('ファイル名・書体名から。SHX・日本語・知らないファイルは null', () => {
    expect(ttfFamily('ARIAL.TTF')).toBe('Arial');
    expect(ttfFamily('C:\\Windows\\Fonts\\timesbd.ttf')).toBe('Times New Roman');
    expect(ttfFamily('Arial')).toBe('Arial');
    expect(ttfFamily('Times New Roman', true)).toBe('Times New Roman');
    expect(ttfFamily('Times New Roman')).toBeNull();   // ファイル名としては知らない名前
    expect(ttfFamily('romans.shx')).toBeNull();
    expect(ttfFamily('txt')).toBeNull();   // 拡張子の無いファイル名は SHX
    expect(ttfFamily('Swis721 BT', true)).toBe('Swis721 BT');   // 書体名なら知らない名前も使う (無い PC では代わりの書体)
    expect(ttfFamily('msgothic.ttc')).toBeNull();
    expect(ttfFamily('MS Mincho')).toBeNull();
    expect(ttfFamily('ＭＳ 明朝')).toBeNull();
    expect(ttfFamily('meiryo.ttc')).toBeNull();
    expect(ttfFamily('unknownfont.ttf')).toBeNull();
    expect(ttfFamily('')).toBeNull();
  });
});

describe('DXF の STYLE の表から図面の _textFonts', () => {
  test('3 のファイル名・拡張データ ACAD の 1000 の書体名。SHX は入れない', async () => {
    const tables = sec('TABLES', ['0', 'TABLE', '2', 'STYLE',
      ...style('Arial', 'ARIAL.TTF'), ...style('Std', 'romans.shx'), ...style('T2', '', ['1001', 'ACAD', '1000', 'Times New Roman', '1071', '34']),
      ...style('JP', 'msmincho.ttc'), '0', 'ENDTAB']);
    const doc = await DxfReader.parse(ascii([...tables, ...sec('ENTITIES', ['0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'A', '7', 'Arial']), '0', 'EOF', ''].join('\n')), 'a.dxf');
    expect(doc._textFonts).toEqual({ ARIAL: 'Arial', T2: 'Times New Roman' });
  });
  test('TrueType の無い図面は _textFonts を付けない (今までどおり MS ゴシック)', async () => {
    const doc = await DxfReader.parse(ascii([...sec('ENTITIES', ['0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'A']), '0', 'EOF', ''].join('\n')), 'a.dxf');
    expect(doc._textFonts).toBeUndefined();
  });
});

describe('描く書体と大きさ', () => {
  test('書体なしは MS ゴシックで倍率 1、Arial は大文字の高さ 0.716 で割る', () => {
    expect(CadRenderer.cadFace(null)).toEqual({ css: "'MS Gothic', sans-serif", k: 1 });
    const a = CadRenderer.cadFace('Arial');
    expect(a.css).toBe("'Arial', 'MS Gothic', sans-serif");
    expect(a.k).toBeCloseTo(1 / 0.716, 6);
  });
});

describe('MTEXT の書体の書式', () => {
  test('\\f は書体名、\\F は SHX のファイル (拡張子を足して見分ける)', async () => {
    const { parseMtext } = await import('../../src/cad-engine/common/mtext');
    const f = (raw: string) => (parseMtext(raw)[0].items[0] as { st: { font: string } }).st.font;
    expect(f('{\\fArial|b0|i0;AB}')).toBe('Arial');
    expect(f('{\\Fromans;AB}')).toBe('romans.shx');
    expect(ttfFamily(f('{\\Fromans;AB}'), true)).toBeNull();
    expect(ttfFamily(f('{\\fArial|b1;AB}'), true)).toBe('Arial');
  });
});
