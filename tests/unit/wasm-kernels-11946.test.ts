// @vitest-environment happy-dom
// 【追加 0.11946】JSON の確かめ・xlsx の文字・点群の測定・旧方式の JPEG の TIFF・形式の見分け・写真の確かめ・目録・並べ替え・用紙と図枠・表の列そろえ・Excel の XOR の鍵
// (rust/kernels の json_check・xlsx_text・point_measure・ojpeg・sniff・photo_check・file_lists・paper_pick・office_crypt) を、
// 0.11945 までの TypeScript (tests/unit/ref/small-11946/) と、乱数の入力で比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import { CadBlock, CadLine, CadViewport, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { takeF64, takeResult, utf16Bytes, withKernels } from '../../src/common/wasm/kernels';
import { DataRead, JsonNum, jsonScan, parseJsonExact } from '../../src/app/formats/data/data-read';
import * as X from '../../src/common/delivery/office-diff';
import * as PM from '../../src/app/formats/points/point-measure';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { FormatId } from '../../src/app/delivery/format-id';
import { sniffNativeFmt } from '../../src/app/formats/image/native-img';
import { sniffImage } from '../../src/office-core/common/prelude';
import { jpegFacts, photoPlan, photoSpecFindings, type SpecPhoto } from '../../src/common/delivery/photo-check';
import { BOARD_COMPARE, boardDiffs } from '../../src/common/delivery/chalkboard';
import { catalogRows, extText } from '../../src/common/delivery/catalog';
import * as TS from '../../src/app/shell/tree-sort';
import { alignGrid } from '../../src/office-core/word/reader';
import * as RJ from './ref/small-11946/data-read';
import * as RX from './ref/small-11946/office-diff';
import * as RPM from './ref/small-11946/point-measure';
import { ojpegHeader as rOjpeg } from './ref/small-11946/tiff-decoder';
import { FormatId as RF } from './ref/small-11946/format-id';
import { sniffNativeFmt as rNative } from './ref/small-11946/native-img';
import { sniffImage as rImage } from './ref/small-11946/prelude';
import * as RP from './ref/small-11946/photo-check';
import { boardDiffs as rBoard } from './ref/chalk-10992/chalkboard';
import * as RC from './ref/small-11946/delivery-catalog';
import * as RT from './ref/small-11946/tree-sort';
import { alignGrid as rAlign } from './ref/small-11946/doc';
import { DwgHelpers as RD } from './ref/small-11946/dwg-helpers';
import { DocumentPostProcessor as RDP } from './ref/small-11946/post-process';
import { xorArray, xorVerifier } from './ref/small-11946/xls-crypt';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11946) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const many = <T>(n: number, f: () => T) => Array.from({ length: rnd(n + 1) }, f);
const joined = (n: number, a: readonly string[]) => many(n, () => pick(a)).join('');
const flat = (x: unknown) => JSON.stringify(x, (_, q) => (typeof q === 'number' ? (Object.is(q, -0) ? '-0' : String(q)) : q instanceof Map ? ['map', ...q] : q instanceof Uint8Array ? Array.from(q) : q === undefined ? 'undef' : q));
const run = (f: () => unknown) => { try { return flat(f()); } catch (e) { return 'E:' + (e as Error).constructor.name + ':' + (e as Error).message; } };
const bytes = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
const cat = (...a: (Uint8Array | string)[]) => { const p = a.map(x => (typeof x === 'string' ? bytes(x) : x)), o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of p) { o.set(x, at); at += x.length; } return o; };
const junk = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));

