# douyin-open-cli · 完整重制版

**抖音官方 CLI 的写接口已下线（`28001056`），47 条命令砍到 9 条，还每 24 小时静默把自己换掉。这个重制版把砍掉的全部补回来——功能对齐官方完整版，源码可读可改。**

```sh
douyin-open-cli search 运镜 10        # 搜索
douyin-open-cli comment <视频id> "文案"  # 发评论
douyin-open-cli publish <vid> "文案"    # 投稿
```

纯 Node.js，零第三方依赖，不需要浏览器。

| | 官方 CLI | 本项目 |
| --- | --- | --- |
| 读：资料 / 作品 / 评论 / 历史 / 搜索 | 砍到只剩部分 | ✅ 完整 |
| **写：评论 / 回复 / 删评 / 上传 / 投稿** | ⛔ 下线 | ✅ **实测可用** |
| AI 分身（14 条命令） | ✅ | ❌ 网页端无此能力 |
| 静默更新成阉割版 | ⚠️ 每 24 小时 | ✅ 源码在你手里 |

---

## 目录
- [它能做什么](#它能做什么)
- [安装](#安装)
- [登录](#登录)
- [命令](#命令)
- [Cookie（曲奇）时效](#cookie曲奇时效)
- [写操作保护](#写操作保护)
- [配置](#配置)
- [与官方 CLI 的差异](#与官方-cli-的差异)
- [上游常量随时可能变](#上游常量随时可能变)
- [已知限制](#已知限制)
- [遇到问题](#遇到问题)

---

## 它能做什么

| 能力 | 说明 |
| --- | --- |
| 扫码登录 / 短信登录 | 二维码落盘成 PNG，也可直接导入现成 cookie |
| 免登录搜索 | 走 so.douyin（页面已改版，解析易失效）；登录态搜索是主路径 |
| 登录态站内搜索 | 视频 / 用户 / 综合 / 图文四类，用 bdms 的 a_bogus 签名，风控期自动回落免登录 |
| 我的资料、作品、历史 | 粉丝数、作品数、观看历史 |
| 评论与回复 | 读评论列表、读回复列表 |
| **发评论、回复评论、删评论** | 官方 CLI 这部分已下线，本项目能用 |
| **上传视频 + 投稿** | 走创作者中心接口 |
| 批量操作编排 | 搜关键词 → 逐条评论；我的作品 → 各自的评论 |

所有输出都是 JSON，方便脚本和 Agent 直接消费。

---

## 安装

```sh
git clone https://github.com/xqe-bkflda/douyinopencli-reimplement.git
cd douyinopencli-reimplement
sh scripts/install.sh
export PATH="$HOME/.local/bin:$PATH"
```

装完得到：

- `~/.local/bin/douyin-open-cli`（别名 `~/.local/bin/dy`）
- `~/.agents/skills/douyin-open-cli/` —— 配套 Skill，AI Agent 会自动读它

安装脚本参数：`--bin-dir PATH` 换可执行目录、`--skills-dir PATH` 换 Skill 目录、`--force` 覆盖重装。

Windows 用 Git Bash / WSL，或直接 `node bin/dy.js`。

### 没有 Node.js 也会自动装

`install.sh` 先检测 `node >= 18`，**缺了会自动装**：

| 顺序 | 方式 | 说明 |
| --- | --- | --- |
| 1 | `nvm` | 机器上已有 nvm 就直接用（用户级，最灵活） |
| 2 | 系统包管理器 | `apt-get install nodejs` / `brew install node`（有 root/sudo 时） |
| 3 | 官方 tarball | 从 nodejs.org 取最新 LTS，解到 `~/.local/node`，无需 root |

装在 `~/.local/node` 的 node 不在 PATH 里也没关系：CLI 的 wrapper 每次执行都会自己找（先 PATH，后 `~/.local/node/bin/node`，都没有就再跑一次 bootstrap）。

只想探一下不装：

```sh
sh scripts/bootstrap.sh --check    # 缺 node 时退出码 1
```

不想装也可以直接跑：

```sh
node bin/dy.js search 运镜 5
```

---

## 登录

```sh
douyin-open-cli login qr      # 生成二维码 → ~/.dy/qr.png
douyin-open-cli login poll    # 扫完轮询，成功自动存会话
```

其它登录方式：

```sh
douyin-open-cli login sms <手机号>              # 发短信验证码
douyin-open-cli login check <验证码> <ticket>    # 校验 → 二次验证票
douyin-open-cli login import <cookie文件>         # 导入现成 cookie
douyin-open-cli login status                     # 查登录态
```

### 扫码一直登录不上？用浏览器控制台导出

扫码轮询常遇到 IP 级风控（`4031`/`err 7`），短信也常被 `2156` 挡下。这时换手动导出，一次成功：

1. 在浏览器打开 `https://www.douyin.com` 并**登录你的账号**。
2. 按 `F12` → 选 **Console（控制台）**。
3. 打开 `scripts/dy-console-export.js`，把里面**全部内容**粘贴进控制台，回车。
   - 控制台若提示 `allow pasting`，先输入 `allow pasting` 回车，再粘贴。
4. 脚本会自动把结果**复制到剪贴板**（同时打印在控制台）。把整段内容**发给 AI**。
5. AI 会据此生成 cookie 文件并导入：`douyin-open-cli login import <cookie文件>`，再用 `me` 验证。

脚本抓的是 `document.cookie` + 相关 `localStorage` + `secure-store` 的 IndexedDB + storage-bridge 跨域存储（票、ts_sign、私钥、ecdh_key 都在里面）。

> 说明：`sessionid` / `webid` / `ttwid` 是 HttpOnly，JS 读不到。脚本会在输出里列出缺哪些。如果后续 `me` 提示未登录，去 Network 面板点任意 `www.douyin.com` 请求，复制 Request Headers 里整行 `cookie:` 一起贴给 AI 即可。

### 签名材料（一次导出，之后纯 Node 永久重签）

发评论用的 HMAC 密钥存在浏览器的跨域存储里，不在 cookie 中。想让某个账号长期稳定发评论，导一次即可：

1. 在真实登录的浏览器里装 Via 油猴脚本 `scripts/dy-export-key.user.js`，打开抖音页面点「导出密钥」，把复制到的 JSON 存成文件（例如 `key.json`）。
2. `douyin-open-cli login import-key key.json` —— 存到 `~/.dy/signing-key.json`（权限 600）。
3. 若 `me` 正常但发评论报「无法确定 uid」，执行 `douyin-open-cli login set-uid <数字uid>`（`me` 输出里的 uid）。

之后发评论从会话读签名材料现场重签，不再需要浏览器，也不依赖 `DY_ECDH_KEY`。多账号各自导出自己的密钥文件。

想让 AI Agent 帮你装并登录，直接跟它说：

> 请按下面的抖音 cli 下载指南，为这台电脑安装 douyin-open-cli 和配套 Skill，再发起扫码登录，把二维码展示给我：https://github.com/xqe-bkflda/douyinopencli-reimplement/blob/main/AGENTS.md

---

## 命令

全部输出 JSON。

### 读

```sh
douyin-open-cli me                        # 我的资料
douyin-open-cli me posts 10               # 我的作品
douyin-open-cli profile <sec_uid>         # 他人资料
douyin-open-cli posts <sec_uid> 18        # 他人作品
douyin-open-cli detail <视频id>            # 视频详情
douyin-open-cli history 10                # 观看历史
douyin-open-cli comments <视频id> 20       # 评论列表
douyin-open-cli replies <视频id> <cid> 20  # 回复列表
```

### 搜索

```sh
douyin-open-cli search <关键词> 10                             # 有 cookie 走登录态，无 cookie 回落免登录
douyin-open-cli search www video|user|general|image-text <词> 10   # 指定类型的登录态站内搜索
```

登录态搜索走 `www.douyin.com` 的 `/aweme/v1/web/general/search/single/`（video 用 `/aweme/v1/web/search/item/`，user 用 `/aweme/v1/web/discover/search/`），**签名用的是 bdms 的 `a_bogus`**，不是 X-Bogus，也不是 secsdk 的 `x-secsdk-web-signature`。参数顺序、环境档位（`aid=6383 page_id=11881 probe=1 track=8`）和 UA 三者必须与网页端一致，否则服务端返回 `search_nil_info.search_nil_type = "verify_check"`（人机验证）。实现见 `lib/search.js`。

命中账号/IP 级时段风控时 CLI 自动回落到免登录搜索，输出里 `source` 标为 `so-fallback`；窗口过了自动恢复 `source: www`。两种来源的 `id` 都是真实视频 ID。

### 写（发评论 / 回复 / 删评 / 投稿）

```sh
douyin-open-cli comment <视频id> "<内容>" [验证票]
douyin-open-cli reply <视频id> <评论cid> "<内容>" [验证票]
douyin-open-cli comment del <cid>
```

### 上传与投稿

```sh
douyin-open-cli upload <视频路径>            # → vid
douyin-open-cli publish <vid> "<文案>" [标题] # → aweme_id
```

### 编排

```sh
douyin-open-cli flow mine                          # 我的作品 → 各自的评论
douyin-open-cli flow reply <视频id> <cid> "<内容>"  # 回复自己作品下的评论
douyin-open-cli flow batch "<关键词>" 3 "<内容>"     # 搜索 → 逐条评论
douyin-open-cli flow auto-reply 5 "谢谢支持"         # 自动回复我视频下的评论（去重+节流）
douyin-open-cli flow auto-reply 5 "谢谢支持" --dry-run  # 只列出待回复，不发送
douyin-open-cli flow auto-init                     # 检查签名材料是否就绪
```

**自动回复自己视频下的评论**：官方 CLI 的「AI 分身自动回复」是开放平台能力，网页端没有对应接口。
本重制版**纯 Node 实现**（不需要浏览器）：一条命令扫自己作品的评论、跳过自己和已回复的、
逐条回复并自动去重节流。去重记录存在 `~/.dy/replied.json`（保留最近 5000 条 cid）。

```sh
douyin-open-cli flow auto-reply 10 "谢谢支持"        # 回复最近 10 条未回复评论
douyin-open-cli flow auto-reply 10 "谢谢支持" --dry-run  # 先看会回哪些，确认后再发
```

评论写接口已用浏览器抓包逆向出完整参数集并固化进 `lib/api.js` 的 `postComment`：
`a_bogus` 签名、ticket-guard 的 `ticket,path` HMAC + `aes_sign_safari`、
现场生成的 `x-tt-session-dtrait` 设备令牌，全部离线现算，实测 `status_code 0`。
参数严格照 2026-12-07 真机抓包对齐：`pc_libra_divert=Linux`、`browser_platform=Linux+aarch64`、
`screen 381x845`、`browser_version/engine_version=148.0.0.0`、`round_trip_time=0`，
`a_bogus` 环境档位 `platform='Linux aarch64'`（与搜索接口的 155/Win32 档位不同，不可混用）。
只要 cookie 是登录态，直接 `dy comment` / `dy reply` / `dy flow auto-reply` 就能发。

> 响应头里的 `bd-ticket-guard-sign-res-static-sign: 1102` 是服务端固定残留，不代表失败；
> 判断是否成功看返回的 `cid` / `status_code`。
> 浏览器内用户脚本版本保留在 `scripts/auto-reply.user.js`，作为备用方案。
> 详见 [自动回复指南](skills/douyin-open-cli/references/auto-reply.md)。

### 诊断

```sh
douyin-open-cli salt              # secsdk 内置盐是否仍被服务端接受
douyin-open-cli salt <候选盐>      # 验证候选盐
```

---

## Cookie（曲奇）时效

DOUIMAPP 已验证的曲奇时效规律：

| 阶段 | 时效 |
| --- | --- |
| **新设备**（刚扫码、没跑过几天） | 有可能**每几小时就需要重新扫码**一次 |
| **满 3 天之后** | 曲奇一般会变成**正常时效 60 天** |

也就是说，新设备前几天的体验会比较折腾：可能一觉醒来 cookie 就过期了，得重扫。熬过 3 天就稳了。

> ⚠️ **新设备不要做太多次写操作。**
> 新 cookie + 高频写（连发评论、反复投稿）是触发风控最典型的组合，风控一旦起来就是 IP 级时段封（`4031`），几个小时起步。新设备建议先只做读操作（搜索、看资料、看评论），确认 cookie 稳了、账号也养了几天，再开写。

---

## 写操作保护

- **内置 1 秒冷却**：所有写请求（发评论 / 回复 / 删评 / 投稿）之间强制至少间隔 1 秒，不会因为脚本连发把你的号打废。
- **批量评论建议间隔更长**：`flow batch` 默认逐条间隔 3 秒。一张验证票大约能发 3 条、有效期约 4 分钟。
- **不要手搓裸请求**：绕过本工具直接打写接口（不带完整签名头）会**立刻吊销整个会话**，得重新扫码。

---

## 配置

| 环境变量 | 用途 |
| --- | --- |
| `DY_HOME` | 会话目录，默认 `~/.dy`，存 `profile.json`（cookie / 验证票）与 `signing-key.json`（签名材料，权限 600） |
| `DY_ECDH_KEY` | 可选，覆盖发评论用的 ticket-guard HMAC 密钥（32 字节 HKDF base64）。优先从 `signing-key.json` 读，脚本内置值只是老账号兜底。投稿等创作者域写接口仍可能需要 |
| `DY_COOKIE` | 直接传 cookie 串，优先于会话文件 |
| `DY_MOBILE` | 手机号（短信登录用） |
| `DY_SEC_SALT` | 覆盖 secsdk 内置盐（上游轮换后用） |

---

## 与官方 CLI 的差异

| | 本实现 | 官方 douyin-open-cli |
| --- | --- | --- |
| 写接口 | ✅ 评论 / 回复 / 删评 / 上传 / 投稿（实测） | ⛔ 下线（28001056） |
| 命令覆盖 | 官方 1.0.0 的读+写全覆盖 | 47 条砍到 9 条，`search`/`comment`/`history`/`avatar` 整组删除 |
| 自动静默更新 | 无 | 每 24 小时后台替换成新版 |
| AI 分身（14 条命令） | ❌ 网页端无此能力 | ✅ |
| 运行时 | 纯 Node.js，零第三方依赖 | Go 闭源二进制 + PC 设备 SDK |
| 授权 | 网页端 cookie（扫码/短信） | OAuth，60 天 token |
| 可改性 | 源码可读可改，能加命令 | 闭源 |
| 命令结构 | `dy <命令>`，扁平 | 两级分组 |

命令名与官方重合的部分（`login`、`me`、`profile`、`posts`、`detail`、`history`、`comments`、`replies`、`search`、`comment`、`reply`、`upload`、`publish`）语义一致，只是分组更扁平。

> 留一份 1.0.0 旧二进制只能挡住「文件被静默替换」，挡不住「服务端关接口」，而且改不动看不懂。官方砍的是开放平台那套接口，不是网页端——所以接口挂在网页端这条一直活着的通路上。

---

## 上游常量随时可能变

本实现依赖抖音网页端的签名算法与内置常量：

- **X-Bogus**：`lib/webmssdk.es5.js` 是抖音官方签名 SDK，在 node VM 里补浏览器环境后离线出签名
- **ticket-guard 六头**：`client-data = base64(JSON{ts_sign, req_content:"ticket,path,timestamp", req_sign, timestamp, t_trust:1, aes_sign_safari?})`，`req_sign = base64(HMAC-SHA256(ecdh_key, "ticket=<票>&path=<路径>&timestamp=<秒>"))`
- **ecdh_key**：`HKDF-SHA256(ECDH(浏览器私钥, 服务端根证书), 空盐, 空 info, 32 字节)` 的 base64——漏 HKDF 必报 1002
- **aid-sign**（创作者域）：`hmac(derive(ts=当日UTC12点, appKey), "aid=2906&path=<路径>&ts=<ts>")`
- **secsdk 内置盐**：`md5(uifid_ts_CONST_tail)`，`CONST = A96D855A08C0A9707F8BEF0D9A527E4E`（来自 yt-dlp PR #17826 与 dy-cli 的 `_SEC_SALT`）

**这些值上游随时可能轮换。** 出现空结果或签名失效时先跑 `douyin-open-cli salt` 判断是不是盐变了：

- 盐失效（`Blocked by ArgusSecurityPlugin Sign Invalid`）→ 用 `DY_SEC_SALT=<新值>` 覆盖
- 其它常量失效 → 按下面的对照表逐个排查

### 守卫码

| 守卫码 | 含义 |
| --- | --- |
| `-` | 未进校验直接放行（成功常见） |
| 1000 | 通过 |
| 1002 | 签名与票据不匹配（ecdh_key 错 / 漏 HKDF） |
| 1003 | 状态不符 |
| 1101 | 裸请求（**会吊销会话**） |
| 1102 | 材料签名残留码——成功的扫码登录和发评论请求也带它，**不代表失败**；判断成败看 `cid` / `status_code` |
| 1103 | 公钥未登记 |
| 1200 | client-data 非法 |
| 1205 | 校验失败 |

`status_code: 8` = 会话未登录。

---

## 已知限制

1. **扫码轮询 / 短信发送有 IP 级风控窗口**：出口 IP 被标记时 `login poll` 返回 `error_code 4031`、`login sms` 返回 `err 7`。与代码无关（同请求在正常网络可通）。解决：等窗口过去 / 换网络出口 / 用户手动给 cookie。
2. cookie 寿命见上面的[曲奇时效](#cookie曲奇时效)；异常写请求（裸 POST）会立刻吊销会话。
3. 验证票约 4 分钟过期，一张票 ≥3 条，间隔 ≥2.5 秒。
4. 签名有三套：搜索系用 **bdms 的 a_bogus**；`aweme/post`、`aweme/detail` 用 **secsdk 的 `x-secsdk-web-signature`**；`profile/self`、`comment/list` 用 **X-Bogus**。三套规则并存，别混。
5. 投稿需要账号本身有创作者权限，否则 `status_code: 8`。
6. 「保存登录信息」开关（信任设备）暂不支持自动开启——那个接口由字节 SecureSDK 接管，纯 HTTP 打会被 dtrait 校验和 IP 风控挡下。

---

## 遇到问题

上游常量变了、接口改了、风控码表更新了，都欢迎 PR。描述里写清：改了哪一行、为什么、有没有实测证据。已知坑（风控码表、密钥算法、守卫码）也欢迎补进 `skills/douyin-open-cli/references/troubleshoot.md`。

### 实测凭据

| 操作 | 实测结果 |
| --- | --- |
| 评论发布 | cid=7716094460270936883 / 7716102897859642150 |
| 回复发布 | cid=7716102905325421352 / 7716122974546412342 |
| 批量 3 连发 | 全成功（一张验证票 ≥3 条，间隔 2.5s+） |
| 视频上传 | Vid=v0300fg10000dcaid9nog65tibukmlvg |
| 投稿 | aweme_id=7716117444091186441 |
| 搜索 | 登录态 10–15 条/次；免登录回落路径随页面改版可能 0 条 |

### 目录

```
douyinopencli-reimplement/
├── bin/dy.js          CLI 入口（零依赖）
├── lib/sign_core.js   签名核心：X-Bogus / secsdk-md5 / aid-sign / ticket-guard 六头 / ECDH+HKDF / mix_mode
├── lib/api.js         接口层：登录 / 读 / 评论 / 搜索 / 上传 / 投稿（写操作内置 1 秒冷却）
├── lib/webmssdk.es5.js  抖音官方签名 SDK（VM 加载，离线出 X-Bogus）
├── lib/cert.b64       服务端根证书（ECDH 兜底对方公钥）
├── scripts/auto-reply.user.js  浏览器内自动回复自己视频下的评论（Via/Tampermonkey）
├── scripts/install.sh 安装脚本（CLI + Skill，缺 node 自动装）
├── scripts/bootstrap.sh  Node.js ≥18 自动安装（nvm → 包管理器 → 官方 tarball）
├── skills/douyin-open-cli/  配套 Skill（SKILL.md + references/，含 auto-reply.md）
├── example/material.example.json  服务端材料结构样例（占位符）
├── AGENTS.md          给 AI Agent 的操作手册
└── README.md          本文件
```

## License

MIT
