#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
MOBILE_DIR="${ROOT_DIR}/mobile"
CAP_DIR="${MOBILE_DIR}/capacitor"
IOS_DIR="${MOBILE_DIR}/ios"
ARTIFACTS_DIR="${MOBILE_DIR}/artifacts"

export PATH="$HOME/.rbenv/shims:/opt/homebrew/bin:$PATH"

SKIP_SYNC=0
CHECK_DEVICE=1

for arg in "$@"; do
  case "$arg" in
    --skip-sync) SKIP_SYNC=1 ;;
    --no-device-check) CHECK_DEVICE=0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

XCFRAMEWORK_SRC="${ARTIFACTS_DIR}/GodwitCore.xcframework"
if [[ ! -d "${XCFRAMEWORK_SRC}" ]]; then
  echo "ERROR: ${XCFRAMEWORK_SRC} not found. Run mobile/scripts/build-engine.sh first." >&2
  exit 1
fi

# Keep local vendored copy for CocoaPods local podspec
mkdir -p "${IOS_DIR}/App/Frameworks"
rm -rf "${IOS_DIR}/App/Frameworks/GodwitCore.xcframework"
cp -R "${XCFRAMEWORK_SRC}" "${IOS_DIR}/App/Frameworks/GodwitCore.xcframework"

if [[ "${SKIP_SYNC}" -eq 0 ]]; then
  if [[ ! -d "${MOBILE_DIR}/app/dist" ]]; then
    echo "ERROR: ${MOBILE_DIR}/app/dist not found. Build mobile/app first." >&2
    exit 1
  fi
  if [[ ! -x "${CAP_DIR}/node_modules/.bin/cap" ]]; then
    echo "==> Installing Capacitor dependencies..."
    (cd "${CAP_DIR}" && (mise exec -- bun install || npm install --no-audit --no-fund))
  fi
  echo "==> Syncing Capacitor web assets & CocoaPods into iOS..."
  (cd "${CAP_DIR}" && ./node_modules/.bin/cap sync ios)
fi

cd "${IOS_DIR}/App"

if [[ ! -d "App.xcworkspace" ]]; then
  echo "==> Running pod install..."
  pod install
fi

DERIVED_SIM="${IOS_DIR}/build/DerivedData-sim"
echo "==> Building iOS Simulator .app (iphonesimulator)..."
xcodebuild \
  -workspace App.xcworkspace \
  -scheme App \
  -configuration Debug \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "${DERIVED_SIM}" \
  CODE_SIGNING_ALLOWED=NO \
  build

SIM_APP="${DERIVED_SIM}/Build/Products/Debug-iphonesimulator/App.app"
if [[ ! -d "${SIM_APP}" ]]; then
  echo "ERROR: Expected Simulator app not found at ${SIM_APP}" >&2
  exit 1
fi

mkdir -p "${ARTIFACTS_DIR}"
rm -rf "${ARTIFACTS_DIR}/Godwit-iphonesimulator.app"
cp -R "${SIM_APP}" "${ARTIFACTS_DIR}/Godwit-iphonesimulator.app"
echo "==> Built iOS Simulator app: ${ARTIFACTS_DIR}/Godwit-iphonesimulator.app"

if [[ "${CHECK_DEVICE}" -eq 1 ]]; then
  DERIVED_DEV="${IOS_DIR}/build/DerivedData-iphoneos"
  echo "==> Verifying iOS Device Release build (iphoneos, CODE_SIGNING_ALLOWED=NO)..."
  xcodebuild \
    -workspace App.xcworkspace \
    -scheme App \
    -configuration Release \
    -sdk iphoneos \
    -destination 'generic/platform=iOS' \
    -derivedDataPath "${DERIVED_DEV}" \
    CODE_SIGNING_ALLOWED=NO \
    build
  echo "==> iOS Device Release build verified cleanly."
fi
