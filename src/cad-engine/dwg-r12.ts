// 【追加 0.1088】R10・R11/R12 の DWG (AC1006・AC1009) を読む。0.1087 までは「未対応の版」と出して読まなかった。
// R12 までの DWG は、R13 以降のビットの並びではなく、バイト単位の記録の列 (図形 1 つ = 種類・旗・大きさ・画層・有無の旗・中身・CRC)。
// 読んだ記録を DXF の群コードに直し、DXF の読み取り (DxfReader.parseCodes) に渡す (ブロック・寸法・ポリライン・属性の扱いを
// DXF と同じにするため。acad-ts の DwgR12Codec と同じ考え方)。
// 並びは次の資料で確かめた。コードは写していない:
//   ・acad-ts 3.10 (MIT) の src/IO/DWG/DwgR12Codec.ts … 頭の表の位置、表の記録 (画層・文字スタイル・線種・ブロック)、図形の有無の旗の意味
//   ・Kaitai Struct の dwg_ac1009.ksy (CC0、CAD-Format-DWG-AC1009) … 頭の変数の位置、寸法・ビューポート・JUMP・拡張データの並び
//   ・LibreDWG 0.15 (GPL-3.0) の decode_r11.c・dwg.spec … 標高と厚さの順、3DLINE、R10 の線種の番号が 1 バイトのこと、拡張データの型
//   ・acadrust 0.6.9 (MPL-2.0) の docs/ac1009_support.md・traversal.rs の説明 … JUMP の行き先 (0x40 = ブロックの節、0x80 = 追加の節、
//     0 = ファイルの中の位置) と、編集を重ねた図面で図形が「追加の節」に続くこと
// 読まないもの: SHAPE (形のファイルが要る)、ビューポートの凍結画層以外の細かい表示の値、R10 の UCS・VPORT の表。
import { DWG_ITEM_COUNT } from '../common/limits';
import { DwgHelpers } from './dwg-helpers';
import { DxfReader } from './dxf';
import type { DxfCode } from './dxf';
import { ParseWarn } from './model';

type Rec = DxfCode[];
interface Row { name: string; flag: number; raw: Uint8Array; deleted: boolean }
interface Section { start: number; size: number }

/** 図形の種類の番号 (R12 の DWG) → DXF の名前 */
const KINDS: Record<number, string> = {
  1: 'LINE', 2: 'POINT', 3: 'CIRCLE', 4: 'SHAPE', 7: 'TEXT', 8: 'ARC', 9: 'TRACE', 11: 'SOLID', 12: 'BLOCK', 13: 'ENDBLK',
  14: 'INSERT', 15: 'ATTDEF', 16: 'ATTRIB', 17: 'SEQEND', 18: 'JUMP', 19: 'POLYLINE', 20: 'VERTEX', 21: '3DLINE', 22: '3DFACE',
  23: 'DIMENSION', 24: 'VIEWPORT'
};
/** 頭にある表の見出しの位置 (大きさ RS・数 RS・2 バイト・始まり RL) */
const TABLE_AT: Record<string, number> = { BLOCK: 0x2c, LAYER: 0x36, STYLE: 0x40, LTYPE: 0x4a, VIEW: 0x54, APPID: 0x512 };
/** 頭の変数のうち DXF の読み取りが使うもの: [名前, 位置, 群コード, 型] */
const HEADER_VARS: [string, number, number[], 'd' | 's'][] = [
  ['$INSBASE', 0x5e, [10, 20, 30], 'd'], ['$PLINEGEN', 0x76, [70], 's'], ['$EXTMIN', 0x78, [10, 20, 30], 'd'], ['$EXTMAX', 0x90, [10, 20, 30], 'd'],
  ['$LIMMIN', 0xa8, [10, 20], 'd'], ['$LIMMAX', 0xb8, [10, 20], 'd'], ['$FILLMODE', 0x12c, [70], 's'], ['$LTSCALE', 0x132, [40], 'd'],
  ['$TEXTSIZE', 0x13a, [40], 'd'], ['$ATTMODE', 0x192, [70], 's'], ['$DIMSCALE', 0x1a3, [40], 'd'], ['$DIMASZ', 0x1ab, [40], 'd'],
  ['$DIMTXT', 0x1db, [40], 'd'], ['$PDMODE', 0x35d, [70], 's'], ['$PDSIZE', 0x35f, [40], 'd']
];
const SEC_MAIN = 0, SEC_BLOCK = 1, SEC_EXTRA = 2;

