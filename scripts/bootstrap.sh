#!/bin/sh
# 确保 Node.js >= 18 可用；没有就自动装。
# 用法：sh scripts/bootstrap.sh [--check]
#   --check  只检查不安装，缺 node 时退出码 1（供 CI / agent 预检）
set -eu

MIN_MAJOR=18
PREFIX_DIR="${DOUYIN_REIMPL_NODE_PREFIX:-$HOME/.local/node}"
TARGET_VERSION="${DOUYIN_REIMPL_NODE_VERSION:-}"   # 留空 = 自动取最新 LTS

log()  { printf '%s\n' "$*" >&2; }
fail() { printf '%s\n' "Error: $*" >&2; exit 1; }

check_only=0
for a in "$@"; do
  case "$a" in
    --check) check_only=1 ;;
    -h|--help)
      sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) fail "unknown argument: $a" ;;
  esac
done

# --- 已满足就直接走 ---
have_node() {
  command -v node >/dev/null 2>&1 || return 1
  maj=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  [ "${maj:-0}" -ge "$MIN_MAJOR" ] 2>/dev/null
}

if have_node; then
  log "node $(node -v) 已就绪"
  exit 0
fi

if [ "$check_only" -eq 1 ]; then
  fail "node >= $MIN_MAJOR 未安装（当前: $(command -v node >/dev/null 2>&1 && node -v || echo 无)）"
fi

log "未找到 Node.js >= $MIN_MAJOR，开始自动安装…"

have_curl() { command -v curl >/dev/null 2>&1; }
have_wget() { command -v wget >/dev/null 2>&1; }
have_gzip() { command -v gzip >/dev/null 2>&1; }

fetch() {  # fetch <url> <out>
  if have_curl; then curl --fail --location --silent --show-error --connect-timeout 10 --max-time 180 -o "$2" "$1"
  elif have_wget; then wget -q -T 30 -O "$2" "$1"
  else fail "需要 curl 或 wget 之一来下载 Node.js"; fi
}

# --- 1) 包管理器（最快，但要 root） ---
try_pkgmgr() {
  if command -v apt-get >/dev/null 2>&1; then
    log "尝试 apt-get 安装 nodejs…"
    if [ "$(id -u)" = "0" ]; then
      apt-get update -qq >/dev/null 2>&1 || true
      apt-get install -y -qq nodejs >/dev/null 2>&1 || true
    elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
      sudo -n apt-get update -qq >/dev/null 2>&1 || true
      sudo -n apt-get install -y -qq nodejs >/dev/null 2>&1 || true
    fi
  elif command -v brew >/dev/null 2>&1; then
    log "尝试 brew 安装 node…"
    brew install node >/dev/null 2>&1 || true
  fi
  have_node
}

# --- 2) 官方 tarball（无需 root，装到 ~/.local/node） ---
try_tarball() {
  os=$(uname -s); arch=$(uname -m)
  case "$os" in
    Linux)  os_=linux ;;
    Darwin) os_=darwin ;;
    *) return 1 ;;
  esac
  case "$arch" in
    x86_64|amd64) arch_=x64 ;;
    arm64|aarch64) arch_=arm64 ;;
    *) return 1 ;;
  esac

  if [ -z "$TARGET_VERSION" ]; then
    log "查询最新 LTS 版本…"
    fetch https://nodejs.org/dist/index.json /tmp/.node-idx.json || return 1
    # index.json 每行一个版本对象；第一条带 "lts":"<name>" 的即最新 LTS。
    # 这里不能用 node 解析（此时 node 还没装上），用 sed 取。
    ver=$(sed -n 's/.*"version":"\(v[0-9][^"]*\)".*"lts":"[^"]*".*/\1/p' /tmp/.node-idx.json | head -n 1)
    [ -n "$ver" ] || return 1
  else
    ver="v${TARGET_VERSION#v}"
  fi

  name="node-${ver}-${os_}-${arch_}"
  url="https://nodejs.org/dist/${ver}/${name}.tar.gz"
  log "下载 $name …"
  fetch "$url" /tmp/.node.tar.gz || return 1
  # 没 gzip 就没法解 tar.gz；至少要能解 tar
  if ! have_gzip; then
    log "系统缺少 gzip，无法解包官方 tarball；请手动安装 Node.js >= $MIN_MAJOR"
    rm -f /tmp/.node.tar.gz
    return 1
  fi
  mkdir -p "$PREFIX_DIR"
  tar -xzf /tmp/.node.tar.gz -C "$PREFIX_DIR" --strip-components=1 || return 1
  rm -f /tmp/.node.tar.gz /tmp/.node-idx.json
  PATH="$PREFIX_DIR/bin:$PATH"
  export PATH
  have_node
}

# --- 3) nvm（用户级，最灵活） ---
try_nvm() {
  command -v nvm >/dev/null 2>&1 && return 1
  [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ] && . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  command -v nvm >/dev/null 2>&1 || return 1
  log "尝试 nvm 安装…"
  nvm install --lts >/dev/null 2>&1 || nvm install node >/dev/null 2>&1 || return 1
  nvm use --lts >/dev/null 2>&1 || nvm use node >/dev/null 2>&1 || return 1
  have_node
}

try_nvm || try_pkgmgr || try_tarball || {
  fail "自动安装 Node.js 失败。请手动装 Node.js >= $MIN_MAJOR 后重试：
  - 包管理器：sudo apt-get install -y nodejs  /  brew install node
  - 官方 tarball：https://nodejs.org/en/download
  - nvm：curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash"
}

log "node $(node -v) 安装完成（$(command -v node)）"
exit 0
