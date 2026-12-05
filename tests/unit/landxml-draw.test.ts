// @vitest-environment happy-dom
// 【追加 0.480】LandXML の図 (src/app/formats/landxml/landxml-draw.ts) の読み取りの単体試験。描いた見た目は画面で見る。
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + xml + '</LandXML>', 'application/xml');
const read = (xml: string) => LandXmlDraw.read(parse(xml));

describe('LandXML の図: 平面', () => {
  test('直線は北・東の順を [東, 北] にし、測点の長さを合わせる', () => {
    const m = read('<Alignments><Alignment name="a" length="100" staStart="0"><CoordGeom><Line><Start>1000 2000</Start><End>1000 2100</End></Line></CoordGeom></Alignment></Alignments>');
    expect(m.aligns[0].plan).toEqual([[2000, 1000], [2100, 1000]]);
    expect(m.aligns[0].total).toBeCloseTo(100, 6);
  });
  test('円弧は回る向きで 5 度ごとに点を作り、始点と終点を通る', () => {
    // 中心 (0,0)・半径 10。東 (10,0) から北 (0,10) へ、左回り
    const m = read('<Alignments><Alignment name="a"><CoordGeom><Curve rot="ccw" radius="10"><Start>0 10</Start><Center>0 0</Center><End>10 0</End></Curve></CoordGeom></Alignment></Alignments>');
    const p = m.aligns[0].plan;
    expect(p.length).toBe(19);
    expect(p[0]).toEqual([10, 0]);
    expect(p[p.length - 1]).toEqual([0, 10]);
    expect(Math.hypot(p[9][0], p[9][1])).toBeCloseTo(10, 6);
    // 右回りなら北から東へ回る (反対側を通る)
    const m2 = read('<Alignments><Alignment name="a"><CoordGeom><Curve rot="cw" radius="10"><Start>10 0</Start><Center>0 0</Center><End>0 10</End></Curve></CoordGeom></Alignment></Alignments>');
    const q = m2.aligns[0].plan;
    expect(q[0]).toEqual([0, 10]);
    expect(q[q.length - 1]).toEqual([10, 0]);
    expect(q[9][0]).toBeGreaterThan(0);
    expect(q[9][1]).toBeGreaterThan(0);
  });
  test('緩和曲線は交点を通る 2 次曲線で 12 分割する', () => {
    const m = read('<Alignments><Alignment name="a"><CoordGeom><Spiral><Start>0 0</Start><PI>0 10</PI><End>5 10</End></Spiral></CoordGeom></Alignment></Alignments>');
    expect(m.aligns[0].plan.length).toBe(13);
  });
  test('座標点と面 (TIN) の辺は重なりを 1 本にする。見えない三角形は飛ばす', () => {
    const m = read('<CgPoints><CgPoint name="BM1" code="BM">10 20 5.5</CgPoint></CgPoints>' +
      '<Surfaces><Surface name="s"><Definition surfType="TIN"><Pnts><P id="1">0 0 1</P><P id="2">0 10 1</P><P id="3">10 0 1</P><P id="4">10 10 1</P></Pnts>' +
      '<Faces><F>1 2 3</F><F>2 4 3</F><F i="1">1 2 4</F></Faces></Definition></Surface></Surfaces>');
    expect(m.cg).toEqual([{ name: 'BM1', code: 'BM', p: [20, 10], z: 5.5 }]);
    expect(m.tinFaces).toBe(2);
    expect((m.tin.match(/M/g) || []).length).toBe(5);   // 三角形 2 つの辺 6 本のうち、共有の 1 本をまとめて 5 本
  });
});

