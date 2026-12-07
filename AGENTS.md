# AGENTS.md

给 AI Agent 的操作手册。本仓库是 **douyin-open-cli 的完整重制版**——官方 CLI 的写接口已下线（`28001056`），本实现功能对齐官方完整版并补回了写能力。两者差异是给人看的，写在 `README.md` 的「与官方 CLI 的差异」一节。

**核心特性：完全不需要浏览器。** 纯 Node.js 进程直接调抖音网页端 HTTP 接口，不需要 Chrome / Playwright / 无头浏览器。

## 一句话安装

用户说「按下面的抖音 cli 下载指南，为这台电脑安装 douyin-open-cli 和配套 Skill，再发起扫码登录，把二维码展示给我」时，按本文的「安装 → 登录 → 展示二维码」三步做。

## 安装

```sh
git clone https://github.com/xqe-bkflda/douyinopencli-reimplement.git
cd douyinopencli-reimplement
sh scripts/install.sh
export PATH="$HOME/.local/bin:$PATH"
```

安装脚本做三件事：

1. 把 `bin/dy.js` 包成可执行 `~/.local/bin/douyin-open-cli`（同时提供别名 `~/.local/bin/dy`）
2. 把 `skills/douyin-open-cli/` 复制到 `~/.agents/skills/douyin-open-cli/`（Agent 的 Skill 目录，按宿主约定调整 `--skills-dir`）
3. 不装任何第三方依赖

参数：`--bin-dir PATH` 换可执行目录，`--skills-dir PATH` 换 Skill 目录，`--force` 覆盖已有安装。

### Node.js 缺失会自动装

**不用先确认机器上有没有 Node.js。** `install.sh` 第一步就检测 `node >= 18`，没有就自动装：

- 优先用已有的 `nvm`（用户级，最灵活）
- 其次用系统包管理器（`apt-get` / `brew`）
- 都不行就从 nodejs.org 下载官方 tarball（LTS）解到 `~/.local/node`

装到 `~/.local/node` 的 node 不在 PATH 里也没关系——生成的 wrapper 每次执行都会自己找：先找 PATH 里的 node，找不到就用 `~/.local/node/bin/node`，还没有就再跑一次 `bootstrap.sh`。

想先探一下而不装：

```sh
sh scripts/bootstrap.sh --check    # 缺 node 时退出码 1
```

Windows 用 Git Bash / WSL，或手动 `node bin/dy.js`。

装完验证：

```sh
douyin-open-cli --help
```

## 登录（扫码）

```sh
douyin-open-cli login qr      # 生成二维码，输出含 qrPng 路径
douyin-open-cli login poll    # 轮询扫码结果，成功自动存会话
```

### 展示二维码（必须照做）

1. 在用户可见的消息正文里写：

   请用抖音 App 的「扫一扫」扫描下面的二维码完成登录。完成后回复「已扫」，我会核对登录结果。

2. **紧接着把 `qrPng` 指向的 PNG 图片直接展示出来。** 只把路径写进工具输出、代码块或折叠区**不算展示**。对话式宿主（只渲染公网 URL）打不开本地路径时，先用宿主的文件上传/产物通道把 PNG 传成可访问链接，再用该链接展示；上传失败才退回文字说明并告知展示失败。

3. 展示后等用户回复「已扫」，再执行 `douyin-open-cli login poll`。

4. `login poll` 返回 `status: "confirmed"` 才算登录成功。`pending` / `expired` 都不算；未确认前不要对用户说"登录成功"。

二维码是短期授权信息，只展示给发起登录的用户，不公开传播。

### 手机号登录（用户不愿扫码时）

```sh
douyin-open-cli login sms <手机号>
douyin-open-cli login check <验证码> <mobile_ticket>
```

`login sms` 输出里的 `mobile_ticket` 传给 `login check`。成功后产出的验证票自动存会话。

### 已有 cookie

```sh
douyin-open-cli login import /path/to/cookie.txt
douyin-open-cli login status
```

## 常用命令

