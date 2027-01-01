// 【追加 0.9901】JWW・JWS のバイトの読みを全部 rust/kernels (jww.rs の jww_read) に移したもの が、
// 0.9851 までの TypeScript (tests/unit/ref/jww-9851-ts.ts に凍結。部品のテープを使わない前の読み) と同じ図面を返すかを比べる。
// 0.6961 の試験 (wasm-kernels-6961) の作りを使い回した。図形・部分図・レイヤ・用紙・_jww・知らせを全部比べる。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_JWW=フォルダー (; 区切り) で実物の .jww・.jws も比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadInsert, CadPolyline, CadText, ParseWarn } from '../../src/cad-engine/common/model';
import * as Ref from './ref/jww-9851-ts';
import { ascii, base, count, cs, d, dw, fullHeader, header, line, newClass, text, w } from './jww-make';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9901) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする) ----
function fingerprint(doc: object, old = false): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (old && _k === 'lineWeightMm') return undefined;
    // 【追加 0.14351】描く順の設定 (値 0 も持つ)・ブロックから展開した印・SXF の線種の形と名前は変えた (jww-14101.test.ts で確かめる)
    if (_k === 'order' || _k === 'jwwInBlock' || _k === 'jwwMark' || _k === 'jwwKeepSize' || _k === 'jwwTextMirror' || /^JWW_SXF\d+$/.test(_k)) return undefined;
    if (_k === 'lineTypeName' && /^JWW_SXF\d+$/.test(String(v))) return '';
    if (_k === 'textBg') return undefined;   // 【追加】値の読み方と増寸法の範囲を変えた (jww-text-bg.test.ts)
    if (_k === 'halfUpright' || _k === 'jwwRefLayer') return undefined;   // 【追加 0.12871】新しく足した印は比べない
    if (_k === 'dashStretch' || _k === 'fitAspect' || _k === 'ampMm' || _k === 'stepMm' || _k === 'dashPrint' || _k === 'screenDash' || _k === 'pointScreen' || _k === 'pointPrint') return undefined;   // 【追加 0.12991】同じ
    // 【変更 0.13261】JWC・JWK の補助線色の画面の色は変えた (jwc-1481.test.ts で確かめる)。前の灰色と今の桃色は比べない
    if (_k === 'jwwScreenColor' && ['#c0c0c0', '#ff80ff'].includes(String((v as { toHex?: () => string } | undefined)?.toHex?.()).toLowerCase())) return undefined;
    if (_k === 'penAttr' && typeof v === 'number' && v >= 0x41 && v <= 0x63) return String(v & ~0x40);   // 【追加 0.12991】線種の 0x40 の位は除く
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return String(v);
    if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return 'bytes:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) { const o: Record<string, unknown> = { cls: v.constructor?.name, ...v }; if (o.isVert) delete o.fitW;
        /* 【変更 0.12991】文字の長さは終点に合わせない (jww-12991.test.ts) */ if (String(o.cls).endsWith('CadText')) { delete o.fitW; delete o.jwwEnd; delete o.halfSp; delete o.fitSp; } return o; }   // 【変更 0.12871】縦字の送りは文字の高さに変えた (jww-12871.test.ts)
    }
    return v;
  };
  const dd = doc as Record<string, unknown>;
  // 【追加 0.14351】ブロックは置いた所で展開するようにしたので (前は一覧の後ろ)、図形の並びは順を問わずに比べる (順は jww-14101.test.ts で確かめる)
  const skip = new Set(['jwwMark', 'jwwKeepSize', 'jwwTextMirror', 'fitW', 'fitSp', 'jwwEnd', 'halfSp', 'jwwInBlock', 'penAttr', 'jwwScreenColor', 'lineWeightMm', 'jwwRefLayer', 'halfUpright', 'lineTypeName']);
  const key = (e: unknown) => String((e as object)?.constructor?.name) + JSON.stringify(e, (k, v) => (skip.has(k) ? undefined : v));
  const sorted = (a: unknown) => { if (Array.isArray(a)) a.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0)); };
  sorted(dd._entities);
  for (const b of Object.values((dd._blocks || {}) as Record<string, { entitiesArr: unknown }>)) sorted(b.entitiesArr);
  for (const l of (dd._paperLayouts || []) as { entitiesArr: unknown }[]) sorted(l.entitiesArr);
  for (const e of (dd._entities as object[]) || []) { seen.add(e); h.update(JSON.stringify({ cls: e.constructor.name, ...e }, rep) + '\n'); }
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(dd)) if (k !== '_entities') rest[k] = dd[k];
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
// 【追加】部分図の文字の［文字も倍率］と大きさを変えない旗、画像の枠の置き直し (0.9851 には無い。jww-block-text.test.ts・jww-block-image.test.ts) は、比べる時は使わない
for (const [proto, key] of [[CadText.prototype, 'jwwKeepSize'], [CadInsert.prototype, 'jwwTextMirror'], [CadPolyline.prototype, 'jwwImage']] as const) Object.defineProperty(proto, key, { get: () => undefined, set: () => {}, configurable: true });
let utf8Docs = 0;
// 【追加 0.10022】部品が文字の高さの直しの倍率を返した図面の数 (偏りを見る)
const scaleTexts0 = JwwReader.scaleTexts;
JwwReader.scaleTexts = (e, k) => { if (k !== 0) seenKinds.scaled++; scaleTexts0(e, k); };
const seenKinds = { rasters: 0, crop: 0, data: 0, marks: 0, overlaps: 0, scaled: 0 };   // 【追加 0.10021】画像の枠の出た図面の数 (偏りを見る)
async function run(f: () => Promise<object>): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { const doc = await f(); if ((doc as { header(): { variables: Record<string, string> } }).header().variables.$JWWTEXTENC === 'UTF-8') utf8Docs++; const rs = (doc as { _sxfRasters?: Array<{ crop?: object; data?: object }> })._sxfRasters; if (rs?.length) { seenKinds.rasters++; if (rs.some(r => r.crop)) seenKinds.crop++; if (rs.some(r => r.data)) seenKinds.data++; } const jj = (doc as { _jww?: { marks?: unknown[]; overlaps?: unknown } })._jww; if (jj?.marks) seenKinds.marks++; if (jj?.overlaps) seenKinds.overlaps++; const old = Number((doc as { header(): { variables: Record<string, string> } }).header().variables.$JWWVERSION) < 600;   /* 【追加 0.13031】古い版は dpi を 300 と見なすので、線の太さは比べない */
    out = 'ok ' + fingerprint(doc, old); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated });
}
async function same(u8: Uint8Array, tag: string, name = 'x.jww') {
  const a = await run(() => JwwReader.parse(u8.slice().buffer, name));
  const b = await run(() => Ref.JwwReader.parse(u8.slice().buffer, name));
  if (a !== b && process.env.KERNELS_DUMP) fs.writeFileSync(process.env.KERNELS_DUMP, u8);   // 違った図面を書き出す (調べる用)
  expect(a, tag).toBe(b);
  return { out: a };
}

