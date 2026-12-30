// 【追加 仮】計算の部品 (rust/kernels) の export の名前と、src/common/kernels.ts の KernelsExports の名前が同じか。
// Rust の関数は呼ぶ側と名前だけで結ばれていて型の検査が効かないので、足し忘れ・消し忘れ・打ち違いをここで見つける。
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { base64ToBytes } from '../../src/common/wasm/base64';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');

test('KernelsExports は wasm の export と同じ名前を持つ', () => {
  const code = read('src/common/wasm/kernels.ts').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');   // 注釈を除いて読む
  const body = code.split('export interface KernelsExports {')[1].split(/^}/m)[0];
  let flat = body;   // 引数や戻り値の型の中の名前 ((…)・{…}) を内側から消す
  for (let prev = ''; prev !== flat;) { prev = flat; flat = flat.replace(/\([^()]*\)|\{[^{}]*\}/g, '\0'); }
  const declared = [...flat.matchAll(/(?:^|;)\s*([A-Za-z_]\w*)\s*[\0:]/gm)].map((m) => m[1]);
  const bytes = base64ToBytes(read('src/vendor/kernels/kernels.wasm.b64.txt').replace(/\s+/g, '')) as Uint8Array<ArrayBuffer>;
  const exported = WebAssembly.Module.exports(new WebAssembly.Module(bytes)).map((e) => e.name)
    .filter((n) => !n.startsWith('__'));   // __data_end・__heap_base はリンカーが置く
  expect(declared.filter((n) => !exported.includes(n)), 'wasm に無い名前').toEqual([]);
  expect(exported.filter((n) => !declared.includes(n)), 'KernelsExports に無い名前').toEqual([]);
});
