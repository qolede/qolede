// 【追加 0.9966】AVI の RIFF のたどり方 (parseAvi → avi_riff)・idx1 の起点 (aviChunks → avi_idx1_first・avi_idx1_rel)・Motion JPEG のハフマン表 (withHuffman → jpeg_dht)・
// PCM の音 (audioToS16 → avi_pcm)・前の 2 つの音 (downmix → pcm_downmix)・MP4 の箱 (mp4SampleCodes → mp4_box・mp4_stsd) を rust/kernels の avi.rs に移したものが、
// 0.9965 までの TypeScript (tests/unit/ref/avi-9965-ts.ts に凍結) と同じ結果・同じ知らせかを比べる。AVI の見本の作り方は wasm-kernels-9381-avi と同じ
// (RIFF の頭が壊れたもの・短いものも足した)。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import * as New from '../../src/app/formats/media/avi';
import * as Ref from './ref/avi-9965-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9966) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));
const app = (a: number[], b: number[]) => { for (const x of b) a.push(x); };   // push(...b) は大きいと積みがあふれる
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0));
const le32 = (v: number) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24];
const le16 = (v: number) => [v & 0xFF, (v >> 8) & 0xFF];
const chunk = (id: string | number[], body: number[], lie = false) => {
  const size = lie && rnd(3) === 0 ? rnd(2 ** 32) : body.length;
  return [...(typeof id === 'string' ? cc(id) : id), ...le32(size), ...body, ...(body.length & 1 ? [0] : [])];
};
const list = (kind: string, body: number[]) => chunk('LIST', [...cc(kind), ...body]);

function strl(): number[] {
  const vid = rnd(2) === 0;
  const parts: number[][] = [];
  const strh = () => chunk('strh', [...cc(pick(['vids', 'auds', 'txts', 'mids'])), ...cc(pick(['MJPG', 'XVID', '\0\0\0\0', 'dvsd'])), ...bytesOf(12), ...le32(rnd(3) ? 1 + rnd(1001) : 0), ...le32(rnd(60000)), ...bytesOf(rnd(4) ? 28 : 0)].slice(0, pick([56, 28, 27, 40])), rnd(20) === 0);
  const strfV = () => chunk('strf', [...le32(40), ...le32(rnd(2) ? 640 : 2 ** 32 - 480), ...le32(rnd(2) ? 480 : 2 ** 32 - 480), ...le16(1), ...le16(24), ...(rnd(3) ? cc(pick(['MJPG', 'DIVX', 'H\0\0\0'])) : le32(0)), ...bytesOf(20)].slice(0, pick([40, 20, 19])), rnd(20) === 0);
  const strfA = () => chunk('strf', [...le16(pick([1, 0x11, 0x55, 2, 0xFFFE])), ...le16(rnd(8)), ...le32(pick([8000, 22050, 44100, 48000])), ...le32(rnd(100000)), ...le16(rnd(2048)), ...le16(pick([4, 8, 16])), ...le16(2), ...le16(rnd(2048))].slice(0, pick([20, 18, 16, 14, 13])), rnd(20) === 0);
  parts.push(strh());
  parts.push(vid ? strfV() : strfA());
  if (rnd(5) === 0) parts.push(rnd(2) ? strh() : rnd(2) ? strfV() : strfA());
  if (rnd(6) === 0) parts.push(list('strl', [...strh(), ...strfV()]));   // strl の中の strl (たどらない)
  if (rnd(4) === 0) parts.push(chunk('strn', cc('name\0')));
  if (rnd(8) === 0) parts.reverse();
  return list('strl', parts.flat());
}
function hdrl(): number[] {
  const parts = [chunk('avih', bytesOf(56))];
  for (let k = rnd(4); k >= 0; k--) parts.push(strl());
  if (rnd(5) === 0) parts.push(chunk('JUNK', bytesOf(rnd(100))));
  return list('hdrl', parts.flat());
}
interface Built { bytes: number[]; idx: number[][] }
function movi(base: number): Built {
  const out: number[] = [], idx: number[][] = [];
  const add = (name: string, size: number) => {
    const at = base + 4 + out.length;   // 'movi' の後からの位置
    idx.push([...cc(name), ...le32(0x10), ...le32(at), ...le32(size)]);
    app(out, chunk(name, bytesOf(size)));
  };
  for (let k = rnd(40); k > 0; k--) {
    const r = rnd(10);
    const big = rnd(30) === 0 ? 65536 + rnd(70000) : rnd(400);
    if (r < 4) add(pick(['00dc', '00db', '00dc']), rnd(15) === 0 ? 0 : big);
    else if (r < 7) add(pick(['01wb', '01wb', '02wb']), rnd(300));
    else if (r === 7) {   // rec の LIST
      const inner: number[] = [];
      for (let j = rnd(4); j > 0; j--) inner.push(...chunk(pick(['00dc', '01wb']), bytesOf(rnd(300))));
      app(out, list('rec ', inner));
    } else if (r === 8) out.push(...chunk('JUNK', bytesOf(rnd(200))));
    else out.push(...chunk(pick(['ix00', '00pc', 'xxxx']), bytesOf(rnd(50))));
  }
  return { bytes: out, idx };
}
function avi(): Uint8Array {
  const h = hdrl();
  const pre = 12 + h.length;
  const mv = movi(rnd(2) ? 0 : pre + 8);   // idx1 の位置は movi から (0) かファイルの頭から
  const mvList = list('movi', mv.bytes);
  const idx = rnd(4) ? chunk('idx1', mv.idx.flat().slice(0, rnd(8) === 0 ? rnd(mv.idx.length * 16) : undefined)) : [];
  let body = [...h, ...(rnd(5) === 0 ? chunk('JUNK', bytesOf(rnd(3000))) : []), ...mvList, ...idx];
  if (rnd(8) === 0) body = [...body, ...list('odml', bytesOf(10))];
  const riff = [...cc('RIFF'), ...le32(4 + body.length), ...cc('AVI '), ...body];
  // AVI 2.0 の続き (AVIX)
  for (let k = rnd(4) === 0 ? 1 + rnd(2) : 0; k > 0; k--) {
    const m = movi(0);
    const x = list('movi', m.bytes);
    app(riff, [...cc('RIFF'), ...le32(4 + x.length), ...cc('AVIX'), ...x]);
  }
  const b = new Uint8Array(riff);
  if (rnd(3) === 0) for (let k = 1 + rnd(5); k > 0; k--) b[rnd(b.length)] ^= 1 << rnd(8);
  return rnd(8) === 0 ? b.subarray(0, rnd(b.length)) : b;
}

