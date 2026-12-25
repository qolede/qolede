// 【追加 0.15151】試験用の Outlook のメール (.msg) を組み立てる。複合文書 (CFB、512 バイトの区画) に [MS-OXMSG] の流れを置く。中身は作りもの
const END = 0xfffffffe, FREE = 0xffffffff, FATSECT = 0xfffffffd;

/** tree = { 名前: Buffer (流れ) | { ... } (ストレージ) } を複合文書にする */
export function buildCfb(tree) {
  const entries = [{ name: 'Root Entry', type: 5, data: null, left: FREE, right: FREE, child: FREE, start: END, size: 0 }];
  const order = (a, b) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : 1);
  const add = (dir) => {
    const ids = Object.keys(dir).sort(order).map(name => {
      const v = dir[name], id = entries.length;
      entries.push({ name, type: Buffer.isBuffer(v) ? 2 : 1, data: Buffer.isBuffer(v) ? v : null, v, left: FREE, right: FREE, child: FREE, start: END, size: 0 });
      return id;
    });
    for (const id of ids) if (entries[id].type === 1) entries[id].child = add(entries[id].v);
    const tree2 = (lo, hi) => {
      if (lo >= hi) return FREE;
      const mid = (lo + hi) >> 1, e = entries[ids[mid]];
      e.left = tree2(lo, mid); e.right = tree2(mid + 1, hi);
      return ids[mid];
    };
    return tree2(0, ids.length);
  };
  entries[0].child = add(tree);
  const sectors = [], fat = [], mini = [], miniFat = [];
  const chain = (buf) => {   // 512 バイトの区画に置き、先頭の番号を返す
    if (!buf.length) return END;
    const first = sectors.length, n = Math.ceil(buf.length / 512);
    for (let i = 0; i < n; i++) { const s = Buffer.alloc(512); buf.copy(s, 0, i * 512, (i + 1) * 512); sectors.push(s); fat.push(i === n - 1 ? END : first + i + 1); }
    return first;
  };
  for (const e of entries) {
    if (e.type !== 2) continue;
    e.size = e.data.length;
    if (!e.size) continue;
    if (e.size >= 4096) { e.start = chain(e.data); continue; }
    e.start = mini.length;
    const n = Math.ceil(e.size / 64);
    for (let i = 0; i < n; i++) { const s = Buffer.alloc(64); e.data.copy(s, 0, i * 64, (i + 1) * 64); mini.push(s); miniFat.push(i === n - 1 ? END : e.start + i + 1); }
  }
  const miniStream = Buffer.concat(mini);
  entries[0].size = miniStream.length;
  entries[0].start = chain(miniStream);
  const table = (list) => { const b = Buffer.alloc(Math.ceil(list.length / 128) * 512, 0xff); list.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
  const miniFatBuf = table(miniFat), miniFatStart = chain(miniFatBuf);
  const dir = Buffer.alloc(Math.ceil(entries.length / 4) * 512);
  for (let i = 0; i < dir.length / 128; i++) { const o = i * 128; for (const at of [68, 72, 76]) dir.writeUInt32LE(FREE, o + at); }
  entries.forEach((e, i) => {
    const o = i * 128;
    dir.write(e.name, o, 'utf16le');
    dir.writeUInt16LE((e.name.length + 1) * 2, o + 64);
    dir[o + 66] = e.type; dir[o + 67] = 1;   // 黒
    dir.writeUInt32LE(e.left, o + 68); dir.writeUInt32LE(e.right, o + 72); dir.writeUInt32LE(e.child, o + 76);
    dir.writeUInt32LE(e.type === 1 ? 0 : e.start >>> 0, o + 116);
    dir.writeUInt32LE(e.size, o + 120);
  });
  const dirStart = chain(dir);
  let nfat = 1;
  while (nfat * 128 < sectors.length + nfat) nfat++;
  const fatStart = sectors.length;
  for (let i = 0; i < nfat; i++) fat.push(FATSECT);
  const fatBuf = table(fat);
  for (let i = 0; i < nfat; i++) sectors.push(fatBuf.subarray(i * 512, (i + 1) * 512));
  const head = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(head);
  head.writeUInt16LE(0x3e, 24); head.writeUInt16LE(3, 26); head.writeUInt16LE(0xfffe, 28); head.writeUInt16LE(9, 30); head.writeUInt16LE(6, 32);
  head.writeUInt32LE(nfat, 44); head.writeUInt32LE(dirStart, 48); head.writeUInt32LE(4096, 56);
  head.writeUInt32LE(miniFatStart >>> 0, 60); head.writeUInt32LE(miniFatBuf.length / 512, 64);
  head.writeUInt32LE(END, 68); head.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) head.writeUInt32LE(i < nfat ? fatStart + i : FREE, 76 + i * 4);
  return Buffer.concat([head, ...sectors]);
}

/** 性質の表 (__properties_version1.0)。head = 頭の大きさ (一番上 32・埋め込み 24・宛先と添付 8)、list = [[タグ, 型, 8 バイトの値]] */
export function props(head, list = []) {
  const b = Buffer.alloc(head + list.length * 16);
  list.forEach(([tag, type, value], i) => {
    const o = head + i * 16;
    b.writeUInt32LE((tag * 65536 + type) >>> 0, o);
    if (typeof value === 'bigint') b.writeBigUInt64LE(value, o + 8); else b.writeInt32LE(value, o + 8);
  });
  return b;
}
/** 文字の性質の流れ。001F = UTF-16 */
export const uni = (tag, s) => ({ ['__substg1.0_' + tag + '001F']: Buffer.from(s, 'utf16le') });
export const bin = (tag, b) => ({ ['__substg1.0_' + tag + '0102']: Buffer.from(b) });
export const PROPS = '__properties_version1.0';
export const recip = (n) => '__recip_version1.0_#' + n.toString(16).toUpperCase().padStart(8, '0');
export const attach = (n) => '__attach_version1.0_#' + n.toString(16).toUpperCase().padStart(8, '0');
