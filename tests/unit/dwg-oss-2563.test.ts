// @vitest-environment happy-dom
// 【追加 0.2563】文字の飾り: TEXT の %%u・%%o・%%k と MTEXT の \L\l・\O\o・\K\k ({ } で戻る) を、取り除くだけでなく線で引く
import { describe, expect, test } from 'vitest';
import { CadMtext, CadText, DxfReader, EntityProperties, Point2D, cadDecoLines, markCadDeco } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const P = () => EntityProperties.of('0', null as any, '', -1);
const text = (s: string) => new CadText(new Point2D(0, 0), 2.5, s, 0, 1, '', 0, 0, null as any, P());
const mtext = (s: string) => new CadMtext(new Point2D(0, 0), 2.5, s, 0, 0, 1, '', P());

describe('飾りの範囲 (0.2563)', () => {
  test('TEXT: %%u は切り替え、%%o・%%k も。文字はそのまま (今までの plainText と同じ)', () => {
    const t = text('%%u平面図%%u S=1:100');
    expect(t.plainText()).toBe('平面図 S=1:100');
    expect(t.decoLines()).toEqual([[{ bits: 1, s: 0, e: 3 }]]);
    expect(text('A%%oB%%uC%%o%%uD').decoLines()).toEqual([[{ bits: 2, s: 1, e: 2 }, { bits: 3, s: 2, e: 3 }]]);
    expect(text('%%kX').decoLines()).toEqual([[{ bits: 4, s: 0, e: 1 }]]);
    expect(text('90%%d φ%%c').decoLines()).toBeNull();
    expect(text('100%%%u').decoLines()).toBeNull();   // %%% は % の字 (その後の u は飾りでない)
  });
  test('MTEXT: \\L〜\\l・{ } の中は閉じ括弧で戻る・行をまたぐ', () => {
    const m = mtext('{\\Lunder}line \\Oover\\o\\P\\Knext\\k');
    expect(m.plainText()).toBe('underline over\nnext');
    expect(m.decoLines()).toEqual([[{ bits: 1, s: 0, e: 5 }, { bits: 2, s: 10, e: 14 }], [{ bits: 4, s: 0, e: 4 }]]);
    expect(mtext('\\LA\\PB\\l').decoLines()).toEqual([[{ bits: 1, s: 0, e: 1 }], [{ bits: 1, s: 0, e: 1 }]]);
    expect(mtext('C:\\\\Lx').decoLines()).toBeNull();   // \\ は \ の字 (その後の L は飾りでない)
  });
  test('SXF・JWW の文字 (literal) は飾らない。印を外した文字が違えば飾らない', () => {
    const t = text('%%uABC'); t.literal = true;
    expect(t.decoLines()).toBeNull();
    expect(cadDecoLines(markCadDeco('%%uA'), 'B')).toBeNull();
  });
});

function fakeCanvas(log: string[]) {
  const ctx: any = new Proxy({ textAlign: 'left', textBaseline: 'alphabetic', fillStyle: '#000' }, {
    get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? (s: string) => ({ width: s.length * 10 }) : (k === 'canvas' ? fake : (...a: any[]) => { log.push(k + ':' + a.map(v => typeof v === 'number' ? v.toFixed(1) : String(v)).join(',')); return undefined; })),
    set: (t: any, k: string, v: any) => { t[k] = v; return true; },
  });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}
describe('飾りを描く (0.2563)', () => {
  const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
  const draw = async (ents: string[]) => {
    const doc: any = await DxfReader.parse(enc(['0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF', ''].join('\n')), 'a.dxf');
    const log: string[] = [];
    const r: any = new CadRenderer(fakeCanvas(log), true);
    r.render(doc); log.length = 0; r.draw();
    return log;
  };
  test('TEXT の %%u は字の下に字と同じ幅の線を 1 本引く。飾りの無い文字は線を引かない', async () => {
    const a = await draw(['0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '10', '1', '%%uABC%%u DEF']);
    const fills = a.filter(l => l.startsWith('fillText')), lines = a.filter(l => l.startsWith('lineTo'));
    expect(fills.length).toBe(1);
    expect(lines.length).toBe(1);
    const b = await draw(['0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '10', '1', 'ABC DEF']);
    expect(b.filter(l => l.startsWith('lineTo')).length).toBe(0);
  });
  test('MTEXT の \\L も引く', async () => {
    const a = await draw(['0', 'MTEXT', '8', '0', '10', '0', '20', '0', '40', '10', '1', '\\LABC\\l DEF']);
    expect(a.filter(l => l.startsWith('lineTo')).length).toBe(1);
  });
});
