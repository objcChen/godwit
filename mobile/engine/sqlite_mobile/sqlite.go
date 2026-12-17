// Package sqlite is a mobile-compatible drop-in replacement for
// github.com/egoist/mygo/plugins/sqlite backed by the embedded SQLite 3.53.4
// C amalgamation compiled with FTS5 (including trigram tokenizer), WAL,
// foreign keys, RTREE, and full thread safety.
package sqlite

/*
#cgo CFLAGS: -O2 -Wno-deprecated-declarations
#cgo !windows LDFLAGS: -lm
#cgo linux,!android LDFLAGS: -lpthread -ldl
#include <stdlib.h>
#include "sqlite_bridge.h"
*/
import "C"

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
	"unsafe"
)

// ErrClosed is returned when an operation uses a closed database.
var ErrClosed = errors.New("sqlite: database is closed")

// ErrTxDone is returned by a Tx's methods once its transaction has
// ended: after TransactionFunc's function returns, or after SQLite rolled
// the transaction back on an error the function went on from.
var ErrTxDone = errors.New("sqlite: transaction has already been committed or rolled back")

// Error is an SQLite error. Code is the primary result code; ExtendedCode
// distinguishes such errors as unique, foreign-key and not-null constraints.
type Error struct {
	Code         int
	ExtendedCode int
	Message      string
}

func (e *Error) Error() string { return fmt.Sprintf("sqlite: %s (code %d)", e.Message, e.ExtendedCode) }

// OpenOptions configure a connection. Foreign keys are enabled by default.
type OpenOptions struct {
	// ReadOnly opens an existing database without allowing writes.
	ReadOnly bool
	// BusyTimeout is how long an operation waits for another connection's
	// lock: five seconds when zero, no wait when negative. Cancellation
	// stops the wait early.
	BusyTimeout time.Duration
}

// Options mirrors mygo's plugin options struct for API compatibility.
type Options struct {
	Directory   string
	BusyTimeout time.Duration
}

// Result describes a statement. Changes counts directly affected rows;
// LastInsertID is SQLite's last inserted rowid on this connection.
type Result struct {
	Changes      int64 `json:"changes"`
	LastInsertID int64 `json:"lastInsertId"`
}

// Rows holds columns and their values in order, preserving duplicate column
// names. Values are nil, int64, float64, string or []byte. BLOBs are copied
// before the next step, so they remain valid after the statement closes.
type Rows struct {
	Columns []string `json:"columns"`
	Values  [][]any  `json:"rows"`
}

// Statement is one parameterized statement in a transaction.
type Statement struct {
	SQL  string
	Args []any
}

// Load verifies the embedded SQLite engine is threadsafe.
func Load() error {
	if C.gw_sqlite_threadsafe() == 0 {
		return errors.New("sqlite: the library is not threadsafe")
	}
	return nil
}

// Version returns the embedded SQLite library version string.
func Version() string {
	return C.GoString(C.gw_sqlite_libversion())
}

var (
	openDBsMu sync.Mutex
	openDBs   = make(map[*DB]struct{})
)

func registerOpenDB(d *DB) {
	openDBsMu.Lock()
	openDBs[d] = struct{}{}
	openDBsMu.Unlock()
}

func unregisterOpenDB(d *DB) {
	openDBsMu.Lock()
	delete(openDBs, d)
	openDBsMu.Unlock()
}

// ReleaseGlobalMemory asks SQLite to free up to n bytes of non-essential cached
// page memory across all open connections (e.g., when a mobile app backgrounds
// or receives a low-memory warning). Returns the number of bytes actually freed.
func ReleaseGlobalMemory(n int) int {
	return int(C.gw_sqlite_release_global_memory(C.int(n)))
}

// FlushAndReleaseAll runs a non-blocking passive WAL checkpoint on every idle
// read-write connection and releases non-essential cached page memory across
// all idle open connections. Safe to invoke on mobile background transitions
// without blocking active queries.
func FlushAndReleaseAll() {
	openDBsMu.Lock()
	snapshot := make([]*DB, 0, len(openDBs))
	for d := range openDBs {
		snapshot = append(snapshot, d)
	}
	openDBsMu.Unlock()

	for _, d := range snapshot {
		select {
		case <-d.gate:
			if d.conn != nil {
				if !d.readOnly {
					C.gw_sqlite_checkpoint_passive(d.conn)
				}
				C.gw_sqlite_release_memory(d.conn)
			}
			d.gate <- struct{}{}
		default:
			// Connection is busy; skip rather than blocking background transition.
		}
	}
	_ = ReleaseGlobalMemory(8 << 20)
}

