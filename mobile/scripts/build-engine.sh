#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
MOBILE_DIR="${ROOT_DIR}/mobile"
ENGINE_DIR="${MOBILE_DIR}/engine"
ARTIFACTS_DIR="${MOBILE_DIR}/artifacts"

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/27.1.12297006}"
export JAVA_HOME="${JAVA_HOME:-$HOME/Library/Java/JavaVirtualMachines/jbr-17.0.12/Contents/Home}"
export PATH="$JAVA_HOME/bin:$HOME/go/bin:/opt/homebrew/bin:$PATH"

BUILD_IOS=1
BUILD_ANDROID=1

for arg in "$@"; do
  case "$arg" in
    --ios-only) BUILD_ANDROID=0 ;;
    --android-only) BUILD_IOS=0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

mkdir -p "${ARTIFACTS_DIR}"

if command -v mise >/dev/null 2>&1; then
  GO_BIN="mise exec -- go"
  GOMOBILE_BIN="$(mise exec -- command -v gomobile 2>/dev/null || true)"
else
  GO_BIN="go"
  GOMOBILE_BIN="$(command -v gomobile 2>/dev/null || true)"
fi

if [[ -z "${GOMOBILE_BIN}" || ! -x "${GOMOBILE_BIN}" ]]; then
  echo "Installing gomobile..."
  eval "${GO_BIN} install golang.org/x/mobile/cmd/gomobile@latest"
  eval "${GO_BIN} install golang.org/x/mobile/cmd/gobind@latest"
  if command -v mise >/dev/null 2>&1; then
    GOMOBILE_BIN="$(mise exec -- command -v gomobile 2>/dev/null || echo "$HOME/go/bin/gomobile")"
  else
    GOMOBILE_BIN="$(command -v gomobile 2>/dev/null || echo "$HOME/go/bin/gomobile")"
  fi
fi

# Determine bindable package relative to mobile/engine (defaults to ./godwitmobile if present, else .)
PKG_PATH="."
if [[ -d "${ENGINE_DIR}/godwitmobile" ]]; then
  PKG_PATH="./godwitmobile"
fi

cd "${ENGINE_DIR}"

if [[ "${BUILD_IOS}" -eq 1 ]]; then
  echo "==> Building iOS XCFramework (${ARTIFACTS_DIR}/GodwitCore.xcframework)..."
  rm -rf "${ARTIFACTS_DIR}/GodwitCore.xcframework"
  if command -v mise >/dev/null 2>&1; then
    mise exec -- "${GOMOBILE_BIN}" bind -v -target=ios,iossimulator -tags fts5 \
      -o "${ARTIFACTS_DIR}/GodwitCore.xcframework" "${PKG_PATH}"
  else
    "${GOMOBILE_BIN}" bind -v -target=ios,iossimulator -tags fts5 \
      -o "${ARTIFACTS_DIR}/GodwitCore.xcframework" "${PKG_PATH}"
  fi
fi

if [[ "${BUILD_ANDROID}" -eq 1 ]]; then
  echo "==> Building Android AAR (${ARTIFACTS_DIR}/godwitcore.aar)..."
  rm -f "${ARTIFACTS_DIR}/godwitcore.aar" "${ARTIFACTS_DIR}/godwitcore-sources.jar"
  if command -v mise >/dev/null 2>&1; then
    mise exec -- "${GOMOBILE_BIN}" bind -v -target=android/arm64,android/amd64 -androidapi 26 -tags fts5 \
      -o "${ARTIFACTS_DIR}/godwitcore.aar" "${PKG_PATH}"
  else
    "${GOMOBILE_BIN}" bind -v -target=android/arm64,android/amd64 -androidapi 26 -tags fts5 \
      -o "${ARTIFACTS_DIR}/godwitcore.aar" "${PKG_PATH}"
  fi
fi

echo "==> Engine artifacts ready in ${ARTIFACTS_DIR}:"
ls -lh "${ARTIFACTS_DIR}"
