// 【追加 0.9441】0.8521 までの IFC の流し読み (IfcScanner) と引数の読み (parseIfcArgs) を凍結したもの (TypeScript)。
// rust/kernels/src/ifc.rs (formats/ifc/ifc-read.ts の IfcBytesScanner・parseIfcArgs) と同じ結果になるかを tests/unit/wasm-kernels-9441.test.ts と
// tests/regress/ifc-wasm-compare.mjs で比べる。中身は 0.8521 のまま (import の道だけ直した。IfcModel は src のものを使う)
import { IFC_ENTITIES, IFC_TYPE_COUNTS } from '../../../src/common/limits';
import { p21DecodeStepString } from '../../../src/cad-engine/p21-text';
import type { IfcVal } from '../../../src/app/formats/ifc/ifc-read';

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


/** 【追加 0.8341】注釈・文字列の外で意味のある字 (; ' /) */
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
  // 【変更 0.8341】1 字ずつ見ず、次の ; ' / (注釈の中は */、文字列の中は ') まで indexOf と正規表現で跳ぶ。文が断片の中に収まるときは
  //   文の文字列を作らず、断片の位置のまま stmt に渡す (形状の行は数えるだけなので、切り出しも要らない)。0.8340 までは 1 字ずつ見て、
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
  // 文 1 つ (#番号 = 種類(引数…)) を読んで表に入れる。【変更 0.8341】文は s の [a0, b) (断片の中の位置のまま受ける)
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
    // 【変更 0.8341】閉じ括弧が文に無いときは、前と同じく文の最後の 1 字の前まで (slice の -1)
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

