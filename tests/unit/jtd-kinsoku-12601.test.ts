// @vitest-environment happy-dom
// 【追加 0.12601】一太郎文書の禁則文字: 1008 (行頭)・1009 (行末) の一覧を読み、折り返しの計算で使う
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const be16 = (v: number) => [v >> 8 & 255, v & 255], be32 = (v: number) => [...be16(v >>> 16), ...be16(v & 65535)];
const rec = (t: number, d: number[]) => [...be16(t), ...be16(d.length), ...d];
const view = (...rs: number[][]) => { const b = rs.flat(); return JtdX.pageSetup(new Uint8Array([0, 1, 0, 2, 0x10, 0, ...be32(b.length + 10), ...b])); };
// 字の並び → 「マスク + 立っているビットの字」の組 (null は標準のまま)。終わりに 0 を足す
const list = (cs: (string | null)[]) => {
  const all: (number | null)[] = [...cs.map(c => c === null ? null : c.charCodeAt(0)), 0], out: number[] = [];
  for (let i = 0; i < all.length; i += 8) {
    const g = all.slice(i, i + 8);
    out.push(g.reduce((m: number, v, k) => v === null ? m : m | 1 << k, 0), ...g.flatMap(v => v === null ? [] : be16(v)));
  }
  return out;
};
const STD_HEAD = '、。，．？！）〕］｝〉》」』】,.?!)]}｡｣､ﾞﾟ', STD_TAIL = '（〔［｛〈《「『【([{｢';

describe('禁則文字の一覧', () => {
  test('標準のままの記録は何も出さない', () => {
    const p = view(rec(0x1008, [0, 0, 0, 8, 0, 0]), rec(0x1009, [0, 0x20, 0, 0]));
    expect([p?.noHead, p?.noTail]).toEqual([undefined, undefined]);
  });
  test('標準の後ろに足した字、標準の一部だけを残した一覧', () => {
    expect(view(rec(0x1008, list([...Array(27).fill(null), '・', '･'])))?.noHead).toBe(STD_HEAD + '・･');
    expect(view(rec(0x1008, list([null, null, '）', '」'])))?.noHead).toBe('、。）」');
    expect(view(rec(0x1009, list([null, '「'])))?.noTail).toBe('（「');
  });
  test('全部を書いた一覧はそのまま。標準と同じ字の集まりなら出さない', () => {
    const small = '｝〉》」』】っゃゅょッャュョ。、）';
    expect(view(rec(0x1008, list([...small])))?.noHead).toBe(small);
    expect(view(rec(0x1008, list([...[...STD_HEAD].reverse()])))?.noHead).toBeUndefined();
    expect(view(rec(0x1009, list([...'([{〈《「『【〔（［｛', null])))?.noTail).toBeUndefined();
    expect(STD_TAIL.length).toBe(13);
  });
  test('途中で切れた記録は読まない', () => {
    expect(view(rec(0x1008, [0xff, 0x30, 0x01]))?.noHead).toBeUndefined();
  });
});

describe('折り返し', () => {
  // 1 行 20 字。21 字目が行の頭に来る
  const lines = async (text: string, extra: object) => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 35, 35], charsPerLine: 20, linesPerPage: 30, fontPt: 19.84, columns: 1, colGapMm: 0, vertical: false, justify: 0, ...extra };
    const model: any = { formatted: { page, blocks: Object.assign([{ type: 'paragraph', runs: [{ text, style: {} }] }], { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const out = [...host.querySelectorAll<HTMLElement>('.jtd-fp')].map(e => e.textContent || '');
    host.remove();
    return out;
  };
  const a = 'あ'.repeat(20);
  test('標準では小さいかな・：が行の頭に来る。一覧にあれば前の字ごと次の行へ送る', async () => {
    expect((await lines(a + 'っあ', {})).map(s => s.length)).toEqual([20, 2]);
    expect((await lines(a + '：あ', {})).map(s => s.length)).toEqual([20, 2]);
    expect((await lines(a + 'っあ', { noHead: STD_HEAD + 'っ' })).map(s => s.length)).toEqual([19, 3]);
  });
  test('標準では ］ が行の頭に、［ が行の終わりに来ない。一覧から外せば来る', async () => {
    expect((await lines(a + '］あ', {})).map(s => s.length)).toEqual([19, 3]);
    expect((await lines('あ'.repeat(19) + '［ああ', {})).map(s => s.length)).toEqual([19, 3]);
    expect((await lines(a + '］あ', { noHead: '、。' })).map(s => s.length)).toEqual([20, 2]);
    expect((await lines('あ'.repeat(19) + '［ああ', { noTail: '（' })).map(s => s.length)).toEqual([20, 2]);
  });
});
