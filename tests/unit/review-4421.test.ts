// @vitest-environment happy-dom
// 【追加 0.4421】67 回目のコード全体レビュー (速さ 1/2)。R1 閉じたレイヤの欄を作らない・R2 図面に入っている縮小画像を 2 回読まない
import { afterEach, describe, expect, test, vi } from 'vitest';
import { LayerPanel } from '../../src/app/shell/layer-page-bars';
import { CadEarlyThumb } from '../../src/app/shell/thumbnails';

afterEach(() => { document.body.innerHTML = ''; LayerPanel.open = false; CadEarlyThumb._read.clear(); vi.restoreAllMocks(); });

describe('R1 LayerPanel.refresh', () => {
  test('閉じているときは行を作らずに空にする (開くのは toggle が作る)', () => {
    document.body.innerHTML = '<div id="overlay-layers"><div class="lp-list"><div class="lp-item">古い行</div></div></div>';
    const spy = vi.spyOn(LayerPanel, 'render');
    LayerPanel.open = false;
    LayerPanel.refresh();
    expect(spy).not.toHaveBeenCalled();
    expect(document.getElementById('overlay-layers')!.childNodes.length).toBe(0);
  });
  test('開いているときは今までどおり render で作り直す', () => {
    document.body.innerHTML = '<div id="overlay-layers"></div>';
    const spy = vi.spyOn(LayerPanel, 'render').mockImplementation(() => {});
    LayerPanel.open = true;
    LayerPanel.refresh();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('R2 CadEarlyThumb.read', () => {
  const dwg = (i: number) => new File([new Uint8Array(32)], 'a' + i + '.dwg');
  test('同じファイルは読みかけ・読んだものを使い回し、forget の後は読み直す', async () => {
    const f = dwg(0);
    const p1 = CadEarlyThumb.read(f), p2 = CadEarlyThumb.read(f);
    expect(p2).toBe(p1);
    expect(await p1).toBeNull();   // 縮小画像の無い DWG
    CadEarlyThumb.forget(f);
    expect(CadEarlyThumb.read(f)).not.toBe(p1);
  });
  test('覚えるのは READ_KEEP 件まで (古いものから捨てる)', () => {
    const fs = Array.from({ length: CadEarlyThumb.READ_KEEP + 5 }, (_, i) => dwg(i));
    for (const f of fs) void CadEarlyThumb.read(f);
    expect(CadEarlyThumb._read.size).toBe(CadEarlyThumb.READ_KEEP);
    expect(CadEarlyThumb._read.has(fs[0])).toBe(false);
    expect(CadEarlyThumb._read.has(fs[fs.length - 1])).toBe(true);
  });
});
