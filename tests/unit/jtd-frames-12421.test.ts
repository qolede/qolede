// @vitest-environment happy-dom
// 【追加 0.12421】一太郎の枠の置き方 (/Frame の語 6・7・9・21)、表のセルの中の改ページ、文字枠の行間 (6009 の最後が 8)
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { readJtd } from '../../src/office-core/jtd/read';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
const zero = (n: number) => Array<number>(n).fill(0);
const rec = (t: number, p: number[]) => [...u16(t), ...u16(p.length), ...p];
function ssmg(subs: [number, number[]][]) {
  const bs = 256, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const ids: number[] = [];
    for (let o = 0; o < data.length; o += bs) { ids.push(blocks.length); const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(ids.length), ...u32(ids.length), ...ids.flatMap(u32));
  }
  return new Uint8Array([...chars('SsmgV.01'), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const textV = (units: number[]) => [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
const docText = (units: number[]) => ssmg([[0, textV(units)]]);

describe('表のセルの中の改ページ', () => {
  const record = (cls: number, payload: number[]) => { const len = 3 + payload.length + 4; return [0x1c, cls, len, ...payload, len, 0, cls, 0x1f]; };
  const cell = [...record(0x30, [0, 0, 10, 0]), ...chars('左'), 0x0a, ...record(0x30, [0, 10, 20, 0])];
  test('行の終わりの代わりの改ページで、行も表も終わり、後ろの本文は次の用紙から始まる', () => {
    const bl = JtdX.parseBlocks(docText([...cell, ...chars('セル'), 0x0c, ...chars('後の文'), 0x0a, ...chars('次の文'), 0x0a]))!;
    const paras = bl.filter(b => b.type === 'paragraph') as any[];
    expect(paras.map(p => p.runs.map((r: any) => r.text).join(''))).toEqual(['後の文', '次の文']);
    expect(paras.map(p => !!p.pageBreakBefore)).toEqual([true, false]);
    const table = JSON.stringify(bl.filter(b => b.type === 'table'));
    expect(table).toContain('セル');
    expect(table).not.toContain('後の文');
  });
  test('行の終わり (000E) で閉じた表の後ろの改ページは前のまま', () => {
    const bl = JtdX.parseBlocks(docText([...cell, ...chars('セル'), 0x0e, 0x0c, ...chars('後の文'), 0x0a]))!;
    const paras = bl.filter(b => b.type === 'paragraph') as any[];
    expect(paras.map(p => [p.runs.map((r: any) => r.text).join(''), !!p.pageBreakBefore])).toEqual([['後の文', true]]);
  });
});

// /Frame の枠 1 つ。w: 語の番号 → 値
const frame = (id: number, kind: number, w: Record<number, number>, x = 0, y = 0, wd = 5000, h = 3000) => {
  const words = zero(26);
  words[1] = id; words[2] = kind; words[6] = 1; words[7] = 1;
  for (const k in w) words[k] = w[k];
  const p = words.flatMap(u16);
  p.splice(22, 16, ...u32(x), ...u32(y), ...u32(wd), ...u32(h));
  return rec(0x0102, p);
};
const frameBytes = (...rs: number[][]) => new Uint8Array([0, 1, 0, 4, 0, 2, 0, rs.length, ...rs.flat()]);

describe('枠の置き方の印', () => {
  test('語 6・7・9・21 を、枠の番号の一覧にして渡す', () => {
    const fr = frameBytes(frame(1, 1, { 6: 0 }, 0, 0, 344, 344), frame(2, 1, { 21: 1, 25: 0x300 }), frame(3, 2, { 9: 1 }), frame(4, 1, { 6: 2, 7: 0 }), frame(5, 1, { 6: 2, 9: 2 }), frame(6, 4, { 9: 2 }));
    const f = (readJtd as any)(docText([0x3042, 0x0a]), false, null, [], { info: null, frame: fr, box: null, figs: [], bg: null, note: null }, [], null, null, null, null).formatted;
    expect(f.inlineFrames).toEqual([[1, 344, 344]]);
    expect(f.overFrames).toEqual([2]);
    expect(f.wrapFrames).toEqual([2]);
    expect(f.centerFrames).toEqual([3]);
    expect(f.bodyFrames).toEqual([4]);
    expect(f.rightFrames).toEqual([5, 6]);   // 用紙に固定した枠の右寄せも入る
    expect(f.fitFrames).toEqual([2]);   // 本文の幅に収めるのは、目印から測る絵だけ
  });
});

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const box = (id: number, w: number) => ({ layout: id, blocks: [{ type: 'paragraph', runs: [{ text: '枠', style: {} }] }], pad: [0, 0, 0, 0], vertical: false, sizePt: null, lineGap: null, halfChars: null, textColor: null, border: null,
  frame: { id, kind: 2, item: 0, x: 0, y: 4000, w, h: 2000, fixed: false, onText: false, wrap: 0x380 } });
async function render(extra: Record<string, unknown>, textBoxes: any[] = [], refs: number[] = textBoxes.map(b => b.frame.id)) {
  const anchors = refs.map((frameRef, k) => ({ kind: 'imageAnchor', frameRef, byteStart: k * 2 }));
  const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '前', style: {} }, ...anchors.map((_, k) => ({ text: '', style: {}, anchor: k })), { text: '本文', style: {} }] }], { tabMm: null });
  const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes, fixedFrames: [], ...extra }, blocks: [], boxes: [], images: [], vectors: [], anchors, snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host;
}
describe('枠の置き方', () => {
  test('文字がよけない枠 (語 21 = 1) は、回り込みの印があっても浮きを入れない。本文の幅の 96% 以上なら入れる', async () => {
    expect((await render({ wrapFrames: [3] }, [box(3, 14000)])).querySelectorAll('.jtd-wrap').length).toBe(1);
    expect((await render({ wrapFrames: [3], overFrames: [3] }, [box(3, 14000)])).querySelectorAll('.jtd-wrap').length).toBe(0);
    expect((await render({ wrapFrames: [3], overFrames: [3] }, [box(3, 14500)])).querySelectorAll('.jtd-wrap').length).toBe(1);
  });
  test('字のように並ぶ枠 (語 6 = 0) は、目印が枠の幅だけ場所を取る。字より小さい枠は行を高くしない', async () => {
    const mark = async (w: number, h: number) => (await render({ inlineFrames: [[7, w, h]] }, [], [7])).querySelector<HTMLElement>('.jtd-anchor')!;
    const small = await mark(344, 344), big = await mark(3000, 2000);
    expect([small.style.display, small.style.width, small.style.height]).toEqual(['inline-block', '3.44mm', '3.44mm']);
    expect([big.style.width, parseFloat(big.style.height) > 20]).toEqual(['30mm', true]);
    expect(small.dataset.inl).toBe('0.00');
    const none = (await render({}, [], [7])).querySelector<HTMLElement>('.jtd-anchor')!;
    expect(none.style.display).toBe('');
  });
});

