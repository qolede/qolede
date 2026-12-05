// =================================================================================================
// 【追加 0.756】STEP (ISO 10303-21)・IGES・BREP の読み取りの本体側 (形にするのは Worker の occt-import-js。src/occt/worker.ts)。
//   ・同梱の wasm (gzip + base64) は、初めて開いたときに展開して持っておく。Worker には毎回写しを渡す。
//   ・見出し (HEADER の FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA) は自前で読む (概要の欄と、SXF の P21 との見分け)。
//   ・SXF の P21 も同じ ISO 10303-21 の書式なので、FILE_SCHEMA で見分ける: SXF は ASSOCIATIVE_DRAUGHTING (AP202)。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================
import wasmGz from '../../../vendor/occt/occt-import-js.wasm.gz.b64.txt?raw';
import StepWorker from '../../../occt/worker.ts?worker&inline';
import { devLog } from '../../../common/ignore';
import { STEP_HEAD_BYTES, STEP_HEAD_MAX_BYTES } from '../../../common/limits';
import type { StepGeom } from '../../../occt/convert';
import { parseIfcArgs, ifcValueText } from '../ifc/ifc-read';

export type StepFormat = 'step' | 'iges' | 'brep';
export const STEP_EXTS: Record<string, StepFormat> = { stp: 'step', step: 'step', igs: 'iges', iges: 'iges', brep: 'brep', brp: 'brep' };
export const STEP_FORMAT_NAME: Record<StepFormat, string> = { step: 'STEP', iges: 'IGES', brep: 'BREP' };

/** complete: 見出しの終わり (ENDSEC;) まで読めたか (【追加 0.769】)。tooLong: 上限まで読んでも見出しが終わらなかった (【追加 0.822】) */
export interface StepHead { schema: string; name: string[]; desc: string[]; complete?: boolean; tooLong?: boolean }

/**
 * 【追加 0.769】ISO 10303-21 の文を、文字列 ('…' の '' を含む) と注釈 (/* … *\/) を見分けて ; で区切る。注釈は文から除く。
 * 0.766 までは見出しを正規表現で切り出し、説明の文字列の中の ENDSEC; や、FILE_NAME の文字列の中の ); で見出しが切れ、
 * 注釈の中の偽の HEADER を本物として読んだ (0.758 のレビューの STEP 見出し文字列内 ENDSEC・ファイル名内区切り・コメント内見出し)
 */
export function p21Statements(t: string, from: number, max: number): { stmts: string[]; end: number } {
  const stmts: string[] = [];
  let cur = '', i = from;
  while (i < t.length && stmts.length < max) {
    const c = t[i];
    if (c === "'") {
      const st = i;
      for (i++; i < t.length; i++) { if (t[i] === "'") { if (t[i + 1] === "'") i++; else break; } }
      cur += t.slice(st, i + 1); i++; continue;
    }
    if (c === '/' && t[i + 1] === '*') { const e = t.indexOf('*/', i + 2); if (e < 0) { i = t.length; break; } cur += ' '; i = e + 2; continue; }
    if (c === ';') { stmts.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  return { stmts, end: i };
}

/** 先頭の文字から HEADER を読む。ISO 10303-21 でなければ null */
export function readStepHead(text: string): StepHead | null {
  const t = text.replace(/^﻿/, '');
  if (!/^\s*ISO-10303-21\s*;/.test(t)) return null;
  const head: StepHead = { schema: '', name: [], desc: [], complete: false };
  // 文で見る: ISO-10303-21; の次が HEADER; (決まりの位置)。その後 ENDSEC; までの文が見出しの項目
  const { stmts } = p21Statements(t, t.indexOf(';') + 1, 64);
  if (!/^HEADER$/i.test(stmts[0] || '')) return head;
  for (const s of stmts.slice(1)) {
    if (/^ENDSEC$/i.test(s)) { head.complete = true; break; }
    const m = /^(FILE_DESCRIPTION|FILE_NAME|FILE_SCHEMA)\s*\(([\s\S]*)\)$/i.exec(s);
    if (!m) continue;
    let args: unknown[];
    try { args = parseIfcArgs(m[2]); } catch (e) { continue; }
    const flat = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(flat) : [ifcValueText(v)];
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
    const head = readStepHead(new TextDecoder('utf-8').decode(u8));
    // 【追加 0.769】見出しが長く、先頭の範囲で ENDSEC; まで届かなければ、上限まで広げて読み直す。0.766 までは 256 KiB で切り、
    // 長い説明を持つ .p21 の FILE_SCHEMA を読めず CAD の図面と見て開いた (0.758 のレビューの STEP 見出し読込上限)
    if (head && !head.complete && file.size > STEP_HEAD_BYTES) {
      const more = new Uint8Array(await file.slice(0, Math.min(file.size, STEP_HEAD_MAX_BYTES)).arrayBuffer());
      const h2 = readStepHead(new TextDecoder('utf-8').decode(more));
      // 【追加 0.822】上限まで読んでも見出しが終わらなければ、黙って CAD の図面に回さず、呼ぶ側が知らせられるようにする
      if (h2 && !h2.complete && file.size > STEP_HEAD_MAX_BYTES) h2.tooLong = true;
      return h2;
    }
    return head;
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

/**
 * 【追加 0.822】ファイル全体を片ずつ読む。alive が偽になったら読むのをやめて null を返す。Blob.arrayBuffer() は途中で止められず、
 * 0.821 までは大きなファイルの読み込み中に別のファイルへ移っても、最後まで読んでから捨てた (0.758 のレビューの STEP 中断後読込継続)
 */
export async function readBlobAlive(file: { size: number; stream(): ReadableStream<Uint8Array> }, alive: () => boolean): Promise<ArrayBuffer | null> {
  const reader = file.stream().getReader();
  let out = new Uint8Array(file.size), n = 0;
  for (;;) {
    if (!alive()) { await reader.cancel(); return null; }
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > out.length) { const x = new Uint8Array(Math.max(out.length * 2, n + value.length)); x.set(out.subarray(0, n)); out = x; }
    out.set(value, n);
    n += value.length;
  }
  return n === out.length ? out.buffer as ArrayBuffer : out.slice(0, n).buffer as ArrayBuffer;
}

/** 形を読む。alive が偽になったら Worker を止めて null を返す。読めなかったら StepReadError */
export async function readStepGeometry(file: Blob, format: StepFormat, alive: () => boolean): Promise<StepGeom | null> {
  // 【追加 0.769】読み始める前にも、表示が替わっていないか見る (替わっていれば、ファイル全体を読まない)。部品の展開は次の表示でも使うので待つ
  // (0.758 のレビューの STEP 中断後読込継続)
  if (!alive()) return null;
  const bin = await wasmBytes();
  if (!alive()) return null;
  const buf = await readBlobAlive(file, alive);
  if (!buf || !alive()) return null;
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
