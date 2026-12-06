#!/bin/sh
# 安装 douyinopencli-reimplement（抖音 CLI 网页端接口实现）及其配套 Skill。
# 支持 macOS / Linux。Windows 请用 Git Bash 或 WSL，或直接手动 clone 后运行 node bin/dy.js。
set -eu

usage() {
  cat <<'EOF'
Install douyinopencli-reimplement (dy) and its Skill.

Usage: ./scripts/install.sh [--bin-dir PATH] [--skills-dir PATH] [--force]

  --bin-dir PATH     可执行文件目录（默认 $HOME/.local/bin）
  --skills-dir PATH  Skill 父目录（默认 $HOME/.agents/skills）
  --force            覆盖已存在的安装
  -h, --help         显示帮助

Environment:
  DOUYIN_REIMPL_SKILLS_DIR  等价于 --skills-dir
  DOUYIN_REIMPL_BIN_DIR     等价于 --bin-dir
EOF
}

fail() { printf '%s\n' "Error: $*" >&2; exit 1; }

bin_dir=${DOUYIN_REIMPL_BIN_DIR:-${HOME:-}/.local/bin}
skills_dir=${DOUYIN_REIMPL_SKILLS_DIR:-${HOME:-}/.agents/skills}
force=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --bin-dir|--skills-dir)
      [ "$#" -ge 2 ] || fail "$1 requires a value"
      case "$1" in
        --bin-dir) bin_dir=$2 ;;
        --skills-dir) skills_dir=$2 ;;
      esac
      shift 2
      ;;
    --force) force=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

case "$0" in
  */*) self_dir=${0%/*} ;;
  *)   self_dir=. ;;
esac
src_dir=$(CDPATH= cd -- "$self_dir/.." && pwd)
[ -f "$src_dir/bin/dy.js" ] || fail "cannot find bin/dy.js under $src_dir"

NODE_BIN=""
find_node() {
  if command -v node >/dev/null 2>&1; then NODE_BIN=$(command -v node); return 0; fi
  if [ -x "${HOME:-}/.local/node/bin/node" ]; then NODE_BIN="${HOME:-}/.local/node/bin/node"; return 0; fi
  return 1
}

if ! find_node || ! "$NODE_BIN" -e 'const v=process.versions.node.split(".")[0]; if(+v<18)process.exit(1)' 2>/dev/null; then
  printf '%s\n' "未找到 Node.js >= 18，尝试自动安装…" >&2
  if sh "$src_dir/scripts/bootstrap.sh" >&2; then
    find_node || fail "Node.js 自动安装后仍找不到 node"
  else
    fail "Node.js >= 18 是必需的，但自动安装失败。手动装好后重跑本脚本。"
  fi
fi
"$NODE_BIN" -e 'const v=process.versions.node.split(".")[0]; if(+v<18){console.error("node >= 18 required"); process.exit(1)}' \
  || fail "node >= 18 is required"

mkdir -p "$bin_dir" "$skills_dir"
dest="${bin_dir%/}/douyin-open-cli"
alias_dest="${bin_dir%/}/dy"
skill_dest="${skills_dir%/}/douyin-open-cli"

for p in "$dest" "$alias_dest"; do
  if [ -e "$p" ] && [ "$force" -ne 1 ]; then
    fail "$p already exists; use --force to replace it"
  fi
done

# --- 可执行文件：node 包装脚本，指向本仓库的 bin/dy.js ---
write_wrapper() {
  target=$1
  tmp=$(mktemp "${target}.XXXXXX") || fail "cannot create temp file in $bin_dir"
  cat > "$tmp" <<EOF
#!/bin/sh
# 优先用 PATH 里的 node；没有则用 bootstrap 装到 ~/.local/node 的那个
NODE_BIN="\$(command -v node 2>/dev/null || true)"
if [ -z "\$NODE_BIN" ] || [ ! -x "\$NODE_BIN" ]; then
  if [ -x "${HOME:-}/.local/node/bin/node" ]; then
    NODE_BIN="${HOME:-}/.local/node/bin/node"
  else
    sh "$src_dir/scripts/bootstrap.sh" >&2 || { echo "Error: node >= 18 not found and auto-install failed" >&2; exit 1; }
    NODE_BIN="\$(command -v node 2>/dev/null || echo "${HOME:-}/.local/node/bin/node")"
  fi
fi
exec "\$NODE_BIN" "$src_dir/bin/dy.js" "\$@"
EOF
  chmod 0755 "$tmp"
  mv -f "$tmp" "$target"
}
write_wrapper "$dest"
write_wrapper "$alias_dest"

# --- Skill ---
if [ -d "$skill_dest" ] && [ "$force" -ne 1 ]; then
  printf '%s\n' "Skill already exists at $skill_dest (kept; use --force to replace)" >&2
else
  rm -rf -- "$skill_dest"
  mkdir -p "$skill_dest"
  cp -R "$src_dir/skills/douyin-open-cli/." "$skill_dest/"
  printf '%s\n' "$src_dir" > "$skill_dest/.source-dir"
fi

cat <<EOF
Installed:
  CLI   : $dest   (alias: $alias_dest)
  Skill : $skill_dest

Next:
  export PATH="$bin_dir:\$PATH"
  $dest login qr      # 生成二维码
EOF
