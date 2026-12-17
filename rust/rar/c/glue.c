/*
 * 【追加 0.4842】RAR 書庫 (RAR 1.5〜4.x・RAR 5.0) の目次と取り出し。libarchive (BSD-2-Clause) の RAR・RAR5 の読み取りだけを使う。
 * 受け渡しは rust/sevenz (7z) と同じ形 (src/common/rar.ts):
 *   alloc(n) で書庫の置き場を取り、JS が書き込んで open(n) を呼ぶ。書庫は close() まで持つ。
 *   open は目次を JSON (out_ptr・out_len) で返す: [[名前の 16 進, 名前が UTF-8 か, 大きさ, フォルダか, 暗号化か, 更新日時 (ミリ秒 or -1)], ...]
 *     名前は UTF-8 に直せたものは UTF-8、直せないもの (古い RAR の Shift_JIS など) は書かれたままのバイト列 (JS が文字コードを決める)。
 *   extract_all(each_limit, total_limit) は中身を順に取り出し、つないだバイト列を out_ptr・out_len に、
 *   区切り (目次の番号, 位置, 長さ, 理由の番号) を u32 の並びで idx_ptr・idx_len に置く。理由: 0 = 取れた、1 = 壊れている・未対応、
 *   2 = 1 件の上限を超えた、3 = 合計の上限を超えた。ソリッド書庫も前から順に 1 度だけ展開する (libarchive は順に読む)。
 *   失敗したときは err_ptr・err_len に理由の英文が入る。open の戻り: 0 = 読めた、1 = 壊れている・RAR でない、2 = 暗号化した目次 (合言葉が要る)。
 * RAR は「UnRAR の使用許諾」の unrar を使わない (libarchive の RAR の読み取りは独自の実装で、BSD-2-Clause)。
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <locale.h>
#include "archive.h"
#include "archive_entry.h"

#define EXPORT(name) __attribute__((export_name(#name)))

static unsigned char *DATA = NULL;   /* 書庫 (JS が alloc の置き場に書いたもの) */
static size_t DATA_LEN = 0;
static unsigned char *OUT = NULL;   /* 結果のバイト列 (目次の JSON か、取り出した中身をつないだもの) */
static size_t OUT_LEN = 0, OUT_CAP = 0;
static uint32_t *IDX = NULL;   /* 取り出しの区切り (u32 × 4 ずつ) */
static size_t IDX_LEN = 0, IDX_CAP = 0;
static char ERR[300];   /* 失敗の理由 (英文、300 バイトまで) */
static size_t ERR_LEN = 0;

static void set_err(const char *m) {   /* 失敗の理由を ERR に置く */
  if (!m) m = "unknown error";
  size_t n = strlen(m);
  if (n > sizeof(ERR) - 1) n = sizeof(ERR) - 1;
  memcpy(ERR, m, n);
  ERR_LEN = n;
}
static int out_reserve(size_t more) {   /* 結果の置き場を more バイト広げる (倍々に。取れなければ 0) */
  if (OUT_LEN + more <= OUT_CAP) return 1;
  size_t cap = OUT_CAP ? OUT_CAP : 65536;
  while (cap < OUT_LEN + more) { if (cap > SIZE_MAX / 2) return 0; cap *= 2; }
  unsigned char *p = realloc(OUT, cap);
  if (!p) return 0;
  OUT = p; OUT_CAP = cap;
  return 1;
}
static int out_put(const void *b, size_t n) {   /* 結果に n バイト足す */
  if (!out_reserve(n)) return 0;
  memcpy(OUT + OUT_LEN, b, n);
  OUT_LEN += n;
  return 1;
}
static int out_str(const char *s) { return out_put(s, strlen(s)); }
static int idx_push(uint32_t a, uint32_t b, uint32_t c, uint32_t d) {   /* 区切りを 1 組 (目次の番号・位置・長さ・理由) 足す */
  if (IDX_LEN + 4 > IDX_CAP) {
    size_t cap = IDX_CAP ? IDX_CAP * 2 : 1024;
    uint32_t *p = realloc(IDX, cap * sizeof(uint32_t));
    if (!p) return 0;
    IDX = p; IDX_CAP = cap;
  }
  IDX[IDX_LEN++] = a; IDX[IDX_LEN++] = b; IDX[IDX_LEN++] = c; IDX[IDX_LEN++] = d;
  return 1;
}
static void out_reset(void) { OUT_LEN = 0; IDX_LEN = 0; }   /* 結果と区切りを空にする (置き場は残す) */