describe('LandXML の図: 縦断・横断', () => {
  test('縦断曲線は前後の線の上の点から 2 次曲線で作り、PVI の高さの下を通る', () => {
    const m = read('<Alignments><Alignment name="a"><Profile><ProfAlign name="p"><PVI>0 10</PVI><ParaCurve length="20">50 12</ParaCurve><PVI>100 10</PVI></ProfAlign>' +
      '<ProfSurf name="g"><PntList2D>0 9.5 50 10.5 100 9.8</PntList2D></ProfSurf></Profile></Alignment></Alignments>');
    const [design, ground] = m.aligns[0].profs;
    expect(design.ground).toBe(false);
    expect(design.pts[0]).toEqual([0, 10]);
    expect(design.pts.length).toBe(1 + 17 + 1);
    expect(design.pts[1][0]).toBeCloseTo(40, 6);
    expect(Math.max(...design.pts.map(p => p[1]))).toBeLessThan(12);   // 縦断曲線で頂点は丸まる
    expect(ground.ground).toBe(true);
    expect(ground.pts).toEqual([[0, 9.5], [50, 10.5], [100, 9.8]]);
  });
  test('横断は測点ごとに計画と現況の面を分ける', () => {
    const m = read('<Alignments><Alignment name="a"><CrossSects><CrossSect name="No.1" sta="20">' +
      '<DesignCrossSectSurf name="Carriageway" side="left"><CrossSectPnt>0 10</CrossSectPnt><CrossSectPnt>-3.5 9.9</CrossSectPnt></DesignCrossSectSurf>' +
      '<CrossSectSurf name="ExistingGround"><CrossSectPnt>-5 9</CrossSectPnt><CrossSectPnt>5 9.2</CrossSectPnt></CrossSectSurf></CrossSect></CrossSects></Alignment></Alignments>');
    const s = m.aligns[0].sects[0];
    expect(s.sta).toBe(20);
    expect(s.name).toBe('No.1');
    expect(s.surfs.map(f => [f.name, f.design, f.pts.length])).toEqual([['Carriageway', true, 2], ['ExistingGround', false, 2]]);
  });
});

describe('LandXML の図: 判定と表示', () => {
  test('根の要素が LandXML の文書だけ「図」にする', () => {
    expect(LandXmlDraw.isLandXml('<?xml version="1.0"?>\n<!-- c -->\n<LandXML xmlns="x">')).toBe(true);
    expect(LandXmlDraw.isLandXml('<constdata><a/></constdata>')).toBe(false);
  });
  test('描ける部分がないときは理由を出し、あれば帯と図を作る (textContent だけで作る)', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    LandXmlDraw.show(host, '<LandXML><Units/></LandXML>');
    expect(host.textContent).toContain('図に描けるものがありません');
    LandXmlDraw.show(host, '<LandXML><Alignments><Alignment name="x"><CoordGeom><Line><Start>0 0</Start><End>0 100</End></Line></CoordGeom></Alignment></Alignments></LandXML>');
    expect(host.querySelector('.ld-bar')).not.toBeNull();
    expect(host.querySelectorAll('.ld-align').length).toBe(1);
    const tabs = Array.from(host.querySelectorAll('.ld-bar button')).slice(0, 5) as HTMLButtonElement[];
    expect(tabs.map(b => b.textContent)).toEqual(['平面', '3D', '地図', '縦断', '横断']);
    expect(tabs.map(b => b.disabled)).toEqual([false, true, false, true, true]);   // 面が無いので 3D は押せない。縦断・横断も無い
    LandXmlDraw.dispose();
    host.remove();
  });
});

