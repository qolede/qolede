// 【追加 0.9970】0.9969 までの src/app/formats/media/audio-tags.ts を試験の答えとして凍結した (読みは rust/kernels/src/audio_tags.rs に移した)。
// import の位置だけ直し (guessDecode は凍結した mime-ts)、wav-adpcm.ts の wavCodecName も写した (試験で比べるため export)。直さない。
// =================================================================================================
// 【追加 0.6072】音声ファイルの方式と、中に書かれた情報 (題名・録音の日時・作者・コメント・作ったソフト) を読む (AudioTags)。
// 「ファイルの情報」に出す。全対応形式の OSS との突き合わせ 5 回目で、music-metadata (MIT) が読む所と比べて足した (コードは写していない)。
// 0.6071 までは長さだけを出し、IC レコーダー・現場の録音機が書く録音の日時 (WAV の bext・LIST INFO) も、方式・標本化の周波数も出さなかった。
//
// ・WAV (RIFF): fmt (方式・周波数・チャンネル・ビット)、LIST INFO (INAM 題名・ICRD 日付・IART 作者・ICMT コメント・ISFT ソフト・ISBJ・IKEY)、
//   bext (EBU Tech 3285 の Broadcast Wave。Description・Originator・OriginationDate・OriginationTime)。塊はファイルの後ろ (data の後) にも
//   あるので、塊の見出しだけを順に読む (data は読まない)。
// ・MP3: ID3v2.2・2.3・2.4 の文字の枠 (TIT2・TPE1・TDRC・TYER・TDAT・COMM・TSSE、2.2 は TT2 など) と、最初の MPEG の区切りの見出し (版・層・
//   ビットレート・周波数・チャンネル)。ID3v1 (末尾 128 バイト) は ID3v2 が無いときだけ。
// ・FLAC: STREAMINFO (周波数・チャンネル・ビット・標本の数) と VORBIS_COMMENT (TITLE・ARTIST・DATE・COMMENT など)。
// 文字の符号: ID3 の 0 (ISO-8859-1 のはず) と WAV の INFO は、日本の機械が Shift_JIS で書くことが多いので推し量る (common/mime の guessDecode)。
// 画面に触らない。壊れた入力でも例外を投げず、読めた分を返す。
// =================================================================================================
import { guessDecode } from './mime-ts';
// wav-adpcm.ts の wavCodecName (0.9969 まで) をここに写した
export function wavCodecName(tag: number): string {
  const names: Record<number, string> = {
    0x01: 'PCM', 0x02: 'Microsoft ADPCM', 0x03: '浮動小数の PCM', 0x06: 'A-law', 0x07: 'μ-law', 0x11: 'IMA ADPCM', 0x22: 'TrueSpeech',
    0x31: 'GSM 6.10', 0x40: 'G.721 ADPCM', 0x42: 'G.723.1', 0x45: 'G.726 ADPCM', 0x50: 'MPEG 音声', 0x55: 'MP3', 0x64: 'G.726 ADPCM', 0x65: 'G.722 ADPCM',
    0x0161: 'WMA', 0x0162: 'WMA Pro', 0x2000: 'AC-3', 0x2001: 'DTS',
  };
  return names[tag] || '方式 0x' + tag.toString(16).toUpperCase().padStart(4, '0');
}


/** 読んだ結果。rows は [項目, 値] の並び (ファイルの情報にそのまま出す) */
export interface AudioTagInfo { codec: string; rows: [string, string][] }

/** 読む塊の大きさの上限 (INFO・bext・ID3 の文字の枠。絵 (APIC) は読まない) */
const TAG_BYTES = 1 << 20;
const WAV_CHUNKS = 256;   // WAV の塊を見る数の上限

