import { CFB_DIFAT_SECTORS, CFB_TREE_DEPTH } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { codepageDecoder } from './ansi-codepage';
import { OfficeError, ooxmlAll, propDate } from './prelude';
import { openKernels } from '../../common/wasm/kernels';   // 【追加 0.9371】セクタの鎖をたどる所 (rust/kernels の cfb.rs)
// ---- OLE 複合文書 (Excel 97-2003 の .xls、Word 97-2003 の .doc の器) -------------------------------
// 【追加 0.311】型。目次の 1 件 (type: 1 = 置き場所 storage、2 = 流れ stream、5 = 根)
interface CfbEntry { name: string; type: number; left: number; right: number; child: number; start: number; size: number; }
/* 開いた複合文書。名前は大文字・小文字を区別しない */
export interface Cfb {
  has(name: string): boolean;
  names(): string[];
  sub(...names: string[]): string[];
  at(...names: string[]): Uint8Array | null;
  stream(name: string): Uint8Array | null;
  /* 【追加 0.3143】これまでに読んだ流れのうち、ファイルが途中で切れていて目次の大きさより短くしか読めなかったものの名前 */
  short?(): string[];
}
/* 文書の概要 (表題・作成者・日時など) */
export interface DocProps { title?: string; subject?: string; creator?: string; lastModifiedBy?: string; created?: Date; modified?: Date; pages?: number; application?: string;
  /* 【追加 0.3486】キーワード・説明 (コメント)・分類・改訂番号・最終印刷・会社・管理者・編集時間 (分)・ユーザー設定のプロパティ (OOXML を OSS と比べた結果_20261212 の I11) */
  keywords?: string; description?: string; category?: string; revision?: string; lastPrinted?: Date; company?: string; manager?: string; totalTime?: number;
  custom?: [string, string][]; }

