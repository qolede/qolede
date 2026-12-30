// 0.3470 までの office-core/ooxml/flat-opc の partsToZip の ZIP の組み方 (試験 extract-3471 が、common/archive/write の zipStored と同じバイトかを比べる)
import { crc32 } from '../../../src/common/archive/crc32';

export function zipStored3470(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const local: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new Uint8Array(30 + nm.length), hv = new DataView(h.buffer);
    hv.setUint32(0, 0x04034b50, true); hv.setUint16(4, 20, true); hv.setUint16(6, 0x0800, true);   // UTF-8 の名前
    hv.setUint32(14, crc, true); hv.setUint32(18, n, true); hv.setUint32(22, n, true); hv.setUint16(26, nm.length, true);
    h.set(nm, 30);
    const c = new Uint8Array(46 + nm.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, n, true); cv.setUint32(24, n, true); cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true);
    c.set(nm, 46);
    local.push(h, f.data); central.push(c);
    off += h.length + n;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
  const out = new Uint8Array(off + cdSize + 22);
  let p = 0;
  for (const x of [...local, ...central, e]) { out.set(x, p); p += x.length; }
  return out;
}
