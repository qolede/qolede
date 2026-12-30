// 【追加 0.10051】DXF の図形の読みを rust/kernels に移す (段 D1〜D6) 前の TypeScript (tests/unit/ref/dxf-ts に凍結) と、今の src の
//   DxfReader が同じ図面を返すかを比べる。図形・ブロック・画層・線種・用紙・ヘッダー・知らせ (ParseWarn) を全部比べる。
//   ・乱数で作った図面 (dxf-make の道具。テキスト・バイナリ・R14 より前のバイナリ、Shift_JIS・UTF-8、壊れた値)
//   ・KERNELS_DXF=フォルダー (; 区切り) の実物の .dxf と、それを壊したもの (見本はリポジトリに入れない)
//   回数は KERNELS_FUZZ (既定 600)、種は KERNELS_SEED。KERNELS_DUMP=ファイル で違った図面を書き出す。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { ParseWarn } from '../../src/cad-engine/common/model';
import * as Ref from './ref/dxf-ts/dxf';
import { DxfMaker, toBinary, toText } from './dxf-make';

const N = Number(process.env.KERNELS_FUZZ || 600);
let seed = Number(process.env.KERNELS_SEED || 9961) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする。同じ物を 2 度指すのも区別する) ----
function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new Map<object, number>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return String(v);
    if (typeof v === 'function') return 'fn';
    if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return 'bytes:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (v && typeof v === 'object') {
      const s = seen.get(v);
      if (s !== undefined) return '[seen ' + s + ']';
      seen.set(v, seen.size);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (v instanceof WeakMap || v instanceof WeakSet) return 'weak';
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  const dd = doc as Record<string, unknown>;
  const ents = (dd._entities as object[]) || [];
  for (const e of ents) h.update(JSON.stringify(e, rep) + '\n');
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(dd)) if (k !== '_entities') rest[k] = dd[k];
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
async function run(f: () => Promise<object>): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(await f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, proxies: ParseWarn.proxies, truncated: ParseWarn.truncated });
}
const stats = { ok: 0, err: 0, ents: 0 };
async function same(u8: Uint8Array, tag: string, name = 'x.dxf') {
  const t0 = performance.now();
  if (process.env.KERNELS_TRACE) process.stderr.write('start ' + tag + '\n');
  const a = await run(() => DxfReader.parse(u8.slice().buffer, name));
  const b = await run(() => Ref.DxfReader.parse(u8.slice().buffer, name));
  if (a !== b && process.env.KERNELS_DUMP) fs.writeFileSync(process.env.KERNELS_DUMP, u8);   // 違った図面を書き出す (調べる用)
  expect(a, tag).toBe(b);
  if (a.startsWith('ok')) stats.ok++; else stats.err++;
  if (performance.now() - t0 > 3000) process.stderr.write(`slow ${tag}: ${Math.round(performance.now() - t0)} ms\n`);
}

/** 乱数の図面 1 つ (書き方も選ぶ) */
function makeDoc(i: number): Uint8Array {
  const kind = rnd(10);
  const m = new DxfMaker(rnd, { sjis: kind === 1 || kind === 2, utf8: kind === 3, weird: [3, 8, 30][rnd(3)] });
  const pairs = m.doc();
  if (kind === 4) return toBinary(pairs);
  if (kind === 5) return toBinary(pairs, true);
  const u8 = toText(pairs, rnd, { nl: ['\n', '\r\n', '\r\n', '\n'][i & 3], pad: rnd(3) === 0, lower: rnd(4) === 0 });
  return mutate(u8, kind === 6 ? 2 : 0);
}
/** バイトを壊す (切る・1 バイト変える・行を消す) */
function mutate(u8: Uint8Array, times: number): Uint8Array {
  let b = u8;
  for (let t = 0; t < times; t++) {
    const k = rnd(3);
    if (k === 0 && b.length > 10) b = b.subarray(0, rnd(b.length));
    else if (k === 1 && b.length) { b = b.slice(); b[rnd(b.length)] = rnd(256); }
    else if (b.length > 4) { const s = rnd(b.length), e = Math.min(b.length, s + rnd(64)); const c = new Uint8Array(b.length - (e - s)); c.set(b.subarray(0, s)); c.set(b.subarray(e), s); b = c; }
  }
  return b;
}


