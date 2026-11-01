// 【追加 0.585】DGN V7 の試験用の小さな見本を作る (tests/fixtures/dgn/)。
//   node tests/fixtures/dgn-make.mjs     (作り直す。中身はいつも同じになる)
// 形式の決まりから組み立てたもので、MicroStation で作ったものではない。実物での確認は別に要る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dgn');
fs.mkdirSync(here, { recursive: true });

const i32 = (v) => { const u = v >>> 0; return [(u >>> 16) & 255, u >>> 24, u & 255, (u >>> 8) & 255]; };
const u16 = (v) => [v & 255, (v >> 8) & 255];
// IEEE → VAX D
function vax(v) {
  if (v === 0) return [0, 0, 0, 0, 0, 0, 0, 0];
  const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, v);
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const sign = hi & 0x80000000, e = ((hi >>> 20) & 0x7ff) - 1023 + 129;
  const vh = ((((hi << 3) | (lo >>> 29)) & 0x7fffff) | (e << 23) | sign) >>> 0, vl = (lo << 3) >>> 0;
  return [(vh >>> 16) & 255, vh >>> 24, vh & 255, (vh >>> 8) & 255, (vl >>> 16) & 255, vl >>> 24, vl & 255, (vl >>> 8) & 255];
}
function tcb(three, subPerMaster, uorPerSub) {
  const b = new Array(1536).fill(0);
  b[0] = three ? 0xc8 : 0x08; b[1] = 9; b[2] = 0xfe; b[3] = 2;
  b.splice(1112, 4, ...i32(subPerMaster)); b.splice(1116, 4, ...i32(uorPerSub));
  b[1120] = 0x6d; b[1121] = 0x20;   // "m "
  b[1214] = three ? 0x40 : 0;
  return b;
}
// 要素 1 件。body は 36 バイト目から。{ color, weight, style, level, comp, attr }
function el(type, body, o = {}) {
  const { level = 1, color = 0, weight = 0, style = 0, comp = false, attr = [], props = 0, deleted = false } = o;
  const words = body.length + 36 + attr.length;
  if (words % 2) throw new Error('奇数の長さ');
  const h = [level | (comp ? 0x80 : 0), type | (deleted ? 0x80 : 0), ...u16(words / 2 - 2), ...new Array(24).fill(0), 0, 0,
    ...u16((body.length + 36 - 32) / 2), ...u16(props | (attr.length ? 0x0800 : 0)), style | (weight << 3), color];
  return [...h, ...body, ...attr];
}
const pad = (a) => (a.length % 2 ? [...a, 0] : a);
const pts = (list) => list.flatMap(i32);
const SJIS_ZUMEN = [0x90, 0x7d, 0x96, 0xca];   // 「図面」の cp932

