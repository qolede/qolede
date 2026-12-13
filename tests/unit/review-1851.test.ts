// @vitest-environment happy-dom
// 【追加 0.1851】32 回目のコード全体レビューの直し (R1 隠した見出しの中のリンク・R2 大きな図面の「開く」の覚え方・R3 狭い画面の特徴の列・RF1 一覧・窓のキー)
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { BigCad } from '../../src/app/formats/cad/cad-big';
import { CAD_FILE_BYTES, CAD_FILE_MAX_BYTES } from '../../src/common/limits';
import type { FileRec } from '../../src/app/base/file-rec';

describe('R1 対応形式の見出し (画面から隠したもの) の中のリンクは Tab で止まらない', () => {
  const html = readFileSync('src/html/02-start-screen.html', 'utf8');
  const ul = html.slice(html.indexOf('<ul class="qd-grid qd-formats">'));
  const block = ul.slice(0, ul.indexOf('</ul>'));
  const heads = block.match(/<h3>[\s\S]*?<\/h3>/g) || [];
  test('見出しは 6 つ、リンクはすべて tabindex="-1"', () => {
    expect(heads.length).toBe(6);
    const links = heads.flatMap(h => h.match(/<a\b[^>]*>/g) || []);
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) expect(a).toContain('tabindex="-1"');
  });
  test('見出しを隠す指定は今もある (隠すのをやめたら tabindex も外す)', () => {
    expect(readFileSync('src/styles/70-polish.css', 'utf8')).toMatch(/#start-screen \.qd-formats h3 \{\s*position: absolute; width: 1px; height: 1px;/);
  });
});

describe('R2 大きな図面の「開く」は、同じ位置・同じ名前でも別のファイルには引き継がない', () => {
  // 【変更 0.3961】「開く」を出すのはメモリーの少ない PC だけになった。その PC として確かめる
  beforeEach(() => { Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true }); });
  afterEach(() => { delete (navigator as any).deviceMemory; });
  const rec = (id: string, size: number, lastModified: number): FileRec => ({ id, name: 'a.dcz', type: 'cad', file: { size, lastModified, name: 'a.dcz' } as any, attrHtml: '', tooltip: '' } as FileRec);
  const big = CAD_FILE_BYTES + 1;
  test('押したファイルはすぐ読む (上限 1 GB)', () => {
    BigCad.ok.clear();   // 【追加 0.4601】覚えは空から (0.4581 までは次の試験が先に回ると、その試験で押した「開く」の覚えが残って落ちた)
    const a = rec('root/DRAWING/a.dcz', big, 1000);
    expect(BigCad.needsAsk(a, big)).toBe(true);
    expect(BigCad.maxBytes(a)).toBe(CAD_FILE_BYTES);
    BigCad.ok.clear();
    BigCad.ok.add("");   // 空の鍵は何にも当たらない
    expect(BigCad.needsAsk(a, big)).toBe(true);
  });
  test('ボタンを押すと覚え、別の成果品の同じ位置のファイル (大きさ・更新日時が違う) は確かめる', () => {
    BigCad.ok.clear();
    document.body.innerHTML = '<div id="view-unsupported"><p id="unsupported-main"></p></div>';
    const a = rec('root/DRAWING/a.dcz', big, 1000);
    BigCad.ask(a, big);
    const b = document.querySelector<HTMLButtonElement>('#view-unsupported button');
    expect(b?.textContent).toBe('開く');
    b!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(BigCad.needsAsk(a, big)).toBe(false);
    expect(BigCad.maxBytes(a)).toBe(CAD_FILE_MAX_BYTES);
    expect(BigCad.needsAsk(rec('root/DRAWING/a.dcz', big, 1000), big)).toBe(false);   // 同じファイル (読み直した一覧)
    expect(BigCad.needsAsk(rec('root/DRAWING/a.dcz', big, 2000), big)).toBe(true);    // 更新日時が違う
    expect(BigCad.needsAsk(rec('root/DRAWING/a.dcz', big + 5, 1000), big + 5)).toBe(true);   // 大きさが違う
  });
});

describe('R3 狭い画面 (560 px 以下) の特徴は 1 列', () => {
  test('CSS', () => {
    expect(readFileSync('src/styles/70-polish.css', 'utf8')).toContain('@media (max-width: 560px) { #start-screen .qd-features { grid-template-columns: 1fr; } }');
  });
});

describe('RF1 一覧・窓のキーの表', () => {
  const src = readFileSync('src/app/shell/start.ts', 'utf8');
  test('5 つを上から順に見る (読み取り結果・本文で探す・地図・検査の印・信憑性確認)', () => {
    const t = src.slice(src.indexOf('const OVERLAY_KEYS'), src.indexOf('];', src.indexOf('const OVERLAY_KEYS')));
    const order = ['ReadLogView.isOpen', 'FullText.isOpen', 'DeliveryMap.isOpen', 'InspectPanel.listOpen', 'AuthList.isOpen'].map(k => t.indexOf(k));
    expect(order.every(i => i > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });
});