// DB is a connection to the embedded SQLite library. It is safe from any
// goroutine; operations serialize on the connection and may be canceled
// while waiting for it.
type DB struct {
	gate     chan struct{}
	life     context.Context
	cancel   context.CancelFunc
	conn     *C.gw_sqlite_conn // guarded by gate; nil once closed
	readOnly bool
}

// Open opens path (or ":memory:") with the embedded SQLite amalgamation.
// It creates a missing file unless ReadOnly. The parent directory must already exist.
func Open(ctx context.Context, path string, opts OpenOptions) (*DB, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if path == "" || strings.IndexByte(path, 0) >= 0 || !utf8.ValidString(path) {
		return nil, errors.New("sqlite: database path must be nonempty UTF-8 without NUL")
	}
	if err := Load(); err != nil {
		return nil, err
	}
	timeout := opts.BusyTimeout
	if timeout == 0 {
		timeout = 5 * time.Second
	}
	ms := timeout.Milliseconds()
	if timeout > 0 && ms == 0 {
		ms = 1
	}
	ms = max(0, min(ms, math.MaxInt32))

	cpath := C.CString(path)
	defer C.free(unsafe.Pointer(cpath))

	readOnly := C.int(0)
	if opts.ReadOnly {
		readOnly = 1
	}
	var conn *C.gw_sqlite_conn
	var extCode C.int
	var cmsg *C.char
	rc := C.gw_sqlite_open(cpath, readOnly, C.int(ms), &conn, &extCode, &cmsg)
	if rc != C.GW_SQLITE_OK {
		return nil, makeSQLiteError(extCode, cmsg)
	}
	life, cancel := context.WithCancel(context.Background())
	db := &DB{conn: conn, gate: make(chan struct{}, 1), life: life, cancel: cancel, readOnly: opts.ReadOnly}
	db.gate <- struct{}{}
	registerOpenDB(db)
	if err := ctx.Err(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

// Close cancels in-flight operations, waits for their statements to be
// finalized, and closes the connection. Repeated calls are harmless.
func (d *DB) Close() error {
	unregisterOpenDB(d)
	d.cancel()
	<-d.gate
	defer func() { d.gate <- struct{}{} }()
	if d.conn == nil {
		return nil
	}
	var extCode C.int
	var cmsg *C.char
	rc := C.gw_sqlite_close(d.conn, &extCode, &cmsg)
	if rc != C.GW_SQLITE_OK {
		return makeSQLiteError(extCode, cmsg)
	}
	d.conn = nil
	return nil
}

// ReleaseMemory asks SQLite to release as much non-essential cached memory as
// possible from this connection without closing it.
func (d *DB) ReleaseMemory() error {
	return d.operation(context.Background(), func(func()) error {
		C.gw_sqlite_release_memory(d.conn)
		return nil
	})
}

// Execute runs exactly one statement with positional parameters.
func (d *DB) Execute(ctx context.Context, sql string, args ...any) (result Result, err error) {
	err = d.operation(ctx, func(func()) error {
		var e error
		result, _, e = d.run(sql, args, false)
		return e
	})
	return
}

// Query runs exactly one statement and copies its rows.
func (d *DB) Query(ctx context.Context, sql string, args ...any) (rows Rows, err error) {
	err = d.operation(ctx, func(func()) error {
		var e error
		_, rows, e = d.run(sql, args, true)
		return e
	})
	return
}

// Transaction runs statements under BEGIN IMMEDIATE, without interleaving
// other operations on this connection.
func (d *DB) Transaction(ctx context.Context, statements []Statement) (results []Result, err error) {
	err = d.operation(ctx, func(detach func()) (err error) {
		if len(statements) == 0 {
			results = []Result{}
			return nil
		}
		if err = d.control("BEGIN IMMEDIATE"); err != nil {
			return err
		}
		committed := false
		defer func() {
			if !committed {
				if rollback := d.rollback(detach); rollback != nil {
					err = errors.Join(err, rollback)
				}
			}
		}()
		results = make([]Result, 0, len(statements))
		for i, s := range statements {
			if err = ctx.Err(); err != nil {
				return err
			}
			var result Result
			result, _, err = d.run(s.SQL, s.Args, false)
			if err != nil {
				return fmt.Errorf("sqlite: statement %d: %w", i+1, err)
			}
			results = append(results, result)
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		if d.life.Err() != nil {
			return ErrClosed
		}
		if err = d.control("COMMIT"); err != nil {
			return err
		}
		committed = true
		return nil
	})
	if err != nil {
		results = nil
	}
	return
}

// Tx is a transaction that TransactionFunc runs.
type Tx struct {
	db   *DB
	ctx  context.Context
	mu   sync.Mutex
	done bool
}

// TransactionFunc runs fn in a transaction under BEGIN IMMEDIATE.
func (d *DB) TransactionFunc(ctx context.Context, fn func(tx *Tx) error) error {
	return d.operation(ctx, func(detach func()) (err error) {
		if err = d.control("BEGIN IMMEDIATE"); err != nil {
			return err
		}
		tx := &Tx{db: d, ctx: ctx}
		committed := false
		defer func() {
			tx.end()
			if !committed {
				if rollback := d.rollback(detach); rollback != nil {
					err = errors.Join(err, rollback)
				}
			}
		}()
		if err = fn(tx); err != nil {
			return err
		}
		tx.end()
		if err = ctx.Err(); err != nil {
			return err
		}
		if d.life.Err() != nil {
			return ErrClosed
		}
		if C.gw_sqlite_autocommit(d.conn) != 0 {
			return ErrTxDone
		}
		if err = d.control("COMMIT"); err != nil {
			return err
		}
		committed = true
		return nil
	})
}

// Execute runs exactly one statement in the transaction.
func (t *Tx) Execute(sql string, args ...any) (Result, error) {
	result, _, err := t.run(sql, args, false)
	return result, err
}

// Query runs exactly one statement in the transaction and copies its rows.
func (t *Tx) Query(sql string, args ...any) (Rows, error) {
	_, rows, err := t.run(sql, args, true)
	return rows, err
}

func (t *Tx) run(sql string, args []any, query bool) (Result, Rows, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.done {
		return Result{}, Rows{}, ErrTxDone
	}
	if err := t.ctx.Err(); err != nil {
		return Result{}, Rows{}, err
	}
	if t.db.life.Err() != nil {
		return Result{}, Rows{}, ErrClosed
	}
	result, rows, err := t.db.run(sql, args, query)
	if err != nil {
		if e := t.ctx.Err(); e != nil {
			return Result{}, Rows{}, e
		}
		if t.db.life.Err() != nil {
			return Result{}, Rows{}, ErrClosed
		}
		if C.gw_sqlite_autocommit(t.db.conn) != 0 {
			t.done = true
		}
	}
	return result, rows, err
}

func (t *Tx) end() {
	t.mu.Lock()
	t.done = true
	t.mu.Unlock()
}

func (d *DB) rollback(detach func()) error {
	detach()
	if err := d.control("ROLLBACK"); err != nil && C.gw_sqlite_autocommit(d.conn) == 0 {
		return err
	}
	return nil
}

func (d *DB) operation(ctx context.Context, fn func(detach func()) error) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-d.life.Done():
		return ErrClosed
	case <-d.gate:
	}
	defer func() { d.gate <- struct{}{} }()
	if err := ctx.Err(); err != nil {
		return err
	}
	if d.conn == nil || d.life.Err() != nil {
		return ErrClosed
	}
	conn := d.conn
	watch := func(c context.Context) func() {
		if c.Done() == nil {
			return func() {}
		}
		end, done := make(chan struct{}), make(chan struct{})
		stop := context.AfterFunc(c, func() {
			defer close(done)
			ticker := time.NewTicker(10 * time.Millisecond)
			defer ticker.Stop()
			for {
				C.gw_sqlite_interrupt(conn)
				select {
				case <-end:
					return
				case <-ticker.C:
				}
			}
		})
		return func() {
			close(end)
			if !stop() {
				<-done
			}
		}
	}
	stopCaller, stopClose := watch(ctx), watch(d.life)
	detached := false
	detach := func() {
		if !detached {
			detached = true
			stopCaller()
			stopClose()
		}
	}
	defer detach()
	err := fn(detach)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if d.life.Err() != nil {
			return ErrClosed
		}
	}
	return err
}

