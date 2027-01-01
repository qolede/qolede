/*
 * XGRIDS の LCC (.lcc + index.bin・data.bin・shcoef.bin・environment.bin) と LCC2 (.lcc2 + SOG・SPZ の塊) を読む。
 * 仕様の手がかりは XGRIDS の LCC Whitepaper と splat-transform の read-lcc.ts・read-lcc2.ts。1 点の復号は部品 (rust/kernels の gs/lcc.rs)。
 * どちらも段階 (LOD) つきで、0 が一番細かい。予算に収まる一番細かい段階を開き、背景はどの段階にも足す。
 */
import { openKernels, type KernelsExports } from '../../../common/wasm/kernels';
import { FormatError, UserError } from '../../../common/errors';
import { GS_LCC_BATCH as BATCH, GS_LCC2_NODES as NODES, GS_LOD_BUDGET as LOD_BUDGET, GS_LOD_META_BYTES as META_BYTES, GS_MAX_SPLATS as MAX_SPLATS } from '../../../common/limits';

export interface LccDeps {
  sib: (name: string) => Blob | null;                        // 目録と同じフォルダのファイル
  chunk: (blob: Blob, spz: boolean, k: KernelsExports) => Promise<void>;   // LCC2 の塊 (SOG・SPZ) を部品の実体 k の出力に読む
  alive: () => boolean;
  progress: (f: number, s: string) => void;
  want: number | null;                                       // 利用者が選んだ段階
}
export interface LccResult { k: KernelsExports; total: number; lods: Array<{ i: number; n: number }>; lodAt: number; env: number }

const Z_UP = [1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0];   // Z が上 → Y が下 (gs_transform の 12 個)

function json(text: string): Record<string, unknown> {
  const parse = (t: string) => JSON.parse(t) as unknown;
  let m: unknown;
  try { m = parse(text); } catch {
    try { m = parse(text.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, str: string | undefined) => str ?? '')); } catch { throw new FormatError('LCC の目録を JSON として読めません'); }   // 末尾の余分な「,」を許す
  }
  if (!m || typeof m !== 'object') throw new FormatError('LCC の目録の内容が正しくありません');
  return m as Record<string, unknown>;
}

function need(deps: LccDeps, name: string): Blob {
  const b = deps.sib(name);
  if (!b) throw new FormatError('同じフォルダに ' + name + ' がありません (LCC は、成果品のフォルダ・ZIP から開いてください)');
  return b;
}
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const stop = (deps: LccDeps) => { if (!deps.alive()) throw new UserError('中止しました'); };
const pickLevel = (lods: Array<{ i: number; n: number }>, want: number | null) => lods.find(x => x.i === want) ?? lods.find(x => x.n <= LOD_BUDGET) ?? lods[lods.length - 1];

/* 部品のメモリーに置いて 1 度だけ使う */
function withBytes(k: KernelsExports, parts: Uint8Array[], run: (p: number, len: number) => void): void {
  const len = parts.reduce((a, b) => a + b.length, 0);
  const p = k.alloc8(Math.max(1, len)) >>> 0;
  let at = p;
  for (const b of parts) { new Uint8Array(k.memory.buffer, at, b.length).set(b); at += b.length; }
  try { run(p, len); } finally { k.free8(p, Math.max(1, len)); }
}

