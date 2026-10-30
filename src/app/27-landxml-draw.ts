// =================================================================================================
// 【追加 0.480】LandXML (J-LandXML を含む) の図 (LandXmlDraw): 平面・縦断・横断を SVG で描く (作者の依頼)
//
// TextView の「図」で使う (LandXML のときだけ出る)。ネットには繋がず、部品も増やさない (SVG を自前で作る)。
//   ・平面: 線形 (直線・円弧・緩和曲線・折れ線)、測点の目盛り、座標点 (CgPoint)、面 (TIN) の三角形の辺。北が上。
//   ・縦断: 計画の縦断線形 (PVI と縦断曲線)、地盤線 (ProfSurf)。縦の倍率を選べる。
//   ・横断: 測点ごとの横断面 (CrossSectSurf・DesignCrossSectSurf)。◀ ▶ で測点を送る。
//   ・ホイール・ドラッグ・2 本指の操作で拡大縮小と移動。+ − 0 は TextView から。
//   ・図はすべて textContent と属性で作る (中身を HTML として読まない)。
//   ・座標は LandXML の「北 東 高さ」の順で、画面では 東 を右、北 を上にする。緩和曲線は交点 (PI) を通る
//     2 次曲線で近い形に略して描く (厳密な形ではない)。
// =================================================================================================
import { LandXml } from './24-data-tree';

type P2 = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }
interface Surf { name: string; side: string; design: boolean; pts: P2[] }
interface Sect { sta: number; name: string; surfs: Surf[] }
interface Prof { name: string; pts: P2[]; ground: boolean }
interface Align { name: string; staStart: number; plan: P2[]; cum: number[]; total: number; profs: Prof[]; sects: Sect[] }
interface Cg { name: string; code: string; p: P2; z: number | null }
interface Model {
  aligns: Align[]; cg: Cg[]; tin: string; tinFaces: number; tinPts: number;
  org: P2; planBox: Box | null; notes: string[];
}
type Tab = 'plan' | 'prof' | 'sect';

