// 【追加 0.10989】DWF の XML (manifest・シートの説明・XPS の並び) と DWFx のページ (XPS の FixedPage) の読みを部品 (rust/kernels の dwf_xml.rs) に
// 移した道が、0.10988 の道 (tests/unit/ref/dwf-10989/dwf.ts) と同じ図面と知らせを作るかを比べる。
// 乱数の DWFx (Path・Glyphs・Canvas・資源の辞書・形・色・変換・画像、壊れた値や名前も) と DWF 6 の包み (manifest・説明・W2D) を作って両方で読む。
// 回数は KERNELS_FUZZ (既定 1500)。KERNELS_BENCH=1 で時間も出す
import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { DwfReader } from '../../src/cad-engine/dwf/reader';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { DwfReader as RefReader } from './ref/dwf-10989/dwf';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10989);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const int = (n: number) => Math.floor(rnd() * n);
const W2D = fs.readFileSync(path.resolve(__dirname, '../fixtures/dwf/s.w2d'));
const W2DZ = fs.readFileSync(path.resolve(__dirname, '../fixtures/dwf/z.w2d'));

function makeZip(files: [string, Uint8Array | string][], head = '') {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const [name, text] of files) {
    const nm = Buffer.from(name, 'utf8'), data = typeof text === 'string' ? Buffer.from(text) : Buffer.from(text), body = deflateRawSync(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off + head.length, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off + head.length, 16);
  const u = Buffer.concat([Buffer.from(head, 'latin1'), ...locals, cd, eocd]);
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

// ---- 値 ----
const num = () => pick(['0', '-0', '1', '-1', '0.5', '2.5', '1e2', '-3.25', 'NaN', '', ' 7 ', 'x', '1e400', '.5', '96', String(Math.round((rnd() - 0.5) * 2000) / 10)]);
const nlist = (n: number) => Array.from({ length: n }, () => pick([num(), String(Math.round(rnd() * 200) / 2)])).join(pick([',', ' ', ', ', ' ,', '  ']));
const mat = () => rnd() < 0.8 ? [1 + rnd(), rnd() - 0.5, rnd() - 0.5, pick([1, -1, 2, 0.5]), rnd() * 50, rnd() * 50].map(v => String(Math.round(v * 100) / 100)).join(pick([',', ' '])) : nlist(pick([5, 6, 6, 7]));
const color = (keys: string[]) => {
  const r = rnd();
  if (r < 0.35) return '#' + Array.from({ length: pick([6, 8, 8, 7, 5]) }, () => '0123456789abcdefABCDEF'[int(22)]).join('');
  if (r < 0.5) return 'sc#' + pick(['', ' ']) + Array.from({ length: pick([3, 4, 2]) }, () => pick(['0', '1', '0.5', '0.25', '2', '.', '1.5.2'])).join(pick([',', ', ', ' ']));
  if (r < 0.75 && keys.length) return pick(['{StaticResource ', '{StaticResource  ', ' {StaticResource\t']) + pick(keys) + pick(['}', ' }', '} ']);
  return pick(['', 'red', '#FFFFFFFF', '#FFFAFAFA', '#00FF0000', '{StaticResource}', '{StaticResource missing}', '{Binding x}']);
};
function pathData(): string {
  const out: string[] = [];
  const n = 1 + int(8);
  for (let i = 0; i < n; i++) {
    const c = pick(['M', 'm', 'L', 'l', 'H', 'h', 'V', 'v', 'C', 'c', 'S', 's', 'Q', 'q', 'A', 'a', 'Z', 'z', 'F', 'L', 'L', 'M', '']);
    const k = ({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0, F: 1, '': 2 } as Record<string, number>)[c.toUpperCase()];
    const args = c.toUpperCase() === 'A' ? [String(rnd() * 20), String(rnd() * 20), String(int(90)), pick(['0', '1']), pick(['0', '1']), String(rnd() * 50), String(rnd() * 50)]
      : Array.from({ length: k * (rnd() < 0.2 ? 2 : 1) - (rnd() < 0.05 ? 1 : 0) }, () => pick([String(Math.round(rnd() * 1000) / 10), '-' + int(9), '.5', '1e1', '+3', '1.e1', '-.25']));
    out.push(c + pick([' ', '']) + args.join(pick([',', ' ', ' , '])));
  }
  if (rnd() < 0.05) out.push(pick(['Z 5', 'X 1', '#', '--1']));
  return out.join(' ');
}
const figure = () => {
  const segs: string[] = [];
  for (let i = int(4); i >= 0; i--) {
    const s = pick(['PolyLineSegment', 'PolyBezierSegment', 'PolyQuadraticBezierSegment', 'ArcSegment', 'PolyLineSegment']);
    if (s === 'ArcSegment') segs.push(`<ArcSegment Point="${nlist(2)}" Size="${pick([nlist(2), '5,5', '0,3', ''])}" RotationAngle="${num()}" IsLargeArc="${pick(['true', 'false', 'True'])}" SweepDirection="${pick(['Clockwise', 'Counterclockwise'])}"/>`);
    else segs.push(`<${s} Points="${nlist(pick([2, 4, 6, 8, 12, 3]))}"/>`);
  }
  const attrs = [`StartPoint="${pick([nlist(2), '', 'NaN,-0', '-0,-0'])}"`, rnd() < 0.5 ? `IsClosed="${pick(['true', 'false', 'TRUE'])}"` : '', rnd() < 0.3 ? `IsFilled="${pick(['false', 'true', ''])}"` : ''];
  return `<PathFigure ${attrs.join(' ')}>${segs.join('')}</PathFigure>`;
};
const geometry = (key: string, keys: string[]) => {
  const a = [key ? `x:Key="${key}"` : '', rnd() < 0.3 ? `Figures="${pathData()}"` : '', rnd() < 0.2 ? `Transform="${mat()}"` : ''].join(' ');
  const inner = Array.from({ length: int(3) }, figure).join('') + (rnd() < 0.2 ? `<PathGeometry.Transform><MatrixTransform Matrix="${mat()}"/></PathGeometry.Transform>` : '');
  void keys;
  return `<PathGeometry ${a}>${inner}</PathGeometry>`;
};
function brushEl(keys: { colors: string[]; imgs: string[] }, imgNames: string[], key = '') {
  const k = key ? ` x:Key="${key}"` : '';
  const r = rnd();
  if (r < 0.5) return `<SolidColorBrush${k} Color="${color(keys.colors)}"/>`;
  if (r < 0.75) {
    const src = pick([...imgNames, ...imgNames, '{StaticResource i}', '', ' missing.png ', '../Resources/x.png']);
    const vb = pick(['0,0,1,1', '1,0,2,2', '', '0 0 5 5', 'NaN,0,1,1']);
    const t = rnd() < 0.3 ? `<ImageBrush.Transform><MatrixTransform Matrix="${mat()}"/></ImageBrush.Transform>` : '';
    return `<ImageBrush${k} ImageSource="${src}" Viewbox="${vb}" Viewport="${pick([nlist(4), '0,0,10,10', '5 5 20 30', '0,0,-1,1', ''])}"${rnd() < 0.2 ? ` Transform="${mat()}"` : ''}>${t}</ImageBrush>`;
  }
  if (r < 0.85) return `<VisualBrush${k}/>`;
  return `<LinearGradientBrush${k}><LinearGradientBrush.GradientStops><GradientStop Color="${color(keys.colors)}" Offset="0"/><GradientStop Color="${color([])}" Offset="1"/></LinearGradientBrush.GradientStops></LinearGradientBrush>`;
}
function page(imgNames: string[]): string {
  const keys = { colors: [] as string[], imgs: [] as string[], mats: [] as string[], geoms: [] as string[] };
  const parts: string[] = [];
  const res = () => {
    const items: string[] = [];
    for (let i = int(5); i > 0; i--) {
      const r = rnd(), name = pick(['b', 'c', 'g', 'm', 'i', 'k']) + int(4);
      if (r < 0.4) { keys.colors.push(name); items.push(brushEl(keys, imgNames, name)); }
      else if (r < 0.6) { keys.mats.push(name); items.push(`<MatrixTransform x:Key="${name}" Matrix="${mat()}"/>`); }
      else { keys.geoms.push(name); items.push(geometry(name, keys.geoms)); }
    }
    return items.join('');
  };
  const pathEl = (): string => {
    const a: string[] = [];
    if (rnd() < 0.6) a.push(`Fill="${color(keys.colors)}"`);
    if (rnd() < 0.7) a.push(`Stroke="${color(keys.colors)}"`);
    if (rnd() < 0.5) a.push(`StrokeThickness="${num()}"`);
    if (rnd() < 0.2) a.push(`StrokeDashArray="${pick(['1 1', ''])}"`);
    if (rnd() < 0.1) a.push(`Opacity="${pick(['0', '', '0.5', '-0'])}"`);
    if (rnd() < 0.3) a.push(`RenderTransform="${rnd() < 0.5 && keys.mats.length ? '{StaticResource ' + pick(keys.mats) + '}' : mat()}"`);
    const r = rnd();
    if (r < 0.45) a.push(`Data="${pathData()}"`);
    else if (r < 0.65 && keys.geoms.length) a.push(`Data="{StaticResource ${pick(keys.geoms)}}"`);
    const kids: string[] = [];
    if (rnd() < 0.3) kids.push(`<Path.Fill>${brushEl(keys, imgNames)}</Path.Fill>`);
    if (rnd() < 0.2) kids.push(`<Path.Stroke>${brushEl(keys, imgNames)}</Path.Stroke>`);
    if (rnd() < 0.3) kids.push(`<Path.Data>${geometry('', keys.geoms)}</Path.Data>`);
    if (rnd() < 0.2) kids.push(`<Path.RenderTransform><MatrixTransform Matrix="${mat()}"/></Path.RenderTransform>`);
    if (rnd() < 0.3 && keys.colors.length) a.push(`Fill="{StaticResource ${pick(keys.colors)}}"`);   // 重なった属性 (後が勝つ)
    return `<Path ${a.join(' ')}${kids.length ? '>' + kids.join('') + '</Path>' : '/>'}`;
  };
  const glyphs = () => {
    const a = [`OriginX="${num()}"`, `OriginY="${num()}"`, `FontRenderingEmSize="${pick([num(), '12', '0'])}"`];
    if (rnd() < 0.8) a.push(`UnicodeString="${pick(['ABC', '{}xyz', '{}', '', '日本語 &amp; &lt;&#x41;&#128512;&#99999999;', 'a&quot;b'])}"`);
    if (rnd() < 0.4) a.push(`Indices="${pick(['1;2', ''])}"`);
    if (rnd() < 0.7) a.push(`Fill="${color(keys.colors)}"`);
    if (rnd() < 0.3) a.push(`RenderTransform="${mat()}"`);
    const kids = rnd() < 0.3 ? `<Glyphs.RenderTransform><MatrixTransform Matrix="${mat()}"/></Glyphs.RenderTransform>` : '';
    const fill = rnd() < 0.2 ? `<Glyphs.Fill>${brushEl(keys, imgNames)}</Glyphs.Fill>` : '';
    return `<Glyphs ${a.join(' ')}${kids || fill ? '>' + kids + fill + '</Glyphs>' : '/>'}`;
  };
  const body = (depth: number): string => {
    const out: string[] = [];
    for (let i = 1 + int(6); i > 0; i--) {
      const r = rnd();
      if (r < 0.15) out.push(`<${pick(['Canvas.Resources', 'FixedPage.Resources'])}><ResourceDictionary>${res()}</ResourceDictionary></${pick(['Canvas.Resources', 'FixedPage.Resources'])}>`);
      else if (r < 0.55) out.push(pathEl());
      else if (r < 0.7) out.push(glyphs());
      else if (r < 0.85 && depth < 3) {
        const a = rnd() < 0.4 ? ` RenderTransform="${rnd() < 0.5 && keys.mats.length ? '{StaticResource ' + pick(keys.mats) + '}' : mat()}"` : '';
        const rt = rnd() < 0.3 ? `<Canvas.RenderTransform><MatrixTransform Matrix="${mat()}"/></Canvas.RenderTransform>` : '';
        out.push(`<Canvas${a}>${rt}${body(depth + 1)}</Canvas>`);
      } else out.push(pick(['<!-- <Path Data="M 0 0 L 9 9"/> -->', '<![CDATA[<Path/>]]>', '<?pi x?>', '<x:Path Data="M 1 1 L 5 5" Stroke="#FF000000"/>',
        '</Canvas>', '<Canvas.RenderTransform><MatrixTransform Matrix="1,0,0,1,5,5"/></Canvas.RenderTransform>', '<Path Data="M 0 0 L 1 1" Stroke=#000/>', '<<Path/>', '<Path Stroke="#FF000000" Data="M 0 0 L 3 3">']));
    }
    return out.join(rnd() < 0.5 ? '' : '\n  ');
  };
  parts.push(`<FixedPage Width="${pick(['96', '816', '', 'x', '1056'])}" Height="${pick(['96', '1056', '', '-5'])}"${rnd() < 0.7 ? ` Name="${pick(['P1', '頁 &amp; 1', ''])}"` : ''} xmlns="http://schemas.microsoft.com/xps/2005/06" xmlns:x="http://schemas.microsoft.com/xps/2005/06/resourcedictionary-key">`);
  parts.push(body(0));
  parts.push('</FixedPage>');
  return parts.join('');
}
function dwfx(): ArrayBuffer {
  const imgNames = ['/Documents/1/Resources/a.png', '../Resources/b.jpg', 'Resources/c.png'];
  const nPages = 1 + int(3);
  const files: [string, Uint8Array | string][] = [
    ['[Content_Types].xml', '<Types/>'],
    ['Documents/1/Resources/a.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])],
    ['Documents/1/Resources/b.jpg', new Uint8Array([0xff, 0xd8, 0xff, 9])],
  ];
  const useSeq = rnd() < 0.8;
  if (useSeq) {
    files.push(['F.fdseq', `<FixedDocumentSequence><DocumentReference Source="${pick(['/Documents/1/F.fdoc', 'Documents/1/F.fdoc', '', '/none.fdoc'])}"/>${rnd() < 0.2 ? '<DocumentReference Source="/Documents/1/F.fdoc"/>' : ''}</FixedDocumentSequence>`]);
    files.push(['Documents/1/F.fdoc', '<FixedDocument>' + Array.from({ length: nPages }, (_, i) => `<PageContent Source="${pick([`Pages/${i + 1}.fpage`, `/Documents/1/Pages/${i + 1}.fpage`, `./Pages/${i + 1}.fpage`, 'Pages/none.fpage', ''])}"/>`).join('') + '</FixedDocument>']);
  }
  for (let i = 0; i < nPages; i++) files.push([`Documents/1/Pages/${i + 1}.fpage`, page(imgNames)]);
  if (rnd() < 0.05) files.push(['x.w2d', W2D]);
  return makeZip(files);
}
// DWF 6 の包み: manifest.xml の節と資源、シートの説明 (Page・Paper・資源)
function dwf6(): ArrayBuffer {
  const files: [string, Uint8Array | string][] = [['a.w2d', W2D], ['b.w2d', W2DZ]];
  const res = (desc: boolean) => {
    const role = pick(['2d streaming graphics', '2D Streaming Graphics', 'descriptor', 'thumbnail', 'markup 2d', '', 'Descriptor']);
    const mime = pick(['application/x-w2d', 'APPLICATION/X-W2D', 'text/xml', '']);
    const href = pick(['a.w2d', 'b.w2d', './a.w2d', '\\b.w2d', 'none.w2d', '', desc ? 'd.xml' : 'a.w2d', 'd.xml']);
    const tr = rnd() < 0.4 ? ` transform="${pick(['1 0 0 0 0 1 0 0 0 0 1 0 10 20 0 1', '2,0,0,0,0,2,0,0,0,0,1,0,-0,5,0,1', nlist(16), nlist(15), '0 -0 0 0 0 1 0 0 0 0 1 0 0 0 0 1'])}"` : '';
    const pre = pick(['', 'dwf:', 'eCommon:']);
    return `<${pre}${pick(['Resource', 'GraphicResource', 'ImageResource', 'Res'])} ${pre}role="${role}" ${pre}mime="${mime}" ${pre}href="${href}"${tr}/>`;
  };
  const sections = Array.from({ length: 1 + int(3) }, () => {
    const a = [rnd() < 0.8 ? `name="${pick(['S1', 'S2', '', 'シート'])}"` : '', rnd() < 0.6 ? `title="${pick(['平面図', '', 'T &amp; U'])}"` : ''].join(' ');
    const rs = Array.from({ length: int(4) }, () => res(true)).join('');
    return rnd() < 0.1 ? `<dwf:Section ${a}/>` : `<dwf:Section ${a}><dwf:Resources>${rs}</dwf:Resources></dwf:Section>`;
  }).join('');
  if (rnd() < 0.9) files.push(['manifest.xml', `<?xml version="1.0" encoding="UTF-8"?><dwf:Manifest xmlns:dwf="DWF-Manifest:6.0">${rnd() < 0.2 ? res(false) : ''}<dwf:Sections>${sections}</dwf:Sections></dwf:Manifest>`]);
  if (rnd() < 0.8) {
    const pg = `<ePlot:Page ${rnd() < 0.7 ? `plotOrder="${pick(['1', '2', '0', '', 'x', '-0', '1e2'])}"` : ''} ${rnd() < 0.6 ? `name="${pick(['頁', '', 'P'])}"` : ''}>`;
    const paper = rnd() < 0.8 ? `<ePlot:Paper width="${pick(['420', '297', '', 'NaN', '-0', '16.5'])}" height="${pick(['297', '210', '', 'x'])}"${rnd() < 0.8 ? ` units="${pick(['mm', 'in', 'IN', 'inches', '', 'cm'])}"` : ''}/>` : '';
    files.push(['d.xml', `${pg}${paper}<ePlot:Resources>${Array.from({ length: int(3) }, () => res(false)).join('')}</ePlot:Resources></ePlot:Page>${rnd() < 0.2 ? '<Page plotOrder="5" name="後"/>' : ''}`]);
  }
  return makeZip(files, '(DWF V06.00)');
}

async function read(R: typeof DwfReader | typeof RefReader, buf: ArrayBuffer): Promise<string> {
  ParseWarn.reset();
  let out: unknown;
  try {
    const doc = await R.parse(buf);
    out = { pages: doc.paperLayouts(), ents: doc.entities(), layers: Object.keys(doc.layers()), vars: [doc.header().variable('$DWFVERSION'), doc.header().variable('$MMPERUNIT')], rasters: (doc as unknown as { _sxfRasters?: unknown })._sxfRasters };
  } catch (e) { out = { err: String(e), cls: (e as Error)?.constructor?.name }; }
  return fp(out) + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds });
}
function fp(v: unknown): string {
  const seen = new Map<object, number>();
  const norm = (v: unknown): unknown => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'function' || v === undefined) return undefined;
    if (v instanceof Uint8Array) return 'u8:' + Array.from(v).join(',');
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen ' + seen.get(v) + ']';
      seen.set(v, seen.size);
      if (Array.isArray(v)) return v.map(norm);
      const o: Record<string, unknown> = { cls: v.constructor?.name };
      for (const k of Object.keys(v).sort()) { const x = norm((v as Record<string, unknown>)[k]); if (x !== undefined) o[k] = x; }
      return o;
    }
    return v;
  };
  return JSON.stringify(norm(v));
}

