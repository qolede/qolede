// 【追加 0.965】工事写真台帳の印刷 (第 1 段) の、画面に依らない部分。
// 日付の書き方 (和暦西暦併記)・説明欄の項目・部の分け方・ページの組み方・写真の枠の大きさ。
// 仕様は reports/工事写真台帳印刷仕様_0246.md。作者の決定 (2026-12-04): 題は「工事写真台帳」、日付は「2026(R8).12.4」の形、
// 様式はまず 3 枚 (と同じ組みの 2 枚)。6 枚は第 2 段。部に分ける目安は 200 枚。
// ほかの分野を import しない (common の決まり)。

// ---- 日付 ----
// 元号の始まり (その日から)。明治より前は西暦だけにする
const ERAS: [string, number, number, number][] = [
  ['R', 2019, 5, 1], ['H', 1989, 1, 8], ['S', 1926, 12, 25], ['T', 1912, 7, 30], ['M', 1868, 1, 25]
];
/** 年月日から元号の頭文字と年 (R8 など)。分からなければ '' */
export function eraYear(y: number, m: number, d: number): string {
  const key = y * 10000 + m * 100 + d;
  for (const [e, ey, em, ed] of ERAS) {
    if (key >= ey * 10000 + em * 100 + ed) return e + (y - ey + 1);
  }
  return '';
}
/** 日付の文字 (2026-12-04・2026/12/04・2026:12:04 12:00:00・20261204) を年・月・日に。読めなければ null */
export function parseYmd(s: string): { y: number; m: number; d: number } | null {
  const t = String(s || '').trim();
  const m = t.match(/^(\d{4})[-/:.年]\s*(\d{1,2})[-/:.月]\s*(\d{1,2})/) || t.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}
/** 和暦西暦併記: 2026(R8).12.4。読めない日付はそのまま返す */
export function albumDate(s: string): string {
  const p = parseYmd(s);
  if (!p) return String(s || '').trim();
  const e = eraYear(p.y, p.m, p.d);
  return p.y + (e ? '(' + e + ')' : '') + '.' + p.m + '.' + p.d;
}
/** 工期: 2026(R8).4.21 〜 2026(R8).12.19 (片方だけでも出す) */
export function albumPeriod(a: string, b: string): string {
  const x = a ? albumDate(a) : '', y = b ? albumDate(b) : '';
  return x || y ? (x + ' 〜 ' + y).trim() : '';
}

// ---- 説明欄 ----
export interface AlbumLine { k: string; v: string; }
const get = (f: Map<string, string>, ...keys: string[]) => {
  for (const k of keys) { const v = (f.get(k) || '').trim(); if (v) return v; }
  return '';
};
// 同じ名前が繰り返す項目 (施工管理値・施工管理値(2)…) は全部
const all = (fields: [string, string][], tag: string) =>
  fields.filter(([k, v]) => (k === tag || k.startsWith(tag + '(')) && String(v || '').trim()).map(([, v]) => String(v).trim());

/**
 * 写真 1 枚の説明欄の行。fields は PHOTO.XML の項目 ([タグ, 値]、繰り返しは「タグ(2)」)。
 * 標準: No.・工種・写真タイトル・撮影箇所・撮影年月日・施工管理値 (あれば)・説明 (あれば)・代表写真の札。
 * 詳しく: さらに写真区分・提出頻度写真・参考図・ファイル名。
 * exifDate は PHOTO.XML に撮影年月日が無いときの Exif の撮影日時 (「(Exif)」を付ける)
 */
export function albumLines(no: number, fields: [string, string][] | null | undefined, opt: { title?: string; file?: string; exifDate?: string; detail?: boolean }): AlbumLine[] {
  const fl = fields || [];
  const f = new Map(fl.map(([k, v]) => [k, String(v == null ? '' : v)] as [string, string]));
  const out: AlbumLine[] = [{ k: 'No.', v: String(no) }];
  const push = (k: string, v: string) => { if (v) out.push({ k, v }); };
  if (opt.detail) push('写真区分', [get(f, '写真-大分類'), get(f, '写真区分')].filter(Boolean).join(' / '));
  const kind = [get(f, '工種'), get(f, '種別'), get(f, '細別')].filter((v, i, a) => v && a.indexOf(v) === i).join(' / ');
  push('工種', kind);
  push('写真タイトル', get(f, '写真タイトル') || String(opt.title || '').trim() || String(opt.file || ''));
  push('撮影箇所', get(f, '撮影箇所'));
  const d = get(f, '撮影年月日');
  push('撮影年月日', d ? albumDate(d) : opt.exifDate ? albumDate(opt.exifDate) + ' (Exif)' : '');
  all(fl, '施工管理値').forEach(v => push('施工管理値', v));
  push('説明', get(f, '受注者説明文', '請負者説明文'));
  const tags: string[] = [];
  if (get(f, '代表写真') === '1') tags.push('代表写真');
  if (opt.detail && get(f, '提出頻度写真') === '1') tags.push('提出頻度写真');
  if (tags.length) push('区分', tags.join('・'));
  if (opt.detail) {
    const refs = all(fl, '参考図タイトル');
    (refs.length ? refs : all(fl, '参考図ファイル名')).forEach(v => push('参考図', v));
    push('ファイル名', String(opt.file || ''));
  }
  return out;
}

// ---- 部に分ける ----
/**
 * 写真の並び (分類の見出しの列) を、目安 size 枚の部に分ける。分類の切れ目で切るが、目安の 3/4 まで (3/4 を含む) に切れ目が無ければ
 * 目安の枚数で切る。返すのは各部の [始め, 終わり) の番号。size 以下なら 1 部
 */
