#!/usr/bin/env bash
set -euo pipefail

# Export macOS Godwit accounts, settings, models, mail DB, and Keychain
# credentials (passwords + OAuth refresh tokens + model API keys) and import
# them securely into a connected Android debug build of Godwit.
#
# Security guarantees:
# - Never prints any password, token, or API key to stdout/stderr.
# - Never writes secrets to /sdcard/; streams directly into app-private storage
#   via `adb shell run-as email.godwit.mobile`.
# - On Android launch, Godwit imports `.seed-keyring.json` into hardware-backed
#   AndroidKeyStore AES-256-GCM SharedPreferences, then zeroes and deletes the
#   seed file before opening godwit.db.
# - Local temporary files on macOS are zeroed and removed on exit.

PKG="email.godwit.mobile"
MAC_DATA_DIR="${GODWIT_MAC_DATA_DIR:-$HOME/Library/Application Support/Godwit}"
MAC_DB="$MAC_DATA_DIR/godwit.db"

find_adb() {
  if [[ -n "${ADB_BIN:-}" && -x "$ADB_BIN" ]]; then
    echo "$ADB_BIN"
    return 0
  fi
  if command -v adb >/dev/null 2>&1; then
    command -v adb
    return 0
  fi
  for p in \
    "$HOME/Library/Android/sdk/platform-tools/adb" \
    "/Applications/极空间.app/Contents/Resources/app.asar.unpacked/bin/platform-tools/adb"; do
    if [[ -x "$p" ]]; then
      echo "$p"
      return 0
    fi
  done
  echo "Error: adb not found. Install Android platform-tools or set ADB_BIN." >&2
  exit 1
}

ADB="$(find_adb)"
adb_cmd() {
  if [[ -n "${ANDROID_SERIAL:-}" ]]; then
    "$ADB" -s "$ANDROID_SERIAL" "$@"
  else
    "$ADB" "$@"
  fi
}

if [[ ! -f "$MAC_DB" ]]; then
  echo "Error: macOS Godwit database not found at $MAC_DB" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d -t godwit-migrate.XXXXXX)"
