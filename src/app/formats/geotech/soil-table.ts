// =================================================================================================
// 【追加 0.543】土質試験結果一覧表データ (SOILTESTLIST、ST0100〜ST0500) と、データシート交換用データ (A1202_04 など) の表 (SoilTable。TextView の「表」)
//
// 地質・土質調査成果電子納品要領の付属資料の XML を、木ではなく表で読めるようにする。
//   ・一覧表: 試料 1 つを 1 行に。列は実際に値のある項目だけ。繰り返す試験 (せん断・圧密など) は 1 つの欄に改行で重ねる。
//   ・データシート: 試験の種類が約 70 あり DTD がそれぞれ違うので、種類ごとの列は決めず、要素の並びから組み立てる。
//     1 つきりの項目は「項目 値」の表、繰り返す要素は 1 行 1 件の表にする。グラフは数えるだけ (描かない)。
//   ・中身はすべて textContent で入れる (HTML として読まない)。
// 画面の外の部品を読まない。
// =================================================================================================
import { htmlEl } from '../../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { takeResult, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.10945】
// 【変更 0.10945】XML の読み (DOMParser の代わり)・様式の版 (DTD_version と DOCTYPE)・項目の単位・一覧表の列と行・データシートの塊は
//   rust/kernels の soil.rs (0.10944 までの TypeScript は tests/unit/ref/soil-table-ts.ts)。ここは返った JSON で表の要素を作るだけ

export type SoilKind = 'list' | 'sheet';   // 土質試験の XML の区分 (一覧表・データシート)

interface SoilColumn { group: string; key: string; label: string; unit: string }   // 一覧表の列 1 つ
export interface SoilList { head: [string, string][]; cols: SoilColumn[]; rows: string[][]; notes: string[] }   // 土質試験結果の一覧表
export interface SheetBlock { title: string; kv: [string, string][]; table?: { cols: string[]; rows: string[][] }; blocks: SheetBlock[] }   // データシートのまとまり 1 つ (項目・表・中のまとまり)
/* 【追加 0.10945】rust/kernels の soil_read が返す形 (一覧表は ver = 様式の版 (分からなければ 0)、データシートは graphs = 表にしないグラフの数) */
export type SoilRead =
  | ({ kind: 'list'; ver: number; comments: string[] } & SoilList)
  | { kind: 'sheet'; name: string; head: [string, string][] | null; block: SheetBlock | null; graphs: number; comments: string[] };

/* 【追加 0.10945】土質試験の XML の文字を読む。XML として読めない (壊れている・根が無い) ときは null */
export function readSoil(text: string): SoilRead | null {
  return withKernels((k, put) => {
    const u16 = new Uint16Array(text.length);
    for (let i = 0; i < text.length; i++) u16[i] = text.charCodeAt(i);
    const w = put(new Uint8Array(u16.buffer));
    if (k.soil_read(w.ptr, text.length) !== 0) return null;
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as SoilRead;
  });
}

