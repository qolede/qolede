// @vitest-environment happy-dom
// 【追加 0.2161】45 回目のコード全体レビュー (速さ) の直しを確かめる
import { beforeAll, describe, expect, test } from 'vitest';
import { SvgPrintContext } from '../../src/app/shell/print';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadColor } from '../../src/cad-engine/common/model';
import { countLines } from '../../src/app/formats/text/text-view';
import { SCAN_OPEN_PARALLEL } from '../../src/common/limits';

let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

describe('R1 円弧・楕円を save・scale(1, -1)・restore なしで描く', () => {
  // 0.2141 までの描き方 (中心へ移して上下を返し、CAD の角度・向きのまま)
  const oldArc = (c: SvgPrintContext, cx: number, cy: number, r: number, sa: number, ea: number, cw: boolean) => { c.save(); c.translate(cx, cy); c.scale(1, -1); c.arc(0, 0, r, sa, ea, cw); c.restore(); };
  const newArc = (c: SvgPrintContext, cx: number, cy: number, r: number, sa: number, ea: number, cw: boolean) => { c.arc(cx, cy, r, -sa, -ea, !cw); };
  const oldEll = (c: SvgPrintContext, cx: number, cy: number, a: number, b: number, rot: number, s0: number, s1: number) => { c.save(); c.translate(cx, cy); c.scale(1, -1); c.rotate(rot); c.ellipse(0, 0, a, b, 0, s0, s1, false); c.restore(); };
  const newEll = (c: SvgPrintContext, cx: number, cy: number, a: number, b: number, rot: number, s0: number, s1: number) => { c.ellipse(cx, cy, a, b, -rot, -s0, -s1, true); };
  const d = (f: (c: SvgPrintContext) => void) => { const c = new SvgPrintContext(); c.beginPath(); c.moveTo(1, 2); f(c); return c._d; };
  test('乱数の円弧 3,000 個で、経路 (点の並び) が 0.2141 の描き方と同じ', () => {
    const angs = [0, 90, 180, 270, 360, -90, 720, 45.5, 359.999];
    for (let k = 0; k < 3000; k++) {
      const cx = rnd() * 2000 - 500, cy = rnd() * 1000, r = rnd() * 300;
      const sa = (k % 3 ? rnd() * 720 - 360 : angs[k % angs.length]) * Math.PI / 180, ea = (k % 4 ? rnd() * 720 - 360 : angs[(k >> 2) % angs.length]) * Math.PI / 180;
      const cw = rnd() < 0.5;
      expect(d(c => newArc(c, cx, cy, r, sa, ea, cw)), JSON.stringify({ cx, cy, r, sa, ea, cw })).toBe(d(c => oldArc(c, cx, cy, r, sa, ea, cw)));
    }
  });
  test('乱数の楕円弧 3,000 個で、経路が 0.2141 の描き方と同じ', () => {
    for (let k = 0; k < 3000; k++) {
      const cx = rnd() * 2000, cy = rnd() * 1000, a = rnd() * 300, b = a * rnd(), rot = rnd() * 7 - 3.5;
      const s0 = k % 5 ? rnd() * 13 - 6.5 : 0, s1 = k % 5 ? rnd() * 13 - 6.5 : Math.PI * 2;
      expect(d(c => newEll(c, cx, cy, a, b, rot, s0, s1))).toBe(d(c => oldEll(c, cx, cy, a, b, rot, s0, s1)));
    }
  });
});

describe('R2 描く色を覚える・CadColor.toHex の表', () => {
  test('覚えた結果は、覚えずに求めた結果と同じ (乱数の色 5,000 個 × 背景 3 つ、2 回ずつ)', () => {
    const themes = ['white', 'black', ''];
    for (let k = 0; k < 5000; k++) {
      const v = Math.floor(rnd() * 0x1000000);
      const hex = k % 7 === 0 ? '#' + (v & 0xfff).toString(16).padStart(3, '0') : k % 11 === 0 ? 'red' : '#' + v.toString(16).padStart(6, '0');
      for (const t of themes) for (let rep = 0; rep < 2; rep++) expect(CadRenderer.resolveDisplayColor(hex, t)).toBe(CadRenderer._resolveDisplayColor(hex, t));
    }
    expect(CadRenderer.resolveDisplayColor(null, 'white')).toBe('#000000');
    expect(CadRenderer.resolveDisplayColor(undefined, 'black')).toBe('#ffffff');
  });
  test('toHex は前の式と同じ (はみ出し・小数・NaN も)', () => {
    const h = (v: number) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0');
    for (const v of [0, 1, 15, 16, 127.9, 255, 256, 1000, -3, NaN, 0.5]) {
      const c = new CadColor(CadColor.RGB, v, 255 - (v | 0), 7);
      expect(c.toHex()).toBe('#' + h(v) + h(255 - (v | 0)) + h(7));
    }
  });
});

