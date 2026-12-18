// 【追加 0.756】STEP・IGES・BREP (occt-import-js 0.0.23。【変更 0.1127】@sunbox/occt-import-js 0.0.29)。同梱の接続部と wasm をそのまま動かし、結果を IfcGl の頂点の形にする所まで。
// 見本は npm の occt-import-js に付く試験用のファイル (node_modules/@sunbox/occt-import-js/test/testfiles)。無ければ飛ばす。画面は煙試験で見る
import fs from 'node:fs';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import vm from 'node:vm';
import { occtScriptSource } from '../../src/common/lib-patches.mjs';
import { convertOcct, OcctResult, STEP_VERTEX_BYTES } from '../../src/occt/convert';
import { IFC_VERTEX_BYTES } from '../../src/app/formats/ifc/ifc-geom';
import { isStep3dSchema, isSxfSchema, readBlobAlive, readStepHead } from '../../src/app/formats/step/step-read';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9712】部品は Brotli (gzip も広げる)

const un = (f: string) => decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/occt/' + f, 'utf8').replace(/\s+/g, ''), 'base64'));
const T = 'node_modules/@sunbox/occt-import-js/test/testfiles/';   // 【変更 0.1127】フォークの包みの見本
const has = fs.existsSync(T);
beforeEach(() => { vi.stubGlobal('process', undefined); });
afterAll(() => vi.unstubAllGlobals());

