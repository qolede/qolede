// 【追加 0.1082】.ppt の予備の読み取り (src/app/formats/office/ppt-fallback.ts、@file-viewer/ppt 1.0.2)。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PptFallback, pptErrorText, slideSvgDocument } from '../../src/app/formats/office/ppt-fallback';
import { PPTJS } from '../../src/common/lib-patches.mjs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9712】部品は Brotli (gzip も広げる)

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const has = fs.existsSync(path.join(FX, '42486.ppt'));
const read = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

describe('同梱の部品', () => {
  it('src/vendor/pptjs の中身は、台帳の版の dist/pptjs.mjs と同じ', () => {
    const pkg = JSON.parse(fs.readFileSync('node_modules/@file-viewer/ppt/package.json', 'utf8'));
    expect(pkg.version).toBe(PPTJS.version);
    expect(pkg.license).toBe('Apache-2.0');
    const packed = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/pptjs/pptjs.mjs.br.b64.txt', 'utf8').replace(/\s+/g, ''), 'base64'));
    expect(packed.equals(fs.readFileSync('node_modules/@file-viewer/ppt/dist/pptjs.mjs'))).toBe(true);
    const s = packed.toString('utf8');
    expect(s).not.toMatch(/new Function\(|[^\w.$]eval\(/);
    expect(s).not.toMatch(/^\s*import\s|\bimport\(/m);   // data: URL から読むので、ほかのモジュールを読まない
  });
  it('使用許諾の注釈 (LICENSE・NOTICE) が HTML に入る', () => {
    const n = fs.readFileSync('src/html/23-pptjs-note.html', 'utf8');
    expect(n).toContain(PPTJS.name + ' ' + PPTJS.version);
    expect(n).toContain('Apache License');
    expect(n).toContain('NOTICE');
    expect(n.slice(n.indexOf('<!--') + 4, n.lastIndexOf('-->'))).not.toContain('-->');
    expect(fs.readFileSync('src/manifest.json', 'utf8')).toContain('html/23-pptjs-note.html');
  });
});

describe('小道具', () => {
  it('slideSvgDocument は svg の開きの直後に CSS を入れ、style を閉じる文字を逃がす', () => {
    const out = slideSvgDocument('<svg xmlns="http://www.w3.org/2000/svg" width="10"><rect/></svg>', '.a{x:1}</style><script>');
    expect(out.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10"><style>')).toBe(true);
    expect(out).not.toContain('</style><script>');
    expect(out.endsWith('</style><rect/></svg>')).toBe(true);
    expect(slideSvgDocument('<svg><g/></svg>', '')).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<svg><g/></svg>');
    expect(() => slideSvgDocument('<div></div>', '')).toThrow('SVG');
  });
  it('pptErrorText は部品の例外の符号を文にする', () => {
    expect(pptErrorText({ code: 'ENCRYPTED_PPT' })).toContain('パスワード');
    expect(pptErrorText({ code: 'NOT_PPT' })).toContain('97-2003');
    expect(pptErrorText({ code: 'RECORD_LENGTH' })).toBe('この PowerPoint のファイルは、予備の読み取りでも開けませんでした (RECORD_LENGTH)。');
    expect(pptErrorText(new Error('x'))).toBe('この PowerPoint のファイルは、予備の読み取りでも開けませんでした。');
  });
});

describe.skipIf(!has)('POI の見本 (表示用ライブラリの旧形式の読みが断るもの)', () => {
  it('42486.ppt を開き、スライドの数と大きさ、各スライドの SVG を返す', async () => {
    const buf = read('42486.ppt');
    const doc = await PptFallback.open(buf, null);
    expect(doc.kind).toBe('word');
    expect(doc.format).toBe('ppt');
    expect(doc.pages).toBe(33);
    const m = await import('../../node_modules/@file-viewer/ppt/dist/pptjs.mjs' as string);
    const d = m.parsePpt(new Uint8Array(buf));
    const r = m.renderSlide(d, 0, {});
    const svg = slideSvgDocument(r.html, r.css);
    expect(svg).toMatch(/^<\?xml[^>]*>\n<svg[^>]*><style>/);
    doc.destroy();
  }, 30000);
  it('中国語の文字の混じった文書と背景だけの文書も開ける', async () => {
    for (const f of ['bug55902-mixedFontChineseCharacters.ppt', 'backgrounds.ppt']) {
      const doc = await PptFallback.open(read(f), { title: '表題' });
      expect(doc.pages, f).toBeGreaterThan(0);
      expect(doc.info.title).toBe('表題');   // ファイルのプロパティを優先する
      doc.destroy();
    }
  }, 30000);
  it('.ppt でないものは、文で断る', async () => {
    await expect(PptFallback.open(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]).buffer, null)).rejects.toThrow(/PowerPoint/);
  });
});
