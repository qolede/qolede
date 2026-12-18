// @vitest-environment happy-dom
// 【追加 0.9031】EPUB の XML を rust/kernels (epub.rs) で読む。前の読み取り (DOMParser だけ。tests/unit/ref/epub-read-ts.ts) と同じ結果か。
// Chrome の DOMParser との細かい突き合わせ (壊した XML 2 万個) は tests/regress/epub-wasm-compare.mjs
import { describe, expect, test } from 'vitest';
import { EpubBook } from '../../src/app/formats/ebook/epub-read';
import { kernelEpubText, kernelXmlTree } from '../../src/app/formats/ebook/epub-xml';
import { EpubBook as RefBook } from './ref/epub-read-ts';
// @ts-expect-error 試験用の .mjs (型なし)
import { drm, epub2, fixed, obfuscatedFont, vertical } from '../fixtures/epub-make.mjs';

const snap = async (B: typeof EpubBook | typeof RefBook, bytes: Uint8Array) => {
  try {
    const b = await B.open(new Blob([bytes as BlobPart]));
    const cover = await b.cover();
    return { pkg: { ...b.pkg, items: Array.from(b.pkg.items.entries()), byPath: Array.from(b.pkg.byPath.entries()) }, toc: b.toc, notes: b.notes, ob: Array.from(b.obfuscated), texts: await b.texts(1e7), cover: cover ? [cover.type, cover.size] : null };
  } catch (e) { return 'ERR ' + (e as Error).constructor.name + ' ' + (e as Error).message; }
};

describe('前の読み取りと同じ', () => {
  for (const [name, make] of Object.entries({ vertical, epub2, fixed, drm, obfuscatedFont }) as [string, () => Uint8Array][]) {
    test(name, async () => {
      const b = make();
      expect(await snap(EpubBook, b)).toEqual(await snap(RefBook, b));
    });
  }
});

describe('部品の木', () => {
  test('名前・名前空間・属性・文字', () => {
    const d = kernelXmlTree('<?xml version="1.0"?><p:a xmlns:p="u" xmlns:e="http://www.idpf.org/2007/ops" e:type="toc" x="1&amp;2"><b>t<![CDATA[<c>]]><!-- 注 -->u</b><b/></p:a>')!;
    const a = d.documentElement;
    expect([a.nodeName, a.localName, a.namespaceURI]).toEqual(['p:a', 'a', 'u']);
    expect(a.attributes.map(x => x.name)).toEqual(['xmlns:p', 'xmlns:e', 'e:type', 'x']);   // 名前空間の宣言が先 (Chrome と同じ)
    expect(a.getAttributeNS('http://www.idpf.org/2007/ops', 'type')).toBe('toc');
    expect(a.getAttribute('x')).toBe('1&2');
    expect(a.getAttribute('y')).toBeNull();
    expect(a.children.length).toBe(2);
    expect(a.textContent).toBe('t<c>u');
    expect(d.getElementsByTagName('*').map(e => e.localName)).toEqual(['a', 'b', 'b']);
    expect(a.getElementsByTagName('*').length).toBe(2);
  });
  test('改行の正規化と属性の空白', () => {
    const a = kernelXmlTree('<a b="x\ty\r\nz&#10;w">1\r\n2\r3</a>')!.documentElement;
    expect(a.getAttribute('b')).toBe('x y z\nw');
    expect(a.textContent).toBe('1\n2\n3');
  });
  test.each([
    ['名前の実体参照', '<a>&nbsp;</a>'], ['DOCTYPE の内部サブセット', '<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>'], ['閉じていない', '<a><b></a>'],
    ['宣言の無い接頭辞', '<p:a/>'], ['同じ属性', '<a b="1" b="2"/>'], ['BOM', '\uFEFF<a/>'], ['制御文字', '<a>\u0001</a>'], ['XML 1.1', '<?xml version="1.1"?><a/>'],
    ['ASCII 以外の名前', '<日本/>'], ['根の後の文字', '<a/>x'], [']]>', '<a>]]></a>']
  ])('読まない (前の道に任せる): %s', (_n, src) => {
    expect(kernelXmlTree(src)).toBeNull();
    expect(kernelEpubText(src)).toBeNull();
  });
});

describe('本文で探す文字', () => {
  test('ルビの読み・スクリプトを除き、段落の終わりに改行', () => {
    const t = kernelEpubText('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>題</title></head><body><p>親<ruby>試験<rt>しけん</rt><rp>(</rp></ruby>文</p><script>s</script><style>y</style><div>d<li>l</li></div><br/>終</body></html>');
    expect(t).toBe('親試験文\n' + 'dl\n\n' + '\n終');
  });
  test('body が無ければ空', () => {
    expect(kernelEpubText('<html><p>x</p></html>')).toBe('');
  });
});