/** 範囲を確かめながら読む小道具 (リトルエンディアン) */
class R12Bytes {
  dv: DataView;
  pos = 0;
  constructor(public u8: Uint8Array, public start: number, public end: number, private str: (b: Uint8Array) => string) {
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.pos = start;
  }
  need(n: number) { if (this.pos + n > this.end) throw new RangeError('R12 の記録の終わりを越えて読もうとした'); }
  u8v() { this.need(1); return this.u8[this.pos++]; }
  i16() { this.need(2); const v = this.dv.getInt16(this.pos, true); this.pos += 2; return v; }
  u16() { this.need(2); const v = this.dv.getUint16(this.pos, true); this.pos += 2; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.pos, true); this.pos += 4; return v; }
  f64() { this.need(8); const v = this.dv.getFloat64(this.pos, true); this.pos += 8; return v; }
  bytes(n: number) { this.need(n); const b = this.u8.subarray(this.pos, this.pos + n); this.pos += n; return b; }
  /** 長さ (RS) の後に文字のバイト。終わりの NUL は捨てる */
  text() { const n = this.u16(); const b = this.bytes(n); const z = b.indexOf(0); return this.str(z < 0 ? b : b.subarray(0, z)); }
}

export class DwgR12Reader {
  u8: Uint8Array;
  dv: DataView;
  ver: string;
  /** R11/R12 (AC1009) か。R10 (AC1006) は線種の番号が 1 バイトで、記録の終わりの CRC が無く、ブロックの表に始まりの位置が無い */
  r11: boolean;
  /** 図形の記録の終わりの CRC のバイト数 (R11 から 2) */
  crc: number;
  decoder: TextDecoder;
  /** 文字のコードページが決まっていない (0) か。決まっていなければ、Shift_JIS として正しい並びは Shift_JIS で読む */
  cpUnknown: boolean;
  tables: Record<string, Row[]> = {};
  blockNames: string[] = [];
  sections: Section[] = [];
  skippedKinds = new Map<string, number>();
  /** 【追加 0.1146】すべての walk で読んでよい記録の数の残り (read が節の大きさから決める)。0 になったら読むのをやめる */
  walkBudget = Infinity;

  constructor(buffer: ArrayBuffer) {
    this.u8 = new Uint8Array(buffer);
    this.dv = new DataView(buffer);
    this.ver = String.fromCharCode(...this.u8.subarray(0, 6));
    this.r11 = this.ver === 'AC1009';
    this.crc = this.r11 ? 2 : 0;
    this.decoder = new TextDecoder('windows-1252');
    this.cpUnknown = true;
  }

  static async parse(buffer: ArrayBuffer) {
    return new DwgR12Reader(buffer).read();
  }

  /** 文字のバイト列を文字にする */
  str = (b: Uint8Array): string => {
    if (this.cpUnknown && b.some(x => x >= 0x80)) {
      try { return new TextDecoder('shift_jis', { fatal: true }).decode(b); } catch { /* Shift_JIS でなければ下で読む */ }
    }
    return this.decoder.decode(b);
  };

  u32(at: number) { return this.dv.getUint32(at, true); }