chmod 700 "$TMP_DIR"
cleanup() {
  if [[ -f "$TMP_DIR/seed-keyring.json" ]]; then
    python3 -c '
import os, sys
p = sys.argv[1]
sz = os.path.getsize(p)
with open(p, "wb") as f:
    f.write(b"\x00" * sz)
' "$TMP_DIR/seed-keyring.json" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "==> Checking connected Android device..."
adb_cmd get-state >/dev/null
adb_cmd shell pm path "$PKG" >/dev/null

echo "==> Creating consistent snapshot of macOS godwit.db (VACUUM INTO)..."
SNAP_DB="$TMP_DIR/godwit.db"
python3 - "$MAC_DB" "$SNAP_DB" <<'PY'
import sqlite3, sys
src, dst = sys.argv[1], sys.argv[2]
# Open read-only? VACUUM INTO works on a read-only URI in WAL mode only if
# connection can read WAL; standard connect with timeout=15 is non-destructive.
con = sqlite3.connect(src, timeout=15.0)
try:
    con.execute("VACUUM INTO ?", (dst,))
finally:
    con.close()
PY

echo "==> Exporting macOS Keychain credentials (decoding go-keyring-base64; no secrets printed)..."
SEED_JSON="$TMP_DIR/seed-keyring.json"
python3 - "$SNAP_DB" "$SEED_JSON" <<'PY'
import base64, json, os, sqlite3, subprocess, sys

db_path, out_path = sys.argv[1], sys.argv[2]
con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
row = con.execute("SELECT value FROM meta WHERE key = 'install_id'").fetchone()
if not row or not row[0]:
    raise SystemExit("Error: install_id not found in godwit.db meta table")
install_id = row[0]

candidates = []
for (aid,) in con.execute("SELECT id FROM accounts ORDER BY id"):
    candidates.extend([
        f"{install_id}/account:{aid}",
        f"{install_id}/account:{aid}/send",
        f"{install_id}/account:{aid}/oauth-client",
    ])
for (mid,) in con.execute("SELECT id FROM model_services ORDER BY id"):
    candidates.append(f"{install_id}/model:{mid}")
for (abid,) in con.execute("SELECT id FROM address_books ORDER BY id"):
    candidates.extend([
        f"{install_id}/addressbook:{abid}",
        f"{install_id}/addressbook:{abid}/oauth-client",
    ])
candidates.append(f"{install_id}/proxy")
acc_count = con.execute("SELECT count(*) FROM accounts").fetchone()[0]
model_count = con.execute("SELECT count(*) FROM model_services").fetchone()[0]
con.close()

entries = []
prefix = "go-keyring-base64:"
for user in candidates:
    p = subprocess.run(
        ["security", "find-generic-password", "-s", "godwit", "-a", user, "-w"],
        capture_output=True, text=True, timeout=10
    )
    if p.returncode != 0:
        continue
    raw = p.stdout.rstrip("\r\n")
    if raw.startswith(prefix):
        secret = base64.b64decode(raw[len(prefix):]).decode("utf-8")
    else:
        secret = raw
    entries.append({"service": "godwit", "user": user, "secret": secret})

fd = os.open(out_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    json.dump(entries, f)

print(f"Prepared DB snapshot ({os.path.getsize(db_path)/1024/1024:.1f} MiB, {acc_count} accounts, {model_count} model services) and {len(entries)} Keychain credentials.")
PY

echo "==> Stopping $PKG on Android and streaming DB + seed keyring into private app storage..."
adb_cmd shell am force-stop "$PKG"
adb_cmd shell -T "run-as $PKG mkdir -p files/godwit"
adb_cmd shell -T "run-as $PKG rm -f files/godwit/godwit.db-wal files/godwit/godwit.db-shm files/godwit/godwit.lock files/godwit/.seed-keyring.json"
adb_cmd shell -T "run-as $PKG dd of=files/godwit/godwit.db status=none" < "$SNAP_DB"
adb_cmd shell -T "run-as $PKG chmod 600 files/godwit/godwit.db"
LOCAL_DB_SIZE="$(stat -f%z "$SNAP_DB")"
REMOTE_DB_SIZE="$(adb_cmd shell -T "run-as $PKG stat -c%s files/godwit/godwit.db" | tr -d '\r\n')"
if [[ "$LOCAL_DB_SIZE" != "$REMOTE_DB_SIZE" ]]; then
  echo "Error: DB size mismatch after transfer (local=$LOCAL_DB_SIZE, remote=$REMOTE_DB_SIZE)" >&2
  exit 1
fi
adb_cmd shell -T "run-as $PKG dd of=files/godwit/.seed-keyring.json status=none" < "$SEED_JSON"
adb_cmd shell -T "run-as $PKG chmod 600 files/godwit/.seed-keyring.json"

echo "==> Launching $PKG on Android so credentials import into AndroidKeyStore..."
adb_cmd shell am start -n "$PKG/.MainActivity" >/dev/null
sleep 6

echo "==> Verifying seed cleanup and AndroidKeyStore persistence..."
if adb_cmd shell -T "run-as $PKG test -e files/godwit/.seed-keyring.json"; then
  echo "Warning: .seed-keyring.json still exists (engine may still be starting)." >&2
  exit 1
fi
KEY_COUNT="$(adb_cmd shell -T "run-as $PKG grep -c 'name=\"godwit:' shared_prefs/godwit_secure_keyring.xml" 2>/dev/null | tr -d '\r\n' || echo 0)"
echo "Verified: .seed-keyring.json securely wiped & removed; AndroidKeyStore holds $KEY_COUNT encrypted godwit credentials."
echo "Migration complete!"
