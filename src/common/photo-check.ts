// =================================================================================================
// 【追加 0.1062】写真の確かめ (他の電子納品ビューアにある機能_1011 の B2、通しの実装計画の #12c)。簡易整合確認の続きとして、
// PHOTO.XML に書かれた写真 1 枚ずつについて、写真ファイルの中身 (Exif の撮影日時・画素数・中身の同じもの) と管理項目を突き合わせる。
// ほかの検査ソフト・県のチェックソフトが見ている観点のうち、要領の決まりから言えるものだけ:
//   1. PHOTO.XML の撮影年月日と、写真の Exif の撮影日時 (DateTimeOriginal) の日が違う (注意)
//   2. 撮影年月日が工期 (INDEX_C の工期開始日〜工期終了日、業務なら履行期間) の外 (注意)。着手前及び完成写真は、工期の前でも言わない
//   3. Exif の撮影日時が無い写真 (知らせ。まとめて 1 件)
//   4. 画素数が目安 (写真管理基準の「100万〜300万画素程度」) を大きく外れる写真 (注意。まとめて 1 件)。
//      カメラの「100万」「300万」の設定 (1280×960・2048×1536 など) を外れと言わないように、95 万画素未満・320 万画素超を外れとする
//   5. 中身が同じ写真 (SHA-256 が同じ。大きさの同じものだけ計算する) (注意)
//   6. 写真区分が写真管理基準の 9 つの区分に無い (注意。工事 (INDEX_C) だけ)
//   7. 【追加 0.1070】電子小黒板の記入内容 (写真の XMP。common/chalkboard) と PHOTO.XML の工種・種別・細別・撮影箇所などが違う (注意)
// 画面に触らない。DOMParser だけを使う。写真のバイト列を読むのは呼ぶ側 (app/delivery/spec-check-view)。
// =================================================================================================
import { BOARD_COMPARE, boardDiffs, boardFromJpegApps } from './chalkboard';
import type { SpecFinding, SpecXml } from './spec-check';
import { specDoc } from './spec-check';   // 【変更 0.2141】簡易整合確認と同じ読み方・同じ解析を使い回す (0.2140 までは bareXml を自分で呼んだ)
import { xmlParserError } from './xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)

const PHOTO_DIVISIONS = ['着手前及び完成写真', '施工状況写真', '安全管理写真', '使用材料写真',
  '品質管理写真', '出来形管理写真', '災害写真', '事故写真', 'その他'];
const PIXELS_LOW = 950_000, PIXELS_HIGH = 3_200_000;   // 【変更 0.1563】ほかから使わないので export を外した

/** PHOTO.XML に書かれた写真 1 枚 (path は成果品の中の格納パス。無ければ null) と、読んだ写真の中身 */
export interface SpecPhoto {
  xml: string;               // PHOTO.XML の格納パス
  name: string;              // 写真ファイル名 (PHOTO.XML に書かれたまま)
  path: string | null;       // 写真の格納パス (見つからなければ null。無いことは簡易整合確認の本体が言う)
  date: string;              // 撮影年月日
  division: string;          // 写真区分
  start: string; end: string;   // 工期 (履行期間)。分からなければ ''
  construction: boolean;     // 工事 (INDEX_C) の成果品か
  exifDate?: string | null;  // Exif の撮影日 (CCYY-MM-DD)。読んでいなければ undefined、無ければ null
  w?: number; h?: number;    // 画素数 (読めなければ undefined)
  size?: number;             // ファイルの大きさ (バイト)
  hash?: string;             // SHA-256 (大きさの同じ写真があるときだけ)
  terms?: Record<string, string>;        // 【追加 0.1070】PHOTO.XML の工種・撮影箇所など (chalkboard の BOARD_COMPARE の項目)
  board?: Record<string, string> | null; // 【追加 0.1070】写真の中の小黒板の記入内容 (無ければ null)
}

