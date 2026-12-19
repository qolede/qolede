// 【追加 0.8511】.ppt の 2 番目の予備の読み取り (@web-ppt/core 0.9.0-beta.6、src/app/formats/office/ppt-fallback.ts の openWeb)。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
// 41246-2.ppt・53446.ppt は、表示用ライブラリの旧形式の読みも 1 番目の予備 (@file-viewer/ppt) も断る普通の文書。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PptFallback, webPptErrorText, webPptLabelJa, webPptLocalize } from '../../src/app/formats/office/ppt-fallback';
import { WEBPPT } from '../../src/common/lib-patches.mjs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9712】部品は Brotli (gzip も広げる)

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const has = fs.existsSync(path.join(FX, '41246-2.ppt')) && fs.existsSync(path.join(FX, '53446.ppt'));
const read = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

describe('同梱の部品', () => {
  it('src/vendor/webppt は台帳の版から作り、コードを文字から作らず、ほかのモジュールを読まない', () => {
    const pkg = JSON.parse(fs.readFileSync('node_modules/@web-ppt/core/package.json', 'utf8'));
    expect(pkg.version).toBe(WEBPPT.version);
    expect(pkg.license).toBe('MIT');
    const s = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/webppt/webppt.mjs.br.b64.txt', 'utf8').replace(/\s+/g, ''), 'base64')).toString('utf8');
    expect(s).not.toMatch(/new Function\(|[^\w.$]eval\(/);
    expect(s).not.toMatch(/^\s*import\s|\bimport\(/m);
    expect(s.slice(s.lastIndexOf('export'))).toMatch(/\bparse\b[\s\S]*\bslideToSvgFile\b|\bslideToSvgFile\b[\s\S]*\bparse\b/);
  });
  it('使用許諾の注釈 (部品と fflate の LICENSE) が HTML に入る', () => {
    const n = fs.readFileSync('src/html/23-webppt-note.html', 'utf8');
    expect(n).toContain(WEBPPT.name + ' ' + WEBPPT.version);
    expect(n).toContain('Copyright (c) 2026 unStone');
    expect(n).toMatch(/fflate [\d.]+ \/ LICENSE/);
    expect(n.slice(n.indexOf('<!--') + 4, n.lastIndexOf('-->'))).not.toContain('-->');
    expect(fs.readFileSync('src/manifest.json', 'utf8')).toContain('html/23-webppt-note.html');
  });
});

describe('小道具', () => {
  it('描けない要素の札 (中国語) を日本語にする', () => {
    expect(webPptLabelJa('不支持的旧版形状（MSOSPT 136）')).toBe('描けない図形 (MSOSPT 136)');
    expect(webPptLabelJa('不支持编辑的旧版 OLE 对象')).toBe('埋め込みオブジェクト (OLE)');
    expect(webPptLabelJa('媒体对象')).toBe('動画・音声');
    expect(webPptLabelJa('图片（格式不支持）')).toBe('図 (表示できない形式)');
    expect(webPptLabelJa('clip.pict（格式不支持）')).toBe('clip.pict (表示できない形式)');
    expect(webPptLabelJa('不支持的对象')).toBe('描けない要素');
    expect(webPptLabelJa('Chart 1')).toBe('Chart 1');
    const tree = { elements: [{ kind: 'unsupported', label: '不支持的旧版形状（MSOSPT 0）' }, { kind: 'group', children: [{ kind: 'unsupported', label: 'OLE 对象' }] }, { kind: 'text', label: '不支持' }] };
    webPptLocalize(tree);
    expect(tree.elements[0].label).toBe('描けない図形 (MSOSPT 0)');
    expect((tree.elements[1] as { children: { label: string }[] }).children[0].label).toBe('埋め込みオブジェクト (OLE)');
    expect(tree.elements[2].label).toBe('不支持');   // unsupported の札だけを直す
  });
  it('部品の例外を文にする', () => {
    expect(webPptErrorText(Object.assign(new Error('密码错误'), { name: 'WrongPasswordError' }))).toContain('パスワード');
    expect(webPptErrorText(new Error('该文件已加密，需要提供打开密码'))).toContain('パスワード');
    expect(webPptErrorText(new Error('.ppt 中未找到幻灯片'))).toContain('PowerPoint 95');
    expect(webPptErrorText(new Error('无效的 .ppt：找不到 PowerPoint Document 流'))).toContain('PowerPoint 4.0');
    expect(webPptErrorText(new Error('x'))).toBe('この PowerPoint のファイルは、予備の読み取りでも開けませんでした。');
  });
});

describe.skipIf(!has)('POI の見本 (1 番目の予備も断るもの)', () => {
  it('41246-2.ppt・53446.ppt を 2 番目の予備で開く', async () => {
    for (const [f, pages] of [['41246-2.ppt', 16], ['53446.ppt', 29]] as const) {
      // スライドの数は LibreOffice 24.2 で PDF にしたときのページ数と同じ
      // 【変更 0.10757】open は自前の読み取り (rust/ppt) を先に使うので、これまでの部品の道は openLegacy で確かめる
      const doc = await PptFallback.openLegacy(read(f), null);
      expect(doc.format, f).toBe('ppt');
      expect(doc.spare, f).toBe('@web-ppt/core');
      expect(doc.pages, f).toBe(pages);
      doc.destroy();
    }
  }, 60000);
  it('1 番目の予備で開けるものは、これまでどおり 1 番目の予備で開く', async () => {
    if (!fs.existsSync(path.join(FX, '42486.ppt'))) return;
    const doc = await PptFallback.openLegacy(read('42486.ppt'), null);
    expect(doc.spare).toBe('@file-viewer/ppt');
    doc.destroy();
  }, 30000);
  it('【追加 0.10757】open は自前の読み取り (rust/ppt) で開く。スライドの数は同じ', async () => {
    for (const [f, pages] of [['41246-2.ppt', 16], ['53446.ppt', 29]] as const) {
      const doc = await PptFallback.open(read(f), null);
      expect(doc.spare, f).toBe('Qolédé (rust/ppt)');
      expect(doc.pages, f).toBe(pages);
      doc.destroy();
    }
  }, 60000);
});