EXPORT(alloc) unsigned char *qd_alloc(size_t n) {   /* n バイトの置き場を返す (前の書庫は放す) */
  free(DATA); DATA = NULL; DATA_LEN = 0;
  DATA = malloc(n ? n : 1);
  if (!DATA) return NULL;
  DATA_LEN = n;
  return DATA;
}
EXPORT(close) void qd_close(void) {   /* 書庫と結果を放す */
  free(DATA); DATA = NULL; DATA_LEN = 0;
  free(OUT); OUT = NULL; OUT_LEN = OUT_CAP = 0;
  free(IDX); IDX = NULL; IDX_LEN = IDX_CAP = 0;
}
EXPORT(out_ptr) unsigned char *qd_out_ptr(void) { return OUT; }   /* 結果のバイト列の位置 */
EXPORT(out_len) size_t qd_out_len(void) { return OUT_LEN; }   /* 結果のバイト数 */
EXPORT(idx_ptr) uint32_t *qd_idx_ptr(void) { return IDX; }   /* 区切りの位置 */
EXPORT(idx_len) size_t qd_idx_len(void) { return IDX_LEN; }   /* 区切りの u32 の数 */
EXPORT(err_ptr) char *qd_err_ptr(void) { return ERR; }   /* 失敗の理由の位置 */
EXPORT(err_len) size_t qd_err_len(void) { return ERR_LEN; }   /* 失敗の理由のバイト数 */

static struct archive *start(void) {   /* libarchive の読み手を作り、RAR と RAR5 だけを読めるようにして書庫を開く */
  static int loc = 0;
  // 名前を UTF-8 に直すため (RAR5 と RAR 4 の Unicode の名前)。C の既定 ("C") では 0x80 より上を UTF-8 にできない
  if (!loc) { setlocale(LC_ALL, "C.UTF-8"); loc = 1; }
  struct archive *a = archive_read_new();
  if (!a) return NULL;
  archive_read_support_format_rar(a);
  archive_read_support_format_rar5(a);
  if (archive_read_open_memory(a, DATA, DATA_LEN) != ARCHIVE_OK) { set_err(archive_error_string(a)); archive_read_free(a); return NULL; }
  return a;
}
static int classify(struct archive *a) {   /* 誤りの文で「暗号化した目次 (合言葉が要る)」と「壊れている」を分ける */
  const char *s = archive_error_string(a);
  if (s && (strstr(s, "ncrypt") || strstr(s, "assword"))) return 2;
  return 1;
}
static const char HEX[] = "0123456789abcdef";
static int out_hex(const char *s) {   /* 名前を 16 進の JSON の文字列にする (UTF-8 でない名前もそのまま JS に渡すため) */
  size_t n = strlen(s);
  if (!out_reserve(n * 2 + 2)) return 0;
  OUT[OUT_LEN++] = '"';
  for (size_t i = 0; i < n; i++) { unsigned char c = (unsigned char)s[i]; OUT[OUT_LEN++] = HEX[c >> 4]; OUT[OUT_LEN++] = HEX[c & 15]; }
  OUT[OUT_LEN++] = '"';
  return 1;
}

