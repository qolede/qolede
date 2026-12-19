// 【追加 0.8511】.ppt の 2 番目の予備の読み取り (@web-ppt/core) の試験だった。
// 【変更 0.10808】予備の読み取りは自前の rust/ppt だけになった (src/app/formats/office/ppt-fallback.ts)。2 つの部品は外したので、
// 部品の試験は消し、2 つの部品が開けた文書を自前の読み取りが同じスライドの数で開くかを確かめる。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
// 41246-2.ppt・53446.ppt は、表示用ライブラリの旧形式の読みも @file-viewer/ppt も断り、@web-ppt/core が開けた普通の文書。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PPT_OWN_NAME, PptFallback } from '../../src/app/formats/office/ppt-fallback';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const has = fs.existsSync(path.join(FX, '41246-2.ppt')) && fs.existsSync(path.join(FX, '53446.ppt'));
const read = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

describe('外した部品', () => {
  it('src/vendor・HTML の注釈・manifest に 2 つの部品が残っていない', () => {
    expect(fs.existsSync('src/vendor/pptjs')).toBe(false);
    expect(fs.existsSync('src/vendor/webppt')).toBe(false);
    const m = fs.readFileSync('src/manifest.json', 'utf8');
    expect(m).not.toMatch(/pptjs|webppt/);
    expect(m).toContain('html/23-ppt-note.html');
    const n = fs.readFileSync('src/html/23-ppt-note.html', 'utf8');
    expect(n).toContain('zlib-rs');
    expect(n.slice(n.indexOf('<!--') + 4, n.lastIndexOf('-->'))).not.toContain('-->');
    expect(fs.readFileSync('src/app/formats/office/ppt-fallback.ts', 'utf8')).not.toMatch(/vendor\/(pptjs|webppt)/);
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('41246-2.ppt・53446.ppt を自前の読み取りで開く。スライドの数は 2 つの部品と同じ', async () => {
    for (const [f, pages] of [['41246-2.ppt', 16], ['53446.ppt', 29]] as const) {
      // スライドの数は LibreOffice 24.2 で PDF にしたときのページ数と同じ
      const doc = await PptFallback.open(read(f), null);
      expect(doc.format, f).toBe('ppt');
      expect(doc.spare, f).toBe(PPT_OWN_NAME);
      expect(doc.pages, f).toBe(pages);
      doc.destroy();
    }
  }, 60000);
});