/** 【追加 0.10051】文字コードの決め方を狙った小さな図面 (コードページの書き方・BOM・字の並び・壊れた UTF-8・バイナリの $ACADVER) */
const CP = ['ANSI_932', 'ansi_932', 'ANSI_ANSI_932', 'DOS932', 'dos936', '0932', '00000000000000000000950', '932', 'ANSI_1252', 'ASCII', 'ascii', 'X3.4-1968', 'US-ASCII', 'UTF8',
  'utf-8', ' UTF8 ', 'ANSI_1250', 'ANSI_1251', 'ANSI_874', 'ANSI_936', 'ANSI_949', 'ANSI_950', 'ANSI_1361', 'ISO8859-1', 'ISO_8859_5', 'iso-8859-9', 'ISO88599', 'ISO8859-0',
  'MAC-ROMAN', 'MACINTOSH', 'DOS866', 'SJIS', 'Shift-JIS', 'EUC-JP', 'GB2312', 'BIG5', 'JOHAB', 'KSC5601', 'xx', '', ' ', '\u00a0ANSI_932\u3000', 'ansı_932', 'ſjis', 'ß', '１２５２', '1e3', '-932'];
const BODY: number[][] = [[0x41, 0x42], [0xe9], [0xe3, 0x81, 0x82], [0xe3, 0x81], [0x93, 0xb9, 0x98, 0x48], [0x82, 0xa0, 0x82, 0xa2], [0xb1], [0xef, 0xbf, 0xbd], [0xf0, 0x9f, 0x98, 0x80],
  [0xed, 0xa0, 0x80], [0xc0, 0xaf], [0xf4, 0x90, 0x80, 0x80], [0x80], [0xff], [0x81, 0x7f], [0xa0], [0xe2, 0x80, 0xa8], [0xc2, 0x85], [0xef, 0xbb, 0xbf], [0x8a, 0xbf, 0x5c]];
function encDoc(): Uint8Array {
  const out: number[] = [];
  const asc = (t: string) => { for (const b of new TextEncoder().encode(t)) out.push(b); };
  const ws = () => ['', ' ', '  ', '\t', '\u00a0', '\u3000', '\ufeff'][rnd(7)];
  const nl = ['\n', '\r\n'][rnd(2)];
  if (rnd(6) === 0) out.push(0xef, 0xbb, 0xbf);
  if (rnd(4)) {
    asc('  0' + nl + 'SECTION' + nl + '  2' + nl + 'HEADER' + nl);
    const n = 1 + rnd(3);
    for (let i = 0; i < n; i++) {
      asc(ws() + '9' + ws() + nl + ws() + ['$DWGCODEPAGE', '$dwgcodepage', '$DwgCodePage', '$DWGCODEPAGEX', 'x$DWGCODEPAGE'][rnd(5)] + ws() + nl);
      asc(ws() + ['3', '3', '1', '30'][rnd(4)] + ws() + nl + ws() + CP[rnd(CP.length)] + ws() + nl);
      if (rnd(2)) asc('  9' + nl + '$ACADVER' + nl + '  1' + nl + ['AC1015', 'AC1021', 'AC1032', 'ac1024'][rnd(4)] + nl);
    }
    asc('  0' + nl + 'ENDSEC' + nl);
  }
  asc('  0' + nl + 'SECTION' + nl + '  2' + nl + 'ENTITIES' + nl + '  0' + nl + 'TEXT' + nl + '  8' + nl + '0' + nl + ' 10' + nl + '1' + nl + ' 20' + nl + '2' + nl + ' 40' + nl + '1' + nl + '  1' + nl);
  const m = rnd(4);
  for (let i = 0; i < m; i++) out.push(...BODY[rnd(BODY.length)]);
  asc(nl + '  0' + nl + 'ENDSEC' + nl + '  0' + nl + 'EOF' + nl);
  return Uint8Array.from(out);
}
/** バイナリ DXF の HEADER の $ACADVER・$DWGCODEPAGE */
function encBinary(): Uint8Array {
  const m = new DxfMaker(rnd, { sjis: rnd(2) === 0 });
  const head = [{ c: 0, v: 'SECTION' }, { c: 2, v: 'HEADER' }];
  const n = rnd(4);
  for (let i = 0; i < n; i++) {
    const k = rnd(4);
    if (k === 0) head.push({ c: 9, v: '$ACADVER' }, { c: 1, v: ['AC1015', 'AC1021', ' ac1027 ', 'AC10211', 'AC1009'][rnd(5)] });
    else if (k === 1) head.push({ c: 9, v: ' $DWGCODEPAGE' }, { c: 3, v: CP[rnd(CP.length)] });
    else if (k === 2) head.push({ c: 9, v: '$DWGCODEPAGE' }, { c: [70, 40, 160, 290, 310][rnd(5)], v: String(rnd(2000)) });
    else head.push({ c: 9, v: '$X' }, { c: 1, v: 'y' });
  }
  const pairs = [...head, { c: 0, v: 'ENDSEC' }, ...m.entities(), { c: 0, v: 'EOF' }];
  return toBinary(pairs, rnd(3) === 0);
}

