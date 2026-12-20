// @vitest-environment happy-dom
// 【追加 0.3851】58 回目のコード全体レビュー (速さ 10/10) で直した所の試験
import { describe, expect, test } from 'vitest';
import { folderItemsHtml } from '../../src/app/delivery/file-kinds';
import { extractFolderItems } from './ref/folder-scan-ts/items';   // 【変更 0.11345】フォルダの項目・XML の種類は rust/kernels に移した。0.11021 までの控えで試す (突き合わせは wasm-kernels-scan)
import { FOLDER_INFO_ROWS } from '../../src/common/limits';

const doc = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');

// 0.3841 までの まとまりの名前 (葉ごとに親の子を並べ直す) を写した参照
function oldGroups(d: Document) {
  const root = d.documentElement;
  const blockName = (el: Element) => {
    const par = el.parentElement;
    const same = par ? Array.from(par.children).filter(c => c.nodeName === el.nodeName) : [];
    return same.length > 1 ? el.nodeName + ' (' + (same.indexOf(el) + 1) + ')' : el.nodeName;
  };
  const out: (string | undefined)[] = [];
  for (const leaf of Array.from(root.querySelectorAll('*')).filter(e => !e.firstElementChild)) {
    if (!(leaf.textContent || '').trim()) continue;
    const chain: string[] = [];
    for (let p = leaf.parentElement; p?.parentElement && p.parentElement !== root; p = p.parentElement) chain.unshift(blockName(p));
    out.push(chain.length ? chain.join(' › ') : undefined);
  }
  return out;
}

describe('全体情報の項目 (extractFolderItems の deep)', () => {
  test('まとまりの名前 (同じ名前は (1)・(2)…) が前の書き方と同じ', () => {
    let seed = 3;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let t = 0; t < 30; t++) {
      const block = (d: number): string => {
        if (d > 3 || rnd(3) === 0) return 'v' + rnd(9);
        let s = '';
        const k = 1 + rnd(4);
        for (let i = 0; i < k; i++) { const n = ['工種', '測点情報', 'A', 'B'][rnd(4)]; s += `<${n}>${block(d + 1)}</${n}>`; }
        return s;
      };
      const d = doc('<constdata><基礎情報>' + block(0) + '</基礎情報><工事件名等>' + block(0) + block(0) + '</工事件名等></constdata>');
      expect(extractFolderItems(d, true).map(i => i.group)).toEqual(oldGroups(d));
    }
  });
});

describe('フォルダ情報の HTML (folderItemsHtml)', () => {
  test(`行は ${FOLDER_INFO_ROWS} 項目までで、残りは数だけ出す`, () => {
    const items = Array.from({ length: FOLDER_INFO_ROWS + 1234 }, (_, i) => ({ tag: 'name', value: 'v' + i, isRef: false }));
    const html = folderItemsHtml('F', items);
    expect(html.split('attr-tag').length - 1).toBe(FOLDER_INFO_ROWS);
    expect(html).toContain('ほか 1,234 項目');
    expect(folderItemsHtml('F', items.slice(0, 3))).not.toContain('ほか');
  });
});
