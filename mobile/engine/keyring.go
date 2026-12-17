package godwitmobile

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/godwit-email/godwit/core"
)

// ErrSecretNotFoundCode must be returned (or contained in the error message)
// by KeyringBridge.Get / Delete when an entry does not exist in native storage.
const ErrSecretNotFoundCode = "GODWIT_SECRET_NOT_FOUND"

// KeyringBridge is implemented natively by iOS Keychain (Swift) and Android
// Keystore / EncryptedSharedPreferences (Kotlin).
type KeyringBridge interface {
	Get(service string, user string) (string, error)
	Set(service string, user string, secret string) error
	Delete(service string, user string) error
}

// NotifierBridge is implemented natively by UNUserNotificationCenter (iOS) and
// NotificationManager (Android) to post local notifications for new mail.
type NotifierBridge interface {
	NotifyNewMail(accountID int64, messageID int64, sender string, subject string, snippet string)
}

// atomicKeyringProxy delegates to the active Engine's core.Keyring so that
// core.Options.Keyring's process-wide CompareAndSwap stays wired even across
// Engine restarts or multiple test instances in the same process.
type atomicKeyringProxy struct {
	impl atomic.Pointer[core.Keyring]
}

func (p *atomicKeyringProxy) set(k core.Keyring) {
	p.impl.Store(&k)
}

func (p *atomicKeyringProxy) current() core.Keyring {
	if k := p.impl.Load(); k != nil {
		return *k
	}
	return defaultMemKeyring
}

func (p *atomicKeyringProxy) Get(service, user string) (string, error) {
	return p.current().Get(service, user)
}

func (p *atomicKeyringProxy) Set(service, user, secret string) error {
	return p.current().Set(service, user, secret)
}

func (p *atomicKeyringProxy) Delete(service, user string) error {
	return p.current().Delete(service, user)
}

var (
	defaultMemKeyring  = newMemoryKeyring()
	globalKeyringProxy = &atomicKeyringProxy{}
)

// bridgeKeyring adapts a gomobile KeyringBridge to core.Keyring.
type bridgeKeyring struct {
	mu     sync.Mutex
	bridge KeyringBridge
}

func newBridgeKeyring(b KeyringBridge) core.Keyring {
	if b == nil {
		return newMemoryKeyring()
	}
	return &bridgeKeyring{bridge: b}
}

func isNotFoundBridgeError(err error) bool {
	if err == nil {
		return false
	}
	return strings.Contains(err.Error(), ErrSecretNotFoundCode)
}

func (k *bridgeKeyring) Get(service, user string) (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	v, err := k.bridge.Get(service, user)
	if isNotFoundBridgeError(err) {
		return "", core.ErrSecretNotFound
	}
	return v, err
}

func (k *bridgeKeyring) Set(service, user, secret string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.bridge.Set(service, user, secret)
}

func (k *bridgeKeyring) Delete(service, user string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	err := k.bridge.Delete(service, user)
	if isNotFoundBridgeError(err) {
		return core.ErrSecretNotFound
	}
	return err
}

// memoryKeyring is a concurrency-safe in-memory keyring used only when a test
// or headless harness starts Engine with a nil KeyringBridge.
type memoryKeyring struct {
	mu   sync.RWMutex
	data map[string]string
}

func newMemoryKeyring() *memoryKeyring {
	return &memoryKeyring{data: make(map[string]string)}
}

func (m *memoryKeyring) key(service, user string) string {
	return service + "\x00" + user
}

func (m *memoryKeyring) Get(service, user string) (string, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	v, ok := m.data[m.key(service, user)]
	if !ok {
		return "", core.ErrSecretNotFound
	}
	return v, nil
}

func (m *memoryKeyring) Set(service, user, secret string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data[m.key(service, user)] = secret
	return nil
}

func (m *memoryKeyring) Delete(service, user string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := m.key(service, user)
	if _, ok := m.data[k]; !ok {
		return core.ErrSecretNotFound
	}
	delete(m.data, k)
	return nil
}

const seedKeyringFilename = ".seed-keyring.json"

type seedKeyringEntry struct {
	Service string `json:"service"`
	User    string `json:"user"`
	Secret  string `json:"secret"`
}

// consumeSeedKeyring imports a one-time staged credential bundle from
// <dataDir>/.seed-keyring.json into the native KeyringBridge (Android Keystore
// / iOS Keychain), then overwrites and deletes the staged file before core.New
// opens the database.
func consumeSeedKeyring(dataDir string, kr core.Keyring) error {
	seedPath := filepath.Join(dataDir, seedKeyringFilename)
	raw, err := os.ReadFile(seedPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	var entries []seedKeyringEntry
	if err := json.Unmarshal(raw, &entries); err != nil {
		return fmt.Errorf("parse %s: %w", seedKeyringFilename, err)
	}
	for _, entry := range entries {
		if entry.Service == "" || entry.User == "" {
			continue
		}
		if err := kr.Set(entry.Service, entry.User, entry.Secret); err != nil {
			return fmt.Errorf("store %s/%s: %w", entry.Service, entry.User, err)
		}
	}
	if len(raw) > 0 {
		zeros := make([]byte, len(raw))
		_ = os.WriteFile(seedPath, zeros, 0o600)
	}
	if err := os.Remove(seedPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("remove %s: %w", seedKeyringFilename, err)
	}
	return nil
}
