import { ignored } from './ignore';
import { localTime } from './date-text';   // 【追加 0.1951】
// =================================================================================================
// 【追加 0.929】開いた成果品 (フォルダ・ZIP) の履歴の保存先 (作者の依頼)。
//
// 中身の写しは持たず、利用者が選んだフォルダ・ファイルの「扱い口」(FileSystemHandle) を IndexedDB に残す。
// 次に開くときは、その扱い口に閲覧の許可を求め (ブラウザーが 1 回確かめる)、許されれば読む。
//   ・扱い口を残せるのは Edge・Chrome など (File System Access API)。Firefox・Safari には requestPermission が無いので使わない。
//   ・HTML をファイルとして開いたとき (file://) も残せる。名前の違う HTML (版を上げたもの) からも同じ履歴が見える
//     (2026-11-22 に Chromium 153 と作者の Edge で確かめた)。
//   ・localStorage ではなく IndexedDB に置くのは、扱い口が文字にできないため (構造化複製でしか残せない)。
// ここは保存と並べ替えだけ。画面は src/app/shell/recent-open.ts。
// =================================================================================================

type RecentKind = 'directory' | 'file';   // 最近開いたものの種類 (フォルダ・ZIP)
export interface RecentEntry {   // 最近開いたもの 1 つ
  id: string;              // 足した時刻と乱数から作る (並べ替えには使わない)
  kind: RecentKind;        // フォルダ (directory) か ZIP (file)
  name: string;            // フォルダ名・ZIP の名前
  title: string;           // 工事名称・業務名称 (読めなければ空)
  time: number;            // 最後に開いた時刻 (ms)
  handle: any;             // FileSystemDirectoryHandle / FileSystemFileHandle
  gone?: boolean;          // 開こうとして見つからなかった (移動・削除・媒体を外した)
}

export const RECENT_MAX = 5;
const DB_NAME = 'edeliv-recent';
const STORE = 'entries';

/** このブラウザーで履歴を持てるか (扱い口を残して、あとで許可を求められるか) */
export function recentSupported(w: any = globalThis): boolean {
  try {
    return typeof w.showDirectoryPicker === 'function' && !!w.indexedDB &&
      typeof w.FileSystemHandle === 'function' && typeof w.FileSystemHandle.prototype.requestPermission === 'function';
  } catch { return false; }
}

/** 新しく開いたものを先頭に置いた並びを返す。同じもの (same が真) は前のものを除く。RECENT_MAX 件まで */
export async function mergeRecent(list: RecentEntry[], e: RecentEntry, same: (a: RecentEntry, b: RecentEntry) => Promise<boolean>): Promise<RecentEntry[]> {
  const rest: RecentEntry[] = [];
  for (const x of list) {
    let dup = false;
    if (x.kind === e.kind) { try { dup = await same(x, e); } catch { dup = false; } }
    if (!dup) rest.push(x);
  }
  return [e, ...rest].slice(0, RECENT_MAX);
}

/** 同じフォルダ・ファイルか。isSameEntry が使えればそれで、無ければ種類と名前で */
export async function sameEntry(a: RecentEntry, b: RecentEntry): Promise<boolean> {
  if (a.handle && b.handle && typeof a.handle.isSameEntry === 'function') return !!(await a.handle.isSameEntry(b.handle));
  return a.kind === b.kind && a.name === b.name;
}

/** 開いた日時の短い書き方: 今日 15:30 / 昨日 15:30 / 11/20 09:12 / 2025/11/20 */
export function recentWhen(time: number, now: number = Date.now()): string {
  const d = new Date(time), n = new Date(now);
  const hm = localTime(d);   // 【変更 0.1951】common/date-text の 1 つを使う
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();   // その日の 0 時の時刻
  const diff = Math.round((day(n) - day(d)) / 86400000);
  if (diff === 0) return '今日 ' + hm;
  if (diff === 1) return '昨日 ' + hm;
  if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
}

