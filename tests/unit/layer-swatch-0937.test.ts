// @vitest-environment happy-dom
// 【追加 0.937】レイヤの色の見本: 吹き出しの文と、今の背景で線を描く色で塗ること (作者の依頼)
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { layerColorLabel } from '../../src/app/shell/layer-page-bars';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadColor } from '../../src/cad-engine/common/model';

describe('layerColorLabel', () => {
  test('色番号 1〜7 は名前と番号', () => {
    expect(layerColorLabel(CadColor.byIndex(7))).toBe('レイヤの色: 白/黒 (色番号 7)');
    expect(layerColorLabel(CadColor.byIndex(1))).toBe('レイヤの色: 赤 (色番号 1)');
  });
  test('8 以上は番号だけ、番号の無い色は #rrggbb', () => {
    expect(layerColorLabel(CadColor.byIndex(30))).toBe('レイヤの色: 色番号 30');
    expect(layerColorLabel(CadColor.fromHex('#12ab34'))).toBe('レイヤの色: #12ab34');
    // 【追加 0.940】937-I2: 番号の無い真っ白・真っ黒を、今の背景で反対の色で描くとき
    expect(layerColorLabel(CadColor.fromHex('#ffffff'), '#000000')).toBe('レイヤの色: #ffffff (この背景では黒で描く)');
    expect(layerColorLabel(CadColor.fromHex('#000000'), '#FFFFFF')).toBe('レイヤの色: #000000 (この背景では白で描く)');
    expect(layerColorLabel(CadColor.fromHex('#ffffff'), '#ffffff')).toBe('レイヤの色: #ffffff');
    expect(layerColorLabel(CadColor.byIndex(7), '#000000')).toBe('レイヤの色: 白/黒 (色番号 7)');
  });
  test('色が無いとき', () => {
    expect(layerColorLabel(null)).toBe('レイヤの色: 決まっていない (白/黒で描く)');
  });
});

describe('見本の色は線と同じ補正', () => {
  test('白/黒 (色番号 7) は白い背景で黒、黒い背景で白', () => {
    const hex = CadColor.byIndex(7).toHex();
    expect(CadRenderer.resolveDisplayColor(hex, 'white')).toBe('#000000');
    expect(CadRenderer.resolveDisplayColor(hex, 'black')).toBe('#ffffff');
  });
  test('見本は resolveDisplayColor で塗り、吹き出しと読み上げの名前を付ける', () => {
    const ts = readFileSync(resolve(__dirname, '../../src/app/shell/layer-page-bars.ts'), 'utf8');
    expect(ts).toContain('const hex = CadRenderer.resolveDisplayColor(fileHex, r.theme)');
    // 【変更 0.943】見本は読み上げから外し、色は名前の後ろの見えない文字で伝える (Q41-02)
    expect(ts).toContain('<span class="lp-swatch" aria-hidden="true" title="${i.tip || \'レイヤの色\'}"');
    expect(ts).toContain('<span class="lp-sr">${i.tip || \'レイヤの色\'}</span>');
    expect(ts).toContain("attributeFilter: ['data-theme']");
  });
});