export function albumParts(heads: string[][], size: number): [number, number][] {
  const n = heads.length;
  if (n <= size || size < 1) return [[0, n]];
  const key = (i: number) => heads[i].join('\u0001');
  const out: [number, number][] = [];
  let s = 0;
  while (n - s > size) {
    let cut = s + size;
    for (let i = s + size; i >= s + Math.ceil(size * 3 / 4); i--) {
      if (key(i) !== key(i - 1)) { cut = i; break; }
    }
    out.push([s, cut]);
    s = cut;
  }
  out.push([s, n]);
  return out;
}

// ---- ページの組み方 ----
export type AlbumCls = 'head' | 'break' | 'none';
interface AlbumSlot { i: number; head: string | null; }
export interface AlbumPage { cover?: boolean; slots: AlbumSlot[]; }
/**
 * 1 部のページの並び (pagePlan)。items は写真ごとの分類の見出しの列。per は 1 ページの枚数。
 * cls: head = 分類が変わる所に見出し、break = 分類ごとに改ページ (見出しも付ける)、none = 見出しなし。
 * 見出しは、その分類の最初の写真と同じコマに付ける (ページの最後に見出しだけが残らない)。
 * 最後のページの余った枠は、slots に入れない (描く側が枠の線だけ描く)
 */
export function albumPlan(items: string[][], per: number, cls: AlbumCls, cover: boolean, start = 0): AlbumPage[] {
  const pages: AlbumPage[] = [];
  if (cover) pages.push({ cover: true, slots: [] });
  let cur: AlbumPage | null = null;
  let prev: string | null = null;
  items.forEach((h, k) => {
    const key = h.join(' / ');
    const changed = k === 0 ? !!key : key !== prev;
    if (!cur || cur.slots.length >= per || (cls === 'break' && changed && cur.slots.length)) {
      cur = { slots: [] };
      pages.push(cur);
    }
    cur.slots.push({ i: start + k, head: cls !== 'none' && changed && key ? key : null });
    prev = key;
  });
  return pages;
}
// 本文の大きさ (A4 縦、余白 上 14・下 12・左 15・右 10 mm)。ページの高さは画面の CSS (.pa-page) と同じ 296.4 mm (改ページのはみ出しよけ) なので、本文は 270.4 mm
export const ALBUM_PAGE = { W: 210, H: 297, TOP: 14, BOTTOM: 12, LEFT: 15, RIGHT: 10, BODY_W: 185, BODY_H: 270.4, GAP: 4, HEAD: 6 };
/** 1 ページの写真の枠の大きさ (mm)。見出しの行の数 heads だけ枠を小さくして、1 ページの枚数を保つ。説明欄の幅も返す */
export function albumFrame(per: number, heads: number): { w: number; h: number; desc: number } {
  const P = ALBUM_PAGE;
  const maxH = per === 2 ? 102 : 84;
  // 切り捨てて、丸めで本文の高さを超えないようにする
  const h = Math.floor(Math.min(maxH, (P.BODY_H - (per - 1) * P.GAP - heads * P.HEAD) / per) * 100) / 100;
  const w = Math.round(h * 4 / 3 * 100) / 100;
  return { w, h, desc: Math.round((P.BODY_W - w - P.GAP) * 100) / 100 };
}
/** 縮めた写真の幅・高さ (画素)。枠 (mm) に収まる大きさを dpi で。元より大きくはしない */
export function albumPixels(iw: number, ih: number, frameW: number, frameH: number, dpi: number): { w: number; h: number } {
  const fw = frameW / 25.4 * dpi, fh = frameH / 25.4 * dpi;
  const k = Math.min(1, fw / Math.max(1, iw), fh / Math.max(1, ih));
  return { w: Math.max(1, Math.round(iw * k)), h: Math.max(1, Math.round(ih * k)) };
}

// 【追加 0.990】撮影日順・ファイル名順でも先頭に置く写真区分 (検査でまず見る写真)。分類の見出しのどれかがこれなら 0、ほかは 1
const ALBUM_FIRST_CLASS = '着手前及び完成写真';
export function albumFirstKey(heads: string[]): number {
  return heads.some(h => String(h).replace(/および/g, '及び').replace(/\s+/g, '') === ALBUM_FIRST_CLASS) ? 0 : 1;
}

// ---- 【追加 0.3052】台帳に載せる写真を 1 枚ずつ選ぶ (見送り・未実装の提案のまとめ_2401 の 3、他の電子納品ビューアにある機能_1011 の C2) ----
/** 選んだ写真を残す鍵 (成果品ごと。一番上のフォルダの名前と工事名称・業務名称。検査の印 common/inspect-marks の鍵と同じ見分け方) */
export function albumPickKey(folder: string, name: string): string {
  return 'qolede-album-pick:' + String(folder || '').normalize('NFC') + '|' + String(name || '').normalize('NFC').replace(/\s+/g, ' ').trim();
}
/** 残した選びを読む (壊れた記録・文字でない値は捨てる) */
export function parseAlbumPicks(raw: string | null): Set<string> {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []);
  } catch { return new Set(); }
}
/** 写真を分類 (見出しの並び) ごとにまとめる。並びは元のまま。key は見出しを / でつないだもの (無ければ '') */
export function albumGroups<T extends { heads: string[] }>(items: T[]): { key: string; items: T[] }[] {
  const out: { key: string; items: T[] }[] = [];
  for (const t of items) {
    const key = t.heads.filter(Boolean).join(' / ');
    const last = out[out.length - 1];
    if (last && last.key === key) last.items.push(t); else out.push({ key, items: [t] });
  }
  return out;
}