// ---- 見本の作り (jww-make の道具で、図形・部分図・画像を混ぜる) ----
const VERSIONS = [230, 300, 351, 420, 600, 700];
const num = () => [0, 1, -1, 12.5, 300, -841.5, 1e6, 1e-9, NaN, Infinity, 1e300, 2 * Math.PI][rnd(12)] * (rnd(3) ? Math.random() : 1);
// 【追加 0.9901】UTF-8 の図面 (文字列がどれも UTF-8 なら読み直す) と、Unicode の印 (FF FF FE) の文字列も混ぜる
let utf8Mode = false;
const u8s = (t: string) => Array.from(new TextEncoder().encode(t));
const sjText = () => utf8Mode ? pick([ascii('ABC'), u8s('日本語の文字'), u8s('あ'), u8s('①ｱ'), [0xe3, 0x81], u8s('\uFEFFx'), []]) : pick([ascii('ABC'), [0x83, 0x65, 0x83, 0x58, 0x83, 0x67], ascii('^@BMa.bmp,10,20'), ascii('1,000'), [], ascii('x'.repeat(260)), [0x81, 0x45, 0x81, 0x45], [0xe3, 0x81, 0x82],
  // 【追加 0.9902】均等割付 (末尾の「・」)・jw_cad の設定の文字 (y=-1000 なら除く)
  [0x41, 0x81, 0x40, 0x42, 0x81, 0x45, 0x81, 0x45], [0x81, 0x40, 0x81, 0x45], ascii('Printer_Orientation = 0'), ascii('View_Direct2d=-1.5'), [...ascii('A = 1'), 0x81, 0x45], ascii('A1 =\t.'), ascii('_A = 1'), ascii('A = 1x'),
  // 【追加 0.9941】特殊文字 (上付き・重ね・書体の途中変更・文字色・効かせない・末尾の縮小)
  ascii('^$3R^!B^/I^_U^-X^#^\\G^&^%N'), ascii('3.4^2*2'), [0x5e, 0x81, 0x9b, 0x5e, 0x24, 0x39], 
  // 【追加 0.10021】画像を置く文字 (同梱・トリミング・壊れた値・画像でない指示) と埋め込み文字の記号
  ascii('^@BM%temp%a.bmp,10,20,0.25,0.1,0.5,0,255,255,255'), ascii('^@BM%TEMP%sub\\A.BMP.gz, 5 ,3'), ascii('^@BM%temp%b.png,1e1,0x10,0,0,2'), ascii('^@BMc:\\img\\p.jpg,10,0'), ascii('^@BM,1,1'), ascii('^@XX,1,2'),
  ascii('^@BM%temp%,3,4'), ascii('^@BMd/,3,4,0,0,1'), ascii('^@BM%temp%a.bmp,Infinity,2'), ascii('^@BM%temp%a.bmp,2,2,-0,0,1'), [0x5e, 0x40, 0x42, 0x4d, 0x83, 0x65, 0x2c, 0x31, 0x2c, 0x32, 0x81, 0x45, 0x81, 0x45],
  ascii('S=%SS'), ascii('&F'), ascii('&fs'), ascii('&f'), ascii('%mm'), ascii('_mm'), ascii('=ma'), ascii('$m'), ascii('%s'), ascii('%S'), ascii('=J3'), ascii('&j'), ascii('m%'), ascii('x_')]);
