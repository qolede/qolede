// 【追加 0.852】CAD の解析の Worker (src/cad-engine/worker.ts) を、本体の使い回し (CadWorkerPool) のとおり 1 本で何件も続けて読む。
// 仕事の番号をそのまま返すこと、同じファイルを何度読んでも同じ結果になること (前のファイルの状態が漏れない)、
// inflate の WASM を 2 回目以降も使えること、失敗の後も次のファイルを読めることを確かめる。
import fs from 'node:fs';
import vm from 'node:vm';
import { beforeAll, describe, expect, test } from 'vitest';
import { ParseWarn } from '../../src/cad-engine/index';
import { packText } from '../../src/app/formats/cad/cad-worker-pool';

type Reply = { job: number; success: boolean; doc?: any; warn?: { count: number }; error?: string };
const replies: Reply[] = [];
let onmsg: (e: { data: unknown }) => Promise<void>;
beforeAll(async () => {
  const g = globalThis as any;
  g.self = globalThis;
  g.postMessage = (m: Reply) => { replies.push(m); };
  // 【追加 0.1016】Worker は同梱の接続部を blob: から importScripts で読む (runBundledScript。【変更 0.1481】CAD の Worker は使わなくなった)。Node には無いので、
  // 作った blob: の本文を覚えておき、importScripts で vm に渡す
  const texts = new Map<string, string>();
  const OrigBlob = g.Blob;
  g.Blob = class extends OrigBlob { qdText: string; constructor(p: string[], o?: object) { super(p, o); this.qdText = p.join(''); } };
  let n = 0;
  g.URL.createObjectURL = (b: { qdText: string }) => { const u = 'blob:test/' + (++n); texts.set(u, b.qdText); return u; };
  g.URL.revokeObjectURL = (u: string) => { texts.delete(u); };
  g.importScripts = (u: string) => { vm.runInThisContext(texts.get(u)!); };
  await import('../../src/cad-engine/worker');
  onmsg = g.onmessage;
});
const buf = (p: string) => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
let seq = 0;
async function run(path: string, ext: string, extra: Record<string, unknown> = {}) {
  const job = ++seq;
  await onmsg({ data: { job, buffer: buf(path), fileName: path.split('/').pop(), ext, ...extra } });
  const r = replies[replies.length - 1];
  expect(r.job).toBe(job);
  return r;
}
const shape = (r: Reply) => JSON.stringify([r.success, (r.doc?._entities || []).length, Object.keys(r.doc?._layers || {}).sort(), r.warn]);

describe('CAD の解析の Worker を 1 本で続けて使う', () => {
  test('SFC・DXF・SFC と続けて読んでも、同じファイルは同じ結果になる', async () => {
    const a = await run('tests/fixtures/min.sfc', 'sfc');
    const b = await run('tests/fixtures/min.dxf', 'dxf');
    const c = await run('tests/fixtures/min.sfc', 'sfc');
    expect(a.success && b.success && c.success).toBe(true);
    expect(shape(c)).toBe(shape(a));
    expect((a.doc._entities || []).length).toBeGreaterThan(0);
  });

  test('読み飛ばしの数は前のファイルから持ち越さない', async () => {
    ParseWarn.skip('前のファイル', new Error('x'));   // 前の仕事で数えた分が残っていたとする
    const r = await run('tests/fixtures/min.sfc', 'sfc');
    expect(r.warn!.count).toBe(0);
  });

  test('DWF を 2 回 (inflate の WASM 付き) 読んでも同じ結果になる', async () => {
    const pack = packText(fs.readFileSync('src/vendor/packs/qd-inflate-pack.b64', 'utf8'));
    const a = await run('tests/fixtures/dwf/pack.dwf', 'dwf', { inflatePack: pack });
    const b = await run('tests/fixtures/dwf/pack.dwf', 'dwf', { inflatePack: pack });
    expect(a.success).toBe(true);
    expect(shape(b)).toBe(shape(a));
  });

  test('読めないファイルの後も、次のファイルを読める', async () => {
    const bad = await run('tests/fixtures/min.sfc', 'xyz');
    expect(bad.success).toBe(false);
    expect((bad as Reply & { kind?: string }).kind).toBe('user');   // 0.846 の種類も、仕事の番号と一緒に返る
    const ok = await run('tests/fixtures/min.sfc', 'sfc');
    expect(ok.success).toBe(true);
  });
});