// 複合文書 (Office 97-2003 の器、CFB) を読む: 見出し・セクタの鎖 (FAT・ミニ FAT)・ディレクトリを読み、名前でストリームを取り出す口と文書の概要を返す
export function readCfb(buffer: ArrayBuffer): Cfb {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  const sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
  for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした。');
  // 【追加 0.995】見出し (512 バイト) より短いファイルは、見出しを読むところで DataView の範囲の外を読み、英語の RangeError が
  // 「ビューワの不具合かもしれません」と出た (0.995 のレビュー R2。途中で切れた .doc・.xls)
  if (u8.length < 512) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした (ファイルが途中で切れています)。');
  // 【修正 0.439】セクタの大きさの指数を確かめる。規格では 9 (512 バイト) か 12 (4096 バイト)、ミニは 6 (64 バイト)。
  // 少し外れた書き手も読めるよう 7〜16 (ミニはそれより小さい 2 以上) を受ける。0.418 までは確かめず、1 KB の細工した
  // ファイルで 2 GB の FAT の表を確保した (30)。0・1・31 では英語の例外が画面に出た。
  const secShift = dv.getUint16(30, true), miniShift = dv.getUint16(32, true);
  if (secShift < 7 || secShift > 16 || miniShift < 2 || miniShift >= secShift) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした (セクタの大きさが正しくありません)。');
  const secSize = 1 << secShift;
  const miniSize = 1 << miniShift;
  const nFat = dv.getUint32(44, true);
  const dirStart = dv.getUint32(48, true);
  // 【修正 0.185】規格で 4096 に決まっている値。ファイルの値をそのまま使うと、とても大きな値のとき
  // 小さな流れの読み取りで何 GB も確保しようとした。
  const miniCutoff = 4096;
  const miniFatStart = dv.getUint32(60, true);
  let difatSec = dv.getUint32(68, true);
  const secOff = (s: number) => (s + 1) * secSize;
  // FAT の置き場所の一覧 (DIFAT)
  const fatSecs: number[] = [];
  // 【修正 0.185】FAT の数はファイルの大きさから決まる上限で抑え、DIFAT の輪 (自分を指す) も止める。
  // 0.184 は 1 KB の細工したファイルで 1 GB を超えるメモリーを使った。
  const nFatMax = Math.min(nFat, Math.ceil(u8.length / secSize) + 1);
  const difatSeen = new Set<number>();
  for (let i = 0; i < 109 && fatSecs.length < nFatMax; i++) {
    const s = dv.getUint32(76 + i * 4, true);
    if (s >= 0xFFFFFFFA) break;
    fatSecs.push(s);
  }
  for (let guard = 0; difatSec < 0xFFFFFFFA && fatSecs.length < nFatMax && guard < CFB_DIFAT_SECTORS; guard++) {
    if (difatSeen.has(difatSec)) break;
    difatSeen.add(difatSec);
    const o = secOff(difatSec);
    if (o + secSize > u8.length) break;
    for (let i = 0; i < secSize / 4 - 1 && fatSecs.length < nFatMax; i++) fatSecs.push(dv.getUint32(o + i * 4, true));
    difatSec = dv.getUint32(o + secSize - 4, true);
  }
  // 【変更 0.9371】セクタの鎖の表 (FAT・ミニ FAT) は、この複合文書のために起こした rust/kernels の部品 (cfb.rs) に置き、鎖をたどるのは
  //   部品の cfb_chain (続いているセクタは (始まり, 数) にまとめて返る)。0.9371 までは JS の Set でたどり、1 セクタずつ写していた
  //   (大きな一太郎文書で鎖と写しに 0.3 秒ほど)。たどり方 (0xFFFFFFFA 以上・表の外・2 度目で終わる)、ファイルの外を指す所で打ち切ること、
  //   写す中身と、途中で切れたときの知らせは同じ。0.9371 までの版は tests/unit/ref/cfb-ts.ts に凍結し、tests/unit/wasm-kernels-9371.test.ts が比べる。
  //   FAT の置き場所の中身は写さずに部品の受け皿へ入れる (0.9371 までは buffer.slice でセクタごとに写していた)
  const per = secSize / 4;
  const k = openKernels();
  /* 鎖の表を部品に置く (u32 × n)。返り値は受け皿の位置 */
  const placeTable = (n: number, fill: (t: Uint32Array) => void) => {
    const ptr = k.alloc8(n * 4) >>> 0;
    const t = new Uint32Array(k.memory.buffer, ptr, n);
    t.fill(0);
    fill(t);
    return { ptr, n };
  };
  const fat = placeTable(fatSecs.length * per, (t) => fatSecs.forEach((s, i) => {
    const o = secOff(s);
    if (o + secSize <= u8.length) t.set(new Uint32Array(buffer, o, per), i * per);   // o は secSize (128 以上) の倍数なので 4 の倍数
  }));
  /* 鎖を start からたどり、続いているセクタの組 [始まり, 数] の並びと、ファイルの外へ出たか (outsideFrom を渡したとき) を返す */
  const chain = (start: number, table: { ptr: number; n: number }, outsideFrom = 0) => {
    k.cfb_chain(table.ptr, table.n, start >>> 0, secSize, outsideFrom);
    const v = new DataView(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0);
    const runs: [number, number][] = [];
    for (let i = 0, m = v.getUint32(4, true); i < m; i++) runs.push([v.getUint32(8 + i * 8, true), v.getUint32(12 + i * 8, true)]);
    const outside = v.getUint32(0, true) === 1;
    k.result_clear();
    return { runs, outside };
  };
  // 【追加 0.3143】読んだ流れが目次の大きさに足りないか (ファイルの外を指す鎖・途中で切れたファイル)。黙って短く読むだけだったので、
  // 開いた側が「途中で切れている」と知らせられるように名前を残す (一太郎の見本の Report11.jwc の類、ezpz・rjtd は読めない所で止める)
  let bigGot = 0, bigOutside = false;
  const dirCut = () => bigOutside;   // 目次がファイルの外で切れていたか
  const shortNames = new Set<string>();
  const readBig = (start: number, size?: number) => {
    // 【修正 0.185】ファイルの外を指す鎖はそこで打ち切る (中身の無い 0 を大量に確保しない)
    const { runs, outside } = chain(start, fat, u8.length);
    bigOutside = outside;
    let count = 0;
    for (const r of runs) count += r[1];
    const out = new Uint8Array(size !== undefined ? Math.min(size, count * secSize) : count * secSize);
    // 【変更 0.9371】続いているセクタはまとめて写す。bigGot は、0.9371 までの 1 セクタずつの写しで最後に写したセクタの終わり
    let p = 0;
    for (const [s0, c] of runs) {
      if (p >= out.length) break;
      const o = secOff(s0);
      out.set(u8.subarray(o, o + Math.max(0, Math.min(c * secSize, out.length - p, u8.length - o))), p);
      const last = Math.min(c, Math.ceil((out.length - p) / secSize)) - 1;   // この組で写した最後のセクタ (0 から)
      const lp = p + last * secSize;
      bigGot = lp + Math.min(secSize, out.length - lp, Math.max(0, u8.length - (o + last * secSize)));
      p += c * secSize;
    }
    if (!count) bigGot = 0;
    return out;
  };
  // ディレクトリ
  const dirBytes = readBig(dirStart);
  if (dirCut()) shortNames.add('(目次)');   // 【追加 0.3143】目次の鎖がファイルの外へ出る = ファイルが途中で切れていて、後ろの流れの名前も分からない
  const ents: CfbEntry[] = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const ddv = new DataView(dirBytes.buffer, dirBytes.byteOffset + o, 128);
    const nameLen = ddv.getUint16(64, true);
    let name = '';
    for (let i = 0; i + 2 < nameLen && i < 64; i += 2) name += String.fromCharCode(ddv.getUint16(i, true));
    ents.push({
      name, type: ddv.getUint8(66), left: ddv.getUint32(68, true), right: ddv.getUint32(72, true),
      child: ddv.getUint32(76, true), start: ddv.getUint32(116, true), size: ddv.getUint32(120, true)
    });
  }
  const root = ents[0];
  if (!root) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした (' + (dirCut() ? 'ファイルが途中で切れていて、' : '') + '目次がありません)。');   // 【変更 0.3143】切れていればそう書く
  // ミニストリーム (小さな流れはここにまとめて入っている)
  // 【変更 0.382】初めて要るときに読み、読んだものを返す
  let mini: { fat: { ptr: number; n: number }; stream: Uint8Array } | null = null;
  const ensureMini = () => {   // 小さな流れのための表と入れ物を、初めて要るときに読む
    if (!mini) {
      const mf = readBig(miniFatStart);
      const n = Math.floor(mf.length / 4);
      mini = { fat: placeTable(n, (t) => t.set(new Uint32Array(mf.buffer, mf.byteOffset, n))), stream: readBig(root.start, root.size) };   // 【変更 0.9371】部品に置く (mf は自分だけの配列で先頭から)
    }
    return mini;
  };
  const readStream = (e: CfbEntry) => {   // 流れを読む (記録より短ければ切れたものとして控える)
    const got = readStreamRaw(e);
    if (got.length < e.size || (e.size >= miniCutoff && bigGot < Math.min(e.size, got.length))) shortNames.add(e.name);
    return got;
  };
  const readStreamRaw = (e: CfbEntry) => {   // 流れの中身を鎖に沿ってつなぐ
    if (e.size < miniCutoff) {
      const { fat: miniFat, stream: miniStream } = ensureMini();
      const { runs } = chain(e.start, miniFat);
      let count = 0;
      for (const r of runs) count += r[1];
      const out = new Uint8Array(Math.min(e.size, count * miniSize));   // 【修正 0.185】実際にある分だけ
      // 【変更 0.9371】続いている小さなセクタはまとめて写す (写す中身と、切れているかの見分けは 0.9371 までの 1 つずつと同じ)
      let p = 0;
      for (const [s0, c] of runs) {
        if (p >= out.length) break;
        const o = s0 * miniSize, n = Math.min(c * miniSize, out.length - p);
        if (o + n > miniStream.length) shortNames.add(e.name);   // 【追加 0.3143】ミニストリームが途中で切れている
        out.set(miniStream.subarray(o, o + n), p);
        p += c * miniSize;
      }
      return out;
    }
    return readBig(e.start, e.size);
  };
  // 根の直下にある名前だけを集める (埋め込みオブジェクトの中の同名の流れと混ぜない)
  const top = new Map<string, CfbEntry>();
  const walk = (i: number, depth: number): void => {   // 左右の枝をたどって名前を集める
    if (i >= ents.length || i === 0xFFFFFFFF || depth > CFB_TREE_DEPTH) return;
    const e = ents[i];
    if (!e || top.has(e.name.toLowerCase())) return;
    top.set(e.name.toLowerCase(), e);
    walk(e.left, depth + 1);
    walk(e.right, depth + 1);
  };
  walk(root.child, 0);
  // 【追加 0.252】ある置き場所の子 (左右の枝をたどる。輪や深すぎる枝は止める)
  const kidsOf = (start: number) => {
    const out: CfbEntry[] = [], seen = new Set<number>();
    const go = (i: number, depth: number): void => {   // 左右の枝をたどって子を集める
      if (i >= ents.length || i === 0xFFFFFFFF || depth > CFB_TREE_DEPTH || seen.has(i)) return;
      seen.add(i);
      const e = ents[i];
      if (!e || !e.type) return;
      out.push(e);
      go(e.left, depth + 1);
      go(e.right, depth + 1);
    };
    go(start, 0);
    return out;
  };
  return {
    has: (n: string) => top.has(n.toLowerCase()),
    names: () => top.values().map(e => e.name).toArray(),
    // 【追加 0.252】根の直下より下の流れ (例: sub('EmbedItems') で子の一覧、at('EmbedItems', 'Embedding 1', 'Contents') で中身)。
    // 置き場所 (storage) の子は、根の直下と同じく左右の枝をたどって集める
    sub(...names: string[]) {
      let list = kidsOf(root.child);
      for (const n of names) {
        const e = list.find(x => x.name.toLowerCase() === String(n).toLowerCase());
        if (!e || e.type !== 1) return [];
        list = kidsOf(e.child);
      }
      return list.map(e => e.name);
    },
    // 名前の道筋 (大文字・小文字は見ない) でディレクトリの項目を引く。途中で見つからなければ null
    at(...names: string[]) {
      let list = kidsOf(root.child), e: CfbEntry | null | undefined = null;
      for (const n of names) {
        e = list.find(x => x.name.toLowerCase() === String(n).toLowerCase());
        if (!e) return null;
        list = e.type === 1 ? kidsOf(e.child) : [];
      }
      return e && e.type === 2 ? readStream(e) : null;
    },
    stream(n: string) {   // 根の下の流れ n の中身 (無ければ null)
      const e = top.get(n.toLowerCase());
      return e && e.type === 2 ? readStream(e) : null;
    },
    short: () => [...shortNames]
  };
}