let dbP: Promise<IDBDatabase> | null = null;
// 最近開いたものを入れる IndexedDB を開く (一度だけ)
function db(): Promise<IDBDatabase> {
  if (!dbP) {
    dbP = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('blocked'));
    });
    dbP.catch(() => { dbP = null; });
  }
  return dbP;
}
function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {   // IndexedDB の 1 回の取引で f を行い、終わったら結果を返す
  return db().then(d => new Promise<T | undefined>((res, rej) => {
    const t = d.transaction(STORE, mode);
    const r = f(t.objectStore(STORE));
    t.oncomplete = () => res(r ? r.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

// 【追加 0.938】書き換え (読む → 決める → 書く) を 1 つずつ順に行う (936-02)。0.937 までは並んだ追加が同じ古い一覧を読み、上限を超えたり、
// 「履歴を消す」と重なった失効の印が消した行を作り直したりした。同じタブの中は約束の鎖で、タブどうしは Web Locks (あれば) で順番にする
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {   // f を前の書き換えが済んでから行う (タブどうしは Web Locks で順番にする)
  const run = (): Promise<T> => {   // 書き換えを行う (あれば Web Locks で、ほかのタブとも順番にする)
    const locks: any = globalThis.navigator && globalThis.navigator.locks;   // 【変更 0.1564】as any を外した
    return locks && typeof locks.request === 'function' ? locks.request(DB_NAME, () => f()) : f();
  };
  const p = chain.then(run, run);
  chain = p.catch(e => ignored('失敗はその呼び出しに返す。次の書き換えは続ける', e));
  return p;
}
/** 保存先にある行を全部 (5 件で切らずに) 返す */
async function allRows(): Promise<RecentEntry[]> {
  return ((await tx<RecentEntry[]>('readonly', s => s.getAll())) || []).filter(e => !!e);
}

export const RecentStore = {
  /** 新しい順に返す。読めなければ空 */
  async list(): Promise<RecentEntry[]> {
    try {
      const all = (await tx<RecentEntry[]>('readonly', s => s.getAll())) || [];
      return all.filter(e => e?.handle).sort((a, b) => b.time - a.time).slice(0, RECENT_MAX);
    } catch { return []; }
  },
  /** 開けたものを先頭に足す (同じものは置き換え、RECENT_MAX 件を超えた古いものは消す) */
  // 【修正 0.938】順番に行い (serial)、見えていない 6 件目以降の行も数えて消す (936-02)
  async add(handle: any, title: string, now = Date.now()): Promise<void> {
    if (!handle || (handle.kind !== 'directory' && handle.kind !== 'file')) return;
    const e: RecentEntry = { id: now.toString(36) + Math.random().toString(36).slice(2, 8), kind: handle.kind, name: String(handle.name || ''), title: title || '', time: now, handle };
    await serial(async () => {
      const all = await allRows();
      const before = all.filter(x => x.handle).sort((a, b) => b.time - a.time);
      const next = await mergeRecent(before, e, sameEntry);
      const keep = new Set(next.map(x => x.id));
      await tx('readwrite', s => {
        for (const x of all) if (!keep.has(x.id)) s.delete(x.id);
        s.put(e);
      });
    });
  },
  // 【修正 0.938】行があるかを同じ書き込みの中で確かめてから印を付ける (936-02。0.937 までは読んでから別に書いたので、間に消された行が戻った)
  async markGone(id: string): Promise<void> {
    await serial(() => tx('readwrite', s => {
      const r = s.get(id);
      r.onsuccess = () => { const e = r.result as RecentEntry | undefined; if (e) { e.gone = true; s.put(e); } };
    }));
  },
  async remove(id: string): Promise<void> { await serial(() => tx('readwrite', s => { s.delete(id); })); },   // 覚えたもの 1 つを消す
  /** 全部消す (「履歴を消す」・⚙ でオフにしたとき・「すべて初期値に戻す」) */
  async clear(): Promise<void> {
    try { await serial(() => tx('readwrite', s => { s.clear(); })); } catch { /* 開けない保存先には消すものも無い */ }
  }
};
