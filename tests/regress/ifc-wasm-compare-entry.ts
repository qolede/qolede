// 【追加 0.9441】ifc-wasm-compare.mjs が Chrome の中で動かす所 (rolldown でまとめる)。
// IFC の流し読みと引数の読みを、部品 (rust/kernels の ifc.rs、IfcBytesScanner・parseIfcArgs) と 0.8521 までの TypeScript
// (tests/unit/ref/ifc-read-ts.ts に凍結) で比べる。文字に直すのは Chrome の TextDecoder (Node と違う所があっても、本番と同じもので比べる)。
import { provideKernels } from '../../src/common/wasm/kernels';
import { base64ToBytes } from '../../src/common/wasm/base64';
import { IfcBytesScanner, IfcModel, type IfcScan, parseIfcArgs } from '../../src/app/formats/ifc/ifc-read';
import * as Ref from '../unit/ref/ifc-read-ts';
import { ifcFuzz } from '../unit/ref/ifc-fuzz';

const plain = (s: IfcScan | Ref.IfcScanner) => JSON.stringify({
  ents: [...s.ents].map(([id, e]) => [id, e.type, e.raw]), counts: [...s.counts], shapes: [...s.shapes], head: { schema: s.head.schema, desc: s.head.desc.map(disp), name: s.head.name.map(disp) }, total: s.total, over: s.over,
});
// 【修正】0.11973 から見出しは画面に出す字 (入れ子の並びは「, 」でつなぐ) で返る。前の TypeScript の値も同じ字にしてから比べる
const disp = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(disp).join(', ');
  if (typeof v === 'boolean') return v ? 'はい' : 'いいえ';
  if (typeof v === 'number') return String(Number(v.toPrecision(12)));
  const o = v as { ref?: number; e?: string; v?: unknown };
  if (o.ref !== undefined) return '#' + o.ref;
  return o.e !== undefined ? o.e : disp(o.v);
};
const argsText = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'number' && !Number.isFinite(x) ? 'num:' + String(x) : x);
function viaTs(parts: Uint8Array[], enc: string) {
  const dec = new TextDecoder(enc);
  const s = new Ref.IfcScanner();
  for (const p of parts) s.feed(dec.decode(p, { stream: true }));
  s.feed(dec.decode());
  return s;
}
// readIfc と同じ渡し方 (UTF-8 はバイトのまま、ほかは文字にしてから UTF-8)
function viaWasm(parts: Uint8Array[], enc: string) {
  const direct = enc === 'utf-8', dec = new TextDecoder(enc), u8 = new TextEncoder();
  const b = new IfcBytesScanner(direct);
  for (const p of parts) b.feed(direct ? p : u8.encode(dec.decode(p, { stream: true })));
  if (!direct) b.feed(u8.encode(dec.decode()));
  return b.finish();
}
declare global { interface Window { provide(b64: string): void; cmp(enc: string, seed: number, n: number): { ok: number; again: number; rels: number; ng: string[] }; bench(walls: number): Record<string, number> } }
window.provide = b64 => provideKernels(base64ToBytes(b64) as Uint8Array<ArrayBuffer>);
window.cmp = (enc, seed, n) => {
  const F = ifcFuzz(seed);
  const r = { ok: 0, again: 0, rels: 0, ng: [] as string[] };
  for (let k = 0; k < n; k++) {
    const t = F.text();
    const parts = F.pieces(F.bytesOf(t, enc));
    const want = viaTs(parts, enc), got = viaWasm(parts, enc);
    if (plain(got) !== plain(want)) { r.ng.push(JSON.stringify(t).slice(0, 400)); continue; }
    let bad = false;
    for (const [, e] of got.ents) if (e.args) { r.rels++; if (argsText(e.args) !== argsText(Ref.parseIfcArgs(e.raw))) { bad = true; r.ng.push('関係の行の引数 ' + JSON.stringify(e.raw).slice(0, 300)); break; } }
    const a = F.args();   // 選んだときの引数の読み (parseIfcArgs)
    if (!bad && argsText(parseIfcArgs(a)) !== argsText(Ref.parseIfcArgs(a))) { bad = true; r.ng.push('引数 ' + JSON.stringify(a).slice(0, 300)); }
    if (!bad) r.ok++;
  }
  return r;
};
// 大きな IFC (壁 walls 本。1 本に点 30・面・形状・属性 2・属性の集まり・関係 2) を読む速さ。前の道は TextDecoder で文字に直す所から
function synth(walls: number) {
  const L: string[] = ["ISO-10303-21;HEADER;FILE_DESCRIPTION(('ViewDefinition'),'2;1');FILE_NAME('a.ifc','2026',(''),(''),'','','');FILE_SCHEMA(('IFC4'));ENDSEC;DATA;",
    "#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'P',$,$,$,$,$,#2);", '#2=IFCUNITASSIGNMENT((#3));', '#3=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
    "#10=IFCSITE('1YvctVUKr0kugbFTf53O9L',$,'S',$,$,$,$,$,.ELEMENT.,(35,40,12,0),(139,45,30,0),0.,$,$);", "#11=IFCRELAGGREGATES('2YvctVUKr0kugbFTf53O9L',$,$,$,#1,(#10));"];
  let id = 100;
  const g = (x: number) => x.toString(36).padStart(22, '0');
  for (let w = 0; w < walls; w++) {
    const wall = id++;
    for (let p = 0; p < 30; p++) L.push(`#${id++}=IFCCARTESIANPOINT((${(w * 1.37).toFixed(3)},${(p * 2.5).toFixed(3)},0.));`);
    L.push(`#${id++}=IFCPOLYLOOP((#${id - 2},#${id - 3},#${id - 4}));`);
    L.push(`#${id++}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${id - 2}));`);
    L.push(`#${wall}=IFCWALL('${g(w + 1e6)}',#1,'Wall ${w}','\\X2\\58C1\\X0\\',$,#3,#${id - 1},'T${w}',.NOTDEFINED.);`);
    const pv = id++; L.push(`#${pv}=IFCPROPERTYSINGLEVALUE('LoadBearing',$,IFCBOOLEAN(.T.),$);`);
    const pv2 = id++; L.push(`#${pv2}=IFCPROPERTYSINGLEVALUE('Width',$,IFCLENGTHMEASURE(${w % 300}.5),$);`);
    const ps = id++; L.push(`#${ps}=IFCPROPERTYSET('${g(w + 2e6)}',$,'Pset_WallCommon',$,(#${pv},#${pv2}));`);
    L.push(`#${id++}=IFCRELDEFINESBYPROPERTIES('${g(w + 3e6)}',$,$,$,(#${wall}),#${ps});`);
    L.push(`#${id++}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${g(w + 4e6)}',$,$,$,(#${wall}),#10);`);
  }
  L.push('ENDSEC;END-ISO-10303-21;');
  return new TextEncoder().encode(L.join('\n'));
}
window.bench = walls => {
  const bytes = synth(walls), step = 1 << 16;
  const out: Record<string, number> = { mb: bytes.length / 1e6 };
  for (let r = 0; r < 3; r++) {
    let t = performance.now();
    const dec = new TextDecoder();
    const s = new Ref.IfcScanner();
    for (let i = 0; i < bytes.length; i += step) s.feed(dec.decode(bytes.subarray(i, i + step), { stream: true }));
    const ts1 = performance.now() - t; t = performance.now();
    const m1 = new IfcModel(s);
    const ts2 = performance.now() - t; t = performance.now();
    const b = new IfcBytesScanner(true);
    for (let i = 0; i < bytes.length; i += step) b.feed(bytes.subarray(i, i + step));
    const sc = b.finish();
    const k1 = performance.now() - t; t = performance.now();
    const m2 = new IfcModel(sc);
    const k2 = performance.now() - t;
    if (m1.ents.size !== m2.ents.size || m1.kidsOf.size !== m2.kidsOf.size) throw new Error('模型が違う');
    // 3 回の中でいちばん速いもの
    for (const [k, v] of Object.entries({ tsScan: ts1, tsModel: ts2, kScan: k1, kModel: k2 })) out[k] = Math.min(out[k] ?? Infinity, v);
  }
  return out;
};
