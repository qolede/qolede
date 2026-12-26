// @vitest-environment happy-dom
// 【追加 0.3391】HTML をページの形で安全に見る (formats/text/html-page)。画面 (影の木・消毒・画像・CSS・リンク) は
// Chrome の煙試験 tests/regress/html-page-smoke.mjs で確かめる
import { describe, expect, test } from 'vitest';
import { HtmlBook, unframe, HTML_EXTS } from '../../src/app/formats/text/html-page';
import { legacyToStyle } from '../../src/app/formats/text/legacy-style';
import { detectTextEncoding, htmlMetaEncoding } from '../../src/common/text-encoding';
import { HIDDEN_EXTENSIONS } from '../../src/app/base/app-state';
import { FileTypeConfig, getFileCategory } from '../../src/app/delivery/file-kinds';

const sjis = (pre: string, bytes: number[], post = '') => new Uint8Array([...new TextEncoder().encode(pre), ...bytes, ...new TextEncoder().encode(post)]);

describe('ツリーと種類', () => {
  test('.html・.htm は隠さず、文字の種類 (TextView) で開く', () => {
    expect(HIDDEN_EXTENSIONS).not.toContain('html');
    expect(HIDDEN_EXTENSIONS).not.toContain('htm');
    for (const e of HTML_EXTS) { expect(FileTypeConfig.text.exts).toContain(e); expect(getFileCategory(e)).toBe('text'); }
    // DTD・XSL などは今までどおり隠す
    expect(HIDDEN_EXTENSIONS).toEqual(expect.arrayContaining(['dtd', 'xsl', 'xslt', 'xsd', 'ini', 'db']));
  });
});

describe('HTML の meta charset', () => {
  test('2 つの書き方', () => {
    expect(htmlMetaEncoding(new TextEncoder().encode('<html><head><meta charset="Shift_JIS"></head>'))).toBe('shift_jis');
    expect(htmlMetaEncoding(new TextEncoder().encode('<HTML><HEAD><META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=x-sjis">'))).toBe('shift_jis');
    expect(htmlMetaEncoding(new TextEncoder().encode('<!DOCTYPE html><meta charset=euc-jp>'))).toBe('euc-jp');
  });
  test('HTML でない・UTF-16 の名前・知らない名前は使わない', () => {
    expect(htmlMetaEncoding(new TextEncoder().encode('a,b\ncharset=shift_jis'))).toBeNull();
    expect(htmlMetaEncoding(new TextEncoder().encode('<html><meta charset="utf-16">'))).toBeNull();
    expect(htmlMetaEncoding(new TextEncoder().encode('<html><meta charset="no-such-code">'))).toBeNull();
  });
  test('推し量りより先に見る (ASCII の多い Shift_JIS の短いページ)', () => {
    const u8 = sjis('<html><head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"></head><body>', [0x93, 0xfa], '</body></html>');
    const g = detectTextEncoding(u8);
    expect(g.enc).toBe('shift_jis');
    expect(g.why).toBe('HTML の meta charset');
  });
});

describe('フレームのページ', () => {
  test('フレームの中のページへのリンクの一覧にする', () => {
    const t = unframe('<html><head><title>t</title></head><frameset cols="20%,*"><frame src="menu.htm" name="menu"><frame src="main.htm" title="本文"><noframes><body>古いブラウザー</body></noframes></frameset></html>');
    expect(t).not.toMatch(/<frameset|<frame\b|<noframes/i);
    expect(t).toContain('<a href="menu.htm">menu</a>');
    expect(t).toContain('<a href="main.htm">本文</a>');
    const d = new DOMParser().parseFromString(t, 'text/html');
    expect(d.body.querySelectorAll('a').length).toBe(2);
    expect(d.body.textContent).toContain('古いブラウザー');
  });
  test('フレームの無いページはそのまま。src の中の文字は逃がす', () => {
    expect(unframe('<p>a</p>')).toBe('<p>a</p>');
    const t = unframe('<frameset><frame src=\'x"><b>.htm\'><frame src="a&amp;b.htm"></frameset>');
    expect(t).not.toContain('<b>');
    expect(t).toContain('<a href="x&quot;&gt;&lt;b&gt;.htm">');
    expect(t).toContain('<a href="a&amp;b.htm">a&amp;b.htm</a>');
  });
});

describe('古い書き方の見た目の属性', () => {
  test('bgcolor・text・font・表の border・cellpadding・a name', () => {
    const d = new DOMParser().parseFromString('<body bgcolor="#ffffcc" text="navy"><table border="1" cellpadding="4" cellspacing="0"><tr><td bgcolor="red">x</td></tr></table>' +
      '<font color="#ff0000" size="+1" face="ＭＳ ゴシック">赤</font><a name="sec1"></a><font color="url(x)">y</font></body>', 'text/html');
    legacyToStyle(d.body);
    expect(d.body.getAttribute('style')).toContain('background-color:#ffffcc');
    expect(d.body.getAttribute('style')).toContain('color:navy');
    const td = d.body.querySelector('td') as Element;
    expect(td.getAttribute('style')).toContain('background-color:red');
    expect(td.getAttribute('style')).toContain('border:1px inset #999');
    expect(td.getAttribute('style')).toContain('padding:4px');
    expect((d.body.querySelector('table') as Element).getAttribute('style')).toContain('border-spacing:0px');
    expect(d.body.querySelector('font')).toBeNull();
    const sp = d.body.querySelectorAll('span');
    expect(sp[0].getAttribute('style')).toContain('color:#ff0000');
    expect(sp[0].getAttribute('style')).toContain('font-size:large');
    expect(sp[0].getAttribute('style')).toContain('font-family:"ＭＳ ゴシック"');
    expect(sp[0].textContent).toBe('赤');
    expect(sp[1].getAttribute('style')).toBeNull();   // 色の形でない値は使わない
    expect((d.body.querySelector('a') as Element).id).toBe('sec1');
  });
});

describe('HtmlBook', () => {
  test('本文は UTF-8 にして渡し、XML の宣言の encoding は外す', async () => {
    const b = new HtmlBook('REPORT/A.HTM', '<?xml version="1.0" encoding="Shift_JIS"?><html><body>日本</body></html>');
    const s = new TextDecoder().decode(await b.bytes('report/a.htm'));
    expect(s).toBe('<html><body>日本</body></html>');
    expect(b.entryName('report/a.htm')).toBe('REPORT/A.HTM');
    expect(b.spineIndexOf('REPORT/a.htm')).toBe(0);
    expect(b.spineIndexOf('REPORT/B.HTM')).toBe(-1);
    expect(b.typeOf('x/y.GIF')).toBe('image/gif');
    expect(b.typeOf('x/y.bmp')).toBe('image/bmp');
  });
  test('成果品に無いものは断る', async () => {
    const b = new HtmlBook('a.htm', '<p>x</p>');
    expect(b.has('none.png')).toBe(false);
    await expect(b.bytes('none.png')).rejects.toThrow('成果品の中に');
  });
});