func makeSQLiteError(extCode C.int, msg *C.char) error {
	code := int(extCode)
	text := "sqlite error"
	if msg != nil {
		text = C.GoString(msg)
	}
	return &Error{Code: code & 255, ExtendedCode: code, Message: text}
}

func checkSQL(sql string) error {
	if len(sql) > math.MaxInt32-1 || strings.IndexByte(sql, 0) >= 0 || !utf8.ValidString(sql) {
		return errors.New("sqlite: SQL must be UTF-8 without NUL and fit in a C int")
	}
	return nil
}

func (d *DB) control(sql string) error {
	var csql *C.char
	if len(sql) > 0 {
		csql = (*C.char)(unsafe.Pointer(unsafe.StringData(sql)))
	}
	var extCode C.int
	var cmsg *C.char
	rc := C.gw_sqlite_control(d.conn, csql, C.int(len(sql)), &extCode, &cmsg)
	if rc != C.GW_SQLITE_OK {
		return makeSQLiteError(extCode, cmsg)
	}
	return nil
}

func (d *DB) run(sql string, args []any, query bool) (Result, Rows, error) {
	if err := checkSQL(sql); err != nil {
		return Result{}, Rows{}, err
	}
	var csql *C.char
	if len(sql) > 0 {
		csql = (*C.char)(unsafe.Pointer(unsafe.StringData(sql)))
	}

	var stmt *C.gw_sqlite_stmt
	var extCode C.int
	var cmsg *C.char
	var goErr C.int
	rc := C.gw_sqlite_prepare(d.conn, csql, C.int(len(sql)), &stmt, &extCode, &cmsg, &goErr)
	if rc != C.GW_SQLITE_OK {
		switch goErr {
		case 1:
			return Result{}, Rows{}, errors.New("sqlite: SQL contains no statement")
		case 2:
			return Result{}, Rows{}, errors.New("sqlite: expected exactly one statement")
		default:
			return Result{}, Rows{}, makeSQLiteError(extCode, cmsg)
		}
	}
	defer C.gw_sqlite_finalize(stmt)

	paramCount := int(C.gw_sqlite_bind_parameter_count(stmt))
	if paramCount != len(args) {
		return Result{}, Rows{}, fmt.Errorf("sqlite: statement needs %d parameters, got %d", paramCount, len(args))
	}
	for i, arg := range args {
		if err := d.bindParam(stmt, i+1, arg); err != nil {
			return Result{}, Rows{}, fmt.Errorf("sqlite: parameter %d: %w", i+1, err)
		}
	}

	rows := Rows{Columns: []string{}, Values: [][]any{}}
	colCount := 0
	if query {
		colCount = int(C.gw_sqlite_column_count(stmt))
		rows.Columns = make([]string, colCount)
		for i := range colCount {
			cname := C.gw_sqlite_column_name(stmt, C.int(i))
			if cname != nil {
				rows.Columns[i] = C.GoString(cname)
			}
		}
	}

	before := int64(C.gw_sqlite_total_changes64(d.conn))
	for {
		rc = C.gw_sqlite_step(d.conn, stmt, &extCode, &cmsg)
		if rc == C.GW_SQLITE_ROW {
			if !query {
				continue
			}
			row := make([]any, colCount)
			for i := range colCount {
				row[i] = readColumn(stmt, i)
			}
			rows.Values = append(rows.Values, row)
		} else if rc == C.GW_SQLITE_DONE {
			break
		} else {
			return Result{}, Rows{}, makeSQLiteError(extCode, cmsg)
		}
	}

	var res Result
	res.LastInsertID = int64(C.gw_sqlite_last_insert_rowid(d.conn))
	if int64(C.gw_sqlite_total_changes64(d.conn)) != before {
		res.Changes = int64(C.gw_sqlite_changes64(d.conn))
	}
	return res, rows, nil
}

