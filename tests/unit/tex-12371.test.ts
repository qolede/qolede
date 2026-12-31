// @vitest-environment happy-dom
// 【追加 0.12371】TeX・LaTeX・DVI の部品 (rust/tex) と、その前後 (formats/tex)。見本はその場で作る (tex-samples.mjs)
import fs from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { dviToPdf, latexToHtml } from '../../src/app/formats/tex/tex-wasm';
import { jpegSize, dviHead } from '../../src/app/formats/tex/dvi-view';
import { findTexFile, relativeUrl } from '../../src/app/formats/tex/tex-files';
import { latexPage, mathmlPage } from '../../src/app/formats/tex/tex-page';
import { AppState } from '../../src/app/base/app-state';
import { FileTypeConfig, getFileCategory } from '../../src/app/delivery/file-kinds';
import { dvi, makeDvi, sampleDvi, sampleMml, samplePart, sampleTex } from './tex-samples.mjs';

const latin = (u: Uint8Array) => Buffer.from(u).toString('latin1');
const setFiles = (o: Record<string, string>) => {
  AppState.files = Object.entries(o).map(([id, v]) => ({ id, name: id.split('/').pop()!, file: new File([v], id.split('/').pop()!) })) as unknown as typeof AppState.files;
  AppState.fileIdMap = new Map(AppState.files.map((f, i) => [String(f.id), i]));
};
beforeAll(() => setFiles({}));

describe('DVI を PDF に', () => {
  test('ページ・画像の名前・PDF の形', async () => {
    const r = await dviToPdf(sampleDvi());
    expect(r.info.pages).toEqual(['2']);
    expect(r.info.flags).toEqual(['0']);
    expect(r.info.image).toEqual(['fig.eps', 'none.eps']);
    expect(r.info.font).toBeUndefined();
    const s = latin(r.pdf);
    expect(s.startsWith('%PDF-')).toBe(true);
    expect(s).toMatch(/CMR10/);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
  });
  test('渡した画像を中に入れる', async () => {
    const jpeg = new Uint8Array(500).fill(7);
    const r = await dviToPdf(sampleDvi(), [{ name: 'fig.eps', jpeg, w: 40, h: 20, comps: 3 }]);
    expect(latin(r.pdf)).toContain('/DCTDecode');
    expect(latin((await dviToPdf(sampleDvi())).pdf)).not.toContain('/DCTDecode');   // 次の文書に残らない
  });
  test('無い字体は代わりで出して名前を知らせる。PostScript の図も知らせる', async () => {
    const r = await dviToPdf(makeDvi([[dvi.font(0, 'zzfont10', 10), dvi.use(0), dvi.text('A'), dvi.special('ps: 0 0 moveto 10 10 lineto stroke')]]));
    expect(r.info.font).toEqual(['zzfont10']);
    expect(Number(r.info.flags[0]) & 2).toBe(2);
  });
  test('途中で切れたものは読めた所まで。DVI でないもの・XDV・空は断り、その後も使える', async () => {
    const all = sampleDvi();
    const r = await dviToPdf(all.slice(0, all.length - 100));
    expect(Number(r.info.flags[0]) & 1).toBe(1);
    await expect(dviToPdf(new TextEncoder().encode('not a dvi'))).rejects.toThrow('DVI として読めません');
    await expect(dviToPdf(new Uint8Array())).rejects.toThrow('DVI として読めません');
    const xdv = sampleDvi(); xdv[1] = 7;
    await expect(dviToPdf(xdv)).rejects.toThrow('XeTeX');
    await expect(dviToPdf(makeDvi([]))).rejects.toThrow('ページがありません');
    expect((await dviToPdf(all)).info.pages).toEqual(['2']);
  });
  test('壊れた並びでも止まらない (1 バイトずつ変える)', async () => {
    const all = sampleDvi();
    for (let i = 0; i < all.length; i += 3) {
      const u = all.slice(); u[i] ^= 0xFF;
      try { await dviToPdf(u); } catch (e) { expect(String(e)).not.toContain('途中で止まりました'); }
    }
  });
  test('見出しの 1 行', async () => {
    expect(await dviHead(new Blob([sampleDvi()]))).toBe('TeX output 2026.01.02:0304');
    expect(await dviHead(new Blob(['x']))).toBe('');
  });
  test('JPEG の見出し', () => {
    const sof = (m: number, comps: number) => Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, m, 0, 17, 8, 0, 20, 0, 40, comps, 0, 0, 0, 0]);
    expect(jpegSize(sof(0xC0, 3))).toEqual({ w: 40, h: 20, comps: 3 });
    expect(jpegSize(sof(0xC0, 4))).toBeNull();   // CMYK は描き直す
    expect(jpegSize(sof(0xC9, 3))).toBeNull();   // 算術符号
    expect(jpegSize(new Uint8Array([1, 2]))).toBeNull();
  });
});

