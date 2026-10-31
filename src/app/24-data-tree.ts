// =================================================================================================
// 【追加 0.389】JSON・YAML・XML を木の形で見る (DataTree)
//
// TextView の「整形」で使う。読み取りは JSON.parse・js-yaml (同梱)・DOMParser (application/xml)。
//   ・木はすべて textContent で作る (中身を HTML として読まない)。DOMParser は外部の DTD・XSL・実体を読みに行かない。
//   ・開いた枝の子だけを作る (遅延)。子が多い枝は CHUNK 件ずつ出し、「続き」のボタンを置く。
//   ・検索は画面ではなく読み取った中身を辿り、当たった所の枝を開いて印を付ける (閉じた枝は Ctrl+F では見つからないため)。
//   ・読み取れないときは parse が投げる。TextView が文字の表示に切り替えて理由を出す。
// =================================================================================================
import { DATA_TREE_BYTES, DATA_TREE_HITS, DATA_TREE_OPEN_ALL_ROWS, DATA_TREE_OPEN_FIRST_ROWS, DATA_TREE_VALUE_CHARS, DATA_TREE_WALK_NODES, DATA_TREE_YAML_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { loadAll } from 'js-yaml';

/** 木の 1 つの行 (JSON・YAML の値か、XML の節) */
interface Ent {
  k: string | null;        // 名前 (JSON の鍵・配列の番号・NDJSON の行)。XML は null
  v: unknown;              // 値 (XML は Node)
  p: string;               // 道筋 (帯に出す・コピーする)
  d: number;               // 深さ (上の段が 0)
  idx?: boolean;           // 配列の番号
  kc?: Ent[];              // 子 (一度作ったら使い回す)
  el?: HTMLElement;        // 画面の行 (作ったとき)
  bad?: string;            // NDJSON の読み取れない行の理由
  up?: Ent;                // 親 (検索で当たった行までの並びを作る・循環を見つける)。【追加 0.407】
  loop?: Ent;              // 祖先と同じ値 (YAML の別名の循環)。開かずに、その祖先を指す 1 行にする。【追加 0.407】
}
type Fmt = 'json' | 'yaml' | 'xml' | 'ndjson';
interface Parsed { fmt: Fmt; top: Ent[]; xml: boolean; landxml?: [string, string][] | null; }   // landxml: 【追加 0.479】LandXML の概要

// 拡張子 → 木で見る形式
const EXT_FMT: Record<string, Fmt> = {
  json: 'json', geojson: 'json', jsonld: 'json', topojson: 'json',
  ndjson: 'ndjson', jsonl: 'ndjson',
  yaml: 'yaml', yml: 'yaml',
  xml: 'xml', xsl: 'xml', xslt: 'xml', xsd: 'xml', kml: 'xml', gml: 'xml'
};
const FMT_NAME: Record<Fmt, string> = { json: 'JSON', yaml: 'YAML', xml: 'XML', ndjson: 'NDJSON' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !(v instanceof Node);
const IDENT = /^[A-Za-z_$À-￿][\w$À-￿-]*$/;

// ---- XML の節の扱い ----
const Xml = {
  // 空白だけの文字は出さない
  kids(n: Node) {
    const out: Node[] = [];
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3 && !(c.nodeValue || '').trim()) continue;
      out.push(c);
    }
    return out;
  },
  // 子が文字 (CDATA を含む) 1 つだけの要素は「名前 : 値」の 1 行にまとめる
  leafText(n: Node) {
    if (n.nodeType !== 1) return null;
    const k = Xml.kids(n);
    if (!k.length) return '';
    if (k.length === 1 && (k[0].nodeType === 3 || k[0].nodeType === 4)) return (k[0].nodeValue || '').trim();
    return null;
  },
  // ブラウザが読み取りの誤りを入れた parsererror から、行・桁と理由を取り出す
  errorOf(doc: Document) {
    const pe = doc.getElementsByTagName('parsererror')[0];
    if (!pe) return null;
    const t = pe.textContent || '';
    const m = /line (\d+) at column (\d+):\s*([^\n]*)/.exec(t);
    return m ? m[1] + ' 行 ' + m[2] + ' 桁: ' + m[3].trim() : (t.trim().split('\n')[0] || 'XML として読み取れません');
  }
};

