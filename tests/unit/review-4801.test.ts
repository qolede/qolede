// @vitest-environment happy-dom
// 【追加 0.4801】82 回目のコード全体レビュー (誤り・安定 2/2) の試験。
// R1 Office の文書を読めなかったとき (NotReadableError など) は「読み直す」を出す。壊れている・形式が違う (OfficeError) ときは出さない
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { OfficeView } from '../../src/app/formats/office/office-view';
import { OfficeCore } from '../../src/office-core';

beforeEach(() => {
  document.body.innerHTML = '<div id="view-office"></div><div id="view-unsupported"><div id="unsupported-main"></div></div>';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('R1 OfficeView.fail の「読み直す」', () => {
  test('ファイルを読めなかった (NotReadableError): 理由と「読み直す」', () => {
    OfficeView.fail(new DOMException('The requested file could not be read', 'NotReadableError'));
    expect(document.getElementById('unsupported-main')!.textContent).toMatch(/移動・削除・変更/);
    expect(document.querySelector('#view-unsupported .qd-reopen')).not.toBeNull();
  });
  test('壊れた文書 (OfficeError) には出さない', () => {
    OfficeView.fail(new OfficeCore.OfficeError('この文書は壊れています。'));
    expect(document.querySelector('#view-unsupported .qd-reopen')).toBeNull();
  });
});
