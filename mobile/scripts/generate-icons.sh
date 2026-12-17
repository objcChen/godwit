#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
SRC_ICON="${ROOT_DIR}/assets/icon.png"

if [[ ! -f "${SRC_ICON}" ]]; then
  echo "ERROR: Source icon not found at ${SRC_ICON}" >&2
  exit 1
fi

IOS_ICON_DIR="${ROOT_DIR}/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset"
ANDROID_RES_DIR="${ROOT_DIR}/mobile/android/app/src/main/res"

if [[ -d "${IOS_ICON_DIR}" ]]; then
  echo "Generating iOS AppIcon from ${SRC_ICON}..."
  sips -z 1024 1024 "${SRC_ICON}" --out "${IOS_ICON_DIR}/AppIcon-512@2x.png" >/dev/null
  cat > "${IOS_ICON_DIR}/Contents.json" <<'EOF'
{
  "images": [
    {
      "filename": "AppIcon-512@2x.png",
      "idiom": "universal",
      "platform": "ios",
      "size": "1024x1024"
    }
  ],
  "info": {
    "author": "xcode",
    "version": 1
  }
}
EOF
fi

if [[ -d "${ANDROID_RES_DIR}" ]]; then
  echo "Generating Android mipmap launcher icons from ${SRC_ICON}..."
  declare -a DENSITIES=(
    "mdpi:48:108"
    "hdpi:72:162"
    "xhdpi:96:216"
    "xxhdpi:144:324"
    "xxxhdpi:192:432"
  )
  for entry in "${DENSITIES[@]}"; do
    IFS=":" read -r density legacy_px fg_px <<< "${entry}"
    dir="${ANDROID_RES_DIR}/mipmap-${density}"
    mkdir -p "${dir}"
    sips -z "${legacy_px}" "${legacy_px}" "${SRC_ICON}" --out "${dir}/ic_launcher.png" >/dev/null
    sips -z "${legacy_px}" "${legacy_px}" "${SRC_ICON}" --out "${dir}/ic_launcher_round.png" >/dev/null
    sips -z "${fg_px}" "${fg_px}" "${SRC_ICON}" --out "${dir}/ic_launcher_foreground.png" >/dev/null
  done
fi

echo "Icons generated successfully."
