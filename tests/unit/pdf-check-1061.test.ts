// 【追加 0.1061】PDF の確かめ (パスワード・セキュリティ・報告書のしおり) と、PDFium の Worker の Qolédé の部分が埋め込みと同じか
import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { pdfSpecFindings } from '../../src/common/delivery/spec-check';

describe('B1 pdfSpecFindings', () => {
  test('開くのにパスワードが要る PDF は誤り。ほかは見ない', () => {
    const f = pdfSpecFindings('REPORT/REPORT01.PDF', { needPassword: true });
    expect(f.map(x => x.level)).toEqual(['error']);
    expect(f[0].msg).toMatch(/パスワード/);
  });
  test('セキュリティで禁止された操作を並べる。禁止が無くても暗号化は注意', () => {
    const all = 0xFFFFFFFF;
    const noPrintCopy = (all & ~0x4 & ~0x10 & ~0x800) >>> 0;
    expect(pdfSpecFindings('OTHRS/A.PDF', { revision: 4, perms: noPrintCopy, pages: 1, outline: 0 })[0].msg).toBe('セキュリティが設定され、印刷・内容の写し (コピー)・高い品質での印刷が禁止されています');
    expect(pdfSpecFindings('OTHRS/A.PDF', { revision: 3, perms: all, pages: 1 })[0].msg).toMatch(/禁止されている操作はありません/);
    expect(pdfSpecFindings('OTHRS/A.PDF', { revision: -1, perms: all, pages: 1 })).toEqual([]);
  });
  test('しおりは REPORT の直下の 2 ページ以上の PDF だけ', () => {
    expect(pdfSpecFindings('REPORT/REPORT02.PDF', { revision: -1, pages: 5, outline: 0 }).map(x => x.msg)).toEqual(['報告書の PDF にしおりがありません']);
    expect(pdfSpecFindings('ROOT/REPORT/REPORT02.PDF', { revision: -1, pages: 5, outline: 3 })).toEqual([]);
    expect(pdfSpecFindings('REPORT/REPORT03.PDF', { revision: -1, pages: 1, outline: 0 })).toEqual([]);
    expect(pdfSpecFindings('REPORT/ORG/REPORT02.PDF', { revision: -1, pages: 5, outline: 0 })).toEqual([]);
    expect(pdfSpecFindings('OTHRS/X.PDF', { revision: -1, pages: 5, outline: 0 })).toEqual([]);
  });
});

describe('PDFium の Worker の Qolédé の部分', () => {
  test('src/pdfium/worker-glue.ts (JS に直したもの) と埋め込み (qd-pdfium-pack) が同じ', () => {
    expect(() => execFileSync(process.execPath, ['tools/pdfium-pack.mjs', '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});
