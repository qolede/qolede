// =================================================================================================
// 【追加 0.543】IFC (ISO 16739、IFC2x3・IFC4・IFC4x3) の読み取り (IfcRead): 形状は読まず、属性と階層だけを取り出す
//
// IFC は STEP (ISO 10303-21) の文字なので自前で読める。形状 (web-ifc の wasm が要る) はここでは扱わない (0.590 から formats/ifc/ifc-geom)。
//   ・ファイルは流し読みする。座標や面などの形状の行は数えるだけで捨てる (数百 MB でも持たないように)。
//   ・行の中身 (引数) は、使うときに初めて読む (関係の行は組み立てで全部使うので、流し読みの中で読む)。
//   ・【変更 0.9441】流し読み (文に切る・番号と種類名・数える・残す行) と引数の読み (parseIfcArgs) は rust/kernels の ifc/scan.rs。
//     ここは部品が返した記録を JS の物にする所と、模型 (階層・属性の表) を組み立てる所。0.8521 までの TypeScript は残していない
//     (試験で比べるために tests/unit/ref/ifc-read-ts.ts に凍結した)。
//   ・階層は IfcRelAggregates・IfcRelNests・IfcRelContainedInSpatialStructure・IfcRelVoidsElement から作る。
//   ・プロパティ・数量・材料・分類は IfcRelDefinesByProperties・IfcRelDefinesByType・IfcRelAssociates* から引く。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================
import { readerContext, streamBytes } from '../../../common/reader-context';   // 【追加 0.571】
import { IFC_DETAIL_ROWS, IFC_DETAIL_SECTIONS, IFC_ENTITIES, IFC_TYPE_COUNTS, IFC_YIELD_BYTES } from '../../../common/limits';
import { p21DecodeStepString } from '../../../cad-engine/sxf/p21-text';
import { DiffArgs } from '../../../common/delivery/office-diff';   // 【追加 0.11973】
import { f64Bytes, type KernelsExports, openKernels, setIfcEnt, takeJson, utf16Bytes, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.9441】

export type IfcVal = string | number | boolean | null | { ref: number } | { en: string } | { ty: string; v: IfcVal } | IfcVal[];   // IFC の引数の値 (ref は参照、en は列挙、ty は型つきの値)

const NO_MESH = /^IFC(REL|PROPERTY|OPENINGELEMENT|OPENINGSTANDARDCASE|VOIDINGFEATURE|SPACE$)/;   // 【追加 0.590】

/* 【追加 0.9441】流し読みの結果 (0.8521 までの IfcScanner の中身と同じ形) */
export interface IfcScan {
  ents: Map<number, { type: string; raw: string; args?: IfcVal[] }>;   // 残す行 (形状でない行)。args は関係の行だけ、流し読みの中で読んだもの
  counts: Map<string, number>;   // 種類ごとの行の数 (出た順。種類は IFC_TYPE_COUNTS まで、残りは「(ほかの種類)」)
  shapes: Set<number>;   // 【追加 0.590】IfcProductDefinitionShape の番号 (形状を持つ物を見分ける。行そのものは持たない)
  head: { desc: string[]; name: string[]; schema: string };   // 【変更 0.11973】画面に出す字 (並びは「, 」でつないだもの)
  total: number;
  over: boolean;      // 持てる行数を超えた
}
/* 頭の文 (FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA) を読んで head に入れる */
function headStmt(head: IfcScan['head'], s: string) {
  // 【変更 0.11973】読むのは rust/kernels の ifc/detail.rs の ifc_head
  const r = withKernels((k, put) => { k.ifc_head(put(utf16Bytes(s)).ptr, s.length); return takeJson<[number, string[]] | null>(k); });
  if (!r) return;
  if (r[0] === 0) head.desc = r[1];
  else if (r[0] === 1) head.name = r[1];
  else head.schema = r[1][0] ?? '';
}

const IFC_PROP_ROWS = 5000;   // 【追加 0.760】1 回の表示で作るプロパティの行数の上限
const utf8 = new TextEncoder();
/*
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

// 【変更 0.11973】単位の表 (SI 接頭辞・測定値と数量の型の既定の単位) と空間の種類は rust/kernels の ifc/detail.rs
export interface IfcRow { name: string; value: string; unit?: string; note?: string }
export interface IfcSection { title: string; rows: IfcRow[] }   // 属性の見出し 1 つと、その行
export interface IfcDetail { id: number; type: string; title: string; base: IfcRow[]; sections: IfcSection[] }   // 物 1 つの属性

/* 読み終えた IFC の階層と属性 */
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
      const ids = Array.isArray(l) ? l.map(refOf).filter(r => r !== null) : [];
      const v = this.withEnts((k, put) => { k.ifc_units(put(f64Bytes(ids)).ptr, ids.length); return takeJson<string[]>(k); });
      for (let i = 0; i + 1 < v.length; i += 2) this.units.set(v[i]!, v[i + 1]!);
    }
  }
  // GlobalId で始まる物で、関係・型・定義でないもの
  private isLoose(e: { type: string; raw: string }) {
    if (/^IFC(REL|PROPERTY|ELEMENTQUANTITY|PROJECTLIBRARY|PERMEABLECOVERINGPROPERTIES|DOORLININGPROPERTIES|DOORPANELPROPERTIES|WINDOWLININGPROPERTIES|WINDOWPANELPROPERTIES)|(TYPE|STYLE|TEMPLATE|PROPERTIES)$/.test(e.type)) return false;
    return /^\s*'[0-9A-Za-z_$]{22}'/.test(e.raw);
  }
  /* 【追加 0.11973】部品が実体の行を js_ifc_ent で引けるようにして fn を呼ぶ */
  private withEnts<T>(fn: (k: KernelsExports, put: Parameters<Parameters<typeof withKernels>[0]>[1]) => T): T {
    return withKernels((k, put) => {
      setIfcEnt(id => {
        const e = this.ents.get(id);
        if (!e) return -1;
        const b = utf8.encode(e.type + '\x01' + ifcTypeName(e.type) + '\x01' + ifcTypeJp(e.type) + '\x01' + e.raw);
        const p = k.ifc_ent_buf(b.length) >>> 0;
        new Uint8Array(k.memory.buffer, p, b.length).set(b);
        return b.length;
      });
      try { return fn(k, put); } finally { setIfcEnt(null); }
    });
  }
  args(id: number): IfcVal[] {   // 実体 id の引数 (初めて見るときに分ける)
    const e = this.ents.get(id);
    if (!e) return [];
    if (!e.args) e.args = parseIfcArgs(e.raw);
    return e.args;
  }
  /* 【追加 0.590】形を取り出す相手: Representation (7 番目の引数) が IfcProductDefinitionShape を指す物。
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
  /* 木の 1 行の文字: 名前 (なければ長い名前や種類) */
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
  /* 検索の相手の文字 (名前・種類・GlobalId・タグ) */
  searchText(id: number) {
    const a = this.args(id), t = this.type(id);
    return [a[0], a[2], a[3], a[4], a[7]].filter(x => typeof x === 'string').join(' ') + ' ' + t + ' ' + ifcTypeName(t) + ' ' + ifcTypeJp(t);
  }
  /* 物 1 つの属性の一覧 */
  // 【変更 0.11973】組み立てるのは rust/kernels の ifc/detail.rs (プロパティ・数量・材料・分類・単位の読みも)
  detail(id: number): IfcDetail {
    const t = this.typeOf.get(id);
    const at = (m: Map<number, number[]>, x: number | undefined) => (x === undefined ? undefined : m.get(x));   // 番号 x に付いたもの
    const g = new DiffArgs().num(id).num(IFC_DETAIL_SECTIONS).num(IFC_DETAIL_ROWS).num(IFC_PROP_ROWS).num(t === undefined ? 0 : 1).num(t ?? 0);
    for (const l of [this.props.get(id), this.mats.get(id) ?? at(this.mats, t), this.cls.get(id), at(this.cls, t)]) { g.num(l ? l.length : 0); for (const x of l || []) g.num(x); }
    g.num(this.units.size);
    for (const [k, v] of this.units) g.str(k).str(v);
    return this.withEnts(() => g.json<IfcDetail>((k, ...v) => k.ifc_detail(...v)));
  }
}

