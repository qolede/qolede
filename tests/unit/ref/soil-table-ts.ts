// 【0.10945】0.10944 までの src/app/formats/geotech/soil-table.ts を凍結したもの (読みは rust/kernels の soil.rs に移した。突き合わせ用)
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
import { htmlEl } from '../../../src/common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { xmlParserError } from '../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
// 【0.10945】凍結: 0.10944 の geodeticName (src/common/soil-test-codes.ts) を写した
function geodeticName(code: string): string {
  const c = String(code || '').trim();
  if (!c) return '';
  const two: Record<string, string> = { '00': '日本測地系 (旧)', '01': '世界測地系 (JGD2000)', '02': '世界測地系 (JGD2011)', '03': '世界測地系 (JGD2024)' };
  if (two[c]) return two[c] + ' [' + c + ']';
  if (c === '0') return '日本測地系 (旧) [0]';
  if (c === '1') return '世界測地系 [1]';
  if (c === '2') return '世界測地系 (JGD2011) [2]';
  if (c === '3') return '世界測地系 (JGD2024) [3]';
  return 'コード ' + c + ' (要領の表にありません)';
}
const kids = (e: Element) => Array.from(e.children);
const kid = (e: Element | null | undefined, name: string) => (e ? kids(e).find(c => c.localName === name) : undefined) || null;
const val = (e: Element | null | undefined, name: string) => { const k = kid(e, name); return k ? (k.textContent || '').trim() : ''; };

export type SoilKind = 'list' | 'sheet';

// 一覧表の項目の単位 (ST の様式)。版で変わった透水係数と密度は unitOf で見分ける
const UNITS: Record<string, string> = {
  自然含水比: '%', 飽和度: '%', 石分: '%', 礫分: '%', 砂分: '%', シルト分: '%', 粘土分: '%', 細粒分: '%', 最大粒径: 'mm', D50: 'mm', D10: 'mm',
  液性限界: '%', 塑性限界: '%', 塑性指数: '', 圧密降伏応力: 'kN/m²', 体積圧縮係数: 'm²/kN', 圧密係数: 'cm²/d', 圧力範囲: 'kN/m²',
  一軸圧縮強さ: 'kN/m²', 破壊ひずみ: '%', せん断強さ_全応力: 'kN/m²', せん断抵抗角_全応力: '°', せん断強さ_有効応力: 'kN/m²', せん断抵抗角_有効応力: '°',
  最適含水比: '%', 膨張比: '%', 貫入試験後含水比: '%', 平均CBR: '%', 修正CBR: '%', 締固め度: '%', コーン指数qc: 'kN/m²', 上端深度: 'm', 下端深度: 'm'
};
const DENSITY = /^(湿潤密度|乾燥密度|土粒子密度|最大乾燥密度)$/;
// 【変更 0.695】ver が 0 (版が分からない) のときは、版で変わる単位を出さない (古い単位を決め打ちしない。0.653 のレビューの X48)
export function soilUnit(name: string, ver: number) {
  if (DENSITY.test(name)) return !ver ? '' : ver >= 5 ? 'Mg/m³' : 'g/cm³';   // R8.2 (ST0500) から Mg/m³
  if (name === '透水係数') return !ver ? '' : ver >= 4 ? 'm/s' : 'cm/s';     // ST0400 から m/s
  return (Object.hasOwn(UNITS, name) && UNITS[name]) || '';   // 【修正 0.948】ファイルの中の名前で表を引くときは、表そのものの名前だけを見る (constructor・toString などを拾わない。0802 の A5 と同じ種類)
}

interface SoilColumn { group: string; key: string; label: string; unit: string }
export interface SoilList { head: [string, string][]; cols: SoilColumn[]; rows: string[][]; notes: string[] }

