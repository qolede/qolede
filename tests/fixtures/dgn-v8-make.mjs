// 【追加 0.592】DGN V8 の試験用の小さな見本を作る (tests/fixtures/dgn/v8-min.dgn)。
//   node tests/fixtures/dgn-v8-make.mjs     (作り直す。中身はいつも同じになる)
// 【変更 0.1114】部品 (obj・gfx・nameAttr・levelObj) と複合文書の組み立て (buildDgnV8) を export し、試験から別の見本を作れるようにした。
//   直に動かしたときだけ v8-min.dgn を書く (中身は 0.1113 までと同じ)
// 形式の決まりから組み立てたもので、MicroStation で作ったものではない。実物での確認は別に要る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dgn');
const w32 = (b, o, v) => b.writeUInt32LE(v >>> 0, o);
const wf = (b, o, v) => b.writeDoubleLE(v, o);

export function obj(type, size, fill, attr) {
  const body = Buffer.alloc(size);
  fill(body);
  const a = attr || Buffer.alloc(0), b = Buffer.concat([body, a]);
  if (b.length % 2) throw new Error('奇数');
  w32(b, 0, type); w32(b, 4, b.length / 2); w32(b, 8, size / 2);
  return b;
}
export function gfx(type, size, fill, o = {}) {
  return obj(type, size, (b) => {
    w32(b, 0x0c, o.level ?? 64);               // レベル
    if (o.props != null) w32(b, 0x28, o.props);   // 【追加 0.1114】属性の語 (0x0080 隠す・0x8000 穴)
    w32(b, 0x2c, 0); w32(b, 0x30, o.weight ?? 0xffffffff); w32(b, 0x34, o.color ?? 0xffffffff);   // By Level
    fill(b);
  });
}
const page = (objs) => {
  const body = Buffer.concat(objs.flatMap((o) => [Buffer.alloc(4), o]));
  const h = Buffer.alloc(16); w32(h, 0, objs.length); w32(h, 4, 3); w32(h, 8, 1); w32(h, 12, objs.length);
  return Buffer.concat([h, deflateSync(body)]);
};
const sj = Buffer.from([0x90, 0x7d, 0x96, 0xca]);
export function nameAttr(s) {
  const nm = Buffer.concat([Buffer.from([0xff, 0xfd]), Buffer.from(s, 'utf16le')]);
  const a = Buffer.alloc(12 + nm.length + (nm.length % 2)); a[0] = a.length / 2 - 1; a[1] = 0x10; a.writeUInt16LE(0x56d2, 2); w32(a, 4, 1); w32(a, 8, nm.length); nm.copy(a, 12);
  return a;
}
const graphics = [
  gfx(3, 0x88, (b) => { wf(b, 0x68, 10); wf(b, 0x70, 10); wf(b, 0x78, 100); wf(b, 0x80, 200); }),
  gfx(4, 0x70 + 48, (b) => { w32(b, 0x68, 3); [0, 0, 100, 0, 100, 100].forEach((v, i) => wf(b, 0x70 + i * 8, v + 10)); }),
  gfx(6, 0x70 + 64, (b) => { w32(b, 0x68, 4); [0, 0, 10, 0, 10, 10, 0, 0].forEach((v, i) => wf(b, 0x70 + i * 8, v + 10)); }),
  gfx(15, 0x90, (b) => { wf(b, 0x68, 50); wf(b, 0x70, 50); wf(b, 0x78, 0); wf(b, 0x80, 210); wf(b, 0x88, 310); }),
  gfx(16, 0xa0, (b) => { wf(b, 0x68, 0); wf(b, 0x70, Math.PI / 2); wf(b, 0x78, 50); wf(b, 0x80, 50); wf(b, 0x88, 0); wf(b, 0x90, 10); wf(b, 0x98, 10); }),
  gfx(17, 0xaa + 4, (b) => {
    b.writeUInt16LE(sj.length, 0x6e);
    const m = 2 * 10 * 1000 / 6; wf(b, 0x70, m); wf(b, 0x78, m);
    wf(b, 0x90, 0); wf(b, 0x98, 10); wf(b, 0xa0, 10);
    sj.copy(b, 0xaa);
  }),
  // 共有セルの配置: 名前 CELL、90 度回して 2 倍、原点 (uor 110,110)。部品の線は (0,0)-(10,0)
  obj(35, 0x100, (b) => {
    w32(b, 0x0c, 64); w32(b, 0x2c, 0); w32(b, 0x30, 0); w32(b, 0x34, 3);
    [0, 2, 0, -2, 0, 0, 0, 0, 2].forEach((v, i) => wf(b, 0xa0 + i * 8, v));
    wf(b, 0x100 - 24, 110); wf(b, 0x100 - 16, 110);
  }, nameAttr('CELL')),
  gfx(35, 0x100, () => {}),     // 定義の無い共有セル (描かない)
  gfx(3, 0x88, (b) => { wf(b, 0x68, 0); wf(b, 0x70, -9e8); wf(b, 0x78, 0); wf(b, 0x80, 9e8); }),   // 無限に伸びた補助線
  gfx(2, 0xc0, () => {}),       // セルの見出し (描かない)
];
// レベルの表: 型 95、名前は属性 0x56d2。flags は 0x28 (0x00200000 表示)。0.1113 までの見本は flags を書いていない
export function levelObj(id, label, { color = 3, weight = 2, flags = null } = {}) {
  const name = Buffer.alloc(24); name[0] = 11; name[1] = 0x10; name.writeUInt16LE(0x56d2, 2); w32(name, 4, 1);
  const nm = Buffer.concat([Buffer.from([0xff, 0xfd]), Buffer.from(label, 'utf16le')]);
  w32(name, 8, nm.length); nm.copy(name, 12);
  return obj(95, 0x68, (b) => { w32(b, 0x0c, 1); w32(b, 0x20, id); if (flags != null) w32(b, 0x28, flags); w32(b, 0x40, 0); w32(b, 0x44, weight); w32(b, 0x48, color); }, name);
}
const level = levelObj(64, '壁');

