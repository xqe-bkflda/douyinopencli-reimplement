---
name: douyin-open-cli
description: 使用 douyin-open-cli（抖音官方 CLI 的完整重制版，官方写接口已下线、本实现可用）完成抖音扫码登录、短信登录、作品与账号查询、搜索、评论与回复、视频上传与投稿。用户在手机上装了抖音 App、要发抖音视频、要评论回复别人的作品、要查抖音数据或要装这个 CLI 时使用；不用于抖音开放平台官方 CLI（douyin-open-cli 官方版）的 AI 分身功能。
---

# Douyin Open CLI（完整重制版）

`douyin-open-cli` 是抖音的命令行客户端，**直接调用抖音网页端接口，不需要任何浏览器、不需要 Playwright、不需要 Chrome**。所有命令输出 JSON。

**背景**：抖音开放平台官方 CLI 的写接口（评论 / 回复 / 投稿）已下线，47 条命令砍到 9 条，官方那版只剩能看不能动的命令。本重制版功能对齐官方完整版，并把官方砍掉的写接口全部补了回来。

与官方 CLI 的对照：

| | 本实现 | 官方 CLI |
|---|---|---|
| 读：资料 / 作品 / 评论 / 历史 / 搜索 | ✅ | ✅ |
| 写：评论 / 回复 / 删评 / 上传 / 投稿 | ✅ 实测可用 | ⛔ 写接口已下线（28001056） |
| AI 分身 | ❌ 网页端无此能力 | ✅ 14 条命令 |
| 运行环境 | 纯 Node.js 进程直连 HTTP | Go 二进制 + PC 设备 SDK |
| 授权方式 | 抖音网页端 cookie（扫码 / 短信） | OAuth 扫码，60 天 token |
| 浏览器 | **完全不需要** | 不需要 |

命令名与官方保持一致的部分：`login`、`me`、`profile`、`posts`、`detail`、`history`、`comments`、`replies`、`search`、`comment`、`reply`、`upload`、`publish`。分组形式没有官方那么细，使用 `dy <命令>` 直接调用。

## 先读哪一份

- 登录（扫码 / 短信 / 状态）：读 [认证与账号](references/auth.md)
- 账号与作品查询：读 [账号与作品](references/account.md)
- 搜索：读 [搜索](references/search.md)
- 评论与回复：读 [评论互动](references/comment.md)
- 上传与投稿：读 [视频上传与投稿](references/publish.md)
- 报错与排障（风控、守卫码、盐失效）：读 [排障](references/troubleshoot.md)

一次任务只读需要的文件。命令的完整参数与输出字段在对应文件里，不另读清单。

## 全部命令

| 命令 | 用途 |
| --- | --- |
| `dy login qr` | 生成登录二维码（PNG 落盘） |
| `dy login poll` | 轮询扫码结果，成功自动存会话 |
| `dy login sms <手机号>` | 发短信验证码 |
| `dy login check <验证码> [mobile_ticket]` | 校验验证码，产出二次验证票 |
| `dy login import <cookie文件>` | 导入现成 cookie |
| `dy login status` | 查登录态 |
| `dy me` | 我的资料 |
| `dy me posts [n]` | 我的作品列表 |
| `dy profile <sec_uid>` | 他人资料 |
| `dy posts <sec_uid> [n]` | 他人作品列表 |
| `dy detail <视频id>` | 视频详情 |
| `dy history [n]` | 观看历史 |
| `dy comments <视频id> [n]` | 评论列表 |
| `dy replies <视频id> <评论cid> [n]` | 回复列表 |
| `dy search <关键词> [n]` | 搜索；有 cookie 走登录态综合搜索，否则回落免登录 |
| `dy search www video\|user\|general\|image-text <关键词> [n]` | 指定类型登录态搜索（a_bogus 签名） |
| `dy comment <视频id> "<内容>" [验证票]` | 发评论 |
| `dy reply <视频id> <评论cid> "<内容>" [验证票]` | 回复评论 |
| `dy comment del <cid>` | 删评论 |
| `dy upload <视频路径>` | 上传视频，返回 vid |
| `dy publish <vid> "<文案>" [标题]` | 投稿，返回 aweme_id |
| `dy flow mine` | 我的作品 → 各自的评论 |
| `dy flow reply <视频id> <cid> "<内容>"` | 回复自己作品下的评论 |
| `dy flow batch "<关键词>" <条数> "<内容>"` | 搜索 → 逐条评论 |
| `dy flow auto-reply [条数] "<内容>" [--dry-run]` | **自动回复我视频下的评论**（去重+节流，纯 Node） |
| `dy flow auto-init` | 检查签名材料是否就绪 |
| `dy salt [候选盐]` | 校验 secsdk 内置盐是否仍被服务端接受 |

**自动回复自己视频下的评论**：官方 CLI 的「AI 分身自动回复」是开放平台能力，网页端没有对应接口。
本重制版**纯 Node 实现**（不需要浏览器）：一条命令扫自己作品的评论、跳过自己和已回复的、逐条回复并去重节流。

```sh
dy flow auto-reply 10 "谢谢支持" --dry-run   # 先看会回哪些，不发送
dy flow auto-reply 10 "谢谢支持"             # 实际发送，去重记录在 ~/.dy/replied.json
```

