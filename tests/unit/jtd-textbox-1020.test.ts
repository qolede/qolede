// @vitest-environment happy-dom
// 【追加 0.1020】一太郎の文字枠。/Frame の種類 2 の枠、/LayoutBox の見た目 (余白・書き方向・線・塗り・影)、/LayoutBoxText の文字を
// 小さく作って読み、用紙に置く。読み方は ezpzfile-jtd 0.5.14 の frames.rs・layout.rs (一太郎文書ファイル解析の 作業_ezpz0514 で見本と照合)
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const rec = (t: number, p: number[]) => [...u16(t), ...u16(p.length), ...p];
function textV(s: string) {
  const units = [...s].flatMap(c => u16(c.charCodeAt(0)));
  return [...Array.from('TextV.01', c => c.charCodeAt(0)), ...u32(s.length), ...units];
}
function ssmg(subs: [number, number[]][]) {
  const bs = 256, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const ids: number[] = [];
    for (let o = 0; o < data.length; o += bs) { ids.push(blocks.length); const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(ids.length), ...u32(ids.length), ...ids.flatMap(u32));
  }
  return new Uint8Array([...Array.from('SsmgV.01', c => c.charCodeAt(0)), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
// /Frame の枠 1 つ (語 [1] 番号、[2] 種類、[5]、[6]、+26 から x・y・幅・高さ、語 [25] 回り込み)
function frameRec(id: number, kind: number, x: number, y: number, w: number, hh: number, fixed = false) {
  const words = new Array(26).fill(0);
  words[1] = id; words[2] = kind; words[6] = fixed ? 2 : 1; words[7] = 1;
  const p = words.flatMap(u16);
  p.splice(22, 16, ...u32(x), ...u32(y), ...u32(w), ...u32(hh));
  return rec(0x0102, p);
}
const frameBytes = (...rs: number[][]) => new Uint8Array([0, 1, 0, 4, 0, 2, 0, 1, ...rs.flat()]);
// /LayoutBox の枠 1 つ: 0201、6668 (6006 余白・書き方向、6009 の最後が 4)、0401 (線)、0403 (塗り)
function boxStyle(o: { vertical?: boolean; pads: number[]; width: number; color: number; radius?: number; shadow?: boolean; dotted?: boolean; fill?: number | null }) {
  const r6006 = rec(0x6006, [1 | 4 | 8 | 16 | 32, o.vertical ? 1 : 0, ...o.pads.flatMap(u16)]);
  const r6009 = rec(0x6009, [0, ...u32(4)]);
  const inner = [...r6006, ...r6009];
  const tail = new Array(40).fill(0);
  tail[25] = 0x0f; tail[35] = 1;
  if (o.radius) tail[24] = 1;
  if (o.shadow) tail[31] = 1;
  if (o.dotted) tail[23] = 1;
  const r0401 = rec(0x0401, [...u32(150), ...u32(o.width), ...u32(o.radius || 0), ...u32(200), ...u32(200), ...u32(o.color), ...u32(0x00808080), ...new Array(16).fill(0), ...tail]);
  const r0403 = rec(0x0403, [...u32(o.fill === undefined || o.fill === null ? 0 : 1), ...u32(o.fill || 0)]);
  return [...rec(0x0201, [0, 0, 0, 0]), ...u16(0x6668), 0, 0, ...u16(inner.length), ...inner, ...r0401, ...r0403];
}
const layoutBox = (...bs: number[][]) => new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, ...bs.flat()]);

