// @vitest-environment happy-dom
// 【追加 0.9825】MS Project の計画 (.mpp) の読み取りを mppwriter (MIT) から自前の rust/kernels/src/mpp.rs に書き直した。
// 【変更 0.12321】0.9824 までの読み方 (mppwriter の readProject と extras.ts) との突き合わせはやめた。消した作業・手動の作業・期間の読み方を
// MPXJ に合わせて直し、前の読み方と違うのが正しいため。見本の流れを壊したもの (バイトの書き換え・切り詰め・入れ替え・抜き) で部品が止まらないことと、
// mppwriter で見本を雛形に書いた乱数の計画を書いたとおりに読むことを見る。見本は QD_MPP_SAMPLES (MPXJ の試験データの .mpp など。リポジトリには
// 入れない)。回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { PRJ, Storage, readCfb as mwReadCfb, readProject, writeCfb, writeProject } from 'mppwriter';
import type { Project } from 'mppwriter';
import { readCfb } from '../../src/office-core/common/cfb';
import { fromMpp } from '../../src/office-core/mpp/model';
import { readMpp } from '../../src/office-core/mpp/mpp-read';
import { OfficeError } from '../../src/office-core/common/prelude';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9825;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
/** 読めれば計画、読めないと断れば null。ほかの誤り (部品が止まったなど) は投げる */
function read(b: Uint8Array, what: string) {
  try { const { project, extras } = readMpp(readCfb(b.slice().buffer)); fromMpp(project, extras); return project; }
  catch (e) { if (!(e instanceof OfficeError)) throw new Error(what + ': ' + e, { cause: e }); return null; }
}

const dir = process.env.QD_MPP_SAMPLES;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.mpp$/i.test(f)).sort().map(f => path.join(dir, f)) : [];
const DIRS = ['   114', '   112', '   19'];   // 2010 以降・2007・2000〜2003
const withDir = (dirs: string[]) => files.map(f => new Uint8Array(fs.readFileSync(f))).filter(b => { try { const c = mwReadCfb(b); return dirs.some(d => !!c.get(d + '/Props')); } catch { return false; } });

/** mppwriter が雛形に使える見本か (合言葉つきや、名前を別の鍵に入れた見本では、書いた名前が mppwriter 自身でも MPXJ でも空になる) */
const usable = (b: Uint8Array) => {
  const at = new Date(Date.UTC(2026, 3, 1, 8));
  const probe: Project = { title: '', start: at, relations: [], resources: [], assignments: [],
    tasks: [{ uid: 1, name: '試し', start: at, finish: at, durationDays: 1, outlineLevel: 1 }] };
  try { return readProject(writeProject(b, probe)).tasks.some(t => t.name === '試し'); } catch { return false; }
};

describe.skipIf(!files.length)('MS Project の .mpp を Rust で読む', () => {
  test('見本の流れを壊したもの', () => {
    const samples = withDir(DIRS).map(b => mwReadCfb(b));
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const src = samples[rnd(samples.length)];
      const paths = src.paths().filter(p => DIRS.some(d => p.startsWith(d + '/')) || /^Props\d+$/.test(p));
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
      if (read(writeCfb(root), '壊したもの ' + i)) ok++;
    }
    console.log("壊したもの " + N + " 個、読めた " + ok);
    expect(ok).toBeGreaterThan(N / 10);
  }, 600000);

  test('mppwriter で見本を雛形に書いた乱数の計画', () => {
    const templates = withDir([PRJ]).filter(usable);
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
      const r = read(b, '乱数の計画 ' + i);
      expect(r, String(i)).not.toBeNull();
      expect(r!.tasks.map(t => [t.uid, t.name, t.percentComplete, t.start?.getTime()])).toEqual(tasks.map(t => [t.uid, t.name, t.percentComplete, t.start.getTime()]));
      // 雛形のリソースが残ることがある (書き手の都合)。書いた分が先に並ぶ
      expect(r!.resources.slice(0, resources.length).map(x => x.name)).toEqual(resources.map(x => x.name));
      ok++;
    }
    console.log("乱数の計画で読めた " + ok);
    expect(ok).toBeGreaterThan(0);
  }, 600000);
});
