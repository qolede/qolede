// 【追加 0.1085】.doc の 3 番目の予備の読み取り (src/app/formats/office/doc-fallback.ts、@file-viewer/doc 3.4.0。【変更 0.1695】0.1694 までは 3.3.7)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOC_FRAME_CSP, docErrorText, docFrameDocument } from '../../src/app/formats/office/doc-fallback';
import { DOCJS } from '../../src/common/lib-patches.mjs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9472】部品は Brotli (gzip も広げる)

const packed = () => decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/docjs/docjs.mjs.br.b64.txt', 'utf8').replace(/\s+/g, ''), 'base64'));
const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'hyperlink.doc'));

describe('同梱の部品', () => {
  it('台帳の版で、注釈の SHA-256 と同梱の中身が合う', () => {
    const pkg = JSON.parse(fs.readFileSync('node_modules/@file-viewer/doc/package.json', 'utf8'));
    expect(pkg.version).toBe(DOCJS.version);
    expect(pkg.license).toBe('MIT');
    const js = packed();
    const note = fs.readFileSync('src/html/23-docjs-note.html', 'utf8');
    expect(note).toContain(DOCJS.name + ' ' + DOCJS.version);
    expect(note).toContain('SHA-256 ' + crypto.createHash('sha256').update(js).digest('hex'));
    expect(note).toContain('MIT License');
    expect(fs.readFileSync('src/manifest.json', 'utf8')).toContain('html/23-docjs-note.html');
  });
  it('eval・new Function・ほかのモジュールの読み込み・DOMPurify が無い', () => {
    const s = packed().toString('utf8');
    expect(s).not.toMatch(/new Function\(|[^\w.$]eval\(/);
    expect(s).not.toMatch(/^\s*import\s|\bimport\(/m);
    expect(s).not.toMatch(/createDOMPurify/);
    expect(s).toMatch(/export\s*\{[^}]*parseMsDoc[^}]*\}/);
  });
});

describe('小道具', () => {
  it('iframe の文書は、外への読み込みを止める CSP を先頭に持ち、style を閉じる文字を逃がす', () => {
    const d = docFrameDocument('<p>本文</p>', 'p{color:red}</style><script>x</script>');
    expect(d).toContain('<meta http-equiv="Content-Security-Policy" content="' + DOC_FRAME_CSP + '">');
    expect(DOC_FRAME_CSP).toMatch(/^default-src 'none';/);
    expect(d.indexOf('Content-Security-Policy')).toBeLessThan(d.indexOf('<style>'));
    expect(d).not.toContain('</style><script>');
    expect(d.endsWith('<body><p>本文</p></body></html>')).toBe(true);
  });
  it('例外の文', () => {
    expect(docErrorText(new Error('Encrypted .doc files are not supported yet'))).toContain('パスワード');
    expect(docErrorText(new Error('Missing table stream'))).toBe('この Word のファイルは、予備の読み取りでも開けませんでした (Missing table stream)。');
  });
});

describe.skipIf(!has)('部品で読む', () => {
  it('同梱の部品 (data: URL の ES モジュール) で Word 97 の文書を読み、外へのリンク・画像を止めて描く', async () => {
    const m = await import('data:text/javascript;base64,' + packed().toString('base64'));
    const h = fs.readFileSync(path.join(FX, 'hyperlink.doc'));
    const r = m.renderMsDoc(m.parseMsDoc(h.buffer.slice(h.byteOffset, h.byteOffset + h.byteLength)), { externalLinkPolicy: 'block', externalResourcePolicy: 'block' });
    expect(r.html.length).toBeGreaterThan(100);
    expect(r.html).not.toMatch(/href="https?:/i);
    // Word 6/95 はこの部品が読まない (表の流れが無い) ので、断ることを確かめる
    const b = fs.readFileSync(path.join(FX, 'Word95.doc'));
    expect(() => m.parseMsDoc(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))).toThrow(/table stream/i);
    expect(typeof m.renderMsDoc).toBe('function');
    expect(typeof m.defaultMsDocCss()).toBe('string');
  });
});
