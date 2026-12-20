// @vitest-environment happy-dom
// 【追加 0.11311】同じ名前のファイルから記録の付く先を選ぶ (rust/kernels scan_meta.rs の scan_pick) が、0.11291 までの TypeScript
// (tests/unit/ref/folder-scan-ts/pick.ts の pickXmlTargetHints) と同じ選び方か。手掛かり (scan_hints) は wasm-kernels-scan が突き合わせ済みなので、ここでは部品のものを使う。
import { describe, expect, test } from 'vitest';
import { metaScan, type MetaXmlFile } from '../../src/app/delivery/meta-scan';
import { pickXmlTargetHints, type PickFile } from './ref/folder-scan-ts/pick';

const N = Number(process.env.KERNELS_FUZZ || 600);
let seed = Number(process.env.KERNELS_SEED || 7);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const TOPS = ['ROOT', 'Other', 'r3'];
const DIRS = ['PHOTO', 'photo', 'PIC', 'A', 'B', 'PHOTO/PIC', 'PHOTO/A', 'OTHRS/ORG001', 'DRAWINGF', '日本'];
const NAMES = ['p1.jpg', 'P2.JPG', 'map.jpg', 'ＸＹ.jpg'];
const HINTS = ['PIC', 'a', 'B', '日本', 'photo', 'org001', 'x.y', 'p/q'];
const FOLDERS = ['photo', 'pic', 'a', 'b', 'org001', '日本', 'root', 'drawingf'];

function caseOf() {
  const files: (PickFile & { name: string })[] = [];
  const nt = 1 + rnd(3), tops = TOPS.slice(0, nt);
  for (let i = 3 + rnd(14); i > 0; i--) {
    const top = pick(tops), dir = rnd(5) ? pick(DIRS) + '/' : '', name = pick(NAMES);
    files.push({ name, customPath: top + '/' + dir + name, delivery: top });
  }
  const xmlTop = pick(tops), xmlDir = rnd(2) ? '' : pick(DIRS) + '/';
  const xmlPath = xmlTop + '/' + xmlDir + 'DATA.XML';
  let body = '';
  for (let i = 1 + rnd(5); i > 0; i--) {
    const val = (rnd(3) === 0 ? pick(DIRS).replace('/', '\\') + '\\' : rnd(4) === 0 ? pick(['A/', 'B/', 'PIC/', './PHOTO/']) : '') + pick(NAMES);
    const ws = (s: string) => pick(['', ' ', '\n']) + s + pick(['', ' ']);
    const tg = pick(['フォルダ名', 'DIR_NAME', 'foldername', '名称']);
    const hint = rnd(2) ? '<' + tg + '>' + ws(pick(HINTS)) + '</' + tg + '>' : '';
    body += '<photo>' + (rnd(3) === 0 ? hint : '') + '<写真ファイル名>' + ws(val) + '</写真ファイル名>' + hint + '</photo>';
  }
  const text = '<?xml version="1.0"?><photodata>' + (rnd(3) === 0 ? '<フォルダ名>' + pick(HINTS) + '</フォルダ名>' : '') + body + '</photodata>';
  return { files, xml: { name: 'DATA.XML', customPath: xmlPath, text }, xmlTop, multi: rnd(2) === 0 || nt >= 2 };
}

describe('同じ名前のファイルの選び方 (scan_pick) が 0.11291 の TypeScript と同じ', () => {
  test('乱数 ' + N + ' 個', () => {
    let leaves = 0, picked = 0, none = 0, empty = 0, byRel = 0, byHint = 0, multiCand = 0;
    for (let i = 0; i < N; i++) {
      const c = caseOf();
      const deliveries = [...new Set(c.files.map(f => f.delivery!))];
      const s = metaScan(c.files.map(f => f.name), 1e9);
      try {
        const f: MetaXmlFile = { name: c.xml.name, customPath: c.xml.customPath };
        s.xml(f, c.xml.text);
        if (f.scanIdx === undefined) continue;
        const dno = new Map<string, number>(), no = (d: string) => { let n = dno.get(d); if (n === undefined) dno.set(d, n = dno.size); return n; };
        s.files(c.files.map(x => ({ lp: x.customPath!.toLowerCase(), nameLower: x.name.toLowerCase(), delivery: no(x.delivery!), path: x.customPath! })));
        const xmlDirLower = c.xml.customPath.toLowerCase().replace(/[^/]*$/, '');
        const parts = c.xml.customPath.split('/').filter(p => p !== '');
        const folderLower = parts.length > 1 ? parts[parts.length - 2].toLowerCase() : 'root';
        const xmlDel = c.xmlTop;
        for (const l of s.leaves(f)) {
          leaves++;
          const nameLower = l.text.split(/[/\\]/).pop()!.toLowerCase();
          const folder = rnd(3) === 0 ? pick(FOLDERS) : folderLower;
          const rel = l.text.replaceAll('\\', '/').split('/').map(x => x.trim()).filter(x => x !== '' && x !== '.').join('/').toLowerCase();
          const r = s.record(f, l.no, folder, nameLower);
          const cands = c.files.map((x, k) => [x, k] as const).filter(([x]) => x.name.toLowerCase() === nameLower);
          const got = s.pick(f, r.rec, { nameLower, rel, xmlDirLower, folderLower: folder, delivery: no(xmlDel), multi: c.multi });
          let want: number;
          if (!cands.length) want = -2;
          else {
            const w = pickXmlTargetHints(cands.map(([x]) => x), xmlDirLower, folder, () => s.hints(f, r.rec), xmlDel, rel, c.multi);
            want = w ? c.files.indexOf(w as never) : -1;
          }
          if (got !== want) expect({ i, c, l, folder, got }).toEqual({ i, c, l, folder, got: want });
          if (want === -2) empty++; else if (want === -1) none++; else picked++;
          if (cands.length > 1) multiCand++;
          if (rel.includes('/')) byRel++;
          if (s.hints(f, r.rec).length) byHint++;
        }
        void deliveries;
      } finally { s.end(); }
    }
    process.stderr.write(JSON.stringify({ leaves, picked, none, empty, byRel, byHint, multiCand }) + '\n');
    expect(picked).toBeGreaterThan(leaves / 4);
    expect(none).toBeGreaterThan(leaves / 100);
    expect(empty).toBeGreaterThan(leaves / 20);
    expect(byRel).toBeGreaterThan(leaves / 10);
    expect(byHint).toBeGreaterThan(leaves / 5);
    expect(multiCand).toBeGreaterThan(leaves / 4);
  }, 120_000);
});