const up = (s: string) => s.toUpperCase();
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const nameOf = (e: Element) => e.localName || e.nodeName;
function parse(x: SpecXml, docs?: Map<SpecXml, Document>): Element | null {
  const doc = specDoc(x, docs);
  if (xmlParserError(doc) || !doc.documentElement) return null;
  return doc.documentElement;
}
function leaf(el: Element, name: string): string {
  return leaves(el).get(name) ?? '';
}
// 【追加 0.2081】el から幅の順 (近い段から) にたどって、子の無い要素の名前ごとに最初のものの文字を集める (41 回目のレビュー、速さ)。
//   0.2030 までは名前 1 つごとに幅の順にたどり直し (写真 1 枚に 10 回)、配列の先頭を shift で抜いた。写真 3,000 枚で 0.13 秒 → 0.02 秒。
//   見つける要素は今までの leaf と同じ (幅の順で最初の、子の無い、その名前の要素)
function leaves(el: Element): Map<string, string> {
  const out = new Map<string, string>();
  const queue: Element[] = [el];
  // 【変更 0.2141】子は兄弟のつながりでたどる (e.children を作らない。写真 3 万枚で 0.8 秒 → 0.2 秒ほど)。順は同じ
  for (let i = 0; i < queue.length; i++) {
    const e = queue[i];
    let c = e.firstElementChild;
    if (!c) { const n = nameOf(e); if (!out.has(n)) out.set(n, (e.textContent || '').trim()); continue; }
    for (; c; c = c.nextElementSibling) queue.push(c);
  }
  return out;
}

/** 成果品の PHOTO.XML から、確かめる写真の並び (写真の中身はまだ読まない) */
// 【変更 0.2141】docs: 簡易整合確認 (specCheck) に渡したものと同じ控えを渡すと、管理ファイルを読み直さない
export function photoPlan(files: string[], xmls: SpecXml[], docs?: Map<SpecXml, Document>): SpecPhoto[] {
  const byUp = new Map<string, string>();
  for (const p of files) byUp.set(up(p), p);
  const index = new Map<string, { start: string; end: string; construction: boolean }>();   // 根 (大文字) → 工期
  for (const x of xmls) {
    const b = up(baseOf(x.path));
    if (b !== 'INDEX_C.XML' && b !== 'INDEX_D.XML') continue;
    const r = parse(x, docs);
    if (!r) continue;
    const c = b === 'INDEX_C.XML';
    index.set(up(dirOf(x.path)), { start: leaf(r, c ? '工期開始日' : '履行期間-着手'), end: leaf(r, c ? '工期終了日' : '履行期間-完了'), construction: c });
  }
  const out: SpecPhoto[] = [];
  for (const x of xmls) {
    if (up(baseOf(x.path)) !== 'PHOTO.XML') continue;
    const dir = dirOf(x.path);   // …/PHOTO/
    const rootDir = up(dirOf(dir.slice(0, -1)));
    const term = index.get(rootDir);
    if (!term) continue;   // 根の管理ファイルの無い PHOTO.XML は見ない
    const r = parse(x, docs);
    if (!r) continue;   // 書き方の誤りは簡易整合確認の本体が言う
    const stack: Element[] = [r];
    while (stack.length) {
      const e = stack.pop() as Element;
      if (nameOf(e) !== '写真情報') { for (let c = e.lastElementChild; c; c = c.previousElementSibling) stack.push(c); continue; }   // 【変更 0.2141】兄弟でたどる
      const lv = leaves(e);   // 【変更 0.2081】1 回だけたどる
      const name = lv.get('写真ファイル名') ?? '';
      if (!name) continue;
      const rel = name.replaceAll('\\', '/');
      const path = byUp.get(up(dir + (rel.includes('/') ? rel : 'PIC/' + rel))) || byUp.get(up(dir + 'PIC/' + baseOf(rel))) || null;
      const terms: Record<string, string> = {};
      for (const k of BOARD_COMPARE) terms[k] = lv.get(k) ?? '';
      out.push({ xml: x.path, name, path, date: lv.get('撮影年月日') ?? '', division: lv.get('写真区分') ?? '', ...term, terms });
    }
  }
  return out;
}

/** JPEG の頭から、Exif の撮影日 (CCYY-MM-DD。無ければ null) と画素数を読む。JPEG でなければ null。
 *  more: 頭だけでは SOF (画素数) まで届かなかった (呼ぶ側はもっと長く読んで呼び直す) */
