# 自动回复自己视频下的评论

官方 CLI 的「AI 分身自动回复」是开放平台能力，网页端没有对应接口。本重制版用**浏览器内脚本**实现同等效果：在真实登录态的抖音视频页里扫描评论，逐条回复。

## 为什么必须在浏览器里做

评论写接口 `/aweme/v1/web/comment/publish` 要三件套，缺一不可：

1. `ticket` / `ts_sign` / `pubKey` / `aes_sign_safari` 必须是**同一 session 当场读**的最新值；
2. `ecdh_key` 必须与该 session 的私钥配套（ECDH(P-256 私钥, 服务端根证书公钥) → HKDF-SHA256 → 32 字节）；
3. 必须**同源**发送——带 HttpOnly 的 `sessionid`、真实 UA/IP/浏览器指纹。

已实测：用 Node 离线复现过 57 组变体，服务端一律判跨设备重放（`1002` / `1205`）。只有页面内 `fetch` 会被 SDK 自动补全套头，服务端按同源可信直接放行。**2026-12-06 15:52 已用此方式实发一条评论成功**（status_code 0，手机端可见）。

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

CLI 里可以检查环境：`dy flow auto-init`（需设 `DY_ECDH_KEY`），会输出脚本路径和密钥格式检查。

## 安全设计

- **去重**：回复过的 cid 存 `localStorage`（`dy_replied_cids`，保留最近 5000 条），不重复回。
- **节流**：两条间隔默认 2800ms（比 CLI 的 1 秒更保守，评论属高风控接口）。
- **失败不连刷**：连续失败 3 次自动停，避免触发账号级限制或二次验证。
- **跳过自己**：自动跳过自己发的评论。
- **同源**：全程 `credentials: 'include'`，不导出/转发 cookie 和密钥。

## 响应判断

- `status_code: 0` 且有 `comment.cid` → 成功。
- 守卫头 `bd-ticket-guard-result`：`-` 表示未进校验直接放行（成功路径）；`1205` = 客户端数据校验失败（ecdh_key 与 session 不配对，或票已过期）；`1002` = 签名与票据不匹配。
- 响应头出现 `x-tt-verify-passport-decision` → 账号被要求二次验证（短信/扫码），此时停止操作，去浏览器完成验证。

## 坑

- **cookie 有时效**：新设备可能几小时就要重扫，3 天后稳定到 60 天。cookie 过期后旧票全部失效，必须重新扫码并配对新的 ecdh_key。
- **不要并发**：脚本是串行的，别开多个页面同时跑。
- **别手搓裸请求**：不带完整票据头直接打写接口会**吊销整个会话**，得重新扫码。
- **IP 风控**：密集写测试会把出口 IP 打进验证码中间页（`https://www.douyin.com/...` 跳「验证码中间页」），此时停手，等风控窗口过去。