let occt: { ReadFile(f: string, b: Uint8Array, p: object): OcctResult } | null = null;
const read = async (fmt: string, file: string) => {
  if (!occt) {
    // 【変更 0.1016】Worker では runBundledScript (importScripts) で読む。Node には importScripts が無いので vm で同じ本文を動かす
    const g = globalThis as any;
    if (!g.self) g.self = g;
    vm.runInThisContext(occtScriptSource(un('occt-import-js.glue.gz.b64.txt').toString('utf8')));
    const factory = g.QdBundledResult as (o: object) => Promise<typeof occt>;
    delete g.QdBundledResult;
    occt = await factory({ wasmBinary: new Uint8Array(un('occt-import-js.wasm.br.b64.txt')), print: () => {}, printErr: () => {} });
  }
  return occt!.ReadFile(fmt, new Uint8Array(fs.readFileSync(T + file)), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio' });
};

describe('見出しと見分け', () => {
  test('STEP の見出しを読む', () => {
    const h = readStepHead("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('a'),'2;1');\nFILE_NAME('x.stp','2026-01-01',('\\X2\\30073007\\X0\\'),(''),'p','o','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;");
    expect(h).not.toBeNull();
    expect(h!.schema).toContain('AUTOMOTIVE_DESIGN');
    expect(h!.name[0]).toBe('x.stp');
    expect(h!.name[2]).toBe('〇〇');
    expect(isStep3dSchema(h!.schema)).toBe(true);
  });
  test('SXF (AP202) は 3D の STEP にしない', () => {
    expect(isSxfSchema('ASSOCIATIVE_DRAUGHTING')).toBe(true);
    expect(isStep3dSchema('ASSOCIATIVE_DRAUGHTING')).toBe(false);
    expect(isStep3dSchema('IFC4')).toBe(false);
    expect(readStepHead('abc')).toBeNull();
  });
  test('頂点の形は IFC と同じ', () => { expect(STEP_VERTEX_BYTES).toBe(IFC_VERTEX_BYTES); });
});

describe.skipIf(!has)('occt-import-js', () => {
  test('立方体 (STEP) は 12 三角形、外形 10 mm', async () => {
    const g = convertOcct(await read('step', 'cube-10x10mm/Cube 10x10.stp'));
    expect(g.tris).toBe(12);
    const p = g.parts[0];
    expect(p.box[3] - p.box[0]).toBeCloseTo(10, 3);
    expect(p.box[5] - p.box[2]).toBeCloseTo(10, 3);
    expect(g.batches.length).toBe(1);
    expect(g.batches[0].data.byteLength).toBe(g.batches[0].nV * 32);
  }, 60000);
  test('組み立て (AP203) は 18 部品と部品の木', async () => {
    const g = convertOcct(await read('step', 'cax-if/as1_pe_203.stp'));
    expect(g.parts.length).toBe(18);
    expect(g.tris).toBe(3848);
    expect(g.tree.children[0].name).toBe('AS1_PE_ASM');
    expect(g.tree.children[0].children.map(c => c.name)).toContain('ROD_ASM');
  }, 60000);
  test('IGES と BREP', async () => {
    expect(convertOcct(await read('iges', 'cube-10x10mm/Cube 10x10.igs')).tris).toBe(12);
    expect(convertOcct(await read('brep', 'cax-if-brep/as1_pe_203.brep')).parts.length).toBe(18);
  }, 60000);
  test('壊れたファイルは success が偽 (例外にしない)', async () => {
    if (!occt) await read('step', 'cube-10x10mm/Cube 10x10.stp');   // 【追加 0.4601】部品を読み込む (0.4581 までは前の試験が読み込んだ部品を使い、この試験だけを回すと null で落ちた)
    const r = occt!.ReadFile('step', new TextEncoder().encode('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=FOO();\nENDSEC;\nEND-ISO-10303-21;\n'), {});
    expect(r.success).toBe(false);
  }, 60000);
});

// 【追加 0.822】0.758 のレビュー (STEP の指摘 6 件) の直し

const head = (hdr: string) => 'ISO-10303-21;\nHEADER;\n' + hdr + 'ENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n';
describe('見出しの字句の読み', () => {
  test('文字列の中の ENDSEC; で見出しが終わらない', () => {
    const h = readStepHead(head("FILE_DESCRIPTION(('x ENDSEC; y'),'2;1');\nFILE_NAME('a.step','d',(''),(''),'','','');\nFILE_SCHEMA(('IFC4'));\n"));
    expect(h!.schema).toBe('IFC4');
    expect(h!.desc[0]).toBe('x ENDSEC; y');
    expect(h!.complete).toBe(true);
  });
  test("FILE_NAME の文字列の中の ); で文が切れない ('' の入った文字列も)", () => {
    const h = readStepHead(head("FILE_NAME('a);b''c.step','2026-01-01',('〇〇'),('組織'),'p','o','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\n"));
    expect(h!.name[0]).toBe("a);b'c.step");
    expect(h!.name[1]).toBe('2026-01-01');
    expect(h!.name[2]).toBe('〇〇');
    expect(h!.schema).toBe('AUTOMOTIVE_DESIGN');
  });
  test('注釈の中の偽の見出しを採らない', () => {
    const t = "ISO-10303-21;\n/* HEADER; FILE_SCHEMA(('AP214')); ENDSEC; */\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
    expect(readStepHead(t)!.schema).toBe('IFC4');
  });
  test('見出しが text より先に続くときは complete が偽', () => {
    const h = readStepHead("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('" + 'x'.repeat(1000));
    expect(h!.complete).toBe(false);
    expect(readStepHead("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\n")!.complete).toBe(false);
  });
  test('先頭が ISO-10303-21 でなければ null', () => { expect(readStepHead('HEADER;\nENDSEC;')).toBeNull(); });
});

describe('長い見出し・中断', () => {
  test('256 KB より後ろの FILE_SCHEMA も読む (readStepHeadOf)', async () => {
    const { readStepHeadOf } = await import('../../src/app/formats/step/step-read');
    const t = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('" + 'x'.repeat(300 * 1024) + "'),'2;1');\nFILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
    const h = await readStepHeadOf(new Blob([t]));
    expect(h!.schema).toBe('CONFIG_CONTROL_DESIGN');
    expect(h!.complete).toBe(true);
    expect(h!.tooLong).toBeUndefined();
  });
  test('上限まで読んでも見出しが終わらなければ tooLong', async () => {
    const { readStepHeadOf } = await import('../../src/app/formats/step/step-read');
    const { STEP_HEAD_MAX_BYTES } = await import('../../src/common/limits');
    const t = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('" + 'x'.repeat(STEP_HEAD_MAX_BYTES + 1024) + "'),'2;1');\nFILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));\nENDSEC;\n";
    const h = await readStepHeadOf(new Blob([t]));
    expect(h!.complete).toBe(false);
    expect(h!.tooLong).toBe(true);
  });
  test('読むのを途中でやめられる', async () => {
    let reads = 0, cancelled = false, alive = true;
    const blob = { size: 4, stream: () => new ReadableStream<Uint8Array>({
      pull(c) { reads++; alive = false; c.enqueue(new Uint8Array([1, 2])); },
      cancel() { cancelled = true; },
    }) };
    expect(await readBlobAlive(blob, () => alive)).toBeNull();
    expect(cancelled).toBe(true);
    expect(reads).toBeLessThanOrEqual(2);
  });
  test('最後まで読めば全体を返す', async () => {
    const buf = await readBlobAlive(new Blob([new Uint8Array([1, 2, 3, 4, 5])]), () => true);
    expect(Array.from(new Uint8Array(buf!))).toEqual([1, 2, 3, 4, 5]);
  });
});
