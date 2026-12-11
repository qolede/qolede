// @vitest-environment happy-dom
// 【追加 0.2121】43 回目のコード全体レビュー (速さが主眼) で直した所の試験。直した前後で結果が同じであることを、前の書き方を写した参照と比べて確かめる
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DczReader } from '../../src/cad-engine/index';
import { TouchUi } from '../../src/app/shell/touch-ui';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { FitInsets } from '../../src/app/base/view-prefs';

// ---------------------------------------------------------------------------------------------------------------
// 0.2120 までの DczReader.candidates・unpack の写し (進み具合の知らせは除く)
function oldCandidates(u8: Uint8Array): number[] {
  const out: number[] = [];
  let run = 0;
  for (let i = 0; i + 8 <= u8.length; i++) {
    if (u8[i] === 0xff) { run++; continue; }
    if (run >= 32 && u8[i] === 0 && u8[i + 1] === 0 && u8[i + 2] === 0 && u8[i + 3] === 0 && u8[i + 4] === 3 && u8[i + 5] === 0 && u8[i + 6] === 0 && u8[i + 7] === 0) {
      out.push(i - 4);
      if (out.length >= 16) break;
    }
    run = 0;
  }
  return out;
}
function oldUnpack(u8: Uint8Array, pos: number, maxBytes: number) {
  const n = u8.length;
  let out = new Uint8Array(Math.min(maxBytes, Math.max(32 * 64, (n - pos) * 4)));
  let o = 0, truncated = false;
  while (pos + 4 <= n) {
    if (o + 32 > out.length) {
      if (out.length >= maxBytes) { truncated = true; break; }
      const bigger = new Uint8Array(Math.min(maxBytes, out.length * 2));
      bigger.set(out);
      out = bigger;
      if (o + 32 > out.length) { truncated = true; break; }
    }
    const m0 = pos;
    pos += 4;
    for (let k = 0; k < 4; k++) {
      const m = u8[m0 + k];
      for (let b = 0; b < 8; b++) if (m & (1 << b)) out[o + b] = pos < n ? u8[pos++] : 0;
      o += 8;
    }
  }
  o -= o % 32;
  for (let i = 32; i < o; i++) out[i] ^= out[i - 32];
  return { data: out.subarray(0, o), truncated, end: pos };
}
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };

describe('DynaCAD の本体を戻す所 (R2)', () => {
  test('乱数の並び (印のビットの濃さ・長さ・始まり・上限を変える) で前の写しと data・truncated・end が同じ', () => {
    for (let t = 0; t < 400; t++) {
      const len = 1 + Math.floor(rnd() * 3000);
      const dens = rnd();
      const u8 = new Uint8Array(len);
      for (let i = 0; i < len; i++) u8[i] = rnd() < dens ? Math.floor(rnd() * 256) : (rnd() < 0.5 ? 0xff : 0);
      const pos = Math.floor(rnd() * Math.min(len, 64));
      const max = [32, 64, 96, 4096, 1 << 20][t % 5];
      const a = oldUnpack(u8, pos, max), b = DczReader.unpack(u8, pos, max);
      expect(b.truncated).toBe(a.truncated);
      expect(b.end).toBe(a.end);
      expect(Buffer.from(b.data).equals(Buffer.from(a.data))).toBe(true);
    }
  });
  test('本体の始まりの候補が前の写しと同じ (0xFF の並びの長さ・目印の置き場・16 個の上限・ファイルの終わり)', () => {
    const mark = [0, 0, 0, 0, 3, 0, 0, 0];
    for (let t = 0; t < 300; t++) {
      const parts: number[] = [];
      const pieces = 1 + Math.floor(rnd() * 30);
      for (let p = 0; p < pieces; p++) {
        const r = rnd();
        if (r < 0.4) parts.push(...new Array(Math.floor(rnd() * 40)).fill(0xff));
        else if (r < 0.7) parts.push(...mark.slice(0, 1 + Math.floor(rnd() * 8)));
        else for (let k = Math.floor(rnd() * 20); k > 0; k--) parts.push(rnd() < 0.3 ? 0xff : Math.floor(rnd() * 256));
      }
      const u8 = new Uint8Array(parts);
      expect(DczReader.candidates(u8)).toEqual(oldCandidates(u8));
    }
    // 目印が 17 個以上でも 16 個まで
    const many = new Uint8Array(Array.from({ length: 20 }, () => [...new Array(33).fill(0xff), ...mark]).flat());
    expect(DczReader.candidates(many)).toEqual(oldCandidates(many));
    expect(DczReader.candidates(many).length).toBe(16);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('操作盤の測り直し (R1)', () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });
  test('fit が自分で付け外しした hidden で、次のコマにまた fit を積まない (何もしなければ回り続けない)', async () => {
    document.body.innerHTML = '<div id="content-pane"><div id="toolbar"><div class="g"><button id="tb-a">A</button></div>'
      + '<div class="g"><button id="tb-more" hidden>…</button><div id="more-pop"><button id="m-a">A</button></div></div></div></div>'
      + '<div id="statusbar"></div><button id="search-reset"></button><button id="search-show-results"></button><button id="search-prev"></button><button id="search-next"></button>'
      + '<button id="tb-search-clear"></button><div id="file-tree"></div>';
    const tb = document.getElementById('toolbar')!;
    Object.defineProperty(tb, 'clientWidth', { configurable: true, get: () => 800 });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return frames.length; });
    // 「…」の中が空 (全部がツールバーに出ている) → fit の最後で「…」を隠し、中の項目にも hidden を付け直す
    const saved = TouchUi.refreshMore;
    TouchUi.refreshMore = () => { document.getElementById('m-a')!.hidden = true; return 0; };
    let fits = 0;
    const mark = TouchUi.markFoldedGroups;
    TouchUi.markFoldedGroups = () => { fits++; };
    try {
      TouchUi.initPhase2();
      window.dispatchEvent(new Event('resize'));
      for (let round = 0; round < 5 && frames.length; round++) {
        const run = frames.splice(0);
        for (const cb of run) cb(performance.now());
        await new Promise(r => setTimeout(r, 0));   // MutationObserver の知らせを届ける
      }
      expect(frames.length).toBe(0);
      expect(document.getElementById('tb-more')!.hidden).toBe(true);
      const after = fits;
      // ほかの所が文脈のボタンを隠したら、今までどおり測り直す
      document.getElementById('tb-a')!.hidden = true;
      await new Promise(r => setTimeout(r, 0));
      expect(frames.length).toBe(1);
      frames.splice(0).forEach(cb => cb(performance.now()));
      await new Promise(r => setTimeout(r, 0));
      expect(fits).toBeGreaterThan(after);
      expect(frames.length).toBe(0);
    } finally { TouchUi.refreshMore = saved; TouchUi.markFoldedGroups = mark; }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('覆う高さが変わったときの合わせ直し (R3)', () => {
  const make = (lastFullMs: number) => {
    const r: any = Object.create(CadRenderer.prototype);
    const size = { w: 1000, h: 600 };
    const bounds = { minX: 0, maxX: 200, minY: 0, maxY: 100, width: () => 200, height: () => 100 };
    const calls: string[] = [];
    Object.assign(r, { doc: { effectiveBounds: () => bounds }, view: { scale: 1, tx: 0, ty: 0 }, rot: 0, fitScale: 1, isThumbnail: false, _viewBounds: null, _lastFullMs: lastFullMs,
      canvas: { get clientWidth() { return size.w; }, get clientHeight() { return size.h; } }, _resizeCanvas: () => {},
      draw() { calls.push('draw'); }, _drawSmart() { calls.push('smart'); } });
    return { r, calls };
  };
  test('重い図面は区切って描く (_drawSmart)、まだ 1 度も描いていなければ今までどおり draw。位置と倍率は同じ', () => {
    let ins = { top: 0, bottom: 62 };
    vi.spyOn(FitInsets, 'of').mockImplementation(() => ins);
    for (const ms of [0, 500]) {
      const { r, calls } = make(ms);
      r.fitToScreen();
      expect(calls).toEqual(['draw']);
      ins = { top: 0, bottom: 108 };
      r.refitInsets();
      expect(calls).toEqual(ms ? ['draw', 'smart'] : ['draw', 'draw']);
      const v = { ...r.view };
      r.fitToScreen();   // 手で合わせたときと同じ位置・倍率
      expect(r.view).toEqual(v);
      ins = { top: 0, bottom: 62 };
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('描きかけの絵を捨てて描き直すとき、裏の画面の clip を残さない (R5 の直し)', () => {
  test('_drawSmart は新しい絵を始める前に裏の画面の ctx を初めに戻す (save の段・clip を消す)', () => {
    let depth = 0, clips = 0;
    const wctx: any = {
      save() { depth++; }, restore() { if (depth) depth--; }, clip() { clips++; },
      reset: vi.fn(() => { depth = 0; clips = 0; }), setTransform() {}, setLineDash() {},
    };
    const work: any = { width: 10, height: 10, getContext: () => wctx };
    const vis: any = { setTransform() {}, fillRect() {}, drawImage() {}, fillStyle: '' };
    const r: any = Object.create(CadRenderer.prototype);
    let n = 0;
    Object.assign(r, { isThumbnail: false, _lastFullMs: 500, ctx: vis, canvas: { width: 10, height: 10 }, _work: work, _snap: null, _job: null,
      theme: 'white', _viewKey: () => 'k' + (n++), _overlays() {}, _devMatrix: () => [[0, 0], [1, 0], [0, 1]],
      *_frameGen() { wctx.save(); wctx.clip(); yield; wctx.restore(); } });
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 0);
    r._drawSmart(true);
    const job1 = r._job;
    // 1 コマ目: ビューポートの輪の save・clip の後で止まる
    job1.gen.next();
    expect([depth, clips]).toEqual([1, 1]);
    // 描きかけの絵を捨てて新しい絵を始める
    r._drawSmart();
    expect(r._job === job1).toBe(false);   // (job の gen を expect に渡すと、比べるときに回されてしまう)
    expect(wctx.reset).toHaveBeenCalledTimes(2);
    expect([depth, clips]).toEqual([0, 0]);
    raf.mockRestore();
  });
});