describe('LandXML の図: 3D と地図の重ね描き (0.484)', () => {
  const TIN = '<Surfaces><Surface name="s"><Definition surfType="TIN"><Pnts><P id="1">0 0 10</P><P id="2">0 100 12</P><P id="3">100 0 14</P><P id="4">100 100 16</P></Pnts>' +
    '<Faces><F>1 2 3</F><F>2 4 3</F></Faces></Definition></Surface></Surfaces>';
  const LINE = '<Alignments><Alignment name="a" staStart="0"><CoordGeom><Line><Start>0 0</Start><End>100 0</End></Line></CoordGeom>' +
    '<Profile><ProfAlign name="p"><PVI>0 11</PVI><PVI>100 15</PVI></ProfAlign></Profile></Alignment></Alignments>';
  test('小さな面も WebGL 用にし、高さは最低を 0 にする。線形には縦断の計画の高さを付ける', () => {
    const m = read(TIN + LINE);
    expect(m.gl.length).toBe(1);
    expect(m.gl[0].nTri).toBe(2);
    expect(m.zBase).toBe(10);
    expect(Array.from(m.gl[0].pos.slice(0, 3)).map(v => Math.abs(v))).toEqual([0, 0, 0]);   // 点 1 は原点 (北を下向きにするので -0 になる)
    const sc = LandXmlDraw.scene(m);
    expect(sc.zr).toEqual([0, 6]);
    expect(sc.lines[0].z).not.toBeNull();
    expect((sc.lines[0].z || []).map(v => Math.round(v * 100) / 100)).toEqual([11, 15]);   // 始点 (測点 0) と終点 (測点 100)
  });
  test('面が無ければ 3D は押せない。地図は平面があれば押せる', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    LandXmlDraw.show(host, '<LandXML>' + LINE + '</LandXML>');
    const b = Array.from(host.querySelectorAll('.ld-bar button')).slice(0, 5) as HTMLButtonElement[];
    expect(b.map(x => x.disabled)).toEqual([false, true, false, false, true]);   // 3D (面なし) と横断 (なし) は押せない。縦断はある
    LandXmlDraw.dispose();
    host.remove();
  });
  const showTab = (cs: string, tab: 'map' | 'd3') => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    LandXmlDraw.tab = tab;
    LandXmlDraw.show(host, '<LandXML>' + cs + TIN + LINE + '</LandXML>');
    const t = host.textContent || '';
    LandXmlDraw.dispose();
    host.remove();
    LandXmlDraw.tab = 'plan';
    return t;
  };
  test('地図に重ねられないときは理由を出す (座標系が分からない・旧日本測地系・オフライン)', () => {
    expect(showTab('<CoordinateSystem name="どこか"/>', 'map')).toContain('座標系が平面直角座標');
    expect(showTab('<CoordinateSystem name="x" epsgCode="30169" horizontalDatum="TD"/>', 'map')).toContain('旧日本測地系');
    expect(showTab('<CoordinateSystem name="JGD2011 / Japan Plane Rectangular CS IX"/>', 'map')).toContain('標準地図');   // 重ねられる (背景の切り替えが出る。この試験の環境では地図の部品がうまく動かなくても、理由が出るだけで落ちない)
    const online = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try { expect(showTab('<CoordinateSystem name="x" epsgCode="6676"/>', 'map')).toContain('オフラインのため、地図は表示できません'); }
    finally { if (online) Object.defineProperty(Navigator.prototype, 'onLine', online); delete (navigator as unknown as Record<string, unknown>).onLine; }
  });
  test('WebGL2 が無い環境の 3D は、理由を出して落ちない', () => {
    expect(showTab('', 'd3')).toContain('3D を描けません');
  });
});

describe('LandXML の図: 実データの確かめからの直し (0.755)', () => {
  test('CoordGeom が無く、交点 (AlignPI) だけの線形は、交点を結んだ折れ線にして知らせる', () => {
    const m = read('<Alignments><Alignment name="SR658  " length="300" staStart="1000"><AlignPIs>' +
      '<AlignPI><PI code="1" name="2">1000 2000</PI><Station>1000</Station></AlignPI>' +
      '<AlignPI><PI code="1" name="4">1100 2100</PI><InSpiral><Spiral length="10"><Start/><PI/><End/></Spiral></InSpiral></AlignPI>' +
      '<AlignPI><PI code="1" name="6">1100 2300</PI></AlignPI></AlignPIs></Alignment></Alignments>');
    expect(m.aligns[0].plan).toEqual([[2000, 1000], [2100, 1100], [2300, 1100]]);   // 入れ子の空の PI (座標なし) は飛ばす
    expect(m.notes.join()).toContain('交点 (PI) を結んだ折れ線');
    expect(LandXmlDraw.avail(m).plan).toBe(true);
  });
  test('Stage は 1 画素の長さを --ld-px に入れる (文字の縁取りが拡大しても太くならない)', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    LandXmlDraw.show(host, '<LandXML><Alignments><Alignment name="x"><CoordGeom><Line><Start>0 0</Start><End>0 100</End></Line></CoordGeom></Alignment></Alignments></LandXML>');
    const svg = host.querySelector('.ld-svg') as SVGElement | null;
    expect(svg).not.toBeNull();
    expect(Number(svg ? svg.style.getPropertyValue('--ld-px') : 'x')).toBeGreaterThan(0);
    LandXmlDraw.dispose();
    host.remove();
  });
});
