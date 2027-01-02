// 【追加 0.529】パッチの台帳 (src/common/lib-patches.mjs) の試験。台帳の数と埋め込みの中身が合うこと、台帳の外で書き換えていないこと。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { CHART_LABEL_BREAKS, CHART_FORMAT_LENGTH, applyChartLimits, BUILD_GROUPS, BUILD_PATCHES, BUILTIN_NUMFMT, PPTX_NUM_MARK, applyPptxNumMark, CHART_CLIP, CHART_TITLE, EMF_TEXT_EXT, applyEmfTextExtent, FONT_NAME_CLASS, FONT_NAME_CLASS_PPTX, FONT_NAME_CLASS_XLSX, applyFontNameClass, LINK_GUARD, MATH_ENGINE_URL, OOXML, PPTX_EA_FONT, PPTX_SMALL_CAPS, applyPptxSmallCaps, applyPptxEaFont, RUNTIME_PATCHES, WEBIFC, XLS_SMOOTH, XLSX_HEADER_FONT, XLSX_STRIKE, applyXlsxHeaderFont, applyXlsSmooth, applyXlsxStrike, applyBuiltinNumFmt, applyChartClip, applyChartTitle, applyLinkGuard, applyMathEngineUrl, resolveOoxmlRefs } from '../../src/common/lib-patches.mjs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9712】部品は Brotli (gzip も広げる)

function packParts(): Record<string, string> {
  const u = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/packs/qd-ooxml-pack.b64', 'utf8'), 'base64'));
  const hl = u.readUInt32LE(0);
  const head = JSON.parse(u.subarray(4, 4 + hl).toString()) as Record<string, { t: string; o: number; n: number }>;
  const out: Record<string, string> = {};
  for (const [name, e] of Object.entries(head)) if (e.t === 'js') out[name] = u.subarray(4 + hl + e.o, 4 + hl + e.o + e.n).toString();
  return out;
}
const parts = packParts();
const all = Object.values(parts);
const count = (re: RegExp) => { const g = new RegExp(re.source, 'g'); return all.reduce((a, s) => a + (s.match(g) || []).length, 0); };

