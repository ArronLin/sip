#!/usr/bin/env bash
# [INPUT]: depends on nsh 0.9+, gh CLI (logged in as joeseesun), python3, and signing keys in ~/.config/sip-release-keys/
# [OUTPUT]: builds signed NSH OTA hot-update packages (.nshpkg) or full macOS releases (.tar.gz + zstd binary diff patches + signed DMG installer), writes signed latest.json + latest.json.sig, and publishes to GitHub Releases (joeseesun/sip)
# [POS]: One-command dual-track incremental release pipeline in scripts/
# [PROTOCOL]: Update this header on change, then check GEMINI.md
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.99.1}"

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

KEY_DIR="${SIP_KEY_DIR:-$HOME/.config/sip-release-keys}"
REPO="${SIP_GH_REPO:-joeseesun/sip}"
ARCHIVE_DIR="$KEY_DIR/archives"
OUT_DIR="$ROOT_DIR/.nsh/release-out"

MODE="${1:-}"
DRY_RUN="0"
for arg in "$@"; do
  if [[ "$arg" == "--dry-run" ]]; then
    DRY_RUN="1"
  fi
done

usage() {
  cat <<'EOF'
Sip · 细品 双轨增量发布脚本 (GitHub Releases: joeseesun/sip)

用法:
  1. 仅更新 TSX / 界面 / 交互（秒级几百 KB 增量热更新，无需重新打包原生 App）:
     ./scripts/release.sh ota "优化侧栏样式与修复 AI Markdown 渲染" [--dry-run]

  2. 更新 Rust 原生代码或 NSH Runtime（自动对比上版本生成 zstd 差分补丁 + 全量包 + OTA 包）:
     ./scripts/release.sh app 0.2.0 "新增本地推荐引擎与原生毛玻璃升级" [--dry-run]

密钥目录: ~/.config/sip-release-keys/ (root.secret / release.secret / release.cert / update.secret)
EOF
}

if [[ "$MODE" != "ota" && "$MODE" != "app" ]]; then
  usage
  exit 1
fi

for f in "$KEY_DIR/release.secret" "$KEY_DIR/release.cert" "$KEY_DIR/update.secret"; do
  if [[ ! -f "$f" ]]; then
    echo "❌ 缺少签名文件：$f" >&2
    exit 1
  fi
done

mkdir -p "$ARCHIVE_DIR"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

read_json_field() {
  python3 -c "import json; d=json.load(open('nsh.json')); print(d.get('$1',''))"
}

CUR_VER="$(read_json_field version)"
CUR_BUILD="$(read_json_field build)"

if [[ "$MODE" == "ota" ]]; then
  NOTES="${2:-增量热更新}"
  if [[ "$NOTES" == "--dry-run" ]]; then NOTES="增量热更新"; fi
  NEW_VER="$CUR_VER"
  NEW_BUILD="$((CUR_BUILD + 1))"
  TAG="v${NEW_VER}-ota.${NEW_BUILD}"
else
  NEW_VER="${2:-}"
  NOTES="${3:-新版本发布}"
  if [[ -z "$NEW_VER" || "$NEW_VER" == "--dry-run" ]]; then
    echo "❌ app 模式必须提供新版本号，例如：./scripts/release.sh app 0.2.0 \"更新说明\"" >&2
    exit 1
  fi
  if [[ "$NOTES" == "--dry-run" ]]; then NOTES="版本 v${NEW_VER} 更新"; fi
  NEW_BUILD="$((CUR_BUILD + 1))"
  TAG="v${NEW_VER}"
fi

echo "==> 准备发布 [$MODE]：version=$NEW_VER build=$NEW_BUILD tag=$TAG (dry_run=$DRY_RUN)"

if [[ "$DRY_RUN" == "0" ]]; then
  if [[ "$MODE" == "app" && "$CUR_VER" == "$NEW_VER" && -n "$CUR_BUILD" ]]; then
    # Allow pre-bumped nsh.json when releasing exact version from a tagged commit
    NEW_BUILD="$CUR_BUILD"
  fi
  # Persist bumped version/build in nsh.json
  python3 - "$NEW_VER" "$NEW_BUILD" <<'PY'
import json, sys
ver, build = sys.argv[1], int(sys.argv[2])
with open("nsh.json", "r", encoding="utf-8") as f:
    data = json.load(f)
data["version"] = ver
data["build"] = build
with open("nsh.json", "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY
fi

NOTES_FILE="$OUT_DIR/CHANGES.md"
printf "%s\n" "$NOTES" > "$NOTES_FILE"

SIGN_ID="${SIP_SIGN_IDENTITY:-}"
if [[ -z "$SIGN_ID" ]]; then
  SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -n 1 || true)"
fi

BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
PKG_FILE="$OUT_DIR/ai.qiaomu.sip-${NEW_BUILD}.nshpkg"

echo "==> 1/3 构建并签名 TSX 增量热更新包 (.nshpkg)..."
nsh publish \
  --key "$KEY_DIR/release.secret" \
  --cert "$KEY_DIR/release.cert" \
  --app-version "$NEW_VER" \
  --build "$NEW_BUILD" \
  -o "$PKG_FILE"

MANIFEST_ARGS=(
  --package "$PKG_FILE"
  --key "$KEY_DIR/update.secret"
  --notes "$NOTES_FILE"
  --base-url "$BASE_URL"
  -o "$OUT_DIR"
)