function cbase(v: number, style = pick([1, 2, 5, 100, 101, 105, 0]), color = pick([1, 2, 10, 100, 9])) {   // 【変更 0.12991】101 以上の色は jww-12991.test.ts
  const b = base({ style, color, layer: rnd(16), group: rnd(16), width: rnd(3) ? 0 : rnd(200) });
  if (v < 351) b.splice(8, 2);   // 線色幅の WORD は Ver3.51 から
  if (rnd(8) === 0) b.splice(b.length - 2, 2, ...w(pick([0x20, 0x8000, 0x8020])));   // 縦字・2.5D の印
  return b;
}
const sen = (v: number) => [...cbase(v), ...d(num()), ...d(num()), ...d(num()), ...d(num())];
/** Unicode の印つきの文字列 (FF FE FF のあとに長さと UTF-16) */
const uniStr = () => { const t = pick(['漢字', '\uFEFF頭', '\uD800x', 'a\u0000\u0000', '']); const u: number[] = []; for (let i = 0; i < t.length; i++) u.push(...w(t.charCodeAt(i))); return [0xff, ...w(0xfffe), t.length, ...u]; };
const mojiU = (v: number) => { const b = text(ascii('Z'), { base: cbase(v), x: num(), y: num(), ex: num(), ey: num(), font: pick(['MS Gothic', '@MS Mincho']) }); b.splice(b.length - 2, 2, ...uniStr()); return b; };
const moji0 = (v: number) => (rnd(6) === 0 ? mojiU(v) : text(sjText(), { base: cbase(v), x: num(), y: pick([num(), -1000]), ex: num(), ey: num(), kind: pick([1, 10001, 20002, 30003]), sx: pick([2.5, -3, 0, num()]), sy: pick([2.5, -3, 0, num()]), rot: num(), font: pick(['MS Gothic', '@MS Mincho', '']) }));
const moji = moji0;
function ten(v: number) {
  // 版 300 より前の点は点コードの欄を読まないように変えたので、比べる図面では線種 100 を使わない (jww-v23.test.ts)
  const style = v >= 300 ? pick([1, 100, 100, 2]) : pick([1, 2]);
  const b = [...cbase(v, style), ...d(num()), ...d(num()), ...dw(rnd(3) ? 0 : 1)];
  if (style === 100) b.push(...dw(pick([0, 1, 5, 11, -1, -7, 99])), ...d(num()), ...d(pick([0, 1, 2])));
  return b;
}
function entity(v: number, k: number): number[] {
  switch (k) {
    case 0: return sen(v);
    case 1: return moji(v);
    case 2: return [...cbase(v), ...d(num()), ...d(num()), ...d(Math.abs(num())), ...d(num()), ...d(num()), ...d(num()), ...d(pick([1, 0.5, num()])), ...dw(rnd(2))];
    case 3: return ten(v);
    case 4: return [...cbase(v, pick([1, 2, 5, 100, 101, 105, 0]) | 0x40), ...d(num()), ...d(num()), ...d(pick([1, 1, 2])), ...d(insertSy), ...d(num()), ...dw(rnd(4))];   // 【変更 0.10022】縦の倍率をそろえる (文字の高さの直し)   // 【変更 0.12871】参照のレイヤを優先する作りは jww-12871.test.ts で確かめる
    case 5: {
      const color = pick([1, 10, 10, 100]); const style = pick([1, 101, 105, 106, 106, 101, 105]);   /* 【変更 0.12991】111 の全円の決め方は jww-12991.test.ts */ const b = [...cbase(v, style, color)];
      // 【追加 0.9902】円のソリッドらしい値 (中心・半径・扁平率・傾き・開始角・円弧角・種類) も混ぜる
      const circ = style > 100 ?   // 【変更 0.12991】形の指定は幅で見るので、前と同じになる値だけにする
         [num(), num(), pick([10, 5, 0, -1, num()]), pick([1, 0.5, 2, 0, num()]), pick([0, 0.3, -1.2, num()]), pick([0, 1, -2, num()]), pick([2 * Math.PI, -Math.PI / 2, 1, 7, 0, NaN, num()]), pick([100, 5, 0, -1, 3, 1])] : null;
      for (let i = 0; i < 8; i++) b.push(...d(circ ? circ[i] : num()));
      if (color === 10) b.push(...dw(pick([0xff, 0x1000000, 0x00ff00]))); return b;
    }
    default: {
      const b = [...cbase(v), ...sen(v), ...moji(v)];
      if (v >= 420) { b.push(...w(0), ...sen(v), ...sen(v)); for (let i = 0; i < 4; i++) b.push(...ten(v)); }
      return b;
    }
  }
}
const NAMES = ['CDataSen', 'CDataMoji', 'CDataEnko', 'CDataTen', 'CDataBlock', 'CDataSolid', 'CDataSunpou'];
/** 図形の並び (クラスの印は MFC の番号の付け方のとおり。空のオブジェクト・覚えていない番号・知らない名前もときどき) */
function objects(v: number, n: number, mfc: { count: number; at: Map<string, number> }): number[] {
  const b: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd(40);
    if (r === 0) { b.push(...w(0)); continue; }   // 空のオブジェクト
    if (r === 1) { b.push(...w(0x8000 | 0x7ff0)); continue; }   // 覚えていない番号
    if (r === 2) { b.push(...newClass('CDataXyz', v)); mfc.at.set('CDataXyz', mfc.count); mfc.count += 2; continue; }
    const k = rnd(7), name = NAMES[k];
    const at = mfc.at.get(name);
    if (at === undefined || rnd(10) === 0) {
      b.push(...newClass(name, v));
      mfc.at.set(name, mfc.count);
      mfc.count += 2;
    } else {
      b.push(...(rnd(6) ? w(0x8000 | at) : [...w(0x7fff), ...dw(0x80000000 + at)]));
      mfc.count += 1;
    }
    b.push(...entity(v, k));
  }
  return b;
}
let insertSy = 1;
   // 【追加 0.10022】図面ごとの部分図の縦の倍率 (ときどきそろえる)
