// 【追加 0.11973】0.11951 までの TypeScript をそのまま写した控え (rust/kernels の text_calc.rs・ifc_detail.rs・epub_book.rs との突き合わせ用。直さない)
// =================================================================================================
// 【追加 0.543】IFC (ISO 16739、IFC2x3・IFC4・IFC4x3) の読み取り (IfcRead): 形状は読まず、属性と階層だけを取り出す
//
// IFC は STEP (ISO 10303-21) の文字なので自前で読める。形状 (web-ifc の wasm が要る) はここでは扱わない (0.590 から formats/ifc/ifc-geom)。
//   ・ファイルは流し読みする。座標や面などの形状の行は数えるだけで捨てる (数百 MB でも持たないように)。
//   ・行の中身 (引数) は、使うときに初めて読む (関係の行は組み立てで全部使うので、流し読みの中で読む)。
//   ・【変更 0.9441】流し読み (文に切る・番号と種類名・数える・残す行) と引数の読み (parseIfcArgs) は rust/kernels の ifc.rs。
//     ここは部品が返した記録を JS の物にする所と、模型 (階層・属性の表) を組み立てる所。0.8521 までの TypeScript は残していない
//     (試験で比べるために tests/unit/ref/ifc-read-ts.ts に凍結した)。
//   ・階層は IfcRelAggregates・IfcRelNests・IfcRelContainedInSpatialStructure・IfcRelVoidsElement から作る。
//   ・プロパティ・数量・材料・分類は IfcRelDefinesByProperties・IfcRelDefinesByType・IfcRelAssociates* から引く。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================
import { readerContext, streamBytes } from '../../../../src/common/reader-context';   // 【追加 0.571】
import { IFC_DETAIL_ROWS, IFC_DETAIL_SECTIONS, IFC_ENTITIES, IFC_TYPE_COUNTS, IFC_YIELD_BYTES } from '../../../../src/common/limits';
import { p21DecodeStepString } from '../../../../src/cad-engine/sxf/p21-text';
import { type KernelsExports, openKernels, withKernels } from '../../../../src/common/wasm/kernels';   // 【追加 0.9441】

export type IfcVal = string | number | boolean | null | { ref: number } | { en: string } | { ty: string; v: IfcVal } | IfcVal[];

const NO_MESH = /^IFC(REL|PROPERTY|OPENINGELEMENT|OPENINGSTANDARDCASE|VOIDINGFEATURE|SPACE$)/;   // 【追加 0.590】

