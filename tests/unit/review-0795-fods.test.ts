// @vitest-environment happy-dom
// 【追加 0.818】0.795 のレビューの文字スタイル継承深度・非表示繰返し行。0.769 の FODS の実装 (親を 16 段まで・非表示の行を
// ODS_MATERIAL_REPEAT 行まで) に同じ形で残っていたので、0.769 の上で直した。レビューの台本は 0.762 からの組み立てでは
// 中を取り出せないので、同じ形の FODS をここで作る (段の数は 0.769 の境目の 16・17 と、レビューの 8・9)
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { SheetView } from '../../src/office-core/common/sheet-view';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
const fods = (styles: string, rows: string) => '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS +
  ' office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:styles>' + styles +
  '</office:styles><office:body><office:spreadsheet><table:table table:name="S">' + rows + '</table:table></office:spreadsheet></office:body></office:document>';
async function open(xml: string) {
  const b = Buffer.from(xml, 'utf8');
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const doc: any = await OfficeCore.open(new File([ab], 'a.fods'), ab);
  return { doc, sh: await doc.sheets[0].load() };
}
/** S0 に top の文字の書式、S1 から斜体だけ。S(n-1) を B に付ける (n 段) */
function chain(n: number, top: string) {
  let s = `<style:style style:name="S0" style:family="text"><style:text-properties ${top}/></style:style>`;
  for (let k = 1; k < n; k++) s += `<style:style style:name="S${k}" style:family="text" style:parent-style-name="S${k - 1}"><style:text-properties fo:font-style="italic"/></style:style>`;
  return fods(s, `<table:table-row><table:table-cell office:value-type="string"><text:p>a<text:span text:style-name="S${n - 1}">B</text:span></text:p></table:table-cell></table:table-row>`);
}

describe('文字スタイルの親をたどる段の数', () => {
  for (const n of [8, 9, 16, 17, 40]) {
    test(n + ' 段でも一番上の非表示と太字を引き継ぐ', async () => {
      let { doc, sh } = await open(chain(n, 'text:display="none"'));
      try { expect(sh.rows.get(1).cells.get(1).v).toBe('a'); } finally { doc.destroy(); }
      ({ doc, sh } = await open(chain(n, 'fo:font-weight="bold"')));
      try {
        const runs = sh.rows.get(1).cells.get(1).rich;
        const b = runs.find((r: any) => r.text === 'B');
        expect(!!(b.font && b.font.b)).toBe(true);
        expect(!!(b.font && b.font.i)).toBe(true);
      } finally { doc.destroy(); }
    });
  }
  test('親が循環していても止まる', async () => {
    const s = '<style:style style:name="X" style:family="text" style:parent-style-name="Y"><style:text-properties fo:font-weight="bold"/></style:style>' +
      '<style:style style:name="Y" style:family="text" style:parent-style-name="X"><style:text-properties fo:font-style="italic"/></style:style>';
    const { doc, sh } = await open(fods(s, '<table:table-row><table:table-cell office:value-type="string"><text:p>a<text:span text:style-name="X">B</text:span></text:p></table:table-cell></table:table-row>'));
    try { expect(sh.rows.get(1).cells.get(1).v).toBe('aB'); } finally { doc.destroy(); }
  });
});

describe('非表示のグループの、繰り返しの空の行', () => {
  const rows = (n: number) => `<table:table-row-group table:display="false"><table:table-row table:number-rows-repeated="${n}"><table:table-cell/></table:table-row></table:table-row-group>` +
    '<table:table-row><table:table-cell office:value-type="string"><text:p>END</text:p></table:table-cell></table:table-row>';
  test('2,000 行でも全部の行を高さ 0 にする (1,025 行目から既定の高さにしない)', async () => {
    const { doc, sh } = await open(fods('', rows(2000)));
    try {
      expect(sh.rows.get(2001).cells.get(1).v).toBe('END');
      expect(sh.rows.get(1024).hidden).toBe(true);
      expect(sh.rows.get(1025)).toBeUndefined();   // 1 行ずつは持たない
      expect(sh.rowRuns).toEqual([{ r1: 1025, r2: 2000, ht: null, hidden: true }]);
      const v = new SheetView(doc, sh, document.createElement('div'));
      await v.build().catch(() => undefined);   // 表の部品の組み立ての途中で止まっても rowPx は決まっている
      expect([1, 1024, 1025, 2000].map(r => v.rowPx(r))).toEqual([0, 0, 0, 0]);
      expect(v.rowPx(2001)).toBeGreaterThan(0);
    } finally { doc.destroy(); }
  });
  test('1,024 行までは今までどおり 1 行ずつ持つ', async () => {
    const { doc, sh } = await open(fods('', rows(3)));
    try {
      expect(sh.rows.get(3).hidden).toBe(true);
      expect(sh.rowRuns).toBeUndefined();
      expect(sh.rows.get(4).cells.get(1).v).toBe('END');
    } finally { doc.destroy(); }
  });
});
