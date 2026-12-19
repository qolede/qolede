// @vitest-environment happy-dom
// 【追加 0.11342】ボーリング交換用データ (BED) の柱状図の読みを rust/kernels の boring.rs に移した。0.11341 までの TypeScript
// (ref/boring-draw-ts.ts。DOMParser で読む) と、読んだ値 (readBoring の全体) と画面 (BoringDraw.show が作る柱状図の HTML と知らせ) が
// 同じかを、乱数で作った BED で比べる。版の書き方、版ごとの地層の要素名、土質名の修飾、記号、壊れた数、範囲の外の深さ、
// 判定表、年月日の書き方も混ぜる。KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import { describe, expect, test } from 'vitest';
import { BoringDraw, readBoring } from '../../src/app/formats/geotech/boring-draw';
import * as Ref from './ref/boring-draw-ts';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11342) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const fp = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'number' ? (x !== x ? 'NaN' : Object.is(x, -0) ? '-0' : x === Infinity ? 'Inf' : x === -Infinity ? '-Inf' : x) : x);

const WS = ['', '', ' ', '\n ', '\u3000'];
const el = (n: string, b: string) => '<' + n + '>' + b + '</' + n + '>';
/** 数の字 (壊れたもの・単位つき・大きな値も) */
function num(base: number): string {
  const r = rnd(25);
  if (r === 0) return pick(['', 'x', 'NaN', 'Infinity', '-0', '1e3', '0x10', '.5', '5.', '3.2m', ' 4 ', '99999', '-9999', '1,5', '５']);
  return pick(WS) + String(+(base + rnd(100) / 100).toFixed(rnd(4))) + pick(WS);
}
const SOIL = ['砂', '礫', '粘土', 'シルト', '泥', '泥岩', '砂岩', '礫岩', 'ローム', '火山灰', '凝灰岩', '腐植土', '泥炭', '有機質土', '盛土', '埋土', '埋め土', '造成土', '岩', '軽石', '粘性土', '玉石', ''];
function soilName(): string {
  const n = rnd(3) + 1, parts: string[] = [];
  for (let i = 0; i < n; i++) parts.push(pick(SOIL));
  let s = parts[0];
  for (let i = 1; i < n; i++) s += pick(['混じり', '混り', 'まじり', '質', '']) + parts[i];
  return rnd(8) === 0 ? s + '（' + pick(SOIL) + '質土）' : s;
}
const SYM = ['GM', 'SM', 'MS', 'CL', 'B', 'Fi', 'gm', 'Ss', 'O', 'Pt', 'R', 'Ｇ', 'ß', 'ﬀ', '-S', '1G', '', 'X'];
function layers(): string {
  const kind = pick([0, 0, 0, 1, 2, 3]);
  const out: string[] = [];
  let d = 0;
  for (let i = rnd(6); i >= 0; i--) {
    d += 0.5 + rnd(30) / 10;
    const name = soilName(), sym = pick(SYM);
    if (kind === 0) { const L = '工学的地質区分名現場土質名'; out.push(el(L, el(L + '_下端深度', num(d)) + el(L + '_' + L, name) + (rnd(4) ? el(L + '_' + L + '記号', sym) : ''))); }
    if (kind === 1) out.push(el('土質岩種区分', el('土質岩種区分_下端深度', num(d)) + el('土質岩種区分_土質岩種区分1', name) + el('土質岩種区分_土質岩種記号1', sym)));
    if (kind === 2) out.push(el('岩石土区分', el('岩石土区分_下端深度', num(d)) + el('岩石土区分_岩石土名', name) + el('岩石土区分_岩石土記号', sym)));
    if (kind === 3) out.push(el('地質区分', el('地質区分_深度', num(d)) + el('地質区分_地質名称1', name)));
  }
  return rnd(10) ? out.join(pick(WS)) : '';
}
const bandsOf = (tag: string, body: () => string) => { const out: string[] = []; let d = 0; for (let i = rnd(4); i > 0; i--) { d += 0.5 + rnd(30) / 10; out.push(el(tag, el(tag + '_下端深度', num(d)) + body())); } return out.join(''); };
function ymdOf(pre: string): string {
  return pick([el(pre + '年月日', '2001-05-' + (10 + rnd(20))), el(pre + '年', '2001') + el(pre + '月', rnd(2) ? '05' : '') + el(pre + '日', rnd(2) ? '21' : ''), el(pre + '月', '05'), '']);
}
function core(): string {
  const parts: string[] = [layers()];
  if (rnd(3) === 0) parts.push(layers());
  parts.push(bandsOf('色調', () => rnd(2) ? el('色調_色調名', pick(['暗灰', '褐', ''])) : el('色調_状態', '灰')));
  for (let i = rnd(3); i > 0; i--) parts.push(el('観察記事', el('観察記事_上端深度', num(rnd(10))) + el('観察記事_下端深度', num(1 + rnd(10))) + el('観察記事_記事', pick(['含水少ない。¥n木片混入。', 'a\\nb', '', '記事', '¥¥n', '\\¥n']))));
  parts.push(bandsOf('相対密度稠度', () => (rnd(2) ? el('相対密度_状態', pick(['緩い', ''])) : '') + (rnd(2) ? el('相対密度_コード', pick(['00', '03', ''])) : '') + (rnd(2) ? el('相対稠度_状態', pick(['軟らかい', ''])) : '') + (rnd(2) ? el('相対稠度_コード', pick(['00', '2'])) : '')));
  for (let i = rnd(5); i > 0; i--) parts.push(el('標準貫入試験', el('標準貫入試験_開始深度', num(i * 1.15)) + el('標準貫入試験_合計打撃回数', num(rnd(60))) + (rnd(5) ? el('標準貫入試験_合計貫入量', pick(['300', '15', '25', '2.5', '0', '-5', '350', num(rnd(300)), '1'])) : '')));
  const S = pick(['試料採取', '採取試料']);
  for (let i = rnd(3); i > 0; i--) parts.push(el(S, el(S + '_上端深度', num(i)) + el(S + '_下端深度', num(i + 0.5)) + el(S + '_試料番号', 'T-' + i)));
  for (let i = rnd(3); i > 0; i--) parts.push(el('孔内水位', ymdOf('孔内水位_測定') + el('孔内水位_孔内水位', num(rnd(8))) + (rnd(2) ? el('孔内水位_水位種別備考', '備考') : '')));
  if (rnd(3) === 0) parts.push(bandsOf('コア採取率', () => el('コア採取率_採取率', String(rnd(100)))));
  if (rnd(3) === 0) parts.push(bandsOf('RQD', () => el('RQD_RQD', String(rnd(100)))));
  for (const tag of ['岩級区分', '硬軟区分', '風化の程度区分', '風化区分', '割れ目の状態区分', '割れ目区分', '変質区分', 'コア形状区分']) {
    if (rnd(4)) continue;
    if (rnd(2)) parts.push(el(tag + '判定表', el(tag + '判定表_コード', '910') + el(tag + '判定表_記号', pick(['I', 'CM', '']))) + (rnd(2) ? el('判定', el(tag + '判定表_コード', '920') + el(tag + '判定表_記号', 'CH')) : ''));
    parts.push(bandsOf(tag, () => el(tag + '_' + tag, pick(['910', '920', '930', '']))));
  }
  if (rnd(3) === 0) parts.reverse();
  return parts.join(pick(WS));
}
function doc(): string {
  const ver = pick(['5.00', '4.00', '3.00', '2.10', '1.10', '', 'x', '0']);
  const dt = pick(['<!DOCTYPE ボーリング情報 SYSTEM "BED0' + ver.replace('.', '') + '.DTD">', '<!DOCTYPE ボーリング情報 SYSTEM "bed0210.dtd">', '<!DOCTYPE ボーリング情報>', '']);
  const base = [
    rnd(2) ? el('孔口標高', num(10)) : '', rnd(2) ? el(pick(['総削孔長', '総掘進長']), num(5 + rnd(20))) : '',
    rnd(2) ? el(pick(['角度', '掘進角度']), pick(['0', '90', '180', '45', '-10', '200', 'x', '-0'])) : '', rnd(2) ? el(pick(['方位', '掘進方位', '掘進方向']), String(rnd(360))) : '',
    rnd(4) === 0 ? el('測地系', pick(['1', '02'])) : '',
  ].join('');
  const title = [
    el('ボーリング基本情報', base), rnd(2) ? el('調査基本情報', el('調査名', '○○調査') + el('事業工事名', rnd(2) ? '工事' : '') + el('ボーリング名', 'B-1')) : '',
    rnd(2) ? el('経度緯度情報', el('経度_度', '135') + el('経度_分', '35') + el('経度_秒', '58.2') + el('緯度_度', '34') + (rnd(2) ? el('測地系', pick(['00', '01', '03', '9'])) : '')) : '',
    rnd(3) === 0 ? el('ローカル座標', el('座標定義', pick(['X', ''])) + el('座標', pick(['1', '']))) : '', rnd(3) === 0 ? el('測地系', '2') : '',
    rnd(3) === 0 ? el('調査位置', el('調査位置住所', '新潟')) : '', rnd(3) === 0 ? el('発注機関', el('発注機関名称', '事務所')) : '',
    rnd(3) === 0 ? el('調査期間', ymdOf('調査期間_開始') + ymdOf('調査期間_終了')) : '', rnd(3) === 0 ? el('調査会社', el('調査会社_名称', '会社')) : '',
  ].join(pick(WS));
  const root = rnd(30) ? 'ボーリング情報' : pick(['BORING', 'ボーリング']);
  return pick(['<?xml version="1.0"?>', '', '\uFEFF']) + dt + '<' + root + (ver ? ' DTD_version="' + ver + '"' : '') + '>' + (rnd(15) ? el('標題情報', title) : '') + (rnd(20) ? el('コア情報', core()) : '') + '</' + root + '>';
}
function view(show: (host: HTMLElement, text: string) => string[], text: string) {
  const host = document.createElement('div');
  const notes = show(host, text);
  return host.innerHTML + '\n' + JSON.stringify(notes);
}