  read() {
    const n = this.u8.length;
    if (n < 0x100) throw new RangeError('R12 の DWG の頭が短い');
    const entStart = this.u32(0x14), entEnd = this.u32(0x18);
    if (!(entStart >= 0x60 && entStart <= entEnd && entEnd <= n)) throw new RangeError('R12 の DWG の図形の節の位置が正しくない');
    /** 頭 (変数・表の見出し) の終わり。この中の位置だけを読む */
    const headEnd = entStart - 2;
    // 文字のコードページ (R11 から、UCS の表の見出しの後)。0 は決まっていない
    if (0x3fb <= headEnd) {
      const cp = this.dv.getUint16(0x3f9, true);
      if (cp > 0) {
        try { this.decoder = new TextDecoder(DwgHelpers.getCharset(cp)); this.cpUnknown = false; } catch { this.cpUnknown = true; }
      }
    }
    const sec = (start: number, rawSize: number): Section => {
      const size = rawSize & 0x3fffffff;
      return start > 0 && start + size <= n ? { start, size } : { start: 0, size: 0 };
    };
    this.sections[SEC_MAIN] = { start: entStart, size: entEnd - entStart };
    this.sections[SEC_BLOCK] = sec(this.u32(0x1c), this.u32(0x20));
    this.sections[SEC_EXTRA] = 0x2c <= headEnd ? sec(this.u32(0x24), this.u32(0x28)) : { start: 0, size: 0 };
    // 【追加 0.1146】記録は 1 つ 8 バイト以上で、ふつうの図面ではどの記録も 1 度しか読まない (ブロックは節の中の別々の所)。
    // 0.1145 までは数えず、ブロックの表の行 (20 万行まで) がみな節の頭を指し ENDBLK の無い細工で「行の数 × 節の記録の数」を読み、
    // 止まってメモリーも使い切った (LibreDWG 0.15 の CVE-2026-62250 = R13 より前の図形の節の終わりの記録を信じて読み続けたのと同じ型)
    this.walkBudget = 2 * Math.ceil(this.sections.reduce((a, c) => a + c.size, 0) / 8) + 64;   // 2 倍はゆとり (JUMP で同じ記録へ戻る図面があっても足りる)
    for (const [name, at] of Object.entries(TABLE_AT)) this.tables[name] = at + 10 <= headEnd ? this.readTable(name, at) : [];
    // ブロックの名前。無名のブロック (*D・*X など 1 文字) と同じ名前の 2 つ目は、番号を付けて分ける (INSERT・寸法は表の番号で指す)
    const seen = new Set<string>();
    this.blockNames = this.tables.BLOCK.map((r, i) => {
      if (r.deleted || !r.name) return '';
      let nm = r.name;
      if (/^\*[A-Z]$/i.test(nm) || seen.has(nm.toUpperCase())) nm += i;
      seen.add(nm.toUpperCase());
      return nm;
    });

    const codes: DxfCode[] = [];
    const put = (code: number, value: string | number) => codes.push({ code, value: String(value) });
    put(0, 'SECTION'); put(2, 'HEADER');
    put(9, '$ACADVER'); put(1, this.ver);
    const extOk = 0xa8 <= headEnd && this.dv.getFloat64(0x78, true) <= this.dv.getFloat64(0x90, true);   // 図形が無いと 1e20・-1e20
    for (const [name, at, cs, ty] of HEADER_VARS) {
      if (at + (ty === 'd' ? 8 * cs.length : 2) > headEnd) continue;
      if ((name === '$EXTMIN' || name === '$EXTMAX') && !extOk) continue;
      put(9, name);
      cs.forEach((c, k) => put(c, ty === 'd' ? this.dv.getFloat64(at + 8 * k, true) : this.dv.getInt16(at, true)));
    }
    put(0, 'ENDSEC');
    put(0, 'SECTION'); put(2, 'TABLES');
    for (const name of ['LTYPE', 'LAYER', 'STYLE', 'APPID']) {
      put(0, 'TABLE'); put(2, name);
      for (const r of this.tables[name]) if (!r.deleted && r.name) for (const c of this.tableRecord(name, r)) codes.push(c);
      put(0, 'ENDTAB');
    }
    put(0, 'ENDSEC');
    // 【変更 0.1146】図形の節を先に読む (記録の数の残りをブロックの細工に使い切られても、図形は描く)
    const mainRecs = this.walk(SEC_MAIN, 0, false);
    put(0, 'SECTION'); put(2, 'BLOCKS');
    const bsec = this.sections[SEC_BLOCK];
    /** ブロック 1 つの記録を、表の名前・旗にして足す */
    const addBlock = (recs: Rec[], i: number) => {
      const r = this.tables.BLOCK[i], nm = this.blockNames[i];
      const begin = recs.find(x => x[0].value === 'BLOCK');
      if (!r || !nm || !begin) return;
      // 名前は表のもの (記録の 2 は無いか、番号の無い *D のことがある)。70 は表の旗 (4 = 外部参照)
      for (let k = begin.length - 1; k >= 1; k--) if (begin[k].code === 2 || begin[k].code === 70) begin.splice(k, 1);
      begin.push({ code: 2, value: nm }, { code: 70, value: String(r.flag & 0x7f) });
      for (const x of recs) for (const c of x) codes.push(c);
    };
    if (bsec.size && this.tables.BLOCK.every(r => r.raw.length >= 39)) {
      // R11/R12: 表の行が、ブロックの節の中の始まりの位置 (RL、上の 8 ビットは印) を持つ
      this.tables.BLOCK.forEach((r, i) => {
        if (!this.blockNames[i]) return;
        const off = new DataView(r.raw.buffer, r.raw.byteOffset, r.raw.byteLength).getUint32(35, true) & 0x00ffffff;
        if (off < bsec.size) addBlock(this.walk(SEC_BLOCK, off, true), i);
      });
    } else if (bsec.size) {
      // R10: 表に位置が無い。節の頭から BLOCK〜ENDBLK を順に読み、消していない表の行に順に当てる
      const all = this.walk(SEC_BLOCK, 0, false), live = this.tables.BLOCK.map((r, i) => i).filter(i => this.blockNames[i]);
      let cur: Rec[] = [], k = 0;
      for (const x of all) {
        if (x[0].value === 'BLOCK') cur = [];
        cur.push(x);
        if (x[0].value === 'ENDBLK') { if (k < live.length) addBlock(cur, live[k]); k++; cur = []; }
      }
    }
    put(0, 'ENDSEC');
    put(0, 'SECTION'); put(2, 'ENTITIES');
    for (const x of mainRecs) for (const c of x) codes.push(c);
    put(0, 'ENDSEC');
    put(0, 'EOF');
    for (const [k, c] of this.skippedKinds) ParseWarn.skip('DwgR12Reader', new Error(k + ' を ' + c + ' 個読み飛ばした'));
    return DxfReader.parseCodes(codes);
  }

