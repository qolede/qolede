// @vitest-environment happy-dom
// 【追加 0.9086】MS Project の計画 (.mpp) の読み取りを mppwriter (MIT) から自前の rust/kernels/src/mpp.rs に書き直した。
// 0.9085 までの読み方 (mppwriter の readProject と、tests/unit/ref/mpp-extras-ts.ts に凍結した extras.ts) と、表とガントチャートに出す形
// (fromMpp の PDoc) が同じになるかを比べる。見本は QD_MPP_SAMPLES (MPXJ の試験データの .mpp など。リポジトリには入れない)。
// 見本の流れを壊したもの (バイトの書き換え・切り詰め・入れ替え・抜き) と、mppwriter で見本を雛形に書いた乱数の計画も比べる。
// 前の読み方が読めたものは同じに読めること、前の読み方が読めなかったものは OfficeError で断るか読めること。回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { PRJ, Storage, readCfb as mwReadCfb, readProject, writeCfb, writeProject } from 'mppwriter';
import type { Project } from 'mppwriter';
import { readCfb } from '../../src/office-core/cfb';
import { fromMpp, type PDoc } from '../../src/office-core/mpp/model';
import { readMpp } from '../../src/office-core/mpp/mpp-read';
import { OfficeError } from '../../src/office-core/prelude';
import { readTaskExtras } from './ref/mpp-extras-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9086;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const view = (d: PDoc) => JSON.stringify(d);
const refDoc = (b: Uint8Array) => view(fromMpp(readProject(b) as never, readTaskExtras(b)));
const newDoc = (b: Uint8Array) => view(fromMpp(...(({ project, extras }) => [project, extras] as const)(readMpp(readCfb(b.slice().buffer)))));

/** 前の読み方が読めたら同じ、読めなければ新しい方は OfficeError か読める。戻り値は前の読み方が読めたか */
function same(b: Uint8Array, what: string): boolean {
  let ref: string | null = null;
  try { ref = refDoc(b); } catch { /* 前の読み方は読めない */ }
  let got: string | null = null;
  try { got = newDoc(b); } catch (e) { if (!(e instanceof OfficeError)) throw new Error(what + ': ' + e, { cause: e }); }
  if (ref !== null) expect(got, what).toBe(ref);
  return ref !== null;
}

const dir = process.env.QD_MPP_SAMPLES;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.mpp$/i.test(f)).sort().map(f => path.join(dir, f)) : [];
const mpp14 = () => files.map(f => new Uint8Array(fs.readFileSync(f))).filter(b => { try { return !!mwReadCfb(b).get(PRJ + '/Props'); } catch { return false; } });

describe.skipIf(!files.length)('MS Project の .mpp を Rust で読む版が前の読み方と同じ', () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.UTC(2026, 11, 19)); });   // 始まりの無い計画は「今」になるので揃える
  afterAll(() => { vi.useRealTimers(); });

  test('見本', () => {
    let ok = 0;
    for (const f of files) if (same(new Uint8Array(fs.readFileSync(f)), path.basename(f))) ok++;
    console.log("見本 " + files.length + " 個、前の読み方で読めた " + ok);
    expect(ok).toBeGreaterThan(0);
  }, 600000);

  test('見本の流れを壊したもの', () => {
    const samples = mpp14().map(b => mwReadCfb(b));
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const src = samples[rnd(samples.length)];
      const paths = src.paths().filter(p => p.startsWith(PRJ + '/'));
      const root = new Storage();
      for (const p of paths) {
        let d: Uint8Array | null = src.get(p)!.slice();
        if (!rnd(4)) {
          switch (rnd(6)) {
            case 0: for (let k = 1 + rnd(8); k > 0 && d.length; k--) d[rnd(d.length)] = rnd(256); break;
            case 1: d = d.subarray(0, rnd(d.length + 1)); break;
            case 2: d = null; break;
            case 3: d = src.get(paths[rnd(paths.length)])!.slice(); break;
            case 4: if (d.length >= 16) new DataView(d.buffer).setUint32(4 * rnd(4), [0, 1, rnd(1000), 0xFFFFFFFF][rnd(4)], true); break;
            default: for (let k = 0; k < 4 && d.length >= 4; k++) { const o = rnd(d.length - 3); new DataView(d.buffer).setUint32(o, rnd(3) ? rnd(70000) : rnd(0x100000000), true); }
          }
        }
        if (d) root.set(p, d);
      }
      if (same(writeCfb(root), '壊したもの ' + i)) ok++;
    }
    console.log("壊したもの " + N + " 個、前の読み方で読めた " + ok);
    expect(ok).toBeGreaterThan(N / 10);
  }, 600000);

  test('mppwriter で見本を雛形に書いた乱数の計画', () => {
    const templates = mpp14().filter(b => { try { readProject(b); return true; } catch { return false; } });
    const day = (d: number) => new Date(Date.UTC(2026, 3, 1 + d, 8));
    vi.spyOn(console, 'warn').mockImplementation(() => {});   // 書き手の「休みの日に始まる」の知らせ
    let ok = 0;
    for (let i = 0; i < Math.max(20, N / 50); i++) {
      const n = 1 + rnd(30);
      const tasks: Project['tasks'] = [];
      for (let t = 1; t <= n; t++) {
        const s = rnd(60), len = rnd(10);
        tasks.push({ uid: t, name: ['準備工', 'Task ' + t, '土工 ' + t, ''][rnd(4)] || 'x', start: day(s), finish: day(s + len), durationDays: len, outlineLevel: 1,
          durationUnits: ['m', 'h', 'd', 'w', 'mo'][rnd(5)], estimated: !rnd(3), percentComplete: rnd(101), manual: !rnd(4) });
      }
      const resources = Array.from({ length: rnd(4) }, (_, r) => ({ uid: r + 1, name: '作業員' + r, initials: 'S' + r, maxUnits: 1 + rnd(3) }));
      const p: Project = {
        title: rnd(2) ? '道路改良工事 ' + i : '', start: day(0), tasks,
        relations: Array.from({ length: rnd(n) }, () => { const a = 1 + rnd(n), b = 1 + rnd(n); return { predUid: Math.min(a, b), succUid: Math.max(a, b), type: (['FS', 'SS', 'FF', 'SF'] as const)[rnd(4)], lagDays: rnd(5) - 2 }; }).filter(r => r.predUid !== r.succUid),
        resources,
        assignments: resources.length ? Array.from({ length: rnd(n) }, () => ({ taskUid: 1 + rnd(n), resourceUid: 1 + rnd(resources.length), units: (1 + rnd(4)) / 2 })) : [],
      };
      let b: Uint8Array;
      try { b = writeProject(templates[rnd(templates.length)], p); } catch { continue; }   // 書き手が受けない計画 (重なった割り当てなど)
      if (same(b, '乱数の計画 ' + i)) ok++;
    }
    console.log("乱数の計画で前の読み方が読めた " + ok);
    expect(ok).toBeGreaterThan(0);
  }, 600000);
});
