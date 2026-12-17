// 【追加 0.450】写真の EXIF を読む (Exif)。
// 0.449 までは 15-file-info.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
// =================================================================================================
// 最小構成の EXIF リーダ(外部ライブラリ不要)
//  ・JPEG の APP1(Exif) と TIFF の IFD を読む
//  ・IFD0 / ExifIFD / GPSIFD の主要タグのみを人間可読な形にして返す
// =================================================================================================
import { EXIF_HEAD_BYTES, EXIF_TIFF_WHOLE_BYTES } from '../../../common/limits';   // 【追加 0.948】
import { decodeShortText } from '../../../common/text-encoding';   // 【追加 0.2501】
export const Exif = {
  TAGS: {
    0x010F: 'メーカー', 0x0110: '機種', 0x0112: '向き(Orientation)',
    0x011A: 'X解像度', 0x011B: 'Y解像度', 0x0128: '解像度単位',
    0x0131: 'ソフトウェア', 0x0132: '更新日時', 0x013B: '作成者',
    0x8298: '著作権', 0x0100: '画像幅', 0x0101: '画像高さ',
    0x9003: '撮影日時', 0x9004: 'デジタル化日時',
    0x829A: '露出時間', 0x829D: 'F値', 0x8827: 'ISO感度',
    0x9204: '露出補正', 0x920A: '焦点距離', 0xA002: '画素数(幅)', 0xA003: '画素数(高さ)',
    0x9207: '測光モード', 0x9209: 'フラッシュ', 0xA405: '35mm換算焦点距離',
    0xA434: 'レンズ',
    // 【追加 0.1108】画像の説明 (IFD0)、撮影時刻の時差 (Exif 2.31、OffsetTime*)、Exif 3.0 (CIPA DC-008-2023・JEITA CP-3451G) で足されたタグ
    0x010E: '画像の説明',
    0x9010: '更新日時の時差', 0x9011: '撮影日時の時差', 0x9012: 'デジタル化日時の時差',
    0xA436: '表題', 0xA437: '撮影者', 0xA438: '編集者', 0xA439: 'カメラのファームウェア',
    0xA43A: 'RAW 現像ソフト', 0xA43B: '画像編集ソフト', 0xA43C: 'メタデータ編集ソフト'
  } as Record<number, string>,
  GPS_TAGS: {
    0x0001: 'GPS緯度(N/S)', 0x0002: 'GPS緯度', 0x0003: 'GPS経度(E/W)',
    0x0004: 'GPS経度', 0x0005: 'GPS高度基準', 0x0006: 'GPS高度',
    0x0012: 'GPS測地系', 0x001D: 'GPS日付'
  } as Record<number, string>,
  // JPEG の APP1 から Exif の項目 (撮影日時・機種・GPS など) を読む
  fromJpeg(buf: ArrayBuffer): Record<string, any> | null {
    const dv = new DataView(buf);
    if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;   // 【修正 0.2661】2 バイトに満たない切れ端で RangeError になった
    let off = 2;
    while (off + 4 < dv.byteLength) {
      if (dv.getUint8(off) !== 0xFF) break;
      // 【追加 0.696】印の前の詰め物の FF は飛ばす (JPEG の決まり T.81 B.1.1.2)。0.680 までは FF の次を印とみて、長さの位置を誤り Exif を見失った (0.680 のレビューの JPEG マーカー)
      while (off + 2 < dv.byteLength && dv.getUint8(off + 1) === 0xFF) off++;
      // 【修正 0.2661】詰め物を飛ばした後の長さの位置がファイルの外なら終わる。0.2660 までは、詰め物の FF が終わり近くまで続く
      // 切れた写真で RangeError を投げた (呼び手が受けるので画面には出ないが、Exif の無い写真と同じ扱いにする。19 回目のレビューの見送り)
      if (off + 4 > dv.byteLength) break;
      const marker = dv.getUint8(off + 1);
      // 【追加 0.696】長さを持たない印 (TEM・RST0〜7) はその 2 バイトだけ進む
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
      const size = dv.getUint16(off + 2);
      if (marker === 0xE1 && off + 10 <= dv.byteLength) {   // 【修正 0.2661】印「Exif」までが入っているときだけ
        const sig = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5),
          dv.getUint8(off + 6), dv.getUint8(off + 7));
        if (sig === 'Exif') return Exif._readTiff(dv, off + 10);
      }
      if (marker === 0xDA) break; // 画像データ開始
      off += 2 + size;
    }
    return null;
  },
  fromTiff(buf: ArrayBuffer) {
    return Exif._readTiff(new DataView(buf), 0);
  },
  // 【追加 0.948】EXIF を読むための先頭部分。JPEG は先頭 256 KB。TIFF は IFD (タグの表) がファイルの後ろにあることが多い
  // (libtiff や多くのスキャナーは絵の後ろに書く) ので、先頭の IFD が 256 KB より後ろなら、32 MB までのファイルは全部を読む。
  // 0.946 までは 256 KB だけを読み、そうした TIFF の EXIF の欄と撮影日が黙って出なかった
  async headOf(file: Blob, isTiff: boolean): Promise<ArrayBuffer> {
    const HEAD = EXIF_HEAD_BYTES, WHOLE = EXIF_TIFF_WHOLE_BYTES;
    const buf = await file.slice(0, HEAD).arrayBuffer();
    if (!isTiff || file.size <= HEAD || file.size > WHOLE || buf.byteLength < 8) return buf;
    const dv = new DataView(buf), b0 = dv.getUint8(0);
    if (b0 !== 0x49 && b0 !== 0x4D) return buf;
    const ifd0 = dv.getUint32(4, b0 === 0x49);
    return ifd0 + 2 + 12 * 64 <= HEAD ? buf : file.arrayBuffer();
  },
  // TIFF の形 (II・MM の印、IFD0・Exif・GPS の IFD) の項目を読む
  _readTiff(dv: DataView, base: number): Record<string, any> | null {
    if (base + 8 > dv.byteLength) return null;
    const b0 = dv.getUint8(base), b1 = dv.getUint8(base + 1);
    let le;
    if (b0 === 0x49 && b1 === 0x49) le = true;
    else if (b0 === 0x4D && b1 === 0x4D) le = false;
    else return null;
    if (dv.getUint16(base + 2, le) !== 42) return null;
    const ifd0 = dv.getUint32(base + 4, le);
    const out: Record<string, any> = {};
    const sub: any = Exif._readIfd(dv, base, base + ifd0, le, Exif.TAGS, out);
    if (sub.exif) Exif._readIfd(dv, base, base + sub.exif, le, Exif.TAGS, out);
    if (sub.gps) {
      const g: Record<string, any> = {};
      Exif._readIfd(dv, base, base + sub.gps, le, Exif.GPS_TAGS, g, true);   // 【変更 0.696】GPS は数のまま (下で度分秒を計算する)
      Exif._formatGps(g, out);
    }
    return out;
  },
  // 【変更 0.696】raw なら値を表示の文字にせず数のまま入れる。0.680 までは GPS の度分秒の配列も "35, 30, 0" の文字にしてから計算し、NaN° になった (0.653 のレビューの X10)
  _readIfd(dv: DataView, base: number, off: number, le: boolean, dict: Record<number, string>, out: Record<string, any>, raw = false) {
    const links: any = {};
    if (off + 2 > dv.byteLength) return links;
    const count = dv.getUint16(off, le);
    for (let i = 0; i < count; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > dv.byteLength) break;
      const tag = dv.getUint16(e, le);
      const type = dv.getUint16(e + 2, le);
      const num = dv.getUint32(e + 4, le);
      if (tag === 0x8769) { links.exif = dv.getUint32(e + 8, le); continue; }
      if (tag === 0x8825) { links.gps = dv.getUint32(e + 8, le); continue; }
      const name = dict[tag];
      if (!name) continue;
      // 【追加 0.696】露出時間 (RATIONAL) は分子・分母のまま見る。0.680 までは数にした後で必ず 1/n にし、2/5 秒を 1/3 秒と出していた (0.680 のレビューの EXIF 露出時間)
      if (tag === 0x829A && type === 5 && num === 1) {
        const p0 = base + dv.getUint32(e + 8, le);
        if (p0 + 8 <= dv.byteLength) { const s = Exif._exposure(dv.getUint32(p0, le), dv.getUint32(p0 + 4, le)); if (s) { out[name] = s; continue; } }
      }
      const v = Exif._value(dv, base, e, type, num, le);
      if (v !== null && v !== undefined && v !== '') out[name] = raw ? v : Exif._pretty(tag, v);
    }
    return links;
  },
  // IFD の 1 項目の値を型 (BYTE・ASCII・SHORT・LONG・RATIONAL・UTF-8 など) と数で読む
  _value(dv: DataView, base: number, entry: number, type: number, num: number, le: boolean) {
    // 【変更 0.1108】129 は Exif 3.0 の UTF-8 の型 (文字の欄を ASCII (2) でなく UTF-8 で書ける)。0.1107 までは知らない型として捨て、
    // Exif 3.0 で書いた作成者・著作権・表題などが出なかった
    const sizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 129: 1 };
    const sz = sizes[type];
    if (!sz) return null;
    const total = sz * num;
    let p = entry + 8;
    if (total > 4) {
      p = base + dv.getUint32(entry + 8, le);
      if (p + total > dv.byteLength) return null;
    }
    if (type === 129) {
      const bytes = new Uint8Array(dv.buffer, dv.byteOffset + p, num);
      const end = bytes.indexOf(0);
      return new TextDecoder('utf-8').decode(end >= 0 ? bytes.subarray(0, end) : bytes).trim();
    }
    if (type === 2) {
      let s2 = '', high = false, n = 0;
      for (let i = 0; i < num; i++) {
        const c = dv.getUint8(p + i);
        if (c === 0) break;
        if (c >= 0x80) high = true;
        s2 += String.fromCharCode(c);
        n++;
      }
      // 【追加 0.952】ASCII の外のバイトがあれば UTF-8 → Shift_JIS の順に読んでみる (日本のソフトが作成者・著作権などに書く。1 バイトずつ読むと化けた)
      if (high) {
        const bytes = new Uint8Array(dv.buffer, dv.byteOffset + p, n);
        // 【変更 0.2501】common/text-encoding の decodeShortText (短い Shift_JIS の半角カナを UTF-8 の欧文字と読まない。P7)
        const t = decodeShortText(bytes);
        if (t !== null) return t.trim();
      }
      return s2.trim();
    }
    const vals: number[] = [];
    for (let i = 0; i < num && i < 8; i++) {
      const q = p + i * sz;
      if (q + sz > dv.byteLength) break;
      if (type === 1 || type === 7) vals.push(dv.getUint8(q));
      else if (type === 3) vals.push(dv.getUint16(q, le));
      else if (type === 4) vals.push(dv.getUint32(q, le));
      else if (type === 9) vals.push(dv.getInt32(q, le));
      else if (type === 5) {
        const a = dv.getUint32(q, le), b = dv.getUint32(q + 4, le);
        vals.push(b ? a / b : 0);
      } else if (type === 10) {
        const a = dv.getInt32(q, le), b = dv.getInt32(q + 4, le);
        vals.push(b ? a / b : 0);
      }
    }
    return vals.length === 1 ? vals[0] : vals;
  },
  // 【追加 0.696】露出時間の文字。1 秒未満は約分した分数 (分子が 1 になれば 1/n)、1 秒以上は秒
  _exposure(a: number, b: number): string | null {
    if (!b) return null;
    if (a >= b) return (Math.round(a / b * 100) / 100) + ' 秒';
    if (!a) return '0 秒';
    const g = (x: number, y: number): number => (y ? g(y, x % y) : x);
    const d = g(a, b);
    return (a / d) + '/' + (b / d) + ' 秒';
  },
  _pretty(tag: number, v: any) {
    if (tag === 0x0112) {
      // 【変更 0.3891】鏡に映した向き (2・4・5・7) にも名前を付ける。0.3881 までは数のまま (「4」など) 出ていた (62 回目のレビュー)
      return ({ 1: '通常', 2: '左右反転', 3: '180°回転', 4: '上下反転', 5: '左右反転・反時計回り90°', 6: '時計回り90°', 7: '左右反転・時計回り90°', 8: '反時計回り90°' } as Record<number, string>)[v] || v;
    }
    if (tag === 0x829A) return (v < 1 && v > 0) ? ('1/' + Math.round(1 / v) + ' 秒') : (v + ' 秒');
    if (tag === 0x829D) return 'F' + (Math.round(v * 10) / 10);
    if (tag === 0x920A || tag === 0xA405) return (Math.round(v * 10) / 10) + ' mm';
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'number') return Math.round(v * 10000) / 10000;
    return v;
  },
  // GPS の緯度・経度・高度・方角を、度と向き (N/S・E/W) の読める文字にする
  _formatGps(g: Record<string, any>, out: Record<string, any>) {
    const dms = (a: any) => Array.isArray(a) ? (a[0] + a[1] / 60 + a[2] / 3600) : a;
    if (g['GPS緯度'] !== undefined) {
      const lat = dms(g['GPS緯度']);
      const ref = g['GPS緯度(N/S)'] || 'N';
      out['GPS緯度'] = ref + ' ' + (Math.round(lat * 1000000) / 1000000) + '°';
    }
    if (g['GPS経度'] !== undefined) {
      const lon = dms(g['GPS経度']);
      const ref = g['GPS経度(E/W)'] || 'E';
      out['GPS経度'] = ref + ' ' + (Math.round(lon * 1000000) / 1000000) + '°';
    }
    // 【変更 0.696】高度基準 (GPSAltitudeRef) が 1 なら海面下 (負の高さ)。0.680 までは見ずに正の値で出していた (0.653 のレビューの X11)
    // 【変更 0.1108】Exif 3.0 で基準 2 (楕円体より上の楕円体高)・3 (楕円体より下) が加わった。0.1107 までは 2・3 も海面からの高さとして出した
    if (g['GPS高度'] !== undefined && typeof g['GPS高度'] === 'number') {
      const ref = g['GPS高度基準'], below = ref === 1 || ref === 3, h = Math.round(g['GPS高度'] * 100) / 100;
      out['GPS高度'] = (below && h ? '-' : '') + h + ' m' + (ref === 2 || ref === 3 ? ' (楕円体高)' : below ? ' (海面下)' : '');
    }
    if (g['GPS日付'] !== undefined) out['GPS日付'] = g['GPS日付'];
    // 【追加 0.953】測地系 (WGS-84・TOKYO など) も出す。読んではいたが出しておらず、日本測地系の古い写真の位置 (約 400 m のずれ) を
    // 世界測地系と見分けられなかった (0.952 のレビュー M-5)
    if (typeof g['GPS測地系'] === 'string' && g['GPS測地系'].trim()) out['GPS測地系'] = g['GPS測地系'].trim();
  }
};

