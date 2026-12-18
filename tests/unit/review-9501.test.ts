// @vitest-environment happy-dom
// 【追加 0.9501】速さ 17 巡目の 2 回目。
//   R1 LandXML の一覧の縮小画像を、面 (Pnts・Faces) を流し読みで数にして描く (LandXmlDraw.thumbFile)。文書全体を DOM にしていた
//      0.9491 まで (LandXmlDraw.thumb) と同じ描き方 (canvas への命令の並び) になること。
//   R2 DGN V8 の無限に伸びた補助線の除きで、図形の広がりを 1 度だけ求める (除く線は前と同じ)。
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

// canvas の 2D の命令を記録する偽物
function recCanvas() {
  const log: string[] = [];
  const r = (v: unknown) => typeof v === 'number' ? v.toFixed(6) : String(v);
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(_t, k) {
      if (k === 'canvas') return cv;
      if (k === 'measureText') return (s: string) => ({ width: s.length * 5 });
      return (...a: unknown[]) => { log.push(String(k) + '(' + a.map(r).join(',') + ')'); };
    },
    set(_t, k, v) { log.push(String(k) + '=' + r(v)); return true; },
  });
  const cv = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { cv, log };
}
const NS = 'http://www.landxml.org/schema/LandXML-1.2';
function sample(faces: number, ids: 'seq' | 'odd') {
  const pts: string[] = [], fs: string[] = [];
  const id = (i: number) => ids === 'seq' ? String(i + 1) : 'p' + (i * 7 + 3);
  for (let i = 0; i < 40; i++) pts.push(`<P id="${id(i)}">${(1000 + i * 3.25).toFixed(3)} ${(2000 + (i % 7) * 4.5).toFixed(3)} ${(10 + i / 10).toFixed(2)}</P>`);
  for (let i = 0; i < faces; i++) fs.push(`<F${i % 9 === 4 ? ' i="1"' : ''}>${id(i % 38)} ${id((i % 38) + 1)} ${id((i % 38) + 2)}</F>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<LandXML xmlns="${NS}"><Units><Metric linearUnit="meter"/></Units>
<CgPoints><CgPoint name="A">1001 2001 5</CgPoint><CgPoint name="B">1050 2030</CgPoint></CgPoints>
<Alignments><Alignment name="L1" staStart="0" length="100"><CoordGeom><Line><Start>1000 2000</Start><End>1100 2040</End></Line></CoordGeom>
<CrossSects><CrossSect sta="10"><CrossSectSurf name="g"><CrossSectPnt>-5 1</CrossSectPnt><CrossSectPnt>6 2</CrossSectPnt></CrossSectSurf></CrossSect></CrossSects></Alignment></Alignments>
<Surfaces><Surface name="S1"><Definition surfType="TIN"><Pnts>${pts.join('\n')}</Pnts><Faces>${fs.join('\n')}</Faces></Definition></Surface></Surfaces></LandXML>`;
}

describe('LandXML の縮小画像を流し読みで (0.9501)', () => {
  for (const [faces, ids] of [[60, 'seq'], [60, 'odd'], [0, 'seq']] as const) {
    test(`三角形 ${faces}・番号 ${ids}: DOM 全体から描いたときと同じ命令`, async () => {
      const text = sample(faces, ids);
      const a = recCanvas(), b = recCanvas();
      expect(LandXmlDraw.thumb(text, a.cv, 120)).toBe(true);
      expect(await LandXmlDraw.thumbFile(new File([text], 'x.xml'), b.cv, 120)).toBe(true);
      expect(b.log.length).toBeGreaterThan(20);
      expect(b.log).toEqual(a.log);
    });
  }
  test('XML として読めない・止めたときは false', async () => {
    expect(await LandXmlDraw.thumbFile(new File(['<LandXML><Pnts><P>1 2</P></Pnts><a></LandXML>'], 'x.xml'), recCanvas().cv, 120)).toBe(false);
    expect(await LandXmlDraw.thumbFile(new File([sample(10, 'seq')], 'x.xml'), recCanvas().cv, 120, () => false)).toBe(false);
  });
});