describe('0.11946 JSON (Rust と前の TypeScript)', () => {
  const NUMS = ['1.0', '-0', '0', '1e-05', '1.5E+20', '12345678901234567890', '3.14159265358979323846', '1e400', '-1e-400', '7', '0.30000000000000004', '9007199254740993', '139.123456789012', '123456789012345678', '1.234567890123456', '0.0000001', '1e021', '1e100', '5e-324', '100000000000000000000', '1000000000000000000000'];
  const STR = ['a', 'b', '名前', 'x\\"y', '\\u0041', 'A', '__proto__', '0', 'k\\\\', '\\n', '\u{1f600}', '\\ud83d', '', 'é', '1.0', '{', ']', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
  const ws = () => pick(['', '', '', ' ', '\n', '\t ', '\r\n']);
  function val(d: number): string {
    const r = rnd(100);
    if (d > 5 || r < 40) return rnd(10) < 7 ? pick(NUMS) : pick(['"s"', 'true', 'null', '"1.0"', 'false', '"\\"[,"']);
    if (r < 70) return '[' + ws() + many(5, () => val(d + 1)).join(ws() + ',' + ws()) + ws() + ']';
    const dup = rnd(4) === 0, seen = new Set<string>();
    return '{' + ws() + many(rnd(6) ? 5 : 14, () => { const k = pick(STR); const real = JSON.parse('"' + k + '"'); if (!dup && seen.has(real)) return ''; seen.add(real); return '"' + k + '"' + ws() + ':' + ws() + val(d + 1); }).filter(Boolean).join(ws() + ',' + ws()) + ws() + '}';
  }
  const norm = (v: unknown): unknown => (v instanceof JsonNum || v instanceof RJ.JsonNum ? { raw: v.raw } : Array.isArray(v) ? v.map(norm) : v && typeof v === 'object' ? [Object.getPrototypeOf(v) === Object.prototype, ...Object.entries(v).map(([k, x]) => [k, norm(x)])] : v);
  test('値・同じ名前のキー・字下げ', () => {
    const seen = { raw: 0, dup: 0, fast: 0 };
    for (let i = 0; i < N * 2; i++) {
      const s = ws() + val(0) + ws();
      const sc = jsonScan(s), dup = RJ.jsonDupKeys(s);
      expect(sc.dup, s).toEqual(dup);
      const want = flat(norm(RJ.parseJsonExact(s)));
      expect(flat(norm(parseJsonExact(s, sc))), s).toBe(want);
      expect(DataRead.reindentJson(s), s).toBe(RJ.DataRead.reindentJson(s));
      if (want.includes('"raw"')) { seen.raw++; if (!dup) seen.fast++; }
      if (dup) seen.dup++;
    }
    expect(Math.min(seen.raw, seen.dup, seen.fast)).toBeGreaterThan(N / 10);
  });
  test('字下げの上限', () => {
    for (const d of [10, 100, 300, 1000, 3000, 5000]) for (const t of ['', '1', '"a","b"']) {
      const s = '['.repeat(d) + t + ']'.repeat(d);
      const w = RJ.DataRead.reindentJson(s), g = DataRead.reindentJson(s);
      expect(g === w, d + t).toBe(true);
    }
  });
  test('壊れた JSON の誤りの場所', () => {
    let hit = 0;
    for (const s of ['[' + '1'.repeat(500) + ',x]', '[1.' + '2'.repeat(398) + 'e5,x]', '[' + '-1'.repeat(3) + ']', '['.repeat(2000) + 'x', '', ' \n', '{"a":1}}']) expect(DataRead.jsonError(s, new SyntaxError('理由')), s.slice(0, 40)).toBe(RJ.DataRead.jsonError(s, new SyntaxError('理由')));
    for (let i = 0; i < N * 3; i++) {
      let s = val(1);
      for (let q = 0; q <= rnd(3); q++) { const at = rnd(s.length + 1), n = rnd(3); s = s.slice(0, at) + pick(['', ',', '}', ']', '"', '\\', ':', 'x', '\n', '01', '-', '.', 'e', 'tru', '\u0001', '\ud800', '図', '/', "'", '+1', '1.', '1e', '\\u12', '\\x', '\u00a0', '\ufeff']) + s.slice(at + n); }
      try { JSON.parse(s); continue; } catch { hit++; }
      const e = new SyntaxError('理由');
      expect(run(() => DataRead.jsonError(s, e)), JSON.stringify(s)).toBe(run(() => RJ.DataRead.jsonError(s, e)));
      const w = s.toWellFormed();   // ファイルから読んだ文字に、対になっていないサロゲートは無い
      expect(jsonScan(w).dup, JSON.stringify(w)).toEqual(RJ.jsonDupKeys(w));
    }
    expect(hit).toBeGreaterThan(N);
  });
});

describe('0.11946 xlsx の文字 (Rust と前の TypeScript)', () => {
  const ENT = ['a', 'b', '1', '45383', '1.5', '-0', '1e3', ' ', '&amp;', '&lt;', '&#x41;', '&#12354;', '&#x1F600;', '&#xD800;', '&#0;', '&bogus;', '&', '_x000D_', '_x0041_', '_x005F_x000D_', '_x00', '図', '\u{20bb7}', '\n', '>', "'", '\u3000'];
  const px = () => pick(['', '', '', 'x:', 'a.b-c:', 'x:y:']);
  const end = (p: string) => (rnd(20) ? p : pick(['', 'x:', 'q:']));
  const sp = () => pick([' ', ' ', '\n', '  ', '\t']);
  const el = (n: string, at: () => string, body: () => string) => { const p = px(), nm = rnd(30) ? n : pick(['si', 't', 'c', 'cc', 'row', 'rows', 'v', 'text']); return rnd(9) ? '<' + p + nm + at() + '>' + body() + '</' + end(p) + nm + '>' : '<' + p + nm + at() + '/>'; };
  const none = () => pick(['', '', '', ' ', ' xml:space="preserve"', ' a="1>2"']);
  const text = () => joined(4, ENT) + (rnd(40) ? '' : '<');
  const t = () => el('t', none, text), rph = () => el('rPh', () => ' sb="0" eb="1"', t);
  const rich = () => many(3, () => pick([t, t, rph, () => el('r', none, () => el('rPr', none, () => '') + t()), () => ws(), () => '<!-- <t>x</t> -->'])()).join('');
  const ws = () => pick(['', '\n', ' ']);
  const cell = () => el('c', () => sp() + many(3, () => pick([() => 'r="' + pick(['A', 'B', 'AA', 'XFD', 'a', '']) + pick(['1', '12', '', '0003']) + '"', () => 't="' + pick(['s', 'str', 'inlineStr', 'n', 'b', 'e', 'd', '']) + '"', () => 's="' + pick(['0', '3', '14', 'x', '']) + '"', () => 'cm="1"', () => 'tr="A9"', () => 'x:r="C7"', () => "r='D1'"])()).join(sp()),
    () => many(3, () => pick([() => el('v', () => '', () => pick([text, () => pick(['0', '1', '2', '7', ' 1 ', '-1', '1.5', '0x1', '', '1e0', '45383', 'Infinity'])])()), () => el('is', none, rich), () => el('f', none, text), rich])()).join(''));
  const sheet = () => '<worksheet><sheetData>' + many(4, () => el('row', () => pick(['', ' r="5"', ' r="12" spans="1:3"', ' xr="7"', ' ht="3" r="2"', ' r=""']), () => many(5, cell).join(ws()))).join(ws()) + '</sheetData></worksheet>';
  const cut = (s: string) => (rnd(8) ? s : s.slice(0, rnd(s.length + 1)) + pick(['', '<', '>', '"', '</x:row>', '/>']) + s.slice(rnd(s.length + 1)));
  const shared = ['共有0', '', 'x', '3'];
  test('共有文字列・セル・コメント', () => {
    const seen = { cells: 0, strs: 0, com: 0 };
    for (let i = 0; i < N * 2; i++) {
      const a = cut('<sst>' + many(5, () => el('si', none, rich)).join('') + '</sst>'), w = RX.xlsxSharedStrings(a);
      expect(X.xlsxSharedStrings(a), JSON.stringify(a)).toEqual(w);
      seen.strs += w.length;
      const s = cut(sheet()), log: unknown[] = [], rlog: unknown[] = [];
      const fmt = (l: unknown[]) => (v: number, q: number) => { l.push([v, q]); return q === 3 ? null : q === 14 ? '' : 'F' + v + '/' + q; };
      const use = rnd(3), wm = RX.xlsxCells(s, shared, use ? fmt(rlog) : null);
      expect([...X.xlsxCells(s, shared, use ? fmt(log) : null)], JSON.stringify(s)).toEqual([...wm]);
      expect(flat(log)).toBe(flat(rlog));
      seen.cells += wm.size;
      const c = cut('<comments>' + many(3, () => pick([() => el('comment', () => pick(['', ' ref="A1"']), rich), () => el('comment', none, () => el('text', none, rich)), () => el('text', none, text)])()).join('') + '</comments>'), wc = RX.xlsxCommentTexts(c);
      expect(X.xlsxCommentTexts(c), JSON.stringify(c)).toEqual(wc);
      seen.com += wc.length;
    }
    expect(Math.min(seen.cells, seen.strs, seen.com)).toBeGreaterThan(N / 2);
  });
  test('シートの一覧・表示形式', () => {
    let n = 0;
    const val = () => pick(['rId1', 'rId2', 'rId3', '']);
    for (let i = 0; i < N * 3; i++) {
      const w = cut('<workbook><sheets>' + many(4, () => el('sheet', () => (rnd(2) ? ' name="S&amp;' + rnd(5) + '" r:id="rId' + (rnd(3) + 1) + '" ' : ' ') + many(3, () => pick([() => 'name="' + text().replaceAll('"', '') + '"', () => 'r:id="' + val() + '"', () => 'id="' + val() + '"', () => 'sheetId="3"', () => 'x-name="q"', () => 'a.b:id="' + val() + '"'])()).join(' '), () => '')).join('') + '</sheets></workbook>');
      const r = cut('<Relationships>' + many(4, () => el('Relationship', () => (rnd(2) ? ' Id="rId' + (rnd(3) + 1) + '" Target="worksheets/s' + rnd(9) + '.xml" ' : ' ') + many(3, () => pick([() => 'Id="' + val() + '"', () => 'Target="' + pick(['worksheets/sheet1.xml', '/xl/a.xml', '../b.xml', 'a&amp;b.xml', '', './c d.xml', 'x/../../y.xml', '%E3%81%82.xml']) + '"', () => 'Type="t"', () => 'rId="z"'])()).join(' '), () => '')).join('') + '</Relationships>');
      const base = pick([undefined, 'xl/workbook.xml', 'book/w.xml', 'w.xml']), want = RX.xlsxSheets(w, r, base);
      expect(X.xlsxSheets(w, r, base), JSON.stringify([w, r])).toEqual(want);
      n += want.length;
      const st = cut('<styleSheet>' + el('numFmts', none, () => many(4, () => el('numFmt', () => ' ' + many(2, () => pick(['numFmtId="164"', 'numFmtId="5"', 'numFmtId="x"', 'formatCode="yyyy&quot;年&quot;"', 'formatCode=""', 'formatCode="0.00"'])).join(' '), () => '')).join('')) + many(2, () => el('cellXfs', none, () => many(5, () => el('xf', () => pick(['', ' numFmtId="14"', ' xnumFmtId="3"', ' fontId="1" numFmtId="164"', ' numFmtId=""']), () => pick(['', '<alignment/>']))).join(''))).join('') + '</styleSheet>');
      expect(flat(X.xlsxNumFmts(st)), JSON.stringify(st)).toBe(flat(RX.xlsxNumFmts(st)));
    }
    expect(n).toBeGreaterThan(N / 10);
  });
});

describe('0.11946 点群の測定 (Rust と前の TypeScript)', () => {
  const v = () => (rnd(60) ? pick([rnd(2000) / 10 - 100, rnd(100), 0, 0, 1e-7 * rnd(9), rnd(1e9) / 7]) : pick([NaN, Infinity, -0, 1e300, -1e21]));
  const pt = () => [v(), v(), v()];
  test('値・文・CSV', () => {
    for (let i = 0; i < N * 2; i++) {
      const kind = pick(['point', 'dist', 'angle', 'area', 'line'] as const), same = rnd(8) === 0, p0 = pt();
      const n = { point: 1, dist: 2, angle: 3, area: rnd(9), line: rnd(9) }[kind], pts = Array.from({ length: n }, () => (same ? p0 : pt())), org = rnd(3) ? [v(), v(), v()] : [0, 0, 0], unit = pick(['m', 'ft']);
      const ex: [string, string][] = rnd(2) ? [['分類', '2']] : [];
      const g = PM.measureValues(kind, pts, org, unit, ex);
      expect(g, flat([kind, pts, org])).toEqual(RPM.measureValues(kind, pts, org, unit, ex));
      const { nums } = PM.measure(kind, pts, org, unit);
      const a = RPM.pathLength(pts, kind === 'area');
      const want = kind === 'dist' ? Object.values(RPM.distance(pts[0], pts[1])).map(x => x ?? NaN) : kind === 'angle' ? Object.values(RPM.angleAt(pts[0], pts[1], pts[2])) : kind === 'area' ? [RPM.areaXY(pts), RPM.area3D(pts), a.len3, a.lenH] : kind === 'line' ? [a.len3, a.lenH] : null;
      if (want) expect(flat(nums), flat([kind, pts])).toBe(flat(want));
      const list = many(4, () => ({ kind, pts: many(3, pt), values: many(3, () => [pick(['斜距離', 'a"b', '', 'x\ny']), pick(['1,234 m', '5', '—', '"']) ] as [string, string]) }));
      expect(PM.measureCsv(list, org, unit), flat([list, org])).toBe(RPM.measureCsv(list, org, unit));
    }
  });
  test('残した点の範囲', () => {
    for (let i = 0; i < N; i++) {
      const n = rnd(20), pos = Float32Array.from({ length: n * 3 }, v), keep = Uint8Array.from({ length: n }, () => (rnd(3) ? 0 : 1));
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let q = 0; q < n; q++) if (keep[q]) for (let a = 0; a < 3; a++) { const x = pos[q * 3 + a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; }
      const g = withKernels((k, put) => { const p = put(new Uint8Array(pos.buffer)); k.point_kept_box(p.ptr, put(keep).ptr, n); return takeF64(k); });
      expect(flat([...g])).toBe(flat(mx[0] >= mn[0] ? [...mn, ...mx] : []));
    }
  });
});

describe('0.11946 旧方式の JPEG の TIFF (Rust と前の TypeScript)', () => {
  const mk = (TiffDecoder as any)._internal.ojpegHeader as typeof rOjpeg;
  const seg = (m: number, b: Uint8Array) => cat(new Uint8Array([0xFF, m, (b.length + 2) >> 8, (b.length + 2) & 255]), b);
  const sof = () => { const nf = pick([1, 3, 3, 4, 0]); return seg(pick([0xC0, 0xC1, 0xC2, 0xC4]), cat(new Uint8Array([8, 0, 16, 0, 16, nf]), Uint8Array.from({ length: Math.max(0, nf * 3 - (rnd(9) ? 0 : 2)) }, (_, i) => (i % 3 === 0 ? i / 3 + 1 : i % 3 === 1 ? pick([0x11, 0x21, 0x22, 0x41]) : rnd(2))))); };
  test('見出し・1 枚に組み立て・MCU の数', () => {
    const seen = { whole: 0, build: 0, err: 0 };
    for (let i = 0; i < N * 2; i++) {
      const body = many(6, () => pick([sof, sof, () => seg(0xDB, junk(65)), () => seg(0xC4, junk(20)), () => seg(0xDD, new Uint8Array([0, 5])), () => new Uint8Array([0xFF]), () => junk(2), () => new Uint8Array([0xFF, 0xD0]), () => seg(0xFE, junk(4))])());
      const jp = cat(new Uint8Array([0xFF, 0xD8]), ...body, rnd(3) ? new Uint8Array([]) : cat(new Uint8Array([0xFF, 0xDA, 0, 4, 1, 2]), junk(4)), rnd(2) ? new Uint8Array([0xFF, 0xD9]) : new Uint8Array([]));
      const tab = Uint8Array.from({ length: 400 }, (_, q) => (q < 200 ? rnd(4) : rnd(256))), u = cat(junk(10), jp, tab), t0 = 10 + jp.length;
      const tags: any = {};
      if (rnd(3)) { tags[513] = [rnd(12) ? 10 : pick([0, 11, u.length - 1, u.length + 5])]; if (rnd(2)) tags[514] = [pick([jp.length, 0, 5, 1e6])]; }
      if (rnd(3) === 0) tags[515] = [pick([0, 4, 300])];
      for (const q of [519, 520, 521]) if (rnd(12)) tags[q] = many(rnd(9) ? 3 : 5, () => t0 + pick([0, 0, 40, 100, rnd(180), rnd(30) ? 7 : 390, rnd(30) ? 7 : 1e6]));
      const ph = pick([6, 6, 2, 5, 1]), spp = pick([1, 3, 3, 4]), sub = pick([[2, 1], [2, 2], [1, 1], [4, 2]]);
      const go = (f: typeof rOjpeg) => run(() => {
        const o = f(u, tags, ph, spp, sub);
        if (o.whole) return ['whole', o.whole.byteOffset, o.whole.length, o.restart];
        const st = seed, out: unknown[] = [o.restart, o.mcusPerStrip(100, 16), o.mcusPerStrip(33, 8), o.mcusPerStrip(17, 7)];
        const data = cat(rnd(2) ? new Uint8Array([0xFF, 0xDA, 0, 3, 1]) : junk(3), rnd(2) ? new Uint8Array([0xFF, 0xD9]) : junk(1));
        out.push(o.build(data, 300, 700), ...[[], [0xFF], [0xFF, 0xDA], [0xFF, 0xD9], [0xDA, 0xFF, 0xD9]].map(q => o.build(new Uint8Array(q), 1, 2)));
        if (rnd(2)) { o.setRestart(1 + rnd(70000)); out.push(o.build(data, 5, 6)); }
        seed = st;
        return out;
      });
      const want = go(rOjpeg);
      expect(go(mk), flat([tags, ph, spp, sub, u])).toBe(want);
      if (want.startsWith('E:')) seen.err++; else if (want.startsWith('["whole')) seen.whole++; else seen.build++;
    }
    expect(Math.min(seen.whole, seen.build, seen.err)).toBeGreaterThan(N / 10);
  });
});

describe('0.11946 形式の見分け (Rust と前の TypeScript)', () => {
  const u32 = (n: number) => String.fromCharCode(n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24);
  const u16 = (n: number) => String.fromCharCode(n & 255, n >> 8);
  const zip = (name: string, body: string, m = 0) => 'PK\x03\x04' + '\0'.repeat(4) + u16(m) + '\0'.repeat(8) + u32(body.length) + '\0'.repeat(4) + u16(name.length) + u16(0) + name + body;
  const XMLS = ['<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"><pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml">', '<?mso-application progid="Excel.Sheet"?>', '<?mso-application progid="Word.Document"?><w:wordDocument>', '<Project xmlns="http://schemas.microsoft.com/project">', '<a>'];
  const HEADS: (() => string)[] = [
    () => '%PDF-' + pick(['1.4', '1.7', '2.0', '1.9', 'x', '1.', '']), () => 'junk\n%PDF-1.' + rnd(10), () => ' '.repeat(rnd(1100)) + '%PDF-1.5', () => '\xFF\xD8\xFF', () => '\xFF\xD8\0', () => '\x89PNG\r\n\x1a\n', () => 'GIF8' + pick(['7', '9', '8']) + 'a',
    () => 'II*\0', () => 'MM\0*', () => 'II\xBC\x01', () => 'II+\0', () => 'MM\0+', () => '\0\0\0\x0CjP  \r\n\x87\n', () => '\0\0\0\x0CJXL \r\n\x87\n', () => '\xFF\x4F\xFF\x51', () => '\xFF\x0A', () => 'RIFF1234' + pick(['WEBP', 'WAVE', 'AVI ']),
    () => 'BM' + u32(rnd(99)) + u32(pick([0, 0, 5])) + u32(54) + u32(pick([40, 12, 124, 41])), () => 'ID3' + pick(['\x03\0\0\0\0\0\x11', ',a,b,c,', '\x02\xFF\0\0\0\0\0', '\x05\0\0\0\0\0\0']), () => '\xFF\xFB\x90',
    () => u32(pick([0x1C000000, 0x18000000, 0])) + 'ftyp' + pick(['heic', 'mif1', 'isom', 'avif', 'mp42', 'qt  ', 'M4V ']) + '\0\0\0\0' + many(4, () => pick(['avif', 'avis', 'heic', 'miaf', 'mif1', 'iso2'])).join(''),
    () => '\0\0\x01\xBA' + pick(['\x44', '\x21']) + '\0'.repeat(rnd(20)) + '\0\0\x01\xB3' + '\0'.repeat(8) + pick(['\0\0\x01\xB5', '\0\0\x01\xB8', '']) + '\0'.repeat(20), () => '\0\0\x01\xB3' + '\x10'.repeat(8) + pick(['\0\0\x01\xB5\x14', '\0\0\x01\xB8', '']) + '\0'.repeat(20),
    () => Array.from({ length: rnd(3) + 4 }, () => '\x47' + 'a'.repeat(187)).join(''), () => '\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1',
    () => 'ISO-10303-21;\nHEADER;' + pick(['', "FILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');", "FILE_DESCRIPTION(('AP202_MODE'),'');"]) + pick(['', "FILE_SCHEMA(('IFC4'));", "file_schema ( ( ' ifc2x3 ' ) )", "FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));", "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));", 'FILE_SCHEMA(())', "FILE_SCHEMA FILE_SCHEMA(('IFC'))"]) + ' '.repeat(rnd(3) ? 0 : 8300) + pick(['', 'FEATURE_MODE', "FILE_SCHEMA(('IFC4'))"]),
    () => '\0\0\x27\x0A' + '\0'.repeat(24) + u32(pick([1000, 1001])) + '\0'.repeat(rnd(2) ? 70 : 20), () => u32(0x100) + 'Standard ' + pick(['Jet', 'ACE', 'Foo']) + ' DB' + pick(['\0\0', 'x\0']), () => 'DynaCAD' + pick(['7', '8', 'x', '']),
    () => zip('mimetype', 'application/' + pick(['vnd.oasis.opendocument.text', 'vnd.oasis.opendocument.spreadsheet', 'vnd.oasis.opendocument.presentation', 'epub+zip', 'x']), pick([0, 0, 8])), () => zip(pick(['[Content_Types].xml', 'word/document.xml', 'a.txt', '']), 'x'), () => 'PK\x03\x04',
    () => '\x9A\xC6\xCD\xD7', () => '\xD7\xCD\xC6\x9A', () => '\x01\0\x09\0', () => '\x01\0\0\0' + '\0'.repeat(36) + ' EMF' + '\0\0\0\0', () => pick(['<?xml version="1.0"?>', '\xEF\xBB\xBF', '']) + ' '.repeat(rnd(2) ? 0 : 505) + '<' + pick(['svg', 'SVG', 'svgx']) + pick([' ', '>', '\n', '\xE3\x80\x80', '\xC2\xA0', '']),
    () => 'DOC\0' + '\0'.repeat(pick([124, 124, 123])) + 'JXW.JEX', () => '\0\0' + pick(['\x02', '\x1A', '\x03']) + pick(['\0', '\0', '\0', '\x01']) + pick(['\x03\x04', '\x04\x04', '\x07\x04', '\x08\x04', '\xFF\x0F', '\0\x10', '\x05\x10', '\x06\x10']) + pick(['\0\0', '\0', 'ab']),
    () => pick(XMLS), () => '', () => String.fromCharCode(...junk(rnd(40))),
    () => 'II\x02\0' + String.fromCharCode(...junk(60)), () => '\x60\x0E\x82\x01' + String.fromCharCode(...junk(60)),
  ];
  const EXT = ['', 'pdf', 'xml', 'jtd', 'jtt', 'jfw', 'jvw', 'jtdc', 'jbw', 'wk4', 'doc', 'xls', 'ppt', 'dgn', 'sfc', 'p21', 'sxf', 'ifc', 'stp', 'shx', 'shp', 'docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'vsdx', 'zip', 'mp3', 'xbd', 'xdw', 'mdb'];
  // 【追加 0.12401】EMF・WMF は前の TypeScript が知らない形式。前が「分からない」とした中身に限り、頭の印が合っていれば認める
  const META = (u: Uint8Array) => {
    const has = (o: number, s: string) => u.length >= o + s.length && [...s].every((c, i) => u[o + i] === c.charCodeAt(0));
    if (has(0, '\x01\0\0\0') && has(40, ' EMF')) return 'emf';
    return has(0, '\xD7\xCD\xC6\x9A') || (has(0, '\x01\0\x09\0\0\x03') && has(16, '\0\0')) ? 'wmf' : '';
  };
  test('すべての口', () => {
    const keys = new Set<string>();
    for (const x of [...XMLS, '\0\0\0\0ftypm\n42', '\0\0\0\0ftyp\n\n4 ']) for (const ext of EXT) {   // 乱数では出にくい種類も必ず通す
      const u = cat(x), want = RF.sniff(u, ext, null);
      if (want) keys.add(want.key);
      expect(FormatId.sniff(u, ext, null), x + ext).toEqual(want);
    }
    for (let i = 0; i < N * 8; i++) {
      let u = cat(pick(HEADS)(), rnd(3) ? new Uint8Array([]) : junk(rnd(30)));
      if (rnd(9) === 0) u = u.slice(0, rnd(u.length + 1));
      if (rnd(5) === 0) { const n = pick([4, 8, 10, 12, 18, 20, 30, 44, 45, 100, 753]) - rnd(2); u = cat(u, new Uint8Array(n)).slice(0, n); }   // 長さの境目
      if (rnd(9) === 0 && u.length) u[rnd(Math.min(u.length, 16))] = rnd(256);
      const ext = pick(EXT), names = pick([undefined, null, [], many(5, () => pick(['[Content_Types].xml', 'word/a.xml', 'xl/b.xml', 'ppt/c', 'visio/d', 'x/word/', '図.txt', '']))]);
      const m = flat([ext, names, u.subarray(0, 300)]);
      const want = RF.sniff(u, ext, names);
      if (want) keys.add(want.key);
      const got = FormatId.sniff(u, ext, names);
      if (!want && META(u)) { expect(got?.key, m).toBe(META(u)); keys.add(META(u)); } else expect(got, m).toEqual(want);
      expect(sniffNativeFmt(u), m).toBe(rNative(u));
      expect(sniffImage(u), m).toBe(rImage(u));
    }
    for (const k of ['emf', 'wmf', 'pdf-old', 'pdf-1.7', 'pdf-2.0', 'jpeg', 'png', 'gif', 'tiff', 'jp2', 'webp', 'wav', 'bmp', 'mp3', 'mp4', 'mpeg2', 'jtd', 'ole-office', 'ole', 'ifc', 'sfc', 'p21', 'step', 'shp', 'mdb', 'dcz', 'odt', 'ods', 'odp', 'epub', 'docx', 'xlsx', 'pptx', 'vsdx', 'zip', 'flat-docx', 'taro-old', 'lotus']) expect([k, keys.has(k)]).toEqual([k, true]);
  });
});

describe('0.11946 写真の確かめ (Rust と前の TypeScript)', () => {
  const DATE = ['2024-04-01', '2024-05-10', '2023-12-31', '2025-03-31', '', '2024/04/01', '20240401', '２０２４'];
  const DIV = ['着手前及び完成写真', '施工状況写真', '安全管理写真', '品質管理写真', 'その他', '施工状況', ''];
  const e = (n: string, b: string) => '<' + n + '>' + b + '</' + n + '>';
  const txt = () => pick(['', 'あ', ' 舗装工 ', 'A&amp;B', 'ＡＢＣ', 'ABC', '表層 工', '表層工', '&#x3042;', '橋台']);
  test('段取り (PHOTO.XML)', () => {
    let n = 0;
    for (let i = 0; i < N; i++) {
      const root = pick(['R/', 'r/', 'X/Y/', '']), nm = () => pick(['P1.JPG', 'P2.jpg', 'p3.JPG', 'SUB/P4.JPG', 'sub\\p5.jpg', '../P6.JPG', 'ß.jpg', 'ﾌ1.JPG', '']);
      const files = many(8, () => root + pick(['PHOTO/PIC/', 'photo/pic/', 'PHOTO/PIC/SUB/', 'PHOTO/', 'PHOTO/SUB/']) + pick(['P1.JPG', 'P2.JPG', 'p3.jpg', 'P4.JPG', 'P5.JPG', 'SS.JPG', 'ß.JPG', 'ﾌ1.jpg']));
      const info = () => e('写真情報', many(9, () => pick([() => e('写真ファイル情報', e('写真ファイル名', nm()) + e('メディア番号', '1')), () => e('写真ファイル名', nm()), () => e('撮影年月日', pick(DATE)), () => e('撮影情報', e('撮影年月日', pick(DATE)) + e('撮影箇所', txt())), () => e('写真区分', pick(DIV)), () => e('撮影工種区分', e('写真-大分類', '工事') + e('写真区分', pick(DIV)) + e('工種', txt()) + e('種別', txt()) + e('細別', txt()) + e('写真タイトル', txt())), () => e('空', '')])()).join(rnd(2) ? '\n' : ''));
      const idx = (c: boolean) => e('data', many(3, () => pick([() => e(c ? '工期開始日' : '履行期間-着手', pick(DATE)), () => e(c ? '工期終了日' : '履行期間-完了', pick(DATE)), () => e('件名', e(c ? '工期開始日' : '履行期間-着手', pick(DATE)))])()).join(''));
      const xmls = [
        ...(rnd(6) ? [{ path: root + pick(['INDEX_C.XML', 'index_c.xml']), text: idx(true) }] : []), ...(rnd(4) ? [] : [{ path: root + 'INDEX_D.XML', text: idx(false) }]),
        ...many(2, () => ({ path: pick([root, 'Q/']) + pick(['PHOTO/PHOTO.XML', 'photo/photo.xml', 'PHOTO/PHOTO05.DTD', 'MEET/MEET.XML']), text: pick(['', '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">\n']) + (rnd(12) ? e('photodata', many(5, info).join('')) : '<photodata><写真情報></photodata>') })),
      ].map(x => ({ ...x, encoding: 'Shift_JIS' }));
      if (rnd(5) === 0) xmls.reverse();
      const want = RP.photoPlan(files, xmls);
      n += want.length;
      expect(flat(photoPlan(files, xmls)), flat([files, xmls])).toBe(flat(want));
    }
    expect(n).toBeGreaterThan(N / 6);
  });
  const NS = 'http://www.jcomsia.org/board/';
  const app = (m: number, b: Uint8Array) => cat(new Uint8Array([0xFF, m, (b.length + 2) >> 8, (b.length + 2) & 255]), b);
  const exif = () => { const d = pick(['2024:04:01 10:00:00', '2024:13:01 10:00:00', '    :  :     :  :  ', '2024-04-01 10:00:00']) + '\0'; return cat('Exif\0\0II*\0\x08\0\0\0\x01\0\x69\x87\x04\0\x01\0\0\0\x1A\0\0\0\0\0\0\0\x01\0\x03\x90\x02\0\x14\0\0\0\x2C\0\0\0\0\0\0\0', d); };
  const xmp = () => cat('http://ns.adobe.com/xap/1.0/\0', new TextEncoder().encode('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:b="' + NS + '" b:工種="' + txt() + '"><b:種別>' + txt() + '</b:種別></rdf:Description></rdf:RDF></x:xmpmeta>'));
  test('JPEG の頭', () => {
    const seen = { exif: 0, w: 0, more: 0 };
    for (let i = 0; i < N * 2; i++) {
      let u = cat(new Uint8Array([0xFF, 0xD8]), ...many(5, () => pick([() => app(0xE1, exif()), () => app(0xE1, exif()), () => app(0xE1, xmp()), () => app(0xE0, junk(6)), () => app(0xEB, junk(30)), () => app(0xDB, junk(9)), () => new Uint8Array([0xFF]), () => new Uint8Array([0xFF, pick([0xD8, 0x01, 0xD3])]), () => new Uint8Array([0xFF, 0xE2, 0, 1]), () => app(0xE2, junk(0)), () => app(pick([0xC0, 0xC2, 0xC4, 0xCC]), junk(pick([4, 5, 15])))])()), rnd(2) ? app(0xC0, junk(15)) : new Uint8Array(pick([[0xFF, 0xDA, 0, 2], [0xFF, 0xD9, 0, 0], [0, 0, 0, 0], []])));
      if (rnd(6) === 0) u = u.slice(0, rnd(u.length + 1));
      const want = RP.jpegFacts(u);
      expect(flat(jpegFacts(u)), flat(u)).toBe(flat(want));
      if (want?.exifDate) seen.exif++;
      if (want?.w) seen.w++;
      if (want?.more) seen.more++;
    }
    expect(Math.min(seen.exif, seen.w, seen.more)).toBeGreaterThan(N / 10);
  });
  test('指摘・小黒板の見比べ', () => {
    let n = 0;
    const B = ['', '舗装工', ' 舗装 工', 'ＡＢＣ', 'ABC', 'abc', '表層工', 'ｱｽﾌｧﾙﾄ', 'アスファルト', '工事', '施工状況写真'];
    const terms = () => Object.fromEntries(BOARD_COMPARE.filter(() => rnd(5)).map(k => [k, pick(B)]));
    for (let i = 0; i < N; i++) {
      const roots = ['R/PHOTO/', 'r/PHOTO/', 'Q/PHOTO/'];
      const photos: SpecPhoto[] = many(rnd(4) ? 8 : 40, () => { const r = pick(roots), nm = pick(['P1.JPG', 'P2.JPG', 'P3.JPG', 'S/P4.JPG', '図.JPG']); return { xml: r + 'PHOTO.XML', name: nm, path: rnd(9) ? r + 'PIC/' + nm : null, date: pick(DATE), division: pick(DIV), start: pick(DATE), end: pick(DATE), construction: rnd(3) > 0, exifDate: pick([undefined, null, null, '2024-04-01', '2024-05-10', '']), ...pick([{ w: 1280, h: 960 }, { w: 640, h: 480 }, { w: 4000, h: 3000 }, { w: 0, h: 960 }, {}, { w: 1000, h: 950 }, { w: 2000, h: 1600 }]), hash: pick([undefined, 'a', 'b', 'c', '']), terms: rnd(4) ? terms() : undefined, board: pick([undefined, null, terms(), terms()]) }; });
      const want = RP.photoSpecFindings(photos);
      n += want.length;
      expect(photoSpecFindings(photos), flat(photos)).toEqual(want);
      const a = terms(), b = terms();
      expect(boardDiffs(a, k => b[k] || ''), flat([a, b])).toEqual(rBoard(a, k => b[k] || ''));
    }
    expect(n).toBeGreaterThan(N);
  });
});

describe('0.11946 目録と並べ替え (Rust と前の TypeScript)', () => {
  test('目録', () => {
    for (let i = 0; i < N; i++) {
      const f = many(20, () => ({ path: pick(['R/', 'R//', '/R/', '']) + many(3, () => pick(['PHOTO/', 'DRAWINGF/', 'ORG/', 'あ/', '\u{20bb7}/', '\uff21/', '/', 'a/'])).join('') + pick(['A.JPG', 'b.jpg', '無し', '.htaccess', 'c.tar.gz', 'd.', 'ß.ß', 'e.ﬁ', '図.ｐｄｆ', '', 'x.a\nb']), size: pick([0, 5, 1234567890123, NaN, 7]) }));
      const want = RC.catalogRows(f);
      expect(flat(catalogRows(f)), flat(f)).toBe(flat(want));
      for (const r of want) for (const m of [undefined, 0, 1, 2]) expect(extText(r.exts, m)).toBe(RC.extText(r.exts, m));
    }
    for (const e of [[], [['JPG', 1234567]], [['A', 5], ['B', 6], ['C', 7], ['D', 8], ['E', 9]]] as [string, number][][]) expect(extText(e)).toBe(RC.extText(e));
  });
  const TS_MODES = Object.keys(TS.FILE_ORDER_LABEL) as TS.FileOrderMode[];
  test('並べ替え・名前の比べ・EXIF の時刻', () => {
    const NAME = ['図.pdf', '図 (1).pdf', '図 (10).pdf', '図 (2).PDF', 'P0001.JPG', 'p1.jpg', '無し', '.htaccess', 'a.', 'a', 'A.B.c', 'あ', 'ア.txt', '  b.txt ', '', '10', '9', '図 🗺️ 参考図あり', 'x.jpg 📷12', 'x.jpg 📷', '📷3', 'a.b 🗺️ 参考図あり 📷2', 'a.txt\u3000'];
    const T = ['2024:04:01 10:20:30', '2024:04:01 23:59:59', '2024:04:01 23:59:60', '2024:04:01 23:60:59', '2024:04:01 24:00:00', ' 2024:04:01  9:05:07', '2024:04:01 10:20', '', '2024:04:01T10:20:30', '2024:4:1 10:20:30', '2024:04:01 10:60:00', '2024:04:01 10:20:61', '2024:04:01 10:20:30.5', '２０２４:04:01 10:20:30', null, undefined];
    for (const t of T) expect([t, TS.exifTimeOfDay(t)]).toEqual([t, RT.exifTimeOfDay(t)]);
    for (let i = 0; i < N; i++) {
      const s = joined(24, ['2', '0', '4', ':', ' ', '1', '12', '59', '2024:01:02', '\t', '\n']);
      expect([s, TS.exifTimeOfDay(s)]).toEqual([s, RT.exifTimeOfDay(s)]);
    }
    for (const a of NAME) for (const b of NAME) expect([a, b, Math.sign(TS.compareFileName(a, b))]).toEqual([a, b, Math.sign(RT.compareFileName(a, b))]);
    for (const a of NAME) expect(TS.shownNameOf({ id: 'x', text: a } as any)).toBe(RT.shownNameOf({ id: 'x', text: a } as any));
    for (let i = 0; i < N; i++) {
      const meta = new Map<string, any>();
      let id = 0;
      const node = (d: number): any => {
        const k = 'n' + (rnd(30) ? id++ : 0);
        if (d < 2 && rnd(6) === 0) return { id: k, text: 'フォルダ', icon: '📁', children: many(8, () => node(d + 1)) };
        if (rnd(12)) meta.set(k, { name: pick(NAME), scanOrder: rnd(20), xml: pick([undefined, null, { xml: pick(['a/photo.xml', 'b/meet.xml']), rec: rnd(4), child: rnd(3) }, { xml: 'a/photo.xml', rec: rnd(9), child: 0 }]), serial: pick([undefined, null, 0, 1, 2, 10, 1.5, NaN]), day: pick([undefined, null, 1711929600000, 1711843200000, NaN]), mtime: pick([undefined, null, 1711929600000, 1711990000000, 0]), exifTime: pick([undefined, null, 0, 36000, 5]), profile: pick([undefined, 'photo', 'meet']), dup: rnd(9) === 0 });
        return { id: k, text: pick([...NAME, null as any]), icon: '📄' };
      };
      const list = many(14, () => node(0)), mode = pick(TS_MODES);
      const want = RT.sortFolderFileChildren(list, mode, k => meta.get(k));
      expect(flat(TS.sortFolderFileChildren(list, mode, k => meta.get(k))), flat([mode, list, meta])).toBe(flat(want));
    }
  });
});

describe('0.11946 用紙・図枠・表の列・XOR の鍵 (Rust と前の TypeScript)', () => {
  // 用紙サイズの推測 (Java側の inferPaperSize と同等のロジック)
  const inferPaperSize = (boundsW: number, boundsH: number) => {
    const paperSizes = [
      [1189, 841],
      [841, 594],
      [594, 420],
      [420, 297],
      [297, 210]
    ];
    const w = Math.max(boundsW, boundsH);
    const h = Math.min(boundsW, boundsH);
    let bestScore = Infinity;
    let bestPaperW = 420,
      bestPaperH = 297;
    for (const size of paperSizes) {
      const printableW = size[0] - 40;
      const printableH = size[1] - 20;
      const score = Math.abs(printableW - w) + Math.abs(printableH - h);
      if (score < bestScore) {
        bestScore = score;
        bestPaperW = size[0];
        bestPaperH = size[1];
      }
    }
    if (boundsW >= boundsH) {
      return [bestPaperW, bestPaperH, 0];
    } else {
      return [bestPaperH, bestPaperW, 0];
    }
  };
  const entries = [];
  const v = () => (rnd(50) ? pick([0, 0, 297, 210, 420, 594, 841, 1189, 1149, 821, rnd(1300), rnd(1300) + 0.5]) : pick([NaN, Infinity, 1e300, -5]));
  const pt = () => new Point2D(v(), v());
  test('用紙の大きさ・用紙全体のビューポート', () => {
    const seen = [0, 0, 0, 0];
    for (let i = 0; i < N * 4; i++) {
      const w = v(), h = v();
      expect(flat([...withKernels(k => { k.paper_size_of(w, h); return takeF64(k); })]), flat([w, h])).toBe(flat(inferPaperSize(w, h).slice(0, 2)));
      const p = pt(), hh = v(), near = () => pick([0, 0, 0.0005, 0.3, 5, 60, 90]), m = rnd(4) ? new Point2D(p.x + near(), p.y - near()) : pt();
      const vp = new CadViewport(1, p, v(), hh, m, rnd(4) ? hh + near() : v());
      for (const r of [0.2, 0.001]) {
        const zero = vp.paperCenter().x === 0 && vp.paperCenter().y === 0 && Math.abs(vp.paperHeight() - vp.modelHeight()) < 0.001;
        const want = (RD.isOverallPageViewport(vp, r) ? 1 : 0) + (zero ? 2 : 0);
        seen[want]++;
        expect(DwgHelpers.sheetViewport(vp, r), flat([vp, r])).toBe(want);
      }
    }
    expect(Math.min(...seen)).toBeGreaterThan(10);
  });
  test('図枠のブロック', () => {
    let hit = 0;
    const NM = ['A0WAKU', 'A3WAKU', 'A4WAKU', 'A1', 'A4', 'a1', '*A1', '*TITLE', 'title_01', 'My Frame', 'BORDER', 'x図枠y', 'waku', 'WAK', '部品', '__proto__', 'constructor', 'ﬂame', '1', '0'];
    const L = () => new CadLine(new Point2D(0, 0), new Point2D(rnd(500) + 1, rnd(300) + 1), EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25));
    for (let i = 0; i < N; i++) {
      const blocks: any = {};
      for (const n of many(7, () => pick(NM))) Object.defineProperty(blocks, n, { value: new CadBlock(n, new Point2D(0, 0), rnd(4) ? [L()] : []), enumerable: true, configurable: true, writable: true });
      const used = new Set(many(3, () => pick(NM)));
      const go = (D: any) => { const r = D.detectPaperLayout(blocks, used, new Set()); return r ? flat(r) : r; };
      const want = go(RDP);
      if (want) hit++;
      expect(go(DocumentPostProcessor), flat([Object.keys(blocks), [...used]])).toBe(want);
    }
    expect(hit).toBeGreaterThan(N / 10);
  });
  test('旧 Word・RTF の表の列そろえ', () => {
    let cutN = 0;
    for (const n of [199, 200, 201, 202]) {   // 境目の数の上限
      const mk = (): any[] => [{ row: true, tap: { left: 0, cells: Array.from({ length: n }, () => ({ w: 100 })) }, cells: [] }, { row: true, tap: { left: 0, cells: [{ w: n * 100 }] }, cells: [] }], a = mk(), b = mk();
      rAlign(a); alignGrid(b);
      expect(flat(b)).toBe(flat(a));
    }
    for (let i = 0; i < N; i++) {
      const cell = () => ({ w: rnd(60) ? pick([500, 1000, 1500, 505, 515, 521, 20, 0, rnd(3000)]) : pick([NaN, -100, 1e9]), first: rnd(6) === 0, merged: rnd(6) === 0, x: rnd(5) });
      const blocks: any[] = many(6, () => {
        if (rnd(5) === 0) return { para: { items: [] } };
        const cells = many(rnd(40) ? 5 : 120, cell);
        return { row: true, tap: rnd(15) ? { left: pick([0, -100, 15, undefined, rnd(500)]), cells: rnd(20) ? cells : undefined } : undefined, cells: rnd(15) ? cells.slice(0, rnd(20) ? undefined : 1).map((_, q) => [{ items: [{ text: 'p' + q }] }]) : undefined };
      });
      const a = structuredClone(blocks), b = structuredClone(blocks);
      rAlign(a); alignGrid(b as any);
      if (flat(a) !== flat(blocks)) cutN++;
      expect(flat(b), flat(blocks)).toBe(flat(a));
    }
    expect(cutN).toBeGreaterThan(N / 5);
  });
  test('Excel の XOR 難読化の鍵', () => {
    for (let i = 0; i < N; i++) {
      const pw = many(17, () => pick(['a', 'Z', '1', '\0', 'é', '図', '\u{1f600}', '~', ' ', '\u0100'])).join('');
      const g = withKernels((k, put) => { const c = k.xls_xor_key(put(utf16Bytes(pw)).ptr, pw.length); return { c, a: c < 0 ? null : [...takeResult(k)] }; });
      if (pw.length < 1 || pw.length > 15) expect(g.c).toBe(-1);
      else if (![...pw].some(c => c.length > 1)) expect(g, JSON.stringify(pw)).toEqual({ c: xorVerifier(pw), a: xorArray(pw) });
    }
  });
});
