// @vitest-environment happy-dom
// 【追加 0.859】0.802 のレビューの再検討で「実装すべき」に変えた、画面まわりの直しの試験。
import { describe, expect, test, vi } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { LandXml } from '../../src/app/formats/landxml/landxml-summary';
import { pdfEdgeOffset } from '../../src/app/formats/pdf/pdf-view';
import { Jpx } from '../../src/app/formats/image/jpx';

const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + xml + '</LandXML>', 'application/xml');
const align = (inner: string) => LandXmlDraw.read(parse('<Alignments><Alignment name="a" length="100" staStart="0"><CoordGeom><Line><Start>0 0</Start><End>0 100</End></Line></CoordGeom>' + inner + '</Alignment></Alignments>')).aligns[0];

describe('LandXML', () => {
  test('720-001 横断の現況地盤は PntList2D (距離と標高の組) でも読む', () => {
    const a = align('<CrossSects><CrossSect sta="20"><CrossSectSurf name="現況"><PntList2D>-10 5.5 0 6 10 5.8</PntList2D></CrossSectSurf>' +
      '<DesignCrossSectSurf name="計画"><CrossSectPnt>-5 6</CrossSectPnt><CrossSectPnt>5 6</CrossSectPnt></DesignCrossSectSurf></CrossSect></CrossSects>');
    const surfs = a.sects[0].surfs;
    expect(surfs.map((s: any) => s.name)).toEqual(['現況', '計画']);          // 0.858 までは「計画」だけ
    expect(surfs[0].pts).toEqual([[-10, 5.5], [0, 6], [10, 5.8]]);
    expect(surfs[0].design).toBe(false);
  });
  test('723-008 縦断の地盤線は PntList2D ごとに別の線', () => {
    const a = align('<Profile><ProfSurf name="現況"><PntList2D>0 10 20 11</PntList2D><PntList2D>60 12 100 13</PntList2D></ProfSurf></Profile>');
    const g = a.profs.filter((p: any) => p.ground);
    expect(g.map((p: any) => p.pts)).toEqual([[[0, 10], [20, 11]], [[60, 12], [100, 13]]]);   // 0.858 までは 4 点の 1 本 (20〜60 の間にも線)
  });
  test('0495-V9 要素名が Object の継いだ名前でも、添える日本語は空', () => {
    const d = new DOMParser().parseFromString('<r><constructor name="toString"/><Alignment/></r>', 'application/xml');
    expect(LandXml.hint(d.documentElement.children[0])).toBe('');
    expect(LandXml.hint(d.documentElement.children[1])).not.toBe('');
  });
});

describe('PDF', () => {
  test('680-015 端から送った先のページは、そのページの寸法で上端・下端に合わせる', () => {
    // 画面 800 × 600。幅合わせの A4 縦 (595 × 842) から A3 横 (1191 × 842) へ
    const W = 800, H = 600;
    const a4 = pdfEdgeOffset({ width: 595, height: 842 }, 0, 768 / 595, W, H, 0, 1);
    const a3 = pdfEdgeOffset({ width: 1191, height: 842 }, 0, 768 / 1191, W, H, 0, 1);
    expect(a4.ty).toBeCloseTo(842 * 768 / 595 / 2 + 16 - 300, 6);   // 縦に長い: 上端から
    expect(a3.ty).toBe(0);                                          // 画面に収まるページは真ん中 (0.858 までは A4 の値 259 のままで、下へずれた)
    expect(pdfEdgeOffset({ width: 595, height: 842 }, 0, 768 / 595, W, H, 0, -1).ty).toBeCloseTo(-a4.ty, 6);   // 前のページは下端から
    expect(pdfEdgeOffset({ width: 595, height: 842 }, 90, 1, W, H, 500, 1)).toEqual({ tx: 842 / 2 + 16 - 400, ty: 595 / 2 + 16 - 300 });   // 回したページは幅と高さを入れ替え、横の位置も収める
  });
});

describe('JPEG 2000', () => {
  test('X09 取り消された前の読み込みを覚えていても、今の呼び出しが有効なら作り直す', async () => {
    const file = new Blob(['x']);
    const png = new Blob(['png']);
    let calls = 0;
    const spy = vi.spyOn(Jpx, '_toPng').mockImplementation(async (_f: Blob, _m: number, stale?: () => boolean) => {
      calls++;
      if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
      return png;
    });
    try {
      const first = Jpx.toPng(file, { stale: () => true });      // 前の表示 (もう取り消し済み)
      const second = Jpx.toPng(file, { stale: () => false });    // 戻ってきた表示。覚えてある Promise を受け取る
      await expect(first).rejects.toMatchObject({ name: 'AbortError' });
      await expect(second).resolves.toBe(png);                   // 0.858 までは AbortError
      expect(calls).toBe(2);
      const third = Jpx.toPng(file, { stale: () => true });      // 取り消し済みの呼び出しは作り直さない
      await expect(third).resolves.toBe(png);                    // (成功した結果は覚えてあるので、そのまま返る)
    } finally { spy.mockRestore(); Jpx.cache.clear(); }
  });
});
