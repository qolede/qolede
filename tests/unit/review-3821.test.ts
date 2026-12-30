// @vitest-environment happy-dom
// 56 回目のコード全体レビュー 0.3821 (速さ 7/10: 一太郎・Word・PowerPoint) の試験
// (happy-dom の DOMParser は接頭辞つきの属性の局所名を「w:val」と返すので、要素は setAttributeNS で組み立てる)
import { describe, it, expect } from 'vitest';
import { ooxmlAttr, ooxmlRelId } from '../../src/office-core/common/prelude';

const W = 'urn:w', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const doc = document.implementation.createDocument(W, 'w:document', null);
const el = (attrs: [string | null, string, string][]) => { const e = doc.createElementNS(W, 'w:x'); for (const [ns, q, v] of attrs) e.setAttributeNS(ns, q, v); return e; };

describe('R1 属性を局所名で引く (ooxmlAttr・ooxmlRelId)', () => {
  it('属性の無い要素・無い名前は null', () => {
    expect(ooxmlAttr(el([]), 'val')).toBe(null);
    expect(ooxmlRelId(el([]), 'id')).toBe(null);
    expect(ooxmlAttr(null, 'val')).toBe(null);
    expect(ooxmlAttr(el([[W, 'w:val', '1']]), 'w')).toBe(null);
  });
  it('接頭辞に関わらず局所名で、同じ名前が 2 つなら前のもの', () => {
    expect(ooxmlAttr(el([[W, 'w:val', '24']]), 'val')).toBe('24');
    expect(ooxmlAttr(el([[null, 'val', '0'], [W, 'w:val', '1']]), 'val')).toBe('0');
    expect(ooxmlAttr(el([[W, 'w:val', '1'], [null, 'val', '0']]), 'val')).toBe('1');
  });
  it('関係の名前空間の属性だけを見る', () => {
    const b = el([[null, 'embed', 'plain'], [R, 'r:embed', 'rId5'], [R, 'r:id', 'rId6']]);
    expect(ooxmlRelId(b, 'embed')).toBe('rId5');
    expect(ooxmlRelId(b)).toBe('rId6');
    expect(ooxmlAttr(b, 'embed')).toBe('plain');
  });
});