const view = (): [number, number, number] => [pick([1, 1, 0, 2, 0.5, 1e-4, 2e6, NaN, -1, 1 + 1e-12]), pick([0, 0, 10, -20.5, 2e7, Infinity, num()]), pick([0, 0, 5, -1e8, num()])];
function makeJww(): Uint8Array {
  utf8Mode = rnd(4) === 0;
  insertSy = rnd(2) ? pick([1, 1]) : pick([2, 2, 2.0005, 1.0005, 10, NaN, 0, 3]);
  const v = pick(VERSIONS);
  const full = rnd(3) > 0;
  const maxDraw = pick([0, -1, 100]);
  const b: number[] = full ? fullHeader({ lineTypes: maxDraw < 0 && rnd(2) ? { 2: [0x0f0f0f0f, 8, 1, 32] } : undefined, /* 【変更 0.12991】ドット単位の点線の長さは変えた */ version: v, paper: pick([0, 3, 4, 8, 11, 5, 12, 3, 3]), views: rnd(2) ? Array.from({ length: 10 }, view) : undefined, maxDraw, pens: [0, 13, 18, 25, 35, 50, 70, 100, 40, 13], dpiFlag: pick([0, 13, 25]), flags: { 5: rnd(2), 1: rnd(2) }, }) : header(v);
  if (!full) for (let i = 0; i < 200; i++) b.push(rnd(4) ? 0 : rnd(256));   // 見出しの残りの代わり
  const mfc = { count: 1, at: new Map<string, number>() };
  const n = rnd(30);
  b.push(...count(n), ...objects(v, n, mfc));
  // 部分図
  const nb = rnd(4);
  b.push(...count(nb));
  for (let i = 0; i < nb; i++) {
    const at = mfc.at.get('CDataList');
    if (at === undefined || rnd(3) === 0) { b.push(...newClass('CDataList', v)); mfc.at.set('CDataList', mfc.count); mfc.count += 2; } else { b.push(...w(0x8000 | at)); mfc.count++; }
    b.push(...cbase(v), ...dw(rnd(4) ? i : pick([0, 1, 5])), ...dw(0), ...dw(0), ...cs(pick([ascii('BLK' + i), [], [], ascii('BLK0'), ascii('5'), ascii('BLOCK_1'), ascii('01'), ascii('2')])));   // 【変更 0.10021】同じ名前・数の名前も
    const m = rnd(6);
    b.push(...count(m), ...objects(v, m, mfc));
  }
  if (v >= 700) {
    const ni = pick([0, 1, 2, 2, 2, 20000]);
    b.push(...dw(ni));
    for (let i = 0; i < Math.min(ni, 2); i++) { b.push(...cs(ascii(pick(['a.bmp', 'A.BMP.gz', 'x/sub\\a.bmp', 'b.png', 'p.jpg.GZ']))), ...dw(4), 1, 2, 3, 4); }   // 【変更 0.10021】名前を混ぜる
  }
  let u8 = Uint8Array.from(b);
  // 壊す: 途中で切る・バイトを替える
  const r = rnd(6);
  if (r === 0) u8 = u8.slice(0, rnd(u8.length));
  else if (r === 1) for (let i = 0; i < 1 + rnd(4); i++) u8[rnd(u8.length)] = rnd(256);
  return u8;
}
function makeJws(): Uint8Array {
  const v = pick([351, 420, 600, 700]);
  const b: number[] = [...ascii('JwsData.')];
  while (b.length < 200) b.push(0);
  b.push(...dw(v), ...d(num()), ...d(num()));
  for (let g = 0; g < 16; g++) b.push(...d(pick([1, 50, 0])));
  while (b.length < 452) b.push(0);
  const mfc = { count: 1, at: new Map<string, number>() };
  const n = rnd(10);
  b.push(...count(n), ...objects(v, n, mfc), ...count(0));
  return Uint8Array.from(b);
}

