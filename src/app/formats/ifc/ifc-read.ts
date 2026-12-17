// =================================================================================================
// 【追加 0.543】IFC (ISO 16739、IFC2x3・IFC4・IFC4x3) の読み取り (IfcRead): 形状は読まず、属性と階層だけを取り出す
//
// IFC は STEP (ISO 10303-21) の文字なので自前で読める。形状 (web-ifc の wasm が要る) はここでは扱わない (0.590 から formats/ifc/ifc-geom)。
//   ・ファイルは流し読みする。座標や面などの形状の行は数えるだけで捨てる (数百 MB でも持たないように)。
//   ・行の中身 (引数) は、使うときに初めて読む。
//   ・階層は IfcRelAggregates・IfcRelNests・IfcRelContainedInSpatialStructure・IfcRelVoidsElement から作る。
//   ・プロパティ・数量・材料・分類は IfcRelDefinesByProperties・IfcRelDefinesByType・IfcRelAssociates* から引く。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================
import { readerContext, streamBytes } from '../../../common/reader-context';   // 【追加 0.571】
import { IFC_DETAIL_ROWS, IFC_DETAIL_SECTIONS, IFC_ENTITIES, IFC_TYPE_COUNTS, IFC_YIELD_BYTES } from '../../../common/limits';
import { p21DecodeStepString } from '../../../cad-engine/p21-text';

export type IfcVal = string | number | boolean | null | { ref: number } | { en: string } | { ty: string; v: IfcVal } | IfcVal[];

// 形状と見た目の行。数えるだけで持たない (属性の表示には要らず、大きなファイルでは大半がこれ)
const DROP = new Set(('IFCCARTESIANPOINT IFCDIRECTION IFCVECTOR IFCAXIS1PLACEMENT IFCAXIS2PLACEMENT2D IFCAXIS2PLACEMENT3D IFCLOCALPLACEMENT IFCGRIDPLACEMENT ' +
  'IFCPOLYLOOP IFCFACE IFCFACEBOUND IFCFACEOUTERBOUND IFCCONNECTEDFACESET IFCCLOSEDSHELL IFCOPENSHELL IFCFACETEDBREP IFCFACEBASEDSURFACEMODEL IFCSHELLBASEDSURFACEMODEL ' +
  'IFCADVANCEDFACE IFCADVANCEDBREP IFCORIENTEDEDGE IFCEDGECURVE IFCEDGELOOP IFCVERTEXPOINT ' +
  'IFCPOLYLINE IFCLINE IFCCIRCLE IFCELLIPSE IFCTRIMMEDCURVE IFCCOMPOSITECURVE IFCCOMPOSITECURVESEGMENT IFCINDEXEDPOLYCURVE IFCBSPLINECURVEWITHKNOTS IFCBSPLINESURFACEWITHKNOTS ' +
  'IFCCARTESIANPOINTLIST2D IFCCARTESIANPOINTLIST3D IFCTRIANGULATEDFACESET IFCPOLYGONALFACESET IFCINDEXEDPOLYGONALFACE IFCINDEXEDPOLYGONALFACEWITHVOIDS ' +
  'IFCEXTRUDEDAREASOLID IFCREVOLVEDAREASOLID IFCSWEPTDISKSOLID IFCFIXEDREFERENCESWEPTAREASOLID IFCBOOLEANRESULT IFCBOOLEANCLIPPINGRESULT IFCPOLYGONALBOUNDEDHALFSPACE IFCHALFSPACESOLID IFCPLANE ' +
  'IFCCURVEBOUNDEDPLANE IFCBOUNDINGBOX IFCGEOMETRICSET IFCGEOMETRICCURVESET IFCMAPPEDITEM IFCREPRESENTATIONMAP IFCCARTESIANTRANSFORMATIONOPERATOR3D IFCCARTESIANTRANSFORMATIONOPERATOR2D ' +
  'IFCSHAPEREPRESENTATION IFCTOPOLOGYREPRESENTATION IFCPRODUCTDEFINITIONSHAPE IFCPRODUCTREPRESENTATION IFCSTYLEDREPRESENTATION IFCMATERIALDEFINITIONREPRESENTATION ' +
  'IFCARBITRARYCLOSEDPROFILEDEF IFCARBITRARYPROFILEDEFWITHVOIDS IFCRECTANGLEPROFILEDEF IFCRECTANGLEHOLLOWPROFILEDEF IFCCIRCLEPROFILEDEF IFCCIRCLEHOLLOWPROFILEDEF IFCISHAPEPROFILEDEF IFCLSHAPEPROFILEDEF IFCTSHAPEPROFILEDEF IFCUSHAPEPROFILEDEF IFCCSHAPEPROFILEDEF IFCDERIVEDPROFILEDEF IFCCOMPOSITEPROFILEDEF ' +
  'IFCSTYLEDITEM IFCPRESENTATIONSTYLEASSIGNMENT IFCSURFACESTYLE IFCSURFACESTYLERENDERING IFCSURFACESTYLESHADING IFCCOLOURRGB IFCCOLOURRGBLIST IFCINDEXEDCOLOURMAP IFCCURVESTYLE IFCCURVESTYLEFONT IFCCURVESTYLEFONTANDSCALING IFCCURVESTYLEFONTPATTERN IFCDRAUGHTINGPREDEFINEDCOLOUR IFCDRAUGHTINGPREDEFINEDCURVEFONT IFCFILLAREASTYLE IFCFILLAREASTYLEHATCHING IFCTEXTSTYLE IFCTEXTSTYLEFONTMODEL IFCTEXTSTYLEFORDEFINEDFONT IFCTEXTLITERALWITHEXTENT ' +
  'IFCPRESENTATIONLAYERASSIGNMENT IFCPRESENTATIONLAYERWITHSTYLE IFCGEOMETRICREPRESENTATIONCONTEXT IFCGEOMETRICREPRESENTATIONSUBCONTEXT ' +
  'IFCRELSPACEBOUNDARY IFCRELSPACEBOUNDARY1STLEVEL IFCRELSPACEBOUNDARY2NDLEVEL IFCRELCONNECTSELEMENTS IFCRELCONNECTSPATHELEMENTS IFCRELCONNECTSPORTS IFCRELCONNECTSPORTTOELEMENT IFCCONNECTIONSURFACEGEOMETRY IFCCONNECTIONCURVEGEOMETRY').split(' '));

const NO_MESH = /^IFC(REL|PROPERTY|OPENINGELEMENT|OPENINGSTANDARDCASE|VOIDINGFEATURE|SPACE$)/;   // 【追加 0.590】

