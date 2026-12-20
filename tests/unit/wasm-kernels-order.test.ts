// @vitest-environment happy-dom
// 【追加 0.11231】管理ファイルに書かれた順・管理番号・日付 (ファイルの記載の位置・シリアル番号・撮影年月日など) を集める所を
// rust/kernels の scan_meta.rs (scan_note・scan_orders) に移した。0.11092 までの TypeScript (ref/folder-scan-ts/order.ts。DOM をたどる)
// と、乱数で作った管理ファイルの並びで、note の返り値と集めた記載 (重複の印も) が同じかを比べる。KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import { describe, expect, test } from 'vitest';
import { metaScan, type MetaXmlFile } from '../../src/app/delivery/meta-scan';
import { stripXmlDeclEncoding } from './ref/folder-scan-ts/pass1';
import { detectXmlProfile } from './ref/folder-scan-ts/items';
import { createXmlOrderCollector, normalizeSerial, parseXmlDate } from './ref/folder-scan-ts/order';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11093) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const el = (n: string, b: string) => '<' + n + '>' + b + '</' + n + '>';
const WS = ['', '', '', ' ', '\n  ', '\u00a0', '\t', '\u3000'];
const v = (s: string) => pick(WS) + s + pick(WS);
const SERIALS = ['1', '2', '007', '１２', '３', '-3', '1a', '', '1234567890123456', '123456789012345', '0', ' 4 ', '5.0', 'x', '９９', '1\u30002'];
const DATES = ['2026-11-05', '2026/1/9', '20261105', '２０２６－１１－０５', '2026年2月3日', '2026-02-30', '2026-13-01', '2024-02-29', '2023-02-29', '1999.12.31', ' 2026-11-05 ', '2026-1-1',
  '2026/01-01', 'Nov 5', '20261105x', '2026年2月3', '0999-01-01', '1000-01-01', '2026-00-10', '2026-04-31', '２０２６／０１／０２', '2026ー03ー04', '2000-02-29', '1900-02-29', '2026-1-001', '202611-05', '2026.11.05.', '２０２６年１２月３１日', '', '20260230', '２０２６．１１．０５', '2026．1．2'];
const NAMES = ['a1.jpg', 'a2.jpg', 'b1.pdf', 'c1.p21', 'd1.dxf', 'e1.txt', 'f1.png'];
const maybe = (s: string, p = 5) => rnd(p) ? s : '';

function fileEntries(tag: string, extra: () => string): string {
  const k = 1 + rnd(3);
  let o = '';
  for (let i = 0; i < k; i++) o += el(tag, v(pick(NAMES).toUpperCase())) + (rnd(3) === 0 ? extra() : '');
  return o;
}
function xmlOf(): { text: string; root: string } {
  const kind = rnd(7);
  const recs = 1 + rnd(4);
  let body = '', root = '';
  for (let r = 0; r < recs; r++) {
    const noise = () => rnd(4) === 0 ? el('備考', v(pick(['x.y', '1.5', 'a1.jpg']))) : '';
    if (kind === 0) {
      root = 'photodata';
      const ser = maybe(el('シリアル番号', v(pick(SERIALS))));
      const inner = rnd(3) ? el('写真ファイル情報', maybe(el('シリアル番号', v(pick(SERIALS)))) + fileEntries('写真ファイル名', noise)) : fileEntries('写真ファイル名', noise) + ser;
      body += el('写真情報', inner + maybe(el('撮影情報', maybe(el('撮影年月日', v(pick(DATES)))) + noise())) + (rnd(5) === 0 ? el('撮影年月日', v(pick(DATES))) : ''));
    } else if (kind === 1) {
      root = 'meetdata';
      body += el('打合せ簿情報', fileEntries('打合せ簿オリジナルファイル名', noise) + maybe(el('シリアル番号', v(pick(SERIALS)))) + maybe(el('関連資料', el('シリアル番号', v(pick(SERIALS))))) +
        maybe(el('発行日付', v(pick(DATES)))) + maybe(el('受理日付', v(pick(DATES)))) + maybe(el('完了日付', v(pick(DATES)))));
    } else if (kind === 2) {
      root = 'drawingdata';
      body += el('図面情報', fileEntries('図面ファイル名', noise) + maybe(el('図面番号', v(pick(SERIALS)))));
    } else if (kind === 3) {
      root = 'othrsdata';
      const one = () => el('オリジナルファイル情報', maybe(el('シリアル番号', v(pick(SERIALS)))) + fileEntries('オリジナルファイル名', noise));
      body += rnd(2) ? el('サブフォルダ情報', el('サブフォルダ名', 'ORG') + one() + (rnd(2) ? one() : '')) : one();
    } else if (kind === 4) {
      root = 'plandata';
      body += el('施工計画書情報', fileEntries('施工計画書オリジナルファイル名', noise) + maybe(el('シリアル番号', v(pick(SERIALS)))));
    } else if (kind === 5) {
      root = pick(['registerdata', 'regdata']);
      body += el('台帳情報', el('オリジナルファイル情報', maybe(el('シリアル番号', v(pick(SERIALS)))) + fileEntries('オリジナルファイル名', noise)) + maybe(el('シリアル番号', v(pick(SERIALS)))));
    } else {
      root = pick(['photodata', 'meetdata', 'x']);
      body += fileEntries(pick(['写真ファイル名', '打合せ簿オリジナルファイル名', 'ファイル名']), noise);
    }
  }
  const dtd = root === 'regdata' || (kind === 5 && rnd(2)) ? '<!DOCTYPE ' + root + ' SYSTEM "REGIST06.DTD">' : rnd(8) === 0 ? '<!DOCTYPE ' + root + ' SYSTEM "PHOTO05.DTD">' : '';
  return { text: '<?xml version="1.0" encoding="Shift_JIS"?>' + dtd + '<' + root + '>' + body + '</' + root + '>', root };
}
const DIRS = ['', 'p/', 'p/sub/', 'q/', 'p/sub/deep/'];
function caseOf() {
  const xmls: { path: string; text: string }[] = [];
  for (let i = 1 + rnd(5); i > 0; i--) { const dir = pick(DIRS); xmls.push({ path: dir + pick(['photo.xml', 'MEET.XML', 'a.xml', 'DRAW.XML']), text: xmlOf().text }); }
  const mode = rnd(3);   // 実ファイルのパス: XML のあるフォルダの下 / どの XML からも同じ / 別のフォルダ
  return { xmls, mode };
}
const keyOf = (mode: number, dir: string, value: string) => (mode === 0 ? dir : mode === 1 ? 'p/' : pick(['p/', 'p/sub/', ''])) + value.toLowerCase();

