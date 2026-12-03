// 【追加 0.947】試験用の小さな Shapefile (.shp・.dbf) をその場で作る (shapefile-0947.test.ts と見本づくりで使う)
export type Pt = [number, number];
export type ShpRec = null | Pt | Pt[][];   // null = なし、点 1 つ、または部分 (線・輪) の並び

/** 図形の種類 type (1 点・3 線・5 面・8 複数点・13 線 Z など) の .shp を作る */
export function makeShp(type: number, recs: ShpRec[]): Uint8Array {
  const base = type === 0 || type === 31 ? type : type % 10;
  const hasZ = type >= 11 && type <= 18, hasM = (type >= 21 && type <= 28) || hasZ;
  const bodies: Uint8Array[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (p: Pt) => { minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]); maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]); };
  for (const r of recs) {
    if (r === null) { const b = new Uint8Array(4); bodies.push(b); continue; }
    if (base === 1) {
      const p = r as Pt; grow(p);
      const n = 20 + (hasZ ? 8 : 0) + (hasM ? 8 : 0);
      const b = new Uint8Array(n), dv = new DataView(b.buffer);
      dv.setInt32(0, type, true); dv.setFloat64(4, p[0], true); dv.setFloat64(12, p[1], true);
      bodies.push(b); continue;
    }
    const parts = r as Pt[][];
    const pts = parts.flat();
    pts.forEach(grow);
    if (base === 8) {
      const n = 40 + pts.length * 16 + (hasZ ? 16 + 8 * pts.length : 0) + (hasM ? 16 + 8 * pts.length : 0);
      const b = new Uint8Array(n), dv = new DataView(b.buffer);
      dv.setInt32(0, type, true); dv.setInt32(36, pts.length, true);
      pts.forEach((p, i) => { dv.setFloat64(40 + i * 16, p[0], true); dv.setFloat64(48 + i * 16, p[1], true); });
      bodies.push(b); continue;
    }
    const np = parts.length, n = pts.length;
    const types = base === 31 ? 4 * np : 0;
    const at = 44 + 4 * np + types;
    const size = at + n * 16 + (hasZ || base === 31 ? 16 + 8 * n : 0) + (hasM ? 16 + 8 * n : 0);
    const b = new Uint8Array(size), dv = new DataView(b.buffer);
    dv.setInt32(0, type, true); dv.setInt32(36, np, true); dv.setInt32(40, n, true);
    let k = 0;
    parts.forEach((pp, i) => { dv.setInt32(44 + 4 * i, k, true); if (base === 31) dv.setInt32(44 + 4 * np + 4 * i, 2, true); k += pp.length; });
    pts.forEach((p, i) => { dv.setFloat64(at + i * 16, p[0], true); dv.setFloat64(at + 8 + i * 16, p[1], true); });
    bodies.push(b);
  }
  const total = 100 + bodies.reduce((s, b) => s + 8 + b.length, 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setInt32(0, 9994, false); dv.setInt32(24, total / 2, false); dv.setInt32(28, 1000, true); dv.setInt32(32, type, true);
  [minX, minY, maxX, maxY].forEach((v, i) => dv.setFloat64(36 + 8 * i, Number.isFinite(v) ? v : 0, true));
  let off = 100;
  bodies.forEach((b, i) => {
    dv.setInt32(off, i + 1, false); dv.setInt32(off + 4, b.length / 2, false);
    out.set(b, off + 8); off += 8 + b.length;
  });
  return out;
}

export interface DbfF { name: Uint8Array | string; type: string; len: number; dec?: number }
/** .dbf を作る。値は文字コード済みのバイト列か ASCII の文字 */
export function makeDbf(fields: DbfF[], rows: (Uint8Array | string)[][], ldid = 0, deleted: number[] = []): Uint8Array {
  const asB = (v: Uint8Array | string) => typeof v === 'string' ? new TextEncoder().encode(v) : v;
  const headerLen = 32 + 32 * fields.length + 1;
  const recordLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const out = new Uint8Array(headerLen + recordLen * rows.length + 1);
  const dv = new DataView(out.buffer);
  out[0] = 0x03; out[1] = 126; out[2] = 12; out[3] = 3;
  dv.setUint32(4, rows.length, true); dv.setUint16(8, headerLen, true); dv.setUint16(10, recordLen, true);
  out[29] = ldid;
  fields.forEach((f, i) => {
    const p = 32 + 32 * i;
    out.set(asB(f.name).subarray(0, 10), p);
    out[p + 11] = f.type.charCodeAt(0); out[p + 16] = f.len; out[p + 17] = f.dec || 0;
  });
  out[headerLen - 1] = 0x0D;
  rows.forEach((r, i) => {
    let p = headerLen + i * recordLen;
    out[p] = deleted.includes(i) ? 0x2A : 0x20; p++;
    fields.forEach((f, j) => {
      const b = asB(r[j]);
      const cell = new Uint8Array(f.len).fill(0x20);
      if (f.type === 'N' || f.type === 'F') cell.set(b.subarray(0, f.len), Math.max(0, f.len - b.length));   // 数は右寄せ
      else cell.set(b.subarray(0, f.len));
      out.set(cell, p); p += f.len;
    });
  });
  out[out.length - 1] = 0x1A;
  return out;
}
