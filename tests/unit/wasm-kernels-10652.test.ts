// 【追加 0.10652】一太郎のシート (複数の文書) の並び (readJtdSheets・sheetsByInfo) を rust/kernels (jtd_sheets.rs) に移したものが、
// 0.10651 までの TypeScript (tests/unit/ref/jtd-read-ts.ts に凍結) と同じ物を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { writeFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { readJtdSheets } from '../../src/office-core/jtd/read';
import type { Cfb } from '../../src/office-core/common/cfb';
import * as RefRead from './ref/jtd-read-ts';
import { canon, run } from './jtd-compare';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10652) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const u16s = (s: string) => [...s].flatMap(c => { const out: number[] = []; for (let i = 0; i < c.length; i++) out.push(...le16(c.charCodeAt(i))); return out; });
const NAMES = ['', 'シート', 'Sheet', 'a\0\0', '\ufeffBOM', '\ud800x', 'x\ud83d\ude00', '"\\\n', 'とても長い名前とても長い名前とても長い名前とても長い名前とても長い名前とても長い名前とても長い名前'];
const name = () => pick(NAMES);
const spoil = (a: number[]) => { if (!rnd(6)) for (let k = 1 + rnd(2); k > 0 && a.length; k--) a[rnd(a.length)] = rnd(256); if (!rnd(10)) a.length = rnd(a.length + 1); if (!rnd(12)) a.push(rnd(256)); return a; };

function make(): Cfb {
  const ids = Array.from({ length: rnd(5) }, () => pick([0, 1, 2, 10, 0xabc, 0x10000, rnd(20)]));
  const dirs = [...new Set([...ids.map(i => pick(['DOCS_', 'docs_', 'Docs_', 'DOCſ_']) + i.toString(16).padStart(4, '0')), ...(rnd(3) ? [] : [pick(['DOCS_00ZZ', 'DOCS_12345', 'DocItemInfo', 'DOCS_ı001', 'DOCS_00ab'])])])];
  const hasText = new Set(dirs.filter(() => rnd(6)));
  const items = rnd(5) ? ids.flatMap(id => { const n = name(); const k = pick([n.length, n.length, 70]); return [...le32(rnd(3)), ...le32(k), ...u16s(n).slice(0, k * 2), ...(k * 2 > u16s(n).length ? new Array(k * 2 - u16s(n).length).fill(0) : []), ...le32(id), ...new Array(26).fill(0)]; }) : [];
  const itemInfo = spoil([...le32(rnd(8) ? ids.length : ids.length + 1), ...items]);
  const oles = Array.from({ length: rnd(3) }, () => { const n = name(), a = name(); return [...le32(256), ...le32(2), ...le32(rnd(4)), ...le32(n.length), ...u16s(n), ...le32(a.length), ...u16s(a), ...new Array(86).fill(0)]; });
  const oleInfo = spoil([...le32(oles.length), ...oles.flat()]);
  const sheetsN = rnd(8) ? ids.length + 1 + rnd(2) : pick([0, 300]);
  const kinds = Array.from({ length: Math.min(sheetsN, 20) }, (_, k) => k === 0 && rnd(6) ? [2, 0] : [pick([0, 0, 0, 1, 2, 3]), rnd(Math.max(1, ids.length + 1))]);
  const root = name();
  const info = rnd(4)
    ? [...le32(sheetsN), ...kinds.flatMap(([t, r]) => [...le16(t), ...le16(r), ...new Array(12).fill(0)]), ...le32(rnd(5)), ...new Array(18).fill(0), ...le32(root.length), ...u16s(root), ...new Array(8).fill(0)]
    : [...le32(ids.length + 1), ...new Array(32).fill(0), ...le32(rnd(4)), ...new Array(18).fill(0), ...le32(root.length), ...u16s(root)];   // 今までの形
  const infoB = spoil(info);
  const streams = new Map<string, Uint8Array>();
  if (rnd(8)) streams.set('ObjectSheets/SheetInfo', new Uint8Array(infoB));
  if (rnd(6)) streams.set('ObjectSheets/DocSheet/DocItemInfo', new Uint8Array(itemInfo));
  if (rnd(3)) streams.set('ObjectSheets/OleSheet/ItemInfo', new Uint8Array(oleInfo));
  for (const d of dirs) if (hasText.has(d)) streams.set('ObjectSheets/DocSheet/' + d + '/DocumentText', new Uint8Array([rnd(256)]));
  const sub = [...dirs, ...(streams.has('ObjectSheets/DocSheet/DocItemInfo') ? ['DocItemInfo'] : [])];
  return { sub: (...n: string[]) => (n.join('/') === 'ObjectSheets/DocSheet' ? sub : []), at: (...n: string[]) => streams.get(n.join('/')) ?? null } as unknown as Cfb;
}

describe('0.10652 一太郎のシートの並び (readJtdSheets)', () => {
  test('シートの並びが同じ', () => {
    let found = 0;
    const cov: Record<string, number> = {};
    for (let k = 0; k < N; k++) {
      const c = make();
      const x = run(() => readJtdSheets(c)), y = run(() => RefRead.readJtdSheets(c));
      if (x !== y) { const a = canon(readJtdSheets(c)), b = canon(RefRead.readJtdSheets(c)); const i = a.findIndex((l, j) => l !== b[j]); expect(a.slice(i, i + 3).join('\n'), 'sheets ' + k).toBe(b.slice(i, i + 3).join('\n')); }
      expect(x, 'sheets ' + k).toBe(y);
      const ref = RefRead.readJtdSheets(c);
      if (ref) { found++; for (const sh of ref.sheets) { const key = sh.ole ? (sh.app === undefined ? 'oleNoApp' : 'ole') : sh.root ? (sh.name.startsWith('Sheet') ? 'rootDefault' : 'root') : 'doc'; cov[key] = (cov[key] || 0) + 1; } }
    }
    expect(found).toBeGreaterThan(N / 10);
    if (process.env.COV10652) writeFileSync('/tmp/cov10652.json', JSON.stringify({ found, ...cov }));
  });
});