describe('文字枠の行間', () => {
  const boxStyle = (tail: number) => new Uint8Array([...zero(8), ...rec(0x0201, zero(4)), ...[0x66, 0x68, 0, 0], ...(r => [...u16(r.length), ...r])(rec(0x6009, [0xff, 1, ...u16(52), 1, ...u16(52), 1, ...u16(52), 1, ...u16(60), ...u32(tail)]))]);
  test('6009 の最後が 8 の枠も行間は読み、1 行の字数は読まない', () => {
    const one = (tail: number) => { const b = JtdX.textBoxes(ssmg([[0, textV(chars('字'))]]), boxStyle(tail), null)[0]; return [b.lineGap, b.halfChars]; };
    expect(one(8)).toEqual([52, null]);
    expect(one(7)).toEqual([52, 60]);
  });
});

describe('折り返し (行の記録が届いていない段落)', () => {
  const lines = async (text: string, justify: number) => {
    const pg = { ...page, charPitch: 0, justify };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text, style: {} }] }], { tabMm: null });
    const model: any = { formatted: { page: pg, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return [...host.querySelectorAll<HTMLElement>('.jtd-page .ofd-p')].map(e => e.textContent || '');
  };
  test('1 行の字数で折り返し、句読点は行の頭に置かない', async () => {
    const t = await lines('あ'.repeat(42), 1);
    expect(t.map(s => s.length)).toEqual([40, 2]);
    const hang = await lines('あ'.repeat(40) + '。い', 0);   // 右端をそろえない文書: 句点を右へぶら下げる
    expect(hang.map(s => s.length)).toEqual([41, 1]);
    const send = await lines('あ'.repeat(40) + '。い', 1);   // そろえる文書で、詰める約物が行に無い: 前の字ごと次の行へ
    expect(send.map(s => s.length)).toEqual([39, 3]);
  });
});