/** 【追加 0.9441】流し読みの結果 (0.8521 までの IfcScanner の中身と同じ形) */
export interface IfcScan {
  ents: Map<number, { type: string; raw: string; args?: IfcVal[] }>;   // 残す行 (形状でない行)。args は関係の行だけ、流し読みの中で読んだもの
  counts: Map<string, number>;   // 種類ごとの行の数 (出た順。種類は IFC_TYPE_COUNTS まで、残りは「(ほかの種類)」)
  shapes: Set<number>;   // 【追加 0.590】IfcProductDefinitionShape の番号 (形状を持つ物を見分ける。行そのものは持たない)
  head: { desc: IfcVal[]; name: IfcVal[]; schema: string };
  total: number;
  over: boolean;      // 持てる行数を超えた
}
/** 頭の文 (FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA) を読んで head に入れる */
function headStmt(head: IfcScan['head'], s: string) {
  const m = /^(FILE_DESCRIPTION|FILE_NAME|FILE_SCHEMA)\s*\(/i.exec(s);
  if (!m) return;
  const args = parseIfcArgs(s.slice(m[0].length, s.lastIndexOf(')')));
  const k = m[1].toUpperCase();
  if (k === 'FILE_DESCRIPTION') head.desc = args;
  else if (k === 'FILE_NAME') head.name = args;
  else { const l = args[0]; head.schema = Array.isArray(l) ? String(l[0] ?? '') : String(l ?? ''); }
}

const IFC_PROP_ROWS = 5000;   // 【追加 0.760】1 回の表示で作るプロパティの行数の上限
const utf8 = new TextEncoder();
/**
 * 文の引数 (括弧の中) を値の並びにする。【変更 0.9441】読むのは rust/kernels の ifc.rs の ifc_args (0.8521 までの TypeScript をそのまま写したもの。
 * 空白と注釈の飛ばし方・入れ子 64 段まで・閉じない引用符や括弧の扱いも同じ)。ここは部品が返した値の並びを JS の値にするだけ
 */
export function parseIfcArgs(raw: string): IfcVal[] {
  return withKernels(k => {
    let cap = raw.length * 3;
    const p = k.ifc_args_buf(cap) >>> 0;
    const { written } = utf8.encodeInto(raw, new Uint8Array(k.memory.buffer, p, cap));
    cap = written;
    k.ifc_args(cap);
    return tapeArgs(raw, new Uint32Array(k.memory.buffer, k.ifc_tape_ptr() >>> 0, k.ifc_tape_len() >>> 0), 0);
  });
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
export function ifcTypeJp(type: string) { const t = TYPE_NAME[type]; return t ? t[1] : ''; }   // IFC の型の日本語名 (表に無ければ空)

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
  head: IfcScan['head'];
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
  constructor(s: IfcScan) {
    this.ents = s.ents; this.counts = s.counts; this.head = s.head; this.total = s.total; this.over = s.over; this.shapes = s.shapes;
    const link = (p: unknown, list: unknown) => {   // 親と子の番号をつなぐ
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
    const push = (map: Map<number, number[]>, list: unknown, v: unknown) => {   // 関係の対象ごとに、定義の番号を積む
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
  private addUnit(id: number) {   // 単位の定義を読んで覚える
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
  args(id: number): IfcVal[] {   // 実体 id の引数 (初めて見るときに分ける)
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
  kids(id: number) { return this.kidsOf.get(id) || []; }   // 子の番号
  type(id: number) { return this.ents.get(id)?.type || ''; }   // 種類の名前 (無ければ空)
  name(id: number) {   // 名前 (無ければ空)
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
  globalId(id: number) { const g = this.args(id)[0]; return typeof g === 'string' ? g : ''; }   // GlobalId (無ければ空)
  pathOf(id: number) {   // 根から id までの番号の並び
    const out = [id];
    const seen = new Set([id]);
    for (let p = this.parent.get(id); p !== undefined && !seen.has(p); p = this.parent.get(p)) { out.unshift(p); seen.add(p); }
    return out;
  }
  unitOf(kind: string) { return this.units.get(kind) || ''; }   // 量の種類の単位の字 (無ければ空)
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
    const add = (name: string, v: unknown) => { const s = ifcValueText(v); if (s !== '') base.push({ name, value: s }); };   // 基本の属性の行を足す (値が空なら足さない)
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
    const addDef = (r: number, tail: string) => {   // 属性の定義 1 つ分の節を足す (上限に届いたら偽)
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
  private namedUnit(v: unknown) {   // 単位の定義の字
    const r = refOf(v);
    if (r === null) return '';
    const a = this.args(r), ty = this.type(r);
    if (ty === 'IFCSIUNIT') { const n = isEnum(a[3]), p = isEnum(a[2]); return n ? siUnitText(p, n) : ''; }
    // 【変更 0.769】オフセット付きの換算単位 (華氏など) も名前を出す。0.766 までは読み落とし、華氏の値に既定の摂氏を付けた (0.701 のレビューの IFC オフセット単位)
    if (ty === 'IFCCONVERSIONBASEDUNIT' || ty === 'IFCCONVERSIONBASEDUNITWITHOFFSET') return ifcValueText(a[2]);
    if (ty === 'IFCCONTEXTDEPENDENTUNIT') return ifcValueText(a[2]);
    return '';
  }
  private measureUnit(v: unknown) {   // 値の型から単位の字を決める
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
    const sub = (list: unknown) => { if (Array.isArray(list)) for (const x of list) { const r = refOf(x); if (r !== null) this.materialRows(r, rows, d + 1, g); } };   // 材料の並びの中を順に読む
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

function refOf(v: unknown): number | null { return v && typeof v === 'object' && 'ref' in v ? (v as { ref: number }).ref : null; }   // 値がほかの実体への参照なら、その番号 (そうでなければ null)
function isEnum(v: unknown): string { return v && typeof v === 'object' && 'en' in v ? (v as { en: string }).en : ''; }   // 値が列挙なら、その名前 (そうでなければ空)
export function ifcValueText(v: unknown): string {   // IFC の値を画面に出す文字にする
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

const tw = new Uint32Array(2), tf = new Float64Array(tw.buffer);
/**
 * 【追加 0.9441】rust/kernels の ifc.rs が行の引数を読んだもの (値の並び。args_tape の説明) を JS の値にする。
 * raw は行の引数の文字 (並びの位置はこの文字の中の位置)、t は値の並び、at は外側の並び ([6, 数]) の位置
 */
function tapeArgs(raw: string, t: Uint32Array, at: number): IfcVal[] {
  let i = at;
  const val = (): IfcVal => {   // 語の並びから値を 1 つ読む
    const w0 = t[i], tag = w0 & 0xFF;
    switch (tag) {
      case 0: i++; return null;
      case 1: i++; return true;
      case 2: i++; return false;
      case 3:
        if (w0 & 0x100) { const v = t[i + 1]; i += 2; return { ref: v }; }
        tw[0] = t[i + 1]; tw[1] = t[i + 2]; i += 3;
        return { ref: tf[0] };
      case 4: { const v = raw.slice(t[i + 1], t[i + 2]); i += 3; return { en: v }; }
      case 5: { const v = raw.slice(t[i + 1], t[i + 2]); i += 3; return p21DecodeStepString(v); }
      case 6: { const n = t[i + 1]; i += 2; return list(n); }
      case 7: {
        const ty = raw.slice(t[i + 1], t[i + 2]).toUpperCase(), n = t[i + 3];
        i += 4;
        const inner = list(n);
        return { ty, v: inner.length === 1 ? inner[0] : inner };
      }
      default: {
        const w = raw.slice(t[i + 1], t[i + 2]);
        i += 3;
        const v = Number(w);
        return Number.isFinite(v) ? v : w;
      }
    }
  };
  const list = (n: number): IfcVal[] => {   // n 個の値の並びを読む
    const out: IfcVal[] = [];
    for (let q = 0; q < n; q++) out.push(val());
    return out;
  };
  return val() as IfcVal[];
}

/**
 * 【追加 0.9441】IFC の流し読み (rust/kernels の ifc.rs)。UTF-8 のバイトを片ずつ渡すと、残す行 (形状でない行) の引数の文字と頭の文だけを
 * JS の文字にして、読み終えると IfcScan を返す。部品はこの読み 1 回だけのもの (読み終えれば捨てる)。bom = UTF-8 のファイルをそのまま渡す
 * (先頭の BOM を外す)。ほかの符号のファイルは、呼ぶ側が TextDecoder で文字にしてから UTF-8 にして渡す (readIfc)
 */
export class IfcBytesScanner {
  private k: KernelsExports | null;
  private sc: IfcScan = { ents: new Map(), counts: new Map(), shapes: new Set(), head: { desc: [], name: [], schema: '' }, total: 0, over: false };
  private names: string[] = [];
  private ascii = new TextDecoder('utf-8');
  // 行の引数は 1 つずつ文字に直す。全体を流して直すときと違い、途中の U+FEFF を BOM として外さないよう ignoreBOM
  private piece = new TextDecoder('utf-8', { ignoreBOM: true });
  private full = false;
  private w = new Uint32Array(2);
  private f = new Float64Array(this.w.buffer);
  constructor(bom: boolean) {
    this.k = openKernels();
    this.k.ifc_begin(bom ? 1 : 0, IFC_TYPE_COUNTS);
  }
  /** UTF-8 の片を読む */
  feed(b: Uint8Array) {
    const k = this.live();
    try {
      const p = k.ifc_buf(b.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, b.length).set(b);
      k.ifc_feed(b.length);
      this.take(k);
    } catch (e) { this.close(); throw e; }
  }
  /** 読み終える */
  finish(): IfcScan {
    const k = this.live();
    try {
      k.ifc_finish();
      this.take(k);
      const sc = this.sc;
      sc.total = k.ifc_total();
      const n = k.ifc_counts() >>> 0, c = new Uint32Array(k.memory.buffer, k.ifc_counts_ptr() >>> 0, n), w = this.w, f = this.f;
      for (let i = 0; i < n; i += 3) {
        w[0] = c[i + 1]; w[1] = c[i + 2];
        sc.counts.set(c[i] === 0xFFFFFFFF ? '(ほかの種類)' : this.names[c[i]], f[0]);
      }
    } finally { this.close(); }
    return this.sc;
  }
  /** 途中でやめる (部品を放す) */
  close() { this.k?.ifc_free(); this.k = null; }
  private live() { if (!this.k) throw new Error('IFC の流し読みは終わっています'); return this.k; }
  // 1 回の feed の記録を IfcScan の中身にする (記録の並びは rust/kernels/src/mesh/ifc/scan.rs の説明)
  private take(k: KernelsExports) {
    const buf = k.memory.buffer;
    const n = k.ifc_out_len() >>> 0;
    if (!n) return;
    const o = new Uint32Array(buf, k.ifc_out_ptr() >>> 0, n);
    const kl = k.ifc_keep_len() >>> 0;
    const s = kl ? this.ascii.decode(new Uint8Array(buf, k.ifc_keep_ptr() >>> 0, kl)) : '';   // 残す行の引数 (ASCII だけ) をまとめて 1 つの文字に
    const p2 = k.ifc_keep2_ptr() >>> 0;
    const piece = (a: number, b: number) => this.piece.decode(new Uint8Array(buf, p2 + a, b - a));   // 元の文字の a 〜 b を取り出す
    const sc = this.sc, ents = sc.ents, names = this.names, w = this.w, f = this.f;
    let tp: Uint32Array | undefined;   // 関係の行の引数を読んだもの (1 回の feed の分。初めて要るときに見る)
    for (let i = 0; i < n;) {
      const w0 = o[i], tag = w0 & 0xFF;
      if (tag === 3) { names.push(piece(o[i + 1], o[i + 2])); i += 3; continue; }
      if (tag === 4) { headStmt(sc.head, piece(o[i + 1], o[i + 2])); i += 3; continue; }
      if (tag === 5) { sc.over = true; i++; continue; }
      let id: number;
      if (w0 & 0x100) { id = o[i + 1]; i += 2; } else { w[0] = o[i + 1]; w[1] = o[i + 2]; id = f[0]; i += 3; }
      if (tag === 2) { sc.shapes.add(id); continue; }
      const type = names[o[i]], a = o[i + 1], b = o[i + 2];
      i += 3;
      let c = 0;
      if (w0 & 0x400) { c = o[i]; i += 2; }   // 値の並びの始まりと終わり (終わりは使わない)
      if (ents.size >= IFC_ENTITIES) { sc.over = true; continue; }
      // ASCII だけの引数は、まとめた文字の部分 (残す行だけを集めた文字なので、元のファイルの断片を抱えない)。ほかは 1 つずつ直す
      let raw = w0 & 0x200 ? piece(a, b) : s.substring(a, b);
      if (w0 & 0x800) raw = raw.slice(0, -1);   // 閉じ括弧の無い文は、前と同じく最後の 1 字 (UTF-16 の 1 単位) の前まで
      if (w0 & 0x400) ents.set(id, { type, raw, args: tapeArgs(raw, tp ??= new Uint32Array(buf, k.ifc_tape_ptr() >>> 0, k.ifc_tape_len() >>> 0), c) });
      else ents.set(id, { type, raw });
    }
    if (!this.full && ents.size >= IFC_ENTITIES) { this.full = true; k.ifc_full(); }
  }
}
/** 【追加 0.9441】文字の IFC を流し読みする (試験・小さな文字向け。ファイルは readIfc)。片の並びを渡せば片ずつ読む */
export function scanIfcText(text: string | Iterable<string>): IfcScan {
  const b = new IfcBytesScanner(false);
  for (const t of typeof text === 'string' ? [text] : text) b.feed(utf8.encode(t));
  return b.finish();
}

/** ファイルを流し読みして組み立てる。古くなったら null を返す */
export async function readIfc(file: Blob, enc: string, alive: () => boolean, progress?: (frac: number, info: string) => void): Promise<IfcModel | null> {
  let dec: TextDecoder;
  try { dec = new TextDecoder(enc); } catch { dec = new TextDecoder('utf-8'); }
  // 【変更 0.9441】UTF-8 はバイトのまま、ほかの符号は文字にしてから UTF-8 にして部品に渡す (読み方は符号によらず同じ 1 つ)
  const direct = dec.encoding === 'utf-8';
  const bs = new IfcBytesScanner(direct);
  // 【変更 0.571】流し読みと進み具合は共通の土台で。量ごとに必ず譲るので、譲る間隔は 0
  const ctx = readerContext(alive, progress, 0);
  let done = 0, last = 0;
  try {
    const whole = await streamBytes(file, async value => {
      bs.feed(direct ? value : utf8.encode(dec.decode(value, { stream: true })));
      done += value.length;
      if (done - last > IFC_YIELD_BYTES) {   // 画面が固まらないように、ときどき手を離す
        last = done;
        ctx.progress(done / file.size, '');
        await ctx.yield();
        if (!ctx.alive()) return false;
      }
    }, { after: () => ctx.alive() });
    if (!whole) { bs.close(); return null; }
    if (!direct) bs.feed(utf8.encode(dec.decode()));
    return new IfcModel(bs.finish());
  } catch (e) { bs.close(); throw e; }
}