describe('ビルド時の書き換えと埋め込み', () => {
  for (const p of BUILD_PATCHES) {
    if (p.group) continue;
    test(p.id + ': 置き換えた形が ' + p.expected + ' か所あり、元の形は残っていない', () => {
      expect(count(p.after!)).toBe(p.expected);
      expect(count(p.find)).toBe(0);
    });
  }
  test('旧形式 Office・OpenDocument 用の検査の緩和は 4 + 10 = 14 か所 (【変更 0.1115】OpenDocument の 2 か所。0.91.2 の .ppt の読みの 2 か所)', () => {
    const n = BUILD_PATCHES.filter(p => p.when).map(p => p.expected);
    expect(n).toEqual([4, 10]);
  });
  for (const [g, d] of Object.entries(BUILD_GROUPS)) {
    test(g + ': 参照の印が ' + d.expected + ' か所あり、元の形は残っていない', () => {
      expect(count(d.after)).toBe(d.expected);
      for (const re of d.gone) expect(count(re)).toBe(0);
    });
  }
  test('tools/ooxml-pack.mjs は、書き換えを台帳の宣言でだけ行う', () => {
    const src = fs.readFileSync('tools/ooxml-pack.mjs', 'utf8');
    expect(src.match(/\bsrc\s*=\s*src\.replace\(/g)).toEqual(['src = src.replace(']);
    expect(src).toContain('src.replace(p.find,');
  });
  test('tools/ooxml-pack.mjs は、数が台帳と合わなければ出力せずに止まる', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-pack-'));
    try {
      const d1 = path.join(dir, 'a'), d2 = path.join(dir, 'b'), out = path.join(dir, 'out.b64');
      fs.mkdirSync(d1); fs.mkdirSync(d2);
      fs.writeFileSync(path.join(d1, 'x.mjs'), [
        'import "./y.mjs";', 'import z from "@silurus/ooxml/internal/companion";',
        'const u = new URL("a.wasm", import.meta.url).href; const k = new URL("mathjax.js", import.meta.url).href;',
        'if (r = t && (self.URL || self.webkitURL).createObjectURL(t), !r) throw "";',
        '// config string is too long', 'var s = 8192, c = 32, l = 8192;', 'var a = ["file:", "blob:"];',
      ].join('\n'));
      // 【追加 0.949】0.91.0 から多くの部品が詰めて書かれる (空白なし・変数の名前も違う)。同じ宣言で数えられる
      fs.writeFileSync(path.join(d1, 'x2.js'), [
        'import"./y.mjs";',
        'function n(n){let r;try{if(r=t&&(self.URL||self.webkitURL).createObjectURL(t),!r)throw"";}catch{}}',
        'var i=new Set(["docx"]),a=new Set(["http:","https:","file:","blob:"]),o=["moduleUrl"],s=16,c=8192,l=32,u=8192,d=16;',
        'throw RangeError("model source config string is too long");',
      ].join('\n'));
      fs.writeFileSync(path.join(d1, 'a.wasm'), '');
      fs.writeFileSync(path.join(d1, 'y.mjs'), '');
      fs.writeFileSync(path.join(d1, LINK_GUARD.part), LINK_GUARD.find);
      const r = spawnSync(process.execPath, ['tools/ooxml-pack.mjs', d1, out, '--legacy', d2], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      // 宣言の 1 つずつが小さな部品で実際に効いて、数えられている
      expect(r.stderr).toContain('ooxml-worker-file 2 (台帳は 7)');
      expect(r.stderr).toContain('ooxml-config-length 2 (台帳は 4)');
      expect(r.stderr).toContain('ooxml-config-data 2 (台帳は 10)');
      expect(r.stderr).toContain('ooxml-refs 4 (台帳は 875)');
      expect(fs.existsSync(out)).toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('実行時の書き換え', () => {
  test('リンクの制限の対象は、台帳に書いた 1 つの部品に 1 か所だけ', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(LINK_GUARD.find)).map(([n]) => n)).toEqual([LINK_GUARD.part]);
    const after = applyLinkGuard(parts[LINK_GUARD.part], LINK_GUARD.part);
    expect(after).not.toContain(LINK_GUARD.find);
    expect(after.split(LINK_GUARD.replace).length - 1).toBe(1);
  });
  test('置き換えの結果は 0.528 までの書き方と同じ (0.949 から詰めた書き方)', () => {
    const s = parts[LINK_GUARD.part];
    expect(applyLinkGuard(s, LINK_GUARD.part)).toBe(s.replace('return i===null||r.includes(i)?n1:null}', 'return i!==null&&r.includes(i)?n1:null}'));
  });
  test('対象の無い部品はそのまま。対象の部品に無いとき・2 か所あるときは例外', () => {
    expect(applyLinkGuard('const a = 1;', 'other.js')).toBe('const a = 1;');
    expect(applyLinkGuard(LINK_GUARD.find)).toBe(LINK_GUARD.replace);
    expect(() => applyLinkGuard('const a = 1;', LINK_GUARD.part)).toThrow(/0 か所/);
    expect(() => applyLinkGuard(LINK_GUARD.find + LINK_GUARD.find, 'other.js')).toThrow(/2 か所/);
  });
  // 【追加 0.1106】数式の部品の描き手の置き場
  test('数式の描き手の置き場は、数式の部品に 1 か所だけあり、同梱の描き手を指す形にする', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(MATH_ENGINE_URL.find)).map(([n]) => n)).toEqual([MATH_ENGINE_URL.part]);
    expect(parts['mathjax-stix2.js']).toContain('__ooxmlStix2=');   // 描き手は同梱していて、読むと globalThis に置くクラシックなスクリプト
    expect(parts['mathjax-stix2.js']).not.toMatch(/\bnew Function\(|\beval\(|\bfetch\(|\bimportScripts\(/);   // CSP に unsafe-eval が無くても動き、外へ取りに行かない
    const after = applyMathEngineUrl(parts[MATH_ENGINE_URL.part], MATH_ENGINE_URL.part);
    expect(after).not.toContain('import.meta.url).href,r=null');
    expect(after.split(MATH_ENGINE_URL.replace).length - 1).toBe(1);
    expect(applyMathEngineUrl('const a = 1;', 'other.js')).toBe('const a = 1;');
    expect(() => applyMathEngineUrl('const a = 1;', MATH_ENGINE_URL.part)).toThrow(/0 か所/);
  });
  // 【追加 0.13091】
  test('内蔵の表示形式を足す所は、対象の部品に 1 か所だけある', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(BUILTIN_NUMFMT.find)).map(([n]) => n)).toEqual([BUILTIN_NUMFMT.part]);
    expect(applyBuiltinNumFmt(parts[BUILTIN_NUMFMT.part], BUILTIN_NUMFMT.part)).toContain('36:"[$-411]ge.m.d"}[t]');
    expect(() => applyBuiltinNumFmt('const a = 1;', BUILTIN_NUMFMT.part)).toThrow(/0 か所/);
  });
  // 【追加】
  test('MM_TEXT の EMF では窓・表示域の大きさの記録を読み飛ばす所は、対象の部品に 1 か所だけある', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(EMF_TEXT_EXT.find)).map(([n]) => n)).toEqual([EMF_TEXT_EXT.part]);
    expect(applyEmfTextExtent(parts[EMF_TEXT_EXT.part], EMF_TEXT_EXT.part)).toContain(EMF_TEXT_EXT.replace);
    expect(() => applyEmfTextExtent('const a = 1;', EMF_TEXT_EXT.part)).toThrow(/0 か所/);
  });
  // 【追加 0.14361】
  test('ODP の番号の印は、形に合わせた字にする', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(PPTX_NUM_MARK.find)).map(([n]) => n)).toEqual([PPTX_NUM_MARK.part]);
    expect(applyPptxNumMark(parts[PPTX_NUM_MARK.part], PPTX_NUM_MARK.part)).toContain(PPTX_NUM_MARK.replace);
    const f = new Function(PPTX_NUM_MARK.helpers + 'return qdNumMark;')() as (label: string) => string;
    const ch = (label: string) => f(label);
    expect([ch('\uE000c3'), ch('\uE000c21'), ch('\uE000f(12).'), ch('\uE000a2.'), ch('\uE000i3'), ch('\uE000k第21章'), ch('\uE000s1'), ch('●'), ch('3.')])
      .toEqual(['③', '㉑', '(１２).', 'イ.', 'ハ', '第二十一章', '甲', '●', '3.']);
  });

  test('東アジアの書体の指定が無い日本語の字は MS ゴシック・MS 明朝にする', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(PPTX_EA_FONT.find)).map(([n]) => n)).toEqual([PPTX_EA_FONT.part]);
    expect(applyPptxEaFont(parts[PPTX_EA_FONT.part], PPTX_EA_FONT.part)).toContain(PPTX_EA_FONT.replace);
    const f = new Function(PPTX_EA_FONT.helpers + 'return qdEaFont;')() as (font: string, text: string, lang?: string) => string;
    expect(f('Arial', '工事の概要')).toBe('MS Gothic');
    expect(f('Times New Roman', '工事の概要', 'ja-JP')).toBe('MS Mincho');
    expect(f('ＭＳ Ｐゴシック', '工事の概要')).toBe('ＭＳ Ｐゴシック');
    expect(f('Meiryo UI', '工事の概要')).toBe('Meiryo UI');
    expect(f('Arial', '')).toBe('Arial');
    expect(f('Arial', '한글')).toBe('Arial');
    expect(f('Arial', '中文', 'zh-CN')).toBe('Arial');
    expect(() => applyPptxEaFont('const a = 1;', PPTX_EA_FONT.part)).toThrow(/0 か所/);
  });
  // 【追加 0.18401】
  test('PowerPoint の小型英大文字は小文字の並びだけ字を小さくする', () => {
    const out = applyPptxSmallCaps(parts[PPTX_SMALL_CAPS.part], PPTX_SMALL_CAPS.part);
    expect(out).toContain(PPTX_SMALL_CAPS.replace);
    expect(out).toContain(PPTX_SMALL_CAPS.replace2);
    const f = new Function(PPTX_SMALL_CAPS.helpers + 'return qdSmallCaps;')() as (p: unknown) => { runs: { text: string; qdScale?: number }[] };
    const p = { runs: [{ type: 'text', text: 'Small Caps', caps: 'small' }, { type: 'text', text: 'all', caps: 'all' }] };
    expect(f(p).runs.map(r => [r.text, r.qdScale])).toEqual([['S', undefined], ['mall', 0.8], [' C', undefined], ['aps', 0.8], ['all', undefined]]);
    expect(() => applyPptxSmallCaps('const a = 1;', PPTX_SMALL_CAPS.part)).toThrow(/0 か所/);
  });
  // 【追加】
  test('書体の種類の情報が無い時は名前から明朝系・等幅を決める', () => {
    for (const p of [FONT_NAME_CLASS, FONT_NAME_CLASS_XLSX, FONT_NAME_CLASS_PPTX]) {
      const out = applyFontNameClass(parts[p.part], p.part);
      for (const [find, replace] of [[p.find, p.replace], [p.find2, p.replace2]]) {
        if (find === undefined) continue;
        expect(Object.entries(parts).filter(([, s]) => s.includes(find)).map(([n]) => n), p.id).toEqual([p.part]);
        expect(out, p.id).toContain(replace);
      }
    }
    const f = new Function(FONT_NAME_CLASS.helpers + 'return qdNameClass;')() as (name: string) => string | null;
    for (const n of ['Georgia', 'HG明朝B', 'さざなみ明朝', 'Times New Roman', '宋体']) expect(f(n), n).toBe('serif');
    expect(f('Courier New')).toBe('mono');
    for (const n of ['Arial', 'Century Gothic', 'ＭＳ ゴシック', 'メイリオ']) expect(f(n), n).toBeNull();
    expect(() => applyFontNameClass('const a = 1;', FONT_NAME_CLASS.part)).toThrow(/0 か所/);
  });
  // 【追加】
  test('行番号・列の記号の書体を直す所は、対象の部品に 1 か所だけある', () => {
    expect(Object.entries(parts).filter(([, s]) => s.includes(XLSX_HEADER_FONT.find)).map(([n]) => n)).toEqual([XLSX_HEADER_FONT.part]);
    expect(applyXlsxHeaderFont(parts[XLSX_HEADER_FONT.part], XLSX_HEADER_FONT.part)).toContain(XLSX_HEADER_FONT.replace);
    expect(() => applyXlsxHeaderFont('const a = 1;', XLSX_HEADER_FONT.part)).toThrow(/0 か所/);
  });
  // 【追加 0.14241】
  test('取り消し線の高さを直す所は、対象の部品に 1 か所ずつある', () => {
    for (const e of XLSX_STRIKE.edits) expect(Object.entries(parts).filter(([, s]) => s.includes(e.find)).map(([n]) => n)).toEqual([XLSX_STRIKE.part]);
    const out = applyXlsxStrike(parts[XLSX_STRIKE.part], XLSX_STRIKE.part);
    for (const e of XLSX_STRIKE.edits) expect(out).toContain(e.replace);
    expect(() => applyXlsxStrike('const a = 1;', XLSX_STRIKE.part)).toThrow(/0 か所/);
  });
  test('グラフの描き手の上限は、対象の部品に 1 か所ずつあり、直した部品は構文が通る', () => {
    for (const p of [CHART_LABEL_BREAKS, CHART_FORMAT_LENGTH]) {
      expect(Object.entries(parts).filter(([, s]) => s.includes(p.find)).map(([n]) => n)).toEqual([p.part]);
      const out = applyChartLimits(parts[p.part], p.part);
      expect(out).toContain(p.replace);
      expect(spawnSync(process.execPath, ['--check', '--input-type=module'], { input: out, encoding: 'utf8' }).stderr).toBe('');
      expect(() => applyChartLimits('const a = 1;', p.part)).toThrow(/0 か所/);
    }
    // 札の前後の改行の取り方は、長さの普通の文字では元と同じ
    const re = (x: string) => new RegExp(x.slice(1, -2), 'g');
    for (const t of ['a', '\r\n\ra\nb\n\r\n', '\n', 'a\r', '\n\na'])
      expect(t.replace(re(CHART_LABEL_BREAKS.replace), '')).toBe(t.replace(re(CHART_LABEL_BREAKS.find), ''));
  });
  test('使う側が渡す部品 (数式・新しいグラフ・3-D・地図・TIFF) は同梱していて、それぞれの名前で出す', () => {
    for (const [key, part] of [['math', 'math.mjs'], ['chartEx', 'chart-ex.mjs'], ['threeD', 'three-d.mjs'], ['regionMap', 'region-map.mjs'], ['tiff', 'tiff.mjs']]) {
      expect(parts[part], part).toBeTruthy();
      expect(parts[part], part).toMatch(new RegExp('export\\{[^}]*\\bas ' + key + '\\b'));
    }
  });
  test('参照の印は import() と URL に分けて差し替える', () => {
    expect(resolveOoxmlRefs('import("@@QD:a.mjs@@");from "@@QD:b.mjs@@";', n => 'blob:' + n))
      .toBe('import(self.QdOoxmlUrl("a.mjs"));from "blob:b.mjs";');
    let left = 0;
    for (const s of all) if (/@@QD:/.test(resolveOoxmlRefs(s, () => 'blob:x'))) left++;
    expect(left).toBe(0);
  });
  test('台帳に書いた版は、同梱の注記の版と同じ', () => {
    const lic = fs.readFileSync('src/html/26-ooxml-license.html', 'utf8');
    expect(lic).toContain('data-lib="' + OOXML.name + ' ' + OOXML.version + '"');
    expect(lic).toContain(OOXML.legacy + ' ' + OOXML.version);
    // 【変更 0.10011】laz-perf (接続部の書き換えがあった) をやめ、rust/laszip (laz-rs) にした。注記は node tools/jxl-licenses.mjs laszip が書く
    expect(fs.readFileSync('src/html/23-webifc-note.html', 'utf8')).toContain(WEBIFC.name + ' ' + WEBIFC.version);
    expect(fs.readFileSync('src/html/18-ezjww-note.html', 'utf8')).not.toContain('<script');   // 【変更 0.1481】ezjww は移したコードの使用許諾だけ
  });
  test('グラフの線を枠で切る所は、対象の部品に 1 か所ずつあり、直した部品は構文が通る (0.13631)', () => {
    const src = packParts()[CHART_CLIP.part]!;
    const out = applyChartClip(src, CHART_CLIP.part);
    for (const e of CHART_CLIP.edits) expect(out.split(e.replace).length - 1, e.find).toBe('count' in e ? e.count : 1);
    expect(spawnSync(process.execPath, ['--check', '--input-type=module'], { input: out, encoding: 'utf8' }).stderr).toBe('');
    expect(applyChartClip(src, 'other.js')).toBe(src);
    expect(() => applyChartClip('', CHART_CLIP.part)).toThrow();
  });
  test('【追加 0.13791】グラフの軸の題を置く所が 1 か所ずつある', () => {
    const src = packParts()[CHART_TITLE.part]!;
    const out = applyChartTitle(src, CHART_TITLE.part);
    for (const e of CHART_TITLE.edits) expect(out.split(e.replace).length - 1, e.find).toBe(1);
    expect(applyChartTitle(src, 'other.js')).toBe(src);
    expect(() => applyChartTitle('', CHART_TITLE.part)).toThrow();
  });
  test('.xls の平滑線でない散布図にだけ smooth:0 の印を付ける', () => {
    const src = packParts()[XLS_SMOOTH.part]!;
    expect(applyXlsSmooth(src, XLS_SMOOTH.part)).toContain(XLS_SMOOTH.replace);
    expect(applyXlsSmooth(src, 'other.js')).toBe(src);
    expect(() => applyXlsSmooth('', XLS_SMOOTH.part)).toThrow();
    const mark = new Function(XLS_SMOOTH.helpers + 'return qdMarkSmooth')() as (b: Uint8Array, max?: number) => Uint8Array;
    const enc = (o: object) => new TextEncoder().encode(JSON.stringify(o));
    const chart = (chartType: string, series: object[]) => ({ chart: { chartType, series } });
    const out = JSON.parse(new TextDecoder().decode(mark(enc({ kind: 'finished', worksheet: { charts: [chart('scatter', [{}, { smooth: true }]), chart('line', [{}])] } }), 1e6)));
    expect(out.worksheet.charts.map((c: { chart: { series: object[] } }) => c.chart.series)).toEqual([[{ smooth: 0 }, { smooth: true }], [{}]]);
    const rows = enc({ kind: 'rows', rows: [] });
    expect(mark(rows, 1e6)).toBe(rows);
  });
  test('台帳の宣言は、対象・期待する数・失敗時の扱いを持つ', () => {
    for (const p of [...RUNTIME_PATCHES, ...BUILD_PATCHES]) {
      expect(p.lib && p.lib.name && p.lib.version, p.id).toBeTruthy();
      expect(p.onMismatch, p.id).toBeTruthy();
      expect(p.find, p.id).toBeTruthy();
    }
    for (const p of [...RUNTIME_PATCHES]) expect(p.expected, p.id).toBeTruthy();
    for (const p of BUILD_PATCHES) expect(p.expected || (p.group && BUILD_GROUPS[p.group as keyof typeof BUILD_GROUPS].expected), p.id).toBeTruthy();
  });
});