export function jpegFacts(u8: Uint8Array): { exifDate: string | null; w?: number; h?: number; more?: boolean; board?: Record<string, string> | null } | null {
  if (u8.length < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
  let off = 2, exifDate: string | null = null;
  // 【追加 0.1070】小黒板の記入内容 (XMP と、XML の区画) の材料。区画は SOF より前にある
  const apps: { m: number; seg: Uint8Array }[] = [];
  const board = () => { const b = boardFromJpegApps(apps); return b ? { board: b.terms } : {}; };   // 無ければ付けない
  while (off + 4 <= u8.length) {
    if (u8[off] !== 0xFF) return { exifDate, ...board() };
    const m = u8[off + 1];
    if (m === 0xFF) { off++; continue; }
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
    if (m === 0xDA || m === 0xD9) return { exifDate, ...board() };
    const len = (u8[off + 2] << 8) | u8[off + 3];
    if (len < 2) return { exifDate, ...board() };
    if (off + 2 + len > u8.length) return { exifDate, more: true };
    const seg = u8.subarray(off + 4, off + 2 + len);
    // SOF0〜SOF15 (DHT C4・JPG C8・DAC CC を除く): 精度 1・高さ 2・幅 2
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC && seg.length >= 5) {
      return { exifDate, h: (seg[1] << 8) | seg[2], w: (seg[3] << 8) | seg[4], ...board() };
    }
    if (m === 0xE1 && exifDate === null) exifDate = exifDateOf(seg);
    if (m >= 0xE0 && m <= 0xEF) apps.push({ m, seg });
    off += 2 + len;
  }
  return { exifDate, more: true };
}
// Exif (APP1) の撮影日時 (DateTimeOriginal) を読む
function exifDateOf(seg: Uint8Array): string | null {
  if (seg.length < 14 || String.fromCharCode(seg[0], seg[1], seg[2], seg[3]) !== 'Exif') return null;
  const t = seg.subarray(6);
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const le = t[0] === 0x49;
  try {
    const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
    const find = (o: number, tag: number) => {
      if (o < 8 || o + 2 > t.length) return -1;
      const cnt = u16(o);
      for (let i = 0; i < cnt; i++) { const e = o + 2 + i * 12; if (e + 12 > t.length) break; if (u16(e) === tag) return e; }
      return -1;
    };
    const ex = find(u32(4), 0x8769);
    if (ex < 0) return null;
    const e = find(u32(ex + 8), 0x9003);
    if (e < 0 || (u16(e + 2) !== 2 && u16(e + 2) !== 129)) return null;   // 【変更 0.1108】Exif 3.0 の UTF-8 の型 (129) で書いた日時も読む
    const cnt = u32(e + 4), p = cnt <= 4 ? e + 8 : u32(e + 8);
    if (cnt < 10 || p + 10 > t.length) return null;
    const s = String.fromCharCode(...t.subarray(p, p + 10));
    const m = /^(\d{4})[:\-/](\d{2})[:\-/](\d{2})$/.exec(s);
    return m && m[1] !== '0000' ? m[1] + '-' + m[2] + '-' + m[3] : null;
  } catch { return null; }
}

