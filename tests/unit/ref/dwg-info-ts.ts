// 【凍結 0.11847】0.11846 の src/cad-engine/dwg-info.ts の写し (import の位置だけ直した)。本体からは使わず、直さない。読みは rust/kernels の dwg_info.rs
// =================================================================================================
// 【追加 0.1215】DWG のファイルの情報 (R2004 からの区画 AcDb:SummaryInfo・AcDb:AppInfo)。
// AutoCAD の「図面のプロパティ」(表題・件名・作成者・キーワード・コメント・最終保存者・改訂番号・カスタム) と、保存したアプリの名前・版。
// 並びは LibreDWG の summaryinfo.spec・appinfo.spec (GPLv3 以降、Copyright (C) 2019, 2020, 2023 Free Software Foundation, Inc.):
//   SummaryInfo: 文字 8 つ (T16)、編集時間・作成日時・更新日時 (日 RL・ミリ秒 RL)、カスタムの数 RS と (名前 T16・値 T16) の組
//   AppInfo (R2004): 名前 T16・数 RL・コメント T16・製品の情報 T16・版 T16
//   AppInfo (R2007 から): 版の印 RL・名前 T16・数 RL・16 バイト・版 T16・16 バイト・コメント T16・16 バイト・製品の情報 T16 (XML)
//   T16 は R2004 が 長さ RS + 図面の文字コードのバイト、R2007 からは 長さ RS + UTF-16LE の字
// 読めない所があれば、そこまでの値を返す (図面の表示には使わない)。
// =================================================================================================

import { DWG_INFO_CHARS, DWG_INFO_PROPS } from '../../../src/common/limits';

const DWG_VERSION_TEXT_MAX = 256;   // 【追加 0.5241】AppInfo の版の字として形を見る長さの上限

export interface DwgFileInfo {
  title?: string; subject?: string; author?: string; keywords?: string; comments?: string;
  lastSavedBy?: string; revision?: string; hyperlinkBase?: string;
  /** 編集時間 (日) */
  editDays?: number;
  /** 作成・更新の日時 (ユリウス日、その PC の時刻) */
  created?: number; updated?: number;
  custom?: Array<[string, string]>;
  /** 保存したアプリ (例 AutoCAD) と版 (例 24.1s) */
  app?: string; appVersion?: string;
}


// 図面の情報の区画を頭から順に読む小さな読み手 (位置 p を進める。足りなければ RangeError)
class InfoReader {
  p = 0;
  dv: DataView;
  readonly u8: Uint8Array;
  readonly ver: number;
  readonly dec: TextDecoder | null;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(u8: Uint8Array, ver: number, dec: TextDecoder | null) { this.u8 = u8; this.ver = ver; this.dec = dec; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
  need(n: number) { if (this.p + n > this.u8.length) throw new RangeError('DWG の情報の区画が途中で切れています'); }
  rs() { this.need(2); const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
  rl() { this.need(4); const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
  skip(n: number) { this.need(n); this.p += n; }
  // 長さ RS の文字 (R2004 は図面の文字コードのバイト、R2007 からは UTF-16LE)
  t16() {
    const n = this.rs();
    if (n > DWG_INFO_CHARS) throw new RangeError('DWG の情報の文字が長すぎます');
    const len = this.ver >= 21 ? n * 2 : n;
    this.need(len);
    const b = this.u8.subarray(this.p, this.p + len);
    this.p += len;
    const s = this.ver >= 21 ? new TextDecoder('utf-16le').decode(b) : (this.dec || new TextDecoder('windows-1252')).decode(b);
    return s.replace(/\0+$/, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
  }
  time() { const d = this.rl(), ms = this.rl(); return ms < 864e5 ? d + ms / 864e5 : NaN; }
}

/** AcDb:SummaryInfo を読む (R2004 から) */
export function readDwgSummaryInfo(u8: Uint8Array, ver: number, dec: TextDecoder | null, out: DwgFileInfo = {}): DwgFileInfo {
  const r = new InfoReader(u8, ver, dec);
  try {
    const keys = ['title', 'subject', 'author', 'keywords', 'comments', 'lastSavedBy', 'revision', 'hyperlinkBase'] as const;
    for (const k of keys) { const s = r.t16(); if (s) out[k] = s; }
    const edit = r.time(), cre = r.time(), upd = r.time();
    if (edit >= 0 && edit < 1e6) out.editDays = edit;
    // 日付が 0 (書かれていない) のときは出さない。ユリウス日の 2,000,000 は西暦前なので、それより後だけ
    if (cre > 2e6 && cre < 3e6) out.created = cre;
    if (upd > 2e6 && upd < 3e6) out.updated = upd;
    const n = r.rs();
    if (n > DWG_INFO_PROPS) return out;
    const custom: Array<[string, string]> = [];
    for (let i = 0; i < n; i++) { const tag = r.t16(), val = r.t16(); if (tag || val) custom.push([tag, val]); }
    if (custom.length) out.custom = custom;
  } catch { /* 読めた所まで */ }
  return out;
}

/** AcDb:AppInfo を読む (R2004 から)。製品の情報 (XML) に名前があれば app に入れる */
export function readDwgAppInfo(u8: Uint8Array, ver: number, dec: TextDecoder | null, out: DwgFileInfo = {}): DwgFileInfo {
  let version = '', product = '';
  try {
    // 先頭の版の印 (RL) が 2・3 なら新しい並び (ODA は 2、AutoCAD は 3)。字は R2004 の図面でも UTF-16 (見本の AutoCAD 2010 以降で
    // 保存した R2004 で確かめた)。古い並びは先頭が名前の長さ (RS) で、名前 AppInfoDataList は 16 字
    const head = u8.length >= 4 ? new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0, true) : 0;
    if (ver >= 21 || head === 2 || head === 3) {
      const r = new InfoReader(u8, 21, dec);
      r.rl(); r.t16();
      const n = Math.min(r.rl(), 8);
      // 並びは 版・コメント・製品の情報 (XML) の順が多いが、新しい AutoCAD (見本 2007/block_acad2027) は製品の情報が先に来る。中身で見分ける
      for (let i = 0; i < n; i++) {
        r.skip(16);
        const t = r.t16();
        if (/<ProductInformation\b/i.test(t)) product = t;
        // 【変更 0.5241】版の字は短い (「AutoCAD 2018」などの数十字) ので 256 字までだけ形を見る。この形は「1.1.1…」「1.a1.a1…」のような
        //   字で調べる手間が字数の 3 乗で増え、上限の 4,096 字 (DWG_INFO_CHARS) では 1 つで約 3 秒、8 つで 20 秒を超えて図面の読み込みが止まった
        else if (!version && t.length <= DWG_VERSION_TEXT_MAX && /^[\w®() .-]*\d+(\.\w+)+[\w() .-]*$/.test(t)) version = t;
      }
    } else {
      const r = new InfoReader(u8, ver, dec);
      r.t16(); r.rl(); r.t16();
      product = r.t16();
      version = r.t16();
    }
  } catch { /* 読めた所まで */ }
  const m = /\bname\s*=\s*"([^"]{1,80})"/i.exec(product);
  if (m) out.app = m[1].trim();
  const bv = /\bbuild_version\s*=\s*"([^"]{1,60})"/i.exec(product);
  if (!version && bv) version = bv[1];
  if (version && /^[^\x00-\x1f<>]{1,60}$/.test(version)) out.appVersion = version.trim();
  return out;
}
