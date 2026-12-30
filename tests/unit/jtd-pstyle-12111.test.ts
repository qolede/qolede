// @vitest-environment happy-dom
// 【追加 0.12111】段落スタイル (/TextLayoutStyle) を番号ごとに読んで当てることと、標準の字間・字の大きさ・1 行の長さ・字の幅の丸めの埋め戻し
import { describe, expect, test, vi } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import type { JtdxPara, JtdxTable } from '../../src/office-core/jtd/jtdx';
import { applyStyles } from '../../src/office-core/jtd/read';
import { renderJtd } from '../../src/office-core/jtd/layout';
import { JtdAdvance } from '../../src/office-core/jtd/advance';

const be16 = (v: number) => [v >> 8 & 255, v & 255], be32 = (v: number) => [...be16(v >>> 16), ...be16(v & 65535)];
const name = (s: string) => { const u = [...s, '\0'].flatMap(c => be16(c.charCodeAt(0))); return [...be16(u.length / 2), ...u]; };
const tag = (t: number, d: number[]) => [0x50, t, ...be16(d.length), ...d];
const block = (s: string, ...tags: number[][]) => { const body = [...name(s), ...tags.flat()], r = [0x55, 0x55, ...be16(body.length + 4), ...body]; return [...r, ...Array(256 - r.length).fill(0)]; };
// 字の記録: 7 pt (246)・書体 2・字間 154/1024。段落の記録: 中央・送り 2.80 mm
const small = tag(4, [0, 0, 0x5f, ...be32(246), 0, 2, 0xff, 0xfe, 0, 3, 0xff, 0xfd, 0x80, 0, 0x33, 0, ...be16(154), 0, 0]);
const feed = (mm100: number) => tag(6, [0, 0, 0x07, 1, 8, ...be16(mm100), 8, ...be16(mm100)]);
const stream = (order: [string, number][]) => new Uint8Array([...Array(276).fill(0), ...block('起案', small, feed(280)), ...block('本文', tag(4, [0, 0, 0x41, ...be32(353), 0x80, 0, 0x30])),
  ...be16(order.length), ...order.flatMap(([s, n]) => [...name(s), ...be16(n)])]);

describe('段落スタイル', () => {
  test('大きさ・書体・字間・揃え・行送りを読み、番号は後ろの表から取る', () => {
    const m = JtdX.styles(stream([['起案', 5], ['本文', 1]]));
    expect([...m.keys()].sort()).toEqual([1, 5]);
    expect(m.get(5)).toMatchObject({ sizePt: 7, font: 2, align: 'center', feed: { kind: 8, value: 280 } });
    expect(m.get(5)?.pitch).toBeCloseTo(0.1504, 4);
    expect(m.get(1)).toEqual({ n: 1, sizePt: 10 });
    expect(JtdX.styles(new Uint8Array(10)).size).toBe(0);
    expect(JtdX.styles(null).size).toBe(0);
  });
  test('番号の付いた段落と行だけに当て、文書が自分で決めた値は残す', () => {
    const st = JtdX.styles(stream([['起案', 1]]));
    const p = (pst: number | undefined, style = {}): JtdxPara => ({ type: 'paragraph', runs: [{ text: 'あ', style, ruby: null }], align: 'left', indent: null, feed: null, pageBreakBefore: false, ...(pst ? { pst } : {}) }) as unknown as JtdxPara;
    const a = p(1), b = p(1, { sizePt: 12 }), c = p(undefined), d = p(9);
    const cell = p(1), t = { type: 'table', width: 10, pageBreakBefore: false, rows: [{ cells: [{ left: 0, right: 10, paragraphs: [cell] }], feed: null, pst: 1 }] } as unknown as JtdxTable;
    applyStyles([a, b, c, d, t], st);
    expect(a.runs[0].style.sizePt).toBe(7);
    expect(a.feed).toMatchObject({ kind: 8, value: 280 });
    expect(b.runs[0].style.sizePt).toBe(12);
    expect(c.look ?? d.look).toBeUndefined();
    expect(c.runs[0].style.sizePt).toBeUndefined();
    expect(cell.runs[0].style.sizePt).toBe(7);
    expect(t.rows[0].tight).toBe(true);
  });
});

