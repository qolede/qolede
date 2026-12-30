// 【追加 0.634】R14・R2000 の DWG の LAYOUT を、読み飛ばしなしで読む。
// AC1015 の小さな実物を試験のために作るのは難しいので、外の見本 (samples/data file sample) があるときだけ確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader } from '../../src/cad-engine/dwg/reader';
import { ParseWarn } from '../../src/cad-engine/common/model';

const DIR = path.resolve(__dirname, '../../../samples/data file sample');
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(n => /_(R14|2000)\.dwg$/i.test(n)) : [];
describe.skipIf(!files.length)('外の見本 (R14・R2000 の DWG)', () => {
  for (const f of files) {
    test(f + ' は読み飛ばしなし', async () => {
      const u = fs.readFileSync(path.join(DIR, f));
      ParseWarn.reset();
      const doc: any = await DwgReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer, f);
      expect(ParseWarn.samples).toEqual([]);
      expect(doc.entities().length + doc.paperLayouts().flatMap((l: any) => l.entities()).length).toBe(1);
    });
  }
});
