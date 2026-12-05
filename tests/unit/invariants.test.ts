// @vitest-environment happy-dom
// 【追加 0.533】崩れると安全に関わる前提を、常に見張る試験。
//   ・HTML を入れる出口の台帳 (html-sinks.json): 台帳に無い新しい出口が現れたら落ちる。
//   ・LandXML の地図の吹き出し: ファイルの中の名前が HTML として読まれない。
//   ・#view-doc: sandbox の無い iframe に入れるものが増えない。【変更 0.1085】作る iframe は .doc の予備の読み取り (sandbox 付き) だけ。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';

// Leaflet の代わり: どの呼び出しも自分を返し、吹き出しに渡したものを覚える
const lf = vi.hoisted(() => {
  const given: { tips: unknown[]; popups: unknown[] } = { tips: [], popups: [] };
  const part = (): any => new Proxy(() => {}, {
    get: (_t, k) => {
      if (k === 'bindTooltip') return (x: unknown) => { given.tips.push(x); return part(); };
      if (k === 'bindPopup') return (x: unknown) => { given.popups.push(x); return part(); };
      if (k === 'getContainer') return () => document.createElement('div');
      if (k === 'then') return undefined;
      return part();
    },
    apply: () => part(),
  });
  return { given, part };
});
vi.mock('leaflet', () => Object.fromEntries(['map', 'control', 'tileLayer', 'polyline', 'circleMarker', 'latLngBounds', 'canvas', 'geoJSON', 'layerGroup', 'circle', 'marker', 'polygon'].map(k => [k, lf.part()])));

import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { MapOverlay } from '../../src/app/formats/landxml/landxml-gl';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
const rel = (f: string) => path.relative('src', f).split(path.sep).join('/');
const stripComment = (l: string) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l.replace(/\s\/\/ .*$/, ''));
const codeFiles = walk('src').filter(f => /\.(ts|js|mjs)$/.test(f) && !/\.d\.ts$/.test(f));
const htmlFiles = walk('src').filter(f => /\.html$/.test(f) && !/00-head-changelog|license|-note\.html$/.test(f));