func (d *DB) bindParam(stmt *C.gw_sqlite_stmt, idx int, arg any) error {
	var extCode C.int
	var cmsg *C.char
	var rc C.int

	switch v := arg.(type) {
	case nil:
		rc = C.gw_sqlite_bind_null(d.conn, stmt, C.int(idx), &extCode, &cmsg)
	case string:
		if len(v) > math.MaxInt32 || !utf8.ValidString(v) {
			return errors.New("text must be UTF-8 and fit in a C int")
		}
		var ptr *C.char
		if len(v) > 0 {
			ptr = (*C.char)(unsafe.Pointer(unsafe.StringData(v)))
		}
		rc = C.gw_sqlite_bind_text(d.conn, stmt, C.int(idx), ptr, C.int(len(v)), &extCode, &cmsg)
	case int64:
		rc = C.gw_sqlite_bind_int64(d.conn, stmt, C.int(idx), C.int64_t(v), &extCode, &cmsg)
	case int:
		rc = C.gw_sqlite_bind_int64(d.conn, stmt, C.int(idx), C.int64_t(v), &extCode, &cmsg)
	case bool:
		n := int64(0)
		if v {
			n = 1
		}
		rc = C.gw_sqlite_bind_int64(d.conn, stmt, C.int(idx), C.int64_t(n), &extCode, &cmsg)
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return errors.New("number must be finite")
		}
		rc = C.gw_sqlite_bind_double(d.conn, stmt, C.int(idx), C.double(v), &extCode, &cmsg)
	case []byte:
		if len(v) > math.MaxInt32 {
			return errors.New("BLOB is too large")
		}
		var ptr unsafe.Pointer
		if len(v) > 0 {
			ptr = unsafe.Pointer(&v[0])
		}
		rc = C.gw_sqlite_bind_blob(d.conn, stmt, C.int(idx), ptr, C.int(len(v)), &extCode, &cmsg)
	case json.Number:
		if i, err := v.Int64(); err == nil {
			return d.bindParam(stmt, idx, i)
		}
		if !strings.ContainsAny(string(v), ".eE") {
			return errors.New("integer exceeds SQLite's signed 64-bit range")
		}
		f, err := v.Float64()
		if err != nil {
			return err
		}
		return d.bindParam(stmt, idx, f)
	default:
		rv := reflect.ValueOf(arg)
		switch rv.Kind() {
		case reflect.Bool:
			n := int64(0)
			if rv.Bool() {
				n = 1
			}
			rc = C.gw_sqlite_bind_int64(d.conn, stmt, C.int(idx), C.int64_t(n), &extCode, &cmsg)
		case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
			rc = C.gw_sqlite_bind_int64(d.conn, stmt, C.int(idx), C.int64_t(rv.Int()), &extCode, &cmsg)
		case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
			if rv.Uint() > math.MaxInt64 {
				return errors.New("integer exceeds SQLite's signed 64-bit range")
			}
			rc = C.gw_sqlite_bind_int64(d.conn, stmt, C.int(idx), C.int64_t(rv.Uint()), &extCode, &cmsg)
		case reflect.Float32, reflect.Float64:
			f := rv.Float()
			if math.IsNaN(f) || math.IsInf(f, 0) {
				return errors.New("number must be finite")
			}
			rc = C.gw_sqlite_bind_double(d.conn, stmt, C.int(idx), C.double(f), &extCode, &cmsg)
		case reflect.String:
			s := rv.String()
			if len(s) > math.MaxInt32 || !utf8.ValidString(s) {
				return errors.New("text must be UTF-8 and fit in a C int")
			}
			var ptr *C.char
			if len(s) > 0 {
				ptr = (*C.char)(unsafe.Pointer(unsafe.StringData(s)))
			}
			rc = C.gw_sqlite_bind_text(d.conn, stmt, C.int(idx), ptr, C.int(len(s)), &extCode, &cmsg)
		default:
			return fmt.Errorf("unsupported value %T", arg)
		}
	}
	if rc != C.GW_SQLITE_OK {
		return makeSQLiteError(extCode, cmsg)
	}
	return nil
}

func readColumn(stmt *C.gw_sqlite_stmt, idx int) any {
	ci := C.int(idx)
	switch C.gw_sqlite_column_type(stmt, ci) {
	case C.GW_SQLITE_TYPE_INTEGER:
		return int64(C.gw_sqlite_column_int64(stmt, ci))
	case C.GW_SQLITE_TYPE_FLOAT:
		return float64(C.gw_sqlite_column_double(stmt, ci))
	case C.GW_SQLITE_TYPE_TEXT:
		n := C.gw_sqlite_column_bytes(stmt, ci)
		if n <= 0 {
			return ""
		}
		return C.GoStringN(C.gw_sqlite_column_text(stmt, ci), n)
	case C.GW_SQLITE_TYPE_BLOB:
		n := C.gw_sqlite_column_bytes(stmt, ci)
		if n <= 0 {
			return []byte{}
		}
		return C.GoBytes(C.gw_sqlite_column_blob(stmt, ci), n)
	default:
		return nil
	}
}
