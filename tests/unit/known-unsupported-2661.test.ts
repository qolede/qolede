// @vitest-environment happy-dom
// 【追加 0.2661】DocuWorks のファイルには、何のファイルかと開く方法を出す
import { expect, test } from 'vitest';
import { knownUnsupportedText } from '../../src/app/shell/unsupported';

test('DocuWorks の文書・バインダーを見分ける', () => {
  expect(knownUnsupportedText('報告書.xdw')).toContain('DocuWorks 文書 (.xdw)');
  expect(knownUnsupportedText('REPORT.XBD')).toContain('DocuWorks バインダー (.xbd)');
  expect(knownUnsupportedText('報告書.xdw')).toContain('DocuWorks Viewer Light');
  expect(knownUnsupportedText('報告書.pdf')).toBeNull();
  expect(knownUnsupportedText('xdw')).toBeNull();
});
