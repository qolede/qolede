// 【追加 0.450】写真の EXIF を読む (Exif)。
// 0.449 までは 15-file-info.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
// =================================================================================================
// 最小構成の EXIF リーダ(外部ライブラリ不要)
//  ・JPEG の APP1(Exif) と TIFF の IFD を読む
//  ・IFD0 / ExifIFD / GPSIFD の主要タグのみを人間可読な形にして返す
// =================================================================================================
export const Exif = {
  TAGS: <Record<number, string>>{
    0x010F: 'メーカー', 0x0110: '機種', 0x0112: '向き(Orientation)',
    0x011A: 'X解像度', 0x011B: 'Y解像度', 0x0128: '解像度単位',
    0x0131: 'ソフトウェア', 0x0132: '更新日時', 0x013B: '作成者',
    0x8298: '著作権', 0x0100: '画像幅', 0x0101: '画像高さ',
    0x9003: '撮影日時', 0x9004: 'デジタル化日時',
    0x829A: '露出時間', 0x829D: 'F値', 0x8827: 'ISO感度',
    0x9204: '露出補正', 0x920A: '焦点距離', 0xA002: '画素数(幅)', 0xA003: '画素数(高さ)',
    0x9207: '測光モード', 0x9209: 'フラッシュ', 0xA405: '35mm換算焦点距離',
    0xA434: 'レンズ'
  },
  GPS_TAGS: <Record<number, string>>{
    0x0001: 'GPS緯度(N/S)', 0x0002: 'GPS緯度', 0x0003: 'GPS経度(E/W)',
    0x0004: 'GPS経度', 0x0005: 'GPS高度基準', 0x0006: 'GPS高度',
    0x0012: 'GPS測地系', 0x001D: 'GPS日付'
  },
  fromJpeg(buf: ArrayBuffer): Record<string, any> | null {
    const dv = new DataView(buf);
    if (dv.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off + 4 < dv.byteLength) {
      if (dv.getUint8(off) !== 0xFF) break;
      const marker = dv.getUint8(off + 1);
      const size = dv.getUint16(off + 2);
      if (marker === 0xE1) {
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
      Exif._readIfd(dv, base, base + sub.gps, le, Exif.GPS_TAGS, g);
      Exif._formatGps(g, out);
    }
    return out;
  },
  _readIfd(dv: DataView, base: number, off: number, le: boolean, dict: Record<number, string>, out: Record<string, any>) {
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
      const v = Exif._value(dv, base, e, type, num, le);
      if (v !== null && v !== undefined && v !== '') out[name] = Exif._pretty(tag, v);
    }
    return links;
  },
  _value(dv: DataView, base: number, entry: number, type: number, num: number, le: boolean) {
    const sizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    const sz = sizes[type];
    if (!sz) return null;
    const total = sz * num;
    let p = entry + 8;
    if (total > 4) {
      p = base + dv.getUint32(entry + 8, le);
      if (p + total > dv.byteLength) return null;
    }
    if (type === 2) {
      let s2 = '';
      for (let i = 0; i < num; i++) {
        const c = dv.getUint8(p + i);
        if (c === 0) break;
        s2 += String.fromCharCode(c);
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
  _pretty(tag: number, v: any) {
    if (tag === 0x0112) {
      return ({ 1: '通常', 3: '180°回転', 6: '時計回り90°', 8: '反時計回り90°' } as Record<number, string>)[v] || v;
    }
    if (tag === 0x829A) return (v < 1 && v > 0) ? ('1/' + Math.round(1 / v) + ' 秒') : (v + ' 秒');
    if (tag === 0x829D) return 'F' + (Math.round(v * 10) / 10);
    if (tag === 0x920A || tag === 0xA405) return (Math.round(v * 10) / 10) + ' mm';
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'number') return Math.round(v * 10000) / 10000;
    return v;
  },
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
    if (g['GPS高度'] !== undefined) out['GPS高度'] = (Math.round(g['GPS高度'] * 100) / 100) + ' m';
    if (g['GPS日付'] !== undefined) out['GPS日付'] = g['GPS日付'];
  }
};

