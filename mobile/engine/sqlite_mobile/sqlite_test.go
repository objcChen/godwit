package sqlite

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestOpenFTS5TrigramWALAndTypes(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	db, err := Open(ctx, dbPath, OpenOptions{})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer db.Close()

	rows, err := db.Query(ctx, "PRAGMA journal_mode = WAL")
	if err != nil {
		t.Fatalf("PRAGMA journal_mode = WAL: %v", err)
	}
	if len(rows.Values) != 1 || rows.Values[0][0] != "wal" {
		t.Fatalf("expected wal mode, got %#v", rows.Values)
	}

	// Verify foreign keys enabled by default
	rows, err = db.Query(ctx, "PRAGMA foreign_keys")
	if err != nil {
		t.Fatalf("PRAGMA foreign_keys: %v", err)
	}
	if len(rows.Values) != 1 || rows.Values[0][0] != int64(1) {
		t.Fatalf("expected foreign_keys=1, got %#v", rows.Values)
	}

	// Verify FTS5 with trigram tokenizer (used by Godwit messages_fts)
	if _, err := db.Execute(ctx, `CREATE VIRTUAL TABLE docs_fts USING fts5(subject, body, tokenize='trigram')`); err != nil {
		t.Fatalf("CREATE FTS5 trigram table: %v", err)
	}
	if _, err := db.Execute(ctx, `INSERT INTO docs_fts(subject, body) VALUES (?, ?)`, "Quarterly Budget", "Hello Godwit Mobile 世界"); err != nil {
		t.Fatalf("INSERT FTS5: %v", err)
	}
	rows, err = db.Query(ctx, `SELECT subject, body FROM docs_fts WHERE docs_fts MATCH 'Godwit'`)
	if err != nil {
		t.Fatalf("SELECT FTS5 MATCH: %v", err)
	}
	if len(rows.Values) != 1 || rows.Values[0][0] != "Quarterly Budget" {
		t.Fatalf("unexpected FTS5 result: %#v", rows.Values)
	}

	// Verify types: nil, bool, int, float, string, empty blob, non-empty blob, json.Number
	if _, err := db.Execute(ctx, `CREATE TABLE vals(a ANY, b ANY, c ANY, d ANY, e ANY, f ANY, g ANY, h ANY)`); err != nil {
		t.Fatalf("CREATE vals: %v", err)
	}
	res, err := db.Execute(ctx, `INSERT INTO vals VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		nil, true, int64(42), 3.14, "hello", []byte{}, []byte{1, 2, 3}, json.Number("9001"))
	if err != nil {
		t.Fatalf("INSERT vals: %v", err)
	}
	if res.Changes != 1 || res.LastInsertID != 1 {
		t.Fatalf("unexpected Result: %+v", res)
	}
	rows, err = db.Query(ctx, `SELECT a, b, c, d, e, f, g, h FROM vals`)
	if err != nil {
		t.Fatalf("SELECT vals: %v", err)
	}
	r := rows.Values[0]
	if r[0] != nil || r[1] != int64(1) || r[2] != int64(42) || r[3] != 3.14 || r[4] != "hello" || r[7] != int64(9001) {
		t.Fatalf("unexpected row values: %#v", r)
	}
	emptyBlob, ok := r[5].([]byte)
	if !ok || len(emptyBlob) != 0 {
		t.Fatalf("expected empty []byte, got %T %#v", r[5], r[5])
	}
	blob, ok := r[6].([]byte)
	if !ok || !bytes.Equal(blob, []byte{1, 2, 3}) {
		t.Fatalf("expected [1 2 3], got %T %#v", r[6], r[6])
	}
}

func TestTransactionsAuthorizerAndReadOnlyConcurrency(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "tx.db")
	db, err := Open(ctx, dbPath, OpenOptions{})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer db.Close()

	_, _ = db.Query(ctx, "PRAGMA journal_mode = WAL")
	_, err = db.Execute(ctx, "CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL)")
	if err != nil {
		t.Fatalf("CREATE items: %v", err)
	}

	// Authorizer must reject raw BEGIN and ATTACH
	if _, err := db.Execute(ctx, "BEGIN"); err == nil {
		t.Fatal("expected BEGIN to be rejected by authorizer")
	}
	if _, err := db.Execute(ctx, "ATTACH DATABASE ':memory:' AS other"); err == nil {
		t.Fatal("expected ATTACH to be rejected by authorizer")
	}

	// Transaction commit
	results, err := db.Transaction(ctx, []Statement{
		{SQL: "INSERT INTO items(name) VALUES (?)", Args: []any{"one"}},
		{SQL: "INSERT INTO items(name) VALUES (?)", Args: []any{"two"}},
	})
	if err != nil {
		t.Fatalf("Transaction commit: %v", err)
	}
	if len(results) != 2 || results[1].LastInsertID != 2 {
		t.Fatalf("unexpected tx results: %+v", results)
	}

	// Transaction rollback on unique constraint -> verify *Error primary & extended code
	_, err = db.Transaction(ctx, []Statement{
		{SQL: "INSERT INTO items(name) VALUES (?)", Args: []any{"three"}},
		{SQL: "INSERT INTO items(name) VALUES (?)", Args: []any{"one"}},
	})
	if err == nil {
		t.Fatal("expected unique violation error")
	}
	var se *Error
	if !errors.As(err, &se) || se.Code != 19 { // SQLITE_CONSTRAINT = 19
		t.Fatalf("expected *sqlite.Error with Code 19, got %T %v", err, err)
	}

	// TransactionFunc commit & rollback
	err = db.TransactionFunc(ctx, func(tx *Tx) error {
		rows, err := tx.Query("SELECT COUNT(*) FROM items")
		if err != nil {
			return err
		}
		if rows.Values[0][0] != int64(2) {
			t.Fatalf("expected 2 rows after rollback, got %v", rows.Values[0][0])
		}
		_, err = tx.Execute("INSERT INTO items(name) VALUES (?)", "three")
		return err
	})
	if err != nil {
		t.Fatalf("TransactionFunc: %v", err)
	}

	// Concurrent read-only connections in WAL mode
	ro1, err := Open(ctx, dbPath, OpenOptions{ReadOnly: true, BusyTimeout: time.Second})
	if err != nil {
		t.Fatalf("Open RO1: %v", err)
	}
	defer ro1.Close()

	if _, err := ro1.Execute(ctx, "INSERT INTO items(name) VALUES ('bad')"); err == nil {
		t.Fatal("expected write on ReadOnly connection to fail")
	}

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 20 {
				rows, err := ro1.Query(ctx, "SELECT COUNT(*) FROM items")
				if err != nil || len(rows.Values) != 1 || rows.Values[0][0] != int64(3) {
					t.Errorf("concurrent read failed: rows=%#v err=%v", rows, err)
					return
				}
			}
		}()
	}
	wg.Wait()
}
