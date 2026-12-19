// 【追加 0.10051】DXF の図面を乱数で作る道具 (wasm-kernels-dxf の試験が使う)。
//   群コードの表は見本の DXF (リポジトリに入れない) を数えた、図形・表・物ごとの使う群コードの並び (値は入れていない)。
//   値は群コードの範囲で決める (文字・実数・整数・ハンドル・バイト列)。テキストの DXF とバイナリの DXF のどちらでも書ける。
export const ENT_CODES: Record<string, number[]> = {
  '3DFACE': [5,8,10,11,12,13,20,21,22,23,30,31,32,33,70,100,330,370,1000,1001,1002,1011,1021,1031,1040,1070],
  '3DSOLID': [1,2,5,8,70,100,290,330,350,1001,1011,1021,1031,1070,1071],
  'ACAD_TABLE': [1,2,5,8,10,11,20,21,30,31,40,41,67,90,91,92,93,94,95,96,100,102,140,141,142,145,170,171,172,173,174,175,176,177,178,310,330,342,343,344,360],
  'ARC': [5,6,8,10,20,30,40,48,50,51,60,62,67,100,102,330,370,1001,1005,1070,1071],
  'ATTDEF': [1,2,3,5,7,8,10,11,20,21,30,31,40,41,48,50,62,67,70,72,74,100,101,102,280,330,360,370,1001,1005,1070,1071],
  'ATTRIB': [1,2,5,7,8,10,11,20,21,30,31,40,41,48,50,51,62,67,70,71,72,74,100,101,102,330,360,370,1001,1005,1070,1071],
  'BLOCK': [1,2,3,4,5,6,8,10,20,30,48,62,67,70,100,330,370],
  'CIRCLE': [5,6,8,10,20,30,40,48,60,62,67,100,102,330,370,1001,1005,1070,1071],
  'DIMENSION': [1,2,3,5,8,10,11,13,14,15,16,20,21,23,24,25,26,30,31,33,34,35,36,40,42,48,50,60,70,71,73,74,75,100,102,280,330,360,370,1000,1001,1002,1005,1040,1070],
  'ELLIPSE': [5,6,8,10,11,20,21,30,31,40,41,42,62,100,210,220,230,330,370],
  'ENDBLK': [5,6,8,48,62,67,100,330,370],
  'HATCH': [2,5,6,8,10,11,20,21,30,40,41,42,43,44,45,46,47,48,49,50,51,52,53,62,70,71,72,73,75,76,77,78,79,91,92,93,97,98,100,210,220,230,330,370],
  'INSERT': [2,5,6,8,10,20,30,41,42,43,44,45,48,50,60,62,66,67,70,71,100,102,210,220,230,330,360,370,1000,1001,1002,1005,1010,1011,1020,1021,1030,1031,1040,1070,1071],
  'LEADER': [3,5,8,10,20,30,48,67,71,72,76,100,330,1000,1001,1002,1040,1070],
  'LINE': [5,6,8,10,11,20,21,30,31,39,48,60,62,67,100,102,330,370,1000,1001,1005,1011,1021,1031,1040,1070,1071],
  'LWPOLYLINE': [5,6,8,10,20,30,38,39,40,41,42,43,48,60,62,67,70,90,100,102,330,360,370,1001,1005,1070,1071],
  'MTEXT': [1,3,5,6,7,8,10,11,20,21,30,31,40,41,44,45,46,48,50,60,62,63,67,71,72,73,75,90,100,101,102,210,220,230,330,360,370,421,1000,1001,1002,1005,1040,1070,1071],
  'MULTILEADER': [5,8,10,11,12,13,14,15,16,20,21,22,23,24,25,26,30,31,32,33,34,35,36,40,41,42,43,44,45,46,47,90,91,92,93,95,100,102,110,111,112,120,121,122,130,131,132,140,141,142,143,145,170,171,172,173,174,175,176,177,178,179,290,291,292,293,294,295,296,297,300,301,302,303,304,305,310,330,340,341,343,344,360,1001,1070],
  'OLE2FRAME': [1,5,8,10,11,20,21,30,31,70,72,73,90,100,310,330],
  'PLANESURFACE': [1,5,8,70,71,72,92,100,310,330,1001,1011,1021,1031,1070,1071],
  'POINT': [5,6,8,10,20,30,48,62,67,100,330,370],
  'POLYLINE': [5,8,10,20,30,40,41,66,67,70,71,72,75,100,330,370],
  'SEQEND': [5,6,8,48,67,100,330,370],
  'SOLID': [5,6,8,10,11,12,13,20,21,22,23,30,31,32,33,39,62,67,100,330,370],
  'SPLINE': [5,6,8,10,11,12,13,20,21,22,23,30,31,32,33,40,41,42,43,44,48,62,70,71,72,73,74,100,210,220,230,330,370,1001,1070],
  'TEXT': [1,5,6,7,8,10,11,20,21,30,31,39,40,41,50,51,60,62,67,71,72,73,100,330,370,1001,1005,1070,1071],
  'TOLERANCE': [1,3,5,8,10,20,30,67,100,330,1000,1001,1002,1040,1070],
  'TRACE': [5,6,8,10,11,12,13,20,21,22,23,30,31,32,33,100,210,220,230,330],
  'VERTEX': [5,8,10,20,30,42,67,70,71,72,73,74,100,330,370],
  'VIEWPORT': [1,5,6,8,10,12,13,14,15,16,17,20,22,23,24,25,26,27,30,36,37,40,41,42,43,44,45,48,50,51,61,63,67,68,69,71,72,74,79,90,100,102,110,111,112,120,121,122,130,131,132,141,142,146,170,281,282,292,330,340,341,348,360,370,421],
};
export const TABLE_CODES: Record<string, number[]> = {
  'APPID': [2,5,70,100,330],
  'BLOCK_RECORD': [2,5,70,100,102,280,281,310,330,331,340,360,1000,1001,1002,1005,1070,1071],
  'DIMSTYLE': [2,3,4,5,6,7,40,41,42,43,44,45,46,47,48,49,50,70,71,72,73,74,75,76,77,78,79,100,102,105,140,141,142,143,144,145,146,147,148,170,171,172,173,174,175,176,177,178,179,270,271,272,273,274,275,276,277,278,279,280,281,282,283,284,285,286,287,288,289,330,340,341,342,371,372,1000,1001,1002,1040,1070],
  'LAYER': [2,5,6,62,70,100,102,290,330,347,348,360,370,390,420,1000,1001,1002,1005,1070,1071],
  'LTYPE': [2,3,5,40,44,45,46,49,50,70,72,73,74,75,100,330,340],
  'STYLE': [2,3,4,5,40,41,42,50,70,71,100,330,1000,1001,1002,1070,1071],
  'TABLE': [2,5,70,71,100,102,330,340,360,1000,1001,1071],
  'VIEW': [2,5,10,11,12,20,21,22,31,32,40,41,42,43,44,50,70,71,72,79,100,102,111,112,121,122,131,132,146,281,330,360],
  'VPORT': [2,5,10,11,12,13,14,15,16,17,20,21,22,23,24,25,26,27,36,37,40,41,42,43,44,50,51,60,61,63,65,70,71,72,73,74,75,76,77,78,79,100,102,110,111,112,120,121,122,130,131,132,141,142,146,281,282,292,330,348,360,361,421,1001,1070],
};
export const OBJ_CODES: Record<string, number[]> = {
  'ACAD_PROXY_OBJECT': [5,70,90,91,93,94,95,100,102,310,330,340,360,1001,1010,1020,1030],
  'DICTIONARY': [3,5,100,102,280,281,330,350,360,1000,1001,1040,1070],
  'IMAGEDEF': [1,5,10,11,20,21,90,100,102,280,281,330],
  'LAYOUT': [1,2,4,5,6,7,10,11,12,13,14,15,16,17,20,21,22,23,24,25,26,27,32,33,34,35,36,37,40,41,42,43,44,45,46,47,48,49,70,71,72,73,74,75,76,77,78,100,102,140,141,142,143,146,147,148,149,330,331,360,1000,1001,1070],
  'MLINESTYLE': [2,3,5,6,49,51,52,62,70,71,100,102,330],
  'SORTENTSTABLE': [5,100,102,330,331],
  'WIPEOUTVARIABLES': [5,70,100,102,330],
  'XRECORD': [1,2,3,4,5,6,7,8,9,10,11,20,21,30,31,40,41,42,62,70,71,72,77,90,91,92,93,94,95,100,102,140,141,142,148,149,171,175,179,270,271,273,280,282,284,290,291,292,294,298,300,301,302,303,304,305,306,307,308,309,310,330,331,340,341,343,360,370,1000,1001,1002,1070,1071],
};

