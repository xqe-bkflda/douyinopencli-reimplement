# 账号与作品

- [me](#me)
- [me posts](#me-posts)
- [profile](#profile)
- [posts](#posts)
- [detail](#detail)
- [history](#history)

## me

我的资料。

```sh
douyin-open-cli me
```

输出字段：`nickname`、`uid`、`secUid`、`followerCount`、`followingCount`、`awemeCount`、`totalFavorited`。

`secUid` 是很多命令（`profile`、`posts`）的参数，先取到它。

## me posts

我的作品列表。

```sh
douyin-open-cli me posts [条数]
```

输出字段：`total`、`hasMore`、`items[]`（每项含 `id`、`desc`、`digg`、`comments`）。

## profile

他人资料。

```sh
douyin-open-cli profile <sec_uid>
```

`<sec_uid>` 从 `dy me` 或搜索结果的 `secUid` 拿。

输出字段：`nickname`、`uid`、`sec_uid`、`follower_count` 等。

## posts

他人作品列表。

```sh
douyin-open-cli posts <sec_uid> [条数]
```

输出字段：`hasMore`、`items[]`（含 `id`、`desc`、`digg`）。

## detail

视频详情。

```sh
douyin-open-cli detail <视频id>
```

输出字段：`id`、`desc`、`author`、`digg`、`comments`。

视频 id 可以从 `dy search`、`dy posts`、`dy comments` 的输出里直接取。

## history

观看历史。

```sh
douyin-open-cli history [条数]
```

输出：数组，每项含 `id`、`desc`。

## 读接口的签名规则

详情、评论列表等读接口**要带 X-Bogus 签名**，CLI 已经自动带上。搜索接口**绝不能加签名**——加了就返回空数据。两条规则并存，不要混。

读接口失败时先 `dy login status`，不要立刻重试。