/** 一覧表の中身を、表にできる形にする */
// 【追加 0.695】様式の版。DTD_version が無ければ DOCTYPE の DTD の名前 (ST0500.DTD → 5.00) から。0.680 までは無いと 0 とみて、
// 透水係数に古い単位 cm/s を付けていた (DTD の既定の版は 5.00。0.653 のレビューの X48)
export function soilVersion(root: Element): number {
  const v = parseFloat(root.getAttribute('DTD_version') || '');
  if (v > 0) return v;
  const doc = root.ownerDocument, sys = (doc?.doctype && doc.doctype.systemId) || '';
  const m = /ST(\d)(\d{3})\.DTD/i.exec(sys);
  return m ? Number(m[1] + m[2].slice(0, 1)) + Number(m[2].slice(1)) / 100 : 0;
}
// 【追加 0.695】-1 が決まった意味を持つ項目 (R8.2 付属資料6 の記入方法 (28)〜(32))。表には意味を出す (0.680 のレビューの土質表の算定不能と NP)
const SENTINEL: Record<string, string> = { D50: '算定不能', D10: '算定不能', 均等係数: '算定不能', 液性限界: 'NP', 塑性限界: 'NP', 塑性指数: 'NP' };
// 土質試験結果一覧表の XML から見出しと試料ごとの値を読む (-1 などの決まった値は意味の文字に)
export function readSoilList(root: Element): SoilList {
  const ver = soilVersion(root);
  const title = kid(root, '標題情報');
  const pos = kid(title, '位置情報') || title;
  const head: [string, string][] = [];
  // 見出しの表に 1 行 (値が空なら足さない)
  const add = (k: string, v: string) => { if (v) head.push([k, v]); };
  for (const k of ['調査名', '整理年月日', '土質試験責任者', '整理担当者', '調査業者名', '発注機関名称', '試験機関名称']) add(k, val(title, k));
  add('地点名', val(pos, '地点名')); add('フォルダ名', val(pos, 'フォルダ名'));
  // 度・分・秒の要素を 度°分′秒″ の字に
  const dms = (n: string) => { const d = kid(pos, n); return d ? val(d, n + '_度') + '°' + val(d, n + '_分') + '′' + val(d, n + '_秒') + '″' : ''; };
  add('経度', dms('経度')); add('緯度', dms('緯度'));
  add('測地系', geodeticName(val(pos, '測地系')));   // 【追加 0.3442】
  add('標高', val(pos, '標高') ? val(pos, '標高') + ' m (T.P.)' : '');   // 【変更 0.3442】標高の基準 (要領は T.P. で書く決まり)
  const local = kids(pos || root).filter(c => c.localName === 'ローカル座標').map(c => val(c, '座標定義') + '=' + val(c, '座標')).filter(s => s !== '=').join('、');
  add('ローカル座標', local);

  const tests = kids(root).filter(c => c.localName === '試験情報');
  // 列を、出てきた順に集める (入れ子はたどって葉にする)
  const cols = new Map<string, SoilColumn>();
  const rowsCells: Map<string, string[]>[] = [];
  // 【変更 0.695】繰り返す試験 (せん断を 2 件など) は、何件目かの位置に値を置く。0.680 までは値のあるものだけを詰めたので、
  // 2 件目にしか無い値が 1 件目の条件と並んで見えた (0.653 のレビューの X47)
  const walk = (e: Element, group: string, prefix: string, sink: Map<string, string[]>, at: number) => {
    const ch = kids(e);
    if (!ch.length) {
      let v = (e.textContent || '').trim();
      if (!v) return;
      if (v === '-1' && Object.hasOwn(SENTINEL, e.localName)) v = SENTINEL[e.localName];   // 【修正 0.948】表そのものの名前だけ
      const key = group + '/' + prefix + e.localName;
      if (!cols.has(key)) cols.set(key, { group, key, label: e.localName, unit: soilUnit(e.localName, ver) });
      let a = sink.get(key);
      if (!a) sink.set(key, a = []);
      while (a.length < at) a.push('');
      a[at] = a[at] ? a[at] + ' ' + v : v;
      return;
    }
    for (const c of ch) walk(c, group, prefix, sink, at);
  };
  for (const t of tests) {
    const sink = new Map<string, string[]>();
    const seen = new Map<string, number>();   // 【追加 0.695】同じ名前の試験が何件目か
    for (const g of kids(t)) {
      if (g.localName === 'その他') {   // 項目名と試験値の組は、項目名を列にする
        const nm = val(g, '項目名'), v = val(g, '試験値');
        if (!nm && !v) continue;
        const key = 'その他/' + nm;
        if (!cols.has(key)) cols.set(key, { group: 'その他', key, label: nm || '(項目名なし)', unit: '' });
        const a = sink.get(key);
        if (a) a.push(v); else sink.set(key, [v]);
      } else {
        const at = seen.get(g.localName) || 0;
        seen.set(g.localName, at + 1);
        walk(g, g.localName, '', sink, at);
      }
    }
    rowsCells.push(sink);
  }
  // 試料の列は左に寄せる (出てきた順のままだと、最初の試料に無い項目が右へ飛ぶ)
  const order = ['試料情報', '分類', '一般', '粒度', 'コンシステンシー特性', '圧密', '一軸圧縮', 'せん断', '締固め', 'CBR', 'コーン指数', '透水', 'その他'];
  const rank = (g: string) => { const i = order.indexOf(g); return i < 0 ? order.length : i; };
  const list = Array.from(cols.values()).map((c, i) => ({ c, i })).sort((a, b) => rank(a.c.group) - rank(b.c.group) || a.i - b.i).map(x => x.c);
  const rows = rowsCells.map(s => list.map(c => (s.get(c.key) || []).join('\n')));
  const notes: string[] = [];
  if (!tests.length) notes.push('試験情報が入っていません');
  if (!ver) notes.push('様式の版が分からないため、透水係数・密度の単位は出していません');   // 【追加 0.695】X48
  return { head, cols: list, rows, notes };
}