describe('wasm-kernels-9901 JWW', () => {
  test('乱数の図面で 0.9851 と同じ', async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const jws = rnd(8) === 0;
      const u8 = jws ? makeJws() : makeJww();
      if ((await same(u8, 'fuzz ' + i, jws ? 'x.jws' : 'x.jww')).out.startsWith('ok')) ok++;
    }
    expect(ok).toBeGreaterThan(N * 0.3);
    expect(utf8Docs).toBeGreaterThan(0);
    process.stderr.write(`jww fuzz: ${N} 個、読めた ${ok}、UTF-8 で読み直した ${utf8Docs / 2}、画像の枠 ${seenKinds.rasters / 2} (トリミング ${seenKinds.crop / 2}・同梱の中身 ${seenKinds.data / 2})、表示の印 ${seenKinds.marks / 2}、重なった文字 ${seenKinds.overlaps / 2}、文字の高さの直し ${seenKinds.scaled}\n`);
  }, 600000);
  test('埋め込み文字の記号の見分け (乱数の字の並び、0.10021)', async () => {
    const A = '&%$_=FfSsPpmM12aJj3GEYydwhHnNx.';
    const v = 700;
    for (let k = 0; k < 200; k++) {
      const b = [...fullHeader({ version: v }), ...count(20)];
      for (let i = 0; i < 20; i++) {
        let t = '';
        for (let n = 1 + rnd(6); n > 0; n--) t += A[rnd(A.length)];
        b.push(...(i ? w(0x8001) : newClass('CDataMoji', v)), ...text(ascii(t)));
      }
      b.push(...count(0), ...dw(0));
      expect((await same(Uint8Array.from(b), 'embed ' + k)).out.startsWith('ok')).toBe(true);
    }
  });
  test('同じ位置の違う文字 (0.10022)', async () => {
    const v = 700;
    const before = seenKinds.overlaps;
    const T = [ascii('A'), ascii('B'), ascii(' A '), ascii('C'), [], ascii('  '), [0x82, 0xa0], ascii('D'), ascii('E')];
    for (let k = 0; k < 300; k++) {
      const n = 2 + rnd(30);
      const b = [...fullHeader({ version: v, states: () => rnd(6) ? 2 : 0 }), ...count(n)];
      for (let i = 0; i < n; i++) {
        const bs = base({ style: 1, color: 1, layer: rnd(2), group: 0, width: 0 });
        b.push(...(i ? w(0x8001) : newClass('CDataMoji', v)), ...text(pick(T), { base: bs, x: pick([0, 1, 1.0004, 0.9996, -0.0004, 2.5]), y: pick([0, 3, 3.0005]), rot: pick([0, 0, 90, -0, 1e-7]) }));
      }
      b.push(...count(0), ...dw(0));
      expect((await same(Uint8Array.from(b), 'overlap ' + k)).out.startsWith('ok')).toBe(true);
    }
    expect(seenKinds.overlaps - before).toBeGreaterThan(100);   // 重なった文字のある図面 (新しい版と控えで 2 つずつ数える)
  });
  test('壊れていない小さな図面', async () => {
    const v = 700;
    const b = [...fullHeader({ version: v }), ...count(3), ...newClass('CDataSen', v), ...line(0, 0, 10, 10), ...newClass('CDataMoji', v), ...text(ascii('ABC')), ...w(0x8001), ...line(1, 1, 2, 2), ...count(0), ...dw(0)];
    const r = await same(Uint8Array.from(b), 'small');
    expect(r.out.startsWith('ok')).toBe(true);
  });
  const dirs = (process.env.KERNELS_JWW || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の JWW・JWS (KERNELS_JWW)', async () => {
    let n = 0;
    for (const dir of dirs) {
      for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
        if (!/\.jw[ws]$/i.test(f)) continue;
        const u8 = new Uint8Array(fs.readFileSync(path.join(dir, f)));
        await same(u8, 'file ' + n + ' ' + f, 'x' + path.extname(f));
        n++;
      }
    }
    process.stderr.write(`jww 実物: ${n} 個\n`);
    expect(n).toBeGreaterThan(0);
  }, 600000);
});

