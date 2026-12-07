# 自动回复自己视频下的评论

官方 CLI 的「AI 分身自动回复」是开放平台能力，网页端没有对应接口。本重制版**纯 Node 实现**（不需要浏览器）：扫自己作品的评论、逐条回复。

## 推荐：一条命令全自动（不需要浏览器）

```sh
dy flow auto-reply 10 "谢谢支持" --dry-run   # 先列出会回哪些，不发送
dy flow auto-reply 10 "谢谢支持"             # 实际发送，自动去重+节流
```

`flow auto-reply` 自动扫我全部作品 → 读每条评论 → 跳过自己发的和已回复的 → 逐条回复。
去重记录在 `~/.dy/replied.json`（保留最近 5000 条 cid）。默认每条间隔 2800ms，防止触发风控。
`--dry-run` 只列出待回复目标，确认无误再去掉它实际发送。

想手动挑着回，也可以用：

```sh
dy me posts 20                              # 列出自己作品，拿 video id
dy comments <视频id> 20                      # 看评论，拿 cid
dy reply <视频id> <cid> "谢谢支持"            # 逐条回复
dy flow reply <视频id> <cid> "谢谢支持"       # 同上（编排入口）
```

`postComment` 已从浏览器成功抓包逆向出完整参数集并固化：query 用 `a_bogus` 签名、
ticket-guard `ticket,path` HMAC + `aes_sign_safari`、现场生成的 `x-tt-session-dtrait` 设备令牌，
全部离线现算。**2026-12-07 实测 `status_code 0`、cid 正常返回、手机端可见。**
参数严格照真机抓包：`pc_libra_divert=Linux`、`browser_platform=Linux+aarch64`、`screen 381x845`、
`browser_version=148.0.0.0`、`round_trip_time=0`、`a_bogus` 环境 `platform='Linux aarch64'`；
抓包不带 uid 参数。响应头 `bd-ticket-guard-sign-res-static-sign: 1102` 是固定残留，判断成功看 `cid`。

## 签名材料从哪来（换账号必读）

1. `ticket` / `ts_sign` / `pubKey` / `aes_sign_safari` 从 cookie 里读（每次登录自带）；
2. `ecdh_key` = ECDH(P-256 私钥, 服务端证书公钥) → HKDF-SHA256 → 32 字节。**它在浏览器跨域存储里，不在 cookie 中，跟账号绑定**——脚本内置的 `aGZNFD…` 只对应最初那个账号，别的账号必须用 `login import-key` 导入自己的。
3. `x-tt-session-dtrait` 现场按设备档案生成。

导出方法：装 Via 油猴脚本 `scripts/dy-export-key.user.js`，在真实登录的抖音页面点「导出密钥」，把剪贴板 JSON 存成文件 → `douyin-open-cli login import-key <文件>` → `flow auto-init` 检查就绪。之后纯 Node 永久重签，不再需要浏览器。

## 备用：浏览器内用户脚本（早期方案）

早期以为写接口必须在浏览器同源发，做了一份用户脚本 `scripts/auto-reply.user.js`。现在纯 Node 已打通，这个只作备用。

## 用法

1. **配对材料**：`ecdh_key` 和 cookie 必须来自同一 session。换账号/重新扫码后必须重拿：
   打开 `https://live.douyin.com/ucenter/security/storage-bridge`，从跨域存储
   `security-sdk/s_sdk_sign_data_key/web_protect` 取 `ecdh_key`（32 字节 base64）。
2. **填脚本**：编辑 `scripts/auto-reply.user.js` 顶部配置区：
   ```js
   var ECDH_KEY   = '<上一步的 ecdh_key>';  // 换 session 必改
   var REPLY_TEXT = '谢谢支持';              // 回复文案
   var MAX_PER_VIDEO = 20;                  // 每个视频最多回几条
   var INTERVAL_MS   = 2800;                // 两条间隔（≥2500ms）
   ```
   想按用户名定制文案，改 `buildText(cm)`，例如 `return '@' + cm.user.nickname + ' ' + REPLY_TEXT;`
3. **装进浏览器**：Via 浏览器（或任意支持用户脚本的浏览器）登录抖音，把脚本作为
   Tampermonkey/Via 用户脚本装入，匹配 `www.douyin.com/video/*`。
4. **跑**：打开自己的视频页 → 点右下角「开始扫描」→ 脚本读评论、逐条回复。
   左下角日志框实时显示进度；点「清去重」可清空已回复记录重跑。

CLI 里检查签名材料是否就绪用 `dy flow auto-init`（纯 Node 发评论不需要浏览器脚本）。

## 安全设计（flow auto-reply）

- **去重**：回复过的 cid 存 `~/.dy/replied.json`（保留最近 5000 条），二次运行自动跳过。
- **节流**：两条间隔 2800ms（评论属高风控接口），叠加 CLI 内置 1 秒写冷却。
- **跳过自己**：按 `me` 的 uid 和昵称跳过自己发的评论。
- **dry-run**：先 `--dry-run` 列出目标，确认视频和文案后再实际发送。
- **不打印密钥**：cookie、私钥、ecdh_key、验证票全程不输出到对话。

## 响应判断

- `status_code: 0` 且有 `comment.cid` → 成功。
- 守卫头 `bd-ticket-guard-result`：`-` 表示未进校验直接放行（成功路径）；`1205` = 客户端数据校验失败（ecdh_key 与 session 不配对，或票已过期）；`1002` = 签名与票据不匹配。
- 响应头出现 `x-tt-verify-passport-decision` → 账号被要求二次验证（短信/扫码），此时停止操作，去浏览器完成验证。

## 坑

- **cookie 有时效**：新设备可能几小时就要重扫，3 天后稳定到 60 天。cookie 过期后旧票全部失效，必须重新扫码并配对新的 ecdh_key。
- **不要并发**：脚本是串行的，别开多个页面同时跑。
- **别手搓裸请求**：不带完整票据头直接打写接口会**吊销整个会话**，得重新扫码。
- **IP 风控**：密集写测试会把出口 IP 打进验证码中间页（`https://www.douyin.com/...` 跳「验证码中间页」），此时停手，等风控窗口过去。
