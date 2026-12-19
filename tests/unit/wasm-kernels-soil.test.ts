// @vitest-environment happy-dom
// 【追加 0.11341】土質試験結果一覧表 (SOILTESTLIST) とデータシートの読みを rust/kernels の soil.rs に移した。0.11332 までの TypeScript
// (ref/soil-table-ts.ts。DOMParser で読む) と、表の画面 (SoilTable.show が作る要素の HTML と知らせ) が同じかを、乱数で作った XML で比べる。
// 版の書き方 (DTD_version・DOCTYPE の ST0500.DTD)、-1 の決まった値、繰り返す試験、その他の項目、入れ子、グラフ、文字参照・コメントも混ぜる。
// KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import { describe, expect, test } from 'vitest';
import { SoilTable, readSoil } from '../../src/app/formats/geotech/soil-table';
import * as Ref from './ref/soil-table-ts';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11341) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

const WS = ['', '', ' ', '\n  ', '\t', '\u3000'];
/** 値の字 (空・空白・-1・数・日本語・文字参照・CDATA) */
function value(): string {
  const r = rnd(14);
  if (r === 0) return '';
  if (r === 1) return pick(WS) + pick(WS);
  if (r === 2) return '-1';
  if (r === 3) return pick(['1.234', '-0.14', '0.00001', '1e-5', '12', 'NP', '算定不能', '−1']);
  if (r === 4) return 'A&amp;B &lt;1&gt;';
  if (r === 5) return '&#x5B9F;&#20516;&#x20;';   // CDATA は混ぜない (happy-dom の DOMParser が読めない。CDATA の読みは xml.rs の試験で確かめ済み)
  if (r === 6) return 'a<!-- c -->b';
  return pick(WS) + pick(['粘土', 'L001', '3.00', '135', '35', '58.2', 'B0524', '1.771', '50.0', 'X=3000.000']) + pick(WS);
}
const LEAF = ['試料番号', '上端深度', '下端深度', '湿潤密度', '乾燥密度', '土粒子密度', '最大乾燥密度', '透水係数', '自然含水比', 'D50', 'D10', '均等係数', '液性限界', '塑性限界', '塑性指数',
  'せん断強さ_全応力', '一軸圧縮強さ', '試験条件', '鋭敏比 St'.replace(' ', '_'), '間隙比', '圧密降伏応力', '平均CBR', 'コーン指数qc', '項目X', 'toString', 'その他'];