  /** 表を読む。消した行も番号をそろえるために残す (deleted) */
  readTable(name: string, at: number): Row[] {
    const size = this.dv.getUint16(at, true), count = this.dv.getUint16(at + 2, true), start = this.u32(at + 6);
    if (!count) return [];
    if (size < 35 || count > DWG_ITEM_COUNT || start + size * count > this.u8.length) {
      ParseWarn.skip('DwgR12Reader.readTable', new Error(name + ' の表の位置か大きさが正しくない'));
      return [];
    }
    const rows: Row[] = [];
    for (let i = 0; i < count; i++) {
      const raw = this.u8.subarray(start + i * size, start + (i + 1) * size);
      const nb = raw.subarray(1, 33), z = nb.indexOf(0);
      rows.push({ name: this.str(z < 0 ? nb : nb.subarray(0, z)), flag: raw[0], raw, deleted: (raw[0] & 0x80) !== 0 });
    }
    return rows;
  }

  /** 表の行を DXF の群コードにする */
  tableRecord(name: string, r: Row): DxfCode[] {
    const out: DxfCode[] = [{ code: 0, value: name }, { code: 2, value: r.name }, { code: 70, value: String(r.flag & 0x7f) }];
    const dv = new DataView(r.raw.buffer, r.raw.byteOffset, r.raw.byteLength), len = r.raw.length;
    const f = (o: number) => (o + 8 <= len ? dv.getFloat64(o, true) : 0);
    const cstr = (a: number, b: number) => { const s = r.raw.subarray(a, Math.min(b, len)), z = s.indexOf(0); return this.str(z < 0 ? s : s.subarray(0, z)); };
    if (name === 'LAYER' && len >= 39) {
      out.push({ code: 62, value: String(dv.getInt16(35, true)) }, { code: 6, value: this.ltypeName(dv.getInt16(37, true), 'CONTINUOUS') });
    } else if (name === 'STYLE' && len >= 68) {
      out.push({ code: 40, value: String(f(35)) }, { code: 41, value: String(f(43)) }, { code: 50, value: String(f(51) * 180 / Math.PI) },
        { code: 71, value: String(r.raw[59]) }, { code: 42, value: String(f(60)) }, { code: 3, value: cstr(68, 132) }, { code: 4, value: cstr(132, 196) });
    } else if (name === 'LTYPE' && len >= 93) {
      const nd = Math.min(r.raw[84], 12);
      out.push({ code: 3, value: cstr(35, 83) }, { code: 72, value: String(r.raw[83]) }, { code: 73, value: String(nd) }, { code: 40, value: String(f(85)) });
      for (let j = 0; j < nd; j++) out.push({ code: 49, value: String(f(93 + 8 * j)) });
    }
    return out;
  }