/** 種類を知らない図形・物に使う群コード (よく出るもの) */
const GENERIC = [1, 2, 3, 5, 8, 10, 11, 12, 20, 21, 22, 30, 40, 41, 42, 50, 62, 70, 71, 72, 90, 91, 92, 100, 210, 220, 230, 310, 330, 340];
/** 見本に無いが dxf.ts が読む図形 (仕様書の群コード) */
const EXTRA: Record<string, number[]> = {
  MLINE: [2, 5, 8, 10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33, 40, 41, 70, 71, 72, 73, 74, 75, 210, 220, 230, 340],
  IMAGE: [5, 8, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 30, 31, 32, 70, 71, 91, 280, 281, 282, 283, 290, 340, 360],
  WIPEOUT: [5, 8, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 30, 31, 32, 70, 71, 91, 280, 281, 282, 283, 290, 340],
  XLINE: [5, 8, 10, 11, 20, 21, 30, 31], RAY: [5, 8, 10, 11, 20, 21, 30, 31],
  MESH: [5, 8, 10, 20, 30, 71, 72, 91, 92, 93, 94, 90, 95, 140],
  SHAPE: [2, 5, 8, 10, 20, 30, 40, 41, 50, 51, 210, 220, 230],
  ARC_DIMENSION: [1, 2, 3, 5, 8, 10, 11, 13, 14, 15, 16, 20, 21, 23, 24, 25, 26, 40, 41, 42, 70, 71, 279],
  LARGE_RADIAL_DIMENSION: [1, 2, 3, 5, 8, 10, 11, 13, 14, 15, 20, 21, 23, 24, 25, 40, 70],
  HELIX: [5, 8, 10, 11, 12, 20, 21, 22, 30, 31, 32, 40, 41, 42, 70, 71, 72, 73, 74, 90, 91, 290],
  OLE2FRAME: [5, 8, 10, 11, 20, 21, 30, 31, 70, 71, 72, 90, 310],
  PDFUNDERLAY: [5, 8, 10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 41, 42, 43, 50, 280, 281, 282, 340],
  DWFUNDERLAY: [5, 8, 10, 11, 20, 21, 30, 41, 42, 50, 280, 340], DGNUNDERLAY: [5, 8, 10, 11, 20, 21, 30, 41, 42, 50, 280, 340],
  ARCALIGNEDTEXT: [1, 2, 3, 5, 7, 8, 10, 20, 30, 40, 41, 42, 43, 44, 45, 46, 50, 51, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 90, 280, 285, 340],
  MPOLYGON: [2, 5, 8, 10, 11, 20, 21, 30, 52, 62, 70, 71, 72, 73, 75, 76, 77, 78, 91, 92, 93, 98, 99, 450, 452, 453, 460, 461, 462, 463, 470],
  SECTION: [1, 5, 8, 10, 11, 20, 21, 30, 31, 40, 41, 62, 70, 90, 91, 92, 360],
  GEOPOSITIONMARKER: [1, 3, 5, 7, 8, 10, 11, 20, 21, 30, 40, 50, 70, 90, 100, 101], LIGHT: [1, 5, 8, 10, 20, 30, 40, 70, 90], MLEADER: [],
  TRACE: [5, 8, 10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33], '3DSOLID': [1, 3, 5, 8, 70, 100, 290, 350], REGION: [1, 3, 5, 8, 70], BODY: [1, 3, 5, 8, 70],
  AECC_THING: [5, 8, 90, 92, 310, 330], ACAD_PROXY_ENTITY: [5, 8, 90, 91, 92, 93, 95, 310, 330],
};
EXTRA.MLEADER = ENT_CODES.MULTILEADER || [];
const OBJ_EXTRA: Record<string, number[]> = {
  GEODATA: [5, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 30, 31, 40, 41, 46, 70, 90, 91, 92, 93, 94, 95, 96, 210, 220, 230, 301, 302, 303, 304, 305, 306, 307, 330],
  SPATIAL_FILTER: [5, 10, 11, 20, 21, 30, 31, 40, 41, 70, 71, 72, 73, 210, 220, 230, 330],
  PDFDEFINITION: [1, 2, 5, 330], DWFDEFINITION: [1, 2, 5, 330], DGNDEFINITION: [1, 2, 5, 330],
};
const HEADER_VARS: Array<[string, number]> = [['$ACADVER', 1], ['$DWGCODEPAGE', 3], ['$LTSCALE', 40], ['$ATTMODE', 70], ['$DIMASZ', 40], ['$DIMGAP', 40], ['$DIMSCALE', 40],
  ['$DIMTXT', 40], ['$HYPERLINKBASE', 1], ['$INSUNITS', 70], ['$LASTSAVEDBY', 1], ['$LUNITS', 70], ['$LWDISPLAY', 290], ['$PDMODE', 70], ['$PDSIZE', 40],
  ['$TDCREATE', 40], ['$TDINDWG', 40], ['$TDUCREATE', 40], ['$TDUPDATE', 40], ['$TDUUPDATE', 40], ['$TEXTSIZE', 40], ['$EXTMIN', 10], ['$EXTMAX', 10],
  ['$DIMEXO', 40], ['$DIMEXE', 40], ['$DIMDEC', 70], ['$DIMZIN', 70], ['$DIMTAD', 70], ['$DIMBLK', 1], ['$DIMSAH', 70], ['$DIMPOST', 1], ['$DIMCLRD', 70], ['$DIMLFAC', 40]];

export type Rnd = (n: number) => number;
/** 1 組 (群コードと値)。値は文字 (テキストの DXF にそのまま書く) かバイト列 (文字コードの決まった字・310 の中身) */
export interface Pair { c: number; v: string | number[]; num?: number; }
/** 群コードの値の型 (バイナリ DXF の書き方。dxf.ts の tokenizeBinaryTs と同じ範囲) */
export function codeKind(c: number): 'f64' | 'i16' | 'i32' | 'i64' | 'bool' | 'bin' | 'str' {
  if ((c >= 10 && c <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469) || (c >= 1010 && c <= 1059)) return 'f64';
  if ((c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409) || (c >= 1060 && c <= 1070)) return 'i16';
  if ((c >= 80 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459) || c === 1071) return 'i32';
  if (c >= 160 && c <= 169) return 'i64';
  if (c >= 290 && c <= 299) return 'bool';
  if ((c >= 310 && c <= 319) || c === 1004) return 'bin';
  return 'str';
}

