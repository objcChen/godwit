#include "sqlite_bridge.h"

#include <stdlib.h>
#include <string.h>

/* Keep all SQLite symbols private to this translation unit so mobile static
 * libraries (iOS XCFramework) and JNI libs (Android AAR) never collide with
 * system libsqlite3. */
#define SQLITE_THREADSAFE 1
#define SQLITE_DQS 0
#define SQLITE_DEFAULT_FOREIGN_KEYS 1
#define SQLITE_ENABLE_FTS5 1
#define SQLITE_ENABLE_RTREE 1
#define SQLITE_OMIT_LOAD_EXTENSION 1
#define SQLITE_OMIT_DEPRECATED 1
#define SQLITE_OMIT_SHARED_CACHE 1
#define SQLITE_API __attribute__((visibility("hidden")))
#define SQLITE_EXTERN extern __attribute__((visibility("hidden")))

#include "sqlite3_amalgamation.inc"

struct gw_sqlite_conn {
	sqlite3 *db;
	int timeout_ms;
	int waited_ms;
	int allow_control;
};

struct gw_sqlite_stmt {
	sqlite3_stmt *stmt;
};

static int gw_busy_handler(void *data, int previous) {
	gw_sqlite_conn *c = (gw_sqlite_conn *)data;
	if (previous == 0) {
		c->waited_ms = 0;
	}
	if (sqlite3_is_interrupted(c->db) != 0 || c->waited_ms >= c->timeout_ms) {
		return 0;
	}
	int delay = previous < 10 ? previous + 1 : 10;
	int remain = c->timeout_ms - c->waited_ms;
	if (delay > remain) {
		delay = remain;
	}
	c->waited_ms += sqlite3_sleep(delay);
	return sqlite3_is_interrupted(c->db) == 0 ? 1 : 0;
}

static int gw_authorizer(void *data, int action, const char *a, const char *b, const char *c_arg, const char *d) {
	(void)b;
	(void)c_arg;
	(void)d;
	gw_sqlite_conn *c = (gw_sqlite_conn *)data;
	switch (action) {
	case SQLITE_TRANSACTION:
	case SQLITE_SAVEPOINT:
	case SQLITE_DETACH:
		return c->allow_control ? SQLITE_OK : SQLITE_DENY;
	case SQLITE_ATTACH:
		/* Ordinary VACUUM attaches an unnamed temp DB during step (allow_control=1, a="").
		 * User ATTACH and VACUUM INTO are denied. */
		return (c->allow_control && a != NULL && a[0] == '\0') ? SQLITE_OK : SQLITE_DENY;
	default:
		return SQLITE_OK;
	}
}

static void gw_capture_error(sqlite3 *db, int rc, int *out_ext_code, const char **out_msg) {
	if (db == NULL) {
		if (out_ext_code) *out_ext_code = rc;
		if (out_msg) *out_msg = "could not open database";
		return;
	}
	if (out_ext_code) *out_ext_code = sqlite3_extended_errcode(db);
	if (out_msg) *out_msg = sqlite3_errmsg(db);
}

int gw_sqlite_threadsafe(void) {
	return sqlite3_threadsafe();
}

const char *gw_sqlite_libversion(void) {
	return sqlite3_libversion();
}

int gw_sqlite_open(const char *path, int read_only, int busy_ms, gw_sqlite_conn **out_conn, int *out_ext_code, const char **out_msg) {
	int flags = read_only
		? (SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX)
		: (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX);
	sqlite3 *db = NULL;
	int rc = sqlite3_open_v2(path, &db, flags, NULL);
	if (rc != SQLITE_OK) {
		gw_capture_error(db, rc, out_ext_code, out_msg);
		if (db != NULL) {
			sqlite3_close_v2(db);
		}
		return rc;
	}
	sqlite3_extended_result_codes(db, 1);
	gw_sqlite_conn *c = (gw_sqlite_conn *)calloc(1, sizeof(gw_sqlite_conn));
	if (c == NULL) {
		sqlite3_close_v2(db);
		if (out_ext_code) *out_ext_code = SQLITE_NOMEM;
		if (out_msg) *out_msg = "out of memory";
		return SQLITE_NOMEM;
	}
	c->db = db;
	c->timeout_ms = busy_ms < 0 ? 0 : busy_ms;
	c->allow_control = 1;
	/* Mobile-tuned per-connection defaults: keep temp tables in RAM and cap
	 * page cache at 4 MiB per connection so 5-lane stores stay lean on iOS/Android. */
	(void)sqlite3_exec(db, "PRAGMA temp_store = MEMORY; PRAGMA cache_size = -4000;", NULL, NULL, NULL);
	sqlite3_set_authorizer(db, gw_authorizer, c);
	sqlite3_busy_handler(db, gw_busy_handler, c);
	*out_conn = c;
	return SQLITE_OK;
}