评论写接口的参数集已从 2026-12-07 真机抓包逆向并固化进 `lib/api.js`：
`a_bogus` 签名、ticket-guard `ticket,path` HMAC + `aes_sign_safari`、现场 `x-tt-session-dtrait` 全部离线现算，
实测 `status_code 0`。参数档位必须是 `pc_libra_divert=Linux` / `browser_platform=Linux+aarch64` /
`screen 381x845` / `browser_version=148.0.0.0` / `round_trip_time=0`，`a_bogus` 的 `platform='Linux aarch64'`
（与搜索接口的 155/Win32 档位不同，不可混用）。**抓包不带 uid 参数**。
只要 cookie 是登录态，直接 `dy comment` / `dy reply` / `dy flow auto-reply` 就能发。
读 [自动回复指南](references/auto-reply.md)。浏览器用户脚本版保留在 `scripts/auto-reply.user.js` 作备用。

## 安装（AI 必读）

```sh
git clone https://github.com/xqe-bkflda/douyinopencli-reimplement.git
cd douyinopencli-reimplement
sh scripts/install.sh
export PATH="$HOME/.local/bin:$PATH"
```

**不要先检查机器上有没有 Node.js。** `install.sh` 第一步就检测 `node >= 18`，没有会自动装：

1. 优先用已有的 `nvm`（用户级，最灵活）
2. 其次用系统包管理器（`apt-get` / `brew`）
3. 都不行就从 nodejs.org 下载官方 tarball（LTS）解到 `~/.local/node`，**无需 root**

装到 `~/.local/node` 的 node 不在 PATH 里也没关系——生成的 wrapper 每次执行都会自己找（先 PATH，后 `~/.local/node/bin/node`，都没有就再跑一次 `bootstrap.sh`）。

只想探一下而不装：

```sh
sh scripts/bootstrap.sh --check    # 缺 node 时退出码 1
```

Windows 用 Git Bash / WSL，或直接 `node bin/dy.js`。装完验证：`douyin-open-cli --help`。

## 使用约定

- 用户统一使用 `douyin-open-cli` 命令（也可用 `dy`）。一个任务固定用同一份安装，不在登录、查询、写入之间切换可执行文件。
- **发评论 / 回复的签名材料从会话读**：优先 `~/.dy/signing-key.json`（`login import-key` 导入），脚本内置值只是老账号兜底。多账号各自导一次即可永久重签，不需要浏览器。投稿（`publish`）等创作者域写接口仍可能需要 `DY_ECDH_KEY`（32 字节 HKDF base64）。
- **签名材料导出**：让用户装 Via 油猴脚本 `scripts/dy-export-key.user.js`，在真实登录的抖音页面点「导出密钥」，把剪贴板 JSON 存成文件，再 `douyin-open-cli login import-key <文件>`。`flow auto-init` 检查是否就绪；若发评论报 uid 错误，`login set-uid <数字uid>`（取 `me` 的 uid）。
- **写操作可能需要二次验证**：服务端会要求短信验证票（`needVerify: true`）。此时引导用户走 `dy login sms` → `dy login check`，票会自动存进会话，之后的写操作自动复用。一张票可发 ≥3 条，约 4 分钟过期。
- 登录用非阻塞两段式：先 `dy login qr` 拿到二维码，**把图片直接展示给用户**，再 `dy login poll`。不要把二维码路径只写在工具输出里就当用户看到了。
- 二维码是短期授权信息，只展示给发起登录的用户，不公开传播。
- 写操作前先向用户确认目标（视频、文案、账号），不要自行拟定文案就发出去。
- 命令结果是 JSON，面向用户先用自然语言说结果（"评论已发出"、"还在等待扫码"），不直接甩 JSON 和状态码。
- 不要打印、记录或分享 cookie、私钥、验证票。`DY_ECDH_KEY` 只在环境变量里用，不写进命令输出。
- 遇到风控（`verify_check`、`4031`、`err 7`）先读 [排障](references/troubleshoot.md)，不要立刻重试连刷——连刷会吊销会话。
- 签名有三套：搜索用 bdms 的 `a_bogus`；`aweme/post`、`aweme/detail` 用 secsdk 的 `x-secsdk-web-signature`；`profile/self`、`comment/list` 用 X-Bogus。三套并存，别混。
- 写操作之间保持 ≥2.5 秒间隔（工具内部另有 1 秒硬冷却兜底），失败不要连刷——连刷会吊销会话。
- **新设备不要做太多次写操作**：新 cookie 可能每几小时就要重新扫码，满 3 天后才稳定到 60 天。新 cookie + 高频写最容易触发 IP 级风控（`4031`）。先只做读操作，确认稳定再开写。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `DY_HOME` | 会话目录，默认 `~/.dy`，存 `profile.json`（cookie / 验证票）、`signing-key.json`（签名材料，权限 600）与 `qr.png` |
| `DY_ECDH_KEY` | 可选，覆盖发评论 HMAC 密钥；优先从 `signing-key.json` 读；投稿等创作者域写接口可能需要 |
| `DY_COOKIE` | 直接传 cookie 串，优先于会话文件 |
| `DY_MOBILE` | 手机号（短信登录用） |
| `DY_SEC_SALT` | 覆盖 secsdk 内置盐（上游轮换后用，见 [排障](references/troubleshoot.md)） |