/** 図面を作る。opts.sjis = Shift_JIS の字を混ぜる、opts.utf8 = UTF-8 の字を混ぜる */
export class DxfMaker {
  rnd: Rnd;
  pick<T>(a: T[]): T { return a[this.rnd(a.length)]; }
  layers = ['0', 'A', 'WALL', 'Defpoints', 'L-1', 'x'];
  blocks = ['B1', 'B2', '*D1', '*D2', '*U3', '*Model_Space', '*Paper_Space', '*Paper_Space0', 'DOOR'];
  handles: string[] = [];
  layerH: string[] = []; brH: string[] = [];   // 【追加 0.10859】表の LAYER・BLOCK_RECORD のハンドル
  entH: string[] = []; insH: string[] = [];   // 【追加 0.10860】図形・INSERT のハンドル (描く順・切り抜きが指す)
  noteEnt(e: Pair[]) { const h = e.find(p => p.c === 5); if (!h) return; this.entH.push(String(h.v)); if (String(e[0].v).trim() === 'INSERT') this.insH.push(String(h.v)); }
  styles = ['STANDARD', 'Standard', 'TATE', 'ROMANS', '@MS'];
  ltypes = ['CONTINUOUS', 'DASHED', 'CENTER', 'ByLayer', 'ByBlock', 'HIDDEN'];
  dimstyles = ['STANDARD', 'ISO-25', 'D1'];
  sjis: boolean; utf8: boolean; weird: number;
  constructor(rnd: Rnd, opts: { sjis?: boolean; utf8?: boolean; weird?: number } = {}) {
    this.rnd = rnd; this.sjis = !!opts.sjis; this.utf8 = !!opts.utf8; this.weird = opts.weird ?? 8;
    for (let i = 0; i < 40; i++) this.handles.push((0x10 + i * 7).toString(16).toUpperCase());
  }
  num(): number {
    const r = this.rnd;
    const base = [0, 1, -1, 0.5, 2.5, 10, 100, -250.75, 1000, 1e6, 1e-9, 3.14159, 6.2832, 90, 180, 270, 45, 360][r(18)];
    if (r(this.weird * 6) === 0) return [NaN, Infinity, -Infinity, 1e300, -1e300, 5e-324, -0][r(7)];
    return r(3) ? base * (r(2) ? Math.random() * 3 : 1) : base;
  }
  int(lo: number, hi: number) { return lo + this.rnd(hi - lo + 1); }
  numText(v: number): string {
    if (this.rnd(this.weird * 4) === 0) return this.pick(['', ' ', 'abc', '1e', '0x10', '1,5', '  12  ', '+3', '.5', '-.0', '1.#INF', 'nan']);
    return String(v);
  }
  text(): string | number[] {
    const r = this.rnd;
    if (this.sjis && r(3) === 0) return this.pick([[0x93, 0xb9, 0x98, 0x48], [0x95, 0xbd, 0x96, 0xca, 0x90, 0x7d], [0x82, 0xa0], [0x83, 0x65, 0x83, 0x58, 0x83, 0x67], [0x81, 0x40, 0x41], [0x8a, 0xbf, 0x5c, 0x50, 0x8e, 0x9a], [0xb1, 0xb2]]);
    if (this.utf8 && r(3) === 0) return this.pick(['道路平面図', '⌀50', 'é', '①', '\u{1F600}', 'Ä\\PÖ']);
    return this.pick(['ABC', '', ' lead', 'trail ', 'A^JB^ C', '^I1^M', 'x^2', '%%c50', '%%d%%p%%u', '\\U+2300 \\M+182A1', '{\\fArial|b1|i0;Bold} \\P2nd',
      '\\S1^2;', '\\S1#2;', '\\H2.5x;Big\\W0.8;', '\\A1;mid', '\\C1;red\\c255;', '\\pxql;Q', '\\Ln\\lU\\On\\o', '<>', '1.25', 'ROMANS-beside', 'A'.repeat(300),
      '{\\Q15;o}', '\\X\\Pnext', 'tab\there', '\\~nb', '}{', '\\', 'DWGPROPS COOKIE', 'Key=Val', '=x']);
  }
  handle(): string { return this.rnd(12) === 0 ? this.pick(['0', '', 'ZZ', '-1', 'FFFFFFFFFFFF']) : this.pick(this.handles); }
  /** 群コード c の値 (図形の種類 t で変える) */
  value(c: number, t: string): string | number[] {
    const r = this.rnd;
    switch (c) {
      case 1: return t === 'TEXT' || t === 'MTEXT' || t.startsWith('ATT') || t === 'XRECORD' || r(2) ? this.text() : this.pick(['', 'PDFNAME', 'img.png', 'C:\\x\\a.jpg', 'AcDbThing', '400 22 1 1']);
      case 2: return this.pick(t === 'HATCH' || t === 'MPOLYGON' ? ['SOLID', 'ANSI31', 'AR-CONC', 'NET', 'USER', 'xx'] : t === 'TABLE' ? ['LAYER', 'LTYPE', 'STYLE', 'DIMSTYLE', 'BLOCK_RECORD'] : t === 'MLINE' ? ['STANDARD', 'M2'] : this.blocks);
      case 3: return r(2) ? this.text() : this.pick(this.dimstyles);
      case 5: case 105: return this.handle();
      case 6: return this.pick(this.ltypes);
      case 7: return this.pick(this.styles);
      case 8: return this.pick(this.layers);
      case 62: return this.numText(this.pick([0, 1, 2, 7, 8, 30, 250, 256, 257, -3, 999]));
      case 67: return this.numText(this.pick([0, 0, 1]));
      case 60: return this.numText(this.pick([0, 0, 0, 1]));
      case 66: return this.numText(this.pick([0, 1]));
      case 210: case 220: return this.numText(r(4) ? 0 : this.num());
      case 230: return this.numText(r(4) ? this.pick([1, -1]) : this.num());
      case 420: return this.numText(this.pick([0xff0000, 0x00ff00, 0x123456, -1, 0]));
      case 100: return this.pick(['AcDbEntity', 'AcDbLine', 'AcDbText', 'AcDbMText', 'AcDbBlockReference', 'AcDbDimension', 'AcDbAlignedDimension', 'AcDbRotatedDimension', 'AcDb2dPolyline', 'AcDbPolyline', 'AcDbHatch', 'AcDbMLeader', 'AcDbXrecord', 'AcDbLayout', 'AcDbAttribute', 'AcDbAttributeDefinition', 'AcDbGeoPositionMarker']);
      case 101: return this.pick(['Embedded Object', 'Embedded Object', 'Other']);
      case 102: return this.pick(['{ACAD_REACTORS', '{ACAD_XDICTIONARY', '}', '{BLKREFS', 'CONTEXT_DATA{', 'LEADER{', 'LEADER_LINE{', '}']);
      case 999: return 'comment';
    }
    if (c >= 330 && c <= 369) return this.handle();
    if (c >= 390 && c <= 399) return this.handle();
    if (c === 480 || c === 481) return this.handle();
    const k = codeKind(c);
    if (k === 'f64') return this.numText(this.num());
    if (k === 'i16' || k === 'i32' || k === 'i64') {
      if (t === 'INSERT' && (c === 70 || c === 71)) return this.numText(r(4));   // 配列挿入の列と行 (大きいと図形が 100 万個になり、比べるのが遅い)
      if (c === 70 || c === 90 || c === 170 || c === 280) return this.numText(r(3) ? r(8) : this.pick([1, 2, 4, 8, 16, 32, 64, 128, 192, 256, 4096, 65535, -1]));
      if (c >= 90 && c <= 99) return this.numText(r(6));
      return this.numText(r(4) ? r(6) : this.pick([0, 1, 2, 3, 4, 5, 100, -1, 32767]));
    }
    if (k === 'bool') return this.numText(r(2));
    if (k === 'bin') { const n = r(4) ? r(24) : r(127); return Array.from({ length: n * 2 }, () => '0123456789ABCDEF'.charCodeAt(r(16))); }
    if (c >= 1000) return r(2) ? this.text() : this.pick(['ACAD', 'DSTYLE', '{', '}', 'AcadAnnotative']);
    return r(2) ? this.text() : this.pick(['', 'x', 'STANDARD', 'Model', 'Layout1']);
  }
  /** 群コードの並び codes に沿って 1 つの記録を作る (ときどき抜く・重ねる・入れ替える・点を繰り返す) */
  record(type: string, codes: number[]): Pair[] {
    const r = this.rnd, out: Pair[] = [{ c: 0, v: type }];
    if ((type === 'MULTILEADER' || type === 'MLEADER') && r(3) > 0) return this.mleader(type);
    if (type === 'MESH' && r(3) > 0) return this.mesh();
    if ((type === 'HATCH' || type === 'MPOLYGON') && r(3) > 0) return this.hatch(type);   // 【追加 0.10857】境界の道・模様・段階の色の並び   // 【追加 0.10856】頂点・面・辺の並び   // 【追加 0.10854】CONTEXT_DATA{ の入れ子の並び
    let list = codes.length ? codes.slice() : GENERIC;
    if (r(6) === 0) list = list.filter(() => r(3) > 0);
    // 点を繰り返す図形 (折れ線・スプライン・ハッチング・引出線など)
    const reps = /^(LWPOLYLINE|SPLINE|HATCH|MPOLYGON|LEADER|MLINE|MESH|MULTILEADER|MLEADER|ACAD_TABLE|IMAGE|WIPEOUT|SPATIAL_FILTER|LAYOUT|LTYPE)$/.test(type) ? 1 + r(5) : 1;
    for (let k = 0; k < reps; k++) {
      for (const c of list) {
        if (k > 0 && !(c >= 10 && c <= 59) && !(c >= 70 && c <= 99) && c !== 1 && c !== 3) continue;
        if (r(this.weird * 3) === 0) continue;
        out.push({ c, v: this.value(c, type) });
        if (r(this.weird * 6) === 0) out.push({ c, v: this.value(c, type) });
      }
    }
    if (r(this.weird * 2) === 0 && out.length > 3) { const i = 1 + r(out.length - 1), j = 1 + r(out.length - 1); [out[i], out[j]] = [out[j], out[i]]; }
    if (type === 'MTEXT' && r(3) === 0) out.push(...this.mtextCols());   // 【追加 0.10855】段組み
    if (r(8) === 0) out.push({ c: 1001, v: this.pick(['ACAD', 'AcadAnnotative', 'DSTYLE']) }, { c: 1000, v: 'DSTYLE' }, { c: 1002, v: '{' }, { c: 1070, v: this.numText(this.pick([40, 140, 147, 41, 77, 271, 173, 342])) }, { c: this.pick([1040, 1070, 1005]), v: this.numText(this.num()) }, { c: 1002, v: '}' });
    return out;
  }
  /** 【追加 0.10859】VIEWPORT: 中心・大きさ・番号・見る中心と高さ・傾き・状態・凍結した画層 (331)・切り抜き (340)、ときどき R12 の拡張データ MVIEW */
  viewport(): Pair[] {
    const r = this.rnd, out: Pair[] = [{ c: 0, v: 'VIEWPORT' }, { c: 5, v: this.handle() }, { c: 8, v: this.pick(this.layers) }];
    const put = (c: number, v: string) => { if (r(this.weird * 3)) out.push({ c, v }); };
    const n = () => this.numText(this.num()), pos = () => this.numText(this.pick([100, 50, 297, 1, 0, -5]));
    put(100, 'AcDbViewport'); put(10, n()); put(20, n()); put(40, pos()); put(41, pos());
    put(68, this.numText(this.pick([1, 1, 2, 0, -1]))); put(69, this.numText(this.pick([1, 2, 3, 0, 4])));
    put(12, n()); put(22, n()); put(17, n()); put(27, n()); put(45, pos()); put(51, this.numText(this.pick([0, 0, 90, 360, 30, 720])));
    put(90, this.numText(this.pick([0, 0x10000, 0x20000, 0x18000, 32768])));
    if (r(3) === 0) put(340, this.handle());
    for (let k = r(3); k > 0; k--) put(331, this.layerH.length && r(3) ? this.pick(this.layerH) : this.handle());
    if (r(3) === 0) {
      out.push({ c: 1001, v: this.pick(['ACAD', 'acad', 'OTHER']) }, { c: 1000, v: this.pick(['MVIEW', 'mvıew', 'X']) }, { c: 1002, v: '{' }, { c: 1070, v: '16' });
      put(1010, n()); put(1020, n()); put(1030, '0');
      for (let k = 0; k < 4; k++) put(1040, n());
      for (let k = r(3); k > 0; k--) put(1003, this.pick(this.layers));
      out.push({ c: 1002, v: '}' });
    }
    return out;
  }
  /** 【追加 0.10857】HATCH・MPOLYGON: 境界の道 (折れ線・線・円弧・楕円弧・スプライン)・模様の線・シードポイント・段階の色 (数はときどき合わない) */
  hatch(type: string): Pair[] {
    const r = this.rnd, mp = type === 'MPOLYGON', out: Pair[] = [{ c: 0, v: type }, { c: 5, v: this.handle() }, { c: 8, v: this.pick(this.layers) }];
    const put = (c: number, v: string) => { if (r(this.weird * 4)) out.push({ c, v }); };
    const n = () => this.numText(this.num()), cnt = (k: number) => this.numText(r(6) ? k : this.pick([k + 1, k - 1, -1, 0, NaN, 0x10]));
    const pt = (c: number) => { put(c, n()); put(c + 10, n()); };
    if (r(3)) put(62, this.numText(this.pick([1, 5, 256])));
    put(100, mp ? 'AcDbMPolygon' : 'AcDbHatch'); put(10, '0'); put(20, '0'); put(30, '0');
    if (r(4) === 0) { put(210, '0'); put(220, '0'); put(230, '-1'); }
    put(2, this.pick(['SOLID', 'ANSI31', 'solid ', 'NET', 'USER', '']));
    put(mp ? 71 : 70, this.numText(r(2))); if (!mp) put(71, this.numText(r(2)));
    const nl = r(4); put(91, cnt(nl));
    for (let l = 0; l < nl; l++) {
      const flag = this.pick([2, 3, 0, 1, 8, 10, 16, 7, 0x10]); put(92, this.numText(flag));
      if (flag & 2) {
        put(72, this.numText(r(2))); put(73, this.numText(r(2)));
        const m = r(6); put(93, cnt(m));
        for (let k = 0; k < m; k++) { pt(10); if (r(2)) put(42, this.numText(this.pick([0, 0.5, -1, 1, this.num()]))); }
      } else {
        const ne = r(5); put(93, cnt(ne));
        for (let e = 0; e < ne; e++) {
          const ty = this.pick([1, 1, 2, 3, 4, 5]); put(72, this.numText(ty));
          if (ty === 1) { pt(10); pt(11); }
          else if (ty === 2) { pt(10); put(40, n()); put(50, n()); put(51, n()); put(73, this.numText(r(2))); }
          else if (ty === 3) { pt(10); pt(11); put(40, this.numText(this.pick([0.5, 1, 0.25]))); put(50, n()); put(51, n()); put(73, this.numText(r(2))); }
          else if (ty === 4) {
            put(94, this.numText(this.pick([3, 2, 1]))); put(73, this.numText(r(2))); put(74, '0');
            const nc = 2 + r(5), deg = 3, nk = nc + deg + 1; put(95, cnt(nk)); put(96, cnt(nc));
            for (let k = 0; k < nk; k++) put(40, this.numText(Math.min(Math.max(k - deg, 0), nc - deg)));
            const w = r(3) === 0; for (let k = 0; k < nc; k++) { pt(10); if (w) put(42, this.numText(this.pick([1, 0.5, 2]))); }
            if (r(2)) { const nf = r(4); put(97, cnt(nf)); for (let k = 0; k < nf; k++) pt(11); if (r(2)) { pt(12); pt(13); } }
          }
        }
      }
      if (r(2)) { put(97, '1'); put(330, this.handle()); }
    }
    put(75, this.numText(this.pick([0, 1, 2, 3]))); put(76, this.numText(r(3)));
    if (mp) { if (r(2)) { put(11, n()); put(21, n()); } put(this.pick([63, 421]), this.numText(this.pick([1, 5, 300, 0xff8800, -1]))); }
    put(52, n()); put(41, this.numText(this.pick([1, 0, 2.5, this.num()]))); put(77, '0');
    const npl = r(4); put(78, cnt(npl));
    for (let k = 0; k < npl; k++) { put(53, n()); put(43, n()); put(44, n()); put(45, n()); put(46, n()); const nd = r(4); put(79, cnt(nd)); for (let q = 0; q < nd; q++) put(49, n()); }
    if (r(2)) put(47, n());
    const ns = r(3); put(98, cnt(ns)); for (let k = 0; k < ns; k++) pt(10);
    if (r(2)) {
      put(450, this.numText(this.pick([1, 1, 0]))); put(451, '0'); put(452, this.numText(r(2))); put(453, this.numText(r(3)));
      put(460, n()); put(461, n());
      for (let k = r(3); k > 0; k--) { put(463, n()); put(this.pick([63, 421, 421]), this.numText(this.pick([1, 5, 300, 0xff8800, -1, 0x00ff00]))); }
      put(462, n()); put(470, this.pick(['LINEAR', 'CYLINDER', 'INVSPHERICAL', 'x']));
    }
    if (r(3) === 0) { const k = 1 + r(out.length - 1), j = 1 + r(out.length - 1); [out[k], out[j]] = [out[j], out[k]]; }
    return out;
  }
  /** 【追加 0.10856】MESH: 代理図形の 92 (ときどき)・100 AcDbSubDMesh・92 頂点の数と頂点・93 と面の並び・94 と辺の並び (数はときどき合わない) */
  mesh(): Pair[] {
    const r = this.rnd, out: Pair[] = [{ c: 0, v: 'MESH' }, { c: 5, v: this.handle() }, { c: 8, v: this.pick(this.layers) }];
    const cnt = (n: number) => this.numText(r(5) ? n : this.pick([n + 1, n - 1, -1, 0, NaN, 0x10]));
    const put = (c: number, v: string) => { if (r(this.weird * 4)) out.push({ c, v }); };
    if (r(3) === 0) put(92, this.numText(r(40)));
    if (r(6)) put(100, 'AcDbSubDMesh');
    put(71, '2'); put(72, '0'); put(91, this.numText(r(3)));
    const nv = r(7); put(92, cnt(nv));
    for (let k = 0; k < nv; k++) { put(10, this.numText(this.num())); put(20, this.numText(this.num())); put(30, '0'); }
    const nf = r(3), fl: string[] = [];
    for (let f = 0; f < nf; f++) { const m = 3 + r(2); fl.push(String(m)); for (let q = 0; q < m; q++) fl.push(this.numText(r(nv + 2))); }
    put(93, cnt(fl.length)); for (const v of fl) put(90, v);
    const ne = r(4); put(94, cnt(ne)); for (let e = 0; e < ne * 2; e++) put(90, this.numText(r(nv + 2)));
    put(95, '0'); put(90, '0');
    return out;
  }
  /** 【追加 0.10855】MTEXT の段組み: R2007 の 75〜50 の並び・R2018 の埋め込みの物 (101)・R2000 の拡張データ (ACAD_MTEXT_*) のどれか (重ねることも) */
  mtextCols(): Pair[] {
    const r = this.rnd, out: Pair[] = [], n = () => this.numText(this.pick([0, 1, 2, 3, 5, 10, 2.5, -1, 0.5, 100, NaN])), k = r(8);
    const put = (c: number, v: string) => { if (r(this.weird * 2)) out.push({ c, v }); };
    if (k & 1) { put(75, this.numText(this.pick([0, 1, 2, 2]))); put(76, n()); put(78, n()); put(79, n()); put(48, n()); put(49, n()); put(50, n()); for (let h = r(4); h > 0; h--) put(50, n()); put(46, n()); }
    if (k & 2) { put(101, 'Embedded Object'); for (const c of [70, 10, 20, 11, 21, 40, 41, 46, 71, 72, 44, 45, 73, 74, 46, 46]) put(c, n()); }
    if (k & 4 || k === 0) {
      out.push({ c: 1001, v: 'ACAD' });
      if (r(2)) {
        put(1000, 'ACAD_MTEXT_COLUMN_INFO_BEGIN');
        for (const c of [75, 76, 78, 79, 48, 49]) { put(1070, String(c)); put(this.pick([1070, 1040, 1070]), c === 75 ? this.numText(this.pick([1, 1, 2, 0])) : c === 48 ? this.numText(this.pick([10, 2.5, 0, -1])) : n()); }
        put(1070, '50'); const m = r(4); put(1070, String(m)); for (let h = 0; h < m; h++) put(1040, n());
        if (r(2)) { put(1070, '76'); put(1070, n()); put(1070, '46'); put(1040, n()); }   // 高さの後に続く組
        put(1000, 'ACAD_MTEXT_COLUMN_INFO_END');
      }
      if (r(2)) { put(1000, 'ACAD_MTEXT_COLUMNS_BEGIN'); const m = r(4); put(1070, String(m)); for (let h = 0; h < m; h++) put(1005, this.handle()); put(1000, 'ACAD_MTEXT_COLUMNS_END'); }
      if (r(2)) { put(1000, 'ACAD_MTEXT_DEFINED_HEIGHT_BEGIN'); put(1070, '46'); put(1040, n()); put(1000, 'ACAD_MTEXT_DEFINED_HEIGHT_END'); }
    }
    return out;
  }
  /** 【追加 0.10854】MULTILEADER: 外の群・CONTEXT_DATA{ (文字・ブロック・LEADER{・LEADER_LINE{ の入れ子)・外の群 (ときどき抜く・重ねる・入れ替える) */
  mleader(type: string): Pair[] {
    const r = this.rnd, out: Pair[] = [{ c: 0, v: type }, { c: 5, v: this.handle() }, { c: 8, v: this.pick(this.layers) }, { c: 100, v: 'AcDbMLeader' }];
    const put = (c: number, v?: string) => { if (r(this.weird * 3) === 0) return; out.push({ c, v: v ?? String(this.value(c, type)) }); if (r(this.weird * 6) === 0) out.push({ c, v: v ?? String(this.value(c, type)) }); };
    const outer = () => {
      put(170, this.numText(this.pick([0, 1, 2, 2, 1, 7]))); put(91, this.numText(this.pick([-1056964608, -1023410176, 0, 5, 256])));
      put(291, this.numText(r(2))); put(342, this.handle()); put(42, this.numText(this.num()));
    };
    if (r(2)) outer();
    put(300, r(8) ? 'CONTEXT_DATA{' : 'x');
    for (const c of [40, 10, 20, 41, 140, 145]) put(c, this.numText(this.num()));
    put(290, this.numText(r(3) ? 1 : 0)); put(304, String(this.value(1, 'MTEXT')));
    for (const c of [12, 22, 13, 23, 42, 43]) put(c, this.numText(c === 13 || c === 23 ? this.pick([0, 1, -1, 0.5, this.num()]) : this.num()));
    put(171, this.numText(this.pick([1, 2, 5, 9, 0, 12])));
    put(90, this.numText(this.pick([-1056964608, -1023410176, 0, 5])));
    put(296, this.numText(r(2))); put(341, this.handle());
    for (const c of [15, 25, 16, 46]) put(c, this.numText(this.num()));
    for (let n = r(4); n > 0; n--) {
      put(302, r(10) ? 'LEADER{' : 'x');
      for (const c of [290, 291, 10, 20, 11, 21, 40, 90]) put(c, this.numText(c === 11 || c === 21 ? this.pick([0, 1, -1, this.num()]) : this.num()));
      for (let m = r(4); m > 0; m--) {
        put(304, r(10) ? 'LEADER_LINE{' : 'x');
        for (let k = r(5); k > 0; k--) { put(10, this.numText(this.num())); put(20, this.numText(this.num())); put(30, '0'); }
        put(91, this.numText(r(3)));
        put(305, '}');
      }
      put(303, '}');
    }
    put(301, '}');
    if (r(2)) outer();
    if (r(this.weird * 2) === 0 && out.length > 3) { const i = 1 + r(out.length - 1), j = 1 + r(out.length - 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }
  entity(): Pair[] {
    const r = this.rnd;
    const names = Object.keys(ENT_CODES).concat(Object.keys(EXTRA));
    const t = this.pick(names);
    if (t === 'POLYLINE' || (t === 'INSERT' && r(4) === 0)) {
      // 頂点の続く図形 (POLYLINE と VERTEX と SEQEND、属性つきの INSERT と ATTRIB と SEQEND)
      const head = this.record(t, ENT_CODES[t]);
      if (t === 'INSERT') head.push({ c: 66, v: '1' });
      const n = r(7);
      for (let i = 0; i < n; i++) {
        const v = this.record(t === 'POLYLINE' ? 'VERTEX' : 'ATTRIB', ENT_CODES[t === 'POLYLINE' ? 'VERTEX' : 'ATTRIB']);
        if (t === 'POLYLINE' && r(3) === 0) v.push({ c: 70, v: this.pick(['192', '128', '16', '32', '64']) }, { c: 71, v: String(1 + r(4)) }, { c: 72, v: String(-1 - r(4)) }, { c: 73, v: String(r(5)) });
        head.push(...v);
      }
      if (r(10)) head.push({ c: 0, v: 'SEQEND' }, { c: 8, v: '0' });
      return head;
    }
    return this.record(t, ENT_CODES[t] || EXTRA[t] || []);
  }
  section(name: string, body: Pair[]): Pair[] { return [{ c: 0, v: 'SECTION' }, { c: 2, v: name }, ...body, { c: 0, v: 'ENDSEC' }]; }
  header(): Pair[] {
    const r = this.rnd, out: Pair[] = [];
    const vars = HEADER_VARS.filter(() => r(3) === 0);
    if (this.sjis) vars.push(['$DWGCODEPAGE', 3]);
    for (const [n, c] of vars) {
      out.push({ c: 9, v: n });
      if (n === '$ACADVER') out.push({ c: 1, v: this.pick(['AC1009', 'AC1012', 'AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032', 'ACX', 'AC1001']) });
      else if (n === '$DWGCODEPAGE') out.push({ c: 3, v: this.sjis ? this.pick(['ANSI_932', 'ANSI_932', 'DOS932', 'ANSI_1252']) : this.pick(['ANSI_1252', 'ASCII', 'UTF8', 'ANSI_1250', 'ANSI_936', 'ANSI_949', 'ANSI_950', 'ANSI_1251', 'xx']) });
      else if (c === 10) out.push({ c: 10, v: this.numText(this.num()) }, { c: 20, v: this.numText(this.num()) }, { c: 30, v: '0' });
      else out.push({ c, v: this.value(c, 'HEADER') });
    }
    return this.section('HEADER', out);
  }
  tables(): Pair[] {
    const r = this.rnd, out: Pair[] = [];
    for (const t of ['VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD']) {
      if (r(4) === 0) continue;
      out.push({ c: 0, v: 'TABLE' }, { c: 2, v: t }, { c: 5, v: this.handle() }, { c: 70, v: String(r(5)) });
      const n = r(5);
      for (let i = 0; i < n; i++) {
        const rec = this.record(t, TABLE_CODES[t] || GENERIC);
        // 名前 (2) は表ごとの名前の一覧から
        const pool = t === 'LAYER' ? this.layers : t === 'LTYPE' ? this.ltypes : t === 'STYLE' ? this.styles : t === 'DIMSTYLE' ? this.dimstyles : t === 'BLOCK_RECORD' ? this.blocks : ['*ACTIVE', 'ACAD'];
        for (const p of rec) if (p.c === 2) p.v = this.pick(pool);
        if (t === 'LAYER' || t === 'BLOCK_RECORD') for (const p of rec) if (p.c === 5) (t === 'LAYER' ? this.layerH : this.brH).push(String(p.v));   // 【追加 0.10859】ビューポート・用紙が指すハンドル
        if (t === 'STYLE' && r(3) === 0) rec.push({ c: 70, v: this.pick(['4', '0', '1']) }, { c: 3, v: this.pick(['msgothic.ttc', 'romans.shx', 'arial.ttf', '']) }, { c: 1001, v: 'ACAD' }, { c: 1000, v: this.pick(['ＭＳ ゴシック', 'Arial', '@MS Mincho']) });
        out.push(...rec);
      }
      out.push({ c: 0, v: 'ENDTAB' });
    }
    return this.section('TABLES', out);
  }
  blocksSec(): Pair[] {
    const r = this.rnd, out: Pair[] = [];
    const n = r(5);
    for (let i = 0; i < n; i++) {
      const name = this.pick(this.blocks);
      out.push({ c: 0, v: 'BLOCK' }, { c: 5, v: this.handle() }, { c: 8, v: '0' }, { c: 2, v: name }, { c: 70, v: String(this.pick([0, 0, 1, 2, 4])) }, { c: 10, v: this.numText(this.num()) }, { c: 20, v: this.numText(this.num()) }, { c: 30, v: '0' }, { c: 3, v: name });
      if (r(3) === 0) out.push({ c: 67, v: '1' });
      const m = r(6);
      for (let j = 0; j < m; j++) { const e = this.entity(); this.noteEnt(e); if (name.toLowerCase().startsWith('*paper') && r(2)) e.push({ c: 67, v: '1' }); out.push(...e); }
      if (name.startsWith('*Paper_Space') && r(2)) for (let j = r(4); j > 0; j--) out.push(...this.viewport());   // 【追加 0.10859】用紙のブロックのビューポート
      if (r(12)) out.push({ c: 0, v: 'ENDBLK' }, { c: 5, v: this.handle() }, { c: 8, v: '0' });
    }
    return this.section('BLOCKS', out);
  }
  entities(): Pair[] {
    const r = this.rnd, out: Pair[] = [];
    const n = r(25);
    for (let i = 0; i < n; i++) {
      const e = this.entity();
      this.noteEnt(e);
      if (r(6) === 0) e.push({ c: 67, v: '1' });
      if (r(10) === 0) e.splice(1, 0, { c: 102, v: '{ACAD_REACTORS' }, { c: 330, v: this.handle() }, { c: 10, v: '99' }, { c: 102, v: '}' });
      out.push(...e);
    }
    // 用紙空間のビューポート
    if (r(3) === 0) for (let i = 0; i < 1 + r(3); i++) out.push(...this.record('VIEWPORT', ENT_CODES.VIEWPORT || GENERIC), { c: 67, v: '1' });
    if (r(3) === 0) for (let i = r(4); i > 0; i--) out.push(...this.viewport(), { c: 67, v: '1' });   // 【追加 0.10859】値のそろったビューポート
    return this.section('ENTITIES', out);
  }
  objects(): Pair[] {
    const r = this.rnd, out: Pair[] = [];
    const names = Object.keys(OBJ_CODES).concat(Object.keys(OBJ_EXTRA));
    const n = r(8);
    for (let i = 0; i < n; i++) {
      const t = this.pick(names);
      const rec = this.record(t, OBJ_CODES[t] || OBJ_EXTRA[t] || GENERIC);
      if (t === 'XRECORD' && r(2)) rec.splice(1, 0, { c: 1, v: this.pick(['DWGPROPS COOKIE', 'ACAD_INVERTEDCLIP_ROUNDTRIP']) });
      if (t === 'SORTENTSTABLE' && r(2)) { rec.push({ c: 330, v: this.handle() }, { c: 100, v: 'AcDbSortentsTable' }); for (let k = 0; k < 4; k++) rec.push({ c: 331, v: this.handle() }, { c: 5, v: this.handle() }); }
      if (t === 'LAYOUT' && r(2)) rec.push({ c: 1, v: this.pick(['Model', 'Layout1', '配置1']) }, { c: 71, v: String(r(3)) }, { c: 330, v: this.handle() });
      if (t === 'LAYOUT' && r(2)) {   // 【追加 0.10859】AcDbPlotSettings と AcDbLayout の並び
        rec.length = 0;
        rec.push({ c: 0, v: 'LAYOUT' }, { c: 5, v: this.handle() }, { c: 100, v: 'AcDbPlotSettings' });
        for (const c of [40, 41, 42, 43, 44, 45]) if (r(8)) rec.push({ c, v: this.numText(c >= 44 ? this.pick([420, 297, 0, -1, 841]) : this.pick([0, 5, 7.5])) });
        if (r(2)) rec.push({ c: 72, v: this.numText(r(3)) }); if (r(2)) rec.push({ c: 73, v: this.numText(r(4)) });
        rec.push({ c: 100, v: 'AcDbLayout' }, { c: 1, v: this.pick(['Model', 'Layout1', '配置1', 'mOdel', 'Layout2']) }, { c: 70, v: '1' }, { c: 71, v: this.numText(this.pick([0, 1, 2, 3, -1, NaN])) });
        rec.push({ c: 330, v: this.brH.length && r(3) ? this.pick(this.brH) : this.handle() });
      }
      out.push(...rec);
    }
    // 【追加 0.10860】描く順・切り抜き・地理的位置・図面のプロパティ (dxf_objects.rs) を狙った記録
    for (let i = 1 + r(3); i > 0; i--) out.push(...this.pick([() => this.sortents(), () => this.xclip(), () => this.geodata(), () => this.dwgprops()])());
    return this.section('OBJECTS', out);
  }
  /** 【追加 0.10860】16 進らしいハンドル (大文字・小文字・空白・ı・ﬀ・長すぎるもの) */
  hexish(): string { return this.rnd(4) ? this.pick(this.entH.length && this.rnd(3) ? this.entH : this.handles) : this.pick(['ff', ' 1a ', 'ﬀ', 'ı', '', '0', '12345678901234567', '1234567890ABCDEF', 'g1', '\u00a01F']); }
  sortents(): Pair[] {
    const r = this.rnd, o: Pair[] = [{ c: 0, v: this.pick(['SORTENTSTABLE', 'SORTENTSTABLE', 'sortentstable', ' SORTENTSTABLE ']) }, { c: 5, v: this.handle() }];
    if (r(2)) o.push({ c: 102, v: '{ACAD_REACTORS' }, { c: 330, v: this.handle() }, { c: 102, v: '}' });
    o.push({ c: 330, v: this.handle() }, { c: 100, v: this.pick(['AcDbSortentsTable', 'AcDbSortentsTable', ' AcDbSortentsTable', 'AcDbX']) });
    if (r(8)) o.push({ c: 330, v: this.brH.length && r(4) ? this.pick(this.brH) : this.hexish() });
    for (let k = r(8); k > 0; k--) { if (r(6)) o.push({ c: 331, v: this.hexish() }); if (r(6)) o.push({ c: 5, v: this.hexish() }); if (!r(10)) o.push({ c: 330, v: this.hexish() }); }
    return o;
  }
  xclip(): Pair[] {
    const r = this.rnd, H = () => this.handle(), o: Pair[] = [];
    const P = () => r(5) ? this.pick([0, 10, -5, 100, 2.5, 30]) : this.num();
    const ins = this.insH.length && r(4) ? this.pick(this.insH) : H(), d1 = H(), d2 = H(), f = H(), d3 = H(), x = H();
    const grp = () => (r(3) ? [] : [{ c: 102, v: '{ACAD_REACTORS' }, { c: 330, v: H() }, { c: 102, v: '}' }]);
    o.push({ c: 0, v: 'DICTIONARY' }, { c: 5, v: d1 }, ...grp(), { c: 330, v: ins }, { c: 100, v: 'AcDbDictionary' }, { c: 3, v: 'ACAD_FILTER' }, { c: 360, v: d2 });
    o.push({ c: 0, v: 'DICTIONARY' }, { c: 5, v: d2 }, ...grp(), { c: 330, v: d1 }, { c: 100, v: 'AcDbDictionary' }, { c: 3, v: 'SPATIAL' }, { c: 360, v: f });
    o.push({ c: 0, v: this.pick(['SPATIAL_FILTER', 'SPATIAL_FILTER', 'spatial_filter']) }, { c: 5, v: f }, ...grp(), { c: 330, v: d2 }, { c: 100, v: 'AcDbFilter' }, { c: 100, v: this.pick(['AcDbSpatialFilter', 'AcDbSpatialFilter', 'AcDbX']) });
    const np = this.pick([1, 2, 2, 3, 4, 5]);
    o.push({ c: 70, v: String(np) });
    for (let k = 0; k < np; k++) { o.push({ c: 10, v: this.numText(P()) }); if (r(10)) o.push({ c: 20, v: this.numText(P()) }); }
    o.push({ c: 71, v: '1' }, { c: 72, v: String(r(2)) });
    if (r(3) === 0) o.push({ c: 40, v: this.numText(this.num()) });
    const m = this.pick([24, 24, 24, 23, 25, 12]);
    for (let k = 0; k < m; k++) o.push({ c: 40, v: this.numText(r(5) ? this.pick([1, 0, 0, 0.5, 2, -3]) : this.num()) });
    if (r(2)) {   // 反転の記録
      o.push({ c: 0, v: 'DICTIONARY' }, { c: 5, v: d3 }, { c: 330, v: f }, { c: 100, v: 'AcDbDictionary' }, { c: 3, v: 'ACAD_XREC_ROUNDTRIP' }, { c: 360, v: x });
      o.push({ c: 0, v: 'XRECORD' }, { c: 5, v: x }, ...grp(), { c: 330, v: d3 }, { c: 100, v: 'AcDbXrecord' }, { c: 280, v: '1' }, { c: 102, v: this.pick(['ACAD_INVERTEDCLIP_ROUNDTRIP', 'ACAD_INVERTEDCLIP_ROUNDTRIP', 'X']) });
      for (let k = this.pick([1, 2, 2, 3, 4]); k > 0; k--) { o.push({ c: 10, v: this.numText(P()) }); if (r(10)) o.push({ c: 20, v: this.numText(P()) }); o.push({ c: 30, v: '0' }); }
      if (r(3) === 0) { o.push({ c: 102, v: '{ACAD_X' }, { c: 330, v: H() }, { c: 102, v: '}' }); o.push({ c: 10, v: this.numText(P()) }, { c: 20, v: this.numText(P()) }); }
      if (r(2)) o.push({ c: 102, v: 'ACAD_INVERTEDCLIP_ROUNDTRIP_COMPARE' }, { c: 10, v: '0' }, { c: 20, v: '0' });
    }
    return o;
  }
  geodata(): Pair[] {
    const r = this.rnd, o: Pair[] = [{ c: 0, v: this.pick(['GEODATA', 'GEODATA', 'geodata']) }, { c: 5, v: this.handle() }, { c: 330, v: this.handle() }];
    o.push({ c: 100, v: this.pick(['AcDbGeoData', 'AcDbGeoData', 'AcDbX']) }, { c: 90, v: this.pick(['1', '2', '3', '0x1', '', '0', '1.5']) }, { c: 70, v: this.pick(['0', '1', '2', 'x']) });
    const nums = [10, 20, 11, 21, 40, 41, 46, 91, 12, 22, 52, 30, 31];
    for (let k = 6 + r(14); k > 0; k--) {
      const c = this.pick(nums.concat([303, 301, 302, 90]));
      if (c === 303 || c === 301 || c === 302) o.push({ c, v: this.pick(['<?xml ', 'Japan^J', 'a^Ib', '^ x', ' sp ', '日本']) });
      else if (c === 91) o.push({ c, v: this.pick(['6', '1', '4', '0', '21', '99', '0x6']) });
      else if (c === 90) o.push({ c, v: this.pick(['1', '2']) });
      else o.push({ c, v: this.numText(r(4) ? this.pick([0, 1, 0.5, 100000, 30, -45, 1e-13]) : this.num()) });
    }
    if (r(4) === 0) o.push({ c: 93, v: '1' }, { c: 40, v: '7' });
    return o;
  }
  dwgprops(): Pair[] {
    const r = this.rnd, o: Pair[] = [{ c: 0, v: 'XRECORD' }, { c: 5, v: this.handle() }, { c: 330, v: this.handle() }, { c: 100, v: 'AcDbXrecord' }];
    if (r(5)) o.push({ c: 1, v: this.pick(['DWGPROPS COOKIE', 'DWGPROPS COOKIE', ' DWGPROPS COOKIE ', 'x']) });
    for (let k = 2 + r(12); k > 0; k--) {
      const c = this.pick([2, 3, 4, 5, 6, 7, 8, 9, 300, 301, 309, 310, 40, 41, 42, 1]);
      if (c >= 40 && c <= 42) o.push({ c, v: this.numText(r(3) ? this.pick([2460000.5, 0.25, 0, -1, 3]) : this.num()) });
      else o.push({ c, v: this.pick(['表題', ' Key = Val ', '=x', 'K=', '\\U+0041B', '%%c10', '  ', '', 'A=B=C', '\\M+18140']) });
    }
    return o;
  }
  /** 【追加 0.10860】ACDSDATA の節 (ASM_Data の 94 と 310、ハンドル 320) */
  acds(): Pair[] {
    const r = this.rnd, out: Pair[] = [];
    for (let i = r(4); i > 0; i--) {
      out.push({ c: 0, v: 'ACDSRECORD' }, { c: 90, v: '1' }, { c: 2, v: 'AcDbDs::ID' }, { c: 280, v: '10' }, { c: 320, v: this.pick([this.handle(), this.handle(), 'a1', ' 2b ']) });
      out.push({ c: 2, v: this.pick(['ASM_Data', 'ASM_Data', 'X']) }, { c: 280, v: '15' });
      if (r(4)) out.push({ c: 94, v: this.pick(['0', '3', '10', '200', 'x', '0x4', '-0', r(40) ? '5' : '-2']) });
      for (let k = r(4); k > 0; k--) out.push({ c: 310, v: this.pick(['00FFab10', '414349532042696E61727946696C65', ' 1-1+1', 'ZZ7f', '１２AB', '', '0', 'abc', '0x12']) });
    }
    return this.section('ACDSDATA', out);
  }
  /** 図面 1 つ (組の並び) */
  doc(): Pair[] {
    const r = this.rnd;
    const parts: Pair[][] = [];
    if (r(5)) parts.push(this.header());
    if (r(3)) parts.push(this.tables());
    if (r(3)) parts.push(this.blocksSec());
    parts.push(this.entities());
    if (r(3)) parts.push(this.objects());
    if (r(4) === 0) parts.push(this.acds());   // 【追加 0.10860】
    if (r(10) === 0) parts.reverse();
    const out = parts.flat();
    if (r(15)) out.push({ c: 0, v: 'EOF' });
    return out;
  }
}

const enc = new TextEncoder();
/** テキストの DXF に書く。nl = 改行、pad = 群コードの前後の空白 */
export function toText(pairs: Pair[], rnd: Rnd, opts: { nl?: string; pad?: boolean; lower?: boolean } = {}): Uint8Array {
  const out: number[] = [];
  const nl = opts.nl ?? '\n';
  const push = (s: string) => { for (const b of enc.encode(s)) out.push(b); };
  for (const p of pairs) {
    if (opts.pad && rnd(4) === 0) push(' '.repeat(rnd(3)) + String(p.c) + (rnd(2) ? ' ' : '\t'));
    else push(p.c < 10 && rnd(6) === 0 ? '  ' + p.c : String(p.c));
    push(nl);
    if (typeof p.v === 'string') push(opts.lower && p.c === 0 && rnd(5) === 0 ? p.v.toLowerCase() : p.v);
    else for (const b of p.v) out.push(b);
    push(nl);
  }
  return Uint8Array.from(out);
}
/** バイナリの DXF に書く。oneByte = R14 より前 (群コードが 1 バイト) */
export function toBinary(pairs: Pair[], oneByte = false): Uint8Array {
  const out: number[] = Array.from('AutoCAD Binary DXF\r\n\x1a\0', c => c.charCodeAt(0));
  const dv = new DataView(new ArrayBuffer(8));
  for (const p of pairs) {
    if (oneByte) { if (p.c >= 255) out.push(255, p.c & 255, p.c >> 8); else out.push(p.c); }
    else out.push(p.c & 255, (p.c >> 8) & 255);
    const k = codeKind(p.c);
    const s = typeof p.v === 'string' ? p.v : '';
    const n = Number(s);
    if (k === 'f64') { dv.setFloat64(0, n, true); for (let i = 0; i < 8; i++) out.push(dv.getUint8(i)); }
    else if (k === 'i16') { dv.setInt16(0, n | 0, true); out.push(dv.getUint8(0), dv.getUint8(1)); }
    else if (k === 'i32') { dv.setInt32(0, n | 0, true); for (let i = 0; i < 4; i++) out.push(dv.getUint8(i)); }
    else if (k === 'i64') { dv.setBigInt64(0, BigInt(Number.isFinite(n) ? Math.trunc(n) : 0), true); for (let i = 0; i < 8; i++) out.push(dv.getUint8(i)); }
    else if (k === 'bool') out.push(n ? 1 : 0);
    else if (k === 'bin') {
      const hex = typeof p.v === 'string' ? enc.encode(p.v) : p.v;
      const bytes: number[] = [];
      for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(String.fromCharCode(hex[i], hex[i + 1]), 16) || 0);
      out.push(Math.min(127, bytes.length), ...bytes.slice(0, 127));
    } else { if (typeof p.v === 'string') out.push(...enc.encode(p.v)); else out.push(...p.v); out.push(0); }
  }
  return Uint8Array.from(out);
}