export async function readLcc(file: Blob, deps: LccDeps): Promise<LccResult> {
  if (file.size > META_BYTES) throw new FormatError('.lcc が大きすぎます');
  const meta = json(await file.text()) as { attributes?: Array<{ name?: string; min?: number[]; max?: number[] }>; totalLevel?: number; splats?: number[]; fileType?: string };
  const attr = (name: string) => (Array.isArray(meta.attributes) ? meta.attributes : []).find(a => a?.name === name);
  const levels = Number(meta.totalLevel), splats = meta.splats;
  const sc = attr('scale'), shc = attr('shcoef');
  if (!Number.isInteger(levels) || levels < 1 || levels > 32 || !Array.isArray(splats) || sc?.min?.length !== 3 || sc.max?.length !== 3) throw new FormatError('.lcc の内容が正しくありません');
  const hasSh = meta.fileType === 'Portable' ? false : meta.fileType === 'Quality' ? true : !!shc;
  const range = (scale: typeof sc, sh: typeof shc) => [...scale!.min!, ...scale!.max!, ...(sh?.min ?? [0, 0, 0]), ...(sh?.max ?? [0, 0, 0])].map(Number);

  // index.bin: 組 (四分木の升目) ごとに x y (i16) と、段階ごとの 点の数 (i32)・data.bin の位置 (i64)・バイト数 (i32)
  const index = need(deps, 'index.bin');
  if (index.size > META_BYTES) throw new FormatError('index.bin が大きすぎます');
  const ib = await index.arrayBuffer(), iv = new DataView(ib), rec = 4 + levels * 16;
  if (ib.byteLength % rec !== 0) throw new FormatError('index.bin の大きさが段階の数と合いません');
  const units = Array.from({ length: ib.byteLength / rec }, (_, u) => Array.from({ length: levels }, (_, l) => {
    const at = u * rec + 4 + l * 16;
    return { n: iv.getInt32(at, true), off: Number(iv.getBigInt64(at + 4, true)) };
  }));
  const data = need(deps, 'data.bin'), sh = hasSh ? need(deps, 'shcoef.bin') : null;
  for (const unit of units) for (const { n, off } of unit) {
    if (n < 0 || off < 0 || (n > 0 && (off + n * 32 > data.size || (sh && off * 2 + n * 64 > sh.size)))) throw new FormatError('index.bin の位置が data.bin・shcoef.bin の外を指しています');
  }
  const lods = Array.from({ length: levels }, (_, i) => ({ i, n: units.reduce((a, u) => a + u[i].n, 0) })).filter(x => x.n > 0);
  if (!lods.length) throw new FormatError('.lcc にガウスがありません');
  const pick = pickLevel(lods, deps.want);

  const envBlob = deps.sib('environment.bin'), envStride = hasSh ? 96 : 32;
  const env = envBlob && envBlob.size % envStride === 0 && envBlob.size / envStride <= MAX_SPLATS ? envBlob.size / envStride : 0;
  const total = pick.n + env, step = Math.max(1, Math.ceil(total / MAX_SPLATS));
  const k = openKernels();
  const build = (rb: Uint8Array[], stride: number, sb: Uint8Array[] | null, shStride: number, n: number, r: number[], first: number) => {
    const rp = k.alloc8(48) >>> 0;
    new Float32Array(k.memory.buffer, rp, 12).set(r);
    withBytes(k, rb, (p, len) => {
      const run = (q: number, qlen: number) => { if (k.gs_lcc_build(p, len, stride, q, qlen, shStride, n, rp, first, step) !== 0) throw new FormatError('LCC の記録の長さが足りません'); };
      if (sb) withBytes(k, sb, run); else run(0, 0);
    });
    k.free8(rp, 48);
    k.gs_accum_push();
  };
  k.gs_accum_begin();
  try {
    // 大きい升目は分けて読む (1 つの升目が段階の全部でも、部品の記憶が足りなくならないように)
    const todo = units.flatMap(u => { const x = u[pick.i]; return Array.from({ length: Math.ceil(x.n / BATCH) }, (_, j) => ({ off: x.off + j * BATCH * 32, n: Math.min(BATCH, x.n - j * BATCH) })); });
    let done = 0;
    for (let i = 0; i < todo.length;) {
      stop(deps);
      const rb: Uint8Array[] = [], sb: Uint8Array[] = [];
      let n = 0;
      while (i < todo.length && n < BATCH) {
        const off = todo[i].off;
        let len = 0;
        // ファイルの中で続いている分は 1 回で読む
        for (; i < todo.length && n < BATCH && todo[i].off === off + len; i++) { len += todo[i].n * 32; n += todo[i].n; }
        rb.push(await bytes(data.slice(off, off + len)));
        if (sh) sb.push(await bytes(sh.slice(off * 2, off * 2 + len * 2)));
      }
      build(rb, 32, sh ? sb : null, 64, n, range(sc, shc), done);
      done += n;
      deps.progress(done / total, '段階 ' + pick.i + ' の ' + done.toLocaleString('ja-JP') + ' / ' + pick.n.toLocaleString('ja-JP') + ' 個');
    }
    if (env) {   // 背景 (空など)。係数は記録の 32 バイト目から
      const b = await bytes(envBlob!);
      build([b], envStride, hasSh ? [b.subarray(32)] : null, envStride, env, range(attr('envscale') ?? sc, attr('envshcoef') ?? shc), done);
    }
  } catch (e) { k.gs_accum_end(); k.gs_free(); throw e; }
  k.gs_accum_end();
  return { k, total, lods, lodAt: pick.i, env };
}

type Node2 = { data?: { '3dgs'?: { name?: number; count?: number }; env?: { name?: number } }; child?: Node2[] | Record<string, Node2> };