function run(c: ReturnType<typeof caseOf>) {
  // 実ファイルのパスは両方で同じ並びになるように先に決める (葉ごとに乱数を 1 回)
  const keys = new Map<string, string>();
  const ref = createXmlOrderCollector();
  const refRet: boolean[] = [];
  const sc = metaScan(NAMES, 1e9);
  const newRet: boolean[] = [];
  try {
    c.xmls.forEach((x, xi) => {
      const dir = x.path.toLowerCase().replace(/[^/]*$/, '');
      const f: MetaXmlFile = { name: x.path.split('/').pop()!, customPath: x.path };
      sc.xml(f, x.text);
      const doc = new DOMParser().parseFromString(stripXmlDeclEncoding(x.text).replace(/\bxmlns="[^"]*"/gi, ''), 'text/xml');
      const p = detectXmlProfile(doc);
      const all = Array.from(doc.querySelectorAll('*')).filter(e => !e.firstElementChild);
      expect(f.scanIdx !== undefined && (f.xmlProfile ?? -1) >= 0).toBe(!!p && f.scanIdx !== undefined);
      if (!p || f.scanIdx === undefined) return;
      for (const l of sc.leaves(f)) {
        const leaf = all[l.no];
        const kk = keys.get(xi + ':' + l.no) ?? (() => { const k = keyOf(c.mode, dir, l.text); keys.set(xi + ':' + l.no, k); return k; })();
        refRet.push(ref.note(p, leaf, x.path.toLowerCase(), dir, kk));
        newRet.push(sc.note(f, l.no, x.path.toLowerCase(), dir, kk));
      }
    });
    const got: Record<string, unknown> = {};
    for (const [k, o] of sc.orders()) got[k] = o;
    const want: Record<string, unknown> = {};
    for (const [k, o] of ref.info) want[k] = { xml: o.xml, rec: o.rec, child: o.child, profile: o.profile, serial: o.serial, serialTag: o.serialTag, day: o.day, dateTag: o.dateTag, dateRaw: o.dateRaw, dup: !!o.dup };
    return { refRet, newRet, got, want };
  } finally { sc.end(); }
}

describe('管理ファイルの順・番号・日付 (scan_note) が 0.11092 の TypeScript と同じ', () => {
  test('乱数の管理ファイルの並び ' + N + ' 個', () => {
    let notes = 0, taken = 0, serials = 0, days = 0, dups = 0, multiXml = 0;
    for (let i = 0; i < N; i++) {
      const c = caseOf();
      const r = run(c);
      if (JSON.stringify(r.newRet) !== JSON.stringify(r.refRet) || JSON.stringify(r.got) !== JSON.stringify(r.want)) {
        if (process.env.KERNELS_DUMP) require('fs').writeFileSync(process.env.KERNELS_DUMP, JSON.stringify({ c, r }, null, 1));
        expect({ i, c, ret: r.newRet, info: r.got }).toEqual({ i, c, ret: r.refRet, info: r.want });
      }
      notes += r.refRet.length; taken += r.refRet.filter(Boolean).length;
      for (const o of Object.values(r.want) as { serial: number | null; day: number | null; dup: boolean; xml: string }[]) { if (o.serial !== null) serials++; if (o.day !== null) days++; if (o.dup) dups++; }
      if (new Set(Object.values(r.want).map(o => (o as { xml: string }).xml)).size > 1) multiXml++;
    }
    process.stderr.write(JSON.stringify({ notes, taken, serials, days, dups, multiXml }) + '\n');
    expect(taken).toBeGreaterThan(N);
    expect(serials).toBeGreaterThan(N / 2);
    expect(days).toBeGreaterThan(N / 4);
    expect(dups).toBeGreaterThan(N / 20);
  }, 120_000);
  test('記録の探し方 (手書きの例。乱数で当たりにくい形)', () => {
    const xmls = [
      // ルート要素が記録の名前 (ルートは記録にしない)
      { path: 'p/a.xml', text: '<!DOCTYPE 台帳情報 SYSTEM "REGIST06.DTD"><台帳情報><オリジナルファイル名>A1.JPG</オリジナルファイル名></台帳情報>' },
      // その他資料: 記録がサブフォルダ情報の外側にあり、ファイルの名前は番号を持たないサブフォルダ情報の直下 (そこより上は記録にしない)
      { path: 'p/b.xml', text: '<othrsdata><x><シリアル番号>5</シリアル番号><サブフォルダ情報><オリジナルファイル名>B1.PDF</オリジナルファイル名></サブフォルダ情報></x></othrsdata>' },
      // その他資料: 番号のある祖先が葉の親より上 (葉の親は番号を持たない)
      { path: 'p/c.xml', text: '<othrsdata><y><シリアル番号>7</シリアル番号><z><w><オリジナルファイル名>C1.TXT</オリジナルファイル名></w></z></y></othrsdata>' },
      // 台帳の記録は、ルートの直下のファイル名の葉を記録にしない
      { path: 'p/d.xml', text: '<registerdata><オリジナルファイル名>D1.DXF</オリジナルファイル名></registerdata>' },
    ];
    let taken = 0;
    for (const x of xmls) {
      const sc = metaScan(['a1.jpg', 'b1.pdf', 'c1.txt', 'd1.dxf'], 1e9);
      try {
        const f: MetaXmlFile = { name: x.path.split('/').pop()!, customPath: x.path };
        sc.xml(f, x.text);
        const doc = new DOMParser().parseFromString(x.text, 'text/xml');
        const p = detectXmlProfile(doc);
        const ref = createXmlOrderCollector();
        const all = Array.from(doc.querySelectorAll('*')).filter(e => !e.firstElementChild);
        const ls = f.scanIdx === undefined ? [] : sc.leaves(f);
        const refRet: boolean[] = [], newRet: boolean[] = [];
        for (const l of ls) {
          if (p) refRet.push(ref.note(p, all[l.no], x.path, 'p/', 'p/' + l.text.toLowerCase()));
          if ((f.xmlProfile ?? -1) >= 0) newRet.push(sc.note(f, l.no, x.path, 'p/', 'p/' + l.text.toLowerCase()));
        }
        expect(newRet).toEqual(refRet);
        const got: Record<string, unknown> = {};
        for (const [k, o] of sc.orders()) got[k] = o;
        const want: Record<string, unknown> = {};
        for (const [k, o] of ref.info) want[k] = { xml: o.xml, rec: o.rec, child: o.child, profile: o.profile, serial: o.serial, serialTag: o.serialTag, day: o.day, dateTag: o.dateTag, dateRaw: o.dateRaw, dup: !!o.dup };
        expect(got).toEqual(want);
        taken += refRet.filter(Boolean).length;
      } finally { sc.end(); }
    }
    expect(taken).toBeGreaterThan(1);
  });
  test('番号と日付の読み方 (normalizeSerial・parseXmlDate は note の中で)', () => {
    // 1 つの管理ファイルに 1 件ずつ書いて、読んだ値を前の TypeScript の読み方と比べる
    for (const s of SERIALS) for (const d of DATES) {
      const text = '<photodata><写真情報><写真ファイル名>A1.JPG</写真ファイル名><写真ファイル情報><シリアル番号>' + s + '</シリアル番号></写真ファイル情報><撮影情報><撮影年月日>' + d + '</撮影年月日></撮影情報></写真情報></photodata>';
      const sc = metaScan(NAMES, 1e9);
      try {
        const f: MetaXmlFile = { name: 'P.XML', customPath: 'p/P.XML' };
        sc.xml(f, text);
        const l = sc.leaves(f).find(x => x.text === 'A1.JPG')!;
        expect(sc.note(f, l.no, 'p/p.xml', 'p/', 'p/a1.jpg')).toBe(true);
        const o = sc.orders().get('p/a1.jpg')!;
        const trimmed = s.trim(), dt = d.trim();
        expect(o.serial).toBe(trimmed ? normalizeSerial(trimmed) : null);
        expect(o.day).toBe(dt ? parseXmlDate(dt) : null);
      } finally { sc.end(); }
    }
  });
});