export interface SheetBlock { title: string; kv: [string, string][]; table?: { cols: string[]; rows: string[][] }; blocks: SheetBlock[] }

/** データシートの要素の並びを、見出しつきの塊にする */
export function readSheetBlock(e: Element, title: string, graphs: { n: number }): SheetBlock {
  const b: SheetBlock = { title, kv: [], blocks: [] };
  const groups: [string, Element[]][] = [];
  for (const c of kids(e)) {
    if (c.localName === 'グラフ') { graphs.n++; continue; }
    const g = groups.find(x => x[0] === c.localName);
    if (g) g[1].push(c); else groups.push([c.localName, [c]]);
  }
  for (const [name, list] of groups) {
    const leaf = list.every(c => !c.children.length);
    if (leaf) {
      const vs = list.map(c => (c.textContent || '').trim()).filter(Boolean);
      if (vs.length) b.kv.push([name, vs.join(', ')]);
      continue;
    }
    if (list.length === 1) { b.blocks.push(readSheetBlock(list[0], name, graphs)); continue; }
    const flat = list.every(c => isFlat(c));
    if (flat) {
      const t = flatTable(list);
      if (t.rows.length) b.blocks.push({ title: name + ' (' + list.length + ' 件)', kv: [], blocks: [], table: t });
    } else {
      list.forEach((c, i) => b.blocks.push(readSheetBlock(c, name + ' ' + (i + 1), graphs)));
    }
  }
  return b;
}
// 1 行に畳める (同じ名前の要素を内側に繰り返さない)
function isFlat(e: Element): boolean {
  const names = new Set<string>();
  for (const c of kids(e)) {
    if (c.localName === 'グラフ') return false;
    if (names.has(c.localName) && c.children.length) return false;
    names.add(c.localName);
    if (c.children.length && !isFlat(c)) return false;
  }
  return true;
}
// 要素の並びを、入れ子を「親_子」の列名に平らにした表にする
function flatTable(list: Element[]) {
  const cols: string[] = [];
  const rows = list.map(e => {
    const m = new Map<string, string[]>();
    const walk = (x: Element, p: string) => {
      for (const c of kids(x)) {
        if (c.children.length) { walk(c, p + c.localName + ' '); continue; }
        const k = p + c.localName;
        const v = (c.textContent || '').trim();
        if (!cols.includes(k) && v) cols.push(k);
        const a = m.get(k);
        if (a) a.push(v); else m.set(k, [v]);
      }
    };
    walk(e, '');
    return m;
  });
  return { cols, rows: rows.map(m => cols.map(c => (m.get(c) || []).filter(Boolean).join(', '))) };
}