describe('標準の字間と 1 行の長さ', () => {
  const rec = (t: number, d: number[]) => [...be16(t), ...be16(d.length), ...d];
  const view = (r1006: number[], r100b: number[] = [2, 0, 1]) => { const b = [...rec(0x1006, r1006), ...rec(0x100b, r100b)]; return JtdX.pageSetup(new Uint8Array([0, 1, 0, 2, 0x10, 0, ...be32(b.length + 10), ...b])); };
  const tail = [0, 0, 0, 0, 0, 1, 0xff, 0xfd, 3, 0, 2, ...be16(31), 0, 0];
  test('1006 の字間 (1/1024 字) を読む。字数から決める文書 (100b の 80 と 01) には付けない', () => {
    expect(view([0x1f, ...be32(388), ...tail])).toMatchObject({ fontPt: 11, charPitch: 31 / 1024 });
    expect(view([0x1f, ...be32(388), ...tail], [0x83, 1, 0, 1, 0, 80])?.charPitch).toBeUndefined();
  });
  test('大きさの無い 1006 は 10 pt。0.5 pt 刻みから外れた大きさは丸めない', () => {
    expect(view([0x1e, ...tail])?.fontPt).toBe(10);
    expect(view([0x1f, ...be32(372), ...tail])?.fontPt).toBe(10.5);
    expect(view([0x1f, ...be32(380), ...tail])?.fontPt).toBe(10.77);
  });
  // 【変更 0.12141】0.12111 は字数 × 字送りから決めていた (右の余白の標準を 30 mm と読んでいたため)。いまは用紙と余白から決める
  test('1 行の長さは用紙から左右の余白を引いた幅 (25・25 mm で 160 mm)', async () => {
    const page = { paperMm: [210, 297], marginsMm: [25, 20, 25, 25], charsPerLine: 40, linesPerPage: 40, fontPt: 11, columns: 1, colGapMm: 0, vertical: false, pageNumber: null, charPitch: 31 / 1024 };
    const model: any = { formatted: { page, blocks: Object.assign([{ type: 'paragraph', runs: [{ text: '本文' }] }], { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const pg = host.querySelector<HTMLElement>('.jtd-page');
    const [, r, , l = r] = (pg?.style.padding ?? '').split(' ').map(parseFloat);
    expect((parseFloat(pg?.style.width ?? '') - l - r) * 25.4 / 96).toBeCloseTo(160, 0);
    expect(parseFloat(pg?.style.getPropertyValue('--jtd-ls') ?? '')).toBeCloseTo(0.029, 2);
    host.remove();
  });
});

describe('字の幅の丸めの埋め戻し', () => {
  test('測った幅との差を字間に入れ、拡大率が変わったら測り直す。幅の違う書体は触らない', async () => {
    let full = 18, thin = 9;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const t = this.textContent ?? '';
      const w = !t ? 18.4666 : /^[保り]/.test(t) ? full : t[0] === 'i' ? thin : 9;
      return { width: w * 40 } as DOMRect;
    });
    const host = document.createElement('div'), el = document.createElement('p');
    document.body.appendChild(host);
    const adv = new JtdAdvance(host);
    adv.use(el, '"ＭＳ 明朝"', 11, false);
    expect(el.style.getPropertyValue('--jtd-ax')).toContain('--jtd-a0');
    expect(parseFloat(host.style.getPropertyValue('--jtd-a0'))).toBeCloseTo(0.0253, 4);
    expect(parseFloat(host.style.getPropertyValue('--jtd-b0'))).toBeCloseTo(0.0126, 4);
    full = 18.4666;
    host.style.zoom = '2';
    window.dispatchEvent(new Event('beforeprint'));
    expect(parseFloat(host.style.getPropertyValue('--jtd-a0'))).toBeCloseTo(0, 4);
    full = 18; thin = 4;
    adv.use(el, '"ＭＳ Ｐ明朝"', 11, false);
    expect(parseFloat(host.style.getPropertyValue('--jtd-a1'))).toBe(0);
    expect(host.children.length).toBe(0);
    host.remove();
    spy.mockRestore();
  });
});