export const DataTree = {
  CHUNK: 1000,              // 1 つの枝で一度に出す子の数
  OPEN_ALL_MAX: DATA_TREE_OPEN_ALL_ROWS,      // 「すべて開く」で作る行の上限
  SMALL: 400,               // これより節が少なければ最初からすべて開く
  WALK_MAX: DATA_TREE_WALK_NODES,         // 検索で辿る節の上限 (YAML の別名で膨らむもの対策)
  OPEN_FIRST_MAX: DATA_TREE_OPEN_FIRST_ROWS,     // 【追加 0.407】最初に上の段の枝を開くとき、作る行の上限
  HIT_MAX: DATA_TREE_HITS,
  LIMIT: <Record<Fmt, number>>{ json: DATA_TREE_BYTES, ndjson: DATA_TREE_BYTES, xml: DATA_TREE_BYTES, yaml: DATA_TREE_YAML_BYTES },
  cur: null as Parsed | null,
  host: null as HTMLElement | null,
  body: null as HTMLElement | null,
  sel: null as Ent | null,
  q: '',
  hits: [] as Ent[][],
  hitAt: -1,
  hitCut: false,
  timer: 0,
  root: null as Ent | null,   // 【追加 0.407】上の段を子に持つ見えない根 (上の段も CHUNK 件ずつ出すため)
  // 拡張子が木で見られる形式か
  formatOf(ext: string): Fmt | null { return EXT_FMT[ext] || null; },
  formatName(ext: string) { const f = EXT_FMT[ext]; return f ? FMT_NAME[f] : ''; },
  // ---- 読み取り (読み取れなければ投げる) ----
  parse(text: string, fmt: Fmt): Parsed {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (fmt === 'xml') {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const err = Xml.errorOf(doc);
      if (err) throw new Error(err);
      return { fmt, xml: true, landxml: LandXml.summary(doc),
        top: Xml.kids(doc).map(n => DataTree.xmlEnt(n, '', 0, n.nodeType === 1 ? n.nodeName : null)) };
    }
    let root: Ent;
    if (fmt === 'json') {
      let v: unknown;
      try { v = JSON.parse(text); } catch (e) { throw new Error(DataTree.jsonError(text, e as Error)); }
      root = { k: null, v, p: '', d: -1 };
    } else if (fmt === 'ndjson') {
      const rows: Ent[] = [];
      const lines = text.split(/\r\n|\n|\r/);
      let good = 0;
      lines.forEach((l, i) => {
        if (!l.trim()) return;
        const e: Ent = { k: (i + 1) + ' 行', v: null, p: (i + 1) + ' 行', d: 0 };
        try { e.v = JSON.parse(l); good++; } catch (err) { e.bad = (err as Error).message; e.v = l; }
        rows.push(e);
      });
      if (rows.length && !good) throw new Error('どの行も JSON として読み取れません');
      return { fmt, xml: false, top: rows };
    } else {
      let docs: unknown[];
      try { docs = loadAll(text); } catch (e: any) {
        const m = e && e.mark;
        throw new Error(m ? (m.line + 1) + ' 行 ' + (m.column + 1) + ' 桁: ' + (e.reason || e.message) : String(e && e.message || e));
      }
      if (docs.length === 1) root = { k: null, v: docs[0], p: '', d: -1 };
      else return { fmt, xml: false, top: docs.map((v, i) => ({ k: '文書 ' + (i + 1), v, p: '文書 ' + (i + 1), d: 0 })) };
    }
    // 上の段が入れ物なら、その中身を上の段として並べる
    if (isObj(root.v) && Object.keys(root.v).length) return { fmt, xml: false, top: DataTree.kids(root) };
    return { fmt, xml: false, top: [{ k: null, v: root.v, p: '', d: 0 }] };
  },
  // JSON の誤りの場所 (行・桁) を探す。JSON.parse の知らせには場所が無いことがあるため、自前で頭から辿る
  jsonError(text: string, e: Error) {
    let i = 0;
    const ws = () => { while (i < text.length && ' \t\r\n'.indexOf(text[i]) >= 0) i++; };
    const fail = (): never => { throw i; };
    const value = (): void => {
      ws();
      const c = text[i];
      if (c === '{' || c === '[') {
        const close = c === '{' ? '}' : ']';
        i++; ws();
        if (text[i] === close) { i++; return; }
        for (;;) {
          if (c === '{') { ws(); if (text[i] !== '"') fail(); value(); ws(); if (text[i] !== ':') fail(); i++; }
          value(); ws();
          if (text[i] === ',') { i++; ws(); if (text[i] === close) fail(); continue; }
          if (text[i] === close) { i++; return; }
          fail();
        }
      }
      if (c === '"') {
        for (i++; i < text.length && text[i] !== '"'; i++) { if (text[i] === '\\') i++; else if (text[i] < ' ') fail(); }
        if (i >= text.length) fail();
        i++;
        return;
      }
      const m = /^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?)/.exec(text.slice(i, i + 400));
      if (!m) fail();
      else i += m[0].length;
    };
    try { value(); ws(); if (i < text.length) fail(); } catch (at) {
      if (typeof at !== 'number') return e.message;
      const before = text.slice(0, at);
      const line = before.split('\n').length, col = at - before.lastIndexOf('\n');
      const ch = at < text.length ? '「' + text[at] + '」' : 'ファイルの終わり';
      return line + ' 行 ' + col + ' 桁: ' + ch + ' を読めません';
    }
    return e.message;
  },
  xmlEnt(n: Node, base: string, d: number, name: string | null): Ent {
    return { k: null, v: n, p: name ? (base ? base + '/' : '') + name : base, d };
  },
  // ---- 子 ----
  // 【追加 0.407】子は親を覚える。子の値が祖先のどれかと同じ (YAML の別名の循環) なら印を付け、枝にしない。
  //   0.406 までは a: &a { next: *a } を a.next.next… と際限なく開き、検索・属性の欄の集計が上限まで辿っていた。
  //   別の枝から同じ値を指すだけ (循環でない共有) は、今までどおりどちらでも開ける。
  kids(e: Ent): Ent[] {
    if (e.kc) return e.kc;
    let out: Ent[] = [];
    const v = e.v;
    const link = (c: Ent) => {
      c.up = e;
      const x = c.v;
      if (x !== null && typeof x === 'object' && !(x instanceof Node)) {
        for (let a: Ent | undefined = e; a; a = a.up) if (a.v === x) { c.loop = a; break; }
      }
      return c;
    };
    if (v instanceof Node) {
      if (Xml.leafText(v) === null) {
        const ks = Xml.kids(v);
        // 同じ名前の兄弟が 2 つ以上あれば、道筋に [番号] を付ける
        const cnt = new Map<string, number>(), seen = new Map<string, number>();
        for (const c of ks) if (c.nodeType === 1) cnt.set(c.nodeName, (cnt.get(c.nodeName) || 0) + 1);
        out = ks.map(c => {
          let nm: string | null = null;
          if (c.nodeType === 1) {
            const i = (seen.get(c.nodeName) || 0) + 1;
            seen.set(c.nodeName, i);
            nm = c.nodeName + ((cnt.get(c.nodeName) || 0) > 1 ? '[' + i + ']' : '');
          }
          return link(DataTree.xmlEnt(c, e.p, e.d + 1, nm));
        });
      }
    } else if (Array.isArray(v)) {
      out = v.map((x, i) => link({ k: String(i), idx: true, v: x, p: e.p + '[' + i + ']', d: e.d + 1 }));
    } else if (isObj(v)) {
      out = Object.keys(v).map(k => link({ k, v: v[k], d: e.d + 1,
        p: IDENT.test(k) ? (e.p ? e.p + '.' : '') + k : e.p + '[' + JSON.stringify(k) + ']' }));
    }
    e.kc = out;
    return out;
  },
  // 【追加 0.407】子の数 (子の行を作らずに数える)
  kidCount(e: Ent) {
    const v = e.v;
    if (v instanceof Node) return Xml.leafText(v) === null ? Xml.kids(v).length : 0;
    if (Array.isArray(v)) return v.length;
    return isObj(v) ? Object.keys(v).length : 0;
  },
  // 【追加 0.407】行の並び (上の段から e まで)。見えない根 (d < 0) は含めない
  chainOf(e: Ent) {
    const out: Ent[] = [];
    for (let a: Ent | undefined = e; a && a.d >= 0; a = a.up) out.push(a);
    return out.reverse();
  },
  isBranch(e: Ent) {
    const v = e.v;
    if (e.bad || e.loop) return false;
    if (v instanceof Node) return (v.nodeType === 1 || v.nodeType === 9) && Xml.leafText(v) === null;
    if (Array.isArray(v)) return v.length > 0;
    return isObj(v) && Object.keys(v).length > 0;
  },
  summary(e: Ent) {
    const v = e.v;
    if (v instanceof Node) {
      const n = (v as Element).childElementCount || 0;
      return n ? '… ' + n.toLocaleString() + ' 要素' : '…';
    }
    if (Array.isArray(v)) return '[ ' + v.length.toLocaleString() + ' 件 ]';
    // 閉じた入れ物には、最初の幾つかの「名前: 値」を添える (どの行か見分けやすいように)
    const o = v as Record<string, unknown>, ks = Object.keys(o);
    const pre: string[] = [];
    let len = 0;
    for (const k of ks) {
      const x = o[k];
      if (x !== null && typeof x === 'object') continue;
      const t = k + ': ' + (typeof x === 'string' ? x : String(x));
      if (len + t.length > 60) break;
      pre.push(t); len += t.length;
      if (pre.length >= 3) break;
    }
    return '{ ' + ks.length.toLocaleString() + ' 項目 }' + (pre.length ? '  ' + pre.join(', ') : '');
  },
  // 検索に使う、行の文字
  textOf(e: Ent) {
    const v = e.v;
    if (v instanceof Node) {
      if (v.nodeType === 1) {
        let s = v.nodeName;
        if (DataTree.cur && DataTree.cur.landxml) s += ' ' + LandXml.hint(v as Element) + ' ' + (LandXml.PROPS[(v as Element).getAttribute('label') || ''] || '');   // 【追加 0.479】日本語の名前でも探せる
        for (const a of Array.from((v as Element).attributes)) s += ' ' + a.name + '=' + a.value;
        const t = Xml.leafText(v);
        return t ? s + ' ' + t : s;
      }
      return v.nodeValue || (v.nodeType === 10 ? (v as DocumentType).name : '');
    }
    const s = (e.k !== null ? e.k + ' ' : '');
    if (v === null || typeof v !== 'object') return s + String(v);
    return s;
  },
  // ---- 行の見た目 ----
  span(cls: string, t: string) {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = t.length > DATA_TREE_VALUE_CHARS ? t.slice(0, DATA_TREE_VALUE_CHARS) + ' …(全 ' + t.length.toLocaleString() + ' 文字)' : t;
    return s;
  },
  valueSpans(v: unknown): HTMLElement[] {
    const S = DataTree.span;
    if (v === null || v === undefined) return [S('dt-lit', 'null')];
    if (typeof v === 'string') return [S('dt-str', '"' + v + '"')];
    if (typeof v === 'number' || typeof v === 'bigint') return [S('dt-num', String(v))];
    if (typeof v === 'boolean') return [S('dt-lit', String(v))];
    if (v instanceof Date) return [S('dt-str', isNaN(v.getTime()) ? String(v) : v.toISOString())];
    if (Array.isArray(v)) return [S('dt-punc', '[ ]')];
    if (isObj(v)) return [S('dt-punc', '{ }')];
    return [S('dt-str', String(v))];
  },
  headSpans(e: Ent): HTMLElement[] {
    const S = DataTree.span;
    const v = e.v;
    const out: HTMLElement[] = [];
    if (v instanceof Node) {
      switch (v.nodeType) {
        case 1: {
          const el = v as Element;
          out.push(S('dt-key', el.nodeName));
          // 【追加 0.479】LandXML: 要素の名前に日本語の名前を添える。Property は「label = value」の 1 行に
          const lx = DataTree.cur && DataTree.cur.landxml ? LandXml.hint(el) : '';
          if (lx) out.push(S('dt-note', ' ' + lx));
          if (lx && el.localName === 'Property' && el.hasAttribute('label')) {
            const lb = el.getAttribute('label') || '', jp = LandXml.PROPS[lb];
            out.push(S('dt-punc', ' '), S('dt-attr', lb), S('dt-note', jp ? ' ' + jp : ''), S('dt-punc', ' = '), S('dt-str', el.getAttribute('value') || ''));
            break;
          }
          for (const a of Array.from(el.attributes)) out.push(S('dt-attr', ' ' + a.name + '='), S('dt-str', '"' + a.value + '"'));
          const t = Xml.leafText(v);
          if (t === '') out.push(S('dt-punc', ' (空)'));
          else if (t !== null) out.push(S('dt-punc', ' : '), S('dt-str', t));
          break;
        }
        case 3: case 4: out.push(S('dt-str', (v.nodeValue || '').trim())); break;
        case 7: out.push(S('dt-punc', '<?' + (v as ProcessingInstruction).target + ' ' + (v.nodeValue || '') + '?>')); break;
        case 8: out.push(S('dt-punc', '<!-- ' + (v.nodeValue || '').trim() + ' -->')); break;
        case 10: {
          const dt = v as DocumentType;
          out.push(S('dt-punc', 'DOCTYPE ' + dt.name + (dt.publicId ? ' PUBLIC "' + dt.publicId + '"' : '') + (dt.systemId ? ' SYSTEM "' + dt.systemId + '"' : '')),
            S('dt-note', '  外部の DTD は読みません'));
          break;
        }
        default: out.push(S('dt-punc', v.nodeName));
      }
      return out;
    }
    if (e.k !== null) out.push(S(e.idx ? 'dt-idx' : 'dt-key', e.k), S('dt-punc', ': '));
    if (e.bad) { out.push(S('dt-str', String(v)), S('dt-bad', '  読み取れない行: ' + e.bad)); return out; }
    if (e.loop) { out.push(S('dt-punc', '↻ '), S('dt-note', (e.loop.p || '(全体)') + ' と同じ (循環しているため開きません)')); return out; }
    if (!DataTree.isBranch(e)) out.push(...DataTree.valueSpans(v));
    else out.push(S('dt-punc dt-ob', Array.isArray(v) ? '[' : '{'));   // 開いているときだけ見える
    return out;
  },
  // ---- 画面 ----
  // host (#view-md) に木を出す。p は parse の結果
  show(host: HTMLElement, p: Parsed, name: string) {
    DataTree.dispose();
    DataTree.cur = p;
    DataTree.host = host;
    const wrap = document.createElement('div');
    wrap.className = 'dt-wrap';
    const bar = document.createElement('div');
    bar.className = 'dt-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', FMT_NAME[p.fmt] + ' の木の操作');
    const btn = (label: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    const find = document.createElement('input');
    find.type = 'search';
    find.className = 'dt-find';
    find.placeholder = '木の中を検索';
    find.title = '名前と値を探します (Enter で次、Shift+Enter で前)';
    find.setAttribute('aria-label', '木の中を検索');
    const cnt = document.createElement('span');
    cnt.className = 'dt-count';
    cnt.setAttribute('role', 'status');
    const path = document.createElement('span');
    path.className = 'dt-path';
    path.title = '選んだ行の道筋';
    bar.append(
      btn('すべて開く', 'すべての枝を開く', () => DataTree.openAll()),
      btn('すべて閉じる', 'すべての枝を閉じる', () => DataTree.closeAll()),
      find,
      btn('▲', '前の当たり (Shift+Enter)', () => DataTree.step(-1)),
      btn('▼', '次の当たり (Enter)', () => DataTree.step(1)),
      cnt, path,
      btn('道筋をコピー', '選んだ行の道筋をコピー', () => DataTree.copy('path')),
      btn('値をコピー', '選んだ行の値をコピー', () => DataTree.copy('value')));
    find.addEventListener('input', () => {
      clearTimeout(DataTree.timer);
      DataTree.timer = window.setTimeout(() => DataTree.search(find.value), 200);
    });
    find.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(DataTree.timer); if (find.value !== DataTree.q) DataTree.search(find.value); else DataTree.step(ev.shiftKey ? -1 : 1); }
      if (ev.key === 'Escape' && find.value) { ev.preventDefault(); find.value = ''; DataTree.search(''); }
    });
    const body = document.createElement('div');
    body.className = 'dt-body';
    body.setAttribute('role', 'tree');
    body.setAttribute('aria-label', name);
    body.addEventListener('click', ev => {
      const t = ev.target as HTMLElement;
      const more = t.closest('.dt-more') as HTMLElement | null;
      if (more) { DataTree.moreOf(more); return; }
      const h = t.closest('.dt-h') as HTMLElement | null;
      if (!h || !h.parentElement) return;
      const e = DataTree.entOf(h.parentElement);
      if (!e) return;
      DataTree.select(e);
      // 文字を選んでいる途中 (ドラッグ) なら開閉しない
      const s = window.getSelection();
      if (s && !s.isCollapsed && h.contains(s.anchorNode)) return;
      if (DataTree.isBranch(e)) DataTree.toggle(e);
    });
    wrap.append(bar);
    if (p.landxml && p.landxml.length) wrap.appendChild(LandXml.box(p.landxml));   // 【追加 0.479】LandXML の概要
    wrap.append(body);
    host.textContent = '';
    host.appendChild(wrap);
    DataTree.body = body;
    // 【追加 0.407】上の段も、見えない根の子として CHUNK 件ずつ出す。0.406 までは全部の行を一度に作っていた
    //   (ファイル全体が配列の JSON や NDJSON は、中身がそのまま上の段になる)
    const root: Ent = { k: null, v: null, p: '', d: -1, kc: p.top, el: wrap };
    DataTree.root = root;
    DataTree.ents.set(wrap, root);
    DataTree.fill(root, body, DataTree.CHUNK);
    // 小さければすべて開く。大きければ上の段の枝を、作る行が OPEN_FIRST_MAX に収まる所まで開く
    const small = DataTree.countUpTo(p.top, DataTree.SMALL) < DataTree.SMALL;
    if (small) DataTree.openAll();
    else {
      let budget = DataTree.OPEN_FIRST_MAX;
      for (const e of p.top) {
        if (!e.el) break;
        if (!DataTree.isBranch(e)) continue;
        const n = Math.min(DataTree.kidCount(e), DataTree.CHUNK);
        if (n > budget) break;
        DataTree.setOpen(e, true);
        budget -= n;
      }
    }
    if (p.top.length === 1 && !small) {
      for (const c of DataTree.kids(p.top[0]).slice(0, 50)) if (DataTree.isBranch(c) && DataTree.kids(c).length <= 50) DataTree.setOpen(c, true);
    }
  },
  dispose() {
    clearTimeout(DataTree.timer);
    DataTree.cur = null;
    DataTree.body = null;
    DataTree.root = null;
    DataTree.host = null;
    DataTree.sel = null;
    DataTree.q = '';
    DataTree.hits = [];
    DataTree.hitAt = -1;
    DataTree.ents = new WeakMap();
  },
  ents: new WeakMap<HTMLElement, Ent>(),
  entOf(el: HTMLElement) { return DataTree.ents.get(el) || null; },
  row(e: Ent) {
    const n = document.createElement('div');
    n.className = 'dt-n';
    n.setAttribute('role', 'treeitem');
    const h = document.createElement('div');
    h.className = 'dt-h';
    const tg = document.createElement('span');
    tg.className = 'dt-tg';
    tg.setAttribute('aria-hidden', 'true');
    const br = DataTree.isBranch(e);
    tg.textContent = br ? '▸' : '';
    h.appendChild(tg);
    h.append(...DataTree.headSpans(e));
    if (br) {
      n.setAttribute('aria-expanded', 'false');
      h.appendChild(DataTree.span('dt-sum', ' ' + DataTree.summary(e)));
    }
    n.appendChild(h);
    e.el = n;
    DataTree.ents.set(n, e);
    if (DataTree.q) DataTree.markHead(h);
    return n;
  },
  kidsBox(e: Ent) {
    const n = e.el;
    if (!n) return null;
    let box = n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (!box) {
      box = document.createElement('div');
      box.className = 'dt-k';
      box.setAttribute('role', 'group');
      n.appendChild(box);
      DataTree.fill(e, box, DataTree.CHUNK);
    }
    return box;
  },
  // 子を upto 件目まで出す (続きのボタンは付け直す)
  fill(e: Ent, box: HTMLElement, upto: number) {
    const ks = DataTree.kids(e);
    const old = box.querySelector(':scope > .dt-more');
    if (old) old.remove();
    const have = box.childElementCount;
    const end = Math.min(ks.length, Math.max(upto, have));
    const frag = document.createDocumentFragment();
    for (let i = have; i < end; i++) frag.appendChild(DataTree.row(ks[i]));
    box.appendChild(frag);
    if (end < ks.length) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dt-more';
      const n = Math.min(DataTree.CHUNK, ks.length - end);
      b.textContent = '続きを ' + n.toLocaleString() + ' 件 (残り ' + (ks.length - end).toLocaleString() + ' 件)';
      box.appendChild(b);
    }
  },
  moreOf(b: HTMLElement) {
    const box = b.parentElement;
    const n = box && box.parentElement;
    const e = n && DataTree.entOf(n);
    if (!box || !e) return;
    DataTree.fill(e, box, box.querySelectorAll(':scope > .dt-n').length + DataTree.CHUNK);
  },
  setOpen(e: Ent, open: boolean) {
    const n = e.el;
    if (!n || !DataTree.isBranch(e)) return;
    const box = open ? DataTree.kidsBox(e) : n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (box) box.hidden = !open;
    n.setAttribute('aria-expanded', String(open));
    const tg = n.querySelector(':scope > .dt-h > .dt-tg');
    if (tg) tg.textContent = open ? '▾' : '▸';
    n.classList.toggle('dt-open', open);
    if (DataTree.sel === e) DataTree.guide(e);
  },
  // 選んだ行の入っている枝の縦の線を濃くする (開いた枝を選んだときは、その枝の線)
  guide(e: Ent | null) {
    const body = DataTree.body;
    if (!body) return;
    body.querySelectorAll('.dt-guide-on').forEach(x => x.classList.remove('dt-guide-on'));
    if (!e || !e.el) return;
    const own = DataTree.isOpen(e) ? e.el.querySelector(':scope > .dt-k') : null;
    const box = own || (e.el.parentElement && e.el.parentElement.classList.contains('dt-k') ? e.el.parentElement : null);
    if (box) box.classList.add('dt-guide-on');
  },
  isOpen(e: Ent) { return !!e.el && e.el.getAttribute('aria-expanded') === 'true'; },
  toggle(e: Ent) { DataTree.setOpen(e, !DataTree.isOpen(e)); },
  // 節を max まで数える。【追加 0.407】積むと max に届く枝は、子を作らずにそこで max を返す。
  //   0.406 までは子を push(...子) で一度に積んでいたので、子が 15 万件ほどあると引数の数の上限で投げていた
  countUpTo(list: Ent[], max: number) {
    if (list.length >= max) return max;
    let n = 0;
    const st = list.slice();
    while (st.length && n < max) {
      const e = st.pop() as Ent;
      n++;
      if (!DataTree.isBranch(e)) continue;
      if (n + st.length + DataTree.kidCount(e) >= max) return max;
      for (const c of DataTree.kids(e)) st.push(c);
    }
    return n;
  },
  openAll() {
    if (!DataTree.cur) return;
    let budget = DataTree.OPEN_ALL_MAX;
    const st = DataTree.cur.top.slice().reverse();
    while (st.length && budget > 0) {
      const e = st.pop() as Ent;
      if (!DataTree.isBranch(e) || !e.el) continue;
      DataTree.setOpen(e, true);
      const ks = DataTree.kids(e);
      budget -= Math.min(ks.length, DataTree.CHUNK);
      for (let i = Math.min(ks.length, DataTree.CHUNK) - 1; i >= 0; i--) st.push(ks[i]);
    }
    if (budget <= 0) DataTree.note('大きいため、途中まで開きました');
  },
  closeAll() {
    if (!DataTree.body) return;
    DataTree.body.querySelectorAll('.dt-n[aria-expanded="true"]').forEach(n => {
      const e = DataTree.entOf(n as HTMLElement);
      if (e) DataTree.setOpen(e, false);
    });
  },
  note(t: string) {
    const c = DataTree.host && DataTree.host.querySelector('.dt-count');
    if (c) c.textContent = t;
  },
  select(e: Ent) {
    if (DataTree.sel && DataTree.sel.el) DataTree.sel.el.classList.remove('dt-sel');
    DataTree.sel = e;
    if (e.el) e.el.classList.add('dt-sel');
    DataTree.guide(e);
    const p = DataTree.host && DataTree.host.querySelector('.dt-path');
    if (p) p.textContent = e.p || (e.v instanceof Node ? e.v.nodeName : '(全体)');
  },
  // 選んだ行の道筋か値をコピーする
  async copy(what: 'path' | 'value') {
    const e = DataTree.sel;
    if (!e) { DataTree.note('先に行を選んでください'); return; }
    let t = '';
    if (what === 'path') t = e.p;
    else if (e.v instanceof Node) {
      const lt = Xml.leafText(e.v);
      t = lt !== null ? lt : (e.v.nodeType === 1 ? new XMLSerializer().serializeToString(e.v) : (e.v.nodeValue || ''));
    } else if (typeof e.v === 'string') t = e.v;
    else { try { t = JSON.stringify(e.v, null, 2); } catch (err) { t = String(e.v); } }
    try {
      await navigator.clipboard.writeText(t);
    } catch (err) {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (err2) {}
      ta.remove();
    }
    DataTree.note(what === 'path' ? '道筋をコピーしました' : '値をコピーしました');
  },
  // ---- 検索 ----
  search(q: string) {
    DataTree.q = q = q.trim();
    DataTree.hits = [];
    DataTree.hitAt = -1;
    DataTree.hitCut = false;
    const body = DataTree.body, p = DataTree.cur;
    if (!body || !p) return;
    body.querySelectorAll('.dt-h').forEach(h => DataTree.markHead(h as HTMLElement));
    body.querySelectorAll('.dt-cur').forEach(x => x.classList.remove('dt-cur'));
    if (!q) { DataTree.note(''); return; }
    const low = q.toLowerCase();
    let seen = 0;
    // 深さ優先で辿る。【追加 0.407】行の並びは当たったときだけ親から作る (0.406 までは 1 段ごとに並びを写していた)
    const st: Ent[] = p.top.slice().reverse();
    while (st.length) {
      const e = st.pop() as Ent;
      if (++seen > DataTree.WALK_MAX) { DataTree.hitCut = true; break; }
      if (DataTree.textOf(e).toLowerCase().indexOf(low) >= 0) {
        DataTree.hits.push(DataTree.chainOf(e));
        if (DataTree.hits.length >= DataTree.HIT_MAX) { DataTree.hitCut = true; break; }
      }
      if (DataTree.isBranch(e)) {
        const ks = DataTree.kids(e);
        for (let i = ks.length - 1; i >= 0; i--) st.push(ks[i]);
      }
    }
    if (!DataTree.hits.length) {
      // 【追加 0.407】途中で打ち切ったときは、無いとは言わない
      DataTree.note(DataTree.hitCut ? '大きいため ' + DataTree.WALK_MAX.toLocaleString() + ' 節まで探しましたが、見つかりません' : '見つかりません');
      return;
    }
    DataTree.step(1);
  },
  step(dir: number) {
    const n = DataTree.hits.length;
    if (!n) return;
    DataTree.hitAt = (DataTree.hitAt + dir + n) % n;
    const chain = DataTree.hits[DataTree.hitAt];
    DataTree.reveal(chain);
    const e = chain[chain.length - 1];
    if (DataTree.body) DataTree.body.querySelectorAll('.dt-cur').forEach(x => x.classList.remove('dt-cur'));
    if (e.el) {
      const h = e.el.querySelector(':scope > .dt-h');
      if (h) { h.classList.add('dt-cur'); h.scrollIntoView({ block: 'center' }); }
      DataTree.select(e);
    }
    DataTree.note((DataTree.hitAt + 1).toLocaleString() + ' / ' + n.toLocaleString() + (DataTree.hitCut ? ' 以上' : '') + ' 件');
  },
  // 上から順に枝を開き、行を作る
  reveal(chain: Ent[]) {
    // 【追加 0.407】上の段の行がまだ無ければ (CHUNK 件より後ろ)、根から出す
    const root = DataTree.root, top = chain[0];
    if (top && !top.el && root && DataTree.body) {
      const at = root.kc ? root.kc.indexOf(top) : -1;
      if (at >= 0) DataTree.fill(root, DataTree.body, Math.ceil((at + 1) / DataTree.CHUNK) * DataTree.CHUNK);
    }
    for (let i = 0; i < chain.length - 1; i++) {
      const e = chain[i], next = chain[i + 1];
      DataTree.setOpen(e, true);
      if (!next.el) {
        const box = DataTree.kidsBox(e);
        const at = DataTree.kids(e).indexOf(next);
        if (box && at >= 0) DataTree.fill(e, box, Math.ceil((at + 1) / DataTree.CHUNK) * DataTree.CHUNK);
      }
    }
  },
  // 行の中の当たりに印を付ける (付け直す)
  markHead(h: HTMLElement) {
    h.querySelectorAll('mark').forEach(m => m.replaceWith(document.createTextNode(m.textContent || '')));
    h.normalize();
    const q = DataTree.q;
    if (!q) return;
    const low = q.toLowerCase();
    h.querySelectorAll('span:not(.dt-tg):not(.dt-sum)').forEach(s => {
      const tn = s.firstChild;
      if (!tn || tn.nodeType !== 3) return;
      const t = tn.nodeValue || '';
      let i = t.toLowerCase().indexOf(low);
      if (i < 0) return;
      const frag = document.createDocumentFragment();
      let at = 0;
      while (i >= 0) {
        if (i > at) frag.appendChild(document.createTextNode(t.slice(at, i)));
        const m = document.createElement('mark');
        m.textContent = t.slice(i, i + q.length);
        frag.appendChild(m);
        at = i + q.length;
        i = t.toLowerCase().indexOf(low, at);
      }
      if (at < t.length) frag.appendChild(document.createTextNode(t.slice(at)));
      s.textContent = '';
      s.appendChild(frag);
    });
  },
  // ---- 文字の表示 (JSON は字下げして整える) ----
  pretty(text: string, fmt: Fmt) {
    if (fmt !== 'json') return null;
    try { return JSON.stringify(JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text), null, 2); } catch (e) { return null; }
  },
  // 属性の欄に出す概要 (形式・節の数・深さ)
  stats() {
    const p = DataTree.cur;
    if (!p) return null;
    let n = 0, depth = 0, cut = false;
    const st: [Ent, number][] = p.top.map(e => [e, 1]);
    while (st.length) {
      const [e, d] = st.pop() as [Ent, number];
      if (++n > DataTree.WALK_MAX) { cut = true; break; }
      if (d > depth) depth = d;
      if (DataTree.isBranch(e)) for (const c of DataTree.kids(e)) st.push([c, d + 1]);
    }
    return { fmt: p.landxml ? 'LandXML (3 次元設計データの XML)' : FMT_NAME[p.fmt], nodes: n, depth, cut };   // 【変更 0.479】LandXML
  }
};
// -------------------------------------------------------------------------------------------------
// 【追加 0.390】XML をツリーに出すか (⚙ の設定)。0.389 までは XML・DTD・XSL などをツリーに出していなかった
// (HIDDEN_EXTENSIONS)。木の形で見られるようになったので、既定で XML (管理ファイルを含む) を出す。
// DTD・XSL・HTML などは今までどおり隠す。切り替えは次にフォルダを開いたときから効く。
// -------------------------------------------------------------------------------------------------
export const XmlInTree = {
  KEY: 'edeliv-viewer-xml-in-tree',
  show: true,
  init() {
    try { const v = localStorage.getItem(XmlInTree.KEY); if (v === '0' || v === '1') XmlInTree.show = v === '1'; } catch (e) {}
    const pop = document.getElementById('settings-pop');
    if (!pop) return;
    const r = document.createElement('div');
    r.className = 'set-row';
    r.innerHTML = '<span class="set-label">XML のファイル</span><div class="set-value">' +
      '<label><input type="checkbox" id="xml-in-tree"> 管理ファイルなどの XML もツリーと一覧に出す</label>' +
      '<span class="set-note">XML は木の形で見られます。切り替えは、次にフォルダを開いたときから効きます。DTD・XSL は出しません</span></div>';
    pop.appendChild(r);
    const c = r.querySelector('#xml-in-tree') as HTMLInputElement | null;
    if (!c) return;
    c.checked = XmlInTree.show;
    c.addEventListener('change', () => {
      XmlInTree.show = c.checked;
      try { localStorage.setItem(XmlInTree.KEY, c.checked ? '1' : '0'); } catch (e) {}
    });
  },
  // ツリーに出さない拡張子か
  hides(ext: string, hidden: string[]) { return hidden.includes(ext) && !(ext === 'xml' && XmlInTree.show); }
};
// -------------------------------------------------------------------------------------------------
// 【追加 0.479】LandXML (i-Construction の 3 次元設計データ。J-LandXML・LandXML 1.2) を見やすくする (作者の依頼)
//   ・木の上に概要 (規格の版・適用基準・作成ソフト・単位・座標系・線形・縦断・横断・座標点・面の数) を出す。
//   ・要素の名前に日本語の名前を灰色で添える (Alignment → 線形 など)。日本語の名前でも検索できる。
//   ・Property は「label = value」の 1 行にする (J-LandXML の追加の情報)。
//   中身は今までの XML と同じ木で、読み取りは DOMParser のまま。
// -------------------------------------------------------------------------------------------------
export const LandXml = {
  NAMES: <Record<string, string>>{
    LandXML: '3 次元設計データ', Units: '単位', Metric: 'メートル法', Imperial: 'ヤード・ポンド法',
    CoordinateSystem: '座標系', Project: '工事', Application: '作成ソフト', Author: '作成者',
    Alignments: '線形の一覧', Alignment: '線形', CoordGeom: '平面線形', Line: '直線', Curve: '円弧', Spiral: '緩和曲線',
    IrregularLine: '折れ線', Chain: '線の並び', Start: '始点 (北・東)', End: '終点 (北・東)', Center: '中心 (北・東)', PI: '交点 (北・東)',
    StaEquation: '測点の付け替え', Profile: '縦断', ProfAlign: '縦断線形', ProfSurf: '縦断の地盤線', PVI: '縦断変化点 (測点・高さ)',
    ParaCurve: '縦断曲線 (放物線。測点・高さ)', CircCurve: '縦断曲線 (円。測点・高さ)', CrossSects: '横断の一覧', CrossSect: '横断',
    CrossSectSurf: '横断の地盤', DesignCrossSectSurf: '横断の計画', CrossSectPnt: '横断の点 (中心からの距離・高さ)',
    Superelevation: '片勾配', CgPoints: '座標点の一覧', CgPoint: '座標点 (北・東・高さ)', Surfaces: '面の一覧', Surface: '面',
    Definition: '面の定義', Pnts: '点の一覧', P: '点 (北・東・高さ)', Faces: '三角形の一覧', F: '三角形 (点の番号)',
    SourceData: '元のデータ', Breaklines: '分断線の一覧', Breakline: '分断線', Boundaries: '境界の一覧', Boundary: '境界',
    PntList2D: '点の並び (北・東)', PntList3D: '点の並び (北・東・高さ)', Feature: '追加の情報', Property: '項目',
    Roadways: '道路の一覧', Roadway: '道路', PlanFeatures: '平面の地物の一覧', PlanFeature: '平面の地物',
    Parcels: '区画の一覧', Parcel: '区画', Monuments: '標識の一覧', Monument: '標識', GradeModel: '計画面',
    Survey: '測量', Watersheds: '流域', PipeNetworks: '管路網', Volume: '土量',
    // J-LandXML (Ver.1.8 の仕様書の要素)
    AlignPIs: '交点の一覧', AlignPI: '交点 (IP)', Speeds: '速度の一覧', DesignSpeed: '設計速度', FullSuperelev: '片勾配の全幅',
    FullSuperSta: '片勾配のすりつけの終わりの測点', RunoffSta: 'すりつけの測点', BeginRunoffSta: 'すりつけの始まりの測点',
    BeginRunoutSta: '片勾配の始まりの測点', EndofRunoutSta: '片勾配の終わりの測点', StartofRunoutSta: '片勾配の始まりの測点'
  },
  // J-LandXML の Property の label の日本語の名前 (仕様書で確かめられた名前だけ)
  PROPS: <Record<string, string>>{
    applicationCriterion: '適用基準', projectPhase: '事業の段階', stratumMainData: '地層の主なデータ', differTP: 'T.P との差',
    alignmentRefs: '参照する線形', profAlignRefs: '参照する縦断線形', sta: '測点', tangentDirectionAngle: '接線の方向角',
    classification: '道路の規格', trafficVolume: '計画交通量', side: '左右', method: '線形の作り方', main: '主な間隔', sub: '細かい間隔',
    normalCrown: '標準の横断勾配', singleLaneRoad: '1 車線の道路', useSlopeList: '勾配の一覧を使う', slopeValue: '勾配の値 (測点・%)',
    widthLeftValue: '左の幅 (測点・幅)', widthRightValue: '右の幅 (測点・幅)', pavementClass: '舗装の区分', xSectType: '横断の種類',
    bulkingFactorL: '土量変化率 L', bulkingFactorC: '土量変化率 C', codeCriterion: 'コードの基準', accountingLength: '延長の計上'
  },
  // J-LandXML の名前の値 (Feature の name・Surface の desc・横断の面の name) の日本語の名前
  VALUES: <Record<string, string>>{
    Horizontal: '平面線形の作り方', Interval: '測点の間隔', SuperelevationConfig: '片勾配の設定', WideningList: '拡幅の一覧', SlopeList: '勾配の一覧',
    ReverseCrown: '逆勾配', FlatSta: '勾配 0 の測点', IntermediatePnts: '中間点', WidthStakePnts: '幅杭', AreaPnts: '面積の点', Formation: '施工基面',
    material: '材料', Carriageway: '車道', CenterStrip: '中央帯', MarginalStrip: '側帯', Pavement: '舗装', SlopeFill: '盛土ののり面', SubBase: '路盤',
    SubGrade: '路床', ExistingGround: '現況地盤', FinishedGrade: '仕上げ面', Excavation: '掘削', TargetPnts: '標定点'
  },
  // 要素の名前に添える日本語 (要素の名前と、name・desc の値の分)
  hint(el: Element) {
    const base = LandXml.NAMES[el.localName] || '';
    const v = LandXml.VALUES[el.getAttribute('name') || ''] || LandXml.VALUES[el.getAttribute('desc') || ''] || '';
    return base && v ? base + ' (' + v + ')' : (base || v);
  },
  // LandXML の文書なら概要の [名前, 値] を返す (違えば null)
  summary(doc: Document): [string, string][] | null {
    const root = doc.documentElement;
    if (!root || root.localName !== 'LandXML') return null;
    const all = Array.from(doc.getElementsByTagName('*'));
    const cnt = new Map<string, number>();
    const first = new Map<string, Element>();
    for (const e of all) {
      const n = e.localName;
      cnt.set(n, (cnt.get(n) || 0) + 1);
      if (!first.has(n)) first.set(n, e);
    }
    const out: [string, string][] = [];
    const at = (n: string, ...names: string[]) => { const e = first.get(n); return e ? names.map(a => e.getAttribute(a)).filter(Boolean).join(' ・ ') : ''; };
    const ver = root.getAttribute('version') || (/LandXML-([\d.]+)/.exec(root.namespaceURI || '') || [])[1] || '';
    out.push(['規格', 'LandXML ' + ver]);
    const crit = all.find(e => e.localName === 'Property' && e.getAttribute('label') === 'applicationCriterion');
    if (crit) out.push(['適用基準', (crit.getAttribute('value') || '').replace(/^MlitLandXmlVer\.?/, 'J-LandXML Ver.')]);
    if (first.has('Project')) out.push(['工事', at('Project', 'name')]);
    if (first.has('Application')) out.push(['作成ソフト', at('Application', 'name', 'manufacturer', 'version')]);
    const m = first.get('Metric') || first.get('Imperial');
    if (m) out.push(['単位', [m.getAttribute('linearUnit'), m.getAttribute('angularUnit')].filter(Boolean).join(' ・ ')]);
    if (first.has('CoordinateSystem')) out.push(['座標系', at('CoordinateSystem', 'name', 'horizontalDatum', 'verticalDatum', 'epsgCode')]);
    const n = (k: string) => (cnt.get(k) || 0).toLocaleString();
    const parts: [string, string][] = [['Alignment', '線形'], ['ProfAlign', '縦断線形'], ['CrossSect', '横断'], ['CgPoint', '座標点'], ['Surface', '面']];
    const have = parts.filter(([k]) => cnt.get(k)).map(([k, jp]) => jp + ' ' + n(k));
    if (have.length) out.push(['中身', have.join(' ・ ')]);
    if (cnt.get('P') || cnt.get('F')) out.push(['面の点と三角形', '点 ' + n('P') + ' ・ 三角形 ' + n('F')]);
    return out.filter(r => r[1].trim());
  },
  box(rows: [string, string][]) {
    const d = document.createElement('div');
    d.className = 'dt-lx';
    d.setAttribute('role', 'group');
    d.setAttribute('aria-label', 'LandXML の概要');
    for (const [k, v] of rows) {
      const r = document.createElement('div');
      const a = document.createElement('span'), b = document.createElement('span');
      a.className = 'dt-lx-k';
      a.textContent = k;
      b.textContent = v;
      r.append(a, b);
      d.appendChild(r);
    }
    return d;
  }
};
