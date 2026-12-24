// 【変更 0.558】24-data-tree.ts から分けた (中身は同じ)。ほかのファイルを import しない。
// -------------------------------------------------------------------------------------------------
// 【追加 0.479】LandXML (i-Construction の 3 次元設計データ。J-LandXML・LandXML 1.2) を見やすくする (作者の依頼)
//   ・木の上に概要 (規格の版・適用基準・作成ソフト・単位・座標系・線形・縦断・横断・座標点・面の数) を出す。
//   ・要素の名前に日本語の名前を灰色で添える (Alignment → 線形 など)。日本語の名前でも検索できる。
//   ・Property は「label = value」の 1 行にする (J-LandXML の追加の情報)。
//   中身は今までの XML と同じ木で、読み取りは DOMParser のまま。
// -------------------------------------------------------------------------------------------------
export const LandXml = {
  NAMES: {
    LandXML: '3 次元設計データ', Units: '単位', Metric: 'メートル法', Imperial: 'ヤード・ポンド法',
    CoordinateSystem: '座標系', Project: '工事', Application: '作成ソフト', Author: '作成者',
    Alignments: '線形の一覧', Alignment: '線形', CoordGeom: '平面線形', Line: '直線', Curve: '円弧', Spiral: '緩和曲線',
    IrregularLine: '折れ線', Chain: '線の並び', Start: '始点 (北・東)', End: '終点 (北・東)', Center: '中心 (北・東)', PI: '交点 (北・東)',
    StaEquation: '測点の付け替え', Profile: '縦断', ProfAlign: '縦断線形', ProfSurf: '縦断の地盤線', PVI: '縦断変化点 (測点・高さ)',
    ParaCurve: '縦断曲線 (放物線。測点・高さ)', CircCurve: '縦断曲線 (円。測点・高さ)', CrossSects: '横断の一覧', CrossSect: '横断',
    CrossSectSurf: '横断の地盤', DesignCrossSectSurf: '横断の計画', CrossSectPnt: '横断の点 (中心からの距離・高さ)',
    Superelevation: '片勾配', CgPoints: '座標点の一覧', CgPoint: '座標点 (北・東・高さ)', Surfaces: '面の一覧', Surface: '面',
    Definition: '面の定義', Pnts: '点の一覧', P: '点 (北・東・高さ)', Faces: '三角形の一覧', F: '三角形 (点の番号)',
    SourceData: '元のデータ', Breaklines: '分断線の一覧', Breakline: '分断線', Boundaries: '境界の一覧', Boundary: '境界',
    PntList2D: '点の並び (北・東)', PntList3D: '点の並び (北・東・高さ)', Feature: '追加の情報', Property: '項目',
    Roadways: '道路の一覧', Roadway: '道路', PlanFeatures: '平面の地物の一覧', PlanFeature: '平面の地物',
    Parcels: '区画の一覧', Parcel: '区画', Monuments: '標識の一覧', Monument: '標識', GradeModel: '計画面',
    Survey: '測量', Watersheds: '流域', PipeNetworks: '管路網', Volume: '土量',
    // J-LandXML (Ver.1.8 の仕様書の要素)
    AlignPIs: '交点の一覧', AlignPI: '交点 (IP)', Speeds: '速度の一覧', DesignSpeed: '設計速度', FullSuperelev: '片勾配の全幅',
    FullSuperSta: '片勾配のすりつけの終わりの測点', RunoffSta: 'すりつけの測点', BeginRunoffSta: 'すりつけの始まりの測点',
    BeginRunoutSta: '片勾配の始まりの測点', EndofRunoutSta: '片勾配の終わりの測点', StartofRunoutSta: '片勾配の始まりの測点',
    AdverseSE: '待ち勾配区間の有無'   // 【追加 0.1113】
  } as Record<string, string>,
  // J-LandXML の Property の label の日本語の名前 (仕様書で確かめられた名前だけ)
  PROPS: {
    applicationCriterion: '適用基準', projectPhase: '事業の段階', stratumMainData: '地層の主なデータ', differTP: 'T.P との差',
    alignmentRefs: '参照する線形', profAlignRefs: '参照する縦断線形', sta: '測点', tangentDirectionAngle: '接線の方向角',
    classification: '道路の規格', trafficVolume: '計画交通量', side: '左右', method: '線形の作り方', main: '主な間隔', sub: '細かい間隔',
    normalCrown: '標準の横断勾配', singleLaneRoad: '1 車線の道路', useSlopeList: '勾配の一覧を使う', slopeValue: '勾配の値 (測点・%)',
    widthLeftValue: '左の幅 (測点・幅)', widthRightValue: '右の幅 (測点・幅)', pavementClass: '舗装の区分', xSectType: '横断の種類',
    bulkingFactorL: '土量変化率 L (ほぐし)', bulkingFactorC: '土量変化率 C (締固め)', accountingLength: '計上延長',
    // 【追加 0.1113】J-LandXML Ver.1.8 (令和 8 年 7 月) の「フィーチャによる拡張一覧」で、名前の無かったもの。codeCriterion は 1.8 で
    //   「工事工種体系適用年月」(工事工種体系ツリーコードデータのファイル名の 202604_01 など) と決まったので直した (0.1112 までは「コードの基準」)
    codeCriterion: '工事工種体系適用年月', codeL0: 'L0 体系管理番号', codeL1: 'L1 体系管理番号', codeL2: 'L2 体系管理番号',
    codeL3: 'L3 体系管理番号', codeL4: 'L4 体系管理番号', itemAnswer: '回答番号', item: '数量区分', constructionClass: '施工区分',
    clearance: '建築限界', heightType: '鉛直方向の高さのタイプ', length: '長さ (法面長・舗装幅)', A: 'クロソイドパラメータ',
    type: '接合タイプ (open・close)', class: '基準点・水準点の種類', designGmType: '構築物の情報', clOffset: 'CL 離れ', fhOffset: '計画高との高低差',
    controlSect: '管理断面', targetPntID: '目標座標の名前', rounding: 'ラウンディング距離', startSta: '開始の累加距離標', endSta: '終了の累加距離標',
    upper: '上側の土質区分', lower: '下側の土質区分', areaList: 'サーフェスの領域 (点の ID)'
  } as Record<string, string>,
  // J-LandXML の名前の値 (Feature の name・Surface の desc・横断の面の name) の日本語の名前
  VALUES: {
    Horizontal: '平面線形の作り方', Interval: '測点の間隔', SuperelevationConfig: '片勾配の設定', WideningList: '拡幅の一覧', SlopeList: '勾配の一覧',
    ReverseCrown: '勾配の変化点', FlatSta: '横断勾配の反転位置 (勾配 0 の測点)', IntermediatePnts: '中間点', WidthStakePnts: '幅杭', AreaPnts: 'サーフェスの領域', Formation: '施工基面',
    material: '材料', Carriageway: '車道', CenterStrip: '中央帯', MarginalStrip: '側帯', Pavement: '舗装', SlopeFill: '盛土ののり面', SubBase: '路盤',
    SubGrade: '路床', ExistingGround: '現況地盤', FinishedGrade: '仕上げ面', Excavation: '掘削', TargetPnts: '標定点',
    // 【追加 0.1113】J-LandXML Ver.1.8 の Feature の name と、横断の面の name (数量の要素種別。表 4-4)
    xSection: '横断の情報', StandardCrossSection: '標準横断',
    areaFill: '盛土', areaCut: '掘削', areaExcavation: '床掘工', areaBackfill: '埋戻し工', SlopeCut: '切土ののり面'
  } as Record<string, string>,
  // 【追加 0.875】Property の label に添える日本語。hint (0.859) と同じに、表は「自分の持ち物」だけを引く。0.874 までは木の行と検索が
  // PROPS を素で引き、label が constructor・toString のとき、Object から継いだ関数の中身が行に出た (0.848 のレビュー B7)
  prop(label: string) { return Object.hasOwn(LandXml.PROPS, label) ? LandXml.PROPS[label] : ''; },
  // 要素の名前に添える日本語 (要素の名前と、name・desc の値の分)
  hint(el: Element) {
    // 【修正 0.859】表は「自分の持ち物」だけを引く。0.858 までは要素名や name が constructor・toString のとき、Object から継いだ関数が返り、
    //   その中身 (function Object() { … }) が画面に出た (0.495 のレビュー V9)
    const own = (t: Record<string, string>, k: string) => Object.hasOwn(t, k) ? t[k] : '';
    const base = own(LandXml.NAMES, el.localName);
    const v = own(LandXml.VALUES, el.getAttribute('name') || '') || own(LandXml.VALUES, el.getAttribute('desc') || '');
    return base && v ? base + ' (' + v + ')' : (base || v);
  },
  // LandXML の文書なら概要の [名前, 値] を返す (違えば null)
  summary(doc: Document): [string, string][] | null {
    const root = doc.documentElement;
    if (!root || root.localName !== 'LandXML') return null;
    const all = Array.from(doc.getElementsByTagName('*'));
    const cnt = new Map<string, number>();
    const first = new Map<string, Element>();
    for (const e of all) {
      const n = e.localName;
      cnt.set(n, (cnt.get(n) || 0) + 1);
      if (!first.has(n)) first.set(n, e);
    }
    const out: [string, string][] = [];
    // 要素 n (最初のもの) の属性 names の値を ・ でつなぐ
    const at = (n: string, ...names: string[]) => { const e = first.get(n); return e ? names.map(a => e.getAttribute(a)).filter(Boolean).join(' ・ ') : ''; };
    const ver = root.getAttribute('version') || (/LandXML-([\d.]+)/.exec(root.namespaceURI || '') || [])[1] || '';
    out.push(['規格', 'LandXML ' + ver]);
    const crit = all.find(e => e.localName === 'Property' && e.getAttribute('label') === 'applicationCriterion');
    if (crit) out.push(['適用基準', (crit.getAttribute('value') || '').replace(/^MlitLandXmlVer\.?/, 'J-LandXML Ver.')]);
    if (first.has('Project')) out.push(['工事', at('Project', 'name')]);
    if (first.has('Application')) out.push(['作成ソフト', at('Application', 'name', 'manufacturer', 'version')]);
    const m = first.get('Metric') || first.get('Imperial');
    if (m) out.push(['単位', [m.getAttribute('linearUnit'), m.getAttribute('angularUnit')].filter(Boolean).join(' ・ ')]);
    if (first.has('CoordinateSystem')) out.push(['座標系', at('CoordinateSystem', 'name', 'horizontalDatum', 'verticalDatum', 'epsgCode')]);
    const n = (k: string) => (cnt.get(k) || 0).toLocaleString('ja-JP');   // その要素の数を桁区切りの文字に
    const parts: [string, string][] = [['Alignment', '線形'], ['ProfAlign', '縦断線形'], ['CrossSect', '横断'], ['CgPoint', '座標点'], ['Surface', '面']];
    const have = parts.filter(([k]) => cnt.get(k)).map(([k, jp]) => jp + ' ' + n(k));
    if (have.length) out.push(['中身', have.join(' ・ ')]);
    if (cnt.get('P') || cnt.get('F')) out.push(['面の点と三角形', '点 ' + n('P') + ' ・ 三角形 ' + n('F')]);
    return out.filter(r => r[1].trim());
  },
  // LandXML の概要 (名前・座標系・線形の数など) を表の箱にする
  box(rows: [string, string][]) {
    const d = document.createElement('div');
    d.className = 'dt-lx';
    d.setAttribute('role', 'group');
    d.setAttribute('aria-label', 'LandXML の概要');
    for (const [k, v] of rows) {
      const r = document.createElement('div');
      const a = document.createElement('span'), b = document.createElement('span');
      a.className = 'dt-lx-k';
      a.textContent = k;
      b.textContent = v;
      r.append(a, b);
      d.appendChild(r);
    }
    return d;
  }
};