describe('LaTeX をページに', () => {
  test('章・参照・表・数式・足りないファイル', async () => {
    const r = await latexToHtml(sampleTex, new Map());
    expect(r.info.need).toEqual(['sub/part.tex']);
    expect(r.info.image).toEqual(['fig', 'plan.pdf']);
    expect(r.info.title).toEqual(['試験の報告書']);
    expect(r.html).toMatch(/<mfrac>/);
    expect(r.html).not.toContain('注釈は出ない');
  });
  test('\\input と図を成果品の中から', async () => {
    setFiles({ 'PC/DOC/a.tex': sampleTex, 'PC/DOC/sub/PART.TEX': samplePart, 'PC/DOC/図/fig.png': 'x' });
    const p = (await latexPage(sampleTex, 'PC/DOC/a.tex', () => false))!;
    expect(p.html).toContain('別のファイルの本文');
    expect(p.html).toContain('<img src="%E5%9B%B3/fig.png"');
    expect(p.html).toContain('図: plan.pdf');
    expect(p.notes.join()).toMatch(/plan\.pdf.*TikZ/);
    expect(p.notes.join()).not.toContain('読み込むファイル');
    expect(await latexPage(sampleTex, 'PC/DOC/a.tex', () => true)).toBeNull();
  });
  test('自分を読むファイル・成果品の外を指す道筋で止まらない', async () => {
    setFiles({ 'PC/a.tex': '', 'PC/b.tex': '\\input{b}x' });
    const p = (await latexPage('\\input{../../../etc/passwd}\\input{b}', 'PC/a.tex', () => false))!;
    expect(p.notes.join()).toMatch(/途中まで.*etc\/passwd/);
  });
  test('HTML の字は文字のまま', async () => {
    const { html } = await latexToHtml('\\begin{document}<script>alert(1)</script> $a<b$ \\href{javascript:alert(1)}{x}\\end{document}', new Map());
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/href="javascript/i);
  });
});

describe('ファイルの探し方', () => {
  test('大文字・拡張子の補い・道筋の外', () => {
    setFiles({ 'PC/D/Fig/A.PNG': 'x', 'PC/D/b.jpg': 'x', 'PC/E/c.png': 'x' });
    expect(findTexFile('PC/D/x.tex', 'fig/a', ['png'])?.id).toBe('PC/D/Fig/A.PNG');
    expect(findTexFile('PC/D/x.tex', 'b.eps', ['png', 'jpg'])?.id).toBe('PC/D/b.jpg');
    expect(findTexFile('PC/D/x.tex', '../E/c.png', ['png'])?.id).toBe('PC/E/c.png');
    expect(findTexFile('PC/D/x.tex', 'c.png', ['png'])).toBeNull();   // 別のフォルダの同じ名前は使わない
    expect(findTexFile('PC/D/x.tex', 'https://example.invalid/a.png', ['png'])).toBeNull();
    expect(relativeUrl('PC/D/x.tex', 'PC/E/c d.png')).toBe('../E/c%20d.png');
  });
});

describe('MathML', () => {
  test('名前空間の印を外す・注釈は出さない・外の DTD は読まない', () => {
    const p = mathmlPage(sampleMml);
    expect(p.notes).toEqual([]);
    expect(p.html).toContain('<mfrac>');
    expect(p.html).toContain('<mo>−</mo>');
    expect(p.html).not.toMatch(/<\/?m:|ANNOT|DTD/);
  });
  test('数式の無いもの・意味だけのもの', () => {
    expect(mathmlPage('<a/>').notes.join()).toContain('見つかりません');
    expect(mathmlPage('<math xmlns="http://www.w3.org/1998/Math/MathML"><apply><plus/><ci>x</ci><cn>1</cn></apply></math>').notes.join()).toContain('Content MathML');
  });
});

test('DVI は PDF と別の種類 (標準PDF の iframe に入れない)', () => {
  expect(getFileCategory('dvi')).toBe('dvi');
  expect(FileTypeConfig.doc.exts).toEqual(['pdf']);
  for (const e of ['tex', 'ltx', 'latex', 'mml', 'mathml']) expect(getFileCategory(e)).toBe('text');
});
test('字体の許諾の文を HTML に入れてある', () => {
  const s = fs.readFileSync('src/html/23-tex-note.html', 'utf8');
  expect(s).toContain('SIL OPEN FONT LICENSE');
  expect(s).toContain('Hiromu Sugiura');
});

describe('作り込んだ指定で止まらない', () => {
  const R = (s: string, n: number) => s.repeat(n);
  const cases: [string, string][] = [
    ['重ねた列の指定 (表)', `\\begin{tabular}{${R('*{200}{', 4)}cccc${R('}', 4)}}a\\end{tabular}`],
    ['重ねた列の指定 (数式)', `$\\begin{array}{${R('*{200}{', 5)}cccc${R('}', 5)}}a\\end{array}$`],
    ['深い列の指定', `$\\begin{array}{${R('*{1}{', 30000)}c${R('}', 30000)}}a\\end{array}$`],
    ['plus の並ぶ長さ', `\\hskip 1pt ${R('plus 1pt ', 30000)}`],
  ];
  test.each(cases)('%s', async (_, s) => {
    const { html } = await latexToHtml(`\\begin{document}${s}\\end{document}`, new Map());
    expect(html.length).toBeGreaterThan(0);
  });
});
