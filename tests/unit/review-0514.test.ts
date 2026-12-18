// @vitest-environment happy-dom
// 【追加 0.515】コードレビュー (code-review-qolede-0514.md) の検討で決めたことの単体試験。判断の記録は reports/コードレビュー_0514_対応案.md
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';
import { OoxmlLib } from '../../src/app/formats/office/ooxml-lib';
import { LINK_GUARD } from '../../src/common/lib-patches.mjs';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9472】部品は Brotli (gzip も広げる)

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
const appSources = walk('src').filter(f => /\.(ts|js)$/.test(f));

// ooxml の埋め込みを開く ([見出しの長さ][見出し JSON][部品の本文]。OoxmlLib.unpack と同じ)
function packParts(): Record<string, string> {
  const u = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/packs/qd-ooxml-pack.b64', 'utf8'), 'base64'));
  const hl = u.readUInt32LE(0);
  const head = JSON.parse(u.subarray(4, 4 + hl).toString()) as Record<string, { t: string; o: number; n: number }>;
  const out: Record<string, string> = {};
  for (const [name, e] of Object.entries(head)) if (e.t === 'js') out[name] = u.subarray(4 + hl + e.o, 4 + hl + e.o + e.n).toString();
  return out;
}

describe('N1: PCD の展開後の大きさ', () => {
  const pcd = (us: number, sizes = '4 4 4') => {
    const head = new TextEncoder().encode('FIELDS x y z\nSIZE ' + sizes + '\nTYPE F F F\nCOUNT 1 1 1\nPOINTS 10\nDATA binary_compressed\n');
    const body = new Uint8Array(8 + 3);
    new DataView(body.buffer).setUint32(0, 3, true);
    new DataView(body.buffer).setUint32(4, us, true);
    const all = new Uint8Array(head.length + body.length);
    all.set(head); all.set(body, head.length);
    return new File([all], 'a.pcd');
  };
  test('上限を超える値は断る', async () => {
    await expect(PointRead.read(pcd(0xFFFFFFFF))).rejects.toThrow('大きすぎます');
  });
  test('上限の内でも、LZF でありえない倍率は断る', () => {
    expect(() => PointRead.lzf(new Uint8Array(3), 900_000_000)).toThrow('壊れています');
    expect(() => PointRead.lzf(new Uint8Array(3), 265)).toThrow('壊れています');
  });
  test('よく縮んだ形 (5 バイトで 265 バイト) は通る', () => {
    const out = PointRead.lzf(new Uint8Array([0, 65, 0xE0, 255, 0]), 265);
    expect(out.length).toBe(265);
    expect(out.every(v => v === 65)).toBe(true);
  });
  test('SIZE が 0 の PCD は固まらずに断る', async () => {
    await expect(PointRead.read(pcd(3, '0 0 0'))).rejects.toThrow('SIZE');
  });
});

// 【変更 0.910】見本はリポジトリに入れない。手元で作ってあるときだけ試す
describe.skipIf(!fs.existsSync('tests/fixtures/points/copc7.laz'))('N2: COPC の節の大きさ', () => {
  test('点数 × レコード長が上限を超える節は断る', async () => {
    const u = new Uint8Array(fs.readFileSync('tests/fixtures/points/copc7.laz'));
    const dv = new DataView(u.buffer);
    dv.setUint16(105, 65535, true);                                   // レコード長
    const root = Number(dv.getBigUint64(375 + 54 + 40, true));        // copc の VLR の中の、階層の位置
    let patched = false;
    for (let i = root; i + 32 <= u.length && !patched; i += 32) if (dv.getInt32(i + 28, true) > 0) { dv.setInt32(i + 28, 20000, true); patched = true; }
    expect(patched).toBe(true);
    await expect(PointRead.read(new File([u], 'a.laz'))).rejects.toThrow('大きすぎます');
  });
});

