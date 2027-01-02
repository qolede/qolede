// 【凍結】55e928e の src/cad-engine/dwg-helpers.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { AciColorTable, CadArc, CadBlock, CadCircle, CadColor, CadDocument, CadEllipse, CadEntity, CadHatch, CadLine, CadInsert, CadLayer, CadPolyline, CadSolid, CadText, CadViewport, EntityProperties, PaperLayout, Point2D } from '../../../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../../../src/cad-engine/common/post-process';
import type { Bounds2D, SxfRaster } from '../../../../src/cad-engine/common/model';
import type { DwgHandleRef, DwgLayoutInfo } from './dwg-base';
import { DwgBitReader, DwgDecompressor } from './dwg-bits';   // 【追加 0.970】
import { ParseWarn } from '../../../../src/cad-engine/common/model';   // 【追加 0.1212】
import type { DwgMLeader } from './dwg-annot';   // 【追加 0.973】
import { annotRawColor } from '../annot-ts';   // 【追加 0.973】
import { FormatError, UserError } from '../../../../src/common/errors';   // 【追加 0.970】
import { DWG_SECTION_BYTES } from '../../../../src/common/limits';   // 【追加 0.970】
import { DwgHelpers as SrcHelpers } from '../../../../src/cad-engine/dwg/helpers';
import { withKernels } from '../../../../src/common/wasm/kernels';   // 【追加 0.6991】