/** 【追加 0.8031】注釈・文字列の外で意味のある字 (; ' /) */
const FEED_RE = /[;'/]/g;
/** 流し読み: 文字の断片を渡すと、文 (; まで) ごとに一覧へ入れる。文字列と注釈の中の ; では切らない */
export class IfcScanner {
  ents = new Map<number, { type: string; raw: string }>();
  counts = new Map<string, number>();
  shapes = new Set<number>();   // 【追加 0.590】IfcProductDefinitionShape の番号 (形状を持つ物を見分ける。行そのものは持たない)
  head: { desc: IfcVal[]; name: IfcVal[]; schema: string } = { desc: [], name: [], schema: '' };
  total = 0;
  over = false;      // 持てる行数を超えた
  private carry = '';
  private prev = 0;
  private inStr = false;
  private inNote = false;
  // 文字の断片を受け、文 (; で終わる) に切って stmt に渡す。文字列と注釈の中の ; は区切りにしない
  // 【変更 0.8031】1 字ずつ見ず、次の ; ' / (注釈の中は */、文字列の中は ') まで indexOf と正規表現で跳ぶ。文が断片の中に収まるときは
  //   文の文字列を作らず、断片の位置のまま stmt に渡す (形状の行は数えるだけなので、切り出しも要らない)。0.8030 までは 1 字ずつ見て、
  //   文ごとに「持ち越し + 切り出し」の文字列を作っていた。区切り方は前と同じ
  feed(chunk: string) {
    let start = 0, i = 0;
    const n = chunk.length;
    let prev = this.prev;   // 注釈の印 (/* と */) が断片の境目で割れても見つかるよう、1 つ前の文字 (/ か * だけ意味がある) を持ち越す
    let inNote = this.inNote, inStr = this.inStr;
    const re = FEED_RE;
    while (i < n) {
      if (inNote) {
        if (prev === 0x2A && chunk.charCodeAt(i) === 0x2F) { inNote = false; prev = 0; i++; continue; }
        const q = chunk.indexOf('*/', i);
        if (q < 0) { prev = chunk.charCodeAt(n - 1); i = n; break; }
        inNote = false; prev = 0; i = q + 2;
        continue;
      }
      if (inStr) {
        const q = chunk.indexOf("'", i);
        if (q < 0) { i = n; break; }
        inStr = false; i = q + 1;   // '' は閉じて開くのと同じ。閉じた後の 1 つ前の文字は無し (prev = 0 のまま)
        continue;
      }
      if (prev === 0x2F && chunk.charCodeAt(i) === 0x2A) { inNote = true; prev = 0; i++; continue; }
      re.lastIndex = i;
      const m = re.exec(chunk);
      if (!m) { prev = chunk.charCodeAt(n - 1); i = n; break; }
      const j = m.index, c = chunk.charCodeAt(j);
      i = j + 1;
      if (c === 0x27) { inStr = true; prev = 0; }
      else if (c === 0x2F) prev = 0x2F;
      else {   // ;
        prev = 0x3B;
        if (this.carry) { const s = this.carry + chunk.slice(start, j); this.carry = ''; this.stmt(s, 0, s.length); }
        else this.stmt(chunk, start, j);
        start = j + 1;
      }
    }
    this.inNote = inNote; this.inStr = inStr;
    this.prev = prev;
    this.carry += chunk.slice(start);
  }
  // 【追加 0.899】種類名 (s.slice(t, par).trim().toUpperCase()) の表。同じ種類は何十万回も出るので、切り離した 1 つを使い回す
  private typeOf = new Map<string, string>();
  // 文 1 つ (#番号 = 種類(引数…)) を読んで表に入れる。【変更 0.8031】文は s の [a0, b) (断片の中の位置のまま受ける)
  private stmt(s: string, a0: number, b: number) {
    let a = a0;
    for (;;) {   // 文の前の空白と注釈を飛ばす
      while (a < b && s.charCodeAt(a) <= 0x20) a++;
      if (!(s.charCodeAt(a) === 0x2F && s.charCodeAt(a + 1) === 0x2A && a + 1 < b)) break;
      const q = s.indexOf('*/', a + 2);
      if (q < 0 || q + 2 > b) return;
      a = q + 2;
    }
    if (a >= b || s.charCodeAt(a) !== 0x23) {   // #
      this.headStmt(s.slice(a, b));
      return;
    }
    const eq = s.indexOf('=', a);
    if (eq < 0 || eq >= b) return;
    const id = idOf(s, a + 1, eq);
    let t = eq + 1;
    while (t < b && s.charCodeAt(t) <= 0x20) t++;
    const par = s.indexOf('(', t);
    if (par < 0 || par >= b || !Number.isFinite(id)) return;
    const word = s.slice(t, par);
    let type = this.typeOf.get(word);
    if (type === undefined) {
      type = detach(word.trim().toUpperCase() || 'COMPLEX');   // #1=(IFCA()IFCB()) は COMPLEX とだけ数える
      if (this.typeOf.size < IFC_TYPE_COUNTS) this.typeOf.set(detach(word), type);
    }
    this.total++;
    // 【変更 0.825】種類の数は 10000 まで。それより後に出た新しい種類は「(ほかの種類)」にまとめて数える (種類名がすべて違う細工で表が膨らまないよう)
    const ck = this.counts.has(type) || this.counts.size < IFC_TYPE_COUNTS ? type : '(ほかの種類)';
    this.counts.set(ck, (this.counts.get(ck) || 0) + 1);
    if (type === 'IFCPRODUCTDEFINITIONSHAPE') this.shapes.add(id);
    if (DROP.has(type) || type === 'COMPLEX') return;
    if (this.ents.size >= IFC_ENTITIES) { this.over = true; return; }
    // 【修正 0.760】残す行は元の断片から切り離す。V8 の切り出した文字列は元の断片への参照を持つので、残した行が 1 つでもあると断片ぜんぶが
    // 解放されず、数百 MB の IFC で JS のヒープがファイル全体ぶんになった (200 KB の断片 3000 個から各 1 行残すだけで 610 MB)
    // 【変更 0.899】種類名は表で切り離し済みなので、行だけを切り離す
    // 【変更 0.8031】閉じ括弧が文に無いときは、前と同じく文の最後の 1 字の前まで (slice の -1)
    let r = s.lastIndexOf(')', b - 1);
    if (r < a0) r = b - 1;
    this.ents.set(id, { type, raw: detach(s.slice(par + 1, r)) });
  }
  private headStmt(s: string) {
    const m = /^(FILE_DESCRIPTION|FILE_NAME|FILE_SCHEMA)\s*\(/i.exec(s);
    if (!m) return;
    const args = parseIfcArgs(s.slice(m[0].length, s.lastIndexOf(')')));
    const k = m[1].toUpperCase();
    if (k === 'FILE_DESCRIPTION') this.head.desc = args;
    else if (k === 'FILE_NAME') this.head.name = args;
    else { const l = args[0]; this.head.schema = Array.isArray(l) ? String(l[0] ?? '') : String(l ?? ''); }
  }
}

// 【追加 0.760】切り出した文字列を元の文字列から切り離す (連結してから切ると、連結した新しい文字列の写しになる)
const detach = (x: string) => (x + ' ').slice(0, -1);
/** 【追加 0.899】#123= の番号。parseInt(s.slice(a, b), 10) と同じ値で、数字だけのときは文字列を作らない */
function idOf(s: string, a: number, b: number) {
  let v = 0;
  for (let i = a; i < b; i++) {
    const d = s.charCodeAt(i) - 48;
    if (d < 0 || d > 9 || i - a >= 15) return parseInt(s.slice(a, b), 10);
    v = v * 10 + d;
  }
  return b > a ? v : NaN;
}
const IFC_PROP_ROWS = 5000;   // 【追加 0.760】1 回の表示で作るプロパティの行数の上限
/** 文の引数 (括弧の中) を値の並びにする */
export function parseIfcArgs(raw: string): IfcVal[] {
  let i = 0;
  const n = raw.length;
  const ws = () => {
    for (;;) {
      while (i < n && raw.charCodeAt(i) <= 0x20) i++;
      if (!raw.startsWith('/*', i)) return;
      const q = raw.indexOf('*/', i + 2);
      i = q < 0 ? n : q + 2;
    }
  };
  // 【修正 0.760】括弧の入れ子は 64 段まで。超えたら読むのをやめる (以降は空)。0.755 までは「(((((…」を数万段入れるとスタックが溢れ、
  // IFCREL… の行は IFC 全体が読めず、ほかの種類は表示のところで例外になった
  let depth = 0;
  const list = (end: string): IfcVal[] => {
    if (depth >= 64) { i = n; return []; }
    depth++;
    try { return list0(end); } finally { depth--; }
  };
  const list0 = (end: string): IfcVal[] => {
    const out: IfcVal[] = [];
    for (;;) {
      ws();
      if (i >= n) return out;
      if (raw[i] === end) { i++; return out; }
      if (raw[i] === ',') { i++; continue; }
      out.push(value());
    }
  };
  // 値 1 つを読む ('文字'・#参照・数・$・*・.列挙.・(並び)・型の名前(値))
  const value = (): IfcVal => {
    ws();
    const c = raw[i];
    if (c === "'") {
      const a = ++i;
      for (;;) {
        const q = raw.indexOf("'", i);
        if (q < 0) { i = n; break; }
        if (raw[q + 1] === "'") { i = q + 2; continue; }
        i = q;
        break;
      }
      const s = raw.slice(a, i);
      i++;
      return p21DecodeStepString(s);
    }
    if (c === '(') { i++; return list(')'); }
    if (c === '#') { const a = ++i; while (i < n && /[0-9]/.test(raw[i])) i++; return { ref: parseInt(raw.slice(a, i), 10) }; }
    if (c === '$' || c === '*') { i++; return null; }
    if (c === '.') {
      const q = raw.indexOf('.', i + 1);
      const w = raw.slice(i + 1, q < 0 ? n : q);
      i = q < 0 ? n : q + 1;
      if (w === 'T') return true;
      if (w === 'F') return false;
      if (w === 'U') return null;
      return { en: w };
    }
    const a = i;
    while (i < n && !/[,()\s]/.test(raw[i])) i++;
    const w = raw.slice(a, i);
    if (raw[i] === '(' && /^[A-Za-z]/.test(w)) {   // IFCLABEL('x') のような型つきの値
      i++;
      const inner = list(')');
      return { ty: w.toUpperCase(), v: inner.length === 1 ? inner[0] : inner };
    }
    if (!w) { i++; return null; }
    const v = Number(w);
    return Number.isFinite(v) ? v : w;
  };
  return list('\u0000');
}

// 種類の日本語の名前 (よく出るものだけ。なければ IFC の名前のまま)
const TYPE_NAME: Record<string, [string, string]> = {
  IFCPROJECT: ['IfcProject', '事業'], IFCSITE: ['IfcSite', '敷地'], IFCBUILDING: ['IfcBuilding', '建物'], IFCBUILDINGSTOREY: ['IfcBuildingStorey', '階'],
  IFCSPACE: ['IfcSpace', '空間'], IFCFACILITY: ['IfcFacility', '施設'], IFCFACILITYPART: ['IfcFacilityPart', '施設の部分'], IFCBRIDGE: ['IfcBridge', '橋'], IFCBRIDGEPART: ['IfcBridgePart', '橋の部分'],
  IFCROAD: ['IfcRoad', '道路'], IFCROADPART: ['IfcRoadPart', '道路の部分'], IFCRAILWAY: ['IfcRailway', '鉄道'], IFCRAILWAYPART: ['IfcRailwayPart', '鉄道の部分'], IFCMARINEFACILITY: ['IfcMarineFacility', '港湾施設'],
  IFCWALL: ['IfcWall', '壁'], IFCWALLSTANDARDCASE: ['IfcWallStandardCase', '壁'], IFCCOLUMN: ['IfcColumn', '柱'], IFCCOLUMNSTANDARDCASE: ['IfcColumnStandardCase', '柱'], IFCBEAM: ['IfcBeam', '梁'], IFCBEAMSTANDARDCASE: ['IfcBeamStandardCase', '梁'],
  IFCSLAB: ['IfcSlab', '床・スラブ'], IFCSLABSTANDARDCASE: ['IfcSlabStandardCase', '床・スラブ'], IFCROOF: ['IfcRoof', '屋根'], IFCDOOR: ['IfcDoor', '扉'], IFCDOORSTANDARDCASE: ['IfcDoorStandardCase', '扉'], IFCWINDOW: ['IfcWindow', '窓'], IFCWINDOWSTANDARDCASE: ['IfcWindowStandardCase', '窓'],
  IFCSTAIR: ['IfcStair', '階段'], IFCSTAIRFLIGHT: ['IfcStairFlight', '階段の段'], IFCRAMP: ['IfcRamp', '斜路'], IFCRAMPFLIGHT: ['IfcRampFlight', '斜路の面'], IFCRAILING: ['IfcRailing', '手すり'], IFCCURTAINWALL: ['IfcCurtainWall', 'カーテンウォール'],
  IFCPLATE: ['IfcPlate', '板'], IFCMEMBER: ['IfcMember', '部材'], IFCCOVERING: ['IfcCovering', '仕上げ'], IFCFOOTING: ['IfcFooting', '基礎'], IFCPILE: ['IfcPile', '杭'], IFCOPENINGELEMENT: ['IfcOpeningElement', '開口'],
  IFCBUILDINGELEMENTPROXY: ['IfcBuildingElementProxy', '建築要素'], IFCFURNISHINGELEMENT: ['IfcFurnishingElement', '什器'], IFCFURNITURE: ['IfcFurniture', '家具'], IFCFLOWSEGMENT: ['IfcFlowSegment', '配管・ダクト'], IFCFLOWTERMINAL: ['IfcFlowTerminal', '端末機器'], IFCFLOWFITTING: ['IfcFlowFitting', '継手'],
  IFCREINFORCINGBAR: ['IfcReinforcingBar', '鉄筋'], IFCREINFORCINGMESH: ['IfcReinforcingMesh', '溶接金網'], IFCTENDON: ['IfcTendon', '緊張材'], IFCEARTHWORKSFILL: ['IfcEarthworksFill', '盛土'], IFCEARTHWORKSCUT: ['IfcEarthworksCut', '切土'], IFCPAVEMENT: ['IfcPavement', '舗装'],
  IFCCOURSE: ['IfcCourse', '層'], IFCKERB: ['IfcKerb', '縁石'], IFCALIGNMENT: ['IfcAlignment', '線形'], IFCGEOTECHNICALSTRATUM: ['IfcGeotechnicalStratum', '地層'], IFCBOREHOLE: ['IfcBorehole', 'ボーリング'], IFCGROUP: ['IfcGroup', 'グループ'], IFCSYSTEM: ['IfcSystem', '系統'], IFCZONE: ['IfcZone', 'ゾーン'], IFCGRID: ['IfcGrid', '通り芯'], IFCANNOTATION: ['IfcAnnotation', '注記']
};
// IFC の型の英語の名前・日本語の名前 (知らない型はそのまま・空)
export function ifcTypeName(type: string) { const t = TYPE_NAME[type]; return t ? t[0] : type; }
export function ifcTypeJp(type: string) { const t = TYPE_NAME[type]; return t ? t[1] : ''; }

const SPATIAL = /^IFC(SITE|BUILDING|BUILDINGSTOREY|SPACE|FACILITY|FACILITYPART|BRIDGE|BRIDGEPART|ROAD|ROADPART|RAILWAY|RAILWAYPART|MARINEFACILITY|MARINEPART|SPATIALZONE|EXTERNALSPATIALELEMENT)$/;
// 【変更 0.769】SI 接頭辞は IfcSIPrefix の 16 個すべて。0.766 までは 8 個だけで、HECTO・PICO などは接頭辞を落とし、数を保ったまま単位を変えた
// (0.720 のレビューの IFC 単位接頭辞)。知らない接頭辞は名前のまま付ける (siUnitText)
const SI_PREFIX: Record<string, string> = { EXA: 'E', PETA: 'P', TERA: 'T', GIGA: 'G', MEGA: 'M', KILO: 'k', HECTO: 'h', DECA: 'da', DECI: 'd', CENTI: 'c', MILLI: 'm', MICRO: 'µ', NANO: 'n', PICO: 'p', FEMTO: 'f', ATTO: 'a' };
const SI_NAME: Record<string, string> = { METRE: 'm', SQUARE_METRE: 'm²', CUBIC_METRE: 'm³', GRAM: 'g', SECOND: 's', PASCAL: 'Pa', NEWTON: 'N', JOULE: 'J', WATT: 'W', RADIAN: 'rad', DEGREE_CELSIUS: '℃', KELVIN: 'K', HERTZ: 'Hz', VOLT: 'V', AMPERE: 'A' };
// 【変更 0.769】圧力・時間・力などの値と、時間の数量も既定の単位を引く。0.766 までは表に無く、取得済みの既定の単位が属性の表から落ちた
// (0.740 のレビューの IFC 既定単位対応表)
const MEASURE_UNIT: Record<string, string> = { IFCLENGTHMEASURE: 'LENGTHUNIT', IFCPOSITIVELENGTHMEASURE: 'LENGTHUNIT', IFCNONNEGATIVELENGTHMEASURE: 'LENGTHUNIT', IFCAREAMEASURE: 'AREAUNIT', IFCVOLUMEMEASURE: 'VOLUMEUNIT', IFCMASSMEASURE: 'MASSUNIT', IFCPLANEANGLEMEASURE: 'PLANEANGLEUNIT', IFCPOSITIVEPLANEANGLEMEASURE: 'PLANEANGLEUNIT', IFCTHERMODYNAMICTEMPERATUREMEASURE: 'THERMODYNAMICTEMPERATUREUNIT',
  IFCPRESSUREMEASURE: 'PRESSUREUNIT', IFCTIMEMEASURE: 'TIMEUNIT', IFCFORCEMEASURE: 'FORCEUNIT', IFCENERGYMEASURE: 'ENERGYUNIT', IFCPOWERMEASURE: 'POWERUNIT', IFCFREQUENCYMEASURE: 'FREQUENCYUNIT', IFCELECTRICCURRENTMEASURE: 'ELECTRICCURRENTUNIT', IFCELECTRICVOLTAGEMEASURE: 'ELECTRICVOLTAGEUNIT', IFCLUMINOUSINTENSITYMEASURE: 'LUMINOUSINTENSITYUNIT', IFCSOLIDANGLEMEASURE: 'SOLIDANGLEUNIT' };
const QTY_UNIT: Record<string, string> = { IFCQUANTITYLENGTH: 'LENGTHUNIT', IFCQUANTITYAREA: 'AREAUNIT', IFCQUANTITYVOLUME: 'VOLUMEUNIT', IFCQUANTITYWEIGHT: 'MASSUNIT', IFCQUANTITYTIME: 'TIMEUNIT' };
// 【修正 0.948】ファイルの中の名前で表を引くときは、表そのものの名前だけを見る (constructor・toString などを拾わない。0802 の A5 と同じ種類)
const siUnitText = (p: string, n: string) => (p ? (Object.hasOwn(SI_PREFIX, p) ? SI_PREFIX[p] : p + ' ') : '') + (Object.hasOwn(SI_NAME, n) ? SI_NAME[n] : n);

export interface IfcRow { name: string; value: string; unit?: string; note?: string }
export interface IfcSection { title: string; rows: IfcRow[] }
export interface IfcDetail { id: number; type: string; title: string; base: IfcRow[]; sections: IfcSection[] }

/** 読み終えた IFC の階層と属性 */
export class IfcModel {
  ents: Map<number, { type: string; raw: string; args?: IfcVal[] }>;
  counts: Map<string, number>;
  head: IfcScanner['head'];
  total: number;
  over: boolean;
  kidsOf = new Map<number, number[]>();
  parent = new Map<number, number>();
  roots: number[] = [];
  shapes: Set<number>;   // 【追加 0.590】
  loose: number[] = [];      // 階層に入っていない物
  private props = new Map<number, number[]>();
  private typeOf = new Map<number, number>();
  private mats = new Map<number, number[]>();
  private cls = new Map<number, number[]>();
  private units = new Map<string, string>();
  // 読んだ物から、空間の木 (敷地・建物・階…)・型・プロパティ・単位の引き表を作る
  constructor(s: IfcScanner) {
    this.ents = s.ents; this.counts = s.counts; this.head = s.head; this.total = s.total; this.over = s.over; this.shapes = s.shapes;
    const link = (p: unknown, list: unknown) => {
      const pid = refOf(p);
      if (pid === null || !Array.isArray(list)) return;
      for (const x of list) {
        const k = refOf(x);
        if (k === null || !this.ents.has(k) || this.parent.has(k) || k === pid) continue;
        this.parent.set(k, pid);
        const a = this.kidsOf.get(pid);
        if (a) a.push(k); else this.kidsOf.set(pid, [k]);
      }
    };
    const push = (map: Map<number, number[]>, list: unknown, v: unknown) => {
      const r = refOf(v);
      if (r === null || !Array.isArray(list)) return;
      // 【修正 0.875】1 つの関係の中で同じ対象を何度書いても 1 回だけ付ける。0.874 までは書かれた回数だけ積み、対象を N 回・定義を M 回書いた
      // 数 KB のファイルで、1 つの物に N×M 個の属性の節が付いた (0.848 のレビュー B1)
      const done = new Set<number>();
      for (const x of list) {
        const k = refOf(x);
        if (k === null || done.has(k)) continue;
        done.add(k);
        const a = map.get(k); if (a) a.push(r); else map.set(k, [r]);
      }
    };
    for (const [id, e] of this.ents) {
      if (!e.type.startsWith('IFCREL')) continue;
      const a = this.args(id);
      switch (e.type) {
        case 'IFCRELAGGREGATES': case 'IFCRELNESTS': link(a[4], a[5]); break;
        case 'IFCRELCONTAINEDINSPATIALSTRUCTURE': link(a[5], a[4]); break;
        case 'IFCRELVOIDSELEMENT': link(a[4], [a[5]]); break;
        case 'IFCRELDEFINESBYPROPERTIES': {
          // 【修正 0.769】IFC4 は定義を IfcPropertySetDefinitionSet (型付きの集まり) で持てる。中の定義を 1 つずつ付ける。0.766 までは参照 1 つの形だけを見て、
          // 集まりで付けたプロパティセットがすべて属性から落ちた (0.720 のレビューの IFC プロパティ集合関連付け)
          const d = a[5];
          // 【修正 0.875】集まりの中の同じ定義の繰り返しも 1 回だけ (0.848 のレビュー B1)
          if (d && typeof d === 'object' && 'ty' in d) {
            const v = (d as { v: IfcVal }).v, done = new Set<number>();
            for (const x of Array.isArray(v) ? v : [v]) { const r = refOf(x); if (r === null || done.has(r)) continue; done.add(r); push(this.props, a[4], x); }
          }
          else push(this.props, a[4], d);
          break;
        }
        case 'IFCRELDEFINESBYTYPE': { const t = refOf(a[5]); if (t !== null && Array.isArray(a[4])) for (const x of a[4]) { const k = refOf(x); if (k !== null) this.typeOf.set(k, t); } break; }
        case 'IFCRELASSOCIATESMATERIAL': push(this.mats, a[4], a[5]); break;
        case 'IFCRELASSOCIATESCLASSIFICATION': push(this.cls, a[4], a[5]); break;
      }
    }
    for (const [id, e] of this.ents) {
      if (e.type === 'IFCPROJECT') this.roots.push(id);
      else if (!this.parent.has(id) && this.isLoose(e)) this.loose.push(id);
    }
    // 【変更 0.769】既定の単位はプロジェクトの UnitsInContext (9 番目) が指す IfcUnitAssignment から。無ければ今までどおり最初のもの。
    // 0.766 までは出てくる順で最初の単位の集まりを採り、プロジェクトの単位と違うことがあった (0.642 のレビューの X07)
    let ua: number | null = null;
    for (const [id, e] of this.ents) if (e.type === 'IFCPROJECT') { const r = refOf(this.args(id)[8]); if (r !== null && this.type(r) === 'IFCUNITASSIGNMENT') ua = r; break; }
    if (ua === null) for (const [id, e] of this.ents) if (e.type === 'IFCUNITASSIGNMENT') { ua = id; break; }
    if (ua !== null) {
      const l = this.args(ua)[0];
      if (Array.isArray(l)) for (const u of l) { const r = refOf(u); if (r !== null) this.addUnit(r); }
    }
  }
  // GlobalId で始まる物で、関係・型・定義でないもの
  private isLoose(e: { type: string; raw: string }) {
    if (/^IFC(REL|PROPERTY|ELEMENTQUANTITY|PROJECTLIBRARY|PERMEABLECOVERINGPROPERTIES|DOORLININGPROPERTIES|DOORPANELPROPERTIES|WINDOWLININGPROPERTIES|WINDOWPANELPROPERTIES)|(TYPE|STYLE|TEMPLATE|PROPERTIES)$/.test(e.type)) return false;
    return /^\s*'[0-9A-Za-z_$]{22}'/.test(e.raw);
  }
  private addUnit(id: number) {
    const e = this.ents.get(id);
    if (!e) return;
    const a = this.args(id);
    if (e.type === 'IFCSIUNIT') {
      const kind = a[1], pre = a[2], nm = a[3];
      const ks = isEnum(kind), ps = isEnum(pre), ns = isEnum(nm);
      if (ks && ns) this.units.set(ks, siUnitText(ps, ns));
    } else if (e.type === 'IFCCONVERSIONBASEDUNIT' || e.type === 'IFCCONVERSIONBASEDUNITWITHOFFSET') {   // 【変更 0.769】オフセット付き (華氏など) も
      const ks = isEnum(a[1]);
      if (ks) this.units.set(ks, String(a[2] ?? ''));
    }
  }
  args(id: number): IfcVal[] {
    const e = this.ents.get(id);
    if (!e) return [];
    if (!e.args) e.args = parseIfcArgs(e.raw);
    return e.args;
  }
  /** 【追加 0.590】形を取り出す相手: Representation (7 番目の引数) が IfcProductDefinitionShape を指す物。
   *  開口と空間は描かない (web-ifc の StreamAllMeshes と同じ。開口は壁などから切り抜かれた結果が出る) */
  products() {
    const out: number[] = [];
    for (const [id, e] of this.ents) {
      if (NO_MESH.test(e.type) || !/^\s*'/.test(e.raw)) continue;
      const r = refOf(this.args(id)[6]);
      if (r !== null && this.shapes.has(r)) out.push(id);
    }
    return out;
  }
  kids(id: number) { return this.kidsOf.get(id) || []; }
  type(id: number) { return this.ents.get(id)?.type || ''; }
  name(id: number) {
    const a = this.args(id);
    const nm = a[2];
    return typeof nm === 'string' && nm ? nm : '';
  }
  /** 木の 1 行の文字: 名前 (なければ長い名前や種類) */
  label(id: number) {
    const t = this.type(id);
    const n = this.name(id);
    return n || (typeof this.args(id)[3] === 'string' ? String(this.args(id)[3]) : '') || ifcTypeName(t);
  }
  globalId(id: number) { const g = this.args(id)[0]; return typeof g === 'string' ? g : ''; }
  pathOf(id: number) {
    const out = [id];
    const seen = new Set([id]);
    for (let p = this.parent.get(id); p !== undefined && !seen.has(p); p = this.parent.get(p)) { out.unshift(p); seen.add(p); }
    return out;
  }
  unitOf(kind: string) { return this.units.get(kind) || ''; }
  /** 検索の相手の文字 (名前・種類・GlobalId・タグ) */
  searchText(id: number) {
    const a = this.args(id), t = this.type(id);
    return [a[0], a[2], a[3], a[4], a[7]].filter(x => typeof x === 'string').join(' ') + ' ' + t + ' ' + ifcTypeName(t) + ' ' + ifcTypeJp(t);
  }
  /** 物 1 つの属性の一覧 */
  detail(id: number): IfcDetail {
    const e = this.ents.get(id);
    const type = e ? e.type : '';
    const a = this.args(id);
    const base: IfcRow[] = [];
    const add = (name: string, v: unknown) => { const s = ifcValueText(v); if (s !== '') base.push({ name, value: s }); };
    const jp = ifcTypeJp(type);
    base.push({ name: '種類', value: ifcTypeName(type) + (jp ? ' (' + jp + ')' : '') });
    base.push({ name: 'STEP の番号', value: '#' + id });
    add('GlobalId', a[0]); add('名前 (Name)', a[2]); add('説明 (Description)', a[3]);
    if (type === 'IFCPROJECT') {
      add('ObjectType', a[4]); add('LongName', a[5]); add('Phase', a[6]);
    } else {
      add('ObjectType', a[4]);
      if (SPATIAL.test(type)) {
        add('LongName', a[7]);
        if (type === 'IFCBUILDINGSTOREY') { const v = ifcValueText(a[9]); if (v) base.push({ name: '高さ (Elevation)', value: v, unit: this.unitOf('LENGTHUNIT') }); }
        if (type === 'IFCSITE') {
          add('緯度', latLong(a[9])); add('経度', latLong(a[10]));
          const v = ifcValueText(a[11]);
          if (v) base.push({ name: '標高 (RefElevation)', value: v, unit: this.unitOf('LENGTHUNIT') });
          add('地番 (LandTitleNumber)', a[12]);
        }
      } else add('タグ (Tag)', a[7]);
    }
    // 定義の種類 (PredefinedType): 列挙の値を 1 つだけ出す
    for (let i = a.length - 1; i > 3; i--) { const en = isEnum(a[i]); if (en) { base.push({ name: '区分 (列挙)', value: en }); break; } }
    const sections: IfcSection[] = [];
    // 【修正 0.875】同じ定義は 1 回だけ出し、節の数と行の合計にも上限を置く (超えたら 1 行で知らせて止める)。0.874 までは別々の関係が同じ定義を
    // 付けた回数だけ節を作り、節の数にも上限が無かった (0.848 のレビュー B1)。型からの分と物に付いた分は、今までどおり別に出す
    const defs = new Set<number>(), ownDefs = new Set<number>();
    let rowSum = 0, cut = false;
    const addDef = (r: number, tail: string) => {
      if (cut) return false;
      if (sections.length >= IFC_DETAIL_SECTIONS || rowSum >= IFC_DETAIL_ROWS) {
        cut = true;
        sections.push({ title: '(省略)', rows: [{ name: '属性の集まりが多いので、ここから先は省きました', value: '' }] });
        return false;
      }
      const n = sections.length;
      this.addDefinition(r, sections, tail);
      for (let i = n; i < sections.length; i++) rowSum += sections[i].rows.length;
      return true;
    };
    const t = this.typeOf.get(id);
    if (t !== undefined) {
      sections.push({ title: '型 (Type)', rows: [{ name: ifcTypeName(this.type(t)), value: this.name(t) || '#' + t }] });
      const hps = this.args(t)[5];
      // 【修正 0.887】同じ定義が物にも直に付いていれば、型からの方は出さない (直の方で 1 回だけ出す)。0.886 までは型と直の重複を
      //   別々に除き、両方から届く定義が 2 回出た (0.875 のレビューの 875-I1)
      const own = new Set(this.props.get(id) || []);
      if (Array.isArray(hps)) for (const x of hps) { const r = refOf(x); if (r !== null && !defs.has(r) && !own.has(r)) { defs.add(r); if (!addDef(r, '(型から)')) break; } }
    }
    for (const d of this.props.get(id) || []) { if (ownDefs.has(d)) continue; ownDefs.add(d); if (!addDef(d, '')) break; }
    const mat: IfcRow[] = [];
    for (const m of this.mats.get(id) ?? (t !== undefined ? this.mats.get(t) : undefined) ?? []) this.materialRows(m, mat, 0);
    if (mat.length) sections.push({ title: '材料', rows: mat });
    const cls: IfcRow[] = [];
    // 【変更 0.769】型に付いた分類も、その型の物に引き継いで「(型から)」と添えて出す。物に同じ体系の分類があれば物の方だけ。
    // 0.766 までは型の分類を出さなかった (0.740 のレビューの IFC 型の分類継承)
    const sysOf = (c: number) => {
      const ca = this.args(c);
      if (this.type(c) !== 'IFCCLASSIFICATIONREFERENCE') return ifcValueText(ca[3]) || '#' + c;
      const s = refOf(ca[3]);
      return s !== null ? (ifcValueText(this.args(s)[3]) || '#' + s) : '';
    };
    const own = this.cls.get(id) || [];
    const ownSys = new Set(own.map(sysOf).filter(Boolean));
    const fromType = t !== undefined ? (this.cls.get(t) || []).filter(c => !own.includes(c) && !(sysOf(c) && ownSys.has(sysOf(c)))) : [];
    for (const c of [...own, ...fromType]) {
      const ca = this.args(c), note = own.includes(c) ? undefined : '(型から)';
      if (this.type(c) === 'IFCCLASSIFICATIONREFERENCE') cls.push({ name: ifcValueText(ca[2]) || ifcValueText(ca[1]) || '#' + c, value: ifcValueText(ca[1]), note });
      else if (this.type(c) === 'IFCCLASSIFICATION') cls.push({ name: ifcValueText(ca[3]), value: ifcValueText(ca[2]), note });
    }
    if (cls.length) sections.push({ title: '分類', rows: cls });
    return { id, type, title: this.label(id), base, sections };
  }
  // 物に付いた定義 (プロパティセット・数量) を表の区切りにして足す
  private addDefinition(id: number, out: IfcSection[], tail: string) {
    const ty = this.type(id), a = this.args(id);
    if (ty === 'IFCPROPERTYSET') {
      const rows: IfcRow[] = [];
      if (Array.isArray(a[4])) for (const x of a[4]) { const r = refOf(x); if (r !== null) this.propertyRows(r, rows, 0); }
      out.push({ title: (ifcValueText(a[2]) || 'プロパティ') + (tail ? ' ' + tail : ''), rows });
    } else if (ty === 'IFCELEMENTQUANTITY') {
      const rows: IfcRow[] = [];
      if (Array.isArray(a[5])) for (const x of a[5]) {
        const r = refOf(x);
        if (r === null) continue;
        this.quantityRows(r, rows, 0, new Set());
      }
      out.push({ title: (ifcValueText(a[2]) || '数量') + ' (数量)' + (tail ? ' ' + tail : ''), rows });
    } else if (a.length && ty) {   // 2x3 の Pset 相当の決まった定義 (IfcDoorLiningProperties など) は値を並べるだけ
      out.push({ title: ifcTypeName(ty) + (tail ? ' ' + tail : ''), rows: a.slice(4).map((v, i) => ({ name: String(i + 1), value: ifcValueText(v) })).filter(r => r.value !== '') });
    }
  }
  // 【変更 0.769】数量 1 つ。複合数量 (IfcPhysicalComplexQuantity) は中の数量 (3 番目) をたどって字下げで並べる (深さ 8 まで・同じものは 1 回)。
  // 0.766 までは名前だけを出し、中の値と単位が表に出なかった (0.680 のレビューの IFC 複合数量の子)
  private quantityRows(id: number, rows: IfcRow[], d: number, seen: Set<number>) {
    if (seen.has(id) || d > 8) return;
    seen.add(id);
    const q = this.args(id), qt = this.type(id);
    const nm = '　'.repeat(d) + ifcValueText(q[0]);
    if (qt === 'IFCPHYSICALCOMPLEXQUANTITY') {
      rows.push({ name: nm, value: '', note: ifcValueText(q[1]) });
      if (Array.isArray(q[2])) for (const x of q[2]) { const r = refOf(x); if (r !== null) this.quantityRows(r, rows, d + 1, seen); }
      return;
    }
    rows.push({ name: nm, value: ifcValueText(q[3]), unit: this.namedUnit(q[2]) || this.unitOf(QTY_UNIT[qt] || ''), note: ifcValueText(q[1]) });
  }
  // プロパティ 1 つを表の行にする (複合プロパティは中を下げて、行の数は上限まで)
  private propertyRows(id: number, rows: IfcRow[], d: number) {
    // 【修正 0.760】1 回の表示で作る行数の上限 (5000)。複合プロパティが自分や互いを指すと、深さ 8 の止めがあっても各段の子の数ぶん掛け算で、
    // 6 個並べて 200 万行・10 個並べれば 1 億行になった
    if (rows.length > IFC_PROP_ROWS) return;
    if (rows.length === IFC_PROP_ROWS) { rows.push({ name: '(件数が多いので、ここから先は省きました)', value: '' }); return; }
    const ty = this.type(id), a = this.args(id);
    const nm = '　'.repeat(d) + ifcValueText(a[0]);
    const note = ifcValueText(a[1]);
    if (ty === 'IFCPROPERTYSINGLEVALUE') {
      rows.push({ name: nm, value: ifcValueText(a[2]), unit: this.namedUnit(a[3]) || this.measureUnit(a[2]), note });
    } else if (ty === 'IFCPROPERTYENUMERATEDVALUE' || ty === 'IFCPROPERTYLISTVALUE') {
      // 【変更 0.769】単位も出す。明示の単位 (列挙は参照先の IfcPropertyEnumeration の 3 番目、リストは 4 番目) を先に、無ければ値の型の既定の単位。
      // 0.766 までは単位を出さなかった (0.680 のレビューの IFC 列挙属性の単位・0.642 のレビューの X08)
      const vals = Array.isArray(a[2]) ? a[2] : [a[2]];
      const enumRef = ty === 'IFCPROPERTYENUMERATEDVALUE' ? refOf(a[3]) : null;
      const explicit = ty === 'IFCPROPERTYLISTVALUE' ? this.namedUnit(a[3]) : (enumRef !== null && this.type(enumRef) === 'IFCPROPERTYENUMERATION' ? this.namedUnit(this.args(enumRef)[2]) : '');
      const first = vals.find(v => v !== null && v !== undefined);
      rows.push({ name: nm, value: vals.map(ifcValueText).join(', '), unit: explicit || this.measureUnit(first), note });
    } else if (ty === 'IFCPROPERTYBOUNDEDVALUE') {
      // 【変更 0.769】上限が無くても下限の型で既定の単位を引く。設定値 (SetPointValue、6 番目) も出す (0.680 のレビューの IFC 範囲属性の設定値と単位)
      const lo = ifcValueText(a[3]), hi = ifcValueText(a[2]), sp = ifcValueText(a[5]);
      const ref = a[2] !== null && a[2] !== undefined ? a[2] : (a[3] !== null && a[3] !== undefined ? a[3] : a[5]);
      rows.push({ name: nm, value: lo + ' 〜 ' + hi + (sp ? ' (設定値 ' + sp + ')' : ''), unit: this.namedUnit(a[4]) || this.measureUnit(ref), note });
    } else if (ty === 'IFCCOMPLEXPROPERTY') {
      rows.push({ name: nm, value: '' });
      if (d < 8 && Array.isArray(a[3])) for (const x of a[3]) { const r = refOf(x); if (r !== null) this.propertyRows(r, rows, d + 1); }
    } else if (ty) rows.push({ name: nm, value: '(' + ifcTypeName(ty) + ')' });
  }
  private namedUnit(v: unknown) {
    const r = refOf(v);
    if (r === null) return '';
    const a = this.args(r), ty = this.type(r);
    if (ty === 'IFCSIUNIT') { const n = isEnum(a[3]), p = isEnum(a[2]); return n ? siUnitText(p, n) : ''; }
    // 【変更 0.769】オフセット付きの換算単位 (華氏など) も名前を出す。0.766 までは読み落とし、華氏の値に既定の摂氏を付けた (0.701 のレビューの IFC オフセット単位)
    if (ty === 'IFCCONVERSIONBASEDUNIT' || ty === 'IFCCONVERSIONBASEDUNITWITHOFFSET') return ifcValueText(a[2]);
    if (ty === 'IFCCONTEXTDEPENDENTUNIT') return ifcValueText(a[2]);
    return '';
  }
  private measureUnit(v: unknown) {
    if (v && typeof v === 'object' && 'ty' in v) { const k = MEASURE_UNIT[(v as { ty: string }).ty]; return k ? this.unitOf(k) : ''; }
    return '';
  }
  // 【変更 0.857】行の数とたどる回数に上限を置き、今たどっている番号には戻らない (g)。0.802 までは深さ 7 段で止めるだけだったので、
  // 自分を 30 回指す IFCMATERIALLIST (数百バイト) で呼び出しが 30^7 回になり、要素を選ぶと画面が固まった。0.760 の複合プロパティの直し (S19) と
  // 同じ形が、材料の側にだけ残っていた (0.802 のレビューの B1)
  private materialRows(id: number, rows: IfcRow[], d: number, g: { calls: number; path: Set<number> } = { calls: 0, path: new Set() }) {
    if (d > 6 || rows.length >= IFC_PROP_ROWS || ++g.calls > IFC_PROP_ROWS * 4 || g.path.has(id)) return;
    g.path.add(id);
    try { this.materialRowsOf(id, rows, d, g); } finally { g.path.delete(id); }
  }
  private materialRowsOf(id: number, rows: IfcRow[], d: number, g: { calls: number; path: Set<number> }) {
    const ty = this.type(id), a = this.args(id);
    const sub = (list: unknown) => { if (Array.isArray(list)) for (const x of list) { const r = refOf(x); if (r !== null) this.materialRows(r, rows, d + 1, g); } };
    switch (ty) {
      case 'IFCMATERIAL': rows.push({ name: '材料', value: ifcValueText(a[0]) }); break;
      case 'IFCMATERIALLIST': sub(a[0]); break;
      case 'IFCMATERIALLAYERSETUSAGE': case 'IFCMATERIALPROFILESETUSAGE': { const r = refOf(a[0]); if (r !== null) this.materialRows(r, rows, d + 1, g); break; }
      case 'IFCMATERIALLAYERSET': sub(a[0]); break;
      case 'IFCMATERIALLAYER': { const r = refOf(a[0]); rows.push({ name: '層', value: (r !== null ? ifcValueText(this.args(r)[0]) : '(空気層など)'), unit: ifcValueText(a[1]) ? '厚さ ' + ifcValueText(a[1]) + ' ' + this.unitOf('LENGTHUNIT') : '' }); break; }
      case 'IFCMATERIALCONSTITUENTSET': sub(a[2]); break;
      case 'IFCMATERIALPROFILESET': sub(a[2]); break;
      case 'IFCMATERIALCONSTITUENT': case 'IFCMATERIALPROFILE': { const r = refOf(a[2]); rows.push({ name: ifcValueText(a[0]) || '材料', value: r !== null ? ifcValueText(this.args(r)[0]) : '' }); break; }
      default: if (ty) rows.push({ name: ifcTypeName(ty), value: '#' + id });
    }
  }
}

function refOf(v: unknown): number | null { return v && typeof v === 'object' && 'ref' in v ? (v as { ref: number }).ref : null; }
function isEnum(v: unknown): string { return v && typeof v === 'object' && 'en' in v ? (v as { en: string }).en : ''; }
export function ifcValueText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(Number(v.toPrecision(12)));
  if (typeof v === 'boolean') return v ? 'はい' : 'いいえ';
  if (Array.isArray(v)) return v.map(ifcValueText).join(', ');
  if (typeof v === 'object') {
    if ('en' in v) return (v as { en: string }).en;
    if ('ty' in v) return ifcValueText((v as unknown as { v: unknown }).v);
    if ('ref' in v) return '#' + (v as { ref: number }).ref;
  }
  return '';
}
const MICROSECOND = 0.000001;
// IfcCompoundPlaneAngleMeasure (度, 分, 秒, 百万分の 1 秒) を度分秒の文字にする
function latLong(v: unknown) {
  if (!Array.isArray(v) || v.length < 3 || !v.every(x => typeof x === 'number')) return null;
  const [d, m, s, u = 0] = v as number[];
  const neg = d < 0 || m < 0 || s < 0 || u < 0;
  const sec = Math.abs(s) + Math.abs(u) * MICROSECOND;
  const dec = Math.abs(d) + Math.abs(m) / 60 + sec / 3600;
  return (neg ? '-' : '') + Math.abs(d) + '°' + Math.abs(m) + '′' + sec.toFixed(2) + '″ (' + (neg ? -dec : dec).toFixed(6) + '°)';
}

/** ファイルを流し読みして組み立てる。古くなったら null を返す */
export async function readIfc(file: Blob, enc: string, alive: () => boolean, progress?: (frac: number, info: string) => void): Promise<IfcModel | null> {
  const sc = new IfcScanner();
  let dec: TextDecoder;
  try { dec = new TextDecoder(enc); } catch { dec = new TextDecoder('utf-8'); }
  // 【変更 0.571】流し読みと進み具合は共通の土台で。量ごとに必ず譲るので、譲る間隔は 0
  const ctx = readerContext(alive, progress, 0);
  let done = 0, last = 0;
  const whole = await streamBytes(file, async value => {
    sc.feed(dec.decode(value, { stream: true }));
    done += value.length;
    if (done - last > IFC_YIELD_BYTES) {   // 画面が固まらないように、ときどき手を離す
      last = done;
      ctx.progress(done / file.size, '');
      await ctx.yield();
      if (!ctx.alive()) return false;
    }
  }, { after: () => ctx.alive() });
  if (!whole) return null;
  sc.feed(dec.decode());
  return new IfcModel(sc);
}