EXPORT(open) int qd_open(size_t n) {   /* 目次を読んで JSON にする。書庫は DATA の初めの n バイト */
  if (n < DATA_LEN) DATA_LEN = n;
  ERR_LEN = 0;
  out_reset();
  struct archive *a = start();
  if (!a) return 1;
  struct archive_entry *e;
  int r, first = 1;
  if (!out_str("[")) { set_err("out of memory"); archive_read_free(a); return 1; }
  while ((r = archive_read_next_header(a, &e)) == ARCHIVE_OK || r == ARCHIVE_WARN) {
    const char *u = archive_entry_pathname_utf8(e);
    const char *raw = u ? u : archive_entry_pathname(e);
    char num[160];
    int dir = archive_entry_filetype(e) == AE_IFDIR;
    int enc = archive_entry_is_encrypted(e) ? 1 : 0;
    double mt = archive_entry_mtime_is_set(e) ? (double)archive_entry_mtime(e) * 1000.0 + (double)(archive_entry_mtime_nsec(e) / 1000000) : -1.0;   /* 更新日時は 1970 年からのミリ秒 */
    if (!first) out_str(",");
    first = 0;
    out_str("[");
    out_hex(raw ? raw : "");
    snprintf(num, sizeof num, ",%d,%.0f,%d,%d,%.0f]", u ? 1 : 0, (double)archive_entry_size(e), dir, enc, mt);
    if (!out_str(num)) { set_err("out of memory"); archive_read_free(a); return 1; }
    archive_read_data_skip(a);
  }
  if (r != ARCHIVE_EOF) {
    int code = classify(a);
    set_err(archive_error_string(a));
    if (first) { archive_read_free(a); return code; }   // 1 件も読めない
    // 途中で壊れているときは、読めた所までを目次にする (ERR に理由を残す)
  }
  out_str("]");
  archive_read_free(a);
  return 0;
}

EXPORT(extract_all) int qd_extract_all(double each_limit, double total_limit) {   /* 中身を前から順にすべて取り出す (頭の説明のとおり)。暗号化した中身は取り出さず「未対応」 */
  ERR_LEN = 0;
  out_reset();
  struct archive *a = start();
  if (!a) return 1;
  struct archive_entry *e;
  double total = 0;
  uint32_t k = 0;
  int r;
  static char buf[65536];   // 置き場はスタックでなく静的に (wasm のスタックは小さい)
  while ((r = archive_read_next_header(a, &e)) == ARCHIVE_OK || r == ARCHIVE_WARN) {
    uint32_t i = k++;
    if (archive_entry_filetype(e) == AE_IFDIR) { archive_read_data_skip(a); continue; }
    size_t at = OUT_LEN;
    double size = archive_entry_size_is_set(e) ? (double)archive_entry_size(e) : 0;
    uint32_t why = 0;
    if (archive_entry_is_encrypted(e)) why = 1;
    else if (size > each_limit) why = 2;
    else if (total + size > total_limit) why = 3;
    else {
      double left = each_limit < total_limit - total ? each_limit : total_limit - total;   /* この 1 件で使ってよいバイト数 (1 件の上限と、合計の上限の残りの小さい方) */
      for (;;) {
        la_ssize_t got = archive_read_data(a, buf, sizeof buf);
        if (got == 0) break;
        if (got < 0) { set_err(archive_error_string(a)); why = 1; break; }
        if ((double)(OUT_LEN - at + (size_t)got) > left) { why = 2; break; }
        if (!out_put(buf, (size_t)got)) { set_err("out of memory"); why = 2; break; }
      }
    }
    if (why != 0) { OUT_LEN = at; archive_read_data_skip(a); }
    else total += (double)(OUT_LEN - at);
    if (!idx_push(i, (uint32_t)at, (uint32_t)(OUT_LEN - at), why)) { set_err("out of memory"); break; }
  }
  if (r != ARCHIVE_EOF && r != ARCHIVE_OK && r != ARCHIVE_WARN) set_err(archive_error_string(a));
  archive_read_free(a);
  return 0;
}
