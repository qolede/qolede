// =================================================================================================
// 【追加 0.926】内容に重ねる部品 (操作盤・属性・レイヤ・3D 点群の操作) を、利用者がドラッグで動かせるようにする (作者の依頼)。
//   操作盤は 0.927 から。ページ送り・文字の帯・参考図のボタン・3D の情報は、つまみを持たず、操作盤などに付いて動く (followers)。
//
// ● 置き方: ドラッグ中は指・マウスについて動き、放すと内容の 6 か所 (左上・上の中央・右上・左下・下の中央・右下) のうち近い所に
//   吸い付く。置き場は「右下」のような名前で覚えるので、窓の大きさを変えても同じ隅に残り、画面の外へ出て戻せなくなることがない。
// ● つかむ所: 部品ごとに付けた「つまみ」(6 つの点のボタン) だけ。写真・図面をドラッグして動かす操作とは、つかむ所で分かれる。
//   つまみに Tab で止まり、矢印キーで隣の置き場へ移せる (キーボード・読み上げソフト向け)。
// ● 覚え方: 置き場を localStorage の edeliv-place-<部品の名前> に保存する。⚙ の「すべて初期値に戻す」は edeliv- の
//   キーを全部消すので、何も足さずに元の位置へ戻る。
// ● 同じ置き場に部品が重なるときは、優先の順 (prio の小さい順) に、置き場の端から内側へ積む (--pp-off に端からの距離を入れる)。
//   上の置き場は関連の帯の高さ (--strip-off) の分も下げる (CSS)。
// ● ⚙ の「操作盤を内容の外の下端に置く」で内容の外へ出しているあいだは、その部品は動かさない (つまみも隠す。CSS)。
//   (0.934 までの「属性を右側に固定」は 0.935 でやめた)
// =================================================================================================
import { ignored } from '../../common/ignore';

export type Place = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';   // 欄の置き場 (左上・上・右上・左下・下・右下)
export const PLACES: Place[] = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
const PLACE_LABEL: Record<Place, string> = { tl: '左上', tc: '上の中央', tr: '右上', bl: '左下', bc: '下の中央', br: '右下' };
const isPlace = (v: unknown): v is Place => typeof v === 'string' && (PLACES as string[]).includes(v);   // 置き場の名前か

// 指・マウスの位置 (x, y。入れ物の左上から) と入れ物の大きさから、吸い付く置き場を決める。
// 横は 3 等分 (左・中央・右)、縦は 2 等分 (上・下)。【変更 0.927】部品の真ん中ではなく、放した所で決める
// (操作盤のように横に長い部品は、つまみを動かした先と真ん中が大きくずれるため)
export function nearestPlace(x: number, y: number, w: number, h: number): Place {
  const col = x < w / 3 ? 'l' : x > (w * 2) / 3 ? 'r' : 'c';
  const row = y < h / 2 ? 't' : 'b';
  return (row + col) as Place;
}

// 矢印キーで隣の置き場へ。端では止まる (回り込まない)
export function stepPlace(p: Place, key: string): Place {
  const cols = ['l', 'c', 'r'];
  let row = p[0], ci = cols.indexOf(p[1]);
  if (key === 'ArrowLeft') ci = Math.max(0, ci - 1);
  else if (key === 'ArrowRight') ci = Math.min(2, ci + 1);
  else if (key === 'ArrowUp') row = 't';
  else if (key === 'ArrowDown') row = 'b';
  return (row + cols[ci]) as Place;
}

// 上 (または下) の段の部品を積んだときの、それぞれの端からの距離 (px)。items は優先の順。
// 【変更 0.927】置き場の名前ではなく横の範囲 (x0〜x1) が重なる相手の内側に積む (横に長い操作盤は、隣の置き場にもかかるため)。
// 見えていない部品は場所を取らない
export function stackOffsets(items: { edge: number; h: number; shown: boolean; x0?: number; x1?: number }[], gap = 8): number[] {
  const out: number[] = [];
  items.forEach((it, i) => {
    let off = it.edge;
    for (let j = 0; j < i; j++) {
      const o = items[j];
      if (!o.shown || !(o.h > 0)) continue;
      const overlap = it.x0 === undefined || o.x0 === undefined || (it.x0 < (o.x1 as number) && o.x0 < (it.x1 as number));
      if (overlap) off = Math.max(off, out[j] + o.h + gap);
    }
    out.push(off);
  });
  return out;
}

export type PanelDef = {   // 置き場を選べる欄 1 つ
  name: string;              // 保存のキーに使う (英字)
  label: string;             // 画面の名前 (「属性」など)
  def: Place;                // 初期値
  prio: number;              // 同じ置き場に積むときの順 (小さいほど端に近い)
  edge: number;              // 置き場の端からの距離 (px)
  el: () => HTMLElement | null;
  head: (el: HTMLElement) => HTMLElement | null;   // つまみを入れる所 (先頭に入れる)。中身を描き直す部品は、毎回探す
  size?: { w: number; h: number };   // 【追加 0.928】角をドラッグして幅と高さを変えられる部品の、最小の幅・高さ (px)
};