interface Sink { file: string; match: string; method: string; why: string; count?: number }
const SINKS = JSON.parse(fs.readFileSync('tests/unit/html-sinks.json', 'utf8')) as Sink[];
const SINK = /\.innerHTML\s*\+?=(?!=)|\.outerHTML\s*=(?!=)|insertAdjacentHTML|document\.write|\bsrcdoc\b|\bDOMParser\b|createContextualFragment|setHTMLUnsafe|\.bindPopup\(|\.bindTooltip\(|\.setPopupContent\(|\.setTooltipContent\(|\bsetHtml\(|\braw\(|\bcontrol\.attribution\(|\battribution\s*:|\.addAttribution\(|\.setPrefix\(|\bdivIcon\(/;   // 【変更 0.547】html テンプレートの setHtml・raw も数える。【変更 0.952】Leaflet の帰属表示 (prefix・attribution) も HTML として入る

describe('HTML を入れる出口の台帳', () => {
  // 行番号ではなく、ファイルと行の断片で照合する。合う断片が複数なら一番長いもの
  test('src の出口はすべて台帳にあり、数も合う。もう無い出口は台帳から消す', () => {
    const seen = new Map<Sink, number>();
    const unknown: string[] = [];
    for (const f of codeFiles) {
      const r = rel(f);
      fs.readFileSync(f, 'utf8').split('\n').map(stripComment).forEach((l, i) => {
        if (!SINK.test(l)) return;
        const hit = SINKS.filter(s => s.file === r && l.includes(s.match)).sort((a, b) => b.match.length - a.match.length)[0];
        if (hit) seen.set(hit, (seen.get(hit) || 0) + 1);
        else unknown.push(r + ':' + (i + 1) + ': ' + l.trim().slice(0, 120));
      });
    }
    expect(unknown).toEqual([]);
    expect(SINKS.filter(s => (seen.get(s) || 0) !== (s.count || 1)).map(s => s.file + ' ' + s.match + ' (' + (seen.get(s) || 0) + ' 件)')).toEqual([]);
  });
  test('台帳の 1 件ずつに、方法と理由がある', () => {
    for (const s of SINKS) {
      expect(['escape', 'sanitize', 'textContent', 'fixed', 'parse-only', 'template', 'raw'], s.match).toContain(s.method);
      expect(s.why.length, s.match).toBeGreaterThan(0);
    }
  });
  test('sanitize と書いた出口は、行かその近くで safeSanitize を通す', () => {
    for (const s of SINKS.filter(x => x.method === 'sanitize')) {
      const lines = fs.readFileSync(path.join('src', s.file), 'utf8').split('\n');
      const at = lines.findIndex(l => l.includes(s.match));
      expect(lines.slice(Math.max(0, at - 2), at + 1).join('\n'), s.match).toMatch(/safeSanitize(Markdown)?\(/);
    }
  });
  test('HTML の断片のスクリプトに出口を書かない', () => {
    const bad = htmlFiles.flatMap(f => fs.readFileSync(f, 'utf8').split('\n').filter(l => SINK.test(stripComment(l))).map(l => rel(f) + ': ' + l.trim().slice(0, 100)));
    expect(bad).toEqual([]);
  });
});

describe('LandXML の地図の吹き出し', () => {
  const EVIL = '<img src=x onerror="window.__xss=1">';
  test('線形の名前と座標点の名前は、要素の文字として渡す', () => {
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
    lf.given.tips.length = 0; lf.given.popups.length = 0;
    const scene = {
      zone: 9, org: [0, 0], box: { w: 10, h: 10 }, zr: [0, 1], tins: [],
      lines: [{ name: EVIL, en: [[0, 0], [10, 10]] }],
      cg: [{ name: EVIL, code: EVIL, e: 1, n: 1, z: 1.5 }],
    };
    new MapOverlay(document.createElement('div'), scene as any, document.createElement('div'));
    expect(lf.given.tips.length).toBe(1);
    expect(lf.given.popups.length).toBe(1);
    const tip = lf.given.tips[0] as HTMLElement;
    expect(typeof tip).not.toBe('string');
    expect(tip.textContent).toBe(EVIL);
    expect(tip.querySelector('img')).toBeNull();
    const popup = (lf.given.popups[0] as () => HTMLElement)();
    expect(typeof popup).not.toBe('string');
    expect(popup.textContent).toContain(EVIL);
    expect(popup.querySelector('img')).toBeNull();
    expect((window as any).__xss).toBeUndefined();
  });
  test('GeoJSON などの地図の吹き出しも同じ', () => {
    const el = GeoMap.popup({ [EVIL]: EVIL, a: { b: EVIL } }) as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain(EVIL);
  });
});

describe('#view-doc (sandbox の無い iframe)', () => {
  const all = (re: RegExp) => codeFiles.flatMap(f => fs.readFileSync(f, 'utf8').split('\n').map(stripComment)
    .filter(l => re.test(l)).map(l => rel(f) + ': ' + l.trim()));

  test('doc の種別は PDF だけ', () => { expect(FileTypeConfig.doc.exts).toEqual(['pdf']); });
  test('iframe は HTML の 1 つだけで、sandbox の属性を持たない前提', () => {
    const tags = htmlFiles.flatMap(f => fs.readFileSync(f, 'utf8').match(/<iframe\b[^>]*>/g) || []);
    expect(tags).toEqual(['<iframe id="view-doc" src="about:blank" title="プレビュー">']);
    // 【変更 0.1068】別の窓 (shell/second-window) の PDF の iframe だけは作る。中身は #view-doc と同じく、種類を application/pdf に
    //   固定した Blob (PdfDisplay.pdfBlob) の URL だけ (下の試験で確かめる)
    // 【変更 0.1085】もう 1 つは .doc の予備の読み取りの iframe (sandbox 付き。下の試験)
    expect(all(/createElement\(\s*['"](iframe|object|embed|frame)['"]/).sort()).toEqual([
      "app/formats/office/doc-fallback.ts: const f = document.createElement('iframe');",
      "app/shell/second-window.ts: const f = d.createElement('iframe');"]);
    expect(all(/\bf\.src\s*=|URL\.createObjectURL\(PdfDisplay\.pdfBlob/).filter(l => l.startsWith('app/shell/second-window.ts'))).toEqual([
      'app/shell/second-window.ts: SecondWindow.url = URL.createObjectURL(PdfDisplay.pdfBlob(fd.file));',
      'app/shell/second-window.ts: f.src = SecondWindow.url;']);
  });
  test('src を入れる所は 3 か所で、中身を入れるのは doc の表示の 1 か所だけ', () => {
    expect(all(/getElementById\('view-doc'\).*\.src\s*=/).sort()).toEqual([
      "app/shell/dataset-reset.ts: (document.getElementById('view-doc') as HTMLIFrameElement).src = 'about:blank';",
      "app/shell/show-preview.ts: (document.getElementById('view-doc') as HTMLIFrameElement).src = 'about:blank';",
    ]);
    // 【変更 0.918】PDF は ⚙ の「標準PDFのツールバー」で末尾に #toolbar=0 を付ける (中身は同じ previewUrl)
    expect(all(/\bviewDocEl\.src\s*=/)).toEqual(["app/shell/preview-strategies.ts: viewDocEl.src = PdfDisplay.isPdf(fileData) ? NativePdfBar.url(AppState.previewUrl || '', fit) : (AppState.previewUrl || '');"]);
  });
  // 【変更 0.1085】srcdoc は .doc の予備の読み取りの iframe (sandbox 付き) だけ
  test('srcdoc は .doc の予備の読み取りの iframe だけ', () => {
    expect(all(/\bsrcdoc\b/)).toEqual([
      'app/formats/office/doc-fallback.ts: f.srcdoc = docFrameDocument(r.layoutPages?.[0]?.html || r.html, r.css);',
      "app/formats/office/doc-fallback.ts: if (frame) { frame.srcdoc = ''; frame.remove(); frame = null; }",
    ]);
  });
  // 【追加 0.1085】その iframe は sandbox でスクリプトを止め、中の CSP で外への読み込みを止める
  test('.doc の予備の読み取りの iframe は、スクリプトが動かず外へ読みに行かない', () => {
    const src = fs.readFileSync('src/app/formats/office/doc-fallback.ts', 'utf8').split('\n').map(stripComment).join('\n');
    const sb = src.match(/setAttribute\('sandbox', '([^']*)'\)/g) || [];
    expect(sb).toEqual(["setAttribute('sandbox', 'allow-same-origin')"]);
    expect(src).not.toMatch(/allow-scripts|allow-top-navigation|allow-popups|allow-forms/);
    expect(src).toMatch(/DOC_FRAME_CSP = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'"/);
  });
});
