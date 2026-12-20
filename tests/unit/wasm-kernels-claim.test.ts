// @vitest-environment happy-dom
// 【追加 0.11321】ファイルに付く記録を近い XML のものにする所と、無いファイルの行の置き場 (rust/kernels scan_meta.rs の scan_claim・scan_phantom) が、
// 0.11311 までの TypeScript (tests/unit/ref/folder-scan-ts/claim.ts) と同じか。呼び出しの列を乱数で作って、答えを 1 つずつ比べる。
import { describe, expect, test } from 'vitest';
import { metaScan } from '../../src/app/delivery/meta-scan';
import { ClaimRef, type ClaimFile } from './ref/folder-scan-ts/claim';

const N = Number(process.env.KERNELS_FUZZ || 600);
let seed = Number(process.env.KERNELS_SEED || 11);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const DIRS = ['PHOTO', 'photo', 'MEET/ORG', 'meet/org', 'DRAWINGF', '日本', 'İstanbul', 'ＡＢ', 'A B', 'x'];
const NAMES = ['p1.jpg', 'P2.JPG', 'ＸＹ.jpg', 'İ.jpg', 'a b.txt'];
const KEYS = ['root/photo/photo.xml', 'root/meet/meet.xml', 'root/データ.xml', 'root/x.xml'];
const RELS = ['p1.jpg', 'sub/p9.jpg', 'A\\B/z.jpg', './q.jpg', '../w.jpg', ' / x.jpg', '', ' ', '/', '..', 'ＸＹ.jpg', 'İ.jpg', 'meet/org/P2.JPG', 'PHOTO/p1.jpg', 'a/ /b.jpg'];

describe('近い XML の記録・無いファイルの置き場 (scan_claim・scan_phantom) が 0.11311 の TypeScript と同じ', () => {
  test('乱数の呼び出し ' + N + ' 列', () => {
    let claims = 0, denied = 0, strongs = 0, phantoms = 0, nulls = 0, fromDirs = 0, ties = 0;
    for (let i = 0; i < N; i++) {
      const files: ClaimFile[] = [];
      const tops = ['ROOT', 'Root'];
      for (let k = 3 + rnd(12); k > 0; k--) { const name = pick(NAMES); files.push(rnd(6) ? { name, customPath: pick(tops) + '/' + (rnd(4) ? pick(DIRS) + '/' : '') + name } : { name }); }
      const ref = new ClaimRef(files);
      const s = metaScan(files.map(f => f.name), 1e9);
      try {
        s.files(files.map(f => ({ lp: (f.customPath || f.name).toLowerCase(), nameLower: f.name.toLowerCase(), delivery: 0, path: f.customPath || f.name })));
        const xmlDirs = ['', 'root/', 'root/photo/', 'root/meet/org/', 'root/日本/', 'root/photo/pic/'];
        for (let step = 40 + rnd(40); step > 0; step--) {
          if (rnd(3) > 0) {
            const at = rnd(files.length), strong = rnd(3) > 0, key = pick(KEYS), xd = pick(xmlDirs);
            const want = ref.claim(at, strong, key, xd), got = s.claim(at, strong, key, xd);
            if (got !== want) expect({ i, step, at, strong, key, xd, got }).toEqual({ i, step, at, strong, key, xd, got: want });
            claims++; if (!want) denied++; if (strong) strongs++;
          } else {
            const key = pick(KEYS), xml = pick(['ROOT/', 'Root/photo/', 'root/', 'ＲＯＯＴ/', '']), rel = pick(RELS);
            const want = ref.phantom(key, xml, rel), got = s.phantom(key, xml, rel);
            if (JSON.stringify(got) !== JSON.stringify(want)) expect({ i, step, key, xml, rel, got }).toEqual({ i, step, key, xml, rel, got: want });
            phantoms++; if (!want) nulls++; else if (!rel.replaceAll('\\', '/').split('/').map(x => x.trim()).filter(x => x && x !== '.' && x !== '..').slice(0, -1).length && ref.xmlFileDirs.has(key)) fromDirs++;
            if (ref.xmlFileDirs.get(key) && new Set([...ref.xmlFileDirs.get(key)!.values()]).size < ref.xmlFileDirs.get(key)!.size) ties++;
          }
        }
      } finally { s.end(); }
    }
    process.stderr.write(JSON.stringify({ claims, denied, strongs, phantoms, nulls, fromDirs, ties }) + '\n');
    expect(denied).toBeGreaterThan(claims / 20);
    expect(strongs).toBeGreaterThan(claims / 2);
    expect(nulls).toBeGreaterThan(phantoms / 20);
    expect(nulls).toBeLessThan(phantoms / 2);
    expect(fromDirs).toBeGreaterThan(phantoms / 10);
    expect(ties).toBeGreaterThan(phantoms / 20);
  }, 120_000);
});