const run = async (f: () => Promise<unknown>) => { try { return { ok: await f() }; } catch (e) { return { err: String((e as Error)?.message ?? e), cls: (e as Error)?.constructor?.name } }; };
const runS = (f: () => unknown) => { try { return { ok: f() }; } catch (e) { return { err: String((e as Error)?.message ?? e) }; } };

describe('AVI の見出しとチャンクの位置 (avi_riff・avi_idx1_rel)', () => {
  test(`作った AVI ${N} 個`, async () => {
    let chunks = 0, ok = 0, idx1 = 0;
    for (let i = 0; i < N; i++) {
      let b = avi();
      const r0 = rnd(12);
      if (r0 === 0) b = b.subarray(0, rnd(16));   // 頭が切れた
      else if (r0 === 1) { b = b.slice(); b[rnd(12)] ^= 1 << rnd(8); }   // RIFF・AVI の印を壊す
      else if (r0 === 2) { b = b.slice(); const p = 4; const v = rnd(2) ? rnd(64) : rnd(2 ** 32); b[p] = v & 255; b[p + 1] = (v >>> 8) & 255; b[p + 2] = (v >>> 16) & 255; b[p + 3] = v >>> 24; }
      const blob = new Blob([b as BlobPart]);
      const r = await run(() => Ref.parseAvi(blob)), g = await run(() => New.parseAvi(blob));
      expect(g, `i=${i}`).toStrictEqual(r);
      if (!('ok' in r)) continue;
      ok++;
      const info = r.ok as Awaited<ReturnType<typeof New.parseAvi>>;
      if (info.idx1) idx1++;
      for (let n = 0; n < Math.max(1, info.streams.length) + 1; n++) {
        const rc = await run(() => Ref.aviChunks(blob, info, n)), gc = await run(() => New.aviChunks(blob, info, n));
        expect(gc, `i=${i} n=${n}`).toStrictEqual(rc);
        if ('ok' in rc) chunks += (rc.ok as unknown[]).length;
      }
    }
    console.log('読めた ' + ok + ' (idx1 ' + idx1 + ')・チャンク ' + chunks);
    expect(chunks).toBeGreaterThan(N);
  });
  test('見出しが大きすぎる・hdrl が無い', async () => {
    const big = new Uint8Array([...cc('RIFF'), ...le32(100), ...cc('AVI '), ...cc('LIST'), ...le32(2 ** 31), ...cc('hdrl'), ...bytesOf(80)]);
    for (const b of [big, new Uint8Array([...cc('RIFF'), ...le32(4), ...cc('AVI ')]), new Uint8Array(0), new Uint8Array(cc('RIFF\0\0\0\0AVI'))]) {
      const blob = new Blob([b as BlobPart]);
      expect(await run(() => New.parseAvi(blob))).toStrictEqual(await run(() => Ref.parseAvi(blob)));
    }
  });
});

