// @vitest-environment happy-dom
// 【追加 0.4901】85 回目のコード全体レビュー (誤り・安定 1/2)
//   R1 用紙のビューポートで、モデルの図形が約 12 万を超えると push(...all) が呼び出しの上限で投げ、用紙の図面も縮小画像も出なかった (0.4641 から)
//   R2 データの木で 800 段ほどの枝を開くと Chrome がタブごと落ちた。DATA_TREE_OPEN_DEPTH 段より深い枝は開かない
import { describe, expect, test } from 'vitest';
import { Bounds2D, CadColor, CadLine, CadViewport, EntityProperties, PaperLayout, Point2D } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { DATA_TREE_OPEN_DEPTH } from '../../src/common/limits';
import { DataOpen } from '../../src/app/formats/data/data-open';
import { DataTreeState } from '../../src/app/formats/data/data-state';
import { DataSearch } from '../../src/app/formats/data/data-search';

function fakeCanvas() {
  const ctx: any = new Proxy({}, {
    get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : (k === 'canvas' ? fake : () => undefined)),
    set: (t: any, k: string, v: any) => { t[k] = v; return true; },
  });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}

describe('R1 図形の多いモデルを用紙のビューポートで描く', () => {
  test('25 万本の線がすべて窓の中でも投げない (省く図形が無いとき)', () => {
    const P = EntityProperties.of('1', '0', CadColor.byIndex(7), 'CONTINUOUS', 0.25);
    const N = 250_000, lines: CadLine[] = [];
    for (let i = 0; i < N; i++) { const x = (i % 500) * 2, y = Math.floor(i / 500) * 2; lines.push(new CadLine(new Point2D(x, y), new Point2D(x + 1, y + 1), P)); }
    const doc: any = DwgHelpers.finishDocument(lines as never[], {}, new Map(), {});
    const vp = new CadViewport(1, new Point2D(150, 105), 280, 190, new Point2D(500, 500), 1100);
    const layout = new PaperLayout([], new Bounds2D(0, 0, 297, 210), null, [vp], 297, 210);
    doc.paperLayouts = () => [layout];
    const r: any = new CadRenderer(fakeCanvas(), true);
    expect(() => r.render(doc, 0)).not.toThrow();
    expect(r._culledWeight || 0).toBe(0);   // 窓の外で省いた図形は無い (省かないときの道を通った)
  }, 120_000);
});

describe('R2 データの木の深い枝', () => {
  // 1 本道の木 (深さ depth)。行の要素 (el) は持たせ、開くと子の箱を作る
  function chain(depth: number) {
    const host = document.createElement('div');
    host.innerHTML = '<div class="dt-count"></div><div class="dt-body"></div>';
    document.body.appendChild(host);
    DataTreeState.host = host as any;
    DataTreeState.body = host.querySelector('.dt-body') as any;
    let v: unknown = 1;
    for (let i = 0; i < depth; i++) v = [v];
    return v;
  }
  test('上限は 256 段 (Chrome が落ちた 800 段より十分浅く、ふつうのデータの数十段より深い)', () => {
    expect(DATA_TREE_OPEN_DEPTH).toBe(256);
  });
  test('上限より深い枝は開かず偽を返し、案内を出す。浅い枝は開く', () => {
    chain(1);
    const mk = (d: number): any => { const el = document.createElement('div'); el.innerHTML = '<div class="dt-h"><span class="dt-tg">▸</span></div>'; DataTreeState.body!.appendChild(el); return { k: '0', v: [[1]], p: '[0]', d, el }; };
    const deep = mk(DATA_TREE_OPEN_DEPTH), shallow = mk(DATA_TREE_OPEN_DEPTH - 1);
    expect(DataOpen.setOpen(deep, true)).toBe(false);
    expect(deep.el.getAttribute('aria-expanded')).toBeNull();
    expect(DataTreeState.host!.querySelector('.dt-count')!.textContent).toContain('256 段より深い枝は開きません');
    expect(DataOpen.setOpen(shallow, true)).toBe(true);
    expect(shallow.el.getAttribute('aria-expanded')).toBe('true');
    expect(DataOpen.setOpen(deep, false)).toBe(true);   // 閉じるのはいつでも
  });
  test('検索の当たりへ開いていくとき、深すぎる所で止める (その下の行を作らない)', () => {
    chain(1);
    const nodes: any[] = [];
    for (let d = 0; d < DATA_TREE_OPEN_DEPTH + 5; d++) nodes.push({ k: '0', idx: true, v: [[1]], p: '', d, el: null });
    const el = document.createElement('div'); el.innerHTML = '<div class="dt-h"><span class="dt-tg">▸</span></div>';
    nodes[DATA_TREE_OPEN_DEPTH].el = el;
    // 深い所から始まる道 (上の段はもう開いている形): 最初の枝で止まり、子の行を作らない
    DataSearch.reveal(nodes.slice(DATA_TREE_OPEN_DEPTH));
    expect(el.getAttribute('aria-expanded')).toBeNull();
    expect(el.querySelector('.dt-k')).toBeNull();
  });
});
