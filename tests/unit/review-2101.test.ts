// @vitest-environment happy-dom
// 【追加 0.2101】42 回目のコード全体レビュー (速さが主眼) で直した所の試験。直した前後で結果が同じであることを、前の書き方を写した参照や
// 今までの取り出し方 (extractOfBlob) と比べて確かめる
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { findAll, normText, normWithMap } from '../../src/common/delivery/fulltext';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { ZipReader } from '../../src/common/archive/zip';
import type { ZipWindow } from '../../src/common/archive/zip';
import { PHOTO_AHEAD_BYTES, PHOTO_AHEAD_WAIT_MS, ZIP_READ_WINDOW_BYTES } from '../../src/common/limits';
import { AppState } from '../../src/app/base/app-state';
import { PhotoAhead } from '../../src/app/shell/photo-ahead';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

// ---------------------------------------------------------------------------------------------------------------
// 0.2091 までの normWithMap・findAll の写し
function oldNormWithMap(text: string) {
  let s = '';
  const map: number[] = [], end: number[] = [];
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    let ch = src[i];
    const c = ch.charCodeAt(0);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < src.length) ch += src[i + 1];
    while (i + ch.length < src.length && /[ﾞﾟ゙゚]/.test(src[i + ch.length])) ch += src[i + ch.length];
    const n = ch.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    for (let k = 0; k < n.length; k++) { s += n[k]; map.push(i); end.push(i + ch.length); }
    i += ch.length - 1;
  }
  return { s, map, end };
}
function oldFindAll(text: string, query: string, max = 1000) {
  const q = String(query || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  if (!q) return [];
  const { s, map, end } = oldNormWithMap(text);
  const out: [number, number][] = [];
  let at = s.indexOf(q);
  while (at >= 0 && out.length < max) { out.push([map[at], end[at + q.length - 1] - map[at]]); at = s.indexOf(q, at + q.length); }
  return out;
}

describe('R2 本文で探す: 比べる形への直し (normWithMap・normText・findAll)', () => {
  // ASCII (大文字・空白・制御文字)、全角、半角カナと濁点、結合の濁点、サロゲートの組と片割れ、互換文字 (① ㍻ ⼀ ﬁ)、小文字が 2 単位になる İ、
  // ほかの空白 (U+3000・U+00A0・U+2028)、文字の最後の濁点
  const PIECES = ['a', 'Z', 'Q', ' ', '\t', '\n', '\r', '\v', '\f', '\x1f', '\x00', '.', '-', '0', '９', 'Ａ', 'ｂ', 'あ', 'ア', 'ｶ', 'ﾞ', 'ﾟ', '゙', '゚', 'ﾊ', 'ﾟ',
    '𠮷', '\uD842', '\uDFB7', '①', '㍻', '⼀', 'ﬁ', 'İ', 'ẞ', '　', ' ', ' ', '橋', '梁', '補', '修', '゛', 'Ω', 'ｰ', 'ー', '〜', '½'];
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  const randText = (n: number) => { let t = ''; for (let k = 0; k < n; k++) t += PIECES[Math.floor(rnd() * PIECES.length)]; return t; };
  test('乱数の本文 3,000 個で、前の写しと s・map・end が同じ', () => {
    for (let k = 0; k < 3000; k++) {
      const t = randText(1 + Math.floor(rnd() * 60));
      const a = oldNormWithMap(t), b = normWithMap(t);
      expect(b.s).toBe(a.s);
      expect(b.map).toEqual(a.map);
      expect(b.end).toEqual(a.end);
      expect(normText(t)).toBe(a.s);
    }
  });
  test('findAll は前の写しと同じ (当たりの無い本文・ある本文・件数の上限)', () => {
    const qs = ['a', 'AZ', 'ガ', 'ﾊﾟ', '橋梁', '1', 'fi', 'i', 'ｱ', '𠮷'];
    for (let k = 0; k < 800; k++) {
      const t = randText(5 + Math.floor(rnd() * 120));
      for (const q of qs) expect(findAll(t, q, 3)).toEqual(oldFindAll(t, q, 3));
    }
    expect(findAll('型式ｶﾞｲﾄﾞ', 'ガイド')).toEqual([[2, 5]]);
    expect(findAll('abc', 'xyz')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R3・R4 納品 ZIP: まとめて読む (extractOfBlobWindow) と、無圧縮の中身を写さない', () => {
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  const bytes = (n: number, compressible: boolean) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = compressible ? (i % 7) + 65 : Math.floor(rnd() * 256); return b; };
  // 小さな中身を数多く・窓 (ZIP_READ_WINDOW_BYTES) より大きなもの・窓の境をまたぐものを、無圧縮と Deflate で混ぜる
  const entries: { name: string; data: Buffer; method?: number }[] = [];
  for (let i = 0; i < 300; i++) entries.push({ name: 'PHOTO/PIC/P' + String(i).padStart(4, '0') + '.JPG', data: bytes(1000 + Math.floor(rnd() * 40000), i % 3 === 0), method: i % 2 ? 0 : 8 });
  entries.push({ name: 'OTHRS/big-stored.bin', data: bytes(ZIP_READ_WINDOW_BYTES / 2 + 1000, false), method: 0 });
  entries.push({ name: 'OTHRS/big-deflate.bin', data: bytes(ZIP_READ_WINDOW_BYTES + 5000, true) });
  for (let i = 0; i < 40; i++) entries.push({ name: 'OTHRS/m' + i + '.bin', data: bytes(200000 + Math.floor(rnd() * 300000), false), method: i % 2 ? 0 : 8 });
  entries.push({ name: 'OTHRS/empty.txt', data: Buffer.alloc(0), method: 0 });
  const zipBuf: Buffer = buildZip(entries);
  const zip = new File([zipBuf], '成果品.zip', { lastModified: 1 });

  test('書庫は窓より大きい (窓を読み直す所を通る)', () => { expect(zipBuf.length).toBeGreaterThan(ZIP_READ_WINDOW_BYTES * 1.5); });
  test('どの中身も、今までの取り出し方 (extractOfBlob) と同じバイト列', async () => {
    const list = await ZipReader.listEntriesOfBlob(zip);
    const win: ZipWindow = { start: 0, buf: null };
    for (const e of list) {
      const a = await ZipReader.extractOfBlob(zip, e, 0, 0);
      const at = { data: -1 };
      const b = await ZipReader.extractOfBlobWindow(zip, e, win, 0, at);
      expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
      if (e.method === 0 && e.uSize > 0) expect(Buffer.from(await zip.slice(at.data, at.data + e.uSize).arrayBuffer()).equals(Buffer.from(a))).toBe(true);
    }
  });
  test('ZipDelivery.read の中身・名前・大きさが元のデータと同じ (無圧縮のものは書庫の一部の File)', async () => {
    const r = await ZipDelivery.read(zip);
    expect(r.notes).toEqual([]);
    expect(r.files.length).toBe(entries.length);
    for (let i = 0; i < entries.length; i++) {
      const f = r.files[i];
      expect(f.customPath).toBe('成果品/' + entries[i].name);
      expect(f.size).toBe(entries[i].data.length);
      expect(f.lastModified).toBeGreaterThan(0);
      expect(Buffer.from(await f.arrayBuffer()).equals(entries[i].data)).toBe(true);
    }
  });
  test('壊れた中身は今までどおり「取り出せなかった」に数え、後ろの中身は開く (CRC・頭の印)', async () => {
    const z = Buffer.from(buildZip([
      { name: 'a.txt', data: Buffer.from('aaaaaaaaaa'), method: 0 },
      { name: 'b.txt', data: Buffer.from('bbbbbbbbbb'), method: 0 },
      { name: 'c.txt', data: Buffer.from('cccccccccc') },
      { name: 'd.txt', data: Buffer.from('dddddddddd'), method: 0 }
    ]));
    const pos = (s: string) => z.indexOf(Buffer.from(s));
    z[pos('aaaaaaaaaa')] = 0x41;   // a の中身を書き換える (CRC が合わない)
    z.writeUInt32LE(0x12345678, pos('b.txt') - 30);   // b の頭の印を壊す
    const r = await ZipDelivery.read(new File([z], 'x.zip'));
    expect(r.files.map(f => f.name)).toEqual(['c.txt', 'd.txt']);
    expect(await r.files[1].text()).toBe('dddddddddd');
    expect(r.notes.join('/')).toMatch(/取り出せなかった 2 件/);
  });
  test('合計の上限 (room) を超える無圧縮の中身は、今までどおり上限の誤りにする', async () => {
    const z = new File([buildZip([{ name: 'a.bin', data: Buffer.alloc(5000), method: 0 }])], 'x.zip');
    const [e] = await ZipReader.listEntriesOfBlob(z);
    await expect(ZipReader.extractOfBlobWindow(z, e, { start: 0, buf: null }, 4000)).rejects.toMatchObject({ tooLarge: true });
    await expect(ZipReader.extractOfBlob(z, e, 0, 4000)).rejects.toMatchObject({ tooLarge: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('R1 写真を送るとき、隣の写真を先に展開する (PhotoAhead)', () => {
  const made: string[] = [], revoked: string[] = [];
  let n = 0;
  const rec = (name: string, size = 1000, type = 'image') => ({ id: name, name, type, file: new File([new Uint8Array(size)], name) }) as any;
  beforeEach(() => {
    vi.useFakeTimers();
    made.length = 0; revoked.length = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { const u = 'blob:qd/' + (++n); made.push(u); return u; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => { revoked.push(u); });
    (globalThis as any).Image = class { src = ''; decoding = ''; decode() { return Promise.resolve(); } };
    AppState.files = [rec('P1.JPG'), rec('P2.JPG'), rec('a.svg'), rec('big.jpg', PHOTO_AHEAD_BYTES + 1), rec('doc.pdf', 10, 'pdf'), rec('P3.PNG')];
    AppState.activeUrls = [];
    PhotoAhead.entry = null; PhotoAhead.held = null; PhotoAhead.dir = 1;
  });
  afterEach(() => { PhotoAhead.drop(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const showAt = (i: number, next: number) => { AppState.currentIndex = i; AppState.previewToken++; PhotoAhead.neighbor = () => next; PhotoAhead.schedule(AppState.previewToken); };

  test('待ちが過ぎてもその写真なら、隣の写真を 1 枚だけ展開し、送ったときにその URL を渡す', () => {
    showAt(0, 1);
    vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS - 1);
    expect(made.length).toBe(0);
    vi.advanceTimersByTime(1);
    expect(PhotoAhead.entry?.fd).toBe(AppState.files[1]);
    expect(PhotoAhead.take(AppState.files[5])).toBeNull();   // 別の写真には渡さない
    const url = PhotoAhead.take(AppState.files[1]);
    expect(url).toBe(made[0]);
    expect(AppState.activeUrls).toEqual([url]);   // 以後は表示の URL として解放される
    expect(PhotoAhead.entry).toBeNull();
    expect(revoked).toEqual([]);
  });
  test('待つ間に別のファイルへ移ったら始めない。同じ隣なら作り直さない', () => {
    showAt(0, 1);
    AppState.previewToken++;   // 押しっぱなしで送っている
    vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS);
    expect(made.length).toBe(0);
    showAt(0, 1); vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS);
    showAt(0, 1); vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS);
    expect(made.length).toBe(1);
  });
  test('SVG・大きすぎる写真・写真でないもの・端 (-1) は展開せず、前に展開したものは手放す', () => {
    showAt(0, 1); vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS);
    const first = made[0];
    for (const i of [2, 3, 4, -1]) { showAt(0, i); vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS); expect(PhotoAhead.entry).toBeNull(); }
    expect(made.length).toBe(1);
    expect(revoked).toEqual([first]);
  });
  test('ファイルの中身が替わった (読み直した) ときは渡さない。drop で URL を解放する', () => {
    showAt(0, 1); vi.advanceTimersByTime(PHOTO_AHEAD_WAIT_MS);
    const fd = AppState.files[1];
    fd.file = new File([new Uint8Array(5)], 'P2.JPG');
    expect(PhotoAhead.take(fd)).toBeNull();
    PhotoAhead.drop();
    expect(revoked).toEqual([made[0]]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('F1・つなぎ (ソースで確かめる)', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  test('成果品を読み直すとき、予約の列の先に始めた図面の読み取りを取り消し、先に展開した写真を手放す', () => {
    const r = src('src/app/shell/dataset-reset.ts');
    expect(r).toMatch(/thumbQueue\.forEach\(task => \{[\s\S]{0,400}CadThumbAhead\.cancel\(task\)/);
    expect(r).toContain('PhotoAhead.drop()');
  });
  test('表示は先に展開した URL を受け取り、写真を出し終えたら次を予約する。送る向きと隣の求め方は navigation が入れる', () => {
    const s = src('src/app/shell/show-preview.ts');
    expect(s).toContain('PhotoAhead.take(fileData) || createTrackedObjectURL(');
    expect(s).toMatch(/fileData\.type === 'image' && AppState\.previewUrl\) PhotoAhead\.schedule\(token\); else PhotoAhead\.drop\(\)/);
    const n = src('src/app/shell/navigation.ts');
    expect(n).toContain('PhotoAhead.neighbor = peekNeighborIndex;');
    expect(n).toMatch(/function navStep[^\n]*\n\s*PhotoAhead\.dir = dir;/);
    expect(n).toContain("if (skipped >= 0 && !peek) noteGroupCross(idx);");
  });
  test('納品 ZIP はまとめて読む取り出し方を使う', () => {
    expect(src('src/common/delivery/zip-delivery.ts')).toContain('ZipReader.extractOfBlobWindow(zip, e, win, room, at)');
  });
});