describe('台帳の外で書き換えない', () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
  const sources = walk('src').filter(f => /\.(ts|js|mjs)$/.test(f)).filter(f => !f.endsWith('lib-patches.mjs'));
  // 注釈を除いた行
  const code = (f: string) => fs.readFileSync(f, 'utf8').split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

  test('台帳の文字列は、ほかのソースに無い', () => {
    const marks = [LINK_GUARD.find, LINK_GUARD.replace, '@@QD:', ';export default createLazPerf', ';export default WebIFCWasm2', ';JwcReader;', 'QdOoxmlUrl("'];
    for (const f of sources) for (const m of marks) expect(code(f).includes(m), f + ' ' + m).toBe(false);
  });
  // 【変更 0.1811】本体の画面で読むものは ?pack (tools/pack-plugin.mjs。HTML の本体のスクリプトの外に置く)。Worker の中で読むものは ?raw のまま
  test('ライブラリの本文の文字列 (?raw・?pack) は、決まった所からだけ読む', () => {
    const raw = sources.flatMap(f => (code(f).match(/from '[^']+\?(raw|pack)'/g) || []).map(m => path.basename(f) + ' ' + m)).sort();
    expect(raw).toEqual([
      "brotli.ts from '../../vendor/brotli/brotli.wasm.gz.b64.txt?pack'",   // 【追加 0.9711】rust/brotli (brotli-decompressor) の wasm。ほかの部品を Brotli から広げる (自分は gzip)
      "doc-fallback.ts from '../../../vendor/docjs/docjs.mjs.br.b64.txt?pack'",   // 【追加 0.1085】@file-viewer/doc (書き換えない)
      "draco.ts from '../vendor/draco/draco.wasm.gz.b64.txt?raw'",   // 【追加 0.1423】Draco 【変更 0.10012】rust/draco (draco-core) の wasm だけ (書き換えない)
      "ffmpeg.ts from '../../../vendor/ffmpeg/ffmpeg.wasm.br.b64.txt?pack'",   // 【追加 0.10771】rust/ffmpeg (FFmpeg 9.1 の一部、自前で組んだ wasm、書き換えない)。【削除 0.10771】ts-remux.ts の @mediabunny/ac3
      "ifc-geom-offload.ts from '../../../vendor/webifc/web-ifc.geokernel.br.b64.txt?pack'",   // 【追加 0.1112】予備の形の計算部品。【変更 0.3981】ifc-geom から ifc-geom-run へ (Worker で回すため)
      "ifc-geom-offload.ts from '../../../vendor/webifc/web-ifc.glue.br.b64.txt?pack'",   // 【変更 0.999】置き場が app/formats/<形式>/ になった
      "ifc-geom-offload.ts from '../../../vendor/webifc/web-ifc.wasm.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.api.br.b64.txt?pack'",   // 【追加 0.1128】IfcOpenShell (書き換えない。接続部の new Function だけ読み込むときに iosGlueSource で置き換える)
      "ifc-reserve.ts from '../../../vendor/ios/ios.glue.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.kernel-manifold.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.mapping-ifc2x3.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.mapping-ifc4.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.mapping-ifc4x3_add2.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.schema-ifc2x3.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.schema-ifc4.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.schema-ifc4x3_add2.br.b64.txt?pack'",
      "ifc-reserve.ts from '../../../vendor/ios/ios.wasm.br.b64.txt?pack'",
      "jpx-reduce.ts from '../../../vendor/jpx/jpx.wasm.br.b64.txt?pack'",   // 【追加 0.12071】rust/jpx (rusty_jpx) の wasm (書き換えない)
      "jxl-jxr.ts from '../../../vendor/jxl/jxl.wasm.br.b64.txt?pack'",   // 【追加 0.736】【変更 0.1018】rust/jxl (jxl-oxide) の wasm だけになった
      "jxl-jxr.ts from '../../../vendor/jxr/jxrlib.glue.br.b64.txt?pack'",
      "jxl-jxr.ts from '../../../vendor/jxr/jxrlib.wasm.br.b64.txt?pack'",
      "laszip.ts from '../../vendor/laszip/laszip.wasm.br.b64.txt?pack'",   // 【追加 0.10011】rust/laszip (laz-rs) の wasm (書き換えない)
      "md-render.ts from '../../../vendor/md/md.wasm.br.b64.txt?pack'",   // 【追加 0.10001】
      "mpeg1.ts from '../../../vendor/mpeg1/mpeg1.wasm.br.b64.txt?pack'",   // 【追加 0.1713】pl_mpeg (自前で組んだ wasm、書き換えない)
      "mpeg2.ts from '../../../vendor/mpeg2/mpeg2.wasm.br.b64.txt?pack'",   // 【追加 0.3461】libmpeg2・pl_mpeg (自前で組んだ wasm、書き換えない)
      "ppt-wasm.ts from '../../../vendor/ppt/ppt.wasm.br.b64.txt?pack'",   // 【追加 0.10751】rust/ppt (自前の .ppt の読み取り) の wasm
      "rar-pack.ts from '../../vendor/rar/rar.wasm.br.b64.txt?pack'",   // 【変更 0.12461】rar.ts から rar-pack.ts へ (Worker の中では本体が組み立てた部品を受け取る)。【追加 0.4842】libarchive の RAR・RAR5 の読み取り (自前で組んだ wasm、書き換えない)
      "sevenz-pack.ts from '../../vendor/sevenz/sevenz.wasm.br.b64.txt?pack'",   // 【変更 0.12461】sevenz.ts から sevenz-pack.ts へ。【追加 0.1193】rust/sevenz (0.1193 は zesven、今は sevenz-rust2) の wasm   // 【追加 0.1082】@file-viewer/ppt (書き換えない)
      "step-read.ts from '../../../vendor/occt/occt-import-js.wasm.br.b64.txt?pack'",
      "tex-wasm.ts from '../../../vendor/tex/tex.wasm.br.b64.txt?pack'",   // 【追加 0.12371】rust/tex (DVI・TeX の読み取り。数式は math-core) の wasm
      "tex-wasm.ts from '../../../vendor/texfonts/texfonts.bin.br.b64.txt?pack'",   // 【追加 0.12371】AMSFonts などの字体 62 書体 (OFL 1.1、名前の表と一緒に 1 つにまとめただけ)
      "worker.ts from '../vendor/occt/occt-import-js.glue.gz.b64.txt?raw'",
      "xdw-read.ts from '../../../vendor/xdw/xdw.wasm.br.b64.txt?pack'",   // 【追加 0.2662】rust/xdw (ezpzxdw-core) の wasm
    ]);
  });
  test('読んだ本文に手を加えるときは台帳の関数を通す', () => {
    const edit = /\b(lazGlue)\s*\+|\b(lazGlue)\.(replace|split|replaceAll)\(|\bf\.s\.(replace|replaceAll|split)\(/;
    expect(sources.filter(f => edit.test(code(f)))).toEqual([]);
  });
});