function make2d() {
  const u = 1000;   // 1 マスター = 1000 UOR
  const r = [tcb(false, 10, 100)];
  // 色表 (型 5・レベル 1): 色 1 = (10, 20, 30)、色 255 = (40, 50, 60)
  const ct = new Array(806 - 36).fill(0); ct[2] = 40; ct[3] = 50; ct[4] = 60; ct[5 + 3] = 10; ct[5 + 4] = 20; ct[5 + 5] = 30;
  r.push(el(5, ct, { level: 1 }));
  r.push(el(3, pts([0, 0, 100 * u, 0]), { level: 2, color: 1, weight: 3, style: 2 }));                     // 線
  r.push(el(3, pts([5 * u, 5 * u, 5 * u, 5 * u]), { level: 2 }));                                           // 点
  r.push(el(3, pts([0, 0, 1, 0]), { level: 9, deleted: true }));                                            // 消された線 (描かない)
  r.push(el(4, [...u16(3), ...pts([0, 10 * u, 50 * u, 10 * u, 50 * u, 20 * u])], { level: 3 }));            // 線列
  const fill = [7, 0x10, ...u16(0x0041), 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];                               // 塗り (色 1)
  r.push(el(6, [...u16(4), ...pts([60 * u, 0, 70 * u, 0, 70 * u, 10 * u, 60 * u, 0])], { level: 3, attr: fill }));   // 塗った形
  // 円 (楕円で軸が同じ)・楕円
  r.push(el(15, [...vax(5 * u), ...vax(5 * u), ...i32(0), ...vax(20 * u), ...vax(30 * u)], { level: 4 }));
  r.push(el(15, [...vax(8 * u), ...vax(4 * u), ...i32(90 * 360000), ...vax(40 * u), ...vax(30 * u)], { level: 4 }));
  // 円弧 0〜90 度・逆回り
  r.push(el(16, [...i32(0), ...i32(90 * 360000), ...vax(10 * u), ...vax(10 * u), ...i32(0), ...vax(70 * u), ...vax(30 * u)], { level: 4 }));
  r.push(el(16, [...i32(90 * 360000), ...i32(0x80000000 | (90 * 360000)), ...vax(10 * u), ...vax(10 * u), ...i32(0), ...vax(90 * u), ...vax(30 * u)], { level: 4 }));
  // 文字: 高さ 2.5 マスター (2.5*1000*1000/6)、幅も同じ、回転 30 度
  const hm = Math.round(2.5 * 1000 * 1000 / 6);
  r.push(el(17, pad([0, 0, ...i32(hm), ...i32(hm), ...i32(30 * 360000), ...pts([0, 50 * u]), SJIS_ZUMEN.length, 0, ...SJIS_ZUMEN]), { level: 5 }));
  // セル: 見出しの後ろに部品 (線)。部品は設計座標のまま
  const cell = [...u16(36 + 8 + 4), ...new Array(14).fill(0), ...pts([0, 0, 0, 0]), ...new Array(16).fill(0), ...pts([0, 0])];
  r.push(el(2, cell, { level: 6 }));
  r.push(el(3, pts([0, 60 * u, 10 * u, 60 * u]), { level: 6, comp: true }));
  // 複合の線: 部品 2 つ
  r.push(el(12, [...u16(0), ...u16(2)], { level: 7 }));
  r.push(el(3, pts([20 * u, 60 * u, 30 * u, 60 * u]), { level: 7, comp: true }));
  r.push(el(3, pts([30 * u, 60 * u, 30 * u, 70 * u]), { level: 7, comp: true }));
  // 曲線 (型 11): 頂点 6 つのうち中の 2 つを通る
  r.push(el(11, [...u16(6), ...pts([40 * u, 60 * u, 41 * u, 60 * u, 42 * u, 60 * u, 50 * u, 65 * u, 51 * u, 65 * u, 52 * u, 65 * u])], { level: 7 }));
  // B スプライン曲線: 2 次 (order 3)、極 3 つ、開いた形
  r.push(el(27, pad([...i32(0), 0x10 | 1, 0, ...u16(3), ...u16(0)]), { level: 8 }));
  r.push(el(21, [...u16(3), ...pts([60 * u, 60 * u, 70 * u, 80 * u, 80 * u, 60 * u])], { level: 8, comp: true }));
  return Buffer.from([...r.flat(), 0xff, 0xff]);
}

function make3d() {
  const u = 1000;
  const r = [tcb(true, 10, 100)];
  r.push(el(3, pts([0, 0, 7 * u, 100 * u, 0, 7 * u]), { level: 1 }));
  r.push(el(4, [...u16(2), ...pts([0, 10 * u, 0, 50 * u, 10 * u, 99 * u])], { level: 2 }));
  // 向きなし (四元数 1,0,0,0) の円
  const qi = [...i32(0x7fffffff), ...i32(0), ...i32(0), ...i32(0)];
  r.push(el(15, [...vax(5 * u), ...vax(5 * u), ...qi, ...vax(20 * u), ...vax(30 * u), ...vax(9 * u)], { level: 3 }));
  // X 軸まわりに 90 度立てた円 → XY では線分に潰れる
  const s = Math.round(0x7fffffff * Math.SQRT1_2);
  const qx = [...i32(s), ...i32(s), ...i32(0), ...i32(0)];
  r.push(el(15, [...vax(5 * u), ...vax(5 * u), ...qx, ...vax(50 * u), ...vax(30 * u), ...vax(0)], { level: 3 }));
  const hm = Math.round(2 * 1000 * 1000 / 6);
  r.push(el(17, pad([0, 0, ...i32(hm), ...i32(hm), ...qi, ...pts([0, 40 * u, 0]), SJIS_ZUMEN.length, 0, ...SJIS_ZUMEN]), { level: 4 }));
  return Buffer.from([...r.flat(), 0xff, 0xff]);
}

for (const [name, data] of [['v7-2d.dgn', make2d()], ['v7-3d.dgn', make3d()]]) {
  fs.writeFileSync(path.join(here, name), data);
  console.log(name, data.length, 'バイト');
}