const NS = 'http://www.w3.org/2000/svg';
const kids = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name);
const kid = (el: Element, name: string) => kids(el, name)[0] || null;
const all = (el: Element | Document, name: string) => Array.from(el.getElementsByTagName('*')).filter(c => c.localName === name);
const nums = (t: string | null | undefined) => (t || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
const fin = (n: number) => typeof n === 'number' && isFinite(n);
// 「北 東」の並びの座標を [東, 北] にする
const pEN = (el: Element | null): P2 | null => {
  if (!el) return null;
  const a = nums(el.textContent);
  return a.length >= 2 && fin(a[0]) && fin(a[1]) ? [a[1], a[0]] : null;
};
const niceStep = (raw: number) => {
  if (!(raw > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e;
};
const fmt = (n: number, d = 3) => (Math.abs(n) < Math.pow(10, -d) / 2 ? 0 : n).toLocaleString('ja-JP', { maximumFractionDigits: d, minimumFractionDigits: 0 });   // -0 は 0 と出す
const el = (tag: string, attrs: Record<string, string | number>, parent?: Element, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
};
const grow = (b: Box | null, x: number, y: number): Box => {
  if (!b) return { x0: x, y0: y, x1: x, y1: y };
  if (x < b.x0) b.x0 = x;
  if (x > b.x1) b.x1 = x;
  if (y < b.y0) b.y0 = y;
  if (y > b.y1) b.y1 = y;
  return b;
};

// ---- 読み取り ----
const Read = {
  // 平面線形 (CoordGeom) を点の並び [東, 北] にする。円弧は 5 度ごと、緩和曲線は 2 次曲線で 12 分割に略す
  coordGeom(cg: Element): P2[] {
    const out: P2[] = [];
    const push = (p: P2) => { const l = out[out.length - 1]; if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p); };
    const walk = (parent: Element) => {
      for (const c of Array.from(parent.children)) {
        const s = pEN(kid(c, 'Start')), e = pEN(kid(c, 'End'));
        switch (c.localName) {
          case 'Line':
            if (s && e) { push(s); push(e); }
            break;
          case 'Curve': {
            if (!s || !e) break;
            const m = pEN(kid(c, 'Center'));
            push(s);
            if (m) {
              const cw = (c.getAttribute('rot') || '').toLowerCase() === 'cw';
              const a0 = Math.atan2(s[1] - m[1], s[0] - m[0]);
              let a1 = Math.atan2(e[1] - m[1], e[0] - m[0]);
              if (cw) { while (a1 > a0) a1 -= 2 * Math.PI; } else { while (a1 < a0) a1 += 2 * Math.PI; }
              const r = Math.hypot(s[0] - m[0], s[1] - m[1]);
              const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 36)));
              for (let i = 1; i < n; i++) { const a = a0 + (a1 - a0) * i / n; push([m[0] + r * Math.cos(a), m[1] + r * Math.sin(a)]); }
            }
            push(e);
            break;
          }
          case 'Spiral': {
            if (!s || !e) break;
            const pi = pEN(kid(c, 'PI'));
            push(s);
            if (pi) {
              for (let i = 1; i < 12; i++) {
                const t = i / 12, u = 1 - t;
                push([u * u * s[0] + 2 * u * t * pi[0] + t * t * e[0], u * u * s[1] + 2 * u * t * pi[1] + t * t * e[1]]);
              }
            }
            push(e);
            break;
          }
          case 'IrregularLine': {
            if (s) push(s);
            for (const l of kids(c, 'PntList2D')) {
              const a = nums(l.textContent);
              for (let i = 0; i + 1 < a.length; i += 2) if (fin(a[i]) && fin(a[i + 1])) push([a[i + 1], a[i]]);
            }
            if (e) push(e);
            break;
          }
          case 'Chain': walk(c); break;
          default: break;
        }
      }
    };
    walk(cg);
    return out;
  },
  // 縦断: PVI・縦断曲線 (放物線・円。2 次曲線で略す)・地盤線。点は [測点, 標高]
  profile(pr: Element): Prof[] {
    const out: Prof[] = [];
    for (const pa of kids(pr, 'ProfAlign')) {
      const vs: { kind: string; sta: number; z: number; len: number }[] = [];
      for (const c of Array.from(pa.children)) {
        if (c.localName !== 'PVI' && c.localName !== 'ParaCurve' && c.localName !== 'CircCurve') continue;
        const a = nums(c.textContent);
        if (a.length < 2 || !fin(a[0]) || !fin(a[1])) continue;
        vs.push({ kind: c.localName, sta: a[0], z: a[1], len: Number(c.getAttribute('length')) || 0 });
      }
      const pts: P2[] = [];
      vs.forEach((v, i) => {
        const prev = vs[i - 1], next = vs[i + 1];
        if (v.kind === 'PVI' || !prev || !next || !(v.len > 0)) { pts.push([v.sta, v.z]); return; }
        const x0 = Math.max(prev.sta, v.sta - v.len / 2), x2 = Math.min(next.sta, v.sta + v.len / 2);
        const z0 = prev.z + (v.z - prev.z) * (x0 - prev.sta) / ((v.sta - prev.sta) || 1);
        const z2 = v.z + (next.z - v.z) * (x2 - v.sta) / ((next.sta - v.sta) || 1);
        for (let j = 0; j <= 16; j++) {
          const t = j / 16, u = 1 - t;
          pts.push([u * u * x0 + 2 * u * t * v.sta + t * t * x2, u * u * z0 + 2 * u * t * v.z + t * t * z2]);
        }
      });
      if (pts.length) out.push({ name: pa.getAttribute('name') || '計画縦断', pts, ground: false });
    }
    for (const ps of kids(pr, 'ProfSurf')) {
      const pts: P2[] = [];
      for (const l of kids(ps, 'PntList2D')) {
        const a = nums(l.textContent);
        for (let i = 0; i + 1 < a.length; i += 2) if (fin(a[i]) && fin(a[i + 1])) pts.push([a[i], a[i + 1]]);
      }
      if (pts.length) out.push({ name: ps.getAttribute('name') || '地盤線', pts, ground: true });
    }
    return out;
  },
  // 横断: 測点ごとの面 (点は [中心からの距離, 標高])
  sections(cs: Element): Sect[] {
    const out: Sect[] = [];
    for (const s of kids(cs, 'CrossSect')) {
      const sta = Number(s.getAttribute('sta'));
      if (!fin(sta)) continue;
      const surfs: Surf[] = [];
      for (const f of Array.from(s.children)) {
        if (f.localName !== 'CrossSectSurf' && f.localName !== 'DesignCrossSectSurf') continue;
        const pts: P2[] = [];
        for (const p of kids(f, 'CrossSectPnt')) {
          const a = nums(p.textContent);
          if (a.length >= 2 && fin(a[0]) && fin(a[1])) pts.push([a[0], a[1]]);
        }
        if (pts.length) surfs.push({ name: f.getAttribute('name') || (f.localName === 'CrossSectSurf' ? '現況地盤' : '計画'), side: f.getAttribute('side') || '', design: f.localName === 'DesignCrossSectSurf', pts });
      }
      out.push({ sta, name: s.getAttribute('name') || '', surfs });
    }
    return out;
  },
  model(doc: Document): Model {
    const notes: string[] = [];
    const aligns: Align[] = [];
    for (const al of all(doc, 'Alignment')) {
      const cg = kid(al, 'CoordGeom');
      const plan = cg ? Read.coordGeom(cg) : [];
      const cum: number[] = [0];
      for (let i = 1; i < plan.length; i++) cum.push(cum[i - 1] + Math.hypot(plan[i][0] - plan[i - 1][0], plan[i][1] - plan[i - 1][1]));
      let total = cum.length ? cum[cum.length - 1] : 0;
      const len = Number(al.getAttribute('length'));
      if (fin(len) && len > 0 && total > 0 && Math.abs(len - total) / len < 0.2) {   // 円弧を折れ線にした分の足りなさを合わせる
        const k = len / total;
        for (let i = 0; i < cum.length; i++) cum[i] *= k;
        total = len;
      }
      const profs: Prof[] = [];
      for (const p of kids(al, 'Profile')) profs.push(...Read.profile(p));
      const csEl = kid(al, 'CrossSects');
      aligns.push({ name: al.getAttribute('name') || '線形', staStart: Number(al.getAttribute('staStart')) || 0, plan, cum, total, profs, sects: csEl ? Read.sections(csEl) : [] });
    }
    const cg: Cg[] = [];
    for (const g of all(doc, 'CgPoint')) {
      const a = nums(g.textContent);
      if (a.length >= 2 && fin(a[0]) && fin(a[1])) cg.push({ name: g.getAttribute('name') || '', code: g.getAttribute('code') || '', p: [a[1], a[0]], z: a.length > 2 && fin(a[2]) ? a[2] : null });
    }
    // 面 (TIN): 点の数が多すぎるものは描かない
    const surfPts: { id: string; p: P2 }[][] = [];
    const faces: string[][][] = [];
    let tinPts = 0, tinFaces = 0;
    for (const sf of all(doc, 'Surface')) {
      const def = kid(sf, 'Definition');
      if (!def) continue;
      const ps: { id: string; p: P2 }[] = [];
      const pn = kid(def, 'Pnts');
      for (const p of pn ? kids(pn, 'P') : []) {
        const a = nums(p.textContent);
        if (a.length >= 2 && fin(a[0]) && fin(a[1])) ps.push({ id: p.getAttribute('id') || String(ps.length + 1), p: [a[1], a[0]] });
      }
      const fs: string[][] = [];
      const fc = kid(def, 'Faces');
      for (const f of fc ? kids(fc, 'F') : []) {
        if (f.getAttribute('i') === '1') continue;   // 見えない三角形
        const a = (f.textContent || '').trim().split(/\s+/);
        if (a.length >= 3) fs.push(a.slice(0, 3));
      }
      tinPts += ps.length; tinFaces += fs.length;
      surfPts.push(ps); faces.push(fs);
    }
    const TIN_MAX = 300000;
    const drawTin = tinPts > 0 && tinPts <= TIN_MAX;
    if (tinPts > TIN_MAX) notes.push('面の点が多い (' + tinPts.toLocaleString() + ' 点) ので、面の三角形は描いていません');
    // 範囲と原点 (大きな座標でも描きがずれないよう、原点を引いて描く)
    let box: Box | null = null;
    for (const a of aligns) for (const p of a.plan) box = grow(box, p[0], p[1]);
    for (const g of cg) box = grow(box, g.p[0], g.p[1]);
    if (drawTin) for (const ps of surfPts) for (const q of ps) box = grow(box, q.p[0], q.p[1]);
    const org: P2 = box ? [box.x0, box.y0] : [0, 0];
    let tin = '';
    if (drawTin) {
      const seen = new Set<string>();
      const parts: string[] = [];
      surfPts.forEach((ps, si) => {
        const idx = new Map<string, P2>();
        for (const q of ps) idx.set(q.id, q.p);
        for (const f of faces[si]) {
          for (let e = 0; e < 3; e++) {
            const a = f[e], b = f[(e + 1) % 3];
            const key = si + ':' + (a < b ? a + '/' + b : b + '/' + a);
            if (seen.has(key)) continue;
            seen.add(key);
            const pa = idx.get(a), pb = idx.get(b);
            if (!pa || !pb) continue;
            parts.push('M' + (pa[0] - org[0]).toFixed(2) + ' ' + (-(pa[1] - org[1])).toFixed(2) + 'L' + (pb[0] - org[0]).toFixed(2) + ' ' + (-(pb[1] - org[1])).toFixed(2));
            if (parts.length >= 120000) break;
          }
          if (parts.length >= 120000) break;
        }
      });
      if (parts.length >= 120000) notes.push('三角形が多いので、辺は先頭の 12 万本だけ描いています');
      tin = parts.join('');
    }
    return { aligns, cg, tin, tinFaces, tinPts, org, planBox: box, notes };
  }
};