type Read = (off: number, len: number) => Promise<Uint8Array>;
const ascii = (b: Uint8Array, o: number, n: number) => { let s = ''; for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]!); return s; };
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const be32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
/** 0 で終わる文字 (後ろの 0・空白を除く) */
const zstr = (b: Uint8Array) => { let e = b.indexOf(0); if (e < 0) e = b.length; return guessDecode(b.subarray(0, e)).replace(/[\s\u0000]+$/, '').trim(); };
const khz = (r: number) => (r / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + ' kHz';
const chName = (n: number) => n === 1 ? 'モノラル' : n === 2 ? 'ステレオ' : n + ' チャンネル';

/** 方式の行と、題名などの行をまとめる (同じ項目は 1 つめだけ) */
function finish(codec: string, tech: string[], tags: [string, string][]): AudioTagInfo {
  const rows: [string, string][] = [];
  if (tech.length) rows.push(['音声の方式', [codec, ...tech].filter(Boolean).join('・')]);
  const seen = new Set<string>();
  for (const [k, v] of tags) {
    const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
    if (!t || seen.has(k)) continue;
    seen.add(k);
    rows.push([k, t.length > 300 ? t.slice(0, 300) + '…' : t]);
  }
  return { codec, rows };
}

// ---- WAV ----
async function readWav(read: Read, size: number): Promise<AudioTagInfo | null> {
  const h = await read(0, 12);
  if (ascii(h, 0, 4) !== 'RIFF' && ascii(h, 0, 4) !== 'RF64' || ascii(h, 8, 4) !== 'WAVE') return null;
  let codec = 'WAV', dataLen = -1, byteRate = 0;
  const tech: string[] = [], tags: [string, string][] = [];
  const INFO: Record<string, string> = { INAM: '題名', ICRD: '録音・作成の日付', IART: '作者', ICMT: 'コメント', ISBJ: '件名', IKEY: 'キーワード', ISFT: '作ったソフト', IENG: '技術者', ISRC: '出どころ' };
  let p = 12, dsData = -1;
  for (let n = 0; n < WAV_CHUNKS && p + 8 <= size; n++) {
    const ch = await read(p, 8);
    if (ch.length < 8) break;
    const id = ascii(ch, 0, 4);
    let len = u32(ch, 4);
    const body = p + 8;
    if (id === 'fmt ' && len >= 16) {
      const f = await read(body, Math.min(len, 64));
      let tag = u16(f, 0);
      if (tag === 0xFFFE && f.length >= 26 && u16(f, 16) >= 22) tag = u16(f, 24);
      codec = 'WAV (' + wavCodecName(tag) + ')';
      byteRate = u32(f, 8);
      tech.push(khz(u32(f, 4)), chName(u16(f, 2)));
      if (u16(f, 14)) tech.push(u16(f, 14) + ' ビット');
    } else if (id === 'ds64' && len >= 16) {
      const b = await read(body, 16);
      if (b.length >= 16) dsData = u32(b, 8) + u32(b, 12) * 4294967296;
    } else if (id === 'data') {
      if (len === 0xFFFFFFFF && dsData >= 0) len = dsData;
      dataLen = len === 0xFFFFFFFF ? size - body : Math.min(len, size - body);
    } else if (id === 'LIST' && len >= 4 && len <= TAG_BYTES) {
      const b = await read(body, len);
      if (ascii(b, 0, 4) === 'INFO') {
        for (let q = 4; q + 8 <= b.length;) {
          const sid = ascii(b, q, 4), sl = u32(b, q + 4);
          if (INFO[sid] && q + 8 + sl <= b.length) tags.push([INFO[sid]!, zstr(b.subarray(q + 8, q + 8 + sl))]);
          q += 8 + sl + (sl & 1);
        }
      }
    } else if (id === 'bext' && len >= 338 && len <= TAG_BYTES) {
      // EBU Tech 3285: Description 256・Originator 32・OriginatorReference 32・OriginationDate 10・OriginationTime 8
      const b = await read(body, 338);
      const date = ascii(b, 320, 10).replace(/\u0000/g, '').trim(), time = ascii(b, 330, 8).replace(/\u0000/g, '').trim();
      if (date) tags.push(['録音・作成の日付', (date + ' ' + time.replace(/[-.]/g, ':')).trim()]);
      tags.push(['説明', zstr(b.subarray(0, 256))], ['録音した機械・人', zstr(b.subarray(256, 288))]);
    }
    if (len > size) break;
    p = body + len + (len & 1);
  }
  if (dataLen >= 0 && byteRate > 0 && /PCM\)$|A-law|μ-law/.test(codec)) tech.push(Math.round(byteRate * 8 / 1000).toLocaleString('ja-JP') + ' kbps');
  return finish(codec, tech, tags);
}