function refOf(v: unknown): number | null { return v && typeof v === 'object' && 'ref' in v ? (v as { ref: number }).ref : null; }   // 値がほかの実体への参照なら、その番号 (そうでなければ null)

const tw = new Uint32Array(2), tf = new Float64Array(tw.buffer);
/*
 * 【追加 0.9441】rust/kernels の ifc/scan.rs が行の引数を読んだもの (値の並び。args_tape の説明) を JS の値にする。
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
      case 5: { const v = raw.slice(t[i + 1], t[i + 2]); i += 3; return p21DecodeStepString(v, true); }   // ISO 10303-21 の文字 (\\ と \S\ も戻す)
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

/*
 * 【追加 0.9441】IFC の流し読み (rust/kernels の ifc/scan.rs)。UTF-8 のバイトを片ずつ渡すと、残す行 (形状でない行) の引数の文字と頭の文だけを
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
  /* UTF-8 の片を読む */
  feed(b: Uint8Array) {
    const k = this.live();
    try {
      const p = k.ifc_buf(b.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, b.length).set(b);
      k.ifc_feed(b.length);
      this.take(k);
    } catch (e) { this.close(); throw e; }
  }
  /* 読み終える */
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
  /* 途中でやめる (部品を放す) */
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
/* 【追加 0.9441】文字の IFC を流し読みする (試験・小さな文字向け。ファイルは readIfc)。片の並びを渡せば片ずつ読む */
export function scanIfcText(text: string | Iterable<string>): IfcScan {
  const b = new IfcBytesScanner(false);
  for (const t of typeof text === 'string' ? [text] : text) b.feed(utf8.encode(t));
  return b.finish();
}

/* ファイルを流し読みして組み立てる。古くなったら null を返す */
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
