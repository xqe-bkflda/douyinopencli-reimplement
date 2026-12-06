# 认证与账号

- [login qr](#login-qr)
- [login poll](#login-poll)
- [login sms](#login-sms)
- [login check](#login-check)
- [login import](#login-import)
- [login status](#login-status)

本实现用抖音网页端 cookie 授权，cookie 存在 `DY_HOME/profile.json`（默认 `~/.dy`）。一个任务固定用同一份会话目录，不在登录和业务之间切换。

## 登录总流程

用户想登录时，默认走扫码：

```sh
douyin-open-cli login qr
douyin-open-cli login poll
```

`login qr` 输出里含 `qrPng`（本机 PNG 路径）与 `token`。**把 `qrPng` 指向的图片直接展示给用户**，然后执行 `login poll` 轮询。

### 展示二维码和完成流程

1. 在用户可见的消息正文里显示这段话：

   请用抖音 App 的「扫一扫」扫描下面的二维码完成登录。完成后回复「已扫」，我会核对登录结果。

2. 紧接着展示 `qrPng` 的 PNG 图片本身。**只把路径写进工具输出、代码块或折叠区不算展示**。对话式宿主（只渲染公网 URL）打不开本地路径时，先用宿主的文件上传/产物通道把 PNG 转成可访问链接再用该链接展示；上传失败才退回文字说明。
3. 展示后等待用户回复「已扫」，再执行 `login poll`。`login poll` 内部会轮询（默认 40 次 × 2 秒，最多约 80 秒）。
4. `login poll` 返回 `status: "confirmed"` 才算登录成功；`pending` / `expired` 都不算。成功后再向用户说明登录成功，不要提前说。

二维码是短期授权信息，只向发起登录的用户展示，不公开传播。

### 什么时候改用短信

用户不愿扫码、或扫码接口被风控挡了时：

```sh
douyin-open-cli login sms <手机号>
douyin-open-cli login check <验证码> <mobile_ticket>
```

`login sms` 的输出里含 `mobileTicket`，把它连同验证码一起交给 `login check`。`login check` 成功后产出的验证票会存进会话，写操作自动带上。

用户也可以直接给一份现成 cookie：

```sh
douyin-open-cli login import /path/to/cookie.txt
```

## login qr

生成登录二维码。

```sh
douyin-open-cli login qr
```

输出字段：`qrPng`（本机 PNG 绝对路径）、`token`、`expire`（秒）。

不阻塞。生成失败通常是 IP 级风控，见 [排障](../references/troubleshoot.md)。

## login poll

轮询扫码结果。

```sh
douyin-open-cli login poll
```

输出字段：`status`（`confirmed` / `pending` / `expired`）、`cookie` 是否已保存。

`confirmed` 时 cookie 自动写入 `DY_HOME/profile.json`，后续命令无需再传 cookie。

## login sms

发送短信验证码。

```sh
douyin-open-cli login sms <手机号>
```

输出字段：`mobileTicket`（下一步要用）、`ok`。

手机号也可由环境变量 `DY_MOBILE` 提供。

## login check

校验短信验证码。

```sh
douyin-open-cli login check <验证码> <mobile_ticket>
```

`mobile_ticket` 省略时从会话文件读。

输出字段：`ok`、`ticket`（二次验证票，同时写入会话）。

验证码通道实测可用；发码通道在部分出口 IP 上会被限流（`err 7`）。

## login import

导入现成 cookie。

```sh
douyin-open-cli login import <cookie文件>
```

文件内容是一整串 `k=v; k=v; ...`。导入后等价于已登录。

## login status

查登录态。

```sh
douyin-open-cli login status
```

输出字段：`loggedIn`、`nickname`、`uid`、`followerCount`、`awemeCount`。

读接口失败时先查它。返回 `loggedIn: false` 说明 cookie 失效或被吊销，需要重新登录。

## 授权边界

- cookie 寿命 1–2 小时，过期或被风控吊销后需重新扫码。
- **异常写请求会立刻吊销整个会话**：例如不带签名的裸 POST。CLI 的写命令一律带全签名头，不要为了"探测"而手搓请求。
- 验证票约 4 分钟过期，一张票可发 ≥3 条，间隔建议 ≥2.5 秒（工具内部另有 1 秒硬冷却兜底）。
- **新设备不要做太多次写操作**：新 cookie 可能每几小时就要重新扫码，满 3 天后才稳定到 60 天。新 cookie + 高频写最容易触发 IP 级风控（`4031`）。