describe('R6 行の数 (countLines) を indexOf で数える', () => {
  const old = (text: string) => {
    if (!text.length) return 0;
    let n = 1;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c === 10) n++; else if (c === 13) { if (text.charCodeAt(i + 1) === 10) i++; n++; } }
    const last = text.charCodeAt(text.length - 1);
    if (last === 10 || last === 13) n--;
    return n;
  };
  test('乱数の文字 3,000 個で前の数え方と同じ', () => {
    const parts = ['a', 'あ', '\r', '\n', '\r\n', '\n\r', ' ', '\r\r', '\n\n'];
    for (let k = 0; k < 3000; k++) {
      let s = ''; const n = Math.floor(rnd() * 30);
      for (let i = 0; i < n; i++) s += parts[Math.floor(rnd() * parts.length)];
      expect(countLines(s), JSON.stringify(s)).toBe(old(s));
    }
  });
});

describe('R5 フォルダのファイルを同時に開いても、並び・読めないファイルの数えは同じ', () => {
  let F: typeof import('../../src/app/delivery/folder-scan');
  beforeAll(async () => {
    if (!document.getElementById('loading-status')) { const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el); }
    F = await import('../../src/app/delivery/folder-scan');
  });
  test('遅さがばらばらのファイル 300 件 (下位のフォルダ・読めないファイル入り)。同時に開くのは上限まで', async () => {
    let open = 0, most = 0;
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    const file = (name: string, bad = false) => ({ kind: 'file', name, getFile: async () => { open++; most = Math.max(most, open); await wait(Math.floor(rnd() * 4)); open--; if (bad) throw new Error('locked'); return new File(['x'], name); } });
    const dir = (name: string, kids: unknown[]) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
    const want: string[] = [], bad: string[] = [];
    const make = (path: string, depth: number): unknown[] => {
      const kids: unknown[] = [];
      for (let i = 0; i < (depth ? 20 : 120); i++) {
        if (depth < 2 && i % 37 === 5) { const nm = 'D' + i; kids.push(dir(nm, make(path + nm + '/', depth + 1))); continue; }
        const nm = 'f' + i + '.txt', isBad = i % 23 === 7;
        if (isBad) bad.push(path + nm); else want.push(path + nm);
        kids.push(file(nm, isBad));
      }
      return kids;
    };
    const root = dir('ROOT', make('ROOT/', 0));
    F.ScanProgress.start();
    const got = await F.getFilesFromDirectoryHandle(root, 'ROOT/');
    expect(got.map(f => f.customPath)).toEqual(want);
    expect(F.ScanProgress.failed).toEqual(bad);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(SCAN_OPEN_PARALLEL);
  });
  test('落とした道 (webkitGetAsEntry) も並びは同じ', async () => {
    const fe = (name: string, bad = false) => ({ isFile: true, name, file: (res: (f: File) => void, rej: (e: unknown) => void) => setTimeout(() => bad ? rej(new Error('x')) : res(new File(['x'], name)), Math.floor(rnd() * 3)) });
    const de = (name: string, kids: unknown[]) => ({ isDirectory: true, name, createReader() { let n = 0; return { readEntries(res: (b: unknown[]) => void) { n++; res(n === 1 ? kids : []); } }; } });
    F.ScanProgress.start();
    const kids = Array.from({ length: 50 }, (_, i) => i === 10 ? de('SUB', [fe('s1'), fe('s2', true), fe('s3')]) : fe('a' + i, i === 30));
    const got = await F.readDropEntry(de('ROOT', kids), 'ROOT/');
    const want = kids.flatMap((k: any, i) => i === 10 ? ['ROOT/SUB/s1', 'ROOT/SUB/s3'] : i === 30 ? [] : ['ROOT/' + k.name]);
    expect(got.map(f => f.customPath)).toEqual(want);
    expect(F.ScanProgress.failed).toEqual(['ROOT/SUB/s2', 'ROOT/a30']);
  });
});