  /** 線種の表の番号から名前。R11 からは RS (-1 = BYLAYER、-2・32766 = BYBLOCK)、R10 は 1 バイト (255 = BYBLOCK) */
  ltypeName(i: number, dflt = 'BYLAYER') {
    if (i === -2 || i === 32766 || (!this.r11 && i === 0xff)) return 'BYBLOCK';
    if (i < 0 || i === 32767) return 'BYLAYER';
    const r = this.tables.LTYPE[i];
    return r && !r.deleted && r.name ? r.name : dflt;
  }
  rowName(table: string, i: number, dflt: string) {
    const r = this.tables[table] && this.tables[table][i];
    return r && !r.deleted && r.name ? r.name : dflt;
  }

  /**
   * 節の中の記録をたどる。JUMP は行き先へ移る (0x40 = ブロックの節、0x80 = 追加の節、0 = ファイルの中の位置)。
   * 同じ所を 2 度読まない。untilEndblk なら ENDBLK を読んだところで止まる (ブロック 1 つ)
   */
  walk(section: number, offset: number, untilEndblk: boolean): Rec[] {
    const out: Rec[] = [];
    const visited = new Set<number>();
    let s = section, off = offset;
    for (;;) {
      const sc = this.sections[s];
      if (!sc || !sc.size || off >= sc.size) break;
      const at = sc.start + off;
      if (--this.walkBudget < 0) {
        if (this.walkBudget === -1) ParseWarn.skip('DwgR12Reader.walk', new Error('記録を節の大きさより多く読もうとした (ブロックの位置が重なっている)。残りは読まない'));
        break;
      }
      if (visited.has(at)) { ParseWarn.skip('DwgR12Reader.walk', new Error('JUMP の行き先が輪になっている')); break; }
      visited.add(at);
      if (at + 4 > sc.start + sc.size) break;
      const kind = this.u8[at], size = this.dv.getUint16(at + 2, true);
      if (size < this.crc + 8 || at + size > sc.start + sc.size) {
        ParseWarn.skip('DwgR12Reader.walk', new Error('記録の大きさが正しくない (' + size + ', 位置 0x' + at.toString(16) + ')'));
        break;
      }
      off += size;
      if ((kind & 0x7f) === 18) {   // JUMP
        if (kind & 0x80) continue;
        const raw = this.u32(at + 4), flag = raw >>> 24;
        let to: [number, number] | null = null;
        if (flag === 0x40) to = [SEC_BLOCK, raw & 0xffffff];
        else if (flag === 0x80) to = [SEC_EXTRA, raw & 0xffffff];
        else if (flag === 0) {
          for (const k of [SEC_MAIN, SEC_BLOCK, SEC_EXTRA]) {
            const t = this.sections[k];
            if (t.size && raw >= t.start && raw <= t.start + t.size) { to = [k, raw - t.start]; break; }
          }
          if (!to) to = [SEC_MAIN, raw];
        }
        if (!to) { ParseWarn.skip('DwgR12Reader.walk', new Error('JUMP の行き先の印が正しくない (0x' + flag.toString(16) + ')')); break; }
        [s, off] = to;
        continue;
      }
      if (kind & 0x80) continue;   // 消した図形
      const name = KINDS[kind];
      if (!name || name === 'SHAPE') { const k = name || ('種類 ' + kind); this.skippedKinds.set(k, (this.skippedKinds.get(k) || 0) + 1); continue; }
      try {
        const rec = this.entity(name, at, size);
        if (rec) out.push(rec);
      } catch (e) { ParseWarn.skip('DwgR12Reader.entity (' + name + ')', e); }
      if (untilEndblk && name === 'ENDBLK') break;
    }
    return out;
  }