describe('M2: 文字からコードを作る所', () => {
  test('src (同梱の部品を除く) には無く、接続部は同梱の定数を importScripts で読む', () => {   // 【変更 0.566】0.565 までは CAD の Worker の中。【変更 0.1016】eval をやめた
    const hits = appSources.filter(f => /new Function\(|\beval\)?\(/.test(fs.readFileSync(f, 'utf8')));
    expect(hits.map(f => f.replaceAll('\\', '/'))).toEqual([]);
    // 【変更 0.1481】CAD の Worker は ezjww の接続部を読まなくなった (JWC は TypeScript の読み取り)。STEP の Worker が同じ形で読む
    const src = fs.readFileSync('src/occt/worker.ts', 'utf8');
    expect(src).toContain('runBundledScript(bundled(occtScriptSource(');
    expect(fs.readFileSync('src/cad-engine/worker.ts', 'utf8')).not.toMatch(/runBundledScript\(|\?raw'/);
  });
  test('laz-perf の接続部も、埋め込みの ooxml の部品も Function・eval を使わない', () => {
    expect(decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/lazperf/laz-perf.glue.br.b64.txt', 'utf8').trim(), 'base64')).toString('utf8')).not.toMatch(/new Function\(|\beval\(/);
    for (const [name, s] of Object.entries(packParts())) expect(/new Function\(|\beval\(/.test(s), name).toBe(false);
  });
  test('CSP に object-src none がある', () => {
    expect(fs.readFileSync('src/html/00-head-changelog.html', 'utf8')).toMatch(/http-equiv="Content-Security-Policy" content="[^"]*object-src 'none'/);
  });
});

describe('M1: リンクの制限と N3: 旧形式の読みの設定', () => {
  const parts = packParts();
  test('リンクの制限を入れる所は、ちょうど 1 つの部品にあり、OoxmlLib.guardLinks が置き換える', () => {
    const from = LINK_GUARD.find;   // 【変更 0.828】0.90.0 で形が変わったので台帳から読む
    const hit = Object.entries(parts).filter(([, s]) => s.includes(from));
    expect(hit.length).toBe(1);
    expect(OoxmlLib.guardLinks(hit[0][1])).not.toContain(from);
  });
  test('旧形式の moduleUrl は、部品の中の固定の名前だけから作る', () => {
    for (const ext of ['doc', 'xls', 'ppt']) {
      const s = parts[ext + '.mjs'];
      expect(s).toContain('"@@QD:legacy-' + ext + '-source-module.mjs@@"');
      expect(s.match(/moduleUrl: .*/g)).toEqual(['moduleUrl: t(i, import.meta.url)']);
    }
  });
  test('アプリの側は moduleUrl・wasmUrl を渡さない', () => {
    expect(appSources.filter(f => /\b(moduleUrl|wasmUrl)\b/.test(fs.readFileSync(f, 'utf8')))).toEqual([]);
  });
  test('読む部品の名前は、ファイルの名前や中身によらず決まった 3 つだけ', () => {
    const ole = new Uint8Array([0xD0, 0xCF, 0x11, 0xE0]).buffer;
    expect(OoxmlLib.legacyKind('a.DOC', ole)).toBe('doc');
    expect(OoxmlLib.legacyKind('a.pps', ole)).toBe('ppt');
    expect(OoxmlLib.legacyKind('a.xlt', ole)).toBe('xls');
    expect(OoxmlLib.legacyKind('../../x.mjs', ole)).toBeNull();
    expect(OoxmlLib.legacyKind('a.doc', new ArrayBuffer(4))).toBeNull();
  });
});

describe('L1: サニタイザが無いときの予備', () => {
  test('タグにせず、全部を文字にする', async () => {
    vi.resetModules();
    const { safeSanitize } = await import('../../src/app/base/prelude');
    expect((window as unknown as { EDelivViewer?: { sanitize?: unknown } }).EDelivViewer?.sanitize).toBeUndefined();
    expect(safeSanitize('<img src=x onerror=a>')).toBe('&lt;img src=x onerror=a&gt;');
    expect(safeSanitize(null)).toBe('');
  });
});

describe('L2: sandbox の無い iframe で開くもの', () => {
  test('doc は PDF だけ', () => { expect(FileTypeConfig.doc.exts).toEqual(['pdf']); });
});