全部输出 JSON。

```sh
douyin-open-cli me                              # 我的资料
douyin-open-cli me posts 10                     # 我的作品
douyin-open-cli search <关键词> 10              # 免登录搜索（推荐）
douyin-open-cli search www video <关键词> 10    # 登录态搜索
douyin-open-cli detail <视频id>
douyin-open-cli comments <视频id> 20
douyin-open-cli replies <视频id> <cid>
douyin-open-cli comment <视频id> "<内容>"       # 发评论（纯 Node，无需浏览器/DY_ECDH_KEY）
douyin-open-cli reply <视频id> <cid> "<内容>"   # 回复评论（纯 Node）
douyin-open-cli upload <视频路径>               # → vid
douyin-open-cli publish <vid> "<文案>"           # → aweme_id
douyin-open-cli flow mine                       # 我的作品 → 各自的评论
douyin-open-cli flow batch "<关键词>" 3 "<内容>" # 搜索 → 逐条评论
douyin-open-cli flow auto-reply 5 "谢谢支持"      # 自动回复我视频下的评论（去重+节流）
douyin-open-cli flow auto-reply 5 "谢谢支持" --dry-run  # 只列出不发送
douyin-open-cli login import-key <密钥json>      # 导入浏览器导出的签名材料（一次，永久重签）
douyin-open-cli login set-uid <数字uid>          # me 正常但发评论报 uid 错误时设置
douyin-open-cli flow auto-init                   # 检查签名材料是否就绪
```

完整参数与输出字段读 `skills/douyin-open-cli/references/` 下的文件，一次只读需要的那个。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `DY_HOME` | 会话目录，默认 `~/.dy`（存 `profile.json` 与 `signing-key.json`） |
| `DY_ECDH_KEY` | 可选，覆盖发评论 HMAC 密钥；优先从 `signing-key.json` 读，脚本内置值只是老账号兜底。投稿等创作者域写接口可能需要 |
| `DY_COOKIE` | 直接传 cookie 串，优先于会话文件 |
| `DY_MOBILE` | 手机号 |
| `DY_SEC_SALT` | 覆盖 secsdk 内置盐（上游轮换后用） |

## 写操作保护（代理必须遵守）

- 所有写请求之间**内置 1 秒冷却**（`lib/api.js` 的 `writeCooldown()`），代理不要并发发写请求。
- 一张验证票约 4 分钟过期、可发约 3 条，**两条之间间隔 ≥2.5 秒**。
- **新设备不要做太多次写操作**：新 cookie 寿命短（几小时就要重扫，3 天后才稳定到 60 天），新 cookie + 高频写最容易触发 IP 级时段风控（`4031`）。先只做读操作，确认稳定再开写。
- 写操作前**先向用户确认**目标（视频、文案、账号），失败不要连刷。

## 上游常量会变

本实现依赖抖音网页端的签名算法与内置常量（X-Bogus SDK、ticket-guard 材料、secsdk 内置盐、创作者域 appKey）。**这些上游值随时可能变**，届时会出现空结果或签名失效。

判断是不是上游变了：

```sh
douyin-open-cli salt          # 校验 secsdk 内置盐是否仍被服务端接受
```

盐失效时用 `DY_SEC_SALT=<新值>` 覆盖。其它常量失效按 `references/troubleshoot.md` 的对照表逐个排查。

**遇到问题欢迎提 PR**：改了哪一行、为什么改、有没有实测证据，都写进 PR 描述。已知坑（风控码表、密钥算法、守卫码）也欢迎补充进 `references/troubleshoot.md`。

## 红线

- 不要手搓裸请求去打业务接口（会吊销整个会话）。
- 搜索接口绝不能加签名，加了返回空数据。
- 写操作失败先看返回值，不要连刷。
- 不打印、不分享 cookie、私钥、验证票、`DY_ECDH_KEY`。
- 写操作前向用户确认目标（视频、文案、账号）。
- 遇到风控先读 `references/troubleshoot.md`，别重试。