  /** 図形の記録 1 つを DXF の群コードにする。at は記録の頭、size は (R11 からは CRC を含む) 大きさ */
  entity(name: string, at: number, size: number): Rec | null {
    const b = new R12Bytes(this.u8, at, at + size - this.crc, this.str);
    const flags = this.u8[at + 1];
    const layer = this.dv.getInt16(at + 4, true), opts = this.dv.getUint16(at + 6, true);
    b.pos = at + 8;
    const dxfName = name === '3DLINE' ? 'LINE' : name;
    const rec: Rec = [{ code: 0, value: dxfName }];
    const put = (code: number, v: string | number) => rec.push({ code, value: String(v) });
    if (name !== 'JUMP') put(8, this.rowName('LAYER', layer, '0'));
    let extra = 0;
    const eed: DxfCode[] = [];
    // 旗 64 は「追加の旗のバイトがある」(R11 から)。用紙空間は追加の旗の 1 (acadrust の entities.rs の説明で確かめた。拡張データだけの図形もある)
    if (flags & 64) { extra = b.u8v(); if (extra & 1) put(67, 1); }
    if (extra & 2) this.eed(b, eed);
    if (flags & 1) put(62, b.u8v());
    if (flags & 2) put(6, this.ltypeName(this.r11 ? b.i16() : b.u8v()));
    // 標高 (30)。LINE・POINT・3DFACE・3DLINE は、この旗が「点が 2 次元」の意味で、値は持たない
    const flat = (flags & 4) !== 0, noElev = name === 'LINE' || name === 'POINT' || name === '3DFACE' || name === '3DLINE';
    if (flat && !noElev) put(30, b.f64());
    if (flags & 8) put(39, b.f64());
    if (flags & 32) {
      const hl = b.u8v();
      let h = '';
      for (const x of b.bytes(hl)) h += x.toString(16).padStart(2, '0');
      put(5, h.replace(/^0+(?=.)/, '').toUpperCase());
    }
    if (extra & 4) b.u16();   // ビューポートの参照
    const d = (code: number) => put(code, b.f64());
    const ang = (code: number) => put(code, b.f64() * 180 / Math.PI);
    const pt = (code: number, dims: 2 | 3) => { d(code); d(code + 10); if (dims === 3) d(code + 20); };
    const opt = (bit: number, f: () => void) => { if (opts & bit) f(); };
    const ext = (bit: number) => opt(bit, () => pt(210, 3));
    switch (name) {
      case 'LINE': case '3DLINE': pt(10, flat ? 2 : 3); pt(11, flat ? 2 : 3); ext(1); break;
      case 'POINT': pt(10, flat ? 2 : 3); ext(1); opt(2, () => ang(50)); break;
      case 'CIRCLE': case 'ARC':
        pt(10, 2); d(40);
        if (name === 'ARC') { ang(50); ang(51); }
        ext(1); opt(2, () => d(30));
        break;
      case 'TEXT': case 'ATTRIB': case 'ATTDEF': {
        pt(10, 2); d(40); put(1, b.text());
        const sh = name === 'TEXT' ? 1 : 2;
        if (name === 'ATTDEF') put(3, b.text());
        if (name !== 'TEXT') { put(2, b.text()); put(70, b.u8v()); }
        opt(sh, () => ang(50)); opt(sh * 2, () => d(41)); opt(sh * 4, () => ang(51));
        opt(sh * 8, () => put(7, this.rowName('STYLE', b.u8v(), 'STANDARD')));
        opt(sh * 16, () => put(71, b.u8v())); opt(sh * 32, () => put(72, b.u8v()));
        opt(sh * 64, () => pt(11, 2)); ext(sh * 128); opt(sh * 256, () => put(name === 'TEXT' ? 73 : 74, b.u8v()));
        break;
      }
      case 'BLOCK': pt(10, 2); opt(2, () => put(1, b.text())); opt(4, () => put(2, b.text())); break;
      case 'ENDBLK': break;
      case 'SEQEND': break;
      case 'INSERT':
        put(2, this.blockNames[b.i16()] || '');
        pt(10, 2);
        for (const [bit, code] of [[1, 41], [2, 42], [4, 50], [8, 43], [16, 70], [32, 71], [64, 44], [128, 45]]) {
          if (!(opts & bit)) continue;
          if (code === 70 || code === 71) put(code, b.i16());
          else if (code === 50) ang(50);
          else d(code);
        }
        ext(256);
        if (flags & 128) put(66, 1);
        break;
      case 'POLYLINE':
        put(66, 1); put(10, 0); put(20, 0);
        opt(1, () => put(70, b.u8v())); opt(2, () => d(40)); opt(4, () => d(41)); ext(8);
        for (const [bit, code] of [[16, 71], [32, 72], [64, 73], [128, 74], [256, 75]]) opt(bit, () => put(code, b.i16()));
        break;
      case 'VERTEX':
        if (!(opts & 0x4000)) pt(10, 2); else { put(10, 0); put(20, 0); }
        opt(1, () => d(40)); opt(2, () => d(41)); opt(4, () => d(42)); opt(8, () => put(70, b.u8v())); opt(16, () => ang(50));
        for (let i = 0; i < 4; i++) opt(32 << i, () => put(71 + i, b.i16()));
        break;
      case 'SOLID': case 'TRACE': for (let c = 10; c < 14; c++) pt(c, 2); ext(1); break;
      case '3DFACE': for (let c = 10; c < 14; c++) pt(c, flat ? 2 : 3); opt(1, () => put(70, b.i16())); break;
      case 'DIMENSION': {
        // 寸法の絵はブロック (表の番号)。値の有無は opts の旗で、並びは 12・70・1・13・14・15・16・40・50・53・210・寸法スタイル
        put(2, this.blockNames[b.i16()] || '');
        pt(10, 3); pt(11, 2);
        opt(1, () => pt(12, 2)); opt(2, () => put(70, b.u8v())); opt(4, () => put(1, b.text().replace(/^\s+$/, '')));   // 空白だけは「測った値」(DXF に書き出すと空になる)
        opt(8, () => pt(13, 3)); opt(16, () => pt(14, 3)); opt(32, () => pt(15, 3)); opt(64, () => pt(16, 2));
        opt(128, () => d(40)); opt(256, () => ang(50)); opt(0x400, () => ang(53)); ext(0x4000);
        break;
      }
      case 'VIEWPORT':
        pt(10, 3); d(40); d(41); put(69, b.i16()); put(68, 1);
        break;
      default: return null;
    }
    for (const c of eed) rec.push(c);
    return rec;
  }