// 文書の概要 (\x05SummaryInformation)。表題・作成者・日時など。
export function readSummaryInfo(bytes: Uint8Array | null): DocProps {
  const out: DocProps = {};
  if (!bytes || bytes.length < 48) return out;
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const off = dv.getUint32(44, true);
    const cnt = dv.getUint32(off + 4, true);
    let cp = 1252;
    const props: [number, number][] = [];
    for (let i = 0; i < cnt && i < 64; i++) props.push([dv.getUint32(off + 8 + i * 8, true), dv.getUint32(off + 12 + i * 8, true)]);
    for (const [id, po] of props) if (id === 1) cp = dv.getUint16(off + po + 4, true);
    const dec = codepageDecoder(cp);   // [MS-OLEPS] の CodePage (1200 は UTF-16 で、長さはバイト数)
    for (const [id, po] of props) {
      const p = off + po;
      const type = dv.getUint32(p, true);
      let v: string | number | Date | null = null;
      if (type === 30) {          // 文字列
        const n = dv.getUint32(p + 4, true);
        v = dec.decode(bytes.subarray(p + 8, p + 8 + n)).replace(/\0[\s\S]*$/, '');
      } else if (type === 31) {   // UTF-16 文字列
        const n = dv.getUint32(p + 4, true);
        let s = '';
        for (let k = 0; k < n - 1; k++) s += String.fromCharCode(dv.getUint16(p + 8 + k * 2, true));
        v = s;
      } else if (type === 64) {   // 日時 (1601 年からの 100ns)
        const lo = dv.getUint32(p + 4, true), hi = dv.getUint32(p + 8, true);
        const ms = (hi * 4294967296 + lo) / 10000 - 11644473600000;
        if (ms > 0) v = new Date(ms);
      } else if (type === 3) v = dv.getInt32(p + 4, true);
      const key = ({ 2: 'title', 3: 'subject', 4: 'creator', 8: 'lastModifiedBy', 12: 'created', 13: 'modified', 14: 'pages', 18: 'application' } as Record<number, keyof DocProps>)[id];
      if (key && v !== null && v !== '') (out as Record<string, unknown>)[key] = v;
    }
  } catch {}
  return out;
}
// docProps/core.xml・app.xml (OOXML の概要)
// 【変更 0.3486】プロパティの部品は _rels/.rels のつながり (core-properties・extended-properties・custom-properties) から探す。
//   0.3485 までは docProps/core.xml・app.xml の決まった名前だけを読み、別の名前で保存した文書のプロパティを出さなかった (E9)。
//   件名・キーワード・説明・分類・改訂番号・最終印刷・会社・管理者・編集時間・ユーザー設定のプロパティも読む (I11)
export async function readOoxmlProps(z: { xml(name: string): Promise<Document | null> }): Promise<DocProps> {
  const out: DocProps = {};
  try {
    const parts = new Map<string, string>();
    const rels = await z.xml('_rels/.rels');
    for (const r of rels ? ooxmlAll(rels, 'Relationship') : []) {
      if ((r.getAttribute('TargetMode') || '') === 'External') continue;
      const type = (r.getAttribute('Type') || '').replace(/.*\//, ''), t = (r.getAttribute('Target') || '').replaceAll('\\', '/').replace(/^\/+/, '');
      if (t && !parts.has(type)) { let d = t; try { d = decodeURIComponent(t); } catch { d = t; } parts.set(type, d); }
    }
    const text = (doc: Document, n: string) => { const e = ooxmlAll(doc, n)[0]; return e ? (e.textContent || '').trim() : ''; };   // その名前の要素の文字 (無ければ空)
    const core = await z.xml(parts.get('core-properties') || 'docProps/core.xml');
    if (core) {
      const g = (n: string) => text(core, n);   // core.xml の項目
      if (g('title')) out.title = g('title');
      if (g('subject')) out.subject = g('subject');
      if (g('creator')) out.creator = g('creator');
      if (g('lastModifiedBy')) out.lastModifiedBy = g('lastModifiedBy');
      if (g('keywords')) out.keywords = g('keywords');
      if (g('description')) out.description = g('description');
      if (g('category')) out.category = g('category');
      if (g('revision')) out.revision = g('revision');
      // 【変更 0.2281】日付だけ・無い日は propDate で (0.2261 までは Date.parse で、日付だけを UTC の 0 時に読んだ。48 回目のレビュー R2)
      const c = propDate(g('created')), m = propDate(g('modified')), lp = propDate(g('lastPrinted'));
      if (c) out.created = c;
      if (m) out.modified = m;
      if (lp) out.lastPrinted = lp;
    }
    const app = await z.xml(parts.get('extended-properties') || 'docProps/app.xml');
    if (app) {
      const g = (n: string) => text(app, n);   // app.xml の項目
      if (g('Application')) out.application = g('Application') + (g('AppVersion') ? ' ' + g('AppVersion') : '');
      if (g('Pages')) out.pages = Number(g('Pages'));
      if (g('Company')) out.company = g('Company');
      if (g('Manager')) out.manager = g('Manager');
      const tt = Number(g('TotalTime'));
      if (g('TotalTime') && Number.isFinite(tt) && tt > 0) out.totalTime = tt;
    }
    const cust = await z.xml(parts.get('custom-properties') || 'docProps/custom.xml');
    if (cust) {
      const list: [string, string][] = [];
      for (const pr of ooxmlAll(cust, 'property')) {
        const name = pr.getAttribute('name');
        const v = pr.firstElementChild;
        if (!name || !v) continue;
        let val = (v.textContent || '').trim();
        if (v.localName === 'bool') val = /^(1|true)$/i.test(val) ? 'はい' : 'いいえ';
        else if (v.localName === 'filetime') { const d = propDate(val); if (d) val = d.toLocaleString('ja-JP'); }
        list.push([name, val]);
        if (list.length >= 64) break;
      }
      if (list.length) out.custom = list;
    }
  } catch {}
  return out;
}