/** 読んだ写真の中身と管理項目から指摘を作る */
export function photoSpecFindings(photos: SpecPhoto[]): SpecFinding[] {
  const out: SpecFinding[] = [];
  // picDir は写真の管理ファイルと同じ所の PIC フォルダ。g はそのフォルダごとの組 (無ければ作る)
  const picDir = (p: SpecPhoto) => dirOf(p.xml) + 'PIC/';
  const groups = new Map<string, { noExif: SpecPhoto[]; pix: SpecPhoto[] }>();
  const g = (p: SpecPhoto) => { const k = picDir(p); let a = groups.get(k); if (!a) groups.set(k, a = { noExif: [], pix: [] }); return a; };
  const badDiv = new Map<string, Map<string, number>>();   // PHOTO.XML → 区分 → 枚数
  for (const p of photos) {
    if (p.construction && p.division && !PHOTO_DIVISIONS.includes(p.division)) {
      let a = badDiv.get(p.xml); if (!a) badDiv.set(p.xml, a = new Map()); a.set(p.division, (a.get(p.division) || 0) + 1);
    }
    if (!p.path) continue;
    const okDate = /^\d{4}-\d{2}-\d{2}$/.test(p.date);
    if (okDate && p.exifDate && p.exifDate !== p.date) {
      out.push({ path: p.path, level: 'warn', msg: 'PHOTO.XML の撮影年月日と、写真の撮影日時 (Exif) の日が違います (撮影年月日 ' + p.date + '・Exif ' + p.exifDate + ')',
        fix: '撮影した日を確かめ、PHOTO.XML の撮影年月日を直してください (写真そのものは編集しないでください)' });
    }
    if (okDate && /^\d{4}-\d{2}-\d{2}$/.test(p.start) && /^\d{4}-\d{2}-\d{2}$/.test(p.end)) {
      const what = p.construction ? '工期' : '履行期間';
      if (p.date < p.start && p.division !== '着手前及び完成写真')
        out.push({ path: p.path, level: 'warn', msg: '撮影年月日が' + what + 'の始まりより前です (' + p.date + '。' + what + 'の始まり ' + p.start + ')', fix: '撮影年月日と、写真区分 (着手前の写真なら「着手前及び完成写真」) を確かめてください' });
      else if (p.date > p.end)
        out.push({ path: p.path, level: 'warn', msg: '撮影年月日が' + what + 'の終わりより後です (' + p.date + '。' + what + 'の終わり ' + p.end + ')', fix: '撮影年月日と' + what + 'を確かめてください' });
    }
    // 【追加 0.1070】小黒板の記入内容と PHOTO.XML の項目 (両方に値があって違うもの)
    if (p.board && p.terms) {
      const t = p.terms;
      for (const d of boardDiffs(p.board, n => t[n] || ''))
        out.push({ path: p.path, level: 'warn', msg: '小黒板の記入内容と PHOTO.XML の <' + d.name + '> が違います (小黒板「' + d.board + '」・PHOTO.XML「' + d.xml + '」)',
          fix: '写真の小黒板と管理項目のどちらが正しいか確かめ、PHOTO.XML を直してください (写真そのものは編集しないでください)' });
    }
    if (p.exifDate === null) g(p).noExif.push(p);
    if (p.w && p.h) { const px = p.w * p.h; if (px < PIXELS_LOW || px > PIXELS_HIGH) g(p).pix.push(p); }
  }
  const eg = (list: SpecPhoto[], f: (p: SpecPhoto) => string) => list.slice(0, 3).map(f).join('・') + (list.length > 3 ? ' ほか' : '');
  const mp = (p: SpecPhoto) => Math.round((p.w || 0) * (p.h || 0) / 10000) + '万画素';
  for (const [dir, a] of groups) {
    if (a.noExif.length) out.push({ path: dir, level: 'info', msg: 'Exif の撮影日時が無い写真が ' + a.noExif.length + ' 枚あります (' + eg(a.noExif, p => baseOf(p.path || p.name)) + ')。撮影年月日を写真と照らし合わせられません' });
    if (a.pix.length) out.push({ path: dir, level: 'warn', msg: '画素数が目安 (100万〜300万画素程度) を外れる写真が ' + a.pix.length + ' 枚あります (' + eg(a.pix, p => baseOf(p.path || p.name) + ' ' + p.w + '×' + p.h + ' = ' + mp(p)) + ')',
      fix: '小黒板の文字が読める大きさで、100万〜300万画素程度で撮ってください (協議で決めたのなら、そのままでかまいません)' });
  }
  for (const [xml, m] of badDiv) for (const [d, n] of m)
    out.push({ path: xml, level: 'warn', msg: '<写真区分> が写真管理基準の区分にありません (「' + d + '」 ' + n + ' 枚)', fix: '写真区分は ' + PHOTO_DIVISIONS.join('・') + ' のどれかにしてください' });
  // 中身の同じ写真
  const byHash = new Map<string, SpecPhoto[]>();
  const seen = new Set<string>();
  for (const p of photos) if (p.path && p.hash && !seen.has(p.path)) { seen.add(p.path); let a = byHash.get(p.hash); if (!a) byHash.set(p.hash, a = []); a.push(p); }
  for (const list of byHash.values()) {
    if (list.length < 2) continue;
    for (const p of list) {
      // 【変更 0.2141】例に出すのは 3 枚と「ほか」だけなので、先頭の 4 枚から選ぶ (0.2140 は 1 枚ごとに全部から除いた並びを作り、
      //   同じ写真が n 枚あると n の 2 乗。同じ中身の 3 万枚の合成の成果品で 11 秒止まった)。文は同じ
      const others = list.slice(0, 5).filter(q => q !== p);   // 4 枚以上残れば「ほか」が付く (全部から除いたときと同じ)
      out.push({ path: p.path as string, level: 'warn', msg: '中身が同じ写真があります (' + eg(others, q => baseOf(q.path as string)) + ')',
        fix: '同じ写真を 2 回納めていないか確かめてください' });
    }
  }
  return out;
}
