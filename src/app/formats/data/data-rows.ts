// 【変更 0.560】24-data-tree.ts から分けた: 行の見た目と作り方 (中身は同じ)。LandXML の日本語の名前を添えるかは引数の cur で決める。
import { DATA_TREE_VALUE_CHARS } from '../../../common/limits';
import { DataRead, JsonNum, Xml, attrPairs, isObj } from './data-read';
import type { DataNode, Parsed } from './data-read';
import { DataTreeState } from './data-state';
import { findAll } from '../../../common/delivery/fulltext';   // 【追加 0.1321】
import { LandXml } from '../landxml/landxml-summary';
import { clipText } from '../../../common/text/clip';   // 【追加 0.1971】

export const DataRows = {
  // ---- 行の見た目 ----
  span(cls: string, t: string) {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = t.length > DATA_TREE_VALUE_CHARS ? clipText(t, DATA_TREE_VALUE_CHARS, ' …(全 ' + t.length.toLocaleString('ja-JP') + ' 文字)') : t;   // 【変更 0.1971】common/text-clip
    return s;
  },
  valueSpans(v: unknown): HTMLElement[] {   // 値の字の要素 (種類ごとに色を分ける)
    const S = DataRows.span;
    if (v === null || v === undefined) return [S('dt-lit', 'null')];
    if (typeof v === 'string') return [S('dt-str', '"' + v + '"')];
    if (typeof v === 'number' || typeof v === 'bigint' || v instanceof JsonNum) return [S('dt-num', String(v))];   // 【変更 0.649】JsonNum は字面のまま (D04)
    if (typeof v === 'boolean') return [S('dt-lit', String(v))];
    if (v instanceof Date) return [S('dt-str', Number.isNaN(v.getTime()) ? String(v) : v.toISOString())];
    if (Array.isArray(v)) return [S('dt-punc', '[ ]')];
    if (isObj(v)) return [S('dt-punc', '{ }')];
    return [S('dt-str', String(v))];
  },
  // 木の 1 行の見出し (名前・値) の span を作る (XML の要素・属性・文字、JSON の値)
  headSpans(e: DataNode, cur: Parsed | null): HTMLElement[] {
    const S = DataRows.span;
    const v = e.v;
    const out: HTMLElement[] = [];
    if (v instanceof Node) {
      switch (v.nodeType) {
        case 1: {
          const el = v as Element;
          out.push(S('dt-key', el.nodeName));
          // 【追加 0.479】LandXML: 要素の名前に日本語の名前を添える。Property は「label = value」の 1 行に
          const lx = cur?.landxml ? LandXml.hint(el) : '';
          if (lx) out.push(S('dt-note', ' ' + lx));
          if (lx && el.localName === 'Property' && el.hasAttribute('label')) {
            const lb = el.getAttribute('label') || '', jp = LandXml.prop(lb);   // 【修正 0.875】自分の持ち物だけを引く (0.848 のレビュー B7)
            out.push(S('dt-punc', ' '), S('dt-attr', lb), S('dt-note', jp ? ' ' + jp : ''), S('dt-punc', ' = '), S('dt-str', el.getAttribute('value') || ''));
            break;
          }
          for (const [an, av] of attrPairs(el)) out.push(S('dt-attr', ' ' + an + '='), S('dt-str', '"' + av + '"'));   // 【変更 0.12241】attrPairs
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
    if (!DataRead.isBranch(e)) out.push(...DataRows.valueSpans(v));
    else out.push(S('dt-punc dt-ob', Array.isArray(v) ? '[' : '{'));   // 開いているときだけ見える
    return out;
  },
  // 木の 1 行 (開く印・見出し・子の入れ物) を作る
  row(e: DataNode) {
    const n = document.createElement('div');
    n.className = 'dt-n';
    n.setAttribute('role', 'treeitem');
    const h = document.createElement('div');
    h.className = 'dt-h';
    const tg = document.createElement('span');
    tg.className = 'dt-tg';
    tg.setAttribute('aria-hidden', 'true');
    const br = DataRead.isBranch(e);
    tg.textContent = br ? '▸' : '';
    h.appendChild(tg);
    h.append(...DataRows.headSpans(e, DataTreeState.cur));
    if (br) {
      n.setAttribute('aria-expanded', 'false');
      h.appendChild(DataRows.span('dt-sum', ' ' + DataRead.summary(e)));
    }
    n.appendChild(h);
    e.el = n;
    DataTreeState.ents.set(n, e);
    if (DataTreeState.q) DataRows.markHead(h);
    return n;
  },
  kidsBox(e: DataNode) {   // 行の子を入れる箱 (無ければ作る)
    const n = e.el;
    if (!n) return null;
    let box = n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (!box) {
      box = document.createElement('div');
      box.className = 'dt-k';
      box.setAttribute('role', 'group');
      n.appendChild(box);
      DataRows.fill(e, box, DataTreeState.CHUNK);
    }
    return box;
  },
  // 子を upto 件目まで出す (続きのボタンは付け直す)
  fill(e: DataNode, box: HTMLElement, upto: number) {
    const ks = DataRead.kids(e);
    const old = box.querySelector(':scope > .dt-more');
    if (old) old.remove();
    const have = box.childElementCount;
    const end = Math.min(ks.length, Math.max(upto, have));
    const frag = document.createDocumentFragment();
    for (let i = have; i < end; i++) frag.appendChild(DataRows.row(ks[i]));
    box.appendChild(frag);
    if (end < ks.length) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dt-more';
      const n = Math.min(DataTreeState.CHUNK, ks.length - end);
      b.textContent = '続きを ' + n.toLocaleString('ja-JP') + ' 件 (残り ' + (ks.length - end).toLocaleString('ja-JP') + ' 件)';
      box.appendChild(b);
    }
  },
  moreOf(b: HTMLElement) {   // 「続き」を押したとき、次の分の行を足す
    const box = b.parentElement;
    const n = box && box.parentElement;
    const e = n && DataTreeState.entOf(n);
    if (!box || !e) return;
    DataRows.fill(e, box, box.querySelectorAll(':scope > .dt-n').length + DataTreeState.CHUNK);
  },
  // 行の中の当たりに印を付ける (付け直す)
  markHead(h: HTMLElement) {
    h.querySelectorAll('mark').forEach(m => m.replaceWith(document.createTextNode(m.textContent || '')));
    h.normalize();
    const q = DataTreeState.q;
    if (!q) return;
    h.querySelectorAll('span:not(.dt-tg):not(.dt-sum)').forEach(s => {
      const tn = s.firstChild;
      if (!tn || tn.nodeType !== 3) return;
      const t = tn.nodeValue || '';
      // 【変更 0.1321】全角・半角 (NFKC)・大文字小文字・空白の違いを見ないで探し (本文で探す common/fulltext・ツリーの検索と同じ)、元の文字の
      // 位置で印を付ける (findAll が元の位置を返す)。0.1301 までは小文字にするだけで、「ＤＷＧ」「１２３」「ｶﾞ」では見つからなかった
      // (0.1153 のレビューの X1 は「字数の変わる正規化で色がずれる」で見送ったが、0.1069 の normWithMap で元の位置が分かる。18 回目のレビューの R2)
      const hits = findAll(t, q);
      if (!hits.length) return;
      const frag = document.createDocumentFragment();
      let at = 0;
      for (const [s0, len] of hits) {
        if (s0 < at) continue;
        if (s0 > at) frag.appendChild(document.createTextNode(t.slice(at, s0)));
        const m = document.createElement('mark');
        m.textContent = t.slice(s0, s0 + Math.max(1, len));
        frag.appendChild(m);
        at = s0 + Math.max(1, len);
      }
      if (at < t.length) frag.appendChild(document.createTextNode(t.slice(at)));
      s.textContent = '';
      s.appendChild(frag);
    });
  },
};
