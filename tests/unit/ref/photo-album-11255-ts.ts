// 【追加 0.11255】0.11254 までの photo-album.ts の凍結 (日付・和暦・部の分け方・ページの割り付け・枠の大きさ・縮めた大きさ・番号の並びが TypeScript だった版)。
// rust/kernels/src/delivery/photo_album.rs と wasm-kernels-11255 が比べる。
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
// 【変更 0.3443】巻末の参考図のページ (ref: 参考図の番号、refTable: 対応表の [始め, 終わり)) も同じ並びに入れる
export interface AlbumPage { cover?: boolean; slots: AlbumSlot[]; ref?: number; refTable?: [number, number]; }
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
  const { w, h, desc } = albumFrameRight({ per, cols: 1, rows: per, desc: 'right', label: '' }, 'A4-port', heads);
  return { w, h, desc };
}

// ---- 【追加 0.3443】第 2 段: 用紙 (A4 横・A3)・様式 (4・6・12 枚、説明は下)・巻末の参考図・説明の手直し ----
// 仕様 reports/工事写真台帳印刷仕様_0246.md の 9 章の第 2 段。余白は A4 縦と同じ (上 14・下 12・左 15・右 10 mm)
export const ALBUM_PAPERS: Record<string, { W: number; H: number; label: string }> = {
  'A4-port': { W: 210, H: 297, label: 'A4 縦' }, 'A4-land': { W: 297, H: 210, label: 'A4 横' },
  'A3-port': { W: 297, H: 420, label: 'A3 縦' }, 'A3-land': { W: 420, H: 297, label: 'A3 横' }
};
/** 様式: 1 ページの枚数・列・段・説明の置き場 (right = 写真の右、below = 写真の下) */
export interface AlbumForm { per: number; cols: number; rows: number; desc: 'right' | 'below'; label: string; }
/** 用紙ごとに選べる様式 (先頭が既定) */
export function albumForms(paper: string): AlbumForm[] {
  // 様式 1 つ (1 ページの枚数・列・段・説明の置き場所・名前)
  const F = (per: number, cols: number, rows: number, desc: 'right' | 'below', label: string): AlbumForm => ({ per, cols, rows, desc, label });
  if (paper === 'A4-land') return [F(3, 3, 1, 'below', '1 ページ 3 枚 (横に 3 枚、説明は下)'), F(6, 3, 2, 'below', '1 ページ 6 枚 (3 列 × 2 段、説明は下)')];
  if (paper === 'A3-land') return [F(6, 2, 3, 'right', '1 ページ 6 枚 (A4 縦の 3 枚を左右に 2 つ、見開き)'), F(4, 2, 2, 'right', '1 ページ 4 枚 (A4 縦の 2 枚を左右に 2 つ、見開き)'),
    F(12, 4, 3, 'below', '1 ページ 12 枚 (4 列 × 3 段、説明は下)')];
  return [F(3, 1, 3, 'right', '1 ページ 3 枚 (写真の右に説明)'), F(2, 1, 2, 'right', '1 ページ 2 枚 (写真の右に説明)'),
    F(6, 2, 3, 'below', '1 ページ 6 枚 (2 列 × 3 段、説明は下)'), F(4, 2, 2, 'below', '1 ページ 4 枚 (2 列 × 2 段、説明は下)')];
}
/** 用紙と枚数から様式 (無ければその用紙の既定) */
export function albumForm(paper: string, per: number): AlbumForm {
  const fs = albumForms(paper);
  return fs.find(f => f.per === per) || fs[0];
}
/** 用紙の大きさと本文の大きさ (mm)。ページの高さは 0.6 mm 低くする (改ページのはみ出しよけ、A4 縦の 296.4 mm と同じ) */
export function albumPaper(paper: string) {
  const p = ALBUM_PAPERS[paper] || ALBUM_PAPERS['A4-port'];
  const P = ALBUM_PAGE;
  return { W: p.W, H: p.H, pageH: p.H - 0.6, BODY_W: p.W - P.LEFT - P.RIGHT, BODY_H: p.H - 0.6 - P.TOP - P.BOTTOM };
}
const COL_GAP = 8;   // 見開きの左右の間 (mm)
/** 写真の右に説明を置く様式の枠。列の幅が A4 縦の本文 (185 mm) と違えば、枠の上限もその比で変える。heads は 1 列の中の見出しの数のいちばん多いもの */
export function albumFrameRight(form: AlbumForm, paper: string, heads: number): { w: number; h: number; desc: number; colW: number } {
  const P = ALBUM_PAGE, B = albumPaper(paper);
  const colW = (B.BODY_W - (form.cols - 1) * COL_GAP) / form.cols;
  const maxH = (form.rows === 2 ? 102 : 84) * colW / P.BODY_W;
  // 切り捨てて、丸めで本文の高さを超えないようにする
  const h = Math.floor(Math.min(maxH, (B.BODY_H - (form.rows - 1) * P.GAP - heads * P.HEAD) / form.rows) * 100) / 100;
  const w = Math.round(h * 4 / 3 * 100) / 100;
  return { w, h, desc: Math.round((colW - w - P.GAP) * 100) / 100, colW: Math.round(colW * 100) / 100 };
}
/** 写真の下に説明を置く様式の 1 つのこま: こまの幅 cw、写真の枠 w × h、説明の高さ descH、見出しの帯 band。
 *  説明が 30 mm より低いときは短い説明 (No.・撮影年月日・工種・題・撮影箇所の 4 行、仕様 4-3) にする (short) */
