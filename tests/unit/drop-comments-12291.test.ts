// 【追加 0.12291】組み立てるときに説明を除く所 (tools/assemble.mjs の dropComments・dropCssComments・dropHtmlComments)
import { describe, expect, test } from 'vitest';
import { assemble, dropComments, dropCssComments, dropHtmlComments } from '../../tools/assemble.mjs';

describe('説明を除く', () => {
  test('JS: 説明だけの行は行ごと、行の終わりは空白ごと。文字列の中と /*! は残す', () => {
    expect(dropComments("// a\nconst u = 'http://x';   // b\n  /*! 残す */\nf(/* c */ 1);\n")).toBe("const u = 'http://x';\n  /*! 残す */\nf( 1);\n");
  });
  test('CSS: 文字列と url( ) の中は見ない。語がつながるなら止める', () => {
    expect(dropCssComments('/* a */\n.x { content: "/* b */"; background: url(a/*c.png); }   /* d */\n/*! 残す */\n')).toBe('.x { content: "/* b */"; background: url(a/*c.png); }\n/*! 残す */\n');
    expect(() => dropCssComments('a/* x */b { }')).toThrow('つながります');
  });
  test('HTML: <!--! と script の中は残す', () => {
    expect(dropHtmlComments('<b>\n  <!-- a\n b -->\n  x <!-- c -->\n<!--! 残す -->\n<script>"<!-- d -->"</script></b>')).toBe('<b>\n  x\n<!--! 残す -->\n<script>"<!-- d -->"</script></b>');
  });
  test('組み立てた HTML に、使用許諾の注釈は残り、CSS・画面の説明は残らない', () => {
    const html = assemble().toString('utf8');
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect((css.match(/\/\*(?!!)/g) ?? []).length).toBe(0);
    expect(css).toContain('Copyright (c) 2026 by Prasen');
    for (const w of ['License: GNU General Public License v3.0', 'Copyright (c) 2026 k-tanaka', 'EZPZ File JTD', '<!--qd-main-module-->']) expect(html).toContain(w);
    const body = html.slice(html.indexOf('<body'), html.indexOf('id="qd-kernels-pack"'));
    expect((body.match(/<!--/g) ?? []).length).toBe(1);   // ezjww の使用許諾だけ
  });
});
