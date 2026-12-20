// @vitest-environment happy-dom
// 速さのレビュー 13 巡目 8 回目 (0.5491): フォルダを開くとき、後で使わないと文字だけで分かる XML を DOM にしない (xmlSkimUnused)
import { beforeAll, describe, expect, test } from 'vitest';
import { namesDeliveredFile } from '../../src/app/delivery/file-kinds';
import * as R from './ref/folder-scan-ts/pass1';   // 【変更 0.11021】1 回目のなめは rust/kernels の scan_meta.rs に移した。ここは 0.11344 までの控えで試す (突き合わせは wasm-kernels-scan)

// delivery/folder-scan は読み込むときに #loading-status を探すので、置いてから読み込む (review-0904 と同じ)
let F: typeof import('../../src/app/delivery/folder-scan');
beforeAll(async () => {
  const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el);
  F = await import('../../src/app/delivery/folder-scan');
});
const file = (path: string) => { const x: any = new File(['x'], path.split('/').pop()!); x.customPath = path; return x; };

describe('xmlPlaceKept は xmlKeptByPlace と同じ答えで、控えに足さない', () => {
  test('0.904 の並び', () => {
    const paths = ['ROOT/INDEX_C.XML', 'ROOT/OTHER.XML', 'ROOT/ICON/DATA/S0001.xml', 'ROOT/ICON/DATA/S0002.xml', 'ROOT/ICON/DATA/DATA.XML',
      'ROOT/PHOTO/PHOTO.XML', 'ROOT/SUB/INDEX_D.XML', 'ROOT/SUB/A.XML', 'ROOT/SUB/B.XML', 'ROOT/SUB/b.xml'];
    const seen = new Set<string>();
    for (const p of paths) {
      const before = [...seen].join('|');
      const peek = R.xmlPlaceKept(file(p), seen);
      expect([...seen].join('|')).toBe(before);
      expect(R.xmlKeptByPlace(file(p), seen)).toBe(peek);
    }
  });
});

// 乱数の XML を作り、葉を控えておく。DOM の走査 (buildDirectoryAndMetadata) が使う条件を、控えた葉から求める
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }
const names = ['p0000001.jpg', 'a b.pdf', 'Plan.DXF', 'readme', 'x.y.z.txt'];
const map = new Map<string, unknown[]>(names.map(n => [n.toLowerCase(), [1]]));
function makeXml(r: () => number) {
  const leaves: { tag: string; value: string }[] = [];
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const texts = () => {
    const k = r();
    if (k < 0.04) return pick(names);
    if (k < 0.07) return pick(['DIR/', 'a\\b\\', ' ', ' ']) + pick(names) + pick(['', ' ', ' ', '\n']);
    if (k < 0.09) return 'x>' + pick(names);
    if (k < 0.1) return pick(['P0000001.JPG', 'PLAN.dxf']);
    return pick(['12.5', 'abc', '2026-12-16', ' 1.0 ', 'x/y', '', 'a>b', 'q.jpg', '日本語']);
  };
  const tags = ['点', 'X', 'Y', 'data', 'p:item', '備考', 'Name'];
  const el = (depth: number): string => {
    const tag = pick(tags);
    const attr = r() < 0.2 ? ' a="1/2"' : '';
    if (depth > 3 || r() < 0.5) {
      if (r() < 0.1) return `<${tag}${attr}/>`;
      const v = texts();
      leaves.push({ tag, value: v });
      return `<${tag}${attr}>${v}</${tag}>`;
    }
    let s = `<${tag}${attr}>`;
    const n = 1 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) s += (r() < 0.3 ? '\n  ' : '') + el(depth + 1);
    return s + `</${tag}>`;
  };
  const root = pick(['root', 'ns:データ', '施工履歴']);
  let body = '';
  for (let i = 0; i < 3 + Math.floor(r() * 6); i++) body += el(1);
  const xml = (r() < 0.7 ? '<?xml version="1.0" encoding="UTF-8"?>\n' : '') + `<${root} xmlns="u">${body}</${root}>`;
  const used = leaves.some(({ tag, value }) => {
    const v = value.trim().replaceAll('\u00a0', ' ');
    if (!v.includes('.')) return false;
    return !!map.get((v.split(/[/\\]/).pop() || '').toLowerCase())?.length || namesDeliveredFile(tag, v);
  });
  return { xml, used, root: root.includes(':') ? root.split(':')[1] : root };
}

describe('xmlSkimUnused', () => {
  test('乱数の XML 5,000 個: 「使わない」と答えたものは、DOM で見ても使わない。根の名前も合う', () => {
    const r = rng(5491);
    let skipped = 0, unused = 0;
    for (let i = 0; i < 5000; i++) {
      const { xml, used, root } = makeXml(r);
      const got = R.xmlSkimUnused(xml, map);
      if (!used) unused++;
      if (got !== null) { skipped++; expect(used, xml).toBe(false); expect(got).toBe(root); }
    }
    expect(skipped).toBeGreaterThan(unused * 0.5);   // 多くの使わない XML を飛ばせる
  });
  test('見分けられない形・フォルダ名などの項目は DOM にする', () => {
    const ok = '<?xml version="1.0"?>\n<r><a>1.5</a></r>';
    expect(R.xmlSkimUnused(ok, map)).toBe('r');
    for (const s of ['<r><!-- c --><a>1</a></r>', '<r><a><![CDATA[x]]></a></r>', '<!DOCTYPE r><r/>', '<r><?pi x?><a>1</a></r>',
      '<r><a>a&amp;b</a></r>', '<r><写真フォルダ名>PIC</写真フォルダ名></r>', '<r><DIR_name>X</DIR_name></r>', '<r><写真ファイル名>q.jpg</写真ファイル名></r>',
      '<r><a>DIR/P0000001.jpg </a></r>', '<r><a>x>readme</a></r>', 'text', '']) expect(R.xmlSkimUnused(s, map), s).toBe(null);
  });
  test('名前に < > を含むファイルがあれば使わない', () => {
    expect(R.fileNamesSkimSafe(map)).toBe(true);
    expect(R.fileNamesSkimSafe(new Map([['a>b.jpg', [1]]]))).toBe(false);
  });
});

describe('R2 壊れた塊からの読み直し (xlsx)', () => {
  test('rest(k) は k 番目の塊から終わりまでを包んだもの', async () => {
    const { splitSheetData } = await import('./ref/xlsx-ts');
    let body = '';
    for (let i = 1; i <= 300; i++) body += `<row r="${i}"><c r="A${i}"><v>${i}</v></c></row>`;
    const sp = splitSheetData(`<?xml version="1.0"?><worksheet xmlns="u" a="1"><sheetData>${body}</sheetData><x/></worksheet>`, 1000)!;
    expect(sp.count).toBeGreaterThan(3);
    for (let k = 0; k < sp.count; k++) {
      let all = '';
      for (let j = k; j < sp.count; j++) all += sp.body(j);
      expect(sp.rest(k)).toBe('<worksheet xmlns="u" a="1"><sheetData>' + all + '</sheetData></worksheet>');
    }
  });
});