function jpeg(): Uint8Array {
  const a: number[] = rnd(10) === 0 ? bytesOf(rnd(10)) : [0xFF, 0xD8];
  for (let k = rnd(8); k > 0; k--) {
    const r = rnd(10);
    if (r === 0) a.push(0xFF, 0xFF);
    else if (r === 1) a.push(0xFF, pick([0xD8, 0xD0 + rnd(8), 0x01]));
    else if (r === 2) { const n = rnd(40); a.push(0xFF, 0xC4, (n + 2) >> 8, (n + 2) & 255, ...bytesOf(n)); }
    else if (r === 3) a.push(...bytesOf(rnd(5)));
    else { const n = rnd(60); a.push(0xFF, pick([0xE0, 0xDB, 0xC0, 0xFE, rnd(256)]), (n + 2) >> 8, (n + 2) & 255, ...bytesOf(n)); }
  }
  if (rnd(4)) a.push(0xFF, 0xDA, 0, 8, ...bytesOf(6 + rnd(200)), 0xFF, 0xD9);
  return new Uint8Array(a.slice(0, rnd(8) === 0 ? rnd(a.length + 1) : a.length));
}
describe('Motion JPEG のハフマン表 (jpeg_dht)', () => {
  test(`乱した JPEG ${N} 個`, () => {
    let added = 0;
    for (let i = 0; i < N; i++) {
      const j = jpeg();
      const r = Ref.withHuffman(j), g = New.withHuffman(j);
      expect(Buffer.from(g).equals(Buffer.from(r)), 'i=' + i).toBe(true);
      expect(g === j).toBe(r === j);
      if (r !== j) added++;
    }
    console.log('表を足した ' + added);
    expect(added).toBeGreaterThan(N / 10);
  });
});

describe('PCM の音 (avi_pcm)・前の 2 つの音 (pcm_downmix)', () => {
  test('乱した音のチャンク', () => {
    for (let i = 0; i < N; i++) {
      const st = { type: 'auds', handler: '', compression: '', scale: 1, rate: 1, formatTag: pick([1, 1, 1, 0x11, 2]), bits: pick([8, 16, 16, 4, 24]), channels: 1 + rnd(6), blockAlign: pick([0, 256, 512, 36 + rnd(100)]), samplesPerBlock: rnd(2) ? undefined : 1 + rnd(1000) };
      const all = new Uint8Array(bytesOf(rnd(5) === 0 ? rnd(5000) : rnd(300)));
      const d = rnd(4) === 0 ? all.subarray(1 + rnd(3)) : all;   // 頭がずれた見え方 (byteOffset が奇数)
      const r = runS(() => Ref.audioToS16(st, d)), g = runS(() => (New as any)._audioToS16(st, d));
      expect(g, 'i=' + i).toStrictEqual(r);
      const ch = 3 + rnd(6);
      const s = new Int16Array(rnd(500)).map(() => rnd(65536) - 32768);
      const v = rnd(3) === 0 ? s.subarray(1) : s;
      expect(Array.from((New as any)._downmix(v, ch) as Int16Array), 'dm ' + i).toEqual(Array.from(Ref.downmix(v, ch)));
    }
  });
});