export async function readLcc2(file: Blob, deps: LccDeps): Promise<LccResult> {
  if (file.size > META_BYTES) throw new FormatError('.lcc2 が大きすぎます');
  const meta = json(await file.text()) as { total_splats?: number; lod_3dgs_info?: number[]; lod_level?: number; lodSplats?: number[]; totalLevels?: number; splatType?: string; root?: Node2 & { splatFiles?: string[]; files?: string[] } };
  const old = meta.total_splats !== undefined && meta.lod_3dgs_info !== undefined && meta.lod_level !== undefined;   // 古い書き方
  const levels = Number(old ? meta.lod_level : meta.totalLevels);
  const names = old ? meta.root?.files?.map(f => f.replace(/^\//, '').replace(/(\.sog)?$/, '.sog')) : meta.root?.splatFiles;
  const type = meta.splatType ?? '.sog';
  if (!Number.isInteger(levels) || levels < 1 || levels > 32 || !Array.isArray(names) || !names.every(f => typeof f === 'string') || (type !== '.sog' && type !== '.spz')) throw new FormatError('.lcc2 の内容が正しくありません');
  const envAt = meta.root?.data?.env?.name;

  // 木をたどる。根の子が一番粗い段階 (levels − 1)。塊のファイルは同じ段階の節で分け合うことがある
  const per = Array.from({ length: levels }, () => new Map<number, number>());
  const todo: Array<{ node: Node2; depth: number }> = [{ node: meta.root!, depth: 0 }];
  for (let seen = 0; todo.length; seen++) {
    if (seen > NODES) throw new FormatError('.lcc2 の木が大きすぎます');
    const { node, depth } = todo.pop()!;
    const d = depth ? node?.data?.['3dgs'] : undefined, level = levels - depth;
    if (d && d.name !== envAt && level >= 0) {
      if (!Number.isInteger(d.name) || !names[d.name!]) throw new FormatError('.lcc2 の塊の番号が正しくありません');
      per[level].set(d.name!, (per[level].get(d.name!) ?? 0) + (Number(d.count) || 0));
    }
    for (const c of Object.values(node?.child ?? {})) todo.push({ node: c, depth: depth + 1 });
  }
  const listed = old ? [...meta.lod_3dgs_info!].reverse() : meta.lodSplats;
  const lods = per.map((m, i) => ({ i, n: Number(listed?.[i]) || [...m.values()].reduce((a, b) => a + b, 0), files: m.size })).filter(x => x.files > 0);
  if (!lods.length) throw new FormatError('.lcc2 にガウスの塊がありません');
  const pick = pickLevel(lods, deps.want);

  const find = (name: string) => { const p = name.replaceAll('\\', '/'); return deps.sib(p) ?? deps.sib(p.slice(p.lastIndexOf('/') + 1)); };
  const files = [...per[pick.i].keys()].sort((a, b) => a - b).map(i => names[i]);
  const envName = envAt !== undefined && names[envAt] && find(names[envAt]) ? names[envAt] : null;
  if (envName) files.push(envName);
  const k = openKernels();
  // 段階が上限より大きければ間引く (塊ごとの端数は files.length 個まで)
  const step = Math.max(1, Math.ceil(pick.n / Math.max(1, MAX_SPLATS - files.length)));
  let total = 0, env = 0, kept = 0;
  k.gs_accum_begin();
  try {
    for (let i = 0; i < files.length; i++) {
      stop(deps);
      deps.progress(i / files.length, '段階 ' + pick.i + ' の ' + (i + 1) + ' / ' + files.length + ' 個目の塊を読んでいます');
      const b = find(files[i]);
      if (!b) throw new FormatError('同じフォルダに ' + files[i] + ' がありません');
      await deps.chunk(b, type === '.spz', k);
      total += k.gs_count();
      const n = k.gs_thin(step);
      kept += n;
      if (envName && i === files.length - 1) env = n;
      if (kept > MAX_SPLATS) throw new FormatError('この段階はガウスが多すぎます (' + MAX_SPLATS.toLocaleString('ja-JP') + ' 個まで)');
      const p = k.alloc8(48) >>> 0;
      new Float32Array(k.memory.buffer, p, 12).set(Z_UP);
      k.gs_transform(p);
      k.free8(p, 48);
      k.gs_accum_push();
    }
  } catch (e) { k.gs_accum_end(); k.gs_free(); throw e; }
  k.gs_accum_end();
  return { k, total, lods: lods.map(({ i, n }) => ({ i, n })), lodAt: pick.i, env };
}
