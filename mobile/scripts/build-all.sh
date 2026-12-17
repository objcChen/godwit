#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
MOBILE_DIR="${ROOT_DIR}/mobile"

SKIP_ENGINE=0
SKIP_WEB=0
SKIP_ANDROID=0
SKIP_IOS=0

for arg in "$@"; do
  case "$arg" in
    --skip-engine) SKIP_ENGINE=1 ;;
    --skip-web) SKIP_WEB=1 ;;
    --skip-android) SKIP_ANDROID=1 ;;
    --skip-ios) SKIP_IOS=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

if [[ "${SKIP_ENGINE}" -eq 0 ]]; then
  echo "=== [1/4] Building Go mobile engine artifacts ==="
  "${SCRIPT_DIR}/build-engine.sh"
fi

if [[ "${SKIP_WEB}" -eq 0 ]]; then
  echo "=== [2/4] Building mobile web app ==="
  cd "${MOBILE_DIR}/app"
  if command -v mise >/dev/null 2>&1; then
    mise exec -- bun install --frozen-lockfile || mise exec -- bun install
    mise exec -- bun run build
  else
    bun install
    bun run build
  fi
fi

if [[ "${SKIP_ANDROID}" -eq 0 ]]; then
  echo "=== [3/4] Building Android APK ==="
  "${SCRIPT_DIR}/build-android.sh"
fi

if [[ "${SKIP_IOS}" -eq 0 ]]; then
  echo "=== [4/4] Building iOS Simulator .app & verifying iphoneos ==="
  "${SCRIPT_DIR}/build-ios.sh"
fi

echo "=== All mobile builds complete ==="
ls -lh "${MOBILE_DIR}/artifacts"
