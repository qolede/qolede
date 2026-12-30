import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadColor } from '../../src/cad-engine/common/model';

const dxf = (extra: (string | number)[]) => ['0', 'SECTION', '2', 'ENTITIES', '0', 'LEADER', '8', '0', '71', '0', '72', '0', ...extra, '76', '2',
  '10', '0', '20', '0', '10', '10', '20', '5', '0', 'ENDSEC', '0', 'EOF'].map(String).join('\n');

describe('LEADER の 77 (DIMCLRD が BYBLOCK のときの色)', () => {
  it('77 の色で描く', async () => {
    const doc: any = await DxfReader.parse(new TextEncoder().encode(dxf([77, 3])).buffer, 'a.dxf');
    expect(doc.entities()[0].properties().color).toMatchObject(CadColor.byIndex(3));
  });
});