export function albumFrameBelow(form: AlbumForm, paper: string, withHead: boolean): { cw: number; w: number; h: number; descH: number; band: number; short: boolean } {
  const P = ALBUM_PAGE, B = albumPaper(paper);
  const cw = (B.BODY_W - (form.cols - 1) * P.GAP) / form.cols;
  const rowH = (B.BODY_H - (form.rows - 1) * P.GAP) / form.rows;
  const band = withHead ? P.HEAD : 0;
  const MIN_DESC = 16;   // 4 行 (8 pt)
  const h = Math.floor(Math.min(cw * 3 / 4, rowH - MIN_DESC - band - 1) * 100) / 100;
  const w = Math.round(Math.min(cw, h * 4 / 3) * 100) / 100;
  const descH = Math.floor((rowH - h - band - 1) * 100) / 100;
  return { cw: Math.floor(cw * 100) / 100, w, h, descH, band, short: descH < 30 };
}
/** 短い説明 (下に置く様式): No. と撮影年月日を 1 行に、工種・写真タイトル・撮影箇所。参考図の番号は No. の行の後ろに */
export function albumShortLines(lines: AlbumLine[], refLabels: string[] = []): AlbumLine[] {
  const v = (k: string) => (lines.find(l => l.k === k) || { v: '' }).v;
  const head = [v('No.') ? 'No.' + v('No.') : '', v('撮影年月日'), refLabels.length ? '参考図 ' + refLabels.join('・') : ''].filter(Boolean).join('　');
  const out: AlbumLine[] = [{ k: '', v: head }];
  for (const k of ['工種', '写真タイトル', '撮影箇所']) if (v(k)) out.push({ k, v: v(k) });
  return out;
}
/** 写真の参考図 (PHOTO.XML の参考図情報: 参考図ファイル名・参考図タイトルの組) を並びのとおりに */
export function albumRefPairs(fields: [string, string][] | null | undefined): { name: string; title: string }[] {
  const out: { name: string; title: string }[] = [];
  for (const [k, v0] of fields || []) {
    const v = String(v0 == null ? '' : v0).trim();
    const tag = k.replace(/\(\d+\)$/, '');
    if (tag === '参考図ファイル名') { if (v) out.push({ name: v, title: '' }); }
    else if (tag === '参考図タイトル' && v) {
      const last = out[out.length - 1];
      if (last && !last.title) last.title = v; else out.push({ name: '', title: v });
    }
  }
  return out.filter(r => r.name);
}
export interface AlbumRef { id: string; label: string; name: string; title: string; photos: number[]; }
/** 巻末の参考図の一覧: 同じ図 (id が同じ) は 1 回だけ、出てきた順に R-01・R-02… (100 枚以上は R-001…)。photos は関連写真の No. */
export function albumRefList(items: { no: number; refs: { id: string; name: string; title: string }[] }[]): { refs: AlbumRef[]; byNo: Map<number, string[]> } {
  const map = new Map<string, AlbumRef>();
  const order: AlbumRef[] = [];
  for (const it of items) for (const r of it.refs) {
    let a = map.get(r.id);
    if (!a) { a = { id: r.id, label: '', name: r.name, title: r.title, photos: [] }; map.set(r.id, a); order.push(a); }
    if (!a.title && r.title) a.title = r.title;
    if (a.photos[a.photos.length - 1] !== it.no) a.photos.push(it.no);
  }
  const width = order.length >= 100 ? 3 : 2;
  order.forEach((a, k) => { a.label = 'R-' + String(k + 1).padStart(width, '0'); });
  const byNo = new Map<number, string[]>();
  for (const a of order) for (const no of a.photos) { const l = byNo.get(no) || []; if (!l.includes(a.label)) l.push(a.label); byNo.set(no, l); }
  return { refs: order, byNo };
}
/** No. の並びを「1〜3、5、8〜9」の形に (並べ替えて、続く番号はまとめる) */
export function albumNoRanges(nos: number[]): string {
  const a = Array.from(new Set(nos)).sort((x, y) => x - y);
  const out: string[] = [];
  for (let i = 0; i < a.length;) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i + 1 ? a[i] + '〜' + a[j] : j === i + 1 ? a[i] + '、' + a[j] : String(a[i]));
    i = j + 1;
  }
  return out.join('、');
}
/** 巻末のページ: 先に対応表 (rowsPerPage 件ずつ)、続けて参考図を 1 枚ずつ */
export function albumRefPages(nRefs: number, rowsPerPage: number): AlbumPage[] {
  if (nRefs <= 0) return [];
  const pages: AlbumPage[] = [];
  const per = Math.max(1, rowsPerPage);
  for (let s = 0; s < nRefs; s += per) pages.push({ slots: [], refTable: [s, Math.min(nRefs, s + per)] });
  for (let k = 0; k < nRefs; k++) pages.push({ slots: [], ref: k });
  return pages;
}
/** 説明の手直しの文字 (1 行に「項目: 値」) と行の行き来。No. の行は手直しの外 (いつも付ける) */
export function albumEditText(lines: AlbumLine[]): string {
  return lines.filter(l => l.k !== 'No.').map(l => (l.k ? l.k + ': ' : '') + l.v).join('\n');
}
export function albumEditLines(no: number, text: string): AlbumLine[] {
  const out: AlbumLine[] = [{ k: 'No.', v: String(no) }];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const t = raw.trim();
    if (!t) continue;
    const m = t.match(/^([^:：]{1,12})[:：]\s*(.*)$/);
    out.push(m ? { k: m[1].trim(), v: m[2] } : { k: '', v: t });
  }
  return out;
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
  return heads.some(h => String(h).replaceAll('および', '及び').replace(/\s+/g, '') === ALBUM_FIRST_CLASS) ? 0 : 1;
}

// ---- 【追加 0.3472】台帳に載せる写真を 1 枚ずつ選ぶ (見送り・未実装の提案のまとめ_2401 の 3、他の電子納品ビューアにある機能_1011 の C2) ----
/** 選んだ写真を残す鍵 (成果品ごと。一番上のフォルダの名前と工事名称・業務名称。検査の印 common/delivery/inspect-marks の鍵と同じ見分け方) */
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