const cellDef = obj(34, 0x100, (b) => { b.writeUInt32LE((34 | 0x20000000) >>> 0, 0); }, nameAttr('CELL'));
cellDef.writeUInt32LE((34 | 0x20000000) >>> 0, 0);
const cellPart = gfx(3, 0x88, (b) => { wf(b, 0x68, 0); wf(b, 0x70, 0); wf(b, 0x78, 10); wf(b, 0x80, 0); });
cellPart.writeUInt32LE((3 | 0x40000000) >>> 0, 0);
const modelHead = (ltScale) => {   // 型 66: 2D の印、原点 (10,10)、10 UOR = 1 マスター。ltScale があれば +0x130 に図面全体の線種の尺度
  const b = Buffer.alloc(ltScale === undefined ? 0xe8 : 0x138);
  w32(b, 0, 66 | 0x00800000); w32(b, 4, b.length / 2);
  wf(b, 0xc8, 10); wf(b, 0xd0, 10); wf(b, 0xe0, 10);
  if (ltScale !== undefined) wf(b, 0x130, ltScale);
  return deflateSync(b);
};
const mh = modelHead();
const ixBody = (() => {
  const nameB = Buffer.from('my', 'utf16le'), e = Buffer.alloc(32 + nameB.length);
  e.writeUInt16LE(e.length, 0x10); e.writeUInt16LE(nameB.length, 0x12); nameB.copy(e, 32);
  const h = Buffer.alloc(16); w32(h, 0, 0xaa00ba11); w32(h, 4, 4); w32(h, 8, 1);
  return deflateSync(Buffer.concat([h, e]));
})();