describe('DXF の読み (src) が凍結した TS (ref/dxf-ts) と同じ図面を返す', () => {
  test(`乱数の図面 ${N} 個`, async () => {
    for (let i = 0; i < N; i++) await same(makeDoc(i), 'fuzz #' + i);
    process.stderr.write(`dxf fuzz: ok ${stats.ok} err ${stats.err}\n`);
    expect(stats.ok).toBeGreaterThan(N / 2);
  }, 600_000);

  test('用紙空間の組み立て (用紙のブロックのビューポート・LAYOUT の用紙とブロックの結び付け)', async () => {
    // 【追加 0.10859】乱数の図面では LAYOUT の 330 が用紙のブロックを指すことがまれなので、狙った図面でも比べる
    const vp = (id: number, x: number) => ['0', 'VIEWPORT', '8', '0', '67', '1', '10', String(x), '20', '100', '40', '200', '41', '150', '68', '1', '69', String(id), '12', '5', '22', '5', '17', '0', '27', '0', '45', '50', '51', '0', '90', '0'];
    const line = ['0', 'LINE', '8', '0', '67', '1', '10', '0', '20', '0', '11', '420', '21', '297'];
    for (const [br0, br1, tab0, tab1, model] of [['1A', '1B', '1', '2', 'Model'], ['1B', '1A', '2', '1', 'Layout9'], ['1A', 'ZZ', '0', '0', 'Model'], ['1a', '1b', '3', '-1', 'MODEL']]) {
      const t = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'BLOCK_RECORD',
        '0', 'BLOCK_RECORD', '5', '1A', '2', '*Paper_Space', '0', 'BLOCK_RECORD', '5', '1B', '2', '*Paper_Space0', '0', 'ENDTAB', '0', 'ENDSEC',
        '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '2', '*Paper_Space0', '70', '0', '10', '0', '20', '0', ...vp(1, 0), ...vp(2, 50), ...vp(3, 80), ...line, '0', 'ENDBLK', '0', 'ENDSEC',
        '0', 'SECTION', '2', 'ENTITIES', ...vp(1, 0), ...vp(2, 60), ...line, '0', 'ENDSEC',
        '0', 'SECTION', '2', 'OBJECTS',
        '0', 'LAYOUT', '5', '30', '100', 'AcDbPlotSettings', '40', '5', '41', '6', '42', '7', '43', '8', '44', '420', '45', '297', '72', '1', '73', '1', '100', 'AcDbLayout', '1', 'Layout1', '71', tab0, '330', br0,
        '0', 'LAYOUT', '5', '31', '100', 'AcDbPlotSettings', '44', '841', '45', '594', '100', 'AcDbLayout', '1', 'Layout2', '71', tab1, '330', br1,
        '0', 'LAYOUT', '5', '32', '100', 'AcDbPlotSettings', '44', '1', '45', '1', '100', 'AcDbLayout', '1', model, '71', '0', '330', '1A',
        '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
      await same(new TextEncoder().encode(t), 'paper ' + br0 + br1 + model);
    }
  });

  test(`OBJECTS の描く順・切り抜き・地理的位置・図面のプロパティと ACDSDATA ${N} 個`, async () => {
    // 【追加 0.10860】乱数の図面では表が図形・挿入・空間を指すことがまれなので、空間とブロックと挿入をそろえた図面で比べる
    for (let i = 0; i < N; i++) {
      const m = new DxfMaker(rnd, { sjis: false, utf8: rnd(4) === 0, weird: 8 });
      m.brH = ['1F', '1E', '30']; m.entH = ['40', '41', '42', '43', '31', '32']; m.insH = ['42', '43'];
      m.handles.push(...m.entH, ...m.brH);
      const P = (c: number, v: string | number) => ({ c, v: String(v) });
      const solid = (h: string, x: number) => [P(0, 'SOLID'), P(5, h), P(8, 'L' + x), P(10, x), P(20, 0), P(11, x + 10), P(21, 0), P(12, x), P(22, 10), P(13, x + 10), P(23, 10)];
      const ins = (h: string, x: number) => [P(0, 'INSERT'), P(5, h), P(8, '0'), P(2, 'BK'), P(10, x), P(20, 0), P(41, 2), P(42, 2)];
      const objs = [];
      for (let k = 1 + rnd(5); k > 0; k--) objs.push(...pick([() => m.sortents(), () => m.xclip(), () => m.xclip(), () => m.geodata(), () => m.dwgprops()])());
      const pairs = [
        ...m.section('TABLES', [P(0, 'TABLE'), P(2, 'BLOCK_RECORD'), P(0, 'BLOCK_RECORD'), P(5, '1F'), P(2, pick(['*Model_Space', '*MODEL_SPACE'])), P(0, 'BLOCK_RECORD'), P(5, '1E'), P(2, '*Paper_Space'),
          P(0, 'BLOCK_RECORD'), P(5, '30'), P(2, pick(['BK', 'bk'])), P(0, 'ENDTAB')]),
        ...m.section('BLOCKS', [P(0, 'BLOCK'), P(8, '0'), P(2, 'BK'), P(70, 0), P(10, 0), P(20, 0), ...solid('31', 0), ...solid('32', 5), P(0, 'ENDBLK')]),
        ...m.section('ENTITIES', [...solid('40', 0), ...solid('41', 5), ...ins('42', 100), ...ins('43', 200), ...(rnd(3) ? [] : solid('44', 9).concat([P(67, 1)]))]),
        ...m.section('OBJECTS', objs),
        ...(rnd(3) ? [] : m.acds()), P(0, 'EOF')];
      const u8 = rnd(5) === 0 ? toBinary(pairs) : toText(pairs, rnd, {});
      await same(rnd(8) === 0 ? mutate(u8, 1) : u8, 'objects #' + i);
      // ACDSDATA の中身は 3D のソリッドが指すときだけ図面に出るので、引ける表も比べる
      const acds = (R: unknown) => { const m = (R as { _acds: Map<string, Uint8Array> | null })._acds; return m ? [...m].map(([h, b]) => h + ':' + sha(b)).join(',') : 'null'; };
      expect(acds(DxfReader), 'acds #' + i).toBe(acds(Ref.DxfReader));
    }
  }, 600_000);

  test('円弧に沿う文字の角度が壊れていても読み終わる (0.10041 までは止まった)', async () => {
    for (const a of ['1e300', '-1e300', '1e20', 'inf', '1e400']) {
      const t = ['0', 'SECTION', '2', 'ENTITIES', '0', 'ARCALIGNEDTEXT', '8', '0', '1', 'ABC', '10', '0', '20', '0', '40', '5', '42', '1', '50', a, '51', '10', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
      await same(new TextEncoder().encode(t), 'arc ' + a);
    }
  });
  test('コードページの名前 → 文字コード (dxfCharset) が凍結した TS と同じ', () => {
    const bits = [...CP, 'ANSI_', 'DOS', 'ISO', '8859', '-', '_', '0', '9', '1', ' ', '\u00a0', 'ı', 'ß', 'a', 'X', '\ud800'];
    for (let i = 0; i < N * 5; i++) {
      let t = '';
      for (let n = 1 + rnd(4); n > 0; n--) t += bits[rnd(bits.length)];
      expect(DwgHelpers.dxfCharset(t), JSON.stringify(t)).toBe(Ref.dxfCharset(t));
    }
    for (const v of [null, undefined, 0, 932, 1252, 1361, ''] as const) expect(DwgHelpers.dxfCharset(v)).toBe(Ref.dxfCharset(v));
  });
  test(`文字コードの決め方 ${N * 2} 個`, async () => {
    for (let i = 0; i < N * 2; i++) await same(i & 3 ? encDoc() : encBinary(), 'enc #' + i);
  }, 600_000);

  // 【追加 0.10052】節に分ける所 (dxf_doc.rs の dxf_doc_split) を狙った群コードの列。名前に Object.prototype の名前・数の名前・同じ名前・空、
  //   ENDSEC の無いまま次の SECTION・EOF・途中で終わる・断面の図形 (0 SECTION の次が 2 でない)・-0 と NaN の群コード・前後の空白を入れる
  const SEC_NAMES = ['HEADER', 'ENTITIES', 'BLOCKS', 'OBJECTS', 'TABLES', ' ENTITIES ', 'ENT{TIES', '', ' ', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '0', '1', '10', '01', '4294967294', '4294967295', 'length', 'x'.repeat(50), '日本😀'.repeat(9), 'ACDSDATA'];
  test(`節の切り分け ${N * 4} 列`, () => {
    const warns = () => ParseWarn.samples.map(String).join('\n');
    for (let i = 0; i < N * 4; i++) {
      const codes: { code: number; value: string }[] = [];
      for (let k = rnd(40); k > 0; k--) {
        const r = rnd(12);
        if (r < 3) codes.push({ code: pick([0, 0, -0, 0]), value: pick(['SECTION', ' SECTION', 'SECTION ', 'ENDSEC', 'EOF', 'LINE', 'section']) });
        else if (r < 5) codes.push({ code: pick([2, 2, 2, 3]), value: pick(SEC_NAMES) });
        else codes.push({ code: pick([1, 8, 10, NaN, 70, -0, 1e10, 2.5, 999]), value: pick(['a', '', ' x ', 'SECTION', 'ENDSEC', '2']) });
      }
      ParseWarn.reset();
      const a = DxfReader.splitCodes(codes).sections, wa = warns(), ta = ParseWarn.truncated;
      ParseWarn.reset();
      const b = (Ref.DxfReader as unknown as { splitSections(c: object[]): Record<string, object[]> }).splitSections(codes), wb = warns(), tb = ParseWarn.truncated;
      const tag = 'split #' + i + ' ' + JSON.stringify(codes);
      if (codes.some(c => c.code === 0 || c.code === 2) && codes.some(c => c.value === '__proto__')) continue;   // 前の実装の sections['__proto__'] = … は入れ物の原型を替えてしまう (JS の癖) ので比べない
      expect(Object.keys(a), tag).toEqual(Object.keys(b));
      for (const k of Object.keys(b)) { expect(a[k].length, tag + ' ' + k).toBe(b[k].length); for (let j = 0; j < a[k].length; j++) expect(a[k][j] === b[k][j], tag + ' ' + k + ' ' + j).toBe(true); }
      expect(wa, tag).toBe(wb);
      expect(ta, tag).toBe(tb);
    }
  });

  // 【追加 0.10052】図形とブロックの記録の切り分け (dxf_doc.rs の dxf_doc_ents・dxf_doc_blocks) を狙った ENTITIES・BLOCKS。POLYLINE の中の POLYLINE・
  //   ほかの図形、VERTEX の無い POLYLINE・SEQEND の無いもの、60 と 67 (数の書き方も)、102 の群 (閉じないもの・中の 0)、種類が空の図形、
  //   用紙空間のビューポート、名前・基点の無いブロック・外部参照 (70 の 4・8 と 1)・ENDBLK の無いブロックを入れる
  test(`図形とブロックの記録の切り分け ${N} 個`, async () => {
    const num = () => pick(['0', '1', '-1', '2.5', '1e3', '', 'nan', ' 3 ', '0x10', '-0']);
    const flag = () => pick(['0', '1', '01', ' 1', '1.9', '0x1', '', 'x', '8', '64', '16', '192', '128', '9', '65']);
    const ent = (): [number, string][] => {
      const t = pick(['LINE', 'LINE', 'CIRCLE', 'POLYLINE', 'POLYLINE', 'VERTEX', 'SEQEND', 'VIEWPORT', '', ' ', 'TEXT', 'POINT', ' POLYLINE ', 'polyline', 'INSERT']);
      const out: [number, string][] = [[pick([0, 0, 0, -0]), t]];
      for (let k = rnd(8); k > 0; k--) {
        const r = rnd(14);
        if (r === 0) out.push([102, pick(['{ACAD_REACTORS', ' {X', '}', '{', 'x'])]);
        else if (r === 1) out.push([67, flag()]);
        else if (r === 2) out.push([60, flag()]);
        else if (r < 6) out.push([pick([70, 71, 72, 40, 41, 42]), flag()]);
        else if (r < 10) out.push([pick([10, 20, 30, 11, 21]), num()]);
        else out.push([pick([8, 1, 330, 5, 62]), pick(['0', 'A', 'L1', '7'])]);
      }
      return out;
    };
    for (let i = 0; i < N; i++) {
      const pairs: [number, string][] = [[0, 'SECTION'], [2, 'BLOCKS']];
      for (let b = rnd(4); b > 0; b--) {
        pairs.push([0, pick(['BLOCK', 'BLOCK', ' BLOCK'])]);
        for (let k = rnd(7); k > 0; k--) { const c = pick([2, 2, 70, 1, 10, 20, 8, 3]); pairs.push([c, c === 2 ? pick(['B1', '*Paper_Space', '', ' B2 ', '*D1']) : c === 70 ? flag() : c === 1 ? pick(['x.dwg', '']) : num()]); }
        for (let k = rnd(5); k > 0; k--) pairs.push(...ent());
        if (rnd(8)) pairs.push([0, pick(['ENDBLK', 'ENDBLK', ' ENDBLK'])]);
      }
      pairs.push([0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']);
      for (let k = rnd(14); k > 0; k--) pairs.push(...ent());
      if (rnd(6)) pairs.push([0, 'ENDSEC']);
      if (rnd(4)) pairs.push([0, 'EOF']);
      const text = pairs.map(([c, v]) => (Object.is(c, -0) ? '-0' : String(c)) + '\n' + v).join('\n') + '\n';
      await same(new TextEncoder().encode(text), 'rec #' + i);
      if (i % 4 === 0) await same(toBinary(pairs.map(([c, v]) => ({ c: Object.is(c, -0) ? 0 : c, v }))), 'rec-bin #' + i);
    }
  }, 600_000);

  // 【追加 0.10621】HEADER と表 (LAYER・LTYPE・STYLE・BLOCK_RECORD) の読み (dxf_tables.rs) を狙った図面。数の書き方 (NaN・Infinity・長い桁・16 進)・
  //   大文字にすると変わる字・同じ名前・ENDTAB の無い表・TABLE の次が 2 でないもの・拡張データの透明度と書体名を入れ、図面と読み手の表 (_textStyles など) を比べる
  test(`HEADER と表 ${N} 個`, async () => {
    const nums = ['0', '1', '-1', '7', '256', '-7', '', 'x', '1e3', '0x10', ' 5 ', '9'.repeat(400), '33554432', '-0', '4', '5', '12', '2.5', 'Infinity', '-Infinity', '1e400', '0.5', '99', '100', '84.9', '-85'];
    const names = ['0', 'A', 'a', 'Defpoints', 'DEFPOINTS', 'straße', 'ıx', 'ſ', '日本', ' B ', '', 'STANDARD', 'Vert', '10', '*Model_Space', '*Paper_Space'];
    const statics = (R: unknown) => { const r = R as Record<string, unknown>; return JSON.stringify([r._textStyles, r._verticalStyles, r._layerHandles, r._blockRecHandles].map(x => x instanceof Map ? [...x] : x instanceof Set ? [...x] : x)); };
    for (let i = 0; i < N; i++) {
      const p: [number, string][] = [[0, 'SECTION'], [2, 'HEADER']];
      for (let k = rnd(6); k > 0; k--) { p.push([9, pick(['$LTSCALE', '$ATTMODE', '$DIMTXT', '', ' $X ', '$PDMODE'])]); for (let m = rnd(3); m > 0; m--) p.push([pick([1, 40, 70, 10, 20]), pick(nums)]); }
      p.push([0, 'ENDSEC'], [0, 'SECTION'], [2, 'TABLES']);
      for (let t = rnd(5); t > 0; t--) {
        const tab = pick(['LAYER', 'LTYPE', 'STYLE', 'BLOCK_RECORD', 'LAYER', 'STYLE']);
        p.push([0, 'TABLE'], [rnd(6) ? 2 : 5, rnd(8) ? tab : tab.toLowerCase()]);
        for (let e = rnd(5); e > 0; e--) {
          p.push([0, rnd(10) ? tab : 'X']);
          for (let k = rnd(9); k > 0; k--) {
            const c = pick([2, 2, 5, 105, 62, 420, 290, 370, 70, 6, 49, 49, 41, 50, 3, 1001, 1071, 1000, 999, 1070]);
            p.push([c, c === 2 || c === 6 ? pick(names) : c === 5 || c === 105 ? pick(['1A', '1a', 'ff', '', ' 2B ']) : c === 1001 ? pick(['AcCmTransparency', 'ACAD', 'acad', 'X']) : c === 3 ? pick(['arial.ttf', 'romans.shx', 'msgothic.ttc', '', 'Times New Roman.ttf']) : c === 1000 ? pick(['Arial', 'ＭＳ ゴシック', '', '@MS Mincho']) : pick(nums)]);
          }
        }
        if (rnd(6)) p.push([0, 'ENDTAB']);
      }
      p.push([0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']);
      for (let k = rnd(4); k > 0; k--) p.push([0, pick(['TEXT', 'MTEXT', 'LINE'])], [8, pick(names)], [7, pick(names)], [10, '0'], [20, '0'], [11, '1'], [21, '1'], [40, '2'], [1, 'ab']);
      p.push([0, 'ENDSEC'], [0, 'EOF']);
      const text = p.map(([c, v]) => c + '\n' + v).join('\n') + '\n';
      await same(new TextEncoder().encode(text), 'tab #' + i);
      expect(statics(DxfReader), 'tab #' + i).toBe(statics(Ref.DxfReader));
    }
  }, 600_000);

  // 【追加 0.10622】ヘッダーの寸法の変数・DIMSTYLE の表・OBJECTS の小さな表 (WIPEOUTVARIABLES・IMAGEDEF・下敷きの定義・MLINESTYLE) を狙った図面。
  //   矢印のブロックのハンドル (BLOCK_RECORD で引けるもの・長い 16 進・短いもの)・数でない値・同じ名前・64 を超える要素を入れ、
  //   図面 (寸法・多重線・画像・WIPEOUT・下敷きの図形も) と読み手の表 (_dimDefault など) を比べる
  test(`寸法スタイルと OBJECTS の小さな表 ${N} 個`, async () => {
    const nums = ['0', '1', '-1', '2.5', '', 'x', '1e3', '0x10', ' 5 ', '-0', 'Infinity', '1e400', '256', '7', '16711680', '-5', '0.125', 'NaN'];
    const hnd = ['1A', '1a', 'ABCD', 'ABCDE', 'abcdef', '2B', ' 2B ', '', 'FF', '_OPEN', 'ArchTick', 'Dot', '日本'];
    const names = ['STANDARD', 'Standard', 'ISO-25', 'straße', '日本', '', ' A ', 'A', '#1A'];
    const vars = ['$DIMTXT', '$DIMSCALE', '$DIMGAP', '$DIMASZ', '$DIMEXO', '$DIMDEC', '$DIMPOST', '$DIMBLK', '$DIMBLK1', '$DIMBLK2', '$DIMTAD', '$DIMCLRD', '$DIMZIN', '$DIMLFAC', '$X'];
    const dimCodes = [2, 2, 140, 40, 147, 41, 341, 42, 44, 46, 142, 144, 45, 271, 179, 78, 79, 278, 3, 173, 342, 343, 344, 176, 177, 178, 75, 76, 281, 282, 77, 5, 6, 7, 105, 70];
    const statics = (R: unknown) => { const r = R as Record<string, unknown>; return JSON.stringify([r._dimDefault, r._dimStyles, r._wipeoutFrame, r._underlayFiles, r._mlineStyles, r._imageDefs].map(x => x instanceof Map ? [...x] : x), (_k, v) => Object.is(v, -0) ? '-0' : v); };   // -0 も見分ける
    for (let i = 0; i < N; i++) {
      const p: [number, string][] = [[0, 'SECTION'], [2, 'HEADER']];
      for (let k = rnd(8); k > 0; k--) { p.push([9, pick(vars)]); for (let m = rnd(3); m > 0; m--) p.push([pick([1, 40, 70, 2, 5]), pick(rnd(2) ? nums : hnd)]); }
      p.push([0, 'ENDSEC'], [0, 'SECTION'], [2, 'TABLES']);
      for (let t = rnd(4); t > 0; t--) {
        const tab = pick(['DIMSTYLE', 'DIMSTYLE', 'BLOCK_RECORD']);
        p.push([0, 'TABLE'], [rnd(6) ? 2 : 5, tab]);
        for (let e = rnd(5); e > 0; e--) {
          p.push([0, rnd(10) ? tab : 'X']);
          if (tab === 'BLOCK_RECORD') { p.push([5, pick(hnd)], [2, pick(['_OPEN', '_DOT', '*D1', 'B', ''])]); continue; }
          for (let k = rnd(10); k > 0; k--) { const c = pick(dimCodes); p.push([c, c === 2 ? pick(names) : pick(rnd(2) ? nums : hnd)]); }
        }
        if (rnd(6)) p.push([0, 'ENDTAB']);
      }
      p.push([0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']);
      for (let k = rnd(5); k > 0; k--) {
        const t = pick(['DIMENSION', 'MLINE', 'IMAGE', 'WIPEOUT', 'PDFUNDERLAY', 'LINE']);
        p.push([0, t], [8, '0']);
        if (t === 'DIMENSION') p.push([2, rnd(2) ? '' : '*D9'], [3, pick(names)], [70, pick(['0', '1', '32'])], [10, '0'], [20, '0'], [13, '1'], [23, '0'], [14, '5'], [24, '0'], [11, '2'], [21, '1']);
        else if (t === 'MLINE') p.push([2, pick(names)], [340, pick(hnd)], [71, '1'], [72, '2'], [73, '2'], [10, '0'], [20, '0'], [11, '0'], [21, '0'], [12, '1'], [22, '0'], [13, '0'], [23, '1'], [74, '1'], [41, '0'], [75, '0'], [74, '1'], [41, '0'], [75, '0'], [11, '5'], [21, '0'], [12, '1'], [22, '0'], [13, '0'], [23, '1'], [74, '1'], [41, '0'], [75, '0'], [74, '1'], [41, '0'], [75, '0']);
        else if (t === 'IMAGE' || t === 'PDFUNDERLAY') p.push([340, pick(hnd)], [10, '0'], [20, '0'], [11, '1'], [21, '0'], [12, '0'], [22, '1'], [13, '10'], [23, '10'], [41, '1'], [42, '1']);
        else if (t === 'WIPEOUT') p.push([10, '0'], [20, '0'], [11, '1'], [21, '0'], [12, '0'], [22, '1'], [13, '1'], [23, '1'], [91, '2'], [14, '-0.5'], [24, '-0.5'], [14, '0.5'], [24, '0.5']);
        else p.push([10, '0'], [20, '0'], [11, '1'], [21, '1']);
      }
      p.push([0, 'ENDSEC']);
      if (rnd(5)) {
        p.push([0, 'SECTION'], [2, 'OBJECTS']);
        for (let o = rnd(8); o > 0; o--) {
          const t = pick(['WIPEOUTVARIABLES', 'IMAGEDEF', 'PDFDEFINITION', 'DWFDEFINITION', 'DGNDEFINITION', 'MLINESTYLE', 'MLINESTYLE', 'DICTIONARY', 'PDFDEFINITIONX']);
          p.push([0, t]);
          if (t === 'MLINESTYLE') {
            for (let k = rnd(8); k > 0; k--) { const c = pick([5, 2, 70, 62, 420, 3, 51]); p.push([c, c === 5 ? pick(hnd) : c === 2 ? pick(names) : pick(nums)]); }
            for (let el = rnd(3) ? rnd(4) : 66; el > 0; el--) { p.push([49, pick(nums)]); if (rnd(2)) p.push([62, pick(nums)]); if (rnd(3)) p.push([420, pick(nums)]); if (rnd(2)) p.push([6, pick(['BYLAYER', 'DASHED', ''])]); }
            if (rnd(3)) p.push([62, pick(nums)], [420, pick(nums)]);
          } else for (let k = rnd(5); k > 0; k--) { const c = pick([5, 1, 70, 330, 1]); p.push([c, c === 5 ? pick(hnd) : c === 1 ? pick(['a.png', ' b.pdf ', '', '日本.jpg']) : pick(nums)]); }
        }
        if (rnd(6)) p.push([0, 'ENDSEC']);
      }
      p.push([0, 'EOF']);
      const text = p.map(([c, v]) => c + '\n' + v).join('\n') + '\n';
      await same(new TextEncoder().encode(text), 'dim #' + i);
      expect(statics(DxfReader), 'dim #' + i).toBe(statics(Ref.DxfReader));
    }
  }, 600_000);

  const dirs = (process.env.KERNELS_DXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の DXF (KERNELS_DXF) と、それを壊したもの', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.dxf$/i.test(f.name)) files.push(p); } };
    for (const d of dirs) walk(d);
    files.sort();
    const M = Number(process.env.KERNELS_DXF_MUT || 2);
    for (const f of files) {
      const u8 = new Uint8Array(fs.readFileSync(f));
      await same(u8, f, path.basename(f));
      if (u8.length > 4 << 20) continue;   // 大きなものは壊さない (時間)
      for (let k = 0; k < M; k++) await same(mutate(u8, 1 + rnd(3)), f + ' 壊した ' + k, path.basename(f));
    }
    process.stderr.write(`dxf files: ${files.length}\n`);
    expect(files.length).toBeGreaterThan(0);
  }, 3_600_000);
});
