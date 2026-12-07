# 排障

按症状查。遇到风控先读完这一页再动，不要立刻重试连刷。

## 症状速查

| 症状 | 原因 | 处理 |
| --- | --- | --- |
| `login qr` / `login poll` 返回 `error_code 4031`（"网站存在安全风险"） | 出口 IP 被风控标记 | 等窗口过去 / 换网络出口 / 让用户手动给 cookie |
| `login sms` 返回 `err 7`（"访问太频繁"） | 同上 | 同上 |
| 搜索返回 0 条，`search_nil_type: verify_check` | 登录态搜索被要求人机验证（账号/IP 时段风控，或 a_bogus 参数不对） | 先按「搜索签名」一节核对参数；确认参数无误就等窗口过去 |
| 搜索返回 0 条，`source: so-fallback` | 免登录 so.douyin 页面改版、内嵌数据格式失效 | 用登录态搜索（`dy search <词>` 有 cookie 就走登录态） |
| 写操作报"写操作需要 DY_ECDH_KEY" | 环境变量没设 | 从浏览器跨域存储取 `ecdh_key`，见下 |
| 写操作返回 `needVerify: true` | 服务端要求二次验证 | `login sms` → `login check`，再重试一次 |
| 写操作守卫码 `1002` | `ecdh_key` 错，或漏了 HKDF | 见「密钥算法」 |
| 写操作守卫码 `1101` | 裸请求（没带签名头） | 不要手搓裸 POST，用 CLI 命令 |
| 写操作守卫码 `1205` | `client-data` 的 `req_content` 格式错 | 不要改请求体结构 |
| 读接口全失败 | cookie 过期或被吊销 | `dy login status`，必要时重新扫码 |
| `Blocked by ArgusSecurityPlugin Sign Invalid` | secsdk 盐算错，或签名与实际 query 不一致 | 见「盐」和「读接口的签名分两套」 |
| `Blocked by ArgusSecurityPlugin Uifid Not Found` | query 里没有 `uifid` 参数 | 该端点必须走 secsdk 签名，见下 |
| `Blocked by ArgusSecurityPlugin Signature Not Found` | query 里没有 `x-secsdk-web-signature` | 同上 |
| `Blocked by ArgusSecurityPlugin Validate Error` | `uifid` 的值本身不被接受（截断/改写/随机） | 用 cookie 里的 `UIFID` 原值，见下 |

## 搜索签名（a_bogus）

搜索系接口（`general/search/single`、`search/item`、`discover/search`）走 bdms 的 **a_bogus**，跟 X-Bogus、secsdk 都是不同的一套。

- 签名算法在 `vendor/abogus.mjs`（vendored `abogus` npm 包，纯 ESM 零依赖）；构建逻辑在 `lib/search.js`。
- 环境档位必须按 `www.douyin.com` 的真值传：`aid=6383 pageId=11881 probe=1 track=8 random=[132,1,1,0,1]`。用 npm 包默认档位（`pageId=6241`，那是 passport/login 子域的）会被判人机验证。
- 参数顺序要跟网页端一致：`device_platform/aid/channel` → 搜索参数（`search_channel`…`search_id`）→ 平台参数（`update_version_code`…`publish_video_strategy_type`）→ `webid/msToken/verifyFp/fp` → 算 a_bogus → 末尾追加 `uifid`。
- `webid` 必须是服务端签发的真值（`GET /aweme/v1/web/query/user` 换），随机值会被静默拒绝。
- UA 必须与签名时的 `env.userAgent` 一致（Chrome 155 / Win64）。
- 报错语义：`verify_check` = 参数/档位不对或账号/IP 风控；`status_code: 0 + data: []` 且无 nil 信息 = 关键词真没结果。

## 读接口的签名分两套（2026 起）

不是所有读接口都用 X-Bogus。实测矩阵：

| 端点 | 签名方式 |
| --- | --- |
| `/aweme/v1/web/user/profile/self/` | X-Bogus |
| `/aweme/v1/web/user/profile/other/` | X-Bogus |
| `/aweme/v1/web/comment/list/` | X-Bogus |
| `/aweme/v1/web/aweme/post/` | **x-secsdk-web-signature** |
| `/aweme/v1/web/aweme/detail/` | **x-secsdk-web-signature** |

`aweme/post` 与 `aweme/detail` 被 ArgusSecurityPlugin 拦。实测四种报错的准确含义：

| 情况 | 响应 |
| --- | --- |
| query 里没有 `uifid` | `403 ... Uifid Not Found` |
| query 里没有 `x-secsdk-web-signature` | `403 ... Signature Not Found` |
| 盐错，或签名与实际 query 对不上 | `403 ... Sign Invalid` |
| `uifid` 的值不被接受 | `403 ... Validate Error` |

签名算法（与 yt-dlp PR #17826 一致）：

```
encoded             = urlencode(query)          # query = 实际发出的参数，含 uifid 与 timestamp
x-secsdk-web-signature = md5(`${uifid}_${timestamp}_${SALT}_${encoded}`)
```

`SALT` 是 32 位大写 hex 内置盐（见「盐」一节）。

### 三条硬规则（都实测过）

1. **签名的 query 必须和实际发出的 query 完全一致。**
   URL 多带一个没进签名的 `count` → `Sign Invalid`；签名里带了 `count` 而 URL 没带 → `Uifid Not Found`。
   多余的业务参数不必进签名，但一旦进签名就必须出现在 URL 里。
2. **`uifid` 必须是服务端签发的原值**，取 cookie 的 `UIFID`（320 hex）或 `UIFID_TEMP`（160 hex）。
   截成 160 位、去掉首字符、倒序、随机 hex → 全部 `Validate Error`。
   服务端不校验 `uifid` 与 cookie 是否匹配，但校验它是不是自己签发过的值。
3. **只能带一种签名。** X-Bogus 和 `x-secsdk-web-signature` 同时出现会破坏 query 与签名的一致性 → `Sign Invalid`。

补充：少了 `device_platform` 等公共参数不会 403，但会返回 `status_code: 5` 且 `aweme_list` 为空——空结果和 403 是两回事，别混。

请求头带 `x-secsdk-csrf-token: DOWNGRADE`（实测不带头也能过，但带上更稳）。

> 旧结论「UIFID 是两段拼接、服务端对不上」是误判。`UIFID`（320 hex）与 `UIFID_TEMP`（160 hex）本来就是两个不同的值，不存在拼接关系——两者都能通过校验。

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
| 1102 | 材料签名残留码——**成功的扫码登录和发评论请求也带它，不代表失败**；判断成败看 `cid` / `status_code` |
| 1103 | 公钥未登记 |
| 1200 | client-data 非法 |
| 1205 | 校验失败 |

`status_code: 8` = 会话未登录。

## 其他已知限制

- cookie 寿命 1–2 小时。
- 验证票约 4 分钟过期，一张票 ≥3 条，间隔 ≥2.5 秒。
- so.douyin 搜索需要 iPhone UA + `douyin_search_screen=390*844` cookie + AB 重载壳参数；页面改版后内嵌数据（`RENDER_DATA`/`_SSR_DATA`/`aweme_list`）可能整体消失，解析返回 0 条——这时用登录态搜索。
- 投稿需要账号有创作者权限，否则 `status_code: 8`。
