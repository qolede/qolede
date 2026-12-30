// @vitest-environment happy-dom
// 【追加 0.694】0.653 のレビューの X18・X20・X33・X34・X35・X36・X44 と、0.680 のレビューの EUC 末尾文字。データの木・文字の表示。
// 入力はレビューの台本 (reports/review-0653-ui-openall-check.cjs・ui-highlight-check.cjs・data-copy-check.cjs・data-search-ime-check.cjs・
// text-encoding-sample-check.cjs・xml-parsererror-*.cjs・review-0680-euc-tail-detection-check.cjs) と同じ形。
import { afterEach, describe, expect, test } from 'vitest';
import { DataTree } from '../../src/app/formats/data/data-tree';
import { Xml } from '../../src/app/formats/data/data-read';
import { setXmlErrorNsForTest } from '../../src/common/text/xml-error';
import { DataRows } from '../../src/app/formats/data/data-rows';
import { DataShow } from '../../src/app/formats/data/data-show';
import { DataTreeState } from '../../src/app/formats/data/data-state';
import { TextView } from '../../src/app/formats/text/text-view';

const mount = () => { const host = document.createElement('div'); document.body.appendChild(host); return host; };
afterEach(() => { DataTree.dispose(); document.body.innerHTML = ''; });

describe('X18 すべて開くで、続きを出した行も開く', () => {
  test('1001 件目の枝も開く', () => {
    const p = DataTree.parse(JSON.stringify({ list: Array.from({ length: 1001 }, (_, i) => ({ id: i })) }), 'json');
    DataTree.show(mount(), p, 't.json');
    const list = p.top[0];
    DataTree.openAll();
    const box = (list.el as HTMLElement).querySelector('.dt-more') as HTMLElement | null;
    if (box) DataRows.moreOf(box);
    DataTree.closeAll();
    DataTree.openAll();
    const kids = DataTree.kids(list);
    expect(kids[1000].el && kids[1000].el.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('X20 小文字にして長さが変わる文字の後でも、当たった文字に印を付ける', () => {
  test('İxyx を x で探すと、2 つの x に印', () => {
    const h = document.createElement('div');
    const s = document.createElement('span'); s.textContent = 'İxyx'; h.appendChild(s);
    DataTreeState.q = 'x';
    DataRows.markHead(h);
    expect(Array.from(h.querySelectorAll('mark')).map(m => m.textContent)).toEqual(['x', 'x']);
    expect(h.textContent).toBe('İxyx');
    DataTreeState.q = '';
  });
});

describe('X33・X34 値のコピー', () => {
  const sel = (xml: string) => {
    const p = DataTree.parse(xml, 'xml');
    DataTree.show(mount(), p, 'a.xml');
    const root = p.top[p.top.length - 1];
    DataTreeState.sel = DataTree.kids(root)[0];
  };
  const clip = (impl: (t: string) => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: impl } });
  test('xml:space="preserve" の値は前後の空白も写す。ほかは今までどおり', async () => {
    let got = '';
    clip(async t => { got = t; });
    sel('<r><v xml:space="preserve">  alpha\n beta  </v></r>');
    await DataShow.copy('value');
    expect(got).toBe('  alpha\n beta  ');
    sel('<r><v>  alpha  </v></r>');
    await DataShow.copy('value');
    expect(got).toBe('alpha');
  });
  test('両方の道でコピーできなければ、できなかったと知らせる', async () => {
    clip(async () => { throw new Error('denied'); });
    (document as any).execCommand = () => false;
    sel('<r><v>x</v></r>');
    await DataShow.copy('value');
    expect(DataTreeState.host && DataTreeState.host.textContent).toContain('コピーできませんでした');
  });
});

describe('X35 変換中の Enter・Esc は検索に使わない', () => {
  test('isComposing の Enter で探さない', () => {
    const p = DataTree.parse('{"a":"needle"}', 'json');
    DataTree.show(mount(), p, 't.json');
    const find = DataTreeState.host && DataTreeState.host.querySelector('input') as HTMLInputElement;
    if (!find) throw new Error('検索欄が無い');
    find.value = 'needle';
    const ev = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, cancelable: true });
    find.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(DataTree.hits.length).toBe(0);
    find.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(DataTree.hits.length).toBe(1);
  });
});

describe('X36・EUC 末尾文字 文字コードの見分け', () => {
  test('XML 宣言の encoding を使う (先頭が ASCII だけの長い Shift_JIS)', () => {
    const head = new TextEncoder().encode('<?xml version="1.0" encoding="Shift_JIS"?><a>' + 'x'.repeat(4 * 1024 * 1024 + 10));
    const u8 = new Uint8Array(head.length + 4); u8.set(head); u8.set([0x93, 0xfa, 0x96, 0x7b], head.length);
    expect(TextView.detect(u8)).toBe('shift_jis');
  });
  test('改行の無い EUC-JP の末尾の字 (ば) で UTF-8 の書きかけと見ない', () => {
    const euc = new Uint8Array([0xa4, 0xb3, 0xa4, 0xec, 0xa4, 0xcf, 0xc6, 0xfc, 0xcb, 0xdc, 0xb8, 0xec, 0xa4, 0xce, 0xa5, 0xc6, 0xa5, 0xad, 0xa5, 0xb9, 0xa5, 0xc8, 0xa4, 0xc7, 0xa4, 0xb9, 0xa1, 0xa3, 0xa4, 0xb3, 0xa4, 0xc8, 0xa4, 0xd0]);
    expect(TextView.detect(euc)).toBe('euc-jp');
    expect(TextView.detect(new TextEncoder().encode('これは日本語のテキストです。ことば'))).toBe('utf-8');
  });
});

describe('X44 正しい XML の parsererror という名前の要素', () => {
  test('ブラウザーの名前空間でない parsererror は、読み取りの誤りにしない', () => {
    setXmlErrorNsForTest('http://www.w3.org/1999/xhtml');   // 【変更 0.1931】見分けは common/xml-error に移った
    const doc = new DOMParser().parseFromString('<root><parsererror>合法要素</parsererror></root>', 'application/xml');
    expect(Xml.errorOf(doc)).toBeNull();
    const bad = document.implementation.createDocument(null, 'root', null);
    const pe = bad.createElementNS('http://www.w3.org/1999/xhtml', 'parsererror');
    pe.textContent = 'error on line 1 at column 2: x';
    bad.documentElement.appendChild(pe);
    expect(Xml.errorOf(bad)).toBe('1 行 2 桁: x');
    setXmlErrorNsForTest(undefined);
  });
});
