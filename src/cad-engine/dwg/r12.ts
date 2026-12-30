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
// 【追加 0.1167】R9 以前 (AutoCAD 1.2〜2.6・R9 = AC1.2・AC1.40・AC1.50・AC2.10・AC1001〜AC1005) と R11 の試作版 (AC1007・AC1008) も読む。
/*! R9 以前の DWG の並びは ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File) の src/cad/dwg/old.ts の解析結果に従い、LibreDWG の test-data の
 *  r1.4・r2.10・r2.6・r9 の見本で確かめた。R10 より前は表の名前の後の 2 バイトが無い (R10 も)・LINE などの旗 4 は標高・点は 2 次元・ */
//   3DLINE の Z は有無の旗ごと・寸法の点も 2 次元・種類 18 は POLYLINE・REPEAT〜ENDREP (AutoCAD 2.x の並べ写し) がある。
//   AutoCAD 1.x は記録に大きさも旗も無く (種類 RS・画層の番号 RS の後に中身)、ブロックも図形の列の中にある (readR1)。
// 【変更 0.9731】バイトを読む所 (頭の変数・表・図形の節とブロックの節の記録の列・図形の記録・拡張データ・REPEAT・AutoCAD 1.x の列) は
//   rust/kernels (WebAssembly) の dwg_r12 (rust/kernels/src/cad/dwg/r12.rs) に移した (作者の依頼 2026-12-18)。0.9721 までの TypeScript を
//   そのまま写し、群コードの並び・読み飛ばしの知らせとその順・止まり方は同じ (試験 tests/unit/wasm-kernels-9731.test.ts が、
//   凍結した前の TypeScript tests/unit/ref/dwg-r12-ts.ts と見本・壊した図面で比べる)。
//   ここに残したのは文字にする所: 文字のコードページと Shift_JIS の見分け (TextDecoder)、表の名前・ブロックの名前、数の文字 (String)、
//   ハンドルの 16 進。部品は群コードの値を「種類 (tag) と数 2 つ」で返す (codes の switch)。
import { DWG_ITEM_COUNT } from '../../common/limits';
import { takeResult, withKernels } from '../../common/wasm/kernels';
import { DwgHelpers } from './helpers';
import { DxfReader } from '../dxf';
import type { DxfCode } from '../dxf';
import { ParseWarn } from '../common/model';

interface Row { name: string; flag: number; deleted: boolean }   // 表 (画層など) の記録 1 つ
/* 部品が返す表の並び (rust/kernels/src/cad/dwg/r12.rs の TABLES と同じ順) */
const TABLE_NAMES = ['BLOCK', 'LAYER', 'STYLE', 'LTYPE', 'VIEW', 'APPID'];
/* 【追加 0.1167】版の文字 → 形の世代 (1 = AutoCAD 1.x、2 = 2.x、3 = 2.6、4 = R9、6 = R10・R11 試作、9 = R11/R12)。ezpzfile-cad の old.ts と同じ分け方 */
export const DWG_OLD_GEN: Record<string, number> = {
  'AC1.2': 1, 'AC1.40': 1, 'AC1.50': 1, 'AC2.10': 2, AC1001: 2, AC1002: 2, AC1003: 3, AC1004: 4, AC1005: 4,
  AC1006: 6, AC1007: 6, AC1008: 6, AC1009: 9
};

/* 部品の決まった文字の表 (LITS。部品が 1 回目に返したもの) */
let lits: string[] | null = null;
const hex = (b: Uint8Array) => { let h = ''; for (const x of b) h += x.toString(16).padStart(2, '0'); return h; };   // バイト列を 16 進の字にする

// R12 までの古い DWG (R1〜R11/R12) を読み、DXF の群コードの並びに直して DxfReader に渡す
export class DwgR12Reader {
  u8: Uint8Array;
  ver: string;
  /* R11/R12 (AC1009) か。R10 (AC1006) は線種の番号が 1 バイト */
  r11: boolean;
  /* 【追加 0.1167】形の世代 (DWG_OLD_GEN)。6 より前は R10 より古い */
  gen: number;
  decoder: TextDecoder;
  /* 文字のコードページが決まっていない (0) か。決まっていなければ、Shift_JIS として正しい並びは Shift_JIS で読む */
  cpUnknown: boolean;
  tables: Record<string, Row[]> = {};
  blockNames: string[] = [];

  constructor(buffer: ArrayBuffer) {
    this.u8 = new Uint8Array(buffer);
    this.ver = String.fromCharCode(...this.u8.subarray(0, 6));
    if (!DWG_OLD_GEN[this.ver] && DWG_OLD_GEN[this.ver.slice(0, 5)]) this.ver = this.ver.slice(0, 5);   // 「AC1.2」は 5 文字
    this.gen = DWG_OLD_GEN[this.ver] || 9;
    this.r11 = this.gen >= 9;
    this.decoder = new TextDecoder('windows-1252');
    this.cpUnknown = true;
  }

  static async parse(buffer: ArrayBuffer) {   // 古い DWG を読んで図面にする
    return new DwgR12Reader(buffer).read();
  }

  /* 文字のバイト列を文字にする */
  str = (b: Uint8Array): string => {
    if (this.cpUnknown && b.some(x => x >= 0x80)) {
      try { return new TextDecoder('shift_jis', { fatal: true }).decode(b); } catch { /* Shift_JIS でなければ下で読む */ }
    }
    return this.decoder.decode(b);
  };

  /* 図面を読み、DXF の読み取りで図形のモデルにする */
  read() {
    return DxfReader.parseCodes(this.codes());
  }

