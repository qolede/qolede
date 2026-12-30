// 52 回目のコード全体レビュー 0.3781 (速さ 3/10: 成果品を開く・PDF) の試験
import { describe, it, expect, vi } from 'vitest';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';
import { readPdfFacts, scanPdfFacts } from '../../src/app/formats/pdf/pdf-facts-scan';
import { PDF_FACTS_SCAN_BYTES } from '../../src/common/limits';
import { kernelsModule } from '../../src/common/wasm/kernels';   // 【追加 0.9461】

const pdf = (body: string) => new Blob([new TextEncoder().encode('%PDF-1.7\n' + body + '\n%%EOF')]);
const SAMPLE = '1 0 obj <</Type/Catalog/Outlines 2 0 R/OpenAction 3 0 R>> endobj\n<pdfaid:part>2</pdfaid:part><pdfaid:conformance>b</pdfaid:conformance>\n'
  + '/Type /Font /FontFile2 5 0 R /S /#55RI /S /JavaScript /JS (x) /EmbeddedFiles /Type /ObjStm /Encrypt 9 0 R';

describe('R1 PDF の事実を Worker で調べる (pdf-facts-scan・pdf-facts-worker)', () => {
  it('readPdfFacts は 0.3771 の inspect と同じ (scan に全体を渡す)', async () => {
    const b = pdf(SAMPLE);
    const r = await readPdfFacts(b);
    expect(r).toEqual(scanPdfFacts(new TextDecoder('latin1').decode(new Uint8Array(await b.arrayBuffer())), true));
    expect(r!.pdfa).toBe('PDF/A-2B');
    expect(r!.external).toEqual(['URI', 'JavaScript']);
    expect(await readPdfFacts(new Blob(['PK\x03\x04']))).toBeNull();
  });
  it('大きなファイルは先頭と末尾を半分ずつ (whole = false)', async () => {
    const half = Math.floor(PDF_FACTS_SCAN_BYTES / 2);
    const big = new Uint8Array(PDF_FACTS_SCAN_BYTES + 10);
    big.set(new TextEncoder().encode('%PDF-1.4\n'));
    big.set(new TextEncoder().encode('/Encrypt 3 0 R'), big.length - 100);
    big.set(new TextEncoder().encode('/S /Launch'), half + 2);   // 読まない真ん中
    const r = await readPdfFacts(new Blob([big]));
    expect(r!.whole).toBe(false);
    expect(r!.encrypted).toBe(true);
    expect(r!.external).toEqual([]);
  });
  it('Worker の中身: 受け取った Blob を調べて id と返す。読めなければ ok: false', async () => {
    const posted: unknown[] = [];
    const g = globalThis as unknown as { self?: { onmessage?: (e: MessageEvent) => Promise<void>; postMessage?: (m: unknown) => void } };
    const hadSelf = 'self' in g, oldSelf = g.self;
    g.self = { postMessage: (m: unknown) => { posted.push(m); } };
    try {
      vi.resetModules();
      await import('../../src/app/formats/pdf/pdf-facts-worker');
      await g.self!.onmessage!({ data: { id: 7, file: pdf(SAMPLE), kernels: kernelsModule() } } as MessageEvent);   // 【変更 0.9461】計算の部品も渡す (本体の PdfFactsRunner と同じ)
      const bad = { size: 10, arrayBuffer: () => Promise.reject(new Error('NotReadable')), slice() { return this; } };
      await g.self!.onmessage!({ data: { id: 8, file: bad } } as unknown as MessageEvent);
    } finally { if (hadSelf) g.self = oldSelf; else delete g.self; }
    expect(posted[0]).toEqual({ id: 7, ok: true, facts: await readPdfFacts(pdf(SAMPLE)) });
    expect(posted[1]).toEqual({ id: 8, ok: false, message: 'NotReadable' });
  });
  it('Worker が無いときは本体で読み、同じファイルを同時に調べても 1 回にまとめる', async () => {
    const b = pdf(SAMPLE);
    const spy = vi.spyOn(b, 'arrayBuffer');
    const [x, y] = await Promise.all([PdfFacts.inspect(b), PdfFacts.inspect(b)]);
    expect(x).toEqual(y);
    expect(x!.version).toBe('1.7');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await PdfFacts.inspect(b)).toBe(x);   // 覚えた値
  });
});