// ---- 【追加 0.9941】JWC (文字の形を部品で決める。0.9902 の jwc.ts と比べる)。【変更 0.9942】JWC・JWK の図形化を全部部品 (jwc_doc.rs) に ----
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { JwkReader } from '../../src/cad-engine/jww/jwk';
import { JwcReader as JwcRef } from './ref/jwc-9902-ts';
import { JwkReader as JwkRef } from './ref/jwk-9911-ts';
import { jwcChanged } from './jwc-changed';
import { jwkF32, jwkI32, makeJwc, makeJwk } from './jwc-make';
describe('wasm-kernels-9941 JWC・JWK', () => {
  // 【追加 0.13271】Shift_JIS として正しくないバイトは Jw_cad の数え方で読むようにしたので、前の読み手が置き換え字を出す入力は比べない (jwc の 0.13271 の試験で確かめる)。単独の 80 (全角の空白になった) も同じ
  //   前の読み手が中で落ちる入力 (TypeError。文字種が表の外の文字など。今の読み手は描かないだけ) も比べない
  const badSjis = async (parse: () => Promise<object>) => {
    try {
      const doc = await parse() as { _entities?: object[]; _paperLayouts?: Array<{ entitiesArr: object[] }>; _sxfRasters?: Array<{ name?: string }> };
      if ((doc._sxfRasters ?? []).some(r => String(r.name ?? '').includes('\uFFFD'))) return true;   // 画像の名前
      return [...(doc._entities ?? []), ...(doc._paperLayouts ?? []).flatMap(l => l.entitiesArr)].some(e => String((e as { txt?: unknown }).txt ?? '').match(/[\uFFFD\u0080]/) !== null);
    } catch (e) { return e instanceof TypeError; }
  };
  const sameJwc = async (u8: Uint8Array, tag: string) => {
    if (jwcChanged(u8)) return '';   // 【追加 0.13031】読み方を変えた所 (ペン番号など) に当たる入力は比べない
    if (await badSjis(() => JwcRef.parse(u8.slice().buffer, 'x.jwc'))) return '';
    // 【変更 0.12991】JWC の文字の置き方 (始点・長さ) は変えたので比べない (jwc-12991.test.ts で確かめる)
    const noPlace = async (p: Promise<object>) => {
      const doc = await p as { _entities?: object[]; _paperLayouts?: Array<{ entitiesArr: object[] }>; _sxfRasters?: Array<{ crop?: object }> };
      for (const r of doc._sxfRasters ?? []) delete r.crop;   // 【追加 0.12991】全体を出すだけの切り抜きは、縦横の比の印 (比べない) に変えた
      for (const e of [...(doc._entities ?? []), ...(doc._paperLayouts ?? []).flatMap(l => l.entitiesArr)]) {
        if (e.constructor.name.endsWith('CadText')) Object.assign(e, { pos: null, alignPt: null, fitW: null });
        const pr = (e as { _props?: { lineWeightMm: number } })._props; if (pr) pr.lineWeightMm = 0;   // 【追加】印刷の線の太さは変えた (jwc-v12.test.ts)
      }
      return doc;
    };
    const a = await run(() => noPlace(JwcReader.parse(u8.slice().buffer, 'x.jwc')));
    const b = await run(() => noPlace(JwcRef.parse(u8.slice().buffer, 'x.jwc')));
    if (a !== b && process.env.KERNELS_DUMP) fs.writeFileSync(process.env.KERNELS_DUMP, u8);
    expect(a, tag).toBe(b);
    return a;
  };
  // 線・円弧のペン番号が 1〜6 でない JWK
  const jwkChanged = (u8: Uint8Array) => {
    if (u8.length < 400) return false;
    const n = String.fromCharCode(...u8.subarray(200, 399)).split('\0')[0].split(',').map(Number);
    for (let i = 0; i < n[0] && 400 + i * 22 + 18 <= u8.length; i++) if (!(u8[400 + i * 22 + 17] >= 1 && u8[400 + i * 22 + 17] <= 6)) return true;
    for (let i = 0; i < n[1] && 400 + n[0] * 22 + i * 32 + 28 <= u8.length; i++) if (!(u8[400 + n[0] * 22 + i * 32 + 27] >= 1 && u8[400 + n[0] * 22 + i * 32 + 27] <= 6)) return true;
    return false;
  };
  const sameJwk = async (u8: Uint8Array, tag: string) => {
    // 【追加 0.12861】見出しの欄が 9 個より少ない JWK は、7・8 個も読むようにしたので比べない (jwc-12861.test.ts で確かめる)
    if (u8.length >= 400 && String.fromCharCode(...u8.subarray(200, 399)).split('\0')[0].split(',').length < 9) return '';
    if (await badSjis(() => JwkRef.parse(u8.slice().buffer, 'x.jwk'))) return '';
    if (jwkChanged(u8)) return '';   // 【追加 0.13871】読み方を変えた所 (ペン 90 以上・文字) に当たる入力は比べない (jwc-13871.test.ts)
    const noText = async (p: Promise<object>) => {   // 文字の長さと字の大きさ (始点と終点の距離に合わせて決める) は比べない (jwk-4521.test.ts)
      const doc = await p as { _entities: object[] };
      for (const e of doc._entities) if (e.constructor.name.endsWith('CadText')) Object.assign(e, { fitW: null, fitSp: null, h: null, wf: null });
      return doc;
    };
    const a = await run(() => noText(JwkReader.parse(u8.slice().buffer, 'x.jwk')));
    const b = await run(() => noText(JwkRef.parse(u8.slice().buffer, 'x.jwk')));
    if (a !== b && process.env.KERNELS_DUMP) fs.writeFileSync(process.env.KERNELS_DUMP, u8);
    expect(a, tag).toBe(b);
    return a;
  };
  const texts = [ascii('^$3R^!B^/I^_U^-X^#^\\G^&^%N'), ascii('3.4^2*2'), ascii('^@BMa.bmp,10,20'), ascii('^@xyz'), ascii('^@BM%temp%a.bmp,10,20,0.25,0.1,0.5'),
    ascii('A\rB\n\nC'), ascii('\r\n'), ascii('x'), [0xb1, 0xb2], ascii('ABC DEF'), ascii('%SS'), [0x82, 0xa0], []];
  const ang = () => pick([0, 90, 45.5, 283.5, 359.99, -30, 720, 360]);
  test('乱数の JWC で 0.9902 と同じ', async () => {
    const n = Number(process.env.KERNELS_FUZZ || 300);
    let ok = 0;
    for (let f = 0; f < n; f++) {
      const ts = Array.from({ length: rnd(6) }, () => ({ s: [rnd(4000), rnd(4000)] as [number, number], e: pick([[rnd(4000), rnd(4000)], [0, 0]]) as [number, number], preset: 1 + rnd(10), layer: rnd(256), bytes: pick(texts) }));   // 【変更 0.12991】JWC の文字種 0 は描かない
      const color = () => pick([1, 2, 5, 4, 1, 3, 6, 2]);   // 【変更 0.13031】0・7 以上は読み方を変えた (jwc-12861.test.ts)
      const lines = Array.from({ length: rnd(5) }, () => [rnd(500) - 50, rnd(500), rnd(500), rnd(500), pick([1, 2, 3, 9, 11, 15, 16, 19, 0x23, 0x40, 0x12]), color(), rnd(256)] as [number, number, number, number, number, number, number]);
      const arcs = Array.from({ length: rnd(4) }, () => { const s = ang(); return { c: [rnd(500), rnd(500)] as [number, number], r: pick([10, 0.5, 100]), fl: pick([10000, 5000, 20000, 10000, 1]), s, e: pick([s, ang(), s + 360]), t: ang(), style: pick([1, 2, 5, 17]), color: color(), layer: rnd(256) }; });
      const points = Array.from({ length: rnd(3) }, () => [rnd(500), rnd(500), rnd(256), color()] as [number, number, number, number]);
      const temps = Array.from({ length: rnd(3) }, () => [rnd(500), rnd(500), rnd(256)] as [number, number, number]);
      const u8 = makeJwc({ texts: ts, lines, arcs, points, temps, paper: pick([0, 1, 2, 3, 4, 8, 9, 10, 11]), write: rnd(256), hiddenLayer: rnd(3) ? undefined : rnd(256), layerName: rnd(2) ? [rnd(256), pick(['ABC', '  x ', '\x83\x65'])] : undefined });
      // 編集・表示の状態を少し乱す (表示のみのレイヤ)
      for (let k = rnd(4); k > 0; k--) u8[1861 + rnd(544)] = pick([0, 1, 2, 3]);
      if (!rnd(8)) u8[2421 + rnd(Math.max(1, u8.length - 2421 - 2304))] ^= 1 << rnd(8);
      if ((await sameJwc(u8, 'jwc ' + f)).startsWith('ok')) ok++;
    }
    expect(ok).toBeGreaterThan(n / 3);
  });
  test('乱数の JWK で 0.9941 と同じ', async () => {
    const n = Number(process.env.KERNELS_FUZZ || 300);
    let ok = 0;
    const v = () => pick([0, 1, -1, 1800, 12.5, NaN, Infinity, 3e38 * 10]);
    for (let f = 0; f < n; f++) {
      const st = () => [pick([1, 2, 3, 11, 17, 0x23]), pick([1, 2, 5, 4, 3, 6, 1, 2]), rnd(256), 0, rnd(256), 0];   // 【変更 0.13871】1〜6 の外は読み方を変えた (jwc-12861.test.ts)
      const lines = Array.from({ length: rnd(4) }, () => [...jwkF32(v(), v(), v(), v()), ...st()]);
      const arcs = Array.from({ length: rnd(4) }, () => { const s = ang(); return [...jwkF32(v(), v(), pick([100, 0, -5, NaN])), ...[pick([10000, 0, 5000, 20000]), 0].map((x, i) => i ? x >> 8 : x & 255), ...jwkI32(Math.round(s * 65536), Math.round(pick([s, ang(), s + 360, 0]) * 65536), Math.round(ang() * 65536)), ...st()]; });
      const points = Array.from({ length: rnd(3) }, () => [...jwkF32(v(), v()), rnd(256), pick([1, 5, 0, 30]), 0, 0]);
      const tx = Array.from({ length: rnd(5) }, () => ({ rec: (ref: number) => [...jwkF32(v(), v(), v(), v()), ...jwkI32(ref), pick([1, 2, 5, 10, 3, 4, 6]), rnd(256), 2, 0], bytes: pick(texts) }));
      let u8 = makeJwk({ lines, arcs, points, texts: tx, scale: pick(['100', '1', '0', '-5', 'x', '1e2', '50.5', '']), name: pick([[], [0x83, 0x65, 0x20], [0x41, 0x42]]), trailing: rnd(4) ? [] : [1, 2, 3] });
      const cut = rnd(10);
      if (cut === 0) u8 = u8.slice(0, 400 + rnd(Math.max(1, u8.length - 400)));
      else if (cut === 1) u8[200 + rnd(30)] = pick([0x2c, 0x41, 0x2d, 0x2e, 0x20, 0x65, 0x09]);
      else if (cut === 2) u8 = u8.slice(0, rnd(400));
      if ((await sameJwk(u8, 'jwk ' + f)).startsWith('ok')) ok++;
    }
    expect(ok).toBeGreaterThan(n / 4);
  });
  test('実物の JWC (KERNELS_JWC)・JWK (KERNELS_JWK)', async () => {
    for (const [env, re, fn] of [['KERNELS_JWC', /\.jw[cw]$/i, sameJwc], ['KERNELS_JWK', /\.jwk$/i, sameJwk]] as const) {
      const dir = process.env[env];
      if (!dir) continue;
      let n = 0;
      for (const f of fs.readdirSync(dir).filter(f => re.test(f))) { await fn(new Uint8Array(fs.readFileSync(path.join(dir, f))), f); n++; }
      process.stderr.write(`${env}: ${n} 個\n`);
    }
  }, 600000);
});