/** 手書きの例 (乱数では当たりにくい形)。paths はファイルのパス (順が番号)、返りは scan_pick の答え (前の TypeScript とも同じ) */
function hand(paths: string[], xmlPath: string, value: string, folder: string, hint = ''): number {
  const s = metaScan(paths.map(x => x.split('/').pop()!), 1e9);
  try {
    const f: MetaXmlFile = { name: xmlPath.split('/').pop()!, customPath: xmlPath };
    s.xml(f, '<?xml version="1.0"?><photodata><photo><写真ファイル名>' + value + '</写真ファイル名>' + hint + '</photo></photodata>');
    s.files(paths.map(x => ({ lp: x.toLowerCase(), nameLower: x.split('/').pop()!.toLowerCase(), delivery: 0, path: x })));
    const l = s.leaves(f)[0];
    const nameLower = value.split(/[/\\]/).pop()!.toLowerCase();
    const rel = value.replaceAll('\\', '/').split('/').filter(x => x !== '' && x !== '.').join('/').toLowerCase();
    const xmlDirLower = xmlPath.toLowerCase().replace(/[^/]*$/, '');
    const r = s.record(f, l.no, folder, nameLower);
    const got = s.pick(f, r.rec, { nameLower, rel, xmlDirLower, folderLower: folder, delivery: 0, multi: false });
    const files = paths.map(x => ({ name: x.split('/').pop()!, customPath: x }));
    const cands = files.filter(x => x.name.toLowerCase() === nameLower);
    const w = cands.length ? pickXmlTargetHints(cands, xmlDirLower, folder, () => s.hints(f, r.rec), '', rel, false) : undefined;
    expect(got).toBe(cands.length ? (w ? files.indexOf(w) : -1) : -2);
    return got;
  } finally { s.end(); }
}
describe('同じ名前のファイルの選び方 (手書きの例)', () => {
  test('フォルダ付きの値に合う候補が 2 つ以上: XML の下のものを選ぶ', () => {
    expect(hand(['Other/a/map.jpg', 'ROOT/PHOTO/a/map.jpg'], 'ROOT/PHOTO/D.XML', 'a/map.jpg', 'photo')).toBe(1);
  });
  test('XML のある所は、パスの先頭で見る (途中に含むだけでは選ばない)', () => {
    expect(hand(['x/root/photo/p.jpg', 'root/photo/p.jpg'], 'root/photo/D.XML', 'p.jpg', 'photo')).toBe(1);
  });
  test('フォルダの名前は前後の / ごと探す', () => {
    expect(hand(['r/photox/p.jpg', 'r/photo/p.jpg'], 'q/D.XML', 'p.jpg', 'photo')).toBe(1);
  });
  test('値にフォルダが無ければ、名前だけの候補も外さない', () => {
    expect(hand(['p.jpg', 'r/p.jpg'], 'D.XML', 'p.jpg', 'root')).toBe(0);
  });
  test('手掛かりのフォルダ名で絞る', () => {
    expect(hand(['q/a/p.jpg', 'q/b/p.jpg'], 'q/D.XML', 'p.jpg', 'root', '<フォルダ名>B</フォルダ名>')).toBe(1);
  });
  test('名前の合うファイルが無ければ -2', () => {
    expect(hand(['q/a/p.jpg'], 'q/D.XML', 'z.jpg', 'root')).toBe(-2);
  });
});
