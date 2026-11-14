// =================================================================================================
// 【追加 0.756】STEP (ISO 10303-21)・IGES・BREP の読み取りの本体側 (形にするのは Worker の occt-import-js。src/occt/worker.ts)。
//   ・同梱の wasm (gzip + base64) は、初めて開いたときに展開して持っておく。Worker には毎回写しを渡す。
//   ・見出し (HEADER の FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA) は自前で読む (概要の欄と、SXF の P21 との見分け)。
//   ・SXF の P21 も同じ ISO 10303-21 の書式なので、FILE_SCHEMA で見分ける: SXF は ASSOCIATIVE_DRAUGHTING (AP202)。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================
import wasmGz from '../vendor/occt/occt-import-js.wasm.gz.b64.txt?raw';
import StepWorker from '../occt/worker.ts?worker&inline';
import { devLog } from '../common/ignore';
import { STEP_HEAD_BYTES } from '../common/limits';
import type { StepGeom } from '../occt/convert';
import { parseIfcArgs, valueText } from './35-ifc-read';

export type StepFormat = 'step' | 'iges' | 'brep';
export const STEP_EXTS: Record<string, StepFormat> = { stp: 'step', step: 'step', igs: 'iges', iges: 'iges', brep: 'brep', brp: 'brep' };
export const STEP_FORMAT_NAME: Record<StepFormat, string> = { step: 'STEP', iges: 'IGES', brep: 'BREP' };

export interface StepHead { schema: string; name: string[]; desc: string[] }

/** 先頭の文字から HEADER を読む。ISO 10303-21 でなければ null */
export function readStepHead(text: string): StepHead | null {
  const t = text.replace(/^﻿/, '');
  if (!/^\s*ISO-10303-21\s*;/.test(t)) return null;
  const h = /HEADER\s*;([\s\S]*?)ENDSEC\s*;/i.exec(t);
  const head: StepHead = { schema: '', name: [], desc: [] };
  if (!h) return head;
  const re = /\b(FILE_DESCRIPTION|FILE_NAME|FILE_SCHEMA)\s*\(([\s\S]*?)\)\s*;/gi;
  for (let m; (m = re.exec(h[1]));) {
    let args: unknown[];
    try { args = parseIfcArgs(m[2]); } catch (e) { continue; }
    const flat = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(flat) : [valueText(v)];
    const k = m[1].toUpperCase();
    if (k === 'FILE_SCHEMA') head.schema = flat(args[0]).filter(Boolean).join(', ');
    else if (k === 'FILE_NAME') head.name = args.map(a => flat(a).filter(Boolean).join(', '));
    else head.desc = args.map(a => flat(a).filter(Boolean).join(', '));
  }
  return head;
}
/** SXF (P21) の図面か */
export const isSxfSchema = (schema: string) => /ASSOCIATIVE_DRAUGHTING/i.test(schema);
/** IFC か (拡張子が違っても中身で) */
export const isIfcSchema = (schema: string) => /^\s*IFC/i.test(schema);
/** 3D の形を持つ STEP の応用 (AP203・AP214・AP242 など) か。.p21 で来たものを 3D に回すのに使う */
export const isStep3dSchema = (schema: string) =>
  !isSxfSchema(schema) && /CONFIG_CONTROL_DESIGN|AUTOMOTIVE_DESIGN|AP203|AP214|AP242|MANAGED_MODEL_BASED_3D_ENGINEERING|AP209|STRUCTURAL_ANALYSIS_DESIGN|SHIP_STRUCTURES|PLANT_SPATIAL/i.test(schema);

/** ファイルの先頭から見出しを読む。読めなければ null (例外にしない) */
export async function readStepHeadOf(file: Blob): Promise<StepHead | null> {
  try {
    const u8 = new Uint8Array(await file.slice(0, STEP_HEAD_BYTES).arrayBuffer());
    return readStepHead(new TextDecoder('utf-8').decode(u8));
  } catch (e) {
    devLog('STEP の見出し', e);
    return null;
  }
}

let wasmPromise: Promise<Uint8Array> | null = null;
function wasmBytes() {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const gz = Uint8Array.from(atob(wasmGz.replace(/\s+/g, '')), c => c.charCodeAt(0));
      return new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    })();
    wasmPromise.catch(() => { wasmPromise = null; });
  }
  return wasmPromise;
}

export class StepReadError extends Error {}

/** 形を読む。alive が偽になったら Worker を止めて null を返す。読めなかったら StepReadError */
export async function readStepGeometry(file: Blob, format: StepFormat, alive: () => boolean): Promise<StepGeom | null> {
  const [bin, buf] = await Promise.all([wasmBytes(), file.arrayBuffer()]);
  if (!alive()) return null;
  const wasm = bin.slice().buffer;
  const w: Worker = new StepWorker();
  return await new Promise<StepGeom | null>((resolve, reject) => {
    const timer = setInterval(() => { if (!alive()) { clearInterval(timer); w.terminate(); resolve(null); } }, 200);
    const end = () => { clearInterval(timer); w.terminate(); };
    w.onmessage = (e: MessageEvent) => {
      end();
      const d = e.data as { ok: boolean; geom?: StepGeom; error?: string };
      if (d.ok && d.geom) resolve(d.geom);
      else reject(new StepReadError(d.error || ''));
    };
    w.onerror = (e: ErrorEvent) => { end(); e.preventDefault(); reject(new StepReadError(e.message || 'Worker の失敗')); };
    w.postMessage({ wasm, buffer: buf, format }, [wasm, buf]);
  });
}