// ---- 【追加 0.9943】用紙への並べ方 (jww_pages.rs) が 0.9942 の TypeScript (控えの createPageLayouts) と同じか ----
import { CadLine as Ln, CadPoint as Pt, CadText as Tx, EntityProperties as EP, Point2D as P2 } from '../../src/cad-engine/common/model';
describe('wasm-kernels-9943 用紙への並べ方', () => {
  const pr = () => EP.of('0', null as never, '', 0.18);
  const lays = (ls: Array<{ entitiesArr: object[]; pBds?: object; frameBds?: object }>, es: object[]) =>
    JSON.stringify(ls.map((l: any) => ({ e: l.entitiesArr.map((x: object) => es.indexOf(x)), b: [l.pBds ?? l.bds ?? null, l.frameBds], same: (() => { const v = Object.values(l).filter(v => v && typeof v === 'object' && 'minX' in (v as object)); return v.length + ':' + (v[0] === v[1]); })(), keys: Object.keys(l), rest: JSON.stringify(l, (k, v) => k === 'entitiesArr' ? undefined : (typeof v === 'number' && Object.is(v, -0) ? '-0' : v)) })));
  test('乱数の図形', () => {
    const n = Number(process.env.KERNELS_FUZZ || 300);
    const sizes: Array<[number, number]> = [[420, 297], [297, 210], [1189, 841]];
    const multi = [0, 0, 0, 0];   // 用紙 0・1・2・3 枚以上の数
    for (let f = 0; f < n; f++) {
      const [W, H] = pick(sizes);
      const es: object[] = [];
      const cols = 1 + rnd(5), rows = 1 + rnd(3), gx = W * pick([1, 1.02, 0.8]), gy = H * pick([1, 1.05, 0.7]);
      const frame = rnd(3) !== 0;
      for (let c = 0; c <= cols && frame; c++) es.push(new Ln(new P2(c * gx + rnd(3), 0), new P2(c * gx, rows * gy), pr()));
      for (let r = 0; r <= rows && frame && rnd(2); r++) es.push(new Ln(new P2(0, r * gy), new P2(cols * gx, r * gy + rnd(2) * 0.5), pr()));
      for (let k = rnd(40); k > 0; k--) {
        const x = rnd(Math.ceil(cols * gx + 400)) - 200, y = rnd(Math.ceil(rows * gy + 400)) - 200;
        const t = rnd(5);
        if (t === 0) es.push(new Pt(new P2(x, y), pr()));
        else if (t === 1) es.push(new Tx(new P2(x, y), 3, 'A', 0, 1, '', 0, 0, null, pr()));
        else if (t === 2 && !rnd(20)) es.push(new Pt(new P2(pick([NaN, 1e300, -1e7, Infinity]), y), pr()));
        else es.push(new Ln(new P2(x, y), new P2(x + rnd(300) - 150, y + pick([0, rnd(300), 0.4])), pr()));
      }
      const a = JwwReader.createPageLayouts(es as never, W, H), b = Ref.JwwReader.createPageLayouts(es as never, W, H);
      expect(lays(a as never, es), 'pages ' + f).toBe(lays(b as never, es));
      multi[Math.min(a.length, 3)]++;
    }
    process.stderr.write(`用紙の数 0/1/2/3+: ${multi.join('/')}\n`);
    expect(multi[2] + multi[3]).toBeGreaterThan(n / 10);
  });
});