int gw_sqlite_close(gw_sqlite_conn *c, int *out_ext_code, const char **out_msg) {
	if (c == NULL) {
		return SQLITE_OK;
	}
	int rc = SQLITE_OK;
	if (c->db != NULL) {
		rc = sqlite3_close_v2(c->db);
		if (rc != SQLITE_OK) {
			gw_capture_error(c->db, rc, out_ext_code, out_msg);
			return rc;
		}
		c->db = NULL;
	}
	free(c);
	return SQLITE_OK;
}

void gw_sqlite_interrupt(gw_sqlite_conn *c) {
	if (c != NULL && c->db != NULL) {
		sqlite3_interrupt(c->db);
	}
}

int gw_sqlite_autocommit(gw_sqlite_conn *c) {
	if (c == NULL || c->db == NULL) {
		return 1;
	}
	return sqlite3_get_autocommit(c->db);
}

int gw_sqlite_release_memory(gw_sqlite_conn *c) {
	if (c == NULL || c->db == NULL) {
		return SQLITE_OK;
	}
	return sqlite3_db_release_memory(c->db);
}

int gw_sqlite_release_global_memory(int bytes) {
	if (bytes <= 0) {
		bytes = 4 * 1024 * 1024;
	}
	return sqlite3_release_memory(bytes);
}

int gw_sqlite_checkpoint_passive(gw_sqlite_conn *c) {
	if (c == NULL || c->db == NULL) {
		return SQLITE_OK;
	}
	return sqlite3_wal_checkpoint_v2(c->db, NULL, SQLITE_CHECKPOINT_PASSIVE, NULL, NULL);
}

static int gw_prepare_internal(gw_sqlite_conn *c, const char *sql, int sql_len, int control, sqlite3_stmt **out_stmt, int *out_ext_code, const char **out_msg, int *out_go_err) {
	if (out_go_err) *out_go_err = 0;
	const char *ptr = (sql == NULL || sql_len <= 0) ? "" : sql;
	if (sql_len < 0) sql_len = 0;
	c->allow_control = control;
	sqlite3_stmt *stmt = NULL;
	const char *tail = NULL;
	int rc = sqlite3_prepare_v2(c->db, ptr, sql_len, &stmt, &tail);
	if (rc != SQLITE_OK) {
		c->allow_control = 1;
		gw_capture_error(c->db, rc, out_ext_code, out_msg);
		if (stmt != NULL) sqlite3_finalize(stmt);
		return rc;
	}
	if (stmt == NULL) {
		c->allow_control = 1;
		if (out_go_err) *out_go_err = 1; /* no statement */
		return SQLITE_ERROR;
	}
	int offset = tail ? (int)(tail - ptr) : sql_len;
	while (offset < sql_len) {
		sqlite3_stmt *extra = NULL;
		const char *next_tail = NULL;
		rc = sqlite3_prepare_v2(c->db, ptr + offset, sql_len - offset, &extra, &next_tail);
		if (rc != SQLITE_OK || extra != NULL) {
			c->allow_control = 1;
			if (rc != SQLITE_OK) {
				gw_capture_error(c->db, rc, out_ext_code, out_msg);
			} else {
				if (out_go_err) *out_go_err = 2; /* multiple statements */
			}
			if (extra != NULL) sqlite3_finalize(extra);
			sqlite3_finalize(stmt);
			return rc != SQLITE_OK ? rc : SQLITE_ERROR;
		}
		int next_offset = next_tail ? (int)(next_tail - ptr) : sql_len;
		if (next_offset <= offset) break;
		offset = next_offset;
	}
	c->allow_control = 1;
	*out_stmt = stmt;
	return SQLITE_OK;
}

int gw_sqlite_control(gw_sqlite_conn *c, const char *sql, int sql_len, int *out_ext_code, const char **out_msg) {
	sqlite3_stmt *stmt = NULL;
	int go_err = 0;
	int rc = gw_prepare_internal(c, sql, sql_len, 1, &stmt, out_ext_code, out_msg, &go_err);
	if (rc != SQLITE_OK) {
		return rc;
	}
	rc = sqlite3_step(stmt);
	if (rc != SQLITE_DONE) {
		gw_capture_error(c->db, rc, out_ext_code, out_msg);
		sqlite3_finalize(stmt);
		return rc;
	}
	sqlite3_finalize(stmt);
	return SQLITE_OK;
}