  /*
   * 【変更 0.9731】部品 (dwg_r12) に読ませ、DXF の群コードの並びにする。読めない図面は部品の知らせで RangeError (0.9721 までと同じ)。
   * 読み飛ばしの知らせは部品が読んだ順に ParseWarn に渡す
   */
  codes(): DxfCode[] {
    const r = withKernels((k, put) => {
      const d = put(this.u8);
      const st = k.dwg_r12(d.ptr, d.len, this.gen, DWG_ITEM_COUNT);
      const text = new TextDecoder().decode(takeResult(k));
      if (st !== 0) { k.f64_free(); return { err: text }; }
      try {
        const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0);   // 写さずに読む (下で部品を呼ばない)
        return { codes: this.fromKernel(v, text) };
      } finally { k.f64_free(); }
    });
    // 【変更 0.12242】部品の知らせはどれも中身の誤り (頭が短い・節の位置・記録の終わり越え・知らない図形の種類) なので、種類を format にする。
    //   0.12241 までは種類の無い RangeError で、壊れた古い DWG に「ビューワの不具合かもしれません」と出た。クラスと文は前のまま
    if ('err' in r) throw Object.assign(new RangeError(r.err), { kind: 'format' });
    return r.codes;
  }

  /* 部品の結果 (v = 数の並び、text = 決まった文字と読み飛ばしの知らせ) を群コードにする */
  private fromKernel(v: Float64Array, text: string): DxfCode[] {
    const [litText, warnText, extraText] = text.split('\0');
    lits ??= litText.split('\n');
    const L = lits;
    // 読み飛ばしの知らせ (0.9721 まではこの順に ParseWarn.skip を呼んでいた)。部品は 1000 件まで控え、残りは数だけ
    if (warnText) for (const w of warnText.split('\x1e')) { const i = w.indexOf('\x1f'); ParseWarn.skip(w.slice(0, i), new RangeError(w.slice(i + 1))); }
    for (let i = Number(extraText) || 0; i > 0; i--) ParseWarn.skip('DwgR12Reader', new RangeError('読み飛ばしの知らせが多い'));
    // 文字のコードページ (R11 から、UCS の表の見出しの後)。0 は決まっていない
    const cp = v[0];
    if (cp > 0) {
      try { this.decoder = new TextDecoder(DwgHelpers.getCharset(cp)); this.cpUnknown = false; } catch { this.cpUnknown = true; }
    }
    // 表 (消した行も番号をそろえるために残す)
    let j = 7;
    const rows: Row[][] = TABLE_NAMES.map((name, t) => {
      const out: Row[] = [];
      for (let i = 0; i < v[1 + t]; i++, j += 3) out.push({ name: this.str(this.u8.subarray(v[j + 1], v[j + 1] + v[j + 2])), flag: v[j], deleted: (v[j] & 0x80) !== 0 });
      this.tables[name] = out;
      return out;
    });
    // ブロックの名前。無名のブロック (*D・*X など 1 文字) と同じ名前の 2 つ目は、番号を付けて分ける (INSERT・寸法は表の番号で指す)
    const seen = new Set<string>();
    this.blockNames = this.tables.BLOCK.map((r, i) => {
      if (r.deleted || !r.name) return '';
      let nm = r.name;
      if (/^\*[A-Z]$/i.test(nm) || seen.has(nm.toUpperCase())) nm += i;
      seen.add(nm.toUpperCase());
      return nm;
    });
    const n = v[j++], codes: DxfCode[] = new Array(n);
    const bytes = (x: number, y: number) => this.u8.subarray(x, x + y);   // x から y バイトの範囲
    for (let i = 0; i < n; i++, j += 3) {
      const ct = v[j], code = ct >> 4, tag = ct & 15, x = v[j + 1], y = v[j + 2];   // 群コード × 16 + 値の種類
      let value: string;
      switch (tag) {
        case 0: value = String(x); break;
        case 1: value = this.str(bytes(x, y)); break;
        case 2: value = this.str(bytes(x, y)).replace(/^\s+$/, ''); break;   // 寸法の文字。空白だけは「測った値」(DXF に書き出すと空になる)
        case 3: value = this.rowName('LAYER', x, '0'); break;
        case 4: value = this.rowName('STYLE', x, 'STANDARD'); break;
        case 5: value = this.rowName('APPID', x, 'ACAD'); break;
        case 6: value = this.ltypeName(x, y ? 'CONTINUOUS' : 'BYLAYER'); break;
        case 7: value = this.blockNames[x] || ''; break;
        case 8: value = hex(bytes(x, y)).replace(/^0+(?=.)/, '').toUpperCase(); break;   // ハンドル
        case 9: value = hex(bytes(x, y)).toUpperCase(); break;
        case 10: value = L[x]; break;
        case 11: value = this.ver; break;
        case 12: value = '*REPEAT' + x; break;
        case 13: value = rows[x][y].name; break;
        default: throw new RangeError('R12 の DWG の部品の値の種類 ' + tag + ' は知らない');
      }
      codes[i] = { code, value };
    }
    return codes;
  }

  /* 線種の表の番号から名前。R11 からは RS (-1 = BYLAYER、-2・32766 = BYBLOCK)、R10 は 1 バイト (255 = BYBLOCK) */
  ltypeName(i: number, dflt = 'BYLAYER') {
    if (i === -2 || i === 32766 || (!this.r11 && i === 0xff)) return 'BYBLOCK';
    if (i < 0 || i === 32767) return 'BYLAYER';
    const r = this.tables.LTYPE[i];
    return r && !r.deleted && r.name ? r.name : dflt;
  }
  rowName(table: string, i: number, dflt: string) {   // 表の i 番目の名前 (無い・消されたなら dflt)
    const r = this.tables[table]?.[i];
    return r && !r.deleted && r.name ? r.name : dflt;
  }
}