export const SoilTable = {
  host: null as HTMLElement | null,
  wrap: null as HTMLElement | null,
  fontSize: 13,
  /* 先頭の文字から種類を見分ける (DOCTYPE の DTD の名前か、根の要素) */
  kindOf(head: string): SoilKind | null {
    if (/<!DOCTYPE\s+SOILTESTLIST\b|<SOILTESTLIST\b/.test(head)) return 'list';
    if (/SYSTEM\s+["'][AB]\d{4}_\d{2}\.DTD["']/i.test(head)) return 'sheet';
    return null;
  },
  // 土質試験の XML を読んで表を出す (一覧表か各試験のデータシートかで分ける)
  show(host: HTMLElement, text: string): string[] {
    SoilTable.dispose();
    host.textContent = '';
    host.classList.add('md-map');
    SoilTable.host = host;
    const m = readSoil(text);
    const wrap = htmlEl('div', 'sl-wrap');
    wrap.style.fontSize = SoilTable.fontSize + 'px';
    host.appendChild(wrap);
    SoilTable.wrap = wrap;
    if (!m) {
      wrap.appendChild(htmlEl('div', 'ifc-msg', 'XML として読み取れませんでした。「文字」で中身を見られます。'));
      return [];
    }
    return m.kind === 'list' ? SoilTable.list(wrap, m) : SoilTable.sheet(wrap, m);
  },
  headBox(pairs: [string, string][]) {   // 名前と値の並びの欄を作る
    const box = htmlEl('div', 'sl-head');
    for (const [k, v] of pairs) {
      const d = htmlEl('div');
      d.append(htmlEl('b', '', k), document.createTextNode(' ' + v));
      box.appendChild(d);
    }
    return box;
  },
  // 土質試験結果一覧表を表にする
  list(wrap: HTMLElement, m: SoilRead & { kind: 'list' }): string[] {
    wrap.appendChild(htmlEl('h3', 'sl-title', '土質試験結果一覧表'));
    wrap.appendChild(SoilTable.headBox(m.head));
    const t = htmlEl('table', 'sl-t');
    const thead = htmlEl('thead');
    const r1 = htmlEl('tr'), r2 = htmlEl('tr');
    let prev = '', cur: HTMLTableCellElement | null = null;
    for (const c of m.cols) {
      if (c.group !== prev) {
        cur = htmlEl('th', 'sl-g', c.group) as HTMLTableCellElement;
        cur.colSpan = 1;
        cur.scope = 'colgroup';
        r1.appendChild(cur);
        prev = c.group;
      } else if (cur) cur.colSpan++;
      const th = htmlEl('th', '', c.label.replaceAll('_', ' ')) as HTMLTableCellElement;
      th.scope = 'col';
      if (c.unit) { th.appendChild(htmlEl('br')); th.appendChild(htmlEl('span', 'sl-u', c.unit)); }
      r2.appendChild(th);
    }
    thead.append(r1, r2);
    const tb = htmlEl('tbody');
    for (const row of m.rows) {
      const tr = htmlEl('tr');
      for (const v of row) tr.appendChild(htmlEl('td', /^[-+.\dEe\n]+$/.test(v) ? 'sl-num' : '', v));
      tb.appendChild(tr);
    }
    t.append(thead, tb);
    const scroller = htmlEl('div', 'sl-scroll');
    scroller.appendChild(t);
    wrap.appendChild(scroller);
    SoilTable.comments(wrap, m.comments);
    return m.notes;
  },
  // 試験のデータシート (標題・位置・各ブロック) を表にする。グラフは表にしない
  sheet(wrap: HTMLElement, m: SoilRead & { kind: 'sheet' }): string[] {
    wrap.appendChild(htmlEl('h3', 'sl-title', m.name));
    if (m.head) wrap.appendChild(SoilTable.headBox(m.head));
    if (m.block) SoilTable.block(wrap, m.block, 0);
    else wrap.appendChild(htmlEl('div', 'sl-note', '試験情報が入っていません'));
    SoilTable.comments(wrap, m.comments);
    return m.graphs ? ['グラフ ' + m.graphs + ' 件は表にしていません (「整形」の木で値を見られます)'] : [];
  },
  // コメント (根の直下のコメントの要素の文字)
  comments(wrap: HTMLElement, comments: string[]) {
    if (comments.length) { wrap.appendChild(htmlEl('h4', 'sl-sec', 'コメント')); for (const s of comments) wrap.appendChild(htmlEl('p', 'sl-note', s)); }
  },
  // データシートの 1 ブロック (見出し・名前と値・表・中のブロック) を書く
  block(parent: HTMLElement, b: SheetBlock, depth: number) {
    if (b.title) parent.appendChild(htmlEl('h4', 'sl-sec sl-d' + Math.min(depth, 3), b.title.replaceAll('_', ' ')));
    if (b.kv.length) {
      const t = htmlEl('table', 'sl-t sl-kv');
      const tb = htmlEl('tbody');
      for (const [k, v] of b.kv) {
        const tr = htmlEl('tr');
        const th = htmlEl('th', '', k.replaceAll('_', ' ')) as HTMLTableCellElement;
        th.scope = 'row';
        tr.append(th, htmlEl('td', '', v));
        tb.appendChild(tr);
      }
      t.appendChild(tb);
      parent.appendChild(t);
    }
    if (b.table) {
      const t = htmlEl('table', 'sl-t');
      const thead = htmlEl('thead');
      const hr = htmlEl('tr');
      for (const c of b.table.cols) { const th = htmlEl('th', '', c.replaceAll('_', ' ')) as HTMLTableCellElement; th.scope = 'col'; hr.appendChild(th); }
      thead.appendChild(hr);
      const tb = htmlEl('tbody');
      for (const row of b.table.rows) {
        const tr = htmlEl('tr');
        for (const v of row) tr.appendChild(htmlEl('td', /^[-+.\dEe]+$/.test(v) ? 'sl-num' : '', v));
        tb.appendChild(tr);
      }
      t.append(thead, tb);
      const scroller = htmlEl('div', 'sl-scroll');
      scroller.appendChild(t);
      parent.appendChild(scroller);
    }
    for (const k of b.blocks) SoilTable.block(parent, k, depth + 1);
  },
  zoomBy(f: number) {   // 文字の大きさを変える (9〜32)
    const s = Math.round(SoilTable.fontSize * f);
    SoilTable.fontSize = Math.max(9, Math.min(32, s === SoilTable.fontSize ? s + (f > 1 ? 1 : -1) : s));
    if (SoilTable.wrap) SoilTable.wrap.style.fontSize = SoilTable.fontSize + 'px';
  },
  fit() {   // 文字の大きさを元に戻す
    SoilTable.fontSize = 13;
    if (SoilTable.wrap) SoilTable.wrap.style.fontSize = '13px';
  },
  dispose() {   // 土質試験の表を片付ける
    if (SoilTable.host) SoilTable.host.classList.remove('md-map');
    SoilTable.host = null;
    SoilTable.wrap = null;
  }
};
