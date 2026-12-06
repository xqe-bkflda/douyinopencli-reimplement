# 排障

按症状查。遇到风控先读完这一页再动，不要立刻重试连刷。

## 症状速查

| 症状 | 原因 | 处理 |
| --- | --- | --- |
| `login qr` / `login poll` 返回 `error_code 4031`（"网站存在安全风险"） | 出口 IP 被风控标记 | 等窗口过去 / 换网络出口 / 让用户手动给 cookie |
| `login sms` 返回 `err 7`（"访问太频繁"） | 同上 | 同上 |
| 搜索返回 0 条，`source: so-fallback` | 站内搜索处于账号/IP 时段风控 | 等待；CLI 已自动回落免登录搜索，结果可用 |
| 写操作报"写操作需要 DY_ECDH_KEY" | 环境变量没设 | 从浏览器跨域存储取 `ecdh_key`，见下 |
| 写操作返回 `needVerify: true` | 服务端要求二次验证 | `login sms` → `login check`，再重试一次 |
| 写操作守卫码 `1002` | `ecdh_key` 错，或漏了 HKDF | 见「密钥算法」 |
| 写操作守卫码 `1101` | 裸请求（没带签名头） | 不要手搓裸 POST，用 CLI 命令 |
| 写操作守卫码 `1205` | `client-data` 的 `req_content` 格式错 | 不要改请求体结构 |
| 读接口全失败 | cookie 过期或被吊销 | `dy login status`，必要时重新扫码 |
| `Blocked by ArgusSecurityPlugin Sign Invalid` | secsdk 盐失效或算错 | 见「盐」 |
| `Blocked by ArgusSecurityPlugin Uifid Not Found` | 请求没带 `uifid`（cookie 里叫 `UIFID`） | 该端点必须走 secsdk 签名，见下 |
| `Blocked by ArgusSecurityPlugin Signature Not Found` | 带了 `uifid` 但没带 `x-secsdk-web-signature` | 同上 |

## 读接口的签名分两套（2026 起）

不是所有读接口都用 X-Bogus。实测矩阵：

| 端点 | 签名方式 |
| --- | --- |
| `/aweme/v1/web/user/profile/self/` | X-Bogus |
| `/aweme/v1/web/user/profile/other/` | X-Bogus |
| `/aweme/v1/web/comment/list/` | X-Bogus |
| `/aweme/v1/web/aweme/post/` | **x-secsdk-web-signature** |
| `/aweme/v1/web/aweme/detail/` | **x-secsdk-web-signature** |

`aweme/post` 与 `aweme/detail` 被 ArgusSecurityPlugin 拦：

- 不带 `uifid` → `403 Blocked by ArgusSecurityPlugin Uifid Not Found`
- 带了 `uifid` 但没签名 → `403 Blocked by ArgusSecurityPlugin Signature Not Found`

签名算法（与 yt-dlp PR #17826 一致）：

```
query        = 全部业务参数 + uifid + timestamp      # 顺序即拼接顺序
encoded      = urlencode(query)                      # percent-encode，键值都编
x-secsdk-web-signature = md5(`${uifid}_${timestamp}_${SALT}_${encoded}`)
```

`SALT` 是 32 位大写 hex 内置盐（见「盐」一节）。`uifid` 取 cookie 里的 `UIFID`（没有则退回 `UIFID_TEMP`）。

**常见坑**：query 必须包含该端点的**全部**业务参数（如 `aweme/post` 的 `sec_user_id`、`max_cursor`、`count`）。只加 `uifid` 不加其余参数，签名对不上，照样 403。

请求头还要带 `x-secsdk-csrf-token: DOWNGRADE`。

> 旧结论「UIFID 是两段拼接、服务端对不上」是误判。`UIFID`（320 hex）与 `UIFID_TEMP`（160 hex）本来就是两个不同的值，不存在拼接关系。

## 密钥算法（写操作）

- `ecdh_key = HKDF-SHA256(ECDH(浏览器私钥, 服务端根证书), 空盐, 空 info, 32 字节)` 的 base64。
- 来源：用户浏览器 `live.douyin.com/ucenter/security/storage-bridge` 跨域存储里 `security-sdk/s_sdk_sign_data_key/web_protect` 字段的 `ecdh_key`；对应私钥在同存储 `security-sdk/s_sdk_crypt_sdk`。
- 漏 HKDF 一定报 1002。
- 取得后设成环境变量 `DY_ECDH_KEY`，不要写进命令行历史或输出给用户。

## 盐（secsdk 内置盐）

本实现用到网页端 secsdk 的内置盐（32 位大写 hex）计算 `x-secsdk-web-signature`：

```
sig = md5(`<uifid>_<timestamp>_<SALT>_<urlencoded_query_with_uifid_and_timestamp>`)
```

**上游随时可能轮换这个盐。** 已知值来自 yt-dlp PR #17826 与 dy-cli 的 `_SEC_SALT`。

校验当前值是否仍被服务端接受：

```sh
douyin-open-cli salt
```

- `valid: true` → 盐还有效。
- `valid: false` + `Blocked by ArgusSecurityPlugin Sign Invalid` → 服务端不认这个盐了。

拿到候选新盐时这样验证：

```sh
douyin-open-cli salt <候选盐>
```

候选盐生效后，运行时用 `DY_SEC_SALT=<候选盐>` 覆盖默认值，或改 `lib/sign_core.js` 里的 `CONST_MD5_DEFAULT` 后提 PR。

> 注：本实现当前的实际写通道是 X-Bogus + ticket-guard 六头 + csrf，secsdk 签名只覆盖部分读接口。盐失效时最先表现的是部分读接口空结果，不一定影响评论发布。

## 守卫码表

| 守卫码 | 含义 |
| --- | --- |
| `-` | 未进校验直接放行（成功常见） |
| 1000 | 通过 |
| 1002 | 签名与票据不匹配 |
| 1003 | 状态不符 |
| 1101 | 裸请求（**会吊销会话**） |
| 1102 | 材料不完整 |
| 1103 | 公钥未登记 |
| 1200 | client-data 非法 |
| 1205 | 校验失败 |

`status_code: 8` = 会话未登录。

## 其他已知限制

- cookie 寿命 1–2 小时。
- 验证票约 4 分钟过期，一张票 ≥3 条，间隔 ≥2.5 秒。
- so.douyin 搜索需要 iPhone UA + `douyin_search_screen=390*844` cookie + AB 重载壳参数，缺一个就 0 条。
- 投稿需要账号有创作者权限，否则 `status_code: 8`。
