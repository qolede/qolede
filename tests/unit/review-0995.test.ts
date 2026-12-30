// @vitest-environment happy-dom
// 【追加 0.995】10 回目のコード全体レビュー (壊れた入力への堅さ・キーボード操作・読み上げが重点) の直しの試験
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { DwgReader, Dwg2010Parser } from '../../src/cad-engine/index';
import { readCfb } from '../../src/office-core/common/cfb';
import { PointRead } from '../../src/app/formats/points/point-read';
import { coveredByOverlay } from '../../src/app/base/prelude';
import { DeliveryCompare } from '../../src/app/delivery/delivery-compare';
import { ReadLogView } from '../../src/app/shell/read-log-view';
import { errorKind } from '../../src/common/errors';

afterEach(() => { document.body.innerHTML = ''; DeliveryCompare.el = null; (ReadLogView as any).el = null; });

/** 頭の 6 バイトだけ版の文字で、あとは 0 のファイル */
const dwgOf = (ver: string, n: number) => { const u = new Uint8Array(n); for (let i = 0; i < 6; i++) u[i] = ver.charCodeAt(i); return u.buffer; };
const kindOf = async (p: Promise<unknown> | (() => unknown)) => { try { await (typeof p === 'function' ? p() : p); return 'ok'; } catch (e) { return errorKind(e); } };

describe('R1 壊れた DWG の頭・区画の表は「壊れている」と知らせる', () => {
  test.each(['AC1018', 'AC1024', 'AC1027', 'AC1032'])('%s: 区画の表がファイルの外を指す (0.994 までは RangeError で「不具合」)', async (ver) => {
    for (const n of [0x80, 0x100, 0x400]) expect(await kindOf(DwgReader.parse(dwgOf(ver, n), 'a.dwg'))).toBe('format');
  });
  test('オブジェクトの区画が無い (0.994 までは null の length の TypeError)', () => {
    const p = new Dwg2010Parser(dwgOf('AC1024', 0x400));
    expect(() => p.scanObjectTypes()).toThrow(/AcDb:AcDbObjects/);
    try { p.scanObjectTypes(); } catch (e) { expect(errorKind(e)).toBe('format'); }
  });
  test('範囲の外を読んだ RangeError だけを置き換える (ほかの例外はそのまま)', () => {
    expect(errorKind(DwgReader.asFormatError(new RangeError('Offset is outside the bounds of the DataView')))).toBe('format');
    expect(errorKind(DwgReader.asFormatError(new RangeError('Invalid typed array length: 26')))).toBe('format');
    const other = new TypeError('x is not a function');
    expect(DwgReader.asFormatError(other)).toBe(other);
    const count = new RangeError('HATCH: 辺の数が正しくない (-1)');
    expect(DwgReader.asFormatError(count)).toBe(count);
  });
});

describe('R2 見出しより短い Office 97-2003 のファイル', () => {
  test('印だけ正しく 512 バイトに足りないファイルは、読めないと知らせる (0.994 までは RangeError)', () => {
    for (const n of [8, 39, 76, 511]) {
      const u = new Uint8Array(n); u.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
      expect(() => readCfb(u.buffer)).toThrow(/途中で切れています/);
    }
  });
});

describe('R3 PLY の頂点の数', () => {
  const ply = (n: string) => {
    const head = 'ply\nformat binary_little_endian 1.0\nelement vertex ' + n + '\nproperty float x\nproperty float y\nproperty float z\nend_header\n';
    const body = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]);
    return new File([new TextEncoder().encode(head), new Uint8Array(body.buffer)], 'b.ply');
  };
  test.each(['1e-300', '-5', '2.5', 'abc', ''])('「%s」は形式の誤り (0.994 までは小数の数で読み進めて RangeError など)', async (n) => {
    expect(await kindOf(PointRead.read(ply(n)))).toBe('format');
  });
  test('正しい数なら今までどおり読む', async () => {
    const ps: any = await PointRead.read(ply('3'));
    expect(ps.n).toBe(3);
  });
});

describe('R4 納品の比べ合わせを開いているあいだは、下のパネルがキーを取らない', () => {
  test('比べ合わせの窓が出ていれば coveredByOverlay が true (0.994 までは false で、Ctrl+P の印刷パネルが裏に開いた)', () => {
    const el = DeliveryCompare.build();
    expect(coveredByOverlay()).toBe(false);
    el.hidden = false;
    el.setAttribute('open', '');   // 【変更 0.1245】<dialog> は開いている (showModal) ときだけ出る
    expect(coveredByOverlay()).toBe(true);
    el.hidden = true;
    el.removeAttribute('open');
    expect(coveredByOverlay()).toBe(false);
  });
});

describe('R5・R6 読み上げ', () => {
  // 【変更 0.1245】<dialog> にして showModal で開く (ブラウザが aria-modal の扱いにする)。0.1244 までは div に role=dialog・aria-modal
  test('Tab を中で回す窓は <dialog> (比べ合わせ・読み取り結果・信憑性確認)', () => {
    expect(DeliveryCompare.build().tagName).toBe('DIALOG');
    expect(ReadLogView.build().tagName).toBe('DIALOG');
    const html = fs.readFileSync(path.resolve(__dirname, '../../src/html/04-app-screen.html'), 'utf8');
    expect(/<dialog id="overlay-auth"/.test(html)).toBe(true);
  });
  test('比べ合わせの件数の欄は role=status', () => {
    DeliveryCompare.build();
    expect(document.getElementById('compare-summary')!.getAttribute('role')).toBe('status');
  });
  test('ヘルプのボタンの名前が「？」だけでない', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../src/html/04-app-screen.html'), 'utf8');
    expect(/<button[^>]*id="tb-help"[^>]*aria-label="操作のヘルプ"/.test(html)).toBe(true);
  });
});