const GROUP = ['試料情報', '分類', '一般', '粒度', 'コンシステンシー特性', '圧密', '一軸圧縮', 'せん断', '締固め', 'CBR', 'コーン指数', '透水', '未知の試験', 'その他'];
const el = (name: string, body: string) => '<' + name + '>' + body + '</' + name + '>';
function tree(depth: number): string {
  const out: string[] = [];
  for (let k = rnd(4) + 1; k > 0; k--) {
    const name = pick(LEAF);
    out.push(depth < 2 && rnd(4) === 0 ? el(pick(['条件', '結果', name]), tree(depth + 1)) : rnd(15) === 0 ? '<' + name + '/>' : el(name, value()));
  }
  return out.join(pick(WS));
}
function title(): string {
  const parts: string[] = [];
  for (const k of ['調査名', '整理年月日', '土質試験責任者', '整理担当者', '調査業者名', '発注機関名称', '試験機関名称', '試験名称', '試験コード']) if (rnd(2)) parts.push(el(k, value()));
  if (rnd(4)) {
    const pos: string[] = [];
    for (const k of ['地点名', 'フォルダ名', '標高', '試料番号', '試料連番', '上端深度', '下端深度']) if (rnd(2)) pos.push(el(k, value()));
    for (const n of ['経度', '緯度']) if (rnd(2)) pos.push(el(n, el(n + '_度', value()) + (rnd(5) ? el(n + '_分', value()) : '') + el(n + '_秒', value())));
    if (rnd(2)) pos.push(el('測地系', pick(['00', '01', '02', '03', '0', '1', '2', '3', ' 01 ', '9', '', 'JGD'])));
    for (let j = rnd(3); j > 0; j--) pos.push(el('ローカル座標', (rnd(4) ? el('座標定義', pick(['X', 'Y', ''])) : '') + (rnd(4) ? el('座標', value()) : '')));
    parts.push(rnd(6) ? el('位置情報', pos.join('')) : pos.join(''));
  }
  if (rnd(5) === 0) parts.push(el('ローカル座標', el('座標定義', 'Z') + el('座標', '1')));
  return rnd(8) ? el('標題情報', parts.join(pick(WS))) : '';
}
function listDoc(): string {
  const ver = pick([' DTD_version="5.00"', ' DTD_version="4.00"', ' DTD_version="3"', ' DTD_version=""', ' DTD_version="x"', ' DTD_version="0"', ' DTD_version=" 4.5abc"', ' DTD_version="-2"', '', '']);
  const dt = pick(['<!DOCTYPE SOILTESTLIST SYSTEM "ST0500.DTD">', '<!DOCTYPE SOILTESTLIST SYSTEM "st0400.dtd">', '<!DOCTYPE SOILTESTLIST SYSTEM "../dtd/ST0300.DTD">',
    '<!DOCTYPE SOILTESTLIST PUBLIC "-//x//" "ST0412.DTD">', '<!DOCTYPE SOILTESTLIST SYSTEM \'ST05.DTD\'>', '<!DOCTYPE SOILTESTLIST>', '', '']);
  const tests: string[] = [];
  for (let t = rnd(4); t > 0; t--) {
    const g: string[] = [];
    for (let j = rnd(7); j > 0; j--) {
      const name = pick(GROUP);
      if (name === 'その他') g.push(el('その他', (rnd(5) ? el('項目名', pick(['膨張比', '', '項目A', ' 項目A '])) : '') + (rnd(5) ? el('試験値', value()) : '')));
      else g.push(el(name, tree(0)));
    }
    tests.push(el('試験情報', g.join(pick(WS))));
  }
  const com = rnd(3) === 0 ? el('コメント', value()) + (rnd(2) ? el('コメント', value()) : '') : '';
  return pick(['<?xml version="1.0" encoding="UTF-8"?>\n', '', '\uFEFF']) + dt + '\n<SOILTESTLIST' + ver + '>' + (rnd(3) ? el('基礎情報', el('公開フラグ', '1')) : '') + title() + tests.join('\n') + com + '</SOILTESTLIST>';
}
function sheetTree(depth: number): string {
  const out: string[] = [];
  const names = ['供試体', '供試体No', '初期状態', '直径', '高さ', '軸圧縮過程', '圧縮量', '軸力', '試験結果', '一軸圧縮強さ', 'グラフ', '試料情報', '土質名称', '液性限界', '段階'];
  for (let k = rnd(5) + 1; k > 0; k--) {
    const name = pick(names);
    const rep = rnd(3) === 0 ? 1 + rnd(3) : 1;
    for (let r = 0; r < rep; r++) out.push(depth < 3 && rnd(3) === 0 ? el(name, sheetTree(depth + 1)) : el(name, name === 'グラフ' && rnd(2) ? el('点', '1') : value()));
  }
  return out.join(pick(WS));
}
function sheetDoc(): string {
  const root = pick(['土の一軸圧縮試験データシート情報', '土の_密度_試験データシート情報', 'X試験', 'データシート情報データシート情報']);
  const t = rnd(6) ? el('試験情報', sheetTree(0)) : '';
  const com = rnd(3) === 0 ? el('コメント', value()) : '';
  return '<?xml version="1.0"?><!DOCTYPE ' + root + ' SYSTEM "A1216_04.DTD"><' + root + ' DTD_version="04">' + title() + t + com + '</' + root + '>';
}
function view(show: (host: HTMLElement, text: string) => string[], text: string) {
  const host = document.createElement('div');
  const notes = show(host, text);
  return host.innerHTML + '\n' + JSON.stringify(notes);
}

describe('土質試験の表を Rust に移しても前の TypeScript と同じ', () => {
  test('乱数の一覧表とデータシート ' + N * 2 + ' 個で画面の HTML と知らせが同じ', () => {
    let cols = 0, blocks = 0, bad = 0;
    for (let i = 0; i < N * 2; i++) {
      const text = i % 2 ? sheetDoc() : listDoc();
      const a = view(Ref.SoilTable.show.bind(Ref.SoilTable), text);
      Ref.SoilTable.dispose();
      const b = view(SoilTable.show.bind(SoilTable), text);
      SoilTable.dispose();
      if (a !== b) { let k = 0; while (a[k] === b[k]) k++; expect(b.slice(Math.max(0, k - 80), k + 120), text).toBe(a.slice(Math.max(0, k - 80), k + 120)); }
      if (/<th scope="col">/.test(b)) cols++;
      if (/sl-d1/.test(b)) blocks++;
      if (/XML として読み取れません/.test(a)) bad++;
    }
    expect(cols).toBeGreaterThan(N / 2);
    expect(blocks).toBeGreaterThan(N / 10);
    expect(bad).toBe(0);   // 作った XML はどれも前の DOMParser で読めること
  });
  test('読めない XML は知らせだけ', () => {
    for (const t of ['', '<SOILTESTLIST>', '<a></b>', 'x', '<SOILTESTLIST>&foo;</SOILTESTLIST>']) {
      expect(readSoil(t)).toBeNull();
      expect(view(SoilTable.show.bind(SoilTable), t)).toMatch(/XML として読み取れませんでした/);
    }
  });
  test('測地系のコードは表そのものの名前だけを見る (前の TypeScript は toString などで物の関数を拾った)', () => {
    const r = readSoil('<SOILTESTLIST DTD_version="5.00"><標題情報><位置情報><測地系>toString</測地系></位置情報></標題情報></SOILTESTLIST>');
    expect(r && r.kind === 'list' && r.head).toEqual([['測地系', 'コード toString (要領の表にありません)']]);
  });
});
