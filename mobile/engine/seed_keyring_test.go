package godwitmobile

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestConsumeSeedKeyring(t *testing.T) {
	dir := t.TempDir()
	seedPath := filepath.Join(dir, seedKeyringFilename)
	entries := []seedKeyringEntry{
		{Service: "godwit", User: "inst/account:1", Secret: "pass-one"},
		{Service: "godwit", User: "inst/account:9", Secret: "oauth-refresh-token"},
		{Service: "godwit", User: "inst/model:1", Secret: "sk-test-key"},
	}
	b, err := json.Marshal(entries)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(seedPath, b, 0o600); err != nil {
		t.Fatal(err)
	}

	kr := newMemoryKeyring()
	if err := consumeSeedKeyring(dir, kr); err != nil {
		t.Fatalf("consumeSeedKeyring failed: %v", err)
	}
	if _, err := os.Stat(seedPath); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be deleted after import, stat err=%v", seedPath, err)
	}
	for _, want := range entries {
		got, err := kr.Get(want.Service, want.User)
		if err != nil || got != want.Secret {
			t.Fatalf("kr.Get(%q, %q) = (%q, %v), want (%q, nil)", want.Service, want.User, got, err, want.Secret)
		}
	}
	// Running again when absent is a no-op.
	if err := consumeSeedKeyring(dir, kr); err != nil {
		t.Fatalf("second consumeSeedKeyring failed: %v", err)
	}
}
