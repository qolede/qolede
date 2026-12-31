// @vitest-environment happy-dom
// ボーリング交換用データ BED0400・0500 の DTD の欄の名前を読むか
import { expect, it } from 'vitest';
import { readBoring } from '../../src/app/formats/geotech/boring-draw';

const col = (tag: string, extra = '') => `<${tag}判定表><${tag}判定表_コード>1</${tag}判定表_コード><${tag}判定表_記号>K${tag.length}</${tag}判定表_記号></${tag}判定表>`
  + `<${tag}>${extra}<${tag}_下端深度>2.00</${tag}_下端深度><${tag}_${tag}>1</${tag}_${tag}></${tag}>`;
const xml = '<?xml version="1.0"?><ボーリング情報 DTD_version="4.00"><コア情報>'
  + col('熱水変質の程度区分') + col('ボーリングコアの形状区分') + col('破砕度', '<破砕度_上端深度>1.00</破砕度_上端深度>')
  + '</コア情報></ボーリング情報>';

it('熱水変質の程度・コアの形状・破砕度の欄', () => {
  const m = readBoring(xml)!;
  expect(m.rock.map(r => r.label)).toEqual(['変質', 'コア形状', '破砕度']);
  expect(m.rock[2].bands).toEqual([{ top: 1, bottom: 2, text: 'K3' }]);
});