// ---- 画面 (拡大縮小・移動) ----
class Stage {
  svg: SVGSVGElement;
  root: SVGGElement;
  axes: SVGGElement;
  cx = 0; cy = 0; k = 1;
  W = 800; H = 500;
  scaled: ((k: number) => void)[] = [];
  axesFn: ((st: Stage) => void) | null = null;
  readout: ((wx: number, wy: number) => string) | null = null;
  info: HTMLElement;
  ro: ResizeObserver;
  down = new Map<number, [number, number]>();
  lastPinch = 0;
  moved = false;
  constructor(host: HTMLElement, info: HTMLElement) {
    this.info = info;
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'ld-svg');
    this.svg.setAttribute('role', 'img');
    this.root = el('g', {}, this.svg) as SVGGElement;
    this.axes = el('g', { class: 'ld-axes' }, this.svg) as SVGGElement;
    host.appendChild(this.svg);
    this.measure();
    this.ro = new ResizeObserver(() => { this.measure(); this.apply(); });
    this.ro.observe(host);
    const svg = this.svg;
    svg.addEventListener('wheel', ev => {
      ev.preventDefault();
      const r = svg.getBoundingClientRect();
      this.zoomAt(ev.clientX - r.left, ev.clientY - r.top, ev.deltaY < 0 ? 1.2 : 1 / 1.2);
    }, { passive: false });
    svg.addEventListener('pointerdown', ev => {
      svg.setPointerCapture(ev.pointerId);
      this.down.set(ev.pointerId, [ev.clientX, ev.clientY]);
      this.moved = false;
      this.lastPinch = 0;
      svg.classList.add('ld-drag');
    });
    svg.addEventListener('pointermove', ev => {
      const r = svg.getBoundingClientRect();
      const prev = this.down.get(ev.pointerId);
      if (!prev) {
        const [wx, wy] = this.toWorld(ev.clientX - r.left, ev.clientY - r.top);
        if (this.readout) this.info.textContent = this.readout(wx, wy);
        return;
      }
      this.down.set(ev.pointerId, [ev.clientX, ev.clientY]);
      this.moved = true;
      if (this.down.size === 1) {
        this.cx -= (ev.clientX - prev[0]) / this.k;
        this.cy -= (ev.clientY - prev[1]) / this.k;
        this.apply();
      } else if (this.down.size === 2) {   // 2 本指: 間の広がりで拡大縮小
        const [a, b] = Array.from(this.down.values());
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (this.lastPinch > 0 && d > 0) this.zoomAt((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top, d / this.lastPinch);
        this.lastPinch = d;
      }
    });
    const up = (ev: PointerEvent) => {
      this.down.delete(ev.pointerId);
      this.lastPinch = 0;
      if (!this.down.size) svg.classList.remove('ld-drag');
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
  }
  measure() {
    const r = this.svg.getBoundingClientRect();
    if (r.width > 20 && r.height > 20) { this.W = r.width; this.H = r.height; }
  }
  toWorld(px: number, py: number): [number, number] {
    return [this.cx + (px - this.W / 2) / this.k, this.cy + (py - this.H / 2) / this.k];
  }
  // 範囲 b が入るように合わせる (縦横の比は変えない)
  fit(b: Box | null, pad = 36) {
    this.measure();
    if (!b) { this.cx = 0; this.cy = 0; this.k = 1; this.apply(); return; }
    const bw = Math.max(b.x1 - b.x0, 1e-6), bh = Math.max(b.y1 - b.y0, 1e-6);
    this.k = Math.max(1e-9, Math.min((this.W - pad * 2) / bw, (this.H - pad * 2) / bh));
    this.cx = (b.x0 + b.x1) / 2;
    this.cy = (b.y0 + b.y1) / 2;
    this.apply();
  }
  zoomAt(px: number, py: number, f: number) {
    const [wx, wy] = this.toWorld(px, py);
    this.k = Math.max(1e-9, this.k * f);
    this.cx = wx - (px - this.W / 2) / this.k;
    this.cy = wy - (py - this.H / 2) / this.k;
    this.apply();
  }
  zoomBy(f: number) { this.zoomAt(this.W / 2, this.H / 2, f); }
  apply() {
    const w = this.W / this.k, h = this.H / this.k;
    this.svg.setAttribute('viewBox', [this.cx - w / 2, this.cy - h / 2, w, h].join(' '));
    for (const f of this.scaled) f(this.k);
    if (this.axesFn) { this.axes.textContent = ''; this.axesFn(this); }
  }
  // 見えている範囲 (世界の座標)
  view(): Box { const w = this.W / this.k / 2, h = this.H / this.k / 2; return { x0: this.cx - w, x1: this.cx + w, y0: this.cy - h, y1: this.cy + h }; }
  dispose() {
    this.ro.disconnect();
    this.svg.remove();
  }
}

const PALETTE = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#d6336c', '#0c8599', '#f08c00', '#5c7cfa'];

export const LandXmlDraw = {
  model: null as Model | null,
  stage: null as Stage | null,
  host: null as HTMLElement | null,
  tab: 'plan' as Tab,
  alignAt: 0,
  sectAt: 0,
  vex: 0,   // 縦断の縦の倍率 (0 は自動)
  vexS: 1,  // 横断の縦の倍率
  // 読み取った中身 (単体試験用)
  read(doc: Document) { return Read.model(doc); },
  // LandXML の文書か (木の「図」のボタンを出すかの判定に使う。先頭の一部だけで見る)
  isLandXml(head: string) { return /<LandXML[\s>]/i.test(head); },
  // 図の部品が描けるものがあるか (タブごと)
  avail(m: Model): Record<Tab, boolean> {
    return {
      plan: m.aligns.some(a => a.plan.length > 1) || m.cg.length > 0 || m.tin !== '',
      prof: m.aligns.some(a => a.profs.length > 0),
      sect: m.aligns.some(a => a.sects.some(s => s.surfs.length))
    };
  },
  message(host: HTMLElement, title: string, body: string) {
    const box = document.createElement('div');
    box.className = 'gm-msg';
    const h = document.createElement('div');
    h.className = 'gm-msg-title';
    h.textContent = title;
    const p = document.createElement('div');
    p.textContent = body;
    box.append(h, p);
    host.appendChild(box);
  },
  // host (#view-md) に図を出す。返り値は帯に出す知らせ
  show(host: HTMLElement, text: string): string[] {
    LandXmlDraw.dispose();
    host.textContent = '';
    host.classList.add('md-map');
    LandXmlDraw.host = host;
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      LandXmlDraw.message(host, '図にできません', 'XML として読み取れませんでした。「文字」で中身を確かめてください。');
      return [];
    }
    const m = Read.model(doc);
    LandXmlDraw.model = m;
    const av = LandXmlDraw.avail(m);
    if (!av.plan && !av.prof && !av.sect) {
      LandXmlDraw.message(host, '図に描けるものがありません', '平面線形・縦断・横断・座標点・面 (TIN) が見つかりませんでした。「整形」の木で中身を確かめてください。');
      return m.notes;
    }
    if (!av[LandXmlDraw.tab]) LandXmlDraw.tab = av.plan ? 'plan' : (av.prof ? 'prof' : 'sect');
    if (LandXmlDraw.alignAt >= m.aligns.length) LandXmlDraw.alignAt = 0;
    LandXmlDraw.build();
    return m.notes;
  },
  // 帯と図を作り直す
  build() {
    const host = LandXmlDraw.host, m = LandXmlDraw.model;
    if (!host || !m) return;
    if (LandXmlDraw.stage) { LandXmlDraw.stage.dispose(); LandXmlDraw.stage = null; }
    host.textContent = '';
    host.classList.add('md-map');
    const av = LandXmlDraw.avail(m);
    const bar = document.createElement('div');
    bar.className = 'gm-bar ld-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'LandXML の図の操作');
    const btn = (label: string, title: string, fn: () => void, on?: boolean, off?: boolean) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.title = title;
      if (on !== undefined) b.setAttribute('aria-pressed', String(on));
      if (off) b.disabled = true;
      b.addEventListener('click', fn);
      return b;
    };
    const tabs: [Tab, string, string][] = [['plan', '平面', '平面図 (線形・座標点・面)'], ['prof', '縦断', '縦断図'], ['sect', '横断', '横断図 (測点を送って見る)']];
    for (const [t, label, title] of tabs) {
      bar.appendChild(btn(label, av[t] ? title : title + ' はこの文書にありません', () => { LandXmlDraw.tab = t; LandXmlDraw.build(); }, LandXmlDraw.tab === t, !av[t]));
    }
    const sel = (opts: [string, string][], cur: string, on: (v: string) => void, label: string) => {
      const s = document.createElement('select');
      s.setAttribute('aria-label', label);
      s.title = label;
      for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); }
      s.value = cur;
      s.addEventListener('change', () => on(s.value));
      return s;
    };
    const withProf = m.aligns.map((a, i) => ({ a, i })).filter(x => LandXmlDraw.tab === 'plan' || (LandXmlDraw.tab === 'prof' ? x.a.profs.length : x.a.sects.length));
    if (withProf.length > 1) {
      bar.appendChild(sel(withProf.map(x => [String(x.i), x.a.name]), String(LandXmlDraw.alignAt), v => { LandXmlDraw.alignAt = Number(v); LandXmlDraw.sectAt = 0; LandXmlDraw.build(); }, '線形'));
    } else if (withProf.length === 1 && LandXmlDraw.alignAt !== withProf[0].i && LandXmlDraw.tab !== 'plan') {
      LandXmlDraw.alignAt = withProf[0].i;
    }
    const al = m.aligns[LandXmlDraw.alignAt];
    if (LandXmlDraw.tab === 'prof') {
      const o: [string, string][] = [['0', '縦 自動']];
      for (const v of [1, 2, 5, 10, 20, 50, 100]) o.push([String(v), '縦 ×' + v]);
      bar.appendChild(sel(o, String(LandXmlDraw.vex), v => { LandXmlDraw.vex = Number(v); LandXmlDraw.build(); }, '縦の倍率'));
    }
    if (LandXmlDraw.tab === 'sect' && al) {
      const ss = al.sects.filter(s => s.surfs.length);
      bar.appendChild(sel([1, 2, 5].map(v => [String(v), '縦 ×' + v] as [string, string]), String(LandXmlDraw.vexS), v => { LandXmlDraw.vexS = Number(v); LandXmlDraw.build(); }, '縦の倍率'));
      if (LandXmlDraw.sectAt >= ss.length) LandXmlDraw.sectAt = 0;
      const go = (d: number) => { LandXmlDraw.sectAt = (LandXmlDraw.sectAt + d + ss.length) % ss.length; LandXmlDraw.build(); };
      bar.appendChild(btn('◀', '前の測点', () => go(-1)));
      bar.appendChild(sel(ss.slice(0, 5000).map((s, i) => [String(i), (s.name || '測点') + ' (' + fmt(s.sta, 3) + ' m)']), String(LandXmlDraw.sectAt), v => { LandXmlDraw.sectAt = Number(v); LandXmlDraw.build(); }, '測点'));
      bar.appendChild(btn('▶', '次の測点', () => go(1)));
    }
    bar.appendChild(btn('全体', '全体が入るように合わせる (0)', () => LandXmlDraw.fit()));
    const info = document.createElement('span');
    info.className = 'gm-info ld-info';
    bar.appendChild(info);
    const view = document.createElement('div');
    view.className = 'gm-map ld-view';
    host.append(bar, view);
    const st = new Stage(view, info);
    LandXmlDraw.stage = st;
    if (LandXmlDraw.tab === 'plan') LandXmlDraw.drawPlan(m, st, info);
    else if (LandXmlDraw.tab === 'prof' && al) LandXmlDraw.drawProfile(al, st, info);
    else if (LandXmlDraw.tab === 'sect' && al) LandXmlDraw.drawSection(al, st, info, host);
    LandXmlDraw.fit();
    requestAnimationFrame(() => { if (LandXmlDraw.stage === st) { st.measure(); LandXmlDraw.fit(); } });   // 組んだ直後は大きさが決まっていないことがあるため、もう 1 度合わせる
  },
  fitBox: null as Box | null,
  fit() {
    const st = LandXmlDraw.stage;
    if (st) { st.fit(LandXmlDraw.fitBox); }
  },
  zoomBy(f: number) { if (LandXmlDraw.stage) LandXmlDraw.stage.zoomBy(f); },
  // 目盛りの格子 (縦断・横断。世界の y は -標高×倍率)
  grid(st: Stage, vex: number, xl: (v: number) => string, zl: (v: number) => string) {
    const v = st.view();
    const sx = niceStep(110 / st.k), sz = niceStep(60 / st.k / vex);
    const fs = 11 / st.k, g = st.axes;
    const x0 = Math.ceil(v.x0 / sx) * sx;
    for (let x = x0; x <= v.x1; x += sx) {
      el('line', { class: 'ld-grid', x1: x, x2: x, y1: v.y0, y2: v.y1 }, g);
      el('text', { class: 'ld-lab', x: x + 3 / st.k, y: v.y1 - 4 / st.k, 'font-size': fs }, g, xl(x));
    }
    const z0 = Math.ceil(-v.y1 / vex / sz) * sz, z1 = -v.y0 / vex;
    for (let z = z0; z <= z1; z += sz) {
      const y = -z * vex;
      el('line', { class: 'ld-grid', x1: v.x0, x2: v.x1, y1: y, y2: y }, g);
      el('text', { class: 'ld-lab', x: v.x0 + 4 / st.k, y: y - 3 / st.k, 'font-size': fs }, g, zl(z));
    }
  },
  // ---- 平面 ----
  drawPlan(m: Model, st: Stage, info: HTMLElement) {
    const [ox, oy] = m.org;
    const W = (p: P2): P2 => [p[0] - ox, -(p[1] - oy)];
    const g = st.root;
    st.svg.setAttribute('aria-label', '平面図');
    const box: Box | null = m.planBox ? { x0: 0, y0: -(m.planBox.y1 - oy), x1: m.planBox.x1 - ox, y1: 0 } : null;
    if (m.tin) el('path', { class: 'ld-tin', d: m.tin }, g);
    m.aligns.forEach((a, ai) => {
      if (a.plan.length < 2) return;
      const pts = a.plan.map(W);
      el('polyline', { class: 'ld-align' + (ai === LandXmlDraw.alignAt ? ' on' : ''), points: pts.map(p => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(' ') }, g);
      // 測点の目盛り
      const step = a.total / 20 <= 20 ? 20 : niceStep(a.total / 20);
      const first = Math.ceil(a.staStart / step) * step;
      let seg = 1;
      for (let s = first, n = 0; s <= a.staStart + a.total && n < 400; s += step, n++) {
        const d = s - a.staStart;
        while (seg < a.cum.length - 1 && a.cum[seg] < d) seg++;
        const c0 = a.cum[seg - 1], c1 = a.cum[seg];
        const t = c1 > c0 ? (d - c0) / (c1 - c0) : 0;
        const p0 = pts[seg - 1], p1 = pts[seg];
        const x = p0[0] + (p1[0] - p0[0]) * t, y = p0[1] + (p1[1] - p0[1]) * t;
        const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
        const nx = -(p1[1] - p0[1]) / L, ny = (p1[0] - p0[0]) / L;
        const tick = el('line', { class: 'ld-tick' }, g);
        const lab = el('text', { class: 'ld-lab' }, g, step === 20 ? 'No.' + fmt(s / 20, 2) : fmt(s, 1)) as SVGTextElement;
        st.scaled.push(k => {
          const r = 5 / k;
          tick.setAttribute('x1', String(x - nx * r)); tick.setAttribute('y1', String(y - ny * r));
          tick.setAttribute('x2', String(x + nx * r)); tick.setAttribute('y2', String(y + ny * r));
          lab.setAttribute('x', String(x + nx * 8 / k)); lab.setAttribute('y', String(y + ny * 8 / k));
          lab.setAttribute('font-size', String(11 / k));
          const every = Math.max(1, Math.ceil(48 / (step * k)));
          lab.style.display = n % every === 0 ? '' : 'none';
        });
      }
      const nm = el('text', { class: 'ld-lab ld-name' }, g, a.name);
      st.scaled.push(k => { nm.setAttribute('x', String(pts[0][0] + 6 / k)); nm.setAttribute('y', String(pts[0][1] - 16 / k)); nm.setAttribute('font-size', String(12 / k)); });
    });
    const showNames = m.cg.length <= 300;
    for (const c of m.cg) {
      const [x, y] = W(c.p);
      const dot = el('circle', { class: 'ld-pt', cx: x, cy: y }, g);
      const lab = showNames && c.name ? el('text', { class: 'ld-lab', x, y }, g, c.name + (c.z !== null ? ' ' + fmt(c.z, 3) : '')) : null;
      st.scaled.push(k => { dot.setAttribute('r', String(4 / k)); if (lab) { lab.setAttribute('x', String(x + 6 / k)); lab.setAttribute('y', String(y - 5 / k)); lab.setAttribute('font-size', String(11 / k)); } });
    }
    LandXmlDraw.fitBox = box;
    st.axesFn = s => {
      const v = s.view();
      const len = niceStep(110 / s.k);
      const x = v.x0 + 18 / s.k, y = v.y1 - 22 / s.k;
      el('line', { class: 'ld-scale', x1: x, y1: y, x2: x + len, y2: y }, s.axes);
      el('text', { class: 'ld-lab', x, y: y - 5 / s.k, 'font-size': 12 / s.k }, s.axes, fmt(len, 0) + ' m');
      el('text', { class: 'ld-lab', x: v.x1 - 40 / s.k, y: v.y0 + 20 / s.k, 'font-size': 14 / s.k }, s.axes, '北 ↑');
    };
    st.readout = (wx, wy) => '北 X ' + fmt(-wy + oy, 3) + ' ・ 東 Y ' + fmt(wx + ox, 3);
    const n: string[] = [];
    if (m.aligns.some(a => a.plan.length > 1)) n.push('線形 ' + m.aligns.filter(a => a.plan.length > 1).length);
    if (m.cg.length) n.push('座標点 ' + m.cg.length.toLocaleString());
    if (m.tin) n.push('面の三角形 ' + m.tinFaces.toLocaleString());
    info.textContent = n.join(' ・ ');
  },
  // ---- 縦断 ----
  drawProfile(a: Align, st: Stage, info: HTMLElement) {
    st.svg.setAttribute('aria-label', '縦断図');
    let b: Box | null = null;
    for (const p of a.profs) for (const q of p.pts) b = grow(b, q[0], q[1]);
    if (!b) return;
    st.measure();
    // 倍率: 自動は画面いっぱいに近づくよう (1・2・5・10 … に丸める)
    let vex = LandXmlDraw.vex;
    if (!vex) {
      const raw = ((b.x1 - b.x0) || 1) / ((b.y1 - b.y0) || 1) * (st.H / st.W) * 0.6;
      vex = [1, 2, 5, 10, 20, 50, 100].filter(v => v <= Math.max(1, raw)).pop() || 1;
    }
    const g = st.root;
    for (const p of a.profs) {
      el('polyline', { class: p.ground ? 'ld-ground' : 'ld-design', points: p.pts.map(q => q[0].toFixed(3) + ',' + (-q[1] * vex).toFixed(3)).join(' ') }, g);
    }
    LandXmlDraw.fitBox = { x0: b.x0, x1: b.x1, y0: -b.y1 * vex, y1: -b.y0 * vex };
    st.axesFn = s => LandXmlDraw.grid(s, vex, x => fmt(x, 1), z => fmt(z, 2));
    st.readout = (wx, wy) => '測点 ' + fmt(wx, 2) + ' m ・ 標高 ' + fmt(-wy / vex, 3) + ' m';
    info.textContent = a.profs.map(p => p.name).join(' ・ ') + ' (縦 ×' + vex + ')';
  },
  // ---- 横断 ----
  drawSection(a: Align, st: Stage, info: HTMLElement, host: HTMLElement) {
    st.svg.setAttribute('aria-label', '横断図');
    const ss = a.sects.filter(s => s.surfs.length);
    const cur = ss[LandXmlDraw.sectAt];
    if (!cur) return;
    // 測点を送っても大きさが変わらないよう、すべての測点を入れた範囲で合わせる
    let b: Box | null = null;
    const vx = LandXmlDraw.vexS;
    for (const s of ss) for (const f of s.surfs) for (const q of f.pts) b = grow(b, q[0], -q[1] * vx);
    const color = new Map<string, string>();
    for (const s of ss) for (const f of s.surfs) if (!color.has(f.name)) color.set(f.name, PALETTE[color.size % PALETTE.length]);
    const g = st.root;
    for (const f of cur.surfs) {
      el('polyline', { class: f.design ? 'ld-sect' : 'ld-sect ld-exist', stroke: color.get(f.name) || '#888', points: f.pts.map(q => q[0].toFixed(3) + ',' + (-q[1] * vx).toFixed(3)).join(' ') }, g);
    }
    el('line', { class: 'ld-cl', x1: 0, x2: 0, y1: b ? b.y0 : -10, y2: b ? b.y1 : 10 }, g);   // 中心線
    // 凡例 (面の名前と日本語の名前)
    const lg = document.createElement('div');
    lg.className = 'ld-legend';
    const names = Array.from(new Set(cur.surfs.map(f => f.name)));
    for (const n of names) {
      const sp = document.createElement('span');
      const sw = document.createElement('i');
      sw.style.background = color.get(n) || '#888';
      sp.append(sw, document.createTextNode(n + (LandXml.VALUES[n] ? ' ' + LandXml.VALUES[n] : '')));
      lg.appendChild(sp);
    }
    host.appendChild(lg);
    LandXmlDraw.fitBox = b;
    st.axesFn = s => LandXmlDraw.grid(s, vx, x => fmt(x, 1), z => fmt(z, 2));
    st.readout = (wx, wy) => '中心から ' + fmt(wx, 2) + ' m ・ 標高 ' + fmt(-wy / vx, 3) + ' m';
    info.textContent = (cur.name || '測点') + ' (' + fmt(cur.sta, 3) + ' m) ・ ' + (LandXmlDraw.sectAt + 1) + ' / ' + ss.length;
  },
  dispose() {
    if (LandXmlDraw.stage) { LandXmlDraw.stage.dispose(); LandXmlDraw.stage = null; }
    if (LandXmlDraw.host) LandXmlDraw.host.classList.remove('md-map');
    LandXmlDraw.host = null;
    LandXmlDraw.model = null;
    LandXmlDraw.fitBox = null;
  }
};