describe('一太郎の文字枠', () => {
  test('/Frame の枠を読む (種類・位置・大きさ・用紙に固定)', () => {
    const f = JtdX.frames(frameBytes(frameRec(3, 1, 100, 200, 3000, 4000), frameRec(5, 2, -150, 1200, 5000, 2000, true)));
    expect(f.map(x => [x.id, x.kind, x.x, x.y, x.w, x.h, x.fixed])).toEqual([[3, 1, 100, 200, 3000, 4000, false], [5, 2, -150, 1200, 5000, 2000, true]]);
  });
  test('種類 2 の k 番目の枠に /LayoutBoxText の k 番目の文字と /LayoutBox の k 番目の見た目を当てる', () => {
    const tb = JtdX.textBoxes(ssmg([[0, textV('お知らせ')], [7, textV('縦の枠')]]),
      layoutBox(boxStyle({ pads: [300, 300, 800, 800], width: 40, color: 0x000000ff, radius: 200, shadow: true, fill: 0x00ccffff }),
        boxStyle({ vertical: true, pads: [100, 100, 100, 100], width: 0, color: 0, dotted: true })),
      frameBytes(frameRec(1, 1, 0, 0, 100, 100), frameRec(2, 2, 1000, 500, 6000, 2500), frameRec(4, 2, 0, 0, 1500, 6000)));
    expect(tb.length).toBe(2);
    const [a, b] = tb;
    expect(a.frame!.id).toBe(2);
    expect(a.pad).toEqual([800, 800, 300, 300]);   // 上・下・左・右の順に入っている (6009 の最後が 4)
    expect(a.vertical).toBe(false);
    expect(a.border).toEqual({ color: '#ff0000', widthMm: 0.4, radiusMm: 2, dotted: false, double: false, line: true, fill: [[0, '#ffffcc']], angle: 0, shadow: [2, 2, '#808080'] });
    expect(a.blocks.map(p => p.type === 'paragraph' ? p.runs.map(r => r.text).join('') : '')).toEqual(['お知らせ']);
    expect(b.layout).toBe(7);
    expect(b.frame!.id).toBe(4);
    expect(b.vertical).toBe(true);
    expect(b.border!.dotted).toBe(true);
    expect(b.border!.widthMm).toBe(0.1);   // 幅 0 はいちばん細い線
  });
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const render = async (textBoxes: any[], anchors: any[], fixedFrames: number[] = []) => {
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }, ...anchors.map((_, k) => ({ text: '', style: {}, anchor: k }))] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes, fixedFrames }, blocks: [], boxes: [], images: [], vectors: [], anchors, snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    return host;
  };
  const box = (id: number, x: number, y: number, w: number, hh: number, border: any = null, extra: any = {}) => Object.assign({ layout: id, blocks: [{ type: 'paragraph', runs: [{ text: '枠' + id, style: {} }] }],
    pad: [200, 200, 100, 100], vertical: false, sizePt: 12, lineGap: null, halfChars: null, textColor: null, border, frame: { id, kind: 2, item: 0, x, y, w, h: hh, fixed: false, onText: false, wrap: 0 } }, extra);
  test('用紙に置く: 線・角・塗り・影・余白・文字の大きさ・縦書き', async () => {
    const bd = { color: '#ff0000', widthMm: 0.4, radiusMm: 2, dotted: false, double: false, line: true, fill: [[0, '#ffffcc']], angle: 0, shadow: [2, 2, '#808080'] };
    const host = await render([box(5, 1000, 500, 6000, 2500, bd), box(6, 0, 0, 1500, 6000, null, { vertical: true, textColor: '#000099' })],
      [{ kind: 'imageAnchor', frameRef: 5, byteStart: 0 }, { kind: 'imageAnchor', frameRef: 6, byteStart: 4 }]);
    const [a, b] = [...host.querySelectorAll<HTMLElement>('.jtd-tbox')];
    expect(a.textContent).toBe('枠5');
    expect(a.style.border).toBe('0.4mm solid #ff0000');
    expect(a.style.borderRadius).toBe('2mm');
    expect(a.style.background).toBe('#ffffcc');
    expect(a.style.boxShadow).toBe('2mm 2mm 0 0 #808080');
    expect(a.style.width).toBe('58.4mm');   // 60 − 影 2 + 線 0.4
    expect(a.style.padding).toBe('0.8mm 1.8mm');   // 余白 − 線の半分 (上下 1 − 0.2、左右 2 − 0.2)
    expect(a.style.fontSize).toBe('12pt');
    expect(b.classList.contains('jtd-tbox-v')).toBe(true);
    expect(b.style.color).toBe('#000099');
    expect(host.querySelector('.jtd-box')).toBeNull();
    host.remove();
  });
  test('用紙に固定した枠は用紙の左上から測る', async () => {
    const host = await render([box(5, 2000, 3000, 4000, 1000)], [{ kind: 'imageAnchor', frameRef: 5, byteStart: 0 }], [5]);
    const a = host.querySelector<HTMLElement>('.jtd-tbox')!;
    expect(a.style.left).toBe((20 * 96 / 25.4).toFixed(2) + 'px');
    expect(a.style.top).toBe((30 * 96 / 25.4).toFixed(2) + 'px');
    host.remove();
  });
  test('同じ用紙の枠どうしが入れ子でなく重なる組が 3 つ以上なら、用紙に置かない (本文の組み方が合っていない)', async () => {
    const ids = [1, 2, 3, 4];
    const host = await render(ids.map(k => box(k, k * 500, 0, 2000, 1000)), ids.map(k => ({ kind: 'imageAnchor', frameRef: k, byteStart: k * 2 })), ids);
    expect(host.querySelectorAll('.jtd-tbox').length).toBe(0);
    host.remove();
  });
});
