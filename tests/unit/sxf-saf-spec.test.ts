// @vitest-environment happy-dom
// 【追加 0.14151】SAF と属性セットを附属書どおりに: $$ATRS$$ の文字の属性・デフォルト単位・属性グループの 2 階層・ターゲットだけの図形識別番号・表題欄属性
import { describe, expect, test } from 'vitest';
import { CadBlock, CadDocument, CadInsert, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { SxfAttrPick } from '../../src/cad-engine/sxf/attr-pick';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';

const P = () => EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25);
const text = (s: string) => new CadText(new Point2D(0, 0), 3.5, s, 0, 1, '', 0, 0, null, P());
// 名前の付いた作図グループに文字 1 つずつを置いた図面
function docOf(groups: Array<[string, string]>) {
  const blocks: Record<string, CadBlock> = {};
  for (const [n, t] of groups) blocks[n] = new CadBlock(n, new Point2D(0, 0), [text(t)]);
  return new CadDocument({}, {}, blocks, groups.map(([n]) => new CadInsert(n, new Point2D(0, 0), 1, 1, 0, P())), [], {});
}

describe('SAF と属性セット (附属書)', () => {
  test('$$ATRS$$ は文字そのものが属性値。単位を省くとデフォルト単位', () => {
    const doc = docOf([['$$ATRS$$7$$掘削$$ARE', '123.456']]);
    const g = SxfAttrPick.collect(doc)[0];
    expect(SxfSaf.describe(g, null)).toEqual(['図形識別番号 7 ・ 掘削: 123.456 m2 (ARE)']);
  });
  test('SAF の属性: 単位を省くとデフォルト単位、属性グループは外側の名前も出す', () => {
    const saf = SxfSaf.parse('<SxfAttributeXML version="3.1"><AttributeSet name="s" version="1" designedBy="x">1</AttributeSet><Figure id="1" name="f"><AttrSetRef id="1">' +
      '<AttrGroup name="測点"><AttrGroup name="左"><Attr name="高さ" type="LEN">1.5</Attr></AttrGroup></AttrGroup><Attr name="名" type="STR">a</Attr></AttrSetRef></Figure></SxfAttributeXML>');
    const g = SxfAttrPick.collect(docOf([['$$ATRF$$1', 'x']]))[0];
    expect(SxfSaf.describe(g, saf).slice(1)).toEqual(['［s］', '  測点 / 左 / 高さ: 1.5 m', '  名: a']);
  });
  test('ターゲット属性で指されるだけの図形識別番号は、SAF に無くてもよい', () => {
    const saf = SxfSaf.parse('<SxfAttributeXML version="3.1"><Figure id="100"><AttrSetRef id="1"><Attr name="ターゲット">101</Attr></AttrSetRef></Figure></SxfAttributeXML>');
    const targets = SxfSaf.targetsOf(docOf([['$$ATRF$$100', 'a'], ['$$ATRF$$101', 'b']]), saf);
    expect(targets).toEqual(['101']);
    expect(SxfSaf.matchText(['100', '101'], saf.figIds || [], targets)).toContain('すべて合います');
    expect(SxfSaf.matchText(['100', '102'], saf.figIds || [], targets)).toContain('SAF に無い図形識別番号: 102');
  });
  test('表題欄属性の付いた図面中の文字が表題欄の情報と違えば、文字を出す', () => {
    const doc = docOf([['$$ATRS$$1$$表題_工事名2$$STR', '第1工区'], ['$$ATRS$$2$$表題_工事名1$$STR', '道路工事'], ['$$ATRS$$3$$表題_図面名$$STR', '平面図'],
      ['$$ATRS$$4$$表題_図面総数$$STR', '50']]);
    const texts = SxfAttrPick.titleTexts(doc);
    expect([...texts]).toEqual(expect.arrayContaining([['工事名', '道路工事 第1工区'], ['図面名', '平面図'], ['図面総数', '50']]));
    expect(SxfSaf.titleRows([['工事名', '道路工事$$第1工区'], ['図面名', '一般図'], ['図面番号', '1 / 40']], texts)).toEqual([
      ['工事名', '道路工事 第1工区'], ['図面名', '平面図 (図面の文字。図面表題欄の情報は「一般図」)'], ['図面番号', '1 / 50 (図面の文字。図面表題欄の情報は「1 / 40」)']]);
    expect(SxfAttrPick.titleTexts(docOf([['$$ATRF$$1', 'x']])).size).toBe(0);
  });
});
