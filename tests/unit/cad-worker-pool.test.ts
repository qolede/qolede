// @vitest-environment happy-dom
// 【追加 0.852】CAD の解析の Worker を使い回す (CadWorkerPool)。偽の Worker で、使い回し・空きの上限・空き時間での停止、
// タイムアウト・取り消し・エラー・解析の失敗では捨てて戻さないこと、前の仕事の返信が次の仕事に混ざらないことを確かめる。
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CadWorkerPool, cancelCadParse, parseCadInWorker } from '../../src/app/formats/cad/cad-worker-pool';
import { FormatError, UserError, errorKind } from '../../src/common/errors';

class FakeWorker {
  static all: FakeWorker[] = [];
  posted: any[] = [];
  terminated = false;
  onmessage: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  onmessageerror: ((e: any) => void) | null = null;
  constructor() { FakeWorker.all.push(this); }
  postMessage(m: any) { this.posted.push(m); }
  terminate() { this.terminated = true; }
  /** 最後に受けた仕事に答える */
  reply(data: Record<string, unknown>, job = this.posted[this.posted.length - 1].job) { this.onmessage?.({ data: { job, ...data } }); }
}
const okDoc = { success: true, doc: { _layers: {}, _entities: [] }, warn: { count: 0, samples: [], solids: 0 } };
const sfc = (name = 'a.sfc') => new File([new Uint8Array([1, 2, 3])], name);
/** parseCadInWorker が Worker に仕事を渡すまで待つ (中で file.arrayBuffer を await する) */
const posted = async (w: () => FakeWorker | undefined, n = 1) => { await vi.waitFor(() => expect(w()?.posted.length).toBe(n)); return w()!; };

beforeEach(() => {
  FakeWorker.all = [];
  CadWorkerPool.clear();
  CadWorkerPool.created = 0;
  CadWorkerPool.make = () => new FakeWorker() as unknown as Worker;
});
afterEach(() => { vi.useRealTimers(); CadWorkerPool.clear(); });