describe('DWF の XML と DWFx のページを部品で読む (0.10989)', () => {
  test('乱数の DWFx', async () => {
    let ents = 0, t0 = 0, t1 = 0;
    for (let i = 0; i < N; i++) {
      const buf = dwfx();
      let a = performance.now();
      const got = await read(DwfReader, buf);
      t0 += performance.now() - a; a = performance.now();
      const want = await read(RefReader, buf);
      t1 += performance.now() - a;
      if (got !== want) { fs.writeFileSync('/tmp/dwfx-bad.zip', Buffer.from(buf)); expect(got.slice(0, 4000)).toBe(want.slice(0, 4000)); expect(got).toBe(want); }
      ents += (got.match(/"cls":"Cad(Polyline|Hatch|Text)"/g) || []).length;
    }
    if (process.env.KERNELS_BENCH) console.log('DWFx', N, '個 図形', ents, '今', t0.toFixed(0), 'ms 前', t1.toFixed(0), 'ms');
    expect(ents).toBeGreaterThan(N);
  }, 600000);
  test('乱数の DWF 6 の包み', async () => {
    let pages = 0;
    for (let i = 0; i < N; i++) {
      const buf = dwf6();
      const got = await read(DwfReader, buf), want = await read(RefReader, buf);
      if (got !== want) { fs.writeFileSync('/tmp/dwf6-bad.dwf', Buffer.from(buf)); expect(got.slice(0, 4000)).toBe(want.slice(0, 4000)); expect(got).toBe(want); }
      if (!got.startsWith('{"cls":"Object","err"')) pages++;
    }
    expect(pages).toBeGreaterThan(N / 4);
  }, 600000);
  test('見本 (tests/fixtures/dwf)', async () => {
    const dir = path.resolve(__dirname, '../fixtures/dwf');
    for (const f of fs.readdirSync(dir)) {
      const u = fs.readFileSync(path.join(dir, f)), buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
      expect(await read(DwfReader, buf), f).toBe(await read(RefReader, buf));
    }
  });
});
