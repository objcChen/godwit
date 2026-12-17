#ifndef GODWIT_SQLITE_BRIDGE_H
#define GODWIT_SQLITE_BRIDGE_H

#include <stdint.h>

typedef struct gw_sqlite_conn gw_sqlite_conn;
typedef struct gw_sqlite_stmt gw_sqlite_stmt;

enum {
	GW_SQLITE_OK = 0,
	GW_SQLITE_ROW = 100,
	GW_SQLITE_DONE = 101,
	GW_SQLITE_TYPE_INTEGER = 1,
	GW_SQLITE_TYPE_FLOAT = 2,
	GW_SQLITE_TYPE_TEXT = 3,
	GW_SQLITE_TYPE_BLOB = 4,
	GW_SQLITE_TYPE_NULL = 5
};

int gw_sqlite_threadsafe(void);
const char *gw_sqlite_libversion(void);

int gw_sqlite_open(const char *path, int read_only, int busy_ms, gw_sqlite_conn **out_conn, int *out_ext_code, const char **out_msg);
int gw_sqlite_close(gw_sqlite_conn *c, int *out_ext_code, const char **out_msg);
void gw_sqlite_interrupt(gw_sqlite_conn *c);
int gw_sqlite_autocommit(gw_sqlite_conn *c);
int gw_sqlite_release_memory(gw_sqlite_conn *c);
int gw_sqlite_release_global_memory(int bytes);
int gw_sqlite_checkpoint_passive(gw_sqlite_conn *c);

int gw_sqlite_control(gw_sqlite_conn *c, const char *sql, int sql_len, int *out_ext_code, const char **out_msg);
int gw_sqlite_prepare(gw_sqlite_conn *c, const char *sql, int sql_len, gw_sqlite_stmt **out_stmt, int *out_ext_code, const char **out_msg, int *out_go_err);
void gw_sqlite_finalize(gw_sqlite_stmt *s);

int gw_sqlite_bind_parameter_count(gw_sqlite_stmt *s);
int gw_sqlite_bind_null(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, int *out_ext_code, const char **out_msg);
int gw_sqlite_bind_int64(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, int64_t val, int *out_ext_code, const char **out_msg);
int gw_sqlite_bind_double(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, double val, int *out_ext_code, const char **out_msg);
int gw_sqlite_bind_text(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, const char *val, int n, int *out_ext_code, const char **out_msg);
int gw_sqlite_bind_blob(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, const void *val, int n, int *out_ext_code, const char **out_msg);

int64_t gw_sqlite_total_changes64(gw_sqlite_conn *c);
int64_t gw_sqlite_changes64(gw_sqlite_conn *c);
int64_t gw_sqlite_last_insert_rowid(gw_sqlite_conn *c);

int gw_sqlite_step(gw_sqlite_conn *c, gw_sqlite_stmt *s, int *out_ext_code, const char **out_msg);
int gw_sqlite_column_count(gw_sqlite_stmt *s);
const char *gw_sqlite_column_name(gw_sqlite_stmt *s, int i);
int gw_sqlite_column_type(gw_sqlite_stmt *s, int i);
int64_t gw_sqlite_column_int64(gw_sqlite_stmt *s, int i);
double gw_sqlite_column_double(gw_sqlite_stmt *s, int i);
const char *gw_sqlite_column_text(gw_sqlite_stmt *s, int i);
const void *gw_sqlite_column_blob(gw_sqlite_stmt *s, int i);
int gw_sqlite_column_bytes(gw_sqlite_stmt *s, int i);

#endif
