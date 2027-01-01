// 【追加 0.18001】三四郎の貼り付けた物の控えの絵 (EmbedItems/Embedding k/\x03EmbeddedPress)。並びの説明は docs/formats/sanshiro-jsd.md
import { JSD_PRESS_SIDE_PX } from '../../common/limits';
import { metafileSvgSized } from '../common/metafile';

/** 控えの絵の中身 (SVG の文字か BMP のバイト列)。描けない形は null */
export function jsdPress(b: Uint8Array): Uint8Array | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const is = (at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  const svg = (s: string) => new TextEncoder().encode(s);
  if (b.length > 66 && is(0, 'METAFILE')) {   // WMF: +36 幅、+40 高さ (0.01 mm)、+48 から WMF
    const made = metafileSvgSized('wmf', b.subarray(48), dv.getUint32(36, true), dv.getUint32(40, true));
    return made ? svg(made) : null;
  }
  if (b.length < 136 || !is(0, 'JSSnapShot32')) return null;
  const w = dv.getUint32(72, true), h = dv.getUint32(76, true);
  if (!w || !h) return null;
  const end = Math.min(b.length, 128 + dv.getUint32(60, true));
  const color = (at: number) => '#' + [0, 1, 2].map(i => b[at + i]!.toString(16).padStart(2, '0')).join('');
  const out: string[] = [], defs: string[] = [];
  let fill = '#000000', stroke = '', d = '';
  for (let p = 128; p + 8 <= end;) {
    const size = dv.getUint32(p, true), type = dv.getUint32(p + 4, true), q = p + 8, n = size - 8;
    if (size < 8 || p + size > end) break;
    p += size;
    if (type === 0x82 && n >= 18) {   // 塗り: 種類 0 = 色 1 の単色、3 = 濃淡 (+44 始点、+52 終点、+100 区切りの数、+104 から位置 % と色)
      // 【変更 0.14491】濃淡は「色 1 から色 2 へ上から下」ではなく、書いてある始点・終点と区切りのとおりにする
      const stops = dv.getUint16(q + 16, true) === 3 && n >= 104 ? Math.min(dv.getUint32(q + 100, true), 16, (n - 104) >> 3) : 0;
      if (stops) {
        const at = ['x1', 'y1', 'x2', 'y2'].map((a, i) => ' ' + a + '="' + dv.getInt32(q + 44 + i * 4, true) + '"').join('');
        const list = Array.from({ length: stops }, (_, i) => '<stop offset="' + Math.min(dv.getUint32(q + 104 + i * 8, true), 100) / 100 + '" stop-color="' + color(q + 108 + i * 8) + '"/>').join('');
        fill = 'url(#g' + defs.length + ')';
        defs.push('<linearGradient id="g' + defs.length + '" gradientUnits="userSpaceOnUse"' + at + '>' + list + '</linearGradient>');
      } else fill = color(q + 8);
    } else if (type === 0x70 && n >= 16) {
      const width = dv.getUint32(q + 12, true);
      // 【変更 0.18191】画面の 1 画素 (約 0.26 mm。幅の単位は 0.01 mm) より細い縁は、1 画素で描く (薄くにじんで見えなかった)
      stroke = width ? ' stroke="' + color(q + 8) + (width < 26 ? '" stroke-width="1" vector-effect="non-scaling-stroke"' : '" stroke-width="' + width + '"') : '';
    } else if (type === 0x4c) d = '';
    else if (type === 0xd0 && n >= 8) d += 'M' + dv.getInt32(q, true) + ' ' + dv.getInt32(q + 4, true);
    else if (type === 0xd7 && n >= 8) {   // 3 次ベジェ (3 点で 1 区間)
      const count = Math.min(dv.getUint32(q, true), (n - 8) >> 3);
      for (let i = 0; i + 3 <= count; i += 3) d += 'C' + Array.from({ length: 6 }, (_, k) => dv.getInt32(q + 8 + i * 8 + k * 4, true)).join(' ');
    } else if (type === 0xd1) d += 'Z';
    else if (type === 0x65 && n >= 4 && d.startsWith('M')) {
      const op = dv.getUint32(q, true);
      if (op === 0x10) out.push('<path d="' + d + '" fill="' + fill + '" fill-rule="evenodd"/>');
      else if (op === 0x11 && stroke) out.push('<path d="' + d + '" fill="none"' + stroke + '/>');
    } else if (type === 0xc7) return bitmap(b.subarray(q, q + n));
  }
  if (!out.length) return null;
  return svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w / 100 + 'mm" height="' + h / 100 + 'mm" preserveAspectRatio="none">' + (defs.length ? '<defs>' + defs.join('') + '</defs>' : '') + out.join('') + '</svg>');
}

/* 画像の記録 (8 bit の色表の画像) を BMP にする。+40/44 幅と高さ、+84 色表 (B G R 0 × 256)、+1108 画素 (上の行から、行は 4 の倍数) */
function bitmap(b: Uint8Array): Uint8Array | null {
  if (b.length < 1108) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), w = dv.getUint32(40, true), h = dv.getUint32(44, true);
  const size = ((w + 3) & ~3) * h;
  if (!w || !h || w > JSD_PRESS_SIDE_PX || h > JSD_PRESS_SIDE_PX || 1108 + size > b.length) return null;
  const out = new Uint8Array(1078 + size), o = new DataView(out.buffer);
  out.set([0x42, 0x4D]);
  o.setUint32(2, out.length, true); o.setUint32(10, 1078, true); o.setUint32(14, 40, true);
  o.setInt32(18, w, true); o.setInt32(22, -h, true);   // 高さが負 = 上の行から
  o.setUint16(26, 1, true); o.setUint16(28, 8, true); o.setUint32(34, size, true);
  out.set(b.subarray(84, 1108), 54);
  out.set(b.subarray(1108, 1108 + size), 1078);
  return out;
}