/** 複合文書にする。named は名前の頁 (レベルの表・共有セルの定義)、graphics はモデルの図形 */
export function buildDgnV8(named, graphicsList, extra = {}) {
  // ---- 複合文書 (v3、すべて普通の流れにする。小さい流れは 4096 を境に作らない) -----------------------
  const pad = (b) => (b.length % 512 ? Buffer.concat([b, Buffer.alloc(512 - (b.length % 512))]) : b);
  const big = (b) => (b.length < 4096 ? Buffer.concat([b, Buffer.alloc(4096 - b.length)]) : b);   // 普通の流れにするため後ろを埋める
  // 目次の木: 一列に right でつなぐ
  const tree = { name: 'Root Entry', type: 5, kids: [
    { name: 'Dgn~H', data: big(Buffer.from('x')) },
    { name: 'Dgn~S', data: big(Buffer.from('x')) },
    { name: 'Dgn^Ix', kids: [{ name: 'Dgn~Mix', data: big(ixBody) }] },
    { name: 'Dgn^Nm', kids: [{ name: '$1', data: big(page(named)) }] },
    ...(extra.Nmx ? [{ name: 'Dgn^NmA', kids: [{ name: '$1', data: big(extra.Nmx) }] }] : []),
    { name: 'Dgn-Md', kids: [{ name: '#000000', kids: [
      { name: 'Dgn~Mh', data: big((extra.ltScale === undefined ? mh : modelHead(extra.ltScale))) },
      { name: 'Dgn^G', kids: [{ name: '$1', data: big(page(graphicsList)) }] }] }] }] };
  const flat = [];
  (function add(node) {
    const i = flat.push(node) - 1;
    node.id = i;
    (node.kids || []).forEach(add);
    (node.kids || []).forEach((k, j, a) => { k.right = j + 1 < a.length ? a[j + 1].id : 0xffffffff; });
    node.child = node.kids && node.kids.length ? node.kids[0].id : 0xffffffff;
  })(tree);
  let next = 0;
  const chunks = [], fatList = [];
  const place = (buf) => {
    const b = pad(buf), n = b.length / 512, start = next;
    for (let i = 0; i < n; i++) fatList[next + i] = i + 1 < n ? next + i + 1 : 0xfffffffe;
    next += n; chunks.push(b);
    return start;
  };
  for (const n of flat) if (n.data) n.start = place(n.data);
  const dir = Buffer.alloc(flat.length * 128);
  flat.forEach((n, i) => {
    const o = i * 128, nm2 = Buffer.from(n.name, 'utf16le');
    nm2.copy(dir, o); dir.writeUInt16LE(nm2.length + 2, o + 64);
    dir[o + 66] = n.type ?? (n.data ? 2 : 1);
    w32(dir, o + 68, 0xffffffff); w32(dir, o + 72, n.right ?? 0xffffffff); w32(dir, o + 76, n.child);
    w32(dir, o + 116, n.data ? n.start : 0xfffffffe); w32(dir, o + 120, n.data ? n.data.length : 0);
  });
  const dirStart = place(dir);
  const fatSecs = Math.ceil((next + 2) / 127);
  const fatStart = next;
  for (let i = 0; i < fatSecs; i++) fatList[fatStart + i] = 0xfffffffd;
  const fat = Buffer.alloc(fatSecs * 512, 0xff);
  fatList.forEach((v, i) => w32(fat, i * 4, v));
  const head = Buffer.alloc(512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(head);
  head.writeUInt16LE(0x3e, 24); head.writeUInt16LE(3, 26); head.writeUInt16LE(0xfffe, 28); head.writeUInt16LE(9, 30); head.writeUInt16LE(6, 32);
  w32(head, 44, fatSecs); w32(head, 48, dirStart); w32(head, 56, 4096); w32(head, 60, 0xfffffffe); w32(head, 68, 0xfffffffe);
  head.fill(0xff, 76, 512);
  for (let i = 0; i < fatSecs; i++) w32(head, 76 + i * 4, fatStart + i);

  return Buffer.concat([head, ...chunks, fat]);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = buildDgnV8([level, cellDef, cellPart], graphics);
  fs.writeFileSync(path.join(here, 'v8-min.dgn'), file);
  console.log('v8-min.dgn', file.length, 'バイト');
}