  /** 拡張データ (長さ RS の後に、型 RC と値の並び) を DXF の 1000 番台の群コードにする */
  eed(b: R12Bytes, out: DxfCode[]) {
    const len = b.u16(), end = b.pos + len;
    if (end > b.end) throw new RangeError('拡張データの長さが正しくない');
    const sub = new R12Bytes(b.u8, b.pos, end, this.str);
    b.pos = end;
    const put = (code: number, v: string | number) => out.push({ code, value: String(v) });
    try {
      while (sub.pos < end) {
        const t = sub.u8v();
        if (t === 0) { const n = sub.u8v(); const s = sub.bytes(n); put(1000, this.str(s)); }
        else if (t === 1) put(1001, this.rowName('APPID', sub.u16(), 'ACAD'));
        else if (t === 2) put(1002, sub.u8v() ? '}' : '{');
        else if (t === 3) put(1003, this.rowName('LAYER', sub.u16(), '0'));
        else if (t === 4) { const n = sub.u8v(); put(1004, [...sub.bytes(n)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase()); }
        else if (t === 5) put(1005, [...sub.bytes(8)].map(x => x.toString(16).padStart(2, '0')).join('').replace(/^0+(?=.)/, '').toUpperCase());
        else if (t >= 10 && t <= 15) { put(1000 + t, sub.f64()); put(1010 + t, sub.f64()); put(1020 + t, sub.f64()); }
        else if (t >= 40 && t <= 42) put(1000 + t, sub.f64());
        else if (t === 70) put(1070, sub.i16());
        else if (t === 71) put(1071, sub.i32());
        else break;   // 知らない型: 後ろは読めない
      }
    } catch (e) { ParseWarn.skip('DwgR12Reader.eed', e); }
  }
}