describe('柱状図の読みを Rust に移しても前の TypeScript と同じ', () => {
  test('乱数の BED ' + N + ' 個で読んだ値と柱状図の HTML が同じ', () => {
    let drawn = 0, rock = 0;
    for (let i = 0; i < N; i++) {
      const text = doc();
      const a = fp(Ref.readBoring(new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'application/xml'))), b = fp(readBoring(text));
      if (a !== b) { let k = 0; while (a[k] === b[k]) k++; expect(b.slice(Math.max(0, k - 80), k + 120), text).toBe(a.slice(Math.max(0, k - 80), k + 120)); }
      const va = view(Ref.BoringDraw.show.bind(Ref.BoringDraw), text);
      Ref.BoringDraw.dispose();
      const vb = view(BoringDraw.show.bind(BoringDraw), text);
      BoringDraw.dispose();
      if (va !== vb) { let k = 0; while (va[k] === vb[k]) k++; expect(vb.slice(Math.max(0, k - 80), k + 120), text).toBe(va.slice(Math.max(0, k - 80), k + 120)); }
      if (/<svg/.test(vb)) drawn++;
      if (/"rock":\[\{/.test(b)) rock++;
    }
    expect(drawn).toBeGreaterThan(N / 2);
    expect(rock).toBeGreaterThan(N / 10);
  });
  test('読めない XML は知らせだけ', () => {
    for (const t of ['', '<ボーリング情報>', '<a></b>', '<ボーリング情報>&x;</ボーリング情報>']) {
      expect(readBoring(t)).toBeUndefined();
      expect(view(BoringDraw.show.bind(BoringDraw), t)).toMatch(/XML として読み取れませんでした/);
    }
  });
});