int gw_sqlite_prepare(gw_sqlite_conn *c, const char *sql, int sql_len, gw_sqlite_stmt **out_stmt, int *out_ext_code, const char **out_msg, int *out_go_err) {
	sqlite3_stmt *raw = NULL;
	int rc = gw_prepare_internal(c, sql, sql_len, 0, &raw, out_ext_code, out_msg, out_go_err);
	if (rc != SQLITE_OK) {
		return rc;
	}
	gw_sqlite_stmt *s = (gw_sqlite_stmt *)malloc(sizeof(gw_sqlite_stmt));
	if (s == NULL) {
		sqlite3_finalize(raw);
		if (out_ext_code) *out_ext_code = SQLITE_NOMEM;
		if (out_msg) *out_msg = "out of memory";
		return SQLITE_NOMEM;
	}
	s->stmt = raw;
	*out_stmt = s;
	return SQLITE_OK;
}

void gw_sqlite_finalize(gw_sqlite_stmt *s) {
	if (s == NULL) return;
	if (s->stmt != NULL) {
		sqlite3_finalize(s->stmt);
		s->stmt = NULL;
	}
	free(s);
}

int gw_sqlite_bind_parameter_count(gw_sqlite_stmt *s) {
	return sqlite3_bind_parameter_count(s->stmt);
}

int gw_sqlite_bind_null(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, int *out_ext_code, const char **out_msg) {
	int rc = sqlite3_bind_null(s->stmt, idx);
	if (rc != SQLITE_OK) gw_capture_error(c->db, rc, out_ext_code, out_msg);
	return rc;
}

int gw_sqlite_bind_int64(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, int64_t val, int *out_ext_code, const char **out_msg) {
	int rc = sqlite3_bind_int64(s->stmt, idx, val);
	if (rc != SQLITE_OK) gw_capture_error(c->db, rc, out_ext_code, out_msg);
	return rc;
}

int gw_sqlite_bind_double(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, double val, int *out_ext_code, const char **out_msg) {
	int rc = sqlite3_bind_double(s->stmt, idx, val);
	if (rc != SQLITE_OK) gw_capture_error(c->db, rc, out_ext_code, out_msg);
	return rc;
}

int gw_sqlite_bind_text(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, const char *val, int n, int *out_ext_code, const char **out_msg) {
	const char *ptr = (val == NULL || n == 0) ? "" : val;
	int rc = sqlite3_bind_text(s->stmt, idx, ptr, n, SQLITE_TRANSIENT);
	if (rc != SQLITE_OK) gw_capture_error(c->db, rc, out_ext_code, out_msg);
	return rc;
}

int gw_sqlite_bind_blob(gw_sqlite_conn *c, gw_sqlite_stmt *s, int idx, const void *val, int n, int *out_ext_code, const char **out_msg) {
	/* Non-NULL pointer even for length 0 keeps empty BLOB distinct from NULL. */
	const void *ptr = (val == NULL || n == 0) ? "" : val;
	int rc = sqlite3_bind_blob(s->stmt, idx, ptr, n, SQLITE_TRANSIENT);
	if (rc != SQLITE_OK) gw_capture_error(c->db, rc, out_ext_code, out_msg);
	return rc;
}

int64_t gw_sqlite_total_changes64(gw_sqlite_conn *c) {
	return sqlite3_total_changes64(c->db);
}

int64_t gw_sqlite_changes64(gw_sqlite_conn *c) {
	return sqlite3_changes64(c->db);
}

int64_t gw_sqlite_last_insert_rowid(gw_sqlite_conn *c) {
	return sqlite3_last_insert_rowid(c->db);
}

int gw_sqlite_step(gw_sqlite_conn *c, gw_sqlite_stmt *s, int *out_ext_code, const char **out_msg) {
	int rc = sqlite3_step(s->stmt);
	if (rc != SQLITE_ROW && rc != SQLITE_DONE) {
		gw_capture_error(c->db, rc, out_ext_code, out_msg);
	}
	return rc;
}

int gw_sqlite_column_count(gw_sqlite_stmt *s) {
	return sqlite3_column_count(s->stmt);
}

const char *gw_sqlite_column_name(gw_sqlite_stmt *s, int i) {
	return sqlite3_column_name(s->stmt, i);
}

int gw_sqlite_column_type(gw_sqlite_stmt *s, int i) {
	return sqlite3_column_type(s->stmt, i);
}

int64_t gw_sqlite_column_int64(gw_sqlite_stmt *s, int i) {
	return sqlite3_column_int64(s->stmt, i);
}

double gw_sqlite_column_double(gw_sqlite_stmt *s, int i) {
	return sqlite3_column_double(s->stmt, i);
}

const char *gw_sqlite_column_text(gw_sqlite_stmt *s, int i) {
	return (const char *)sqlite3_column_text(s->stmt, i);
}

const void *gw_sqlite_column_blob(gw_sqlite_stmt *s, int i) {
	return sqlite3_column_blob(s->stmt, i);
}

int gw_sqlite_column_bytes(gw_sqlite_stmt *s, int i) {
	return sqlite3_column_bytes(s->stmt, i);
}
