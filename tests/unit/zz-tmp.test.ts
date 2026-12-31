import { it } from 'vitest';
import { readFileSync } from 'fs';
import { DxfReader } from '../../src/cad-engine/dxf';
it('tmp', async () => {
  const Ref = await import('./ref/dxf-ts/dxf');
  const u = new Uint8Array(readFileSync('/tmp/dump'));
  const a: any = await DxfReader.parse(u.slice().buffer), b: any = await Ref.DxfReader.parse(u.slice().buffer);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) console.log(k, JSON.stringify(a[k])?.slice(0, 900), '\n', JSON.stringify(b[k])?.slice(0, 900));
});