ARCHIVES=()
if [[ "$MODE" == "app" ]]; then
  echo "==> 2/3 打包 macOS 原生应用与 DMG 安装镜像..."
  PKG_SIGN_ARGS=()
  if [[ -n "$SIGN_ID" ]]; then
    echo "    ↳ 使用签名身份：$SIGN_ID"
    PKG_SIGN_ARGS+=(--sign "$SIGN_ID")
  else
    echo "    ↳ 未检测到 Developer ID 证书，使用 Ad-hoc 签名"
  fi
  nsh package --target macos "${PKG_SIGN_ARGS[@]}" --app-version "$NEW_VER" --build "$NEW_BUILD"
  for arch_file in "$ROOT_DIR"/.nsh/out/Sip-"${NEW_VER}"-macos-*.tar.gz "$ROOT_DIR"/.nsh/out/Sip-"${NEW_VER}"-macos-*.zip; do
    if [[ -f "$arch_file" ]]; then
      cp "$arch_file" "$OUT_DIR/"
      ARCHIVES+=("$OUT_DIR/$(basename "$arch_file")")
    fi
  done
  if [[ -d "$ROOT_DIR/.nsh/out/Sip.app" ]]; then
    DMG_STAGE="$OUT_DIR/dmg-stage"
    DMG_VER_FILE="$OUT_DIR/Sip-${NEW_VER}-macos-arm64.dmg"
    DMG_LATEST_FILE="$OUT_DIR/Sip-macos-arm64.dmg"
    rm -rf "$DMG_STAGE"
    mkdir -p "$DMG_STAGE"
    cp -R "$ROOT_DIR/.nsh/out/Sip.app" "$DMG_STAGE/Sip.app"
    ln -s /Applications "$DMG_STAGE/Applications"
    hdiutil create -volname "Sip" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_VER_FILE" >/dev/null
    rm -rf "$DMG_STAGE"
    if [[ -n "$SIGN_ID" ]]; then
      codesign --force --sign "$SIGN_ID" --timestamp "$DMG_VER_FILE"
    fi
    cp "$DMG_VER_FILE" "$DMG_LATEST_FILE"
  fi
  # Attach previous archive(s) so NSH auto-generates tiny zstd binary diff patches!
  for prev in "$ARCHIVE_DIR"/Sip-*-macos-*.tar.gz "$ARCHIVE_DIR"/Sip-*-macos-*.zip; do
    if [[ -f "$prev" ]]; then
      echo "    ↳ 发现上一版本归档，自动生成 zstd 差分补丁：$(basename "$prev")"
      MANIFEST_ARGS+=(--previous "$prev")
    fi
  done
else
  echo "==> 2/3 跳过原生壳打包（纯 TSX OTA 增量热更新）"
fi

echo "==> 3/3 生成签名更新清单 (latest.json + latest.json.sig)..."
nsh update-manifest ${ARCHIVES[@]+"${ARCHIVES[@]}"} "${MANIFEST_ARGS[@]}"

RELEASE_BODY_FILE="$OUT_DIR/RELEASE_NOTES.md"
cp "$NOTES_FILE" "$RELEASE_BODY_FILE"
{
  printf "\n### SHA-256\n\n\`\`\`text\n"
  for asset in "$OUT_DIR"/Sip-*-macos-*.dmg "$OUT_DIR"/Sip-*-macos-*.tar.gz "$OUT_DIR"/Sip-*-macos-*.patch "$OUT_DIR"/*.nshpkg; do
    if [[ -f "$asset" ]]; then
      shasum -a 256 "$asset" | awk -v name="$(basename "$asset")" '{print $1 "  " name}'
    fi
  done
  printf "\`\`\`\n"
} >> "$RELEASE_BODY_FILE"

echo "==> 发布产物列表："
ls -lh "$OUT_DIR"

if [[ "$DRY_RUN" == "1" ]]; then
  echo "✅ Dry-run 完成，未上传 GitHub Release，未修改 nsh.json。"
  exit 0
fi

# Save latest macOS archives for next release's binary diff patch
if [[ "$MODE" == "app" && ${#ARCHIVES[@]} -gt 0 ]]; then
  rm -f "$ARCHIVE_DIR"/Sip-*-macos-*.tar.gz "$ARCHIVE_DIR"/Sip-*-macos-*.zip
  for a in "${ARCHIVES[@]}"; do
    cp "$a" "$ARCHIVE_DIR/"
  done
fi

if ! gh repo view "$REPO" >/dev/null 2>&1; then
  echo "==> 仓库 $REPO 尚不存在，自动创建公开仓库用于承载 Releases 更新源..."
  gh repo create "$REPO" --public --description "Sip · 细品 — Native AI Information Learning Client (Releases & OTA Updates)"
fi

UPLOAD_FILES=()
for f in "$OUT_DIR"/*; do
  base="$(basename "$f")"
  [[ "$base" == "CHANGES.md" || "$base" == "RELEASE_NOTES.md" ]] && continue
  UPLOAD_FILES+=("$f")
done

if [[ -n "$(git status --porcelain nsh.json 2>/dev/null || true)" ]]; then
  echo "==> 提交 nsh.json 版本号更新到 Git 并推送..."
  git add nsh.json
  git commit -m "chore(release): bump version to ${NEW_VER} (build ${NEW_BUILD})"
  git push
fi

echo "==> 上传到 GitHub Release: $REPO ($TAG)..."
gh release create "$TAG" "${UPLOAD_FILES[@]}" \
  --repo "$REPO" \
  --title "Sip · 细品 ${TAG}" \
  --notes-file "$RELEASE_BODY_FILE"

echo "🎉 发布完成！客户端将在下次启动或点击「检查增量更新」时自动拉取 ${TAG}。"