export const SoilTable = {
  host: null as HTMLElement | null,
  wrap: null as HTMLElement | null,
  fontSize: 13,
  /** 先頭の文字から種類を見分ける (DOCTYPE の DTD の名前か、根の要素) */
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
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const wrap = htmlEl('div', 'sl-wrap');
    wrap.style.fontSize = SoilTable.fontSize + 'px';
    host.appendChild(wrap);
    SoilTable.wrap = wrap;
    const err = xmlParserError(doc);
    if (err || !doc.documentElement) {
      wrap.appendChild(htmlEl('div', 'ifc-msg', 'XML として読み取れませんでした。「文字」で中身を見られます。'));
      return [];
    }
    const root = doc.documentElement;
    return root.localName === 'SOILTESTLIST' ? SoilTable.list(wrap, root) : SoilTable.sheet(wrap, root);
  },
  headBox(pairs: [string, string][]) {
    const box = htmlEl('div', 'sl-head');
    for (const [k, v] of pairs) {
      const d = htmlEl('div');
      d.append(htmlEl('b', '', k), document.createTextNode(' ' + v));
      box.appendChild(d);
    }
    return box;
  },
  // 土質試験結果一覧表を表にする
  list(wrap: HTMLElement, root: Element): string[] {
    const m = readSoilList(root);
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
    const comments = kids(root).filter(c => c.localName === 'コメント').map(c => (c.textContent || '').trim()).filter(Boolean);
    if (comments.length) { wrap.appendChild(htmlEl('h4', 'sl-sec', 'コメント')); for (const s of comments) wrap.appendChild(htmlEl('p', 'sl-note', s)); }
    return m.notes;
  },
  // 試験のデータシート (標題・位置・各ブロック) を表にする。グラフは表にしない
  sheet(wrap: HTMLElement, root: Element): string[] {
    const title = kid(root, '標題情報');
    const name = val(title, '試験名称') || root.localName.replace(/データシート情報$/, '').replaceAll('_', '・');
    wrap.appendChild(htmlEl('h3', 'sl-title', name));
    if (title) {
      const pos = kid(title, '位置情報');
      const pairs: [string, string][] = [];
      for (const c of kids(title)) if (!c.children.length && (c.textContent || '').trim()) pairs.push([c.localName, (c.textContent || '').trim()]);
      if (pos) for (const k of ['地点名', 'フォルダ名', '標高', '試料番号', '試料連番', '上端深度', '下端深度']) { const v = val(pos, k); if (v) pairs.push([k, v]); }
      wrap.appendChild(SoilTable.headBox(pairs));
    }
    const graphs = { n: 0 };
    const test = kid(root, '試験情報');
    if (test) SoilTable.block(wrap, readSheetBlock(test, '', graphs), 0);
    else wrap.appendChild(htmlEl('div', 'sl-note', '試験情報が入っていません'));
    const comments = kids(root).filter(c => c.localName === 'コメント').map(c => (c.textContent || '').trim()).filter(Boolean);
    if (comments.length) { wrap.appendChild(htmlEl('h4', 'sl-sec', 'コメント')); for (const s of comments) wrap.appendChild(htmlEl('p', 'sl-note', s)); }
    return graphs.n ? ['グラフ ' + graphs.n + ' 件は表にしていません (「整形」の木で値を見られます)'] : [];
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
  zoomBy(f: number) {
    const s = Math.round(SoilTable.fontSize * f);
    SoilTable.fontSize = Math.max(9, Math.min(32, s === SoilTable.fontSize ? s + (f > 1 ? 1 : -1) : s));
    if (SoilTable.wrap) SoilTable.wrap.style.fontSize = SoilTable.fontSize + 'px';
  },
  fit() {
    SoilTable.fontSize = 13;
    if (SoilTable.wrap) SoilTable.wrap.style.fontSize = '13px';
  },
  dispose() {
    if (SoilTable.host) SoilTable.host.classList.remove('md-map');
    SoilTable.host = null;
    SoilTable.wrap = null;
  }
};
