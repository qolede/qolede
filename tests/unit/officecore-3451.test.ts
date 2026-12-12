// 【追加 0.3451】OfficeCore の口の数え漏れを見張る試験。0.3411 で office-open.ts の OfficeCore から 1 つの XML の OpenDocument と
// odg・odm の口 (0.3381・0.3382) が消え、office-view.ts が無い関数を呼んで .fodt などが開けなくなっていた (型検査は落ちたが単体試験は通った)
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { OfficeCore } from '../../src/office-core/office-open';

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}

describe('0.3451 OfficeCore の口', () => {
  it('src で使う OfficeCore.X はすべて OfficeCore にある', () => {
    const used = new Set<string>();
    for (const f of walk('src')) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\bOfficeCore\.([A-Za-z_$][\w$]*)/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(5);
    const missing = [...used].filter((k) => !(k in OfficeCore));
    expect(missing).toEqual([]);
  });
  it('1 つの XML の OpenDocument と odg・odm の口 (0.3381・0.3382)', () => {
    for (const k of ['flatOdfToZip', 'looksFlatOdfBytes', 'odfStandInKind', 'odfStandInZip'] as const) expect(typeof OfficeCore[k]).toBe('function');
  });
});
