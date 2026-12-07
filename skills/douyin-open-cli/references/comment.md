# 评论互动

- [comments](#comments)
- [replies](#replies)
- [comment](#comment)
- [reply](#reply)
- [comment del](#comment-del)
- [flow](#flow)

发评论 / 回复的签名材料从 `~/.dy/signing-key.json` 读（`login import-key` 导入一次），脚本内置值只是老账号兜底。多账号各自导一次即可永久重签，不需要浏览器、不需要 `DY_ECDH_KEY`。若 `me` 正常但报 uid 错误，`login set-uid <数字uid>`。
判断是否成功看返回的 `cid`（响应头 `bd-ticket-guard-sign-res-static-sign: 1102` 是固定残留，不代表失败）。写太频繁会触发 IP 级风控（HTTP 200 但 `status_code: 8`、读接口返回空），停一会儿再试，别连刷。

## comments

评论列表。

```sh
douyin-open-cli comments <视频id> [条数]
```

输出字段：`total`、`items[]`（含 `cid`、`user`、`text`）。

`cid` 是回复评论时需要的父评论 ID。

## replies

回复列表。

```sh
douyin-open-cli replies <视频id> <评论cid> [条数]
```

输出字段：`total`、`items[]`（含 `cid`、`user`、`text`）。

## comment

发评论。

```sh
douyin-open-cli comment <视频id> "<内容>" [验证票]
```

验证票省略时自动用会话里存的那张。

输出字段：`ok`、`cid`、`video`（视频链接）。

`needVerify: true` 表示服务端要求二次验证——引导用户走 `login sms` → `login check` 拿票，再重试一次。**不要连刷**，验证票是 4 分钟有效、限量的。

## reply

回复评论。

```sh
douyin-open-cli reply <视频id> <评论cid> "<内容>" [验证票]
```

输出字段：`ok`、`cid`。

## comment del

删评论。

```sh
douyin-open-cli comment del <cid>
```

输出字段：`ok`。

## flow（编排）

高频场景的组合命令。

```sh
douyin-open-cli flow mine
douyin-open-cli flow reply <视频id> <评论cid> "<内容>" [验证票]
douyin-open-cli flow batch "<关键词>" <条数> "<内容>" [验证票]
```

- `flow mine`：我的作品 → 逐条列出评论（人类可读格式，不是 JSON）
- `flow reply`：回复自己作品下的评论
- `flow batch`：免登录搜索拿 N 条视频 → 逐条发同一段评论，间隔 3 秒（底层写接口另有 1 秒硬冷却），输出 `{done, ok, fail}`

`flow batch` 的搜索走免登录 so 通道（稳定），评论走带签名的写通道。批量条数建议 ≤ 5，避免触发风控。

## 写操作的三条铁律

1. **票当场读**：验证票写进请求头，不要缓存复用过期票。
2. **同源带 cookie**：HttpOnly 的 `sessionid` 必须一起带，`credentials` 语义。
3. **一次就够**：不连刷。服务端对异常写请求会直接吊销会话。

写完之后确认返回有 `cid` 再向用户报成功。没有 `cid` 就如实说失败并给原因。