/** 【追加 0.6991】部品を使うか (試験で切り替える)。last は最後のオブジェクトの表の読みで部品を使ったか ('kernel'・'ts') */
export const dwgKernelTuning = { kernel: true, last: '' };
// =================================================================================================
/** 【追加 0.1212】DWG のヘッダーの変数のうち、描くときに使うもの (読めなかったものは無い) */
export interface DwgHeaderVars {
  ltScale: number; textSize: number; lunits: number;
  attMode?: number; pdMode?: number; pdSize?: number;
  fillMode?: number; psLtScale?: number; splFrame?: number; xclipFrame?: number;   // 【追加 0.13901】塗りを出すか・用紙の線種の尺度・スプラインの枠
  tdCreate?: number; tdUpdate?: number; tdUtc?: boolean;   // 作った日時・更新した日時 (ユリウス日 = 日 + 1 日の割合)。R2000 からは世界時 (DXF の $TDUCREATE)、R13・R14 は作った PC の時刻
  extMin?: number[]; extMax?: number[];
  dimScale?: number; dimAsz?: number; dimTxt?: number; dimGap?: number;
  insUnits?: number; lwDisplay?: boolean;
  tdInDwg?: number;   // 【追加 0.4612】編集時間 (日。DXF の $TDINDWG)
  hyperlinkBase?: string;   // 【追加 0.4612】ハイパーリンクの基準 (R2000 まで。R2004 からは図面のプロパティにある)
}
// DWG の版ごとの読み取りが共有する小道具 (名前・文字コード・色・押し出しの向きの直しなど) の集まり
export class DwgHelpers {
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】DWG形式の既知の仕様として、無名ブロック("*U"等のアスタリスク
  // 始まりの名前)は複数の異なるブロック間で生の名前が重複しうる。
  // readBlockHeaderName()とparseBlocks()の両方で同じロジックを使うことで、
  // CadInsert.blockName()とblocks{}辞書のキーが必ず一致するようにする。
  static uniquifyAnonymousBlockName(rawName: string, handle: bigint) {
    // 【v0.91 修正】*Model_Space / *Paper_Space / *Paper_Space0 … は
    // DWG の予約名で、ファイル内に必ず 1 つずつしか存在しない。これらまで
    // ハンドル接尾辞を付けてしまうと、名前で直接引く箇所
    // (blocks["*Paper_Space"] や bName === "*Paper_Space" の判定)が
    // 一致しなくなる。予約名は一意化の対象から外す。
    // 【補足 0.131】この「予約名は一意化しない」判断は「予約名はファイル内に
    // 1 つずつしか存在しない」という前提に立っているが、これは誤りである。
    // レイアウト (シート) が複数ある DWG では *Paper_Space という
    // BLOCK_HEADER がその数だけ存在しうる (実測: pumping_station に 2 つ)。
    // その結果 blocks{} で後勝ちの上書きが起き、2 枚目以降のシートが消える。
    // 直すには用紙空間まわりの解析全体に手を入れる必要があり、0.131 では
    // 見送った。【0.133 で対応】名前ではなく blocks{} へ入れる直前に
    // キーを一意化する (uniqueBlockKey) 方式にしたので、ここは従来どおり
    // 予約名をそのまま返してよい。
    if (rawName && /^\*(Model_Space|Paper_Space)\d*$/i.test(rawName)) return rawName;
    if (rawName && rawName.startsWith('*')) {
      return rawName + '_h' + handle.toString(16);
    }
    return rawName;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.133】blocks{} へ入れるときのキーを決める。
  //
  // DWG はオブジェクトをハンドルで識別するので、BLOCK_HEADER の名前は
  // 重複してよい。シートが複数ある図面では *Paper_Space という名前の
  // BLOCK_HEADER が複数存在し (実測: pumping_station に 2 つ)、名前を
  // そのままキーにすると後勝ちで上書きされ、2 枚目以降のシートが消えていた。
  //
  // 一意化の対象は用紙空間だけに絞る。ふつうのブロックは CadInsert が
  // 名前で引くので、勝手に別名にすると参照が切れる (用紙空間は INSERT の
  // 対象にならないので、この心配がない)。接尾辞は '#' + 連番。DXF 側の
  // *Paper_Space0 のような数字だけの接尾辞にすると、実在する別の
  // BLOCK_HEADER 名と衝突しうるので使わない。
  static uniqueBlockKey(blocks: Record<string, CadBlock>, name: string) {
    if (!Object.hasOwn(blocks, name)) return name;
    if (!/^\*paper_space/i.test(name)) return name; // 従来どおり上書き
    for (let i = 2; i < 4096; i++) {
      const k = name + '#' + i;
      if (!Object.hasOwn(blocks, k)) return k;
    }
    return name;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.133】BLOCK_CONTROL のハンドル列の末尾にある *PAPER_SPACE を
  // 解析対象の一覧へ足す。
  //
  // ODA の仕様では、BLOCK_CONTROL のハンドル列は entry を numEntries 個
  // 並べたあとに *MODEL_SPACE と *PAPER_SPACE の 2 つが続く。この末尾の 2 つは
  // entry 側には含まれない (実測: pumping_station は BLOCK_HEADER 41 個に対し
  // entry が 39 個)。0.132 まで entry ぶんしか読んでいなかったため、
  // 「現在のレイアウト」の用紙空間ブロックを一度も解析していなかった。
  //
  // *MODEL_SPACE のほうは parseModelSpaceEntities() が別途読むので足さない
  // (足しても parseBlocks() 側の *Model_Space 除外で落ちるだけ)。
  // 念のため entry 側に同じハンドルがあれば二重には足さない。
  static appendPaperSpaceHandle(hdrs: bigint[], psH: bigint) {
    if (!psH) return;
    for (const h of hdrs)
      if (h === psH) return;
    hdrs.push(psH);
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】mathacad Dwg2004Parser.isOverallPageViewport() の移植。
  // AutoCADが用紙空間に自動生成する「概要ページビューポート」(モデル空間の
  // 特定範囲ではなく、用紙全体をそのまま映すだけの特殊な最初のビューポート)を
  // 検出する。このビューポートはmodelCenter/modelHeightがpaperCenter/
  // paperHeightとほぼ一致するという特徴的なパターンを持つ(単位系の違いを
  // 吸収するため、用紙サイズの20%を閾値とする相対判定を使う)。
  static isOverallPageViewport(vp: CadViewport, ratio = 0.2) {
    const dx = Math.abs(vp.modelCenter().x - vp.paperCenter().x);
    const dy = Math.abs(vp.modelCenter().y - vp.paperCenter().y);
    const dh = Math.abs(vp.modelHeight() - vp.paperHeight());
    const threshold = ratio < 0.2 ? Math.max(vp.paperWidth(), vp.paperHeight()) * ratio : Math.max(1.0, Math.max(vp.paperWidth(), vp.paperHeight()) * ratio);
    return dx < threshold && dy < threshold && dh < threshold;
  }
  // -------------------------------------------------------------------------------------------------
  static generateMagicSequence(len: number) {
    const m = new Uint8Array(len);
    let seed = 1;
    for (let i = 0; i < len; i++) {
      seed = Math.imul(seed, 0x343FD) + 0x269EC3 | 0;
      m[i] = (seed >>> 16) & 0xFF;
    }
    return m;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.209】DXF の $DWGCODEPAGE (ANSI_932 のような Windows のコードページ) から文字コードの名前へ
  static dxfCharset(v: string | number | null | undefined) {
    let cp = String(v || '').trim().toUpperCase().replace('ANSI_', '');
    if (cp === 'UTF8' || cp === 'UTF-8') return 'utf-8';
    // 【追加 0.944】DOS932 のような書き方と、名前で書かれたもの (Q42-02)
    const dos = /^DOS(932|936|949|950)$/.exec(cp);
    if (dos) cp = dos[1];
    const named: Record<string, string> = { SJIS: 'shift_jis', SHIFT_JIS: 'shift_jis', 'SHIFT-JIS': 'shift_jis', 'EUC-JP': 'euc-jp', EUCJP: 'euc-jp',
      GBK: 'gbk', GB2312: 'gbk', BIG5: 'big5', 'EUC-KR': 'euc-kr', KSC5601: 'euc-kr', JOHAB: 'euc-kr' };
    if (named[cp]) return named[cp];
    // 【追加 0.971】$DWGCODEPAGE の名前 (DWG のコードページの並びと同じもの): ISO8859-1〜9・MAC-ROMAN・DOS866・ANSI_1361。
    // 0.970 までは windows-1252 として読み、ISO 8859-5 (キリル文字) などが化けた
    const iso = /^ISO[-_]?8859[-_]?([1-9])$/.exec(cp);
    if (iso) return iso[1] === '1' ? 'windows-1252' : 'iso-8859-' + iso[1];
    if (cp === 'MAC-ROMAN' || cp === 'MACINTOSH' || cp === 'MACROMAN') return 'macintosh';
    if (cp === 'DOS866') return 'ibm866';
    if (cp === '1361') return 'euc-kr';
    const win: Record<number, string> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251',
      1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258' };
    if (/^\d+$/.test(cp)) return win[parseInt(cp, 10)] || 'windows-1252';
    return 'windows-1252';
  }
  static getCharset(cp: string | number) {
    // 【変更 0.970】番号の表を足した (ANSI_936・949・950・1253〜1258・874、ISO 8859、DOS の各ページ)。仕様書 3.2.5 は「0x13 の RS が
    // コードページ」とだけ書き、番号の意味は AutoCAD の DWGCODEPAGE の並び (0 未定・1 ASCII・2〜10 ISO 8859-1〜9・11〜21 DOS・
    // 22 DOS932・23 Mac・24 BIG5・25 KSC5601・26 JOHAB・27 DOS866・28〜36 ANSI 1250〜1257・37 ANSI 874・38 ANSI 932・39 ANSI 936・
    // 40 ANSI 949・41 ANSI 950・42 ANSI 1361・43 UTF-16 (ANSI 1200)・44 ANSI 1258)。0.969 までは 9 つだけで、残りは 1252 として読んだ
    // (中国語の簡体字 ANSI_936 の図面の文字が化けた)。43 は R2007 より前の T の文字には使われないので UTF-8 のまま。
    // 11〜21 (DOS 437・850 など) はブラウザーの TextDecoder が読めない (例外になる) ので 1252 として読む
    const m: Record<string, string> = {
      1: 'windows-1252', 2: 'iso-8859-1', 3: 'iso-8859-2', 4: 'iso-8859-3', 5: 'iso-8859-4', 6: 'iso-8859-5', 7: 'iso-8859-6',
      8: 'iso-8859-7', 9: 'iso-8859-8', 10: 'iso-8859-9', 22: 'shift_jis', 23: 'macintosh', 24: 'big5', 25: 'euc-kr',
      26: 'euc-kr', 27: 'ibm866', 28: 'windows-1250', 29: 'windows-1251', 30: 'windows-1252', 31: 'gb2312', 32: 'windows-1253',
      33: 'windows-1254', 34: 'windows-1255', 35: 'windows-1256', 36: 'windows-1257', 37: 'windows-874', 38: 'shift_jis', 39: 'gbk',
      40: 'euc-kr', 41: 'big5', 42: 'euc-kr', 43: 'utf-8', 44: 'windows-1258'
    };
    return m[cp] || 'windows-1252';
  }
  // -------------------------------------------------------------------------------------------------
  static extractString(bytes: Uint8Array) {
    let len = 0;
    while (len < bytes.length && bytes[len] !== 0) len++;
    return new TextDecoder('windows-1252').decode(bytes.subarray(0, len));
  }
  // -------------------------------------------------------------------------------------------------
  static findSentinel(data: Uint8Array, sentinel: Uint8Array) {
    for (let i = 0; i <= data.length - sentinel.length; i++) {
      let match = true;
      for (let j = 0; j < sentinel.length; j++) {
        if (data[i + j] !== sentinel[j]) {
          match = false;
          break;
        }
      }
      if (match) return i;
    }
    return -1;
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.131】ハンドルは BigInt で扱う (readHandle のコメント参照)。
  // base には 0n や既存のハンドル(BigInt)が渡る。数値が混ざると BigInt との
  // 演算で TypeError になるので、ここで受け口を BigInt に揃えておく。
  // 【追加 0.8205】拡張データ (EED) を読む。r は「大きさ BS」の位置。want が真なら中身を DXF の群コード (1000 + 種類) の並びにして返し、
  //   偽なら読み飛ばす (今までと同じ)。中身の並びは ODA 仕様書 (EED): 種類 RC の後、0 は文字 (R2007 からは長さ RS・UTF-16、その前は
  //   長さ RC・コードページ RS・バイト)、2 は括弧 RC、3・5 はハンドル 8 バイト、4 はバイナリ (長さ RC)、10〜13 は 3RD、40〜42 は RD、
  //   70 は RS、71 は RL。MTEXT の段組み (R2013 までは拡張データ ACAD に持つ) を読むのに使う
  static readEed(r: { readBS(): number; readHandle(): DwgHandleRef; readUnsignedByte(): number; skip(n: number): void }, ver: number, want: boolean): { code: number; value: string }[] | null {
    const out: { code: number; value: string }[] | null = want ? [] : null;
    let size = r.readBS();
    while (size > 0) {
      r.readHandle();
      if (!out) r.skip(size * 8);
      else {
        const b = new Uint8Array(size);
        for (let i = 0; i < size; i++) b[i] = r.readUnsignedByte();
        DwgHelpers.decodeEed(b, ver, out);
      }
      size = r.readBS();
    }
    return out;
  }
  static decodeEed(b: Uint8Array, ver: number, out: { code: number; value: string }[]) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let i = 0;
    try {
      while (i < b.length && out.length < 4096) {
        const t = b[i++];
        if (t === 0) {
          if (ver >= 21) {
            const n = dv.getUint16(i, true); i += 2;
            let str = '';
            for (let k = 0; k < n; k++) str += String.fromCharCode(dv.getUint16(i + k * 2, true));
            i += n * 2; out.push({ code: 1000, value: str });
          } else {
            const n = b[i]; i += 3;
            let str = '';
            for (let k = 0; k < n; k++) str += String.fromCharCode(b[i + k]);
            i += n; out.push({ code: 1000, value: str });
          }
        } else if (t === 2) out.push({ code: 1002, value: b[i++] ? '}' : '{' });
        else if (t === 3 || t === 5) {
          let h = '';
          for (let k = 0; k < 8; k++) h += b[i + k].toString(16).padStart(2, '0');
          i += 8; out.push({ code: 1000 + t, value: h.replace(/^0+(?=.)/, '').toUpperCase() });
        } else if (t === 4) { const n = b[i]; i += 1 + n; out.push({ code: 1004, value: '' }); }
        else if (t >= 10 && t <= 13) { for (let k = 0; k < 3; k++) out.push({ code: 1000 + t + k * 10, value: String(dv.getFloat64(i + k * 8, true)) }); i += 24; }
        else if (t >= 40 && t <= 42) { out.push({ code: 1000 + t, value: String(dv.getFloat64(i, true)) }); i += 8; }
        else if (t === 70) { out.push({ code: 1070, value: String(dv.getInt16(i, true)) }); i += 2; }
        else if (t === 71) { out.push({ code: 1071, value: String(dv.getInt32(i, true)) }); i += 4; }
        else break;   // 知らない種類 (壊れた並び) はそこで止める
      }
    } catch { /* 切れた拡張データは読めた所まで */ }
  }
  static resolveHandle(ref: DwgHandleRef, base: bigint | number) {
    const b = (typeof base === 'bigint') ? base : BigInt(base || 0);
    switch (ref.code) {
      case 2:
      case 3:
      case 4:
      case 5:
        return ref.offset;
      case 6:
        return b + 1n;
      case 8:
        return b - 1n;
      case 0xA:
        return b + ref.offset;
      case 0xC:
        return b - ref.offset;
      default:
        return ref.offset;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.90】256 色テーブルは AciColorTable へ移動した(呼び出しごとの再生成をやめた)。
  static dwgColor(index: number) { // mathacad/model/property/AciColorTable.java
    return AciColorTable.hex(index);
  }
  // -------------------------------------------------------------------------------------------------
  static dwgLineWeightToMm(lw: number) {
    const m: Record<number, number> = {
      0: 0,
      1: 0.05,
      2: 0.09,
      3: 0.13,
      4: 0.15,
      5: 0.18,
      6: 0.2,
      7: 0.25,
      8: 0.3,
      9: 0.35,
      10: 0.4,
      11: 0.5,
      12: 0.53,
      13: 0.6,
      14: 0.7,
      15: 0.8,
      16: 0.9,
      17: 1.0,
      18: 1.06,
      19: 1.2,
      20: 1.4,
      21: 1.58,
      22: 2.0,
      23: 2.11
    };
    // 【修正 v0.90】DWG/DXF の線幅コードには 29=ByLayer / 30=ByBlock / 31=既定
    // という特別値があり、未定義(-1)も含めて全て 0.25mm に潰していた。
    // これらは EntityProperties の LW_BY_LAYER(-1) / LW_BY_BLOCK(-2) /
    // LW_DEFAULT(-3) として返し、レイヤーの線幅にフォールバックできるようにする。
    if (lw === 29 || lw === -1) return EntityProperties.LW_BY_LAYER;
    if (lw === 30 || lw === -2) return EntityProperties.LW_BY_BLOCK;
    if (lw === 31 || lw === -3) return EntityProperties.LW_DEFAULT;
    // 【修正 0.580】24〜28 は表に無い。0.579 は 0.25 mm にしていたが、見本では同じ図形の DXF が ByLayer (building.dwg は線の 8 割が 28)
    if (lw < 0 || (lw >= 24 && lw <= 28)) return EntityProperties.LW_BY_LAYER;
    return m[lw] !== undefined ? m[lw] : 0.25;
  }
  // -------------------------------------------------------------------------------------------------
  // 【0.319】ビューポート (CadViewport) も図形と同じ列に入れて返す (用紙空間のブロックの中身。finishDocument で振り分ける)
  static setEntityProps(entity: CadEntity | CadViewport, handle: bigint, layerName: string, colorIndex: number, lineTypeName: string, lineweight: number, rgb: number | null = null, ltScale = 1, transp: number | null = null) {
    const lwMm = this.dwgLineWeightToMm(lineweight);
    // 【v0.90】DWG も ACI 番号のまま保持する (256=ByLayer / 0=ByBlock)
    // 【追加 0.580】実 RGB を持つ図形はその色で描く
    const color = rgb !== null ? new CadColor(CadColor.RGB, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255) : CadColor.byIndex(colorIndex);
    const props = EntityProperties.of(handle.toString(16), layerName, color, lineTypeName, lwMm);
    // 【追加 0.970】図形の線種の尺度 (DXF の 48 と同じく 1 でないときだけ持つ)
    if (Number.isFinite(ltScale) && ltScale > 0 && ltScale !== 1) props.ltScale = ltScale;
    const a = EntityProperties.alphaOf(transp);   // 【追加 0.1182】透明度 (R2004 以降の色の 0x2000)
    if (a !== undefined && a !== 1) props.alpha = a;
    (entity as CadEntity)._props = props;
    return entity as CadEntity;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】押し出しが (0,0,-1) の図形は、その座標系の X が図面の X と逆を向く。鏡に映した部品に多い。
  // 0.579 までは押し出しを読み捨てていて、鏡に映した円・円弧・折れ線・ブロックが反対側に描かれた。斜めの押し出しは今までどおり無視する
  // 【追加 0.953】法線が下向き (0, 0, -1) のだ円弧のパラメーター。だ円の中心と長軸は WCS だが、パラメーターは法線のまわりを反時計回りに
  // 進むので、上から見ると時計回りになる。始まりと終わりを入れ替えて符号を返す。0.952 までは法線を見ず、鏡像にしただ円弧の
  // 「残りの側」を描いた (全周のだ円は同じ。0.952 のレビュー G-9)
  static ellipseParams(sp: number, ep: number, nz: number): [number, number] {
    if (!(nz < 0) || !Number.isFinite(sp) || !Number.isFinite(ep)) return [sp, ep];
    const span = ep - sp, TAU = Math.PI * 2;
    if (Math.abs(Math.abs(span) - TAU) < 1e-9 || Math.abs(span) < 1e-12) return [sp, ep];
    let a = -ep, b = -sp;
    // 【修正 0.1147】とても大きい値 (1e20 など) では TAU を足しても数が変わらず、輪が終わらなかった (LibreDWG 0.15 の GHSA-46mp =
    // 線の様式の角度を 0〜2π に寄せる輪が終わらなかったのと同じ型。DWG・DXF の下向きのだ円弧)。ふつうの値は今までどおり足して寄せ、
    // 大きな値は割った余りで寄せる (幅 ep − sp は変えない)
    if (a < -TAU * 64) {
      const a2 = ((a % TAU) + TAU) % TAU, b2 = a2 + (b - a);
      return Number.isFinite(b2) ? [a2, b2] : [sp, ep];
    }
    while (a < 0) { a += TAU; b += TAU; }
    return [a, b];
  }
  // 押し出しの向きが (0, 0, -1) の図形 (裏から見て描いた図形) を、左右を返して表から見た形にする
  // 【変更 0.8202】DxfReader (0.971) から移した (DWG の傾いた押し出しでも使う)
  static ocsMatrix(nx: number, ny: number, nz: number) {
    let ax: number, ay: number, az: number;
    if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) { ax = nz; ay = 0; az = -nx; }
    else { ax = -ny; ay = nx; az = 0; }
    const la = Math.hypot(ax, ay, az); ax /= la; ay /= la; az /= la;
    let bx = ny * az - nz * ay, by = nz * ax - nx * az;
    const bz = nx * ay - ny * ax, lb = Math.hypot(bx, by, bz); bx /= lb; by /= lb;
    return { a: ax, b: bx, c: ay, d: by };
  }
  // 【追加 0.971】OCS の図形に (a b; c d) と平行移動 (tx, ty) を掛ける。文字・ブロックは向きと尺度を近似で合わせる (せん断は持たない)
  static ocsApply(e: CadEntity, a: number, b: number, c: number, d: number, tx: number, ty: number): CadEntity {
    const tp = (q: Point2D) => new Point2D(a * q.x + b * q.y + tx, c * q.x + d * q.y + ty);
    const det = a * d - b * c;
    const axis = (deg: number) => {
      const t = deg * Math.PI / 180, ux = a * Math.cos(t) + b * Math.sin(t), uy = c * Math.cos(t) + d * Math.sin(t);
      const k = Math.hypot(ux, uy) || 1;
      return { rot: Math.atan2(uy, ux) * 180 / Math.PI, kx: k, ky: det / k };
    };
    const props = e._props;
    if (e instanceof CadArc) {
      const a0 = (e.isCw ? e.ea : e.sa) * Math.PI / 180, a1 = (e.isCw ? e.sa : e.ea) * Math.PI / 180;
      const q = DocumentPostProcessor.linearEllipse(e.r, 0, 0, e.r, a0, a1 > a0 ? a1 : a1 + 2 * Math.PI, a, b, c, d);
      return new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, props);
    }
    if (e instanceof CadCircle) {
      const q = DocumentPostProcessor.linearEllipse(e.r, 0, 0, e.r, 0, 2 * Math.PI, a, b, c, d);
      return new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, props);
    }
    if (e instanceof CadPolyline) {
      const pts = e.verticesArr.some(v => v.bulge) ? DocumentPostProcessor.bulgePoints(e.verticesArr, e.closedFlag) : e.verticesArr.map(v => v.point);
      const out = new CadPolyline(pts.map(q => new CadPolyline.Vertex(tp(q), 0)), e.closedFlag, props);
      if (e.segDash && !e.verticesArr.some(v => v.bulge)) out.segDash = true;   // 【追加 0.2841】ふくらみを点に分けたときは写さない
      return out;
    }
    if (e instanceof CadSolid) { e.p1 = tp(e.p1); e.p2 = tp(e.p2); e.p3 = tp(e.p3); e.p4 = tp(e.p4); return e; }
    if (e instanceof CadInsert) {
      const r = axis(e.rot || 0);
      e.pos = tp(e.pos); e.rot = r.rot; e.sx = e.sx * r.kx; e.sy = e.sy * r.ky;
      return e;
    }
    if (e instanceof CadText) {
      const r = axis(e.rot || 0);
      e.pos = tp(e.pos);
      if (e.alignPt) e.alignPt = tp(e.alignPt);
      e.rot = r.rot;
      const ky = Math.abs(r.ky);
      if (ky > 1e-9) { e.h = e.h * ky; e.wf = (e.wf || 1) * r.kx / ky; }
      if (det < 0) e.mirror = ((e.mirror || 0) ^ 4) || undefined;
      return e;
    }
    if (e instanceof CadHatch) { e.boundariesArr = e.boundariesArr.map(l => l.map(tp)); DwgHelpers.hatchPatLinear(e, a, b, c, d, tp); return e; }   // 【変更 0.977】模様の線も
    if (e instanceof CadLine) { e.startPt = tp(e.startPt); e.endPt = tp(e.endPt); return e; }
    return e;
  }
  // 【追加 0.8202】DWG の図形の押し出し (OCS) を WCS の XY に写す。上向きはそのまま、真下向きは今までの flipOcs (左右の裏返し)、
  //   傾いたものは任意軸のアルゴリズムの行列を掛ける (DXF の flipByCodes と同じ。円・円弧は楕円になる)。elev は OCS の Z (高さ)。
  //   0.8201 までは DWG では真下向きしか見ず、UCS を X 軸のまわりに回して描いた文字・円・ブロック (omd-test-drawings の normals・textplace)
  //   が傾けずに出た。戻り値を使う (円・円弧・折れ線は新しい図形になる)
  static applyOcs(e: CadEntity, ex: number[] | null | undefined, elev = 0): CadEntity {
    if (!ex || ex.length < 3) return e;
    const len = Math.hypot(ex[0], ex[1], ex[2]);
    if (!(len > 0) || !Number.isFinite(len)) return e;
    const nx = ex[0] / len, ny = ex[1] / len, nz = ex[2] / len;
    if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9) { if (nz < 0) DwgHelpers.flipOcs(e, [0, 0, -1]); return e; }
    const m = DwgHelpers.ocsMatrix(nx, ny, nz), z = Number.isFinite(elev) ? elev : 0;
    return DwgHelpers.ocsApply(e, m.a, m.b, m.c, m.d, z * nx, z * ny);
  }
  static flipOcs(e: CadEntity, ex: number[] | null | undefined) {
    if (!ex || !(ex[2] < 0) || Math.abs(ex[0]) > 1e-6 || Math.abs(ex[1]) > 1e-6) return;
    const fx = (p: Point2D) => new Point2D(-p.x, p.y);
    if (e instanceof CadArc) {
      const sa = e.sa, ea = e.ea;
      e.centerPt = fx(e.centerPt); e.sa = 180 - ea; e.ea = 180 - sa;
    } else if (e instanceof CadCircle) e.centerPt = fx(e.centerPt);
    else if (e instanceof CadPolyline) e.verticesArr = e.verticesArr.map(v => new CadPolyline.Vertex(fx(v.point), -v.bulge));
    else if (e instanceof CadSolid) { e.p1 = fx(e.p1); e.p2 = fx(e.p2); e.p3 = fx(e.p3); e.p4 = fx(e.p4); }
    else if (e instanceof CadInsert) { e.pos = fx(e.pos); e.sx = -e.sx; e.rot = -e.rot; }
    else if (e instanceof CadText) { DwgHelpers.flipText(e); }
    else if (e instanceof CadHatch) { e.boundariesArr = e.boundariesArr.map(l => l.map(fx)); DwgHelpers.hatchPatLinear(e, -1, 0, 0, 1, fx); }
  }
  /** 【追加 0.977】ハッチングの模様の線の組 (向き・基準点・ずれ・破線) と角度に、線形の変換 (a b; c d) と点の変換 tp を掛ける。
   * 0.976 までは押し出しが負・斜めのハッチングで輪だけを直し、模様の向きは OCS のままだった (鏡像の図面の斜線が逆向き) */
  static hatchPatLinear(e: CadHatch, a: number, b: number, c: number, d: number, tp: (q: Point2D) => Point2D) {
    const dirDeg = (deg: number) => { const r = deg * Math.PI / 180; return Math.atan2(c * Math.cos(r) + d * Math.sin(r), a * Math.cos(r) + b * Math.sin(r)) * 180 / Math.PI; };
    if (Number.isFinite(e.ang)) e.ang = dirDeg(e.ang);
    if (e.grad) e.grad = { ...e.grad, ang: dirDeg(e.grad.ang) };   // 【追加 0.4164】グラデーションの向き
    if (e.patLines) e.patLines = e.patLines.map(l => {
      const r = l.a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r);
      const Ux = a * ux + b * uy, Uy = c * ux + d * uy, k = Math.hypot(Ux, Uy) || 1;
      const q = tp(new Point2D(l.x, l.y));
      return { a: Math.atan2(Uy, Ux) * 180 / Math.PI, x: q.x, y: q.y, dx: a * l.dx + b * l.dy, dy: c * l.dx + d * l.dy, dash: e.patPaper ? l.dash : l.dash.map(v => v * k) };
    });
  }
  static flipText(e: CadText) {
    const a: any = e;
    if (a.pos) a.pos = new Point2D(-a.pos.x, a.pos.y);
    // 【修正 0.857】位置合わせ点の欄は alignPt。0.802 までは無い欄 align を見ていたので、押し出しが負の文字 (鏡像の図面・裏返したブロック) で
    // 中央・右寄せなどの文字だけ位置が反転されず、反対側に出た (0.802 のレビューの C5)
    if (a.alignPt) a.alignPt = new Point2D(-a.alignPt.x, a.alignPt.y);
    if (typeof a.rot === 'number') a.rot = 180 - a.rot;
    // 【追加 0.952】180 度から引いただけでは上下が逆になる (字が逆さで、基準線の下に出た)。上下の鏡像を足して、左右の鏡像にする
    a.mirror = ((a.mirror || 0) ^ 4) || undefined;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】3DFACE の見える辺を折れ線にする。inv は隠す辺のビット (1 = 1 本目の辺)
  static faceEdges(p: number[][], inv: number, props: EntityProperties) {
    const pts = p.map(q => new Point2D(q[0], q[1]));
    const same = pts[2].x === pts[3].x && pts[2].y === pts[3].y;
    const list = same ? pts.slice(0, 3) : pts;
    const V = CadPolyline.Vertex;
    if (!(inv & 15)) return [new CadPolyline(list.map(q => new V(q, 0)), true, props)];
    const out: CadPolyline[] = [];
    for (let i = 0; i < list.length; i++) {
      if (inv & (1 << i)) continue;
      out.push(new CadPolyline([new V(list[i], 0), new V(list[(i + 1) % list.length], 0)], false, props));
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】外部の画像 (IMAGE) は図面の中に本体が無いので、枠とファイル名を描く
  static imageOutline(ins: number[], u: number[], v: number[], size: number[], name: string, props: EntityProperties): CadEntity[] {
    const P = (a: number, b: number) => new Point2D(ins[0] + u[0] * a + v[0] * b, ins[1] + u[1] * a + v[1] * b);
    const w = size[0], h = size[1], V = CadPolyline.Vertex;
    const out: CadEntity[] = [new CadPolyline([new V(P(0, 0), 0), new V(P(w, 0), 0), new V(P(w, h), 0), new V(P(0, h), 0)], true, props)];
    const base = name ? String(name).split(/[\\/]/).pop() : '';
    if (base) {
      const ch = Math.hypot(v[0], v[1]) * h * 0.04;
      if (ch > 0) out.push(new CadText(P(w * 0.02, h * 0.04), ch, '[画像] ' + base, Math.atan2(u[1], u[0]) * 180 / Math.PI, 1, "", 0, 0, P(w * 0.02, h * 0.04), props));
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.4162】外部の画像 (IMAGE) を、SXF・JWW のラスタと同じ経路 (app の formats/cad/sxf-raster) で描けるようにする。
   *  枠 (左下・左上・右上・右下) と名札に rasterIdx を付け、rasters に足す。描けたら枠と名札は描かれず画像になり、見つからない・読めない
   *  ときは今までどおり枠と名前 (imageOutline) が残る。clipPx は切り抜きの輪 (画素の座標、DXF の 14・24。画素 (0,0) の中心が原点、y は下向き)。
   *  四角の切り抜きは画像のその部分を枠に描く (JWW のトリミングと同じ crop)。四角でない切り抜き・画像を隠す印 (show = false) は枠だけ。
   *  ファイルは図面と同じフォルダー (ZIP の中も) から名前で探す。相対の道 (.\img\a.jpg) は図面のフォルダーからの下のフォルダーも見る (dir)。
   *  0.4161 までは枠とファイル名だけだった */
  static imageEntities(ins: number[], u: number[], v: number[], size: number[], name: string, clipPx: number[][] | null, show: boolean, props: EntityProperties, rasters: SxfRaster[] | null): CadEntity[] {
    const out = DwgHelpers.imageOutline(ins, u, v, size, name, props);
    const w = size[0], h = size[1];
    if (!rasters || !show || !name || !(w > 0) || !(h > 0)) return out;
    // 四角の切り抜き → 画素の範囲 (0..w・0..h、y は上から)
    let L = 0, T = 0, R = w, B = h;
    if (clipPx && clipPx.length >= 2) {
      // 【修正 0.4581】四角になるのは 2 点か 4 点だけ。0.4580 までは点の数を見ずに Math.min(...並び) に広げたので、点が十数万の切り抜き
      //   (壊れた図面) では呼び出しの上限の RangeError で画像の図形ごと落ち、枠も描かなかった
      if (clipPx.length !== 2 && clipPx.length !== 4) return out;
      const xs = clipPx.map(q => q[0] + 0.5), ys = clipPx.map(q => q[1] + 0.5);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const rect = clipPx.length === 2 || (clipPx.length === 4 && xs.every(x => Math.abs(x - minX) < 1e-6 || Math.abs(x - maxX) < 1e-6) && ys.every(y => Math.abs(y - minY) < 1e-6 || Math.abs(y - maxY) < 1e-6));
      if (!rect) return out;
      L = Math.max(0, minX); R = Math.min(w, maxX); T = Math.max(0, minY); B = Math.min(h, maxY);
      if (!(R > L) || !(B > T)) return out;
    }
    // 画像の画素の位置 (px, py。y は上から) を図面の点にする (挿入点と、1 画素の横・縦の向き u・v から)
    const P = (px: number, py: number) => new Point2D(ins[0] + u[0] * px + v[0] * (h - py), ins[1] + u[1] * px + v[1] * (h - py));
    const pr = EntityProperties.of(props.handle, props.layerName, props.color, props.lineTypeName, props.lineWeightMm);
    pr.rasterIdx = rasters.length;
    const V = CadPolyline.Vertex;
    const frame = new CadPolyline([new V(P(L, B), 0), new V(P(L, T), 0), new V(P(R, T), 0), new V(P(R, B), 0)], true, pr);
    const raw = name.replaceAll('\\', '/');
    const file = raw.split('/').pop() || null;
    // 相対の道なら、図面のフォルダーから下のフォルダー (「./」「../」は除き、上へは辿らない)
    const rel = !/^([a-zA-Z]:|\/)/.test(raw) && raw.includes('/') ? raw.split('/').slice(0, -1).filter(x => x && x !== '.').join('/') : '';
    const r: SxfRaster = { figId: '', name, file };
    if (rel && !rel.split('/').includes('..')) r.dir = rel + '/';
    if (L > 0 || T > 0 || R < w || B < h) r.crop = { left: L / w, bottom: (h - B) / w, width: (R - L) / w, aspect: (B - T) / (R - L) };
    rasters.push(r);
    // 枠の代わりに描けるよう、外の枠も名札も同じ番号にする (描けたら描かない)
    const lab = out.slice(1).map(e => { const q = e.properties(); const c = EntityProperties.of(q.handle, q.layerName, q.color, q.lineTypeName, q.lineWeightMm); c.rasterIdx = pr.rasterIdx; e._props = c; return e; });
    return [frame, ...lab];
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】3D メッシュを面や格子の輪郭に展開する (0.106 で DxfReader に足したものをここへ移し、DWG も使う)。
  // メッシュでなければ null を返す。
  //   polyFlags bit 6 (64) … ポリフェイスメッシュ
  //   polyFlags bit 4 (16) … M×N の多角形メッシュ (71=M, 72=N)
  static buildMeshEntities(vrecs: { x: number; y: number; b: number; flags: number; idx: number[] }[], polyFlags: number, polyM: number, polyN: number, props: EntityProperties) {
    if (!vrecs || vrecs.length === 0) return null;
    const isPolyface = (polyFlags & 64) !== 0;
    const isMesh = (polyFlags & 16) !== 0;
    if (!isPolyface && !isMesh) return null;
    const out = [];
    if (isPolyface) {
      // 座標を持つ頂点(70 に 64 のビット)と、面の定義(64 が無い)を分ける
      const pts = [];
      const faces = [];
      for (const v of vrecs) {
        if ((v.flags & 64) !== 0) pts.push(new Point2D(v.x, v.y));
        else if ((v.flags & 128) !== 0 && v.idx.length) faces.push(v.idx);
      }
      if (pts.length === 0) return null;
      if (faces.length === 0) {
        // 面の定義が無ければ頂点だけの折れ線として扱う
        return null;
      }
      for (const f of faces) {
        // 【変更 0.971】負の番号は「その頂点から始まる辺は見えない」、0 は面の頂点の終わり (R12 の仕様書の VERTEX、2012 の POLYLINE の
        // ポリフェイスメッシュ)。0.970 までは番号の符号を見ずに全部の辺を引き、三角に分けた面の分け目の線まで出た
        const vs: { p: Point2D; vis: boolean }[] = [];
        for (const raw of f) {
          if (!raw) break;
          const i = Math.abs(raw);
          if (i >= 1 && i <= pts.length) vs.push({ p: pts[i - 1], vis: raw > 0 });
        }
        const loop = [];
        for (const v of vs) {
          const last = loop.length ? loop[loop.length - 1].point : null;
          if (!last || last.x !== v.p.x || last.y !== v.p.y) loop.push(new CadPolyline.Vertex(v.p, 0));
        }
        if (loop.length < 2) continue;
        if (vs.every(v => v.vis) || vs.length < 2) { out.push(new CadPolyline(loop, loop.length >= 3, props)); continue; }
        const n = vs.length, edges = n >= 3 ? n : 1;
        for (let k = 0; k < edges; k++) {
          const a = vs[k], b = vs[(k + 1) % n];
          if (!a.vis || (a.p.x === b.p.x && a.p.y === b.p.y)) continue;
          out.push(new CadPolyline([new CadPolyline.Vertex(a.p, 0), new CadPolyline.Vertex(b.p, 0)], false, props));
        }
      }
      return out.length ? out : null;
    }
    // M×N の多角形メッシュ。行と列の線を引く。
    const m = polyM,
      n = polyN;
    const pts = vrecs.filter(v => (v.flags & 128) === 0 || (v.flags & 64) !== 0)
      .map(v => new Point2D(v.x, v.y));
    if (m < 2 || n < 2 || pts.length < m * n) return null;
    // 【変更 0.971】70 の 1 は M の向きに閉じる、32 は N の向きに閉じる (仕様書の POLYLINE の 70)。0.970 までは閉じる辺を引かなかった
    const closedM = (polyFlags & 1) !== 0, closedN = (polyFlags & 32) !== 0;
    for (let i = 0; i < m; i++) {
      const row = [];
      for (let j = 0; j < n; j++) row.push(new CadPolyline.Vertex(pts[i * n + j], 0));
      if (row.length >= 2) out.push(new CadPolyline(row, closedN, props));
    }
    for (let j = 0; j < n; j++) {
      const col = [];
      for (let i = 0; i < m; i++) col.push(new CadPolyline.Vertex(pts[i * n + j], 0));
      if (col.length >= 2) out.push(new CadPolyline(col, closedM, props));
    }
    return out.length ? out : null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1149】R2004 形式 (R2004・R2010 以降) のページの表 (仕様書 4.4)。(ページの番号 RL・大きさ RL) を並べ、番号が負 (空き) なら
  // 16 バイト続く。ページの位置は 0x100 から大きさを足していく。0.1148 までは大きさが負・0 でも足し、位置が負になったページを
  // subarray が「ファイルの終わりから数えた位置」として読んで、黙って別の所を展開した (LibreDWG 0.15 の GHSA-c8cq = 確かめていない
  // ページの表の位置で範囲の外を読んだのと同じ型)。大きさが 0 以下、またはファイルの終わりを越えたところで表を打ち切る
  // (ページの数もファイルの大きさまでになる)
  static readPageMap(mapData: Uint8Array, fileLength: number): { id: number; addr: number; size: number }[] {
    const mapBuf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
    const pages: { id: number; addr: number; size: number }[] = [];
    let addr = 0x100, pos = 0;
    while (pos + 8 <= mapData.length) {
      const pageNum = mapBuf.getInt32(pos, true), secSize = mapBuf.getInt32(pos + 4, true);
      pos += 8;
      if (pageNum <= 0 && pos + 16 <= mapData.length) pos += 16;
      if (!(secSize > 0) || addr >= fileLength) break;
      pages.push({ id: pageNum, addr, size: secSize });
      addr += secSize;
    }
    return pages;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.1145】オブジェクトの頭の大きさ (MS、仕様書 2.6・20.1)。15 ビットずつの語を、上の 0x8000 が立っている間つなぐ。
  // オブジェクトの大きさは 32 ビットに収まるので、語は 3 つまで (45 ビット)。3 つ目にまで 0x8000 が立っていれば壊れている。
  // 0.1144 までは R2004 以降で語の数を見ず、0xFF が並ぶ所を指すハンドルごとに区画の終わりまで読み進んだ。すべてのハンドルを開く
  // scanObjectTypes では「ハンドルの数 × 区画の大きさ」になり、小さな細工で何十分も止まった (LibreDWG 0.15 の GHSA-w5cw・qr3r と同じ
  // 「2 乗に重くなる」型)。値は掛け算で積む (3 語目の << 30 は 32 ビットの符号に食い込む)。返すのは [大きさ, 中身の始まりの位置]
  static objectSize(u: Uint8Array, pos: number): [number, number] {
    let size = 0, mul = 1;
    for (let k = 0; ; k++) {
      if (k >= 3) throw new FormatError('DWG のオブジェクトの大きさの記録が正しくありません');
      if (!(pos >= 0 && pos + 2 <= u.length)) throw new FormatError('DWG のオブジェクトの位置がオブジェクトの区画の外です');
      const w = u[pos] | (u[pos + 1] << 8);
      pos += 2;
      size += (w & 0x7FFF) * mul;
      mul *= 0x8000;
      if (!(w & 0x8000)) return [size, pos];
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.580】文字列のストリームの範囲を、データの終わりの印から出す (AcDb:Classes で使う。オブジェクトと同じ決まり)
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
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.970】パスワードで保護 (暗号化) された DWG を開けないことを知らせる文。仕様書 4.1 の Security flags (0x18) の 1 と、
  // 区画の表 (4.5・5) の Encrypted = 1。0.969 までは見ずに暗号のまま展開し、壊れた図面か「図形がありません」になった
  static encryptedError() {
    return new UserError("この DWG はパスワードで保護 (暗号化) されているため開けません。作成したソフトでパスワードを外して保存し直してからご覧ください。");
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.970】R2004 形式 (AC1018・AC1024 以降) の区画の表 (仕様書 4.5) から、names の区画を組み立てる。
  // 0.969 までは R2004・R2010 の読み取りが同じ処理を別々に持ち、ページを並んだ順につないでいた。仕様書では
  //   ・中身が 0 だけのページはファイルに書かれない。ページの「始まりの位置」(8 バイト) が前のページの終わりより後ろなら、その間は 0
  //   ・区画の大きさ (先頭の 8 バイト) が論理の大きさで、最後のページの後ろの詰め物は中身ではない
  //   ・Encrypted = 1 の区画はパスワードで暗号化されている
  // と決まっている。0 のページを飛ばしたファイルでは、そこから後ろのオブジェクトの位置がずれて図形が落ちていた
  static readR2004DataSections(data: Uint8Array, mapData: Uint8Array, pageById: (id: number) => { addr: number } | undefined, names: string[]) {
    const buf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
    const out = new Map<string, Uint8Array<ArrayBuffer>>();
    const numDesc = buf.getInt32(0, true);
    let pos = 20;
    for (let i = 0; i < numDesc && pos + 96 <= mapData.length; i++) {
      const secSize = Number(buf.getBigUint64(pos, true));
      const pageCount = buf.getInt32(pos + 8, true);
      const maxDecSize = buf.getInt32(pos + 12, true);
      const comp = buf.getInt32(pos + 20, true);
      const encrypted = buf.getInt32(pos + 28, true);
      const name = DwgHelpers.extractString(mapData.subarray(pos + 32, pos + 96));
      pos += 96;
      if (!(pageCount >= 0) || pos + pageCount * 16 > mapData.length) throw new FormatError("DWG の区画の表が正しくありません");
      if (!names.includes(name)) { pos += pageCount * 16; continue; }
      if (encrypted === 1) throw DwgHelpers.encryptedError();
      const pages: { data: Uint8Array; start: number }[] = [];
      // 【修正 0.948】同じページを何度も並べた区画は 1 度だけ読む (0802 のレビューの C8 の (b) の残り)
      const usedPages = new Set<number>();
      let total = 0;
      for (let p = 0; p < pageCount; p++) {
        const pId = buf.getInt32(pos, true), dSize = buf.getInt32(pos + 4, true), start = Number(buf.getBigUint64(pos + 8, true));
        pos += 16;
        const page = pageById(pId);
        if (!page) throw new FormatError("DWG のデータのページが見つかりません");   // 【変更 0.1301】0.1282 までは英語
        if (usedPages.has(pId)) continue;   // 二度目は読まない
        usedPages.add(pId);
        const cData = data.subarray(page.addr + 32, page.addr + 32 + Math.max(0, dSize));
        let dData: Uint8Array;
        try { dData = comp === 2 ? DwgDecompressor.decompress(cData, maxDecSize) : cData; } catch (e) {
          // 【追加 0.9591】図形の入った区画 (AcDbObjects) の 1 ページが壊れていて展開できないときは、そのページを 0 にして続ける
          //   (そのページの図形だけが抜ける。オブジェクトの読みは 1 つずつ確かめて読めないものを飛ばす)。0.9581 までは 1 ページの壊れで全体が開けなかった
          if (!(e instanceof FormatError) || name !== 'AcDb:AcDbObjects' || !(maxDecSize > 0 && maxDecSize <= 0x100000)) throw e;
          ParseWarn.skip('DWG の図形の区画のページ (' + start + ' バイト目から)', e);
          dData = new Uint8Array(maxDecSize);
        }
        total += dData.length;
        if (total > DWG_SECTION_BYTES) throw new FormatError("DWG の区画が大きすぎます");   // 【変更 0.1301】0.1282 までは英語
        pages.push({ data: dData, start });
      }
      out.set(name, DwgHelpers.assemblePages(pages, secSize));
    }
    return out;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.970】ページを「始まりの位置」に置いて 1 つの区画にする (R2004 形式の 4.5、R2007 の 5 の区画の表)。間の書かれていない所は 0。
  // 区画の大きさ (size) が分かれば、それより後ろ (最後のページの詰め物) は切る。位置の記録がおかしい (前のページと重なる・大きすぎる) ときは、
  // 0.969 までと同じく並んだ順につなぐ
  static assemblePages(pages: { data: Uint8Array; start: number }[], size: number): Uint8Array<ArrayBuffer> {
    let ok = pages.length > 0, end = 0, prev = 0;
    for (const p of pages) {
      if (!(Number.isSafeInteger(p.start) && p.start >= prev)) { ok = false; break; }
      prev = p.start + p.data.length;
      end = Math.max(end, prev);
    }
    if (ok && end > DWG_SECTION_BYTES) ok = false;
    // 【追加 0.977】書かれていない (0 だけの) 所が、書かれた中身に比べて多すぎるときは位置の記録を信じない。
    // 16 バイトのページ 1 つに 250 MB 先の位置を書いた小さなファイルで、区画ごとに 256 MB の 0 を確保していた
    let tot0 = 0;
    for (const p of pages) tot0 += p.data.length;
    if (ok && end - tot0 > Math.max(tot0 * 15, 1 << 20)) ok = false;
    if (!ok) {
      let tot = 0;
      for (const p of pages) tot += p.data.length;
      const cat = new Uint8Array(tot);
      let c = 0;
      for (const p of pages) { cat.set(p.data, c); c += p.data.length; }
      return cat;
    }
    const len = Number.isSafeInteger(size) && size > 0 ? Math.min(size, end) : end;
    const outBuf = new Uint8Array(len);
    for (const p of pages) if (p.start < len) outBuf.set(p.data.subarray(0, len - p.start), p.start);
    return outBuf;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.970】ヘッダーの変数 (仕様書 9 章、AcDb:Header・R2000 までは区画 0) のうち、線種の尺度 ($LTSCALE) までを読む。
  // 0.969 までは区画を見つけるだけで中身を読まず、全体の線種の尺度を 1 として描いた (DXF は 0.952 から $LTSCALE を掛けている)。
  // 並び: (R2013 から BLL) BD×4 (最初は 412148564080.0・続く 3 つは 1.0)、TV×4 (R2007 からは文字の流れにあり本体には無い)、BL×2、
  // (R13・R14 BS)、(R2004 より前 H)、B の並び (版で増減)、BS の並び、(R2004 から BL×3)、BS×19、BD LTSCALE、BD TEXTSIZE。
  // 始まりは見張りの 16 バイトの後の RL (大きさ)。R2010・R2013 の保守版 4 以上と R2018 からはもう 1 つ RL がある。
  // R2007 からは本体の長さ (ビット) の RL が続く (仕様書は R2007 だけと書くが、見本では R2010〜R2018 にもある)。BLL の長さは
  // 3 ビット (仕様書は 3B と書くが、見本では 3 ビット)。仕様書の書き方も残して組み合わせを順に試し、先頭の決まった値
  // (412148564080.0 と 1.0) が読めたものを採る。読めなければ null (線種の尺度は 1 のまま)
  static readHeaderVars(data: Uint8Array | null, ver: number, maint: number, decoder: TextDecoder | null): DwgHeaderVars | null {
    if (!data) return null;
    const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
    const sPos = DwgHelpers.findSentinel(data, sentinel);
    if (sPos < 0) return null;
    const base = sPos + 16 + 4 + (((ver === 24 || ver === 27) && maint > 3) || ver >= 32 ? 4 : 0);
    const tries: [boolean, number][] = [];
    for (const bitSize of ver >= 21 ? [true, false] : [false]) for (const bll of ver >= 27 ? [1, 0] : [0]) tries.push([bitSize, bll]);
    for (const [bitSize, bll] of tries) {
      try {
        const start = base + (bitSize ? 4 : 0);
        if (start >= data.length) continue;
        const r = new DwgBitReader(data, start * 8, data.length * 8);
        if (decoder) r.setDecoder(decoder);
        if (ver >= 27) {
          const n = bll === 0 ? r.read3B() : r.readBits(3);
          for (let i = 0; i < n; i++) r.readUnsignedByte();
        }
        const d0 = r.readBD(), d1 = r.readBD(), d2 = r.readBD(), d3 = r.readBD();
        if (Math.abs(d0 - 412148564080.0) > 1 || d1 !== 1 || d2 !== 1 || d3 !== 1) continue;
        if (ver < 21) for (let i = 0; i < 4; i++) r.readText();
        r.readBL(); r.readBL();
        if (ver <= 14) r.readBS();
        if (ver < 18) r.readHandle();
        let nb = 2 + 7 + 4 + 2 + 3 + 2;   // DIMASO・DIMSHO / PLINEGEN〜LIMCHECK / USRTIMER〜SPLFRAME / MIRRTEXT・WORLDVIEW / TILEMODE〜VISRETAIN / DISPSILH・PELLIPSE
        if (ver <= 14) nb += 1 + 1 + 2 + 1 + 1;   // DIMSAV・BLIPMODE・ATTREQ と ATTDIA・WIREFRAME・DELOBJ
        if (ver >= 18) nb += 1;
        const fill = ver <= 14 ? 6 : 5, spl = fill + 4 + (ver <= 14 ? 1 : 0) + (ver >= 18 ? 1 : 0) + 3, flags = [0, 0, 0];   // 【変更 0.13901】
        for (let i = 0; i < nb; i++) { const b = r.readBit() ? 1 : 0; if (i === fill) flags[0] = b; else if (i === fill + 2) flags[1] = b; else if (i === spl) flags[2] = b; }
        r.readBS();   // PROXYGRAPHICS
        if (ver <= 14) r.readBS();   // DRAGMODE
        r.readBS();   // TREEDEPTH
        const lunits = r.readBS();
        r.readBS(); r.readBS(); r.readBS();   // LUPREC・AUNITS・AUPREC
        if (ver <= 14) r.readBS();   // OSMODE
        const attMode = r.readBS();   // ATTMODE (【変更 0.1212】0.1211 までは読み捨てた)
        if (ver <= 14) r.readBS();   // COORDS
        const pdMode = r.readBS();   // PDMODE
        if (ver <= 14) r.readBS();   // PICKSTYLE
        if (ver >= 18) { r.readBL(); r.readBL(); r.readBL(); }
        for (let i = 0; i < 19; i++) r.readBS();   // USERI1〜5・SPLINESEGS〜TEXTQLTY
        const ltScale = r.readBD(), textSize = r.readBD();
        if (!(lunits >= 1 && lunits <= 6) || !(Number.isFinite(ltScale) && ltScale > 0) || !(Number.isFinite(textSize) && textSize >= 0)) continue;
        const out: DwgHeaderVars = { ltScale, textSize, lunits, attMode, pdMode, fillMode: flags[0], psLtScale: flags[1], splFrame: flags[2] };
        // 【追加 0.1212】LTSCALE より後ろも読む (読めた所まで使う)
        try { DwgHelpers._readHeaderRest(r, ver, out); } catch (e) { ParseWarn.skip('DwgHelpers.readHeaderVars', e); }
        return out;
      } catch {
        continue;
      }
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  /** 【追加 0.1212】ヘッダーの変数を DXF と同じ名前の表にする ($ACADVER は入れない。線の太さの表示 ($LWDISPLAY) は【変更 0.2844】描く側が DWG でも従う) */
  static headerRecord(hv: DwgHeaderVars | null | undefined): Record<string, string> {
    const h: Record<string, string> = {};
    if (!hv) return h;
    // 数として使える値だけを見出しの変数 (k) に入れる
    const put = (k: string, v: number | undefined) => { if (v !== undefined && Number.isFinite(v)) h[k] = String(v); };
    put('$LTSCALE', hv.ltScale); put('$TEXTSIZE', hv.textSize); put('$LUNITS', hv.lunits);
    put('$ATTMODE', hv.attMode); put('$PDMODE', hv.pdMode); put('$PDSIZE', hv.pdSize);
    put('$DIMSCALE', hv.dimScale); put('$DIMASZ', hv.dimAsz); put('$DIMTXT', hv.dimTxt); put('$DIMGAP', hv.dimGap);
    put('$INSUNITS', hv.insUnits);
    put('$FILLMODE', hv.fillMode); put('$PSLTSCALE', hv.psLtScale); put('$SPLFRAME', hv.splFrame); put('$XCLIPFRAME', hv.xclipFrame);
    put(hv.tdUtc ? '$TDUCREATE' : '$TDCREATE', hv.tdCreate); put(hv.tdUtc ? '$TDUUPDATE' : '$TDUPDATE', hv.tdUpdate);
    if (hv.lwDisplay !== undefined) h['$LWDISPLAY'] = hv.lwDisplay ? '1' : '0';
    put('$TDINDWG', hv.tdInDwg);   // 【追加 0.4612】
    if (hv.hyperlinkBase) h['$HYPERLINKBASE'] = hv.hyperlinkBase;
    return h;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.1212】ヘッダーの LTSCALE・TEXTSIZE より後ろ。並びは LibreDWG (GPLv3 以降、Copyright (C) Free Software Foundation, Inc.) の
   * header_variables.spec と照らした。R2007 からはハンドルと文字が別の流れにあるので、本体からは読まない (日付の HANDSEED だけは本体にある)。
   * 読んだ値は out に足す。途中で読めなくなったら、そこまでの値を使う (例外は呼ぶ側で受ける)
   */
  static _readHeaderRest(r: DwgBitReader, ver: number, out: DwgHeaderVars) {
    const H = () => { if (ver < 21) r.readHandle(); };
    const TV = () => { if (ver < 21) r.readText(); };
    const CMC = () => {   // R2004 から: 番号 BS・値 BL・印 RC (1 = 名前、2 = 色見本の名前。R2007 からは文字の流れ)
      r.readBS();
      if (ver < 18) return;
      r.readBL();
      const f = r.readUnsignedByte();
      if (ver < 21) { if (f & 1) r.readText(); if (f & 2) r.readText(); }
    };
    // BDn は実数を n 個読み飛ばす。P3 は 3 次元の点。fin は有限の数か
    const BDn = (n: number) => { for (let i = 0; i < n; i++) r.readBD(); };
    const P3 = () => r.read3BD();
    const fin = (x: number) => Number.isFinite(x);
    for (let i = 0; i < 5; i++) r.readBD();   // TRACEWID・SKETCHINC・FILLETRAD・THICKNESS・ANGBASE
    const pdSize = r.readBD();
    if (fin(pdSize)) out.pdSize = pdSize;
    BDn(13);   // PLINEWID・USERR1〜5・CHAMFERA〜D・FACETRES・CMLSCALE・CELTSCALE
    TV();      // MENU (R2007 からは文字の流れ)
    // 日時 (ユリウス日と、その日のミリ秒) を日の数にする。あり得ない値は null
    const time = () => { const d = r.readBL(), ms = r.readBL(); return d > 0 && d < 1e7 && ms >= 0 && ms < 864e5 ? d + ms / 864e5 : null; };
    const cre = time(), upd = time();
    if (cre !== null) out.tdCreate = cre;
    if (upd !== null) out.tdUpdate = upd;
    out.tdUtc = ver >= 15;   // 見本の DXF と比べて確かめた (R2000 からは $TDUCREATE と同じ値、R14 は $TDCREATE)
    if (ver >= 18) { r.readBL(); r.readBL(); r.readBL(); }
    // 【変更 0.4612】編集時間 (TDINDWG) を残す (0.4611 までは読み捨てた)。日数は 0 もある
    const ind = (() => { const d = r.readBL(), ms = r.readBL(); return d >= 0 && d < 1e7 && ms >= 0 && ms < 864e5 ? d + ms / 864e5 : null; })();
    if (ind !== null && ind > 0) out.tdInDwg = ind;
    time();   // TDUSRTIMER
    CMC();     // CECOLOR
    r.readHandle();   // HANDSEED (いつも本体)
    H(); H(); H();    // CLAYER・TEXTSTYLE・CELTYPE
    if (ver >= 21) H();   // CMATERIAL
    H(); H();         // DIMSTYLE・CMLSTYLE
    if (ver >= 15) r.readBD();   // PSVPSCALE
    P3(); P3(); P3(); r.read2RD(); r.read2RD(); r.readBD(); P3(); P3(); P3(); H();   // 用紙空間の INSBASE〜UCSNAME
    if (ver >= 15) { H(); r.readBS(); H(); for (let i = 0; i < 6; i++) P3(); }
    P3();
    const ext0 = P3(), ext1 = P3();
    if (ext0.every(fin) && ext1.every(fin) && ext1[0] >= ext0[0] && ext1[1] >= ext0[1]) { out.extMin = [ext0[0], ext0[1]]; out.extMax = [ext1[0], ext1[1]]; }
    r.read2RD(); r.read2RD(); r.readBD(); P3(); P3(); P3(); H();   // LIMMIN〜UCSNAME
    if (ver >= 15) { H(); r.readBS(); H(); for (let i = 0; i < 6; i++) P3(); if (ver < 21) { TV(); TV(); } }
    if (ver <= 14) {
      for (let i = 0; i < 11; i++) r.readBit();   // DIMTOL〜DIMSOXD
      r.readUnsignedByte(); r.readUnsignedByte(); r.readBit(); r.readBit();   // DIMALTD・DIMZIN・DIMSD1・DIMSD2
      for (let i = 0; i < 3; i++) r.readUnsignedByte();   // DIMTOLJ・DIMJUST・DIMFIT
      r.readBit();   // DIMUPT
      for (let i = 0; i < 4; i++) r.readUnsignedByte();   // DIMTZIN・DIMALTZ・DIMALTTZ・DIMTAD
      for (let i = 0; i < 6; i++) r.readBS();   // DIMUNIT〜DIMALTTD
      H();   // DIMTXSTY
    }
    const dimScale = r.readBD(), dimAsz = r.readBD();
    BDn(7);   // DIMEXO〜DIMTM
    if (ver >= 21) { r.readBD(); r.readBD(); r.readBS(); CMC(); }   // DIMFXL・DIMJOGANG・DIMTFILL・DIMTFILLCLR
    if (ver >= 15) { for (let i = 0; i < 6; i++) r.readBit(); r.readBS(); r.readBS(); r.readBS(); }   // DIMTOL〜DIMSE2・DIMTAD・DIMZIN・DIMAZIN
    if (ver >= 21) r.readBS();   // DIMARCSYM
    const dimTxt = r.readBD();
    BDn(6);   // DIMCEN〜DIMTFAC
    const dimGap = r.readBD();
    if (fin(dimScale) && dimScale >= 0 && fin(dimAsz) && dimAsz >= 0 && fin(dimTxt) && dimTxt > 0 && fin(dimGap)) Object.assign(out, { dimScale, dimAsz, dimTxt, dimGap });
    if (ver <= 14) { for (let i = 0; i < 5; i++) TV(); }   // DIMPOST・DIMAPOST・DIMBLK・DIMBLK1・DIMBLK2
    if (ver >= 15) { r.readBD(); r.readBit(); r.readBS(); for (let i = 0; i < 4; i++) r.readBit(); }   // DIMALTRND・DIMALT・DIMALTD・DIMTOFL〜DIMSOXD
    CMC(); CMC(); CMC();   // DIMCLRD・DIMCLRE・DIMCLRT
    if (ver < 15) return;
    for (let i = 0; i < 11; i++) r.readBS();   // DIMADEC〜DIMJUST
    r.readBit(); r.readBit();   // DIMSD1・DIMSD2
    for (let i = 0; i < 4; i++) r.readBS();    // DIMTOLJ・DIMTZIN・DIMALTZ・DIMALTTZ
    r.readBit(); r.readBS();   // DIMUPT・DIMATFIT
    if (ver >= 21) r.readBit();   // DIMFXLON
    if (ver >= 24) { r.readBit(); r.readBD(); r.readBD(); }   // DIMTXTDIRECTION・DIMALTMZF・DIMMZF
    for (let i = 0; i < 5; i++) H();   // DIMTXSTY・DIMLDRBLK・DIMBLK・DIMBLK1・DIMBLK2
    if (ver >= 21) { H(); H(); H(); }   // DIMLTYPE・DIMLTEX1・DIMLTEX2
    r.readBS(); r.readBS();   // DIMLWD・DIMLWE
    for (let i = 0; i < 9; i++) H();   // 表の制御オブジェクト
    if (ver <= 15) H();   // VX_CONTROL (R2000 まで)
    H(); H(); H();   // 辞書 (グループ・複線スタイル・名前付き)
    r.readBS(); r.readBS();   // TSTACKALIGN・TSTACKSIZE
    if (ver < 21) { const hb = r.readText().trim(); if (hb) out.hyperlinkBase = hb; TV(); }   // HYPERLINKBASE (【変更 0.4612】残す)・STYLESHEET
    H(); H(); H();   // 辞書 (レイアウト・印刷設定・印刷スタイル名)
    if (ver >= 18) { H(); H(); }
    if (ver >= 21) H();
    if (ver >= 27) H();
    const flags = r.readBL();
    const insUnits = r.readBS();
    if (insUnits >= 0 && insUnits <= 24) { out.insUnits = insUnits; out.lwDisplay = (flags & 0x200) === 0; }
    if (ver >= 18) {   // 【追加 0.13901】XCLIPFRAME
      if (r.readBS() === 3) H();
      TV(); TV();
      for (let i = 0; i < 3; i++) r.readUnsignedByte();
      const xc = r.readUnsignedByte();
      if (xc >= 0 && xc <= 2) out.xclipFrame = xc;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.970】全体の線種の尺度を線種の表に掛ける (DXF の 0.952 と同じ扱い)
  static applyLtScale(lineTypes: Record<string, number[]>, ltScale: number | null | undefined) {
    if (!(ltScale !== null && ltScale !== undefined && Number.isFinite(ltScale) && ltScale > 0 && ltScale !== 1)) return lineTypes;
    for (const k of Object.keys(lineTypes)) lineTypes[k] = lineTypes[k].map(d => d * ltScale);
    return lineTypes;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.973】MULTILEADER の読み取りの結果を、DXF (0.971) と共通の組み立て (buildMLeader) の形にする。
  // 線ごとの点 (矢印の先から) の後ろに根の接続点を足し、折れ (dogleg) は接続点から向きへ長さだけの線。引出線の種類 0 は線を描かない
  static mleaderSpec(m: DwgMLeader, blockName: string | null) {
    const P = (a: number[]) => new Point2D(a[0], a[1]);
    const leaders: { pts: Point2D[]; arrow: boolean }[] = [];
    if (m.leaderType !== 0) {
      for (const root of m.roots) {
        for (const ln of root.lines) {
          const pts = ln.map(P);
          if (root.conn) pts.push(P(root.conn));
          if (pts.length >= 2) leaders.push({ pts, arrow: true });
        }
        // 【変更 0.977】文脈の値 (折れの長さ・矢印の大きさ・文字の高さ) は尺度を掛けた後の値。尺度を掛けるのは様式の既定値だけ (DXF と同じ)
        const len = root.doglegLen;
        if (m.dogleg && root.conn && root.dir && len > 0) {
          const c = root.conn, d = root.dir;
          leaders.push({ pts: [P(c), new Point2D(c[0] + d[0] * len, c[1] + d[1] * len)], arrow: false });
        }
      }
    }
    const t = m.text;
    const align = t && t.align >= 0 && t.align <= 2 ? t.align : 0;
    const cc = (c: { raw?: number } | null | undefined) => (c && c.raw !== undefined ? annotRawColor(c.raw) : null);
    return {
      leaders,
      arrowSize: m.arrowSize > 0 ? m.arrowSize : m.styleArrowSize * (m.scale > 0 ? m.scale : 1),
      arrowBlock: m.arrowBlock || null,
      spline: m.leaderType === 2,
      lineColor: cc(m.leaderColor),
      text: t ? { ins: P(t.loc), height: m.textHeight, content: t.content, width: t.width, attachment: 1 + align, rotation: t.rot * 180 / Math.PI, color: cc(t.color) } : null,
      block: m.block && blockName ? { name: blockName, ins: P(m.block.loc), sx: m.block.scale[0] || 1, sy: m.block.scale[1] || 1, rot: m.block.rot * 180 / Math.PI } : null,
    };
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【変更 0.6991】AcDb:Handles を読んで objMap を埋める。可変長の差分を積み上げる所は rust/kernels (WebAssembly) の dwg_handles で、
   * ハンドル (BigInt) を作って表に入れるのはここ。結果は TypeScript の版 (parseHandlesSectionTs、0.6990 まで) と同じ。部品が使えなければ TypeScript の版
   */
  static parseHandlesSection(data: Uint8Array, objMap: Map<bigint, number>) {
    if (dwgKernelTuning.kernel) {
      let done = false;
      try {
        done = withKernels((k, put) => {
          const d = put(data);
          k.dwg_handles(d.ptr, d.len);
          const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0);   // 写さずに読む
          for (let j = 0; j < v.length; j += 3) {
            const lo = v[j], hi = v[j + 1];
            objMap.set(hi === 0 ? BigInt(lo) : (BigInt(hi) << 48n) | BigInt(lo), v[j + 2]);
          }
          k.f64_free();
          return true;
        });
      } catch (e) {
        ParseWarn.skip('DwgHelpers.parseHandlesSection', e);
        // 途中まで入れた分は TypeScript の版の結果の頭と同じなので、読み直せば同じ表になる
      }
      if (done) {
        dwgKernelTuning.last = 'kernel';
        return;
      }
    }
    dwgKernelTuning.last = 'ts';
    DwgHelpers.parseHandlesSectionTs(data, objMap);
  }
  /** 【変更 0.6991】TypeScript の版 (0.6990 までの parseHandlesSection。中身はそのまま) */
  static parseHandlesSectionTs(data: Uint8Array, objMap: Map<bigint, number>) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 0;
    while (pos < data.length) {
      if (pos + 2 > data.length) break;
      const secSize = view.getUint16(pos, false);
      pos += 2;
      if (secSize === 2) break;
      // 【バグ修正】secSize はファイル由来の 16bit 値で、実際に残っている
      // データ長より大きいことがある。そのままだと下の do-while が
      // data[pos++] で範囲外(undefined)を読み続け、0 とみなした値で
      // ゴミのハンドルを objMap に登録してしまう。実データ長でクランプする。
      const endPos = Math.min(pos - 2 + secSize, data.length);
      // 【バグ修正 0.131】ハンドルと位置は「1バイト7ビットの可変長整数」の
      // 差分として積み上げるが、以前は `r |= (b & 0x7F) << s` と 32bit の
      // シフトで組み立てていた。5バイト目 (s=28) で上位ビットが符号ビットへ
      // 食い込むため、2^32 を超えるハンドルを持つファイルでは値が負数に化ける。
      // 0.119 で readHandle() を `<<8` から `*256` に直したのと全く同じ話で、
      // ハンドル表側だけ手当てが漏れていた。この 2 つは「表のキー」と
      // 「参照の解決先」なので、食い違うと参照が 1 つも引けなくなる
      // (実測: pumping_station.dwg で 13,394 件中 13,267 件のキーが負数になり、
      //  ブロック表もモデル空間も引けずに図面が真っ白になっていた。
      //  オブジェクト自身が持つ自己ハンドルと突き合わせて確認済み)。
      // 【変更 0.131】さらにハンドルは BigInt で積み上げる。実データに 2^53 を
      // 超えるハンドルが存在し (pumping_station は中央値 1.7e19)、数値のままだと
      // 別々のハンドルが同じ値に潰れて objMap のキーが衝突する。
      // 位置(lastLoc)は展開後のオブジェクト節の中の位置なので数値のままでよい。
      let lastHandle = 0n,
        lastLoc = 0;
      while (pos < endPos) {
        let r: any = 0n,   // 【変更 0.294】BigInt と数を順に入れるので any
          mulB = 1n,
          b;
        // 【修正 0.760】ハンドルは最大 64 ビットなので 10 バイトまで (7 ビット × 10)。0x80 が続く入力で BigInt の掛け算が 2 乗に重くなり
        // (20 万バイトで約 9 秒)、データの外まで読み進んだ。超えたらこのチャンクは信用せず打ち切る
        let nb = 0, bad = false;
        do {
          b = data[pos++];
          if (++nb > 10 || pos > endPos + 1) { bad = true; break; }
          r += BigInt(b & 0x7F) * mulB;
          mulB *= 128n;
        } while (b & 0x80);
        if (bad) break;
        lastHandle += r;
        r = 0;
        let mul = 1;
        do {
          b = data[pos++];
          r += (b & 0x7F) * mul;
          mul *= 128;
        } while (b & 0x80);
        // 符号ビットは最終バイトの 0x40。その桁の重みは mul/2 になる。
        if (b & 0x40) r = -(r - mul / 2);
        lastLoc += r;
        // 位置が負・非現実的な値になったら、そのチャンクは信用せず打ち切る
        // (差分の積み上げなので、以降の値も連鎖して壊れているため)。
        // ハンドルは BigInt なので大きさの制限は要らない。
        if (!(lastHandle >= 0n && lastLoc >= 0 && lastLoc <= Number.MAX_SAFE_INTEGER)) break;
        objMap.set(lastHandle, lastLoc);
      }
      // 【変更 0.131】以前は記録を読み終えた位置から 2 バイト進めていた。
      // 記録がきれいに区切りで終わるファイルでは同じ結果になるが、
      // 上の打ち切りに入った場合や記録が境界をまたいだ場合に、次のチャンクの
      // 大きさを読む位置がずれる。チャンクの区切りで必ず同期し直す。
      pos = endPos + 2; // CRC
    }
  }
  // -------------------------------------------------------------------------------------------------
  static finishDocument(entities: CadEntity[], blocks: Record<string, CadBlock>, layoutInfos: Map<string, DwgLayoutInfo>, layers: Record<string, CadLayer>, lineTypes: Record<string, number[]> = {}, hv: DwgHeaderVars | null = null) {
    // 【追加 0.4681】モデルの図形の並びに図形でないもの (持ち主の壊れた VIEWPORT など。CadViewport は CadEntity でない) を入れない (R1)。
    //   0.4661 までは、壊れた DWG で用紙のビューポートがモデルの図形として並び、描く所 (properties()) で止まって図面がまるごと出なかった
    if (entities.some(e => !(e instanceof CadEntity))) entities = entities.filter(e => e instanceof CadEntity);
    DocumentPostProcessor.fillDimensionBlockText(entities, blocks);
    const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities);
    const expanded = [...entities];
    DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
    DocumentPostProcessor.deduplicateDimensionTexts(expanded, entities.length);   // 【修正 0.872】展開して足した文字だけが対象 (0.848 のレビュー C3)
    const paperLayouts = [];
    // 用紙サイズの推測 (Java側の inferPaperSize と同等のロジック)
    const inferPaperSize = (frameBounds: Bounds2D | null) => {
      if (!frameBounds) return [0, 0, 0];
      const boundsW = frameBounds.width();
      const boundsH = frameBounds.height();
      const paperSizes = [
        [1189, 841],
        [841, 594],
        [594, 420],
        [420, 297],
        [297, 210]
      ];
      const w = Math.max(boundsW, boundsH);
      const h = Math.min(boundsW, boundsH);
      let bestScore = Infinity;
      let bestPaperW = 420,
        bestPaperH = 297;
      for (const size of paperSizes) {
        const printableW = size[0] - 40;
        const printableH = size[1] - 20;
        const score = Math.abs(printableW - w) + Math.abs(printableH - h);
        if (score < bestScore) {
          bestScore = score;
          bestPaperW = size[0];
          bestPaperH = size[1];
        }
      }
      if (boundsW >= boundsH) {
        return [bestPaperW, bestPaperH, 0];
      } else {
        return [bestPaperH, bestPaperW, 0];
      }
    };
    const entries = [];
    // blocks に格納されている *Paper_Space 系のブロックからペーパースペースを構築
    for (const [bName, blk] of Object.entries(blocks) as [string, any][]) {
      if (!bName.toUpperCase().startsWith("*PAPER_SPACE")) continue;
      const psEnts = [];
      const viewports = [];
      let sawVp = false, anyVp = false;
      // エンティティとビューポートを振り分け
      for (const e of blk.entities()) {
        if (e instanceof CadViewport) {
          const firstOfAll = !anyVp;
          anyVp = true;
          if (e.off) { if (!firstOfAll) SrcHelpers.pushViewportBorder(psEnts, e); continue; }
          // 【重大バグ修正】AutoCADが用紙空間に自動生成する「概要ページ
          // ビューポート」(モデル空間ではなく用紙全体をそのまま映す特殊な
          // 最初のビューポート)を除外する。以前はこれを通常のビューポートと
          // 区別せず全て含めていたため、実データ(3D_Gas_station.dwg・
          // Airport.dwg)で、この概要ビューポートのmodelCenter/modelHeightが
          // 用紙側の値とほぼ完全に一致する(本来のモデル空間座標を表して
          // いない)にも関わらずモデル空間全体をこの誤った基準で合成し、
          // 「1点から放射状に広がる」視覚的破損を引き起こしていた。
          // Java版のisOverallPageViewport()と同じ判定基準を移植する。
          //
          // 【重大バグ修正】さらに実データ(Little_Square.dwg)で、
          // paperCenterが正確に(0,0)という明らかに異常な値になっている
          // ビューポートを発見した。これは上記の「概要ページビューポート」
          // とは異なるパターン(modelCenterとは全く一致しない)だが、
          // paperHeight自体はmodelHeightと完全一致しており、用紙側の
          // 位置情報が正しく読み取れていない(未初期化のままゼロになって
          // いる)ことを示唆する。このようなビューポートも同様に除外しないと、
          // モデル空間全体を用紙原点付近に誤って合成し、他の正当な
          // ビューポートと重なって深刻な視覚的破損を引き起こす。
          const hasZeroPaperCenter = e.paperCenter().x === 0 && e.paperCenter().y === 0 &&
            Math.abs(e.paperHeight() - e.modelHeight()) < 0.001;
          // 【変更 0.8201】用紙全体のビューポートは各レイアウトの最初のビューポート (AutoCAD が先に書く)。大まかな見分け (2 割の差まで) は
          // 最初の 1 つにだけ使い、2 つ目からは用紙とモデルがほぼ同じ (千分の 1 まで) ときだけ除く。0.8200 までは全部に 2 割の見分けを使い、
          // 用紙の中心の近くを 1:1 で見るビューポート (omd-test-drawings の annovis など) を用紙全体と取り違えて描かなかった
          const first = !sawVp;
          sawVp = true;
          const overall = first ? DwgHelpers.isOverallPageViewport(e) : DwgHelpers.isOverallPageViewport(e, 0.001);
          if (!overall && !hasZeroPaperCenter) {
            viewports.push(e);
            SrcHelpers.pushViewportBorder(psEnts, e);
          }
        } else {
          psEnts.push(e);
        }
      }
      if (viewports.length === 0 && psEnts.every(e => (e as CadPolyline).vpBorder)) continue;   // 枠線だけの用紙は作らない (モデルを出す)
      DocumentPostProcessor.viewportClips(viewports, psEnts);   // 【追加 0.1179】多角形のビューポート
      let frameBounds = null;
      for (const e of psEnts) {
        const b = e.bounds();
        frameBounds = frameBounds ? frameBounds.expand(b) : b;
      }
      for (const v of viewports) {
        const b = v.paperBounds();
        frameBounds = frameBounds ? frameBounds.expand(b) : b;
      }
      if (!frameBounds) continue;
      let paperW, paperH, plotRotation, tabOrder;
      // 【変更 0.134】並び順とシート名を LAYOUT から取る。
      // LAYOUT が見つからなかったブロックは、これまでどおり見つけた順で
      // 後ろに並べる (10 万を足して、タブ順を持つものより必ず後にする)。
      const li = layoutInfos ? layoutInfos.get(bName) : null;
      tabOrder = li ? li.tab : (100000 + entries.length);
      // 【変更 0.135】用紙の実寸と回転を LAYOUT の実測値から取る。
      // 0.134 まではここで inferPaperSize() が「外接矩形に一番近い A 判」を
      // 当て推量していた。実データでは外れることが多く、たとえば
      // landscape_plan.dwg は 24×36inch (914.4×609.6mm) の図面なのに
      // A4 (297×210) と推測していた。LAYOUT が無いブロック
      // (タイトルブロック推定のフォールバックなど) は従来どおり推測を使う。
      let plotInfo = null;
      if (li && li.paperW > 0 && li.paperH > 0) {
        paperW = li.paperW;
        paperH = li.paperH;
        plotRotation = li.plotRot || 0;
        plotInfo = { units: li.units, margins: li.margins };
      } else {
        const inferred = inferPaperSize(frameBounds);
        paperW = inferred[0];
        paperH = inferred[1];
        plotRotation = inferred[2];
      }
      entries.push({
        tab: tabOrder,
        seq: entries.length, // タブ順が同じときに順番がぶれないように
        lay: new PaperLayout(psEnts, frameBounds, frameBounds, viewports,
          paperW, paperH, plotRotation, li ? li.name : "", plotInfo)
      });
    }
    // タブ順序でソートして追加
    entries.sort((a, b) => (a.tab - b.tab) || (a.seq - b.seq));
    for (const e of entries) {
      paperLayouts.push(e.lay);
    }
    if (paperLayouts.length === 0) {
      const fallback = DocumentPostProcessor.detectPaperLayout(blocks, referenced, new Set());
      if (fallback) paperLayouts.push(fallback);
    }
    // 【v0.91 重大バグ修正】ここで常に {"0": defaultLayer()} を渡していたため、
    // DWG のレイヤー情報(色・線種・線幅・表示状態)が全て捨てられていた。
    // パーサーが解析したレイヤー表があればそれを使う。
    const layerTable = (layers && Object.keys(layers).length) ? layers : {
      "0": CadLayer.defaultLayer()
    };
    // LAYER テーブルに載っていないレイヤー名をエンティティが参照している
    // 場合(壊れたファイル・外部参照など)も、レイヤー表示/非表示 UI が
    // 取りこぼさないよう既定値で登録しておく。
    const regLayer = (e: CadEntity) => {
      const ln = e?._props ? e._props.layerName : null;
      if (ln && !layerTable[ln]) {
        layerTable[ln] = new CadLayer(ln, CadColor.byIndex(7), true, true, "", -1.0);
      }
    };
    for (const e of expanded) regLayer(e);
    for (const pl of paperLayouts) {
      for (const e of pl.entities()) regLayer(e);
    }
    // 【変更 0.580】線種の表を渡す (0.579 は空で、DWG の破線がすべて実線になっていた)
    return new CadDocument(DwgHelpers.headerRecord(hv), layerTable, blocks, expanded, paperLayouts, lineTypes);   // 【変更 0.1212】0.1211 までは空のヘッダー
  }
}