const GRIP_SVG = '<svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true" focusable="false">' +
  [3, 7].map(x => [3, 8, 13].map(y => '<circle cx="' + x + '" cy="' + y + '" r="1.4" fill="currentColor"/>').join('')).join('') + '</svg>';

export const PanelPlace = {
  KEY: 'edeliv-place-',
  defs: new Map<string, PanelDef>(),
  places: new Map<string, Place>(),
  dragging: null as null | { name: string },
  _frame: 0,
  _ro: null as ResizeObserver | null,
  // 【変更 0.927】つまみを持たず、ほかの部品に付いて動く部品 (置き場はここで決めて data-place に付ける)。
  //   ページ送り・文字の帯: 操作盤と同じ置き場の、操作盤の内側の隣 (操作盤が無ければ、ページ送りは下の中央、文字の帯は右下)
  //   参考図のボタン: 操作盤が下にあれば同じ置き場、上にあれば右下
  //   3D 点群の情報 (左下)・操作の説明 (右下): 動かさない。操作盤などと同じ置き場なら、その内側に積む
  followers(): { el: HTMLElement; place: Place; edge: number; prio: number }[] {
    const pane = document.getElementById('content-pane');
    if (!pane) return [];
    const out: { el: HTMLElement; place: Place; edge: number; prio: number }[] = [];
    const dock = document.getElementById('view-dock');
    const dockIn = !!dock && dock.parentElement === pane && !dock.hidden;
    const D = PanelPlace.get('dock');
    const put = (el: HTMLElement | null, place: Place, edge: number, prio: number, name: string) => {   // 出ているパネルを、置き場所ごとの並びに入れる
      if (!el || el.parentElement !== pane && !(name.startsWith('pv') && pane.contains(el))) return;
      el.dataset.pp = name;
      if (el.dataset.place !== place) el.dataset.place = place;
      out.push({ el, place, edge, prio });
    };
    if (dockIn) out.push({ el: dock as HTMLElement, place: D, edge: 12, prio: 0 });
    put(document.getElementById('page-bar'), dockIn ? D : 'bc', dockIn ? 12 : 14, 10, 'page-bar');
    put(document.getElementById('text-tools'), dockIn ? D : 'br', 12, 10, 'text-tools');
    put(document.getElementById('floating-ref-container'), dockIn && D[0] === 'b' ? D : 'br', 18, 20, 'ref');
    pane.querySelectorAll<HTMLElement>('.pv-info').forEach(el => put(el, 'bl', 8, 25, 'pv-info'));
    pane.querySelectorAll<HTMLElement>('.pv-hint').forEach(el => put(el, 'br', 8, 25, 'pv-hint'));
    pane.classList.toggle('pp-dock-top', dockIn && D[0] === 't');
    return out;
  },
  afterLayout: [] as (() => void)[],

  get(name: string): Place {   // 欄 name の置き場 (決めていなければ既定)
    const p = PanelPlace.places.get(name);
    if (p) return p;
    const d = PanelPlace.defs.get(name);
    let v: string | null = null;
    try { v = localStorage.getItem(PanelPlace.KEY + name); } catch (e) { ignored('保存した位置を読めなければ初期値', e); }
    const place = isPlace(v) ? v : d ? d.def : 'tl';
    PanelPlace.places.set(name, place);
    return place;
  },
  set(name: string, place: Place, save = true) {   // 欄 name の置き場を替える
    PanelPlace.places.set(name, place);
    if (save) {
      try {
        const d = PanelPlace.defs.get(name);
        if (d && place === d.def) localStorage.removeItem(PanelPlace.KEY + name);
        else localStorage.setItem(PanelPlace.KEY + name, place);
      } catch (e) { ignored('保存できない環境でも今の閲覧では効く', e); }
    }
    PanelPlace.apply(name);
    PanelPlace.layout();
    for (const fn of PanelPlace.onChange) fn(name, place);
  },
  onChange: [] as ((name: string, place: Place) => void)[],
  // 位置をすべて初期値に戻す (保存も消す)。【変更 0.928】大きさと、操作盤を畳んだ状態も戻す
  resetAll() {
    for (const [name, d] of PanelPlace.defs) {
      PanelPlace.set(name, d.def);
      if (d.size) PanelPlace.setSize(name, null);
    }
    PanelPlace.setFolded(false);
  },

  // 部品を登録する。要素がまだ無い部品 (3D 点群の操作は開くたびに作る) は、作ったときに attach を呼ぶ
  register(d: PanelDef) {
    PanelPlace.defs.set(d.name, d);
    const el = d.el();
    if (el) PanelPlace.attach(d.name, el);
  },
  // 欄 (要素) に名前を付けて、覚えた置き場所と大きさを当てる
  attach(name: string, el: HTMLElement) {
    const d = PanelPlace.defs.get(name);
    if (!d) return;
    el.dataset.pp = name;
    PanelPlace.apply(name, el);
    if (d.size) PanelPlace.applySize(name, el);
    PanelPlace.ensureGrip(name, el);
    // 中身を描き直す部品 (レイヤ) は、つまみが消えたら入れ直す
    if (!(el as any)._ppObs && window.MutationObserver) {
      // 【変更 0.938】開く・閉じる (class・hidden の変化) でも並べ直す (937-02)。表示・非表示は大きさが変わらないので ResizeObserver が知らせず、
      // 後から開いたパネルを相手の高さの計算に数えないままになった
      const mo = new MutationObserver(list => {
        PanelPlace.ensureGrip(name, el);
        if (list.some(m => m.type === 'attributes' && m.target === el)) PanelPlace.layout();
      });
      mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      el.addEventListener('transitionend', () => PanelPlace.layout());
      (el as any)._ppObs = mo;
    }
    if (window.ResizeObserver) {
      if (!PanelPlace._ro) PanelPlace._ro = new ResizeObserver(() => PanelPlace.layout());
      PanelPlace._ro.observe(el);
    }
    PanelPlace.layout();
  },
  // 【修正 0.928】開くたびに作る部品 (3D 点群の操作) にも付ける。0.926・0.927 では、つまみで動かしても置き場が変わらなかった
  apply(name: string, el?: HTMLElement | null) {
    const d = PanelPlace.defs.get(name);
    const set = new Set<HTMLElement>(Array.from(document.querySelectorAll<HTMLElement>('[data-pp="' + name + '"]')));
    const own = el || (d ? d.el() : null);
    if (own) set.add(own);
    const p = PanelPlace.get(name);
    for (const target of set) {
      target.dataset.place = p;
      const g = target.querySelector<HTMLElement>('.pp-grip');
      if (g) PanelPlace.labelGrip(g, name);
    }
  },
  labelGrip(g: HTMLElement, name: string) {   // つまみの説明を今の置き場に合わせる
    const d = PanelPlace.defs.get(name);
    if (!d) return;
    const p = PanelPlace.get(name);
    const t = d.label + 'の位置: ' + PLACE_LABEL[p] + '。ドラッグすると 6 か所のうち近い所に置きます (矢印キーでも動かせます)';
    if (g.title !== t) g.title = t;
    const a = d.label + 'を動かす (今は' + PLACE_LABEL[p] + '。矢印キーで移動)';
    if (g.getAttribute('aria-label') !== a) g.setAttribute('aria-label', a);
  },
  ensureGrip(name: string, el: HTMLElement) {   // 欄につまみを付ける (大きさを変えられる欄には大きさのつまみも)
    const d = PanelPlace.defs.get(name);
    if (!d) return;
    if (d.size) PanelPlace.ensureSizer(name, el);
    const head = d.head(el);
    if (!head || head.querySelector(':scope > .pp-grip')) return;
    const g = document.createElement('button');
    g.type = 'button';
    g.className = 'pp-grip';
    g.innerHTML = GRIP_SVG;
    head.prepend(g);
    PanelPlace.labelGrip(g, name);
    PanelPlace.bindGrip(g, name, el);
  },

  // ---------------------------------------------------------------------------------------------
  // つまみの操作 (ドラッグ・矢印キー)
  bindGrip(g: HTMLElement, name: string, el: HTMLElement) {
    g.addEventListener('keydown', e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault(); e.stopPropagation();
        const p = PanelPlace.get(name), q = stepPlace(p, e.key);
        if (q !== p) { PanelPlace.set(name, q); PanelPlace.announce((PanelPlace.defs.get(name)?.label || '') + 'を' + PLACE_LABEL[q] + 'に置きました'); }
        g.focus();
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.stopPropagation();   // 押してもファイルを送らない (つまみは押しても何も起きない)
      }
    });
    g.addEventListener('click', e => e.stopPropagation());
    g.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || PanelPlace.dragging) return;
      const host = el.parentElement;
      if (!host) return;
      e.preventDefault(); e.stopPropagation();
      try { g.setPointerCapture(e.pointerId); } catch (err) { ignored('捕まえられなくても動く', err); }
      const r0 = el.getBoundingClientRect(), hr = host.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const base = (cs.translate && cs.translate !== 'none' ? cs.translate : '0px 0px').split(' ');
      const bx = base[0], by = base[1] || '0px';
      const sx = e.clientX, sy = e.clientY;
      let moved = false, place = PanelPlace.get(name);
      // 置き場の見本と、標準PDF (iframe) の上でも動きを拾うための覆い
      const veil = document.createElement('div');
      veil.className = 'pp-veil';
      for (const p of PLACES) {
        const s = document.createElement('div');
        s.className = 'pp-slot';
        s.dataset.place = p;
        s.style.width = Math.min(r0.width, hr.width - 24) + 'px';
        s.style.height = Math.min(r0.height, hr.height - 24) + 'px';
        veil.appendChild(s);
      }
      host.appendChild(veil);
      el.classList.add('pp-dragging');
      PanelPlace.dragging = { name };
      const mark = () => veil.querySelectorAll<HTMLElement>('.pp-slot').forEach(s => s.classList.toggle('is-near', s.dataset.place === place));   // 近い置き場所の枠に印を付ける
      mark();
      // 【変更 0.3754】window で受けるイベントは 1 つの AbortController の signal で付け、終わりに abort() 1 回で外す (新しい書き方の 2 回目の K3。
      // 0.3753 までは付けたときと同じ関数・capture を removeEventListener に 4 つ並べていた)
      const ac = new AbortController(), on = { capture: true, signal: ac.signal };
      const move = (ev: PointerEvent) => {   // パネルを引いて動かす
        if (ev.pointerId !== e.pointerId) return;
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        el.style.translate = 'calc(' + bx + ' + ' + dx + 'px) calc(' + by + ' + ' + dy + 'px)';
        const q = nearestPlace(ev.clientX - hr.left, ev.clientY - hr.top, hr.width, hr.height);
        if (q !== place) { place = q; mark(); }
      };
      let done = false;
      const end = (ev: PointerEvent, cancel: boolean) => {   // 引き終わり (cancel なら元の場所に戻す)
        if (ev.pointerId !== e.pointerId || done) return;
        done = true;
        ac.abort();
        veil.remove();
        el.classList.remove('pp-dragging');
        el.style.translate = '';
        PanelPlace.dragging = null;
        if (moved && !cancel && place !== PanelPlace.get(name)) {
          PanelPlace.set(name, place);
          PanelPlace.announce((PanelPlace.defs.get(name)?.label || '') + 'を' + PLACE_LABEL[place] + 'に置きました');
        }
      };
      const up = (ev: PointerEvent) => end(ev, false);   // 指やマウスを離したとき
      const cc = (ev: PointerEvent) => end(ev, true);
      // ドラッグ中の Esc は取りやめ (元の場所に戻す)
      const esc = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault(); ev.stopPropagation();
        try { g.releasePointerCapture(e.pointerId); } catch (err) { ignored('放せなくても後片付けはする', err); }
        end({ pointerId: e.pointerId } as PointerEvent, true);
      };
      // 【修正 0.938】動き・放す・取り消しは window で受ける (Fable レビュー A5)。0.937 まではつまみ (g) で受けたので、ドラッグ中に欄が
      // 描き直されて (背景色の切替など) つまみが文書から外れると放したことが届かず、覆いが残ってどのつまみも動かせなくなった
      window.addEventListener('pointermove', move, on);
      window.addEventListener('pointerup', up, on);
      window.addEventListener('pointercancel', cc, on);
      window.addEventListener('keydown', esc, on);
    });
  },
  // 読み上げソフト向けに、置いた場所を知らせる
  announce(text: string) {
    let n = document.getElementById('pp-live');
    if (!n) {
      n = document.createElement('div');
      n.id = 'pp-live';
      n.setAttribute('role', 'status');
      n.setAttribute('aria-live', 'polite');
      document.body.appendChild(n);
    }
    n.textContent = text;
  },

  // ---------------------------------------------------------------------------------------------
  // 同じ置き場の部品を積む。大きさ・置き場・表示が変わるたびに呼ぶ (次の描画の前に 1 回だけ)
  layout() {
    if (PanelPlace._frame) return;
    const run = () => { PanelPlace._frame = 0; PanelPlace.layoutNow(); };   // 並べ直しを 1 回だけ行う
    if (typeof requestAnimationFrame === 'function') PanelPlace._frame = requestAnimationFrame(run) as unknown as number;
    else run();
  },
  // 置いた欄の位置を、表示の枠の端に沿って重ならないように並べ直す
  layoutNow() {
    const pane = document.getElementById('content-pane');
    if (!pane) return;
    type M = { el: HTMLElement; place: Place; edge: number; prio: number };   // 今出ている欄 1 つと、置き場
    const ms: M[] = [];
    for (const [name, d] of PanelPlace.defs) {
      if (name === 'dock') continue;   // 操作盤は followers が並べる (狭い画面では段の 3 か所に場所を取るため)
      const list = name === 'pv' ? Array.from(pane.querySelectorAll<HTMLElement>('[data-pp="pv"]')) : [d.el()].filter(Boolean) as HTMLElement[];
      for (const el of list) if (pane.contains(el)) ms.push({ el, place: PanelPlace.get(name), edge: d.edge, prio: d.prio });
    }
    for (const f of PanelPlace.followers()) if (pane.contains(f.el)) ms.push(f);   // 置き場 (data-place) は followers が付ける
    // 上の段・下の段ごとに、横の範囲が重なる部品を優先の順に積む (横の位置は積み方で変わらないので、今の位置で測る)
    const placed: { m: M; row: string; off: number; h: number; shown: boolean; x0: number; x1: number; sized: boolean; want: number }[] = [];
    const paneH = pane.clientHeight;
    // CSS の長さの字を数に (読めなければ d)
    const px = (v: string, d: number) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
    for (const row of ['t', 'b']) {
      const group = ms.filter(m => m.place[0] === row).sort((a, b) => a.prio - b.prio);
      const items = group.map(m => {
        // 【変更 0.938】レイヤの欄は show の印で見る (Fable レビュー A2。閉じるときは visibility が 0.25 秒遅れて hidden になり、閉じた直後の並べ直しで場所を取った)
        const shown = !!m.el.getClientRects().length && (m.el.id === 'overlay-layers' ? m.el.classList.contains('show') : getComputedStyle(m.el).visibility !== 'hidden');
        const r = m.el.getBoundingClientRect();
        // 【追加 0.939】高さの変わる部品が、今の上限いっぱいまで伸びているか (C1・C2)。伸びていれば「もっと欲しい」(want は無限)、
        // 上限より低ければ、その高さが欲しい高さ。測った高さは、前回の --pp-off・--pp-opp のもとでの高さなので、上限も前回の値で数える
        let want = shown ? r.height : 0;
        const d0 = PanelPlace.defs.get(m.el.dataset.pp || '');
        if (shown && d0 && d0.size) {
          let strip = 0;
          try { strip = px(getComputedStyle(m.el).getPropertyValue('--strip-off'), 0); } catch (e) { ignored('測れなければ 0', e); }
          let cap = paneH - px(m.el.style.getPropertyValue('--pp-off'), 15) - px(m.el.style.getPropertyValue('--pp-opp'), 15) - strip;
          if (m.el.id === 'overlay-layers') cap = Math.min(cap, window.innerHeight * 0.78);
          if (r.height >= cap - 2) want = Infinity;
        }
        return { edge: m.edge, h: shown ? r.height : 0, shown, x0: r.left, x1: r.right, want };
      });
      const offs = stackOffsets(items);
      group.forEach((m, i) => {
        const v = offs[i] + 'px';
        if (m.el.style.getPropertyValue('--pp-off') !== v) m.el.style.setProperty('--pp-off', v);
        const d = PanelPlace.defs.get(m.el.dataset.pp || '');
        placed.push({ m, row, off: offs[i], h: items[i].h, shown: items[i].shown, x0: items[i].x0, x1: items[i].x1, sized: !!d?.size, want: items[i].want });
      });
    }
    // 【追加 0.928】高さの変わる部品 (属性・レイヤ) は、反対側の段にある操作盤などに届かない高さまでにする (--pp-opp)。
    // 0.927 までは、左上の長い属性が右下から伸びた操作盤のつまみ・ボタンを覆い、押せなくなった
    // 【修正 0.938】反対側の段の部品も高さの変わる部品 (属性とレイヤを同じ列の上下に置いたとき) なら、相手には画面の半分までを譲る (937-02)。
    // 0.937 までは高さの変わる部品どうしを数えず、大きくした属性がレイヤの「閉じる」を覆って押せなくなった。
    // 相手が半分より低ければ、その高さだけ避ける (低いパネルの分まで縮めない)
    // 【修正 0.939】相手に譲る高さは、相手の「欲しい高さ」(want) と、2 つで使える高さの半分の、小さい方にする (Fable レビュー C2)。
    // 0.938 は相手の今の高さで決めたので、互いの結果が次の回の入力になり、開いた直後に高さが 8 回ほど行き来してから止まった
    // (止まるのはレイヤの欄の枠線 2px のおかげで、枠線の指定が変われば止まらなくなる形だった)。
    // 同じ段に積んだ高さの変わる部品 (属性とレイヤを同じ置き場にしたとき) にも、同じ決め方で場所を残す (C1)。0.938 は先に積む部品が
    // 高さを全部使い、後に積む部品が枠の外へ押し出された (下の段では見出しと「閉じる」が枠の上に出て、閉じられなかった)
    for (const p of placed) {
      if (!p.sized) continue;
      let opp = 15;
      for (const o of placed) {
        if (o.row === p.row || !o.shown || !(o.h > 0) || !(p.x0 < o.x1 && o.x0 < p.x1)) continue;
        const room = Math.max(0, paneH - p.off - o.off - 8);
        const oh = o.sized ? Math.min(o.want, room / 2) : o.h;
        opp = Math.max(opp, o.off + oh + 8);
      }
      if (p.shown) for (const q of placed) {
        if (q === p || q.row !== p.row || !q.sized || !q.shown || !(q.off > p.off) || !(p.x0 < q.x1 && q.x0 < p.x1)) continue;
        const room = Math.max(0, paneH - p.off - opp - 8);
        opp += 8 + Math.min(q.want, room / 2);
      }
      const v = Math.round(opp) + 'px';
      if (p.m.el.style.getPropertyValue('--pp-opp') !== v) p.m.el.style.setProperty('--pp-opp', v);
    }
    for (const fn of PanelPlace.afterLayout) fn();
  },

  // ---------------------------------------------------------------------------------------------
  // 【追加 0.928】属性・レイヤの大きさ。内側の角 (置き場の反対側の角) をドラッグして、幅と高さを変える。
  // localStorage の edeliv-size-<名前> に「幅,高さ」で保存する。角をダブルクリックすると元の大きさに戻す
  SIZE_KEY: 'edeliv-size-',
  SIZE_SLOP: 3,   // 【追加 0.939】大きさのつまみで、この px 以上動いた向きだけを変える
  // 【変更 0.939】幅だけ・高さだけを変えたときは、変えていない方を空にして保存する (「600,」「,240」。938-03)。空の方は元の大きさのまま
  getSize(name: string): { w: number | null; h: number | null } | null {
    let v: string | null = null;
    try { v = localStorage.getItem(PanelPlace.SIZE_KEY + name); } catch (e) { ignored('保存した大きさを読めなければ元の大きさ', e); }
    const m = v ? /^(\d{2,5})?,(\d{2,5})?$/.exec(v) : null;
    if (!m || (m[1] === undefined && m[2] === undefined)) return null;
    return { w: m[1] === undefined ? null : Number(m[1]), h: m[2] === undefined ? null : Number(m[2]) };
  },
  setSize(name: string, size: { w: number | null; h: number | null } | null) {
    try {
      if (size && (size.w != null || size.h != null)) localStorage.setItem(PanelPlace.SIZE_KEY + name, (size.w == null ? '' : Math.round(size.w)) + ',' + (size.h == null ? '' : Math.round(size.h)));
      else localStorage.removeItem(PanelPlace.SIZE_KEY + name);
    } catch (e) { ignored('保存できない環境でも今の閲覧では効く', e); }
    PanelPlace.applySize(name);
  },
  applySize(name: string, el?: HTMLElement | null) {   // 覚えた大きさを欄に当てる
    const d = PanelPlace.defs.get(name);
    const target = el || (d ? d.el() : null);
    if (!target) return;
    const s = PanelPlace.getSize(name);
    if (s && s.w != null) target.style.setProperty('--pp-w', s.w + 'px'); else target.style.removeProperty('--pp-w');
    if (s && s.h != null) target.style.setProperty('--pp-h', s.h + 'px'); else target.style.removeProperty('--pp-h');
    PanelPlace.layout();
  },
  /** 【追加 0.938】width・height に書く値の基準での大きさ (box-sizing が content-box なら枠線と内側の余白を除く) */
  innerSize(el: HTMLElement): { width: number; height: number } {
    const r = el.getBoundingClientRect();
    let cs: CSSStyleDeclaration | null = null;
    try { cs = getComputedStyle(el); } catch (e) { ignored('測れなければ外側の大きさ', e); }
    if (!cs || cs.boxSizing === 'border-box') return { width: r.width, height: r.height };
    const n = (v: string) => parseFloat(v) || 0;   // px の値を数に (空なら 0)
    return { width: r.width - n(cs.borderLeftWidth) - n(cs.borderRightWidth) - n(cs.paddingLeft) - n(cs.paddingRight),
      height: r.height - n(cs.borderTopWidth) - n(cs.borderBottomWidth) - n(cs.paddingTop) - n(cs.paddingBottom) };
  },
    ensureSizer(name: string, el: HTMLElement) {   // 大きさのつまみを付ける (1 度だけ)
    if (el.querySelector(':scope > .pp-size')) return;
    const d = PanelPlace.defs.get(name);
    if (!d || !d.size) return;
    const min = d.size;
    const h = document.createElement('div');
    h.className = 'pp-size';
    h.title = d.label + 'の大きさ: ドラッグで幅と高さを変えます (ダブルクリックで元の大きさ)';
    h.setAttribute('aria-hidden', 'true');   // キーボードでは ⚙ の「部品の位置」の「初期値に戻す」で戻す
    el.appendChild(h);
    h.addEventListener('dblclick', e => { e.stopPropagation(); PanelPlace.setSize(name, null); });
    // 【追加 0.939】下の段では高さだけを変えるので、説明もそれに合わせる (C5)
    h.addEventListener('pointerenter', () => {
      h.title = d.label + 'の大きさ: ' + (PanelPlace.get(name)[0] === 'b' ? 'ドラッグで高さを変えます' : 'ドラッグで幅と高さを変えます') + ' (ダブルクリックで元の大きさ)';
    });
    h.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      const host = el.parentElement;
      if (!host) return;
      e.preventDefault(); e.stopPropagation();
      try { h.setPointerCapture(e.pointerId); } catch (err) { ignored('捕まえられなくても動く', err); }
      const hr = host.getBoundingClientRect();
      // 【修正 0.938】始めの大きさは --pp-w・--pp-h と同じ基準 (枠線・内側の余白を除いた幅・高さ) で測る (937-05)。0.937 までは外側の大きさ
      // (getBoundingClientRect) に動いた分を足したので、枠線のあるレイヤの欄は、高さだけを変えても幅が 1 回ごとに 2px 広がった
      const r0 = PanelPlace.innerSize(el);
      const p = PanelPlace.get(name);
      const sx = p[0] === 'b' ? 0 : p[1] === 'l' ? 1 : p[1] === 'r' ? -1 : 2, sy = p[0] === 't' ? 1 : -1;
      const maxW = Math.max(min.w, hr.width - 30), maxH = Math.max(min.h, hr.height - 30);
      const veil = document.createElement('div');
      veil.className = 'pp-veil pp-veil-size';
      host.appendChild(veil);
      el.classList.add('pp-dragging');
      // 【修正 0.939】動かした向き (幅・高さ) だけを変えて保存する (938-03)。0.938 までは、高さだけを変えても、そのとき見えていた幅を
      // 一緒に保存した。狭い画面では幅が画面に収まるよう一時的に縮めてあるので、縮んだ幅が保存され、画面を広げても元の幅に戻らなかった。
      // 動かしていない向きは、保存してあった値 (無ければ元の大きさ) のままにする。3px 未満の動きは、その向きを動かしたことにしない
      const saved = PanelPlace.getSize(name);
      let cur: { w: number | null; h: number | null } | null = null;
      let movedX = false, movedY = false;
      const ac = new AbortController(), on = { capture: true, signal: ac.signal };   // 【変更 0.3754】終わりに abort() 1 回で外す (K3)
      const move = (ev: PointerEvent) => {   // つまみを引いて大きさを変える
        if (ev.pointerId !== e.pointerId) return;
        const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
        // 【修正 0.939】下の段では、つまみは上の辺の真ん中にあって上下の矢印を出すので、高さだけを変える (Fable レビュー C5。0.938 は横に
        // ぶれた分だけ幅も変えて保存した)。幅は、上の段に置いたときに角で変える
        if (sx !== 0 && Math.abs(dx) >= PanelPlace.SIZE_SLOP) movedX = true;
        if (Math.abs(dy) >= PanelPlace.SIZE_SLOP) movedY = true;
        if (!movedX && !movedY) return;
        const w = movedX ? Math.min(maxW, Math.max(min.w, r0.width + sx * dx)) : (saved ? saved.w : null);
        const hh = movedY ? Math.min(maxH, Math.max(min.h, r0.height + sy * dy)) : (saved ? saved.h : null);
        cur = { w, h: hh };
        if (movedX) el.style.setProperty('--pp-w', Math.round(w!) + 'px');
        if (movedY) el.style.setProperty('--pp-h', Math.round(hh!) + 'px');
      };
      // 【修正 0.938】取り消された (pointercancel) ときは保存せず、動かす前の大きさに戻す (937-06。0.937 までは途中の大きさを保存した)
      let done = false;
      const end = (ev: PointerEvent) => {   // 大きさの変更を終える
        if (ev.pointerId !== e.pointerId || done) return;
        done = true;
        ac.abort();
        veil.remove();
        el.classList.remove('pp-dragging');
        if (ev.type === 'pointercancel') PanelPlace.applySize(name, el);
        else if (cur) PanelPlace.setSize(name, cur);
      };
      // 【追加 0.942】ドラッグ中の Esc と、窓がフォーカスを失ったときは取りやめ (元の大きさに戻す)。場所を動かすつまみと同じ (Q39-03)
      const abort = () => {
        try { h.releasePointerCapture(e.pointerId); } catch (err) { ignored('放せなくても後片付けはする', err); }
        end({ pointerId: e.pointerId, type: 'pointercancel' } as PointerEvent);
      };
      const esc = (ev: KeyboardEvent) => { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); abort(); };   // Esc で取りやめる
      const lost = () => abort();   // 画面から外れたら取りやめる
      window.addEventListener('keydown', esc, on);
      window.addEventListener('blur', lost, { signal: ac.signal });
      window.addEventListener('pointermove', move, on);   // 【修正 0.938】つまみと同じく window で受ける (A5)
      window.addEventListener('pointerup', end, on);
      window.addEventListener('pointercancel', end, on);
    });
  },

  // ---------------------------------------------------------------------------------------------
  // 【追加 0.928】操作盤を畳む。可変の操作 (拡大縮小・回転など) を隠し、つまみ・畳むボタン・ファイルの送りだけを残す (1 段)。
  // 200% に拡大した 1280×800 などで、2 段の操作盤が写真に重なる所を減らす (0.877 のレビューの K14)。edeliv-dock-folded に保存する
  FOLD_KEY: 'edeliv-dock-folded',
  folded(): boolean {   // 操作盤を畳んでいるか
    try { return localStorage.getItem(PanelPlace.FOLD_KEY) === '1'; } catch (e) { ignored('保存した設定を読めなければ広げたまま', e); return false; }
  },
  setFolded(on: boolean) {   // 操作盤を畳む・広げる (覚える)
    try { if (on) localStorage.setItem(PanelPlace.FOLD_KEY, '1'); else localStorage.removeItem(PanelPlace.FOLD_KEY); } catch (e) { ignored('保存できない環境でも今の閲覧では効く', e); }
    PanelPlace.applyFold();
  },
  // 下の操作盤を畳むかを当てる
  applyFold() {
    const dock = document.getElementById('view-dock');
    const on = PanelPlace.folded();
    if (dock) dock.classList.toggle('dock-folded', on);
    const b = document.getElementById('dock-fold');
    if (b) {
      b.setAttribute('aria-expanded', String(!on));
      b.title = on ? '操作盤を広げる (拡大縮小・回転などを出す)' : '操作盤を畳む (ファイルの送りだけを残し、内容に重なる所を減らす)';
      b.setAttribute('aria-label', on ? '操作盤を広げる' : '操作盤を畳む');
      b.textContent = on ? '»' : '«';
    }
    const box = document.getElementById('pp-fold-box') as HTMLInputElement | null;
    if (box) box.checked = on;
    for (const fn of PanelPlace.onFold) fn(on);
    PanelPlace.layout();
  },
  onFold: [] as ((on: boolean) => void)[],
  initFold() {   // 操作盤を畳むボタンを用意する
    const dock = document.getElementById('view-dock');
    const handle = document.getElementById('dock-handle');
    if (!dock || !handle || document.getElementById('dock-fold')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'dock-fold';
    b.className = 'tb-btn';
    b.setAttribute('aria-controls', 'dock-tools');
    handle.appendChild(b);
    b.addEventListener('click', () => PanelPlace.setFolded(!PanelPlace.folded()));
    b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    PanelPlace.applyFold();
  },

  // ---------------------------------------------------------------------------------------------
  // 【追加 0.928】⚙ の「部品の位置」の行。部品ごとの置き場の選択欄、操作盤を畳む、位置と大きさを初期値に戻す
  buildSettings(pop: HTMLElement | null) {
    if (!pop || document.getElementById('set-panel-place')) return;
    const row = document.createElement('div');
    row.className = 'set-row';
    row.id = 'set-panel-place';
    const label = document.createElement('span');
    label.className = 'set-label';
    label.textContent = '部品の位置';
    const val = document.createElement('div');
    val.className = 'set-value';
    const sels: HTMLSelectElement[] = [];
    for (const [name, d] of PanelPlace.defs) {
      const l = document.createElement('label');
      l.className = 'pp-set-item';
      const s = document.createElement('select');
      s.dataset.ppSel = name;
      for (const p of PLACES) { const o = document.createElement('option'); o.value = p; o.textContent = PLACE_LABEL[p]; s.appendChild(o); }
      s.value = PanelPlace.get(name);
      s.addEventListener('change', () => { if (isPlace(s.value)) PanelPlace.set(name, s.value); });
      l.append(d.label + ' ', s);
      val.appendChild(l);
      sels.push(s);
    }
    const fl = document.createElement('label');
    const fb = document.createElement('input');
    fb.type = 'checkbox';
    fb.id = 'pp-fold-box';
    fb.checked = PanelPlace.folded();
    fb.addEventListener('change', () => PanelPlace.setFolded(fb.checked));
    fl.append(fb, '操作盤を畳む (ファイルの送りだけを残す)');
    val.appendChild(fl);
    const rb = document.createElement('button');
    rb.type = 'button';
    rb.id = 'pp-reset';
    rb.textContent = '位置と大きさを初期値に戻す';
    rb.addEventListener('click', () => PanelPlace.resetAll());
    rb.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    val.appendChild(rb);
    const note = document.createElement('span');
    note.className = 'set-note';
    note.textContent = '部品の左上のつまみ (6 つの点) をドラッグすると、6 か所のうち近い所に置きます。つまみで矢印キーを押しても動かせます。' +
      '属性・レイヤは内側の角をドラッグすると大きさを変えられます。「操作盤を内容の外の下端に置く」を選んでいるあいだは、操作盤は動かしません';
    val.appendChild(note);
    row.append(label, val);
    pop.appendChild(row);
    PanelPlace.onChange.push((name, place) => { for (const s of sels) if (s.dataset.ppSel === name && s.value !== place) s.value = place; });
  },

  // ---------------------------------------------------------------------------------------------
  init() {
    // 【追加 0.927】操作盤。つまみは操作盤の左端 (送りの反対側)
    PanelPlace.register({
      name: 'dock', label: '操作盤', def: 'br', prio: 0, edge: 12,
      el: () => document.getElementById('view-dock'),
      // 【変更 0.928】つまみと「畳む」のボタンを、操作盤の左端の入れ物 (#dock-handle) にまとめる
      head: el => {
        let h = el.querySelector<HTMLElement>(':scope > #dock-handle');
        if (!h) { h = document.createElement('div'); h.id = 'dock-handle'; el.prepend(h); }
        return h;
      }
    });
    PanelPlace.initFold();
    for (const id of ['page-bar', 'text-tools', 'floating-ref-container']) {
      const el = document.getElementById(id);
      if (el && window.ResizeObserver) {
        if (!PanelPlace._ro) PanelPlace._ro = new ResizeObserver(() => PanelPlace.layout());
        PanelPlace._ro.observe(el);
      }
    }
    PanelPlace.register({
      name: 'attr', label: '属性', def: 'tl', prio: 50, edge: 15, size: { w: 240, h: 140 },
      el: () => document.getElementById('attr-host'),
      head: el => el.querySelector<HTMLElement>('.attr-heading')
    });
    PanelPlace.register({
      name: 'layers', label: 'レイヤ', def: 'tr', prio: 40, edge: 15, size: { w: 200, h: 140 },
      el: () => document.getElementById('overlay-layers'),
      head: el => el.querySelector<HTMLElement>('.lp-head')
    });
    PanelPlace.register({
      name: 'pv', label: '3D 点群の操作', def: 'tl', prio: 30, edge: 8,
      el: () => null,   // 点群を開くたびに作る (formats/points/point-view が attach を呼ぶ)
      head: el => el
    });
    const pane = document.getElementById('content-pane');
    if (pane && window.ResizeObserver) {
      if (!PanelPlace._ro) PanelPlace._ro = new ResizeObserver(() => PanelPlace.layout());
      PanelPlace._ro.observe(pane);
    }
    window.addEventListener('resize', () => PanelPlace.layout());
  }
};
