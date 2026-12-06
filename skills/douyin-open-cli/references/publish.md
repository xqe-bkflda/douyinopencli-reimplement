# 视频上传与投稿

- [upload](#upload)
- [publish](#publish)

## upload

上传本地视频，返回 vid。

```sh
douyin-open-cli upload <视频路径>
```

输出字段：`ok`、`vid`。

内部走 VOD 三步：ApplyUploadInner → PUT 文件 → CommitUploadInner。SpaceName 固定 `aweme`，FileType `video`。

## publish

投稿发布。

```sh
douyin-open-cli publish <vid> "<文案>" [标题]
```

标题省略时用文案。

输出字段：`ok`、`awemeId`。

走创作者中心域（`creator.douyin.com`），需要：

- `DY_ECDH_KEY`（ticket-guard 签名）
- 账号本身具备创作者发布权限（`has_biz_token` / `is_staff_user` 之类）。没有权限时服务端返回 `status_code: 8` 或空结果，这跟代码无关。

请求体是扁平 form：`item[common][video_id]=<vid>&item[cover][image_id]=..&item[visibility_type]=0` 等，另带 `aid=2906` 的 aid-sign 签名与 ticket-guard 六头。

## 顺序与确认

1. 先 `upload` 拿到 `vid`，确认上传成功（`ok: true`）再投稿。
2. 投稿前把最终文案、标题、目标账号列给用户确认。用户说"帮我投稿"不等于确认了你拟的文案。
3. 投稿返回 `awemeId` 才算成功。返回空结果时先查账号权限，不要反复重发——重复投稿会产生多条作品。
