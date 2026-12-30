// 【凍結 0.11331】0.11281 の src/cad-engine/dwg-base.ts の readClasses・_readClassItems と dwg-helpers.ts の stringStreamRange の写し
//   (BaseDwgParser の代わりに小さな入れ物にし、import の位置だけ直した)。本体からは使わず、直さない。読みは rust/kernels の dwg_tbl.rs (dwg_classes_all)
import { DwgKernel, DwgPos } from '../../../src/cad-engine/dwg/kernel';
import { ParseWarn } from '../../../src/cad-engine/common/model';

const CLASS_TYPE: Record<string, number> = { LWPOLYLINE: 77, LWPLINE: 77, HATCH: 78, LAYOUT: 82, IMAGE: 1001, WIPEOUT: 1002, ARC_DIMENSION: 1003, MULTILEADER: 1004, ACAD_TABLE: 1005, MPOLYGON: 1006, PDFUNDERLAY: 1007, DWFUNDERLAY: 1008, DGNUNDERLAY: 1009, MESH: 1011, HELIX: 1012, LARGE_RADIAL_DIMENSION: 1013, ARCALIGNEDTEXT: 1014, POSITIONMARKER: 1015 };   // 【追加 0.4146】1015 地理位置の印   // 【追加 0.4143】1014 円弧に沿う文字   // 【追加 0.4142】1013 折り曲げ半径寸法

export class ClassesTs {
  classMap: Map<number, number> | null = null;
  classNames: Map<number, string> | undefined;
  _k: DwgKernel | null = null;
  constructor(public ver: number, public maintRelease: number, public textDecoder: TextDecoder | null) {}
  _kernOf(r: { data: Uint8Array }): DwgKernel { if (!this._k || this._k.data !== r.data) this._k = new DwgKernel(r.data); return this._k; }
  static stringStreamRange(data: Uint8Array, start: number, end: number): [number, number] | null {
    const fb = end - 1;
    if (fb < start || ((data[fb >> 3] >> (7 - (fb & 7))) & 1) !== 1) return null;
    const rd = (p: number) => {
      let v = 0;
      for (let i = 0; i < 16; i++) { const q = p + i; v = (v * 2) + ((data[q >> 3] >> (7 - (q & 7))) & 1); }
      return ((v >> 8) & 0xFF) | ((v & 0xFF) << 8);
    };
    let size = rd(fb - 16), info = 17;
    if (size & 0x8000) { size = (size & 0x7FFF) | (rd(fb - 32) << 15); info += 16; }
    const e = end - info, st = e - size;
    return st >= start && st < e ? [st, e] : null;
  }
  readClasses(data: Uint8Array | null) {
    this.classMap = new Map();
    if (!data || data.length < 24) return;
    try {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const size = view.getUint32(16, true);
      let pos = 20;
      const v = this.ver;
      // 【変更 0.973】R2018 は保守版によらず RL がもう 1 つある (仕様書 9 章のヘッダーと同じ「R2018+」。クラスの所の 5.8 は R2010 からの
      // 保守版 4 以上とだけ書く)。0.972 までは保守版 0 の R2018 の見本でクラスの表が空になり、クラス番号の図形がすべて落ちた
      if ((v >= 24 && this.maintRelease > 3) || v >= 32) pos += 4;
      let bitSize = 0;
      if (v >= 21) { bitSize = view.getUint32(pos, true); pos += 4; }
      const start = pos * 8;
      if (v < 21) {
        this._readClassItems(data, start, Math.min(20 + size, data.length) * 8, null);
        return;
      }
      // 【変更 0.647】R2007 以降は、ビット数の値から出した終わりの位置が数ビットずれていることがあり (見本の AC1024・AC1027・AC1032 で
      // 0.646 まではずれたまま文字列の流れが見つからず、クラスの表が空だった)、終わりの位置を前後に動かして、
      // 番号が 500 から順に並び名前が英数字だけになる読み方を採る
      const order = [0];
      for (let d = 1; d <= 64; d++) order.push(d, -d);
      for (const d of order) {
        const end = start + bitSize + d;
        const sb = ClassesTs.stringStreamRange(data, start, end);
        if (!sb) continue;
        const m = new Map<number, number>();
        if (this._readClassItems(data, start, sb[0], new DwgPos(data, sb[0], sb[1]), m)) {
          for (const [k, c] of m) this.classMap.set(k, c);
          return;
        }
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.readClasses", e); }
  }
  // 【追加 0.647】クラスの項目の列を読む。番号が 500 から順で名前が妥当なら true。classMap にはクラス番号 → 内部の番号を入れる
  // 【変更 0.10953】読みは rust/kernels の dwg_tbl.rs の dwg_classes。ここは項目を前から見て、番号の並びと名前を確かめて表に入れるだけ。
  // 不正な項目があればそこで false。読みが途中で止まったときは、そこまでの項目を見た後で、0.10952 までの catch と同じにする
  _readClassItems(data: Uint8Array, start: number, end: number, sr: DwgPos | null, out?: Map<number, number>): boolean {
    const map = out || this.classMap!;
    const { F, n: cnt, st, b } = this._kernOf({ data }).classes(start, end, sr, this.ver);
    const dec = { textDecoder: this.textDecoder };
    let expect = 500, n = 0;
    for (let i = 0; i < cnt; i++) {
      const num = F[4 * i], dxf = DwgKernel.text(F, 4 * i + 1, b, dec);
      if (num !== expect || !/^[A-Za-z0-9_$ ]*$/.test(dxf || '')) return false;
      expect++; n++;
      const c = CLASS_TYPE[(dxf || '').toUpperCase()];
      if (c !== undefined) map.set(num, c);
      (this.classNames ||= new Map()).set(num, (dxf || '').toUpperCase());
    }
    if (st) {
      if (!sr) ParseWarn.skip("BaseDwgParser.readClasses", DwgKernel.error(st));
      return false;
    }
    return !sr || n > 0;
  }
}