// ---- MP3 (ID3v2・ID3v1・MPEG の区切りの見出し) ----
const ID3_NAMES: Record<string, string> = {
  TIT2: '題名', TT2: '題名', TPE1: '作者', TP1: '作者', TALB: 'アルバム', TAL: 'アルバム', TDRC: '録音・作成の日付', TYER: '録音・作成の日付', TYE: '録音・作成の日付',
  TDRL: '公開の日付', COMM: 'コメント', COM: 'コメント', TSSE: '作ったソフト', TSS: '作ったソフト', TENC: '作ったソフト', TEN: '作ったソフト',
};
/** ID3 の文字 (先頭 1 バイトが符号の種類) */
function id3Text(b: Uint8Array): string {
  if (!b.length) return '';
  const enc = b[0]!, s = b.subarray(1);
  const dec = (u: Uint8Array) => {
    try {
      if (enc === 1) return new TextDecoder(u[0] === 0xFE && u[1] === 0xFF ? 'utf-16be' : 'utf-16le').decode(u);
      if (enc === 2) return new TextDecoder('utf-16be').decode(u);
      if (enc === 3) return new TextDecoder('utf-8').decode(u);
    } catch { /* 下へ */ }
    return guessDecode(u);
  };
  return dec(s).replace(/^\uFEFF/, '').split('\u0000').filter(Boolean).join(' / ');
}
/** 説明つきの枠 (COMM は 符号 1・言語 3・説明・0・本文、TXXX は 符号 1・説明・0・本文) を [説明, 本文] に */
function id3Described(b: Uint8Array, lang: boolean): [string, string] {
  const skip = lang ? 4 : 1;
  if (b.length < skip + 1) return ['', ''];
  const enc = b[0]!, rest = b.subarray(skip);
  const wide = enc === 1 || enc === 2;
  let e = -1;
  if (wide) { for (let i = 0; i + 1 < rest.length; i += 2) if (rest[i] === 0 && rest[i + 1] === 0) { e = i; break; } }
  else e = rest.indexOf(0);
  const desc = e < 0 ? rest : rest.subarray(0, e), body = e < 0 ? new Uint8Array(0) : rest.subarray(e + (wide ? 2 : 1));
  const text = (u: Uint8Array) => id3Text(Uint8Array.of(enc, ...u.subarray(0, 4096)));
  return [text(desc), text(body)];
}
const id3Comment = (b: Uint8Array) => id3Described(b, true)[1];
/** TXXX の説明 (小文字) → 項目 (ffmpeg などは comment・date を TXXX に書く) */
const TXXX_NAMES: Record<string, string> = { comment: 'コメント', description: 'コメント', date: '録音・作成の日付', creation_time: '録音・作成の日付' };
const syncsafe = (b: Uint8Array, o: number) => ((b[o]! & 0x7f) << 21) | ((b[o + 1]! & 0x7f) << 14) | ((b[o + 2]! & 0x7f) << 7) | (b[o + 3]! & 0x7f);
/** 非同期化を戻す (FF 00 → FF) */
function unsync(b: Uint8Array): Uint8Array {
  const o: number[] = [];
  for (let i = 0; i < b.length; i++) { o.push(b[i]!); if (b[i] === 0xFF && b[i + 1] === 0) i++; }
  return Uint8Array.from(o);
}
/** ID3v2 の枠を読む。tags に足し、タグの終わり (MPEG の区切りの始まり) を返す */
async function readId3v2(read: Read, tags: [string, string][]): Promise<number> {
  const h = await read(0, 10);
  if (ascii(h, 0, 3) !== 'ID3' || h.length < 10) return 0;
  const ver = h[3]!, flags = h[5]!, size = syncsafe(h, 6);
  const end = 10 + size + (flags & 0x10 ? 10 : 0);
  let b = await read(10, Math.min(size, TAG_BYTES));
  if (flags & 0x80 && ver < 4) b = unsync(b);   // 全体の非同期化
  let p = 0;
  if (flags & 0x40 && ver >= 3) p += ver === 4 ? syncsafe(b, 0) : u32be(b, 0) + 4;   // 拡張の見出し
  const idLen = ver === 2 ? 3 : 4, headLen = ver === 2 ? 6 : 10;
  let date = '', tdat = '';
  while (p + headLen <= b.length) {
    const id = ascii(b, p, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;   // 詰め物
    const len = ver === 2 ? (b[p + 3]! << 16 | b[p + 4]! << 8 | b[p + 5]!) : ver === 4 ? syncsafe(b, p + 4) : u32be(b, p + 4);
    const fflags = ver === 2 ? 0 : b[p + 9]!;
    let body = b.subarray(p + headLen, Math.min(b.length, p + headLen + len));
    p += headLen + len;
    if (fflags & (ver === 4 ? 0x0C : 0xC0)) continue;   // 圧縮・暗号の枠は読まない
    body = body.subarray(ver === 4 ? (fflags & 0x40 ? 1 : 0) + (fflags & 0x01 ? 4 : 0) : ver === 3 && fflags & 0x20 ? 1 : 0);
    if (ver === 4 && (fflags & 0x02 || flags & 0x80)) body = unsync(body);
    if (id === 'TDAT' || id === 'TDA') { tdat = id3Text(body); continue; }
    if (id === 'TXXX' || id === 'TXX') {
      const [d, v] = id3Described(body, false);
      const nm = TXXX_NAMES[d.toLowerCase()];
      if (nm === '録音・作成の日付') { if (!date) date = v; } else if (nm) tags.push([nm, v]);
      continue;
    }
    const name = ID3_NAMES[id];
    if (!name) continue;
    const v = id === 'COMM' || id === 'COM' ? id3Comment(body) : id3Text(body);
    if (name === '録音・作成の日付') { if (!date) date = v; continue; }
    tags.push([name, v]);
  }
  // ID3v2.3 の TYER (年) と TDAT (DDMM) は合わせて 1 つの日付に
  if (date && /^\d{4}$/.test(date) && /^\d{4}$/.test(tdat)) date += '-' + tdat.slice(2) + '-' + tdat.slice(0, 2);
  if (date) tags.push(['録音・作成の日付', date]);
  return end;
}
const u32be = be32;
const MPA_RATES = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];   // 版の番号 (2.5・-・2・1) ごと
const MPA_KBPS: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
/** MPEG 音声の区切りの見出しを探して読む (from から 64 KB の中) */
export function mpaHeader(b: Uint8Array, from: number): { ver: string; layer: number; kbps: number; rate: number; mono: boolean } | null {
  for (let i = from; i + 4 <= b.length; i++) {
    if (b[i] !== 0xFF || (b[i + 1]! & 0xE0) !== 0xE0) continue;
    const v = (b[i + 1]! >> 3) & 3, l = (b[i + 1]! >> 1) & 3, br = b[i + 2]! >> 4, sr = (b[i + 2]! >> 2) & 3;
    if (v === 1 || l === 0 || br === 0 || br === 15 || sr === 3) continue;
    const layer = 4 - l, key = (v === 3 ? '1' : '2') + '-' + (v === 3 ? layer : layer === 1 ? 1 : 2);
    return { ver: v === 3 ? 'MPEG-1' : v === 2 ? 'MPEG-2' : 'MPEG-2.5', layer, kbps: MPA_KBPS[key]![br]!, rate: MPA_RATES[v]![sr]!, mono: (b[i + 3]! >> 6) === 3 };
  }
  return null;
}
async function readMp3(read: Read, size: number): Promise<AudioTagInfo | null> {
  const tags: [string, string][] = [];
  const at = await readId3v2(read, tags);
  const head = await read(at, 65536);
  const m = mpaHeader(head, 0);
  if (!m && !tags.length) return null;
  const tech: string[] = [];
  let codec = 'MP3';
  if (m) {
    codec = m.layer === 3 ? 'MP3 (' + m.ver + ' Layer III)' : m.ver + ' Layer ' + ['', 'I', 'II', 'III'][m.layer];
    tech.push(khz(m.rate), m.mono ? 'モノラル' : 'ステレオ', m.kbps + ' kbps (最初の区切り)');
  }
  if (!tags.length && size >= 128) {   // ID3v1 (末尾 128 バイト)
    const t = await read(size - 128, 128);
    if (ascii(t, 0, 3) === 'TAG') tags.push(['題名', zstr(t.subarray(3, 33))], ['作者', zstr(t.subarray(33, 63))], ['録音・作成の日付', zstr(t.subarray(93, 97))], ['コメント', zstr(t.subarray(97, 127))]);
  }
  return finish(codec, tech, tags);
}

