# 搜索

- [search（免登录）](#search免登录)
- [search www（登录态）](#search-www登录态)

两种搜索拿到的 `id` 都是真实视频 ID，可以直接喂给 `dy comment` / `dy flow batch`。

## search（免登录）

```sh
douyin-open-cli search <关键词> [条数]
```

走 `so.douyin.com` 的公开搜索页，**不需要登录，也没有风控窗口**，是默认推荐路径。

输出：数组，每项含 `id`、`desc`、`author`。

参数细节：请求带 iPhone UA 与 `douyin_search_screen=390*844` cookie，URL 带 `innerWidth/innerHeight/reloadNavStart/reload_from=abnormal_wh_1`——这是该站点现在的 AB 重载壳参数，缺了会返回 0 条。CLI 已内置，不要手搓请求。

## search www（登录态）

```sh
douyin-open-cli search www video <关键词> [条数]
douyin-open-cli search www user <关键词> [条数]
douyin-open-cli search www general <关键词> [条数]
douyin-open-cli search www image-text <关键词> [条数]
```

走 `www.douyin.com` 站内搜索，结构化更强：`video` 出视频，`user` 出用户（`uid`/`secUid`/`nickname`/`followerCount`），`general` 出混合，`image-text` 只留图文。

输出：`{source, total, items[]}`，`source` 为 `www` 或 `so-fallback`。

**回落机制**：www 搜索端点有账号 / IP 级时段风控（响应 `search_nil_info.search_nil_type == "verify_check"`，几小时后自行解除）。命中时 CLI 自动回落到免登录 so 搜索，并把 `source` 标为 `so-fallback`，同时在 `note` 里说明。窗口解除后自动恢复 `source: www`。

遇到 `so-fallback` 时，如实告诉用户"站内搜索暂时受限，已用公开搜索返回"，不要假装是登录态搜索的结果。

## 搜索永远不加签名

搜索接口加 X-Bogus 会返回空数据。这是硬规则，不要改。