describe('CAD の解析の Worker の使い回し', () => {
  test('続けて読むと同じ Worker を使い回す', async () => {
    const p1 = parseCadInWorker(sfc());
    const w = await posted(() => FakeWorker.all[0]);
    w.reply(okDoc);
    expect(await p1).toBeTruthy();
    expect(w.terminated).toBe(false);
    expect(CadWorkerPool.idle.length).toBe(1);
    const p2 = parseCadInWorker(sfc('b.sfc'));
    await posted(() => FakeWorker.all[0], 2);
    expect(FakeWorker.all.length).toBe(1);
    expect(w.posted[1].fileName).toBe('b.sfc');
    expect(w.posted[1].job).not.toBe(w.posted[0].job);
    w.reply(okDoc);
    await p2;
    expect(CadWorkerPool.created).toBe(1);
  });

  test('同時に読むときは数を絞らずに作り、空きは IDLE_MAX 本までにする', async () => {
    const ps = [parseCadInWorker(sfc('1.sfc')), parseCadInWorker(sfc('2.sfc')), parseCadInWorker(sfc('3.sfc')), parseCadInWorker(sfc('4.sfc'))];
    await vi.waitFor(() => expect(FakeWorker.all.filter(w => w.posted.length === 1).length).toBe(4));
    for (const w of FakeWorker.all) w.reply(okDoc);
    await Promise.all(ps);
    expect(CadWorkerPool.idle.length).toBe(3);
    expect(FakeWorker.all.filter(w => w.terminated).length).toBe(1);
  });

  test('空いて IDLE_MS 経ったら terminate する', async () => {
    const p = parseCadInWorker(sfc());
    const w = await posted(() => FakeWorker.all[0]);
    vi.useFakeTimers();
    w.reply(okDoc);
    await p;
    expect(CadWorkerPool.idle.length).toBe(1);
    vi.advanceTimersByTime(CadWorkerPool.IDLE_MS - 1);
    expect(w.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(w.terminated).toBe(true);
    expect(CadWorkerPool.idle.length).toBe(0);
  });

  test('使い回した Worker は空き時間の数え直しで止まらない', async () => {
    const p1 = parseCadInWorker(sfc());
    const w = await posted(() => FakeWorker.all[0]);
    vi.useFakeTimers();
    w.reply(okDoc);
    await p1;
    vi.advanceTimersByTime(CadWorkerPool.IDLE_MS - 10);
    vi.useRealTimers();
    const p2 = parseCadInWorker(sfc('b.sfc'), 60000);
    await posted(() => w, 2);
    vi.useFakeTimers();
    vi.advanceTimersByTime(CadWorkerPool.IDLE_MS);   // 前の空き時間の印は消えている
    expect(w.terminated).toBe(false);
    w.reply(okDoc);
    await p2;
  });

  test('タイムアウトでは terminate して空きに戻さない', async () => {
    const p = parseCadInWorker(sfc(), 50);
    const w = await posted(() => FakeWorker.all[0]);
    await expect(p).rejects.toThrow('タイムアウト');
    expect(w.terminated).toBe(true);
    expect(CadWorkerPool.idle.length).toBe(0);
    w.reply(okDoc);   // 遅れて届いた返信は何も起こさない
    expect(CadWorkerPool.idle.length).toBe(0);
  });

  test('取り消し (枠 preview) では terminate して空きに戻さない', async () => {
    const p = parseCadInWorker(sfc(), 30000, 'preview');
    const w = await posted(() => FakeWorker.all[0]);
    cancelCadParse('preview');
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(w.terminated).toBe(true);
    expect(CadWorkerPool.idle.length).toBe(0);
  });

  test('onerror・onmessageerror・解析の失敗では terminate して空きに戻さない', async () => {
    const p1 = parseCadInWorker(sfc());
    const w1 = await posted(() => FakeWorker.all[0]);
    w1.onerror!({ message: '壊れた' });
    await expect(p1).rejects.toThrow('壊れた');
    const p2 = parseCadInWorker(sfc());
    const w2 = await posted(() => FakeWorker.all[1]);
    w2.onmessageerror!({});
    await expect(p2).rejects.toThrow('データの復元に失敗');
    const p3 = parseCadInWorker(sfc());
    const w3 = await posted(() => FakeWorker.all[2]);
    w3.reply({ success: false, error: '読めない' });
    await expect(p3).rejects.toThrow('読めない');
    expect([w1, w2, w3].every(w => w.terminated)).toBe(true);
    expect(CadWorkerPool.idle.length).toBe(0);
    expect(CadWorkerPool.created).toBe(3);
  });

  test('前の仕事の番号の返信は、次の仕事の結果にしない', async () => {
    const p1 = parseCadInWorker(sfc());
    const w = await posted(() => FakeWorker.all[0]);
    const job1 = w.posted[0].job;
    w.reply(okDoc);
    await p1;
    let settled = false;
    const p2 = parseCadInWorker(sfc('b.sfc'));
    p2.then(() => { settled = true; }, () => { settled = true; });
    await posted(() => w, 2);
    w.reply({ success: false, error: '前の仕事' }, job1);   // 番号違い: 捨てる
    await new Promise(r => setTimeout(r, 10));
    expect(settled).toBe(false);
    expect(w.terminated).toBe(false);
    w.reply(okDoc);
    await expect(p2).resolves.toBeTruthy();
  });

  // 0.846 の失敗の種類 (user・format・internal) が、使い回しの経路でも付くこと
  test('タイムアウトは UserError、解析の失敗は Worker が付けた種類、取り消しは AbortError になる', async () => {
    const p1 = parseCadInWorker(sfc(), 50);
    await posted(() => FakeWorker.all[0]);
    const e1 = await p1.catch(e => e);
    expect(e1).toBeInstanceOf(UserError);
    expect(errorKind(e1)).toBe('user');
    for (const [kind, cls, name] of [['format', FormatError, 'format'], ['user', UserError, 'user'], ['internal', Error, 'internal']] as const) {
      const p = parseCadInWorker(sfc());
      const w = await posted(() => FakeWorker.all[FakeWorker.all.length - 1]);
      w.reply({ success: false, error: '読めない (' + kind + ')', kind });
      const e = await p.catch(x => x);
      expect(e).toBeInstanceOf(cls);
      expect(errorKind(e)).toBe(name);
      expect(e.message).toBe('読めない (' + kind + ')');
      expect(w.terminated).toBe(true);
    }
    const p3 = parseCadInWorker(sfc(), 30000, 'preview');
    await posted(() => FakeWorker.all[FakeWorker.all.length - 1]);
    cancelCadParse('preview');
    const e3 = await p3.catch(e => e);
    expect(e3.name).toBe('AbortError');
    expect(CadWorkerPool.idle.length).toBe(0);
  });
});