// ---- FLAC ----
const VORBIS_NAMES: Record<string, string> = { TITLE: '題名', ARTIST: '作者', ALBUM: 'アルバム', DATE: '録音・作成の日付', COMMENT: 'コメント', DESCRIPTION: 'コメント', ENCODER: '作ったソフト', ENCODED_BY: '作ったソフト' };
async function readFlac(read: Read): Promise<AudioTagInfo | null> {
  let p = 0;
  const h = await read(0, 10);
  if (ascii(h, 0, 3) === 'ID3') p = 10 + syncsafe(h, 6);
  if (ascii(await read(p, 4), 0, 4) !== 'fLaC') return null;
  p += 4;
  const tech: string[] = [], tags: [string, string][] = [];
  for (let n = 0; n < 64; n++) {
    const bh = await read(p, 4);
    if (bh.length < 4) break;
    const type = bh[0]! & 0x7f, len = (bh[1]! << 16) | (bh[2]! << 8) | bh[3]!;
    if (type === 0 && len >= 18) {
      const s = await read(p + 4, 18);
      const rate = (s[10]! << 12) | (s[11]! << 4) | (s[12]! >> 4), ch = ((s[12]! >> 1) & 7) + 1, bits = (((s[12]! & 1) << 4) | (s[13]! >> 4)) + 1;
      tech.push(khz(rate), chName(ch), bits + ' ビット');
    } else if (type === 4 && len <= TAG_BYTES) {
      const b = await read(p + 4, len);
      let q = 4 + u32(b, 0);
      const n2 = u32(b, q); q += 4;
      for (let k = 0; k < n2 && q + 4 <= b.length; k++) {
        const l = u32(b, q); q += 4;
        const s = new TextDecoder('utf-8').decode(b.subarray(q, q + l)); q += l;
        const e = s.indexOf('=');
        const name = e > 0 ? VORBIS_NAMES[s.slice(0, e).toUpperCase()] : undefined;
        if (name) tags.push([name, s.slice(e + 1)]);
      }
    }
    p += 4 + len;
    if (bh[0]! & 0x80) break;   // 最後の塊
  }
  return finish('FLAC', tech, tags);
}

export const AudioTags = {
  /** 音声のファイルを読む。分からない形・読めなければ null */
  async read(file: Blob, name: string): Promise<AudioTagInfo | null> {
    const size = file.size;
    const read: Read = async (off, len) => off >= size || len <= 0 ? new Uint8Array(0) : new Uint8Array(await file.slice(off, Math.min(size, off + len)).arrayBuffer());
    const ext = (/\.([^.]+)$/.exec(name)?.[1] || '').toLowerCase();
    try {
      const h = await read(0, 12);
      if (['RIFF', 'RF64'].includes(ascii(h, 0, 4)) && ascii(h, 8, 4) === 'WAVE') return await readWav(read, size);
      if (ascii(h, 0, 4) === 'fLaC' || ext === 'flac') return await readFlac(read);
      if (ext === 'mp3' || ascii(h, 0, 3) === 'ID3' || (h[0] === 0xFF && (h[1]! & 0xE0) === 0xE0)) return await readMp3(read, size);
    } catch { /* 読めた分も無ければ出さない */ }
    return null;
  },
};