const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
function box(type: string | number[], body: number[]): number[] {
  const t = typeof type === 'string' ? cc(type) : type;
  const r = rnd(12);
  if (r === 0) return [...be32(1), ...t, ...be32(rnd(3) === 0 ? 0x80000000 + rnd(1000) : 0), ...be32(16 + body.length), ...body];   // 64 ビットの大きさ
  if (r === 1) return [...be32(rnd(2) ? 0 : rnd(8)), ...t, ...body];   // 0 (終わりまで) か小さすぎる
  if (r === 2) return [...be32(rnd(2 ** 32)), ...t, ...body];
  return [...be32(8 + body.length), ...t, ...body];
}
function stsd(): number[] {
  const a: number[] = [];
  for (let k = rnd(3); k > 0; k--) a.push(...bytesOf(rnd(30)), ...cc('stsd'), ...bytesOf(8), ...bytesOf(4), ...(rnd(2) ? cc(pick(['s263', 'samr', 'avc1', 'mp4a', 'ac-3', 'jpeg'])) : bytesOf(4)));
  return [...a, ...bytesOf(rnd(30))];
}
function mp4(): Uint8Array {
  const a: number[] = [];
  for (let k = 1 + rnd(5); k > 0; k--) {
    const r = rnd(5);
    if (r === 0) a.push(...box('ftyp', [...cc(pick(['3gp4', 'isom', 'mp42'])), ...bytesOf(rnd(12))]));
    else if (r === 1) a.push(...box('moov', stsd()));
    else if (r === 2) a.push(...box(pick(['mdat', 'free', 'skip', 'wide']), bytesOf(rnd(200))));
    else a.push(...box(bytesOf(4), bytesOf(rnd(50))));
  }
  return new Uint8Array(a.slice(0, rnd(8) === 0 ? rnd(a.length + 1) : a.length));
}
describe('MP4 の箱 (mp4_box・mp4_stsd)', () => {
  test(`乱した MP4 ${N} 個`, async () => {
    let found = 0;
    for (let i = 0; i < N; i++) {
      const blob = new Blob([mp4() as BlobPart]);
      const r = await run(() => Ref.mp4SampleCodes(blob)), g = await run(() => New.mp4SampleCodes(blob));
      expect(g, 'i=' + i).toStrictEqual(r);
      if ('ok' in r && r.ok && (r.ok as { codes: string[] }).codes.length) found++;
    }
    console.log('方式の名前が読めた ' + found);
    expect(found).toBeGreaterThan(N / 20);
  });
});

// 手元の見本 (KERNELS_VIDEO=フォルダー;フォルダー。.avi・.mp4・.mov・.3gp を探す)
describe.skipIf(!process.env.KERNELS_VIDEO)('手元の見本 (KERNELS_VIDEO)', () => {
  test('AVI の見出し・チャンク・コマのハフマン表・音、MP4 の方式の名前', async () => {
    const fs = await import('node:fs'), path = await import('node:path');
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(avi|mp4|mov|3gp)$/i.test(e.name)) files.push(p); } };
    for (const d of process.env.KERNELS_VIDEO!.split(';')) walk(d);
    let avis = 0, frames = 0, audio = 0, mp4s = 0;
    for (const f of files) {
      const blob = new Blob([fs.readFileSync(f)]);
      expect(await run(() => New.mp4SampleCodes(blob)), f).toStrictEqual(await run(() => Ref.mp4SampleCodes(blob)));
      if (!/\.avi$/i.test(f)) { mp4s++; continue; }
      const r = await run(() => Ref.parseAvi(blob));
      expect(await run(() => New.parseAvi(blob)), f).toStrictEqual(r);
      if (!('ok' in r)) continue;
      avis++;
      const info = r.ok as Awaited<ReturnType<typeof New.parseAvi>>;
      for (let n = 0; n < info.streams.length; n++) {
        const rc = await Ref.aviChunks(blob, info, n);
        expect(await New.aviChunks(blob, info, n), f + ' ' + n).toStrictEqual(rc);
        const st = info.streams[n];
        for (const c of rc.slice(0, 200)) {
          const d = new Uint8Array(await blob.slice(c.off, c.off + c.size).arrayBuffer());
          if (st.type === 'vids') { expect(Buffer.from(New.withHuffman(d)).equals(Buffer.from(Ref.withHuffman(d)))).toBe(true); frames++; }
          else { expect(runS(() => (New as any)._audioToS16(st, d))).toStrictEqual(runS(() => Ref.audioToS16(st, d))); audio++; }
        }
      }
    }
    console.log('見本 ' + files.length + ' 個 (AVI ' + avis + '・コマ ' + frames + '・音のチャンク ' + audio + '、MP4 など ' + mp4s + ')');
  });
});
