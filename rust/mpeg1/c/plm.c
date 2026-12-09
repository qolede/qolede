/* 【追加 0.1713】pl_mpeg (MIT) を組み込む所。標準入出力は使わず、メモリーは Rust の割り当て (src/lib.rs) を使う */
#include <stddef.h>   /* size_t (標準入出力を使わないと pl_mpeg.h の中では宣言されない) */
#include <string.h>
#include <stdlib.h>
#define PLM_NO_STDIO
#define PLM_MALLOC(sz) qd_malloc(sz)
#define PLM_FREE(p) qd_free(p)
#define PLM_REALLOC(p, sz) qd_realloc(p, sz)
#define PL_MPEG_IMPLEMENTATION
#include "pl_mpeg.h"
