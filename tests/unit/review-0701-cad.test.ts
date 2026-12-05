// @vitest-environment happy-dom
// 【追加 0.705】0.701 のレビューの P21 ヘッダーの引用符・SAF の読み込み量・CAD のインチの用紙の印刷縮尺・CAD 用紙印刷のフッター。
// 入力はレビューの台本 (reports/review-0701-p21-header-quoted-apostrophe-check.cjs・review-0701-saf-unbounded-read-check.mjs・
// review-0701-cad-print-inch-sheet-check.cjs・review-0701-cad-print-footer-sheet-overlap-check.cjs) と同じ形
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FileInfo } from '../../src/app/shell/file-info';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';
import { CadPrint } from '../../src/app/shell/print';
import type { FileRec } from '../../src/app/base/file-rec';
import type { CadDocument } from '../../src/cad-engine/index';
import type { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

afterEach(() => { vi.restoreAllMocks(); });

describe('P21 ヘッダーの引用符', () => {
  const head = (name: string, desc: string) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('${desc}'),'2;1');
FILE_NAME('${name}','2026-11-13T09:00:00',('a''b (x)'),('org'),'PRE 1.0','Jw_cad','');
FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
ENDSEC;
`;
  const rows = async (txt: string) => {
    const html = await FileInfo.describeFormat({ id: 'root/a.p21', name: 'a.p21', type: 'cad', file: new File([txt], 'a.p21') } as unknown as FileRec);
    const d = document.createElement('div');
    d.innerHTML = html;
    return d.textContent || '';
  };
  test("'' を含む名前でも 4 項目を出す。説明も '' で切らない", async () => {
    const t = await rows(head("plan''s.p21", "owner''s file"));
    expect(t).toContain("plan's.p21");
    expect(t).toContain('2026-11-13T09:00:00');
    expect(t).toContain('PRE 1.0');
    expect(t).toContain('Jw_cad');
    expect(t).toContain("owner's file");
  });
  test('引用符の無い名前は今までどおり', async () => {
    const t = await rows(head('plan.p21', 'SCADEC level2 feature_mode'));
    expect(t).toContain('plan.p21');
    expect(t).toContain('Jw_cad');
  });
});

describe('SAF の読み込み量', () => {
  const doc = { _sxfRasters: [], _sxfTitle: undefined, _sxfFiles: [] } as unknown as CadDocument;
  const fd = { id: 'root/DRAWINGS/a.p21', name: 'a.p21', type: 'cad' } as unknown as FileRec;
  test('大きすぎる SAF は読まずに理由を出す。小さいものは読む', async () => {
    const xml = '<?xml version="1.0"?><SXF_Attribute_File/>';
    const big = new File([xml], 'a.saf'), small = new File([xml], 'a.saf');
    Object.defineProperty(big, 'size', { value: 1024 * 1024 * 1024 });
    const readBig = vi.spyOn(big, 'arrayBuffer'), readSmall = vi.spyOn(small, 'arrayBuffer');
    const find = vi.spyOn(SxfSaf, 'find');
    find.mockReturnValueOnce({ id: 'root/DRAWINGS/a.saf', name: 'a.saf', file: big } as unknown as FileRec);
    const rowsBig = await SxfSaf.prepare(fd, doc);
    expect(readBig).not.toHaveBeenCalled();
    expect(rowsBig).toContain('大きすぎるため読みませんでした');
    find.mockReturnValueOnce({ id: 'root/DRAWINGS/a.saf', name: 'a.saf', file: small } as unknown as FileRec);
    await SxfSaf.prepare(fd, doc);
    expect(readSmall).toHaveBeenCalledTimes(1);
  });
});

describe('CAD の印刷: インチの用紙とフッター', () => {
  const src = (w: number, h: number, mmPerUnit: number, paperMm: number) => ({
    _sheetRect: { minX: 0, minY: 0, maxX: w, maxY: h }, rot: 0, _paperMmPerUnit: paperMm,
    _lwPolicy: () => ({ mmPerUnit }), _lastView: null, view: { scale: 1, tx: 0, ty: 0 },
  }) as unknown as CadRenderer;
  const opts = (range: string, footer: boolean) => ({ paper: 'A3', orient: 'auto', range, mono: true, lw: 'asis', footer });
  test('36×24 インチの用紙: 名前は 914×610mm、A3 に合わせる倍率は約 46% (0.701 までは 36×24mm・約 1167%)', () => {
    const s = src(36, 24, 1, 25.4);
    expect(CadPrint.sheetName(s)).toBe('914×610mm');
    const p = CadPrint.plan(s, opts('sheet', false));
    expect(CadPrint.ratioLabel(p.ratio)).toBe('約 46%');
  });
  test('mm の用紙・単位の分かる図面は今までどおり', () => {
    expect(CadPrint.sheetName(src(420, 297, 1, 1))).toBe('A3');
    expect(CadPrint.sheetName(src(42000, 29700, 0.01, 1))).toBe('A3');
  });
  test('用紙ごと: フッターを入れると上下に 6 mm 空ける。外せば等倍', () => {
    const s = src(420, 297, 1, 1);
    const on = CadPrint.plan(s, opts('sheet', true)), off = CadPrint.plan(s, opts('sheet', false));
    expect(CadPrint.ratioLabel(off.ratio)).toBe('等倍');
    expect(on.scale * 297).toBeCloseTo(297 - 12, 9);
    expect((on.PH - on.scale * 297) / 2).toBeGreaterThanOrEqual(5.4);   // フッターの文字の上端 (下から 5.4 mm) より下に図面が来ない
    const fit = CadPrint.plan(s, opts('fit', true));
    expect(fit.margin).toBe(7);   // 用紙ごとでないものは今までどおり
  });
});
