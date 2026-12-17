// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { FormatError } from '../common/errors';   // 【追加 0.567】
import { DWG_SECTION_BYTES } from '../common/limits';   // 【追加 0.760】
import { ParseWarn } from './model';
import { trimEndChars } from '../common/text-clip';
// =================================================================================================
/** 【追加 0.3771】readRD・readDD のスクラッチ領域 (すべての DwgBitReader で使い回す) */
const SCRATCH8 = new DataView(new ArrayBuffer(8));
export class DwgBitReader { // mathacad/reader/dwg/DwgBitReader.java
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare data: any;
  declare bitPosition: number;
  declare endBit: number;
  declare textDecoder: TextDecoder | null;
  declare _scratchBuf8: ArrayBuffer;
  declare _scratchView8: DataView<ArrayBuffer>;
  declare preR2000: boolean;   // 【追加 0.580】R13・R14 は BT・BE を使わず、BD と 3BD で書く
  declare lastRgb: number | null;   // 【追加 0.580】直前の readENC の実 RGB (無ければ null)
  declare lastTransp: number | null;   // 【追加 0.1182】直前の readENC の透明度 (BL。無ければ null)
  declare lastHasBook: boolean;     // 【追加 0.580】直前の readENC が色見本の参照を持つか (ハンドル部に 1 つ増える)
  // -------------------------------------------------------------------------------------------------
  constructor(data: Uint8Array, startBit = 0, endBit = data.length * 8) {
    this.data = data;
    this.bitPosition = startBit;
    // 【修正 0.185】終わりの位置はデータの長さを超えない (ファイルの値が大きいと、外を 0 として
    // 読み続け、件数の大きな繰り返しが何億回も回った)
    this.endBit = Math.min(endBit, data.length * 8);
    // 【性能改善 0.120】TextDecoder の生成はここでは行わず、readText() で
    // 実際に使うときまで遅延する。DwgBitReader は DWG 内のオブジェクト
    // 1 件につき 1〜3 個作られる(createObjReader 等)が、readText() を
    // 一度も呼ばないオブジェクトが大半で、毎回の TextDecoder 生成が
    // 無駄になっていた。
    this.textDecoder = null;
    this.preR2000 = false;
    this.lastRgb = null;
    this.lastTransp = null;
    this.lastHasBook = false;
    // 【性能改善 0.120】readRD()/readDD() は 8 バイトの一時 ArrayBuffer+DataView を
    // 読み取りのたびに新規確保していた。RD は座標・半径・角度など図面中の
    // ほぼ全ての実数値で使われ、DWG 1 件で数百万回呼ばれうるため、使い回せる
    // スクラッチ領域をここで 1 回だけ確保しておく。同期処理で再入しないので
    // 使い回して問題ない。
    // 【変更 0.3771】スクラッチ領域は読み手のすべてで 1 つを使い回す (SCRATCH8)。読み手はオブジェクト 1 件ごとに作られ、
    // 0.3761 までは 1 つごとに ArrayBuffer と DataView を作り、home_floor_plan.dwg では読み取りの 3〜4 割がその作りと片付けだった。
    // readRD・readDD は 8 バイトを書いてすぐ読むだけで、その間にほかの読み手が割り込まない (同期の処理)
    this._scratchBuf8 = SCRATCH8.buffer;
    this._scratchView8 = SCRATCH8;
  }
  // -------------------------------------------------------------------------------------------------
  setTextCharset(cs: string) {
    try {
      this.textDecoder = new TextDecoder(cs);
    } catch (e) { ParseWarn.skip("DwgBitReader.setTextCharset", e); }
  }
  // 【追加 0.580】作ってある TextDecoder を渡す。0.579 までは setTextCharset がオブジェクト 1 件ごとに作り直していた
  setDecoder(d: TextDecoder) {
    this.textDecoder = d;
  }
  // -------------------------------------------------------------------------------------------------
  position() {
    return this.bitPosition;
  }
  // -------------------------------------------------------------------------------------------------
  positionSet(p: number) {
    this.bitPosition = p;
  }
  // -------------------------------------------------------------------------------------------------
  hasMore() {
    return this.bitPosition < this.endBit;
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Primitive bit reading ----
  /** Read a single bit (B). */
  readBit() {
    if (this.bitPosition >= this.endBit || this.bitPosition < 0) throw new FormatError("DWG の記録が区画の終わりを越えています"); // ← バッファオーバーラン防止を追加 (【0.185】負の位置も。【変更 0.1301】0.1282 までは英語の「EOF」)
    const b = (this.data[this.bitPosition >> 3] >> (7 - (this.bitPosition & 7))) & 1;
    this.bitPosition++;
    return b === 1;
  }
  // -------------------------------------------------------------------------------------------------
  /** Read N bits as unsigned int. */
  readBits(n: number) {
    let r = 0;
    for (let i = 0; i < n; i++) r = (r << 1) | (this.readBit() ? 1 : 0);
    return r;
  }
  // -------------------------------------------------------------------------------------------------
  /** Read N bits as unsigned long. */
  //    long readBitsLong(int n) {
  //        long result = 0;
  //        for (int i = 0; i < n; i++) {
  //            result = (result << 1) | (readBit() ? 1 : 0);
  //        }
  //        return result;
  //    }
  // -------------------------------------------------------------------------------------------------
  // ---- Compound types (Chapter 2) ----
  /** BB: special 2-bit code. */
  readBB() {
    return this.readBits(2);
  }
  // -------------------------------------------------------------------------------------------------
  /** 3B: bit triplet (1-3 bits), returns 0-7. */
  read3B() {
    if (!this.readBit()) return 0;
    if (!this.readBit()) return 2;
    return this.readBit() ? 7 : 6;
  }
  // -------------------------------------------------------------------------------------------------
  /** BS: bitshort (16 bits compressed). */
  readBS() {
    const code = this.readBits(2);
    return code === 0 ? this.readRS() : code === 1 ? this.readUnsignedByte() : code === 2 ? 0 : 256;
  }
  // -------------------------------------------------------------------------------------------------
  /** OT: object type (R2010+). 2-bit prefix + variable payload. */
  readOT() {
    const code = this.readBits(2);
    return code === 0 ? this.readUnsignedByte() : code === 1 ? this.readUnsignedByte() + 0x1F0 : this.readUnsignedRS();
  }
  // -------------------------------------------------------------------------------------------------
  /** BL: bitlong (32 bits compressed). */
  readBL() {
    const code = this.readBits(2);
    return code === 0 ? this.readRL() : code === 1 ? this.readUnsignedByte() : 0;
  }
  // -------------------------------------------------------------------------------------------------
  /** BLL: bitlonglong (R2010 以降の図形の代理図形の大きさ)。【追加 0.580】 */
  readBLL() {
    // 【修正 0.970】長さは 3 ビットの数 (0〜7)。仕様書 2.4 は「1-3 bits (3B)」と書くが、ヘッダーの REQUIREDVERSIONS (R2013 から) を
    // 見本 (R2013・R2018 の 9 件) で読むと、3 ビットとして読んだときだけ後ろの決まった値 (412148564080.0) が合う。
    // 0.969 までは 3B で読み、長さ 1・3・4・5 の代理図形を持つ R2010 以降の図形が後ろへずれた
    const length = this.readBits(3);
    let result = 0, mul = 1;
    for (let i = 0; i < length; i++) {
      result += this.readUnsignedByte() * mul;
      mul *= 256;
    }
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  /** BD: bitdouble. */
  readBD() {
    const code = this.readBits(2);
    return code === 0 ? this.readRD() : code === 1 ? 1.0 : 0.0;
  }
  // -------------------------------------------------------------------------------------------------
  /** DD: bitdouble with default. */
  readDD(defVal: number): number {
    const code = this.readBits(2);
    if (code === 0) return defVal;
    if (code === 3) return this.readRD();
    const view = this._scratchView8;
    view.setFloat64(0, defVal, true);
    if (code === 1) {
      for (let i = 0; i < 4; i++) view.setUint8(i, this.readUnsignedByte());
    } else {
      // 【重大バグ修正】以前は単純な位置ベースのマッピング(DataViewへの
      // 直接書き込み)を使っていたが、これはJava版の
      // (b1<<40)|(b0<<32)|(b5<<24)|(b4<<16)|(b3<<8)|b2という特殊な
      // バイト組み立て順序と全く一致しておらず、完全に異なるビット配置に
      // なっていた。実データ(blocks_and_tables_-_imperial.dwgのタイトル
      // ブロック内ロゴ)で、ポリライン頂点座標が「一見それらしい範囲に
      // 収まるが完全にランダムな」値になり、線が無秩序に交差する
      // 「スクリブル」状の破損として現れていた原因だった。Java版と
      // 全く同じビットシフト組み立てロジックに置き換える(BigIntを使い
      // JSの32bit整数演算の桁あふれを避ける)。
      const b0 = BigInt(this.readUnsignedByte());
      const b1 = BigInt(this.readUnsignedByte());
      const b2 = BigInt(this.readUnsignedByte());
      const b3 = BigInt(this.readUnsignedByte());
      const b4 = BigInt(this.readUnsignedByte());
      const b5 = BigInt(this.readUnsignedByte());
      const defBits = view.getBigUint64(0, true);
      const lower48 = (b1 << 40n) | (b0 << 32n) | (b5 << 24n) | (b4 << 16n) | (b3 << 8n) | b2;
      const combined = lower48 | (defBits & 0xFFFF000000000000n);
      view.setBigUint64(0, combined, true);
      return view.getFloat64(0, true);
    }
    return view.getFloat64(0, true);
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Raw types ----
  /** RC: raw char (8 bits, unsigned). */
  readUnsignedByte() {
    // 【性能改善 0.580】1 ビットずつ読まない。実数・ハンドルのほとんどがここを通る
    const p = this.bitPosition;
    if (p < 0 || p + 8 > this.endBit) throw new FormatError("DWG の記録が区画の終わりを越えています");   // 【変更 0.1301】0.1282 までは英語
    const i = p >> 3, s = p & 7, d = this.data;
    this.bitPosition = p + 8;
    return s === 0 ? d[i] : ((d[i] << s) | (d[i + 1] >> (8 - s))) & 0xFF;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.3771】8 ビットずつ n 個をまとめて読む (readUnsignedByte を n 回と同じ。足りなければ読めるだけ進めて FormatError) */
  readByteRun(n: number): Uint8Array {
    const p = this.bitPosition;
    if (p < 0) throw new FormatError("DWG の記録が区画の終わりを越えています");
    const room = Math.floor((this.endBit - p) / 8);
    if (n > room) { this.bitPosition = p + Math.max(0, room) * 8; throw new FormatError("DWG の記録が区画の終わりを越えています"); }
    const i = p >> 3, s = p & 7, d = this.data;
    this.bitPosition = p + n * 8;
    if (s === 0) return d.slice(i, i + n);
    const out = new Uint8Array(n), t = 8 - s;
    for (let k = 0; k < n; k++) out[k] = ((d[i + k] << s) | (d[i + k + 1] >> t)) & 0xFF;
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /** RS: raw short (16 bits, little-endian). */
  readRS() {
    let v = this.readUnsignedByte() | (this.readUnsignedByte() << 8);
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  // -------------------------------------------------------------------------------------------------
  /** RS as unsigned. */
  readUnsignedRS() {
    return this.readUnsignedByte() | (this.readUnsignedByte() << 8);
  }
  // -------------------------------------------------------------------------------------------------
  /** RL: raw long (32 bits, little-endian).
   *
   * 【意図的に符号付きのままにしている】JS の `|`/`<<` は 32bit 符号付き演算なので、
   * 最上位ビットが立った値はここで負数になる。仕様上 RL は符号なしなので
   * `>>> 0` を付けるのが「正しい」ように見えるが、実際に付けて実ファイルで
   * 測ったところ描画要素が減った:
   *   Airport.dwg      33479 → 33431 要素
   *   Little Square.dwg 12859 → 12520 要素
   * 原因は readBL() 経由の値。読み位置がわずかにずれた箇所では、本来カウンタで
   * ない場所を BL として読むこと自体は避けられない (Airport で 164 件、
   * Little Square で 361 件。いずれも 3183212612 という同じ値が並ぶ)。
   * 負数のままなら `for (i = 0; i < count; i++)` が空回りして解析が続くが、
   * 符号なしにすると数十億回のループに入り、readBit() の EOF 例外で
   * オブジェクトごと捨てられてしまう。負数がカウンタの暴走を止める側に
   * 働いているので、そのままにする。 */
  readRL() {
    return this.readUnsignedByte() | (this.readUnsignedByte() << 8) | (this.readUnsignedByte() << 16) | (this.readUnsignedByte() << 24);
  }
  // -------------------------------------------------------------------------------------------------
  /** RD: raw double (64 bits, IEEE 754, little-endian). */
  readRD() {
    const view = this._scratchView8;
    for (let i = 0; i < 8; i++) view.setUint8(i, this.readUnsignedByte());
    return view.getFloat64(0, true);
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Point types ----
  /** 2RD: 2 raw doubles. */
  read2RD() {
    return [this.readRD(), this.readRD()];
  }
  // -------------------------------------------------------------------------------------------------
  /** 2BD: 2 bitdoubles. */
  //    double[] read2BD() {
  //        return new double[]{readBD(), readBD()};
  //    }
  // -------------------------------------------------------------------------------------------------
  /** 3BD: 3 bitdoubles. */
  read3BD() {
    return [this.readBD(), this.readBD(), this.readBD()];
  }
  // -------------------------------------------------------------------------------------------------
  /** 2DD: 2 DD with defaults. */
  read2DD(dx: number, dy: number) {
    return [this.readDD(dx), this.readDD(dy)];
  }
  // -------------------------------------------------------------------------------------------------
  /** BE: BitExtrusion. */
  readBE() {
    if (this.preR2000) return this.read3BD();
    return this.readBit() ? [0, 0, 1] : this.read3BD();
  }
  // -------------------------------------------------------------------------------------------------
  /** BT: BitThickness. */
  readBT() {
    if (this.preR2000) return this.readBD();
    return this.readBit() ? 0 : this.readBD();
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Modular types ----
  /** MC: modular char (signed).
   * 【バグ修正】MC は 32bit の値を 1 バイト 7 ビットで運ぶ符号化なので、
   * 正当な値なら 5 バイト (35 ビット) までで終わる。継続ビットが立ち続ける
   * 壊れたデータでは s が 32 を超え、JS の `<<` がシフト量を 32 で
   * 剰余するため、値が黙って化ける。表現できない時点でエラーにする
   * (呼び出し元は readBit() の "EOF" と同じく try/catch で受けている)。 */
  readMC() {
    let r = 0,
      s = 0,
      b;
    do {
      if (s >= 35) throw new FormatError("MC: 継続バイトが多すぎます");
      b = this.readUnsignedByte();
      r |= (b & 0x7F) << s;
      s += 7;
    } while (b & 0x80);
    return (b & 0x40) ? -(r & ~(1 << (s - 1))) : r;
  }
  // -------------------------------------------------------------------------------------------------
  /** Unsigned MC. */
  readUnsignedMC() {
    let r = 0,
      s = 0,
      b;
    do {
      if (s >= 35) throw new FormatError("MC: 継続バイトが多すぎます");
      b = this.readUnsignedByte();
      r |= (b & 0x7F) << s;
      s += 7;
    } while (b & 0x80);
    return r;
  }
  // -------------------------------------------------------------------------------------------------
  /** MS: modular short. */
  //    int readMS() {
  //        int result = 0;
  //        int shift = 0;
  //        int word;
  //        do {
  //            int lo = readUnsignedByte();
  //            int hi = readUnsignedByte();
  //            word = lo | (hi << 8);
  //            result |= (word & 0x7FFF) << shift;
  //            shift += 15;
  //        } while ((word & 0x8000) != 0);
  //        return result;
  //    }
  // -------------------------------------------------------------------------------------------------
  // ---- Handle references ----
  /** H: handle reference. Returns [code, offset]. */
  readHandle() {
    const code = this.readBits(4),
      counter = this.readBits(4);
    // 【バグ修正】counter は最大 15 を取りうるが、`<<` は 32bit 符号付き演算のため
    // 5 バイト目以降で上位ビットが失われ、壊れた/細工されたハンドルで
    // オフセットを誤って解決してしまう(0.119 で乗算に変えた)。
    // 【変更 0.131】さらに BigInt にした。DWG のハンドルは 64bit で、
    // 実データに 2^53 を超えるものが存在する (ODA File Converter が書き出した
    // pumping_station は中央値 1.7e19。DXF 側の正解ハンドルとも一致)。
    // JS の数値は 2^53 までしか整数を正確に表せないため、そこを超えると
    // 別々のハンドルが同じ値に潰れ、ブロック表・モデル空間・レイヤの参照が
    // 一つも引けなくなる (図面が丸ごと真っ白になる)。
    let offset = 0n;
    for (let i = 0; i < counter; i++) offset = offset * 256n + BigInt(this.readUnsignedByte());
    return {
      code,
      offset
    };
  }
  // -------------------------------------------------------------------------------------------------
  /** Resolve a handle reference relative to a base handle. */
  //    static int resolveHandle(long handleRef, int baseHandle) {
  //        int code = (int) (handleRef >> 32);
  //        int offset = (int) (handleRef & 0xFFFFFFFFL);
  //        return switch (code) {
  //            case 2, 3, 4, 5 -> offset;
  //            case 6 -> baseHandle + 1;
  //            case 8 -> baseHandle - 1;
  //            case 0xA -> baseHandle + offset;
  //            case 0xC -> baseHandle - offset;
  //            default -> offset; // Soft/hard pointer/owner
  //        };
  //    }
  // -------------------------------------------------------------------------------------------------
  //    static int handleOffset(long handleRef) {
  //        return (int) (handleRef & 0xFFFFFFFFL);
  //    }
  // -------------------------------------------------------------------------------------------------
  //    static int handleCode(long handleRef) {
  //        return (int) (handleRef >> 32);
  //    }
  // -------------------------------------------------------------------------------------------------
  // ---- Text types ----
  /** T: text (R2004 and earlier) - bitshort length + codepage-encoded bytes. */
  readText() {
    const len = this.readBS();
    if (len <= 0) return "";
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = this.readUnsignedByte();
    // 【機能改善】実データ(R2004)で、名前文字列が末尾にNUL終端バイトを
    // 含んだ長さで格納されているケースを確認した(例: レイヤー名"0"が
    // 長さ2・バイト列[0x30,0x00]として保存されていた)。ビット読み取り自体は
    // 仕様通りだが、名前として使う際に紛れ込む末尾NUL文字は常に無意味な
    // 終端記号なので除去する。
    if (!this.textDecoder) this.textDecoder = new TextDecoder('windows-1252');
    return trimEndChars(this.textDecoder.decode(bytes), '\0');   // 【変更 0.5241】/\0+$/ は途中の長い 0 の並びで字数の 2 乗になった
  }
  // -------------------------------------------------------------------------------------------------
  /** TU: Unicode text (R2007+) - bitshort length + UTF-16LE characters. */
  readTU() {
    const count = this.readBS();
    if (count <= 0) return "";
    const bytes = new Uint8Array(count * 2);
    for (let i = 0; i < count; i++) {
      bytes[i * 2] = this.readUnsignedByte();
      bytes[i * 2 + 1] = this.readUnsignedByte();
    }
    return new TextDecoder('utf-16le').decode(bytes).replaceAll('\0', '');
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Color types ----
  /** ENC: entity color (R2004+). Returns color index (0-256).
   * 【バグ修正 0.580】0x8000 は実 RGB (BL)、0x4000 は色見本の参照 (値はハンドル部)、0x2000 は透過 (BL) で、
   * RGB が透過より先。0.579 までは 0x4000 で BL、0x8000 で 1 バイトを読んでいて、実 RGB を持つ図形の読み位置が
   * ずれ、続く値が壊れて図形ごと落ちていた (colorwh.dwg の SOLID が 35,840 件すべて消えていた)。 */
  readENC() {
    const c = this.readBS();
    this.lastRgb = null;
    this.lastHasBook = (c & 0x4000) !== 0;
    // 【変更 0.1223】0x4000 (色見本の参照) のときは RGB の BL を読まない。0x8000 も立つが、色は DBCOLOR のハンドル (ハンドル部) にある。
    // 0.970 は仕様書 2.11「0x8000 is also set in this case」から 0x4000 でも BL を読むようにしたが、LibreDWG (common_entity_data.spec)・
    // ACadSharp (DwgStreamReaderAC18.ReadEnColor)・libdxfrw (dwgBuffer::getEnColor) はどれも読まない。LibreCAD の書いた色見本の
    // 色の線 (ordinary_enc_*.dwg) は、読むと後ろが 32 ビットずれて座標が壊れ、図形が落ちた。
    // 0x4000 に 0x0100・0x0200 が付けば、色の名前・色見本の名前 (TV、R2007 以降もデータ部の 8 ビットの文字) が透過の後に続く
    if (!(c & 0x4000) && (c & 0x8000)) this.lastRgb = this.readBL() & 0xFFFFFF;
    if (c & 0x2000) this.lastTransp = this.readBL();   // 【変更 0.1182】0.1181 までは読み捨てていた
    if ((c & 0x4100) === 0x4100) this.readText();
    if ((c & 0x4200) === 0x4200) this.readText();
    return c & 0x1FF;
  }
  // -------------------------------------------------------------------------------------------------
  /** CMC: CmColor (R2004). Returns color index from BS. */
  readCMC() {
    return this.readBS();
  }
  // -------------------------------------------------------------------------------------------------
  // ---- Utility ----
  /** Advance to the next byte boundary. */
  //    void advanceToByteBoundary() {
  //        int remainder = bitPosition & 7;
  //        if (remainder != 0) {
  //            bitPosition += (8 - remainder);
  //        }
  //    }
  // -------------------------------------------------------------------------------------------------
  /** Skip N bits. */
  skip(n: number) {
    this.bitPosition += n;
  }
  // -------------------------------------------------------------------------------------------------
  /** Read CRC (RS at byte boundary). */
  //    int readCRC() {
  //        advanceToByteBoundary();
  //        return readUnsignedRS();
  //    }
  // =================================================================================================
}
/**
 * LZ77-variant decompressor for DWG R2004+ file format.
 * Based on the Open Design Specification for .dwg files, Section 4.7.
 * <p>
 * Implementation follows the same algorithm as dwg-lib's Expander (MIT license).
 */
export class DwgDecompressor { // mathacad/reader/dwg/DwgDecompressor.java
  // -------------------------------------------------------------------------------------------------
  /**
   * Decompresses data using the DWG R2004 LZ77 variant.
   *
   * @param compressed       the compressed data bytes
   * @param decompressedSize the expected decompressed size
   * @return the decompressed data
   */
  static decompress(comp: Uint8Array, decSize: number) {
    // 【追加 0.760】展開後の大きさの記録を確かめる。0.755 までは記録のまま確保し、数十 KB の細工した DWG が 1 ページで 2 GB 近くを確保した。
    // この方式の 1 バイトは長くても約 255 倍にしかならないので、圧縮データの 1024 倍 + 64 KB を超える記録は偽り
    if (!(decSize >= 0) || decSize > DWG_SECTION_BYTES || decSize > comp.length * 1024 + 65536) throw new FormatError('DWG の展開後の大きさの記録が正しくありません');
    const out = new Uint8Array(decSize);
    let inPos = 0,
      outPos = 0;
    // 【バグ修正】comp は Uint8Array なので、範囲外を comp[inPos] で読むと
    // 例外にならず undefined を返す。undefined はどの比較(!==0x11 等)も
    // true 側に転び、算術に混ざれば NaN になって < 0x10 も false になるため、
    // 壊れた/末尾を切り詰めた圧縮データでは inPos が際限なく進み続けて
    // ループが終わらなくなる(ワーカーがハングする)。1バイトずつこの
    // nextByte() 経由で読み、バッファ終端に達したら例外にして呼び出し元の
    // try/catch (ParseWarn.skip 等)に処理を委ねる。
    const nextByte = () => {
      if (inPos >= comp.length) throw new FormatError("DwgDecompressor: 圧縮データが途中で終わっています");
      return comp[inPos++];
    };
    // Read initial literal run
    /**
     * Reads a literal length value. Peeks at the next byte first;
     * if it's an opcode (> 0x0F), returns 0 without consuming.
     */
    const getLitLen = () => {
      let op = comp[inPos];
      if (op === undefined) throw new FormatError("DwgDecompressor: 圧縮データが途中で終わっています");
      if (op > 0x0F) return 0;
      inPos++;
      let run = 0;
      if (op === 0x00) {
        run += 0x0F;
        while ((op = nextByte()) === 0x00) run += 0xFF;
      }
      return run + op + 3;
    };
    const initLit = getLitLen();
    // 【変更 0.857】出力がいっぱいになったら止める (下の 2 つの輪も)。0.802 までは長さの符号 (0x00 が 1 つ続くごとに 255) のぶんだけ回り続け、
    // 出力 16 バイトの指定でも、0 が 4 MB 続く入力で 5 秒かかった (0.802 のレビューの C8)
    const cap = out.length;
    for (let i = 0; i < initLit && outPos < cap; i++) out[outPos++] = nextByte();
    let op1;
    // 【追加 0.1223】入力が命令の区切りでちょうど終わったら、終わりの印 (0x11) が無くても終わりとする。LibreCAD (libdxfrw 2.0) の
    // R2004 以降の書き出しは、ページを 1 つの写すだけの並びにして 0x11 を付けない。0.1222 までは「途中で終わっています」で開けなかった
    // (LibreDWG は読める)。命令の途中で終わるものは今までどおり誤り
    while (inPos < comp.length && (op1 = nextByte()) !== 0x11) {
      if (op1 < 0x10) break;
      let compBytes, compOff, litCount;
      if (op1 === 0x10) {
        let run = 0,
          op;
        while ((op = nextByte()) === 0x00) run += 0xFF;
        compBytes = run + op + 9;
        const b1 = nextByte(),
          b2 = nextByte();
        compOff = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
        litCount = b1 & 3;
        if (litCount === 0) litCount = getLitLen();
      } else if (op1 <= 0x1F) {
        compBytes = (op1 & 0x0F) + 2;
        const b1 = nextByte(),
          b2 = nextByte();
        compOff = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
        litCount = b1 & 3;
        if (litCount === 0) litCount = getLitLen();
      } else if (op1 === 0x20) {
        let run = 0,
          op;
        while ((op = nextByte()) === 0x00) run += 0xFF;
        compBytes = run + op + 0x21;
        const b1 = nextByte(),
          b2 = nextByte();
        compOff = (b1 >> 2) | (b2 << 6);
        litCount = b1 & 3;
        if (litCount === 0) litCount = getLitLen();
      } else if (op1 <= 0x3F) {
        compBytes = op1 - 0x1E;
        const b1 = nextByte(),
          b2 = nextByte();
        compOff = (b1 >> 2) | (b2 << 6);
        litCount = b1 & 3;
        if (litCount === 0) litCount = getLitLen();
      } else {
        compBytes = ((op1 & 0xF0) >> 4) - 1;
        const op2 = nextByte();
        compOff = (op2 << 2) | ((op1 & 0x0C) >> 2);
        litCount = op1 & 3;
        if (litCount === 0) litCount = getLitLen();
      }
      // Copy duplicated bytes from previous output
      // Note: length can exceed offset (overlapping copy is intentional in LZ77)
      let dupFrom = outPos - compOff - 1;
      // 【追加 0.944】壊れたデータで、写す元が出力の先頭より前を指すとき (Q42-04)。今までどおり 0 で埋めて読み進めるが、読めなかった所として数える
      // (0.943 までは範囲の外を読んだ undefined が黙って 0 になっていた)
      if (dupFrom < 0 && compBytes > 0) ParseWarn.skip("DwgDecompressor.decompress", new FormatError("DWG の圧縮の写す元が展開済みより前を指しています"));   // 【変更 0.1301】0.1282 までは英語
      for (let i = 0; i < compBytes && outPos < cap; i++) { out[outPos++] = dupFrom >= 0 ? out[dupFrom] : 0; dupFrom++; }
      // Copy literal bytes from input
      for (let i = 0; i < litCount && outPos < cap; i++) out[outPos++] = nextByte();
      if (outPos >= cap) break;   // 【追加 0.857】
    }
    return out;
  }
}
