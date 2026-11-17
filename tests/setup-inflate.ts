// 【追加 0.876】単体試験の前に、inflate の WASM (コミットされた pack) を入れておく。TypeScript の版を消したので、
// DWF・DGN の読み取りの試験はこれが無いと展開できない。各試験が useInflateEngine(null) で外したら、次の試験の前に入れ直す。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beforeEach } from 'vitest';
import { useInflateEngine } from '../src/cad-engine/11-dwf-inflate';
import { inflateEngineFromWasm } from '../src/cad-engine/11-dwf-inflate-wasm';

const pack = fs.readFileSync(path.resolve(__dirname, '../src/vendor/packs/qd-inflate-pack.b64'), 'utf8').trim();
const engine = await inflateEngineFromWasm(gunzipSync(Buffer.from(pack, 'base64')));
useInflateEngine(engine);
beforeEach(() => useInflateEngine(engine));
