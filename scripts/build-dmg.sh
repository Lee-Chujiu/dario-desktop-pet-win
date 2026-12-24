#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="DarioPet"
VERSION="$(node -p "require('${ROOT_DIR}/src-tauri/tauri.conf.json').version")"
ARCH="$(uname -m)"
if [[ "$ARCH" == "arm64" ]]; then
  ARCH_LABEL="aarch64"
else
  ARCH_LABEL="$ARCH"
fi

APP_PATH="${ROOT_DIR}/src-tauri/target/release/bundle/macos/${APP_NAME}.app"
HOOK_BIN="${ROOT_DIR}/src-tauri/target/release/dario-hook"
DMG_DIR="${ROOT_DIR}/src-tauri/target/release/bundle/dmg"
DMG_OUT="${DMG_DIR}/${APP_NAME}_${VERSION}_${ARCH_LABEL}.dmg"

SKIP_BUILD=false
if [[ "${1:-}" == "--skip-build" ]]; then
  SKIP_BUILD=true
fi

if [[ "$SKIP_BUILD" == false || ! -d "$APP_PATH" || ! -f "$HOOK_BIN" ]]; then
  echo "==> [1/4] 编译 dario-hook 与 ${APP_NAME}.app ..."
  (cd "${ROOT_DIR}/src-tauri" && cargo build --release --bin dario-hook)
  (cd "${ROOT_DIR}" && npm run tauri:build -- --bundles app)
else
  echo "==> [1/4] 复用最新 release 构建产物 (--skip-build)"
fi

echo "==> [2/4] 注入 dario-hook 并对 ${APP_NAME}.app 执行完整 ad-hoc 签名 ..."
cp "${HOOK_BIN}" "${APP_PATH}/Contents/MacOS/dario-hook"
chmod +x "${APP_PATH}/Contents/MacOS/dario-hook"
codesign --force --deep --sign - "${APP_PATH}"
codesign --verify --deep --strict "${APP_PATH}"

echo "==> [3/4] 组装 DMG 目录并生成压缩镜像 ..."
STAGING_DIR="$(mktemp -d "/tmp/${APP_NAME}-dmg-XXXXXX")"
RW_DMG="/tmp/${APP_NAME}_rw_$$.dmg"
trap 'rm -rf "${STAGING_DIR}" "${RW_DMG}"' EXIT

ditto "${APP_PATH}" "${STAGING_DIR}/${APP_NAME}.app"
ln -s /Applications "${STAGING_DIR}/Applications"

if [[ -f "${APP_PATH}/Contents/Resources/${APP_NAME}.icns" ]]; then
  cp "${APP_PATH}/Contents/Resources/${APP_NAME}.icns" "${STAGING_DIR}/.VolumeIcon.icns"
fi

mkdir -p "${DMG_DIR}"
rm -f "${DMG_OUT}" "${RW_DMG}"

hdiutil create \
  -volname "${APP_NAME}" \
  -srcfolder "${STAGING_DIR}" \
  -fs HFS+ \
  -fsargs "-c c=64,a=16,e=16" \
  -format UDRW \
  -ov "${RW_DMG}"

# 为挂载卷启用自定义图标标记（若存在 SetFile 工具）
if command -v SetFile >/dev/null 2>&1 && [[ -f "${STAGING_DIR}/.VolumeIcon.icns" ]]; then
  MOUNT_DIR="$(mktemp -d "/tmp/${APP_NAME}-mnt-XXXXXX")"
  hdiutil attach "${RW_DMG}" -mountpoint "${MOUNT_DIR}" -nobrowse -quiet
  SetFile -a C "${MOUNT_DIR}" || true
  SetFile -a V "${MOUNT_DIR}/.VolumeIcon.icns" || true
  hdiutil detach "${MOUNT_DIR}" -quiet
  rmdir "${MOUNT_DIR}" || true
fi

hdiutil convert "${RW_DMG}" -format UDZO -imagekey zlib-level=9 -o "${DMG_OUT}" -ov

echo "==> [4/4] 校验 DMG 完整性 ..."
hdiutil verify "${DMG_OUT}"
ls -lh "${DMG_OUT}"
echo "✅ 打包完成: ${DMG_OUT}"
