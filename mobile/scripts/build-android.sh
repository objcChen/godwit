#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
MOBILE_DIR="${ROOT_DIR}/mobile"
CAP_DIR="${MOBILE_DIR}/capacitor"
ANDROID_DIR="${MOBILE_DIR}/android"
ARTIFACTS_DIR="${MOBILE_DIR}/artifacts"

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/27.1.12297006}"
export JAVA_HOME="${JAVA_HOME:-$HOME/Library/Java/JavaVirtualMachines/jbr-17.0.12/Contents/Home}"
export PATH="$JAVA_HOME/bin:/opt/homebrew/bin:$PATH"

BUILD_TYPE="debug"
SKIP_SYNC=0

for arg in "$@"; do
  case "$arg" in
    --release) BUILD_TYPE="release" ;;
    --debug) BUILD_TYPE="debug" ;;
    --skip-sync) SKIP_SYNC=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

AAR_SRC="${ARTIFACTS_DIR}/godwitcore.aar"
if [[ ! -f "${AAR_SRC}" ]]; then
  echo "ERROR: ${AAR_SRC} not found. Run mobile/scripts/build-engine.sh first." >&2
  exit 1
fi

mkdir -p "${ANDROID_DIR}/app/libs"
cp -f "${AAR_SRC}" "${ANDROID_DIR}/app/libs/godwitcore.aar"

# Ensure local.properties points at ANDROID_HOME
printf "sdk.dir=%s\n" "${ANDROID_HOME}" > "${ANDROID_DIR}/local.properties"

if [[ "${SKIP_SYNC}" -eq 0 ]]; then
  if [[ ! -d "${MOBILE_DIR}/app/dist" ]]; then
    echo "ERROR: ${MOBILE_DIR}/app/dist not found. Build mobile/app first." >&2
    exit 1
  fi
  if [[ ! -x "${CAP_DIR}/node_modules/.bin/cap" ]]; then
    echo "==> Installing Capacitor dependencies..."
    (cd "${CAP_DIR}" && (mise exec -- bun install || npm install --no-audit --no-fund))
  fi
  echo "==> Syncing Capacitor web assets into Android..."
  (cd "${CAP_DIR}" && ./node_modules/.bin/cap sync android)
fi

echo "==> Building Android APK (${BUILD_TYPE})..."
cd "${ANDROID_DIR}"

# Forward shell HTTP(S) proxy into Gradle JVM when configured
PROXY_URL="${https_proxy:-${HTTPS_PROXY:-${http_proxy:-${HTTP_PROXY:-}}}}"
if [[ -n "${PROXY_URL}" ]]; then
  PROXY_HOSTPORT="${PROXY_URL#http://}"
  PROXY_HOSTPORT="${PROXY_HOSTPORT#https://}"
  PROXY_HOSTPORT="${PROXY_HOSTPORT%%/*}"
  PROXY_HOST="${PROXY_HOSTPORT%%:*}"
  PROXY_PORT="${PROXY_HOSTPORT##*:}"
  if [[ -n "${PROXY_HOST}" && -n "${PROXY_PORT}" && "${PROXY_HOST}" != "${PROXY_PORT}" ]]; then
    export GRADLE_OPTS="${GRADLE_OPTS:-} -Dhttp.proxyHost=${PROXY_HOST} -Dhttp.proxyPort=${PROXY_PORT} -Dhttps.proxyHost=${PROXY_HOST} -Dhttps.proxyPort=${PROXY_PORT}"
  fi
fi

if [[ "${BUILD_TYPE}" == "release" ]]; then
  ./gradlew assembleRelease --no-daemon
  APK_SRC="${ANDROID_DIR}/app/build/outputs/apk/release/app-release-unsigned.apk"
  [[ -f "${ANDROID_DIR}/app/build/outputs/apk/release/app-release.apk" ]] && APK_SRC="${ANDROID_DIR}/app/build/outputs/apk/release/app-release.apk"
  APK_OUT="${ARTIFACTS_DIR}/godwit-release.apk"
else
  ./gradlew assembleDebug --no-daemon
  APK_SRC="${ANDROID_DIR}/app/build/outputs/apk/debug/app-debug.apk"
  APK_OUT="${ARTIFACTS_DIR}/godwit-debug.apk"
fi

if [[ ! -f "${APK_SRC}" ]]; then
  echo "ERROR: Expected APK not found at ${APK_SRC}" >&2
  exit 1
fi

mkdir -p "${ARTIFACTS_DIR}"
cp -f "${APK_SRC}" "${APK_OUT}"

echo "==> Built Android APK: ${APK_OUT} ($(du -h "${APK_OUT}" | awk '{print $1}'))"
echo "==> Verifying APK contains web bundle and Go native libs..."
unzip -l "${APK_OUT}" | grep -E "(assets/public/index\.html|lib/.+/libgojni\.so)" || true
